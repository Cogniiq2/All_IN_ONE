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
import { GALLERY, type Artist } from '@/lib/gallery/content';
import { G } from '@/lib/gallery/copy';
import { catalogueNumber, formatDimensions, formatOpened, formatOpening, formatPrice, hasOpened } from '@/lib/gallery/format';
import { hang } from '@/lib/gallery/hang';
import { GalleryHeader } from '@/components/gallery/header';
import { Arrow, ArtworkImg, PortraitImg, useG, useReveals } from '@/components/gallery/primitives';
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
  /** True when the exhibited works' curatorial texts may be shown here (lib/gallery/editorial.ts). */
  stories?: boolean;
}

export function GalleryHome({ works, artist, exhibitionTitle: titleText, basePath, preview = false, stories = false }: GalleryHomeProps) {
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
  // The facade shows a real painting once one is exhibited: the first on the wall.
  const lead = works.find((w) => w.image) ?? null;
  // Before the opening it is announced with its hour; once it has happened it is recorded, without one.
  const opens = GALLERY.exhibition.opens;
  const opened = opens ? hasOpened(opens) : false;
  const opening = opens && !opened ? formatOpening(opens, locale) : null;
  const openedOn = opens && opened ? formatOpened(opens, locale) : null;
  const profile = !preview && artist?.profilePath ? artist.profilePath : null;
  const hanging = hang(works);
  const venue = GALLERY.venue;

  return (
    <>
      <a className="g-skip" href="#ausstellung">{tr(G.nav.skip)}</a>
      <GalleryHeader basePath={basePath} />

      <main ref={root} id="main">
        {/* ── The facade ──────────────────────────────────────────────── */}
        <section className="g-hero g-frame" data-lead={lead ? 'true' : undefined} aria-label="Galerie 26">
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
              {artist && (profile ? (
                <Link href={profile} className="g-hero-artist g-hero-artist-link" aria-label={`${artist.name} — ${tr(G.hero.artistPortrait)}`}>{artist.name}</Link>
              ) : (
                <span className="g-hero-artist">{artist.name}</span>
              ))}
              <span className="g-small">
                {hasWorks ? (
                  <><span className="g-num" style={{ color: 'var(--g-ink)' }}>{works.length}</span> {tr(G.hero.works)} · Bayreuth</>
                ) : (
                  tr(G.hero.preparing)
                )}
              </span>
              {opening && !preview && (
                <span className="g-small g-hero-opening"><span className="g-label g-label--quiet">{tr(G.hero.opening)}</span> {opening}</span>
              )}
              {openedOn && !preview && <span className="g-small g-hero-opening">{openedOn}</span>}
              <a href="#ausstellung" className="g-link g-label" style={{ justifySelf: 'start' }}>
                {tr(G.hero.toExhibition)}
                <Arrow />
              </a>
            </div>

            {lead?.image && (
              <figure className="g-hero-lead" style={{ ['--ar' as string]: lead.aspect }}>
                <Link href={lead.href} onClick={remember} className="g-hero-lead-link" aria-label={`${catalogueNumber(lead.order)} — ${lead.title}`}>
                  <span className="g-hero-lead-frame">
                    <ArtworkImg className="g-hero-lead-img" image={lead.image} sizes="(max-width: 860px) 88vw, 34vw" alt={tr(lead.image.alt)} loading="eager" fetchPriority="high" />
                  </span>
                </Link>
                <figcaption className="g-hero-lead-caption g-small">
                  <span className="g-num">{catalogueNumber(lead.order)}</span>
                  <i>{lead.title}</i>
                  {lead.year && <span>{lead.year}</span>}
                </figcaption>
              </figure>
            )}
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
              {stories && <p className="g-intro-stories" data-reveal style={{ ['--i' as string]: 1 }}>{tr(G.intro.stories)}</p>}
              <p className="g-small" data-reveal style={{ ['--i' as string]: stories ? 2 : 1 }}>{tr(G.intro.service)}</p>
              {profile && (
                <Link href={profile} className="g-link g-label g-intro-story" data-reveal style={{ ['--i' as string]: stories ? 3 : 2 }}>
                  {tr(G.intro.story)}
                  <Arrow />
                </Link>
              )}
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
              {works.map((w, i) => {
                const h = hanging[i];
                return (
                  <li
                    key={w.id}
                    className="g-work"
                    data-scale={h.scale}
                    data-drop={h.drop || undefined}
                    data-orient={orientation(w.aspect)}
                    style={{ display: 'block', ['--ar' as string]: w.aspect, ['--col' as string]: h.column, ['--col-phone' as string]: h.columnPhone, ['--row' as string]: h.row }}
                  >
                    <Link href={w.href} onClick={remember} className="g-work-link" aria-label={`${catalogueNumber(w.order)} — ${w.title}${w.year ? `, ${w.year}` : ''}`}>
                      <div className="g-work-figure" data-reveal="mask">
                        {w.image ? (
                          <ArtworkImg className="g-work-img" image={w.image} sizes={h.sizes} alt={tr(w.image.alt)} loading={i < 2 ? 'eager' : 'lazy'} />
                        ) : (
                          <div className="g-work-img" style={{ aspectRatio: String(w.aspect) }} />
                        )}
                      </div>
                      <div className="g-caption" data-reveal style={{ ['--i' as string]: 2 }}>
                        <span className="g-num">{catalogueNumber(w.order)}</span>
                        <span className="g-caption-title">{w.title}</span>
                        <Arrow />
                        {/* Year and technique only when confirmed; no empty row otherwise. */}
                        {(w.year || w.technique) && (
                          <span className="g-caption-meta g-small">
                            {w.year && <span>{w.year}</span>}
                            {w.technique && <span>{tr(w.technique)}</span>}
                          </span>
                        )}
                        <span className="g-caption-meta g-caption-facts g-small">
                          {w.dimensions && <span className="g-num">{formatDimensions(w.dimensions, locale)}</span>}
                          {w.availability !== 'available' ? (
                            <AvailabilityMark availability={w.availability} />
                          ) : w.price.kind === 'price' ? (
                            <span className="g-num">{formatPrice(w.price.cents, locale, w.price.currency)}</span>
                          ) : w.price.kind === 'on_request' ? (
                            <span>{tr(G.artwork.priceOnRequest)}</span>
                          ) : null}
                        </span>
                      </div>
                    </Link>
                  </li>
                );
              })}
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

        {/* ── Forthcoming: one quiet line, no empty frames ─────────────── */}
        {hasWorks && !preview && (
          <section className="g-section g-frame g-more" aria-labelledby="g-more-h">
            <div className="g-more-inner">
              <span className="g-label g-label--quiet" data-reveal>{tr(G.more.label)}</span>
              <h2 id="g-more-h" className="g-title g-more-title" data-reveal style={{ ['--i' as string]: 1 }}>{tr(G.more.title)}</h2>
              <p className="g-prose" data-reveal style={{ ['--i' as string]: 2 }}>{tr(G.more.body)}</p>
            </div>
          </section>
        )}

        {/* ── The artist — a two-page spread: name and facts left, his gaze turned towards them ── */}
        {artist && (
          <section id="kuenstler" className="g-section g-frame g-spread" data-portrait={artist.portrait ? 'true' : undefined} aria-labelledby="g-artist-h" style={{ scrollMarginTop: 'var(--g-header)' }}>
            <div className="g-section-head" data-reveal>
              <span className="g-num">III</span>
              <span className="g-label">{tr(G.artist.label)}</span>
            </div>
            <div className="g-spread-grid" data-reveal="spread">
              <div className="g-spread-text">
                <span className="g-spread-rule" aria-hidden="true" />
                <h2 id="g-artist-h" className="g-artist-name g-spread-name">
                  <ArtistName name={artist.name} masked />
                </h2>
                {artist.born?.year || artist.livesAndWorks ? (
                  <p className="g-spread-facts">
                    {artist.born?.year && (
                      <span><span className="g-label g-label--quiet">{tr(G.artist.born)}</span> <span className="g-fact-value">{artist.born.year}</span></span>
                    )}
                    {artist.born?.year && artist.livesAndWorks && <span className="g-spread-sep" aria-hidden="true">·</span>}
                    {artist.livesAndWorks && (
                      <span><span className="g-label g-label--quiet">{tr(G.artist.livesAndWorks)}</span> <span className="g-fact-value">{artist.livesAndWorks}</span></span>
                    )}
                  </p>
                ) : (
                  artist.discipline && <p className="g-spread-facts"><span className="g-label g-label--quiet">{tr(G.artist.discipline)}</span> <span className="g-fact-value">{tr(artist.discipline)}</span></p>
                )}
                {artist.profession && <p className="g-artist-profession">{tr(artist.profession)}</p>}
                {artist.recognition && (
                  <p className="g-spread-quote" lang={locale === 'en' && artist.recognition.en ? 'en' : 'de'}>{tr(artist.recognition)}</p>
                )}
                {hasWorks && (
                  <p className="g-small g-spread-count">
                    <a href="#werke"><span className="g-num">{works.length}</span> {tr(works.length === 1 ? G.artist.workInExhibition : G.artist.worksInExhibition)}</a>
                  </p>
                )}
                {artist.profilePath && !preview && (
                  <div className="g-spread-links">
                    <Link href={artist.profilePath} className="g-link g-spread-primary">
                      {tr(G.artist.explore)}
                      <Arrow />
                    </Link>
                    <Link href={`${artist.profilePath}/archiv`} className="g-link g-label g-label--quiet">
                      {tr(G.artist.record)}
                    </Link>
                  </div>
                )}
              </div>
              {artist.portrait && (
                <figure className="g-spread-portrait">
                  <span className="g-spread-portrait-frame">
                    <PortraitImg portrait={artist.portrait} alt={tr(artist.portrait.alt)} sizes="(max-width: 860px) 92vw, 46vw" className="g-spread-portrait-img" />
                  </span>
                  {artist.portrait.credit && <figcaption className="g-small">{artist.portrait.credit}</figcaption>}
                </figure>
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
              {(venue || (opening && !preview)) && (
                <dl className="g-specs g-visit-facts" data-reveal>
                  {venue && (
                    <div>
                      <dt>{tr(G.visit.address)}</dt>
                      <dd>
                        <address>
                          {GALLERY.name}
                          <br />
                          {venue.street}
                          <br />
                          {venue.postalCode} {venue.city}
                        </address>
                      </dd>
                    </div>
                  )}
                  {opening && !preview && (
                    <div>
                      <dt>{tr(G.visit.opening)}</dt>
                      <dd>{opening}</dd>
                    </div>
                  )}
                </dl>
              )}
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

/**
 * "Milan Marin" → the surname set in italic: one typographic gesture, applied to every artist.
 * `masked`: each name in its own line mask, for the spread's rise.
 */
function ArtistName({ name, masked = false }: { name: string; masked?: boolean }) {
  const parts = name.trim().split(/\s+/);
  if (parts.length < 2) return <>{name}</>;
  const last = parts.pop();
  if (!masked) {
    return (
      <>
        {parts.join(' ')} <em>{last}</em>
      </>
    );
  }
  return (
    <>
      <span className="g-mask g-spread-first"><span>{parts.join(' ')}</span></span>{' '}
      <span className="g-mask g-spread-last"><span><em>{last}</em></span></span>
    </>
  );
}
