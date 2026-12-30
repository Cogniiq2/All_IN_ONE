# Direct booking: status and evidence

**Resume here.** Last update 28 December 2026. Base `9af1609` (`claude/bolagio-success-screens`),
branch `claude/bolagio-direct-booking-finish-9af1609`. Nothing is deployed, merged or switched on.
Since 30 December 2026 this work is part of `integration/bolagio-unified`
(`docs/release/unified-integration.md`).

| Question | Verdict |
|---|---|
| Code complete for the first paid launch | **yes**, apart from texts that need approval |
| Proven against simulators and real PostgreSQL | **yes** |
| Proven against PayPal, Stripe, Resend, Beds24 | **no**, nothing |
| Production release | **NO-GO** until every mandatory row of `proof-checklist.md` is done |

## Matrix

"Local" means simulator or throwaway database. IDs in the last column: `proof-checklist.md`.

| Requirement | State before | Done here | Local evidence | Still missing |
|---|---|---|---|---|
| Hold before payment, one payment per booking | existed | recovery of late captures, lost answers, double tabs | `tests/integration/*`, G01–G24 | PP, ST, BD-01 |
| Unpaid holds release within ~22 min | tied to the 30-minute Beds24 refresh | own five-minute job and heartbeat; cause of a failed refresh is named | `tests/integration/*sweep*`, scheduler tests | IN-02, IN-03 |
| Leaving and starting again | guest blocked own nights | own hold is given back, nobody else's | G20 | PH-01 |
| PayPal events | DECLINED unknown | ten events mapped, one list for code, check and docs | `paypal-mapper`, `payment-credential-check` | PP-18 |
| Fees and settlement | missing fee could look like none | unknown stays unknown; PayPal fees stored | fee and finance tests | real statements |
| Refunds and disputes made in the dashboard | partly | recorded from the provider's event, once | integration | PP-16, ST-09, ST-10 |
| Refund started from Control | gated | unchanged: decision is recorded, money is moved by hand in the dashboard | gate tests | sandbox proof before the gate may go |
| Guest mail | n8n, half built | the application, exactly once, ten kinds (review requests stay suppressed), off by default | messaging tests, mail simulator | ML-01 to ML-06 |
| Staff mail | n8n | unchanged, disabled exports, staff events only | `n8n-workflows`, build without a difference | import by owner |
| Honest wording while closed | pages said "book" | "Direkt anfragen" from one list | G01, `config-matrix` | – |
| Schulstraße II separate | mapped | books only its own room when opened | G01b | BD-01 for this property |
| Opernstraße | interest only | unchanged | G17 | – |
| Five legal texts | gate existed | gate also checks approval and dates; briefs written | readiness tests | approvals |
| Move to an own database | plan | tools, quarantine of old messages, rehearsal in CI | `rehearse-core-cutover.sh` | IN-01, a real project |
| Configuration | scattered | one generated matrix, preflight by name | `config-matrix` | – |
| Sandbox proof without real nights | not possible | `scripts/sandbox-harness.mjs` | started with dummy keys | keys |
| Content policy | none | candidate, enforced in a browser test | G24 | real providers, `edge-plan.md` §3 |
| Closed Worker | assumed | compiled Worker run locally in three configurations; canary secrets | see below | – |
| Dialog and confirmation page | skip link over the logo, wrong font | fixed | G21, screenshots | PH-01 |

## Test runs on the final code

| Check | Result |
|---|---|
| `npm run typecheck`, `npm run lint` | clean |
| `npm test` | 3118 passed, 1 skipped (a tool that writes e-mail previews to disk) |
| `npm run test:integration` | 201 passed, on real PostgreSQL with provider simulators |
| `npm run test:db`, `test:db-ops`, both shared-project scripts, `rehearse-core-cutover.sh` | all passed |
| `npm run test:e2e` | 56 passed, in Chromium with stand-ins for the PayPal and Stripe scripts |
| `npm run cf:build` | builds; 2,803 KiB gzip of 3,072 allowed on the Free plan |
| Compiled Worker, run locally as preview, as production with every switch on, as production without secrets | direct booking refused in all three; preview is noindex; unsigned calls refused or never processed |
| 24 canary secrets in the build and the runs | in no built file, answer or application log |
| `release-preflight.mjs --paid` on today's production settings | NOT READY, as it should be |
| `npm run n8n:build` | no difference |

`npm run test:beds24-write` and `npm run cf:deploy` were **not** run, as instructed.

## Known limits, on purpose

- A failed refund keeps its id: a second attempt returns the same failure. Refund in the dashboard.
- A refund the provider reverses needs a person in the books.
- PayPal's signature check sends the parsed event back; only a genuine event proves it (PP-18).
- The confirmation e-mail links to the terms, it does not contain them (brief §1c).
- Same-day booking has no cutoff in the code; the rule belongs in Beds24 (decision 4).
- The application of this branch needs migration #18. Migrate first, deploy second.

## Documents

`direct-booking-launch.md` stages, watch, stop · `proof-checklist.md` · `owner-setup.md` ·
`owner-decisions.md` · `dedicated-project.md` · `configuration-matrix.md` · `direct-booking-states.md` ·
`branch-integration.md` · `edge-plan.md` · `../legal/lawyer-brief.md` · `../legal/tax-brief.md`

## Next, in order

1. Review and choose the commit. 2. Answer `owner-decisions.md`, send both briefs.
3. Sandbox keys, then stage 1 of `direct-booking-launch.md`. 4. Own database project.
Engineering waits for: approved texts (entered in `lib/legal/`), the sandbox results, the decisions.
