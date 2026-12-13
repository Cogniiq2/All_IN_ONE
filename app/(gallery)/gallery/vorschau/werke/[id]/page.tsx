import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';
import { DEMO_ARTIST, DEMO_ARTWORKS, DEMO_BASE, findDemoArtwork } from '@/lib/gallery/demo';
import type { Metadata } from 'next';
import { hasPreviewAccess, PREVIEW_COOKIE, previewMetadata } from '@/lib/gallery/preview';
import { neighbours, workVM } from '@/lib/gallery/view';
import { appEnvironment } from '@/lib/config/environment';
import { ArtworkView } from '@/app/(gallery)/gallery/werke/[id]/artwork-client';
import { PreviewRibbon } from '@/components/gallery/preview-ribbon';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: { id: string } }): Promise<Metadata> {
  if (!(await hasPreviewAccess(cookies().get(PREVIEW_COOKIE)?.value))) return {};
  return previewMetadata(findDemoArtwork(params.id)?.title ?? undefined);
}

export default async function PreviewArtworkPage({ params }: { params: { id: string } }) {
  if (!(await hasPreviewAccess(cookies().get(PREVIEW_COOKIE)?.value))) notFound();
  const a = findDemoArtwork(params.id);
  if (!a) notFound();
  return (
    <>
      <PreviewRibbon />
      <ArtworkView work={workVM(a, DEMO_ARTIST, DEMO_BASE, appEnvironment())} nav={neighbours(DEMO_ARTWORKS, a.id, DEMO_BASE)} basePath={DEMO_BASE} preview />
    </>
  );
}
