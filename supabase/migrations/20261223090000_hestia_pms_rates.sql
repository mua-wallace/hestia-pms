-- Hestia PMS, step 2: rates and availability.
--
-- Each room type has a standard price and minimum stay; any night can have
-- its own price, minimum stay, or be closed. A booking records what it is
-- worth, where it came from (source and the channel's booking number) and a
-- payment note. No payments are taken. The guest booking page must respect
-- closed nights and minimum stays; the front desk is warned and may override.
-- What Hestia receives is unchanged.

ALTER TABLE public.properties ADD COLUMN currency text NOT NULL DEFAULT 'CHF' CHECK (currency ~ '^[A-Z]{3}$');

ALTER TABLE public.room_types
  ADD COLUMN base_price numeric(10,2) CHECK (base_price >= 0),
  ADD COLUMN base_min_stay int NOT NULL DEFAULT 1 CHECK (base_min_stay BETWEEN 1 AND 30);

-- A night that differs from the type's standard: its own price, minimum stay (from that arrival), or closed.
CREATE TABLE public.rates (
  property_id uuid NOT NULL REFERENCES public.properties(id) ON DELETE CASCADE,
  type_code   text NOT NULL,
  night       date NOT NULL,
  price       numeric(10,2) CHECK (price >= 0),
  min_stay    int CHECK (min_stay BETWEEN 1 AND 30),
  closed      boolean NOT NULL DEFAULT false,
  PRIMARY KEY (property_id, type_code, night),
  FOREIGN KEY (property_id, type_code) REFERENCES public.room_types (property_id, code) ON DELETE CASCADE
);

ALTER TABLE public.reservations
  ADD COLUMN source_reference text CHECK (char_length(source_reference) <= 60),
  ADD COLUMN total_price numeric(10,2) CHECK (total_price >= 0),
  ADD COLUMN currency text CHECK (currency ~ '^[A-Z]{3}$'),
  ADD COLUMN payment_note text CHECK (char_length(payment_note) <= 500),
  ADD CONSTRAINT reservations_channel CHECK (channel IN ('front_desk', 'phone', 'email', 'walk_in', 'website', 'booking_com', 'expedia', 'airbnb', 'agent', 'other'));

-- ---------------------------------------------------------------------------
-- Helpers

/** An amount like 240 or 240.50, or NULL when empty; anything else is refused with p_message. */
CREATE FUNCTION public._money(p jsonb, p_message text) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE v numeric;
BEGIN
  IF p IS NULL OR p = 'null'::jsonb OR btrim(p #>> '{}') = '' THEN RETURN NULL; END IF;
  BEGIN
    v := round((p #>> '{}')::numeric, 2);
  EXCEPTION WHEN OTHERS THEN
    v := NULL;
  END;
  IF v IS NULL OR v < 0 OR v > 99999999 THEN RAISE EXCEPTION '%', p_message USING ERRCODE = 'P0001'; END IF;
  RETURN v;
END;
$$;

/** Where a booking came from; NULL when not given. */
CREATE FUNCTION public._channel(p text) RETURNS text
LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  IF p IS NULL OR btrim(p) = '' THEN RETURN NULL; END IF;
  IF p NOT IN ('front_desk', 'phone', 'email', 'walk_in', 'website', 'booking_com', 'expedia', 'airbnb', 'agent', 'other') THEN
    RAISE EXCEPTION 'Unknown booking source "%".', p USING ERRCODE = 'P0001';
  END IF;
  RETURN p;
END;
$$;

/** "CHF 240.00" for history lines. */
CREATE FUNCTION public._price(p numeric, p_currency text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$ SELECT CASE WHEN p IS NOT NULL THEN coalesce(p_currency || ' ', '') || to_char(p, 'FM999999990.00') END $$;

/**
 * What a stay of this type costs for [arrival, departure), and whether it may
 * be sold: total (NULL if a night has no price), each night, the minimum stay
 * from that arrival, closed nights, and the problem in words (or NULL).
 */
CREATE FUNCTION public._quote(p_property uuid, p_type text, p_arrival date, p_departure date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  t public.room_types%ROWTYPE;
  v_nights jsonb;
  v_total numeric;
  v_priced boolean;
  v_closed jsonb;
  v_min int;
  v_count int := p_departure - p_arrival;
BEGIN
  SELECT * INTO t FROM public.room_types WHERE property_id = p_property AND code = p_type;
  IF NOT FOUND OR v_count < 1 THEN RETURN NULL; END IF;
  SELECT jsonb_agg(jsonb_build_object('night', n.night, 'price', coalesce(r.price, t.base_price), 'closed', coalesce(r.closed, false)) ORDER BY n.night),
         sum(coalesce(r.price, t.base_price)),
         bool_and(coalesce(r.price, t.base_price) IS NOT NULL),
         coalesce(jsonb_agg(n.night ORDER BY n.night) FILTER (WHERE r.closed), '[]'::jsonb)
    INTO v_nights, v_total, v_priced, v_closed
    FROM (SELECT d::date AS night FROM generate_series(p_arrival, p_departure - 1, interval '1 day') d) n
    LEFT JOIN public.rates r ON r.property_id = p_property AND r.type_code = p_type AND r.night = n.night;
  v_min := coalesce((SELECT min_stay FROM public.rates WHERE property_id = p_property AND type_code = p_type AND night = p_arrival), t.base_min_stay);
  RETURN jsonb_build_object(
    'type_code', t.code,
    'nights', v_count,
    'currency', (SELECT currency FROM public.properties WHERE id = p_property),
    'total', CASE WHEN v_priced THEN v_total END,
    'per_night', v_nights,
    'min_stay', v_min,
    'closed_nights', v_closed,
    'problem', CASE
      WHEN jsonb_array_length(v_closed) > 0 THEN
        'Not available on ' || (SELECT string_agg(to_char(value::date, 'FMDD Mon'), ', ') FROM jsonb_array_elements_text(v_closed))
      WHEN v_count < v_min THEN 'Minimum stay is ' || v_min || ' nights for this arrival'
    END);
END;
$$;

-- Booking: price, source, booking number

CREATE FUNCTION public._book(p_property uuid, p jsonb, p_channel text, p_who text, p_public boolean) RETURNS bigint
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
    SELECT number INTO v_room FROM public.rooms
     WHERE property_id = p_property AND type_code = v_type AND public._room_free(p_property, number, v_arrival, v_departure, NULL)
     ORDER BY number LIMIT 1;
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

CREATE OR REPLACE FUNCTION public.pms_book(p_property uuid, p jsonb) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM public._need(p_property, ARRAY['owner', 'manager', 'front_desk']);
  RETURN public._book(p_property, p, coalesce(public._channel(p->>'source'), 'front_desk'), public._who(p_property), false);
END;
$$;

CREATE OR REPLACE FUNCTION public.pms_public_book(p_slug text, p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_property uuid;
  v_id bigint;
BEGIN
  SELECT id INTO v_property FROM public.properties WHERE slug = p_slug;
  IF v_property IS NULL THEN RAISE EXCEPTION 'This hotel isn''t taking bookings here.' USING ERRCODE = 'P0002'; END IF;
  IF public._clean(p->'guests'->0->>'email', 200) IS NULL THEN
    RAISE EXCEPTION 'Add your email, so we can send the confirmation.' USING ERRCODE = 'P0001';
  END IF;
  -- A guest picks a type, never a room.
  v_id := public._book(v_property, p - 'room' - 'etd' - 'total_price' - 'source_reference' - 'payment_note', 'website', 'Guest (website)', true);
  RETURN (SELECT jsonb_build_object('reference', r.reference, 'arrival', r.arrival, 'departure', r.departure, 'type_code', r.type_code, 'total_price', r.total_price, 'currency', r.currency,
                                    'guest', (SELECT full_name FROM public.guests WHERE reservation_id = r.id ORDER BY position LIMIT 1))
            FROM public.reservations r WHERE r.id = v_id);
END;
$$;

DROP FUNCTION public._book(uuid, jsonb, text, text);

-- Changing a stay: also its source, booking number, price and payment note

CREATE OR REPLACE FUNCTION public.pms_edit(p_id bigint, p jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  r public.reservations%ROWTYPE;
  c record;
  v_who text;
  v_arrival date;
  v_departure date;
  v_room text;
  v_type text;
  v_eta time;
  v_etd time;
  v_adults int;
  v_kids int;
  v_requests text;
  v_what text[] := '{}';
  v_biz text[] := '{}';
  v_channel text;
  v_srcref text;
  v_price numeric;
  v_note text;
  v_currency text;
  v_guests jsonb;
  v_old record;
  v_before text;
  v_after text;
  g jsonb;
  i int := 0;
BEGIN
  SELECT property_id INTO r.property_id FROM public.reservations WHERE id = p_id;
  IF r.property_id IS NULL THEN RAISE EXCEPTION 'That reservation doesn''t exist.' USING ERRCODE = 'P0002'; END IF;
  PERFORM public._need(r.property_id, ARRAY['owner', 'manager', 'front_desk']);
  v_who := public._who(r.property_id);
  PERFORM public._lock(r.property_id);
  SELECT * INTO r FROM public.reservations WHERE id = p_id FOR UPDATE;
  IF p ? 'version' AND public._int(p->'version', NULL) IS DISTINCT FROM r.version THEN
    RAISE EXCEPTION 'Someone else changed this stay. It has been reloaded.' USING ERRCODE = 'PT409';
  END IF;
  IF r.status NOT IN ('confirmed', 'checked_in') THEN RAISE EXCEPTION 'A closed stay can''t be changed.' USING ERRCODE = 'P0001'; END IF;
  SELECT * INTO c FROM public._clock(r.property_id);

  v_arrival := CASE WHEN p ? 'arrival' THEN public._date(p->>'arrival') ELSE r.arrival END;
  v_departure := CASE WHEN p ? 'departure' THEN public._date(p->>'departure') ELSE r.departure END;
  IF v_arrival IS NULL OR v_departure IS NULL OR v_departure <= v_arrival THEN
    RAISE EXCEPTION 'The departure must be after the arrival.' USING ERRCODE = 'P0001';
  END IF;
  IF r.status = 'checked_in' AND v_arrival <> r.arrival THEN RAISE EXCEPTION 'The guest is in: only the departure can move.' USING ERRCODE = 'P0001'; END IF;
  IF r.status = 'confirmed' AND v_arrival <> r.arrival AND v_arrival < c.today THEN
    RAISE EXCEPTION 'The arrival can''t move into the past.' USING ERRCODE = 'P0001';
  END IF;
  IF v_departure < c.today THEN RAISE EXCEPTION 'The departure can''t be in the past.' USING ERRCODE = 'P0001'; END IF;
  v_room := CASE WHEN p ? 'room' THEN upper(public._clean(p->>'room', 10)) ELSE r.room END;
  IF v_room IS NULL THEN RAISE EXCEPTION 'A stay needs a room.' USING ERRCODE = 'P0001'; END IF;
  SELECT type_code INTO v_type FROM public.rooms WHERE property_id = r.property_id AND number = v_room;
  IF v_type IS NULL THEN RAISE EXCEPTION 'Room % doesn''t exist.', v_room USING ERRCODE = 'P0001'; END IF;
  IF NOT public._room_free(r.property_id, v_room, v_arrival, v_departure, p_id) THEN
    RAISE EXCEPTION 'Room % is taken on those nights.', v_room USING ERRCODE = 'P0001';
  END IF;
  v_eta := CASE WHEN p ? 'eta' THEN public._time(p->>'eta', 'The arrival time must look like 15:30.') ELSE r.eta END;
  v_etd := CASE WHEN p ? 'etd' THEN public._time(p->>'etd', 'The departure time must look like 10:30.') ELSE r.etd END;
  v_adults := public._int(p->'adults', r.adults);
  v_kids := public._int(p->'kids', r.kids);
  IF v_adults IS NULL OR v_kids IS NULL OR NOT (v_adults BETWEEN 1 AND 6) OR NOT (v_kids BETWEEN 0 AND 4) THEN
    RAISE EXCEPTION '1–6 adults and 0–4 children.' USING ERRCODE = 'P0001';
  END IF;
  v_requests := CASE WHEN p ? 'requests' THEN public._clean(p->>'requests', 1000) ELSE r.requests END;
  -- What the hotel keeps for itself (Hestia isn't told: no webhook for these alone).
  v_channel := CASE WHEN p ? 'source' THEN coalesce(public._channel(p->>'source'), r.channel) ELSE r.channel END;
  v_srcref := CASE WHEN p ? 'source_reference' THEN public._clean(p->>'source_reference', 60) ELSE r.source_reference END;
  v_note := CASE WHEN p ? 'payment_note' THEN public._clean(p->>'payment_note', 500) ELSE r.payment_note END;
  v_price := CASE WHEN p ? 'total_price' THEN public._money(p->'total_price', 'The price must be a number, like 240 or 240.50.') ELSE r.total_price END;
  IF p->>'reprice' = 'true' THEN v_price := (public._quote(r.property_id, v_type, v_arrival, v_departure)->>'total')::numeric; END IF;
  SELECT coalesce(r.currency, currency) INTO v_currency FROM public.properties WHERE id = r.property_id;

  IF v_room IS DISTINCT FROM r.room THEN v_what := v_what || ('room ' || coalesce(r.room, 'none') || ' → ' || v_room); END IF;
  IF v_arrival <> r.arrival OR v_departure <> r.departure THEN
    v_what := v_what || ('dates ' || r.arrival || ' → ' || r.departure || ' became ' || v_arrival || ' → ' || v_departure);
  END IF;
  IF v_eta IS DISTINCT FROM r.eta THEN v_what := v_what || ('ETA ' || coalesce(public._hm(r.eta), 'none') || ' → ' || coalesce(public._hm(v_eta), 'none')); END IF;
  IF v_etd IS DISTINCT FROM r.etd THEN v_what := v_what || ('ETD ' || coalesce(public._hm(r.etd), 'none') || ' → ' || coalesce(public._hm(v_etd), 'none')); END IF;
  IF v_adults <> r.adults OR v_kids <> r.kids THEN v_what := v_what || ('party ' || r.adults || '+' || r.kids || ' → ' || v_adults || '+' || v_kids); END IF;
  IF v_requests IS DISTINCT FROM r.requests THEN v_what := v_what || 'requests'::text; END IF;
  IF v_channel IS DISTINCT FROM r.channel THEN v_biz := v_biz || ('source ' || r.channel || ' → ' || v_channel); END IF;
  IF v_srcref IS DISTINCT FROM r.source_reference THEN v_biz := v_biz || ('booking number ' || coalesce(v_srcref, 'none')); END IF;
  IF v_price IS DISTINCT FROM r.total_price THEN
    v_biz := v_biz || ('price ' || coalesce(public._price(r.total_price, v_currency), 'none') || ' → ' || coalesce(public._price(v_price, v_currency), 'none'));
  END IF;
  IF v_note IS DISTINCT FROM r.payment_note THEN v_biz := v_biz || 'payment note'::text; END IF;

  UPDATE public.reservations
     SET room = v_room, type_code = v_type, arrival = v_arrival, departure = v_departure, eta = v_eta, etd = v_etd,
         adults = v_adults, kids = v_kids, requests = v_requests,
         channel = v_channel, source_reference = v_srcref, total_price = v_price, payment_note = v_note, currency = v_currency
   WHERE id = p_id;

  IF p ? 'guests' THEN
    v_guests := public._check_guests(p->'guests');
    SELECT string_agg(full_name || '|' || coalesce(email, '') || '|' || coalesce(phone, ''), ';' ORDER BY position) INTO v_before
      FROM public.guests WHERE reservation_id = p_id;
    -- Keep each guest's id where the position is kept, so Hestia keeps the same guest.
    FOR g IN SELECT value FROM jsonb_array_elements(v_guests) LOOP
      i := i + 1;
      SELECT id INTO v_old FROM public.guests WHERE reservation_id = p_id ORDER BY position OFFSET i - 1 LIMIT 1;
      IF FOUND THEN
        UPDATE public.guests SET full_name = g->>'full_name', email = g->>'email', phone = g->>'phone', position = i WHERE id = v_old.id;
      ELSE
        INSERT INTO public.guests (property_id, reservation_id, position, full_name, email, phone)
        VALUES (r.property_id, p_id, i, g->>'full_name', g->>'email', g->>'phone');
      END IF;
    END LOOP;
    DELETE FROM public.guests WHERE reservation_id = p_id AND position > i;
    SELECT string_agg(full_name || '|' || coalesce(email, '') || '|' || coalesce(phone, ''), ';' ORDER BY position) INTO v_after
      FROM public.guests WHERE reservation_id = p_id;
    IF v_before IS DISTINCT FROM v_after THEN v_what := v_what || 'guests'::text; END IF;
  END IF;

  IF cardinality(v_what) + cardinality(v_biz) = 0 THEN RETURN; END IF;
  PERFORM public._note(p_id, v_who, 'Changed ' || array_to_string(v_what || v_biz, ', '));
  IF cardinality(v_what) > 0 THEN
    PERFORM public._changed(p_id, 'reservation.updated', array_to_string(v_what, ', '));
  ELSE
    UPDATE public.reservations SET version = version + 1, updated_at = clock_timestamp() WHERE id = p_id;
  END IF;
END;
$$;

-- Settings: the hotel's currency

CREATE OR REPLACE FUNCTION public.pms_settings(p_property uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM public._need(p_property, ARRAY['owner', 'manager']);
  RETURN (SELECT jsonb_build_object('hotel_name', name, 'slug', slug, 'time_zone', time_zone, 'check_in_from', public._hm(check_in_from),
                                    'check_out_by', public._hm(check_out_by), 'turndown_from', public._hm(turndown_from), 'webhook_url', webhook_url, 'currency', currency)
            FROM public.properties WHERE id = p_property);
END;
$$;

CREATE OR REPLACE FUNCTION public.pms_save_settings(p_property uuid, p jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_name text;
  v_url text;
BEGIN
  PERFORM public._need(p_property, ARRAY['owner', 'manager']);
  IF p ? 'hotel_name' THEN
    v_name := public._clean(p->>'hotel_name', 81);
    IF v_name IS NULL OR char_length(v_name) > 80 THEN RAISE EXCEPTION 'The hotel name must be 1 to 80 characters.' USING ERRCODE = 'P0001'; END IF;
    UPDATE public.properties SET name = v_name WHERE id = p_property;
  END IF;
  IF p ? 'time_zone' THEN
    IF NOT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = p->>'time_zone') THEN
      RAISE EXCEPTION '"%" isn''t a time zone (for example Europe/Zurich).', p->>'time_zone' USING ERRCODE = 'P0001';
    END IF;
    UPDATE public.properties SET time_zone = p->>'time_zone' WHERE id = p_property;
  END IF;
  IF p ? 'currency' THEN
    IF upper(btrim(coalesce(p->>'currency', ''))) !~ '^[A-Z]{3}$' THEN RAISE EXCEPTION 'A currency is three letters, like CHF or EUR.' USING ERRCODE = 'P0001'; END IF;
    UPDATE public.properties SET currency = upper(btrim(p->>'currency')) WHERE id = p_property;
  END IF;
  IF p ? 'check_in_from' THEN UPDATE public.properties SET check_in_from = coalesce(public._time(p->>'check_in_from', 'Times look like 18:00.'), check_in_from) WHERE id = p_property; END IF;
  IF p ? 'check_out_by' THEN UPDATE public.properties SET check_out_by = coalesce(public._time(p->>'check_out_by', 'Times look like 18:00.'), check_out_by) WHERE id = p_property; END IF;
  IF p ? 'turndown_from' THEN UPDATE public.properties SET turndown_from = coalesce(public._time(p->>'turndown_from', 'Times look like 18:00.'), turndown_from) WHERE id = p_property; END IF;
  IF p ? 'webhook_url' THEN
    v_url := btrim(coalesce(p->>'webhook_url', ''));
    IF v_url <> '' AND (char_length(v_url) > 500 OR v_url !~ '^(https://[^/\s]+|http://(localhost|127\.0\.0\.1)(:\d+)?)(/\S*)?$') THEN
      RAISE EXCEPTION 'The webhook address must use https:// (http:// only for localhost).' USING ERRCODE = 'P0001';
    END IF;
    UPDATE public.properties SET webhook_url = v_url WHERE id = p_property;
    -- Everything waiting goes now.
    IF v_url <> '' THEN UPDATE public.deliveries SET next_at = now() WHERE property_id = p_property AND state = 'pending'; END IF;
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- Rates

/** A price for the front desk while booking (NULL for impossible dates). */
CREATE FUNCTION public.pms_quote(p_property uuid, p_type text, p_arrival date, p_departure date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM public._need(p_property, ARRAY['owner', 'manager', 'front_desk']);
  IF p_arrival IS NULL OR p_departure IS NULL OR p_departure <= p_arrival OR p_departure > p_arrival + 30 THEN RETURN NULL; END IF;
  RETURN public._quote(p_property, upper(p_type), p_arrival, p_departure);
END;
$$;

/**
 * Change many nights at once:
 * {"types": ["DBL"], "from": "2027-01-01", "to": "2027-01-31", "weekdays": [5, 6] (ISO, 1 = Monday; default all),
 *  "price": 180 | null (null = back to the standard price), "min_stay": 2 | null, "closed": true | false}.
 * Only the keys given change. Returns the number of nights written.
 */
CREATE FUNCTION public.pms_set_rates(p_property uuid, p jsonb) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  c record;
  v_from date := public._date(p->>'from');
  v_to date := public._date(p->>'to');
  v_types text[];
  v_days int[];
  v_price numeric;
  v_min int;
  v_closed boolean := false;
  v_count int;
BEGIN
  PERFORM public._need(p_property, ARRAY['owner', 'manager']);
  SELECT * INTO c FROM public._clock(p_property);
  IF v_from IS NULL OR v_to IS NULL OR v_to < v_from THEN RAISE EXCEPTION 'Pick the first and the last night.' USING ERRCODE = 'P0001'; END IF;
  IF v_from < c.today THEN RAISE EXCEPTION 'Past nights can''t be changed.' USING ERRCODE = 'P0001'; END IF;
  IF v_to > c.today + 730 THEN RAISE EXCEPTION 'Rates go up to two years ahead.' USING ERRCODE = 'P0001'; END IF;
  IF jsonb_typeof(p->'types') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Pick at least one room type.' USING ERRCODE = 'P0001'; END IF;
  SELECT array_agg(DISTINCT upper(t.v)) INTO v_types FROM jsonb_array_elements_text(p->'types') AS t(v);
  IF v_types IS NULL THEN RAISE EXCEPTION 'Pick at least one room type.' USING ERRCODE = 'P0001'; END IF;
  IF EXISTS (SELECT 1 FROM unnest(v_types) AS u(code) WHERE NOT EXISTS (SELECT 1 FROM public.room_types rt WHERE rt.property_id = p_property AND rt.code = u.code)) THEN
    RAISE EXCEPTION 'Unknown room type.' USING ERRCODE = 'P0001';
  END IF;
  IF p ? 'weekdays' THEN
    IF jsonb_typeof(p->'weekdays') IS DISTINCT FROM 'array' OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(p->'weekdays') AS w(v) WHERE w.v !~ '^[1-7]$') THEN
      RAISE EXCEPTION 'Days of the week are 1 (Monday) to 7 (Sunday).' USING ERRCODE = 'P0001';
    END IF;
    SELECT array_agg(w.v::int) INTO v_days FROM jsonb_array_elements_text(p->'weekdays') AS w(v);
    IF v_days IS NULL THEN RAISE EXCEPTION 'Pick at least one day of the week.' USING ERRCODE = 'P0001'; END IF;
  ELSE
    v_days := ARRAY[1, 2, 3, 4, 5, 6, 7];
  END IF;
  IF NOT (p ? 'price' OR p ? 'min_stay' OR p ? 'closed') THEN RAISE EXCEPTION 'Nothing to change.' USING ERRCODE = 'P0001'; END IF;
  IF p ? 'price' THEN v_price := public._money(p->'price', 'The price must be a number, like 180 or 180.50.'); END IF;
  IF p ? 'min_stay' AND p->'min_stay' <> 'null'::jsonb THEN
    v_min := public._int(p->'min_stay', NULL);
    IF v_min IS NULL OR v_min NOT BETWEEN 1 AND 30 THEN RAISE EXCEPTION 'The minimum stay is 1 to 30 nights.' USING ERRCODE = 'P0001'; END IF;
  END IF;
  IF p ? 'closed' THEN
    IF jsonb_typeof(p->'closed') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'Closed is true or false.' USING ERRCODE = 'P0001'; END IF;
    v_closed := (p->>'closed')::boolean;
  END IF;

  PERFORM public._lock(p_property);
  INSERT INTO public.rates AS x (property_id, type_code, night, price, min_stay, closed)
  SELECT p_property, tc, d::date, v_price, v_min, v_closed
    FROM unnest(v_types) AS tc, generate_series(v_from, v_to, interval '1 day') AS d
   WHERE extract(isodow FROM d)::int = ANY (v_days)
  ON CONFLICT (property_id, type_code, night) DO UPDATE SET
    price = CASE WHEN p ? 'price' THEN excluded.price ELSE x.price END,
    min_stay = CASE WHEN p ? 'min_stay' THEN excluded.min_stay ELSE x.min_stay END,
    closed = CASE WHEN p ? 'closed' THEN excluded.closed ELSE x.closed END;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  -- A night back to the standard needs no row.
  DELETE FROM public.rates WHERE property_id = p_property AND price IS NULL AND min_stay IS NULL AND NOT closed;
  RETURN v_count;
END;
$$;

/** Standard price and minimum stay of each type: [{"code": "DBL", "base_price": 160, "base_min_stay": 1}]. */
CREATE FUNCTION public.pms_set_base_rates(p_property uuid, p jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  t jsonb;
  v_min int;
BEGIN
  PERFORM public._need(p_property, ARRAY['owner', 'manager']);
  IF jsonb_typeof(p) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Expected a list of room types.' USING ERRCODE = 'P0001'; END IF;
  FOR t IN SELECT value FROM jsonb_array_elements(p) LOOP
    v_min := public._int(t->'base_min_stay', 1);
    IF v_min IS NULL OR v_min NOT BETWEEN 1 AND 30 THEN RAISE EXCEPTION 'The minimum stay is 1 to 30 nights.' USING ERRCODE = 'P0001'; END IF;
    UPDATE public.room_types
       SET base_price = public._money(t->'base_price', 'The price must be a number, like 180 or 180.50.'), base_min_stay = v_min
     WHERE property_id = p_property AND code = upper(t->>'code');
    IF NOT FOUND THEN RAISE EXCEPTION 'Unknown room type "%".', t->>'code' USING ERRCODE = 'P0001'; END IF;
  END LOOP;
END;
$$;

/** The rates calendar: for each type and night, the price, minimum stay, closed, and rooms booked. */
CREATE FUNCTION public.pms_rate_grid(p_property uuid, p_from date, p_days int) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE c record;
BEGIN
  PERFORM public._need(p_property, ARRAY['owner', 'manager', 'front_desk']);
  IF p_from IS NULL OR p_days IS NULL OR p_days NOT BETWEEN 1 AND 62 THEN RAISE EXCEPTION 'Show 1 to 62 nights.' USING ERRCODE = 'P0001'; END IF;
  SELECT * INTO c FROM public._clock(p_property);
  RETURN jsonb_build_object(
    'currency', (SELECT currency FROM public.properties WHERE id = p_property),
    'today', c.today,
    'from', p_from,
    'days', p_days,
    'types', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'code', t.code, 'name', t.name, 'max_guests', t.max_guests, 'base_price', t.base_price, 'base_min_stay', t.base_min_stay,
               'rooms', (SELECT count(*) FROM public.rooms rm WHERE rm.property_id = p_property AND rm.type_code = t.code),
               'nights', (
                 SELECT jsonb_agg(jsonb_build_object(
                          'night', d::date,
                          'price', coalesce(r.price, t.base_price),
                          'own_price', r.price IS NOT NULL,
                          'min_stay', coalesce(r.min_stay, t.base_min_stay),
                          'closed', coalesce(r.closed, false),
                          'booked', (SELECT count(*) FROM public.reservations s
                                      WHERE s.property_id = p_property AND s.type_code = t.code AND s.status IN ('confirmed', 'checked_in')
                                        AND s.arrival <= d::date AND s.departure > d::date))
                        ORDER BY d)
                   FROM generate_series(p_from, p_from + p_days - 1, interval '1 day') AS d
                   LEFT JOIN public.rates r ON r.property_id = p_property AND r.type_code = t.code AND r.night = d::date))
             ORDER BY t.name)
        FROM public.room_types t WHERE t.property_id = p_property), '[]'::jsonb));
END;
$$;

/** Rooms of each type free for the nights asked, with the price and whether it can be booked (the booking page). */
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
                  WHERE r.property_id = v.id AND r.type_code = t.code AND public._room_free(v.id, r.number, p_arrival, p_departure, NULL)) END,
               'quote', CASE WHEN p_arrival IS NULL THEN NULL ELSE public._quote(v.id, t.code, p_arrival, p_departure) - 'per_night' END)
             ORDER BY t.name)
        FROM public.room_types t WHERE t.property_id = v.id), '[]'::jsonb));
END;
$$;

-- ---------------------------------------------------------------------------
-- Reading and rights

ALTER TABLE public.rates ENABLE ROW LEVEL SECURITY;
CREATE POLICY rates_read ON public.rates FOR SELECT TO authenticated USING (public._role(property_id) IS NOT NULL);
REVOKE ALL ON public.rates FROM anon, authenticated;
GRANT SELECT ON public.rates TO authenticated;

REVOKE EXECUTE ON FUNCTION public._money(jsonb, text), public._channel(text), public._price(numeric, text),
  public._quote(uuid, text, date, date), public._book(uuid, jsonb, text, text, boolean) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public.pms_quote(uuid, text, date, date), public.pms_set_rates(uuid, jsonb), public.pms_set_base_rates(uuid, jsonb), public.pms_rate_grid(uuid, date, int)
TO authenticated;
