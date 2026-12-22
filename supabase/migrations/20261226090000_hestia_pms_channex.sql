-- Hestia PMS, step 7: Channex, for Booking.com, Expedia and Airbnb.
--
-- Channex (a channel manager) sells the hotel on the booking sites. The PMS
-- tells it what can be sold (ARI: availability, price, minimum stay, closed)
-- and takes its bookings. The hotel connects Booking.com, Expedia and Airbnb
-- in Channex.
--
-- Out: any change that moves ARI marks a date range of a room type "dirty"
-- (channex_dirty, written by triggers in the same transaction). The server's
-- heartbeat takes each hotel's dirty ranges (pms_channex_claim), reads the
-- values (pms_channex_ari) and posts them to Channex, then clears what it
-- sent (pms_channex_pushed). Nothing is sent on a timer.
--
-- In: the server reads Channex's booking revision feed and applies each
-- revision once (pms_channex_revision): new, modified, cancelled. A booking
-- is always taken, even with no room free (the front desk gives it a room).
-- Only then is the revision acknowledged in Channex.

ALTER TABLE public.properties
  ADD COLUMN channex_property_id text UNIQUE,
  ADD COLUMN channex_connected_at timestamptz,
  ADD COLUMN channex_pushed_at timestamptz,
  ADD COLUMN channex_full_at timestamptz,
  ADD COLUMN channex_retry_at timestamptz,
  ADD COLUMN channex_busy_until timestamptz,
  ADD COLUMN channex_error text;

ALTER TABLE public.room_types
  ADD COLUMN channex_room_type_id text,
  ADD COLUMN channex_rate_plan_id text;
CREATE UNIQUE INDEX room_types_channex ON public.room_types (channex_room_type_id) WHERE channex_room_type_id IS NOT NULL;

ALTER TABLE public.reservations
  ADD COLUMN channex_booking_id text,
  ADD COLUMN channex_room_index int;
CREATE UNIQUE INDEX reservations_channex ON public.reservations (property_id, channex_booking_id, channex_room_index) WHERE channex_booking_id IS NOT NULL;

CREATE TABLE public.channex_dirty (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  property_id uuid NOT NULL REFERENCES public.properties(id) ON DELETE CASCADE,
  type_code   text NOT NULL,
  date_from   date NOT NULL,
  date_to     date NOT NULL,
  CHECK (date_to >= date_from)
);
CREATE INDEX channex_dirty_property ON public.channex_dirty (property_id, id);

-- Each revision Channex sent, and what became of it. Guests' details are not kept here.
CREATE TABLE public.channex_revisions (
  id           text PRIMARY KEY,
  property_id  uuid REFERENCES public.properties(id) ON DELETE CASCADE,
  booking_id   text,
  status       text,
  ota_name     text,
  ota_code     text,
  arrival      date,
  departure    date,
  rooms        int,
  amount       text,
  currency     text,
  state        text NOT NULL DEFAULT 'failed' CHECK (state IN ('applied', 'failed')),
  error        text,
  attempts     int NOT NULL DEFAULT 0,
  next_at      timestamptz NOT NULL DEFAULT now(),
  received_at  timestamptz NOT NULL DEFAULT now(),
  applied_at   timestamptz,
  acked_at     timestamptz
);
CREATE INDEX channex_revisions_property ON public.channex_revisions (property_id, received_at DESC);

ALTER TABLE public.channex_dirty ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.channex_revisions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.channex_dirty, public.channex_revisions FROM anon, authenticated;

-- How far ahead Channex is told (its default inventory window).
CREATE FUNCTION public._channex_days() RETURNS int LANGUAGE sql IMMUTABLE AS $$ SELECT 500 $$;

/** Mark a room type's nights [p_from, p_to] for Channex, if the hotel is connected. */
CREATE FUNCTION public._channex_mark(p_property uuid, p_type text, p_from date, p_to date) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_today date;
BEGIN
  IF p_type IS NULL OR p_from IS NULL OR p_to IS NULL THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.properties WHERE id = p_property AND channex_property_id IS NOT NULL) THEN RETURN; END IF;
  v_today := (SELECT today FROM public._clock(p_property));
  p_from := greatest(p_from, v_today);
  p_to := least(p_to, v_today + public._channex_days());
  IF p_to < p_from THEN RETURN; END IF;
  INSERT INTO public.channex_dirty (property_id, type_code, date_from, date_to) VALUES (p_property, p_type, p_from, p_to);
END;
$$;

CREATE FUNCTION public._channex_mark_all(p_property uuid, p_type text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT public._channex_mark(p_property, p_type, (SELECT today FROM public._clock(p_property)), (SELECT today FROM public._clock(p_property)) + public._channex_days());
$$;

-- ---------------------------------------------------------------------------
-- What moves ARI

CREATE FUNCTION public._channex_reservation_changed() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    PERFORM public._channex_mark(OLD.property_id, OLD.type_code, OLD.arrival, OLD.departure - 1);
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    PERFORM public._channex_mark(NEW.property_id, NEW.type_code, NEW.arrival, NEW.departure - 1);
  END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER reservations_channex AFTER INSERT OR DELETE OR UPDATE OF type_code, arrival, departure, status ON public.reservations
FOR EACH ROW EXECUTE FUNCTION public._channex_reservation_changed();

CREATE FUNCTION public._channex_rate_changed() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN PERFORM public._channex_mark(OLD.property_id, OLD.type_code, OLD.night, OLD.night); END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN PERFORM public._channex_mark(NEW.property_id, NEW.type_code, NEW.night, NEW.night); END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER rates_channex AFTER INSERT OR UPDATE OR DELETE ON public.rates
FOR EACH ROW EXECUTE FUNCTION public._channex_rate_changed();

CREATE FUNCTION public._channex_type_changed() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.base_price IS DISTINCT FROM OLD.base_price OR NEW.base_min_stay IS DISTINCT FROM OLD.base_min_stay THEN
    PERFORM public._channex_mark_all(NEW.property_id, NEW.code);
  END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER room_types_channex AFTER UPDATE ON public.room_types
FOR EACH ROW EXECUTE FUNCTION public._channex_type_changed();

CREATE FUNCTION public._channex_room_changed() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN PERFORM public._channex_mark_all(NEW.property_id, NEW.type_code);
  ELSIF TG_OP = 'DELETE' THEN PERFORM public._channex_mark_all(OLD.property_id, OLD.type_code);
  ELSIF NEW.out_of_order IS DISTINCT FROM OLD.out_of_order OR NEW.type_code IS DISTINCT FROM OLD.type_code THEN
    PERFORM public._channex_mark_all(NEW.property_id, NEW.type_code);
    IF NEW.type_code IS DISTINCT FROM OLD.type_code THEN PERFORM public._channex_mark_all(OLD.property_id, OLD.type_code); END IF;
  END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER rooms_channex AFTER INSERT OR DELETE OR UPDATE OF out_of_order, type_code ON public.rooms
FOR EACH ROW EXECUTE FUNCTION public._channex_room_changed();

-- ---------------------------------------------------------------------------
-- The values

/**
 * Per night of [p_from, p_to] for one room type: availability (rooms that
 * aren't out of order, less stays of the type, assigned or not), rate (the
 * night's, else the standard price), min_stay, stop_sell (closed, or no price).
 */
CREATE FUNCTION public.pms_channex_ari(p_property uuid, p_type text, p_from date, p_to date) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH t AS (SELECT * FROM public.room_types WHERE property_id = p_property AND code = p_type),
       n AS (SELECT d::date AS night FROM generate_series(p_from, least(p_to, p_from + 730), interval '1 day') d),
       sellable AS (SELECT count(*)::int AS rooms FROM public.rooms WHERE property_id = p_property AND type_code = p_type AND NOT out_of_order)
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'night', n.night,
           'availability', greatest(0, (SELECT rooms FROM sellable) - (
              SELECT count(*) FROM public.reservations s
               WHERE s.property_id = p_property AND s.type_code = p_type AND s.status IN ('confirmed', 'checked_in')
                 AND s.arrival <= n.night AND s.departure > n.night)),
           'rate', coalesce(r.price, t.base_price),
           'min_stay', coalesce(r.min_stay, t.base_min_stay, 1),
           'stop_sell', coalesce(r.closed, false) OR coalesce(r.price, t.base_price, 0) <= 0
         ) ORDER BY n.night), '[]'::jsonb)
    FROM n CROSS JOIN t
    LEFT JOIN public.rates r ON r.property_id = p_property AND r.type_code = p_type AND r.night = n.night;
$$;

/**
 * Hotels with something to send, each held for two minutes: [{property_id,
 * channex_property_id, max_id, types: [{type_code, room_type_id, rate_plan_id,
 * date_from, date_to}]}]. One range per room type, from the earliest to the
 * latest dirty night.
 */
CREATE FUNCTION public.pms_channex_claim() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  out jsonb := '[]'::jsonb;
  p record;
BEGIN
  FOR p IN
    SELECT pr.id, pr.channex_property_id FROM public.properties pr
     WHERE pr.channex_property_id IS NOT NULL
       AND (pr.channex_retry_at IS NULL OR pr.channex_retry_at <= now())
       AND (pr.channex_busy_until IS NULL OR pr.channex_busy_until <= now())
       AND EXISTS (SELECT 1 FROM public.channex_dirty d WHERE d.property_id = pr.id)
     FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE public.properties SET channex_busy_until = now() + interval '2 minutes' WHERE id = p.id;
    out := out || jsonb_build_array(jsonb_build_object(
      'property_id', p.id,
      'channex_property_id', p.channex_property_id,
      'max_id', (SELECT max(id) FROM public.channex_dirty WHERE property_id = p.id),
      'types', (SELECT coalesce(jsonb_agg(jsonb_build_object('type_code', d.type_code, 'room_type_id', t.channex_room_type_id,
                                                             'rate_plan_id', t.channex_rate_plan_id, 'date_from', d.f, 'date_to', d.t)), '[]'::jsonb)
                  FROM (SELECT type_code, min(date_from) f, max(date_to) t FROM public.channex_dirty WHERE property_id = p.id GROUP BY type_code) d
                  JOIN public.room_types t ON t.property_id = p.id AND t.code = d.type_code
                 WHERE t.channex_room_type_id IS NOT NULL)));
  END LOOP;
  RETURN out;
END;
$$;

/** Sent: clear what was sent (rows up to p_max_id; newer ones wait for the next beat). */
CREATE FUNCTION public.pms_channex_pushed(p_property uuid, p_max_id bigint) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  DELETE FROM public.channex_dirty WHERE property_id = p_property AND id <= p_max_id;
  UPDATE public.properties SET channex_pushed_at = now(), channex_busy_until = NULL, channex_retry_at = NULL, channex_error = NULL WHERE id = p_property;
$$;

/** Not sent: keep the ranges, try again after p_wait_s seconds. */
CREATE FUNCTION public.pms_channex_push_failed(p_property uuid, p_error text, p_wait_s int) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE public.properties
     SET channex_error = left(coalesce(p_error, 'Failed.'), 500), channex_busy_until = NULL,
         channex_retry_at = now() + make_interval(secs => greatest(10, least(coalesce(p_wait_s, 60), 3600)))
   WHERE id = p_property;
$$;

-- ---------------------------------------------------------------------------
-- Connecting (owners and managers; the server talks to Channex)

/** What the server needs to set the hotel up in Channex. */
CREATE FUNCTION public.pms_channex_setup(p_property uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM public._need(p_property, ARRAY['owner', 'manager']);
  RETURN (SELECT jsonb_build_object(
            'name', p.name, 'currency', p.currency, 'time_zone', p.time_zone,
            'channex_property_id', p.channex_property_id,
            'types', coalesce((SELECT jsonb_agg(jsonb_build_object(
                         'code', t.code, 'name', t.name, 'max_guests', t.max_guests, 'base_price', t.base_price,
                         'rooms', (SELECT count(*) FROM public.rooms r WHERE r.property_id = t.property_id AND r.type_code = t.code),
                         'room_type_id', t.channex_room_type_id, 'rate_plan_id', t.channex_rate_plan_id) ORDER BY t.code)
                       FROM public.room_types t WHERE t.property_id = p.id), '[]'::jsonb))
            FROM public.properties p WHERE p.id = p_property);
END;
$$;

/**
 * Keep the Channex ids: {"property_id", "types": [{"code", "room_type_id",
 * "rate_plan_id"}]}. Everything ahead is then sent (a full sync).
 */
CREATE FUNCTION public.pms_channex_link(p_property uuid, p jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  x jsonb;
BEGIN
  PERFORM public._need(p_property, ARRAY['owner', 'manager']);
  PERFORM public._lock(p_property);
  IF coalesce(p->>'property_id', '') !~ '^[0-9a-f-]{36}$' THEN RAISE EXCEPTION 'Not a Channex property id.' USING ERRCODE = 'P0001'; END IF;
  UPDATE public.properties
     SET channex_property_id = p->>'property_id', channex_connected_at = coalesce(channex_connected_at, now()),
         channex_full_at = now(), channex_error = NULL, channex_retry_at = NULL
   WHERE id = p_property;
  FOR x IN SELECT value FROM jsonb_array_elements(coalesce(p->'types', '[]'::jsonb)) LOOP
    UPDATE public.room_types SET channex_room_type_id = x->>'room_type_id', channex_rate_plan_id = x->>'rate_plan_id'
     WHERE property_id = p_property AND code = x->>'code';
  END LOOP;
  PERFORM public._channex_mark_all(p_property, code) FROM public.room_types WHERE property_id = p_property AND channex_room_type_id IS NOT NULL;
END;
$$;

/** Send everything ahead again; at most once an hour. */
CREATE FUNCTION public.pms_channex_full_sync(p_property uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_last timestamptz;
BEGIN
  PERFORM public._need(p_property, ARRAY['owner', 'manager']);
  SELECT channex_full_at INTO v_last FROM public.properties WHERE id = p_property AND channex_property_id IS NOT NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'This hotel isn''t connected to Channex.' USING ERRCODE = 'P0001'; END IF;
  IF v_last > now() - interval '1 hour' THEN
    RAISE EXCEPTION 'Everything was sent at %. Changes go by themselves; send everything again after an hour.', to_char(v_last AT TIME ZONE 'UTC', 'HH24:MI "UTC"') USING ERRCODE = 'PT429';
  END IF;
  UPDATE public.properties SET channex_full_at = now(), channex_retry_at = NULL WHERE id = p_property;
  PERFORM public._channex_mark_all(p_property, code) FROM public.room_types WHERE property_id = p_property AND channex_room_type_id IS NOT NULL;
END;
$$;

/** Stop: nothing more is sent or taken. The property stays in Channex. */
CREATE FUNCTION public.pms_channex_disconnect(p_property uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM public._need(p_property, ARRAY['owner', 'manager']);
  PERFORM public._lock(p_property);
  UPDATE public.properties
     SET channex_property_id = NULL, channex_connected_at = NULL, channex_pushed_at = NULL, channex_full_at = NULL,
         channex_retry_at = NULL, channex_busy_until = NULL, channex_error = NULL
   WHERE id = p_property;
  UPDATE public.room_types SET channex_room_type_id = NULL, channex_rate_plan_id = NULL WHERE property_id = p_property;
  DELETE FROM public.channex_dirty WHERE property_id = p_property;
END;
$$;

/** The Channels page: link, what waits, the latest revisions. */
CREATE FUNCTION public.pms_channex_status(p_property uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM public._need(p_property, ARRAY['owner', 'manager']);
  RETURN (SELECT jsonb_build_object(
            'channex_property_id', p.channex_property_id,
            'connected_at', public._iso(p.channex_connected_at), 'pushed_at', public._iso(p.channex_pushed_at),
            'full_at', public._iso(p.channex_full_at), 'retry_at', public._iso(p.channex_retry_at), 'error', p.channex_error,
            'waiting', (SELECT count(*) FROM public.channex_dirty d WHERE d.property_id = p.id),
            'types', coalesce((SELECT jsonb_agg(jsonb_build_object('code', t.code, 'name', t.name,
                                 'rooms', (SELECT count(*) FROM public.rooms r WHERE r.property_id = t.property_id AND r.type_code = t.code),
                                 'room_type_id', t.channex_room_type_id, 'rate_plan_id', t.channex_rate_plan_id) ORDER BY t.code)
                                 FROM public.room_types t WHERE t.property_id = p.id), '[]'::jsonb),
            'revisions', coalesce((SELECT jsonb_agg(x ORDER BY x->>'received_at' DESC) FROM (
                SELECT jsonb_build_object('id', v.id, 'status', v.status, 'ota_name', v.ota_name, 'ota_code', v.ota_code,
                                          'arrival', v.arrival, 'departure', v.departure, 'rooms', v.rooms, 'amount', v.amount, 'currency', v.currency,
                                          'state', v.state, 'error', v.error, 'attempts', v.attempts,
                                          'received_at', public._iso(v.received_at), 'applied_at', public._iso(v.applied_at),
                                          'references', (SELECT jsonb_agg(s.reference ORDER BY s.channex_room_index) FROM public.reservations s
                                                          WHERE s.property_id = p.id AND s.channex_booking_id = v.booking_id)) x
                  FROM public.channex_revisions v WHERE v.property_id = p.id ORDER BY v.received_at DESC LIMIT 30) q), '[]'::jsonb))
            FROM public.properties p WHERE p.id = p_property);
END;
$$;

-- ---------------------------------------------------------------------------
-- Bookings from Channex (service role, from the heartbeat)

/** Channex's OTA name as the PMS's source. */
CREATE FUNCTION public._channex_source(p text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN lower(coalesce(p, '')) LIKE '%booking%' THEN 'booking_com'
              WHEN lower(coalesce(p, '')) LIKE '%expedia%' THEN 'expedia'
              WHEN lower(coalesce(p, '')) LIKE '%airbnb%' THEN 'airbnb'
              ELSE 'other' END;
$$;

/** The guests of one booked room: the room's own named guests, else the booker. */
CREATE FUNCTION public._channex_guests(p_rev jsonb, p_room jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE AS $$
  WITH c AS (SELECT p_rev->'customer' AS v),
       lead AS (SELECT jsonb_build_object(
                  'full_name', coalesce(nullif(btrim(concat_ws(' ', c.v->>'name', c.v->>'surname')), ''), 'Guest'),
                  'email', nullif(lower(btrim(c.v->>'mail')), ''),
                  'phone', nullif(btrim(c.v->>'phone'), '')) AS g FROM c),
       named AS (SELECT jsonb_agg(jsonb_build_object('full_name', btrim(concat_ws(' ', x->>'name', x->>'surname')))) AS gs
                   FROM jsonb_array_elements(coalesce(p_room->'guests', '[]'::jsonb)) x
                  WHERE btrim(concat_ws(' ', x->>'name', x->>'surname')) <> '')
  SELECT CASE
    WHEN named.gs IS NULL THEN jsonb_build_array(lead.g)
    -- The booker's email and phone go with the first named guest.
    ELSE jsonb_set(named.gs, '{0}', named.gs->0 || jsonb_build_object('email', lead.g->'email', 'phone', lead.g->'phone'))
  END
  FROM lead, named;
$$;

CREATE FUNCTION public._channex_set_guests(p_id bigint, p_guests jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  g jsonb;
  i int := 0;
  v_property uuid := (SELECT property_id FROM public.reservations WHERE id = p_id);
BEGIN
  DELETE FROM public.guests WHERE reservation_id = p_id;
  FOR g IN SELECT value FROM jsonb_array_elements(p_guests) LIMIT 6 LOOP
    i := i + 1;
    INSERT INTO public.guests (property_id, reservation_id, position, full_name, email, phone)
    VALUES (v_property, p_id, i, left(coalesce(nullif(g->>'full_name', ''), 'Guest'), 80), left(g->>'email', 120), left(g->>'phone', 40));
  END LOOP;
END;
$$;

/**
 * Apply one booking revision from Channex's feed. Returns 'applied',
 * 'duplicate' (already applied: acknowledge it again), 'not ours' (no hotel
 * here has that Channex property) or 'wait' (failed recently; not tried
 * again yet). A failure is kept with its reason and raised.
 */
CREATE FUNCTION public.pms_channex_revision(p jsonb) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_rev text := p->>'id';
  v_prop uuid;
  v_known public.channex_revisions%ROWTYPE;
  v_status text := lower(coalesce(p->>'status', ''));
  v_booking text := coalesce(p->>'booking_id', p->>'id');
  v_source text := public._channex_source(p->>'ota_name');
  v_who text := coalesce(nullif(p->>'ota_name', ''), 'Channex') || ' (Channex)';
  v_eta time;
  v_room jsonb;
  v_i int;
  v_type text;
  v_arrival date;
  v_departure date;
  v_adults int;
  v_kids int;
  v_res public.reservations%ROWTYPE;
  v_id bigint;
  v_no text;
  v_ref text;
  v_indexes int[] := '{}';
  v_error text;
BEGIN
  IF coalesce(v_rev, '') = '' THEN RAISE EXCEPTION 'A revision without an id.' USING ERRCODE = 'P0001'; END IF;
  SELECT id INTO v_prop FROM public.properties WHERE channex_property_id = p->>'property_id';
  IF v_prop IS NULL THEN RETURN 'not ours'; END IF;
  SELECT * INTO v_known FROM public.channex_revisions WHERE id = v_rev;
  IF FOUND AND v_known.state = 'applied' THEN RETURN 'duplicate'; END IF;
  IF FOUND AND v_known.next_at > now() THEN RETURN 'wait'; END IF;

  PERFORM public._lock(v_prop);
  BEGIN
    IF v_status NOT IN ('new', 'modified', 'cancelled') THEN RAISE EXCEPTION 'Unknown revision status "%".', v_status; END IF;
    BEGIN
      v_eta := CASE WHEN coalesce(p->>'arrival_hour', '') ~ '^\d{1,2}:\d{2}' THEN (p->>'arrival_hour')::time END;
    EXCEPTION WHEN others THEN v_eta := NULL;
    END;

    IF v_status = 'cancelled' THEN
      FOR v_res IN SELECT * FROM public.reservations WHERE property_id = v_prop AND channex_booking_id = v_booking AND status = 'confirmed' FOR UPDATE LOOP
        UPDATE public.reservations SET status = 'cancelled' WHERE id = v_res.id;
        PERFORM public._note(v_res.id, v_who, 'Cancelled by the guest on ' || coalesce(p->>'ota_name', 'the booking site'));
        PERFORM public._changed(v_res.id, 'reservation.cancelled', 'cancelled');
      END LOOP;
    ELSE
      v_i := -1;
      FOR v_room IN SELECT value FROM jsonb_array_elements(coalesce(p->'rooms', '[]'::jsonb)) LOOP
        v_i := v_i + 1;
        v_indexes := v_indexes || v_i;
        SELECT code INTO v_type FROM public.room_types WHERE property_id = v_prop AND channex_room_type_id = v_room->>'room_type_id';
        IF v_type IS NULL THEN
          RAISE EXCEPTION 'Room % of the booking is a room type the PMS doesn''t know (Channex room type %). Connect the room types again on the Channels page.', v_i + 1, coalesce(v_room->>'room_type_id', 'none');
        END IF;
        v_arrival := coalesce((v_room->>'checkin_date')::date, (p->>'arrival_date')::date);
        v_departure := coalesce((v_room->>'checkout_date')::date, (p->>'departure_date')::date);
        IF v_arrival IS NULL OR v_departure IS NULL OR v_departure <= v_arrival THEN RAISE EXCEPTION 'Room % has no usable dates.', v_i + 1; END IF;
        v_adults := greatest(1, least(coalesce((v_room->'occupancy'->>'adults')::int, (p->'occupancy'->>'adults')::int, 1), 12));
        v_kids := greatest(0, least(coalesce((v_room->'occupancy'->>'children')::int, 0) + coalesce((v_room->'occupancy'->>'infants')::int, 0), 12));

        SELECT * INTO v_res FROM public.reservations WHERE property_id = v_prop AND channex_booking_id = v_booking AND channex_room_index = v_i FOR UPDATE;
        IF NOT FOUND THEN
          v_no := public._pick_room(v_prop, v_type, v_arrival, v_departure, NULL);
          LOOP
            v_ref := 'HP' || upper(substr(md5(gen_random_uuid()::text), 1, 6));
            EXIT WHEN NOT EXISTS (SELECT 1 FROM public.reservations WHERE property_id = v_prop AND reference = v_ref);
          END LOOP;
          INSERT INTO public.reservations (property_id, reference, room, type_code, arrival, departure, eta, adults, kids, requests, channel,
                                           source_reference, total_price, currency, payment_note, channex_booking_id, channex_room_index)
          VALUES (v_prop, v_ref, v_no, v_type, v_arrival, v_departure, v_eta, v_adults, v_kids, left(nullif(btrim(p->>'notes'), ''), 1000), v_source,
                  left(p->>'ota_reservation_code', 60), nullif(v_room->>'amount', '')::numeric, upper(left(p->>'currency', 3)),
                  left(nullif(concat_ws(', ', CASE WHEN p->>'payment_collect' IS NOT NULL THEN 'Paid to ' || (p->>'payment_collect') END,
                                              p->>'payment_type'), ''), 500),
                  v_booking, v_i)
          RETURNING id INTO v_id;
          PERFORM public._channex_set_guests(v_id, public._channex_guests(p, v_room));
          PERFORM public._note(v_id, v_who, 'Booked on ' || coalesce(p->>'ota_name', 'a booking site') || coalesce(' (' || (p->>'ota_reservation_code') || ')', '')
                                     || ', ' || v_arrival || ' → ' || v_departure
                                     || CASE WHEN v_no IS NULL THEN '. No room of this type was free: give it one at the front desk.' ELSE ', room ' || v_no END);
          PERFORM public._changed(v_id, 'reservation.created', 'booked');
        ELSIF v_res.status IN ('confirmed', 'checked_in') THEN
          IF v_res.status = 'checked_in' THEN v_arrival := v_res.arrival; END IF;
          v_no := v_res.room;
          IF v_type <> v_res.type_code OR v_no IS NULL OR NOT public._room_free(v_prop, v_no, v_arrival, v_departure, v_res.id) THEN
            IF v_res.status = 'confirmed' THEN v_no := public._pick_room(v_prop, v_type, v_arrival, v_departure, v_res.id); END IF;
          END IF;
          UPDATE public.reservations
             SET type_code = v_type, room = v_no, arrival = v_arrival, departure = v_departure, adults = v_adults, kids = v_kids,
                 eta = coalesce(v_eta, eta), requests = coalesce(left(nullif(btrim(p->>'notes'), ''), 1000), requests),
                 source_reference = coalesce(left(p->>'ota_reservation_code', 60), source_reference),
                 total_price = coalesce(nullif(v_room->>'amount', '')::numeric, total_price), currency = coalesce(upper(left(p->>'currency', 3)), currency)
           WHERE id = v_res.id;
          PERFORM public._channex_set_guests(v_res.id, public._channex_guests(p, v_room));
          PERFORM public._note(v_res.id, v_who, 'Changed on ' || coalesce(p->>'ota_name', 'the booking site') || ': ' || v_arrival || ' → ' || v_departure
                                         || CASE WHEN v_no IS DISTINCT FROM v_res.room THEN ', room ' || coalesce(v_res.room, 'none') || ' → ' || coalesce(v_no, 'none (give it one at the front desk)') ELSE '' END);
          PERFORM public._changed(v_res.id, 'reservation.updated', 'changed');
        END IF;
      END LOOP;
      IF v_i < 0 THEN RAISE EXCEPTION 'The booking has no rooms.'; END IF;
      -- A room taken off the booking.
      FOR v_res IN SELECT * FROM public.reservations WHERE property_id = v_prop AND channex_booking_id = v_booking AND status = 'confirmed'
                      AND NOT channex_room_index = ANY (v_indexes) FOR UPDATE LOOP
        UPDATE public.reservations SET status = 'cancelled' WHERE id = v_res.id;
        PERFORM public._note(v_res.id, v_who, 'Taken off the booking on ' || coalesce(p->>'ota_name', 'the booking site'));
        PERFORM public._changed(v_res.id, 'reservation.cancelled', 'cancelled');
      END LOOP;
    END IF;
  EXCEPTION WHEN others THEN
    v_error := SQLERRM;
  END;

  INSERT INTO public.channex_revisions AS k (id, property_id, booking_id, status, ota_name, ota_code, arrival, departure, rooms, amount, currency,
                                            state, error, attempts, next_at, applied_at)
  VALUES (v_rev, v_prop, v_booking, v_status, left(p->>'ota_name', 60), left(p->>'ota_reservation_code', 60),
          (p->>'arrival_date')::date, (p->>'departure_date')::date, jsonb_array_length(coalesce(p->'rooms', '[]'::jsonb)),
          left(p->>'amount', 20), left(p->>'currency', 3),
          CASE WHEN v_error IS NULL THEN 'applied' ELSE 'failed' END, left(v_error, 500), 1,
          now() + interval '5 minutes', CASE WHEN v_error IS NULL THEN now() END)
  ON CONFLICT (id) DO UPDATE
     SET state = excluded.state, error = excluded.error, attempts = k.attempts + 1,
         next_at = now() + least(interval '1 hour', interval '5 minutes' * (k.attempts + 1)), applied_at = excluded.applied_at;
  IF v_error IS NOT NULL THEN RETURN 'failed: ' || left(v_error, 300); END IF;
  RETURN 'applied';
END;
$$;

/** Acknowledged in Channex. */
CREATE FUNCTION public.pms_channex_acked(p_id text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE public.channex_revisions SET acked_at = now() WHERE id = p_id;
$$;

-- ---------------------------------------------------------------------------
-- Grants

REVOKE EXECUTE ON FUNCTION public._channex_days(), public._channex_mark(uuid, text, date, date), public._channex_mark_all(uuid, text),
  public._channex_reservation_changed(), public._channex_rate_changed(), public._channex_type_changed(), public._channex_room_changed(),
  public._channex_source(text), public._channex_guests(jsonb, jsonb), public._channex_set_guests(bigint, jsonb) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.pms_channex_ari(uuid, text, date, date), public.pms_channex_claim(), public.pms_channex_pushed(uuid, bigint),
  public.pms_channex_push_failed(uuid, text, int), public.pms_channex_revision(jsonb), public.pms_channex_acked(text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pms_channex_ari(uuid, text, date, date), public.pms_channex_claim(), public.pms_channex_pushed(uuid, bigint),
  public.pms_channex_push_failed(uuid, text, int), public.pms_channex_revision(jsonb), public.pms_channex_acked(text) TO service_role;
REVOKE EXECUTE ON FUNCTION public.pms_channex_setup(uuid), public.pms_channex_link(uuid, jsonb), public.pms_channex_full_sync(uuid),
  public.pms_channex_disconnect(uuid), public.pms_channex_status(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.pms_channex_setup(uuid), public.pms_channex_link(uuid, jsonb), public.pms_channex_full_sync(uuid),
  public.pms_channex_disconnect(uuid), public.pms_channex_status(uuid) TO authenticated;
