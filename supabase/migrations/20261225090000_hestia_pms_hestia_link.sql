-- Hestia PMS, step 4: one-step connection to Hestia, and Hestia's rooms.
--
-- Connecting: an owner or manager makes a connection code here (single use,
-- 30 minutes). Pasted into Hestia's back office, Hestia exchanges it
-- (pms_hestia_connect) for the API key and signing secret, and tells the PMS
-- where to send its webhooks. Nothing is copied by hand.
--
-- Hestia → PMS: Hestia posts signed events with the API key. "room.status"
-- (a room was cleaned, inspected, taken out of order) is applied to the room
-- unless the desk changed it more recently; "rooms.snapshot" keeps Hestia's
-- room list, which an owner or manager may copy into the PMS.

ALTER TABLE public.properties
  ADD COLUMN hestia_hotel        text CHECK (char_length(hestia_hotel) <= 80),
  ADD COLUMN hestia_connected_at timestamptz,
  ADD COLUMN hestia_rooms        jsonb,
  ADD COLUMN hestia_rooms_at     timestamptz,
  ADD COLUMN hestia_seen_at      timestamptz;

CREATE TABLE public.connect_codes (
  code_hash   bytea PRIMARY KEY,
  property_id uuid NOT NULL REFERENCES public.properties(id) ON DELETE CASCADE,
  created_by  uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz
);
CREATE INDEX connect_codes_property ON public.connect_codes (property_id);
ALTER TABLE public.connect_codes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.connect_codes FROM anon, authenticated;

-- ---------------------------------------------------------------------------
-- Settings show the link

CREATE OR REPLACE FUNCTION public.pms_settings(p_property uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM public._need(p_property, ARRAY['owner', 'manager']);
  RETURN (SELECT jsonb_build_object('hotel_name', name, 'slug', slug, 'time_zone', time_zone, 'check_in_from', public._hm(check_in_from),
                                    'check_out_by', public._hm(check_out_by), 'turndown_from', public._hm(turndown_from), 'webhook_url', webhook_url, 'currency', currency,
                                    'hestia', jsonb_build_object('hotel', hestia_hotel, 'connected_at', public._iso(hestia_connected_at),
                                                                 'seen_at', public._iso(hestia_seen_at), 'rooms_at', public._iso(hestia_rooms_at),
                                                                 'rooms', coalesce(hestia_rooms, '[]'::jsonb)))
            FROM public.properties WHERE id = p_property);
END;
$$;

-- ---------------------------------------------------------------------------
-- Connecting

/** A new connection code for this hotel; earlier unused ones stop working. Returns {code, expires_at}. */
CREATE FUNCTION public.pms_new_connect_code(p_property uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_code text := public._new_secret('');
  v_until timestamptz := now() + interval '30 minutes';
BEGIN
  PERFORM public._need(p_property, ARRAY['owner', 'manager']);
  DELETE FROM public.connect_codes WHERE property_id = p_property AND (used_at IS NULL OR used_at < now() - interval '30 days');
  INSERT INTO public.connect_codes (code_hash, property_id, created_by, expires_at)
  VALUES (sha256(convert_to(v_code, 'UTF8')), p_property, auth.uid(), v_until);
  RETURN jsonb_build_object('code', v_code, 'expires_at', public._iso(v_until));
END;
$$;

/**
 * Hestia exchanges a code (service role, from POST /api/v1/connect). The code
 * is used up; the hotel's webhook address becomes Hestia's. Returns
 * {name, api_key, webhook_secret}. PT401: wrong, used or expired code.
 */
CREATE FUNCTION public.pms_hestia_connect(p_code text, p_webhook_url text, p_hotel text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_property uuid;
  v_url text := btrim(coalesce(p_webhook_url, ''));
BEGIN
  IF v_url !~ '^https?://[^\s/]+(/\S*)?$' OR char_length(v_url) > 300 THEN
    RAISE EXCEPTION 'Hestia''s webhook address isn''t an http(s) address.' USING ERRCODE = 'P0001';
  END IF;
  SELECT property_id INTO v_property FROM public.connect_codes
   WHERE code_hash = sha256(convert_to(btrim(coalesce(p_code, '')), 'UTF8')) AND used_at IS NULL AND expires_at > now()
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This connection code is wrong, used or expired. Make a new one in the PMS.' USING ERRCODE = 'PT401';
  END IF;
  PERFORM public._lock(v_property);
  UPDATE public.connect_codes SET used_at = now() WHERE code_hash = sha256(convert_to(btrim(p_code), 'UTF8'));
  UPDATE public.properties
     SET webhook_url = v_url, hestia_hotel = public._clean(p_hotel, 80), hestia_connected_at = now(), hestia_seen_at = now()
   WHERE id = v_property;
  RETURN (SELECT jsonb_build_object('name', p.name, 'api_key', s.api_key, 'webhook_secret', s.webhook_secret)
            FROM public.properties p JOIN public.property_secrets s ON s.property_id = p.id WHERE p.id = v_property);
END;
$$;

/**
 * Stop talking to Hestia: no more webhooks, and a new API key and secret so
 * the old ones Hestia holds no longer work.
 */
CREATE FUNCTION public.pms_hestia_disconnect(p_property uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM public._need(p_property, ARRAY['owner', 'manager']);
  PERFORM public._lock(p_property);
  UPDATE public.properties SET webhook_url = '', hestia_hotel = NULL, hestia_connected_at = NULL, hestia_seen_at = NULL WHERE id = p_property;
  UPDATE public.property_secrets SET api_key = public._new_secret('pms_'), webhook_secret = public._new_secret('whsec_') WHERE property_id = p_property;
  DELETE FROM public.connect_codes WHERE property_id = p_property;
END;
$$;

-- ---------------------------------------------------------------------------
-- Events from Hestia (service role, from POST /api/v1/hestia/events)

/** The hotel and signing secret for an API key, or null. */
CREATE FUNCTION public.pms_hestia_key(p_key text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object('property', s.property_id, 'secret', s.webhook_secret)
    FROM public.property_secrets s
   WHERE sha256(convert_to(s.api_key, 'UTF8')) = sha256(convert_to(coalesce(p_key, ''), 'UTF8'));
$$;

/** Hestia's housekeeping value, or null when it isn't one. */
CREATE FUNCTION public._hk(p text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN p IN ('Dirty', 'InProgress', 'Cleaned', 'Inspected') THEN p END;
$$;

/** Hestia's room number as a PMS room number: capitals, digits and dashes, up to 10. */
CREATE FUNCTION public._room_no(p text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT nullif(left(upper(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9-]', '', 'g')), 10), '');
$$;

/**
 * A room's status from Hestia: {"number", "housekeeping", "out_of_order",
 * "reason", "at"}. Not applied when the desk changed the room after "at".
 * Returns 'applied', 'older' or 'unknown room'.
 */
CREATE FUNCTION public.pms_hestia_room_status(p_property uuid, p jsonb) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v public.rooms%ROWTYPE;
  v_at timestamptz;
  v_ooo boolean;
BEGIN
  UPDATE public.properties SET hestia_seen_at = now() WHERE id = p_property;
  SELECT * INTO v FROM public.rooms WHERE property_id = p_property AND number = public._room_no(p->>'number') FOR UPDATE;
  IF NOT FOUND THEN RETURN 'unknown room'; END IF;
  BEGIN
    v_at := (p->>'at')::timestamptz;
  EXCEPTION WHEN others THEN
    RAISE EXCEPTION '"at" isn''t a time.' USING ERRCODE = 'P0001';
  END;
  v_at := least(coalesce(v_at, now()), now());
  IF v.status_at IS NOT NULL AND v.status_at > v_at THEN RETURN 'older'; END IF;
  v_ooo := CASE WHEN jsonb_typeof(p->'out_of_order') = 'boolean' THEN (p->>'out_of_order')::boolean ELSE v.out_of_order END;
  UPDATE public.rooms
     SET housekeeping = coalesce(public._hk(p->>'housekeeping'), housekeeping),
         out_of_order = v_ooo,
         ooo_reason = CASE WHEN NOT v_ooo THEN NULL ELSE coalesce(public._clean(p->>'reason', 200), ooo_reason, 'Out of order in Hestia') END,
         status_at = v_at, status_by = 'Hestia'
   WHERE property_id = p_property AND number = v.number;
  RETURN 'applied';
END;
$$;

/**
 * Hestia's rooms, kept to be copied: {"rooms": [{"number", "type", "type_code",
 * "floor", "housekeeping", "out_of_order", "reason"}], "at"}. Returns the count.
 */
CREATE FUNCTION public.pms_hestia_rooms(p_property uuid, p jsonb) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_rooms jsonb := p->'rooms';
BEGIN
  IF v_rooms IS NULL OR jsonb_typeof(v_rooms) <> 'array' OR jsonb_array_length(v_rooms) > 1000 THEN
    RAISE EXCEPTION 'Expected up to 1000 rooms.' USING ERRCODE = 'P0001';
  END IF;
  UPDATE public.properties
     SET hestia_rooms = (SELECT coalesce(jsonb_agg(jsonb_build_object(
                                  'number', left(x->>'number', 40), 'type', left(x->>'type', 60), 'type_code', left(x->>'type_code', 40),
                                  'floor', left(x->>'floor', 40), 'housekeeping', public._hk(x->>'housekeeping'),
                                  'out_of_order', coalesce((x->>'out_of_order')::boolean, false), 'reason', left(x->>'reason', 200))), '[]'::jsonb)
                           FROM jsonb_array_elements(v_rooms) x),
         hestia_rooms_at = now(), hestia_seen_at = now()
   WHERE id = p_property;
  RETURN jsonb_array_length(v_rooms);
END;
$$;

-- ---------------------------------------------------------------------------
-- Copying Hestia's rooms

/** A room type code from Hestia's code or name: capitals, digits and dashes, up to 10. */
CREATE FUNCTION public._type_code(p_code text, p_name text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(
    nullif(left(upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9-]', '', 'g')), 10), ''),
    nullif(left(upper(regexp_replace(coalesce(p_name, ''), '[^A-Za-z0-9]', '', 'g')), 10), ''),
    'STD');
$$;

/**
 * Make the PMS's rooms Hestia's: room types are added where missing, every
 * Hestia room is added or updated (type, floor, status), and PMS rooms Hestia
 * doesn't have are removed unless they have stays. Returns
 * {added, updated, removed, kept: [numbers], skipped: [Hestia numbers], types_added: [codes]}.
 */
CREATE FUNCTION public.pms_copy_hestia_rooms(p_property uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_snapshot jsonb;
  x jsonb;
  v_no text;
  v_type text;
  v_numbers text[] := '{}';
  v_added int := 0;
  v_updated int := 0;
  v_removed int := 0;
  v_skipped text[] := '{}';
  v_types text[] := '{}';
  v_kept text[];
  v_new boolean;
BEGIN
  PERFORM public._need(p_property, ARRAY['owner', 'manager']);
  PERFORM public._lock(p_property);
  SELECT hestia_rooms INTO v_snapshot FROM public.properties WHERE id = p_property;
  IF v_snapshot IS NULL OR jsonb_array_length(v_snapshot) = 0 THEN
    RAISE EXCEPTION 'Hestia hasn''t sent its rooms yet. Connect to Hestia, then press "Send rooms to the PMS" there.' USING ERRCODE = 'P0001';
  END IF;

  FOR x IN SELECT value FROM jsonb_array_elements(v_snapshot) LOOP
    v_no := public._room_no(x->>'number');
    IF v_no IS NULL OR v_no = ANY (v_numbers) THEN
      v_skipped := v_skipped || coalesce(x->>'number', '');
      CONTINUE;
    END IF;
    v_numbers := v_numbers || v_no;
    v_type := public._type_code(x->>'type_code', x->>'type');
    IF NOT EXISTS (SELECT 1 FROM public.room_types WHERE property_id = p_property AND code = v_type) THEN
      INSERT INTO public.room_types (property_id, code, name)
      VALUES (p_property, v_type, coalesce(public._clean(x->>'type', 60), CASE WHEN v_type = 'STD' THEN 'Standard Room' ELSE v_type END));
      v_types := v_types || v_type;
    END IF;
    v_new := NOT EXISTS (SELECT 1 FROM public.rooms WHERE property_id = p_property AND number = v_no);
    INSERT INTO public.rooms (property_id, number, type_code, floor, housekeeping, out_of_order, ooo_reason, status_at, status_by)
    VALUES (p_property, v_no, v_type, public._clean(x->>'floor', 20), coalesce(public._hk(x->>'housekeeping'), 'Cleaned'),
            coalesce((x->>'out_of_order')::boolean, false),
            CASE WHEN coalesce((x->>'out_of_order')::boolean, false) THEN coalesce(public._clean(x->>'reason', 200), 'Out of order in Hestia') END,
            now(), 'Hestia')
    ON CONFLICT (property_id, number) DO UPDATE
       SET type_code = excluded.type_code, floor = excluded.floor, housekeeping = excluded.housekeeping,
           out_of_order = excluded.out_of_order, ooo_reason = excluded.ooo_reason, status_at = excluded.status_at, status_by = excluded.status_by;
    IF v_new THEN v_added := v_added + 1; ELSE v_updated := v_updated + 1; END IF;
  END LOOP;

  IF cardinality(v_numbers) = 0 THEN
    RAISE EXCEPTION 'None of Hestia''s room numbers can be a PMS room number.' USING ERRCODE = 'P0001';
  END IF;

  SELECT coalesce(array_agg(r.number ORDER BY r.number), '{}') INTO v_kept FROM public.rooms r
   WHERE r.property_id = p_property AND NOT r.number = ANY (v_numbers)
     AND EXISTS (SELECT 1 FROM public.reservations WHERE property_id = p_property AND room = r.number);
  DELETE FROM public.rooms r WHERE r.property_id = p_property AND NOT r.number = ANY (v_numbers) AND NOT r.number = ANY (v_kept);
  GET DIAGNOSTICS v_removed = ROW_COUNT;

  RETURN jsonb_build_object('added', v_added, 'updated', v_updated, 'removed', v_removed,
                            'kept', to_jsonb(v_kept), 'skipped', to_jsonb(v_skipped), 'types_added', to_jsonb(v_types));
END;
$$;

-- ---------------------------------------------------------------------------
-- Grants

REVOKE EXECUTE ON FUNCTION public._hk(text), public._room_no(text), public._type_code(text, text) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.pms_hestia_connect(text, text, text), public.pms_hestia_key(text),
  public.pms_hestia_room_status(uuid, jsonb), public.pms_hestia_rooms(uuid, jsonb) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pms_hestia_connect(text, text, text), public.pms_hestia_key(text),
  public.pms_hestia_room_status(uuid, jsonb), public.pms_hestia_rooms(uuid, jsonb) TO service_role;
REVOKE EXECUTE ON FUNCTION public.pms_new_connect_code(uuid), public.pms_hestia_disconnect(uuid), public.pms_copy_hestia_rooms(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.pms_new_connect_code(uuid), public.pms_hestia_disconnect(uuid), public.pms_copy_hestia_rooms(uuid) TO authenticated;
