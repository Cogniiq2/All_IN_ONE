'use client';

import Link from 'next/link';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { G } from '@/lib/gallery/copy';
import { Arrow, GalleryMark, useG } from '@/components/gallery/primitives';

type Localized = { de: string; en?: string };

export interface HeaderSection {
  href: string;
  label: Localized;
}

/** The exhibition's own chapters — the default section list. */
const EXHIBITION_SECTIONS: HeaderSection[] = [
  { href: '#werke', label: G.nav.works },
  { href: '#kuenstler', label: G.nav.artist },
  { href: '#besuch', label: G.nav.visit },
];

/**
 * One header, three states: the exhibition (sections), a single work (the way
 * back, and where this work sits in the exhibition), and a page of its own such
 * as the artist's (a way back, and that page's sections).
 *
 * Below 720 px the section links fold into a compact menu beside DE/EN — the
 * only bar on a phone, so nothing competes with the work's own action bar.
 */
export function GalleryHeader({
  work,
  basePath = '/gallery',
  sections,
  back,
  center,
}: {
  work?: { number: string; total: string };
  basePath?: string;
  sections?: HeaderSection[];
  back?: { href: string; label: Localized };
  center?: Localized;
}) {
  const { tr, locale, setLocale } = useG();
  const router = useRouter();
  const [scrolled, setScrolled] = useState(false);
  const list = work ? [] : (sections ?? EXHIBITION_SECTIONS);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <header className="g-header g-frame" data-scrolled={scrolled} data-dense={list.length > 3 || undefined}>
      {work ? (
        <Link
          href={`${basePath}#werke`}
          className="g-link g-label"
          onClick={(e) => {
            // From the exhibition: go back to the exact place (restored by the exhibition page).
            try {
              if (sessionStorage.getItem(`g26-scroll:${basePath}`) !== null) {
                e.preventDefault();
                router.push(basePath, { scroll: false });
              }
            } catch {
              /* fall through to the works section */
            }
          }}
        >
          <Arrow back />
          {tr(G.artwork.back)}
        </Link>
      ) : back ? (
        <Link href={back.href} className="g-link g-label g-header-back">
          <Arrow back />
          <span className="g-header-back-text">{tr(back.label)}</span>
        </Link>
      ) : (
        <Link href={basePath} className="g-wordmark" aria-label="Galerie 26 — Bayreuth">
          <GalleryMark decorative />
        </Link>
      )}

      <div className="g-header-center g-label g-label--quiet">
        {work ? (
          <span className="g-num">
            <span aria-hidden="true">{work.number} / {work.total}</span>
            <span className="g-sr">{`${work.number} ${tr(G.artwork.of)} ${work.total}`}</span>
          </span>
        ) : center ? (
          tr(center)
        ) : (
          'Bayreuth'
        )}
      </div>

      <nav className="g-nav g-label" aria-label="Galerie 26">
        {work ? (
          <Link href={basePath} className="g-wordmark g-nav-section" aria-label="Galerie 26" style={{ fontSize: 17, letterSpacing: 0, textTransform: 'none' }}>
            <GalleryMark decorative />
          </Link>
        ) : (
          list.map((s) => (
            <a key={s.href} className="g-nav-section" href={s.href}>{tr(s.label)}</a>
          ))
        )}
        {list.length > 0 && <SectionMenu sections={list} />}
        <span className="g-lang" role="group" aria-label={locale === 'de' ? 'Sprache' : 'Language'}>
          <button type="button" lang="de" aria-pressed={locale === 'de'} onClick={() => setLocale('de')}>DE</button>
          <span aria-hidden="true"> / </span>
          <button type="button" lang="en" aria-pressed={locale === 'en'} onClick={() => setLocale('en')}>EN</button>
        </span>
      </nav>
    </header>
  );
}

/**
 * The phone's section menu: a disclosure button and a plain list of links.
 * Escape, a second tap, a tap outside or following a link closes it; focus
 * returns to the button. Hidden above 720 px (1000 px on a four-section bar), where the links stand in the bar.
 */
function SectionMenu({ sections }: { sections: HeaderSection[] }) {
  const { tr } = useG();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();

  const close = useCallback((refocus: boolean) => {
    setOpen(false);
    if (refocus) button.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close(true);
    };
    const onPointer = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!panel.current?.contains(t) && !button.current?.contains(t)) close(false);
    };
    const onResize = () => {
      if (window.matchMedia('(min-width: 721px)').matches) close(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
      window.removeEventListener('resize', onResize);
    };
  }, [open, close]);

  return (
    <span className="g-menu">
      <button
        ref={button}
        type="button"
        className="g-menu-button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
      >
        {tr(G.nav.contents)}
        <svg viewBox="0 0 10 6" width="10" height="6" aria-hidden="true"><path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.1" /></svg>
      </button>
      <div ref={panel} id={id} className="g-menu-panel" hidden={!open}>
        <ul>
          {sections.map((s) => (
            <li key={s.href}>
              <a href={s.href} onClick={() => close(false)}>
                {tr(s.label)}
              </a>
            </li>
          ))}
        </ul>
      </div>
    </span>
  );
}
