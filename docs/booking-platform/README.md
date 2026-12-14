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

## Milestones

| | Scope | State |
|---|---|---|
| M0 | Audit, capability matrix, decision register, ADRs | done (this folder) |
| M1 | Commercial policy engine, quote integration, admin preview | in progress |
| M2 | Four-stage booking journey | planned |
| M3 | Stripe + PayPal, provider-neutral payments, webhooks, refunds | planned (ADR-001) |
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
