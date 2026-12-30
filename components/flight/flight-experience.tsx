'use client';

/**
 * Schulstraße 1, from the pavement into the living room.
 *
 * ── Two states of one page ───────────────────────────────────────────────
 * The server sends a complete, ordinary page: the drawing, then each apartment
 * with its picture, facts and buttons. That is also what stays when the visitor
 * prefers reduced motion or the browser has no WebGL. Only when neither is the
 * case does `data-live` turn the same elements into a pinned stage. No content
 * exists in one state and not the other.
 *
 * ── Who draws what ───────────────────────────────────────────────────────
 * The scene (./scene, loaded separately) draws everything outside the windows.
 * At the instant the camera comes to rest inside, its picture equals the
 * photograph laid out by CSS, so the <img> takes over unseen and shrinks into
 * the layout as real, sharp, accessible page content.
 *
 * Nothing here sets React state while scrolling, apart from the few moments the
 * chapter or the header colour changes.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { useI18n } from '@/lib/i18n';
import { getApartment, type Locale } from '@/lib/content/apartments';
import { factsFor } from '@/lib/content/property-facts';
import { propertyMediaFor } from '@/lib/content/property-media';
import { stayWords } from '@/lib/content/stay-path';
import {
  FLIGHT_DRAWING, FLIGHT_SHOP, IMAGE_WIDTHS, flightImage, flightStops, flightWords, type FlightStop,
} from '@/lib/content/flight';
import { LogoLockup } from '@/components/brand/logo';
import { LanguageToggle } from '@/components/shared/language-toggle';
import { BookingEntryButton } from '@/components/booking/booking-entry';
import { ClosingSection } from '@/components/home/closing-section';
import { useUnitFlow } from '@/components/units/unit-flow-context';
import { BEAT, LENGTH, STOPS, clamp01, ramp, smooth } from './scene/timeline';
import type { FlightEngine } from './scene/engine';
import styles from './flight.module.css';

/**
 * The scene and three.js, only ever in the browser. The check is settled at
 * build time, which keeps 130 KiB (gzip) out of the size-limited Worker.
 */
const loadEngine = () =>
  typeof window === 'undefined'
    ? Promise.reject<typeof import('./scene/engine')>(new Error('browser only'))
    : import('./scene/engine');

type Chapter = 'house' | 'ii' | 'i';

const srcSet = (base: string) => IMAGE_WIDTHS.map((w) => `${flightImage(base, w)} ${w}w`).join(', ');

export function FlightExperience() {
  const { locale } = useI18n();
  const root = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const sheet = useRef<HTMLImageElement>(null);
  const [live, setLive] = useState(false);
  const [dark, setDark] = useState(false);
  const [chapter, setChapter] = useState<Chapter>('house');

  useEffect(() => {
    const still = window.matchMedia('(prefers-reduced-motion: reduce)');
    const decide = () => setLive(!still.matches && supportsWebGL());
    decide();
    still.addEventListener('change', decide);
    return () => still.removeEventListener('change', decide);
  }, []);

  useEffect(() => {
    if (!live) return;
    const stop = fly({
      root: root.current!, stage: stage.current!, canvas: canvas.current!, sheet: sheet.current!,
      onDark: setDark, onChapter: setChapter, onFail: () => setLive(false),
    });
    return () => {
      stop();
      setDark(false);
    };
  }, [live]);

  const goTo = useCallback((to: Chapter) => {
    const el = root.current;
    if (!el) return;
    const track = el.offsetHeight - window.innerHeight;
    window.scrollTo({ top: el.offsetTop + (STOPS[to] / LENGTH) * track, behavior: 'smooth' });
  }, []);

  const w = flightWords;
  return (
    <>
      <div
        ref={root}
        className={styles.root}
        data-live={live || undefined}
        style={{ '--beats': LENGTH } as React.CSSProperties}
      >
        <div ref={stage} className={styles.stage}>
          <header className={styles.header} data-dark={dark || undefined}>
            <Link href="/" aria-label="BoLaGio — Home">
              <LogoLockup size="md" invert={dark} />
            </Link>
            <div className={styles.headerActions}>
              <LanguageToggle invert={dark} />
              <span className={styles.headerCta}>
                <BookingEntryButton invert={dark} className="!min-h-[42px] !py-2.5 !px-5 !text-[12px]" />
              </span>
            </div>
          </header>

          <canvas ref={canvas} className={styles.canvas} aria-hidden="true" />

          <section className={styles.intro} aria-labelledby="flight-title">
            {/* eslint-disable-next-line @next/next/no-img-element -- the scene measures this element */}
            <img
              ref={sheet}
              className={styles.drawing}
              src={FLIGHT_DRAWING.src}
              width={FLIGHT_DRAWING.width}
              height={FLIGHT_DRAWING.height}
              alt={FLIGHT_DRAWING.alt[locale]}
              decoding="async"
            />
            <div className={styles.introCopy} data-intro>
              <p className="eyebrow">{w.eyebrow[locale]}</p>
              <h1 id="flight-title" className={styles.title}>{w.title[locale]}</h1>
              <p className={styles.lede}>{(live ? w.lede : w.ledeStill)[locale]}</p>
            </div>
            <span className={styles.cue} data-intro aria-hidden="true">
              {w.scroll[locale]}
              <i />
            </span>
          </section>

          <div className={styles.ink} data-ink aria-hidden="true" />

          {flightStops.map((stop) => (
            <Stop key={stop.id} stop={stop} live={live} locale={locale} />
          ))}

          <nav className={styles.floors} data-dark={dark || undefined} aria-label={w.floors[locale]}>
            {[...flightStops].reverse().map((stop) => (
              <button key={stop.id} type="button" onClick={() => goTo(stop.id)}
                aria-current={chapter === stop.id ? 'step' : undefined}>
                <span>{stop.level[locale]}</span>
              </button>
            ))}
            <button type="button" onClick={() => goTo('house')}
              aria-current={chapter === 'house' ? 'step' : undefined}>
              <span>{w.house[locale]}</span>
            </button>
          </nav>
        </div>
      </div>

      <ClosingSection />
    </>
  );
}

/** One apartment: the picture the flight arrives in, and what there is to know. */
function Stop({ stop, live, locale }: { stop: FlightStop; live: boolean; locale: Locale }) {
  const { openBooking, openDetail } = useUnitFlow();
  const [room, setRoom] = useState(-1);
  const apartment = getApartment(stop.slug);
  if (!apartment) return null;

  // "Design - Apartment II · Premium Wohnung mit Terrasse"
  const [name, kind] = apartment.name[locale].split(' · ');
  const words = stayWords(stop.slug);
  const gallery = propertyMediaFor(stop.slug)?.all ?? [];
  const rooms = stop.rooms.flatMap((item) => {
    const image = gallery.find((g) => g.src.includes(`/${item.photo}-`));
    return image ? [{ ...item, image }] : [];
  });
  const titleId = `flight-${stop.id}`;

  return (
    <section className={styles.stop} data-stop={stop.id} aria-labelledby={titleId}>
      <div className={styles.slot} data-slot>
        <div className={styles.picture} data-picture>
          {/* eslint-disable-next-line @next/next/no-img-element -- must match the scene's crop exactly */}
          <img
            className={styles.photo}
            src={flightImage(stop.image.base, 1600)}
            srcSet={srcSet(stop.image.base)}
            sizes="100vw"
            width={stop.image.width}
            height={stop.image.height}
            alt={stop.image.alt[locale]}
            style={{ objectPosition: `${stop.scene.focus[0] * 100}% ${stop.scene.focus[1] * 100}%` }}
            loading={live ? 'eager' : 'lazy'}
            decoding="async"
          />
          <div className={styles.others} data-others>
            {rooms.map((item, i) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={item.photo} className={styles.photo} src={item.image.src}
                width={item.image.width} height={item.image.height} loading="lazy" decoding="async"
                alt={room === i ? `${item.label[locale]}, ${name}` : ''} data-on={room === i || undefined} />
            ))}
          </div>
        </div>
      </div>

      <div className={styles.panel} data-panel>
        <p className="eyebrow-on-dark">{stop.floor[locale]}</p>
        <h2 id={titleId} className={styles.name}>{name.replace(' - ', '-')}</h2>
        {kind && <p className={styles.kind}>{kind}</p>}
        <p className={styles.positioning}>{apartment.positioning[locale]}</p>
        <ul className={styles.facts}>
          {factsFor(stop.slug)?.highlights.map((fact) => <li key={fact.de}>{fact[locale]}</li>)}
        </ul>
        <div className={styles.actions}>
          <button type="button" className="cta-primary cta-primary-invert group" onClick={() => openBooking(apartment)}>
            {words.cta[locale]}
            <ArrowRight className="h-4 w-4 transition-transform duration-300 group-hover:translate-x-1" aria-hidden="true" />
          </button>
          <button type="button" className="cta-secondary cta-secondary-invert" onClick={() => openDetail(apartment, 'stay')}>
            {flightWords.details[locale]}
          </button>
        </div>
        <p className={styles.promise}>{words.promise[locale]}</p>
      </div>

      <div className={styles.tabs} data-panel role="group" aria-label={`${flightWords.roomsLabel[locale]}, ${name}`}>
        <button type="button" aria-pressed={room === -1} onClick={() => setRoom(-1)}>
          {flightWords.living[locale]}
        </button>
        {rooms.map((item, i) => (
          <button key={item.photo} type="button" aria-pressed={room === i} onClick={() => setRoom(i)}>
            {item.label[locale]}
          </button>
        ))}
      </div>
    </section>
  );
}

function supportsWebGL(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    // Only a question: give the context back at once, browsers allow few of them.
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return Boolean(gl);
  } catch {
    return false;
  }
}

interface Flight {
  root: HTMLElement;
  stage: HTMLElement;
  canvas: HTMLCanvasElement;
  sheet: HTMLImageElement;
  onDark: (dark: boolean) => void;
  onChapter: (chapter: Chapter) => void;
  onFail: () => void;
}

interface Box { left: number; top: number; width: number; height: number }

/** Connects scroll to scene and page. Returns the function that ends it. */
function fly({ root, stage, canvas, sheet, onDark, onChapter, onFail }: Flight): () => void {
  let engine: FlightEngine | null = null;
  let ended = false;
  let frame = 0;
  let last = 0;
  let t = 0;
  let drawn = -1;
  let dirty = true;
  let dark = false;
  let chapter: Chapter = 'house';
  const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
  let view = { width: 1, height: 1 };

  const pick = (selector: string) => stage.querySelector<HTMLElement>(selector)!;
  const intro = Array.from(stage.querySelectorAll<HTMLElement>('[data-intro]'));
  const ink = pick('[data-ink]');
  const stops = (['ii', 'i'] as const).map((id) => {
    const section = pick(`[data-stop="${id}"]`);
    const one = (s: string) => section.querySelector<HTMLElement>(s)!;
    return {
      id, section,
      slot: one('[data-slot]'), picture: one('[data-picture]'), others: one('[data-others]'),
      panels: Array.from(section.querySelectorAll<HTMLElement>('[data-panel]')),
      box: { left: 0, top: 0, width: 0, height: 0 } as Box,
      radius: 0,
    };
  });

  const target = () => {
    const track = root.offsetHeight - window.innerHeight;
    return clamp01((window.scrollY - root.offsetTop) / Math.max(1, track)) * LENGTH;
  };

  const measure = () => {
    view = { width: stage.clientWidth, height: stage.clientHeight };
    for (const stop of stops) {
      const base = stop.section.getBoundingClientRect();
      const r = stop.slot.getBoundingClientRect();
      stop.box = { left: r.left - base.left, top: r.top - base.top, width: r.width, height: r.height };
    }
    // offset* ignores the transform-free layout of the sheet; the stage is its offset parent.
    const phone = view.width < 768;
    engine?.resize(view.width, view.height,
      { left: sheet.offsetLeft, top: sheet.offsetTop, width: sheet.offsetWidth },
      Math.min(window.devicePixelRatio || 1, phone ? 2 : 1.75));
    dirty = true;
  };

  const paint = () => {
    // ── The page ──
    const away = smooth(t, 0.06, 0.6);
    for (const el of intro) {
      el.style.opacity = String(1 - away);
      el.style.transform = `translate3d(0, ${-28 * away}px, 0)`;
    }
    const waiting = engine === null;
    sheet.style.opacity = String(waiting ? 1 - ramp(t, 0.3, 0.8) : 1 - ramp(t, 0.02, 0.24));

    let covered = false;
    for (const stop of stops) {
      const second = stop.id === 'i';
      const arrive = second ? BEAT.arriveI : BEAT.arriveII;
      const open = second ? BEAT.openI : BEAT.openII;
      const leaves = second ? Infinity : BEAT.leaveII;
      const present = t >= arrive && t <= leaves;
      const e = present
        ? smooth(t, open[0], open[1]) * (second ? 1 : 1 - smooth(t, BEAT.closeII[0], BEAT.closeII[1]))
        : 0;
      // The hand-over: the photograph fades in over its identical twin.
      const shown = present ? ramp(t, arrive, arrive + 0.05) * (second ? 1 : 1 - ramp(t, leaves - 0.03, leaves)) : 0;
      stop.section.style.visibility = shown > 0 ? 'visible' : 'hidden';
      stop.picture.style.opacity = String(shown);
      if (shown === 0) continue;
      if (shown === 1) covered = true;

      const { box } = stop;
      const s = stop.picture.style;
      s.left = `${box.left * e}px`;
      s.top = `${box.top * e}px`;
      s.width = `${view.width + (box.width - view.width) * e}px`;
      s.height = `${view.height + (box.height - view.height) * e}px`;
      s.borderRadius = `calc(var(--radius-lg) * ${e.toFixed(3)})`;
      stop.others.style.opacity = String(ramp(e, 0.75, 0.98));

      const p = ramp(e, 0.88, 1);
      const usable = p > 0.5;
      for (const panel of stop.panels) {
        panel.style.setProperty('--p', p.toFixed(3));
        panel.toggleAttribute('inert', !usable);
      }
    }
    ink.style.opacity = covered ? '1' : '0';

    const nowDark = t > 0.72;
    if (nowDark !== dark) onDark((dark = nowDark));
    const nowIn: Chapter = t < 1.9 ? 'house' : t < 6.5 ? 'ii' : 'i';
    if (nowIn !== chapter) onChapter((chapter = nowIn));

    // ── The scene ──
    if (engine && !covered) engine.render(t, [pointer.x, pointer.y]);
    if (engine) canvas.style.opacity = '1';
  };

  const tick = (now: number) => {
    frame = 0;
    const dt = Math.min(0.05, (now - last) / 1000 || 0.016);
    last = now;
    // The camera has weight: it follows the scroll position, a little behind.
    const goal = target();
    t += (goal - t) * (1 - Math.exp(-dt * 7.5));
    if (Math.abs(goal - t) < 0.0006) t = goal;
    pointer.x += (pointer.tx - pointer.x) * (1 - Math.exp(-dt * 3));
    pointer.y += (pointer.ty - pointer.y) * (1 - Math.exp(-dt * 3));
    const drifting = Math.abs(pointer.tx - pointer.x) + Math.abs(pointer.ty - pointer.y) > 0.002;
    if (dirty || t !== drawn || drifting) {
      dirty = false;
      drawn = t;
      paint();
    }
    if (t !== goal || drifting) wake();
  };
  const wake = () => {
    if (!frame && !ended) frame = requestAnimationFrame(tick);
  };
  const rest = () => {
    last = performance.now();
    wake();
  };

  const onScroll = () => (frame ? undefined : rest());
  const onResize = () => {
    measure();
    rest();
  };
  const onPointer = (event: PointerEvent) => {
    if (event.pointerType !== 'mouse') return;
    pointer.tx = (event.clientX / window.innerWidth) * 2 - 1;
    pointer.ty = (event.clientY / window.innerHeight) * 2 - 1;
    // Only the open air moves with the pointer.
    if (t < 3.2 || (t > 6 && t < 8)) onScroll();
  };
  const onLost = (event: Event) => {
    event.preventDefault();
    onFail();
  };

  measure();
  t = target();
  rest();
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('pointermove', onPointer, { passive: true });
  canvas.addEventListener('webglcontextlost', onLost);
  const observer = new ResizeObserver(onResize);
  observer.observe(stage);

  const width = window.innerWidth * Math.min(2, window.devicePixelRatio || 1) > 1700 ? 2400 : 1600;
  const [two, one] = flightStops;
  loadEngine()
    .then(({ FlightEngine: Engine }) =>
      Engine.create(canvas, {
        drawing: FLIGHT_DRAWING.src,
        shop: FLIGHT_SHOP,
        ii: { ...two.scene, src: flightImage(two.image.base, width) },
        i: { ...one.scene, src: flightImage(one.image.base, width) },
      })
    )
    .then((made) => {
      if (ended) return made.dispose(!canvas.isConnected);
      engine = made;
      measure();
      rest();
    })
    .catch(() => {
      if (!ended) onFail();
    });

  return () => {
    ended = true;
    cancelAnimationFrame(frame);
    window.removeEventListener('scroll', onScroll);
    window.removeEventListener('pointermove', onPointer);
    canvas.removeEventListener('webglcontextlost', onLost);
    observer.disconnect();
    // Off the page for good, the canvas gives its context back. Still on it (reduced
    // motion switched on), it keeps the context: a lost one could not start again.
    engine?.dispose(!canvas.isConnected);
    // Hand every element back to the stylesheet.
    const touched = [canvas, sheet, ink, ...intro, ...stops.flatMap((s) => [s.section, s.picture, s.others, ...s.panels])];
    for (const el of touched) el.removeAttribute('style');
    for (const stop of stops) stop.panels.forEach((panel) => panel.removeAttribute('inert'));
  };
}
