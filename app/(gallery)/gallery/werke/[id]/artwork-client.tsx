'use client';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * One work: its wall, and its label. The QR code beside the painting opens
 * this page, so the order is fixed — the work itself first, then what a wall
 * label says (number, artist, title, year), the facts, availability and
 * price, the enquiry, and only then the longer texts. No introduction and no
 * decorative opening in between.
 *
 * Shared by the exhibition (/gallery/werke/<id>) and the private preview
 * (/gallery/vorschau/werke/<id>): the same component, fed the same view
 * model (lib/gallery/view.ts).
 * ══════════════════════════════════════════════════════════════════════════
 */

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import type { NeighbourVM, WorkVM } from '@/lib/gallery/view';
import { G } from '@/lib/gallery/copy';
import { catalogueNumber, formatDimensions, formatPrice, paragraphs, referenceLabel } from '@/lib/gallery/format';
import { GalleryHeader } from '@/components/gallery/header';
import { Arrow, useG, useReveals } from '@/components/gallery/primitives';
import { AvailabilityMark } from '@/components/gallery/availability';
import { EnquiryPanel } from '@/components/gallery/enquiry-panel';
import { Viewer } from '@/components/gallery/viewer';

const SECTION_LABEL = {
  description: G.artwork.description,
  process: G.artwork.process,
  context: G.artwork.context,
  interpretation: G.artwork.interpretation,
  provenance: G.artwork.provenance,
} as const;

export interface ArtworkViewProps {
  work: WorkVM;
  nav: { prev: NeighbourVM | null; next: NeighbourVM | null; total: number };
  basePath: string;
  preview?: boolean;
}

export function ArtworkView({ work: w, nav, basePath, preview = false }: ArtworkViewProps) {
  const { tr, locale } = useG();
  const [asking, setAsking] = useState(false);
  const [viewing, setViewing] = useState(false);
  const wallButton = useRef<HTMLButtonElement>(null);
  const inlineCta = useRef<HTMLDivElement>(null);
  const [barVisible, setBarVisible] = useState(false);
  const root = useReveals<HTMLDivElement>([locale, w.id]);

  // The mobile action bar shows once the visitor has scrolled past the label's
  // own button — never on arrival, where it would cover the work's number and title.
  useEffect(() => {
    const el = inlineCta.current;
    if (!el || !('IntersectionObserver' in window)) return;
    const io = new IntersectionObserver(([e]) => setBarVisible(!e.isIntersecting && e.boundingClientRect.top < 0), { threshold: 0 });
    io.observe(el);
    return () => io.disconnect();
  }, [w.id]);

  const forSale = w.availability === 'available' || w.availability === 'reserved';
  const cta = !forSale ? G.artwork.enquireSold : w.availability === 'reserved' ? G.artwork.enquireReserved : G.artwork.enquire;
  const priceText = w.price.kind === 'price' ? formatPrice(w.price.cents, locale) : null;

  return (
    <>
      <GalleryHeader basePath={basePath} work={{ number: catalogueNumber(w.order), total: catalogueNumber(nav.total) }} />

      <main ref={root} id="main" className="g-frame g-has-actionbar">
        <article className="g-work-page" aria-labelledby="g-work-title">
          {/* ── The wall ─────────────────────────────────────────────── */}
          <div className="g-wall">
            {w.image ? (
              <>
                <button ref={wallButton} type="button" className="g-wall-button" onClick={() => setViewing(true)} aria-label={`${tr(G.artwork.enlarge)}: ${w.title}`}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- images are unoptimized site-wide; the exact intrinsic size is set */}
                  <img
                    className="g-wall-img"
                    src={w.image.src}
                    srcSet={w.image.srcSet}
                    sizes="(max-width: 960px) 92vw, 60vw"
                    width={w.image.width}
                    height={w.image.height}
                    alt={tr(w.image.alt)}
                    fetchPriority="high"
                    decoding="async"
                  />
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
                <span className="g-num" style={{ fontSize: 64, lineHeight: 1, color: 'var(--g-ink)' }}>{catalogueNumber(w.order)}</span>
                <span className="g-small">{tr(G.artwork.noImage)}</span>
              </div>
            )}
          </div>

          {/* ── The label ────────────────────────────────────────────── */}
          <div className="g-label-col">
            <div className="g-label-sticky">
              <div>
                <div className="g-label-number">
                  <span className="g-num" aria-hidden="true">{catalogueNumber(w.order)}</span>
                  {w.artist && <span className="g-label">{w.artist.name}</span>}
                </div>
                <h1 id="g-work-title" className="g-title g-artwork-title">
                  <span className="g-sr">{catalogueNumber(w.order)} — </span>
                  {w.title}
                </h1>
                {w.titleTranslation && locale === 'en' && <p className="g-small" style={{ marginTop: 6 }}>{tr(w.titleTranslation)}</p>}
                {w.year && <p className="g-artwork-year">{w.year}</p>}
              </div>

              {w.archived && <p className="g-small" style={{ color: 'var(--g-ink)' }}>{tr(G.artwork.archivedNote)}</p>}

              <dl className="g-specs">
                {w.technique && <Row label={tr(G.artwork.technique)}>{tr(w.technique)}</Row>}
                {w.medium && <Row label={tr(G.artwork.medium)}>{tr(w.medium)}</Row>}
                {w.materials && <Row label={tr(G.artwork.materials)}>{tr(w.materials)}</Row>}
                {w.style && <Row label={tr(G.artwork.style)}>{tr(w.style)}</Row>}
                {w.dimensions && (
                  <Row label={tr(G.artwork.dimensions)}>
                    <span className="g-num" style={{ fontVariationSettings: "'wdth' 88", fontSize: 15 }}>{formatDimensions(w.dimensions, locale)}</span>
                    <small>{tr(G.artwork.dimensionsNote)}</small>
                  </Row>
                )}
                {w.framing && <Row label={tr(G.artwork.framing)}>{tr(w.framing)}</Row>}
                <Row label={tr(G.artwork.reference)}>
                  <span className="g-num" style={{ fontSize: 15, letterSpacing: '0.06em' }}>{referenceLabel(w.id)}</span>
                </Row>
              </dl>

              <div className="g-offer" ref={inlineCta}>
                <div className="g-offer-row">
                  <AvailabilityMark availability={w.availability} />
                  {forSale && (
                    <div style={{ textAlign: 'right' }}>
                      {w.price.kind === 'price' ? (
                        <>
                          <div className="g-price">{priceText}</div>
                          <div className="g-price-note">{tr(w.price.note)}</div>
                        </>
                      ) : w.price.kind === 'on_request' ? (
                        <div className="g-small" style={{ color: 'var(--g-ink)' }}>{tr(G.artwork.priceOnRequest)}</div>
                      ) : null}
                    </div>
                  )}
                </div>
                {w.availability === 'sold' && <p className="g-small">{tr(G.artwork.soldNote)}</p>}
                {w.availability === 'reserved' && <p className="g-small">{tr(G.artwork.reservedNote)}</p>}
                {w.availability === 'not_for_sale' && <p className="g-small">{tr(G.artwork.notForSaleNote)}</p>}
                <button type="button" className={`g-button g-button--full ${forSale ? '' : 'g-button--ghost'}`} onClick={() => setAsking(true)}>
                  <span>{tr(cta)}</span>
                  <Arrow />
                </button>
                <p className="g-small">{tr(G.artwork.enquireNote)}</p>
              </div>
            </div>
          </div>
        </article>

        {/* ── The longer texts, only those that exist ─────────────────── */}
        {(w.shortDescription || w.sections.length > 0 || w.quote || w.details.length > 0) && (
          <div className="g-texts">
            {w.shortDescription && (
              <section className="g-text-row" data-reveal>
                {/* The visible "About the work" label heads the description when there is one. */}
                {!w.sections.some((sec) => sec.key === 'description') && <h2 className="g-sr">{tr(G.artwork.about)}</h2>}
                <p className="g-lead" style={{ gridColumn: '5 / span 8' }}>{tr(w.shortDescription)}</p>
              </section>
            )}
            {w.sections.map((sec) => (
              <section key={sec.key} className="g-text-row" data-reveal>
                <h2 className="g-label">{tr(SECTION_LABEL[sec.key])}</h2>
                <div className="g-prose">
                  {paragraphs(tr(sec.text)).map((p) => <p key={p.slice(0, 24)}>{p}</p>)}
                </div>
              </section>
            ))}
            {w.quote && (
              <figure className="g-text-row g-quote" data-reveal>
                <blockquote className="g-title">„{tr(w.quote.text)}“</blockquote>
                {w.quote.source && <figcaption className="g-small">— {w.quote.source}</figcaption>}
              </figure>
            )}
            {w.details.length > 0 && (
              <section className="g-text-row" data-reveal>
                <h2 className="g-label">{tr(G.artwork.details)}</h2>
                <div className="g-details">
                  {w.details.map((d) => (
                    // eslint-disable-next-line @next/next/no-img-element -- images are unoptimized site-wide; the exact intrinsic size is set
                    <img key={d.src} src={d.src} srcSet={d.srcSet} sizes="(max-width: 860px) 92vw, 40vw" width={d.width} height={d.height} alt={tr(d.alt)} loading="lazy" decoding="async" />
                  ))}
                </div>
              </section>
            )}
          </div>
        )}

        {/* ── Neighbours on the wall ──────────────────────────────────── */}
        {(nav.prev || nav.next) && (
          <nav className="g-pager" aria-label={tr(G.nav.works)} data-reveal>
            {nav.prev ? (
              <Link href={nav.prev.href}>
                <span className="g-label g-label--quiet" style={{ display: 'inline-flex', gap: 10, alignItems: 'center' }}>
                  <Arrow back /> {tr(G.artwork.previous)} · <span className="g-num">{catalogueNumber(nav.prev.order)}</span>
                </span>
                <span className="g-title">{nav.prev.title}</span>
              </Link>
            ) : <span />}
            {nav.next ? (
              <Link href={nav.next.href}>
                <span className="g-label g-label--quiet" style={{ display: 'inline-flex', gap: 10, alignItems: 'center' }}>
                  {tr(G.artwork.next)} · <span className="g-num">{catalogueNumber(nav.next.order)}</span> <Arrow />
                </span>
                <span className="g-title">{nav.next.title}</span>
              </Link>
            ) : <span />}
          </nav>
        )}
      </main>

      {/* ── Phone: the action within thumb reach, never over the art ──── */}
      <aside className="g-actionbar" data-visible={barVisible} aria-hidden={!barVisible} aria-label={tr(G.artwork.enquire)}>
        <div className="g-actionbar-price">
          <span className="g-label g-label--quiet" style={{ letterSpacing: '0.1em' }}>{catalogueNumber(w.order)} · {w.title}</span>
          {!forSale ? (
            <AvailabilityMark availability={w.availability} />
          ) : priceText ? (
            <b>{priceText}</b>
          ) : (
            <span className="g-small" style={{ color: 'var(--g-ink)' }}>{tr(w.availability === 'reserved' ? G.artwork.reserved : G.artwork.priceOnRequest)}</span>
          )}
        </div>
        <button type="button" className="g-button" onClick={() => setAsking(true)} tabIndex={barVisible ? 0 : -1}>
          <span>{w.availability === 'available' ? tr(G.artwork.enquireShort) : tr(cta)}</span>
          <Arrow />
        </button>
      </aside>

      {/* keyed by work: moving to a neighbour never shows the previous painting in the viewer */}
      {w.image && <Viewer key={w.id} open={viewing} onClose={() => setViewing(false)} image={w.image} title={w.title} sourceRef={wallButton} />}
      <EnquiryPanel
        key={`enquiry-${w.id}`}
        open={asking}
        onClose={() => setAsking(false)}
        preview={preview}
        work={{ id: w.id, order: w.order, title: w.title, artist: w.artist?.name, thumb: w.image?.src, forSale }}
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
