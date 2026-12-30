/**
 * ══════════════════════════════════════════════════════════════════════════
 * Catalogue record → what a page renders. Pure and serialisable.
 *
 * The real exhibition and the private preview pass their records through
 * this same function into the same components, so the preview exercises
 * exactly what production will show. Only fields that exist are carried;
 * the components never see a draft or an empty field.
 * ══════════════════════════════════════════════════════════════════════════
 */

import type { Artwork, ArtworkImage, Text } from '@/lib/gallery/schema';
import { priceLine } from '@/lib/gallery/schema';
import { artistStatementVisible, curatorialTextsVisible } from '@/lib/gallery/editorial';

export interface ImageVM {
  src: string;
  srcSet: string;
  /** The same sizes as AVIF — only when every size has one, so the browser never mixes sets. */
  avifSrcSet: string | null;
  width: number;
  height: number;
  hiRes: string;
  alt: Text;
}

export interface WorkCardVM {
  id: string;
  order: number;
  href: string;
  title: string;
  year: number | null;
  technique: Text | null;
  availability: Artwork['availability'];
  image: ImageVM | null;
  /** Width ÷ height, from the photograph or the measured dimensions. */
  aspect: number;
  /** Verified height × width, for the wall label and for hanging the work at its relative scale. */
  dimensions: { heightCm: number; widthCm: number; depthCm: number | null } | null;
  /** What the wall label may say about the price — the same rule as the work's own page. */
  price: ReturnType<typeof priceLine>;
}

export interface WorkVM extends WorkCardVM {
  titleTranslation: Text | null;
  /** `profilePath`: the artist's own page — only on the public exhibition, never in a preview. */
  artist: { id: string; name: string; profilePath: string | null } | null;
  medium: Text | null;
  materials: Text | null;
  style: Text | null;
  framing: Text | null;
  /**
   * The curatorial texts — "Zum Werk" — or null when there are none or this
   * environment may not show them yet (lib/gallery/editorial.ts).
   */
  essay: {
    subtitle: Text | null;
    intro: Text | null;
    narrative: Text | null;
    process: Text | null;
    context: Text | null;
    closing: Text | null;
    /** True when the texts are Galerie 26's readings (an editorial block) — the page says so. */
    curatorial: boolean;
  } | null;
  /** The artist's own words, only once he has approved them. */
  artistStatement: { text: Text; attribution: Text } | null;
  sections: Array<{ key: 'provenance'; text: Text }>;
  quote: { text: Text; source: string | null } | null;
  details: ImageVM[];
  archived: boolean;
}

export interface NeighbourVM {
  href: string;
  order: number;
  title: string;
}

export function imageVM(img: ArtworkImage): ImageVM {
  const variants = [...img.variants].sort((a, b) => a.width - b.width);
  // The default src is a mid-size variant: sharp on most phones without the
  // full file; the browser picks better from srcSet where it can.
  const mid = variants.find((v) => v.width >= 1280) ?? variants[variants.length - 1];
  return {
    src: mid.src,
    srcSet: variants.map((v) => `${v.src} ${v.width}w`).join(', '),
    avifSrcSet: variants.every((v) => v.avif) ? variants.map((v) => `${v.avif} ${v.width}w`).join(', ') : null,
    width: img.width,
    height: img.height,
    hiRes: img.hiRes,
    alt: img.alt,
  };
}

function aspectOf(a: Artwork): number {
  if (a.image) return a.image.width / a.image.height;
  if (a.widthCm && a.heightCm) return a.widthCm / a.heightCm;
  return 0.8;
}

export function cardVM(a: Artwork, basePath: string): WorkCardVM {
  return {
    id: a.id,
    order: a.displayOrder,
    href: `${basePath}/werke/${a.id}`,
    title: a.title ?? a.id,
    year: a.year,
    technique: a.technique,
    availability: a.availability,
    image: a.image ? imageVM(a.image) : null,
    aspect: aspectOf(a),
    dimensions: a.heightCm !== null && a.widthCm !== null ? { heightCm: a.heightCm, widthCm: a.widthCm, depthCm: a.depthCm } : null,
    price: priceLine(a),
  };
}

export function workVM(
  a: Artwork,
  artist: { id: string; name: string; profilePath?: string } | undefined,
  basePath: string,
  environment: 'local' | 'preview' | 'staging' | 'production',
): WorkVM {
  const sections: WorkVM['sections'] = [];
  if (a.provenance) sections.push({ key: 'provenance', text: a.provenance });
  const texts = curatorialTextsVisible(a, environment);
  const essay: WorkVM['essay'] =
    texts && (a.subtitle || a.shortDescription || a.description || a.process || a.context || a.interpretation)
      ? {
          subtitle: a.subtitle,
          intro: a.shortDescription,
          narrative: a.description,
          process: a.process,
          context: a.context,
          closing: a.interpretation,
          curatorial: a.editorial !== null,
        }
      : null;
  return {
    ...cardVM(a, basePath),
    titleTranslation: a.titleTranslation,
    artist: artist ? { id: artist.id, name: artist.name, profilePath: basePath === '/gallery' ? (artist.profilePath ?? null) : null } : null,
    medium: a.medium,
    materials: a.materials,
    style: a.style,
    framing: a.framing,
    essay,
    artistStatement: artistStatementVisible(a) && a.artistStatement ? { text: a.artistStatement.text, attribution: a.artistStatement.attribution } : null,
    sections,
    quote: a.quote,
    details: a.details.map(imageVM),
    archived: a.publication === 'archived',
  };
}

export function neighbours(list: Artwork[], id: string, basePath: string): { prev: NeighbourVM | null; next: NeighbourVM | null; index: number; total: number } {
  const i = list.findIndex((a) => a.id === id);
  const n = (a: Artwork | undefined): NeighbourVM | null => (a ? { href: `${basePath}/werke/${a.id}`, order: a.displayOrder, title: a.title ?? a.id } : null);
  return { prev: n(list[i - 1]), next: n(list[i + 1]), index: i, total: list.length };
}
