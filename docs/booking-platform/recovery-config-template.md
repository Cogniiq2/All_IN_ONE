# Recovery configuration record — template (G6)

Copy this file into the encrypted backup volume and fill it in there. **Never commit the filled-in
copy.** Record names, settings and *where a value comes from* — never a secret value itself (those
live in the password manager; write only the entry name).

```
cp docs/booking-platform/recovery-config-template.md /Volumes/bolagio-backup/20261214T143228Z/recovery-config.md
```

Inventory pre-filled from a read-only check of project `lqgtmoulqzmrhglabrms` on 2026-12-14
(names and metadata only). `☐` = owner to complete from the dashboard page named in the row.

## A. Vault — 7 secrets (ciphertext is in the dump, but decrypts only in this project)

| Name | Read by | Where the value comes from if it must be re-entered | Password-manager entry |
|---|---|---|---|
| `bolagio_booking_sync_secret` | cron `bolagio-reconcile`, `bolagio-inventory-sync`, `bolagio-reservation-sync` | must equal Cloudflare secret `BOOKING_SYNC_SECRET` on `bolagio-staging`; if lost, rotate both together | ☐ |
| `bolagio_staging_url` | the same three jobs | not secret: `https://bolagio-staging.popovic-lazar0603.workers.dev` | n/a |
| `automation_worker_url` | cron `cogniiq-automation-worker` (Cogniiq) | ☐ | ☐ |
| `automation_worker_secret` | cron `cogniiq-automation-worker` (Cogniiq) | ☐ | ☐ |
| `storage_purge_worker_url` | cron `cogniiq-storage-purge-worker` → Edge Function `storage-purge-worker` | ☐ | ☐ |
| `storage_purge_worker_secret` | the same job | ☐ (must match the function's own secret) | ☐ |
| `59c2255d…a21a17f` (64-hex name, no description, created 2026-09-11) | **nothing** — no function or cron job references it | ☐ identify; do **not** delete it as part of #16 | ☐ |

## B. Auth (Dashboard → Authentication)

Database facts: 5 users, all `email` identities; 0 MFA factors; 0 SSO/SAML providers; no auth-hook
function. The user rows are in the dump.

| Setting | Page | Record |
|---|---|---|
| Site URL, Redirect URLs | URL Configuration | ☐ copy verbatim |
| Enabled providers; sign-ups allowed; email confirmation | Sign In / Providers | ☐ |
| Custom SMTP: on/off, host, port, sender, user (password → entry name only) | Emails → SMTP Settings | ☐ |
| Customised email templates | Emails → Templates | ☐ paste the text of any non-default template |
| Session length, JWT expiry, rate limits, CAPTCHA / leaked-password protection | Sessions · Rate Limits · Attack Protection | ☐ |
| Auth hooks | Hooks | ☐ expected: none |

## C. API keys and Data API (Dashboard → Project Settings)

Key values are re-issued by a new project and are not recorded — record **who consumes them**, so
they can be replaced.

| Item | Page | Record |
|---|---|---|
| Keys in use: legacy `anon`/`service_role` and/or new publishable/secret keys | API Keys | ☐ |
| JWT signing keys (legacy secret / asymmetric) | JWT Keys | ☐ |
| Consumers of the service-role/secret key | — | Cloudflare `SUPABASE_SERVICE_ROLE_KEY` on `bolagio-staging` and `bolagio` ☐ confirm; Cogniiq consumers ☐ |
| Exposed schemas, max rows, extra search path | Data API | ☐ |

## D. Edge Functions — 12 deployed, none is BoLaGio's

| Function | verify_jwt | Source |
|---|---|---|
| `receptionist-tools`, `receptionist-postcall`, `receptionist-admin` | false · false · true | GitHub `Cogniiq_Main` (CI deploy) |
| `admin-provision-client`, `client-onboarding-invite`, `customer-document-download`, `customer-document-upload` | true | dashboard/CLI deploy — source possibly only in Supabase |
| `swift-function`, `send-offer-document-email`, `vienna-media`, `process-accepted-offer`, `storage-purge-worker` | false | dashboard/CLI deploy — source possibly only in Supabase |

The archived `paypal-webhook` is **not** deployed and is never touched.

## E. Database, storage, realtime (Dashboard → Database / Storage / Realtime)

| Item | Page | Record |
|---|---|---|
| Plan; daily backups / PITR status | Database → Backups | ☐ |
| Network restrictions, SSL enforcement | Database → Settings | ☐ |
| Pooler mode and size; Postgres config overrides | Database → Settings | ☐ |
| Global upload size limit, image transformations | Storage → Settings | ☐ (bucket rows themselves are in the dump) |
| Realtime settings | Realtime → Settings | ☐ (publication of the 6 `vienna.*` tables is in the dump) |
| Custom domain, log drains, project add-ons | Project Settings | ☐ |

Fixed facts: region eu-central-1 · PostgreSQL 17.6.1.127 · extensions btree_gist, pg_cron 1.6.4,
pg_net 0.20.3, pg_stat_statements, pgcrypto, supabase_vault 0.3.1, uuid-ossp · 8 buckets, 36
objects (owner-finance-documents 18, owner-offer-signatures 12, vienna-memories 5,
customer-documents 1; invoices, document, reports, vienna-day empty).

## F. Restore rule

All 6 cron jobs are in the dump and four of them call live Workers every 1–30 minutes. **Before
restoring into any project other than this one, unschedule them** (`select cron.unschedule(jobid)`)
and re-enable only after the Vault values in §A are re-entered.
