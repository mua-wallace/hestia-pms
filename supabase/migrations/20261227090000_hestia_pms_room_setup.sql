-- Hestia PMS: setting up rooms the way Hestia's back office does.
--
-- Floors are their own list (a name and an order), like the back office's.
-- Rooms keep their floor's name; the link renames with the floor and keeps
-- a floor with rooms from being deleted. Room types, floors and rooms are
-- changed one at a time, or rooms in ranges (101–120), from the Rooms page.

CREATE TABLE public.floors (
  property_id uuid NOT NULL REFERENCES public.properties(id) ON DELETE CASCADE,
  name        text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40),
  sort_order  int NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (property_id, name)
);
ALTER TABLE public.floors ENABLE ROW LEVEL SECURITY;
CREATE POLICY floors_read ON public.floors FOR SELECT TO authenticated USING (public._role(property_id) IS NOT NULL);
GRANT SELECT ON public.floors TO authenticated;

-- The floors rooms already have, in the order of their lowest room number.
INSERT INTO public.floors (property_id, name, sort_order)
SELECT property_id, floor, (row_number() OVER (PARTITION BY property_id ORDER BY min(number)))::int - 1
  FROM public.rooms WHERE floor IS NOT NULL GROUP BY property_id, floor;

/** A room on a floor not yet listed (Hestia's copy, the API) lists it, last. */
CREATE FUNCTION public._room_floor() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.floor IS NOT NULL THEN
    INSERT INTO public.floors (property_id, name, sort_order)
    VALUES (NEW.property_id, NEW.floor, coalesce((SELECT max(sort_order) + 1 FROM public.floors WHERE property_id = NEW.property_id), 0))
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER rooms_floor BEFORE INSERT OR UPDATE OF floor ON public.rooms FOR EACH ROW EXECUTE FUNCTION public._room_floor();

ALTER TABLE public.rooms ADD CONSTRAINT rooms_floor_fk FOREIGN KEY (property_id, floor)
  REFERENCES public.floors (property_id, name) ON UPDATE CASCADE ON DELETE RESTRICT;

-- ---------------------------------------------------------------------------
-- Reading

/** The Rooms page: types (with room counts), floors (in order, with counts), rooms. */
CREATE FUNCTION public.pms_room_setup(p_property uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM public._need(p_property, ARRAY['owner', 'manager']);
  RETURN jsonb_build_object(
    'types', coalesce((SELECT jsonb_agg(jsonb_build_object('code', t.code, 'name', t.name, 'max_guests', t.max_guests, 'base_price', t.base_price,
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

-- ---------------------------------------------------------------------------
-- Room types

/** Add or change one type: {"code", "name", "max_guests", "new": true when adding}. The code can't change. */
CREATE FUNCTION public.pms_save_room_type(p_property uuid, p jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_code text := upper(public._clean(p->>'code', 11));
  v_name text := public._clean(p->>'name', 61);
  v_max int := public._int(p->'max_guests', 2);
  v_new boolean := coalesce((p->>'new')::boolean, false);
BEGIN
  PERFORM public._need(p_property, ARRAY['owner', 'manager']);
  PERFORM public._lock(p_property);
  IF v_code IS NULL OR v_code !~ '^[A-Z0-9-]{1,10}$' THEN RAISE EXCEPTION 'The PMS code is letters, digits and dashes, up to 10. For example DBL or ST2K.' USING ERRCODE = 'P0001'; END IF;
  IF v_name IS NULL THEN RAISE EXCEPTION 'Enter a name.' USING ERRCODE = 'P0001'; END IF;
  IF char_length(v_name) > 60 THEN RAISE EXCEPTION '60 characters at most.' USING ERRCODE = 'P0001'; END IF;
  IF v_max IS NULL OR v_max NOT BETWEEN 1 AND 12 THEN RAISE EXCEPTION 'Most guests: 1 to 12.' USING ERRCODE = 'P0001'; END IF;
  IF v_new THEN
    IF EXISTS (SELECT 1 FROM public.room_types WHERE property_id = p_property AND code = v_code) THEN
      RAISE EXCEPTION 'There is already a room type with the code %.', v_code USING ERRCODE = 'P0001';
    END IF;
    IF (SELECT count(*) FROM public.room_types WHERE property_id = p_property) >= 50 THEN RAISE EXCEPTION 'A hotel has at most 50 room types.' USING ERRCODE = 'P0001'; END IF;
    INSERT INTO public.room_types (property_id, code, name, max_guests) VALUES (p_property, v_code, v_name, v_max);
  ELSE
    UPDATE public.room_types SET name = v_name, max_guests = v_max WHERE property_id = p_property AND code = v_code;
    IF NOT FOUND THEN RAISE EXCEPTION 'There is no room type %.', v_code USING ERRCODE = 'P0002'; END IF;
  END IF;
END;
$$;

CREATE FUNCTION public.pms_delete_room_type(p_property uuid, p_code text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM public._need(p_property, ARRAY['owner', 'manager']);
  PERFORM public._lock(p_property);
  IF EXISTS (SELECT 1 FROM public.rooms WHERE property_id = p_property AND type_code = p_code) THEN
    RAISE EXCEPTION 'Rooms still use this type. Move them first.' USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (SELECT 1 FROM public.reservations WHERE property_id = p_property AND type_code = p_code) THEN
    RAISE EXCEPTION 'Stays use this type, so it can''t be deleted.' USING ERRCODE = 'P0001';
  END IF;
  DELETE FROM public.room_types WHERE property_id = p_property AND code = p_code;
  IF NOT FOUND THEN RAISE EXCEPTION 'There is no room type %.', p_code USING ERRCODE = 'P0002'; END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- Floors

CREATE FUNCTION public._floor_name(p text) RETURNS text
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE v text := public._clean(p, 41);
BEGIN
  IF v IS NULL THEN RAISE EXCEPTION 'Enter a name.' USING ERRCODE = 'P0001'; END IF;
  IF char_length(v) > 40 THEN RAISE EXCEPTION '40 characters at most.' USING ERRCODE = 'P0001'; END IF;
  RETURN v;
END;
$$;

CREATE FUNCTION public.pms_add_floor(p_property uuid, p_name text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v text := public._floor_name(p_name);
BEGIN
  PERFORM public._need(p_property, ARRAY['owner', 'manager']);
  PERFORM public._lock(p_property);
  IF EXISTS (SELECT 1 FROM public.floors WHERE property_id = p_property AND lower(name) = lower(v)) THEN
    RAISE EXCEPTION 'There is already a floor called %.', (SELECT name FROM public.floors WHERE property_id = p_property AND lower(name) = lower(v) LIMIT 1) USING ERRCODE = 'P0001';
  END IF;
  IF (SELECT count(*) FROM public.floors WHERE property_id = p_property) >= 100 THEN RAISE EXCEPTION 'A hotel has at most 100 floors.' USING ERRCODE = 'P0001'; END IF;
  INSERT INTO public.floors (property_id, name, sort_order)
  VALUES (p_property, v, coalesce((SELECT max(sort_order) + 1 FROM public.floors WHERE property_id = p_property), 0));
END;
$$;

/** Rename: the floor's rooms follow. */
CREATE FUNCTION public.pms_rename_floor(p_property uuid, p_old text, p_new text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v text := public._floor_name(p_new);
BEGIN
  PERFORM public._need(p_property, ARRAY['owner', 'manager']);
  PERFORM public._lock(p_property);
  IF v = p_old THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM public.floors WHERE property_id = p_property AND lower(name) = lower(v) AND name <> p_old) THEN
    RAISE EXCEPTION 'There is already a floor called %.', (SELECT name FROM public.floors WHERE property_id = p_property AND lower(name) = lower(v) AND name <> p_old LIMIT 1) USING ERRCODE = 'P0001';
  END IF;
  UPDATE public.floors SET name = v WHERE property_id = p_property AND name = p_old;
  IF NOT FOUND THEN RAISE EXCEPTION 'There is no floor %.', p_old USING ERRCODE = 'P0002'; END IF;
END;
$$;

CREATE FUNCTION public.pms_delete_floor(p_property uuid, p_name text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM public._need(p_property, ARRAY['owner', 'manager']);
  PERFORM public._lock(p_property);
  IF EXISTS (SELECT 1 FROM public.rooms WHERE property_id = p_property AND floor = p_name) THEN
    RAISE EXCEPTION 'Move its rooms first.' USING ERRCODE = 'P0001';
  END IF;
  DELETE FROM public.floors WHERE property_id = p_property AND name = p_name;
  IF NOT FOUND THEN RAISE EXCEPTION 'There is no floor %.', p_name USING ERRCODE = 'P0002'; END IF;
END;
$$;

/** The order floors appear in: every floor's name, top of the list first. */
CREATE FUNCTION public.pms_reorder_floors(p_property uuid, p_names text[]) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM public._need(p_property, ARRAY['owner', 'manager']);
  PERFORM public._lock(p_property);
  IF (SELECT count(*) FROM public.floors WHERE property_id = p_property) <> coalesce(cardinality(p_names), 0)
     OR (SELECT count(DISTINCT n) FROM unnest(p_names) n) <> cardinality(p_names)
     OR EXISTS (SELECT 1 FROM unnest(p_names) n WHERE NOT EXISTS (SELECT 1 FROM public.floors WHERE property_id = p_property AND name = n)) THEN
    RAISE EXCEPTION 'The floors changed meanwhile. Reload and try again.' USING ERRCODE = 'P0001';
  END IF;
  UPDATE public.floors f SET sort_order = o.i - 1
    FROM unnest(p_names) WITH ORDINALITY AS o(n, i)
   WHERE f.property_id = p_property AND f.name = o.n;
END;
$$;

-- ---------------------------------------------------------------------------
-- Rooms

CREATE FUNCTION public._room_checks(p_property uuid, p_type text, p_floor text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF p_type IS NULL OR NOT EXISTS (SELECT 1 FROM public.room_types WHERE property_id = p_property AND code = p_type) THEN
    RAISE EXCEPTION 'Choose a room type.' USING ERRCODE = 'P0001';
  END IF;
  IF p_floor IS NULL OR NOT EXISTS (SELECT 1 FROM public.floors WHERE property_id = p_property AND name = p_floor) THEN
    RAISE EXCEPTION 'Choose a floor.' USING ERRCODE = 'P0001';
  END IF;
END;
$$;

/** One room: {"number", "type_code", "floor"}. A new room starts Cleaned and appears on the room plan at once. */
CREATE FUNCTION public.pms_add_room(p_property uuid, p jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_number text := upper(btrim(coalesce(p->>'number', '')));
  v_type text := upper(btrim(coalesce(p->>'type_code', '')));
  v_floor text := p->>'floor';
BEGIN
  PERFORM public._need(p_property, ARRAY['owner', 'manager']);
  PERFORM public._lock(p_property);
  IF v_number !~ '^[A-Z0-9-]{1,10}$' THEN RAISE EXCEPTION 'Room number: letters, digits and dashes, up to 10. For example 101 or A12.' USING ERRCODE = 'P0001'; END IF;
  PERFORM public._room_checks(p_property, v_type, v_floor);
  IF EXISTS (SELECT 1 FROM public.rooms WHERE property_id = p_property AND number = v_number) THEN
    RAISE EXCEPTION 'Room % already exists.', v_number USING ERRCODE = 'P0001';
  END IF;
  IF (SELECT count(*) FROM public.rooms WHERE property_id = p_property) >= 500 THEN RAISE EXCEPTION 'A hotel has at most 500 rooms.' USING ERRCODE = 'P0001'; END IF;
  INSERT INTO public.rooms (property_id, number, type_code, floor) VALUES (p_property, v_number, v_type, v_floor);
END;
$$;

/**
 * Many rooms on one floor, of one type: {"from": 101, "to": 120, "prefix",
 * "suffix", "floor", "type_code"}. Numbers that already exist are skipped.
 * Returns {"created": n, "skipped": ["105", ...]}.
 */
CREATE FUNCTION public.pms_add_room_range(p_property uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_from int := public._int(p->'from', NULL);
  v_to int := public._int(p->'to', NULL);
  v_prefix text := upper(btrim(coalesce(p->>'prefix', '')));
  v_suffix text := upper(btrim(coalesce(p->>'suffix', '')));
  v_type text := upper(btrim(coalesce(p->>'type_code', '')));
  v_floor text := p->>'floor';
  v_number text;
  v_created int := 0;
  v_skipped text[] := '{}';
  v_have int;
BEGIN
  PERFORM public._need(p_property, ARRAY['owner', 'manager']);
  PERFORM public._lock(p_property);
  IF v_from IS NULL OR v_to IS NULL OR v_from < 0 OR v_to < v_from THEN RAISE EXCEPTION 'Give whole numbers, with To at least From.' USING ERRCODE = 'P0001'; END IF;
  IF v_to - v_from + 1 > 500 THEN RAISE EXCEPTION 'At most 500 rooms in one range.' USING ERRCODE = 'P0001'; END IF;
  IF v_prefix !~ '^[A-Z0-9-]*$' OR v_suffix !~ '^[A-Z0-9-]*$' THEN RAISE EXCEPTION 'Prefix and suffix: letters, digits and dashes.' USING ERRCODE = 'P0001'; END IF;
  IF char_length(v_prefix || v_to::text || v_suffix) > 10 THEN RAISE EXCEPTION 'Room numbers would be longer than 10 characters.' USING ERRCODE = 'P0001'; END IF;
  PERFORM public._room_checks(p_property, v_type, v_floor);
  v_have := (SELECT count(*) FROM public.rooms WHERE property_id = p_property);
  FOR i IN v_from..v_to LOOP
    v_number := v_prefix || i::text || v_suffix;
    IF EXISTS (SELECT 1 FROM public.rooms WHERE property_id = p_property AND number = v_number) THEN
      v_skipped := v_skipped || v_number;
    ELSE
      IF v_have + v_created >= 500 THEN RAISE EXCEPTION 'A hotel has at most 500 rooms.' USING ERRCODE = 'P0001'; END IF;
      INSERT INTO public.rooms (property_id, number, type_code, floor) VALUES (p_property, v_number, v_type, v_floor);
      v_created := v_created + 1;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('created', v_created, 'skipped', to_jsonb(v_skipped));
END;
$$;

/** Change the type and/or floor of some rooms: {"numbers": [...], "type_code"?, "floor"?}. Returns the count. */
CREATE FUNCTION public.pms_update_rooms(p_property uuid, p jsonb) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_numbers text[] := ARRAY(SELECT jsonb_array_elements_text(coalesce(p->'numbers', '[]'::jsonb)));
  v_type text := nullif(upper(btrim(coalesce(p->>'type_code', ''))), '');
  v_floor text := nullif(p->>'floor', '');
  v_count int;
BEGIN
  PERFORM public._need(p_property, ARRAY['owner', 'manager']);
  PERFORM public._lock(p_property);
  IF cardinality(v_numbers) = 0 THEN RAISE EXCEPTION 'Select rooms first.' USING ERRCODE = 'P0001'; END IF;
  IF v_type IS NULL AND v_floor IS NULL THEN RAISE EXCEPTION 'Choose a type or a floor.' USING ERRCODE = 'P0001'; END IF;
  IF v_type IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.room_types WHERE property_id = p_property AND code = v_type) THEN RAISE EXCEPTION 'Choose a room type.' USING ERRCODE = 'P0001'; END IF;
  IF v_floor IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.floors WHERE property_id = p_property AND name = v_floor) THEN RAISE EXCEPTION 'Choose a floor.' USING ERRCODE = 'P0001'; END IF;
  UPDATE public.rooms SET type_code = coalesce(v_type, type_code), floor = coalesce(v_floor, floor)
   WHERE property_id = p_property AND number = ANY (v_numbers);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

/** Delete rooms that have never had a stay. Returns the count; rooms with stays are refused by number. */
CREATE FUNCTION public.pms_delete_rooms(p_property uuid, p_numbers text[]) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_with text;
  v_count int;
BEGIN
  PERFORM public._need(p_property, ARRAY['owner', 'manager']);
  PERFORM public._lock(p_property);
  SELECT string_agg(DISTINCT room, ', ') INTO v_with FROM public.reservations WHERE property_id = p_property AND room = ANY (p_numbers);
  IF v_with IS NOT NULL THEN RAISE EXCEPTION 'Rooms with stays can''t be deleted: %.', v_with USING ERRCODE = 'P0001'; END IF;
  DELETE FROM public.rooms WHERE property_id = p_property AND number = ANY (p_numbers);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

REVOKE EXECUTE ON FUNCTION public._room_floor(), public._floor_name(text), public._room_checks(uuid, text, text) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.pms_room_setup(uuid), public.pms_save_room_type(uuid, jsonb), public.pms_delete_room_type(uuid, text),
  public.pms_add_floor(uuid, text), public.pms_rename_floor(uuid, text, text), public.pms_delete_floor(uuid, text), public.pms_reorder_floors(uuid, text[]),
  public.pms_add_room(uuid, jsonb), public.pms_add_room_range(uuid, jsonb), public.pms_update_rooms(uuid, jsonb), public.pms_delete_rooms(uuid, text[]) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.pms_room_setup(uuid), public.pms_save_room_type(uuid, jsonb), public.pms_delete_room_type(uuid, text),
  public.pms_add_floor(uuid, text), public.pms_rename_floor(uuid, text, text), public.pms_delete_floor(uuid, text), public.pms_reorder_floors(uuid, text[]),
  public.pms_add_room(uuid, jsonb), public.pms_add_room_range(uuid, jsonb), public.pms_update_rooms(uuid, jsonb), public.pms_delete_rooms(uuid, text[]) TO authenticated;
