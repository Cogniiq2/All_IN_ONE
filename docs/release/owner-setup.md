# Setup runbooks for the owners

Every step here changes an outside account, so only an owner runs it. Order and dates:
`docs/release/direct-booking-launch.md`. Which name goes where:
`docs/release/configuration-matrix.md`.

**Rules for all of them.** Enter a secret only in the provider's dashboard or with
`npx wrangler secret put <NAME> --env <staging|production>` (hidden prompt). Never in chat,
an e-mail, a file in this repository or a screenshot. Evidence is a screenshot **without**
values, or the printed result of a check.

Dashboard names below come from the providers' documentation of December 2026. Where a menu is
called something else, look for the function, not the word.

---

## 1. Beds24

**Mapping, confirmed by the repository record and the price tables of 12 October 2026:**

| Apartment | Property | Room |
|---|---|---|
| Schulstraße I | 354659 | 731147 |
| Schulstraße II | 354658 | 731146 |

The numbers run opposite to the apartments. Before use, open each room in Beds24 and compare
name and number. **Stop** if they differ from the table.

### 1.1 Access token

1. Beds24 → *Settings → Marketplace → API* → generate an **invite code** with exactly
   `bookings` (read, write) and `inventory` (read). No personal-data, financial or account scope
   beyond what the reservation import already uses (`docs/beds24-reservations.md`).
2. The code lives about 15 minutes and is exchanged once for a refresh token
   (`GET /v2/authentication/setup`). Do it on an owner's computer, store the refresh token only as
   the Worker secret `BEDS24_REFRESH_TOKEN`.
3. **One token per environment.** Production gets its own, so staging can be revoked alone.

*Expected:* Control → System shows the last Beds24 read as current.
*Stop:* `auth` in the inventory run's failure list (`docs/schedulers.md`).
*Rollback:* delete the token in Beds24.
A refresh token unused for 30 days expires; the schedulers use it daily.

### 1.2 Protection against double booking

| Check | Where to look | Must be |
|---|---|---|
| Overbooking Protection | account or property booking settings | **on** for both rooms |
| Booking.com auto-replenishment | Booking.com extranet, rates and availability settings; and the Beds24 channel settings | **off**, or proven not to reopen a night closed by a direct booking |
| Auto Actions | *Guest management → Auto actions* | none that writes to a guest or changes status for source `BoLaGio Direct` |
| Outgoing guest e-mail | the same area | none for direct bookings; the website sends them |
| Calendar in the channels | Booking.com and Airbnb calendars | a night closed in Beds24 closes in both. "Listing not published" is **not** proof of closure |

*Evidence:* one screenshot per row, both properties.
*Stop:* no launch while the first row is unproven. Nothing in our code can replace it.

### 1.3 One webhook, one receiver

The booking webhook has delivered to **staging** since 22 September 2026. It is per property, so
an empty account-wide list proves nothing. At the production cutover, for each property:

1. Generate a new secret (`openssl rand -hex 32`) and set it as `BEDS24_WEBHOOK_SECRET` on
   production.
2. Change the URL to `https://bolagio-residences.de/api/webhooks/beds24`, with the header
   `x-bolagio-signature`. Use `?token=` only if Beds24 offers no header: a token in a URL ends up in
   logs.
3. Save, change one internal note on an existing reservation, wait a minute.

*Expected:* Control → System: "webhook received" moves on production, and no longer on staging.
*Rollback:* the old URL and the old secret. The hourly import covers the gap either way.
Never two receivers: staging would keep importing guests' data.

### 1.4 Credits

Beds24 charges API requests against a five-minute allowance. The numeric limit of this account is
**unknown**; read it from the headers `x-five-min-limit-remaining` and `x-request-cost` in the
supervised test. Normal load is small: two calendars every 30 minutes, one import per hour, about
four calls per booking. A `rate_limit` failure means another integration shares the account.

---

## 2. Stripe (cards, Apple Pay, Google Pay)

Full guide with permissions: `docs/booking-platform/stripe-configuration.md`. The account must
belong to **BoLaGio GmbH** (decision D-24).

1. Restricted key: PaymentIntents *Write*, Charges and Refunds *Write*, everything else *None*.
2. Webhook destination `…/api/webhooks/stripe`, API version `2026-11-18.endive`, exactly 12 events:

   `payment_intent.amount_capturable_updated` · `payment_intent.succeeded` ·
   `payment_intent.processing` · `payment_intent.payment_failed` · `payment_intent.canceled` ·
   `refund.created` · `refund.updated` · `refund.failed` · `charge.dispute.created` ·
   `charge.dispute.funds_withdrawn` · `charge.dispute.funds_reinstated` · `charge.dispute.closed`
3. `STRIPE_MODE` `test` (staging) or `live` (production), plus the three keys of the **same**
   account and mode.
4. **Apple Pay and Google Pay:** *Settings → Payment method domains* → add
   `bolagio-residences.de`, in test and in live separately, and enable both wallets. Add `www` only
   if it ever serves a page; today it redirects. Cards must be the only other method.

*Verify:* credential check → no problem, zero Customers access. A real iPhone shows Apple Pay in
Safari with a card in Wallet; Chrome on Android shows Google Pay.
*Stop:* live keys on staging are refused by the code; do not work around it.
*Rollback:* remove `STRIPE_MODE`. Cards disappear from the checkout, PayPal stays, webhooks for old
payments need the other three secrets, so **keep those** until every payment is settled.

## 3. PayPal

1. developer.paypal.com → *Apps & Credentials* → one app per mode. A **business** account of
   BoLaGio GmbH.
2. Webhook `…/api/webhooks/paypal` with exactly ten events:

   `CHECKOUT.ORDER.APPROVED` · `PAYMENT.CAPTURE.COMPLETED` · `PAYMENT.CAPTURE.PENDING` ·
   `PAYMENT.CAPTURE.DENIED` · `PAYMENT.CAPTURE.DECLINED` · `PAYMENT.CAPTURE.REFUNDED` ·
   `PAYMENT.CAPTURE.REVERSED` · `CUSTOMER.DISPUTE.CREATED` · `CUSTOMER.DISPUTE.UPDATED` ·
   `CUSTOMER.DISPUTE.RESOLVED`
3. `PAYPAL_MODE`, `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, `PAYPAL_WEBHOOK_ID`.

If the dashboard does not offer one of the names, leave it out and note it; the credential check
then names the difference.

### Prove them in the sandbox

`docs/release/proof-checklist.md`: one computer, simulated Beds24, nothing deployed.

### Check the staging Worker's keys without a payment

```bash
bash scripts/check-staging-payment-credentials.sh
```
That script is pinned to two older commits and deploys the staging Worker. **Update the pins to the
approved commit first**, and run it only with permission for a staging deployment. It reads; it
creates no order.

---

## 4. Guest mail: Resend beside Microsoft 365

| | Domain | Used for |
|---|---|---|
| Microsoft 365 (exists) | `bolagio-residences.de` | people: `info@…`, replies |
| Resend (new) | `mail.bolagio-residences.de` | messages written by the website |

Sender: `BoLaGio Residences <buchung@mail.bolagio-residences.de>` (proposed). Reply-To:
`info@bolagio-residences.de`. A subdomain keeps a problem with automatic mail away from the
owners' own mailbox.

1. Resend → *Domains* → add `mail.bolagio-residences.de`, region EU (Ireland).
2. In Cloudflare → *DNS*, add exactly the records Resend shows, all **DNS only** (grey cloud).
   Expected shape: DKIM TXT `resend._domainkey.mail`, and on `send.mail` one MX and one SPF TXT.
   **Do not touch** the apex: its MX, its single SPF record (`include:spf.protection.outlook.com`),
   `selector1/2._domainkey` and `_dmarc` belong to Microsoft 365. Never add a second SPF record to
   one name.
3. DMARC: the apex policy (`p=quarantine`, relaxed) already covers the subdomain. DKIM with
   `d=mail.bolagio-residences.de` aligns. No new record needed.
4. API key: *Sending access*, this domain only → `RESEND_API_KEY`.
5. Webhook `…/api/webhooks/resend` with the delivery events → `RESEND_WEBHOOK_SECRET`.
6. **Turn off open and click tracking** for the domain. It would write to guests' devices and need
   consent.
7. Microsoft Defender → *DKIM* for the apex → *Enabled* (published keys alone do not sign).

*Verify:* one message to a Gmail and one to an Outlook address an owner reads → *Show original*:
`spf=pass`, `dkim=pass header.d=mail.bolagio-residences.de`, `dmarc=pass`; Control shows
**delivered**, not only accepted.
*Rollback:* `BOLAGIO_GUEST_MAIL` empty. Events wait; those older than their limit are dropped.

On staging only `resend` **with** `BOLAGIO_MAIL_ALLOWED_RECIPIENTS` works; on production the
allow-list is refused.

## 5. n8n: staff messages only

Import W1–W6 from `n8n/workflows/` (all inactive), following `n8n/runbooks/production-activation.md`.
**Never** import `n8n/retired/`: it is the old guest sender and would be the second writer.

**No duplicate receipts.** Exactly these may write to a booking guest: the website (`app`). Turn
off, or leave off: Stripe → *Customer emails* → successful payments and refunds; Beds24 Auto
Actions; the retired n8n workflow. PayPal's own payment notice cannot be turned off; it is a payment
notice, not a booking confirmation.

*Verify:* W1 claims staff events only; a signed test alert reaches the chosen person.
*Rollback:* deactivate the workflow. Events wait in the database.

## 6. Cloudflare

1. **Workers Paid** before the first paid booking: one scheduler tick exceeds the free limits of
   10 ms CPU and 50 outside calls.
2. Secrets and variables per the matrix. Then, without values:

   ```bash
   npx wrangler secret list --env production --format json > /tmp/names.json
   ```
   ```bash
   node scripts/release-preflight.mjs --names /tmp/names.json --env production --paid
   ```
   Expected at launch: exit 0. Today it names the missing approvals, which is correct.
3. **Preview builds.** Every pushed branch currently uploads a build to `bolagio-staging` and
   `bolagio-preview`. Worker → *Settings → Builds* → disable builds for non-production branches, or
   accept it knowingly: the staging Worker holds live Beds24 access.
4. Rate-limit rule and later rules: `docs/release/edge-plan.md`.

## 7. Scheduler

`docs/schedulers.md`: one owner per environment. For production: the Worker trigger
`*/5 * * * *` with `SCHEDULER_TRIGGER_ENABLED`, in one reviewed commit, **after** Workers Paid.
*Verify:* every heartbeat in Control → Automations within ten minutes. *Rollback:* remove both.

## 8. Alerts reach a person

`BOLAGIO_MAIL_NOTIFY` (staff inbox) and W3 (chat or e-mail). Name one person per week who answers
severity 1: money without a confirmed stay. Prove it once: stop the staging scheduler for 30
minutes and wait for the message.

---

## 9. Costs

Looked up through web search on 28 December 2026; provider pages could not be opened from here.
**Confirm at checkout.** List prices, without VAT.

| Item | Price | When |
|---|---|---|
| Supabase Pro, organisation of BoLaGio, first project | $25 / month | **needed**: before the cutover |
| second small project (staging) | about $10 / month | needed if staging is to stay on; a free project is enough for synthetic data |
| Cloudflare Workers Paid | from $5 / month | **needed** with the scheduler |
| Resend | free up to 3,000 / month and 100 / day | needed, no cost at this size |
| Stripe, PayPal fees | per payment; **the German rates of these accounts are unknown** | read in the dashboard before deciding a direct-booking price |
| Point-in-time recovery | about $100 / month | optional |
| Cloudflare Pro (more rate-limit rules) | unknown | optional |
| Turnstile | free | optional; needs the privacy text first |
| Beds24 | existing contract; extra credits **unknown** | – |

Sources: supabase.com/pricing, developers.cloudflare.com/workers/platform/pricing,
developers.cloudflare.com/waf/rate-limiting-rules, resend.com/pricing.
