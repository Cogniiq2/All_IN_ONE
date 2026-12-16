# Guest messages for channel reservations (Airbnb, later Booking.com)

Added 2026-12-16 (migration #17 `20261216120000_channel_guest_messages.sql`).
**Switched off by default** (`CHANNEL_MESSAGING_ENABLED` unset).

```
Beds24 webhook / hourly import ─► bolagio_reservations (active, source=airbnb)
                                          │
   every 15 min: POST /api/internal/channel-messages
      1. bolagio_plan_channel_messages      what is due today (DB, unit clock)
      2. bolagio_claim_channel_messages     re-read the stay; suppress cancelled /
                                            moved / stale; lease; daytime only
      3. render (worker, at send time)      DE + EN in one message; access code
                                            only in `checkin`, from a secret
      4. GET  /bookings/messages            already in the thread? → sent, no post
      5. POST /bookings/messages            Beds24 relays into the Airbnb thread
      6. bolagio_complete_channel_message   sent / failed(retryable?) / skipped
```

## 1. How an Airbnb reservation flows through the existing system

Verified by reading the code on 2026-12-16; nothing here was changed except where marked **new**.

| Stage | Mechanism | Airbnb handling |
|---|---|---|
| Ingestion | Beds24 per-property booking webhook → `POST /api/webhooks/beds24` → fresh `GET /bookings?id=` (docs/beds24-webhook.md); hourly `POST /api/booking/reservations/sync` as the floor | Same single pipeline as Booking.com. No second pipeline was added. |
| Channel classification | `apiSourceId = 46` → `airbnb` (docs/beds24-reservations.md §source) | Existing |
| Status | `new`/`confirmed` → `active`; `request` → `provisional`; **`inquiry` → `provisional` (new; was `unknown`)**; `cancelled` → `cancelled`; `black` → `blocked` | Only `active` counts as a stay anywhere |
| Idempotency / ordering | upsert key `(provider, external_booking_id)`; payload is a trigger, never the data; body-hash dedupe | Duplicate, delayed and out-of-order deliveries converge on the current Beds24 state |
| Housekeeping | `bolagio_sync_channel_turnovers()` (20261014): one turnover per active reservation, moved on date change, voided on cancel, never duplicated | Existing; `tests/sql/channel-turnovers.sql` includes an Airbnb stay |
| Payments | Only `bolagio_booking_intents` (direct bookings) can create a PayPal/Stripe order, reminder or refund | A channel reservation is never an intent → no payment link, reminder or refund logic can touch it |
| Finance | Reservations are deliberately **not** revenue (no commission/VAT in them); OTA revenue comes from statement imports | **Gap:** there is a Booking.com statement importer but no Airbnb payout importer yet (`bolagio_finance_ota_payouts.provider` allows only `booking_com`). Until built, Airbnb payouts are recorded from the Airbnb earnings CSV by hand. |
| Guest messages | **new** — this document | Airbnb only at launch |

## 2. The ledger and its guarantees

`bolagio_channel_message_deliveries`: one row per (reservation, kind, stay date).
`dedupe_key = beds24:<bookingId>:<kind>:<check-in or check-out>`. No message body,
no access code is ever stored. RLS on; anon/authenticated have nothing; functions
are `service_role` only.

| Kind | Due (unit's calendar) | Notes |
|---|---|---|
| `welcome` | the day the stay is first seen, if arrival is more than `prearrival_days` away | once per reservation |
| `prearrival` | `prearrival_days` (3) before arrival; a short-notice booking gets it as its first message | never both on one day |
| `checkin` | arrival day | requires `CHANNEL_ACCESS_INSTRUCTIONS` for the unit; otherwise **not sent**, failed non-retryable, needs a person |
| `checkout` | `checkout_notice_days` (1) before departure | none for 1-night stays |
| `post_stay` | `review_delay_days` (1) after departure, within `review_window_days` | thank-you only — Airbnb sends its own review request |

Proven against real Postgres (`tests/sql/channel-messages.sql`, 41 assertions):
only active stays of the listed sources; never Booking.com unless listed; never
requests/inquiries, cancelled or direct-linked stays; no duplicates on replanning;
cancellation suppresses at planning and again at claim; moved stays suppress the
old row and plan a new one; nothing at night; nothing more than a day late
(check-in: never after the arrival day); leases; retry back-off; non-retryable
until requeued; late completions ignored; browser roles locked out.

Proven with fakes (`tests/channel-messages.test.ts`, 26 tests): wording has no
link, email, phone, payment or review request; access code only in check-in;
an uncertain POST is retried **without** a second message (the thread is read
first); definite refusal is final; outside production only allow-listed test
bookings are messaged (`CHANNEL_MESSAGING_TEST_BOOKING_IDS`), everything else
is settled `skipped`; logs carry ids/kinds/outcomes only.

## 3. Switching it on — owner actions, in order

1. **Beds24 API token scope.** The token must include `bookings-personal` (needed for
   `GET`/`POST /bookings/messages`). Beds24 → Settings → Marketplace → API → create an
   invite code with the existing scopes **plus** `bookings-personal`, exchange it, and
   replace the refresh token secret. Until then Beds24 answers 403 and every message
   fails *retryable* (nothing is sent).
2. **Apply the migration** to staging, then production
   (`supabase/migrations/20261216120000_channel_guest_messages.sql`; rollback
   `supabase/ops/rollback_20261216.sql`). Run `supabase/ops/verify.sql` after.
3. **Secrets** (Worker, `wrangler secret put … [--env production]`):
   - `CHANNEL_ACCESS_INSTRUCTIONS` = `{"schulstrasse-i":{"de":"…","en":"…"},"schulstrasse-ii":{"de":"…","en":"…"}}`
     — key-box position and code. If the code changes per stay, this mechanism is
     not enough: keep `checkin` failing safe and send codes by hand.
   - optional `CHANNEL_PARKING_INSTRUCTIONS`, same shape, owner-verified text only.
4. **Staging test** with `APP_ENV=staging`, `CHANNEL_MESSAGING_ENABLED=true` and
   `CHANNEL_MESSAGING_TEST_BOOKING_IDS=<a Beds24 test booking that came from Airbnb>`.
   Every other booking is skipped, never messaged.
5. **Schedule**: `ops/staging/cron.sql` now includes `bolagio-channel-messages` (every 15 min).
6. **Production**: `CHANNEL_MESSAGING_ENABLED=true`, `CHANNEL_MESSAGING_SOURCES=airbnb`.
   Turn off Airbnb's own scheduled messages for the same moments (Airbnb → Messages →
   Scheduled messages) so the guest does not get two welcomes.

## 4. Pausing

`CHANNEL_MESSAGING_ENABLED=false` stops everything at the next run; nothing is lost
(pending rows wait; stale ones are suppressed, never sent late). A wrong message
template: bump `CHANNEL_TEMPLATE_VERSION` after fixing the text.

## 5. Not done (deliberately)

- No Airbnb payout/finance importer (see §1).
- `lib/ops/alerts.ts` does not alert on an overdue `channel_messages` job yet — it
  would alarm permanently while the feature is off. Add it when switching on.
- Booking.com guests: supported by the code (`CHANNEL_MESSAGING_SOURCES=airbnb,booking_com`)
  but not enabled; check Booking.com's own automatic messages first.
