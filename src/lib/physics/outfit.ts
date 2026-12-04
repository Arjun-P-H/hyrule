/**
 * The plain outfit (docs/PHYSICS.md, "The plain outfit"): the hero without armor's knee-length tunic (its skirt below
 * the belt, a front flap and short sleeves) and its shoulder-length hair as skinned cloth: their cuts, and the frames of
 * the body they hang from, read off a hero block. capes.ts steps and draws them with the capes.
 */
import { HERO_SHAPE as P } from '../constants';
import { HERO_UNIFORM, J } from '../hero/rig';
import type { SkinCut } from './world';

/**
 * Where the plain outfit is cloth: on the `most` plain wearers nearest the hero within `range` m, each a tunic and its
 * hair. How far the tunic's points below the belt may stray from where they hang, a share of how far below the belt they
 * are (`reach`), how far off the legs it hangs (`clear`, m: its drape) and how thick it is (`thick`, m: drawn that far
 * off them at least); how far the hair's points may stray, a share of how far along its lock they are (`hairReach`; a
 * fringe's, short and off the brow, `fringeReach`: let stray as far, it streamed up and stretched 17 % running).
 */
export const OUTFIT = { most: 2, range: 30, reach: 1.2, clear: 0.02, thick: 0.01, hairReach: 1, fringeReach: 0.25 } as const;

/**
 * The tunic's cloth below the belt: its top row's height (under the belt), the skirt's hem's and the front flaps'
 * (m about the pelvis), how far round from the front the skirt begins each side (rad: it goes round the back, clear of
 * the thighs' swing), its columns and rows, and where round from the front each flap's three columns are (rad).
 */
export const TUNIC_CUT = { top: 0.05, hem: -0.41, flapHem: -0.43, open: 1.35, cols: 9, rows: 5, flap: [0.06, 0.73, 1.4] } as const;
/**
 * The tunic's surface's radius about its middle (0.01 m behind the pelvis) at height y above the pelvis, as the hero
 * shader draws it (hero.wgsl.ts heroMap): 0.132 m at 0.06 m up, flaring 0.08 m in each 0.375 m below.
 */
const tunicRim = (y: number): number => 0.132 + 0.08 * (0.06 - y) / 0.375;
/** How far out from the middle the thighs' tops reach at height y (the hero shader's: 0.078 m round each hip, 0.06 at the knee). */
function hipOut(y: number): number {
  const d = y + P.hipDrop;
  return d >= 0 ? P.hipW + Math.sqrt(Math.max(0, 0.078 ** 2 - d * d)) : P.hipW + 0.078 - 0.018 * Math.min(1, -d / P.thigh);
}
/** The skirt's column i's place round the body: rad from the front toward the right. */
const colAt = (i: number): number => TUNIC_CUT.open + (2 * Math.PI - 2 * TUNIC_CUT.open) * i / (TUNIC_CUT.cols - 1);
/** The skirt's point at column i, row j, at rest (the torso's frame: x right, y up, z forward from the pelvis): out over the hips, 8 mm off the tunic's surface. */
function skirtAt(i: number, j: number): number[] {
  const { top, hem, rows } = TUNIC_CUT, y = top + (hem - top) * j / (rows - 1), a = colAt(i);
  const rz = tunicRim(y) + 0.008, rx = Math.max(tunicRim(y), hipOut(y) + 0.015) + 0.008;
  return [rx * Math.sin(a), y, rz * Math.cos(a) - 0.01];
}
/**
 * A front flap's point at column i (of 3, from the middle of the front out), row j, at rest, on the right (`side` 1) or
 * the left (-1): round the front over its thigh to over the skirt's edge, 12 to 20 mm outside the skirt.
 */
function flapAt(side: number, i: number, j: number): number[] {
  const { top, flapHem, rows } = TUNIC_CUT, v = j / (rows - 1), y = top + (flapHem - top) * v, a = TUNIC_CUT.flap[i], e = 0.02 + 0.008 * v;
  const rz = tunicRim(y) + e, rx = Math.max(tunicRim(y), hipOut(y) + 0.015) + e;
  return [side * rx * Math.sin(a), y, rz * Math.cos(a) - 0.01];
}

/**
 * The body's frames clothes hang from, in a pose (12 numbers each: the frame's axes as columns, right, up, forward, then
 * its place, world m): the torso at the pelvis; each upper arm at its shoulder; the head; each thigh at its hip and
 * shin at its knee (pointing down it: its up from its foot to its top).
 */
export const FRAME = { torso: 0, armL: 1, armR: 2, head: 3, thighL: 4, thighR: 5, shinL: 6, shinR: 7, n: 8 } as const;

/** The legs, as the hero shader draws them (hero.wgsl.ts heroLeg): each its frame, its length (m) and how round it is at its top and its foot. */
export const LIMBS: readonly { f: number; len: number; top: number; foot: number }[] = [
  { f: FRAME.thighL, len: P.thigh, top: 0.078, foot: 0.06 }, { f: FRAME.thighR, len: P.thigh, top: 0.078, foot: 0.06 },
  { f: FRAME.shinL, len: P.shin, top: 0.06, foot: 0.052 }, { f: FRAME.shinR, len: P.shin, top: 0.06, foot: 0.052 },
];

const S = Math.SQRT1_2;
/** The frames' places at rest in the torso's frame at rest: their axes the torso's. */
const REST: number[][] = [
  [0, 0, 0], [-P.shoulderW, P.spine - P.shoulderDrop, 0], [P.shoulderW, P.spine - P.shoulderDrop, 0], [0, P.spine + P.neck, 0.025],
  [-P.hipW, -P.hipDrop, 0], [P.hipW, -P.hipDrop, 0], [-P.hipW, -P.hipDrop - P.thigh, 0], [P.hipW, -P.hipDrop - P.thigh, 0],
];

/** Block b's joint j (packHeroUniforms' layout, about a camera at (cx, cy, cz)) as frame f's place in pose o. */
function place(o: Float64Array, f: number, b: Float32Array, j: number, cx: number, cy: number, cz: number): void {
  o[12 * f + 9] = b[3 * j] + cx; o[12 * f + 10] = b[3 * j + 1] + cy; o[12 * f + 11] = b[3 * j + 2] + cz;
}

/**
 * Frame f: the torso's turned the shortest way from pointing along (rx, ry) in it (right, up: unit) to pointing from
 * joint `j0` to joint `j1`, put at j0: smooth however the bone swings but straight against that.
 */
function bone(o: Float64Array, f: number, b: Float32Array, j0: number, j1: number, rx: number, ry: number, cx: number, cy: number, cz: number): void {
  const ax = rx * o[0] + ry * o[3], ay = rx * o[1] + ry * o[4], az = rx * o[2] + ry * o[5];
  let bx = b[3 * j1] - b[3 * j0], by = b[3 * j1 + 1] - b[3 * j0 + 1], bz = b[3 * j1 + 2] - b[3 * j0 + 2];
  const l = Math.hypot(bx, by, bz) || 1;
  bx /= l; by /= l; bz /= l;
  const c = ax * bx + ay * by + az * bz, kx = ay * bz - az * by, ky = az * bx - ax * bz, kz = ax * by - ay * bx;
  for (let col = 0; col < 3; col++) {
    const vx = o[3 * col], vy = o[3 * col + 1], vz = o[3 * col + 2], d = 12 * f + 3 * col;
    if (c > -0.999) {
      // (Rodrigues' turn by k = a × b: v c + k × v + k (k · v) / (1 + c))
      const q = (kx * vx + ky * vy + kz * vz) / (1 + c);
      o[d] = vx * c + ky * vz - kz * vy + kx * q; o[d + 1] = vy * c + kz * vx - kx * vz + ky * q; o[d + 2] = vz * c + kx * vy - ky * vx + kz * q;
    } else {
      // (pointing against its rest: half a turn about the torso's forward)
      const fv = o[6] * vx + o[7] * vy + o[8] * vz;
      o[d] = 2 * fv * o[6] - vx; o[d + 1] = 2 * fv * o[7] - vy; o[d + 2] = 2 * fv * o[8] - vz;
    }
  }
  place(o, f, b, j0, cx, cy, cz);
}

/** Hero block b's frames (packHeroUniforms' layout, about a camera at (cx, cy, cz)) into pose o (FRAME.n × 12 numbers). */
export function poseOf(b: Float32Array, cx: number, cy: number, cz: number, o: Float64Array): void {
  const T = HERO_UNIFORM.torso, H = HERO_UNIFORM.head;
  for (let k = 0; k < 9; k++) { o[k] = b[T + k]; o[12 * FRAME.head + k] = b[H + k]; }
  place(o, FRAME.torso, b, J.pelvis, cx, cy, cz);
  place(o, FRAME.head, b, J.head, cx, cy, cz);
  // (an upper arm from pointing down and out at 45°; a leg from straight down)
  bone(o, FRAME.armL, b, J.shoulderL, J.elbowL, -S, -S, cx, cy, cz);
  bone(o, FRAME.armR, b, J.shoulderR, J.elbowR, S, -S, cx, cy, cz);
  bone(o, FRAME.thighL, b, J.hipL, J.kneeL, 0, -1, cx, cy, cz);
  bone(o, FRAME.thighR, b, J.hipR, J.kneeR, 0, -1, cx, cy, cz);
  bone(o, FRAME.shinL, b, J.kneeL, J.ankleL, 0, -1, cx, cy, cz);
  bone(o, FRAME.shinR, b, J.kneeR, J.ankleR, 0, -1, cx, cy, cz);
}

/** A grid of a cut: its first point, points across (round, for a tube) and down, row by row from the top. */
type Piece = { at: number; nx: number; ny: number; tube: boolean };
/**
 * The columns of a garment that drape over the legs (drape): each its points from its top (held) down, the way out from
 * the body each turns (2 numbers a column: x, z in the torso's frame, level), the panel each is in (columns that drape
 * together, as a stiff panel's do; -1: none), each joint's point (its own joint, on the torso, moved by the drape) or -1
 * for a joint that is its frame, how near the link down to each point comes to each leg as cut, over legs at rest
 * (LIMBS.length numbers a point, m less the leg's radius).
 */
type Drape = { cols: readonly Int32Array[]; out: Float32Array; panel: Int32Array; joint: Int32Array; cut: Float32Array };
/** A garment of the plain outfit: its cut, the pose's frame each of its joints is (FRAME), its pieces, and its drape. */
export type Garment = { cut: SkinCut; frames: readonly number[]; pieces: readonly Piece[]; drape: Drape | null };

/** A cut being made: its points and faces, then done (as SkinCut). */
class Cutter {
  shape: number[] = []; held: number[] = []; bone: number[] = []; weight: number[] = []; reach: number[] = []; stop: number[] = []; round: number[] = []; faces: number[] = [];
  pieces: Piece[] = []; own: number[] = []; cols: Int32Array[] = []; out: number[] = []; panel: number[] = [];
  get n(): number { return this.held.length; }
  /**
   * A point at (x, y, z) on frames w ([FRAME, weight] each), held or straying at most `reach` m, its back stop `stop` m
   * in and `round` m round; `own`: on a joint of its own (on the torso, moved by the drape).
   */
  point(x: number, y: number, z: number, held: boolean, w: [number, number][], reach: number, stop: number, round: number, own = false): void {
    const ws = w.filter((e) => e[1] > 1e-6);
    this.own.push(own ? 1 : 0);
    this.shape.push(x, y, z); this.held.push(held ? 1 : 0); this.reach.push(held ? 0 : reach); this.stop.push(stop); this.round.push(round);
    for (let s = 0; s < 4; s++) { this.bone.push(ws[s]?.[0] ?? 0); this.weight.push(ws[s]?.[1] ?? 0); }
  }
  /** The faces of the nx × ny grid from point `at` (round, for a tube), each wound to look along `out` at its middle. */
  grid(at: number, nx: number, ny: number, tube: boolean, out: (x: number, y: number, z: number) => number[]): void {
    const p = this.shape;
    for (let j = 0; j + 1 < ny; j++) for (let i = 0; i < (tube ? nx : nx - 1); i++) {
      const a = at + j * nx + i, b = at + j * nx + (i + 1) % nx, c = a + nx, d = b + nx;
      const e = [0, 1, 2].map((k) => p[3 * b + k] - p[3 * a + k]), g = [0, 1, 2].map((k) => p[3 * c + k] - p[3 * a + k]);
      const n = [e[1] * g[2] - e[2] * g[1], e[2] * g[0] - e[0] * g[2], e[0] * g[1] - e[1] * g[0]];
      const m = [0, 1, 2].map((k) => (p[3 * a + k] + p[3 * b + k] + p[3 * c + k] + p[3 * d + k]) / 4), o = out(m[0], m[1], m[2]);
      if (n[0] * o[0] + n[1] * o[1] + n[2] * o[2] >= 0) this.faces.push(a, b, c, b, d, c);
      else this.faces.push(a, c, b, b, c, d);
    }
    this.pieces.push({ at, nx, ny, tube });
  }
  /** A column that drapes: its points from its top down, turning out along (ux, 0, uz), in panel `panel` (-1: none). */
  column(pts: number[], ux: number, uz: number, panel = -1): void {
    this.cols.push(Int32Array.from(pts)); this.out.push(ux, uz); this.panel.push(panel);
  }
  /** The cut, its joints the frames its points are on, in order, then each point's of its own. */
  done(density: number, bend: number, passes: number, damping: number): Garment {
    const frames = [...new Set(this.bone.filter((_, q) => this.weight[q] > 0 && !this.own[q >> 2]))].sort((p, q) => p - q);
    const mine = this.own.flatMap((o, i) => (o ? [i] : [])), joint = Int32Array.from([...frames.map(() => -1), ...mine]);
    const bone = Uint8Array.from(this.bone, (f, q) => (this.own[q >> 2] ? (q & 3 ? 0 : frames.length + mine.indexOf(q >> 2)) : this.weight[q] > 0 ? frames.indexOf(f) : 0));
    // shortcut: a point's joint is one byte, so at most 256 joints a garment; widen bone if a garment ever has more
    if (joint.length > 256) throw new Error('outfit: more than 256 joints');
    frames.push(...mine.map(() => FRAME.torso));
    const cut: SkinCut = {
      shape: Float32Array.from(this.shape), faces: Int32Array.from(this.faces), held: Uint8Array.from(this.held),
      rest: Float32Array.from(frames.flatMap((f) => REST[f])), bone, weight: Float32Array.from(this.weight, (w, q) => (this.own[q >> 2] ? (q & 3 ? 0 : 1) : w)),
      reach: Float32Array.from(this.reach), stop: Float32Array.from(this.stop), round: Float32Array.from(this.round), density, bend, passes, damping,
    };
    if (!mine.length) return { cut, frames, pieces: this.pieces, drape: null };
    // shortcut: POS holds 64 columns; grow it if a garment ever drapes more
    if (this.cols.length > 64) throw new Error('outfit: more than 64 draped columns');
    // (each link's gaps as cut, over the legs at rest: the pose of the frames at their places at rest)
    const P = new Float64Array(FRAME.n * 12), gaps = new Float32Array(LIMBS.length * this.held.length), S = cut.shape;
    REST.forEach((r, f) => P.set([1, 0, 0, 0, 1, 0, 0, 0, 1, r[0], r[1], r[2]], 12 * f));
    legsOf(P);
    for (const col of this.cols) for (let j = 1; j < col.length; j++) {
      const i = col[j], q = col[j - 1];
      for (let k = 0; k < LIMBS.length; k++) gaps[LIMBS.length * i + k] = legGap(k, S[3 * q], S[3 * q + 1], S[3 * q + 2], S[3 * i] - S[3 * q], S[3 * i + 1] - S[3 * q + 1], S[3 * i + 2] - S[3 * q + 2]);
    }
    return { cut, frames, pieces: this.pieces, drape: { cols: this.cols, out: Float32Array.from(this.out), panel: Int32Array.from(this.panel), joint, cut: gaps } };
  }
}

/** The legs (LIMBS) in the torso's frame as last draped: each its top, then its foot (6 numbers). */
const LEGS = new Float64Array(6 * LIMBS.length);
/** Of each leg, how near a link may come (m, less its radius): OUTFIT.clear, or as near as it is cut or its top already is. */
const NEED = new Float64Array(LIMBS.length);

/**
 * How near (m) the segment from (px, py, pz) along (dx, dy, dz) comes to leg k (LEGS) less its radius there, its nearest
 * point by Ericson's segment-to-segment (Real-Time Collision Detection, 5.1.9).
 */
function legGap(k: number, px: number, py: number, pz: number, dx: number, dy: number, dz: number): number {
  const L = LIMBS[k], o = 6 * k, ex = LEGS[o + 3] - LEGS[o], ey = LEGS[o + 4] - LEGS[o + 1], ez = LEGS[o + 5] - LEGS[o + 2];
  const rx = px - LEGS[o], ry = py - LEGS[o + 1], rz = pz - LEGS[o + 2];
  const a = dx * dx + dy * dy + dz * dz, e = ex * ex + ey * ey + ez * ez, f = ex * rx + ey * ry + ez * rz, c = dx * rx + dy * ry + dz * rz, b = dx * ex + dy * ey + dz * ez;
  const den = a * e - b * b;
  let s = a > 1e-12 && den > 1e-12 ? Math.max(0, Math.min(1, (b * f - c * e) / den)) : 0, t = (b * s + f) / e;
  if (t < 0) { t = 0; s = a > 1e-12 ? Math.max(0, Math.min(1, -c / a)) : 0; } else if (t > 1) { t = 1; s = a > 1e-12 ? Math.max(0, Math.min(1, (b - c) / a)) : 0; }
  const qx = rx + dx * s - ex * t, qy = ry + dy * s - ey * t, qz = rz + dz * s - ez * t;
  return Math.sqrt(qx * qx + qy * qy + qz * qz) - (L.top + (L.foot - L.top) * t);
}

/** The legs a link may come near (NEAR, `near` of them), and the least, over them, of how much further a link from (px, py, pz) along (dx, dy, dz) is off each than it may come (NEED): below 0, too near one. */
const NEAR = new Int32Array(LIMBS.length);
let near = 0;
function linkGap(px: number, py: number, pz: number, dx: number, dy: number, dz: number): number {
  let m = Infinity;
  for (let q = 0; q < near; q++) { const k = NEAR[q]; m = Math.min(m, legGap(k, px, py, pz, dx, dy, dz) - NEED[k]); }
  return m;
}

/** Pose P's legs into LEGS, in its torso's frame. */
function legsOf(P: Float64Array): void {
  for (let k = 0; k < LIMBS.length; k++) {
    const L = LIMBS[k], f = 12 * L.f;
    for (let e = 0; e < 2; e++) {
      const wx = P[f + 9] - P[f + 3] * L.len * e - P[9], wy = P[f + 10] - P[f + 4] * L.len * e - P[10], wz = P[f + 11] - P[f + 5] * L.len * e - P[11];
      for (let c = 0; c < 3; c++) LEGS[6 * k + 3 * e + c] = P[3 * c] * wx + P[3 * c + 1] * wy + P[3 * c + 2] * wz;
    }
  }
}

/** Each column's bottom as draped so far (3 numbers a column), the columns draping together, and a link (LINK). */
const POS = new Float64Array(3 * 64), GROUP = new Int32Array(64);
/** A link as hung from: its way down (unit), its way out square to it (unit), its length. */
const LINK = new Float64Array(7);
/** The link of shape s (3 numbers a point) from point q down to point i, its column turning out along (ux, 0, uz), into LINK. */
function link(s: ArrayLike<number>, q: number, i: number, ux: number, uz: number): void {
  let ax = s[3 * i] - s[3 * q], ay = s[3 * i + 1] - s[3 * q + 1], az = s[3 * i + 2] - s[3 * q + 2];
  const len = Math.sqrt(ax * ax + ay * ay + az * az);
  ax /= len; ay /= len; az /= len;
  // (out from the body square to the link: turned toward it, the link swings out, then up)
  const dot = ax * ux + az * uz;
  let bx = ux - dot * ax, by = -dot * ay, bz = uz - dot * az;
  const bl = Math.sqrt(bx * bx + by * by + bz * bz) || 1;
  bx /= bl; by /= bl; bz /= bl;
  LINK[0] = ax; LINK[1] = ay; LINK[2] = az; LINK[3] = bx; LINK[4] = by; LINK[5] = bz; LINK[6] = len;
}
/** The top of the link being turned (LINK). */
const TOP = new Float64Array(3);
/** How much further than it may come (linkGap) the link in LINK from TOP turned out `u` rad is off the legs. */
function turnGap(u: number): number {
  const c = Math.cos(u) * LINK[6], s = Math.sin(u) * LINK[6];
  return linkGap(TOP[0], TOP[1], TOP[2], c * LINK[0] + s * LINK[3], c * LINK[1] + s * LINK[4], c * LINK[2] + s * LINK[5]);
}
/**
 * The least turn out (rad) that keeps column c's link j, hung from where its column is draped to so far (POS), as far off
 * the legs as it may come (NEED, with `clear`): steps of 0.15 rad, then halved 5 times; if none does, the turn that comes
 * least near. `into`: none for a link that comes into no leg.
 */
function linkTurn(D: Drape, s: ArrayLike<number>, c: number, j: number, clear: number, into: boolean): number {
  const col = D.cols[c], i = col[j], px = POS[3 * c], py = POS[3 * c + 1], pz = POS[3 * c + 2];
  link(s, col[j - 1], i, D.out[2 * c], D.out[2 * c + 1]);
  const ax = LINK[0], ay = LINK[1], az = LINK[2], len = LINK[6];
  TOP[0] = px; TOP[1] = py; TOP[2] = pz;
  if (into) {
    let m = Infinity;
    for (let k = 0; k < LIMBS.length; k++) m = Math.min(m, legGap(k, px, py, pz, len * ax, len * ay, len * az));
    if (m >= 0) return 0;
  }
  near = 0;
  for (let k = 0; k < LIMBS.length; k++) {
    const L = LIMBS[k], top = legGap(k, px, py, pz, 0, 0, 0);
    NEED[k] = Math.min(clear, D.cut[LIMBS.length * i + k], top) - 1e-9;
    // (only the legs it can come that near however it turns: its top no further than its length, the leg's taper and that)
    if (top - len - (L.top - L.foot) <= NEED[k]) NEAR[near++] = k;
  }
  if (!near || turnGap(0) >= 0) return 0;
  let best = -Infinity, u = 0;
  for (let k = 1; k <= 20; k++) {
    const v = 0.15 * k, g0 = turnGap(v);
    if (g0 >= 0) {
      let lo = v - 0.15;
      u = v;
      for (let h = 0; h < 5; h++) { const m = (lo + u) / 2; if (turnGap(m) >= 0) u = m; else lo = m; }
      return u;
    }
    if (g0 > best) { best = g0; u = v; }
  }
  return u;
}

/**
 * The tunic: the skirt (9 × 5, round the back from one side to the other, out over the hips) and the split front flap
 * (two flaps of 3 × 5, each round the front over its thigh, widening to the hem and over the skirt's edge), held at the
 * belt and draped below over the legs, each flap lifting as one over its thigh; the short sleeves (8 round × 3 each, on
 * their upper arms).
 */
export const TUNIC: Garment = (() => {
  const k = new Cutter(), { top, cols, rows } = TUNIC_CUT;
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const p = skirtAt(i, j);
    k.point(p[0], p[1], p[2], j === 0, [[FRAME.torso, 1]], OUTFIT.reach * (top - p[1]), 0.02 * j / (rows - 1), 1, j > 0);
  }
  k.grid(0, cols, rows, false, (x, _y, z) => [x, 0, z + 0.01]);
  for (let i = 0; i < cols; i++) k.column(Array.from({ length: rows }, (_, j) => j * cols + i), Math.sin(colAt(i)), Math.cos(colAt(i)));
  for (const side of [1, -1]) {
    const at = k.n;
    for (let j = 0; j < rows; j++) for (let i = 0; i < 3; i++) {
      const p = flapAt(side, i, j);
      k.point(p[0], p[1], p[2], j === 0, [[FRAME.torso, 1]], OUTFIT.reach * (top - p[1]), 0.02 * j / (rows - 1), 1, j > 0);
    }
    k.grid(at, 3, rows, false, (x, _y, z) => [x, 0, z + 0.01]);
    // (each flap lifts forward over its thigh as one)
    for (let i = 0; i < 3; i++) k.column(Array.from({ length: rows }, (_, j) => at + 3 * j + i), 0, 1, side > 0 ? 0 : 1);
  }
  for (const sd of [-1, 1]) {
    const at = k.n, f = sd < 0 ? FRAME.armL : FRAME.armR, R = REST[f], a = [sd * S, -S, 0], e2 = [-S, -sd * S, 0];
    for (let j = 0; j < 3; j++) {
      const s = [-0.01, 0.055, 0.12][j], rad = [0.064, 0.067, 0.071][j];
      for (let i = 0; i < 8; i++) {
        const t = 2 * Math.PI * i / 8, c = Math.cos(t), n = Math.sin(t);
        k.point(R[0] + a[0] * s + rad * n * e2[0], R[1] + a[1] * s + rad * n * e2[1], R[2] + rad * c, j === 0, [[f, 1]], [0, 0.02, 0.035][j], [0, 0.004, 0.006][j], 0.06);
      }
    }
    k.grid(at, 8, 3, true, (x, y, z) => {
      const d = [x - R[0], y - R[1], z - R[2]], l = d[0] * a[0] + d[1] * a[1];
      return [d[0] - a[0] * l, d[1] - a[1] * l, d[2]];
    });
  }
  return k.done(0.3, 0.002, 12, 0.15);
})();

/**
 * The hair's locks: each rooted on the hair's shell (the hero shader's, 0.122 m round (0, 0.022, −0.022) in the head's
 * frame) at `a` rad round from the face toward the right and `e` up, `len` m long and `w` wide.
 */
const LOCKS: readonly { a: number; e: number; len: number; w: number }[] = [
  // the back, low: from behind one ear to behind the other, to the shoulders
  ...[-0.9, -0.6, -0.3, 0, 0.3, 0.6, 0.9].map((d) => ({ a: Math.PI + d, e: -0.1, len: 0.2, w: 0.042 })),
  // the back, high: over the crown, lying over the low ones
  ...[-0.75, -0.37, 0, 0.37, 0.75].map((d) => ({ a: Math.PI + d, e: 0.45, len: 0.21, w: 0.048 })),
  // the sides, behind the ears
  ...[1.85, 2.2, -1.85, -2.2].map((a) => ({ a, e: 0.15, len: 0.19, w: 0.038 })),
  // the fringe: short locks off the brow, swept aside
  ...[-0.55, -0.2, 0.2, 0.55].map((a) => ({ a, e: 0.75, len: 0.075, w: 0.032 })),
];
/** The hair's shell in the head's frame (hero.wgsl.ts heroMap): its middle and radius. */
const HAIR_SHELL = { x: 0, y: 0.022, z: -0.022, r: 0.122 } as const;

/** The hair: LOCKS, each 2 across and 4 down from its root (held), on the head. */
export const HAIR: Garment = (() => {
  const k = new Cutter(), R = REST[FRAME.head], C = [HAIR_SHELL.x, HAIR_SHELL.y, HAIR_SHELL.z], r = HAIR_SHELL.r;
  const unit = (v: number[]) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return v.map((x) => x / l); };
  for (const L of LOCKS) {
    const at = k.n, ce = Math.cos(L.e), se = Math.sin(L.e), sa = Math.sin(L.a), ca = Math.cos(L.a), fringe = L.len < 0.1;
    const path = [[C[0] + (r + 0.004) * sa * ce, C[1] + (r + 0.004) * se, C[2] + (r + 0.004) * ca * ce]];
    // (down the shell from the root along its meridian, a fringe's swept aside; falling as it goes, kept 6 mm off the shell)
    let dir = unit([sa * se + (fringe ? 0.8 * Math.sign(sa) : 0), -ce, ca * se]);
    for (let s = 1; s < 4; s++) {
      const q = path[s - 1].map((x, d) => x + dir[d] * L.len / 3), o = [q[0] - C[0], q[1] - C[1], q[2] - C[2]], l = Math.hypot(o[0], o[1], o[2]);
      if (l < r + 0.006) for (let d = 0; d < 3; d++) q[d] = C[d] + o[d] * (r + 0.006) / l;
      path.push(q);
      const t = unit([q[0] - path[s - 1][0], q[1] - path[s - 1][1], q[2] - path[s - 1][2]]);
      dir = unit([t[0], t[1] - 0.5, t[2]]);
    }
    let hang = 0;
    for (let s = 0; s < 4; s++) {
      if (s) hang += Math.hypot(path[s][0] - path[s - 1][0], path[s][1] - path[s - 1][1], path[s][2] - path[s - 1][2]);
      const a = path[Math.max(0, s - 1)], b = path[Math.min(3, s + 1)], t = unit([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
      const n = unit([path[s][0] - C[0], path[s][1] - C[1], path[s][2] - C[2]]), x = unit([t[1] * n[2] - t[2] * n[1], t[2] * n[0] - t[0] * n[2], t[0] * n[1] - t[1] * n[0]]);
      const half = 0.5 * L.w * (1 - 0.4 * s / 3);
      for (const sd of [-1, 1]) {
        const p = path[s];
        k.point(R[0] + p[0] + sd * half * x[0], R[1] + p[1] + sd * half * x[1], R[2] + p[2] + sd * half * x[2], s === 0, [[FRAME.head, 1]], (fringe ? OUTFIT.fringeReach : OUTFIT.hairReach) * hang, 0, 0.1);
      }
    }
    k.grid(at, 2, 4, false, (x, y, z) => [x - R[0] - C[0], y - R[1] - C[1], z - R[2] - C[2]]);
  }
  return k.done(0.5, 0.0003, 14, 0.4);
})();

/**
 * Garment g's drape over the legs in pose P (FRAME.n × 12 numbers) from shape s (its points in the torso's frame, 3
 * numbers a point; as cut, or as it lies now): each of its points on a joint of its own moved from where s has it, into
 * `off` (3 numbers a point, the torso's frame; 0 for the rest). Each column hangs from its top, link by link as long and
 * pointing as in s, but a link that would come nearer a leg than OUTFIT.clear (or than it is cut to, or its top already
 * is) turned out from the body, about the level line square to it and its column's way out, the least that keeps it
 * off: so it lies over a thigh lifted, round the knee and down the shin, and hangs as cut past them. A panel's columns
 * turn together, link by link, as much as any of them must. The engine holds the cloth there by its back stops, so a leg
 * swung through the tunic lifts it ahead and never shuts it in behind. `clear`: how near a link may come (m, less the
 * leg's radius); `into`: only the links that come into a leg turned, out to `clear`, the rest left as they lie: so the
 * draw drapes the cloth as it lies over the legs as drawn, out to its thickness (capes.ts drawGarb; every link held off
 * as at the step, the breeze's hold of the cloth nearer than cut turned it out, the cloth stretched 6 % standing).
 */
export function drape(g: Garment, P: Float64Array, off: Float64Array, s: ArrayLike<number> = g.cut.shape, clear: number = OUTFIT.clear, into = false): void {
  off.fill(0);
  const D = g.drape;
  if (!D) return;
  legsOf(P);
  const cols = D.cols, at = POS;
  for (let a = 0; a < cols.length; a++) {
    // (a column alone, or the first of its panel with the rest of it)
    if (D.panel[a] >= 0 && D.panel.indexOf(D.panel[a]) !== a) continue;
    let n = 0;
    for (let c = a; c < cols.length; c++) if (c === a || (D.panel[a] >= 0 && D.panel[c] === D.panel[a])) {
      GROUP[n++] = c;
      const t = cols[c][0];
      at[3 * c] = s[3 * t]; at[3 * c + 1] = s[3 * t + 1]; at[3 * c + 2] = s[3 * t + 2];
    }
    for (let j = 1; j < cols[a].length; j++) {
      let u = 0;
      for (let m = 0; m < n; m++) u = Math.max(u, linkTurn(D, s, GROUP[m], j, clear, into));
      for (let m = 0; m < n; m++) {
        const c = GROUP[m], i = cols[c][j];
        link(s, cols[c][j - 1], i, D.out[2 * c], D.out[2 * c + 1]);
        const cu = Math.cos(u) * LINK[6], su = Math.sin(u) * LINK[6];
        at[3 * c] += cu * LINK[0] + su * LINK[3]; at[3 * c + 1] += cu * LINK[1] + su * LINK[4]; at[3 * c + 2] += cu * LINK[2] + su * LINK[5];
        off[3 * i] = at[3 * c] - s[3 * i]; off[3 * i + 1] = at[3 * c + 1] - s[3 * i + 1]; off[3 * i + 2] = at[3 * c + 2] - s[3 * i + 2];
      }
    }
  }
}
