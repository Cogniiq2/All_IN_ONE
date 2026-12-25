'use client';

import Link from 'next/link';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { G } from '@/lib/gallery/copy';
import { paragraphs } from '@/lib/gallery/format';
import type { RegisterEntry } from '@/lib/gallery/register';
import type { ArtistPageVM, StoryWork } from '@/lib/gallery/artists/milan-marin/page-data';
import type { Region } from '@/lib/gallery/artists/milan-marin/story';
import { GalleryHeader, type HeaderSection } from '@/components/gallery/header';
import { EnquiryPanel } from '@/components/gallery/enquiry-panel';
import { Arrow, ArtworkImg, PortraitImg, useG, useReveals } from '@/components/gallery/primitives';
import { EntryText } from '@/components/gallery/register-entry';
import { Trace, TRAGOVI_QUERY, useScrollProgress, useStage } from '@/components/gallery/trace';

const ARTIST_PATH = '/gallery/milan-marin';
const ARCHIVE_PATH = `${ARTIST_PATH}/archiv`;
const WORK_ID = /^g26-\d{3}$/;

const SECTIONS: HeaderSection[] = [
  { href: '#biografie', label: G.artistPage.navBio },
  { href: '#stationen', label: G.artistPage.navMilestones },
  { href: '#bildwelten', label: G.artistPage.navWorks },
  { href: ARCHIVE_PATH, label: G.artistPage.navRecord },
];

type Tr = ReturnType<typeof useG>['tr'];
const fill = (s: string, title: string) => s.replace('{title}', title);
const recordHref = (e: RegisterEntry) => `${ARCHIVE_PATH}#${e.key}`;

/**
 * ══════════════════════════════════════════════════════════════════════════
 * "Spuren eines Lebens" — one continuous document.
 *
 * Opening · Biografie · Stationen (1996–2003) · Tragovi (2002 · 2003 · 2010) ·
 * Bildwelten (2016–2023) · Kuratorische Projekte · Bayreuth.
 *
 * Everything is in the server-rendered HTML; script adds only the trace's
 * progress, the Tragovi steps (wide, tall viewports with motion welcome) and
 * one painting's reveal. Nothing is pinned except the single word „Tragovi"
 * while its three dates pass — and not even that on phones or under reduced
 * motion.
 * ══════════════════════════════════════════════════════════════════════════
 */
export function ArtistStory({ vm }: { vm: ArtistPageVM }) {
  const { tr, locale } = useG();
  const root = useReveals<HTMLElement>([locale]);
  const stage = useStage();
  useLocaleAnchor(locale);
  const [asking, setAsking] = useState(false);
  const [from, setFrom] = useState<{ id: string; title: string } | null>(null);

  // The way back to the work a visitor came from: only an exhibited work's id is
  // accepted, and the link is built from it — never from a URL in the query.
  useEffect(() => {
    try {
      const id = new URLSearchParams(window.location.search).get('werk');
      if (id && WORK_ID.test(id)) setFrom(vm.returnable.find((w) => w.id === id) ?? null);
    } catch {
      /* no way back but the exhibition */
    }
  }, [vm.returnable]);

  const back = from
    ? { href: `/gallery/werke/${from.id}`, label: { de: fill(G.artistPage.backTo.de, from.title), en: fill(G.artistPage.backTo.en, from.title) } }
    : { href: '/gallery', label: G.artistPage.backExhibition };

  const a = vm.artist;
  const name = a.name.split(/\s+/);
  const last = name.pop();

  return (
    <>
      <a className="g-skip" href="#biografie">{tr(G.artistPage.skipStory)}</a>
      <GalleryHeader sections={SECTIONS} back={back} center={G.hero.artistPortrait} />

      <main ref={root} id="main" className="g-story" data-stage={stage ? 'on' : undefined}>
        {/* ── Opening ─────────────────────────────────────────────────── */}
        <section className="g-story-opening g-frame" aria-labelledby="g-story-name">
          <div className="g-story-opening-grid">
            <div className="g-story-opening-text">
              <p className="g-label g-label--quiet">{tr(G.artistPage.label)}</p>
              <h1 id="g-story-name" className="g-story-name">
                <span>{name.join(' ')}</span> <em>{last}</em>
              </h1>
              <p className="g-story-title">{tr(vm.title)}</p>
              <p className="g-story-facts">
                {a.birthDate && (
                  <span>
                    <span className="g-label g-label--quiet">{tr(G.artist.born)}</span> <span className="g-fact-value">{a.born?.year}</span>
                  </span>
                )}
                {a.livesAndWorks && (
                  <span>
                    <span className="g-label g-label--quiet">{tr(G.artist.livesAndWorks)}</span> <span className="g-fact-value">{a.livesAndWorks}</span>
                  </span>
                )}
              </p>
              <div className="g-story-opening-links">
                <a href="#biografie" className="g-link g-story-primary">
                  {tr(G.artistPage.readBio)}
                  <Arrow />
                </a>
                <a href="#bildwelten" className="g-link g-label g-label--quiet">
                  {tr(G.artistPage.toWorks)}
                </a>
              </div>
            </div>
            {a.portrait && (
              <figure className="g-story-portrait">
                <PortraitImg portrait={a.portrait} alt={tr(a.portrait.alt)} sizes="(max-width: 860px) 92vw, 40vw" loading="eager" fetchPriority="high" />
                {a.portrait.credit && <figcaption className="g-small">{a.portrait.credit}</figcaption>}
              </figure>
            )}
          </div>
          <Trace kind="rule" className="g-story-opening-rule" />
        </section>

        <Biography vm={vm} tr={tr} locale={locale} stage={stage} />
        <Early vm={vm} tr={tr} />
        <Tragovi vm={vm} tr={tr} />
        <Bodies vm={vm} tr={tr} />
        <Curatorial vm={vm} tr={tr} />
        <Bayreuth tr={tr} stage={stage} onEnquire={() => setAsking(true)} />
      </main>

      <EnquiryPanel open={asking} onClose={() => setAsking(false)} />
    </>
  );
}

/**
 * Changing the language mid-story keeps the reader on the same line: the
 * texts above differ in length between German and English, so the paragraph
 * at the top of the window is remembered while scrolling and put back in
 * place after the switch.
 */
/** Position in the document from layout offsets — unaffected by reveal transforms still in flight. */
function layoutTop(el: HTMLElement): number {
  let y = 0;
  for (let e: HTMLElement | null = el; e; e = e.offsetParent as HTMLElement | null) y += e.offsetTop;
  return y - window.scrollY;
}

function useLocaleAnchor(locale: string) {
  const anchor = useRef<{ el: HTMLElement; top: number } | null>(null);
  const first = useRef(true);
  useEffect(() => {
    let frame = 0;
    const pick = () => {
      frame = 0;
      const header = 64;
      for (const el of Array.from(document.querySelectorAll<HTMLElement>('#main :is(p, li, figure, h1, h2)'))) {
        const top = layoutTop(el);
        if (el.offsetHeight > 0 && top + el.offsetHeight > header + 8) {
          anchor.current = { el, top };
          return;
        }
      }
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(pick);
    };
    pick();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);
  useLayoutEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const a = anchor.current;
    if (!a || !a.el.isConnected) return;
    const delta = layoutTop(a.el) - a.top;
    if (Math.abs(delta) > 1) window.scrollBy({ top: delta, behavior: 'instant' as ScrollBehavior });
  }, [locale]);
}

/* ── Biografie: three passages, a caption beside each ─────────────────── */
function Biography({ vm, tr, locale, stage }: { vm: ArtistPageVM; tr: Tr; locale: 'de' | 'en'; stage: boolean }) {
  const a = vm.artist;
  const passages = a.biography ? paragraphs(tr(a.biography)) : [];
  const ref = useRef<HTMLOListElement>(null);
  const [active, setActive] = useState(0);

  // The caption of the passage being read is the one in ink — text scrolls naturally, nothing pins.
  useEffect(() => {
    const list = ref.current;
    if (!list || !stage) return;
    const rows = Array.from(list.querySelectorAll<HTMLElement>('[data-row]'));
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting) setActive(Number((e.target as HTMLElement).dataset.row));
      },
      { rootMargin: '-45% 0px -45% 0px' },
    );
    rows.forEach((r) => io.observe(r));
    return () => io.disconnect();
  }, [stage, passages.length]);

  const date = a.birthDate ? a.birthDate.split('-').reverse().join('.') : null;
  const captions = [
    <>
      {date && (
        <p className="g-bio-mark">
          <span className="g-label g-label--quiet">{tr(G.artistPage.bornOn)}</span>
          <time className="g-num" dateTime={a.birthDate}>{date}</time>
        </p>
      )}
      <p className="g-bio-place">{tr(G.artistPage.studies)}</p>
      <p className="g-small">{tr(G.artistPage.studiesDetail)}</p>
    </>,
    <>
      <p className="g-label g-label--quiet">{tr(G.artistPage.collections)}</p>
      <p className="g-small g-bio-list">{tr(G.artistPage.collectionPlaces)}</p>
    </>,
    <>
      <p className="g-bio-place">{tr(G.artistPage.umag)}</p>
      {a.role && <p className="g-small">{tr(a.role.text)}</p>}
    </>,
  ];

  if (passages.length === 0) return null;
  return (
    <section id="biografie" className="g-section g-frame g-bio" aria-labelledby="g-bio-h" style={{ scrollMarginTop: 'var(--g-header)' }}>
      <div className="g-section-head" data-reveal>
        <h2 id="g-bio-h" className="g-label">{tr(G.artistPage.bioLabel)}</h2>
        <span className="g-small g-bio-source">{tr(G.artistPage.bioSource)}</span>
      </div>
      <ol ref={ref} className="g-bio-rows" lang={locale}>
        {passages.map((p, i) => (
          <li key={i} data-row={i} className="g-bio-row" data-active={!stage || active === i ? 'true' : undefined}>
            {captions[i] && <aside className="g-bio-caption">{captions[i]}</aside>}
            <p className="g-story-prose" data-reveal>{p}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

/* ── 1996–2003 ─────────────────────────────────────────────────────────── */
function Early({ vm, tr }: { vm: ArtistPageVM; tr: Tr }) {
  const { lead, then } = vm.early;
  return (
    <section id="stationen" className="g-section g-frame g-early" aria-labelledby="g-early-h" style={{ scrollMarginTop: 'var(--g-header)' }}>
      <div className="g-section-head" data-reveal>
        <h2 id="g-early-h" className="g-label">{tr(G.artistPage.milestonesLabel)}</h2>
        <span className="g-small">{tr(G.artistPage.milestonesNote)}</span>
      </div>
      <div className="g-early-grid">
        <p className="g-early-year g-num" data-reveal aria-hidden="true">{lead.year}</p>
        <div className="g-early-lead" data-reveal>
          <p className="g-early-lead-text">
            <span className="g-sr">{lead.year}: </span>
            <EntryText e={lead} />
          </p>
          <Link href={recordHref(lead)} className="g-link g-label g-label--quiet">{tr(G.artistPage.inRecord)}</Link>
        </div>
        <ol className="g-entries g-early-then">
          {then.map((e, i) => (
            <Entry key={e.key} e={e} tr={tr} i={i} />
          ))}
        </ol>
      </div>
    </section>
  );
}

function Entry({ e, tr, i = 0 }: { e: RegisterEntry; tr: Tr; i?: number }) {
  return (
    <li className="g-entry" data-reveal style={{ ['--i' as string]: i }}>
      <span className="g-num g-entry-year">{e.year}</span>
      <p className="g-entry-body">
        <EntryText e={e} />
      </p>
      <Link href={recordHref(e)} className="g-link g-label g-label--quiet g-entry-link" aria-label={`${tr(G.artistPage.inRecord)}: ${e.year}`}>
        {tr(G.artistPage.inRecord)}
      </Link>
    </li>
  );
}

/* ── Tragovi: three dates on one line ─────────────────────────────────── */
function Tragovi({ vm, tr }: { vm: ArtistPageVM; tr: Tr }) {
  const { rows, work, detail } = vm.tragovi;
  // Its own gate: the sequence needs height for the sticky stage, not width — phones held upright run it too.
  const stage = useStage(TRAGOVI_QUERY);
  const first = rows[0].year;
  const span = Math.max(1, rows[rows.length - 1].year - first);
  // Each date sits where it falls in time: 2002 and 2003 close together, 2010 at the far end.
  const at = rows.map((r) => (r.year - first) / span);
  const track = useScrollProgress<HTMLDivElement>(stage, {
    from: 0.06,
    to: 1,
    hold: 0.2,
    stepOf: (p) => at.reduce((step, pos, i) => (p >= pos - 0.001 ? i : step), 0),
  });
  const gloss = rows[0].title?.gloss;

  return (
    <section id="tragovi" className="g-section g-tragovi" data-staged={stage ? 'on' : undefined} aria-labelledby="g-tragovi-h" style={{ scrollMarginTop: 'var(--g-header)' }}>
      <div ref={track} className="g-tragovi-track">
        <div className="g-tragovi-stage g-frame">
          <p className="g-label g-label--quiet">{tr(G.artistPage.tragoviLabel)}</p>
          <h2 id="g-tragovi-h" className="g-tragovi-word">
            <span>{rows[0].title?.original ?? 'Tragovi'}</span>
            {gloss && <span className="g-tragovi-gloss">{tr(gloss)}</span>}
          </h2>
          <div className="g-tragovi-line" aria-hidden="true">
            <Trace kind="dates" />
            {rows.map((r, i) => (
              <span key={r.key} className="g-tragovi-mark" data-i={i} style={{ left: `${at[i] * 100}%` }}>
                <span className="g-num">{r.year}</span>
              </span>
            ))}
          </div>
          <ol className="g-tragovi-venues">
            {rows.map((r, i) => (
              <li key={r.key} data-i={i} className="g-tragovi-venue">
                <span className="g-num">{r.year}</span>
                <span>
                  {r.venue ? tr(r.venue) : null}
                  {r.venue ? ', ' : null}
                  {tr(r.place)}
                </span>
                <Link href={recordHref(r)} className="g-link g-label g-label--quiet" aria-label={`${tr(G.artistPage.inRecord)}: Tragovi ${r.year}`}>
                  {tr(G.artistPage.inRecord)}
                </Link>
              </li>
            ))}
          </ol>
          <p className="g-tragovi-lead g-small">{tr(G.artistPage.tragoviLead)}</p>
        </div>
      </div>

      {work && (
        <div className="g-frame g-juxta">
          <p className="g-juxta-note g-small" data-reveal>{tr(G.artistPage.juxtaposition)}</p>
          <Detail work={work} region={detail} tr={tr} className="g-juxta-detail" vw={52} />
          <Whole work={work} tr={tr} className="g-juxta-whole" sizes="(max-width: 860px) 92vw, 30vw" />
        </div>
      )}
    </section>
  );
}

/* ── A detail: a labelled square of the photograph, never enlarged past its pixels ── */
function Detail({ work, region, tr, className, vw }: { work: StoryWork; region: Region; tr: Tr; className?: string; vw: number }) {
  const k = 1 / region.size;
  const style: CSSProperties = {
    width: `${k * 100}%`,
    left: `${-region.x * k * 100}%`,
    top: `${(-region.y * k * 100) / work.aspect}%`,
  };
  return (
    <figure className={`g-detail ${className ?? ''}`} data-reveal="mask">
      <span className="g-detail-frame">
        <span className="g-detail-img" style={style}>
          <ArtworkImg image={work.image} alt={fill(tr(G.artistPage.detailOf), work.title)} sizes={`(max-width: 860px) ${Math.round(92 * k)}vw, ${Math.round(vw * k)}vw`} loading="lazy" />
        </span>
      </span>
      <figcaption className="g-small g-figcap">
        <span className="g-label">{tr(G.artistPage.detail)}</span>
        <span>
          <i>{work.title}</i>
          {work.year && <>, <span className="g-num">{work.year}</span></>}
        </span>
      </figcaption>
    </figure>
  );
}

/* ── The whole work, undistorted, with its wall label and the way to its page ── */
function Whole({ work, tr, className, sizes, note, label = true }: { work: StoryWork; tr: Tr; className?: string; sizes: string; note?: string; label?: boolean }) {
  return (
    <figure className={`g-whole ${className ?? ''}`} data-reveal>
      <Link href={work.href} className="g-whole-link" tabIndex={-1} aria-hidden="true">
        <ArtworkImg image={work.image} alt="" sizes={sizes} loading="lazy" />
      </Link>
      <figcaption className="g-small g-figcap">
        {label && <span className="g-label">{tr(G.artistPage.whole)}</span>}
        <span>
          <i>{work.title}</i>
          {work.year && <>, <span className="g-num">{work.year}</span></>}
          {work.technique && <> · {tr(work.technique)}</>}
        </span>
        {note && <span className="g-figcap-note">{note}</span>}
        <Link href={work.href} className="g-link g-label">
          {tr(G.artistPage.viewWork)}
          <span className="g-sr">: {work.title}</span>
          <Arrow />
        </Link>
      </figcaption>
    </figure>
  );
}

/* ── 2016–2023: four encounters, four compositions ─────────────────────── */
function Bodies({ vm, tr }: { vm: ArtistPageVM; tr: Tr }) {
  const { rows, encounters } = vm.bodies;
  return (
    <section id="bildwelten" className="g-section g-frame g-bodies" aria-labelledby="g-bodies-h" style={{ scrollMarginTop: 'var(--g-header)' }}>
      <div className="g-section-head" data-reveal>
        <h2 id="g-bodies-h" className="g-label">{tr(G.artistPage.bodiesLabel)}</h2>
        <span className="g-num g-small">{rows[0].year}–{rows[rows.length - 1].year}</span>
      </div>
      <div className="g-bodies-intro">
        <p className="g-story-lead" data-reveal>{tr(G.artistPage.bodiesLead)}</p>
        <ol className="g-entries">
          {rows.map((e, i) => (
            <Entry key={e.key} e={e} tr={tr} i={i} />
          ))}
        </ol>
      </div>

      {encounters.map((enc) => {
        const note = tr(enc.note);
        switch (enc.form) {
          case 'opening-detail':
            return <Reveal key={enc.work.id} work={enc.work} region={enc.detail!} note={note} tr={tr} />;
          case 'horizon':
            return (
              <div key={enc.work.id} className="g-enc g-enc-horizon" style={{ ['--h' as string]: `${(enc.horizon ?? 0.5) * 100}%` }}>
                <Whole work={enc.work} tr={tr} label={false} className="g-enc-horizon-work" sizes="(max-width: 860px) 92vw, 52vw" />
                <div className="g-enc-horizon-side" data-reveal>
                  <Trace kind="rule" className="g-enc-horizon-rule" />
                  <p className="g-figcap-note">{note}</p>
                </div>
              </div>
            );
          case 'paired-detail':
            return (
              <div key={enc.work.id} className="g-enc g-enc-paired">
                <Detail work={enc.work} region={enc.detail!} tr={tr} className="g-enc-paired-detail" vw={30} />
                <Whole work={enc.work} tr={tr} className="g-enc-paired-whole" note={note} sizes="(max-width: 860px) 92vw, 52vw" />
              </div>
            );
          default:
            return (
              <div key={enc.work.id} className="g-enc g-enc-still">
                <Whole work={enc.work} tr={tr} label={false} note={note} sizes="(max-width: 860px) 92vw, 44vw" />
              </div>
            );
        }
      })}
    </section>
  );
}

/**
 * The page's one artwork reveal: the painting arrives showing its detail and
 * settles, once, into the whole — 1.6 s, never replayed, never on scroll. With
 * reduced motion or without script it is simply the whole painting.
 */
function Reveal({ work, region, note, tr }: { work: StoryWork; region: Region; note: string; tr: Tr }) {
  const k = 1 / region.size;
  const origin = `${(region.x / (1 - region.size)) * 100}% ${(region.y / (1 - region.size)) * 100}%`;
  return (
    <figure className="g-enc g-enc-reveal" data-reveal="zoom" style={{ ['--k' as string]: k, ['--o' as string]: origin }}>
      <Link href={work.href} className="g-enc-reveal-frame" tabIndex={-1} aria-hidden="true">
        <ArtworkImg image={work.image} alt="" sizes="(max-width: 860px) 92vw, 70vw" loading="lazy" className="g-enc-reveal-img" />
      </Link>
      <figcaption className="g-small g-figcap">
        <span className="g-label g-enc-reveal-state">
          <span className="g-enc-reveal-detail" aria-hidden="true">{tr(G.artistPage.detail)}</span>
          <span className="g-enc-reveal-whole">{tr(G.artistPage.whole)}</span>
        </span>
        <span>
          <i>{work.title}</i>
          {work.year && <>, <span className="g-num">{work.year}</span></>}
          {work.technique && <> · {tr(work.technique)}</>}
        </span>
        <span className="g-figcap-note">{note}</span>
        <Link href={work.href} className="g-link g-label">
          {tr(G.artistPage.viewWork)}
          <span className="g-sr">: {work.title}</span>
          <Arrow />
        </Link>
      </figcaption>
    </figure>
  );
}

/* ── Curatorial projects ───────────────────────────────────────────────── */
function Curatorial({ vm, tr }: { vm: ArtistPageVM; tr: Tr }) {
  return (
    <section id="kuratorisch" className="g-section g-frame g-curatorial" aria-labelledby="g-cur-h" style={{ scrollMarginTop: 'var(--g-header)' }}>
      <div className="g-section-head" data-reveal>
        <h2 id="g-cur-h" className="g-label">{tr(G.artistPage.curatorialLabel)}</h2>
      </div>
      <div className="g-bodies-intro">
        <p className="g-story-lead" data-reveal>{tr(G.artistPage.curatorialLead)}</p>
        <div>
          <ol className="g-entries">
            {vm.curatorial.map((e, i) => (
              <Entry key={e.key} e={e} tr={tr} i={i} />
            ))}
          </ol>
          <Link href={`${ARCHIVE_PATH}?kategorie=curatorial`} className="g-link g-label g-curatorial-all">
            {tr(G.artistPage.curatorialAll)}
            <Arrow />
          </Link>
        </div>
      </div>
    </section>
  );
}

/* ── Bayreuth: the trace comes to rest as a caption rule ─────────────────── */
function Bayreuth({ tr, stage, onEnquire }: { tr: Tr; stage: boolean; onEnquire: () => void }) {
  const ref = useScrollProgress<HTMLDivElement>(stage, { from: 0.95, to: 0.62 });
  return (
    <section id="bayreuth" className="g-section g-frame g-bayreuth" aria-labelledby="g-bay-h" style={{ scrollMarginTop: 'var(--g-header)' }}>
      <div ref={ref} className="g-bayreuth-inner">
        <Trace kind="caption" className="g-bayreuth-trace" />
        <div className="g-bayreuth-text">
          <p className="g-label g-label--quiet">{tr(G.artistPage.bayreuthLabel)}</p>
          <h2 id="g-bay-h" className="g-story-title g-bayreuth-title">{tr(G.artistPage.bayreuthTitle)}</h2>
          <p className="g-story-prose">{tr(G.artistPage.bayreuthBody)}</p>
          <div className="g-bayreuth-actions">
            <Link href="/gallery#werke" className="g-button">
              <span>{tr(G.artistPage.viewInBayreuth)}</span>
              <Arrow />
            </Link>
            <button type="button" className="g-link g-label" onClick={onEnquire}>
              {tr(G.artistPage.enquireVisit)}
              <Arrow />
            </button>
          </div>
          <Link href={ARCHIVE_PATH} className="g-link g-label g-label--quiet">{tr(G.artistPage.fullRecord)}</Link>
        </div>
      </div>
      <p className="g-small g-story-colophon">{tr(G.artistPage.editorialTitle)}</p>
    </section>
  );
}
