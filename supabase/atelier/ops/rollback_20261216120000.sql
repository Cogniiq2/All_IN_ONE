-- Rollback of 20261216120000_atelier_core.sql — the Atelier's own project only.
--
-- REFUSES when any order exists: orders are payments, and a rollback must
-- never lose payments, tickets or accounting records. Export first
-- (docs/atelier/operations.md §backup), then decide with the owners.
do $$ begin
  if to_regclass('atelier.orders') is not null and exists (select 1 from atelier.orders) then
    raise exception 'atelier rollback refused: atelier.orders holds rows';
  end if;
end $$;
drop schema if exists atelier cascade;
