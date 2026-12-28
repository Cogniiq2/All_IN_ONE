-- ════════════════════════════════════════════════════════════════════════════
-- Cutover to a dedicated project: settle work that belongs to the OLD system.
--
-- Run ONCE on the new project, after the copied data is loaded and #16–#18 are
-- applied, before any scheduler, webhook or mail switch points at it
-- (docs/release/dedicated-project.md §4). In one transaction:
--
--   psql "$NEW" -1 -v ON_ERROR_STOP=1 -v confirm=quarantine -f supabase/ops/cutover_quarantine.sql
--
-- It ends undelivered events and unsent messages, so nothing written before the
-- cutover can reach a guest or the team a second time. Nothing is deleted; every
-- settled row says why. Operators keep their role but are unlinked from the OLD
-- project's login accounts, or the sign-in would refuse them (identity_mismatch);
-- the link renews itself at their first sign-in here. Bookings, reservations, money and finance are not touched.
-- A second run changes nothing. It refuses to run where a scheduler already works.
-- ════════════════════════════════════════════════════════════════════════════
\if :{?confirm}
\else
  \set confirm ''
\endif
select set_config('bolagio.cutover_confirm', :'confirm', false) \gset cutover_

do $$
declare
  v_recent integer;
  v_events integer;
  v_messages integer;
  v_inflight integer;
begin
  if current_setting('bolagio.cutover_confirm', true) is distinct from 'quarantine' then
    raise exception 'refused: pass -v confirm=quarantine';
  end if;
  -- A run in the last 30 minutes means something is already working here (or the
  -- old project was still running when it was copied): stop and find out which.
  select count(*) into v_recent from bolagio_scheduler_runs where started_at > now() - interval '30 minutes';
  if v_recent > 0 then
    raise exception 'refused: % scheduler run(s) in the last 30 minutes. Stop the schedulers of the old project first, copy again, then quarantine.', v_recent;
  end if;
  -- A paid stay that is not settled must be resolved in the old system first.
  select count(*) into v_inflight from bolagio_booking_intents
  where status in ('locking','hold_created','payment_session_created','awaiting_payment','payment_pending','paid','finalizing','releasing','paid_unfinalized','finalization_failed','release_failed');
  if v_inflight > 0 then
    raise exception 'refused: % booking(s) in flight. Let the old system finish them before the cutover.', v_inflight;
  end if;

  update bolagio_outbox_events
     set status = 'exhausted', claimed_at = null, claimed_by = null, claim_expires_at = null,
         last_error = 'settled at cutover: belongs to the previous project'
   where status not in ('succeeded', 'resolved', 'exhausted');
  get diagnostics v_events = row_count;

  update bolagio_message_deliveries
     set status = 'suppressed', retryable = false, claim_expires_at = null, next_attempt_at = null,
         last_error = 'settled at cutover: belongs to the previous project'
   where status in ('pending', 'sending', 'failed');
  get diagnostics v_messages = row_count;

  -- Nothing may be sold on the new project until an owner opens it.
  update bolagio_units set is_bookable = false where is_bookable;

  update bolagio_operators set auth_user_id = null where auth_user_id is not null;

  raise notice 'cutover: % event(s) and % message(s) settled unsent; every unit closed', v_events, v_messages;
end $$;
