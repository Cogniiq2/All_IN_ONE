-- Rollback of 20261216130000_atelier_admin.sql — the Atelier's own project only.
-- Removes the operator rules and the three admin functions. No table, column
-- or row is touched: editions, orders, tickets and the audit log stay intact.
drop trigger if exists editions_guard on atelier.editions;
drop function if exists atelier.guard_edition();
drop function if exists atelier.cancel_edition(uuid, text, text);
drop function if exists atelier.duplicate_edition(uuid, text, timestamptz, text);
drop function if exists atelier.edition_figures(uuid);
drop function if exists atelier.withdraw_refund_request(uuid, text, text);
