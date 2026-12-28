/**
 * ══════════════════════════════════════════════════════════════════════════
 * BoLaGio — the real inventory.
 *
 * Accommodation units (Apartment[]):
 *   • two apartments in the Schulstraße (lettable)
 *   • three apartments in the Opernstraße (renovation in progress, NOT bookable)
 *
 * Commercial units (CommercialUnit[]):
 *   • the ground-floor storefront unit in the Schulstraße
 *   • a ground-floor storefront unit in the Opernstraße (in preparation)
 *
 * The previous site listed five invented apartments with identical sizes,
 * guest counts and amenity lists. That inventory has been deleted.
 *
 * ── TWO COMMERCIAL MODES, NEVER MIXED ─────────────────────────────────────
 * BoLaGio runs two different businesses out of the same buildings:
 *
 *   'short-term'             nightly / short accommodation. Discovery, dates,
 *                            and later a real booking. Guests, not tenants.
 *   'long-term-residential'  a conventional residential tenancy under an
 *                            individual rental agreement (Mietvertrag).
 *   'long-term-commercial'   a conventional commercial tenancy.
 *
 * `rentalModes` states which of these a unit supports. Nothing in the UI may
 * infer a mode from a slug, a street or a description — read this field.
 * A unit without 'short-term' can never enter the booking or availability
 * flow, and no long-term mode is ever directly bookable on the website.
 *
 * ── HOW UNKNOWN DATA IS HANDLED ───────────────────────────────────────────
 * Every field that has not been verified by the owners is OPTIONAL and left
 * `undefined`. The UI omits the corresponding section entirely rather than
 * rendering a placeholder or inventing a value. Search this file for
 * `NEEDS CONFIRMATION` to find everything still outstanding.
 *
 * Do not add a fact here unless the owners have confirmed it.
 * ══════════════════════════════════════════════════════════════════════════
 */

import { tempGalleries, type TempImage } from '@/lib/content/media';
import type { BedroomPackage } from '@/lib/booking/types';

export type Locale = 'de' | 'en';
export type Localized = { de: string; en: string };

export type UnitStatus =
  /** Lettable now — enquiry CTAs shown. */
  | 'available'
  /** Renovation in progress — no booking or payment CTA anywhere. */
  | 'in-preparation';

/** Kept as the historical name for the accommodation-side status. */
export type ApartmentStatus = UnitStatus;

/**
 * The commercial mode a unit is offered in. A unit may support more than one —
 * the two Schulstraße apartments are primarily short-term accommodation and
 * may *additionally* be discussed for a conventional tenancy.
 *
 * These are not steps of one funnel. Each mode has its own journey, its own
 * CTA and its own enquiry.
 */
export type RentalMode =
  /** Nightly / short accommodation. The only mode that may ever be bookable. */
  | 'short-term'
  /** Conventional residential tenancy (Wohnraummietvertrag). Enquiry only. */
  | 'long-term-residential'
  /** Conventional commercial tenancy (Gewerbemietvertrag). Enquiry only. */
  | 'long-term-commercial';

export const LONG_TERM_MODES = [
  'long-term-residential',
  'long-term-commercial',
] as const satisfies readonly RentalMode[];

export type LongTermMode = (typeof LONG_TERM_MODES)[number];

export interface Bedroom {
  label: Localized;
  beds: Localized;
}

export interface AmenityGroup {
  title: Localized;
  items: Localized[];
}

/** Fields every lettable unit carries, whatever mode it is offered in. */
export interface BaseUnit {
  slug: string;
  /** Provisional working name. NEEDS CONFIRMATION — final names to follow. */
  name: Localized;
  status: UnitStatus;
  /**
   * Which commercial modes this unit is offered in. Drives every routing
   * decision in the UI — never branch on `slug`.
   */
  rentalModes: RentalMode[];
  /** Street only. House numbers are shared after booking, not published. */
  street: string;
  /** One honest sentence of positioning — no superlatives, no invented facts. */
  positioning: Localized;
  /** Two to three sentences. Must not assert unverified specifics. */
  intro: Localized;
  /**
   * Approximate floor area in m². ALWAYS rendered with a "ca." / "approx."
   * qualifier via `formatArea()` — the owners gave a round working figure, not
   * a surveyed measurement, and a bare number in a property context reads as
   * one. NEEDS CONFIRMATION: the measured Wohn-/Nutzfläche per unit.
   */
  sizeSqm?: number;
  /** NEEDS CONFIRMATION — floor, and whether there is a lift. */
  floor?: Localized;
  /** Expected availability, for units in preparation. */
  expectedAvailability?: Localized;
  /**
   * Two or three paragraphs for the large detail modal. Positioning and intro
   * carry the card; this carries the detail view. Must stay free of unverified
   * specifics.
   */
  detail?: Localized[];
  /**
   * What the unit could suit under a LONG-TERM agreement, worded as an opening
   * for conversation rather than a permitted-use statement. Zoning, change-of-use
   * and any Nutzungsänderung are not established in this repository, so nothing
   * here may read as a guarantee that a given use is allowed.
   */
  longTermUse?: Localized[];
}

export interface Apartment extends BaseUnit {
  /** Discriminant, so a commercial unit can never be handed to guest UI. */
  kind?: 'apartment';

  // ── Everything below is UNCONFIRMED and therefore optional ──────────────
  // The detail template renders each block only when its data exists.

  /** NEEDS CONFIRMATION — number of rooms. */
  rooms?: number;
  /** NEEDS CONFIRMATION — maximum occupancy. */
  maxGuests?: number;
  /** NEEDS CONFIRMATION — number of bathrooms. */
  bathrooms?: number;
  /** NEEDS CONFIRMATION — room-by-room sleeping layout. */
  bedrooms?: Bedroom[];
  /** NEEDS CONFIRMATION — verified amenities only, grouped. */
  amenityGroups?: AmenityGroup[];
  /** NEEDS CONFIRMATION — path to a floor-plan drawing. */
  floorPlan?: string;
  /** NEEDS CONFIRMATION — who this apartment genuinely suits. */
  goodFit?: Localized[];
  /** NEEDS CONFIRMATION — honest limitations. Publishing these builds trust. */
  notSuitable?: Localized[];
  /** NEEDS CONFIRMATION — nightly rate by season. No price is shown until set. */
  priceFromEur?: number;
  /**
   * NEEDS CONFIRMATION — REQUIRED alongside `priceFromEur`, or no price is
   * shown. States what the "ab" price includes and every mandatory charge
   * that comes on top, e.g. "pro Nacht inkl. MwSt., zzgl. einmaliger
   * Endreinigung 60 €". § 3 PAngV requires the price a consumer actually
   * pays; a nightly "ab" figure without the mandatory one-off fees next to it
   * understates it. The "ab" figure itself must be a price that is genuinely
   * bookable.
   */
  priceFromNote?: Localized;
  /** NEEDS CONFIRMATION — minimum stay in nights. */
  minNights?: number;
  /**
   * The bedroom setups a guest may choose between for a short stay, in the
   * order they are offered. Absent means the residence offers no choice, and
   * the booking dialog shows none. Never a price: what each setup costs comes
   * from Beds24 (see lib/integrations/beds24/bedroom-pricing.ts).
   */
  bedroomPackages?: BedroomPackage[];
}

/**
 * A commercial / storefront unit. Deliberately a separate type from
 * `Apartment`: it has no guest count, no nightly rate and no gallery, it is
 * never routed under /apartments, and the accommodation components cannot
 * accept one by mistake.
 */
export interface CommercialUnit extends BaseUnit {
  kind: 'commercial';
  /** Verified, visible characteristics only — no invented specifications. */
  features?: Localized[];
  // NEEDS CONFIRMATION — Kaltmiete, Nebenkosten, Kaution, Grundriss, frühester
  // Mietbeginn. Deliberately absent from this type: none of it is verified, and
  // an optional field invites someone to fill it with a guess.
}

export type RentalUnit = Apartment | CommercialUnit;

export const apartments: Apartment[] = [
  {
    slug: 'schulstrasse-i',
    // Name and identity confirmed by the owners, 2026-10-13: the penthouse
    // with the roof terrace (Beds24 354659 / 731147).
    name: {
      de: 'Design - Apartment I · Premium Penthouse mit Dachterrasse',
      en: 'Design - Apartment I · Premium Penthouse mit Dachterrasse',
    },
    status: 'available',
    // Primarily short-term accommodation. The owners may additionally discuss a
    // conventional residential tenancy for this flat — that is a separate
    // conversation on /mieten, never a booking.
    rentalModes: ['short-term', 'long-term-residential'],
    street: 'Schulstraße',
    positioning: {
      de: 'Penthouse mit Dachterrasse in der Bayreuther Innenstadt — im selben Haus wie Apartment II.',
      en: 'Penthouse with a roof terrace in central Bayreuth — in the same building as Apartment II.',
    },
    intro: {
      de: 'Das Penthouse unserer beiden Apartments in der Schulstraße, mit Dachterrasse, mitten in der Bayreuther Innenstadt. Es gehört unserer Familie, wird von uns selbst betreut und für jeden Aufenthalt persönlich vorbereitet. Grundriss, Ausstattung und Preise stimmen wir direkt mit Ihnen ab.',
      en: 'The penthouse of our two apartments on Schulstraße, with a roof terrace, in the centre of Bayreuth. It belongs to our family, we look after it ourselves, and we prepare it personally for every stay. Layout, furnishings and rates are agreed with you directly.',
    },
    // Working figure given by the owners for every unit in both buildings.
    // Rendered only through formatArea() as "ca. 120 m²".
    // NEEDS CONFIRMATION: the measured Wohnfläche for this specific flat.
    sizeSqm: 120,
    // Confirmed by the owners for the booking model (Phase 1, 2026-10-12):
    // one bedroom for up to two guests, or the full two-bedroom setup.
    bedroomPackages: ['one_bedroom', 'two_bedroom'],
    detail: [
      {
        de: 'Das Penthouse liegt in der Schulstraße, mitten in der Bayreuther Innenstadt, und hat eine Dachterrasse. Es gehört unserer Familie, wird von uns selbst betreut und vor jedem Aufenthalt persönlich vorbereitet — kein Schlüsselkasten, keine Verwaltung dazwischen.',
        en: 'The penthouse is on Schulstraße, in the middle of central Bayreuth, and has a roof terrace. It belongs to our family, we look after it ourselves, and we prepare it personally before every stay — no key box, no management company in between.',
      },
      {
        de: 'Wer mit mehreren Personen anreist, kann beide Wohnungen im selben Haus zusammen anfragen. Für Familien und Festspielgruppen ist das häufig die bessere Lösung als zwei Hotelzimmer.',
        en: 'If you are travelling as a larger group, both apartments in the same building can be requested together. For families and festival parties that is often better than two hotel rooms.',
      },
      {
        de: 'Grundriss, Ausstattung und Preis stimmen wir direkt mit Ihnen ab — abhängig davon, wann Sie kommen, wie lange Sie bleiben und mit wie vielen Personen Sie anreisen.',
        en: 'Layout, furnishings and price are agreed with you directly — depending on when you come, how long you stay and how many of you there are.',
      },
    ],
    longTermUse: [
      {
        de: 'Längere Aufenthalte für Projekte, Entsendungen oder Übergangszeiten',
        en: 'Longer stays for projects, secondments or transitional periods',
      },
      {
        de: 'Dauerhafte Anmietung durch Privatpersonen oder Unternehmen — im Einzelfall',
        en: 'A permanent tenancy for a private individual or a company — case by case',
      },
    ],
    // NEEDS CONFIRMATION: rooms, maxGuests, bathrooms, floor, bedrooms,
    // amenityGroups, floorPlan, goodFit, notSuitable, priceFromEur, minNights.
  },
  {
    slug: 'schulstrasse-ii',
    // Name and identity confirmed by the owners, 2026-10-13: the apartment
    // with the terrace, below the penthouse (Beds24 354658 / 731146).
    name: {
      de: 'Design - Apartment II · Premium Wohnung mit Terrasse',
      en: 'Design - Apartment II · Premium Wohnung mit Terrasse',
    },
    status: 'available',
    rentalModes: ['short-term', 'long-term-residential'],
    street: 'Schulstraße',
    positioning: {
      de: 'Wohnung mit Terrasse in der Bayreuther Innenstadt — im selben Haus wie Apartment I.',
      en: 'Apartment with a terrace in central Bayreuth — in the same building as Apartment I.',
    },
    intro: {
      de: 'Das zweite unserer beiden Apartments in der Schulstraße, mit Terrasse. Wer mit mehreren Personen anreist, kann beide Wohnungen im selben Haus zusammen anfragen — für Familien und Festspielgruppen ist das oft die bessere Lösung als zwei Hotelzimmer.',
      en: 'The second of our two apartments on Schulstraße, with a terrace. If you are travelling as a larger group, both apartments in the same building can be enquired about together — for families and festival parties that is often better than two hotel rooms.',
    },
    sizeSqm: 120,
    // As Apartment I (Phase 1 booking model, 2026-10-12).
    bedroomPackages: ['one_bedroom', 'two_bedroom'],
    detail: [
      {
        de: 'Das zweite unserer beiden Apartments in der Schulstraße, mit eigener Terrasse, im selben Haus wie das Penthouse und ebenso von uns selbst betreut.',
        en: 'The second of our two apartments on Schulstraße, with its own terrace, in the same building as the penthouse and looked after by us in the same way.',
      },
      {
        de: 'Beide Wohnungen lassen sich zusammen anfragen. Gerade während der Festspiele reist selten jemand allein an — zwei Wohnungen in einem Haus halten eine Gruppe zusammen, ohne dass alle im selben Raum schlafen.',
        en: 'Both apartments can be requested together. During the festival in particular, few people travel alone — two apartments in one building keep a group together without everyone sleeping in the same room.',
      },
      {
        de: 'Ausstattung und Preis besprechen wir persönlich mit Ihnen, sobald wir Ihren Zeitraum kennen.',
        en: 'Furnishings and price are discussed with you personally once we know your dates.',
      },
    ],
    longTermUse: [
      {
        de: 'Längere Aufenthalte für Projekte, Entsendungen oder Übergangszeiten',
        en: 'Longer stays for projects, secondments or transitional periods',
      },
      {
        de: 'Dauerhafte Anmietung durch Privatpersonen oder Unternehmen — im Einzelfall',
        en: 'A permanent tenancy for a private individual or a company — case by case',
      },
    ],
    // NEEDS CONFIRMATION: same field list as Apartment I.
  },
  /*
   * ── Opernstraße I–III ───────────────────────────────────────────────────
   * Three apartments in the Opernstraße, all still in renovation. They are
   * numbered like the Schulstraße flats so the inventory reads consistently;
   * the first was previously carried without a numeral and its old slug
   * redirects to the numbered one (see next.config.js).
   *
   * All three share `status: 'in-preparation'`, which is what actually keeps
   * them out of `bookableApartments()`, out of the sitemap and out of every
   * payment path. Nothing about them is written as a promise of a date.
   *
   * NEEDS CONFIRMATION for all three: whether they sit in one building or
   * several, the floor of each, room counts, sleeping layout, amenities and
   * the expected completion date. None of that is asserted below.
   */
  {
    slug: 'opernstrasse-i',
    name: {
      de: 'Apartment Opernstraße I',
      en: 'Apartment Opernstraße I',
    },
    status: 'in-preparation',
    // Both modes are *intended*. `status` keeps the unit out of every active
    // list until the renovation is finished, so nothing here markets it.
    rentalModes: ['short-term', 'long-term-residential'],
    street: 'Opernstraße',
    positioning: {
      de: 'In Vorbereitung — Renovierung läuft.',
      en: 'In preparation — renovation under way.',
    },
    intro: {
      de: 'Das erste unserer Apartments in der Opernstraße wird derzeit renoviert. Es ist noch nicht buchbar. Wenn Sie möchten, melden wir uns, sobald ein Termin für die Eröffnung feststeht.',
      en: 'The first of our apartments on Opernstraße is currently being renovated. It is not yet bookable. If you would like, we will get in touch as soon as an opening date is set.',
    },
    sizeSqm: 120,
    detail: [
      {
        de: 'Dieses Apartment liegt in der Opernstraße. Es wird derzeit renoviert und ist noch nicht vermietbar — weder tageweise noch dauerhaft.',
        en: 'This apartment is on Opernstraße. It is currently being renovated and is not yet lettable — neither by the day nor on a contract.',
      },
      {
        de: 'Wir zeigen es hier, weil es zu BoLaGio gehört und weil Gäste wissen sollen, was kommt. Was Sie sehen, sind Referenzbilder; Aufnahmen der fertigen Räume folgen, sobald es sie gibt.',
        en: 'We show it here because it belongs to BoLaGio and because guests should know what is coming. The images you see are reference images; photographs of the finished rooms will follow once they exist.',
      },
      {
        de: 'Sagen Sie uns Bescheid, wenn wir uns melden sollen, sobald ein Eröffnungstermin feststeht.',
        en: 'Let us know if you would like us to be in touch as soon as an opening date is set.',
      },
    ],
    longTermUse: [
      {
        de: 'Nach Abschluss der Renovierung grundsätzlich auch für eine dauerhafte Vermietung denkbar',
        en: 'Once the renovation is finished, a permanent tenancy is conceivable in principle',
      },
    ],
    // NEEDS CONFIRMATION: expected completion date. Left undefined so the UI
    // says "in preparation" rather than promising a month that may slip.
  },
  {
    slug: 'opernstrasse-ii',
    name: {
      de: 'Apartment Opernstraße II',
      en: 'Apartment Opernstraße II',
    },
    status: 'in-preparation',
    rentalModes: ['short-term', 'long-term-residential'],
    street: 'Opernstraße',
    positioning: {
      de: 'In Vorbereitung — Renovierung läuft.',
      en: 'In preparation — renovation under way.',
    },
    intro: {
      de: 'Das zweite unserer Apartments in der Opernstraße. Es wird gerade hergerichtet und ist noch nicht buchbar. Zuschnitt, Ausstattung und Preis nennen wir erst, wenn sie feststehen.',
      en: 'The second of our apartments on Opernstraße. It is currently being prepared and is not yet bookable. Layout, furnishings and price are named only once they are settled.',
    },
    // The owners' working figure for units in both buildings, shown only
    // through formatArea() as "ca. 120 m²".
    // NEEDS CONFIRMATION: the measured Wohnfläche for this specific flat.
    sizeSqm: 120,
    detail: [
      {
        de: 'Das zweite unserer Apartments in der Opernstraße. Es wird derzeit hergerichtet und ist noch nicht vermietbar — weder tageweise noch dauerhaft.',
        en: 'The second of our apartments on Opernstraße. It is currently being prepared and is not yet lettable — neither by the day nor on a contract.',
      },
      {
        de: 'Wir führen es hier bereits mit auf, damit Gäste sehen, was in der Opernstraße entsteht. Die gezeigten Aufnahmen sind Referenzbilder; Fotos der fertigen Räume folgen, sobald es sie gibt.',
        en: 'We list it here already so guests can see what is taking shape on Opernstraße. The images shown are reference images; photographs of the finished rooms will follow once they exist.',
      },
      {
        de: 'Wenn Sie möchten, melden wir uns, sobald ein Termin für die Eröffnung feststeht — und besprechen dann alles Konkrete persönlich mit Ihnen.',
        en: 'If you would like, we will be in touch as soon as an opening date is set — and then go through everything specific with you personally.',
      },
    ],
    longTermUse: [
      {
        de: 'Nach Abschluss der Renovierung grundsätzlich auch für eine dauerhafte Vermietung denkbar',
        en: 'Once the renovation is finished, a permanent tenancy is conceivable in principle',
      },
    ],
    // NEEDS CONFIRMATION: rooms, maxGuests, bathrooms, floor, bedrooms,
    // amenityGroups, floorPlan, goodFit, notSuitable, priceFromEur, minNights,
    // and the expected completion date.
  },
  {
    slug: 'opernstrasse-iii',
    name: {
      de: 'Apartment Opernstraße III',
      en: 'Apartment Opernstraße III',
    },
    status: 'in-preparation',
    rentalModes: ['short-term', 'long-term-residential'],
    street: 'Opernstraße',
    positioning: {
      de: 'In Vorbereitung — Renovierung läuft.',
      en: 'In preparation — renovation under way.',
    },
    intro: {
      de: 'Das dritte unserer Apartments in der Opernstraße. Auch diese Wohnung wird gerade hergerichtet und ist noch nicht buchbar. Sobald sie fertig ist, sagen wir Ihnen gern Bescheid.',
      en: 'The third of our apartments on Opernstraße. This one is being prepared as well and is not yet bookable. Once it is finished we are happy to let you know.',
    },
    sizeSqm: 120,
    detail: [
      {
        de: 'Das dritte unserer Apartments in der Opernstraße. Es wird derzeit hergerichtet und ist noch nicht vermietbar — weder tageweise noch dauerhaft.',
        en: 'The third of our apartments on Opernstraße. It is currently being prepared and is not yet lettable — neither by the day nor on a contract.',
      },
      {
        de: 'Wie bei den anderen Wohnungen in der Opernstraße gilt: Wir nennen erst dann Zuschnitt, Ausstattung und Preis, wenn wir sie sicher sagen können. Die gezeigten Aufnahmen sind Referenzbilder.',
        en: 'As with the other apartments on Opernstraße: we name layout, furnishings and price only once we can say them with certainty. The images shown are reference images.',
      },
      {
        de: 'Sagen Sie uns Bescheid, wenn wir uns melden sollen, sobald ein Eröffnungstermin feststeht.',
        en: 'Let us know if you would like us to be in touch as soon as an opening date is set.',
      },
    ],
    longTermUse: [
      {
        de: 'Nach Abschluss der Renovierung grundsätzlich auch für eine dauerhafte Vermietung denkbar',
        en: 'Once the renovation is finished, a permanent tenancy is conceivable in principle',
      },
    ],
    // NEEDS CONFIRMATION: same field list as Opernstraße II.
  },
];

/**
 * Commercial / storefront units.
 *
 * These are let under a conventional commercial rental agreement and are NOT
 * accommodation. They are deliberately kept out of `apartments`, so they are
 * never routed under /apartments/[slug], never appear in the availability or
 * booking flow, and never reach a component that would offer nights.
 */
export const commercialUnits: CommercialUnit[] = [
  {
    slug: 'schulstrasse-gewerbeflaeche',
    kind: 'commercial',
    name: {
      de: 'Gewerbefläche Schulstraße',
      en: 'Commercial unit Schulstraße',
    },
    status: 'available',
    rentalModes: ['long-term-commercial'],
    street: 'Schulstraße',
    // Confirmed by the owners: ground floor of the Schulstraße building,
    // roughly 120 m², with shop windows onto the street.
    sizeSqm: 120,
    floor: { de: 'Erdgeschoss', en: 'Ground floor' },
    positioning: {
      de: 'Erdgeschoss mit Schaufenstern — nur zur Miete, nicht als Unterkunft.',
      en: 'Ground floor with display windows — to let only, not accommodation.',
    },
    intro: {
      de: 'Im Erdgeschoss unseres Hauses in der Schulstraße steht eine Gewerbefläche von rund 120 m² mit Schaufenstern zur Straße zur Verfügung. Sie wird ausschließlich über einen regulären Mietvertrag vermietet — Grundriss, Nutzung und Konditionen besprechen wir persönlich.',
      en: 'On the ground floor of our Schulstraße building there is a commercial unit of roughly 120 m² with display windows onto the street. It is let exclusively under a conventional rental agreement — layout, intended use and terms are discussed personally.',
    },
    features: [
      { de: 'Rund 120 m² Fläche', en: 'Approximately 120 m² of floor space' },
      { de: 'Schaufenster zur Straße', en: 'Display windows onto the street' },
      { de: 'Erdgeschoss, ebenerdiger Zugang', en: 'Ground floor, street-level entrance' },
    ],
    detail: [
      {
        de: 'Im Erdgeschoss unseres Hauses in der Schulstraße liegt eine Fläche von rund 120 m² mit Schaufenstern zur Straße. Sie wird ausschließlich über einen regulären Mietvertrag vermietet und steht nicht als Unterkunft zur Verfügung.',
        en: 'On the ground floor of our Schulstraße building there is a unit of roughly 120 m² with display windows onto the street. It is let exclusively under a conventional rental agreement and is not available as accommodation.',
      },
      {
        de: 'Die Lage in der Innenstadt bringt Laufkundschaft mit sich, besonders in der Festspielzeit. Was sich in der Fläche umsetzen lässt, hängt von Ihrem Vorhaben ab — und davon, was baurechtlich zulässig ist.',
        en: 'The city-centre location brings passing trade, particularly during the festival season. What can be done with the space depends on your plans — and on what is permissible under building regulations.',
      },
      {
        de: 'Grundriss, Zustand, Konditionen und der früheste mögliche Mietbeginn gehören in ein persönliches Gespräch. Wir nennen sie, sobald wir wissen, worum es geht.',
        en: 'Layout, condition, terms and the earliest possible start belong in a personal conversation. We name them once we know what is being asked.',
      },
    ],
    longTermUse: [
      // Deliberately phrased as directions for a conversation, NOT as permitted
      // uses. Zoning, any required Nutzungsänderung and the unit's previous use
      // are not established anywhere in this repository.
      {
        de: 'Ladenfläche oder Showroom mit Schaufensterlage',
        en: 'Retail or showroom space with a shopfront position',
      },
      {
        de: 'Büro-, Praxis- oder Studionutzung',
        en: 'Office, practice or studio use',
      },
      {
        de: 'Andere Nutzungen nach Absprache — welche Nutzungsart zulässig ist, klären wir vor Vertragsabschluss gemeinsam.',
        en: 'Other uses by arrangement — which type of use is permissible is something we establish together before any contract.',
      },
    ],
    // NEEDS CONFIRMATION: Kaltmiete, Nebenkosten, Kaution, exakte Fläche,
    // Grundriss, Vornutzung, baurechtlich zulässige Nutzungsarten, frühester
    // Mietbeginn, Stellplätze, Barrierefreiheit, Energieausweis (§ 87 GEG: die
    // Kennwerte sind in einer Immobilienanzeige pflichtig, sobald einer
    // vorliegt). Die Nutzungsvorschläge oben sind bewusst als Gesprächsangebot
    // formuliert und NICHT als Zusage einer zulässigen Nutzung.
  },
  {
    slug: 'opernstrasse-gewerbeflaeche',
    kind: 'commercial',
    name: {
      de: 'Gewerbefläche Opernstraße',
      en: 'Commercial unit Opernstraße',
    },
    status: 'in-preparation',
    rentalModes: ['long-term-commercial'],
    street: 'Opernstraße',
    positioning: {
      de: 'In Vorbereitung — noch nicht zu vermieten.',
      en: 'In preparation — not yet available to let.',
    },
    intro: {
      de: 'Im Erdgeschoss unseres Hauses in der Opernstraße ist eine weitere Gewerbefläche vorgesehen. Das Gebäude wird derzeit hergerichtet; die Fläche steht noch nicht zur Vermietung. Wenn Sie möchten, melden wir uns, sobald sie verfügbar ist.',
      en: 'A further commercial unit is planned for the ground floor of our Opernstraße building. The building is currently being prepared and the unit is not yet available to let. If you would like, we will be in touch once it is.',
    },
    sizeSqm: 120,
    detail: [
      {
        de: 'Im Erdgeschoss unseres Hauses in der Opernstraße ist eine weitere Gewerbefläche vorgesehen, ebenfalls mit Blick zur Straße. Das Gebäude wird gerade hergerichtet.',
        en: 'A further commercial unit is planned for the ground floor of our Opernstraße building, likewise facing the street. The building is currently being prepared.',
      },
      {
        de: 'Die Fläche steht noch nicht zur Vermietung, und wir nennen dafür bewusst noch keine Konditionen. Wenn Sie möchten, melden wir uns, sobald sie tatsächlich verfügbar ist.',
        en: 'The unit is not yet available to let, and we deliberately quote no terms for it yet. If you would like, we will be in touch as soon as it genuinely becomes available.',
      },
    ],
    longTermUse: [
      {
        de: 'Nach Fertigstellung als Gewerbefläche vorgesehen — Zuschnitt und zulässige Nutzung stehen noch nicht fest.',
        en: 'Intended as commercial space once complete — layout and permissible use are not yet settled.',
      },
    ],
    // NEEDS CONFIRMATION: everything of substance — measured area, layout,
    // permissible use, condition, terms, and when the unit will actually be
    // available. The 120 m² is the owners' working figure for units in both
    // buildings and is shown only as "ca.". Nothing else beyond "it is planned"
    // is stated anywhere in the UI.
  },
];

/** Every lettable unit, accommodation and commercial alike. */
export const rentalUnits: RentalUnit[] = [...apartments, ...commercialUnits];

export const STATUS_LABEL: Record<ApartmentStatus, Localized> = {
  // Whether it is booked online or enquired about: stayWords().status.
  available: { de: 'Auf Anfrage', en: 'On request' },
  'in-preparation': { de: 'In Vorbereitung', en: 'In preparation' },
};

/**
 * Status wording for the rental side. "Auf Anfrage" would say too little there:
 * nothing on /mieten is bookable, it is let under a contract.
 */
export const LETTING_STATUS_LABEL: Record<UnitStatus, Localized> = {
  available: { de: 'Zu vermieten', en: 'Available to let' },
  'in-preparation': { de: 'In Vorbereitung', en: 'In preparation' },
};

/**
 * What a unit's long-term status honestly is, which is NOT the same for every
 * available unit.
 *
 * A unit offered only under a rental agreement — the commercial ground floor —
 * really is on the market, so "Zu vermieten" is accurate.
 *
 * A flat that is primarily short-term accommodation is NOT standing empty
 * waiting for a tenant. Labelling it "Zu vermieten" would advertise a vacancy
 * that does not exist and imply a tenancy is there for the taking. Long-term
 * use of those flats is considered case by case, so they are marked as exactly
 * that: on request.
 *
 * Derived from `rentalModes`, so a unit that later stops being let by the night
 * changes label by changing data.
 */
export function lettingStatusOf(unit: RentalUnit): Localized {
  if (unit.status === 'in-preparation') return LETTING_STATUS_LABEL['in-preparation'];
  if (supportsShortTerm(unit)) return { de: 'Auf Anfrage', en: 'On request' };
  return LETTING_STATUS_LABEL.available;
}

/**
 * The only way a floor area reaches the UI.
 *
 * Every surface goes through this, so no component can print a bare "120 m²"
 * that would read as a surveyed figure in a property listing.
 */
export function formatArea(sizeSqm: number | undefined, locale: Locale): string | undefined {
  if (!sizeSqm) return undefined;
  return locale === 'de' ? `ca. ${sizeSqm} m²` : `approx. ${sizeSqm} m²`;
}

/** Short public label for a unit's long-term mode. */
export const LONG_TERM_MODE_LABEL: Record<LongTermMode, Localized> = {
  'long-term-residential': { de: 'Wohnraum', en: 'Residential' },
  'long-term-commercial': { de: 'Gewerbe', en: 'Commercial' },
};

/**
 * Small numerals, spelled out. German and English both read better with a word
 * than a digit at these counts; anything larger falls back to the digit.
 *
 * Copy that states how many apartments there are goes through here together
 * with a count read from the data, so adding a unit updates the sentence
 * instead of leaving a stale number behind.
 */
const COUNT_WORD: Record<number, Localized> = {
  1: { de: 'Eine', en: 'One' },
  2: { de: 'Zwei', en: 'Two' },
  3: { de: 'Drei', en: 'Three' },
  4: { de: 'Vier', en: 'Four' },
  5: { de: 'Fünf', en: 'Five' },
  6: { de: 'Sechs', en: 'Six' },
  7: { de: 'Sieben', en: 'Seven' },
  8: { de: 'Acht', en: 'Eight' },
};

export function countWord(count: number, locale: Locale): string {
  return COUNT_WORD[count]?.[locale] ?? String(count);
}

/** Lower-case form, for the middle of a sentence. */
export function countWordInline(count: number, locale: Locale): string {
  return countWord(count, locale).toLowerCase();
}

/**
 * How many units sit on each street, in inventory order.
 *
 * The one way copy is allowed to say "two here, three there". A new unit — or
 * a whole new building — changes these sentences by changing the data.
 */
export function unitsByStreet(units: RentalUnit[]): { street: string; count: number }[] {
  const order: string[] = [];
  const counts = new Map<string, number>();
  for (const unit of units) {
    if (!counts.has(unit.street)) order.push(unit.street);
    counts.set(unit.street, (counts.get(unit.street) ?? 0) + 1);
  }
  return order.map((street) => ({ street, count: counts.get(street) ?? 0 }));
}

/** How many distinct buildings/streets a set of units spans. */
export function streetCount(units: RentalUnit[]): number {
  return unitsByStreet(units).length;
}

export function getApartment(slug: string): Apartment | undefined {
  return apartments.find((a) => a.slug === slug);
}

export function getRentalUnit(slug: string): RentalUnit | undefined {
  return rentalUnits.find((u) => u.slug === slug);
}

export function isCommercial(unit: RentalUnit): unit is CommercialUnit {
  return unit.kind === 'commercial';
}

export function supportsMode(unit: RentalUnit, mode: RentalMode): boolean {
  return unit.rentalModes.includes(mode);
}

export function supportsShortTerm(unit: RentalUnit): boolean {
  return supportsMode(unit, 'short-term');
}

export function supportsLongTerm(unit: RentalUnit): boolean {
  return LONG_TERM_MODES.some((mode) => supportsMode(unit, mode));
}

/** The long-term modes a unit is actually offered in, in display order. */
export function longTermModesOf(unit: RentalUnit): LongTermMode[] {
  return LONG_TERM_MODES.filter((mode) => supportsMode(unit, mode));
}

/**
 * The single gate into the accommodation journey.
 *
 * A unit reaches the availability panel, the enquiry dialog's apartment list
 * and every "request availability" affordance only through this function. A
 * unit that does not declare 'short-term' — every commercial unit, today —
 * therefore cannot be offered for nights anywhere on the site, and a unit in
 * preparation cannot either.
 */
export function bookableApartments(): Apartment[] {
  return apartments.filter((a) => a.status === 'available' && supportsShortTerm(a));
}

export function upcomingApartments(): Apartment[] {
  return apartments.filter((a) => a.status === 'in-preparation');
}

/**
 * Units that may be discussed under a conventional rental agreement today.
 * Enquiry and consultation only — never bookable, whatever else the unit does.
 */
export function lettableUnits(mode?: LongTermMode): RentalUnit[] {
  return rentalUnits.filter(
    (u) =>
      u.status === 'available' &&
      (mode ? supportsMode(u, mode) : supportsLongTerm(u))
  );
}

/** Long-term units that exist but are not yet being offered. */
export function upcomingLettableUnits(): RentalUnit[] {
  return rentalUnits.filter((u) => u.status === 'in-preparation' && supportsLongTerm(u));
}

export function galleryFor(slug: string): TempImage[] {
  return tempGalleries[slug] ?? [];
}

/**
 * True when we have enough verified detail to show the factual blocks.
 * While this is false the detail page routes visitors to a personal enquiry
 * instead of showing an empty specification table.
 */
export function hasVerifiedDetails(a: Apartment): boolean {
  return Boolean(a.sizeSqm || a.rooms || a.maxGuests || a.bedrooms?.length);
}
