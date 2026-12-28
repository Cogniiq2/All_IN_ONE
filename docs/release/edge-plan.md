# Edge protection, content policy, English pages: plans

Nothing here is switched on. Each part can go live alone and be taken back alone.

## 1. Rate limit at Cloudflare

The limiter in the code counts per Worker isolate and is a courtesy, not a border.
The Free plan allows **one** rule, counted per address over 10 seconds (re-check the plan page).
So one rule for the calls that cost money or Beds24 credits:

| Field | Value |
|---|---|
| Name | `booking and login` |
| Expression | `(http.request.method eq "POST" and (http.request.uri.path in {"/api/booking/quote" "/api/booking/intent" "/api/booking/alternatives" "/api/booking/payment/order" "/api/booking/payment/capture" "/api/enquiry" "/admin/login"})) or (http.request.uri.path eq "/api/booking/availability")` |
| Characteristics | IP address |
| Limit | 20 requests in 10 seconds |
| Action | Block, 10 seconds |

A guest who clicks fast makes about 5 requests in 10 seconds; a hotel's shared address stays below
20 as well.

**Never include** `/api/webhooks/*`, `/api/booking/reconcile`, `/api/booking/holds/sweep`,
`/api/booking/sync`, `/api/internal/*`. Do not turn on *Bot Fight Mode* or *Under Attack* for the
zone without excluding them: a challenged webhook is a lost payment message.

*Check:* 60 quick quote requests from one address are blocked; a normal booking is not; the
webhook log stays complete. *Rollback:* disable the rule.
With a Pro plan, separate limits per route follow the table in `docs/cloudflare-deployment.md` §5.

## 2. Turnstile

Built and off. Before both keys are set: `/datenschutz` must describe it (counsel, `docs/legal/lawyer-brief.md` §6), and the
site key must be present **at build time**. Use it for enquiry and sign-up forms, not for payment:
the payment already has the provider's own checks, and a challenge there costs bookings.
*Rollback:* remove both keys and rebuild.

## 3. Content-Security-Policy

Today the public site sends none; the admin area has a strict one. The candidate is written in
`e2e/guest/content-policy.spec.ts` (`CANDIDATE`) and is **enforced there in a real browser** over
eight pages and a complete PayPal and card booking, with no violation. What that test cannot show:
the real PayPal and Stripe scripts, bank 3-D Secure windows, Apple Pay, Google Maps, Turnstile.

1. **Report only, staging:** add the header `Content-Security-Policy-Report-Only` with the candidate
   in `next.config.js` `headers()`. Run every row of `proof-checklist.md` with the browser console
   open. Apple Pay on a real iPhone included.
2. **Report only, production,** two weeks. Collect the reports with a small route of our own
   (path and directive only, no address, no query string) or read the consoles during support cases.
   Never a third-party report service: that would be a new recipient of guests' data.
3. **Enforce** for all public paths. PayPal needs `https://*.paypal.com https://*.paypalobjects.com`;
   Venmo is not offered. Stripe needs `js.stripe.com`, `*.js.stripe.com`, `hooks.stripe.com`,
   `api.stripe.com`.

`script-src` keeps `'unsafe-inline'` because the pages are prerendered and have no per-request nonce.
The gain is still real: foreign scripts, frames, form targets and connections are refused. Dropping
it means rendering every page per request; not worth it today.

*Stop:* any payment that fails with a `Refused to…` line. *Rollback:* rename the header back to
Report-Only, deploy.

## 4. English pages

**Today.** One address per page. The server sends German; the language is a choice in the browser.
Search engines therefore see only German, and an English link cannot be shared.

**Target.** `/en/...` beside the unchanged German addresses. German stays at `/` so nothing that is
indexed or printed moves.

| Step | Contents | Proof |
|---|---|---|
| 1 | `I18nProvider` takes its first language from the address, not from the browser store; `<html lang>` from the server | German HTML is byte-identical |
| 2 | Route group `/en` for `/`, `/apartments`, `/apartments/[slug]`, `/book-direct`, `/faq`, `/contact`; same components, own metadata | English HTML without JavaScript |
| 3 | `alternates.languages` (`de`, `en`, `x-default` → German) both ways, own canonical, sitemap entries | no page without a counterpart |
| 4 | The switch becomes a link to the counterpart; the stored choice only suggests, never redirects | no redirect for crawlers |
| 5 | Journal and `/bayreuth-2026` once translated by a person | – |

**Not translated into addresses:** `/booking/*`, `/thank-you/*`, `/guest/*`, `/admin`, `/api` stay
single, private and `noindex`. Legal pages stay single until counsel approves an English version.
Never redirect by country or browser language. Never publish an English address that serves German.

**Why this is not in the release:** it touches every public page's rendering and the bundle has about
270 KiB left on the Free plan. It earns nothing until booking is open; the booking dialog itself is
already bilingual. Do it as its own release, after Schulstraße I has been open for two weeks.
