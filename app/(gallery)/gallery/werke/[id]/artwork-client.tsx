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
import type { Text } from '@/lib/gallery/schema';
import { G } from '@/lib/gallery/copy';
import { catalogueNumber, formatDimensions, formatPrice, paragraphs, referenceLabel } from '@/lib/gallery/format';
import { GalleryHeader } from '@/components/gallery/header';
import { Arrow, ArtworkImg, useG, useReveals } from '@/components/gallery/primitives';
import { AvailabilityMark } from '@/components/gallery/availability';
import { EnquiryPanel } from '@/components/gallery/enquiry-panel';
import { Viewer } from '@/components/gallery/viewer';

const SECTION_LABEL = {
  provenance: G.artwork.provenance,
} as const;

export interface ArtworkViewProps {
  work: WorkVM;
  /** `index`: the work's position in the exhibition; absent for an archived work outside it. */
  nav: { prev: NeighbourVM | null; next: NeighbourVM | null; index?: number; total: number };
  basePath: string;
  preview?: boolean;
}

export function ArtworkView({ work: w, nav, basePath, preview = false }: ArtworkViewProps) {
  const { tr, locale } = useG();
  const [asking, setAsking] = useState(false);
  const [viewing, setViewing] = useState(false);
  const wallButton = useRef<HTMLButtonElement>(null);
  const inlineCta = useRef<HTMLDivElement>(null);
  const essaySection = useRef<HTMLElement>(null);
  const [pastCta, setPastCta] = useState(false);
  const [reading, setReading] = useState(false);
  const root = useReveals<HTMLDivElement>([locale, w.id]);

  // The mobile action bar shows once the visitor has scrolled past the label's
  // own button — never on arrival, where it would cover the work's number and title —
  // and steps aside while the text about the work runs under it, so it never sits over
  // a line being read. It returns once the text has scrolled past.
  useEffect(() => {
    const el = inlineCta.current;
    if (!el || !('IntersectionObserver' in window)) return;
    const io = new IntersectionObserver(([e]) => setPastCta(!e.isIntersecting && e.boundingClientRect.top < 0), { threshold: 0 });
    io.observe(el);
    return () => io.disconnect();
  }, [w.id]);
  useEffect(() => {
    const el = essaySection.current;
    if (!el || !('IntersectionObserver' in window)) return;
    // Observed against the bottom band of the screen, where the bar would sit.
    const io = new IntersectionObserver(([e]) => setReading(e.isIntersecting), { threshold: 0, rootMargin: '-85% 0px 0px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [w.id]);
  const barVisible = pastCta && !reading;

  const forSale = w.availability === 'available' || w.availability === 'reserved';
  const cta = !forSale ? G.artwork.enquireSold : w.availability === 'reserved' ? G.artwork.enquireReserved : G.artwork.enquire;
  const priceText = w.price.kind === 'price' ? formatPrice(w.price.cents, locale, w.price.currency) : null;
  const e = w.essay;
  const hasEssayBody = !!e && !!(e.subtitle || e.narrative || e.context || e.process || e.closing);

  return (
    <>
      <GalleryHeader basePath={basePath} work={nav.index === undefined ? undefined : { number: catalogueNumber(nav.index + 1), total: catalogueNumber(nav.total) }} />

      <main ref={root} id="main" className="g-frame g-has-actionbar">
        <article className="g-work-page" aria-labelledby="g-work-title">
          {/* ── The wall ─────────────────────────────────────────────── */}
          <div className="g-wall">
            {w.image ? (
              <>
                <button ref={wallButton} type="button" className="g-wall-button" onClick={() => setViewing(true)} aria-label={`${tr(G.artwork.enlarge)}: ${w.title}`}>
                  <ArtworkImg className="g-wall-img" image={w.image} sizes="(max-width: 960px) 92vw, 60vw" alt={tr(w.image.alt)} fetchPriority="high" />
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
                  {w.artist &&
                    (w.artist.profilePath ? (
                      // The biography, with a way back to exactly this work (validated there against the exhibited ids).
                      <Link href={`${w.artist.profilePath}?werk=${w.id}#biografie`} className="g-label g-artist-link">{w.artist.name}</Link>
                    ) : (
                      <span className="g-label">{w.artist.name}</span>
                    ))}
                </div>
                <h1 id="g-work-title" className="g-title g-artwork-title">
                  <span className="g-sr">{catalogueNumber(w.order)} — </span>
                  {w.title}
                </h1>
                {w.titleTranslation && locale === 'en' && <p className="g-small" style={{ marginTop: 6 }}>{tr(w.titleTranslation)}</p>}
                {w.year && <p className="g-artwork-year">{w.year}</p>}
              </div>

              {/* The introduction belongs to the label: on a QR arrival it is the first thing
                  read after the title, and it says that the work has its own text below. */}
              {w.essay?.intro && (
                <div className="g-label-intro">
                  <p lang={langOf(w.essay.intro, locale)}>{tr(w.essay.intro)}</p>
                  {hasEssayBody && (
                    <a href="#zum-werk" className="g-link g-label-more">
                      <span className="g-label">{tr(G.artwork.essayMore)}</span>
                      <svg viewBox="0 0 10 14" width="10" height="14" aria-hidden="true"><path d="M5 0v12M1 8.5l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.1" /></svg>
                    </a>
                  )}
                </div>
              )}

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

        {/* ── Zum Werk: the curatorial texts, set like a page of a monograph ── */}
        {e && hasEssayBody && (
          <section ref={essaySection} id="zum-werk" className="g-essay" aria-labelledby="g-essay-heading">
            <h2 id="g-essay-heading" className="g-essay-head" data-reveal>
              <span className="g-label">{tr(G.artwork.essay)}</span>
              {e.subtitle && <span className="g-essay-subtitle" lang={langOf(e.subtitle, locale)}>{tr(e.subtitle)}</span>}
            </h2>
            <div className="g-essay-body" data-reveal>
              {e.narrative && <Prose text={e.narrative} />}
              {e.context && <Prose text={e.context} />}
              {e.closing && (
                <p className="g-essay-closing" lang={langOf(e.closing, locale)}>{tr(e.closing)}</p>
              )}
              {e.process && (
                <section className="g-essay-process" aria-labelledby="g-essay-process">
                  <h3 id="g-essay-process" className="g-label">{tr(G.artwork.essayProcess)}</h3>
                  <Prose text={e.process} />
                </section>
              )}
              {e.curatorial && <p className="g-essay-credit">{tr(G.artwork.essayCredit)}</p>}
            </div>
          </section>
        )}

        {/* ── The artist, after the reading: a quiet way into his story ── */}
        {w.artist?.profilePath && (
          <aside className="g-artist-entry" aria-label={tr(G.artwork.aboutArtist)} data-reveal>
            <span className="g-label g-label--quiet">{tr(G.artwork.aboutArtist)}</span>
            <Link href={`${w.artist.profilePath}?werk=${w.id}`} className="g-link g-story-primary">
              {w.artist.name}
              <Arrow />
            </Link>
            <span className="g-small">{tr(G.artwork.aboutArtistLink)}</span>
          </aside>
        )}

        {/* ── Further texts, only those that exist ──────────────────────── */}
        {(w.artistStatement || w.sections.length > 0 || w.quote || w.details.length > 0) && (
          <div className="g-texts">
            {w.artistStatement && (
              <figure className="g-text-row g-quote" data-reveal>
                <figcaption className="g-label" style={{ gridColumn: '1 / span 3' }}>{tr(G.artwork.artistStatement)}</figcaption>
                <blockquote className="g-title" lang={langOf(w.artistStatement.text, locale)}>„{tr(w.artistStatement.text)}“</blockquote>
                <p className="g-small" style={{ gridColumn: '3 / span 9' }}>{tr(w.artistStatement.attribution)}</p>
              </figure>
            )}
            {w.sections.map((sec) => (
              <section key={sec.key} className="g-text-row" data-reveal>
                <h2 className="g-label">{tr(SECTION_LABEL[sec.key])}</h2>
                <Prose text={sec.text} />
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
                    <ArtworkImg key={d.src} image={d} sizes="(max-width: 860px) 92vw, 40vw" alt={tr(d.alt)} loading="lazy" />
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

/** The language a text is actually shown in: English falls back to German where no translation exists. */
function langOf(t: Text, locale: 'de' | 'en'): 'de' | 'en' {
  return locale === 'en' && t.en ? 'en' : 'de';
}

function Prose({ text }: { text: Text }) {
  const { tr, locale } = useG();
  return (
    <div className="g-prose" lang={langOf(text, locale)}>
      {paragraphs(tr(text)).map((p) => <p key={p.slice(0, 32)}>{p}</p>)}
    </div>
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
