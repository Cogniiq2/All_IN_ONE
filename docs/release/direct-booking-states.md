# Direct booking: who knows what, at every boundary

One stay crosses four systems. Each row names the system that is **right** when two
disagree, what we keep, what makes a repeat harmless, how long we wait and who
finishes the job when something stops half-way. State names:
`docs/booking-state-machine.md`.

```mermaid
stateDiagram-v2
    [*] --> quoted: live Beds24 price
    quoted --> locking: nights reserved locally
    locking --> hold_created: Beds24 accepted
    locking --> hold_failed: Beds24 refused
    hold_created --> payment_session_created: PayPal order or Stripe intent
    payment_session_created --> payment_pending: provider reviews the capture
    payment_session_created --> paid: verified capture
    payment_pending --> paid: provider completes
    payment_session_created --> releasing: lease and grace over, no payment evidence
    hold_created --> releasing: guest starts over, or lease over
    releasing --> released: Beds24 read back as cancelled
    releasing --> release_failed: no proof
    release_failed --> releasing: next sweep
    paid --> finalizing
    finalizing --> confirmed: Beds24 read back as confirmed
    finalizing --> paid_unfinalized: Beds24 did not answer
    paid_unfinalized --> finalizing: reconciliation
    confirmed --> releasing: authorised cancellation
    released --> cancelled
```

A verified capture always wins, whatever state it finds. Anything the machine cannot
explain ends in `manual_review`, with the nights still held.

| # | Boundary | Authority | Durable record | Retry key | Wait | When it stops half-way |
|---|---|---|---|---|---|---|
| 1 | Quote | Beds24 offer | quote and components on the intent | none: every quote is a new read | 10 s per call; quote valid 20 min | the guest quotes again; the total is compared again before the hold |
| 2 | Press "Zahlungspflichtig buchen" | Postgres | `bolagio_booking_intents`, accepted term versions | attempt id of this checkout + stay + party + setup | — | a second press finds the first booking |
| 3 | Reserve the nights here | Postgres exclusion constraint | `locking` with its expiry | intent id | 120 s | the lock lapses; nothing was sent to Beds24 |
| 4 | Hold at Beds24 | Beds24 booking | `bolagio_external_operations`, `beds24_booking_id` | `beds24:create_hold:<intent>` | 10 s | outcome unknown: search Beds24 by reference; **never a second create** |
| 5 | Payment order | PayPal / Stripe | `bolagio_payment_attempts` (one open per booking) | deterministic request id | 12 s | the next press reads the same order |
| 6 | Guest approves | provider | nothing until a verified event or a read | order id | until lease end (15 min) | sweep asks the provider before it releases |
| 7 | Capture | provider | inbox row, attempt, amounts | capture request id; provider event id is unique | 12 s | `unknown`: no release and no "nothing was charged"; reconciliation reads the order |
| 8 | Webhook | provider signature | `bolagio_payment_events` | event id | provider redelivers | stored first, processed after; failed work is retried with backoff |
| 9 | Confirm at Beds24 | Beds24 read back | `beds24_verified_at` | `beds24:finalize:<intent>` | 10 s | `paid_unfinalized`, severity 1, retried; the nights stay held |
| 10 | Guest message | Resend's answer, then its webhook | delivery row + outbox event | delivery id as idempotency key | 9 s per run | same key returns the first message for 24 h; later a person decides |
| 11 | Release of an unpaid hold | Beds24 read back | transition log, `released` | intent id | lease 15 min + grace 120 s + sweep ≤ 5 min | `release_failed`, nights stay closed, next sweep repeats |
| 12 | Cancellation of a paid stay | Beds24 read back | cancellation request with actor and refund decision | intent id | — | saga resumes; `cancelled` only after the nights are proven open |
| 13 | Refund | provider | refund rows with amount and provider id | refund id | provider time | state follows the provider's event, never our request |

## Properties that hold in every row

- Money is never taken without a hold, and a hold with payment evidence is never released.
- Nothing in the browser proves a payment. Pages read the booking back from the server.
- `DIRECT_BOOKING_ENABLED=false` stops new bookings only. Webhooks, reconciliation, the
  sweep, cancellation and mail keep working. An order the guest approved but we have not
  captured is withdrawn, not charged.

Proven locally by `tests/state-machine.test.ts`, `tests/integration/*`, `tests/sql/*` and
`e2e/guest/*`, against simulators. What only the real providers can prove:
`docs/release/proof-checklist.md`.
