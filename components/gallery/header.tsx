'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { G } from '@/lib/gallery/copy';
import { Arrow, useG } from '@/components/gallery/primitives';

/**
 * One header, two states: the exhibition (sections) and a single work (the
 * way back, and where this work sits in the exhibition).
 */
export function GalleryHeader({ work }: { work?: { number: string; total: string } }) {
  const { tr, locale, setLocale } = useG();
  const router = useRouter();
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <header className="g-header g-frame" data-scrolled={scrolled}>
      {work ? (
        <Link
          href="/gallery#werke"
          className="g-link g-label"
          onClick={(e) => {
            // From the exhibition: go back to the exact place (restored by the exhibition page).
            try {
              if (sessionStorage.getItem('g26-scroll') !== null) {
                e.preventDefault();
                router.push('/gallery', { scroll: false });
              }
            } catch {
              /* fall through to the works section */
            }
          }}
        >
          <Arrow back />
          {tr(G.artwork.back)}
        </Link>
      ) : (
        <Link href="/gallery" className="g-wordmark" aria-label="Galerie 26 — Bayreuth">
          <i>Galerie</i>
          <b>26</b>
        </Link>
      )}

      <div className="g-header-center g-label g-label--quiet">
        {work ? (
          <span className="g-num" aria-label={`${work.number} ${tr(G.artwork.of)} ${work.total}`}>
            {work.number} <span aria-hidden="true">/</span> {work.total}
          </span>
        ) : (
          'Bayreuth'
        )}
      </div>

      <nav className="g-nav g-label" aria-label="Galerie 26">
        {work ? (
          <Link href="/gallery" className="g-wordmark g-nav-section" aria-label="Galerie 26" style={{ fontSize: 17, letterSpacing: 0, textTransform: 'none' }}>
            <i>Galerie</i>
            <b>26</b>
          </Link>
        ) : (
          <>
            <a className="g-nav-section" href="#werke">{tr(G.nav.works)}</a>
            <a className="g-nav-section" href="#kuenstler">{tr(G.nav.artist)}</a>
            <a className="g-nav-section" href="#besuch">{tr(G.nav.visit)}</a>
          </>
        )}
        <span className="g-lang" role="group" aria-label="Sprache / Language">
          <button type="button" aria-pressed={locale === 'de'} onClick={() => setLocale('de')}>DE</button>
          <span aria-hidden="true"> / </span>
          <button type="button" aria-pressed={locale === 'en'} onClick={() => setLocale('en')}>EN</button>
        </span>
      </nav>
    </header>
  );
}
