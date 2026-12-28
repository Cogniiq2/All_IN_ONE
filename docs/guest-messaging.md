# Guest messaging

How a booking guest is written to: who sends, when, what is checked, and what
happens when it fails. Sources: `lib/messaging/*.ts`, `lib/ops/jobs.ts`
(`mail.outbox`), migrations `20260921120000` §3, `20261217120000` (delivery
states) and `20261228120000` (payment, cancellation and refund messages).

## Who sends

| `BOLAGIO_GUEST_MAIL` | Guest messages | n8n |
|---|---|---|
| empty (default) | none is sent; the events wait in the outbox | staff events only (W1 claims `audience: "ops"`) |
| `app` | the application, through Resend, in the scheduler job `mail.outbox` | `prepare` is refused with 409; an unfiltered claim is served staff events only |

One owner per message, decided in `lib/messaging/owner.ts`. The n8n
guest-message workflows are retired (`n8n/retired/README.md`).

**Before switching it on** (owner decision): the sender domain is verified, the
templates are approved, migration `20261228120000` is applied, and `mail.outbox`
runs every five minutes. Events older than their limit (§4) are dropped, so a
late switch-on does not write to past guests.

## 1. The delivery ledger — `bolagio_message_deliveries`

One row per (booking, message kind, sequence). No message body is stored; the
destination is kept masked and hashed.

| Column | Type / default | Meaning |
|---|---|---|
| `id` | uuid | the `deliveryId` the endpoint hands out |
| `intent_id` | uuid → `bolagio_booking_intents`, cascade delete | the booking |
| `reference` | text, not null | booking reference |
| `kind` | text, check | a message kind (§4), or `enquiry_ack` / `enquiry_notify` (docs/website-enquiry.md) |
| `sequence` | smallint ≥ 1, default 1 | a deliberate resend is a **new row** with the next sequence, never a rewrite of the row that recorded the first send |
| `dedupe_key` | text, **unique** | `<reference>:<kind>:<sequence>` |
| `channel` | `email` (default), `sms`, `none` | only `email` is produced today |
| `locale` | text, default `de` | `de` or `en`, from the guest |
| `template_id`, `template_version` | text | which wording went out (e.g. `booking_confirmation.de`, `5`); `unrendered` when rendering failed |
| `destination_masked` | text | e.g. `a***@example.com` (first character of the local part) |
| `destination_hash` | text | SHA-256 hex of the trimmed, lower-cased address |
| `status` | check | `pending`, `sending`, `sent`, `failed`, `skipped`, `suppressed` |
| `retryable` | boolean, default true | false after a non-retryable failure or once `attempts ≥ max_attempts` |
| `attempts` / `max_attempts` | smallint, 0 / 5 | claims made / budget |
| `claim_expires_at` | timestamptz | the lease held by the current `sending` claim |
| `next_attempt_at` | timestamptz | backoff after a retryable failure |
| `provider`, `provider_message_id` | text (≤60 / ≤200) | what the transport reported (`resend`, `renderer`; `smtp`, `test`, `disabled` from an external transport) |
| `last_error` | text ≤400 | the transport's or renderer's error; the suppression reason |
| `outbox_event_id` | uuid | the outbox event that triggered the prepare, when n8n passed one |
| `sent_at`, `failed_at`, `requeued_at`, `requeued_by` | | timestamps and the requeueing operator |
| `created_at`, `updated_at` | | `updated_at` maintained by trigger `bolagio_message_deliveries_touch` |

Indexes: `(intent_id, created_at desc)`, `(reference)`, and a partial
`(status, created_at)` for `pending`, `sending`, `failed`. RLS enabled; all
privileges revoked from `anon` and `authenticated`; the command functions are
executable by `service_role` only.

### Statuses

| Status | Set by | Meaning |
|---|---|---|
| `pending` | insert; `bolagio_requeue_message_delivery` | waiting for a claim |
| `sending` | `bolagio_begin_message_delivery` | a worker holds the lease (`claim_expires_at`) |
| `sent` | complete `sent` | the provider **accepted** the message. Not delivered: that is `delivery_state`, set only from Resend's signed webhook; `provider`, `provider_message_id`, `sent_at` set |
| `failed` | complete `failed` | `failed_at`, `last_error`; `retryable` and `next_attempt_at` decide what happens next |
| `skipped` | complete `skipped` | the transport chose not to send (n8n's `disabled` transport). Final for this (booking, kind, sequence) |
| `suppressed` | complete `suppressed`, or `bolagio_suppress_message_deliveries` | must not go out (the stay ended). Final |

### What is never stored

The rendered subject and body, and the full e-mail address. The prepared
message (name, address, text) exists only in the response to a signed
`prepare` request. Asserted by `tests/integration/messaging.test.ts` (no row
serialises to contain "Guten Tag") and `tests/integration/admin-ops.test.ts`
(the Control DTO carries the masked destination, not the address).

---

## 2. The exactly-once model

The outbox is at-least-once: a lease that lapses, a second worker or a
re-run redelivers the same event. The ledger turns that into one **effect**:

1. `bolagio_begin_message_delivery(reference, kind, …, sequence, lease_seconds)`
   inserts the row `on conflict (dedupe_key) do nothing`, then locks it
   `for update` and decides:

   | Outcome | When | What the caller does |
   |---|---|---|
   | `claimed` | row is `pending`, or `failed` and retryable with its backoff elapsed, or `sending` with a **lapsed** lease | send, then complete. `attempts` is incremented, `status = sending`, `claim_expires_at = now() + lease` (clamped to 30–3600 s; the application passes 300) |
   | `already_sent` | `status` in `sent`, `skipped`, `suppressed` — returns `status`, `provider`, `provider_message_id`, `sent_at` | nothing; acknowledge the event |
   | `in_progress` | `status = sending` and the lease has not lapsed | nothing; another worker settles it; acknowledge |
   | `not_retryable` | `status = failed` and `retryable = false` (returns `last_error`) | nothing; an operator requeues (§7) |
   | `backoff` | `status = failed`, retryable, `next_attempt_at` in the future (returned) | nothing now |
   | `unknown_reference` | no intent with that reference | a data fault |

2. `bolagio_complete_message_delivery(id, outcome, provider, provider_message_id, error, retryable)`
   settles **only a row in `sending`** — a late completion from a lapsed
   attempt returns `false` and changes nothing. `sent` clears the lease and
   error; `skipped` / `suppressed` set that status; `failed` sets
   `retryable = p_retryable and attempts < max_attempts` and
   `next_attempt_at = now() + min(3600, 2^min(attempts, 8) × 30)` seconds
   (30 s, 60 s, 120 s, …, capped at one hour). Any other outcome returns
   `false`.

The row is written **before** the message leaves the server, so a crash
between claim and send leaves a lease that lapses, not a second e-mail. Two
workers claiming concurrently are serialised by the row lock: one gets
`claimed`, the other `in_progress` (`tests/sql/race-delivery.sh`).

`prepareGuestMessage()` adds one outcome of its own, **before** touching the
ledger: `suppressed` with a `reason` when the message is no longer true of
the booking (§4), or the booking has no guest e-mail. No ledger row is created in that case. (A ledger row that
was suppressed by a cancellation comes back from the claim as
`already_sent` with `status: "suppressed"`.)

---

## 3. `POST /api/internal/messages`

`app/api/internal/messages/route.ts`. Node runtime, `force-dynamic`. For an
external transport only: with `BOLAGIO_GUEST_MAIL=app` every `prepare` answers
**409** `{ "error": "guest_mail_owned_by_app" }`. It serves the five stay
kinds; payment, cancellation and refund messages are sent by the application
or not at all.

### Authentication

The same HMAC as the outbox endpoint (`docs/n8n-booking-contract.md` §2):
`x-bolagio-timestamp` (UNIX seconds) and `x-bolagio-signature: v1=<hex>`,
where the signature is HMAC-SHA256 with `N8N_INTERNAL_SECRET` over
`v1:<timestamp>:<raw body>`. Verified against the exact bytes received.
A failure is **401 with no body**; the reason (`not_configured`,
`missing_headers`, `bad_timestamp`, `expired`, `bad_signature`) is logged
under `n8n.request`. The signature is checked before anything else, including
the backend check.

### Common rules

* Body over 32 000 characters → **413**, no body (checked before the
  signature).
* Not JSON, unknown `action`, or invalid fields → **400**
  `{ "error": "invalid_input" }`.
* Supabase not configured → **503** `{ "error": "provider_unavailable" }`.
* Anything thrown → **500** `{ "error": "unexpected" }`, cause logged with
  the correlation id.
* Every response carries `cache-control: no-store, max-age=0` and
  `x-correlation-id`. Every business outcome, including refusals such as
  `not_retryable` or `test_completion_refused`, is **200**.
* Each call leaves an integration observation: `n8n:last_message_prepare`
  (detail `<kind>: <outcome>`) or `n8n:last_message_complete`
  (`<outcome>: recorded | test_completion_refused`).

### Action `prepare`

```json
{ "action": "prepare", "kind": "booking_confirmation", "reference": "BLG-7K2M9Q", "eventId": "8f3c1e2a-…", "sequence": 1 }
```

| Field | Rule |
|---|---|
| `kind` | one of the five kinds; else 400 |
| `reference` | a booking reference (`isBookingReference`); else 400 |
| `eventId` | optional; kept only if it is a 36-character uuid-shaped string, stored as `outbox_event_id` |
| `sequence` | optional integer 1–20; anything else is treated as 1 |

Steps (`prepareGuestMessage`): find the intent → require `status =
confirmed` and a guest e-mail → render the template in the guest's locale
(§4) → claim the ledger slot.

Responses (all 200):

| `outcome` | Body | Meaning |
|---|---|---|
| `claimed` | `deliveryId`, `attempt`, `message: { channel: "email", to, subject, text, locale, templateId, templateVersion }` | send it, then `complete` |
| `already_sent` | `deliveryId`, `status` (`sent`, `skipped` or `suppressed`) | nothing to send |
| `in_progress` | `deliveryId` | another worker holds the lease |
| `backoff` | `deliveryId`, `nextAttemptAt` | a failed attempt is waiting out its backoff |
| `not_retryable` | `deliveryId`, `reason` | failed for good (transport said so, or the template could not render — §4); an operator requeues |
| `suppressed` | `reason` (`booking is <status>` / `booking has no guest email`); no `deliveryId` | the stay is not a confirmed stay; nothing is claimed |
| `unknown_reference` | — | no such booking |

### Action `complete`

```json
{ "action": "complete", "deliveryId": "…", "outcome": "sent", "provider": "smtp", "providerMessageId": "<id>", "error": "…", "retryable": true }
```

| Field | Rule |
|---|---|
| `deliveryId` | uuid-shaped; else 400 |
| `outcome` | `sent`, `failed` or `skipped`; else 400 (`suppressed` is not accepted from the transport) |
| `provider` | non-empty string; trimmed, lower-cased, ≤60 chars |
| `providerMessageId` | optional, ≤200 |
| `error` | optional, ≤400 |
| `retryable` | optional boolean; default true |

Response: `{ "recorded": boolean, "refused"?: "test_completion_refused" }`.

| Result | Meaning |
|---|---|
| `recorded: true` | the ledger row was in `sending` and is now settled |
| `recorded: false` | stale: the row was not in `sending` (lease lapsed and was reclaimed, already settled, or unknown id). Nothing changed |
| `recorded: true, refused: "test_completion_refused"` | `outcome = sent` with `provider = test` where test completions are not allowed (§6). The row is recorded as **`failed`, non-retryable**, `provider = test`, error "a test transport may not report a delivery as sent on this deployment" |

### What the endpoint cannot do

Send anything; change a booking; put a row into `sent` without a transport
reporting it; render for a booking that is not confirmed.

---

## 4. The messages

| Event | Message | Sent only while | Dropped after |
|---|---|---|---|
| `booking.confirmed` | `booking_confirmation` | `confirmed`, payment `paid`, **Beds24 read back** (`beds24_verified_at`), stay not over | 7 days |
| `guest.payment_received` (10 min after the capture) | `payment_received` | paid and still not confirmed | 24 h |
| `guest.payment_failed` | `payment_failed` | the hold ended on a **declined** payment | 24 h |
| `guest.hold_expired` | `hold_expired` | the hold ended on a payment the guest had **approved** and nobody captured | 24 h |
| `guest.cancellation_confirmed` | `cancellation_confirmed` | `cancelled`, and it had been paid or confirmed | 7 days |
| `guest.refund_completed` | `refund_completed` | the provider reported the refund complete; one message per refund, with its amount | 7 days |
| `guest.prearrival_ready` | `prearrival` | `confirmed`, arrival today or later | 14 days |
| `guest.checkin_ready` | `checkin` | `confirmed`, arrival not past | 24 h |
| `guest.checkout_ready` | `checkout` | `confirmed`, departure not past | 2 days |
| `review.requested` | `review_request` | **never**: no legal basis recorded (`lib/legal/messaging.ts`) | |

* A guest who opened a checkout and left receives **nothing**: that would be an
  abandoned-checkout mail. `payment_failed` and `hold_expired` are also
  withheld when the same guest has meanwhile booked overlapping nights in the
  same apartment.
* "While" is judged twice: when the event is written, and again from the
  booking as it is just before sending (`refusalFor`).
* The confirmation carries reference, dates, times, guests, bedroom setup,
  amount paid, how, balance due, contracting party, and the cancellation and
  withdrawal texts **in the versions this guest accepted**. If those cannot be
  read the message is refused, not sent without them. It makes no statement on
  VAT: that wording needs the tax adviser (`docs/legal/tax-brief.md`).
* The cancellation message repeats the accepted cancellation terms and says
  whether a refund follows, was already made, or is not due.
* German and English, HTML and plain text, from `lib/email/layout`. Everything a
  guest typed is escaped. Previews: `/admin/system/emails`.
* Never contained: access codes, door instructions, Wi-Fi passwords.

`payment_pending`, `refund_initiated` and `refund_failed` exist as layouts and
are not sent. Changing copy means raising the template version.

---

## 5. Suppression on cancellation

`bolagio_request_cancellation()` calls
`bolagio_suppress_message_deliveries(intent_id, 'cancellation_requested')` on
every request, before deciding anything else: every row of the booking in
`pending` or `failed` becomes `suppressed` (lease cleared, `last_error` =
the reason). Rows in `sent`, `skipped` or `sending` are untouched. A later
claim on a suppressed row returns `already_sent` with `status: "suppressed"`.

Independently, `prepareGuestMessage` refuses any booking whose `status` is
not `confirmed` with `outcome: "suppressed"`, so an event emitted before the
cancellation and delivered after it sends nothing. See
`docs/cancellation.md`.

---

## 6. The application's sender

`drainGuestMail` (`lib/messaging/guest-sender.ts`), at most 20 events and nine
seconds per run:

1. `bolagio_settle_unconfirmed_deliveries()` closes sends whose outcome was
   never recorded and is past the provider's idempotency window (Resend: 24 h).
   They become `failed`, not retryable: a person decides.
2. `bolagio_claim_outbox_events_for` leases the events (`FOR UPDATE SKIP LOCKED`).
3. The booking is checked, the message rendered, the ledger slot claimed.
4. Resend is called with the **delivery id as idempotency key**, so a retry after
   a lost answer returns the first message.
5. Accepted → `sent`, event acknowledged. Temporary failure → backoff in the
   ledger, event deferred without using up its attempts
   (`bolagio_defer_outbox_event`). Refused or attempts used up → dead, in Control.

Outside production `BOLAGIO_MAIL_ALLOWED_RECIPIENTS` is mandatory; any other
address is recorded as `skipped` and not written to.

| Name | Purpose |
|---|---|
| `BOLAGIO_GUEST_MAIL` | the owner switch above |
| `BOLAGIO_MAIL_TRANSPORT`, `RESEND_API_KEY`, `BOLAGIO_MAIL_FROM`, `BOLAGIO_MAIL_REPLY_TO` | the core mail transport (`lib/email/config.ts`) |
| `BOLAGIO_RESEND_WEBHOOK_SECRET` | delivery, bounce and complaint events |
| `BOLAGIO_MAIL_ALLOWED_RECIPIENTS` | allow-list; required outside production |
| `MESSAGING_CONTACT_EMAIL`, `MESSAGING_CONTACT_PHONE` | contact lines and reply-to; else the brand file |

## 7. When something goes wrong

| In Control | Meaning | Do |
|---|---|---|
| Retrying | temporary failure, will be tried again | nothing |
| Failed, "outcome was never recorded" | the worker stopped between sending and recording | look the delivery id up in Resend; requeue only if it is not there |
| Failed, "requires …" | the message cannot be rendered (usually missing approved terms) | fix the cause, then requeue |
| Bounced / complained / suppressed | from the signed webhook | contact the guest another way; do not requeue to the same address |

**Requeue** (Control → Automations, role operator or admin, audited) re-opens
the delivery *and* its outbox event since `20261228120000`; the booking is still
checked again before anything leaves. Health: `MESSAGE_DELIVERY_FAILED` (HIGH)
and `MESSAGE_DELIVERY_BACKLOG` (MEDIUM, older than one hour).

There is no local suppression list. Resend keeps its own and answers
`suppressed`; adding a second one here would let the two disagree.

## 8. Tests

`tests/integration/guest-mail.test.ts` (whole flow with a local mail capture:
content, order, retry, lost answer, requeue, two runs at once, one owner),
`tests/integration/messaging.test.ts` (ledger and external endpoint),
`tests/guest-mail-sender.test.ts` (switch and configuration),
`tests/email/messaging.test.ts` (templates, escaping, missing facts),
`tests/legal-messaging.test.ts` (terms evidence), `tests/sql/race-delivery.sh`
(two claims at once). Real inbox delivery is **not** proven by any of them.
