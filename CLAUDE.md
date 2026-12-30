# CLAUDE.md — BoLaGio Website

**This repository root is the BoLaGio website.** There is no `bolagio/` subdirectory — the
Next.js App Router application at the root *is* the site (Cloudflare worker `bolagio-preview`).

---

## Project

- **Company:** BoLaGio GmbH
- **Location:** Bayreuth, Bavaria, Germany
- **Business:** premium furnished accommodation and property rental
- **Primary use case:** short-term / daily accommodation
- **Secondary use cases:**
  - business stays
  - extended stays
  - monthly stays
  - selected longer-term residential or commercial rental enquiries

---

## Current website

| Aspect | Detail |
|---|---|
| Framework | Next.js 14.2 (App Router), React 18, TypeScript |
| Styling | Tailwind CSS + shadcn/ui |
| Deployment | Cloudflare Workers via OpenNext (`@opennextjs/cloudflare`) |
| Worker name | `bolagio-preview` (`wrangler.jsonc`) |

### Layout of the codebase

```
app/                      App Router routes. Each route: page.tsx (server, metadata)
                          delegating to *-client.tsx (interactive body).
  layout.tsx              Root layout — document, fonts (next/font), default metadata
  (site)/                 The public website (route group; URLs unchanged).
    layout.tsx            Site providers, navbar, footer, modals, organisation JSON-LD
    page.tsx, about/, apartments/, … , not-found.tsx, [...notFound]/
  (admin)/admin/          BoLaGio Control — the internal operations interface.
                          Own layout + scoped stylesheet; auth in (control)/layout.tsx.
                          Never linked from the public site. See docs/admin-control.md.
    (control)/finance/    Finance & Tax operating system (docs/finance/*.md)
    (control)/atelier/    Atelier operations: evenings, door check-in, refunds, enquiries
  (flight)/schulstrasse/  Schulstraße scroll flight (three.js, loaded in the browser only). PREVIEW:
                          noindex, unlinked, outside the sitemap until the owners approve it.
  (site)/atelier/         BoLaGio Atelier (Drink & Paint with Galerie 26) — docs/atelier/
  globals.css             Design tokens (HSL custom properties) + base layer
  sitemap.ts, robots.ts, not-found.tsx (share image + icons are static files in public/, see SHARE_IMAGE / SITE_ICONS in lib/content/media.ts)
  _archive/               Private folder — NOT routed, not compiled into the site
middleware.ts             Session gate + noindex/no-store headers for /admin only
components/
  layout/                 navbar, footer, client-layout (I18n + enquiry providers)
  home/                   homepage sections (hero, apartments, bayreuth, family, direct, closing)
  apartments/             apartment-card, gallery
  enquiry/                enquiry dialog, context, button, sticky CTA
  shared/                 json-ld, language-toggle, section-reveal
  ui-kit/                 section / reveal / cta primitives (BoLaGio-specific)
  ui/                     shadcn/ui primitives — generated, edit sparingly
lib/
  atelier/                Atelier ticketing: own Supabase project, own Stripe account + endpoint
                          (/api/atelier/webhooks/stripe), own email. Imports nothing from
                          booking/payments/finance/supabase and vice versa (tests/atelier/isolation.test.ts).
                          Public launch switch: ATELIER_SITE.announced in lib/atelier/content.ts
  admin/                  BoLaGio Control: auth, session, permissions, DTOs, queries,
                          presentation, attention model, server actions (see docs/admin-control.md)
  config/environment.ts   local|preview|staging|production, fail-closed contradiction checks
  booking/                the booking core (see docs/architecture.md), plus the
                          canonical reservation import (docs/beds24-reservations.md)
  ops/                    external-operation ledger, alert derivation
  finance/                Finance & Tax domain: money, periods, tax engines, reconciliation,
                          reports, imports, invoices, commands, actions, queries (docs/finance/)
  content/apartments.ts   Property data — single source of truth
  content/brand.ts        Brand, contact, SITE_URL
  content/stay-path.ts    Which apartments the pages say are sold online (wording only; empty = "Direkt anfragen")
  enquiry/                website enquiries: /api/enquiry validation + n8n delivery (docs/website-enquiry.md)
  content/media.ts        Image registry (paths + alt text). Components never hardcode paths.
  articles.ts             Journal article content
  faq.ts                  FAQ content
  translations.ts         DE/EN strings
  i18n.tsx                I18nProvider + t() (client-side, localStorage-persisted)
public/images/            Local image assets
next.config.js            Redirect map (route migration), images.unoptimized
wrangler.jsonc            Cloudflare Worker config
open-next.config.ts       OpenNext adapter config
netlify.toml              Legacy secondary deploy target
```

### Routes

`/` · `/apartments` · `/apartments/[slug]` · `/about` · `/contact` · `/book-direct` ·
`/bayreuth-2026` · `/faq` · `/journal` · `/journal/[slug]` · `/impressum` · `/datenschutz` · `/agb`

Legal and public routes already exist — preserve them.

Internal (authenticated, noindex, not in the sitemap): `/admin` · `/admin/calendar` ·
`/admin/bookings` · `/admin/bookings/[reference]` · `/admin/operations` · `/admin/properties` ·
`/admin/payments` · `/admin/system` · `/admin/login` · `/admin/finance` and its 18 sections
(Finance & Tax — see `docs/finance/architecture.md`; never linked from the public site) ·
`/admin/atelier` with `editions/[id]`, `check-in`, `enquiries`.

Atelier (noindex, outside the sitemap and unlinked until `ATELIER_SITE.announced`): `/atelier` ·
`/atelier/events` · `/atelier/events/[slug]` · `/atelier/checkout/[slug]` (+ `success`, `cancelled`) ·
`/atelier/private-events` · `/atelier/faq` · `/atelier/gutscheine` (vouchers: disabled by design).
Staging runs the Atelier **preview** (`ATELIER_PREVIEW`, `lib/atelier/preview.ts`): labelled demonstration data, no
database, every write refused, homepage Chapter III via `/staging-preview-home`; refused in production
(docs/atelier/staging-rollout.md §S0).

### Commands

```bash
npm run dev         # local dev
npm run build       # next build
npm run typecheck   # tsc --noEmit
npm run lint        # next lint
npm run cf:build    # opennextjs-cloudflare build
npm run cf:preview  # build + local worker preview
npm run cf:deploy   # build + deploy to Cloudflare (the PREVIEW worker; production is --env production)
npm test            # vitest
npm run og:image    # re-render public/opengraph-image.png from scripts/og-image/design.tsx
./scripts/local-preview.sh     # the whole site on http://127.0.0.1:8787, demonstration data, publishes nothing
./scripts/deploy-preview.sh [--check]  # free review Worker: sealed preflight, size budget, deploy, smoke test
node scripts/release-preflight.mjs <dotenv> [--paid]   # what a release still lacks; names only, never values
node scripts/sandbox-harness.mjs <keys outside the repo>  # PayPal/Stripe sandboxes, simulated Beds24, local database
node scripts/config-matrix.mjs --write   # after adding an environment variable (tests/config-matrix.test.ts)
./scripts/rehearse-core-cutover.sh       # move to a dedicated database, on synthetic data
./scripts/db-test.sh      # real Postgres: constraints, triggers, SKIP LOCKED, the race
./scripts/db-ops-check.sh # preflight → migrate → verify → rollback → re-apply
./scripts/atelier-db-test.sh  # Atelier DB: verify, security, race, admin, lossless rollbacks
```

Note: `next.config.js` sets `eslint.ignoreDuringBuilds: true`, so a green `build` does **not**
imply lint is clean. Run `typecheck` and `lint` separately.

---

## DO NOT TOUCH

Unless explicitly instructed:

- `archive/admin-app/` — an unrelated archived Vite/React admin application with its own
  `package.json`. It is never built or served by the website.
- The archived admin app's own database files inside `supabase/`: the migrations dated
  before `20260916` (`20260612…` invoices/emails, `20260815…` lockdown) and
  `supabase/functions/paypal-webhook/`.

None of these is part of the BoLaGio website build. Do not change them for website work.

### `supabase/` IS the website's database

Everything else under `supabase/` belongs to the website and is live:

```
supabase/migrations/20260916…  onward   booking core, admin, finance, reservations, legal,
                                        bedroom package — applied in filename order
supabase/ops/                           preflight, verify, per-migration rollback_<date>.sql,
                                        shared-project hardening/preflight/verify
supabase/seed/bolagio_booking_units.sql units + Beds24 mapping (is_bookable stays false)
```

`supabase/atelier/` is a **different database**: the Atelier's own Supabase project (schema `atelier`,
no grants to anon/authenticated, functions SECURITY INVOKER + service_role only). Its migrations,
rollbacks and `ops/verify.sql` are tested by `./scripts/atelier-db-test.sh` and loaded into the local
stack's second database; they are never applied to the accommodation project. See
`docs/atelier/security-audit.md` and `docs/atelier/operations.md`. Atelier sales stay closed
(`ATELIER_SALES_ENABLED`, published ticket conditions) until the owners approve the launch.

Rules: never edit a migration that has been applied — add a new one, with a matching
`supabase/ops/rollback_<date>.sql`. Register every new migration in `scripts/db-test.sh`,
`scripts/test-stack.sh`, `scripts/shared-project-check.sh`, `scripts/shared-project-migration-check.sh`
and the shared-project preflight/verify, and add an assertion to `supabase/ops/verify.sql`.

---

## Design standard

BoLaGio must feel like a **premium international boutique hospitality / luxury residence brand**.

The visual goal is: luxurious · architectural · editorial · calm · sophisticated · modern ·
premium · high-trust.

**Avoid:** generic SaaS design · cheap gradients · excessive rounded cards · excessive
glassmorphism · visual clutter · gimmicky animations · template-looking layouts · cheesy luxury
wording · unnecessary UI libraries.

**Use:** strong typography · generous whitespace · excellent photography · restrained motion ·
refined transitions · clear hierarchy · strong mobile design.

Luxury should feel **controlled, not flashy**.

In practice: take colours, radii and spacing from the tokens in `app/globals.css` and
`tailwind.config.ts` rather than introducing new ad-hoc values. The radius scale
(`--radius-xs` … `--radius-xl`) is applied by surface weight — chips, then buttons and form
fields, then cards, then overlay surfaces — and the warm neutral palette is deliberate.

---

## Conversion

Every public-facing change should consider whether it helps users:

- understand the offer faster
- find a suitable apartment
- check or request availability
- trust BoLaGio
- contact BoLaGio
- book directly in the future
- return for future stays

Do not introduce unnecessary friction.

Short-term bookings should eventually be **fast and transactional**. Long-stay, company and
commercial enquiries may use a more detailed **guided enquiry flow**.

---

## Booking / availability architecture

BoLaGio will operate across its own website, **Booking.com** and **Airbnb**. A PMS / channel
manager will later become the central source of truth for availability.

- **Do NOT** build a permanent proprietary booking calendar as the source of truth.
- **Do NOT** directly couple the UI to Booking.com or Airbnb.

Target architecture:

```
UI → availability / booking service abstraction → PMS / channel manager
   → Booking.com + Airbnb + BoLaGio website
```

Until that system is connected:

- do not fabricate availability
- do not show mock availability as real
- use enquiry-based flows where needed
- keep booking-related components reusable for the future integration

Current state: a complete direct-booking engine exists (`lib/booking/`, `app/api/booking/`,
`components/booking/`) — live Beds24 quote with the bedroom package mapped to its Beds24 offer
(`lib/integrations/beds24/bedroom-pricing.ts`), inventory hold before payment, PayPal, verified
finalization. It is SHUT: `DIRECT_BOOKING_ENABLED=false` on every environment and
`bolagio_units.is_bookable=false`, so every guest takes the enquiry flow. The application sends guest
mail itself once `BOLAGIO_GUEST_MAIL=app` (docs/guest-messaging.md); n8n is staff-only. What remains
before sales, and where to resume: `docs/release/direct-booking-status.md`. The website never
computes a price — Beds24 offers carry every rate, surcharge and bedroom difference
(docs/beds24-contract.md §5). Do not switch either gate on
without the owners; the pages' wording follows `ONLINE_BOOKING` in `lib/content/stay-path.ts`.

---

## SEO

SEO is a **core product requirement, not an afterthought**. Preserve or improve:

semantic HTML · clean heading hierarchy · metadata · canonical URLs · sitemap · robots ·
internal linking · crawlability · descriptive URLs · structured data · image alt text ·
Local SEO · Bayreuth relevance · apartment-specific landing pages · journal content clusters ·
Core Web Vitals.

Avoid keyword stuffing. Use natural, high-quality copy.

Concretely: new routes need metadata in their `page.tsx`, an entry in `app/sitemap.ts`, and a
redirect in `next.config.js` if they replace an old URL. Structured data goes through
`components/shared/json-ld.tsx`.

---

## GEO / AI search

Structure content so search engines and AI systems can clearly understand:

- what BoLaGio is
- where it operates
- which properties are offered
- what each apartment provides
- who each stay type is for
- booking options
- amenities
- location advantages
- relevant FAQs

---

## Performance

Protect Core Web Vitals.

Avoid unnecessary: JavaScript · dependencies · animation libraries · heavy 3D assets ·
render-blocking resources.

Optimize: images · fonts · lazy loading · bundle size · layout stability · animation performance.

The Worker bundle must stay under Cloudflare's size limit (3 MiB gzip on the Workers Free plan; measure
with `npx wrangler deploy --dry-run --env staging`). The share image is therefore a static PNG
(`npm run og:image`), not a `next/og` route: the renderer's wasm alone is ~1.4 MB. It and the icons live in
`public/`, not as `app/opengraph-image.png` / `app/icon.png` metadata routes (those embed the PNG in the bundle);
every page metadata that sets `openGraph` must list `SHARE_IMAGE` (tests/share-image.test.ts).
`@supabase/supabase-js` is a `serverComponentsExternalPackages` entry so it is bundled once, not per server layer.

Fonts are self-hosted via `next/font` in `app/layout.tsx` — do **not** reintroduce an external
font `@import` (it leaks visitor IPs pre-consent and blocks first paint).

3D and advanced motion may be used, but only where they materially improve brand experience and
do not harm mobile UX, performance, accessibility or SEO.

---

## Mobile

Treat mobile as a **first-class experience**. Always verify:

navigation · typography · forms · galleries · booking CTAs · touch targets · sticky elements ·
overflow · spacing · performance.

**No horizontal overflow.**

---

## Technical quality

Before changing code:

1. inspect the relevant existing implementation
2. understand current patterns
3. reuse good existing components
4. avoid unnecessary rewrites

Prefer: reusable components · strict TypeScript · centralized data · clean separation of data
and presentation · minimal duplication · predictable architecture.

Do not over-engineer. Do not install new libraries unless clearly justified.

House patterns already in place, to follow rather than reinvent:

- Server `page.tsx` holds metadata; a sibling `*-client.tsx` holds the interactive body.
- All copy is bilingual — `Localized = { de: string; en: string }` for content data,
  `lib/translations.ts` + `t()` for UI strings. Never hardcode user-facing text in a component.
- Image paths live in `lib/content/media.ts`, never inline in components.

---

## Property data

Property and apartment data lives in `lib/content/apartments.ts` and must remain **scalable**.

The architecture should support additional apartments · buildings · properties · cities ·
short-stay units · long-stay units.

Avoid hardcoding logic around only the current two active apartments. Drive behaviour off the
`status` field and other data properties, not off specific slugs.

Fields that have not been verified by the owners are optional and left `undefined`; the UI omits
the section entirely rather than rendering a placeholder. **Do not invent a fact to fill a gap.**
Search for `NEEDS CONFIRMATION` to find what is still outstanding.

---

## Legal / compliance

BoLaGio operates in Germany. When adding functionality that affects forms · personal data ·
analytics · cookies · tracking · payments · booking · cancellations · prices · legal notices ·
third-party embeds, consider German/EU requirements including:

DSGVO / GDPR · TDDDG · DDG · pricing transparency · consumer information requirements ·
privacy notices · consent requirements.

Do not silently assume legal certainty. If a development decision depends on unresolved legal
information, **flag it**.

---

## Workflow

For meaningful changes:

1. inspect relevant files
2. make a concise implementation plan
3. implement
4. preserve existing working behavior
5. verify desktop
6. verify mobile
7. verify SEO impact
8. verify performance impact
9. run available build/type/lint checks (`npm run typecheck`, `npm run lint`, `npm run build`)
10. fix errors caused by your changes

**Never stop after merely writing code.**

At the end of each substantial task, summarize:

- files changed
- behavior changed
- architectural changes
- validation performed
- anything intentionally left untouched
