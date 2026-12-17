# Atelier — set-up, runbook and launch

The companion to [README.md](README.md) (architecture) and [security-audit.md](security-audit.md).

Nothing below has been done on any real system. Every step marked **Owner** needs the owners' accounts.
Claude does none of it without explicit approval (Phase F).

## §status

| Area | State on branch `claude/bolagio-success-screens` | Provisioned anywhere? |
|---|---|---|
| Public pages `/atelier`, `/atelier/events[/slug]`, `/atelier/checkout/*`, `/atelier/private-events`, `/atelier/faq`, `/atelier/gutscheine` | Built. `noindex`, not in the sitemap, not linked from the homepage, navbar or Galerie 26 while `ATELIER_SITE.announced = false` (`lib/atelier/content.ts`) | Not deployed. Production runs `3287322`, which has no Atelier code |
| Atelier database (`supabase/atelier/`) | 2 migrations, rollbacks, `verify.sql`, SQL test suite | **No Atelier Supabase project exists** |
| Ticketing: Checkout Session, webhook, issuance, QR email, door, refunds, waitlist, private enquiries | Built and tested against simulators | **No Stripe object, endpoint or key exists for the Atelier** |
| Admin: `/admin/atelier` in BoLaGio Control | Built: editions, people, images, door, refunds, CSV, enquiries, outbox | Ships with the next Control deployment; shows "database not connected" until provisioned |
| Email (Resend) | Built: outbox, confirmation with CID QR codes, reminders, cancellation, schedule change, refund | **No sender domain or key**; transport `disabled` by default |
| Staging preview (`ATELIER_PREVIEW`) | Built: demonstration data, banner, checkout walkthrough, Control over demo rows; every write refused; refused in production and next to a real database ([staging-rollout.md §S0](staging-rollout.md)) | **On `bolagio-staging`** (no database, no Stripe, no email) |
| Ticket page `/atelier/tickets/[token]` (+ `/calendar.ics`) | Built: the signed link from the confirmation email (`ATELIER_TICKET_LINK_SECRET`, ≥ 32 chars). Live order and tickets read server-side; per-ticket QR only for a valid ticket — checked-in, refunded and cancelled tickets show no scannable code. Invalid token, missing secret or no database → the generic not-found page. `no-store`, `X-Robots-Tag: noindex, nofollow`, `Referrer-Policy: no-referrer` (middleware), disallowed in robots, not in the sitemap. Preview: a labelled demonstration at `/atelier/tickets/demo` (`?state=valid|checked_in|refunded|cancelled`), 404 everywhere else | Not deployed |
| Waitlist notifications (A-12, D-7) | Publishing an evening (draft → published), a released checkout hold, a full refund **and holds expired by the cron** (`expire_stale_holds_by_edition`) each call `notify_waitlist_batch(edition, k)` with k = setting `waitlist.per_seat` (default 3, held to 1–20) people per free seat, oldest first. The evening's own list is served first (outbox kind `waitlist_opening`); the remainder of the batch goes to the general "next evening" list (edition `NULL`, kind `waitlist_next_evening`, pointing to that evening). **Once rule:** a general entry is told about one on-sale evening, once — repeated announcements would be advertising without consent; joining the general list again re-arms the entry (back of the queue). `notified_at` and `notified_edition_id` are set in the same statement as the outbox row. Never in preview, never with the sales gate closed, never for an unpublished or cancelled evening | — |
| Costs and profitability (§4.8) | `/admin/atelier/editions/[id]`: budget and actual costs per category (integer cents, VAT only if typed, supplier, document reference). Entries are never edited or deleted: void (reason + operator) or correct (void + replacement, linked by `corrects_id`), each with an audit row, in one database function. Needs `atelier.edit`; refused in preview ("Preview — read-only"). Contribution = verified payments − confirmed refunds − verified Stripe fees − live actual costs; open refunds, pending fees and unreadable data are named as "incomplete" | — |
| Stripe fees (M-01) | After a webhook-verified payment, one read-only `GET /v1/payment_intents/{pi}?expand[]=latest_charge.balance_transaction` (5 s timeout) stores Stripe's own fee, net and currency in `atelier.payment_fees` (append-only, keyed by the `txn_` id, basis `verified`). Not available yet → nothing stored ("not verified"); the existing `atelier.cron` job (`/api/atelier/cron/outbox`) retries up to 5 paid orders of the last 14 days per run. Never estimated; never changes the order, its tickets or the webhook answer. `withStoredFees()` (`lib/atelier/fees.ts`) maps the rows to `ProviderPayment.fee` for `feePostings()` | — |
| Gift vouchers | **Disabled by design.** The page says they are not available; no purchase path exists | — |
| Sales gate | Closed unless `ATELIER_SALES_ENABLED=true` **and** the configuration is consistent **and** the ticket conditions are published (`sales.terms_version` + `sales.terms_url`) | Closed everywhere |

## Owner set-up (in this order)

### 1. Atelier Supabase project — Owner

1. Create a **new** project in the EU (Frankfurt). Do not reuse "ALL IN ONE" (`lqgtmoulqzmrhglabrms`), and do
   not use a project shared with Cogniiq or Haema. The app refuses sales if the Atelier URL or key equals the
   accommodation one (`config.test.ts`).
2. Settings → Data API → *Exposed schemas*: add `atelier`. The server reaches it with the service role and
   `Accept-Profile: atelier`. Exposing the schema grants nothing: anon and authenticated have no USAGE on it.
3. SQL editor, **in this order**, each in full:
   - `supabase/atelier/migrations/20261216120000_atelier_core.sql`
   - `supabase/atelier/migrations/20261216130000_atelier_admin.sql`
4. Run `supabase/atelier/ops/verify.sql`. It must end with `atelier verify: ok`. Anything else means stop and
   run the rollbacks in reverse order (`ops/rollback_20261216130000.sql`, then `_120000`). The rollbacks drop
   functions and refuse to drop tables that hold orders.
5. **Anonymous probe**, with the project's real anon key (Settings → API). Every call must be refused (401 or
   403, `permission denied for schema atelier`):

   ```bash
   URL=https://<project>.supabase.co; ANON=<anon key, from the dashboard>
   for t in orders tickets refunds waitlist private_enquiries email_outbox audit_log stripe_events editions settings; do
     curl -s -o /dev/null -w "$t %{http_code}\n" "$URL/rest/v1/$t?select=*&limit=1" \
       -H "apikey: $ANON" -H "Authorization: Bearer $ANON" -H "Accept-Profile: atelier"
   done
   curl -s -w " %{http_code}\n" -X POST "$URL/rest/v1/rpc/create_order_with_hold" -H "apikey: $ANON" \
     -H "Authorization: Bearer $ANON" -H "Content-Profile: atelier" -H "content-type: application/json" -d '{}'
   # GraphQL (pg_graphql) must not see the schema either: expect no "atelier" type in the answer.
   curl -s -X POST "$URL/graphql/v1" -H "apikey: $ANON" -H "Authorization: Bearer $ANON" \
     -H "content-type: application/json" -d '{"query":"{ __schema { queryType { fields { name } } } }"}'
   ```

   Record the output in §evidence. A single `200` is a NO-GO.
6. Auth → turn off sign-ups. The Atelier has no end-user accounts.
7. Backups: the paid plan's daily backups or PITR. The Atelier holds payment records; decide before the first
   sale.

### 2. Stripe — Owner

**Recommendation (A-1): a separate Stripe account for the Atelier**, in the same Stripe organisation as the
gallery. This gives:

- its own payouts, statement descriptor ("BOLAGIO ATELIER"), receipts and reporting;
- no shared dashboard for refunds;
- the gallery's products stay untouched.

If the owners keep one account, the code still isolates the Atelier by namespace (`bolagio_area=atelier`,
separate endpoint and secret); the accounting separation is then the bookkeeper's job.

For staging (test mode) and production (live mode), separately; never copy a test key to production or the
reverse:

1. **Restricted key**, named e.g. `bolagio-atelier-staging` / `bolagio-atelier-production`:
   - **Checkout Sessions: Write**
   - **Refunds: Write**
   - everything else: **None**

   The code calls exactly `checkout.sessions.create` and `refunds.create` (`lib/atelier/stripe.ts`). Store the
   key only as a Cloudflare secret (step 5).
2. **Webhook endpoint** `https://<host>/api/atelier/webhooks/stripe`, API version `2026-11-18.endive`. Subscribe
   exactly these events:
   - `checkout.session.completed`
   - `checkout.session.async_payment_succeeded`
   - `checkout.session.async_payment_failed`
   - `checkout.session.expired`
   - `refund.created`
   - `refund.updated`
   - `refund.failed`

   One endpoint per environment; do not point the accommodation endpoint at these events or the reverse. Its
   signing secret goes to `ATELIER_STRIPE_WEBHOOK_SECRET`.
3. **Payment methods.** The code allows only `card` per session (Apple Pay and Google Pay ride on card).
   SEPA, Sofort, Klarna and other delayed methods are excluded and need a separate evaluation (standing rule).
4. **Branding:** set the business name, icon and colours for Checkout, and the support email and phone the
   owners confirm. Do not invent them.
5. Stripe Tax is not used. The session sends gross prices (`tax_behavior: inclusive`); the VAT rate is the
   edition's, set by the operator from the Steuerberater's answer.

### 3. Email (Resend) — Owner

- A sending domain or subdomain the owners control, verified with SPF and DKIM, and DMARC at least `p=none`.
- The sender and reply-to addresses are the owners' choice; the code invents none. Until they exist,
  `ATELIER_EMAIL_TRANSPORT=disabled` and emails stay queued in the outbox.
- An API key restricted to *sending* for that domain.
- On staging, send only to authorised test mailboxes. This is enforced in code: outside production,
  `ATELIER_EMAIL_TRANSPORT=resend` needs `ATELIER_EMAIL_ALLOWED_RECIPIENTS` (exact addresses or `@domain`
  entries). Without it the transport stays disabled and sales close. A recipient outside the list is
  `suppressed` in the outbox, never sent. Setting the list in production is refused.

### 4. Scheduled calls — Owner

Two authenticated POSTs, each with header `Authorization: Bearer <ATELIER_CRON_SECRET>`:

| Endpoint | Every | Does |
|---|---|---|
| `/api/atelier/cron/outbox` | 5 min | sends queued emails (retries with backoff), expires stale holds |
| `/api/atelier/cron/reminders` | 1 hour | queues reminders for evenings starting in 20–28 h, then sends |

The caller is only a clock: both endpoints are idempotent and decide nothing about money. Any scheduler can
call them, including an n8n schedule node. The cron secret is not a payment secret. Seats are safe even if
the clock stops: an expired hold no longer counts against capacity (`seats_taken` ignores past
`hold_expires_at`), and Stripe expires the session.

### 5. Environment variables — Owner (Cloudflare → Worker → Settings)

All are server-side; none is `NEXT_PUBLIC`. Secrets are set as **secrets**, never as plain vars.

| Variable | Kind | Staging | Production |
|---|---|---|---|
| `ATELIER_SUPABASE_URL` | var | Atelier project URL | Atelier project URL (a separate project for production is recommended) |
| `ATELIER_SUPABASE_SERVICE_ROLE_KEY` | secret | | |
| `ATELIER_STRIPE_MODE` | var | `test` | `live` (refused outside production) |
| `ATELIER_STRIPE_SECRET_KEY` | secret | restricted test key | restricted live key |
| `ATELIER_STRIPE_WEBHOOK_SECRET` | secret | | |
| `ATELIER_EMAIL_TRANSPORT` | var | `resend` once the domain is verified | same |
| `ATELIER_RESEND_API_KEY` | secret | | |
| `ATELIER_EMAIL_FROM`, `ATELIER_EMAIL_REPLY_TO`, `ATELIER_NOTIFY_EMAIL` | var | owners' addresses | owners' addresses |
| `ATELIER_TICKET_LINK_SECRET` | secret | random, ≥ 32 chars | a different one. Without it the ticket page is not found and emails carry no ticket link |
| `ATELIER_EMAIL_ALLOWED_RECIPIENTS` | var | **required** with `resend`: the authorised test mailboxes | must be unset; refused |
| `ATELIER_CRON_SECRET` | secret | random, ≥ 32 chars | a different one |
| `ATELIER_REFUNDS_ENABLED` | var | `true` for the sandbox test | `true` only after the sandbox refund test passed |
| `ATELIER_PLACEHOLDER_MEDIA` | var | `true` allowed (labelled) | must be unset; refused |
| `ATELIER_SALES_ENABLED` | var | `true` for the test window | `true` only at the approved launch |

Production refuses `ATELIER_SALES_ENABLED=true` without a valid `ATELIER_NOTIFY_EMAIL` (A-16): nobody would
hear of a paid order that needs a person.

`ATELIER_STRIPE_SIMULATOR_URL` and `ATELIER_EMAIL_SIMULATOR_URL` are honoured only with `APP_ENV=local`; set
anywhere else, they close sales.

### 6. Database settings (Atelier SQL editor) — Owner, with legal sign-off

```sql
-- Only once the ticket conditions are final and published at that address.
update atelier.settings set value = '"2027-01"'::jsonb where key = 'sales.terms_version';
insert into atelier.settings(key, value) values ('sales.terms_url', '"/atelier/ticketbedingungen"')
  on conflict (key) do update set value = excluded.value;
-- Private-event guide prices are hidden until the owners publish them:
update atelier.settings set value = 'true'::jsonb where key = 'private.prices_published';
```

Without both terms settings, checkout refuses (`terms_not_configured`) and the public page shows "booking is
not open". The terms page itself (`/atelier/ticketbedingungen` or another URL) is **not built**, because the
text does not exist yet (§legal).

### 7. Cloudflare — Owner

- A WAF rate-limiting rule on `/api/atelier/checkout`, `/api/atelier/waitlist` and `/api/atelier/enquiry`
  (e.g. 10 requests/min per IP). The in-app limiter is per isolate and best-effort (`lib/atelier/http.ts`).
- Leave `/api/atelier/webhooks/stripe` without a challenge (Stripe cannot solve one); it verifies signatures.
- **MFA for BoLaGio Control** (Cloudflare Access in front of `/admin`, or app-level TOTP). This is a launch
  blocker, see the GO/NO-GO.

## Runbook

| Situation | What to do in `/admin/atelier` |
|---|---|
| New evening | *New evening* creates a draft. Set the VAT rate from the Steuerberater's answer, the price, capacity and times. *Publish* refuses without VAT, with price 0, or with a start in the past |
| Artist or guest | Add under *People*. Shown publicly only after *Confirm*, which needs the person's written agreement on file |
| Photos | Register under *Images*: consent recorded, or a placeholder (staging only). No stock photography |
| Door | *Door* tab on a phone: scan or type the code. Green: admitted. "Already admitted at 19:42": do not admit again. "Refund in progress", "not for this evening" or "unknown": send to the desk |
| Moved time | Edit the start. With paying guests, a change note is required and every guest is emailed |
| Cancelled evening | *Cancel evening* (type the address to confirm). Holds are released and payers are emailed. **No automatic refund**: refund each order deliberately |
| Refund | Admin only. *Refund…* on the order, type the order number and a reason. "Refunded": done. "Refused by Stripe": read the reason. "**Uncertain**": do nothing in Stripe; *Retry* is safe (same idempotency key). Tickets are void only when Stripe confirms |
| Refund request Stripe never accepted | *Withdraw*. The order returns to paid |
| Order "needs a person" | Paid, but the amount, currency or session did not match, or capacity was lost while paying. Check the payment in Stripe; refund or honour by hand. Never just mark it paid |
| Emails stuck | *Send queued emails now*. If failures persist, check the Resend domain and key |
| Webhook failed | Stripe dashboard → endpoint → resend the event. A failed or stale event is reprocessed; issuance cannot double |
| Suspected key leak | Roll the Stripe restricted key, the webhook secret, the Atelier service-role key or the cron secret in its own dashboard, update the Cloudflare secret, redeploy. Accommodation keys are unaffected (separate) |

## §legal — blockers before live sales (Owner + lawyer or Steuerberater)

Unresolved; none of them is decided by this code:

1. **Ticket conditions (Ticketbedingungen).** Content to cover: contract partner (BoLaGio GmbH), what is
   included, age limit and alcohol, late arrival, cancellation by the guest (transfer of name?), cancellation
   or change by BoLaGio (refund in full), photography at the evening, house rules, liability. The drink-paint
   skeleton with `{{…}}` placeholders is a starting point only. It must be published at `sales.terms_url`
   before sales.
2. **Right of withdrawal.** The checkout states that § 312g Abs. 2 Nr. 9 BGB excludes it for leisure services
   on a specific date. Whether a guided painting evening qualifies needs a lawyer's confirmation. The copy is
   marked `LEGAL REVIEW REQUIRED` in `lib/atelier/content.ts`.
3. **VAT rate** for a ticket that bundles a painting class, materials, the finished canvas and a welcome drink.
   Single or split rate? The Steuerberater decides. No rate is set anywhere in code or migrations; publishing
   requires one per edition.
4. **Datenschutzerklärung.** Add the Atelier processing:
   - ticket orders, the door check-in log, waitlist and enquiries;
   - processors: Stripe (payment), Resend (email), Supabase (EU hosting), Cloudflare;
   - Cloudflare Turnstile on the waitlist and private-enquiry forms, if `NEXT_PUBLIC_TURNSTILE_SITE_KEY` is
     set (a third-party script in the visitor's browser; consent decision — docs/website-enquiry.md §8);
   - retention: § 147 AO / § 257 HGB for payment records;
   - marketing consent: opt-in, recorded per order.
5. **Impressum:** unchanged operator (BoLaGio GmbH). Confirm whether the Atelier needs a separate mention,
   e.g. a venue or a cooperation with Galerie 26.
6. **Price indication (PAngV):** prices are gross incl. VAT; private-event guide prices are labelled
   non-binding. Owners confirm.
7. **Gift vouchers:** stay disabled until accounting (liability, single- vs multi-purpose voucher VAT), the
   3-year limitation (§ 195 BGB), redemption and terms are implemented and tested.

## Operational blockers (Owner)

- Venue: permitted capacity for Schulstraße 1, fire safety and escape routes for about 20 guests at tables.
- Alcohol: serving a welcome drink or selling drinks may need a Gaststättenerlaubnis or temporary permit
  (Bayreuth Ordnungsamt).
- Music: GEMA licence if music is played.
- Insurance: event liability; damage to paintings and venue.
- Photography: consent from guests and artists before any image is published (the admin records consent per
  image).
- Noise and closing time for After Dark (late evening).
- Real photography of the room and an evening, to replace every placeholder (production refuses
  placeholders).
- Hosts and artists: written agreements before anyone is shown as confirmed.

## Launch checklist

**A — Website publication (announce the Atelier, no sales):**

1. Owners review all copy (DE and EN) and the private-event guide prices.
2. Real photography with recorded consent.
3. The Atelier database is provisioned and §1 passes, including the anonymous probe. Without it, the
   waitlist and enquiry forms refuse.
4. Datenschutz updated for waitlist and enquiries (§legal 4).
5. Deploy to staging, verify pages, forms and emails to test mailboxes, then production.
6. Set `ATELIER_SITE.announced = true` (one commit). This turns on indexing, the sitemap, the homepage
   chapter and the Galerie 26 footer link.

**B — Live ticket sales (in addition to A):**

1. §legal 1–4 resolved; terms published; settings in §6 set.
2. MFA in front of Control.
3. Stripe live account set up (§2); live endpoint and its events verified with a Stripe test event.
4. Staging sandbox run (approved test window): buy, pay, receive the email with QR, scan at the door, refund,
   receive the refund email, cancel an evening. Record the results in §evidence.
5. Production: one real purchase by an owner, refunded, reconciled with the Stripe payout.
6. `ATELIER_SALES_ENABLED=true` on production, with explicit approval.

## §evidence

Local, on this branch, against real Postgres 16 and PostgREST, with the Stripe and Resend simulators. No
real Supabase project, Stripe account or mail domain was involved.

| Check | Result |
|---|---|
| `./scripts/atelier-db-test.sh` | All passed. The run covers: verify ok; core A1–G; concurrency race (6 orders, 34 refused, no oversell); admin H1–H6; admin rollback lossless; rollback refusal with 16 orders kept; full rollback; re-apply; verify ok |
| `npx vitest run` (all unit tests) | 1635/1635 passed (102 files), 68 of them Atelier |
| `npm run test:integration` | 159/159 passed, including "the accommodation webhook drops Atelier events" (run before the last Atelier-only change: the terms link, which no integration test touches) |
| Playwright, full suite on a fresh build | 54/54 passed: the 45 existing guest and admin tests, plus 9 Atelier tests (journey 4, admin 3, layout 2) |
| `npm run cf:build` | OpenNext build complete |
| Worker size (`wrangler deploy --dry-run --env staging`) | 2,558.58 KiB gzip (Free-plan limit 3,072 KiB). Before the static share image: 3,288 KiB with the Atelier, 3,040 KiB without |
| `./scripts/atelier-staging-check.sh` against a local production build | 33/33 checks passed |
| `npm run typecheck`, `npm run lint` | clean |
| Desktop 1280 and phone 390, all Atelier public pages and the Control screens | no horizontal overflow (`e2e/atelier/screens.spec.ts`) |
| Anonymous probe against a real Atelier project | **not run: no project exists** |
| Stripe sandbox (real test mode) | **not run: no Atelier key or endpoint exists** |

## GO / NO-GO

| Decision | Verdict | Why |
|---|---|---|
| **Website publication** (announce, no sales) | **NO-GO today.** GO once checklist A is complete | No real photography, no Atelier database (forms would refuse), privacy notice not yet covering waitlist and enquiries, copy not reviewed by the owners. Code side: ready (tested, noindex until announced) |
| **Live ticket sales** | **NO-GO** | Everything in A, plus: ticket conditions, the withdrawal question and the VAT rate are unresolved; no MFA on Control; no Stripe account, key or endpoint; no sandbox run on real Stripe; venue, alcohol, GEMA and insurance not confirmed |

Production readiness is **not** claimed. The code is complete for the scope and proven locally; nothing is
provisioned, and the blockers above are owner, legal and operational decisions.
