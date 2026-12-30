# Other branches: what fits, what must change first

Checked on 28 December 2026 by trial merges and a database rehearsal, both thrown away.
Nothing was merged.

**Since then (30 December 2026):** the gallery is merged. Current state, ancestry and the way to
`main`: `docs/release/unified-integration.md`.

| Branch | Tip | Result |
|---|---|---|
| `origin/main` | `7009c83` | merges cleanly. Not the base of this work |
| `origin/galerie-26/milan-marin` | `a86aa8b` | merges cleanly; independent of booking |
| `origin/claude/airbnb-channel-messages` | `410f6da` | **conflicts**; needs one correction before it may follow |

## `claude/airbnb-channel-messages`

Conflicts: `lib/booking/commands.ts`, `lib/integrations/beds24/client.ts`, `lib/ops/alerts.ts`,
`ops/staging/cron.sql`, the four database scripts, and the shared preflight/verify files.
All are additive on both sides: keep both.

Database: its migration `20261216120000_channel_guest_messages.sql` applies in filename order
(between #16 and #17) and also after #18; its rollback runs.

**Hazard.** It rewrites the check `bolagio_scheduler_runs_job_check` from its own list, which
does not know `hold_sweep`. Applied **after** #18 it makes the hold sweep's heartbeat fail and
Control report a late job. Before merging, add `'hold_sweep'` to that list in its file
(allowed: it is applied nowhere) and rerun `./scripts/db-test.sh`. In filename order there is no
problem, because #18 lists `channel_messages`.

Both branches call their migration "#17". The number is only a label: order is the filename.
Renumber in the documents of the branch that merges second.

Its message sending to OTA guests stays a separate, unapproved feature with its own switch. It
does not share the direct-booking mail sender, and must not.

## Order

1. This branch, after review.
2. `galerie-26/milan-marin`, whenever wanted.
3. `airbnb-channel-messages`, after the correction above and its own review.
