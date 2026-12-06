'use client';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * /gallery/werke/[slug] — one work: its wall, and its label.
 *
 * Most visitors arrive here from the QR code beside the painting, phone in
 * hand. So the order is fixed: the work itself first, then what a wall label
 * says (number, artist, title, year), then the facts, availability and price,
 * then the enquiry. No introduction, no decorative opening in between.
 *
 * The image keeps its own proportions on every screen — portrait, landscape
 * or square — and opens into the viewing room.
 * ══════════════════════════════════════════════════════════════════════════
 */

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import type { Artist, Artwork, Localized } from '@/lib/gallery/types';
import { G } from '@/lib/gallery/copy';
import { catalogueNumber, formatDimensions, formatPrice, paragraphs } from '@/lib/gallery/format';
import { GalleryHeader } from '@/components/gallery/header';
import { Arrow, useG, useReveals } from '@/components/gallery/primitives';
import { AvailabilityMark } from '@/components/gallery/availability';
import { EnquiryPanel } from '@/components/gallery/enquiry-panel';
import { Viewer } from '@/components/gallery/viewer';

interface Found {
  artwork: Artwork;
  artist?: Artist;
  index: number;
  total: number;
  prev?: Artwork;
  next?: Artwork;
}

export function ArtworkView({ found, priceNote }: { found: Found; priceNote?: Localized }) {
  const { artwork: w, artist, total, prev, next } = found;
  const { tr, locale } = useG();
  const [asking, setAsking] = useState(false);
  const [viewing, setViewing] = useState(false);
  const wallButton = useRef<HTMLButtonElement>(null);
  const inlineCta = useRef<HTMLDivElement>(null);
  const [barVisible, setBarVisible] = useState(false);
  const root = useReveals<HTMLDivElement>([locale, w.slug]);

  // The mobile action bar shows while the label's own button is off screen.
  useEffect(() => {
    const el = inlineCta.current;
    if (!el || !('IntersectionObserver' in window)) return;
    const io = new IntersectionObserver(([e]) => setBarVisible(!e.isIntersecting), { threshold: 0 });
    io.observe(el);
    return () => io.disconnect();
  }, [w.slug]);

  const showPrice = Boolean(priceNote && w.priceEur && w.availability !== 'sold');
  const cta = w.availability === 'sold' ? G.artwork.enquireSold : w.availability === 'reserved' ? G.artwork.enquireReserved : G.artwork.enquire;
  const texts: Array<[Localized, Localized | undefined]> = [
    [G.artwork.about, w.texts?.about],
    [G.artwork.techniqueSection, w.texts?.technique],
    [G.artwork.context, w.texts?.context],
    [G.artwork.interpretation, w.texts?.interpretation],
  ];

  return (
    <>
      <GalleryHeader work={{ number: catalogueNumber(w.number), total: catalogueNumber(total) }} />

      <main ref={root} id="main" className="g-frame g-has-actionbar">
        <article className="g-work-page" aria-labelledby="g-work-title">
          {/* ── The wall ─────────────────────────────────────────────── */}
          <div className="g-wall">
            {w.image ? (
              <>
                <button ref={wallButton} type="button" className="g-wall-button" onClick={() => setViewing(true)} aria-label={`${tr(G.artwork.enlarge)}: ${w.title}`}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- images are unoptimized site-wide; the exact intrinsic size is set */}
                  <img className="g-wall-img" src={w.image.src} width={w.image.width} height={w.image.height} alt={tr(w.image.alt)} fetchPriority="high" decoding="async" />
                </button>
                <span className="g-wall-hint g-label" aria-hidden="true">
                  {tr(G.artwork.enlarge)}
                  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                    <path d="M10 2h4v4M6 14H2v-4M14 2l-5 5M2 14l5-5" fill="none" stroke="currentColor" strokeWidth="1.1" />
                  </svg>
                </span>
              </>
            ) : (
              <div className="g-wall-empty">
                <span className="g-num" style={{ fontSize: 64, lineHeight: 1, color: 'var(--g-ink)' }}>{catalogueNumber(w.number)}</span>
                <span className="g-small">{tr(G.artwork.noImage)}</span>
              </div>
            )}
          </div>

          {/* ── The label ────────────────────────────────────────────── */}
          <div className="g-label-col">
            <div className="g-label-sticky">
              <div>
                <div className="g-label-number">
                  <span className="g-num" aria-hidden="true">{catalogueNumber(w.number)}</span>
                  {artist && <span className="g-label">{artist.name}</span>}
                </div>
                <h1 id="g-work-title" className="g-title g-artwork-title">
                  <span className="g-sr">{catalogueNumber(w.number)} — </span>
                  {w.title}
                </h1>
                {w.titleTranslation && locale === 'en' && <p className="g-small" style={{ marginTop: 6 }}>{tr(w.titleTranslation)}</p>}
                {w.year && <p className="g-artwork-year">{w.year}</p>}
              </div>

              <dl className="g-specs">
                {w.technique && <Row label={tr(G.artwork.technique)}>{tr(w.technique)}</Row>}
                {w.materials && <Row label={tr(G.artwork.materials)}>{tr(w.materials)}</Row>}
                {w.style && <Row label={tr(G.artwork.style)}>{tr(w.style)}</Row>}
                {w.dimensions && (
                  <Row label={tr(G.artwork.dimensions)}>
                    <span className="g-num" style={{ fontVariationSettings: "'wdth' 88", fontSize: 15 }}>{formatDimensions(w.dimensions, locale)}</span>
                    <small>{tr(G.artwork.dimensionsNote)}</small>
                  </Row>
                )}
              </dl>

              <div className="g-offer" ref={inlineCta}>
                <div className="g-offer-row">
                  <AvailabilityMark availability={w.availability} />
                  {w.availability !== 'sold' && (
                    <div style={{ textAlign: 'right' }}>
                      {showPrice ? (
                        <>
                          <div className="g-price">{formatPrice(w.priceEur!, locale)}</div>
                          <div className="g-price-note">{tr(priceNote!)}</div>
                        </>
                      ) : (
                        <div className="g-small" style={{ color: 'var(--g-ink)' }}>{tr(G.artwork.priceOnRequest)}</div>
                      )}
                    </div>
                  )}
                </div>
                {w.availability === 'sold' && <p className="g-small">{tr(G.artwork.soldNote)}</p>}
                {w.availability === 'reserved' && <p className="g-small">{tr(G.artwork.reservedNote)}</p>}
                <button type="button" className={`g-button g-button--full ${w.availability === 'sold' ? 'g-button--ghost' : ''}`} onClick={() => setAsking(true)}>
                  <span>{tr(cta)}</span>
                  <Arrow />
                </button>
                <p className="g-small">{tr(G.artwork.enquireNote)}</p>
              </div>
            </div>
          </div>
        </article>

        {/* ── The longer texts, only those that exist ─────────────────── */}
        {texts.some(([, t]) => t) && (
          <div className="g-texts">
            {texts.map(([label, t]) =>
              t ? (
                <section key={label.de} className="g-text-row" data-reveal>
                  <h2 className="g-label">{tr(label)}</h2>
                  <div className="g-prose">
                    {paragraphs(tr(t)).map((p) => <p key={p.slice(0, 24)}>{p}</p>)}
                  </div>
                </section>
              ) : null
            )}
          </div>
        )}

        {/* ── Neighbours on the wall ──────────────────────────────────── */}
        {(prev || next) && (
          <nav className="g-pager" aria-label={tr(G.nav.works)} data-reveal>
            {prev ? (
              <Link href={`/gallery/werke/${prev.slug}`}>
                <span className="g-label g-label--quiet" style={{ display: 'inline-flex', gap: 10, alignItems: 'center' }}>
                  <Arrow back /> {tr(G.artwork.previous)} · <span className="g-num">{catalogueNumber(prev.number)}</span>
                </span>
                <span className="g-title">{prev.title}</span>
              </Link>
            ) : <span />}
            {next ? (
              <Link href={`/gallery/werke/${next.slug}`}>
                <span className="g-label g-label--quiet" style={{ display: 'inline-flex', gap: 10, alignItems: 'center' }}>
                  {tr(G.artwork.next)} · <span className="g-num">{catalogueNumber(next.number)}</span> <Arrow />
                </span>
                <span className="g-title">{next.title}</span>
              </Link>
            ) : <span />}
          </nav>
        )}
      </main>

      {/* ── Phone: the action within thumb reach ───────────────────────── */}
      <aside className="g-actionbar" data-visible={barVisible} aria-hidden={!barVisible} aria-label={tr(G.artwork.enquire)}>
        <div className="g-actionbar-price">
          <span className="g-label g-label--quiet" style={{ letterSpacing: '0.1em' }}>{catalogueNumber(w.number)} · {w.title}</span>
          {w.availability === 'sold' ? (
            <AvailabilityMark availability="sold" />
          ) : showPrice ? (
            <b>{formatPrice(w.priceEur!, locale)}</b>
          ) : (
            <span className="g-small" style={{ color: 'var(--g-ink)' }}>{tr(G.artwork.priceOnRequest)}</span>
          )}
        </div>
        <button type="button" className="g-button" onClick={() => setAsking(true)} tabIndex={barVisible ? 0 : -1}>
          <span>{w.availability === 'available' ? tr(G.artwork.enquireShort) : tr(cta)}</span>
          <Arrow />
        </button>
      </aside>

      {w.image && <Viewer open={viewing} onClose={() => setViewing(false)} image={w.image} title={w.title} sourceRef={wallButton} />}
      <EnquiryPanel
        open={asking}
        onClose={() => setAsking(false)}
        work={{ slug: w.slug, number: w.number, title: w.title, artist: artist?.name, thumb: w.image?.src }}
      />
    </>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
