# Milan Marin — source material and editorial record

Everything Galerie 26 publishes about Milan Marin comes from the files in this
folder. They are kept outside `public/`: nothing here is served directly.

| File | What it is | Used for |
|---|---|---|
| `biography.de.txt` | German biography, Appendix A of the brief | `/gallery`, `/gallery/milan-marin` (DE) |
| `biography.en.source.txt` | English biography as supplied, Appendix B | the same pages (EN) — the one change is the closing "))." |
| `biography.hr.txt`, `biography.it.txt` | Croatian and Italian versions as supplied | reference only, not published |
| `career-register.source.txt` | The artist's lists: 38 solo exhibitions (S), 111 group exhibitions and awards, a selection (G), 14 curatorial projects (C) — Croatian and English | `lib/gallery/artists/milan-marin/register.ts` |
| `portrait-original.jpg` | The supplied portrait, 1733 × 2000, black and white, sRGB, no EXIF. SHA-256 `f7d47e8ce151832d89501e0ef82c181a0aa4b0d485a225973600b91eeae38423` | derivatives: `node scripts/gallery/portrait.mjs` |

## How the data flows

```
career-register.source.txt ──(checked by tests/gallery-artist.test.ts)──▶
lib/gallery/artists/milan-marin/register.ts   163 records, server only, with
                                              source ids and private flags
        │  publicRegister()  (lib/gallery/register.ts)
        ▼
162 public entries — no ids, no flags, no notes; S007 folded into S005
        ├──▶ /gallery/milan-marin/archiv   the full register, filterable
        └──▶ /gallery/milan-marin          12 rows chosen in story.ts, resolved
                                           server-side (page-data.ts)
```

The browser never receives a source id, a flag, `duplicateOf`, `alsoSourceRefs`
or `private` — `tests/gallery-artist.test.ts` serialises the page view-models
and asserts it.

## Editorial rules applied

- The biography is published verbatim. No quotes, no birthplace, no "thirty
  years", no rankings, prices, endorsements or `sameAs` links were added.
- Recognition wording is exact: "mehr als fünfzig internationale Preise und
  Auszeichnungen" / "more than fifty international accolades and distinctions".
- Piran 2003 (XXXVIII International Painting Extempore) is "First Prize".
- "Spuren eines Lebens" / "Traces of a Life" is Galerie 26's editorial title.
  It is never attributed to the artist.
- Original titles stay as supplied, in italics; a translation is shown in
  brackets beside them as a gloss, never in their place.
- German is translated from the Croatian, with the supplied English for
  comparison. The English keeps the supplied wording wherever it is unambiguous.

## Time-sensitive facts — check before every release

| Fact | Where | Recorded as of |
|---|---|---|
| President of the Croatian Society of Visual Artists of Istria (HDLUI) | `lib/gallery/content.ts` → `artist.role` (`asOf`) | 2026-12-25 |
| "Lebt und arbeitet in Umag" | `artist.livesAndWorks` | supplied 2026-12-25 |
| "Eröffnet am 12. Dezember 2026" | `GALLERY.opens`; evaluated when the page is rendered (at build time for static pages) — rebuild after a date change | — |

The role is written once, in `content.ts`, and repeated nowhere else. If the
presidency ends, change it there; the biography text itself (Appendix A/B)
also names it and would need the artist's revised text.

The English biography says "Croatian **Society** of Visual Artists of Istria";
some register rows say "Association". The pages follow the biography
("Society" / "Gesellschaft"). The archive legend expands HDLUI as
"Hrvatsko društvo likovnih umjetnika Istre".

## Open editorial questions, by source id

Each is also recorded in `private.flags` on the record. None is shown to visitors.

| ID | Question / decision |
|---|---|
| S005 / S007 | Two identical rows (1999, Umag, Galerie Marin). Published once. One exhibition or two? |
| S006 | Sweden 1999: town not supplied. HR "Alvesija", EN "Alvesia" — shown as "Alvesia". |
| S009 / G009 | Piran 2002 solo (Atelier Duka) is probably the exhibition awarded by the 2001 Piran extempore — not stated, so not linked. |
| G009 | Croatian only; English translated by Galerie 26. |
| S031 | EN "permanent setup" shown as "Permanent display". |
| S038 | Listed as solo, but the announcement names two artists — shown under "Weitere Ausstellungen / Other exhibitions". EN "Enteriors" glossed "Interiors". |
| G004 | "Križni h." expanded to "Križni hodnik" (German only). |
| G010 | English omits the country; Croatia added. |
| G011 | "Velika hotelska nagrada" — a hotel's grand prize or the prize of the Grand Hotel? Shown as a named prize, not counted as a main award. |
| G024 | "Le Mont Saint Michelle" (sic) omitted from the public line; the locality is Bacilly. |
| G027 | HR "Zajednica Talijana" (Italian Community) vs EN "Italian Union" — the supplied English is kept. |
| G030 / G035 | Grand Prix shortlists: "of five" / "of seven" in HR, phrased differently in EN — the size is omitted publicly. |
| G049 | Acquisitive Prize „Esel" Kurili: meaning unclear (sponsor? work title?) — shown as supplied. |
| G051 | Kastav 2012 First Painting Prize: occasion not supplied. |
| G055 | HR "Ex-tempore", EN "International Extempore". |
| G056 | HR abbreviations "kol., sel." read as in the supplied English. |
| G058 | EN "Buje (Istria)", HR "Buje (HR)" — shown with Croatia. |
| G062 | EN "the the" corrected. |
| G066 | "Kopar" in both sources — shown as Koper. |
| G089 / C003 | "Paralelni svijet": 2020 in the group list, 2021 in the curatorial list. |
| G090 / C004 | "Ja i moja osobnost": 2022 in the group list, 2021 in the curatorial list. |
| G093 / C007 | "Istarski umjetnici u Kranju": venue differs (Kranj art society vs Galerie Cene Avguštin). |
| C010 / C011 | HR omits the country; Croatia added. |

## Portrait treatment

- No crop through eyes, chin or hands; no mirroring, retouching, toning or
  sharpening. Derivatives are resized only (480 / 800 / 1280 / 1733 px wide,
  AVIF, WebP, JPEG), aspect ratio unchanged.
- Alt text describes what is visible, nothing more.
- No photographer credit is shown: none was supplied. Add it in
  `artist.portrait.credit` when known.

## Not verified

- Who took the portrait, and the year.
- Exact dates of any exhibition (the lists give years only).
- Whether every curatorial project in C was solely authored by the artist —
  the page says "nach seiner eigenen Liste / from his own list".
