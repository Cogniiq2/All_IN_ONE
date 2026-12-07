'use client';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * /gallery — the exhibition.
 *
 * One page, read like a walk through the gallery: the facade (name, city,
 * artist), the exhibition's statement, the works on their walls, the artist,
 * and how to reach us. Before the works are photographed the same page shows
 * a composed pre-exhibition state — no empty frames, no placeholders, no
 * invented titles — and switches to the exhibition as soon as works exist in
 * lib/gallery/content.ts.
 * ══════════════════════════════════════════════════════════════════════════
 */

import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { WorkCardVM } from '@/lib/gallery/view';
import type { Artist } from '@/lib/gallery/content';
import { G } from '@/lib/gallery/copy';
import { catalogueNumber, paragraphs } from '@/lib/gallery/format';
import { GalleryHeader } from '@/components/gallery/header';
import { Arrow, useG, useReveals } from '@/components/gallery/primitives';
import { EnquiryPanel } from '@/components/gallery/enquiry-panel';
import { AvailabilityMark } from '@/components/gallery/availability';

export const SCROLL_KEY = 'g26-scroll';

export interface GalleryHomeProps {
  works: WorkCardVM[];
  artist?: Artist;
  exhibitionTitle?: { de: string; en?: string };
  /** '/gallery' for the exhibition, '/gallery/vorschau' for the private preview — same components. */
  basePath: string;
  preview?: boolean;
}

export function GalleryHome({ works, artist, exhibitionTitle: titleText, basePath, preview = false }: GalleryHomeProps) {
  const { tr, locale } = useG();
  const [asking, setAsking] = useState(false);
  const root = useReveals<HTMLDivElement>([locale]);

  // Coming back from a work: return to the exact place on the wall.
  useEffect(() => {
    try {
      const y = sessionStorage.getItem(`${SCROLL_KEY}:${basePath}`);
      if (y !== null) {
        sessionStorage.removeItem(`${SCROLL_KEY}:${basePath}`);
        requestAnimationFrame(() => window.scrollTo({ top: Number(y), behavior: 'instant' as ScrollBehavior }));
      }
    } catch {
      /* storage unavailable: the visitor starts at the top */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const remember = () => {
    try {
      sessionStorage.setItem(`${SCROLL_KEY}:${basePath}`, String(window.scrollY));
    } catch {
      /* not remembered */
    }
  };

  const hasWorks = works.length > 0;
  const exhibitionTitle = titleText ? tr(titleText) : undefined;

  return (
    <>
      <a className="g-skip" href="#ausstellung">{tr(G.nav.skip)}</a>
      <GalleryHeader basePath={basePath} />

      <main ref={root} id="main">
        {/* ── The facade ──────────────────────────────────────────────── */}
        <section className="g-hero g-frame" aria-label="Galerie 26">
          <div className="g-hero-lines" aria-hidden="true">
            {[0, 33.333, 66.666, 100].map((left, i) => (
              <span key={left} style={{ left: `${left}%`, ['--i' as string]: i }} />
            ))}
          </div>

          <div className="g-hero-top g-label g-label--quiet">
            <span>{exhibitionTitle ?? tr(G.nav.exhibition)}</span>
            <span className="g-num"><span aria-hidden="true">49° 56′ N — 11° 35′ E</span><span className="g-sr">{tr(G.hero.coordinates)}</span></span>
          </div>

          <div className="g-hero-mid">
            <div className="g-hero-label">
              <span className="g-label g-label--quiet">{tr(G.hero.painting)} · {tr(G.hero.originals)}</span>
              {artist && <span className="g-hero-artist">{artist.name}</span>}
              <span className="g-small">
                {hasWorks ? (
                  <><span className="g-num" style={{ color: 'var(--g-ink)' }}>{works.length}</span> {tr(G.hero.works)} · Bayreuth</>
                ) : (
                  tr(G.hero.preparing)
                )}
              </span>
              <a href="#ausstellung" className="g-link g-label" style={{ justifySelf: 'start' }}>
                {tr(G.hero.toExhibition)}
                <Arrow />
              </a>
            </div>
          </div>

          <h1 className="g-hero-word">
            <span className="g-hero-galerie"><span className="g-mask"><span>Galerie</span></span></span>
            <span className="g-hero-26"><span className="g-mask"><span>26</span></span></span>
            <span className="g-sr"> — Bayreuth</span>
          </h1>
        </section>

        {/* ── The statement ───────────────────────────────────────────── */}
        <section id="ausstellung" className="g-section g-frame" aria-labelledby="g-intro-h" style={{ scrollMarginTop: 'var(--g-header)' }}>
          <div className="g-section-head" data-reveal>
            <span className="g-num">I</span>
            <h2 id="g-intro-h" className="g-label">{tr(G.intro.label)}</h2>
          </div>
          <div className="g-grid">
            <div className="g-intro-body">
              <p className="g-lead" data-reveal>{tr(preview ? G.preview.introLead : G.intro.lead)}</p>
              <p className="g-small" data-reveal style={{ ['--i' as string]: 1 }}>{tr(G.intro.service)}</p>
            </div>
          </div>
        </section>

        {/* ── The works ───────────────────────────────────────────────── */}
        <section id="werke" className="g-section g-frame" aria-labelledby="g-works-h" style={{ scrollMarginTop: 'var(--g-header)' }}>
          <div className="g-section-head" data-reveal>
            <span className="g-num">II</span>
            <h2 id="g-works-h" className="g-label">{tr(G.works.label)}</h2>
            {hasWorks && <span className="g-num g-small" style={{ marginLeft: 'auto' }}>{catalogueNumber(works.length)}</span>}
          </div>

          {hasWorks ? (
            <ol className="g-collection" style={{ listStyle: 'none', margin: 0, paddingLeft: 0 }}>
              {works.map((w, i) => (
                <li key={w.id} className="g-work" data-slot={i % 6} data-orient={orientation(w.aspect)} style={{ display: 'block', ['--ar' as string]: w.aspect }}>
                  <Link href={w.href} onClick={remember} className="g-work-link" aria-label={`${catalogueNumber(w.order)} — ${w.title}${w.year ? `, ${w.year}` : ''}`}>
                    <div className="g-work-figure" data-reveal="mask">
                      {w.image ? (
                        // eslint-disable-next-line @next/next/no-img-element -- images are unoptimized site-wide; the exact intrinsic size is set
                        <img
                          className="g-work-img"
                          src={w.image.src}
                          srcSet={w.image.srcSet}
                          sizes="(max-width: 860px) 92vw, 50vw"
                          width={w.image.width}
                          height={w.image.height}
                          alt={tr(w.image.alt)}
                          loading={i < 2 ? 'eager' : 'lazy'}
                          decoding="async"
                        />
                      ) : (
                        <div className="g-work-img" style={{ aspectRatio: String(w.aspect) }} />
                      )}
                    </div>
                    <div className="g-caption" data-reveal>
                      <span className="g-num">{catalogueNumber(w.order)}</span>
                      <span className="g-caption-title">{w.title}</span>
                      <Arrow />
                      <span className="g-caption-meta g-small">
                        {w.year && <span>{w.year}</span>}
                        {w.technique && <span>{tr(w.technique)}</span>}
                        {w.availability !== 'available' && <AvailabilityMark availability={w.availability} />}
                      </span>
                    </div>
                  </Link>
                </li>
              ))}
            </ol>
          ) : (
            <div className="g-grid">
              <div className="g-prepare">
                <p className="g-title g-prepare-title" data-reveal>{tr(G.works.preparingTitle)}</p>
                <p className="g-prose" data-reveal style={{ ['--i' as string]: 1 }}>{tr(G.works.preparingBody)}</p>
                <div data-reveal style={{ ['--i' as string]: 2 }}>
                  <button type="button" className="g-link g-label" onClick={() => setAsking(true)}>
                    {tr(G.works.ask)}
                    <Arrow />
                  </button>
                </div>
              </div>
            </div>
          )}
        </section>

        {/* ── The artist ──────────────────────────────────────────────── */}
        {artist && (
          <section id="kuenstler" className="g-section g-frame" aria-labelledby="g-artist-h" style={{ scrollMarginTop: 'var(--g-header)' }}>
            <div className="g-section-head" data-reveal>
              <span className="g-num">III</span>
              <span className="g-label">{tr(G.artist.label)}</span>
            </div>
            <h2 id="g-artist-h" className="g-artist-name" data-reveal>
              <ArtistName name={artist.name} />
            </h2>
            <div className="g-artist-body">
              <dl className="g-artist-facts g-specs" data-reveal>
                {artist.discipline && (
                  <div><dt>{tr(G.artist.discipline)}</dt><dd>{tr(artist.discipline)}</dd></div>
                )}
                {hasWorks && (
                  <div><dt>{tr(G.artist.inExhibition)}</dt><dd className="g-num">{works.length}</dd></div>
                )}
                {artist.born?.year && (
                  <div><dt>*</dt><dd>{artist.born.year}{artist.born.place ? `, ${artist.born.place}` : ''}</dd></div>
                )}
                {artist.livesAndWorks && (
                  <div><dt>—</dt><dd>{artist.livesAndWorks}</dd></div>
                )}
              </dl>
              {artist.portrait && (
                // eslint-disable-next-line @next/next/no-img-element -- images are unoptimized site-wide; the exact intrinsic size is set
                <div className="g-artist-portrait" data-reveal="mask"><img src={artist.portrait.src} width={artist.portrait.width} height={artist.portrait.height} alt={tr(artist.portrait.alt)} loading="lazy" style={{ width: '100%', height: 'auto' }} /></div>
              )}
              {artist.biography && (
                <div className="g-artist-bio g-prose" data-reveal>
                  {paragraphs(tr(artist.biography)).map((p) => <p key={p.slice(0, 24)}>{p}</p>)}
                </div>
              )}
            </div>
          </section>
        )}

        {/* ── Visit and enquiries ─────────────────────────────────────── */}
        <section id="besuch" className="g-section g-frame" aria-labelledby="g-visit-h" style={{ scrollMarginTop: 'var(--g-header)' }}>
          <div className="g-section-head" data-reveal>
            <span className="g-num">{artist ? 'IV' : 'III'}</span>
            <span className="g-label">{tr(G.visit.label)}</span>
          </div>
          <div className="g-visit">
            <h2 id="g-visit-h" className="g-title g-visit-title" data-reveal>{tr(G.visit.title)}</h2>
            <div className="g-visit-body">
              <p className="g-prose" data-reveal>{tr(G.visit.body)}</p>
              <div data-reveal style={{ ['--i' as string]: 1 }}>
                <button type="button" className="g-button" onClick={() => setAsking(true)}>
                  <span>{tr(G.visit.enquire)}</span>
                  <Arrow />
                </button>
              </div>
            </div>
          </div>
        </section>
      </main>

      <EnquiryPanel open={asking} onClose={() => setAsking(false)} preview={preview} />
    </>
  );
}

/** Panoramic works (≥ 2:1) get the widest hanging; landscape, portrait and square their own. */
function orientation(a: number): 'panorama' | 'landscape' | 'portrait' | 'square' {
  return a >= 2 ? 'panorama' : a > 1.15 ? 'landscape' : a < 0.87 ? 'portrait' : 'square';
}

/** "Milan Marin" → the surname set in italic: one typographic gesture, applied to every artist. */
function ArtistName({ name }: { name: string }) {
  const parts = name.trim().split(/\s+/);
  if (parts.length < 2) return <>{name}</>;
  const last = parts.pop();
  return (
    <>
      {parts.join(' ')} <em>{last}</em>
    </>
  );
}
