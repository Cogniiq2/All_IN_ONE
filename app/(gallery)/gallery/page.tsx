import type { Metadata } from 'next';
import { exhibitedArtworks, findArtist } from '@/lib/gallery/catalogue';
import { GALLERY } from '@/lib/gallery/content';
import { cardVM } from '@/lib/gallery/view';
import { GalleryHome } from '@/app/(gallery)/gallery/home-client';

export const metadata: Metadata = {
  title: { absolute: 'Galerie 26 — Kunstgalerie in Bayreuth' },
  description: 'Galerie 26 in Bayreuth zeigt Originale. Aktuelle Ausstellung: Malerei von Milan Marin. Anfragen zu jedem Werk beantworten wir persönlich.',
  alternates: { canonical: '/gallery' },
};

/** The exhibition: published works only. With none published, the composed pre-exhibition state. */
export default function GalleryPage() {
  const works = exhibitedArtworks().map((a) => cardVM(a, '/gallery'));
  return (
    <GalleryHome
      works={works}
      artist={findArtist(GALLERY.exhibition.artistIds[0])}
      exhibitionTitle={GALLERY.exhibition.title}
      basePath="/gallery"
    />
  );
}
