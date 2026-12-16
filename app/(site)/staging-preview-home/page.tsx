import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { HomePageClient } from '../home-client';
import { atelierConfig } from '@/lib/atelier/config';
import { metadata as homeMetadata } from '../page';

/**
 * The homepage as the Atelier staging preview shows it: identical to `/`,
 * plus Chapter III. middleware.ts rewrites `/` here only when
 * `atelierConfig().preview` is true (never in production, never with an
 * Atelier database); everywhere else this path is a 404. Kept separate so
 * the public `/` remains a static page.
 */
export const dynamic = 'force-dynamic';

export const metadata: Metadata = { ...homeMetadata, robots: { index: false, follow: false } };

export default function StagingPreviewHomePage() {
  if (!atelierConfig().preview) notFound();
  return <HomePageClient atelierVisible />;
}
