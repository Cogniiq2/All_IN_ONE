#!/usr/bin/env bash
# ══════════════════════════════════════════════════════════════════════════
# Verify a shared-project backup directory is intact and complete. Read-only;
# never connects to any database.
#
#   bash scripts/verify-backup.sh /Volumes/bolagio-backup/<stamp>
#
#   1. every file matches SHA256SUMS;
#   2. full.dump is a readable custom-format archive (pg_restore -l);
#   3. per schema, the archive holds data for as many tables as the live
#      project had when the backup was taken (tablecounts.csv). Tables that
#      belong to an extension and are not configured for dumping (e.g.
#      net.http_request_queue) are reported, not hidden;
#   4. every bolagio_ table in the manifest has a TABLE DATA entry;
#   5. roles.sql and schema.sql are present and non-empty.
# Recoverability of the BoLaGio data is then proven by restoring it:
#   bash scripts/rehearse-migration-16.sh <dir>/full.dump
# ══════════════════════════════════════════════════════════════════════════
set -euo pipefail
D="${1:-}"; [ -d "$D" ] || { echo "usage: bash scripts/verify-backup.sh <backup dir>" >&2; exit 2; }
PGB=""; for d in "${PGBIN:-}" /opt/homebrew/opt/postgresql@17/bin /usr/local/opt/postgresql@17/bin $(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V -r); do
  [ -n "$d" ] && [ -x "$d/pg_restore" ] && { PGB="$d"; break; }; done
[ -n "$PGB" ] || { echo "pg_restore not found (brew install postgresql@17)" >&2; exit 1; }
FAILED=0; ok() { echo "ok — $*"; }; bad() { echo "FAILED — $*"; FAILED=1; }
cd "$D"

if command -v shasum >/dev/null; then SUM="shasum -a 256"; else SUM="sha256sum"; fi
[ -f SHA256SUMS ] && $SUM -c SHA256SUMS --quiet && ok "all files match SHA256SUMS" || bad "checksum mismatch or SHA256SUMS missing"

if "$PGB/pg_restore" -l full.dump > /tmp/verify-backup-toc.$$ 2>/dev/null; then ok "full.dump is a readable archive ($(grep -c 'TABLE DATA' /tmp/verify-backup-toc.$$) table-data entries)"; else bad "full.dump is not readable"; fi
TOC=/tmp/verify-backup-toc.$$; trap 'rm -f "$TOC"' EXIT
sed -n 's/^;[[:space:]]*\(Dumped from database version\|Archive created at\): */  \1: /p' "$TOC"

if [ -f tablecounts.csv ]; then
  while IFS=, read -r schema n; do
    [ -z "$schema" ] && continue
    got="$(grep -cE "^[0-9]+; [0-9]+ [0-9]+ TABLE DATA $schema " "$TOC" || true)"
    if [ "$got" = "$n" ]; then ok "schema $schema: data for all $n tables";
    else echo "   schema $schema: live $n tables, archive has data for $got"; [ "$schema" = "public" ] || [ "$schema" = "auth" ] || [ "$schema" = "storage" ] || [ "$schema" = "vienna" ] && bad "schema $schema incomplete" || echo "   (extension-owned schema: tables an extension does not mark for dumping are expected to be absent)"; fi
  done < tablecounts.csv
else bad "tablecounts.csv missing"; fi

if [ -f bolagio-rowcounts.csv ]; then
  MISSING=0; while IFS=, read -r t n; do grep -qE "TABLE DATA public $t " "$TOC" || { echo "   no data entry for $t"; MISSING=1; }; done < bolagio-rowcounts.csv
  [ "$MISSING" = "0" ] && ok "every bolagio_ table ($(wc -l < bolagio-rowcounts.csv | tr -d ' ')) has a data entry" || bad "bolagio_ tables missing from the archive"
else bad "bolagio-rowcounts.csv missing"; fi

for f in roles.sql schema.sql; do [ -s "$f" ] && ok "$f present ($(wc -l < "$f" | tr -d ' ') lines)" || bad "$f missing or empty"; done
echo; [ "$FAILED" = "0" ] && echo "════ backup verified ════" || { echo "════ backup verification FAILED ════"; exit 1; }
