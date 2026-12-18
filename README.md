# Hestia test PMS

A small property management system for testing Hestia end to end, with no vendor and no payments:

- **Guest booking** (`/book`): a guest picks dates and a room type and books.
- **Front desk** (`/front-desk`): arrivals, in house, departures, upcoming and a room plan. Check in, check out (early too), change room, dates, ETA and ETD, party, guests and requests, cancel, no-show. Every open desk updates the moment anything changes (Server-Sent Events).
- **The clock**: every 20 seconds each stay's housekeeping status is worked out again from the date and time (Arrival → Stayover → Turndown from the turndown time → Departure) and Hestia is told when it changes.
- **Webhooks** (`/webhooks`): every change is posted to Hestia, signed, the moment it is saved, with retries (5 s, 15 s, 1 min, 5 min, 15 min, 30 min, 1 h). Each event carries the whole stay, so a newer change replaces one still waiting.
- **Read API** (`GET /api/v1/reservations`, `Authorization: Bearer <api key>`): what Hestia's "Sync now" reads.

The data is one SQLite file (`data/pms.sqlite`, or `PMS_DB_FILE`). Made-up hotel, made-up guests: use test data only.

## Run

```sh
npm install
npm run build && npm start      # http://localhost:3200
npm test                        # the status rules
```

Node 22.13 or later (built-in `node:sqlite`). On a server others can reach, set `PMS_PASSWORD`: the front desk then asks for it (user `frontdesk`); the booking page stays open.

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

1. **Connection & rooms**: list the Hestia hotel's room numbers, so stays land in the right rooms.
2. Connect the hotel in Hestia (Settings → Integrations → Hestia test PMS) with the signing secret and API key from this page.
3. Paste Hestia's webhook address here and **Send a test ping**.
