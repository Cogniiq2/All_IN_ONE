import type { Metadata } from 'next';
import { GALLERY } from '@/lib/gallery/content';
import { galleryShare } from '@/lib/gallery/seo';
import { decadeOf, parseFilters, publicRegister } from '@/lib/gallery/register';
import { MILAN_MARIN_REGISTER } from '@/lib/gallery/artists/milan-marin/register';
import { ARCHIVE_PATH, milanMarinPage } from '@/lib/gallery/artists/milan-marin/page-data';
import { ArchiveView } from '@/app/(gallery)/gallery/milan-marin/archiv/archive-client';

/**
 * /gallery/milan-marin/archiv — the exhibition record as a printed register.
 *
 * Rendered on the server for the filters in the URL (`?kategorie=…&jahrzehnt=…&suche=…`),
 * so a shared link, the back button and a visitor without script all see the same list;
 * with script the list filters as one types and the URL follows. Only the public
 * projection reaches the browser: no source references, no editorial notes.
 */

const TITLE = 'Milan Marin — Ausstellungsverzeichnis';
const DESCRIPTION = 'Einzelausstellungen, ausgewählte Gruppenausstellungen und Preise sowie kuratorische Projekte von Milan Marin, ab 1996.';

export function generateMetadata(): Metadata {
  const p = milanMarinPage()?.artist.portrait;
  const image = p ? { url: p.src, width: 1280, height: Math.round((1280 * p.height) / p.width), alt: p.alt.de } : null;
  return {
    title: TITLE,
    description: DESCRIPTION,
    // Every filtered view points at the one register.
    alternates: { canonical: ARCHIVE_PATH },
    robots: GALLERY.indexable ? { index: true, follow: true } : { index: false, follow: true },
    ...galleryShare({ title: `${TITLE} — Galerie 26, Bayreuth`, description: DESCRIPTION, image }),
  };
}

export default function ArchivePage({ searchParams }: { searchParams: Record<string, string | string[] | undefined> }) {
  const { entries } = publicRegister(MILAN_MARIN_REGISTER);
  const decades = Array.from(new Set(entries.map((e) => decadeOf(e.year)))).sort((a, b) => b - a);
  const initial = parseFilters(searchParams, decades);
  return <ArchiveView entries={entries} decades={decades} initial={initial} />;
}
