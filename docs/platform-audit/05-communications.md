# 5 — Guest communication and email delivery

This document covers the brief's §7–§9 and deliverables 5, 19 and 20.

The visual concepts are in [email-concepts/](email-concepts/). They are labelled
**„Konzept – Beispieldaten“** and use demo data only. No email was sent during this audit.

## 5.1 Email inventory (deliverable 5)

**Column abbreviations:**

| Code | Meaning |
|---|---|
| **Prov.** | Sending provider: `n8n-SMTP` = n8n SMTP node with an unknown provider (E-16); `Graph` = Microsoft Graph sendMail via n8n; `Resend` = Resend API from the app |
| **Track** | Delivery tracking. "Accepted" = the provider took the request. *No email in the system today records delivery* (E-03) |
| **State** | `live` = sending in production today; `built` = code exists, nothing runs; `defect` = see the finding |

### Residences

Shared by every row in this table:

| Field | Value |
|---|---|
| Sender | `BOLAGIO_MAIL_FROM` (not set in production) |
| Reply-To | **none** |
| Template | `lib/messaging/templates.ts` |
| Provider and tracking | n8n-SMTP; tracking is the outbox + `bolagio_message_deliveries` (accepted only) |
| Retry | lease and backoff in the app |
| Format | plain text only |
| Preheader | none |
| Attachments | none |

| Email | Trigger | Subject (DE) | Dynamic fields | CTA | State |
|---|---|---|---|---|---|
| Booking confirmation v3 | booking finalised | „Ihre Buchung {{reference}} bei {{brandName}} ist bestätigt“ | reference, unit, dates, guests, total, 5 contract-term fields (§312f BGB) | none | built, **defect F-10** (HTML = raw text) |
| Pre-arrival | T-3 days | „Ihre Anreise bei {{brandName}} – {{reference}}“ | unit, dates | none | built |
| Arrival day | check-in day | „Heute Anreise – {{unitName}} ({{reference}})“ | unit | none | built |
| Departure | check-out day −1 | „Ihre Abreise am {{checkOutDate}} – {{reference}}“ | date | none | built |
| Review request | after stay | „Wie war Ihr Aufenthalt bei {{brandName}}?“ | — | none | built, **suppressed** (consent) |
| Cancellation, refund, payment failed, hold expired | — | — | — | — | **missing** (R-05) |
| Privileges double opt-in | sign-up | — | token | verify | **missing**; the UI claims it was sent (E-05) |

### Website enquiries

| Email | Division | Trigger | Subject | Sender / Reply-To | Recipient | Template | Prov. | Track | State |
|---|---|---|---|---|---|---|---|---|---|
| Internal enquiry notification (7 kinds) | Residences | `/api/enquiry` | „{label} · {residence} · {dates} · {name} · {lang}“ (+ „[TEST]“ on staging) | info@ → info@ / Reply-To the guest | info@ | `n8n/website-enquiry/render.mjs:147-202` | Graph | Graph 202 | live; HTML only; shared staging/prod |
| Gallery enquiry notification | Galerie 26 | `/api/gallery/enquiry` | (not in repo) | info@ | info@ | **not versioned** | Graph | ? | live (Doc) |
| Guest acknowledgement | Residences, Galerie | — | — | — | — | — | — | — | **missing** (E-04) |

### Atelier

Shared by every row in this table:

| Field | Value |
|---|---|
| Template | `lib/atelier/email/templates.ts` |
| Sender | `ATELIER_EMAIL_FROM` (no default, fail-closed) |
| Reply-To | `ATELIER_EMAIL_REPLY_TO` |
| Provider | Resend, with an idempotency key per outbox row |
| Tracking | "sent" = accepted |
| Retry | 8 attempts, **no backoff** (A-09) |
| Layout | preheader present; 560 px; no logo |

| Email | Trigger | Subject (DE) | Recipient | Attachments | CTA | State |
|---|---|---|---|---|---|---|
| Order confirmation | `confirm_order_paid` → outbox | „Ihre Tickets · {title} · {day}“ | buyer | QR PNG per ticket (`cid:`) | none (no ticket page, no `.ics`) | built; **F-05** suppress-on-error |
| Reminder | T-24 h (cron) | „Morgen: {title} · Einlass {time}“ | buyer | — | — | built; no trigger (F-04) |
| Schedule change | operator edits the time | „Änderung: {title}“ | buyers | — | reply | built; doors-only change lost (A-19) |
| Edition cancelled | operator cancels | „Abgesagt: {title} · {day}“ | buyers | — | — | built; **promises a refund** (A-08) |
| Refund | Stripe `charge.refunded` | „Erstattung · {order}“ | buyer | — | — | built; full refunds only (A-10) |
| Waitlist joined | sign-up | „Sie stehen auf der Warteliste“ | guest | — | — | built; text part = subject only |
| Waitlist seats free | operator action | „Plätze frei: {title}“ | ≤200 guests | — | event link | built; fairness undefined (A-12) |
| Private enquiry receipt | enquiry stored | „Ihre Anfrage für einen privaten Atelier-Abend“ | guest | — | — | built; text part = subject only |
| Internal: enquiry | enquiry stored | „Atelier-Anfrage: {kind} · {n} Gäste · {name}“ | `ATELIER_NOTIFY_EMAIL` | — | — | built; silently suppressed if unset (A-16) |
| Internal: order needs review | `requires_review` | „Atelier: Bestellung prüfen · {order}“ | notify | — | — | built |
| Payment received, pending | — | — | — | — | — | **missing** (A-07) |
| Post-event thank-you | — | — | — | — | — | reserved kind, **not built** (A-23) |

**Technical review:**

- **Three different palettes**, none matching the site tokens:
  - Residences: text only;
  - enquiry: `#f3efe8 / #b08d63`;
  - Atelier: `#f6f3ee / #6f675d`.
- **No image logo anywhere.** The brand PNGs are white on transparent.
- **No dark-mode handling and no MSO conditionals.**
- **Thin text parts** on three Atelier emails.
- **The Atelier footer** says „Diese E-Mail betrifft Ihre Buchung“ on waitlist and enquiry emails, which are not bookings.

## 5.2 Unified email design system (deliverable 19)

The system is derived from the approved brand in `app/globals.css`. **No new identity.**

| Token | Hex | Email use |
|---|---|---|
| canvas | `#f9f8f6` (background) | outer background |
| card | `#fdfdfc` | content panel |
| ink | `#12161c` (foreground) | headings, body |
| muted | `#4e545f` | secondary text, labels |
| hairline | `#e1dcd6` (border) | 1 px rules, table dividers |
| champagne-light | `#f4ede2` | detail block background (order summary) |
| champagne-dark | `#8c6736` | small caps labels, links (contrast 5.0:1 on `#fdfdfc`, WCAG AA) |
| ink-dark band | `#0e1116` + on-dark `#f8f6f2` / on-dark-gold `#dfc89a` | header band and footer (the wordmark sits here, so the existing white PNG works) |
| Galerie 26 sub-brand | paper `#f1efea`, ink `#131416`, red-dot `#b0261c` | only on Galerie emails: a red-dot accent replaces champagne |

**Typography.** Web fonts are unreliable in mail (Outlook ignores them; Gmail strips `@font-face`).

| Role | Font stack | Size and treatment |
|---|---|---|
| Display | `'Playfair Display', Georgia, 'Times New Roman', serif` | 28/34 px on desktop, 24/30 px on mobile |
| Body | `Inter, 'Helvetica Neue', Helvetica, Arial, sans-serif` | 16/26 px |
| Labels | body stack | 12 px uppercase with 0.12 em tracking |

Playfair is loaded with a `<link>` from our own domain for Apple Mail only. Everything else falls back to Georgia, which is close in feel.

**Logo.** Two options:

- The white wordmark on the ink header band. It works today, with no new asset.
- A dark-ink PNG variant at 2× for light-only layouts. This one has to be produced from `assets/brand/bolagio-logo-source.jpg`.

The ink band is recommended for every email. It is also robust in dark mode, because the band stays dark.

**Structure** (one layout function for all divisions):

1. Hidden preheader (≤ 90 chars).
2. Ink band: wordmark plus the division line („Residences“ · „Atelier“ · „Galerie 26“).
3. Optional hero image: 600 × 300, alt text, never carries information.
4. Headline (display) and a personal greeting.
5. **Fact block**: what, when, where, how many, reference, amount. A champagne-light panel with label/value rows.
6. Primary action. At most one; a bordered ink button, 44 px high, never full-width colour slabs.
7. Supporting sections (arrival, included, good to know) as short paragraphs with small caps labels.
8. Help line: reply to this email / phone.
9. Footer (ink band): legal sender line, address, the reason for the email (correct per kind), privacy link.

**Compatibility rules** (enforced by a render test over every template):

- **Layout:** table layout, 600 px max, inline styles, and `role="presentation"`.
- **Outlook:** `<!--[if mso]>` wrappers for width and buttons (VML round-rect not needed; buttons are square-ish, `--radius-sm` 6 px).
- **Dark mode:**
  - `<meta name="color-scheme" content="light dark">` and `supported-color-schemes`;
  - the ink band is designed to survive inversion;
  - body text sits on `#fdfdfc`, not pure white, which reduces Gmail's forced inversion;
  - no text is baked into images.
- **Accessibility:**
  - `lang` attribute;
  - semantic `<h1>`;
  - contrast ≥ 4.5:1;
  - alt text on every image;
  - links underlined;
  - minimum 14 px.
- **Plain text:** a full, structured part with the same facts, never "subject only". The test fails if the text part has fewer facts than the fact block.
- **Language:** German by default, English when the guest's locale is `en`. Copy lives in typed `Localized` objects, as on the site.
- **Tracking:** none. No open pixels, no click rewriting. Resend's click and open tracking stay **off** (GDPR/TDDDG; not needed for transactional function).

**Tone.**
- Personal and calm.
- Sentences are short.
- Facts come before feelings.
- No emojis, no exclamation marks in subjects.
- No „luxuriös“ or self-praise.

## 5.3 Provider comparison (brief §9)

| | M365 / Graph (today: enquiries) | Resend (today: Atelier, built) | Stripe receipts | n8n SMTP (today: Residences, built) | Dedicated ESP (Postmark / SES) |
|---|---|---|---|---|---|
| Brand control | full HTML | full HTML | Stripe layout, logo and colour only | full HTML (broken today) | full HTML |
| Delivery reliability | good for person-to-person mail; **not designed for automated transactional volume**; tenant reputation shared with staff mail | good; dedicated transactional infrastructure | very good | depends on the unknown SMTP | very good (Postmark is the transactional specialist) |
| Sending reputation isolation | none: bulk issues hurt `info@` | per domain or subdomain | Stripe's | ? | per stream |
| SPF/DKIM/DMARC | aligned today (V-live) | needs DKIM + return-path on a subdomain | Stripe domain, or your domain after verification | ? | needs records |
| Attachments, inline QR | ✔ (Graph limits) | ✔ `cid` inline (used) | ✘ | ✔ | ✔ |
| Delivery webhooks (delivered, bounce, complaint, delay) | ✘ (message trace only, admin portal) | ✔ signed (Svix) | n/a | ✘ | ✔ |
| Suppression list | ✘ | ✔ automatic | n/a | ✘ | ✔ |
| Idempotency | ✘ | ✔ `Idempotency-Key` (24 h) | n/a | ✘ (E-16 duplicate on timeout) | Postmark ✘ / SES ✘ (app-side key) |
| GDPR | Microsoft DPA in the tenant ✔; EU data boundary | DPA ✔; EU region (`eu-west-1`) available; US company, SCCs | Stripe DPA | ? | Postmark US (SCCs); SES EU regions |
| Limits | Exchange Online ~10,000 recipients per day, 30 messages per minute per mailbox (Assumption; verify) | free 3,000 per month / 100 per day; paid from ~$20/month for 50k (list price; verify) | — | ? | Postmark from ~$15/month for 10k (verify) |
| Cost now | included | **$0** at launch volume | included | ? | $15+ |
| Maintenance | OAuth consent in n8n; basic-auth retirement risk | one API key per environment | none | two systems | one key |
| Developer experience | via n8n only | already integrated, tested (V-test) | — | weak | similar to Resend |

**Recommendation (D-3):**

- **Transactional email for every division goes through Resend, sent by the app**, on a dedicated subdomain.
  - It is already integrated and tested.
  - It has delivery webhooks, suppression and idempotency.
  - It costs nothing at launch volume.
  - The switch cost to Postmark or SES later is one transport file, because the abstraction already exists (`lib/atelier/email/transport.ts`).
- **M365 stays for human correspondence.** Every transactional email has `Reply-To: info@…`, so answers land in Outlook where staff already work.
- **Stripe receipts: off.**
  - Our confirmation carries the payment details.
  - Two "receipts" confuse guests.
  - Stripe receipts do not show the ticket.
- **n8n SMTP is retired as a guest transport.**

### Domains and DNS (owner action; DNS is not changed during the audit)

| Item | Plan |
|---|---|
| Sending subdomain | `mail.bolagio-residences.de`. It isolates transactional reputation from staff mail and leaves the root SPF (`-all`, Outlook) untouched. One subdomain for all divisions; the division appears in the display name („BoLaGio Atelier“, „BoLaGio Residences“, „Galerie 26 · BoLaGio“). Separate subdomains per division add DNS work without real reputation benefit at this volume |
| From | `BoLaGio Atelier <atelier@mail.bolagio-residences.de>` etc. (addresses to be confirmed by the owner; never invented in code, which is fail-closed as today) |
| Reply-To | `info@bolagio-residences.de` (M365) |
| DKIM | Resend's TXT record `resend._domainkey.mail` (value issued by Resend) |
| SPF / return-path | MX + TXT `v=spf1 include:amazonses.com ~all` on `send.mail…` (Resend's bounce domain; values issued by Resend) |
| DMARC | the root `p=quarantine; adkim=r; aspf=r` already covers subdomains (relaxed alignment: `mail.` aligns with the root). Keep it; consider `p=reject` after 4 weeks of clean reports. The `rua` currently goes to a GoDaddy address (`onsecureserver.net`); the owner should confirm someone reads it |
| Staging | separate Resend API key + a separate verified subdomain, or Resend's test mode; only authorised test inboxes (standing rule) |

### Delivery states and reconciliation

The app's `mail_deliveries` table holds one row per message. The Atelier extends its `email_outbox` the same way.

```
queued → processing → accepted (provider id stored) → delivered
                                      ├→ delivery_delayed (stays open; re-evaluated)
                                      ├→ bounced (hard: suppress address for this kind; P1 if transactional)
                                      ├→ complained (suppress all non-essential mail)
                                      └→ (no webhook within 48 h) → unconfirmed (P2)
queued → suppressed (on suppression list / nothing to send, with reason)
processing → failed_retryable → (backoff) … → dead (P1)
```

The plan:

1. **Send.**
   - `POST /emails` with `Idempotency-Key = delivery row id`.
   - Tags: `division`, `kind`, `env`.
   - Header `X-BoLaGio-Correlation`.
   - Store the Resend id → `accepted`.
2. **If the response is lost** (timeout after the provider accepted):
   - The row stays `processing` with a lease.
   - The retry sends the *same* idempotency key, so Resend returns the original id and no duplicate is sent.
   - Beyond 24 h, the key expires. Before re-sending, the app checks `GET /emails/{id}` by tag lookup or marks the row `unconfirmed` for an operator.
3. **Webhooks.**
   - `POST /api/webhooks/resend`, verified with the Svix signature on the raw body (SDK).
   - Stored in `mail_events` (id unique).
   - Applied monotonically: delivered never regresses to accepted.
   - The Atelier has its own endpoint and secret, keeping isolation.
4. **Reconciliation (cron, hourly).**
   - Rows `accepted` > 48 h without a webhook → `GET /emails/{id}`.
   - Still unknown → `unconfirmed` (P2).
5. **Control.**
   - Communications tab per division: state, last event, attempt.
   - Every order, booking and enquiry timeline shows its emails.
   - "Resend" creates a *new* delivery row (`resend_of`), never mutates the old one.

**A 200 from the provider is "accepted", never "delivered".**

## 5.4 Ticket delivery options (brief §8 A; D-6)

| Option | Usability | Reliability | Security | Cost | Complexity |
|---|---|---|---|---|---|
| Inline QR in email (`cid`) | instant, offline once opened; some clients block images until allowed | depends on image display; QR scale fixed | the code is in the mailbox (as with any ticket) | 0 | built |
| Secure ticket link → mobile ticket page | works everywhere; always current (shows cancelled or refunded live); brightness and size controllable; add-to-wallet later | needs connectivity at the door (the page can cache) | opaque 128-bit token per order; noindex; rate-limited; revocable; no personal data beyond first name | 0 | S–M |
| PDF attachment | familiar to print; heavy; poor on phones; spam-score cost; generation CPU on Workers | stale after changes | static | CPU / plan | M |
| Wallet passes (Apple/Google) | excellent | good | signed | Apple developer account ($99/year) | M–L |

**Recommendation:** inline QR **plus** the secure ticket page **plus** `.ics`.

- The email works even if the page is down.
- The page reflects the truth after a change or refund.
- The door scanner already verifies against the DB, so a refunded ticket shown from an old email is rejected at the door. This is correct behaviour.
- No PDF at launch. Wallet passes are a later option.

## 5.5 Atelier email journey A–J (brief §8)

Every email uses the §5.2 layout. Each email below lists its trigger, its rules and any gaps to close.

### A — Booking confirmation

**Trigger:** only from the outbox row written inside `confirm_order_paid`, after the payment was verified and the tickets were issued (already true; the A-01 fix adds the edition-status check).

**Content:**

- Greeting by first name.
- „Ihre Plätze sind gebucht.“
- Format and edition title.
- Date, doors, start and end.
- Galerie 26, Schulstraße 1, 95444 Bayreuth, with a directions link (OpenStreetMap or Apple/Google Maps universal link; no tracking).
- Guests count.
- Order reference.
- **Total paid with the VAT line** (rate after M-07).
- Per ticket: an inline QR and „Ticket 1 von 2“.
- „Ticket online öffnen“ (ticket page).
- „Zum Kalender hinzufügen“ (`.ics`).
- Included: materials, apron, welcome drink — **only what the owners confirm** per format.
- Good to know: arrive at doors time; clothing may get paint; 18+ for After Dark.
- Cancellation conditions: a short summary + link to the published ticket conditions.
- Receipt: „Diese E-Mail ist Ihre Zahlungsbestätigung. Eine Rechnung mit ausgewiesener MwSt. erhalten Sie auf Anfrage“ (or automatically, once A-06 is built).
- Help.

**Subject:** „Ihre Tickets · {Titel} · {Fr 13. März}“.

**Preheader:** „2 Plätze · Einlass 18:30 · Galerie 26, Bayreuth“.

### B — Payment received, confirmation pending (new)

**Trigger:** order enters `requires_review`, or is `paid` for more than 10 minutes without tickets (reconciliation).

**Copy:**

> „Ihre Zahlung ist bei uns eingegangen. Wir stellen Ihre Tickets gerade persönlich fertig und melden uns spätestens {bis morgen 12:00 / innerhalb von 24 Stunden}. Sie müssen nichts weiter tun. Ihr Geld ist sicher: Kommt keine Buchung zustande, erstatten wir den vollen Betrag.“

**Rules:**

- **No tickets and no "booked" wording.**
- The refund sentence appears only if the owner approves that commitment.

**Escalation:**
- P1 incident on the order.
- Operator action within the promised window: confirm the tickets after the issue is fixed, or refund.
- If neither happens before the deadline, the incident escalates to P0.

### C — Reminder (T-24 h)

**Subject:** „Morgen Abend im Atelier · Einlass 18:30“.

**Content:**

- One warm line.
- Time, address, directions.
- „Ihr Ticket“ button (ticket page) and the inline QR again.
- What is included.
- Dress hint.
- Contact.

Five short blocks; nothing else.

**Included:** paid and partially refunded orders with valid tickets (A-15).

### D — Private and corporate enquiry acknowledgement

**Trigger:** only after the enquiry row has been committed (already true in the Atelier; Residences and Galerie get the ledger first).

**Content:**

- Thanks by name.
- A summary of what they asked: type, group size, preferred date, budget if given.
- „Ihre Anfrage ist noch keine Reservierung.“
- Next steps: „Wir prüfen Termin und Möglichkeiten und schicken Ihnen ein persönliches Angebot“.
- Response time: **the owner's number (D-8)**.
- Direct phone and email.

**Separately:**

- The team notification (J).
- The enquiry record with owner and deadline (04 §4.6.2).

### E — Waitlist confirmation

„Sie stehen auf der Warteliste für {Titel}.“

> „Damit ist kein Platz reserviert. Wird etwas frei, schreiben wir Ihnen — Plätze gehen dann an die Ersten, die buchen.“

Includes an unsubscribe link (one click, token).

### F — Waitlist availability (policy D-7)

**When:** a seat becomes free on a published, on-sale edition.

**Who:** the next *k* × free-seats entries, in sign-up order. *k* = 3 by default; this is a setting.

**Copy:**

> „Es sind wieder {n} Plätze frei. Wer zuerst bucht, erhält sie.“

The CTA goes to the normal checkout, so capacity is enforced by the same SQL. **No promise, no hold.**

**Rules:**

- Entries are marked `notified_at` atomically.
- If seats remain after 2 hours, the next batch is notified.
- Never sent for cancelled or past editions.

**Later option:** a reserved 30-minute seat offer (needs a new hold kind; not at launch).

### G — Event change

**Subject:** „Änderung: {Titel} am {Datum}“.

**Content:**

- **What changed:** old → new, shown side by side (time, doors, artist or host if the owner wants it announced, venue room).
- What stays the same: tickets valid.
- Options:
  - „Passt Ihnen der neue Termin nicht? Antworten Sie auf diese E-Mail — wir erstatten Ihre Tickets.“ (if that is the owners' policy);
  - or the ticket-conditions link.

**Fix (A-19):** the deduplication key covers every guest-relevant field, not only the start time.

### H — Cancellation and refund sequence (six distinct states; **never claim completion early**)

| State | Sent when | Wording core |
|---|---|---|
| Cancellation requested (guest) | guest asks by email or form | „Wir haben Ihre Stornierungsanfrage erhalten und prüfen sie nach unseren Ticketbedingungen.“ |
| Cancellation accepted | operator decides | „Ihre Stornierung ist bestätigt. Ihre Tickets sind ungültig. Die Erstattung von {Betrag} veranlassen wir jetzt.“ (or „Eine Erstattung ist nach unseren Bedingungen nicht vorgesehen“) |
| Event cancelled by us | operator cancels the edition | „Der Abend am {Datum} findet leider nicht statt. Ihre Tickets sind damit ungültig. Wir erstatten Ihnen {Betrag}; Sie erhalten eine Bestätigung, sobald die Erstattung durchgeführt ist.“ (replaces today's promise, A-08) |
| Refund initiated / pending | Stripe refund `pending` | normally not sent separately (folded into the previous one). Sent if pending > 3 days: „Ihre Erstattung ist noch in Bearbeitung …“ |
| Refund completed | Stripe `refund.updated` `succeeded` (provider-confirmed) | „Wir haben {Betrag} auf Ihr Zahlungsmittel erstattet. Je nach Bank dauert die Gutschrift 5–10 Werktage.“ |
| Refund failed | Stripe `failed` | **to the team (P1)**. To the guest only after a decision: „Wir konnten die Erstattung nicht automatisch durchführen und melden uns persönlich.“ |

### I — Post-event thank-you

**Sent:** the next day at 10:00, only to attendees who checked in.

**Content:**

- Thanks.
- One sentence about the evening (format-generic, never invented specifics).
- An optional feedback link (a 2-question page in the app; no third-party survey tool).

**No marketing** in this email.

**Future events:** promoted only to people who opted in. The double opt-in must be built first (the same gap as E-05). The TDDDG and UWG §7 legal review is flagged.

### J — Internal notifications

**Shared rules:**

- From `BoLaGio Control <system@mail…>` to the team address.
- Every email carries **reference + division + one-line reason + a Control deep link**.
- Guest name: initials only; no email or phone in the body.
- The link requires a login.

| Notification | Priority | Channel |
|---|---|---|
| New paid order | P3 | digest (optional instant) |
| New private enquiry | P3 | instant email (response time matters) |
| New corporate enquiry | P3 | instant email; subject „Firmenanfrage“ |
| Failed payment fulfilment | P0/P1 | alert channel |
| Failed customer email (dead or bounced) | P1 | alert channel |
| Refund requiring attention | P1 | alert channel |
| Event approaching capacity (≥ 80 %) | P3 | digest |
| Sold out | P3 | digest + optional instant |
| Upcoming event readiness (T-7 days, missing items) | P2 | digest |
| Unresolved operational issue (age) | P2→P1 | digest, then alert |

## 5.6 Residences and Galerie guest emails (same system)

| Email | Status / change |
|---|---|
| Residences confirmation | Moves to the §5.2 layout. Keeps the 5 legal contract-term fields. Adds a Reply-To and an arrival section |
| Pre-arrival, arrival, departure | Restyled. Pre-arrival carries the check-in instructions once the owner provides them (R-05) |
| Residences: payment pending, hold expired, cancellation, refund states | Modelled on H |
| Enquiry acknowledgement (Residences, Galerie) | Modelled on D: „Ihre Anfrage ist eingegangen … noch keine Reservierung“ |
| Galerie acknowledgement | Uses the Galerie sub-brand. **Never states availability or price**: „Wir melden uns persönlich zu Verfügbarkeit und Erwerb.“ (E-15) |

## 5.7 Concepts delivered

| File | Email |
|---|---|
| [`email-concepts/atelier-confirmation.html`](email-concepts/atelier-confirmation.html) | A — confirmation (DE) |
| [`email-concepts/payment-received-pending.html`](email-concepts/payment-received-pending.html) | B — payment received, confirmation pending (DE) |
| [`email-concepts/enquiry-acknowledgement.html`](email-concepts/enquiry-acknowledgement.html) | D — private-event enquiry acknowledgement (DE) |

The screenshots (`*.png`) were rendered by Chromium at 600 px and 375 px.

These are static concepts. The production templates will be generated by the shared layout function and covered
by render tests. The QR in the concept is a grey placeholder square, not a scannable code.
