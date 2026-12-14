-- Row count of every BoLaGio table, as CSV "table,count" — the manifest a
-- backup is verified against (scripts/rehearse-migration-16.sh).
--   psql "$DB" -X -At -F, -f supabase/ops/bolagio_rowcounts.sql > bolagio-rowcounts.csv
-- Read-only.
select tablename,
       (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from public.%I', tablename), false, true, '')))[1]::text
from pg_tables
where schemaname = 'public' and tablename like 'bolagio\_%'
order by tablename;
