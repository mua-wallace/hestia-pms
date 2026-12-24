-- Room photos: each room type has up to 8 photos, shown on the booking page in this order (the first is the cover).
-- The files live in the public Storage bucket "room-photos" under <property id>/<type code>/<file>. Only the
-- server writes there (service role), after checking that the user is an owner or manager of the hotel.

ALTER TABLE public.room_types
  ADD COLUMN photos text[] NOT NULL DEFAULT '{}' CHECK (cardinality(photos) <= 8);

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('room-photos', 'room-photos', true, 5242880, ARRAY['image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO UPDATE SET public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

/**
 * Set a room type's photos, in order: the storage paths to keep and add. Each must sit under
 * <property>/<code>/. Answers with the paths that were dropped, for the server to delete.
 */
CREATE FUNCTION public.pms_set_room_type_photos(p_property uuid, p_code text, p_photos text[]) RETURNS text[]
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_old text[];
  v_new text[] := coalesce(p_photos, '{}');
  v_prefix text := p_property::text || '/' || coalesce(p_code, '') || '/';
  p text;
BEGIN
  PERFORM public._need(p_property, ARRAY['owner', 'manager']);
  PERFORM public._lock(p_property);
  SELECT photos INTO v_old FROM public.room_types WHERE property_id = p_property AND code = p_code FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'There is no room type %.', p_code USING ERRCODE = 'P0002'; END IF;
  IF cardinality(v_new) > 8 THEN RAISE EXCEPTION 'A room type has 8 photos at most.' USING ERRCODE = 'P0001'; END IF;
  IF (SELECT count(DISTINCT x) FROM unnest(v_new) x) <> cardinality(v_new) THEN
    RAISE EXCEPTION 'A photo is listed twice.' USING ERRCODE = 'P0001';
  END IF;
  FOREACH p IN ARRAY v_new LOOP
    IF left(p, length(v_prefix)) <> v_prefix OR p !~ '^[0-9a-f-]{36}/[A-Z0-9-]{1,10}/[0-9a-f-]{36}\.(jpg|png|webp)$' THEN
      RAISE EXCEPTION 'That photo doesn''t belong to this room type.' USING ERRCODE = 'P0001';
    END IF;
  END LOOP;
  UPDATE public.room_types SET photos = v_new WHERE property_id = p_property AND code = p_code;
  RETURN ARRAY(SELECT x FROM unnest(v_old) x WHERE x <> ALL (v_new));
END;
$$;

REVOKE EXECUTE ON FUNCTION public.pms_set_room_type_photos(uuid, text, text[]) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.pms_set_room_type_photos(uuid, text, text[]) TO authenticated;

-- The Rooms page and the booking page now carry each type's photos (storage paths; the server makes them URLs).

CREATE OR REPLACE FUNCTION public.pms_room_setup(p_property uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM public._need(p_property, ARRAY['owner', 'manager']);
  RETURN jsonb_build_object(
    'types', coalesce((SELECT jsonb_agg(jsonb_build_object('code', t.code, 'name', t.name, 'max_guests', t.max_guests, 'base_price', t.base_price,
                         'photos', to_jsonb(t.photos),
                         'rooms', (SELECT count(*) FROM public.rooms r WHERE r.property_id = t.property_id AND r.type_code = t.code),
                         'stays', EXISTS (SELECT 1 FROM public.reservations s WHERE s.property_id = t.property_id AND s.type_code = t.code)) ORDER BY t.name)
                       FROM public.room_types t WHERE t.property_id = p_property), '[]'::jsonb),
    'floors', coalesce((SELECT jsonb_agg(jsonb_build_object('name', f.name,
                          'rooms', (SELECT count(*) FROM public.rooms r WHERE r.property_id = f.property_id AND r.floor = f.name)) ORDER BY f.sort_order, f.name)
                        FROM public.floors f WHERE f.property_id = p_property), '[]'::jsonb),
    'rooms', coalesce((SELECT jsonb_agg(jsonb_build_object('number', r.number, 'type_code', r.type_code, 'floor', r.floor, 'out_of_order', r.out_of_order,
                         'stays', EXISTS (SELECT 1 FROM public.reservations s WHERE s.property_id = r.property_id AND s.room = r.number))
                         ORDER BY length(r.number), r.number)
                       FROM public.rooms r WHERE r.property_id = p_property), '[]'::jsonb),
    'channex', (SELECT channex_property_id IS NOT NULL FROM public.properties WHERE id = p_property),
    'hestia', (SELECT hestia_connected_at IS NOT NULL FROM public.properties WHERE id = p_property));
END;
$$;

CREATE OR REPLACE FUNCTION public.pms_public_availability(p_slug text, p_arrival date, p_departure date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v public.properties%ROWTYPE;
  c record;
BEGIN
  SELECT * INTO v FROM public.properties WHERE slug = p_slug;
  IF NOT FOUND THEN RAISE EXCEPTION 'This hotel isn''t taking bookings here.' USING ERRCODE = 'P0002'; END IF;
  IF p_arrival IS NOT NULL AND (p_departure IS NULL OR p_departure <= p_arrival) THEN
    RAISE EXCEPTION 'Pick an arrival and a later departure.' USING ERRCODE = 'P0001';
  END IF;
  IF p_arrival IS NOT NULL AND p_departure > p_arrival + 30 THEN RAISE EXCEPTION 'A stay is at most 30 nights here.' USING ERRCODE = 'P0001'; END IF;
  SELECT * INTO c FROM public._clock(v.id);
  RETURN jsonb_build_object(
    'hotel', v.name, 'today', c.today, 'currency', v.currency,
    'check_in_from', public._hm(v.check_in_from), 'check_out_by', public._hm(v.check_out_by),
    'types', coalesce((
      SELECT jsonb_agg(jsonb_build_object('code', t.code, 'name', t.name, 'max_guests', t.max_guests, 'base_price', t.base_price,
               'photos', to_jsonb(t.photos),
               'free', CASE WHEN p_arrival IS NULL THEN NULL ELSE (
                 SELECT count(*) FROM public.rooms r
                  WHERE r.property_id = v.id AND r.type_code = t.code AND NOT r.out_of_order AND public._room_free(v.id, r.number, p_arrival, p_departure, NULL)) END,
               'quote', CASE WHEN p_arrival IS NULL THEN NULL ELSE public._quote(v.id, t.code, p_arrival, p_departure) - 'per_night' END)
             ORDER BY t.name)
        FROM public.room_types t WHERE t.property_id = v.id), '[]'::jsonb));
END;
$$;
