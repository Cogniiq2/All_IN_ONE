# Opening paid direct booking: stages, checks, rollback

Schulstraße I first, alone. Schulstraße II later, by its own decision. Opernstraße I–III
stay "informieren lassen". **Everything is closed today, and no step here happens by itself.**

Four locks must all open; each is checked on the server for every request:

| Lock | Where | Opened by |
|---|---|---|
| Approved legal texts | `lib/legal/*`: terms, cancellation, withdrawal, price statement, privacy | counsel and owners, entered in a reviewed commit |
| `DIRECT_BOOKING_ENABLED` | `wrangler.jsonc`, `env.production.vars` | owners, reviewed commit |
| `bolagio_units.is_bookable` | database, per apartment | owners, one row |
| Wording | `ONLINE_BOOKING` in `lib/content/stay-path.ts` | the same release |

## 1. Stages

| Stage | Contents | Leave it when |
|---|---|---|
| 0 | Review and merge of this branch; decisions in `owner-decisions.md`; briefs to counsel and tax adviser | the commit is chosen, answers are in |
| 1 | On one computer: `scripts/sandbox-harness.mjs`, **sandbox** payments, Beds24 **simulated**, local database | every PayPal, Stripe and mail row in `proof-checklist.md` is green |
| 1b | New staging project, migrated from empty, connected to the staging Worker | `verify.sql` passes there; the site works |
| 2 | One supervised Beds24 write on the approved apartment and dates (`docs/staging-live-test.md`) | nights closed on both channels, then reopened, with evidence |
| 3 | Production project, copied history, one scheduler, webhook moved, sales **closed** (`dedicated-project.md` §4) | two days of clean heartbeats and imports |
| 4 | Production with live payment keys, sales closed; credential check | preflight §2 is clean |
| 5 | Schulstraße I open | 24–48 hours of watch, §4 |
| 6 | Schulstraße II | §5 |

Stages 0, 1 and 1b can run in parallel.

**Why stage 1 is not on staging:** the staging Worker uses the real Beds24 account, and the code
refuses direct booking there with a mock. That is right for stage 2 and wrong for thirty payment
cases, which would each close real nights. On staging the code accepts the one approved stay only.

## 2. Preflight

Names and validity only; no value is printed:

```bash
node scripts/release-preflight.mjs <dotenv file> --paid
```
or, against what the Worker really holds, `owner-setup.md` §6. Exit 0: nothing missing. Exit 1: the
list says what. **Any `LEGAL_*` line is a stop**, not something to configure away.

Database:

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f supabase/ops/verify.sql
```

## 3. Opening day

A weekday morning, both owners reachable, no arrival that day.

1. Database backup of today exists. Restore was rehearsed.
2. Control → System all current; no open severity 1 or 2 incident.
3. Compare the website's calendar for Schulstraße I with Beds24 for the next 60 days.
4. Reviewed release commit: legal texts, `DIRECT_BOOKING_ENABLED=true`,
   `ONLINE_BOOKING = ['schulstrasse-i']`. The commit is on the release branch; deploy with
   `bash scripts/deploy-production.sh <sha>`.
5. Before the database lock opens: the dialog still offers an enquiry for both apartments.
6. Open one apartment:

   ```sql
   update bolagio_units set is_bookable = true where slug = 'schulstrasse-i' returning slug, is_bookable;
   ```
   Expected: exactly one row. Then: Schulstraße II still offers an enquiry.
7. **First real booking** by an owner, a cheap night, own card. Expect: confirmation on the page;
   Beds24 *confirmed*; both channels closed; e-mail delivered; finance receipt; provider shows one
   payment. Then cancel through Control and refund as decided; nights open again; the refund is
   recorded from the provider's event.
8. Repeat step 7 with the other provider. Only then announce anything.

## 4. The first 48 hours

| Look at | How often | Normal | Act when |
|---|---|---|---|
| Control → attention list | hourly by day, alerts at night | empty | any severity 1: runbook D/E at once |
| `paid_unfinalized`, `finalization_failed`, `manual_review` | alert | 0 | 1 |
| Provider payments against confirmed bookings | twice a day | equal in number and amount | any difference: close sales (§6), then look |
| Holds older than 25 min | twice a day | 0 without payment evidence | 1 |
| Beds24 against Booking.com and Airbnb for each booked night | each booking | closed | open anywhere: close by hand first |
| Messages delivered | each booking | delivered within 10 min | failed or bounced: write by hand |
| Heartbeats | alert | current | late twice |
| Beds24 `rate_limit` | daily | 0 | more than one a day |

## 5. When Schulstraße II may follow

All of these, measured, not felt:

- at least 5 paid stays for Schulstraße I, both providers used, and at least one completed stay;
- 0 double bookings, 0 payments without a confirmed stay for longer than 15 minutes;
- at least one real cancellation with a refund that ended correctly in provider, books and calendar;
- every confirmation delivered; no severity 1 for 14 days;
- its own prices, occupancy and house rules approved, and mapping 354658 / 731146 re-read in Beds24;
- the owners say yes.

Then: `ONLINE_BOOKING` gets its slug in a release, and its row is opened. Nothing else changes.

## 6. Stop, and roll back

**Fast stop for one apartment** (seconds, no deployment):

```sql
update bolagio_units set is_bookable = false where slug = 'schulstrasse-i';
```

**Stop for all:** `DIRECT_BOOKING_ENABLED=false`, commit, deploy. The dialog falls back to the
enquiry by itself.

After either: new bookings are refused. Webhooks, reconciliation, the sweep, cancellations, refunds
and messages **keep working**; that is intended. With the global switch off, an order a guest has
approved but we have not yet captured is withdrawn; nothing is charged.

**Never** as part of a stop: turn the scheduler off, delete a provider webhook or key, remove
`BEDS24_REFRESH_TOKEN`, empty `BOLAGIO_GUEST_MAIL`, roll back a finance migration, or reopen nights
by hand while a paid booking is unresolved.

**Bad release:** redeploy the last good commit, but only one that knows the database: from migration
#18 on, no commit older than this branch. Close sales first.

**Database:** fix forward. `rollback_20261228.sql` removes behaviour, keeps records, and needs the
older application at the same moment; it is for the hours before the first paid booking.
