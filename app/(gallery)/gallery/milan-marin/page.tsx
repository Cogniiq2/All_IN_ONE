import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { SITE_URL } from '@/lib/content/brand';
import { GALLERY } from '@/lib/gallery/content';
import { galleryShare } from '@/lib/gallery/seo';
import { ARTIST_PATH, milanMarinPage } from '@/lib/gallery/artists/milan-marin/page-data';
import { JsonLd } from '@/components/shared/json-ld';
import { ArtistStory } from '@/app/(gallery)/gallery/milan-marin/artist-client';

/**
 * /gallery/milan-marin — "Spuren eines Lebens", the artist's page.
 *
 * Rendered on the server in full (German first, the visitor's language after
 * hydration), readable without script, and one continuous document: no
 * mandatory intro, no pinned passages, no carousel. Indexed only when the
 * gallery is (GALLERY.indexable); the sitemap follows the same switch.
 */

const TITLE = 'Milan Marin — Spuren eines Lebens';
const DESCRIPTION =
  'Milan Marin, geboren 1955, lebt und arbeitet in Umag. Biografie, ausgewählte Stationen und Werke — ausgestellt in der Galerie 26, Bayreuth.';

export function generateMetadata(): Metadata {
  const vm = milanMarinPage();
  const p = vm?.artist.portrait;
  // The share image is the portrait's 1280 px JPEG, uncropped (1280 × 1477).
  const image = p ? { url: p.src, width: 1280, height: Math.round((1280 * p.height) / p.width), alt: p.alt.de } : null;
  return {
    title: TITLE,
    description: DESCRIPTION,
    alternates: { canonical: ARTIST_PATH },
    robots: GALLERY.indexable ? { index: true, follow: true } : { index: false, follow: true },
    ...galleryShare({ title: `${TITLE} — Galerie 26, Bayreuth`, description: DESCRIPTION, image }),
  };
}

export default function MilanMarinPage() {
  const vm = milanMarinPage();
  if (!vm) notFound();
  const a = vm.artist;

  // Only what his own text states: name, birth date, education, home. No birthplace, no sameAs.
  const person: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'Person',
    '@id': `${SITE_URL}${ARTIST_PATH}#person`,
    name: a.name,
    url: `${SITE_URL}${ARTIST_PATH}`,
    ...(a.birthDate ? { birthDate: a.birthDate } : {}),
    ...(a.profession ? { jobTitle: a.profession.de } : {}),
    ...(a.portrait ? { image: `${SITE_URL}${a.portrait.src}` } : {}),
    alumniOf: [
      // Named as his biography names them — not expanded or translated beyond it.
      { '@type': 'CollegeOrUniversity', name: 'Philosophische Fakultät der Universität Ljubljana' },
      { '@type': 'CollegeOrUniversity', name: 'Akademie für Bildende Kunst und Design, Ljubljana' },
    ],
    ...(a.livesAndWorks ? { homeLocation: { '@type': 'Place', name: `${a.livesAndWorks}, Istrien, Kroatien` } } : {}),
  };

  return (
    <>
      <JsonLd data={person} />
      <ArtistStory vm={vm} />
    </>
  );
}
