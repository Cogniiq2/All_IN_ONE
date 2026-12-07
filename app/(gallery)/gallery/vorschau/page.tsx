import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';
import { DEMO_ARTIST, DEMO_ARTWORKS, DEMO_BASE } from '@/lib/gallery/demo';
import type { Metadata } from 'next';
import { hasPreviewAccess, PREVIEW_COOKIE, previewMetadata } from '@/lib/gallery/preview';
import { cardVM } from '@/lib/gallery/view';
import { GalleryHome } from '@/app/(gallery)/gallery/home-client';
import { PreviewRibbon } from '@/components/gallery/preview-ribbon';
import { G } from '@/lib/gallery/copy';

/** The private twenty-work demonstration — same components as /gallery. 404 without the preview cookie, and always on production. */
export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  return (await hasPreviewAccess(cookies().get(PREVIEW_COOKIE)?.value)) ? previewMetadata() : {};
}

export default async function PreviewPage() {
  if (!(await hasPreviewAccess(cookies().get(PREVIEW_COOKIE)?.value))) notFound();
  return (
    <>
      <PreviewRibbon />
      <GalleryHome
        works={DEMO_ARTWORKS.map((a) => cardVM(a, DEMO_BASE))}
        artist={{ id: DEMO_ARTIST.id, name: 'Demonstration', discipline: G.preview.discipline }}
        exhibitionTitle={{ de: 'Private Vorschau — Demonstration', en: 'Private preview — demonstration' }}
        basePath={DEMO_BASE}
        preview
      />
    </>
  );
}
