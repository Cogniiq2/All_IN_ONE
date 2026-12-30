'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * The trace — Galerie 26's one moving line on the artist's page.
 *
 * A small family of hand-drawn hairlines, each an SVG path with
 * pathLength="1", so every segment draws by the same normalized dash
 * progress (--p, 0…1) whatever its length on screen. First a typeset rule,
 * then the link between three dates, then the edge of a detail, finally the
 * rule above a caption. Decorative only: aria-hidden, never focusable, never
 * a pointer target, always beside the art and the text, never across them.
 *
 * Without script, with reduced motion, in short or narrow viewports every
 * segment is simply complete (--p defaults to 1 in CSS).
 * ══════════════════════════════════════════════════════════════════════════
 */

/** Paths in a box 100 wide and VBH[kind] high; drawn at the element's real pixel size. */
const PATHS = {
  /** A printed rule — dead straight. */
  rule: 'M0 1 H100',
  /** The same rule, now a drawn line: a slight unevenness, endpoints on the grid. */
  dates: 'M0 5 C 9 4.4, 17 5.7, 27 5.1 S 46 4.2, 58 5.0 S 79 5.9, 88 4.9 S 97 4.8, 100 5',
  /** Down the margin, then along the top of a caption. */
  caption: 'M0.5 0 C 0.4 22, 0.7 48, 0.5 70 C 0.4 82, 1.6 86, 6 86 C 30 86.4, 64 85.6, 100 86',
} as const;

export type TraceKind = keyof typeof PATHS;

const VBH: Record<TraceKind, number> = { rule: 2, dates: 10, caption: 87 };

/**
 * The path at w × h pixels. Scaling the coordinates (not the drawing) keeps the stroke a true
 * 1 px hairline in every direction and lets pathLength normalise the dash exactly — with
 * `vector-effect: non-scaling-stroke` browsers measure dashes in screen space instead.
 */
function scaled(d: string, w: number, h: number, vbh: number): string {
  const sx = w / 100;
  const sy = h / vbh;
  let cmd = 'M';
  let axis = 0;
  return d.replace(/([MLHVCSQT])|(-?\d*\.?\d+)/g, (m, c: string | undefined) => {
    if (c) {
      cmd = c;
      axis = 0;
      return c;
    }
    const n = Number(m);
    if (cmd === 'H') return (n * sx).toFixed(2);
    if (cmd === 'V') return (n * sy).toFixed(2);
    const v = axis % 2 === 0 ? n * sx : n * sy;
    axis += 1;
    return v.toFixed(2);
  });
}

export function Trace({ kind, className }: { kind: TraceKind; className?: string }) {
  const ref = useRef<SVGSVGElement>(null);
  const [box, setBox] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([e]) => {
      const w = Math.round(e.contentRect.width);
      const h = Math.round(e.contentRect.height);
      if (w > 0 && h > 0) setBox((b) => (b && b.w === w && b.h === h ? b : { w, h }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const cls = `g-trace g-trace--${kind}${className ? ` ${className}` : ''}`;
  // Before measuring (and without script): the full line, scaled to fit, never dashed.
  if (!box) {
    return (
      <svg ref={ref} className={cls} viewBox={`0 0 100 ${VBH[kind]}`} preserveAspectRatio="none" aria-hidden="true" focusable="false">
        <path d={PATHS[kind]} vectorEffect="non-scaling-stroke" />
      </svg>
    );
  }
  return (
    <svg ref={ref} className={cls} data-measured="" viewBox={`0 0 ${box.w} ${box.h}`} aria-hidden="true" focusable="false">
      <path d={scaled(PATHS[kind], box.w, box.h, VBH[kind])} pathLength={1} />
    </svg>
  );
}

/** Where the scroll-tied choreography runs: wide, tall enough, motion welcome. Mirrors the CSS. */
export const STAGE_QUERY = '(min-width: 1024px) and (min-height: 680px) and (prefers-reduced-motion: no-preference)';

/**
 * The Tragovi sequence also runs on phones and tablets held upright: it needs
 * height for its sticky stage, not width. Landscape phones (under 560 px tall)
 * and reduced motion keep the plain list.
 */
export const TRAGOVI_QUERY =
  '(prefers-reduced-motion: no-preference) and (min-width: 1024px) and (min-height: 680px), ' +
  '(prefers-reduced-motion: no-preference) and (max-width: 1023px) and (min-height: 560px)';

/** True once mounted in a viewport where the staged choreography runs; follows resizes and zoom. */
export function useStage(query: string = STAGE_QUERY): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(query);
    const update = () => setOn(mq.matches);
    update();
    mq.addEventListener?.('change', update);
    return () => mq.removeEventListener?.('change', update);
  }, [query]);
  return on;
}

/**
 * Ties `--p` on an element to its own passage through the viewport:
 * 0 when its top reaches `from` (fraction of the viewport height from the
 * top), 1 when its bottom reaches `to`. Measurements are cached and renewed
 * only on resize; the scroll handler reads scrollY and schedules one frame.
 * The listener exists only while the element is near the viewport and only
 * while `enabled`. Reversing the scroll reverses the line — no replay, no lag.
 * `hold` keeps the final state for that fraction of the passage, so it can be read.
 * `stepOf` maps progress to a discrete step, written to `data-step` for CSS.
 */
export function useScrollProgress<T extends HTMLElement>(
  enabled: boolean,
  { from = 0.85, to = 0.5, hold = 0, stepOf }: { from?: number; to?: number; hold?: number; stepOf?: (p: number) => number } = {},
): RefObject<T> {
  const ref = useRef<T>(null);
  const stepFn = useRef(stepOf);
  stepFn.current = stepOf;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!enabled) {
      el.style.removeProperty('--p');
      return;
    }
    let top = 0;
    let height = 0;
    let vh = window.innerHeight;
    let vw = window.innerWidth;
    let frame = 0;
    let lastStep = -1;
    let active = false;

    const measure = () => {
      const r = el.getBoundingClientRect();
      top = r.top + window.scrollY;
      height = r.height;
      // A phone's address bar collapsing changes the height by ~50–120 px mid-scroll;
      // following it would make the progress twitch. Only a real change (rotation, a new
      // window size) moves the reference height.
      if (window.innerWidth !== vw || Math.abs(window.innerHeight - vh) > 160) {
        vh = window.innerHeight;
        vw = window.innerWidth;
      }
    };
    const apply = () => {
      frame = 0;
      const y0 = top - vh * from;
      const y1 = top + height - vh * to;
      const p = Math.min(1, Math.max(0, (window.scrollY - y0) / Math.max(1, (y1 - y0) * (1 - hold))));
      el.style.setProperty('--p', p.toFixed(4));
      const step = stepFn.current?.(p);
      if (step !== undefined && step !== lastStep) {
        lastStep = step;
        el.dataset.step = String(step);
      }
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(apply);
    };
    const remeasure = () => {
      measure();
      onScroll();
    };

    measure();
    apply();
    const io = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting && !active) {
          active = true;
          remeasure();
          window.addEventListener('scroll', onScroll, { passive: true });
        } else if (!e.isIntersecting && active) {
          active = false;
          window.removeEventListener('scroll', onScroll);
          remeasure(); // settle at 0 or 1 when leaving quickly
        }
      },
      { rootMargin: '25% 0px 25% 0px' },
    );
    io.observe(el);
    // Layout above can move the element (fonts, images, a language switch): re-measure on any size change.
    const ro = new ResizeObserver(remeasure);
    ro.observe(document.body);
    ro.observe(el);
    window.addEventListener('resize', remeasure);
    return () => {
      io.disconnect();
      ro.disconnect();
      window.removeEventListener('resize', remeasure);
      window.removeEventListener('scroll', onScroll);
      if (frame) cancelAnimationFrame(frame);
      el.style.removeProperty('--p');
      delete el.dataset.step;
    };
  }, [enabled, from, to, hold]);

  return ref;
}
