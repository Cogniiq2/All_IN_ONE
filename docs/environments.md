# Environments

Four, declared by `APP_ENV` and never inferred. Anything that is not exactly
one of the four names reads as **production** — the safe direction.

The rules live in `lib/config/environment.ts` and have no imports, so
`scripts/check-env.mjs` applies exactly the same rules to a dotenv file before
a deploy:

```bash
node --experimental-strip-types scripts/check-env.mjs .env.production
```

Exit 1 on any `refuse` finding. Findings name variables, never values.

---

## 1. The matrix

| | local | preview | staging | production |
|---|---|---|---|---|
| `APP_ENV` | `local` | `preview` | `staging` | `production` |
| Cloudflare worker | — (`next dev`) | `bolagio-preview` (default target) | `bolagio-staging` | `bolagio` |
| Supabase project | own dev project or none | **none** | staging project | production project |
| `BEDS24_MODE` | `mock` | `mock` | `live` (real account, reads) | `live` |
| `PAYPAL_MODE` | unset or `sandbox` | unset | `sandbox` | `live` |
| `DIRECT_BOOKING_ENABLED` | may be `true` for dev | **refused** | `true` for the sandbox E2E; live Beds24 writes only from an administrator-unlocked browser (`lib/booking/tester.ts`, `docs/staging-live-test.md`) | `true` only after `docs/production-readiness.md` |
| `COMMERCIAL_POLICY_ENABLED` | optional | off | `true` — reads the policy table; prices nothing until an owner puts a version in force | `false` until the owners approve (D-20) |
| Admin data | fixtures (`ADMIN_DEV_FIXTURES`) or Supabase | preview demo (`ADMIN_PREVIEW_DEMO`) | Supabase | Supabase |
| Guest messages (`BOLAGIO_GUEST_MAIL`) | off | off | off; `app` only with an allow-list of recipients | off until the owners switch it to `app` |

## 2. Contradictions the gate refuses

A `refuse` finding shuts the direct-booking gate whatever
`DIRECT_BOOKING_ENABLED` says; `requireDirectBooking()` logs
`config.validation` and the System page shows the codes.

| Code | Condition |
|---|---|
| `DEMO_SWITCH_OUTSIDE_PREVIEW` | `ADMIN_PREVIEW_DEMO=true` and `APP_ENV` is not `preview` |
| `FIXTURE_SWITCH_ON_PRODUCTION` | `ADMIN_DEV_FIXTURES=true` on staging or production |
| `LIVE_PAYPAL_OUTSIDE_PRODUCTION` | `PAYPAL_MODE=live` on local or preview |
| `LIVE_PAYPAL_ON_STAGING` | `PAYPAL_MODE=live` on staging |
| `SANDBOX_PAYPAL_ON_PRODUCTION` | production, `PAYPAL_MODE=sandbox`, gate on (warn when the gate is off) |
| `DIRECT_BOOKING_ON_PREVIEW` | gate on, on a preview |
| `DIRECT_BOOKING_WITHOUT_*` | gate on with a missing PayPal mode, credential, webhook id, live Beds24, Beds24 token, database, or scheduler secret |
| `PROVIDER_OVERRIDE_OUTSIDE_LOCAL` | `BEDS24_API_BASE_URL` (not Beds24) or `PAYPAL_SIMULATOR_URL` set on anything but `local`; the override is ignored **and** the configuration refused |
| `REFUND_EXECUTION_UNVALIDATED` | `PAYMENT_REFUND_EXECUTION_ENABLED=true` on production (warn elsewhere) until the refund contract is validated in the sandbox |
| `TEST_MESSAGING_ON_PRODUCTION` | `MESSAGING_TEST_COMPLETIONS_ALLOWED=true` on production |
| `TEST_TERMS_OUTSIDE_STAGING` | `BOOKING_TEST_TERMS=true` on preview or production |
| `LEGAL_*` (from `lib/legal/readiness.ts`) | gate on while a checkout text or the company identity is unapproved — see `LEGAL_REVIEW_REQUIRED.md` |

Warnings (surfaced, no behaviour change): `APP_ENV_ASSUMED`,
`DEMO_WITH_DATABASE`, `PAYPAL_MODE_INVALID`, `LIVE_BEDS24_ON_PREVIEW`,
`DIRECT_BOOKING_WITHOUT_BEDS24_WEBHOOK`, `ADMIN_UNCONFIGURED`,
`N8N_UNCONFIGURED`, `SCHEDULER_UNCONFIGURED`, `PAYPAL_MODE_UNSET`,
`MOCK_BEDS24_ON_PRODUCTION`, `PAID_CANCELLATION_ENABLED`.

## 3. Secret matrix

**The full list, per environment, is generated:
[`docs/release/configuration-matrix.md`](release/configuration-matrix.md).** A test
fails when the code reads a variable that is not in it. Every secret is set with
`wrangler secret put <NAME> --env <env>`; there is one store, the Worker. (The
Supabase Edge Function store is not used: PayPal's webhook is a Worker route.)

`node scripts/release-preflight.mjs <dotenv> [--paid]` reports what is missing or
contradictory for the site, or for paid booking, without printing a value.

Rotation: the PayPal webhook id is per webhook, so a new webhook means a new id.
