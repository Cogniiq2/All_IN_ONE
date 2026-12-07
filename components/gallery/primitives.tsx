'use client';

import { useCallback, useEffect, useRef } from 'react';
import { useI18n } from '@/lib/i18n';
/** Any bilingual text; English falls back to German where none is given. */
export type TextLike = { de: string; en?: string };

/** The gallery's locale and a translator for `Localized` values. */
export function useG() {
  const { locale, setLocale } = useI18n();
  const tr = useCallback((l: TextLike) => (locale === 'en' && l.en ? l.en : l.de), [locale]);
  return { locale, setLocale, tr, de: locale === 'de' };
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
