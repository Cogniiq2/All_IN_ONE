# Guest messages for channel reservations (Airbnb, later Booking.com)

Added 2026-12-16 (migration #17 `20261216120000_channel_guest_messages.sql`, not yet applied anywhere).
**Switched off by default** (`CHANNEL_MESSAGING_ENABLED` unset). It runs only if
`CHANNEL_MESSAGING_ENABLED_SINCE` is also set; without it the route answers `enabled:false`.

```
Beds24 webhook / hourly import ─► bolagio_reservations (active, source=airbnb)
                                          │
   every 5 min: POST /api/internal/channel-messages
      0. reconcile   bolagio_claim_channel_reconciliations → read the thread (all pages)
                     for the recorded hash → bolagio_settle_channel_reconciliation
      1. plan        bolagio_plan_channel_messages (DB, unit clock, no backlog)
      2. claim       bolagio_claim_channel_messages: re-read the stay; suppress cancelled /
                     moved / stale; lease + claim token; window per kind
      3. identity    reservation room == unit room (731147 ↔ Apt I, 731146 ↔ Apt II)
      4. live check  GET /bookings?id= : still active, same room, same arrival
      5. render      DE + EN; access text looked up by the VERIFIED room id, no fallback
      6. thread      already contains this text (by hash)? → sent, no POST
      7. mark        bolagio_mark_channel_message_posting (hash, start time) — refused
                     if the lease is gone; then and only then:
      8. POST        /bookings/messages
      9. settle      bolagio_complete_channel_message: sent / failed / uncertain / …
```

## 1. Delivery guarantee — what is and is not promised

Beds24 documents **no idempotency key** for `POST /bookings/messages` (API v2 spec and
wiki checked 2026-12-16). Exactly-once delivery therefore cannot be guaranteed by any
client. What this implementation guarantees, and tests:

- **At most one automatic POST per delivery row.** The row is marked
  `post_started_at` + `text_sha256` before the POST. After that:
  - Beds24 accepted → `sent`.
  - Proven non-send (4xx refusal, 429, 401/403 after a fresh token, thread unreadable
    before posting) → `failed`; retried only if it is a 429/credential case.
  - Timeout, dropped connection, 5xx, 408/409, unreadable body, or worker death →
    `uncertain`. Never sent again automatically.
- **Reconciliation.** `uncertain` rows are read back from the thread every 5 minutes,
  every page (`maxAge 30`). Found → `sent`. Unreadable → stays `uncertain`. Not found
  after 30 minutes → `failed`, not retryable, raised to a person. A person checks the
  thread and requeues (the only path to a second send) or leaves it.
- **Concurrency.** `for update skip locked`, a per-claim token, and a lease. A worker
  whose lease lapsed can neither mark a send nor settle a row
  (`tests/sql/race-channel-messages.sh`: 8 concurrent workers, 12 rows, each claimed
  once, no foreign token can mark).
- **Residual risk (documented, accepted):** if the POST lands but the message never
  appears in the thread within 30 minutes (Beds24 or Airbnb lag), the row becomes
  `failed` + alert. A person who then requeues without looking could send a duplicate.

## 2. Apartment isolation and access instructions

- `CHANNEL_ACCESS_INSTRUCTIONS` is keyed by **Beds24 room id**, not slug:
  `{"731147":{"de":"…","en":"…"},"731146":{"de":"…","en":"…"}}`. Slug keys are ignored.
- No fallback. A room without its own entry gets **no** check-in message; the row fails
  for a person and raises a CRITICAL alert on the arrival day.
- Before every send: reservation room = unit mapping (DB), then Beds24 is re-read
  (status active, same room, same arrival). Any mismatch: nothing is sent.
- The access text exists only in the Worker secret and in the message itself: never in
  the database (only a hash), logs (ids/kinds/outcomes only), API responses (counts
  only) or BoLaGio Control (attention shows ids and reasons).

## 3. Timing

| Kind | Due (unit calendar) | Sendable window (local) |
|---|---|---|
| `welcome` | first seen, arrival > `prearrival_days` away, **booked after `CHANNEL_MESSAGING_ENABLED_SINCE` and within 2 days** | 09:00–21:00, ≤1 day late |
| `prearrival` | `prearrival_days` (3) before arrival; short notice → first message | 09:00–21:00, ≤1 day late |
| `checkin` | arrival day only | **07:00–24:00**; never on another day |
| `checkout` | `checkout_notice_days` (1) before departure; none for 1 night | 09:00–21:00 |
| `post_stay` | 1 day after departure, **only for stays ending after enablement** | 09:00–21:00 |

Same-day and late-evening bookings get the check-in message the same evening. Times
are computed in `Europe/Berlin` by Postgres (`at time zone`), tested across both 2027
DST changes. Schedule the route **every 5 minutes** so a 23:40 booking is served before
midnight (the existing 15-minute cron line should be changed to `*/5`).

**Fallback:** any Airbnb arrival today whose check-in message is not confirmed by 12:00
local (missing, failed, uncertain, missing access config, apartment mismatch) raises the
CRITICAL alert `CHANNEL_CHECKIN_MESSAGE_MISSING` with the booking id. Instructions:
open the booking in Beds24, read the thread, send the access text by hand.

## 4. Beds24 API credential (owner action)

Verified 2026-12-16, wiki "API V2.0" §Scopes: `GET`, `POST`, `PATCH /bookings/messages`
all fall under **`bookings-personal`**; scopes have read / write / all variants; scopes
cannot be changed on an existing token; long-life tokens are read-only (so sending needs
an invite code → refresh token); a code can be IP-whitelisted; there is **no
per-property restriction** — only "this account's properties" vs "linked properties".

Recommended least-privilege setup — a **separate messaging credential**, leaving the
production credential untouched:

1. Beds24 → Settings → Apps & Integrations → API → *Generate invite code*.
2. Scopes: `read:bookings`, `read:bookings-personal`, `write:bookings-personal`
   (if the form only offers "all", choose `all:bookings-personal`). Nothing else.
   Do **not** tick "Allow linked properties". Optionally whitelist the Worker's egress IP
   (Cloudflare egress is not fixed — leave empty unless you route through a fixed IP).
3. Exchange the code within 15 minutes for a refresh token, on your own machine:
   `curl -s -H "code: <INVITE_CODE>" https://beds24.com/api/v2/authentication/setup`
   (the answer holds `refreshToken`; do not paste it anywhere else).
4. Store it as a Worker secret, typed at the hidden prompt:
   `npx wrangler secret put BEDS24_MESSAGING_REFRESH_TOKEN --env staging`
   (production later, same command with `--env production`).
5. Never paste the token into chat, tickets or commits.

Implemented: every messaging call (thread read, post, the booking re-read before a
send) uses `credential: 'messaging'` → `BEDS24_MESSAGING_REFRESH_TOKEN`, with its own
token cache. There is **no fallback** to `BEDS24_REFRESH_TOKEN`: without the messaging
secret the route answers `enabled:false` and nothing runs. Errors carry no token value.

**Room allowlist (the token cannot be restricted, so the service is).** Messages are only
ever sent for rooms in the verified mapping (`lib/booking/property-config.ts`: 731147 ↔
354659, 731146 ↔ 354658). `CHANNEL_MESSAGING_ROOMS="354659:731147,354658:731146"` can
only narrow that set. The runner refuses a row whose room or property is not on it, and
the route refuses a POST for any booking it did not re-read from Beds24 in an
allowlisted room during the same pass.

## 5. Switching it on — in order

1. Migration #16 then #17 on staging → `supabase/ops/shared_project_preflight.sql`
   before, `shared_project_verify.sql` and `verify.sql` after. Rollback:
   `supabase/ops/rollback_20261216.sql` (keeps the ledger).
2. Secrets: messaging credential (§4), `CHANNEL_ACCESS_INSTRUCTIONS` (room-keyed),
   optional `CHANNEL_PARKING_INSTRUCTIONS` (room-keyed, owner-verified text).
3. Staging: `CHANNEL_MESSAGING_ENABLED=true`, `CHANNEL_MESSAGING_ENABLED_SINCE=<now, ISO>`,
   `CHANNEL_MESSAGING_TEST_BOOKING_IDS=<synthetic booking ids only>`. Every other booking
   is settled `skipped`. No message to a real guest.
4. Production: same variables without the test list, **only after** the owner approves.
   Turn off Airbnb's own scheduled messages for the same moments.

## 6. Pausing

`CHANNEL_MESSAGING_ENABLED=false` stops everything at the next run. Pending rows wait;
stale ones are suppressed, never sent late; `uncertain` rows stay for reconciliation
when switched on again.

## 7. Not done

- Booking.com guests: supported (`CHANNEL_MESSAGING_SOURCES=airbnb,booking_com`), not enabled.
- The `channel_messages` scheduler heartbeat is not in the overdue check yet (would alarm
  while the feature is off); the CRITICAL arrival-day alert covers the guest-facing risk.
