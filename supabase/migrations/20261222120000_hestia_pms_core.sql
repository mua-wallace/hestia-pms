-- Hestia PMS, step 1: many hotels in one PMS, staff accounts, and everything
-- the test PMS did (bookings, front desk, the clock, signed webhooks to
-- Hestia, the read API), now in Postgres.
--
-- Rows are read by members of their hotel (RLS). Every change goes through a
-- function below, which checks the person's role, locks the hotel while it
-- books, and writes the webhook to the outbox in the same transaction.
-- What Hestia receives is unchanged: same events, same signature, same shape.

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

-- ---------------------------------------------------------------------------
-- Hotels and who works there

CREATE TABLE public.properties (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug          text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]{3,60}$'),
  name          text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  time_zone     text NOT NULL DEFAULT 'Europe/Zurich',
  check_in_from time NOT NULL DEFAULT '15:00',
  check_out_by  time NOT NULL DEFAULT '11:00',
  turndown_from time NOT NULL DEFAULT '18:00',
  webhook_url   text NOT NULL DEFAULT '',
  created_by    uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- Never readable by staff directly: pms_keys() shows them to owners and managers.
CREATE TABLE public.property_secrets (
  property_id    uuid PRIMARY KEY REFERENCES public.properties(id) ON DELETE CASCADE,
  webhook_secret text NOT NULL,
  api_key        text NOT NULL UNIQUE
);

CREATE TABLE public.members (
  property_id uuid NOT NULL REFERENCES public.properties(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role        text NOT NULL CHECK (role IN ('owner', 'manager', 'front_desk')),
  full_name   text NOT NULL DEFAULT '',
  email       text NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (property_id, user_id)
);
CREATE INDEX members_user ON public.members (user_id);

-- Someone asked to join who has no account yet: they join when they sign up.
CREATE TABLE public.invites (
  property_id uuid NOT NULL REFERENCES public.properties(id) ON DELETE CASCADE,
  email       text NOT NULL CHECK (email = lower(email)),
  role        text NOT NULL CHECK (role IN ('manager', 'front_desk')),
  invited_by  uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (property_id, email)
);

-- ---------------------------------------------------------------------------
-- Rooms and stays

CREATE TABLE public.room_types (
  property_id uuid NOT NULL REFERENCES public.properties(id) ON DELETE CASCADE,
  code        text NOT NULL CHECK (code ~ '^[A-Z0-9-]{1,10}$'),
  name        text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  max_guests  int NOT NULL DEFAULT 2 CHECK (max_guests BETWEEN 1 AND 12),
  PRIMARY KEY (property_id, code)
);

CREATE TABLE public.rooms (
  property_id uuid NOT NULL REFERENCES public.properties(id) ON DELETE CASCADE,
  number      text NOT NULL CHECK (number ~ '^[A-Z0-9-]{1,10}$'),
  type_code   text NOT NULL,
  floor       text,
  PRIMARY KEY (property_id, number),
  FOREIGN KEY (property_id, type_code) REFERENCES public.room_types (property_id, code)
);

CREATE TABLE public.reservations (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  property_id    uuid NOT NULL REFERENCES public.properties(id) ON DELETE CASCADE,
  reference      text NOT NULL,
  room           text,
  type_code      text NOT NULL,
  arrival        date NOT NULL,
  departure      date NOT NULL,
  eta            time,
  etd            time,
  adults         int NOT NULL DEFAULT 1,
  kids           int NOT NULL DEFAULT 0,
  status         text NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed', 'checked_in', 'checked_out', 'cancelled', 'no_show')),
  front_office   text CHECK (front_office IN ('Arrival', 'Departure', 'Stayover', 'Turndown')),
  requests       text,
  channel        text NOT NULL DEFAULT 'front_desk',
  checked_in_at  timestamptz,
  checked_out_at timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  version        int NOT NULL DEFAULT 1,
  UNIQUE (property_id, reference),
  CHECK (departure > arrival),
  FOREIGN KEY (property_id, room) REFERENCES public.rooms (property_id, number),
  FOREIGN KEY (property_id, type_code) REFERENCES public.room_types (property_id, code)
);
CREATE INDEX reservations_dates ON public.reservations (property_id, arrival, departure);

CREATE TABLE public.guests (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  property_id    uuid NOT NULL REFERENCES public.properties(id) ON DELETE CASCADE,
  reservation_id bigint NOT NULL REFERENCES public.reservations(id) ON DELETE CASCADE,
  position       int NOT NULL,
  full_name      text NOT NULL,
  email          text,
  phone          text
);
CREATE INDEX guests_reservation ON public.guests (reservation_id, position);

CREATE TABLE public.history (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  property_id    uuid NOT NULL REFERENCES public.properties(id) ON DELETE CASCADE,
  reservation_id bigint NOT NULL REFERENCES public.reservations(id) ON DELETE CASCADE,
  at             timestamptz NOT NULL DEFAULT now(),
  who            text NOT NULL,
  what           text NOT NULL
);
CREATE INDEX history_reservation ON public.history (reservation_id, id DESC);

-- The webhook outbox: written with the change, posted by the app's worker.
CREATE TABLE public.deliveries (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id    uuid NOT NULL REFERENCES public.properties(id) ON DELETE CASCADE,
  reservation_id bigint NOT NULL REFERENCES public.reservations(id) ON DELETE CASCADE,
  event          text NOT NULL,
  reason         text NOT NULL,
  payload        text NOT NULL,
  state          text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'delivered', 'failed', 'superseded')),
  attempts       int NOT NULL DEFAULT 0,
  next_at        timestamptz NOT NULL DEFAULT now(),
  last_status    int,
  last_error     text,
  last_response  text,
  created_at     timestamptz NOT NULL DEFAULT clock_timestamp(),
  delivered_at   timestamptz
);
CREATE INDEX deliveries_due ON public.deliveries (state, next_at);
CREATE INDEX deliveries_reservation ON public.deliveries (reservation_id, created_at DESC);
CREATE INDEX deliveries_property ON public.deliveries (property_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- Who is asking

/** The caller's role at a hotel, or NULL. */
CREATE FUNCTION public._role(p_property uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT role FROM public.members WHERE property_id = p_property AND user_id = auth.uid();
$$;

CREATE FUNCTION public._need(p_property uuid, p_roles text[]) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_role text := public._role(p_property);
BEGIN
  IF v_role IS NULL THEN
    RAISE EXCEPTION 'You are not on the staff of this hotel.' USING ERRCODE = '42501';
  END IF;
  IF NOT v_role = ANY (p_roles) THEN
    RAISE EXCEPTION 'Only % can do this.', CASE WHEN p_roles = ARRAY['owner'] THEN 'the owner' ELSE 'owners and managers' END USING ERRCODE = '42501';
  END IF;
END;
$$;

/** The name written in a stay's history. */
CREATE FUNCTION public._who(p_property uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce(nullif(full_name, ''), nullif(email, ''), 'Front desk') FROM public.members WHERE property_id = p_property AND user_id = auth.uid();
$$;

-- ---------------------------------------------------------------------------
-- Small helpers

CREATE FUNCTION public._clean(p text, p_max int) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT left(nullif(btrim(regexp_replace(coalesce(p, ''), '\s+', ' ', 'g')), ''), p_max);
$$;

CREATE FUNCTION public._date(p text) RETURNS date
LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  IF p IS NULL OR p !~ '^\d{4}-\d{2}-\d{2}$' THEN RETURN NULL; END IF;
  RETURN p::date;
EXCEPTION WHEN OTHERS THEN RETURN NULL;
END;
$$;

/** "15:30" or empty; anything else is refused with p_message. */
CREATE FUNCTION public._time(p text, p_message text) RETURNS time
LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  IF p IS NULL OR btrim(p) = '' THEN RETURN NULL; END IF;
  IF p !~ '^([01]\d|2[0-3]):[0-5]\d$' THEN RAISE EXCEPTION '%', p_message USING ERRCODE = 'P0001'; END IF;
  RETURN p::time;
END;
$$;

CREATE FUNCTION public._int(p jsonb, p_default int) RETURNS int
LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  IF p IS NULL OR p = 'null'::jsonb THEN RETURN p_default; END IF;
  RETURN trunc((p #>> '{}')::numeric)::int;
EXCEPTION WHEN OTHERS THEN RETURN NULL;
END;
$$;

CREATE FUNCTION public._hm(p time) RETURNS text
LANGUAGE sql IMMUTABLE AS $$ SELECT to_char(p, 'HH24:MI') $$;

CREATE FUNCTION public._iso(p timestamptz) RETURNS text
LANGUAGE sql IMMUTABLE AS $$ SELECT to_char(p AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') $$;

/** The hotel's date and minute now, and its times of day. */
CREATE FUNCTION public._clock(p_property uuid, OUT today date, OUT now_time time, OUT turndown_from time, OUT check_out_by time)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT (now() AT TIME ZONE p.time_zone)::date,
         date_trunc('minute', (now() AT TIME ZONE p.time_zone))::time,
         p.turndown_from, p.check_out_by
    FROM public.properties p WHERE p.id = p_property;
$$;

/**
 * What the room needs from housekeeping because of this stay, now
 * (the same rules as src/lib/status.ts frontOfficeStatus).
 */
CREATE FUNCTION public._fo_status(p_arrival date, p_departure date, p_status text, p_today date, p_time time, p_turndown time) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN p_status IN ('cancelled', 'no_show') THEN NULL
    WHEN p_status = 'checked_out' THEN CASE WHEN p_departure >= p_today THEN 'Departure' END
    WHEN p_departure < p_today THEN NULL
    WHEN p_departure = p_today THEN 'Departure'
    WHEN p_status = 'confirmed' THEN CASE WHEN p_arrival <= p_today THEN 'Arrival' END
    WHEN p_time >= p_turndown THEN 'Turndown'
    WHEN p_arrival = p_today THEN 'Arrival'
    ELSE 'Stayover'
  END;
$$;

CREATE FUNCTION public._lock(p_property uuid) RETURNS void
LANGUAGE sql AS $$ SELECT pg_advisory_xact_lock(hashtextextended('hestia-pms:' || p_property::text, 0)) $$;

/** Free for every night of [arrival, departure), leaving out one stay (the one being changed). */
CREATE FUNCTION public._room_free(p_property uuid, p_room text, p_arrival date, p_departure date, p_except bigint) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT NOT EXISTS (
    SELECT 1 FROM public.reservations
     WHERE property_id = p_property AND room = p_room AND status IN ('confirmed', 'checked_in')
       AND arrival < p_departure AND departure > p_arrival AND id IS DISTINCT FROM p_except);
$$;

-- ---------------------------------------------------------------------------
-- What Hestia receives (the same shape as the test PMS's toHestia)

CREATE FUNCTION public._hestia_item(p_id bigint) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object(
           'external_id', 'hpms-' || r.id,
           'reference', r.reference,
           'room_number', coalesce(r.room, ''),
           'arrival', r.arrival,
           'departure', r.departure)
         || CASE WHEN r.eta IS NOT NULL THEN jsonb_build_object('eta', public._hm(r.eta)) ELSE '{}'::jsonb END
         -- Always sent, null included: Hestia then clears what the desk cleared.
         || jsonb_build_object('etd', public._hm(r.etd), 'adults', r.adults, 'kids', r.kids, 'status', r.status, 'front_office_status', r.front_office)
         || CASE WHEN r.requests IS NOT NULL THEN jsonb_build_object('special_requests', r.requests) ELSE '{}'::jsonb END
         || jsonb_build_object(
              'guests', coalesce((
                SELECT jsonb_agg(jsonb_build_object('external_id', 'hpms-g' || g.id, 'full_name', g.full_name)
                                 || CASE WHEN g.email IS NOT NULL THEN jsonb_build_object('email', g.email) ELSE '{}'::jsonb END
                                 || CASE WHEN g.phone IS NOT NULL THEN jsonb_build_object('phone', g.phone) ELSE '{}'::jsonb END
                                 ORDER BY g.position)
                  FROM public.guests g WHERE g.reservation_id = r.id), '[]'::jsonb),
              'version', r.version,
              'updated_at', public._iso(r.updated_at))
    FROM public.reservations r WHERE r.id = p_id;
$$;

/** Queue the stay as it is now; an older delivery still waiting is replaced. */
CREATE FUNCTION public._enqueue(p_id bigint, p_event text, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_delivery uuid := gen_random_uuid();
  v_property uuid;
  v_name text;
BEGIN
  SELECT r.property_id, p.name INTO v_property, v_name FROM public.reservations r JOIN public.properties p ON p.id = r.property_id WHERE r.id = p_id;
  UPDATE public.deliveries SET state = 'superseded', last_error = coalesce(last_error, 'A newer change replaced it.')
   WHERE reservation_id = p_id AND state IN ('pending', 'failed');
  INSERT INTO public.deliveries (id, property_id, reservation_id, event, reason, payload)
  VALUES (v_delivery, v_property, p_id, p_event, p_reason,
          jsonb_build_object('id', v_delivery, 'type', p_event, 'created_at', public._iso(clock_timestamp()), 'property', v_name,
                             'reservation', public._hestia_item(p_id))::text);
END;
$$;

CREATE FUNCTION public._note(p_id bigint, p_who text, p_what text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  INSERT INTO public.history (property_id, reservation_id, who, what)
  SELECT property_id, id, p_who, p_what FROM public.reservations WHERE id = p_id;
$$;

/** After a change: the front-office status again, a new version, the webhook. */
CREATE FUNCTION public._changed(p_id bigint, p_event text, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  r public.reservations%ROWTYPE;
  c record;
  v_fo text;
BEGIN
  SELECT * INTO r FROM public.reservations WHERE id = p_id;
  SELECT * INTO c FROM public._clock(r.property_id);
  v_fo := public._fo_status(r.arrival, r.departure, r.status, c.today, c.now_time, c.turndown_from);
  UPDATE public.reservations SET front_office = v_fo, version = version + 1, updated_at = clock_timestamp() WHERE id = p_id;
  IF v_fo IS DISTINCT FROM r.front_office THEN
    PERFORM public._note(p_id, 'PMS', 'Front office: ' || coalesce(r.front_office, 'none') || ' → ' || coalesce(v_fo, 'none'));
  END IF;
  PERFORM public._enqueue(p_id, p_event, p_reason);
END;
$$;

-- ---------------------------------------------------------------------------
-- Guests

/** 1 to 6 guests; the first needs a name. Returns them cleaned. */
CREATE FUNCTION public._check_guests(p jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  g jsonb;
  out jsonb := '[]'::jsonb;
  v_name text;
  v_email text;
  i int := 0;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'array' OR jsonb_array_length(p) = 0 THEN
    RAISE EXCEPTION 'Add the guest''s name.' USING ERRCODE = 'P0001';
  END IF;
  FOR g IN SELECT value FROM jsonb_array_elements(p) LIMIT 6 LOOP
    i := i + 1;
    v_name := public._clean(g->>'full_name', 120);
    v_email := lower(public._clean(g->>'email', 200));
    IF i = 1 AND v_name IS NULL THEN RAISE EXCEPTION 'Add the guest''s name.' USING ERRCODE = 'P0001'; END IF;
    IF v_email IS NOT NULL AND v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
      RAISE EXCEPTION '"%" isn''t an email address.', v_email USING ERRCODE = 'P0001';
    END IF;
    IF v_name IS NOT NULL THEN
      out := out || jsonb_build_array(jsonb_build_object('full_name', v_name, 'email', v_email, 'phone', public._clean(g->>'phone', 40)));
    END IF;
  END LOOP;
  RETURN out;
END;
$$;

-- ---------------------------------------------------------------------------
-- Booking

CREATE FUNCTION public._book(p_property uuid, p jsonb, p_channel text, p_who text) RETURNS bigint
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

  LOOP
    v_ref := 'HP' || upper(substr(md5(gen_random_uuid()::text), 1, 6));
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.reservations WHERE property_id = p_property AND reference = v_ref);
  END LOOP;
  INSERT INTO public.reservations (property_id, reference, room, type_code, arrival, departure, eta, etd, adults, kids, requests, channel)
  VALUES (p_property, v_ref, v_room, v_type, v_arrival, v_departure, v_eta, v_etd, v_adults, v_kids, public._clean(p->>'requests', 1000), p_channel)
  RETURNING id INTO v_id;
  FOR g IN SELECT value FROM jsonb_array_elements(v_guests) LOOP
    i := i + 1;
    INSERT INTO public.guests (property_id, reservation_id, position, full_name, email, phone)
    VALUES (p_property, v_id, i, g->>'full_name', g->>'email', g->>'phone');
  END LOOP;
  PERFORM public._note(v_id, p_who, 'Booked room ' || v_room || ', ' || v_arrival || ' → ' || v_departure);
  PERFORM public._changed(v_id, 'reservation.created', 'booked');
  RETURN v_id;
END;
$$;

/** The front desk takes a booking (walk-in, phone). */
CREATE FUNCTION public.pms_book(p_property uuid, p jsonb) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM public._need(p_property, ARRAY['owner', 'manager', 'front_desk']);
  RETURN public._book(p_property, p, 'front_desk', public._who(p_property));
END;
$$;

/** A guest books on the hotel's booking page (called by the app's server only). */
CREATE FUNCTION public.pms_public_book(p_slug text, p jsonb) RETURNS jsonb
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
  v_id := public._book(v_property, p - 'room' - 'etd', 'website', 'Guest (website)');
  RETURN (SELECT jsonb_build_object('reference', r.reference, 'arrival', r.arrival, 'departure', r.departure, 'type_code', r.type_code,
                                    'guest', (SELECT full_name FROM public.guests WHERE reservation_id = r.id ORDER BY position LIMIT 1))
            FROM public.reservations r WHERE r.id = v_id);
END;
$$;

/** Rooms of each type free for the nights asked (the booking page). */
CREATE FUNCTION public.pms_public_availability(p_slug text, p_arrival date, p_departure date) RETURNS jsonb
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
  SELECT * INTO c FROM public._clock(v.id);
  RETURN jsonb_build_object(
    'hotel', v.name, 'today', c.today, 'check_in_from', public._hm(v.check_in_from), 'check_out_by', public._hm(v.check_out_by),
    'types', coalesce((
      SELECT jsonb_agg(jsonb_build_object('code', t.code, 'name', t.name, 'max_guests', t.max_guests,
               'free', CASE WHEN p_arrival IS NULL THEN NULL ELSE (
                 SELECT count(*) FROM public.rooms r
                  WHERE r.property_id = v.id AND r.type_code = t.code AND public._room_free(v.id, r.number, p_arrival, p_departure, NULL)) END)
             ORDER BY t.name)
        FROM public.room_types t WHERE t.property_id = v.id), '[]'::jsonb));
END;
$$;

-- ---------------------------------------------------------------------------
-- Changing a stay

/** The front desk changes a stay: room, dates, times, party, requests, guests. */
CREATE FUNCTION public.pms_edit(p_id bigint, p jsonb) RETURNS void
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

  IF v_room IS DISTINCT FROM r.room THEN v_what := v_what || ('room ' || coalesce(r.room, 'none') || ' → ' || v_room); END IF;
  IF v_arrival <> r.arrival OR v_departure <> r.departure THEN
    v_what := v_what || ('dates ' || r.arrival || ' → ' || r.departure || ' became ' || v_arrival || ' → ' || v_departure);
  END IF;
  IF v_eta IS DISTINCT FROM r.eta THEN v_what := v_what || ('ETA ' || coalesce(public._hm(r.eta), 'none') || ' → ' || coalesce(public._hm(v_eta), 'none')); END IF;
  IF v_etd IS DISTINCT FROM r.etd THEN v_what := v_what || ('ETD ' || coalesce(public._hm(r.etd), 'none') || ' → ' || coalesce(public._hm(v_etd), 'none')); END IF;
  IF v_adults <> r.adults OR v_kids <> r.kids THEN v_what := v_what || ('party ' || r.adults || '+' || r.kids || ' → ' || v_adults || '+' || v_kids); END IF;
  IF v_requests IS DISTINCT FROM r.requests THEN v_what := v_what || 'requests'::text; END IF;

  UPDATE public.reservations
     SET room = v_room, type_code = v_type, arrival = v_arrival, departure = v_departure, eta = v_eta, etd = v_etd,
         adults = v_adults, kids = v_kids, requests = v_requests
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

  IF cardinality(v_what) = 0 THEN RETURN; END IF;
  PERFORM public._note(p_id, v_who, 'Changed ' || array_to_string(v_what, ', '));
  PERFORM public._changed(p_id, 'reservation.updated', array_to_string(v_what, ', '));
END;
$$;

/** Check in, check out, cancel, no-show. */
CREATE FUNCTION public.pms_move(p_id bigint, p_to text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  r public.reservations%ROWTYPE;
  c record;
  v_departure date;
  v_busy text;
  v_verb text := CASE p_to WHEN 'confirmed' THEN 'Confirmed' WHEN 'checked_in' THEN 'Checked in' WHEN 'checked_out' THEN 'Checked out'
                           WHEN 'cancelled' THEN 'Cancelled' WHEN 'no_show' THEN 'Marked no-show' END;
  v_allowed boolean;
BEGIN
  IF v_verb IS NULL THEN RAISE EXCEPTION 'Unknown status.' USING ERRCODE = 'P0001'; END IF;
  SELECT property_id INTO r.property_id FROM public.reservations WHERE id = p_id;
  IF r.property_id IS NULL THEN RAISE EXCEPTION 'That reservation doesn''t exist.' USING ERRCODE = 'P0002'; END IF;
  PERFORM public._need(r.property_id, ARRAY['owner', 'manager', 'front_desk']);
  PERFORM public._lock(r.property_id);
  SELECT * INTO r FROM public.reservations WHERE id = p_id FOR UPDATE;
  v_allowed := (r.status = 'confirmed' AND p_to IN ('checked_in', 'cancelled', 'no_show')) OR (r.status = 'checked_in' AND p_to = 'checked_out');
  IF NOT v_allowed THEN
    RAISE EXCEPTION 'A stay that is % can''t be %.', replace(r.status, '_', ' '), lower(v_verb) USING ERRCODE = 'PT409';
  END IF;
  SELECT * INTO c FROM public._clock(r.property_id);
  v_departure := r.departure;
  IF p_to = 'checked_in' THEN
    IF r.arrival > c.today THEN RAISE EXCEPTION 'The guest arrives on %: check in from that day.', r.arrival USING ERRCODE = 'P0001'; END IF;
    IF r.departure <= c.today THEN RAISE EXCEPTION 'This stay has already ended. Change the departure first.' USING ERRCODE = 'P0001'; END IF;
    IF r.room IS NULL THEN RAISE EXCEPTION 'Give the stay a room before checking in.' USING ERRCODE = 'P0001'; END IF;
    SELECT reference INTO v_busy FROM public.reservations WHERE property_id = r.property_id AND room = r.room AND status = 'checked_in' AND id <> p_id LIMIT 1;
    IF v_busy IS NOT NULL THEN
      RAISE EXCEPTION 'Room % still has a guest in (%). Check them out first.', r.room, v_busy USING ERRCODE = 'PT409';
    END IF;
  END IF;
  IF p_to = 'no_show' AND r.arrival > c.today THEN
    RAISE EXCEPTION 'A guest can only be a no-show on or after their arrival day.' USING ERRCODE = 'P0001';
  END IF;
  IF p_to = 'checked_out' AND r.departure > c.today THEN
    -- Leaving early: the stay ends today (a same-day stay keeps its one night).
    v_departure := CASE WHEN c.today > r.arrival THEN c.today ELSE r.arrival + 1 END;
  END IF;
  UPDATE public.reservations
     SET status = p_to, departure = v_departure,
         checked_in_at = CASE WHEN p_to = 'checked_in' THEN clock_timestamp() ELSE checked_in_at END,
         checked_out_at = CASE WHEN p_to = 'checked_out' THEN clock_timestamp() ELSE checked_out_at END
   WHERE id = p_id;
  PERFORM public._note(p_id, public._who(r.property_id),
                       CASE WHEN v_departure <> r.departure THEN v_verb || ' early (departure ' || r.departure || ' → ' || v_departure || ')' ELSE v_verb END);
  PERFORM public._changed(p_id, 'reservation.' || p_to, lower(v_verb));
END;
$$;

/** Queue the stay again as it is now ("Send to Hestia again"). */
CREATE FUNCTION public.pms_resend(p_id bigint) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_property uuid;
BEGIN
  SELECT property_id INTO v_property FROM public.reservations WHERE id = p_id;
  IF v_property IS NULL THEN RAISE EXCEPTION 'That reservation doesn''t exist.' USING ERRCODE = 'P0002'; END IF;
  PERFORM public._need(v_property, ARRAY['owner', 'manager', 'front_desk']);
  PERFORM public._note(p_id, public._who(v_property), 'Sent to Hestia again');
  PERFORM public._enqueue(p_id, 'reservation.updated', 'sent again');
END;
$$;

/**
 * The clock, every hotel: as time passes a stay moves from Arrival to
 * Stayover, Turndown and Departure without anyone touching it. Each move is
 * sent to Hestia. Called by the app's worker every 20 seconds.
 */
CREATE FUNCTION public.pms_tick() RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  p record;
  r record;
  c record;
  v_fo text;
  v_moved int := 0;
BEGIN
  FOR p IN SELECT id FROM public.properties LOOP
    SELECT * INTO c FROM public._clock(p.id);
    FOR r IN
      SELECT id, arrival, departure, status, front_office FROM public.reservations
       WHERE property_id = p.id AND departure >= c.today - 3 AND arrival <= c.today + 1 AND status NOT IN ('cancelled', 'no_show')
    LOOP
      v_fo := public._fo_status(r.arrival, r.departure, r.status, c.today, c.now_time, c.turndown_from);
      CONTINUE WHEN v_fo IS NOT DISTINCT FROM r.front_office;
      PERFORM public._changed(r.id, 'reservation.front_office', coalesce(r.front_office, 'none') || ' → ' || coalesce(v_fo, 'none'));
      v_moved := v_moved + 1;
    END LOOP;
  END LOOP;
  RETURN v_moved;
END;
$$;

-- ---------------------------------------------------------------------------
-- The webhook worker (the app's server, with the service role)

/** Due deliveries, oldest first, held for 2 minutes so two servers never post the same one. */
CREATE FUNCTION public.pms_claim_deliveries(p_limit int DEFAULT 20)
RETURNS TABLE (id uuid, event text, payload text, attempts int, webhook_url text, webhook_secret text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
#variable_conflict use_column
BEGIN
  -- No address yet: wait, and say why.
  UPDATE public.deliveries d SET last_error = 'No Hestia webhook address yet (Connection page).', next_at = now() + interval '30 seconds'
    FROM public.properties p
   WHERE p.id = d.property_id AND d.state = 'pending' AND d.next_at <= now() AND p.webhook_url = '';
  RETURN QUERY
    WITH due AS (
      SELECT d.id FROM public.deliveries d
       WHERE d.state = 'pending' AND d.next_at <= now()
       ORDER BY d.created_at LIMIT greatest(1, least(p_limit, 100))
       FOR UPDATE SKIP LOCKED)
    UPDATE public.deliveries d SET next_at = now() + interval '2 minutes'
      FROM due, public.properties p, public.property_secrets s
     WHERE d.id = due.id AND p.id = d.property_id AND s.property_id = d.property_id
    RETURNING d.id, d.event, d.payload, d.attempts, p.webhook_url, s.webhook_secret;
END;
$$;

/** What Hestia answered. A 4xx other than 408/429 is final; else retried after 5 s, 15 s, 1 min, 5 min, 15 min, 30 min, 1 h. */
CREATE FUNCTION public.pms_delivery_result(p_id uuid, p_attempt int, p_status int, p_error text, p_response text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_backoff int[] := ARRAY[5, 15, 60, 300, 900, 1800, 3600];
  v_wait int := v_backoff[p_attempt];
BEGIN
  IF p_error IS NULL THEN
    UPDATE public.deliveries SET state = 'delivered', attempts = p_attempt, last_status = p_status, last_error = NULL,
           last_response = left(p_response, 500), delivered_at = clock_timestamp()
     WHERE id = p_id AND state = 'pending';
  ELSIF (p_status BETWEEN 400 AND 499 AND p_status NOT IN (408, 429)) OR v_wait IS NULL THEN
    UPDATE public.deliveries SET state = 'failed', attempts = p_attempt, last_status = p_status, last_error = left(p_error, 500), last_response = left(p_response, 500)
     WHERE id = p_id AND state = 'pending';
  ELSE
    UPDATE public.deliveries SET attempts = p_attempt, last_status = p_status, last_error = left(p_error, 500), last_response = left(p_response, 500),
           next_at = now() + make_interval(secs => v_wait)
     WHERE id = p_id AND state = 'pending';
  END IF;
END;
$$;

/** Try a failed delivery again now. */
CREATE FUNCTION public.pms_retry_delivery(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_property uuid;
BEGIN
  SELECT property_id INTO v_property FROM public.deliveries WHERE id = p_id;
  IF v_property IS NULL THEN RAISE EXCEPTION 'No such delivery.' USING ERRCODE = 'P0002'; END IF;
  PERFORM public._need(v_property, ARRAY['owner', 'manager', 'front_desk']);
  UPDATE public.deliveries SET state = 'pending', next_at = now() WHERE id = p_id AND state = 'failed';
END;
$$;

-- ---------------------------------------------------------------------------
-- Hestia's read API (the app's server, with the service role)

/** Every stay from yesterday's departures to three weeks ahead, in Hestia's shape; NULL for a wrong key. */
CREATE FUNCTION public.pms_api_reservations(p_key text, p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v public.properties%ROWTYPE;
  c record;
BEGIN
  SELECT p.* INTO v FROM public.properties p JOIN public.property_secrets s ON s.property_id = p.id
   WHERE sha256(convert_to(s.api_key, 'UTF8')) = sha256(convert_to(coalesce(p_key, ''), 'UTF8'));
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO c FROM public._clock(v.id);
  RETURN jsonb_build_object(
    'property', jsonb_build_object('name', v.name, 'time_zone', v.time_zone),
    'today', c.today, 'time', public._hm(c.now_time),
    'reservations', coalesce((
      SELECT jsonb_agg(public._hestia_item(r.id) ORDER BY r.arrival, r.room, r.id)
        FROM public.reservations r
       WHERE r.property_id = v.id AND r.departure >= c.today - 1 AND r.arrival <= c.today + 21
         AND (p_from IS NULL OR r.departure >= p_from) AND (p_to IS NULL OR r.arrival <= p_to)), '[]'::jsonb));
END;
$$;

-- ---------------------------------------------------------------------------
-- Hotels: create, settings, keys, rooms

CREATE FUNCTION public._new_secret(p_prefix text) RETURNS text
LANGUAGE sql VOLATILE SET search_path = public, extensions, pg_temp AS $$
  SELECT p_prefix || translate(encode(extensions.gen_random_bytes(24), 'base64'), '+/=', '-_');
$$;

/** A new hotel, with the caller as its owner and three room types to start from. */
CREATE FUNCTION public.pms_create_property(p_name text, p_time_zone text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_name text := public._clean(p_name, 80);
  v_slug text;
  v_id uuid;
  v_user record;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in first.' USING ERRCODE = '42501'; END IF;
  IF v_name IS NULL THEN RAISE EXCEPTION 'Give the hotel a name.' USING ERRCODE = 'P0001'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = p_time_zone) THEN
    RAISE EXCEPTION '"%" isn''t a time zone (for example Europe/Zurich).', p_time_zone USING ERRCODE = 'P0001';
  END IF;
  IF (SELECT count(*) FROM public.members WHERE user_id = auth.uid() AND role = 'owner') >= 20 THEN
    RAISE EXCEPTION 'You already own 20 hotels.' USING ERRCODE = 'P0001';
  END IF;
  v_slug := trim(BOTH '-' FROM left(regexp_replace(lower(v_name), '[^a-z0-9]+', '-', 'g'), 40));
  IF char_length(v_slug) < 3 THEN v_slug := 'hotel'; END IF;
  v_slug := v_slug || '-' || substr(md5(gen_random_uuid()::text), 1, 5);
  INSERT INTO public.properties (slug, name, time_zone, created_by) VALUES (v_slug, v_name, p_time_zone, auth.uid()) RETURNING id INTO v_id;
  INSERT INTO public.property_secrets (property_id, webhook_secret, api_key) VALUES (v_id, public._new_secret('whsec_'), public._new_secret('pms_'));
  SELECT coalesce(raw_user_meta_data->>'full_name', '') AS full_name, coalesce(email, '') AS email INTO v_user FROM auth.users WHERE id = auth.uid();
  INSERT INTO public.members (property_id, user_id, role, full_name, email) VALUES (v_id, auth.uid(), 'owner', v_user.full_name, v_user.email);
  INSERT INTO public.room_types (property_id, code, name, max_guests) VALUES
    (v_id, 'DBL', 'Double Room', 2), (v_id, 'TWN', 'Twin Room', 2), (v_id, 'STE', 'Suite', 3);
  RETURN v_id;
END;
$$;

/** The hotel's settings, for the Connection page. */
CREATE FUNCTION public.pms_settings(p_property uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM public._need(p_property, ARRAY['owner', 'manager']);
  RETURN (SELECT jsonb_build_object('hotel_name', name, 'slug', slug, 'time_zone', time_zone, 'check_in_from', public._hm(check_in_from),
                                    'check_out_by', public._hm(check_out_by), 'turndown_from', public._hm(turndown_from), 'webhook_url', webhook_url)
            FROM public.properties WHERE id = p_property);
END;
$$;

/** Change any of hotel_name, time_zone, check_in_from, check_out_by, turndown_from, webhook_url. */
CREATE FUNCTION public.pms_save_settings(p_property uuid, p jsonb) RETURNS void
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

/** The signing secret and API key that Hestia is given. */
CREATE FUNCTION public.pms_keys(p_property uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM public._need(p_property, ARRAY['owner', 'manager']);
  RETURN (SELECT jsonb_build_object('webhook_secret', webhook_secret, 'api_key', api_key) FROM public.property_secrets WHERE property_id = p_property);
END;
$$;

/** p_which: 'webhook_secret' or 'api_key'. Hestia must then be given the new one. */
CREATE FUNCTION public.pms_new_key(p_property uuid, p_which text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM public._need(p_property, ARRAY['owner', 'manager']);
  IF p_which = 'webhook_secret' THEN UPDATE public.property_secrets SET webhook_secret = public._new_secret('whsec_') WHERE property_id = p_property;
  ELSIF p_which = 'api_key' THEN UPDATE public.property_secrets SET api_key = public._new_secret('pms_') WHERE property_id = p_property;
  ELSE RAISE EXCEPTION 'Unknown key.' USING ERRCODE = 'P0001';
  END IF;
END;
$$;

/** Replace the room types: [{"code": "DBL", "name": "Double Room", "max_guests": 2}]. A type in use can't go. */
CREATE FUNCTION public.pms_set_room_types(p_property uuid, p jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  t jsonb;
  v_code text;
  v_codes text[] := '{}';
  v_max int;
BEGIN
  PERFORM public._need(p_property, ARRAY['owner', 'manager']);
  IF p IS NULL OR jsonb_typeof(p) <> 'array' OR jsonb_array_length(p) NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'Give 1 to 50 room types.' USING ERRCODE = 'P0001';
  END IF;
  PERFORM public._lock(p_property);
  FOR t IN SELECT value FROM jsonb_array_elements(p) LOOP
    v_code := upper(public._clean(t->>'code', 11));
    IF v_code IS NULL OR v_code !~ '^[A-Z0-9-]{1,10}$' THEN RAISE EXCEPTION '"%" isn''t a room type code (letters and digits, up to 10).', coalesce(t->>'code', '') USING ERRCODE = 'P0001'; END IF;
    IF v_code = ANY (v_codes) THEN RAISE EXCEPTION 'Room type % is listed twice.', v_code USING ERRCODE = 'P0001'; END IF;
    IF public._clean(t->>'name', 60) IS NULL THEN RAISE EXCEPTION 'Room type % needs a name.', v_code USING ERRCODE = 'P0001'; END IF;
    v_max := public._int(t->'max_guests', 2);
    IF v_max IS NULL OR v_max NOT BETWEEN 1 AND 12 THEN RAISE EXCEPTION 'Room type %: 1 to 12 guests.', v_code USING ERRCODE = 'P0001'; END IF;
    v_codes := v_codes || v_code;
    INSERT INTO public.room_types (property_id, code, name, max_guests) VALUES (p_property, v_code, public._clean(t->>'name', 60), v_max)
    ON CONFLICT (property_id, code) DO UPDATE SET name = excluded.name, max_guests = excluded.max_guests;
  END LOOP;
  SELECT code INTO v_code FROM public.room_types t
   WHERE t.property_id = p_property AND NOT t.code = ANY (v_codes)
     AND (EXISTS (SELECT 1 FROM public.rooms WHERE property_id = p_property AND type_code = t.code)
          OR EXISTS (SELECT 1 FROM public.reservations WHERE property_id = p_property AND type_code = t.code))
   LIMIT 1;
  IF v_code IS NOT NULL THEN RAISE EXCEPTION 'Room type % has rooms or stays, so it can''t be removed.', v_code USING ERRCODE = 'P0001'; END IF;
  DELETE FROM public.room_types WHERE property_id = p_property AND NOT code = ANY (v_codes);
END;
$$;

/**
 * Replace the room list: [{"number": "101", "type_code": "DBL", "floor": "1"}].
 * Rooms must match the Hestia hotel's room numbers. A room with stays can't be removed.
 */
CREATE FUNCTION public.pms_set_rooms(p_property uuid, p jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  x jsonb;
  v_number text;
  v_type text;
  v_numbers text[] := '{}';
BEGIN
  PERFORM public._need(p_property, ARRAY['owner', 'manager']);
  IF p IS NULL OR jsonb_typeof(p) <> 'array' OR jsonb_array_length(p) NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'Give 1 to 500 rooms.' USING ERRCODE = 'P0001';
  END IF;
  PERFORM public._lock(p_property);
  FOR x IN SELECT value FROM jsonb_array_elements(p) LOOP
    v_number := upper(btrim(coalesce(x->>'number', '')));
    v_type := upper(btrim(coalesce(x->>'type_code', '')));
    IF v_number !~ '^[A-Z0-9-]{1,10}$' THEN RAISE EXCEPTION '"%" isn''t a room number.', v_number USING ERRCODE = 'P0001'; END IF;
    IF v_number = ANY (v_numbers) THEN RAISE EXCEPTION 'Room % is listed twice.', v_number USING ERRCODE = 'P0001'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.room_types WHERE property_id = p_property AND code = v_type) THEN
      RAISE EXCEPTION 'Room %: "%" isn''t a room type (%).', v_number, v_type,
        (SELECT string_agg(code, ', ' ORDER BY code) FROM public.room_types WHERE property_id = p_property) USING ERRCODE = 'P0001';
    END IF;
    v_numbers := v_numbers || v_number;
    INSERT INTO public.rooms (property_id, number, type_code, floor) VALUES (p_property, v_number, v_type, public._clean(x->>'floor', 20))
    ON CONFLICT (property_id, number) DO UPDATE SET type_code = excluded.type_code, floor = excluded.floor;
  END LOOP;
  SELECT number INTO v_number FROM public.rooms r
   WHERE r.property_id = p_property AND NOT r.number = ANY (v_numbers)
     AND EXISTS (SELECT 1 FROM public.reservations WHERE property_id = p_property AND room = r.number)
   LIMIT 1;
  IF v_number IS NOT NULL THEN RAISE EXCEPTION 'Room % has stays, so it can''t be removed.', v_number USING ERRCODE = 'P0001'; END IF;
  DELETE FROM public.rooms WHERE property_id = p_property AND NOT number = ANY (v_numbers);
END;
$$;

-- ---------------------------------------------------------------------------
-- Team

/** Ask someone to join: added now if they have an account, otherwise when they sign up with that email. */
CREATE FUNCTION public.pms_invite(p_property uuid, p_email text, p_role text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_user record;
BEGIN
  PERFORM public._need(p_property, ARRAY['owner', 'manager']);
  IF p_role NOT IN ('manager', 'front_desk') THEN RAISE EXCEPTION 'Pick a role: manager or front desk.' USING ERRCODE = 'P0001'; END IF;
  IF p_role = 'manager' AND public._role(p_property) <> 'owner' THEN RAISE EXCEPTION 'Only the owner can add managers.' USING ERRCODE = '42501'; END IF;
  IF v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' OR char_length(v_email) > 200 THEN
    RAISE EXCEPTION '"%" isn''t an email address.', v_email USING ERRCODE = 'P0001';
  END IF;
  SELECT id, coalesce(raw_user_meta_data->>'full_name', '') AS full_name INTO v_user FROM auth.users WHERE lower(email) = v_email;
  IF v_user.id IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.members WHERE property_id = p_property AND user_id = v_user.id) THEN
      RAISE EXCEPTION '% is already on the staff.', v_email USING ERRCODE = 'P0001';
    END IF;
    INSERT INTO public.members (property_id, user_id, role, full_name, email) VALUES (p_property, v_user.id, p_role, v_user.full_name, v_email);
    RETURN 'added';
  END IF;
  INSERT INTO public.invites (property_id, email, role, invited_by) VALUES (p_property, v_email, p_role, auth.uid())
  ON CONFLICT (property_id, email) DO UPDATE SET role = excluded.role, invited_by = excluded.invited_by, created_at = now();
  RETURN 'invited';
END;
$$;

CREATE FUNCTION public.pms_cancel_invite(p_property uuid, p_email text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM public._need(p_property, ARRAY['owner', 'manager']);
  DELETE FROM public.invites WHERE property_id = p_property AND email = lower(btrim(p_email));
END;
$$;

/** Take someone off the staff. The owner stays; a manager can only remove front desk staff. */
CREATE FUNCTION public.pms_remove_member(p_property uuid, p_user uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_role text;
BEGIN
  PERFORM public._need(p_property, ARRAY['owner', 'manager']);
  SELECT role INTO v_role FROM public.members WHERE property_id = p_property AND user_id = p_user;
  IF v_role IS NULL THEN RETURN; END IF;
  IF v_role = 'owner' THEN RAISE EXCEPTION 'The owner can''t be removed.' USING ERRCODE = 'P0001'; END IF;
  IF v_role = 'manager' AND public._role(p_property) <> 'owner' THEN RAISE EXCEPTION 'Only the owner can remove managers.' USING ERRCODE = '42501'; END IF;
  DELETE FROM public.members WHERE property_id = p_property AND user_id = p_user;
END;
$$;

/** After signing in: join every hotel that asked for this email. Returns how many. */
CREATE FUNCTION public.pms_accept_invites() RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_user record;
  v_count int;
BEGIN
  IF auth.uid() IS NULL THEN RETURN 0; END IF;
  SELECT lower(email) AS email, coalesce(raw_user_meta_data->>'full_name', '') AS full_name, email_confirmed_at INTO v_user FROM auth.users WHERE id = auth.uid();
  -- Only a confirmed address proves it is theirs.
  IF v_user.email IS NULL OR v_user.email_confirmed_at IS NULL THEN RETURN 0; END IF;
  WITH joined AS (
    INSERT INTO public.members (property_id, user_id, role, full_name, email)
    SELECT property_id, auth.uid(), role, v_user.full_name, v_user.email FROM public.invites WHERE email = v_user.email
    ON CONFLICT DO NOTHING RETURNING 1)
  SELECT count(*) INTO v_count FROM joined;
  DELETE FROM public.invites WHERE email = v_user.email;
  RETURN v_count;
END;
$$;

-- ---------------------------------------------------------------------------
-- Reading: members see their own hotels

ALTER TABLE public.properties ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.property_secrets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.room_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.guests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.deliveries ENABLE ROW LEVEL SECURITY;

CREATE POLICY properties_read ON public.properties FOR SELECT TO authenticated USING (public._role(id) IS NOT NULL);
CREATE POLICY members_read ON public.members FOR SELECT TO authenticated USING (public._role(property_id) IS NOT NULL);
CREATE POLICY invites_read ON public.invites FOR SELECT TO authenticated USING (public._role(property_id) IN ('owner', 'manager'));
CREATE POLICY room_types_read ON public.room_types FOR SELECT TO authenticated USING (public._role(property_id) IS NOT NULL);
CREATE POLICY rooms_read ON public.rooms FOR SELECT TO authenticated USING (public._role(property_id) IS NOT NULL);
CREATE POLICY reservations_read ON public.reservations FOR SELECT TO authenticated USING (public._role(property_id) IS NOT NULL);
CREATE POLICY guests_read ON public.guests FOR SELECT TO authenticated USING (public._role(property_id) IS NOT NULL);
CREATE POLICY history_read ON public.history FOR SELECT TO authenticated USING (public._role(property_id) IS NOT NULL);
CREATE POLICY deliveries_read ON public.deliveries FOR SELECT TO authenticated USING (public._role(property_id) IS NOT NULL);

-- Only reading from outside; every change goes through the functions.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
GRANT SELECT ON public.properties, public.members, public.invites, public.room_types, public.rooms,
                public.reservations, public.guests, public.history, public.deliveries TO authenticated;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._role(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION
  public.pms_book(uuid, jsonb), public.pms_edit(bigint, jsonb), public.pms_move(bigint, text), public.pms_resend(bigint),
  public.pms_retry_delivery(uuid), public.pms_create_property(text, text), public.pms_settings(uuid), public.pms_save_settings(uuid, jsonb),
  public.pms_keys(uuid), public.pms_new_key(uuid, text), public.pms_set_room_types(uuid, jsonb), public.pms_set_rooms(uuid, jsonb),
  public.pms_invite(uuid, text, text), public.pms_cancel_invite(uuid, text), public.pms_remove_member(uuid, uuid), public.pms_accept_invites()
TO authenticated;
-- The app's server only.
GRANT EXECUTE ON FUNCTION
  public.pms_public_book(text, jsonb), public.pms_public_availability(text, date, date), public.pms_tick(),
  public.pms_claim_deliveries(int), public.pms_delivery_result(uuid, int, int, text, text), public.pms_api_reservations(text, date, date)
TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM public, anon, authenticated;

-- The front desk and the Webhooks page update live.
ALTER PUBLICATION supabase_realtime ADD TABLE public.reservations, public.deliveries;
