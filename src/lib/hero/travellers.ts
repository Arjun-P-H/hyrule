/**
 * Travellers: NPCs who walk the land with an apparent purpose. Each is the playable hero in one of five dresses
 * (characters.ts) with one carried accessory; no new meshes. The land is cut into cells of CELL metres, and a cell
 * holds at most one traveller: which of the five, and its loop of stops, are a pure function of the seed and the cell.
 * A traveller's place is a pure function of the seed and the real seconds since day 0, so every client that shares
 * the sky clock sees the same walk. Nothing is sent per traveller, and nothing here can be hit or talked to.
 * docs/TRAVELLERS.md has the decisions and checks.
 */
import { hash01 } from '../noise';
import { gradient, surfaceAt } from '../terrainMath';
import { pace } from '../sky/clock';
import { ARMOR_MODEL, SHIELD_MODEL } from '../combat/weapons';

/** Gear ids the rig draws on the back at peace (0: none). A bow shows only while aiming, so none is offered. */
type Kit = { shield: number; armor: number };

/** A stop at loop stop `at`, crouched or standing for `hold` seconds. */
type Beat = { at: number; crouch: boolean; hold: readonly [number, number] };

/** One of the five characters: its dress, gear, pace and the beats of its loop (the stops are placed per cell). */
type Kind = { name: string; dress: number; kit: Kit; pace: number; stops: number; beats: readonly Beat[] };

const KINDS: readonly Kind[] = [
  { name: 'Ashfen', dress: 0, kit: { shield: SHIELD_MODEL.wooden, armor: 0 }, pace: 1.3, stops: 3,
    beats: [{ at: 2, crouch: true, hold: [4, 5.5] }] },
  { name: 'Tallowmere', dress: 4, kit: { shield: 0, armor: ARMOR_MODEL.emberhide }, pace: 1.2, stops: 3,
    beats: [{ at: 1, crouch: true, hold: [4, 5] }, { at: 2, crouch: false, hold: [2.5, 3.5] }] },
  { name: 'Fernwhistle', dress: 2, kit: { shield: SHIELD_MODEL.bonehide, armor: 0 }, pace: 1.2, stops: 3,
    beats: [{ at: 0, crouch: true, hold: [4, 5] }, { at: 1, crouch: true, hold: [4, 5] }] },
  { name: 'Saltreach', dress: 1, kit: { shield: 0, armor: ARMOR_MODEL.duskplate }, pace: 1.5, stops: 3,
    beats: [{ at: 1, crouch: false, hold: [2.5, 3.5] }] },
  { name: 'Rushcairn', dress: 3, kit: { shield: SHIELD_MODEL.lid, armor: 0 }, pace: 1.1, stops: 4,
    beats: [{ at: 1, crouch: true, hold: [3.5, 4.5] }, { at: 2, crouch: false, hold: [2.5, 3.5] }] },
];

export const CELL = 100;                 // m: the side of a cell; a cell holds at most one traveller
export const MAX_TRAVELLER_SLOTS = 16;   // travellers drawn at once: the nearest in range
export const LOAD_RANGE = 320;           // m: cells whose centre is this close are compiled
export const UNLOAD_RANGE = 400;         // m: cells beyond this are dropped
const OCCUPIED = 0.7;                    // share of cells with a traveller (a loop may still fail to place)
const WANDER = 40;                       // m: a stop lies within this of its cell's centre
const DRAW_IN = 200;                     // m: a traveller appears within this of the camera
const DRAW_OUT = 240;                    // m: and stays drawn until this (hysteresis)

const MAX_SLOPE = 0.4;                            // ‖∇E‖ a walker takes
const CHECK_STEP = 2;                             // m between route samples
const MIN_LEG = 2;                                // m; shorter legs are degenerate
const REST: readonly [number, number] = [1.5, 3]; // s standing after every arrival
const DETOURS = [40, -40, 80, -80, 120, -120];    // m, offsets tried beside a leg's middle when the leg is blocked
const SNAP_STEP = 4;                              // m, radial step of the search for a valid stop
const SNAP_MAX = 60;                              // m

type Seg = {
  state: 'travel' | 'beat' | 'rest';
  t1: number;                                     // the segment ends at this second of the loop
  x0: number; z0: number; x1: number; z1: number;
  yaw: number;
  crouch: boolean;
  /** Ground, gx, gz at evenly spaced points from (x0, z0) to (x1, z1); a still segment repeats its stop. */
  samples: Float64Array;
};

export type Compiled = { name: string; dress: number; kit: Kit; pace: number; period: number; phase: number; segs: Seg[] };

export type Pose = {
  x: number; y: number; z: number; yaw: number; vx: number; vz: number;
  gx: number; gz: number; state: Seg['state']; crouch: boolean;
};

/** Ground, gx and gz at (x, z), the three values the rig reads; null if the point is wet or steep. */
function grip(x: number, z: number, seed: number): [number, number, number] | null {
  const [g, w] = surfaceAt(x, z, seed);
  if (g <= w) return null;
  const [gx, gz] = gradient(x, z, seed, 0.5);
  return Math.hypot(gx, gz) < MAX_SLOPE ? [g, gx, gz] : null;
}

/** The nearest gentle, dry point to (x0, z0) within SNAP_MAX, or null. */
function snap(x0: number, z0: number, seed: number): [number, number] | null {
  if (grip(x0, z0, seed)) return [x0, z0];
  for (let r = SNAP_STEP; r <= SNAP_MAX; r += SNAP_STEP) {
    const m = Math.max(8, Math.round((2 * Math.PI * r) / SNAP_STEP));
    for (let k = 0; k < m; k++) {
      const a = (k / m) * 2 * Math.PI;
      const x = x0 + r * Math.sin(a), z = z0 + r * Math.cos(a);
      if (grip(x, z, seed)) return [x, z];
    }
  }
  return null;
}

type Leg = { x0: number; z0: number; x1: number; z1: number; samples: Float64Array };

/** One straight piece of route, sampled, or null if it is shorter than MIN_LEG or any point is wet or steep. */
function legSample(ax: number, az: number, bx: number, bz: number, seed: number): Leg | null {
  const len = Math.hypot(bx - ax, bz - az);
  if (len < MIN_LEG) return null;
  const n = Math.max(1, Math.ceil(len / CHECK_STEP));
  const samples = new Float64Array(3 * (n + 1));
  for (let k = 0; k <= n; k++) {
    const p = grip(ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n, seed);
    if (!p) return null;
    samples.set(p, 3 * k);
  }
  return { x0: ax, z0: az, x1: bx, z1: bz, samples };
}

/** The route from a to b: the straight leg, or one detour through a point beside its middle (DETOURS, metres). */
function legs(ax: number, az: number, bx: number, bz: number, seed: number): Leg[] | null {
  const direct = legSample(ax, az, bx, bz, seed);
  if (direct) return [direct];
  const len = Math.hypot(bx - ax, bz - az);
  const mx = (ax + bx) / 2, mz = (az + bz) / 2;
  const px = -(bz - az) / len, pz = (bx - ax) / len;
  for (const d of DETOURS) {
    const x = mx + px * d, z = mz + pz * d;
    if (!grip(x, z, seed)) continue;
    const a = legSample(ax, az, x, z, seed);
    const b = a && legSample(x, z, bx, bz, seed);
    if (a && b) return [a, b];
  }
  return null;
}

/** A stop at (x, z): its samples repeat the arriving leg's last point, which is already checked. */
function still(state: 'beat' | 'rest', t1: number, x: number, z: number, yaw: number, crouch: boolean, last: Float64Array): Seg {
  return { state, t1, x0: x, z0: z, x1: x, z1: z, yaw, crouch, samples: Float64Array.from([...last, ...last]) };
}

/** The loop through the stops pts for kind t; h(salt) is the cell's hash for that salt. Null if a leg is wet or steep. */
function loop(t: Kind, pts: readonly (readonly [number, number])[], h: (salt: number) => number, seed: number): Compiled | null {
  const n = pts.length;
  const segs: Seg[] = [];
  let at = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const [ax, az] = pts[i], [bx, bz] = pts[j];
    const sub = legs(ax, az, bx, bz, seed);
    if (!sub) return null;
    let yaw = 0;
    for (const l of sub) {
      yaw = Math.atan2(l.x1 - l.x0, l.z1 - l.z0);
      at += Math.hypot(l.x1 - l.x0, l.z1 - l.z0) / t.pace;
      segs.push({ state: 'travel', t1: at, x0: l.x0, z0: l.z0, x1: l.x1, z1: l.z1, yaw, crouch: false, samples: l.samples });
    }
    const last = sub[sub.length - 1].samples.slice(-3);
    for (const b of t.beats) {
      if (b.at !== j) continue;
      at += b.hold[0] + (b.hold[1] - b.hold[0]) * h(10 + j);
      segs.push(still('beat', at, bx, bz, yaw, b.crouch, last));
    }
    at += REST[0] + (REST[1] - REST[0]) * h(30 + j);
    segs.push(still('rest', at, bx, bz, yaw, false, last));
  }
  return { name: t.name, dress: t.dress, kit: t.kit, pace: t.pace, period: at, phase: h(60) * at, segs };
}

/**
 * The traveller of cell (cx, cz) on this seed: its loop, or null if the cell is empty or a stop or leg cannot be
 * placed. The cell's hashes use salts 0–60 (the stop count is at most 4, so the salts never collide).
 */
export function compileCell(cx: number, cz: number, seed: number): Compiled | null {
  const h = (k: number) => hash01(cx, cz * 64 + k, seed);
  if (h(0) >= OCCUPIED) return null;
  const t = KINDS[Math.floor(h(1) * KINDS.length)];
  const ox = (cx + 0.5) * CELL, oz = (cz + 0.5) * CELL;
  const pts: [number, number][] = [];
  for (let i = 0; i < t.stops; i++) {
    const p = snap(ox + (2 * h(2 + 2 * i) - 1) * WANDER, oz + (2 * h(3 + 2 * i) - 1) * WANDER, seed);
    if (!p) return null;
    pts.push(p);
  }
  return loop(t, pts, h, seed);
}

/** Where a traveller is at real second T (any T; the loop repeats). Pure arithmetic on the compiled samples. */
export function poseAt(c: Compiled, T: number): Pose {
  const u = (((T + c.phase) % c.period) + c.period) % c.period;
  let k = 0;
  while (c.segs[k].t1 <= u) k++;
  const s = c.segs[k];
  const t0 = k ? c.segs[k - 1].t1 : 0;
  const moving = s.state === 'travel';
  const f = moving ? (u - t0) / (s.t1 - t0) : 0;
  const q = s.samples;
  const n = q.length / 3 - 1;
  const p = f * n;
  const i = Math.min(Math.floor(p), n - 1), w = p - i;
  const v = moving ? c.pace : 0;
  return {
    x: s.x0 + (s.x1 - s.x0) * f,
    y: q[3 * i] + (q[3 * i + 3] - q[3 * i]) * w,
    z: s.z0 + (s.z1 - s.z0) * f,
    yaw: s.yaw, vx: v * Math.sin(s.yaw), vz: v * Math.cos(s.yaw),
    gx: q[3 * i + 1] + (q[3 * i + 4] - q[3 * i + 1]) * w,
    gz: q[3 * i + 2] + (q[3 * i + 5] - q[3 * i + 2]) * w,
    state: s.state, crouch: s.crouch,
  };
}

/** Whether a traveller dist metres from the camera is drawn: it appears within DRAW_IN and stays until DRAW_OUT. */
export function drawn(wasDrawn: boolean, dist: number): boolean {
  return dist < (wasDrawn ? DRAW_OUT : DRAW_IN);
}

const DAY_STEPS = 1440;
/** Cumulative share of a game day's real time up to each step (the integral of 1/pace, so CUM[end] = 1). */
const CUM = (() => {
  const c = new Float64Array(DAY_STEPS + 1);
  for (let i = 0; i < DAY_STEPS; i++) c[i + 1] = c[i] + 1 / (DAY_STEPS * pace(((i + 0.5) / DAY_STEPS) * 24));
  for (let i = 0; i <= DAY_STEPS; i++) c[i] /= c[DAY_STEPS];
  return c;
})();

/**
 * Real seconds since day 0 for a sky-clock time, at the rate advanceClock runs. Differences between two times are
 * the real seconds between them; the origin is day 0, 00:00, which only the difference cancels.
 */
export function realSeconds(days: number, dayMinutes: number): number {
  const whole = Math.floor(days);
  const f = (days - whole) * DAY_STEPS;
  const i = Math.min(DAY_STEPS - 1, Math.floor(f));
  return dayMinutes * 60 * (whole + CUM[i] + (CUM[i + 1] - CUM[i]) * (f - i));
}
