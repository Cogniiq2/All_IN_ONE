# Galerie 26 — the gallery's digital exhibition

`/gallery` and `/gallery/werke/<slug>`. A route group of its own
(`app/(gallery)/gallery/`), isolated from the accommodation website: its own
layout, stylesheet (`gallery.css`, every rule under `.g26`) and fonts. No
accommodation file was changed to build it; the accommodation pages load none
of its CSS or fonts. Not linked from the website, not in the sitemap, and
`noindex` until `GALLERY.indexable` is set (owners' launch decision).

## Creative thesis — the wall label

Directions considered: *A — the architectural gallery* (limestone, precise
geometry, natural light), *B — the collector's journal* (editorial
typography, asymmetry), *C — the silent exhibition* (restraint, monumental
type, choreographed transitions). Chosen: **A, with C's restraint** — B's
asymmetry survives only in the collection's hanging rhythm.

Everything is set the way a gallery labels a work on its wall: the title in
italic, the facts in a precise grotesk, the number in condensed figures, on a
limestone ground divided by the hairlines of a floor plan (three bays). The
art carries the colour; the interface carries none, except the red dot that
galleries use for "sold".

| | |
|---|---|
| Serif | **Newsreader** (OFL), optical sizes 6–72 — display, titles (italic), reading text |
| Grotesk | **Archivo** (OFL), width axis — labels, facts, the condensed "26" and catalogue numbers |
| Ground / ink | `#f1efea` limestone · `#e7e4dd` wall · `#131416` ink · `#55585d` graphite (6.6:1) |
| Signature | the facade inscription *Galerie 26* across the three bays; the passe-partout hairline on hover; the viewing room |

## Motion system (`gallery.css`, `--g-*`)

| Token | Value | Use |
|---|---|---|
| `--g-t-instant` | 90 ms | press, focus |
| `--g-t-hover` | 200 ms | colour, arrows, underline |
| `--g-t-component` | 320 ms | panels, fields, header rule |
| `--g-t-page` | 440 ms | viewer open/close (FLIP 520/420 ms) |
| `--g-t-reveal` | 680 ms | editorial reveals, stagger 70 ms |
| `--g-t-signature` | 900 ms | the opening, image masks |
| `--g-ease-out` | cubic-bezier(.16,1,.3,1) | arrivals |
| `--g-ease-in-out` | cubic-bezier(.65,0,.35,1) | continuous moves |
| `--g-ease-press` | cubic-bezier(.2,0,0,1) | touch feedback |

The opening plays once per browser session, on `/gallery` only, never blocks
content (finished < 1 s) and never replays on return. Reveals hide nothing
unless JS runs. `prefers-reduced-motion` removes all movement.

## Adding content

All content is in `lib/gallery/content.ts` (types: `lib/gallery/types.ts`).
Photographs go under `public/images/gallery/`. Per work: `slug` (printed in
the QR code — keep it stable), `number`, `title`, `image` with its exact pixel
size, and whatever is verified (year, technique, materials, style, dimensions,
availability, price, texts). Absent fields are simply not shown. The homepage
switches from its pre-exhibition state to the exhibition as soon as one work
exists, and `/gallery/werke/<slug>` exists from the next build.

Private layout fixtures (generated abstract images, visibly labelled
"Testdaten"): `APP_ENV=local GALLERY_FIXTURES=true npm run dev` — never on a
deployed environment.

## Open points (NEEDS CONFIRMATION)

- **Price note (PAngV):** prices are shown only once `GALLERY.priceNote` is
  set — the VAT treatment of the sales (e.g. 7 % or 19 %, or the margin scheme)
  is a tax decision. Until then every work reads "Preis auf Anfrage".
- **Enquiries** go to the existing enquiry endpoint (`ENQUIRY_ENDPOINT`) as
  `type: gallery-artwork-enquiry` / `gallery-enquiry`; the n8n workflow behind
  it must route these, and the privacy notice should name gallery enquiries.
- Official Galerie 26 logo (the header currently sets the name in type),
  exhibition title and dates, the gallery's address and opening hours, the
  artist's biography and portrait, the works.
