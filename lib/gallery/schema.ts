/**
 * ══════════════════════════════════════════════════════════════════════════
 * GALERIE 26 — the artwork record. One schema, one source of truth.
 *
 * The website, the artwork routes, the purchase enquiry, the QR codes and the
 * exported manifest all key on `id` ("g26-001" …). The id is permanent: it is
 * printed in the QR code beside the painting, so it never depends on title,
 * price, artist, file name, order, exhibition or availability, and is never
 * reused for a different painting.
 *
 * Three independent axes, deliberately separate:
 *   publication   draft | published | archived     — may the public see it?
 *   availability  available | reserved | sold | not_for_sale
 *   priceDisplay  shown | on_request | hidden      — how a price is presented
 *
 * Every factual field is nullable: absent until verified, never invented.
 * Dependency-free apart from zod, so the import CLI can load it directly.
 * ══════════════════════════════════════════════════════════════════════════
 */

import { z } from 'zod';

export const ARTWORK_ID = /^g26-\d{3}$/;
export const PUBLICATION = ['draft', 'published', 'archived'] as const;
export const AVAILABILITY = ['available', 'reserved', 'sold', 'not_for_sale'] as const;
export const PRICE_DISPLAY = ['shown', 'on_request', 'hidden'] as const;
export const CONTENT_REVIEW = ['pending', 'approved'] as const;
/** The owners' editorial sign-off on the curatorial texts — separate from `contentReview`, which covers the facts. */
export const EDITORIAL_STATUS = ['draft', 'approved'] as const;
/**
 * The currencies a work may be priced in (ISO 4217) and the default when a price is given without one.
 * The gallery sells in Bayreuth to German consumers: euro only. Add a code here only on the owners'
 * and the tax adviser's instruction — formatting, the enquiry payload and the import follow it.
 */
export const CURRENCIES = ['EUR'] as const;
export const DEFAULT_CURRENCY: (typeof CURRENCIES)[number] = 'EUR';

/** German is the gallery's language; English is optional and falls back to German. */
export const TextSchema = z.object({ de: z.string().trim().min(1), en: z.string().trim().min(1).optional() }).strict();
const OptText = TextSchema.nullable().default(null);

/** One web size of a photograph: a JPEG (every browser) and, when built, an AVIF of the same pixels (4:4:4, sRGB). */
export const ImageVariantSchema = z.object({ width: z.number().int().positive(), src: z.string().min(1), avif: z.string().min(1).optional() }).strict();

export const ArtworkImageSchema = z
  .object({
    /** The untouched source file, kept outside the public folder (content/gallery/originals/). */
    original: z.string().min(1),
    /** Pixel size of the source — the page reserves exactly this proportion. */
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    /** Web derivatives, smallest first (public/images/gallery/<id>/…). */
    variants: z.array(ImageVariantSchema).min(1),
    /** The largest derivative, for the viewing room. */
    hiRes: z.string().min(1),
    alt: TextSchema,
    caption: OptText,
  })
  .strict();

/**
 * The curatorial texts of a work (subtitle, introduction, narrative, material and process, closing
 * reflection) are Galerie 26's readings of the painting — never the artist's words, never facts
 * about his life. This block records who speaks, whether the owners have approved the wording, and
 * — internally, never rendered — what the texts rest on. A draft is shown on staging and locally
 * for review and withheld in production (lib/gallery/editorial.ts).
 */
export const EditorialSchema = z
  .object({
    voice: z.literal('galerie-26'),
    status: z.enum(EDITORIAL_STATUS),
    approvedAt: z.string().datetime({ offset: true }).nullable().default(null),
    /** Ids of the sources in docs/galerie-26/narratives/sources.md the texts rest on. Internal. */
    sources: z.array(z.string().regex(/^S\d{2}$/, 'source ids look like S01')).default([]),
    /** What the artist or the owners must still confirm before the wording is final. Internal. */
    openQuestions: z.array(z.string().trim().min(1)).default([]),
  })
  .strict()
  .superRefine((e, ctx) => {
    if (e.status === 'approved' && !e.approvedAt) ctx.addIssue({ code: 'custom', path: ['approvedAt'], message: 'approved curatorial texts need approvedAt' });
    if (e.status === 'draft' && e.approvedAt) ctx.addIssue({ code: 'custom', path: ['approvedAt'], message: 'a draft has no approvedAt' });
  });

/**
 * The artist's own words about a work, once he has given them and approved the wording. Never
 * written by the gallery, never paraphrased into quotation marks; rendered only when
 * `approvedByArtist` is true. Empty (null) until then — no placeholder is shown.
 */
export const ArtistStatementSchema = z
  .object({
    text: TextSchema,
    /** Where and when it was said, e.g. "Milan Marin im Gespräch mit Galerie 26, Bayreuth, Januar 2027". */
    attribution: TextSchema,
    recordedAt: z.string().regex(/^\d{4}-\d{2}(-\d{2})?$/, 'recordedAt is YYYY-MM or YYYY-MM-DD'),
    approvedByArtist: z.boolean(),
  })
  .strict();

export const ArtworkSchema = z
  .object({
    id: z.string().regex(ARTWORK_ID, 'id must look like g26-001'),
    displayOrder: z.number().int().min(1),
    artistId: z.string().min(1),
    exhibitionId: z.string().min(1).nullable().default(null),
    publication: z.enum(PUBLICATION),
    publishedAt: z.string().datetime({ offset: true }).nullable().default(null),
    /** The owners have checked every fact on this record. Publication requires `approved`. */
    contentReview: z.enum(CONTENT_REVIEW),

    title: z.string().trim().min(1).nullable().default(null),
    titleTranslation: OptText,
    /** Editorial subtitle (3–8 words), shown with the curatorial texts — never part of the title. */
    subtitle: OptText,
    year: z.number().int().min(1800).max(2100).nullable().default(null),

    heightCm: z.number().positive().max(2000).nullable().default(null),
    widthCm: z.number().positive().max(2000).nullable().default(null),
    depthCm: z.number().positive().max(500).nullable().default(null),
    technique: OptText,
    medium: OptText,
    materials: OptText,
    style: OptText,
    framing: OptText,

    shortDescription: OptText,
    description: OptText,
    process: OptText,
    context: OptText,
    interpretation: OptText,
    quote: z.object({ text: TextSchema, source: z.string().nullable().default(null) }).strict().nullable().default(null),
    provenance: OptText,
    editorial: EditorialSchema.nullable().default(null),
    artistStatement: ArtistStatementSchema.nullable().default(null),

    priceCents: z.number().int().positive().max(100_000_000).nullable().default(null),
    currency: z.enum(CURRENCIES).default(DEFAULT_CURRENCY),
    availability: z.enum(AVAILABILITY),
    priceDisplay: z.enum(PRICE_DISPLAY),
    /** The verified price statement for this work (PAngV), e.g. "inkl. 7 % MwSt." — set with the tax adviser. */
    priceNote: OptText,

    image: ArtworkImageSchema.nullable().default(null),
    details: z.array(ArtworkImageSchema).default([]),

    seoTitle: z.string().trim().min(1).max(70).nullable().default(null),
    seoDescription: z.string().trim().min(1).max(170).nullable().default(null),
  })
  .strict();

export const CatalogueSchema = z
  .object({
    schema: z.literal('galerie-26.catalogue.v1'),
    artworks: z.array(ArtworkSchema),
  })
  .strict()
  .superRefine((c, ctx) => {
    const ids = new Set<string>();
    const orders = new Set<number>();
    c.artworks.forEach((a, i) => {
      if (ids.has(a.id)) ctx.addIssue({ code: 'custom', path: ['artworks', i, 'id'], message: `duplicate id ${a.id}` });
      if (orders.has(a.displayOrder)) ctx.addIssue({ code: 'custom', path: ['artworks', i, 'displayOrder'], message: `duplicate displayOrder ${a.displayOrder}` });
      ids.add(a.id);
      orders.add(a.displayOrder);
    });
  });

export type Text = z.infer<typeof TextSchema>;
export type Editorial = z.infer<typeof EditorialSchema>;
export type ArtistStatement = z.infer<typeof ArtistStatementSchema>;
export type ArtworkImage = z.infer<typeof ArtworkImageSchema>;
export type Artwork = z.infer<typeof ArtworkSchema>;
export type Catalogue = z.infer<typeof CatalogueSchema>;
export type Publication = (typeof PUBLICATION)[number];
export type Availability = (typeof AVAILABILITY)[number];
export type PriceDisplay = (typeof PRICE_DISPLAY)[number];
export type Currency = (typeof CURRENCIES)[number];

/**
 * What must be true before a record may be published. Returns readable
 * problems; an empty list means publishable. Used by the import (which
 * refuses to publish an incomplete record), by the catalogue loader (which
 * refuses to build with an invalid published record) and by the tests.
 */
export function publicationProblems(a: Artwork, knownArtists: readonly string[]): string[] {
  const p: string[] = [];
  if (a.contentReview !== 'approved') p.push('content not yet approved (contentReview must be "approved")');
  if (!a.title) p.push('title missing');
  if (!knownArtists.includes(a.artistId)) p.push(`unknown artist "${a.artistId}"`);
  // Technique, dimensions and year are shown when confirmed and omitted when not (owners,
  // 12 Dec 2026): a work may be published with title, artist and photograph alone.
  if (!a.image) p.push('primary image missing');
  if (a.priceDisplay === 'shown') {
    if (a.priceCents === null) p.push('priceDisplay "shown" without priceCents');
    if (!a.priceNote) p.push('priceDisplay "shown" without a verified priceNote (PAngV)');
  }
  if (a.availability === 'sold' && a.priceDisplay === 'shown') p.push('a sold work cannot show a price (set priceDisplay "hidden")');
  if (a.publication !== 'draft' && !a.publishedAt) p.push('publishedAt missing');
  return p;
}

/** Visible to the public: published works, and archived works (their permanent URL keeps working). */
export function isPublic(a: Artwork): boolean {
  return a.publication === 'published' || a.publication === 'archived';
}

/** Shown in the exhibition on /gallery: published only. */
export function isExhibited(a: Artwork): boolean {
  return a.publication === 'published';
}

/** The price line a visitor sees, or why there is none. Never invents a tax statement. */
export function priceLine(a: Artwork): { kind: 'price'; cents: number; currency: Currency; note: Text } | { kind: 'on_request' } | { kind: 'none' } {
  if (a.availability === 'sold' || a.availability === 'not_for_sale') return { kind: 'none' };
  if (a.priceDisplay === 'shown' && a.priceCents !== null && a.priceNote) return { kind: 'price', cents: a.priceCents, currency: a.currency, note: a.priceNote };
  if (a.priceDisplay === 'on_request' || a.priceDisplay === 'shown') return { kind: 'on_request' };
  return { kind: 'none' };
}
