# Schedulers

Four secured routes do the booking core's scheduled work. None depends on n8n, a
browser or the others.

`ops/staging/cron.sql` is the executable version of this page and schedules all
four. Run that rather than pasting from here.

**The reservation import is a safety net, not the primary path.** The Beds24
webhook (`docs/beds24-webhook.md`) refreshes a changed booking within seconds;
this hourly pass exists for the deliveries that never arrive, the ones dropped
during a redeploy, and changes Beds24 makes without firing a hook. That is why
it is hourly rather than every few minutes: a tighter schedule would buy no
freshness the webhook does not already provide and would spend the Beds24 rate
limit re-reading unchanged answers.

| Job | Route | Interval | Heartbeat name | What it does |
|---|---|---|---|---|
| reconcile | `POST /api/booking/reconcile` `{ "limit": 25 }` | every 3 min | `reconcile` | drain the verified payment inbox → sweep for stuck bookings → work the queue most-severe first |
| operations | same request, after the reconcile | (same) | `operations` | derive turnovers from confirmed stays; emit time-driven guest events once |
| hold sweep | `POST /api/booking/holds/sweep` | every 5 min | `hold_sweep` | release holds whose lease plus grace (`BOOKING_LEASE_GRACE_SECONDS`, 120 s) ran out and have no payment evidence. Reads the database; calls Beds24 only for a hold it releases |
| inventory sync | `POST /api/booking/sync` | every 30 min | `inventory_sync` | refresh the availability cache from Beds24. Also runs the hold sweep once as a backstop, whether or not the refresh succeeds |
| reservation import | `POST /api/booking/reservations/sync` | **hourly** (`7 * * * *`) | `reservation_sync` | read Beds24's reservations (GET only) into `bolagio_reservations`: Booking.com, Airbnb, manual. Never writes to Beds24. See docs/beds24-reservations.md |

All four take `x-bolagio-signature: <BOOKING_SYNC_SECRET>` — a plain shared
secret, because they carry no data and no authority: a forged call can only
make the system do its ordinary maintenance.

Every run writes `bolagio_scheduler_runs` (counts only). `bolagio_scheduler_status`
is the last run per job; the System page and `/api/internal/health` flag a job
overdue at 15 min (reconcile, operations, hold sweep) and 2 h (inventory sync,
reservation import). A job that
never ran is "not instrumented", never healthy.

## How long an abandoned checkout blocks the nights

Hold 15 min (`BOOKING_HOLD_MINUTES`) + grace 120 s + at most 5 min to the next
sweep ≈ **22 min**, plus execution time. Before the sweep had its own job the
release waited for the 30-minute inventory run and failed with it.

The grace is a payment safety window: a capture that starts in the last second
of the lease has it to land. Do not shorten it to free nights sooner, and do not
run the inventory refresh more often for that purpose — it spends Beds24
credits and releases nothing the sweep would not.

A hold is **not** released while the payment is `approved`, `capture_pending` or
`unknown`, while a provider call has no known outcome, or while a verified
webhook waits in the inbox. It counts as `heldForPayment` and goes to
reconciliation, which reads the provider.

## One owner per job

Two schedulers exist. **Exactly one may be active per environment and job.**

| | `pg_cron` + `pg_net` (`ops/staging/cron.sql`) | Worker `scheduled` handler (`worker-entry.ts`, `lib/ops/scheduler.ts`) |
|---|---|---|
| State in this repository | a script, run by hand | implemented; **off**: `wrangler.jsonc` has no cron trigger and `SCHEDULER_TRIGGER_ENABLED` is false |
| Covers | the four jobs above | those four plus incidents, enquiry and guest mail, fees, Atelier |
| Reconcile cadence | every 3 min | every 5 min (one tick) |
| Survives | a failed deploy (calls whatever is live) | a database extension that is missing |
| Needs | the shared secret in the database, `pg_net` | nothing outside the Worker |

**Recommendation for the first paid launch: the Worker trigger.** Mail, incidents
and fees run only there, so `pg_cron` would need the Worker beside it anyway. The
two minutes it is slower on reconciliation are recovery latency, not guest
latency: the browser's own capture call finalizes a booking immediately. It needs
the Workers Paid plan if a tick exceeds the free CPU or subrequest limits; measure
on staging first.

Every job is idempotent and claims with `for update skip locked`, so an overlap
during a handover is safe. It is still not a steady state: it doubles Beds24
reads and makes heartbeats ambiguous.

### Handover (pg_cron → Worker trigger)

1. `select * from bolagio_scheduler_status;` — all jobs recent and `ok`.
2. Set `SCHEDULER_TRIGGER_ENABLED` and the trigger `*/5 * * * *` in one reviewed
   commit; deploy. Control → Automations shows heartbeats within 10 min.
3. Only then unschedule:
   `select cron.unschedule(jobid) from cron.job where jobname like 'bolagio-%';`
4. After 15 min: no `SCHEDULER_LATE` alert, and one run per job and interval in
   `bolagio_scheduler_runs`.

### Rollback

1. Run `ops/staging/cron.sql` again. It schedules all four jobs.
2. Remove the trigger, set `SCHEDULER_TRIGGER_ENABLED` back to false, deploy.
3. Mail, incidents and fees have no `pg_cron` job. Run them from Control →
   Automations → Run now until the trigger is back.

Never leave an environment with neither while any booking is open, sales on or
off: held and paid bookings still need finalizing and releasing.

## When a sync fails

The failed run's `report.failures` counts units by cause, and the alert names it:

| Cause | What happened | What to do |
|---|---|---|
| `configuration` | no refresh token on this deployment | set `BEDS24_REFRESH_TOKEN`; no retry will help |
| `auth` | Beds24 refused a fresh token or its scope | re-issue the refresh token; no retry will help |
| `rate_limit` | the account's credits are used up | nothing: the pass stops asking and the next one continues. Recurring: another integration uses the same account |
| `timeout` | no answer inside the budget | nothing: the next pass is the retry |
| `network`, `server` | Beds24 unreachable or down | nothing: one retry was made inside the pass |
| `response` | an answer the adapter cannot read | compare with docs/beds24-contract.md; the old cache stays |
| `rejected` | a definite 4xx refusal | check the unit's mapping against Beds24; never infer it from the order of a list |
| `internal` | our side: database or code | search the logs for the correlation id (`worker` column) |

The website keeps the last good calendar and asks Beds24 live before every
quote and hold, so a failed refresh cannot sell a taken night.

Manual recovery: Control → Automations → Run now (`booking.holds`,
`beds24.inventory`, `booking.reconcile`), or `POST` the route with the secret.

Nothing creates a schedule automatically. Create it by hand, per environment,
after the migrations and the worker are live:

```sql
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- The secret lives in a database setting, not in cron.job.
alter database postgres set app.booking_sync_secret = '<BOOKING_SYNC_SECRET>';
alter database postgres set app.site_url = 'https://<worker or domain>';

select cron.schedule('bolagio-reconcile', '*/3 * * * *', $$
  select net.http_post(
    url     := current_setting('app.site_url') || '/api/booking/reconcile',
    headers := jsonb_build_object('content-type','application/json',
                                  'x-bolagio-signature', current_setting('app.booking_sync_secret')),
    body    := '{"limit":25}'::jsonb,
    timeout_milliseconds := 60000);
$$);

select cron.schedule('bolagio-hold-sweep', '*/5 * * * *', $$
  select net.http_post(
    url     := current_setting('app.site_url') || '/api/booking/holds/sweep',
    headers := jsonb_build_object('content-type','application/json',
                                  'x-bolagio-signature', current_setting('app.booking_sync_secret')),
    body    := '{}'::jsonb,
    timeout_milliseconds := 30000);
$$);

select cron.schedule('bolagio-inventory-sync', '*/30 * * * *', $$
  select net.http_post(
    url     := current_setting('app.site_url') || '/api/booking/sync',
    headers := jsonb_build_object('content-type','application/json',
                                  'x-bolagio-signature', current_setting('app.booking_sync_secret')),
    body    := '{}'::jsonb,
    timeout_milliseconds := 120000);
$$);

-- Run the FIRST reservation import by hand before scheduling it: that run is
-- the backfill (twelve months back through the booking horizon) and is the
-- slow one. Every run after it is an idempotent refresh of the same horizon.
select cron.schedule('bolagio-reservation-sync', '7 * * * *', $$
  select net.http_post(
    url     := current_setting('app.site_url') || '/api/booking/reservations/sync',
    headers := jsonb_build_object('content-type','application/json',
                                  'x-bolagio-signature', current_setting('app.booking_sync_secret')),
    body    := '{}'::jsonb,
    timeout_milliseconds := 120000);
$$);
```

If `alter database … set app.…` answers *permission denied to set parameter*
(some hosted Postgres versions refuse custom settings), store both values in
Supabase Vault and replace each `current_setting('app.x')` with
`(select decrypted_secret from vault.decrypted_secrets where name = 'x')`. This
variant has not been run against a BoLaGio project yet.

Verify: `select * from cron.job;` then, after ten minutes,
`select * from bolagio_scheduler_status;` shows all five heartbeats (reconcile
writes two).

Concurrency: two overlapping passes are safe. Jobs, inbox rows and outbox rows
are claimed with `for update skip locked`; turnovers and guest events are
idempotent upserts with a unique ledger.

Disable booking, keep the schedule. `DIRECT_BOOKING_ENABLED=false` stops new
bookings; held and paid bookings still need finalizing and releasing.
