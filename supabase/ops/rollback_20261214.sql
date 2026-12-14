-- ════════════════════════════════════════════════════════════════════════════
-- ROLLBACK of 20261214120000_commercial_policies.sql. Run in ONE transaction:
--
--   psql "$DATABASE_URL" -1 -v ON_ERROR_STOP=1 -f supabase/ops/rollback_20261214.sql
--
-- Drops the activation function, the guard and `bolagio_commercial_policies`.
--
-- ── Before running it ─────────────────────────────────────────────────────
-- Set COMMERCIAL_POLICY_ENABLED=false (or leave it unset) and deploy first:
-- with the switch off the application never reads the table. Bookings already
-- priced with a policy are NOT affected — their reduction and the version they
-- were priced with live in the intent's own `quote_components` and
-- `quoted_total_cents`. What is lost is the policy history (documents,
-- approvals, activations); export it first if it is needed for the records:
--
--   \copy (select * from bolagio_commercial_policies) to 'commercial_policies.csv' csv header
-- ════════════════════════════════════════════════════════════════════════════
\set ON_ERROR_STOP on

drop function if exists bolagio_activate_commercial_policy(uuid, text);
-- Dropping the table drops its trigger with it.
drop table if exists bolagio_commercial_policies;
drop function if exists bolagio_commercial_policy_guard();
