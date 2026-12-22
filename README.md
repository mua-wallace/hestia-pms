# Hestia PMS

A small property management system, separate from Hestia, that sends every change to Hestia by signed webhook. Many hotels; each has its own staff, rooms, stays and connection. No vendor and no payments.

- **Staff accounts** (`/sign-in`): email and password. Whoever creates a hotel is its owner. Owners invite managers and front desk staff (Team); managers invite front desk staff. Someone who belongs to several hotels switches between them in the top bar.
- **Guest booking** (`/book/<hotel>`): a guest picks dates and a room type and books. Each hotel has its own link (Connection & rooms).
- **Rates** (`/rates`): each room type has a standard price and minimum stay; any night can have its own price, minimum stay, or be closed. The calendar shows what is free. Managers change it; the front desk sees it. The booking page won't sell closed nights or stays shorter than the minimum; the front desk is warned but may book them.
- **What a booking is worth**: each stay keeps its source (front desk, phone, Booking.com…), the channel's booking number, its price (worked out from the rates, or typed in) and a payment note. No payments are taken, and none of this goes to Hestia.
- **Front desk** (`/front-desk`): arrivals, in house, departures, upcoming and a room plan. Check in, check out (early too), change room, dates, ETA and ETD, party, guests and requests, cancel, no-show. Every open desk updates the moment anything changes (Supabase Realtime).
- **Rooms given out best first**: each room has a housekeeping status (Hestia's: Dirty, InProgress, Cleaned, Inspected) and can be out of order with a reason, set on the room plan (from Hestia in step 4). A booking gets the best free room of its type: never out of order; arriving today, Inspected then Cleaned; later, a room someone leaves that day, so longer gaps stay whole. "Assign best rooms" moves today's arrivals to readier rooms; checking a guest into a room that isn't ready asks first.
- **Search and guest history**: find any stay, past or future, by name, email, phone, booking reference, the channel's booking number or room. A stay shows the guest's other stays, past and future (same email, else phone, else name), with nights and amount.
- **The clock**: every 20 seconds each stay's housekeeping status is worked out again from the hotel's date and time (Arrival → Stayover → Turndown from the turndown time → Departure) and Hestia is told when it changes.
- **Webhooks** (`/webhooks`): every change is posted to Hestia, signed, the moment it is saved, with retries (5 s, 15 s, 1 min, 5 min, 15 min, 30 min, 1 h). Each event carries the whole stay, so a newer change replaces one still waiting.
- **Read API** (`GET /api/v1/reservations`, `Authorization: Bearer <api key>`): what Hestia's "Sync now" reads. The key says which hotel.

## Data

The PMS has its own Supabase project (not Hestia's). The schema is in `supabase/migrations/`. Staff use the database through their own session: row-level security lets them read only their hotels, and every change goes through a database function that checks their role. The server's service key is used only for the clock, the webhook worker, the guest booking page and the read API.

Apply the migrations with the session pooler (the direct host is IPv6 only):

```sh
supabase db push --db-url "postgresql://postgres.<project ref>:<url-encoded password>@aws-1-eu-west-1.pooler.supabase.com:5432/postgres"
```

In the Supabase dashboard, set Authentication → URL Configuration: Site URL to the PMS's address and add `<PMS address>/**` to the redirect URLs, so confirmation links come back here.

## Run

`.env.local` (never committed):

```
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=
SUPABASE_SERVICE_ROLE_KEY=
```

```sh
npm install
npm run build && npm start      # http://localhost:3200
npm test                        # the status rules
```

## Webhook

```
POST <Hestia webhook address>
Content-Type: application/json
Hestia-PMS-Event: reservation.created | reservation.updated | reservation.checked_in | reservation.checked_out |
                  reservation.cancelled | reservation.no_show | reservation.front_office | ping
Hestia-PMS-Delivery: <uuid>
Hestia-PMS-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>

{ "id": "<uuid>", "type": "reservation.updated", "created_at": "…", "property": "Hestia Test Hotel",
  "reservation": { "external_id": "hpms-12", "reference": "HP3K9Q2A", "room_number": "107",
                   "arrival": "2026-12-18", "departure": "2026-12-20", "eta": "16:00", "etd": "09:45",
                   "adults": 2, "kids": 0, "status": "checked_in", "front_office_status": "Turndown",
                   "guests": [{ "external_id": "hpms-g4", "full_name": "…", "email": "…" }],
                   "version": 7, "updated_at": "…" } }
```

The receiver checks the signature, refuses anything older than 5 minutes, and answers 2xx. A 4xx (other than 408 and 429) is final; anything else is retried.

## Setting up with a Hestia hotel

1. **Connection & rooms → Make a connection code** (owners and managers). The code works once, for 30 minutes.
2. In Hestia's back office: **Settings → Integrations → Hestia PMS**, paste the code, **Connect**. Hestia gets the API key and signing secret, and the PMS gets Hestia's webhook address. Nothing else to copy.
3. Hestia sends its room list straight away. **Rooms from Hestia** shows what copying would add, change and remove; **Copy rooms from Hestia** makes the PMS's rooms Hestia's (rooms with stays are kept).

**Connect by hand** (under the same page) still shows the address, secret and API key, for testing.

## From Hestia

Hestia posts signed events to `POST /api/v1/hestia/events` (`Authorization: Bearer <api key>`, `Hestia-PMS-Signature` as above):

- `room.status` `{number, housekeeping, out_of_order, reason, at}`: a room was cleaned, inspected or taken out of order in Hestia. Applied unless the desk changed the room after `at`. The room plan updates live.
- `rooms.snapshot` `{rooms: [...], at}`: Hestia's room list, kept for **Copy rooms from Hestia**.

Hestia queues these in its database (`pms_outbox`) and its back office posts them within seconds, retrying for about 14 hours.

**Disconnect from Hestia** stops webhooks and makes a new API key and secret, so the old ones stop working.
