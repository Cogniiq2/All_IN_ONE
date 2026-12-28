# What still has to be proven outside this repository

Local proof uses simulators and synthetic data. Nothing below has been run against a real
provider. **An open mandatory row (M) means NO-GO for paid booking.**

For each row keep, outside Git: UTC time, environment, commit, booking reference, a screenshot
without personal data or keys, the result.

**Setup for the PayPal, Stripe, mail and phone rows.** One computer, nothing deployed, no real night
held: Beds24 is simulated, the database is local. Needs Node 22, PostgreSQL client and server tools,
and a file **outside** the repository with sandbox keys only.

```bash
npm ci
```
```bash
npm run stack:up
```
```bash
node scripts/sandbox-harness.mjs ~/bolagio-sandbox.env --origin https://<tunnel address>
```
Expected: `ready: …`, `offered: paypal, stripe`. It refuses live keys, any other name in the file and
a database elsewhere. The tunnel is needed for PayPal's webhook and for phones; Stripe's CLI
(`stripe listen --forward-to …`) replaces it for Stripe. Apple Pay needs the tunnel's domain
registered in Stripe's test mode, so use a fixed tunnel name for ST-06.
**Cleanup:** Ctrl+C, `npm run stack:down`, delete the tunnel and its webhook in both dashboards.

Not run so far: no sandbox keys were available here. The harness itself was started and stopped with
dummy keys.

## PayPal sandbox

The full instructions for cases 1–17: `docs/paypal-sandbox-e2e.md` §2.

| ID | M | Do | Pass when | Local counterpart |
|---|---|---|---|---|
| PP-01 | M | pay, stay on the page | `paid`, then `confirmed`; one outbox event | G01 |
| PP-02 | M | go offline right after approving | the webhook alone captures or applies it; one `paid_at` | G07 |
| PP-03 | M | close the tab after approving | `confirmed` within one pass | integration |
| PP-04 | M | close during "confirming" | same; one capture at PayPal | G06 |
| PP-05 | M | double click; two tabs | one order, one capture | G08 |
| PP-06 | | reload the return page | same answer, no new order | integration |
| PP-07 | M | cancel at PayPal | hold stands, then released after lease, grace and sweep | G04 |
| PP-08 | M | declined funding source, then a good one | `denied`, then `paid` on the same order | G05 |
| PP-09 | M | resend COMPLETED twice | stored once, no change | integration |
| PP-10 | | resend APPROVED after COMPLETED | no change | integration |
| PP-11 | M | altered signature | stored as failed, never processed | integration |
| PP-12 | M | amount off by one cent (staging row) | `manual_review`, no confirmation | integration |
| PP-13 | | capture without an answer | `unknown`, no release; resolved by reading | G06 |
| PP-14 | M | Beds24 refuses to finalize | `paid_unfinalized`, alert, later confirmed | G03 |
| PP-15 | M | pay in the last second of the lease | refused, or paid and kept; never paid and released | G09 |
| PP-16 | M | refund in the dashboard | `refunded`, booking unchanged, money in the books once | integration |
| PP-17 | | pending payment, if the sandbox offers it | nights held; later `paid` | G10 |
| PP-18 | M | **a genuine event verifies** | `verification = verified`. We send PayPal the parsed body again; only a real event proves that this matches | none possible |

## Stripe test mode

| ID | M | Do | Pass when | Local |
|---|---|---|---|---|
| ST-01 | M | card `4242…4242` | authorised, then captured by the server; `confirmed` | G20 |
| ST-02 | M | 3-D Secure card `4000 0025 0000 3155`, complete it | as ST-01 | – |
| ST-03 | M | the same, fail the challenge | nothing charged, hold stands | – |
| ST-04 | M | declined card `4000 0000 0000 0002` | message, hold stands, second try works | G21 |
| ST-05 | M | card, then switch to PayPal | intent cancelled, one payment | G22 |
| ST-06 | M | Apple Pay, real iPhone, Safari | sheet shows BoLaGio and the exact total; `confirmed` | – |
| ST-07 | | Google Pay, real Android, Chrome | the same | – |
| ST-08 | M | webhook resend; wrong signature | once; refused | integration |
| ST-09 | M | full and partial refund in the dashboard | state and books follow the event | integration |
| ST-10 | | dispute test card | case recorded, severity 1 | integration |

An emulated iPhone in Chromium (test G21) proves the layout. It is **not** Safari and says nothing
about Apple Pay.

## Mail

| ID | M | Do | Pass when |
|---|---|---|---|
| ML-01 | M | one booking in German, one in English, to a Gmail and an Outlook inbox | in the inbox, not in spam; SPF, DKIM, DMARC pass; Control says **delivered** |
| ML-02 | M | reply to it | arrives at `info@` |
| ML-03 | M | replay the event; press "resend" once | no second copy; exactly one with sequence 2 |
| ML-04 | M | cancel before the access message is due | the access message never leaves |
| ML-05 | | send to Resend's bounce address | `bounced`, staff alert |
| ML-06 | M | look for a second sender: Stripe receipt, Beds24, n8n | none |

## Phones

| ID | M | Do | Pass when |
|---|---|---|---|
| PH-01 | M | real iPhone, Safari: whole booking with card and PayPal | no zoom, no overflow, return from PayPal lands on the booking |
| PH-02 | | real Android, Chrome | the same |
| PH-03 | | screen reader through the four steps | every field, error and price is spoken |

## Beds24, live — **separate written permission each time**

**BD-01 (M). Hold → confirm → cancel.** The only approved stay is Schulstraße **II**, property
354658, room 731146, **19–21 January 2027**, one adult; approved on 6 November 2026 on conditions.
Ask again before running. Procedure: `docs/staging-live-test.md`. For a launch of Schulstraße
**I** (354659 / 731147) the same proof is needed on dates the owners choose (`docs/beds24-contract.md`
§4), because another property can have other channel settings.

| Moment | Beds24 | Booking.com | Airbnb |
|---|---|---|---|
| before | open, no booking | open in the calendar | open in the calendar |
| hold | booking `new`, room as above | **closed** | **closed** |
| confirmed | `confirmed`, still blocking | still closed | still closed |
| cancelled | `cancelled`, nights open | open again | open again |

Record: whether `reference` is returned, how long each channel took, remaining credits.
Clean up: cancel in the same hour. If the cancellation cannot be read back, cancel by hand in Beds24
and keep both calendars under watch.

**A listing that is not published shows no dates for a different reason.** If Airbnb is unpublished,
its calendar must show the night as blocked by the channel manager; "not findable" is not proof.

| ID | M | Do | Pass when |
|---|---|---|---|
| BD-02 | M | Overbooking Protection, auto-replenishment, Auto Actions | `owner-setup.md` §1.2, all rows |
| BD-03 | M | compare 60 days: website, Beds24, both channels | no difference |
| BD-04 | M | compare 5 totals per bedroom setup with Beds24 | equal to the cent |

## Infrastructure

| ID | M | Do | Pass when |
|---|---|---|---|
| IN-01 | M | restore a production backup into a scratch project | `verify.sql` passes, counts equal, duration noted |
| IN-02 | M | stop the staging scheduler for 30 minutes | a person receives the alert |
| IN-03 | M | one hour of scheduler ticks | no CPU or subrequest error in the Worker's metrics |
| IN-04 | M | 60 quick calls to `/api/booking/quote` from one address | blocked at the edge |
| IN-05 | | Cloudflare *Builds* | a pushed branch does not reach the staging Worker |
