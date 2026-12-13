import type { Metadata } from 'next';
import { exhibitedArtworks, findArtist } from '@/lib/gallery/catalogue';
import { GALLERY } from '@/lib/gallery/content';
import { galleryShare, galleryShareImage } from '@/lib/gallery/seo';
import { cardVM } from '@/lib/gallery/view';
import { appEnvironment } from '@/lib/config/environment';
import { curatorialTextsVisible } from '@/lib/gallery/editorial';
import { GalleryHome } from '@/app/(gallery)/gallery/home-client';

const TITLE = 'Galerie 26 — Kunstgalerie in Bayreuth';
const DESCRIPTION = 'Galerie 26 in Bayreuth zeigt Originale. Aktuelle Ausstellung: Malerei von Milan Marin. Anfragen zu jedem Werk beantworten wir persönlich.';

export const metadata: Metadata = {
  title: { absolute: TITLE },
  description: DESCRIPTION,
  alternates: { canonical: '/gallery' },
  ...galleryShare({ title: TITLE, description: DESCRIPTION, image: galleryShareImage() }),
};

/** The exhibition: published works only. With none published, the composed pre-exhibition state. */
export default function GalleryPage() {
  const exhibited = exhibitedArtworks();
  const works = exhibited.map((a) => cardVM(a, '/gallery'));
  // The line about the works' own texts appears only once those texts are shown (approved, or not production).
  const env = appEnvironment();
  const stories = exhibited.length > 0 && exhibited.every((a) => a.description !== null && curatorialTextsVisible(a, env));
  return (
    <GalleryHome
      works={works}
      artist={findArtist(GALLERY.exhibition.artistIds[0])}
      exhibitionTitle={GALLERY.exhibition.title}
      basePath="/gallery"
      stories={stories}
    />
  );
}
