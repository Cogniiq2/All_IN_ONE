import type { Metadata } from 'next';
import { exhibitedArtworks } from '@/lib/gallery/catalogue';
import { GALLERY } from '@/lib/gallery/content';
import type { ArtworkImage } from '@/lib/gallery/schema';

/**
 * Social-share metadata for the gallery. Next.js replaces (does not merge) a parent's `openGraph`
 * and `twitter` when a page sets its own, so every gallery page builds both from here — otherwise
 * a page would fall back to the accommodation site's Twitter card or lose og:site_name.
 */
const SITE_NAME = `${GALLERY.name} — ${GALLERY.city}`;

type ShareImage = { url: string; width: number; height: number; alt: string };

/**
 * The share image for a photograph: the smallest derivative at least 1200 px wide (link previews
 * render ~1200 px; WhatsApp and others drop images that are too heavy), else the largest there is.
 * Always the unaltered photograph — never cropped or overlaid.
 */
export function shareImageOf(image: ArtworkImage | null | undefined): ShareImage | null {
  if (!image || image.variants.length === 0) return null;
  const v = image.variants.find((x) => x.width >= 1200) ?? image.variants.at(-1)!;
  // Variants keep the original's proportions exactly (verified by the importer).
  return { url: v.src, width: v.width, height: Math.round((v.width * image.height) / image.width), alt: image.alt.de };
}

/** The exhibition's share image: the configured one, else the first exhibited work's photograph. */
export function galleryShareImage(): ShareImage | null {
  if (GALLERY.shareImage) {
    const { src, width, height, alt } = GALLERY.shareImage;
    return { url: src, width, height, alt };
  }
  return shareImageOf(exhibitedArtworks()[0]?.image);
}

export function galleryShare({ title, description, image }: { title: string; description: string; image: ShareImage | null }): Pick<Metadata, 'openGraph' | 'twitter'> {
  return {
    openGraph: {
      type: 'website',
      locale: 'de_DE',
      siteName: SITE_NAME,
      title,
      description,
      ...(image ? { images: [image] } : {}),
    },
    twitter: {
      card: image ? 'summary_large_image' : 'summary',
      title,
      description,
      ...(image ? { images: [{ url: image.url, alt: image.alt }] } : {}),
    },
  };
}
