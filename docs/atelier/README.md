# BoLaGio Atelier — Chapter III

*Drink & Paint, in collaboration with Galerie 26. Schulstraße 1, 95444 Bayreuth. Operator: BoLaGio GmbH.*

This folder is the record of how the Atelier was brought into the BoLaGio website:

| Document | What it holds |
|---|---|
| this file | Phase A: the repository audit, the architecture decision, the reuse list, the phase plan |
| [security-audit.md](security-audit.md) | Every security finding in the drink-paint code, its severity, and how this repository closes it — with the test that proves it |
| [operations.md](operations.md) | Owner set-up (Atelier Supabase project, Stripe, email), the runbook, and the launch checklist with its legal/operational blockers |

Status: **built on the branch, sales disabled, nothing provisioned.** No Atelier database exists anywhere yet. No Stripe object has been created. No event is published. See the GO/NO-GO in operations.md.

---

## 1. What was inspected

**Main repository** (`cogniiq2/all_in_one`, this one), at `b03c7e9`: Next.js 14.2 App Router on Cloudflare Workers via OpenNext. It contains the accommodation booking core (Beds24, PayPal, Stripe PaymentIntents with manual capture, a verified state machine), BoLaGio Control (`/admin`, Supabase Auth plus an operator allowlist and roles), Finance & Tax, guest messaging (rendered in the backend, sent over SMTP by n8n through an exactly-once ledger), and Galerie 26 (its own route group and design language). Baseline on that commit: tsc clean, lint clean, 1567/1567 unit tests, 158/158 integration tests, 45/45 Playwright tests, `cf:build` passing.

**drink-paint** (`Cogniiq2/drink-paint`, branch `claude/bolagio-atelier-platform-fxtd23`, commit `f51581d`, 178 files). This was read only: none of its code, scripts or install steps were run. It is Next.js 16 / React 19 / Tailwind 4 / zod 4, built for Workers with vinext. It covers:

- Supabase through a `DataStore` interface (service role), with an in-memory fallback.
- Stripe Checkout (hosted), Resend email, `qrcode`, gsap.
- The files read: README, ARCHITECTURE, LAUNCH-CHECKLIST, `0001_init.sql`, every payment, webhook, checkout, ticket, inventory, admin, email, cron, enquiry, waitlist and export module, the German copy, FAQ and legal skeletons, the site config and the SEO helpers.

## 2. Decision: port, do not merge

The two codebases cannot be merged as code. They sit two Next majors, two React majors and two Tailwind majors apart, and use different build adapters, auth models and design systems. Merging the dependency trees would put the accommodation booking engine at risk to gain an events feature. Instead, **the drink-paint domain is ported into this repository's existing patterns**. The ideas, copy and pure logic come across; the infrastructure is this repository's own.

| Concern | drink-paint | BoLaGio website (decision) | Why |
|---|---|---|---|
| Routes | own site at `/` | `app/(site)/atelier/*` inside the website: same navbar, footer and fonts | One brand, one domain, shared SEO authority. Chapter III of BoLaGio, not a second site. |
| Design | own Tailwind 4 theme, gsap | BoLaGio tokens (`app/globals.css`), `Section`/`Reveal`, no gsap | The spec says to keep the design system. gsap is about 70 KB of JS for motion the house `Reveal` already provides. |
| Copy | "du", German only | "Sie", `Localized {de,en}` | BoLaGio's register throughout. Bilingual like every other page. |
| Database | Supabase, `public` schema, RLS only | **A separate Supabase project for the Atelier.** Own `atelier` schema, no grants to `anon`/`authenticated` at schema, table or function level, RLS on as a third layer. The app refuses to start sales if the Atelier URL equals the accommodation URL on staging or production. | Strict isolation (spec §7). A ticketing bug, or a leaked Atelier key, cannot reach reservations, finance or guest data, and the reverse holds too. |
| SQL functions | 4 × `SECURITY DEFINER`, callable by PUBLIC, caller sets price, currency and hold | `SECURITY INVOKER`, `search_path=''`, EXECUTE for `service_role` only. Price, currency, VAT and hold length are read inside the function. | See security-audit.md F-01…F-04. |
| Payments | Stripe Checkout Session, dashboard-chosen methods | Stripe Checkout Session (hosted), `allowed_payment_method_types: ['card']` (wallets included, delayed methods excluded). Separate restricted key and separate webhook endpoint `/api/atelier/webhooks/stripe`. Metadata `bolagio_area=atelier`. Order numbers `ATL-…`. | Spec §6. No static Payment Links. Delayed settlement needs separate evaluation (standing rule). |
| Payment verification | `payment_status=paid` only | paid **and** amount = order total **and** currency = EUR **and** session id = the one created for this order **and** livemode = this environment **and** area = atelier. Checked in TypeScript and again inside the SQL. | F-06 |
| Webhook reliability | record event id, then process (lost if the process dies in between) | Event row `processing → processed | failed`. A failed or stale row is reprocessed on redelivery. Issuance is idempotent on the order, not on the event. | F-07 |
| Refunds | manual "mark refunded" button; full refunds from `charge.refunded` | The operator *requests* a refund (gated by `ATELIER_REFUNDS_ENABLED`). Stripe executes it. The order becomes `refunded` and tickets are voided only when Stripe reports the refund `succeeded`. Partial refunds are recorded and flagged for review. | Standing rule: never record a refund as completed because a request was made. |
| Check-in | toggle, no audit | Atomic `check_in()`. A second scan is answered "already admitted at HH:MM", never re-admitted. Every attempt is written to an audit table with the operator. | F-09 |
| Ticket codes | ~60-bit app codes, SQL used 64-bit hex | 100-bit codes generated in SQL from `gen_random_uuid()` random bytes, format `XXXXX-XXXXX-XXXXX-XXXXX` | F-10 |
| Admin | one shared password, no MFA, no rate limit | **BoLaGio Control** at `/admin/atelier`, using the existing operator accounts, roles and audit, with new `atelier.*` capabilities | F-11. One admin system (standing rule). MFA is still missing for the *whole* of Control: a blocker for live sales, see operations.md. |
| Email | Resend SDK, QR codes as `data:` URLs in HTML | Rendered in the backend. An outbox in the Atelier database (exactly-once per dedupe key). Transport is pluggable: `resend` over plain `fetch`, or `disabled`. QR codes go as inline PNG attachments (`cid:`). | Gmail and Outlook strip `data:` images, so drink-paint's QR codes would not show. The website's n8n ledger lives in the accommodation database; reusing it would break the isolation, so the Atelier keeps its own outbox. Sender and domain come from configuration: nothing is invented. |
| Demo mode | MemoryStore used silently when Supabase env is missing | No memory store. No database means no editions shown and no sales: an empty state with a waitlist that also refuses. | F-12 |
| Vouchers | "coming soon" page | `/atelier/gutscheine` says vouchers are not yet available; no purchase path exists | Spec §9: disabled until accounting, expiry, redemption and legal are done. |
| `/atelier/admin` | n/a | **Not created.** Admin lives at `/admin/atelier`, behind the existing middleware (noindex, no-store, session gate). | A public-path admin URL advertises the surface and sits outside the gate's prefix. |

### The isolation boundary, concretely

```
                      ┌────────────────────── BoLaGio website (one Worker) ──────────────────────┐
 accommodation  ───▶  lib/booking, lib/payments  ──▶  SUPABASE_URL           (shared project)      │
                      /api/webhooks/stripe   ◀── PI metadata.reference=BLG-XXXXXX + environment   │
                                                                                                  │
 Atelier        ───▶  lib/atelier            ──▶  ATELIER_SUPABASE_URL   (separate project,     │
                                                                          schema `atelier`)      │
                      /api/atelier/webhooks/stripe ◀── session/PI metadata.bolagio_area=atelier   │
                      ATELIER_STRIPE_SECRET_KEY / ATELIER_STRIPE_WEBHOOK_SECRET (own key, own endpoint)
                      └──────────────────────────────────────────────────────────────────────────┘
```

- `lib/atelier` imports nothing from `lib/booking`, `lib/payments` or `lib/finance`, and those import nothing from `lib/atelier`. A test enforces this (`tests/atelier/isolation.test.ts`).
- Each webhook handler ignores the other area's events.
  - The accommodation handler only accepts `payment_intent.*` whose metadata carries a `BLG-` reference plus the environment, and `refund.*` whose PaymentIntent is one of its own attempts.
  - The Atelier handler only accepts objects carrying `bolagio_area=atelier`, or refunds whose PaymentIntent belongs to an Atelier order.
  - Both directions are tested.
- **Recommendation (owner decision A-1):** give the Atelier **its own Stripe account** in the BoLaGio GmbH Stripe organisation. That separates payouts, reporting and VAT for a business with a different tax profile from accommodation (7 % vs. presumably 19 % — to be confirmed by the Steuerberater), and makes cross-area events physically impossible. The code also works on the same account, because of the namespacing above.

## 3. Reuse list

| From drink-paint | Brought over as |
|---|---|
| `deriveAvailability` (pure, thresholds, schema.org mapping) | `lib/atelier/availability.ts`, rewritten with BoLaGio's honest-scarcity rule: a low-seat note only from real counts, never "few left" as decoration |
| Event / order / ticket / waitlist / enquiry model | `supabase/atelier/migrations/20261216120000_atelier_core.sql`, hardened |
| Hold → Checkout Session → webhook → issue flow | `lib/atelier/checkout.ts`, `lib/atelier/webhook.ts` |
| Checkout session options (`expires_at`, inline `price_data`, `tax_behavior: inclusive`, idempotency key per order) | kept; plus `allowed_payment_method_types`, `payment_intent_data.metadata`, `client_reference_id` |
| German copy: inclusions, the evening's run, FAQ, waitlist, private events | `lib/atelier/content.ts`, rewritten in BoLaGio's "Sie" register, bilingual |
| Ticket-terms skeleton with the § 312g Abs. 2 Nr. 9 BGB note and `{{…}}` placeholders | `docs/atelier/operations.md` legal section. Not published: the website renders no placeholder legal text. |
| Email set (confirmation, reminder, change, cancellation, refund, waitlist, enquiry) | `lib/atelier/email/templates.ts`, in the house email style |
| CSV export with formula-injection guard | `csvCell` / `toCsv` in `lib/atelier/admin-input.ts` (the guard is kept, and tested in `tests/atelier/admin-input.test.ts`) |
| Event / Breadcrumb / FAQ JSON-LD | through `components/shared/json-ld.tsx` |
| Reminder cron (20–28 h window, `reminder_sent_at`) | `/api/atelier/cron/reminders`, Bearer secret, same window |
| Generated placeholder media | **Not brought over.** They are generated images, not photographs of the Atelier. Staging shows a clearly labelled placeholder block; production shows no image until real photographs exist. |

Not brought over: vinext/Vite build, Next 16, React 19, Tailwind 4, gsap, the shared-password admin, the MemoryStore, the dev-pay simulator (this repository has its own Stripe simulator), Instagram grid (no account verified), the `/events` URL space.

## 4. Formats

The formats are stored in the database and configured in admin. Nothing is hardcoded in pages.

| Code | Name | Price (gross) | Duration | Capacity |
|---|---|---|---|---|
| `session` | Atelier Session | €59.00 | 3 h | 20 |
| `after_dark` | Atelier After Dark | €69.00 | 3.5 h | 20 |
| `masterclass`, `brunch` | (future) | — inactive | | |

An edition snapshots its format's price, capacity and VAT rate when it is created. The admin can change them per edition until the first order. The **VAT rate is not set** by the migration (`null`): sales refuse until it is configured, because ticket, drink and course may not share one rate, and that is the Steuerberater's call (standing rule: do not invent VAT rates).

Private formats (proposed, not binding, not published until the owner switches `private_prices_published` on): Private Atelier €1,190 · Corporate Atelier €1,390 · Private After Dark €1,690.

## 5. Phases

| Phase | Content | State |
|---|---|---|
| A | This audit, decision, reuse list | done |
| B | Public pages, Chapter III on the homepage, link from Galerie 26, SEO; sales disabled | see operations.md §status |
| C | Isolated schema, Checkout, webhook, issuance, QR, check-in, refunds, waitlist, enquiries, emails, admin | see operations.md §status |
| D | Security, concurrency, payment, isolation, journey, regression tests | see operations.md §evidence |
| E | Screenshots, results, blockers | see operations.md |
| F | Approval request: Atelier project creation, migration, Stripe endpoint, publishing | **not requested yet** |
