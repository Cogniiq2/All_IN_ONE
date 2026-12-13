import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { SITE_URL } from '@/lib/content/brand';
import { appEnvironment } from '@/lib/config/environment';
import { curatorialTextsVisible } from '@/lib/gallery/editorial';
import { artworkUrl, exhibitedArtworks, findArtist, findPublicArtwork, publicArtworks } from '@/lib/gallery/catalogue';
import { GALLERY } from '@/lib/gallery/content';
import { galleryShare, shareImageOf } from '@/lib/gallery/seo';
import { neighbours, workVM } from '@/lib/gallery/view';
import { JsonLd } from '@/components/shared/json-ld';
import { ArtworkView } from '@/app/(gallery)/gallery/werke/[id]/artwork-client';

/**
 * /gallery/werke/<id> — the permanent address a QR code points to.
 *
 * Keyed by the immutable id ("g26-001"), never by title. Only published and
 * archived works have a page; drafts and unknown ids are 404 — the page itself
 * calls notFound() for anything findPublicArtwork() does not return.
 *
 * Public works are prerendered, and any other id is rendered on demand and
 * answers 404. `dynamicParams = false` is deliberately not used: on the
 * Cloudflare Worker (OpenNext, no incremental cache) it turns every artwork page
 * into a 404, because prerendered pages are not served from a cache there.
 */

export function generateStaticParams() {
  return publicArtworks().map((a) => ({ id: a.id }));
}

export function generateMetadata({ params }: { params: { id: string } }): Metadata {
  const a = findPublicArtwork(params.id);
  if (!a) return {};
  const artist = findArtist(a.artistId);
  const who = artist?.name ?? GALLERY.name;
  const facts = [a.year, a.technique?.de].filter(Boolean).join(', ');
  const title = a.seoTitle ?? `${a.title} — ${who}`;
  // A work's own description is written with its curatorial texts and released with them.
  const own = a.seoDescription && curatorialTextsVisible(a, appEnvironment()) ? a.seoDescription : null;
  const description = own ?? `${who}, „${a.title}“${facts ? ` (${facts})` : ''}. Original in der Galerie 26, Bayreuth.`;
  return {
    title,
    description,
    alternates: { canonical: `/gallery/werke/${a.id}` },
    robots: GALLERY.indexable && a.publication === 'published' ? { index: true, follow: true } : { index: false, follow: true },
    // The share title carries the gallery name the page <title> gets from the layout template.
    ...galleryShare({ title: `${title} — Galerie 26, Bayreuth`, description, image: shareImageOf(a.image) }),
  };
}

export default function ArtworkPage({ params }: { params: { id: string } }) {
  const a = findPublicArtwork(params.id);
  if (!a) notFound();
  const artist = findArtist(a.artistId);
  const listed = exhibitedArtworks();
  const nav = a.publication === 'published' ? neighbours(listed, a.id, '/gallery') : { prev: null, next: null, total: listed.length };

  const structured: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'VisualArtwork',
    '@id': artworkUrl(a.id),
    name: a.title,
    url: artworkUrl(a.id),
    identifier: a.id,
    artform: 'Painting',
    ...(artist ? { creator: { '@type': 'Person', name: artist.name } } : {}),
    ...(a.year ? { dateCreated: String(a.year) } : {}),
    ...(a.technique ? { artMedium: a.technique.de } : {}),
    ...(a.heightCm ? { height: { '@type': 'QuantitativeValue', value: a.heightCm, unitCode: 'CMT' } } : {}),
    ...(a.widthCm ? { width: { '@type': 'QuantitativeValue', value: a.widthCm, unitCode: 'CMT' } } : {}),
    ...(a.image ? { image: `${SITE_URL}${a.image.variants.at(-1)!.src}` } : {}),
  };

  return (
    <>
      <ArtworkView work={workVM(a, artist, '/gallery', appEnvironment())} nav={nav} basePath="/gallery" />
      <JsonLd data={structured} />
    </>
  );
}
