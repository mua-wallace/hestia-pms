-- Hestia PMS, step 3: front desk.
--
-- Rooms know their housekeeping status (Hestia's values: Dirty, InProgress,
-- Cleaned, Inspected) and can be out of order. Rooms are given out best first:
-- never out of order; for today's arrivals Inspected, then Cleaned; for later
-- arrivals a room freed that same day, to keep the calendar tight. Staff can
-- search every stay and see a guest's earlier stays.

ALTER TABLE public.rooms
  ADD COLUMN housekeeping text NOT NULL DEFAULT 'Cleaned' CHECK (housekeeping IN ('Dirty', 'InProgress', 'Cleaned', 'Inspected')),
  ADD COLUMN out_of_order boolean NOT NULL DEFAULT false,
  ADD COLUMN ooo_reason text CHECK (char_length(ooo_reason) <= 200),
  ADD COLUMN status_at timestamptz,
  ADD COLUMN status_by text;

CREATE INDEX guests_email ON public.guests (property_id, email) WHERE email IS NOT NULL;

-- The desk sees a room's status change the moment it happens (Hestia will send them in step 4).
ALTER PUBLICATION supabase_realtime ADD TABLE public.rooms;

-- ---------------------------------------------------------------------------
-- Choosing a room

/** 0 is best: Inspected, Cleaned, being cleaned, Dirty. */
CREATE FUNCTION public._room_rank(p text) RETURNS int
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p WHEN 'Inspected' THEN 0 WHEN 'Cleaned' THEN 1 WHEN 'InProgress' THEN 2 ELSE 3 END;
$$;

/**
 * The best free room of a type for [arrival, departure), leaving out one stay
 * (the one being moved), or NULL. Out of order rooms are never chosen.
 */
CREATE FUNCTION public._pick_room(p_property uuid, p_type text, p_arrival date, p_departure date, p_except bigint) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT r.number
    FROM public.rooms r
   WHERE r.property_id = p_property AND r.type_code = p_type AND NOT r.out_of_order
     AND public._room_free(p_property, r.number, p_arrival, p_departure, p_except)
   ORDER BY
     -- Arriving today: the room readiest now.
     CASE WHEN p_arrival <= (SELECT today FROM public._clock(p_property)) THEN public._room_rank(r.housekeeping) ELSE 0 END,
     -- Otherwise (and then): a room someone leaves that day, so longer gaps stay whole.
     NOT EXISTS (SELECT 1 FROM public.reservations s
                  WHERE s.property_id = p_property AND s.room = r.number AND s.status IN ('confirmed', 'checked_in')
                    AND s.departure = p_arrival AND s.id IS DISTINCT FROM p_except),
     r.number
   LIMIT 1;
$$;

-- Booking: the best room, not the first one

CREATE OR REPLACE FUNCTION public._book(p_property uuid, p jsonb, p_channel text, p_who text, p_public boolean) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  c record;
  v_arrival date := public._date(p->>'arrival');
  v_departure date := public._date(p->>'departure');
  v_eta time := public._time(p->>'eta', 'The arrival time must look like 15:30.');
  v_etd time := public._time(p->>'etd', 'The departure time must look like 10:30.');
  v_adults int := public._int(p->'adults', 1);
  v_kids int := public._int(p->'kids', 0);
  v_guests jsonb;
  v_room text := upper(public._clean(p->>'room', 10));
  v_type text := upper(public._clean(p->>'type_code', 10));
  v_max int;
  v_ref text;
  v_id bigint;
  v_quote jsonb;
  v_price numeric;
  v_currency text;
  g jsonb;
  i int := 0;
BEGIN
  SELECT * INTO c FROM public._clock(p_property);
  IF v_arrival IS NULL OR v_departure IS NULL THEN RAISE EXCEPTION 'Pick the arrival and departure dates.' USING ERRCODE = 'P0001'; END IF;
  IF v_departure <= v_arrival THEN RAISE EXCEPTION 'The departure must be after the arrival.' USING ERRCODE = 'P0001'; END IF;
  IF v_arrival < c.today THEN RAISE EXCEPTION 'The arrival can''t be in the past.' USING ERRCODE = 'P0001'; END IF;
  IF v_arrival > c.today + 365 THEN RAISE EXCEPTION 'Bookings open one year ahead.' USING ERRCODE = 'P0001'; END IF;
  IF v_departure > v_arrival + 30 THEN RAISE EXCEPTION 'A stay is at most 30 nights here.' USING ERRCODE = 'P0001'; END IF;
  IF v_adults IS NULL OR v_kids IS NULL OR NOT (v_adults BETWEEN 1 AND 6) OR NOT (v_kids BETWEEN 0 AND 4) THEN
    RAISE EXCEPTION '1–6 adults and 0–4 children.' USING ERRCODE = 'P0001';
  END IF;
  v_guests := public._check_guests(p->'guests');

  PERFORM public._lock(p_property);
  IF v_room IS NOT NULL THEN
    SELECT r.type_code, t.max_guests INTO v_type, v_max
      FROM public.rooms r JOIN public.room_types t ON t.property_id = r.property_id AND t.code = r.type_code
     WHERE r.property_id = p_property AND r.number = v_room;
    IF NOT FOUND THEN RAISE EXCEPTION 'Room % doesn''t exist.', v_room USING ERRCODE = 'P0001'; END IF;
    IF NOT public._room_free(p_property, v_room, v_arrival, v_departure, NULL) THEN
      RAISE EXCEPTION 'Room % is taken on those nights.', v_room USING ERRCODE = 'P0001';
    END IF;
  ELSE
    SELECT max_guests INTO v_max FROM public.room_types WHERE property_id = p_property AND code = v_type;
    IF v_type IS NULL OR NOT FOUND THEN RAISE EXCEPTION 'Pick a room type.' USING ERRCODE = 'P0001'; END IF;
    v_room := public._pick_room(p_property, v_type, v_arrival, v_departure, NULL);
    IF v_room IS NULL THEN
      RAISE EXCEPTION 'That room type is sold out on those nights. Try other dates or another room.' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  IF v_adults + v_kids > v_max + 1 THEN
    RAISE EXCEPTION 'A % sleeps % (plus a cot).', (SELECT name FROM public.room_types WHERE property_id = p_property AND code = v_type), v_max USING ERRCODE = 'P0001';
  END IF;

  -- What the stay is worth: the night's rates, else the type's standard price.
  -- Guests must respect closed nights and minimum stays; the desk may override.
  v_quote := public._quote(p_property, v_type, v_arrival, v_departure);
  IF p_public AND v_quote->>'problem' IS NOT NULL THEN
    RAISE EXCEPTION '%. Try other dates or another room.', v_quote->>'problem' USING ERRCODE = 'P0001';
  END IF;
  v_price := CASE WHEN NOT p_public AND p ? 'total_price' THEN public._money(p->'total_price', 'The price must be a number, like 240 or 240.50.')
                  ELSE (v_quote->>'total')::numeric END;
  SELECT currency INTO v_currency FROM public.properties WHERE id = p_property;

  LOOP
    v_ref := 'HP' || upper(substr(md5(gen_random_uuid()::text), 1, 6));
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.reservations WHERE property_id = p_property AND reference = v_ref);
  END LOOP;
  INSERT INTO public.reservations (property_id, reference, room, type_code, arrival, departure, eta, etd, adults, kids, requests, channel,
                                   source_reference, total_price, currency, payment_note)
  VALUES (p_property, v_ref, v_room, v_type, v_arrival, v_departure, v_eta, v_etd, v_adults, v_kids, public._clean(p->>'requests', 1000), p_channel,
          CASE WHEN p_public THEN NULL ELSE public._clean(p->>'source_reference', 60) END, v_price, v_currency,
          CASE WHEN p_public THEN NULL ELSE public._clean(p->>'payment_note', 500) END)
  RETURNING id INTO v_id;
  FOR g IN SELECT value FROM jsonb_array_elements(v_guests) LOOP
    i := i + 1;
    INSERT INTO public.guests (property_id, reservation_id, position, full_name, email, phone)
    VALUES (p_property, v_id, i, g->>'full_name', g->>'email', g->>'phone');
  END LOOP;
  PERFORM public._note(v_id, p_who, 'Booked room ' || v_room || ', ' || v_arrival || ' → ' || v_departure
                              || coalesce(', ' || public._price(v_price, v_currency), ''));
  PERFORM public._changed(v_id, 'reservation.created', 'booked');
  RETURN v_id;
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
               'free', CASE WHEN p_arrival IS NULL THEN NULL ELSE (
                 SELECT count(*) FROM public.rooms r
                  WHERE r.property_id = v.id AND r.type_code = t.code AND NOT r.out_of_order AND public._room_free(v.id, r.number, p_arrival, p_departure, NULL)) END,
               'quote', CASE WHEN p_arrival IS NULL THEN NULL ELSE public._quote(v.id, t.code, p_arrival, p_departure) - 'per_night' END)
             ORDER BY t.name)
        FROM public.room_types t WHERE t.property_id = v.id), '[]'::jsonb));
END;
$$;

-- ---------------------------------------------------------------------------
-- Room status

/** Set a room's housekeeping status and/or out of order: {"housekeeping": "Inspected", "out_of_order": true, "reason": "Leak"}. */
CREATE FUNCTION public.pms_set_room_status(p_property uuid, p_room text, p jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v public.rooms%ROWTYPE;
  v_hk text;
  v_ooo boolean;
BEGIN
  PERFORM public._need(p_property, ARRAY['owner', 'manager', 'front_desk']);
  SELECT * INTO v FROM public.rooms WHERE property_id = p_property AND number = upper(btrim(coalesce(p_room, '')));
  IF NOT FOUND THEN RAISE EXCEPTION 'Room % doesn''t exist.', p_room USING ERRCODE = 'P0002'; END IF;
  v_hk := CASE WHEN p ? 'housekeeping' THEN p->>'housekeeping' ELSE v.housekeeping END;
  IF v_hk IS NULL OR v_hk NOT IN ('Dirty', 'InProgress', 'Cleaned', 'Inspected') THEN
    RAISE EXCEPTION 'A room is Dirty, InProgress, Cleaned or Inspected.' USING ERRCODE = 'P0001';
  END IF;
  IF p ? 'out_of_order' AND jsonb_typeof(p->'out_of_order') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'Out of order is true or false.' USING ERRCODE = 'P0001'; END IF;
  v_ooo := CASE WHEN p ? 'out_of_order' THEN (p->>'out_of_order')::boolean ELSE v.out_of_order END;
  IF v_ooo AND NOT v.out_of_order AND public._clean(p->>'reason', 200) IS NULL THEN
    RAISE EXCEPTION 'Say why the room is out of order.' USING ERRCODE = 'P0001';
  END IF;
  UPDATE public.rooms
     SET housekeeping = v_hk, out_of_order = v_ooo,
         ooo_reason = CASE WHEN NOT v_ooo THEN NULL WHEN p ? 'reason' THEN public._clean(p->>'reason', 200) ELSE ooo_reason END,
         status_at = now(), status_by = public._who(p_property)
   WHERE property_id = p_property AND number = v.number;
END;
$$;

-- ---------------------------------------------------------------------------
-- A better room for stays that haven't arrived

/**
 * Move a stay that hasn't arrived to the best free room of its type, when that
 * is better than its room: out of order, or (arriving today) less ready.
 * Returns {"changed", "from", "to"}.
 */
CREATE FUNCTION public.pms_best_room(p_id bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  r public.reservations%ROWTYPE;
  cur public.rooms%ROWTYPE;
  best public.rooms%ROWTYPE;
  v_best text;
  v_today date;
BEGIN
  SELECT * INTO r FROM public.reservations WHERE id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'That reservation doesn''t exist.' USING ERRCODE = 'P0002'; END IF;
  PERFORM public._need(r.property_id, ARRAY['owner', 'manager', 'front_desk']);
  IF r.status <> 'confirmed' THEN RAISE EXCEPTION 'Only a stay that hasn''t arrived changes room this way.' USING ERRCODE = 'P0001'; END IF;
  PERFORM public._lock(r.property_id);
  SELECT today INTO v_today FROM public._clock(r.property_id);
  v_best := public._pick_room(r.property_id, r.type_code, r.arrival, r.departure, p_id);
  SELECT * INTO cur FROM public.rooms WHERE property_id = r.property_id AND number = r.room;
  SELECT * INTO best FROM public.rooms WHERE property_id = r.property_id AND number = v_best;
  IF v_best IS NULL OR v_best = r.room
     OR (NOT cur.out_of_order AND (r.arrival > v_today OR public._room_rank(best.housekeeping) >= public._room_rank(cur.housekeeping))) THEN
    RETURN jsonb_build_object('changed', false, 'from', r.room, 'to', r.room);
  END IF;
  PERFORM public.pms_edit(p_id, jsonb_build_object('room', v_best));
  RETURN jsonb_build_object('changed', true, 'from', r.room, 'to', v_best);
END;
$$;

/** Every arrival of today not yet in: the best room each (earliest ETA first). Returns the moves made. */
CREATE FUNCTION public.pms_assign_arrivals(p_property uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_today date;
  r record;
  m jsonb;
  out jsonb := '[]'::jsonb;
BEGIN
  PERFORM public._need(p_property, ARRAY['owner', 'manager', 'front_desk']);
  SELECT today INTO v_today FROM public._clock(p_property);
  FOR r IN SELECT id, reference FROM public.reservations
            WHERE property_id = p_property AND status = 'confirmed' AND arrival = v_today
            ORDER BY eta NULLS LAST, id LOOP
    m := public.pms_best_room(r.id);
    IF (m->>'changed')::boolean THEN out := out || jsonb_build_array(m || jsonb_build_object('reference', r.reference)); END IF;
  END LOOP;
  RETURN out;
END;
$$;

-- ---------------------------------------------------------------------------
-- Finding stays and guests

/** Every stay of the hotel matching a name, email, phone, booking reference, the channel's booking number or a room (newest first, 50 at most). */
CREATE FUNCTION public.pms_search(p_property uuid, p_q text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_q text := public._clean(p_q, 80);
  v_like text;
  v_digits text;
BEGIN
  PERFORM public._need(p_property, ARRAY['owner', 'manager', 'front_desk']);
  IF v_q IS NULL OR char_length(v_q) < 2 THEN RETURN '[]'::jsonb; END IF;
  v_like := '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  v_digits := regexp_replace(v_q, '\D', '', 'g');
  RETURN coalesce((
    SELECT jsonb_agg(x ORDER BY x->>'arrival' DESC, (x->>'id')::bigint DESC) FROM (
      SELECT jsonb_build_object('id', r.id, 'reference', r.reference, 'room', r.room, 'type_code', r.type_code,
               'arrival', r.arrival, 'departure', r.departure, 'status', r.status, 'channel', r.channel, 'source_reference', r.source_reference,
               'guest', g1.full_name, 'email', g1.email, 'phone', g1.phone) AS x
        FROM public.reservations r
        LEFT JOIN LATERAL (SELECT full_name, email, phone FROM public.guests WHERE reservation_id = r.id ORDER BY position LIMIT 1) g1 ON true
       WHERE r.property_id = p_property
         AND (r.reference ILIKE v_like OR r.source_reference ILIKE v_like OR r.room = upper(v_q)
              OR EXISTS (SELECT 1 FROM public.guests g WHERE g.reservation_id = r.id
                           AND (g.full_name ILIKE v_like OR g.email ILIKE v_like
                                OR (char_length(v_digits) >= 4 AND regexp_replace(coalesce(g.phone, ''), '\D', '', 'g') LIKE '%' || v_digits || '%'))))
       ORDER BY r.arrival DESC, r.id DESC
       LIMIT 50) s), '[]'::jsonb);
END;
$$;

/**
 * The main guest's other stays at this hotel: the same email, else the same
 * phone, else exactly the same name. With nights and what they were worth.
 */
CREATE FUNCTION public.pms_guest_history(p_id bigint) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_property uuid;
  g record;
  v_phone text;
  v_by text;
  v_ids bigint[];
BEGIN
  SELECT property_id INTO v_property FROM public.reservations WHERE id = p_id;
  IF v_property IS NULL THEN RAISE EXCEPTION 'That reservation doesn''t exist.' USING ERRCODE = 'P0002'; END IF;
  PERFORM public._need(v_property, ARRAY['owner', 'manager', 'front_desk']);
  SELECT full_name, email, phone INTO g FROM public.guests WHERE reservation_id = p_id ORDER BY position LIMIT 1;
  v_phone := regexp_replace(coalesce(g.phone, ''), '\D', '', 'g');
  IF g.email IS NOT NULL THEN
    v_by := 'email';
    SELECT array_agg(DISTINCT reservation_id) INTO v_ids FROM public.guests WHERE property_id = v_property AND email = g.email AND reservation_id <> p_id;
  ELSIF char_length(v_phone) >= 6 THEN
    v_by := 'phone';
    SELECT array_agg(DISTINCT reservation_id) INTO v_ids FROM public.guests
     WHERE property_id = v_property AND regexp_replace(coalesce(phone, ''), '\D', '', 'g') = v_phone AND reservation_id <> p_id;
  ELSIF g.full_name IS NOT NULL THEN
    v_by := 'name';
    SELECT array_agg(DISTINCT reservation_id) INTO v_ids FROM public.guests WHERE property_id = v_property AND lower(full_name) = lower(g.full_name) AND reservation_id <> p_id;
  END IF;
  RETURN jsonb_build_object(
    'matched_by', v_by,
    'stays', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', r.id, 'reference', r.reference, 'room', r.room, 'arrival', r.arrival, 'departure', r.departure,
                                          'status', r.status, 'channel', r.channel, 'total_price', r.total_price, 'currency', r.currency, 'requests', r.requests)
                       ORDER BY r.arrival DESC)
        FROM public.reservations r WHERE r.id = ANY (coalesce(v_ids, '{}'))), '[]'::jsonb),
    'nights', coalesce((SELECT sum(departure - arrival) FROM public.reservations WHERE id = ANY (coalesce(v_ids, '{}')) AND status IN ('checked_in', 'checked_out')), 0),
    'spent', (SELECT sum(total_price) FROM public.reservations WHERE id = ANY (coalesce(v_ids, '{}')) AND status IN ('checked_in', 'checked_out')),
    'cancelled', (SELECT count(*) FROM public.reservations WHERE id = ANY (coalesce(v_ids, '{}')) AND status IN ('cancelled', 'no_show')));
END;
$$;

-- ---------------------------------------------------------------------------
-- Rights

REVOKE EXECUTE ON FUNCTION public._room_rank(text), public._pick_room(uuid, text, date, date, bigint) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public.pms_set_room_status(uuid, text, jsonb), public.pms_best_room(bigint), public.pms_assign_arrivals(uuid),
  public.pms_search(uuid, text), public.pms_guest_history(bigint)
TO authenticated;
