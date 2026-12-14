# BoLaGio direct-booking platform — programme documents

The programme extends the existing booking core (`lib/booking/`, docs/architecture.md) into a
premium direct-booking, payments and guest-membership platform. It does **not** create a second
booking engine, payment ledger, guest database or admin system.

| Document | Purpose |
|---|---|
| [audit-2026-12-14.md](audit-2026-12-14.md) | Milestone 0: production baseline, live Beds24 tariff, capability matrix, doc contradictions |
| [decisions.md](decisions.md) | Owner decision register (infrastructure, commercial, legal/tax, payments, membership, real-system actions) |
| [adr-001-payments.md](adr-001-payments.md) | Stripe PaymentIntents with manual capture + PayPal, provider-neutral attempts and webhooks |
| [adr-002-commercial-pricing.md](adr-002-commercial-pricing.md) | Versioned server-side commercial policy over the Beds24 offer (public / member advantage) |
| [stripe-configuration.md](stripe-configuration.md) | Owner steps for Stripe test mode on staging: account, variables, restricted key, webhook, verification |
| [migration-16-readiness.md](migration-16-readiness.md) | Gate for migration #16: backup, isolated rehearsal, live audit, apply procedure |

## Milestones

| | Scope | State |
|---|---|---|
| M0 | Audit, capability matrix, decision register, ADRs | done (this folder) |
| M1 | Commercial policy engine, quote integration, admin *Direct rates* screen | done on the branch; inactive everywhere |
| M2 | Four-stage booking journey | planned |
| M3 | Stripe + PayPal, provider-neutral payments, webhooks, refunds | M3.1 provider-neutral core, M3.2 Stripe adapter/webhook/pre-capture revalidation and M3.3 guest card step (Payment + Express Checkout Elements, 3-minute authorisation rule) done on the branch — simulator-verified only; migration #16 not applied; Stripe not configured anywhere; privacy policy must name Stripe first (D-25) |
| M4 | Guest portal, Microsoft Graph email through n8n, bilingual templates | planned |
| M5 | BoLaGio Residence Privileges (stay-qualified membership) | planned |
| M6 | Administration, finance, analytics, permissions | planned |
| M7 | Integrated staging rehearsal with sandboxes (Beds24 write only with approval D-22) | planned |
| M8 | Production readiness, controlled pilot (approval D-20) | planned |

## Release strategy

- Production stays on the gallery release `3287322` with `DIRECT_BOOKING_ENABLED=false`.
- Platform work lands on the development branch and deploys to **staging** only. Every new switch
  (`COMMERCIAL_POLICY_ENABLED`, payment providers, membership) defaults to off and is additionally
  gated by data an owner must approve.
- Production deploys are made by exact commit sha. A gallery or content hotfix needed before the
  platform is ready branches from `3287322`, not from the development branch.
- Migrations are additive and ship with a rollback script; none is applied to a production
  database before D-01 is decided.

## Direct rates — how a version reaches guests (Milestone 1)

Code: `lib/pricing/` (engine, form parsing, simulator, repository, server actions), the quote path in
`lib/booking/service.ts`, the hold comparison in `lib/booking/hold.ts`, the screen at `/admin/commercial`
(*Behind the scenes → Direct rates*). Database: `supabase/migrations/20261214120000_commercial_policies.sql`
(rollback `supabase/ops/rollback_20261214.sql`).

Two switches, both needed:

1. **Deployment flag** `COMMERCIAL_POLICY_ENABLED` — `true` on staging, `false` on production (`wrangler.jsonc`).
2. **An active version** in `bolagio_commercial_policies`, inside its effective window, whose document validates.

Owner steps on an environment (staging first):

1. Apply the migration with the usual runbook (`docs/supabase-migration-runbook.md`; preflight → apply →
   verify). Until it is applied, quotes are the plain Beds24 offer and the log says `pricing.policy table_missing`.
   **Staging: done 2026-12-14** (`change-2026-12-14-migration-15.md`); no version exists there yet.
2. In *Direct rates*, open **New draft** — it starts from the proposal D-05 – D-09 — adjust it and save.
3. Check it with **Live preview** (one read-only Beds24 offer, guest and member price) and the **Margin simulator**.
4. An `admin` **approves** the draft (typing its version number; the document is then frozen) and **puts it in force**.
5. **Suspend now** (operators and admins) takes it out of force for the next quote, without a deploy. Quotes,
   holds, payments and bookings already made keep the price they were made with.

Roles: `viewer` reads; `operator` drafts and suspends; `admin` also approves, activates and retires.
Every command writes `bolagio_admin_audit_log`.

What is deliberately *not* there yet: member pricing for real guests (every guest is priced `public` until the
server can establish membership in Milestone 5), and any change to what a guest sees beyond the one
"Ihr Direktbuchungsvorteil" line in the existing checkout summary (the four-stage journey is Milestone 2).
