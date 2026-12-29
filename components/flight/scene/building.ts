/**
 * The house as geometry, built from HOUSE at runtime.
 *
 * Everything is one buffer drawn in one call. Each vertex carries a material
 * number and two spare values the shader reads (see shaders.ts), so there are
 * no per-material meshes, no model file to download and no lights to evaluate.
 */
import * as THREE from 'three';
import { HOUSE } from './calibration';

export const MAT = {
  plaster: 0,
  stone: 1,
  metal: 2,
  frame: 3,
  slate: 4,
  trim: 5,
  glow: 6,
  shop: 7,
  ground: 8,
} as const;

type V3 = [number, number, number];

export class Builder {
  private position: number[] = [];
  private normal: number[] = [];
  private uv: number[] = [];
  private info: number[] = [];

  /** Corners counter-clockwise seen from the front: bottom-left first. */
  quad(a: V3, b: V3, c: V3, d: V3, mat: number, seed = 0, uv = [0, 0, 1, 1]) {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    const [u0, v0, u1, v1] = uv;
    const corners: [V3, number, number][] = [
      [a, u0, v0], [b, u1, v0], [c, u1, v1],
      [a, u0, v0], [c, u1, v1], [d, u0, v1],
    ];
    for (const [p, s, t] of corners) {
      this.position.push(p[0], p[1], p[2]);
      this.normal.push(n[0] / l, n[1] / l, n[2] / l);
      this.uv.push(s, t);
      this.info.push(mat, seed);
    }
  }

  box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, mat: number, seed = 0) {
    this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], mat, seed);
    this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], mat, seed);
    this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], mat, seed);
    this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], mat, seed);
    this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], mat, seed);
    this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], mat, seed);
  }

  /** A rectangle in (s, t) with rectangular holes, mapped into space. */
  panel(
    [s0, s1, t0, t1]: number[],
    holes: readonly (readonly number[])[],
    at: (s: number, t: number) => V3,
    mat: number | ((s: number, t: number) => number)
  ) {
    const cuts = (lo: number, hi: number, list: number[]) =>
      Array.from(new Set([lo, ...list.filter((v) => v > lo && v < hi), hi])).sort((a, b) => a - b);
    const S = cuts(s0, s1, holes.flatMap((h) => [h[0], h[1]]));
    const T = cuts(t0, t1, holes.flatMap((h) => [h[2], h[3]]));
    for (let i = 0; i < S.length - 1; i += 1) {
      for (let j = 0; j < T.length - 1; j += 1) {
        const s = (S[i] + S[i + 1]) / 2;
        const t = (T[j] + T[j + 1]) / 2;
        if (holes.some((h) => s > h[0] && s < h[1] && t > h[2] && t < h[3])) continue;
        this.quad(at(S[i], T[j]), at(S[i + 1], T[j]), at(S[i + 1], T[j + 1]), at(S[i], T[j + 1]),
          typeof mat === 'number' ? mat : mat(s, t));
      }
    }
  }

  /** The four inner sides of an opening in the façade. */
  reveal([x0, x1, y0, y1]: readonly number[], z0: number, z1: number, mat: number) {
    this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], mat);
    this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], mat);
    this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], mat);
    this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], mat);
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.position, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.normal, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('info', new THREE.Float32BufferAttribute(this.info, 2));
    return g;
  }
}

const H = HOUSE;
const REVEAL = -0.3;
/** Hinged leaves start slightly behind the frame. */
const SASH = -0.17;

/** Clear openings of all sixteen windows: floor, bay, left/right, rectangle. */
function windows() {
  const list: { floor: number; bay: number; side: number; rect: number[] }[] = [];
  H.floors.forEach(([y0, y1], floor) =>
    H.bays.forEach((left, bay) => {
      for (const side of [0, 1]) {
        const x0 = left + side * (H.windowWidth + H.windowGap);
        list.push({ floor, bay, side, rect: [x0, x0 + H.windowWidth, y0, y1] });
      }
    })
  );
  return list;
}

const isHeroWindow = (w: { floor: number; bay: number; side: number }) =>
  w.floor === 1 && w.bay === 2 && w.side === 1;

function frameAround(b: Builder, [x0, x1, y0, y1]: number[], z: number, t: number, mat: number) {
  b.box(x0, x0 + t, y0, y1, z - 0.07, z, mat);
  b.box(x1 - t, x1, y0, y1, z - 0.07, z, mat);
  b.box(x0 + t, x1 - t, y1 - t, y1, z - 0.07, z, mat);
  b.box(x0 + t, x1 - t, y0, y0 + t, z - 0.07, z, mat);
}

function railing(b: Builder, from: V3, to: V3, height: number, step: number) {
  const dx = to[0] - from[0];
  const dz = to[2] - from[2];
  const length = Math.hypot(dx, dz);
  const n = Math.round(length / step);
  const y = from[1];
  for (let i = 0; i <= n; i += 1) {
    const x = from[0] + (dx * i) / n;
    const z = from[2] + (dz * i) / n;
    const r = i % 10 === 0 ? 0.022 : 0.009;
    b.box(x - r, x + r, y, y + height, z - r, z + r, MAT.metal);
  }
  const rail = (h: number, r: number) =>
    b.box(Math.min(from[0], to[0]) - r, Math.max(from[0], to[0]) + r, y + h - r, y + h + r,
      Math.min(from[2], to[2]) - r, Math.max(from[2], to[2]) + r, MAT.metal);
  rail(height, 0.025);
  rail(0.08, 0.014);
}

/** Front, right and left band around the house: cornices and eaves. */
function band(b: Builder, y0: number, y1: number, out: number, mat: number) {
  b.box(-out, H.width + out, y0, y1, -0.05, out, mat);
  b.box(H.width - 0.05, H.width + out, y0, y1, -H.depth - out, 0, mat);
  b.box(-out, 0.05, y0, y1, -H.depth - out, 0, mat);
}

export function buildHouse(): THREE.BufferGeometry {
  const b = new Builder();
  const all = windows();
  const front = (x: number, y: number): V3 => [x, y, 0];

  // ── Façade ─────────────────────────────────────────────────────────────
  const doorHole = [H.door[0], H.door[1], 0.3, 4.05];
  const shopHoles = H.shops.map(([a, c]) => [a, c, H.shop[0], H.shop[1]]);
  const holes = [...all.map((w) => w.rect), doorHole, ...shopHoles];
  b.panel([0, H.width, 0, H.eave], holes, front, (_x, y) => (y < 4.05 ? MAT.stone : MAT.plaster));

  for (const w of all) {
    const [x0, x1, y0, y1] = w.rect;
    b.reveal(w.rect, REVEAL, 0, MAT.plaster);
    b.box(x0 - 0.09, x1 + 0.09, y0 - 0.17, y0, -0.02, 0.17, MAT.trim);
    frameAround(b, w.rect, SASH + 0.05, 0.07, MAT.frame);
    if (isHeroWindow(w)) continue;
    const mid = (x0 + x1) / 2;
    const bar = y0 + (y1 - y0) * 0.64;
    b.box(mid - 0.045, mid + 0.045, y0 + 0.07, y1 - 0.07, SASH - 0.05, SASH + 0.03, MAT.frame);
    b.box(x0 + 0.07, x1 - 0.07, bar - 0.03, bar + 0.03, SASH - 0.05, SASH + 0.02, MAT.frame);
    // Lit rooms carry a positive seed, dark ones a negative one.
    const lit = w.floor === 1 || w.bay === 0;
    const seed = (0.15 + ((w.bay * 0.37 + w.side * 0.11 + w.floor * 0.29) % 0.8)) * (lit ? 1 : -1);
    b.quad([x0, y0, REVEAL], [x1, y0, REVEAL], [x1, y1, REVEAL], [x0, y1, REVEAL], MAT.glow, seed,
      w.side ? [0.5, 0, 1, 1] : [0, 0, 0.5, 1]);
  }

  // ── Pilasters, cornices, sconces ───────────────────────────────────────
  for (const [x0, x1] of H.pilasters) {
    b.box(x0, x1, H.cornice, H.eave, -0.02, 0.11, MAT.stone);
    const c = (x0 + x1) / 2;
    b.box(c - 0.12, c + 0.12, H.cornice + 0.16, H.cornice + 0.4, 0.1, 0.36, MAT.metal);
  }
  band(b, H.cornice - 0.1, H.cornice + 0.08, 0.3, MAT.metal);
  band(b, H.cornice - 0.24, H.cornice - 0.1, 0.16, MAT.plaster);
  band(b, H.eave - 0.32, H.eave - 0.16, 0.16, MAT.trim);
  band(b, H.eave - 0.16, H.eave, 0.28, MAT.trim);
  band(b, H.eave, H.eave + 0.14, 0.42, MAT.trim);

  // ── Shopfront ──────────────────────────────────────────────────────────
  shopHoles.forEach((rect, i) => {
    const [x0, x1, y0, y1] = rect;
    b.reveal(rect, -0.42, 0, MAT.metal);
    frameAround(b, [x0 - 0.07, x1 + 0.07, y0 - 0.09, y1 + 0.09], 0.1, 0.1, MAT.metal);
    const m = 0.1;
    b.quad([x0 - m, y0 - m, -0.42], [x1 + m, y0 - m, -0.42], [x1 + m, y1 + m, -0.42], [x0 - m, y1 + m, -0.42],
      MAT.shop, i, [i / 3, 0, (i + 1) / 3, 1]);
  });
  b.reveal(doorHole, -0.7, 0, MAT.stone);
  frameAround(b, doorHole, -0.55, 0.1, MAT.metal);
  const dm = (H.door[0] + H.door[1]) / 2;
  b.box(dm - 0.05, dm + 0.05, 0.3, 3.3, -0.62, -0.55, MAT.metal);
  b.box(H.door[0], H.door[1], 3.25, 3.36, -0.62, -0.55, MAT.metal);
  b.quad([H.door[0], 0.3, -0.7], [H.door[1], 0.3, -0.7], [H.door[1], 4.05, -0.7], [H.door[0], 4.05, -0.7], MAT.glow, 0.1);
  b.box(H.door[0] - 0.1, H.door[1] + 0.1, 0, 0.15, -0.4, 0.5, MAT.stone);
  b.box(H.door[0] - 0.1, H.door[1] + 0.1, 0.15, 0.3, -0.7, 0.2, MAT.stone);

  // ── Side and rear walls ────────────────────────────────────────────────
  const { width: W, depth: D } = H;
  b.quad([W, 0, 0], [W, 0, -D], [W, H.eave, -D], [W, H.eave, 0], MAT.plaster);
  b.quad([0, 0, -D], [0, 0, 0], [0, H.eave, 0], [0, H.eave, -D], MAT.plaster);
  b.quad([W, 0, -D], [0, 0, -D], [0, H.eave, -D], [W, H.eave, -D], MAT.plaster);
  b.box(W, W + 0.1, 0, H.eave, -0.85, 0.11, MAT.stone);
  b.box(W, W + 0.1, 0, H.eave, -D, -D + 0.6, MAT.stone);

  // ── The low wing with the terrace on it ────────────────────────────────
  const A1 = 22.97;
  b.box(W, A1, 0, 5.45, -2.4, 0, MAT.stone);
  b.box(W, A1 + 0.12, 5.45, 5.62, -2.5, 0.12, MAT.trim);
  b.quad([19.31, 0.08, 0.004], [20.23, 0.08, 0.004], [20.23, 3.67, 0.004], [19.31, 3.67, 0.004], MAT.metal);
  b.quad([21.05, 0.08, 0.004], [22.25, 0.08, 0.004], [22.25, 3.67, 0.004], [21.05, 3.67, 0.004], MAT.metal);
  frameAround(b, [21.05, 22.25, 0.08, 3.67], 0.06, 0.07, MAT.metal);
  b.box(21.62, 21.68, 0.08, 2.95, 0, 0.05, MAT.metal);
  b.box(21.05, 22.25, 2.92, 3, 0, 0.05, MAT.metal);
  railing(b, [W + 0.1, 5.62, 0.02], [A1, 5.62, 0.02], 0.6, 0.62);
  railing(b, [A1, 5.62, 0.02], [A1, 5.62, -2.4], 0.6, 0.62);

  // ── Mansard roof ───────────────────────────────────────────────────────
  const y0 = H.eave + 0.14;
  const y1 = H.roof;
  const L = 1.9;
  const R = W - 0.95;
  const F = -1.6;
  const B = -D + 1;
  const slopeZ = (y: number) => (F * (y - y0)) / (y1 - y0);
  const dormerHoles = H.dormers.map(([a, c]) => [a - 0.12, c + 0.12, y0, H.dormer[1] + 0.3]);
  // The straight part of the front slope, then its two raking ends.
  b.panel([L, R, y0, y1], dormerHoles, (x, y) => [x, y, slopeZ(y)], MAT.slate);
  b.quad([0, y0, 0], [L, y0, 0], [L, y1, F], [L, y1, F], MAT.slate);
  b.quad([R, y0, 0], [W, y0, 0], [R, y1, F], [R, y1, F], MAT.slate);
  b.quad([W, y0, 0], [W, y0, -D], [R, y1, B], [R, y1, F], MAT.slate);
  b.quad([0, y0, -D], [0, y0, 0], [L, y1, F], [L, y1, B], MAT.slate);
  b.quad([W, y0, -D], [0, y0, -D], [L, y1, B], [R, y1, B], MAT.slate);
  b.quad([L, y1, F], [R, y1, F], [R, y1, B], [L, y1, B], MAT.metal);
  b.box(L - 0.08, R + 0.08, y1 - 0.08, y1 + 0.06, F - 0.1, F + 0.08, MAT.trim);
  b.box(R - 0.1, R + 0.08, y1 - 0.08, y1 + 0.06, B, F, MAT.trim);
  railing(b, [L, y1, F], [R, y1, F], 0.85, 0.125);
  railing(b, [R, y1, F], [R, y1, B], 0.85, 0.125);
  railing(b, [L, y1, F], [L, y1, B], 0.85, 0.125);
  b.box(8.21, 13.19, y1, 20.4, -7.2, -4, MAT.plaster);
  b.box(8.08, 13.32, 20.4, 20.56, -7.3, -3.87, MAT.trim);

  // ── Dormers ────────────────────────────────────────────────────────────
  const [d0, d1] = H.dormer;
  const face = -0.22;
  H.dormers.forEach(([x0, x1], i) => {
    b.box(x0 - 0.24, x0, y0, d1 + 0.12, -1.7, face, MAT.metal);
    b.box(x1, x1 + 0.24, y0, d1 + 0.12, -1.7, face, MAT.metal);
    b.box(x0 - 0.24, x1 + 0.24, d1, d1 + 0.3, -1.7, face, MAT.metal);
    b.box(x0 - 0.42, x1 + 0.42, d1 + 0.3, d1 + 0.42, -1.75, face + 0.24, MAT.trim);
    b.box(x0 - 0.06, x1 + 0.06, y0, d0, -0.7, face + 0.04, MAT.trim);
    const hero = i === 2;
    const mid = (x0 + x1) / 2;
    const z = face - 0.08;
    frameAround(b, [x0, x1, d0, d1], z, 0.07, MAT.frame);
    b.box(mid - 0.06, mid + 0.06, d0, d1, z - 0.07, z, MAT.frame);
    for (const half of hero ? [0] : [0, 1]) {
      const c = half ? (mid + x1) / 2 : (x0 + mid) / 2;
      b.box(c - 0.045, c + 0.045, d0, d1, z - 0.06, z - 0.01, MAT.frame);
      const bar = d0 + (d1 - d0) * 0.68;
      b.box(half ? mid : x0, half ? x1 : mid, bar - 0.022, bar + 0.022, z - 0.05, z - 0.01, MAT.frame);
    }
    if (!hero) {
      b.quad([x0, d0, -0.62], [x1, d0, -0.62], [x1, d1, -0.62], [x0, d1, -0.62], MAT.glow, 0.35 + i * 0.13);
    }
    b.box(x0, x1, d1 - 0.02, d1, -0.7, z - 0.07, MAT.frame);
    railing(b, [x0 + 0.02, d0 + 0.02, face + 0.03], [x1 - 0.02, d0 + 0.02, face + 0.03], 0.86, 0.11);
  });

  return b.build();
}

/** Plane of each opening the camera passes through. Behind it lies the photograph. */
export const PORTAL_Z = { ii: -0.27, i: -0.4 } as const;

/** The two openings themselves, used as a mask for the rooms behind them. */
export function buildPortals(): Record<'ii' | 'i', THREE.BufferGeometry> {
  const make = ([x0, x1, y0, y1]: number[], z: number) => {
    const b = new Builder();
    b.quad([x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z], 0);
    return b.build();
  };
  const [x0, x1] = H.dormers[2];
  return {
    ii: make(windows().find(isHeroWindow)!.rect, PORTAL_Z.ii),
    i: make([x0, x1, H.dormer[0], H.dormer[1]], PORTAL_Z.i),
  };
}

/** One hinged leaf, its hinge at the local origin, reaching along +x or -x. */
function leaf(width: number, height: number, dir: 1 | -1, barAt: number) {
  const b = new Builder();
  const t = 0.055;
  const span = (a: number, c: number) => (dir === 1 ? [a, c] : [-c, -a]);
  const add = (a: number, c: number, y0: number, y1: number) => {
    const [x0, x1] = span(a, c);
    b.box(x0, x1, y0, y1, -0.05, 0.01, MAT.frame);
  };
  add(0, t, 0, height);
  add(width - t, width, 0, height);
  add(t, width - t, 0, t);
  add(t, width - t, height - t, height);
  add(t, width - t, height * barAt - 0.018, height * barAt + 0.018);
  return b.build();
}

export interface Leaf {
  geometry: THREE.BufferGeometry;
  hinge: V3;
  /** Sign of the rotation that swings it into the room. */
  swing: 1 | -1;
}

/** The two leaves of each window the flight passes through. */
export function buildLeaves(): { ii: Leaf[]; i: Leaf[] } {
  const make = (x0: number, x1: number, y0: number, y1: number, z: number, bar: number): Leaf[] => {
    const w = (x1 - x0) / 2;
    return [
      { geometry: leaf(w, y1 - y0, 1, bar), hinge: [x0, y0, z], swing: 1 },
      { geometry: leaf(w, y1 - y0, -1, bar), hinge: [x1, y0, z], swing: -1 },
    ];
  };
  const hero = windows().find(isHeroWindow)!.rect;
  const [dx0, dx1] = H.dormers[2];
  const mid = (dx0 + dx1) / 2;
  return {
    ii: make(hero[0] + 0.07, hero[1] - 0.07, hero[2] + 0.07, hero[3] - 0.07, SASH, 0.64),
    i: make(mid + 0.06, dx1 - 0.07, H.dormer[0] + 0.07, H.dormer[1] - 0.07, -0.31, 0.68),
  };
}

/** Soft light around everything lit: sconces, shop windows, lit windows. */
export function buildHalos(): THREE.BufferGeometry {
  const b = new Builder();
  const halo = (x: number, y: number, w: number, h: number, z: number, strength: number) =>
    b.quad([x - w, y - h, z], [x + w, y - h, z], [x + w, y + h, z], [x - w, y + h, z], 0, strength);
  for (const [x0, x1] of H.pilasters) halo((x0 + x1) / 2, H.cornice + 0.62, 1.15, 1.5, 0.42, 0.85);
  for (const [a, c] of H.shops) halo((a + c) / 2, 2.5, 3.3, 3.1, 0.3, 0.3);
  for (const w of windows()) {
    if (w.floor !== 1) continue;
    const [x0, x1, y0, y1] = w.rect;
    halo((x0 + x1) / 2, (y0 + y1) / 2, 1.25, 1.75, 0.2, 0.2);
  }
  for (const [a, c] of H.dormers) halo((a + c) / 2, 15.45, 2.2, 1.8, 0.1, 0.22);
  return b.build();
}

export function buildGround(): THREE.BufferGeometry {
  const b = new Builder();
  const s = 160;
  b.quad([-s, 0, s], [s, 0, s], [s, 0, -s], [-s, 0, -s], MAT.ground);
  return b.build();
}
