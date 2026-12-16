-- ════════════════════════════════════════════════════════════════════════════
-- ROLLBACK of 20261216120000_channel_guest_messages.sql. ONE transaction:
--
--   psql "$DATABASE_URL" -1 -v ON_ERROR_STOP=1 -f supabase/ops/rollback_20261216.sql
--
-- Removes the channel-message functions. The ledger table is KEPT: every
-- row records a message that was (or was not) sent to a real guest, and that
-- history is evidence, not configuration. Code from before #17 never reads
-- it, so it is inert. Dropping it is a separate, explicitly authorised data
-- deletion after an export.
--
-- The scheduler job check is left WIDE: narrowing it would fail on any
-- `channel_messages` heartbeat already written, and a wider check is harmless.
--
-- Before running it: switch CHANNEL_MESSAGING_ENABLED off (or deploy a version
-- from before #17), because the #17 code calls the functions removed here.
-- ════════════════════════════════════════════════════════════════════════════

drop function if exists bolagio_channel_message_attention(text[], timestamptz, time);
drop function if exists bolagio_requeue_channel_message(uuid, text);
drop function if exists bolagio_settle_channel_reconciliation(uuid, uuid, boolean, boolean, text, timestamptz, integer);
drop function if exists bolagio_claim_channel_reconciliations(integer, integer, timestamptz);
drop function if exists bolagio_complete_channel_message(uuid, uuid, text, text, text, text, text, boolean, timestamptz);
drop function if exists bolagio_mark_channel_message_posting(uuid, uuid, text, timestamptz);
drop function if exists bolagio_claim_channel_messages(integer, integer, timestamptz, time, time, time);
drop function if exists bolagio_plan_channel_messages(text[], timestamptz, timestamptz);
drop function if exists bolagio_channel_message_due(text, date, date, date, integer, integer, integer, integer);
