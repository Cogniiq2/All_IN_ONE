import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { SITE_URL } from '@/lib/content/brand';
import { findArtwork, galleryContent } from '@/lib/gallery/source';
import { catalogueNumber } from '@/lib/gallery/format';
import { JsonLd } from '@/components/shared/json-ld';
import { ArtworkView } from '@/app/(gallery)/gallery/werke/[slug]/artwork-client';

/** Only works that exist in the content have a page; every other slug is a 404. */
export const dynamicParams = false;

export async function generateStaticParams() {
  const content = await galleryContent();
  return content.artworks.map((w) => ({ slug: w.slug }));
}

export async function generateMetadata({ params }: { params: { slug: string } }): Promise<Metadata> {
  const found = await findArtwork(params.slug);
  if (!found) return {};
  const { artwork, artist } = found;
  const who = artist?.name ?? 'Galerie 26';
  const bits = [artwork.year, artwork.technique?.de].filter(Boolean).join(', ');
  const image = artwork.image && !artwork.image.src.startsWith('data:') ? artwork.image.src : undefined;
  return {
    title: `${artwork.title} — ${who}`,
    description: `${who}, „${artwork.title}“${bits ? ` (${bits})` : ''}. Werk ${catalogueNumber(artwork.number)} der Ausstellung in der Galerie 26, Bayreuth.`,
    alternates: { canonical: `/gallery/werke/${artwork.slug}` },
    openGraph: image ? { images: [{ url: image, width: artwork.image!.width, height: artwork.image!.height, alt: artwork.image!.alt.de }] } : undefined,
  };
}

export default async function ArtworkPage({ params }: { params: { slug: string } }) {
  const found = await findArtwork(params.slug);
  if (!found) notFound();
  const content = await galleryContent();
  const { artwork, artist } = found;

  const structured: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'VisualArtwork',
    name: artwork.title,
    url: `${SITE_URL}/gallery/werke/${artwork.slug}`,
    ...(artist ? { creator: { '@type': 'Person', name: artist.name } } : {}),
    ...(artwork.year ? { dateCreated: String(artwork.year) } : {}),
    ...(artwork.technique ? { artMedium: artwork.technique.de } : {}),
    ...(artwork.dimensions
      ? {
          height: { '@type': 'Distance', name: `${artwork.dimensions.heightCm} cm` },
          width: { '@type': 'Distance', name: `${artwork.dimensions.widthCm} cm` },
        }
      : {}),
    ...(artwork.image && !artwork.image.src.startsWith('data:') ? { image: `${SITE_URL}${artwork.image.src}` } : {}),
    artform: 'Painting',
  };

  return (
    <>
      <ArtworkView found={found} priceNote={content.priceNote} />
      <JsonLd data={structured} />
    </>
  );
}
