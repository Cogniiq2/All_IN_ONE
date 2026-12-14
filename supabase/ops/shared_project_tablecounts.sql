-- Number of ordinary tables per schema in the WHOLE shared project, as CSV
-- "schema,tables" — what a full backup's table list is compared with
-- (scripts/verify-backup.sh). Read-only.
--   psql "$DB" -X -At -F, -f supabase/ops/shared_project_tablecounts.sql > tablecounts.csv
select n.nspname, count(*)
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where c.relkind in ('r', 'p')
  and n.nspname not in ('pg_catalog', 'information_schema', 'pg_toast')
  and n.nspname not like 'pg\_temp%'
group by 1
order by 1;
