# Galerie 26 — privacy additions and owner decisions (DRAFT)

**Status: DRAFT for legal review. Not legal advice. Not published.**
Nothing in this file is shown on the website. The live privacy notice
(`/datenschutz`, `app/(site)/datenschutz/datenschutz-client.tsx`) is unchanged.
Once counsel approves wording, it goes into that page (and, for the service list,
`lib/legal/processors.ts`) as a normal reviewed change.

Engineering facts below are verified against the code (Galerie 26 enquiry:
`app/api/gallery/enquiry/route.ts`, `lib/gallery/enquiry.ts`). Legal
classifications are **UNVERIFIED** and marked as questions.

---

## 1. What the gallery actually processes (verified in code)

| Data | Where | Stored by the website? |
|---|---|---|
| Name, e-mail, optional phone, optional message, language, the work concerned | gallery enquiry form → Worker → owners' n8n webhook | **No.** Forwarded once, server to server. Not in a database, not in logs |
| IP address | in memory only, for rate limiting (5 per 10 min) | No. Not logged by the application; Cloudflare's own request logs as for the rest of the site |
| Application log line | Worker logs | outcome, artwork id, enquiry id, failure reason, duration — **no personal data** |
| Cookies | `g26_preview` — only for signed-in administrators on the private preview, 8 h, HttpOnly; `localStorage` for the language choice (same as the accommodation site) | — |
| Third-party embeds, analytics, tracking on gallery pages | none | — |
| Fonts | self-hosted (no request to Google) | — |
| QR codes | plain URLs to `https://bolagio-residences.de/gallery/werke/g26-NNN`, no tracking parameters | — |

Downstream (owners' responsibility, **not verified by engineering**): the n8n
instance that receives the enquiry, the mailbox it notifies (e.g. Microsoft
365), any storage the workflow writes to, and their retention.

## 2. Proposed wording — a new subsection under "5. Anfragen"

> **5a. Anfragen zu Werken der Galerie 26**
>
> Wenn Sie über die Seiten der Galerie 26 eine Anfrage zu einem Kunstwerk oder
> eine allgemeine Anfrage senden, verarbeiten wir Ihren Namen, Ihre
> E-Mail-Adresse, optional Ihre Telefonnummer und Ihre Nachricht, Ihre
> Sprache sowie das betreffende Werk, um Ihre Anfrage zu beantworten und
> gegebenenfalls einen Kaufvertrag vorzubereiten. Eine Anfrage ist
> unverbindlich; sie begründet keinen Kauf und keine Reservierung.
> Rechtsgrundlage ist Art. 6 Abs. 1 lit. b DSGVO (vorvertragliche Maßnahmen),
> bei allgemeinen Anfragen Art. 6 Abs. 1 lit. f DSGVO (unser berechtigtes
> Interesse, Anfragen zu beantworten). Die Website selbst speichert Ihre
> Anfrage nicht; sie wird über unseren Automatisierungsdienst an uns
> weitergeleitet [**Anbieter / Speicherort: OWNER**].
>
> Speicherdauer: [**OWNER + COUNSEL** — z. B. „Anfragen, aus denen kein Kauf
> wird, löschen wir spätestens [6] Monate nach der letzten Nachricht; kommt ein
> Kauf zustande, gelten die handels- und steuerrechtlichen
> Aufbewahrungsfristen."]

> **5a. Enquiries about works in Galerie 26**
>
> If you send an enquiry about an artwork, or a general enquiry, through the
> Galerie 26 pages, we process your name, email address, optionally your phone
> number and message, your language and the work concerned, to answer your
> enquiry and, where applicable, prepare a purchase contract. An enquiry is
> non-binding; it creates neither a purchase nor a reservation. The legal basis
> is Art. 6(1)(b) GDPR (pre-contractual steps), for general enquiries
> Art. 6(1)(f) GDPR (our legitimate interest in answering enquiries). The
> website itself does not store your enquiry; it is forwarded to us through
> our automation service [**provider / location: OWNER**].
>
> Retention: [**OWNER + COUNSEL**].

Questions for counsel:

1. Is the existing § 5 sufficient if it is generalised (it currently lists
   booking fields — dates, guests, payment method — that the gallery form does
   not collect), or is a separate subsection clearer? Engineering's preference:
   separate subsection, because the purpose (art purchase) differs.
2. Is Art. 6(1)(b) the right basis for an enquiry about a specific work?
3. Does the n8n entry in § 13 (processor) cover the gallery workflow if it runs
   on a different instance or provider than the booking automation?

## 3. Owner decisions still open (each blocks something specific)

| # | Decision | Blocks | Notes / questions |
|---|---|---|---|
| 1 | **Seller of record** — who sells the works: BoLaGio GmbH, the artist (BoLaGio as agent / commission), or another entity | price display, enquiry answers, invoices, Impressum wording on gallery pages | The pages currently say "Ein Haus der BoLaGio GmbH" / "Operated by BoLaGio GmbH" (operator) — they do **not** say who sells. Do not change until decided |
| 2 | **VAT treatment** — standard rate, reduced rate for works of art (§ 12 Abs. 2 Nr. 13 UStG / Anlage 2), margin scheme (§ 25a UStG), or artist as small business | the price note on every work with `price_display: shown` | Tax adviser. The importer refuses a shown price without a verified `price_note` |
| 3 | **Price presentation** — shown / on request / hidden, per work | publication of each work | PAngV: a price shown to consumers must be the total price incl. VAT. "Preis auf Anfrage" avoids stating one (counsel to confirm for an exhibition) |
| 4 | **Currency** | — | `EUR` default; others only if configured in `lib/gallery/schema.ts` |
| 5 | **Publication permissions** — the artist's written consent to photograph, publish online and use the images for sharing (OG images), and the photographer's rights to the photographs | every published work | Copyright stays with the artist (UrhG). Recommend a short written licence covering web, social preview and print labels |
| 6 | **Artist information** — biography, portrait (and its photographer), birth year/place | the artist section (currently omitted) | Only what the artist approves |
| 7 | **Opening hours, address of the exhibition, contact** | the visit section, structured data | Currently omitted (no invented facts) |
| 8 | **Contact channel for enquiries** — the address that receives the n8n notification and answers | webhook configuration, privacy notice | Use a role mailbox |
| 9 | **Enquiry retention** and who can access the mailbox / n8n data | privacy notice | See § 2 |
| 10 | **Processor details** — n8n provider and hosting location, mailbox provider, DPA (Art. 28) in place | privacy notice § 13 | `lib/legal/processors.ts` has `entity: null`, `location: null` for n8n — shown as "pending" on the live page today |
| 11 | **Exhibition title** | headline, metadata | `NEEDS CONFIRMATION` in `lib/gallery/content.ts` |
| 12 | **Logo** — the official file and its usage rules | header, footer, share images | Slot ready (`GALLERY.logo`) |
| 13 | **Indexing and the footer link** — when the gallery may appear in search engines and be linked from the accommodation site | `GALLERY.indexable`, `GALLERY_SITE_LINK` | Both `false`. Flip only after real works are published and approved |
| 14 | **Sale terms** (if purchases are concluded at the gallery or by e-mail) — payment, handover, shipping, withdrawal right for distance contracts | any sale concluded at a distance | The website deliberately has no checkout. A sale concluded by e-mail/phone may be a distance contract (§ 312c BGB) — counsel |

## 4. What the website already guarantees (engineering)

- The enquiry is labelled non-binding in the form and in the payload (`nonBinding: true`); there is no checkout, payment or reservation.
- No personal data in website logs; nothing stored by the website.
- Test enquiries are flagged (`test: true` outside production) so the workflow can keep them away from real recipients.
- No tracking, analytics or third-party requests on gallery pages; fonts self-hosted.
- Drafts and their images are not reachable by URL; nothing is indexed while `GALLERY.indexable` is `false`.
