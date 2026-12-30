# One development line: integration record and the way to `main`

30 December 2026. Branch `integration/bolagio-unified`, local only when this was written: not
pushed, not deployed, no database touched.

## 1. What it contains

| Source | Tip | How it is included |
|---|---|---|
| `claude/vibrant-galileo-4jeygi` (Schulstraße flight) | `f9d6901` | base |
| `claude/bolagio-direct-booking-finish-9af1609` | `3981074` | already an ancestor of the base, not merged again |
| `galerie-26/milan-marin` | `a86aa8b` | merge commit `b1691f5`, `--no-ff`, no conflict |
| `claude/bolagio-success-screens` | `9af1609` | common ancestor |
| `main` | `7009c83` | ancestor |

Recalculated from the full history: booking is 12 commits ahead of `9af1609`, the flight one more,
the gallery 2. The two sides changed 216 and 47 files; none in common.

Changes made here, after the merge:

| Commit | Why |
|---|---|
| `Staging: no per-version preview URLs` | `preview_urls: false` for `env.staging`; the workers.dev address stays |
| `Galerie 26: Back with a dialog open no longer locks scrolling` | the scroll lock on `<html>` survived the browser's Back button and followed the visitor to every later page |
| `Flight: give WebGL contexts back when the visitor leaves` | two contexts stayed alive per visit; the browser's limit was reached after about eight |
| `E2E: moving between the site, the gallery and the flight` | five tests for the above and for the flight's preview status |

Unchanged: `DIRECT_BOOKING_ENABLED=false` everywhere, `is_bookable=false`, no cron trigger, guest
mail off, gallery and flight noindex and unlinked.

## 2. Evidence

| Check | Result |
|---|---|
| `npm ci`, `typecheck`, `lint` | clean |
| `npm test` | 3149 passed, 1 skipped (writes e-mail previews to disk) |
| `npm run test:integration` | 201 passed |
| `test:db`, `test:db-ops`, both shared-project scripts, core cutover rehearsal, Atelier database | all passed; #18 applies, rolls back and re-applies |
| `npm run test:e2e` | 61 passed (56 existing, 5 new) |
| `npm run build`, `npm run cf:build` | pass |
| Pixel comparison with builds of the source branches | 17 pages at 1440 and 390 px: 34 of 34 identical |
| Flight at 390, 430, 768, 1440, 1920 px, forwards and back | no error, no failed request, no overflow |
| 18 further pages at the same five sizes | same |
| Reduced motion, no WebGL, switching motion while open | ordinary page, both apartments readable |

Worker, `wrangler deploy --dry-run --env staging`, gzip, limit 3,072 KiB on the Free plan:

| Booking | Gallery | Unified |
|---|---|---|
| 2,811 KiB | 2,821 KiB | **2,856 KiB** (216 KiB left) |

First load of `/` is 174 kB before and after. three.js is one 125 KiB (gzip) file that only
`/schulstrasse` requests, after the page is up; it is not in the Worker.

Not run: `test:beds24-write` (writes to the live account), `cf:deploy`, anything against real
Beds24, PayPal, Stripe, Resend or Supabase, and no physical phone or Safari. The browser rendered
WebGL in software, so frame rate on real devices is not measured.

## 3. Look at it locally

```bash
npm ci
./scripts/local-preview.sh
```

It prints the addresses and a sign-in for Control. Demonstration data only. Sales are closed there,
so the booking dialog shows the enquiry path, as visitors see it today. The open path runs in
`npm run test:e2e` (needs the local stack, Linux).

## 4. Left out on purpose

| Branch | Unique work | Verdict |
|---|---|---|
| `claude/airbnb-channel-messages` `410f6da` | guest messages to Airbnb bookings through Beds24, a pricing coverage check, migration `20261216…` | own review; needs the correction in `branch-integration.md` first |
| `claude/epic-rubin-lnv4re` `e44b109` | `tools/booking-confirmation/`: a printable confirmation (HTML and PDF), standalone | can follow as `feature/booking-confirmation-pdf`; take only its three commits of 27 December |
| `claude/bolagio-context-review-f0aily` `8d7913e` | interaction polish from August, on an old state of the site; not in today's site (open pull request 3) | does not fit as it is; the owner decides whether any of it is wanted, then archive |
| `claude/about-portfolio-section-047f4m` `a22cfc5` | first version of the portfolio section on /about | the site has a later one; archive |
| `claude/bolagio-finance-tax-system` `8a09d7a` | two hand edits that shorten the shared-project SQL checks | do not merge; archive |
| `claude/bolagio-cloudflare-preview` `b7b15aa` (today's **default branch**), three `beds24-*workflow*` branches | six raw portfolio PNGs (12 MB), an older read-only workflow | nothing needed; archive after the default branch is changed |

All other branches are ancestors of this line.

## 5. The way to `main`

Target: `main` (approved, releasable), `staging` (what bolagio-staging runs), `feature/*` and
`fix/*` (short-lived, one pull request each into `main`).

A push starts CI and, today, Cloudflare builds that upload a version of `bolagio-staging` and
`bolagio-preview` for **every** branch. So Cloudflare comes first.

1. **Cloudflare, by the owner, before any push.** `bolagio-staging` → Settings → Domains & Routes:
   switch *Preview URLs* off. `bolagio-staging` and `bolagio-preview` → Settings → Build: switch
   builds for non-production branches off, and set the production branch of staging to `staging`.
   Leave `bolagio` (production) without a Git connection: it is deployed by hand with
   `scripts/deploy-production.sh`.
2. **Preserve every tip.** Tags, one per branch, never moved. Each pushed tag also starts CI.

   ```bash
   git fetch origin
   git for-each-ref --format='%(refname:strip=3)' refs/remotes/origin | grep -vx HEAD | while read -r b; do git tag "archive/2026-12-30/$b" "origin/$b"; done
   git push origin 'refs/tags/archive/2026-12-30/*'
   ```
3. **Push the integration branch.** `git push -u origin integration/bolagio-unified`
4. **GitHub, by the owner.** Settings → General: allow merge commits only (squash and rebase off);
   default branch `main` once step 5 is done. Rule for `main` and `staging`: pull request required,
   the five CI jobs required and up to date, no force push, no deletion. Leave *Require linear
   history* **off**: it would forbid the merge commit.
5. **Pull request into `main`**, reviewed, merged with *Create a merge commit*. `main` is an
   ancestor, so no conflict is possible and all 300+ commits stay.

   ```bash
   git fetch origin
   for c in f9d6901 3981074 a86aa8b 9af1609 7009c83; do git merge-base --is-ancestor $c origin/main && echo "$c ok"; done
   git tag -a unified-2026-12 origin/main -m "One development line" && git push origin unified-2026-12
   ```
6. **Create `staging` from that commit**: `git push origin origin/main:refs/heads/staging`. With
   step 1 done, this deploys bolagio-staging, so do it when that is wanted. Later releases reach
   staging by a pull request from `main`.
7. **Archive.** After a week without surprises delete the old branches; the tags keep them. Close
   pull request 3 first. Restore one with `git push origin archive/2026-12-30/<name>:refs/heads/<name>`.

**Changing the default branch** makes its workflow files runnable from the Actions tab. `main`
carries `beds24-write-test.yml`, which writes a real hold to Beds24 and was removed from the default
branch on 17 September. Before the switch, remove that file or put its secret behind a GitHub
environment that needs an approval.

**Rolling back.** Code: `git revert -m 1 <merge commit>` through a pull request, never a force
push. Worker: `npx wrangler rollback --env staging`. Nothing in this integration changes a database.
