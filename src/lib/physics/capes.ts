/**
 * Capes (docs/PHYSICS.md, "Capes"): a caped armor's cape as the engine's skinned cloth, hung from its wearer's torso as
 * the hero shader draws it, streaming out behind as it runs, kept off its back by the engine's back stops. The renderer
 * notes each wearer as it draws them (wearCape) and draws the cape on them as they stand then (drawCape); the session
 * steps the capes of the CAPE.most wearers nearest the hero between (Capes).
 * shortcut: one set of wearers for the page, so one session's capes; key them by session if two worlds ever draw.
 */
import { HERO_UNIFORM } from '../hero/rig';
import type { PhysicsWorld } from './world';

/**
 * A cape: nx × ny points, its top row held at the shoulders; `density` kg/m²; each point strays at most `reach` × its
 * hang below the top row from where it hangs, and its back stop is a ball of `round` m; worn by the `most` wearers
 * nearest the hero within `range` m drawn in the last `stale` draws (one not drawn for `prune` draws is forgotten);
 * hung afresh when its wearer moves more than `jump` m between draws; `passes` constraint passes a step, `damping` 1/s.
 */
export const CAPE = { nx: 5, ny: 8, density: 0.75, reach: 1.5, round: 0.4, range: 40, most: 8, stale: 3, prune: 60, jump: 1.5, passes: 8, damping: 0.1 } as const;

/**
 * Each caped armor's cape as the hero shader draws it (hero.wgsl.ts, heroCostume): its hem's height about the pelvis
 * (m), how much wider each side and further back it is, and its skirt's rim's height (below the waist the back stops
 * keep it off the skirt). Keyed by the armor's model in the hero block (combat/weapons.ts, ARMOR_MODEL: aether 4,
 * storm 5, tide 7, shadowveil 9), as numbers so this needs nothing from the armor's code (tests/physicsCapes.test.ts
 * checks them by name).
 */
const CAPED: Record<number, { hem: number; w: number; skirt: number }> = {
  4: { hem: -0.33, w: 0, skirt: -0.3 },
  5: { hem: -0.3, w: 0, skirt: -0.4 },
  7: { hem: -0.05, w: 0, skirt: -0.32 },
  9: { hem: -0.3, w: 0.05, skirt: -0.4 },
};
/** A cape's points where it hangs in its wearer's torso frame (x right, y up, z forward from the pelvis), how far each may stray from there, and its back stop's distance behind it. */
type Cut = { shape: Float32Array; reach: Float32Array; stop: Float32Array };
const cuts = new Map<number, Cut>();

function cutOf(model: number): Cut | null {
  const k = CAPED[model];
  if (!k) return null;
  let c = cuts.get(model);
  if (c) return c;
  const { nx, ny } = CAPE, n = nx * ny, shape = new Float32Array(n * 3), reach = new Float32Array(n), stop = new Float32Array(n);
  // (what it hangs over: the torso's shell, 0.165 m about its middle, down to the waist, then the skirt's cone out to
  // its rim, 0.03 m clear of it)
  const rim = 0.21 + (-k.skirt - 0.25) * 0.35;
  for (let j = 0; j < ny; j++) {
    const y = 0.37 + (k.hem - 0.37) * j / (ny - 1), half = 0.17 + k.w + 0.12 * (0.36 - y);
    const r = y >= 0.06 ? 0.165 : 0.132 + (rim - 0.132) * Math.min(1, (0.06 - y) / (0.06 - k.skirt)) + 0.03;
    for (let i = 0; i < nx; i++) {
      const p = j * nx + i, x = half * (2 * i / (nx - 1) - 1);
      const z = -0.23 - k.w - 0.18 * (0.36 - y) + 1.2 * x * x + 0.5 * Math.max(y - 0.25, 0);
      shape[3 * p] = x; shape[3 * p + 1] = y; shape[3 * p + 2] = z;
      // (2 cm off what it hangs over)
      stop[p] = Math.max(0, Math.hypot(x, z + 0.01) - r - 0.02);
      const u = 3 * (p - nx);
      reach[p] = j === 0 ? 0 : reach[p - nx] + CAPE.reach * Math.hypot(x - shape[u], y - shape[u + 1], z - shape[u + 2]);
    }
  }
  cuts.set(model, c = { shape, reach, stop });
  return c;
}

/** Armor `model`'s cape's points where it hangs in its wearer's torso frame (x right, y up, z forward from the pelvis, 3 numbers a point, row by row from the top); null for an armor with none. */
export function capeShape(model: number): Float32Array | null {
  return cutOf(model)?.shape ?? null;
}

/** A wearer's frame: its torso's axes (right, up, forward: 9 numbers) and its pelvis (world m). */
type Pose = { R: Float64Array; x: number; y: number; z: number };
/** A cape's points (world m) as the engine last stepped it, its armor, and the pose it hung from then. */
type Worn = { model: number; pts: Float64Array; pose: Pose };
/** A wearer the renderer draws: its armor, its pose then, the draw it was last seen in, and its cape (null: not cloth). */
type Wearer = { model: number; pose: Pose; seen: number; cape: Worn | null };
const wearers = new Map<Float32Array, Wearer>();
let draws = 0;
const pose = (): Pose => ({ R: new Float64Array(9), x: 0, y: 0, z: 0 });
const copy = (a: Pose, b: Pose): Pose => { a.R.set(b.R); a.x = b.x; a.y = b.y; a.z = b.z; return a; };

/**
 * The renderer drawing hero block `b` (packHeroUniforms' layout, relative to a camera at (cx, cy, cz)): noted for the
 * capes. True when its cape is cloth now: draw it by drawCape, not the shader's.
 */
export function wearCape(b: Float32Array, cx: number, cy: number, cz: number): boolean {
  const model = b[HERO_UNIFORM.dress + 3];
  if (!CAPED[model]) { wearers.delete(b); return false; }
  let w = wearers.get(b);
  if (!w) wearers.set(b, w = { model, pose: pose(), seen: draws, cape: null });
  const t = HERO_UNIFORM.torso, j = HERO_UNIFORM.joints, P = w.pose;
  for (let k = 0; k < 9; k++) P.R[k] = b[t + k];
  P.x = b[j] + cx; P.y = b[j + 1] + cy; P.z = b[j + 2] + cz;
  w.model = model; w.seen = draws;
  return w.cape !== null && w.cape.model === model;
}

/**
 * Block `b`'s cape into `out` (world m, 3 numbers a point, row by row from the top), carried with its wearer from where
 * it hung when last stepped to where it stands as last drawn. False (out untouched) when its cape is not cloth.
 */
export function drawCape(b: Float32Array, out: Float64Array): boolean {
  const w = wearers.get(b), c = w?.cape;
  if (!w || !c || c.model !== w.model) return false;
  const S = c.pose, T = w.pose, s = S.R, r = T.R, p = c.pts;
  for (let i = 0; i < p.length; i += 3) {
    const dx = p[i] - S.x, dy = p[i + 1] - S.y, dz = p[i + 2] - S.z;
    const a = s[0] * dx + s[1] * dy + s[2] * dz, u = s[3] * dx + s[4] * dy + s[5] * dz, f = s[6] * dx + s[7] * dy + s[8] * dz;
    out[i] = T.x + r[0] * a + r[3] * u + r[6] * f;
    out[i + 1] = T.y + r[1] * a + r[4] * u + r[7] * f;
    out[i + 2] = T.z + r[2] * a + r[5] * u + r[8] * f;
  }
  return true;
}

/** After each draw: the next begins, and a wearer not drawn for CAPE.prune draws is forgotten. */
export function capesFrame(): void {
  draws++;
  for (const [b, w] of wearers) if (draws - w.seen > CAPE.prune) wearers.delete(b);
}

/** Where a wearer was when drawn: the time (s, the engine's clock and what it had not stepped) and its pose. */
type Sample = { T: number; pose: Pose };
/**
 * A cape in the engine: its handle, its wearer and the draw it last took its pose from, its points, where its wearer
 * was when drawn since it last stepped (oldest first), and the pose it hangs from now.
 */
type Rec = { c: number; w: Wearer; seen: number; cape: Worn; hist: Sample[]; at: Pose };
/**
 * The wind over the land at (x, z) at `t` s: its x and z (m/s) into `out` (banners.ts breeze; handed in, so that the
 * renderer, which draws the capes, does not load the engine's modules with this one).
 */
type Wind = (x: number, z: number, t: number, out: number[]) => number[];
/**
 * How far (s) a cape's wearer is played back behind the engine's clock: the most a frame steps it (3 steps), so a step
 * never runs past where its wearer was last drawn.
 */
const LAG = 3 / 60;

/** The capes in one physics world. */
export class Capes {
  private worn = new Map<Float32Array, Rec>();
  private want: [number, Float32Array, Wearer][] = [];
  private spare: Sample[] = [];
  /** The engine's clock (s), and the steps this frame. */
  private t = 0;
  private k = 0;
  private R = new Float64Array(9);
  private gust = [0, 0];
  constructor(private world: PhysicsWorld, private wind: Wind) {}

  get count(): number { return this.worn.size; }

  /**
   * Before the engine's steps this frame, the hero at (x, z) world m: the CAPE.most wearers nearest it drawn of late
   * within CAPE.range wear capes (made, or dropped for a wearer gone or changed); where each was drawn since is noted,
   * with when; one moved more than CAPE.jump since its last is hung there at once.
   */
  frame(x: number, z: number): void {
    const want = this.want, now = this.t + this.world.behind;
    want.length = 0;
    for (const [b, w] of wearers) {
      const d = Math.hypot(w.pose.x - x, w.pose.z - z);
      if (draws - w.seen <= CAPE.stale && d <= CAPE.range) want.push([d, b, w]);
    }
    want.sort((p, q) => p[0] - q[0]);
    if (want.length > CAPE.most) want.length = CAPE.most;
    for (const [b, r] of this.worn) if (wearers.get(b) !== r.w || r.w.model !== r.cape.model || !want.some((e) => e[1] === b)) this.drop(b, r);
    for (const [, b, w] of want) {
      const r = this.worn.get(b) ?? this.add(b, w, now);
      if (r.seen === w.seen) continue;
      r.seen = w.seen;
      const h = r.hist, last = h[h.length - 1].pose, P = w.pose;
      if (Math.hypot(P.x - last.x, P.y - last.y, P.z - last.z) > CAPE.jump) {
        for (const s of h) this.spare.push(s);
        h.length = 0;
        copy(r.at, P);
        this.hang(r, true);
      }
      h.push(this.sample(now, P));
    }
    this.k = 0;
  }

  /** Before each engine step (`dt` s): each cape hung from where its wearer was LAG s before the step's end, and the wind on it there. */
  step(dt: number): void {
    this.t += dt;
    this.k++;
    const tau = this.t - LAG, g = this.gust, R = this.R;
    for (const r of this.worn.values()) {
      const h = r.hist;
      while (h.length > 1 && h[1].T <= tau) this.spare.push(h.shift()!);
      const a = h[0], A = a.pose, at = r.at;
      if (h.length > 1 && tau > a.T) {
        const B = h[1].pose, s = (tau - a.T) / (h[1].T - a.T);
        for (let i = 0; i < 9; i++) R[i] = A.R[i] + (B.R[i] - A.R[i]) * s;
        square(R, at.R);
        at.x = A.x + (B.x - A.x) * s; at.y = A.y + (B.y - A.y) * s; at.z = A.z + (B.z - A.z) * s;
      } else copy(at, A);
      this.hang(r, false);
      this.wind(at.x, at.z, this.t, g);
      this.world.capeWind(r.c, g[0], 0, g[1]);
    }
  }

  /** After the engine's steps: each cape's points as stepped, for drawing. */
  after(): void {
    if (this.k === 0) return;
    for (const r of this.worn.values()) {
      this.world.readCape(r.c, r.cape.pts);
      copy(r.cape.pose, r.at);
      r.w.cape = r.cape;
    }
  }

  /** Takes every cape out of the engine. */
  dispose(): void {
    for (const [b, r] of this.worn) this.drop(b, r);
  }

  private add(b: Float32Array, w: Wearer, now: number): Rec {
    const cut = cutOf(w.model)!, P = w.pose;
    const c = this.world.addCape(cut.shape, CAPE.nx, CAPE.ny, cut.reach, cut.stop, CAPE.round, CAPE.density, CAPE.passes, CAPE.damping, P.x, P.y, P.z);
    const r: Rec = { c, w, seen: w.seen, cape: { model: w.model, pts: new Float64Array(CAPE.nx * CAPE.ny * 3), pose: copy(pose(), P) }, hist: [this.sample(now, P)], at: copy(pose(), P) };
    this.hang(r, true);
    this.world.readCape(c, r.cape.pts);
    this.worn.set(b, r);
    w.cape = r.cape;
    return r;
  }

  private drop(b: Float32Array, r: Rec): void {
    this.world.removeCape(r.c);
    this.worn.delete(b);
    for (const s of r.hist) this.spare.push(s);
    if (r.w.cape === r.cape) r.w.cape = null;
  }

  private sample(T: number, P: Pose): Sample {
    const s = this.spare.pop() ?? { T: 0, pose: pose() };
    s.T = T;
    copy(s.pose, P);
    return s;
  }

  /** Hangs cape `r` from its pose `at` (`hard`: every point there at once, still). */
  private hang(r: Rec, hard: boolean): void {
    const P = r.at;
    this.world.skinCape(r.c, P.R, P.x, P.y, P.z, hard);
  }
}

/** The axes `a` (right, up, forward, near square) made square into `out`: right, up square to it, forward their cross. */
function square(a: Float64Array, out: Float64Array): void {
  let l = Math.hypot(a[0], a[1], a[2]) || 1;
  out[0] = a[0] / l; out[1] = a[1] / l; out[2] = a[2] / l;
  const d = out[0] * a[3] + out[1] * a[4] + out[2] * a[5];
  out[3] = a[3] - d * out[0]; out[4] = a[4] - d * out[1]; out[5] = a[5] - d * out[2];
  l = Math.hypot(out[3], out[4], out[5]) || 1;
  out[3] /= l; out[4] /= l; out[5] /= l;
  out[6] = out[1] * out[5] - out[2] * out[4]; out[7] = out[2] * out[3] - out[0] * out[5]; out[8] = out[0] * out[4] - out[1] * out[3];
}
