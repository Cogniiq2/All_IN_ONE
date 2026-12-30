'use client';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * THE VIEWING ROOM — fullscreen, the work alone.
 *
 * A native modal <dialog> (focus trapped, page inert, Escape handled). The
 * image travels from its place on the wall to the centre of the room (a FLIP
 * transition on a wrapper, so it is the same picture moving, not a cut), and
 * travels back on close when its wall position is still on screen.
 *
 * Zoom 1–6×: buttons, + / − / 0 keys, wheel or trackpad at the cursor,
 * double-click or double-tap, and two-finger pinch. Drag or arrow keys pan
 * when zoomed; the work can never be pushed off screen. No filter, no
 * perspective, no colour change: the pixels are shown as photographed.
 * ══════════════════════════════════════════════════════════════════════════
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { G } from '@/lib/gallery/copy';
import type { ImageVM } from '@/lib/gallery/view';
import { useG } from '@/components/gallery/primitives';

const MIN = 1;
const MAX = 6;
const STEP = 1.6;

type T = { s: number; x: number; y: number };

export function Viewer({
  open,
  onClose,
  image,
  title,
  sourceRef,
}: {
  open: boolean;
  onClose: () => void;
  image: ImageVM;
  title: string;
  sourceRef: React.RefObject<HTMLElement>;
}) {
  const { tr } = useG();
  const dialog = useRef<HTMLDialogElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const flip = useRef<HTMLDivElement>(null);
  const img = useRef<HTMLImageElement>(null);
  const bg = useRef<HTMLDivElement>(null);
  const closeBtn = useRef<HTMLButtonElement>(null);
  const [t, setT] = useState<T>({ s: 1, x: 0, y: 0 });
  const tRef = useRef(t);
  tRef.current = t;
  const [shown, setShown] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [src, setSrc] = useState(image.src);
  const [touch, setTouch] = useState(false);

  const reduce = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /** The image box at rest (scale 1, no pan), in client coordinates. */
  // Measured from the layout box (offset*), which no transform affects — a
  // bounding rect taken mid-transition would give a wrong anchor and let the
  // work slide off its edges.
  const base = useCallback(() => {
    const el = img.current;
    const st = stage.current;
    if (!el || !st) return null;
    const sr = st.getBoundingClientRect();
    let left = el.offsetLeft;
    let top = el.offsetTop;
    for (let p = el.offsetParent as HTMLElement | null; p && p !== st; p = p.offsetParent as HTMLElement | null) {
      left += p.offsetLeft;
      top += p.offsetTop;
    }
    return { left: sr.left + left, top: sr.top + top, width: el.offsetWidth, height: el.offsetHeight };
  }, []);

  const clamp = useCallback(
    (next: T): T => {
      const b = base();
      if (!b) return next;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const w = b.width * next.s;
      const h = b.height * next.s;
      const x = w <= vw ? (b.width - w) / 2 : Math.min(-b.left, Math.max(vw - b.left - w, next.x));
      const y = h <= vh ? (b.height - h) / 2 : Math.min(-b.top, Math.max(vh - b.top - h, next.y));
      return { s: next.s, x, y };
    },
    [base]
  );

  /** Zoom to scale `s2`, keeping the client point (cx, cy) fixed under the pointer. */
  const zoomAt = useCallback(
    (s2: number, cx?: number, cy?: number) => {
      const b = base();
      if (!b) return;
      const cur = tRef.current;
      const s = Math.min(MAX, Math.max(MIN, s2));
      const px = (cx ?? window.innerWidth / 2) - b.left;
      const py = (cy ?? window.innerHeight / 2) - b.top;
      const x = px - (px - cur.x) * (s / cur.s);
      const y = py - (py - cur.y) * (s / cur.s);
      setT(clamp({ s, x, y }));
    },
    [base, clamp]
  );

  /* ── open ─────────────────────────────────────────────────────────────── */
  useEffect(() => {
    const d = dialog.current;
    if (!open || !d || d.open) return;
    setT({ s: 1, x: 0, y: 0 });
    setTouch(window.matchMedia('(pointer: coarse)').matches);
    d.showModal();
    document.documentElement.style.overflow = 'hidden';
    closeBtn.current?.focus({ preventScroll: true });

    const run = () => {
      setShown(true);
      const from = sourceRef.current?.getBoundingClientRect();
      const to = img.current?.getBoundingClientRect();
      if (reduce() || !from || !to || !flip.current || !bg.current) return;
      const sx = from.width / to.width;
      flip.current.animate(
        [{ transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${sx})` }, { transform: 'none' }],
        { duration: 520, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' }
      );
      bg.current.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 360, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', fill: 'both' });
    };
    // Wait for the image box to be laid out (it is cached: same src as the wall).
    if (img.current?.complete) requestAnimationFrame(run);
    else img.current?.addEventListener('load', () => requestAnimationFrame(run), { once: true });

    // The larger file, when there is one, replaces the wall-size image once loaded.
    if (image.hiRes && image.hiRes !== src) {
      const hi = new Image();
      hi.onload = () => setSrc(image.hiRes!);
      hi.src = image.hiRes;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Leaving the page with the browser's Back button unmounts this without close():
  // the scroll lock sits on <html> and would follow the visitor to every next page.
  useEffect(() => () => {
    document.documentElement.style.overflow = '';
  }, []);

  /* ── close ────────────────────────────────────────────────────────────── */
  const close = useCallback(() => {
    const d = dialog.current;
    const finish = () => {
      d?.close();
      document.documentElement.style.overflow = '';
      setShown(false);
      setT({ s: 1, x: 0, y: 0 });
      onClose();
      (sourceRef.current as HTMLElement | null)?.focus({ preventScroll: true });
    };
    const from = img.current?.getBoundingClientRect();
    const to = sourceRef.current?.getBoundingClientRect();
    const onScreen = to && to.bottom > 0 && to.top < window.innerHeight;
    if (reduce() || !flip.current || !bg.current || !from) return finish();
    const fade = bg.current.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 320, easing: 'cubic-bezier(0.65, 0, 0.35, 1)', fill: 'forwards' });
    if (tRef.current.s === 1 && onScreen && to) {
      const sx = to.width / from.width;
      flip.current.animate(
        [{ transform: 'none' }, { transform: `translate(${to.left - from.left}px, ${to.top - from.top}px) scale(${sx})` }],
        { duration: 420, easing: 'cubic-bezier(0.65, 0, 0.35, 1)', fill: 'forwards' }
      ).onfinish = () => {
        flip.current?.getAnimations().forEach((a) => a.cancel());
        fade.cancel();
        finish();
      };
    } else {
      flip.current.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 260, fill: 'forwards' }).onfinish = () => {
        flip.current?.getAnimations().forEach((a) => a.cancel());
        fade.cancel();
        finish();
      };
    }
  }, [onClose, sourceRef]);

  /* ── keyboard, Escape, resize ─────────────────────────────────────────── */
  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    const onCancel = (e: Event) => {
      e.preventDefault();
      close();
    };
    const onKey = (e: KeyboardEvent) => {
      const cur = tRef.current;
      if (e.key === '+' || e.key === '=') zoomAt(cur.s * STEP);
      else if (e.key === '-' || e.key === '_') zoomAt(cur.s / STEP);
      else if (e.key === '0') setT({ s: 1, x: 0, y: 0 });
      else if (cur.s > 1 && e.key.startsWith('Arrow')) {
        e.preventDefault();
        const d2 = 80;
        const dx = e.key === 'ArrowLeft' ? d2 : e.key === 'ArrowRight' ? -d2 : 0;
        const dy = e.key === 'ArrowUp' ? d2 : e.key === 'ArrowDown' ? -d2 : 0;
        setT(clamp({ s: cur.s, x: cur.x + dx, y: cur.y + dy }));
      }
    };
    const onResize = () => setT((cur) => clamp(cur));
    d.addEventListener('cancel', onCancel);
    d.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    return () => {
      d.removeEventListener('cancel', onCancel);
      d.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
    };
  }, [close, zoomAt, clamp]);

  /* ── pointer: drag, pinch, double-tap; wheel ──────────────────────────── */
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ dist: number; s: number; x: number; y: number; lastTap: number; moved: boolean }>({ dist: 0, s: 1, x: 0, y: 0, lastTap: 0, moved: false });

  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0022));
      zoomAt(tRef.current.s * factor, e.clientX, e.clientY);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAt]);

  const onPointerDown = (e: React.PointerEvent) => {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture.current;
    g.moved = false;
    if (pointers.current.size === 2) {
      const [a, b] = Array.from(pointers.current.values());
      g.dist = Math.hypot(a.x - b.x, a.y - b.y);
      g.s = tRef.current.s;
    }
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const prev = pointers.current.get(e.pointerId);
    if (!prev) return;
    const next = { x: e.clientX, y: e.clientY };
    pointers.current.set(e.pointerId, next);
    const g = gesture.current;
    if (pointers.current.size === 2) {
      const [a, b] = Array.from(pointers.current.values());
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      if (g.dist > 0) zoomAt(g.s * (dist / g.dist), (a.x + b.x) / 2, (a.y + b.y) / 2);
      g.moved = true;
    } else if (tRef.current.s > 1) {
      const dx = next.x - prev.x;
      const dy = next.y - prev.y;
      if (Math.abs(dx) + Math.abs(dy) > 0) {
        g.moved = true;
        setDragging(true);
        setT((cur) => clamp({ s: cur.s, x: cur.x + dx, y: cur.y + dy }));
      }
    }
  };
  const onPointerUp = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    setDragging(false);
    const g = gesture.current;
    if (pointers.current.size === 0 && !g.moved) {
      const now = performance.now();
      if (now - g.lastTap < 320) {
        // double-tap / double-click: toggle between the whole work and a close look
        zoomAt(tRef.current.s > 1 ? 1 : 2.5, e.clientX, e.clientY);
        g.lastTap = 0;
      } else g.lastTap = now;
    }
  };

  const pct = Math.round(t.s * 100);

  return (
    <dialog ref={dialog} className="g-viewer" data-open={shown} aria-label={`${tr(G.viewer.label)}: ${title}`} style={{ background: 'transparent' }}>
      <div ref={bg} aria-hidden="true" style={{ position: 'absolute', inset: 0, background: 'var(--g-night)' }} />
      <div
        ref={stage}
        className="g-viewer-stage"
        data-zoomed={t.s > 1}
        data-dragging={dragging}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <div ref={flip} style={{ transformOrigin: '0 0' }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- images are unoptimized site-wide; the exact intrinsic size is set */}
          <img
            ref={img}
            className="g-viewer-img"
            src={src}
            width={image.width}
            height={image.height}
            alt={title}
            draggable={false}
            style={{ transform: `translate(${t.x}px, ${t.y}px) scale(${t.s})`, transition: dragging || pointers.current.size > 1 ? 'none' : 'transform 260ms cubic-bezier(0.16, 1, 0.3, 1)' }}
          />
        </div>
      </div>

      <div className="g-viewer-bar g-viewer-bar--top">
        <span className="g-viewer-title">{title}</span>
        <button ref={closeBtn} type="button" className="g-close g-label" onClick={close} style={{ color: '#e9e6df' }}>
          {tr(G.viewer.close)}
          <svg viewBox="0 0 14 14" aria-hidden="true"><path d="M1 1l12 12M13 1L1 13" /></svg>
        </button>
      </div>

      <div className="g-viewer-bar g-viewer-bar--bottom">
        <span className="g-small">{touch ? tr(G.viewer.hintTouch) : tr(G.viewer.hint)}</span>
        <div className="g-viewer-tools" role="group" aria-label={tr(G.viewer.label)}>
          <button type="button" onClick={() => zoomAt(t.s / STEP)} disabled={t.s <= MIN} aria-label={tr(G.viewer.zoomOut)}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 8h12" /></svg>
          </button>
          <button type="button" className="g-viewer-zoom" onClick={() => setT({ s: 1, x: 0, y: 0 })} aria-label={tr(G.viewer.reset)}>
            {pct} %
          </button>
          <button type="button" onClick={() => zoomAt(t.s * STEP)} disabled={t.s >= MAX} aria-label={tr(G.viewer.zoomIn)}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 8h12M8 2v12" /></svg>
          </button>
        </div>
      </div>
      <p className="g-sr" aria-live="polite">{pct} %</p>
    </dialog>
  );
}
