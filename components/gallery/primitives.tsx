'use client';

import { useCallback, useEffect, useRef } from 'react';
import { useI18n } from '@/lib/i18n';
import { GALLERY } from '@/lib/gallery/content';
/** Any bilingual text; English falls back to German where none is given. */
export type TextLike = { de: string; en?: string };

/** The gallery's locale and a translator for `Localized` values. */
export function useG() {
  const { locale, setLocale } = useI18n();
  const tr = useCallback((l: TextLike) => (locale === 'en' && l.en ? l.en : l.de), [locale]);
  return { locale, setLocale, tr, de: locale === 'de' };
}

/**
 * An artwork photograph at its exact intrinsic size (no layout shift). With AVIF derivatives the
 * browser picks the smaller AVIF of the same pixels; otherwise — and in browsers without AVIF — the
 * JPEG. `picture` is laid out as `display: contents`, so the image behaves as a direct child.
 */
export function ArtworkImg({
  image,
  alt,
  sizes,
  className,
  loading,
  fetchPriority,
}: {
  image: { src: string; srcSet: string; avifSrcSet: string | null; width: number; height: number };
  alt: string;
  sizes: string;
  className?: string;
  loading?: 'eager' | 'lazy';
  fetchPriority?: 'high' | 'low' | 'auto';
}) {
  // eslint-disable-next-line @next/next/no-img-element -- images are unoptimized site-wide; the exact intrinsic size is set
  const img = <img className={className} src={image.src} srcSet={image.srcSet} sizes={sizes} width={image.width} height={image.height} alt={alt} loading={loading} fetchPriority={fetchPriority} decoding="async" />;
  if (!image.avifSrcSet) return img;
  return (
    <picture>
      <source type="image/avif" srcSet={image.avifSrcSet} sizes={sizes} />
      {img}
    </picture>
  );
}

/**
 * An artist's portrait: AVIF, then WebP, then JPEG — the same sizes in each format, the
 * photograph's intrinsic size reserved so the layout never shifts. Never cropped by markup.
 */
export function PortraitImg({
  portrait,
  alt,
  sizes,
  className,
  loading = 'lazy',
  fetchPriority,
}: {
  portrait: { src: string; width: number; height: number; sources?: { avif: string; webp: string; jpeg: string } };
  alt: string;
  sizes: string;
  className?: string;
  loading?: 'eager' | 'lazy';
  fetchPriority?: 'high' | 'low' | 'auto';
}) {
  const s = portrait.sources;
  return (
    <picture>
      {s && <source type="image/avif" srcSet={s.avif} sizes={sizes} />}
      {s && <source type="image/webp" srcSet={s.webp} sizes={sizes} />}
      {/* eslint-disable-next-line @next/next/no-img-element -- images are unoptimized site-wide; the exact intrinsic size is set */}
      <img className={className} src={portrait.src} srcSet={s?.jpeg} sizes={sizes} width={portrait.width} height={portrait.height} alt={alt} loading={loading} fetchPriority={fetchPriority} decoding="async" />
    </picture>
  );
}

/**
 * The gallery's name as a mark: the official logo when configured (lib/gallery/content.ts), else the
 * typographic wordmark. Rendered inside the existing `.g-wordmark` element, so size and placement
 * follow it. `decorative` when the surrounding link already carries the accessible name.
 */
export function GalleryMark({ decorative = false }: { decorative?: boolean }) {
  const logo = GALLERY.logo;
  if (!logo) {
    return (
      <>
        <i>Galerie</i>
        <b>26</b>
      </>
    );
  }
  // eslint-disable-next-line @next/next/no-img-element -- a small vector/PNG mark at its intrinsic ratio
  return <img className="g-logo" src={logo.src} width={logo.width} height={logo.height} alt={decorative ? '' : GALLERY.name} decoding="async" />;
}

/** The gallery arrow: a hairline shaft and head that move apart on hover (see gallery.css). */
export function Arrow({ back = false, className = '' }: { back?: boolean; className?: string }) {
  return (
    <svg className={`g-arrow ${back ? 'g-arrow--back' : ''} ${className}`} viewBox="0 0 22 10" aria-hidden="true">
      <path className="g-arrow-shaft" d="M0 5h14" />
      <path className="g-arrow-head" d="M10 1l4 4-4 4" />
    </svg>
  );
}

/**
 * Editorial reveals: every `[data-reveal]` inside the returned ref settles in
 * once, when it first enters the viewport. Elements already on screen at
 * mount appear without delay; nothing is hidden when JS does not run (the
 * hiding rule requires the `g26-js` class, which only this script sets).
 */
export function useReveals<T extends HTMLElement>(deps: unknown[] = []) {
  const ref = useRef<T>(null);
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const items = Array.from(root.querySelectorAll<HTMLElement>('[data-reveal]:not([data-in="true"])'));
    if (!('IntersectionObserver' in window)) {
      items.forEach((el) => el.setAttribute('data-in', 'true'));
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            e.target.setAttribute('data-in', 'true');
            io.unobserve(e.target);
          }
        }
      },
      { rootMargin: '0px 0px -8% 0px', threshold: 0.08 }
    );
    items.forEach((el) => io.observe(el));
    return () => io.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return ref;
}
