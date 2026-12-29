/**
 * The choreography, in one unit: a "beat" of scroll.
 *
 * Pure functions of one number. The scene and the page both read the same `t`,
 * so scrolling back plays everything backwards exactly.
 */
import { ARRIVAL, DRAWING } from './calibration';

/** Length of the whole sequence in beats. */
export const LENGTH = 9.9;

export const BEAT = {
  /** The camera is at rest inside, and the page takes over from the scene. */
  arriveII: 3.5,
  openII: [3.6, 4.3],
  closeII: [5.3, 5.85],
  leaveII: 5.9,
  arriveI: 8.4,
  openI: [8.5, 9.2],
} as const;

/** Where the floor buttons take the visitor. */
export const STOPS = { house: 0, ii: 4.75, i: LENGTH } as const;

export const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
export const ramp = (t: number, a: number, b: number) => clamp01((t - a) / (b - a));
export const smooth = (t: number, a: number, b: number) => {
  const x = ramp(t, a, b);
  return x * x * x * (x * (x * 6 - 15) + 10);
};

/** t, x, y, z, yaw, pitch, lens shift (1 = as drawn, 0 = centred) */
type Key = readonly [number, number, number, number, number, number, number];

const [px, py, pz] = DRAWING.position;
const [pitch, yaw] = DRAWING.rotation;
const { ii, i } = ARRIVAL;

const PATH_II: Key[] = [
  [0, px, py, pz, yaw, pitch, 1],
  [0.25, px, py, pz, yaw, pitch, 1],
  [1.15, 34.2, 4.4, 28.2, 0.55, 0.075, 0.42],
  [2.0, 23.4, 9.6, 20.4, 0.5, 0.055, 0.08],
  [2.7, 14.9, 11.9, 8.6, 0.25, 0.012, 0],
  [3.12, 12.86, 12.1, 2.0, 0.055, 0, 0],
  [BEAT.arriveII, ii[0], ii[1], ii[2], 0, 0, 0],
];

const PATH_I: Key[] = [
  [BEAT.leaveII, ii[0], ii[1], ii[2], 0, 0, 0],
  [6.3, 12.95, 12.15, 2.2, -0.02, 0.0, 0],
  [6.95, 15.6, 13.7, 9.8, 0.2, 0.035, 0],
  [7.55, 14.4, 15.75, 7.6, 0.22, 0.012, 0],
  [8.05, 12.66, 15.96, 1.7, 0.045, 0, 0],
  [BEAT.arriveI, i[0], i[1], i[2], 0, 0, 0],
];

/** Monotone cubic through the keys (Fritsch–Carlson): smooth, never overshoots. */
function sample(keys: Key[], t: number, c: number): number {
  const n = keys.length;
  if (t <= keys[0][0]) return keys[0][c];
  if (t >= keys[n - 1][0]) return keys[n - 1][c];
  let k = 0;
  while (t > keys[k + 1][0]) k += 1;
  const slope = (j: number) => (keys[j + 1][c] - keys[j][c]) / (keys[j + 1][0] - keys[j][0]);
  const tangent = (j: number) => {
    if (j === 0 || j === n - 1) return 0;
    const a = slope(j - 1);
    const b = slope(j);
    if (a * b <= 0) return 0;
    const ha = keys[j][0] - keys[j - 1][0];
    const hb = keys[j + 1][0] - keys[j][0];
    return (3 * (ha + hb)) / ((2 * hb + ha) / a + (hb + 2 * ha) / b);
  };
  const h = keys[k + 1][0] - keys[k][0];
  const x = (t - keys[k][0]) / h;
  const x2 = x * x;
  const x3 = x2 * x;
  return (
    (2 * x3 - 3 * x2 + 1) * keys[k][c] + (x3 - 2 * x2 + x) * h * tangent(k) +
    (-2 * x3 + 3 * x2) * keys[k + 1][c] + (x3 - x2) * h * tangent(k + 1)
  );
}

export interface Shot {
  position: [number, number, number];
  yaw: number;
  pitch: number;
  shift: number;
}

export function shotAt(t: number): Shot {
  const keys = t < (BEAT.arriveII + BEAT.leaveII) / 2 ? PATH_II : PATH_I;
  const v = (c: number) => sample(keys, t, c);
  return { position: [v(1), v(2), v(3)], yaw: v(4), pitch: v(5), shift: v(6) };
}

export interface Look {
  /** The flat drawing on the page, before the model takes over. */
  sheet: number;
  colour: number;
  night: number;
  lights: number;
  /** How far the leaves of each hero window stand open. */
  windowII: number;
  windowI: number;
  /** Lamplight → the photograph as taken. */
  gradeII: number;
  gradeI: number;
}

export function lookAt(t: number): Look {
  return {
    sheet: 1 - ramp(t, 0.02, 0.24),
    night: smooth(t, 0.3, 1.45),
    colour: smooth(t, 0.4, 1.8),
    lights: smooth(t, 0.85, 2.1),
    windowII: t < 4.6 ? smooth(t, 2.2, 3.05) : 1 - smooth(t, 6.35, 7.05),
    windowI: smooth(t, 7.0, 7.95),
    gradeII: t < 4.6 ? smooth(t, 2.95, BEAT.arriveII) : 1 - smooth(t, BEAT.leaveII, 6.45),
    gradeI: smooth(t, 7.9, BEAT.arriveI),
  };
}
