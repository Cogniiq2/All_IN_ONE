/**
 * Metadata of one public page: title, description, canonical URL and what a
 * shared link shows. Next.js replaces a parent's `openGraph` and `twitter`
 * rather than merging them, so a page that sets only a title is shared with the
 * homepage's words and URL. Use this helper for every indexable page.
 */
import type { Metadata } from 'next';
import { brand, SITE_URL } from '@/lib/content/brand';
import { SHARE_IMAGE, type ShareImage } from '@/lib/content/media';

export function pageMetadata(page: {
  title: string;
  description: string;
  /** Path from the root, '' for the homepage. */
  path: string;
  image?: ShareImage;
  /** Use the title as it is, without the site name behind it. */
  absoluteTitle?: boolean;
}): Metadata {
  const url = `${SITE_URL}${page.path}`;
  const images = [page.image ?? SHARE_IMAGE];
  return {
    title: page.absoluteTitle ? { absolute: page.title } : page.title,
    description: page.description,
    alternates: { canonical: url },
    openGraph: {
      type: 'website',
      locale: 'de_DE',
      siteName: `${brand.name} — ${brand.city}`,
      title: page.title,
      description: page.description,
      url,
      images,
    },
    twitter: { card: 'summary_large_image', title: page.title, description: page.description, images },
  };
}
