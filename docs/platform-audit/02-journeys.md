# 2 — Customer journeys (brief §6) and their weaknesses

Each table row covers one step. The brief's 13 attributes are folded into five columns to stay readable:
- **Flow:** trigger → code → database operation / state transition.
- **Signals:** webhook, automation and email.
- **Visibility:** what an operator can see in Control.
- **Failure → recovery:** failure mode, retry and recovery procedure.
- **Notes:** timing and security.

Labels as in [README.md](README.md). The finding IDs (F-xx, A-xx, R-xx, …) point into [03-findings.md](03-findings.md).

## 2.A Residences (direct booking — built, shut)

Direct booking is gated three times today: `DIRECT_BOOKING_ENABLED=false` (V-live on production), `bolagio_units.is_bookable=false`, and empty legal registries (`lib/legal/booking-terms.ts:100-120`, so `directBookingPermitted()` refuses). Every guest therefore takes the enquiry flow (§2.B.1).

| Step | Flow | Signals | Visibility | Failure → recovery | Notes |
|---|---|---|---|---|---|
| Availability | `GET /api/booking/availability` → `getAvailability` (`lib/booking/service.ts:217`) → cache `bolagio_unit_inventory_days`, live Beds24 fallback | Beds24 webhook invalidates nights | Calendar, `CACHE_STALE` after 6 h | Beds24 down → 503 `provider_unavailable` | 120/min/isolate; no personal data |
| Quote | `POST /api/booking/quote` → `getQuote` (`service.ts:321`), live Beds24 offer incl. bedroom package | — | — | 503 | price never computed by the site; valid 20 min |
| Reservation | `POST /api/booking/intent` → `startBooking` (`service.ts:514`), terms version check, idempotent key | `booking.created` | Direct bookings | `terms_changed`, gate refusal | 10/min |
| Hold | `acquireHold` (`lib/booking/hold.ts:83`): local exclusion lock 120 s → live re-check → tracked Beds24 create (`beds24:create_hold:<intent>`) → read-back | external-operation ledger | Payments, System | timeout → `outcome_unknown`, never retried blindly (BLG01) → reconciliation | lease 15 min + 120 s grace |
| Checkout | `POST /api/booking/payment/order` → Stripe PaymentIntent (manual capture, card only) or PayPal order | — | Payments | expired hold/quote refused; < 3 min of hold left refused | reference = bearer token |
| Payment verification | `POST /api/booking/payment/capture` → re-read provider + Beds24 → server capture → `bolagio_record_payment_capture` | provider webhook stored in the inbox | Payments | mismatch → `manual_review`; lost response → `outcome_unknown` → read-back | **Gap R-06:** a guest who approves and closes the tab is never captured; the authorisation is withdrawn at lease expiry |
| Beds24 confirmation | `finalizeBooking` (`lib/booking/finalization.ts:53`): hold read-back → tracked confirm → read-back must equal `BEDS24_CONFIRMED_STATUS` → `confirmed` + `booking.confirmed` in one transaction | outbox `booking.confirmed` | CRITICAL `PAID_UNFINALIZED` | retried ×12 → manual review; hold kept; crash during `finalizing` is escalated, not re-finalised (R-07) | live `confirmed` write unproven (Doc) |
| Confirmation email | n8n pump (60 s) → Guest Message → `/api/internal/messages` prepare (suppresses unless confirmed + paid + Beds24 verified) → SMTP → complete | `bolagio_message_deliveries` | Automations | transport `disabled` ⇒ `skipped` **final**; SMTP timeout after acceptance ⇒ possible duplicate | **HTML part = raw text (F-10)**; no Reply-To; n8n inactive |
| Invoice / receipt | `invoice.required` event → operator alert only | — | alert | none | **Missing**: no invoice document to the guest |
| Pre-arrival (−3 d), check-in day, checkout (−1 d) | operations pass after each reconcile → `bolagio_emit_guest_events` | outbox → n8n → SMTP | Automations | as above | **No check-in instructions or access information anywhere** (by design, never decided) |
| Guest communication | — | `booking.cancelled`, `payment.failed`, `payment.refunded`: silent or operator-only | — | — | **Missing:** cancellation, refund, failed-payment and hold-expired guest emails |
| Cleaning / turnover | direct: `bolagio_sync_turnovers` → `cleaning.*` → n8n → webhook; channel stays: board only | cleaning events | Cleaning board, `TURNOVER_OVERDUE/UNASSIGNED` | transport disabled by default | channel turnovers emit no events |
| Cancellation | Control `cancelBookingAction` (`lib/admin/actions.ts:256`) → release saga (`lib/booking/release.ts:54`) | `booking.cancelled` | Booking detail, audit | paid requires admin + `OPERATOR_PAID_CANCELLATION_ENABLED` (staging only) + typed reference | no guest self-service |
| Refund | decision in Control → `refund_state=required` (HIGH alert) → **manual refund in the provider dashboard** → webhook settles | refund webhook | Booking detail | missing webhook → SQL by hand | `executeRefund()` has no caller; **F-02** amount not checked |
| Review request | `review.requested` +1 d | — | — | always suppressed (`REVIEW_REQUEST_BASIS = null`) | needs a legal basis |
| Failed / incomplete | sweep after 180 min (`reconciliation.ts:215-243`) → handler map; financially ambiguous cases always escalated | jobs | Operations inbox | **F-03** stuck claims | |
| Manual bookings | entered in the Beds24 UI → imported as source `manual` | — | Reservations | — | |
| OTA bookings (Booking.com, Airbnb) | Beds24 webhook → `refreshReservation` (`lib/booking/reservation-sync.ts:522`) + hourly import | — | Reservations, Calendar, Cleaning | webhook store failure → 200 (G-W5); hourly import is the floor | no guest messaging (OTA owns it); **no Airbnb finance adapter**; Booking.com via a manual statement CSV |

## 2.B Galerie 26 and Residences enquiries (live in production today)

### 2.B.1 Residences website enquiry

| Step | Flow | Signals | Visibility | Failure → recovery | Notes |
|---|---|---|---|---|---|
| Submit | `POST /api/enquiry` → `normalise()` (`lib/enquiry/website.ts:153-221`), 32 KB cap, same-origin check | — | — | 400 / 403 / 429 | **missing Origin is allowed**; no Turnstile, no honeypot |
| Deliver | n8n `bolagio-website-enquiry` → Data Table dedupe → Graph `sendMail` from `info@` to `info@`, Reply-To = guest | n8n Data Table (no personal data) | **none in Control** | Graph failure → 502 to the browser (never a false success ✔); **n8n execution not saved, no alert** | same workflow, token and table for staging and prod |
| Acknowledge | browser shows `/thank-you/<kind>` after `{accepted:true}` | — | — | — | **no acknowledgement email to the guest** |
| Follow-up | Outlook only | — | — | — | **no owner, status, deadline or conversion record**; the success copy promises "usually the same day" |

### 2.B.2 Galerie 26 artwork enquiry

| Step | Flow | Notes |
|---|---|---|
| Discovery | `/gallery`, `/gallery/werke/[id]` (noindex until `GALLERY.indexable`) | static catalogue `lib/gallery/data/artworks.json` (20 works, all `available`) |
| Enquiry | `POST /api/gallery/enquiry` → `parseEnquiry` (`lib/gallery/enquiry.ts:133-151`), honeypot, 5/10 min | no Origin check, no body cap; the internal `price.cents` is sent to n8n even when hidden |
| Delivery | owner-built n8n workflow (not in the repository) → Graph | unauditable; the token is shared with staging |
| Acknowledgement / assignment / status / conversion | — | **missing / unknown** |
| Availability / sale | change JSON → re-import → deploy | **no sale record, no reservation, no link to finance; two buyers can both be invited to purchase the same work** |

**How an enquiry can be lost, duplicated, forgotten or wrongly marked complete (Residences + Galerie):**

1. **Lost.**
   - Graph returns 202, then the message is junked, moved by a rule or deleted. There is no second copy.
   - A Graph failure leaves no n8n trace.
   - A guest who gives up after a 502 exists nowhere.
2. **Duplicated.** The Find → Send → Record race in n8n, or a Record failure after a successful send.
3. **Forgotten.** No owner, deadline or reminder.
4. **Wrongly complete.** Graph 202 means "accepted", not "seen". The thank-you page implies the request is being handled.

### 2.B.3 Residence Privileges sign-up

`/api/guest/privileges/signup` writes the outbox event `guest_privileges_verify` (`lib/privileges/signup.ts:71-95`). The pump has no route for it, so it dead-letters after 8 attempts. The page says *"Wir haben Ihnen eine E-Mail geschickt"* (`lib/content/success.ts:530-539`). **This is false success (P1 before any QR code points to it).** The single-use token also travels into n8n execution data.

## 2.C Atelier (code-complete; staging preview only)

| Step | Flow | Signals / email | Visibility | Failure → recovery | Notes |
|---|---|---|---|---|---|
| Discovery | `loadAtelierPublic()` (`lib/atelier/public.ts:33-64`) → RPC `atelier.public_editions` (published + cancelled, `ends_at > now()`) | — | — | DB error → empty state, logged | noindex until `ATELIER_SITE.announced` |
| Selection / quantity | `/atelier/events/[slug]` → `/atelier/checkout/[slug]`; quantity validated by zod, `maxPerOrder` and SQL | — | — | — | |
| Availability | `deriveAvailability` (`lib/atelier/availability.ts:21-36`) on aggregate `remaining`; authoritative `seats_taken` (`atelier_core.sql:300-311`) | — | Edition figures | — | **F-11:** "Buchbar" / `InStock` while sales are globally closed |
| Seat hold | `create_order_with_hold` (`core.sql:318-378`), `FOR UPDATE` on the edition, 35-minute constant hold, price/VAT snapshot | — | Orders | — | race-tested: 6 sold / 34 refused (V-test `race.sh`); **hold DoS (A-05)** |
| Checkout initiation | `POST /api/atelier/checkout` → `startCheckout` (`lib/atelier/checkout.ts:37-107`) | — | — | Stripe error → order cancelled | 8/min/isolate; honeypot |
| Stripe session | `checkoutSessionParams` (`stripe.ts:71-108`): card only, EUR, DB `unit_amount`, `tax_behavior: inclusive`, metadata `bolagio_area=atelier`, expiry 31 min, idempotency `atelier-checkout-<order>` | — | — | attach fails → 503, hold lapses, no money moved | |
| Success | webhook `checkout.session.completed` → `confirm_order_paid` (one SQL transaction: verify amount/currency/livemode/PI, issue N tickets, `paid`, audit, outbox) | `order_confirmation` | Orders, audit | mismatch → `requires_review` + internal `order_review` mail | **F-01:** no edition-status check |
| Failed payment | inside Stripe Checkout; `async_payment_failed` → `cancel_pending_order` | — | — | — | card only, so async payment is excluded |
| Expired checkout | `checkout.session.expired` → `expired`, seats freed; the cron expires stale holds at hold + 15 min | — | — | a late `completed` after expiry → capacity re-check → issue or review | |
| Success page | reads the order by session id (`checkout/success/page.tsx:36-46`); polls every 3 s for ~2 min | — | — | never "confirmed" before the webhook ✔ | |
| Payment received, fulfilment pending | `requires_review` | internal mail only | "Needs a person" | — | **missing guest communication (A-07)** |
| Ticket issuance and QR | 100-bit random Crockford codes (`core.sql:278-298`); QR = code; inline CID PNG (`email/qr.ts`) | — | Tickets | **F-05:** a render error suppresses the email permanently | codes stored in plaintext |
| Confirmation | outbox `order_confirmation` (best-effort inline after the webhook, otherwise cron) via Resend | `sent` = accepted | outbox counts only | 8 attempts, **no backoff, no dead-letter alert** | no `.ics`; no VAT line |
| Receipt / invoice | — | — | — | — | **missing (A-06)**; Stripe receipt setting unknown |
| Reminder | cron 20–28 h before start → `queueReminders` (`lib/atelier/cron.ts:16-37`) | `reminder` | — | **no scheduler (F-04)** | `reminder_sent_at` is set at *queue* time; skips `partially_refunded` |
| Check-in | Control `/admin/atelier/check-in` → `atelier.check_in` (`core.sql:519-567`) `FOR UPDATE` → admitted / duplicate / wrong_edition / void / not_paid / unknown; append-only `checkins` | — | Door view | online only; camera needs `BarcodeDetector` (not in iOS Safari, Assumption) | V-test core.sql E |
| Attendance | `edition_figures.checked_in`, CSV export | — | Edition | — | export not audited; no no-show report |
| Event change | time change with payers → `schedule_change` per order | email | audit | dedupe on start time drops a doors-only change | **artist, DJ, theme or description changes notify nobody** |
| Cancellation (by BoLaGio) | `cancel_edition` (`admin.sql:64-98`) | `event_cancelled` | audit | **F-01**: open Stripe sessions not expired | the email promises a full refund that is not automatic (A-08) |
| Refund | `request_refund` → Stripe refund (idempotency per row) → `record_refund` via webhook only | `refund_confirmation` (full only) | Orders | out-of-order refund events overwrite (A-11); partially refunded orders cannot be topped up in Control | gated by `ATELIER_REFUNDS_ENABLED` + admin + typed number |
| Post-event / review | — | `thank_you` kind reserved, no renderer | — | — | **missing** |
| Waitlist join | `POST /api/atelier/waitlist` (consent, unique per edition+email, no enumeration) | `waitlist_joined` | Edition | — | the general waitlist promise is never fulfilled (no notify path) |
| Waitlist notify | manual broadcast to ≤200 entries (`admin-actions.ts:401-427`) | `waitlist_opening` | audit | can fire for a cancelled edition | **no fairness policy** |
| Private / corporate enquiry | `POST /api/atelier/enquiry` → **stored first** → receipt + internal notification queued | `enquiry_receipt`, `enquiry_notification` | `/admin/atelier/enquiries` with statuses | insert and enqueue not atomic (duplicate on retry); notification silently suppressed without `ATELIER_NOTIFY_EMAIL` | the receipt promises no response time |

## 2.D Customer-experience weaknesses (deliverable 7)

1. **Silence where a premium brand speaks.**
   - No acknowledgement for Residences or Galerie enquiries.
   - No email in five situations: payment received but under review; cancellation; refund pending; refund failed; partial refund.
   - No post-event thank-you.
2. **Promises the system does not keep.**
   - The cancellation email says "Wir erstatten den vollen Betrag", but refunds are manual and can be switched off.
   - Privileges: "we sent you an email", and nothing is sent.
   - Residences thank-you: "usually the same day", with no tracking behind it.
3. **Visual inconsistency.** Three palettes, none matching the site. No image logo; the brand PNGs are white masks, invisible on white. Residences guest mail is plain text with a broken HTML part.
4. **Missing practical information.**
   - No `.ics` file, no VAT line, no receipt.
   - No check-in instructions for Residences.
   - The Atelier reminder relies on the original email for the QR codes, and Outlook blocks images by default.
5. **Misleading availability.** "Buchbar" during the announce-only phase.
6. **English is not crawlable, and English email is partial.** Internal mails are German only, which is fine. Guest mail has EN variants, but language is captured inconsistently.

## 2.E Automation weaknesses (deliverable 8)

1. No clock: nothing runs on a schedule in any environment (F-04).
2. n8n sits on the critical path of guest email (Residences) while also being the only monitor. A single n8n outage silences both the mail and the alarm (G-H1).
3. A `disabled` transport consumes real messages as `skipped` instead of holding them.
4. No delivery webhooks, so the automation cannot react to bounces.
5. Retries without backoff in the Atelier outbox; permanent 4xx errors are retried; no dead-letter alert.
6. Stuck claims in two Residences queues (F-03); the Atelier `stripe_events.attempts` counter is never incremented.
7. Enquiry automation (n8n → Graph) has no error workflow, and its failed executions are not saved.
8. Unversioned production automation (the Galerie 26 workflow).
9. Staging and production share one enquiry workflow, token, Data Table and inbox.
