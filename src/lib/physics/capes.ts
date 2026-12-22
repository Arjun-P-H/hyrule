/**
 * Clothes as the engine's skinned cloth (docs/PHYSICS.md, "Capes" and "The plain outfit"): a caped armor's cape, hung
 * from its wearer's torso as the hero shader draws it, streaming out behind as it runs, kept off its back by the
 * engine's back stops; and the plain outfit's tunic and hair (outfit.ts), on the torso as draped over the legs, the
 * upper arms and the head. The renderer notes each wearer as it draws them (wearGarb) and draws their clothes on them as they
 * stand then (drawGarb); the session steps the clothes of the wearers nearest the hero between (Capes).
 * shortcut: one set of wearers for the page, so one session's clothes; key them by session if two worlds ever draw.
 */
import { CHARACTERS } from '../hero/characters';
import { HERO_UNIFORM } from '../hero/rig';
import { FRAME, HAIR, LIMBS, OUTFIT, TUNIC, TUNIC_CUT, drape, poseOf, type Garment } from './outfit';
import type { PhysicsWorld } from './world';

/**
 * A cape: nx × ny points, its top row held at the shoulders; `density` kg/m²; each point strays at most `reach` × its
 * hang below the top row from where it hangs, and its back stop is a ball of `round` m; worn by the `most` wearers
 * nearest the hero within `range` m drawn in the last `stale` draws (one not drawn for `prune` draws is forgotten);
 * hung afresh when its wearer moves more than `jump` m between draws (any clothes); `passes` constraint passes a step,
 * `damping` 1/s.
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
/** A cape (Garment): its points where it hangs in its wearer's torso frame (x right, y up, z forward from the pelvis), on that frame alone, its top row held. */
const cuts = new Map<number, Garment>();

function cutOf(model: number): Garment | null {
  const k = CAPED[model];
  if (!k) return null;
  let c = cuts.get(model);
  if (c) return c;
  const { nx, ny } = CAPE, n = nx * ny, shape = new Float32Array(n * 3), reach = new Float32Array(n), stop = new Float32Array(n);
  const held = new Uint8Array(n), bone = new Uint8Array(n * 4), weight = new Float32Array(n * 4), faces: number[] = [];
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
      held[p] = j === 0 ? 1 : 0; weight[4 * p] = 1;
      // (wound so that its faces look away from its wearer: the back stop is behind the normal they make)
      if (i + 1 < nx && j + 1 < ny) faces.push(p, p + 1, p + nx, p + 1, p + nx + 1, p + nx);
    }
  }
  const cut = { shape, faces: Int32Array.from(faces), held, rest: new Float32Array(3), bone, weight, reach, stop, round: new Float32Array(n).fill(CAPE.round), density: CAPE.density, bend: 0.002, passes: CAPE.passes, damping: CAPE.damping };
  cuts.set(model, c = { cut, frames: [FRAME.torso], pieces: [{ at: 0, nx, ny, tube: false }], drape: null });
  return c;
}

/** Armor `model`'s cape's points where it hangs in its wearer's torso frame (x right, y up, z forward from the pelvis, 3 numbers a point, row by row from the top); null for an armor with none. */
export function capeShape(model: number): Float32Array | null {
  return cutOf(model)?.cut.shape ?? null;
}

/** Which of a wearer's clothes are cloth, as bits: its cape, the plain outfit's tunic, its hair (kind k: bit 1 << k). */
export const GARB = { cape: 1, tunic: 2, hair: 4 } as const;
/** The clothes of a wearer in armor `model` that can be cloth, by kind. */
const garments = (model: number): (Garment | null)[] => [cutOf(model), model === 0 ? TUNIC : null, model === 0 ? HAIR : null];

/** A wearer's pose: its body's frames (outfit.ts FRAME: 12 numbers each, its axes as columns, then its place, world m). */
type Pose = Float64Array;
const pose = (): Pose => new Float64Array(FRAME.n * 12);
/** A garment's points (world m) as the engine last stepped it, what it is, the armor it was for, and the pose it hung from then. */
type Worn = { g: Garment; model: number; pts: Float64Array; pose: Pose };
/** A wearer the renderer draws: its armor, its pose then, the draw it was last seen in, and its clothes that are cloth, by kind. */
type Wearer = { model: number; pose: Pose; seen: number; worn: (Worn | null)[] };
const wearers = new Map<Float32Array, Wearer>();
let draws = 0;

/**
 * The renderer drawing hero block `b` (packHeroUniforms' layout, relative to a camera at (cx, cy, cz)): noted for its
 * clothes. Which of them are cloth now (GARB bits): draw those by drawGarb, not the shader's.
 */
export function wearGarb(b: Float32Array, cx: number, cy: number, cz: number): number {
  const model = b[HERO_UNIFORM.dress + 3];
  if (model !== 0 && !CAPED[model]) { wearers.delete(b); return 0; }
  let w = wearers.get(b);
  if (!w) wearers.set(b, w = { model, pose: pose(), seen: draws, worn: [null, null, null] });
  poseOf(b, cx, cy, cz, w.pose);
  w.model = model; w.seen = draws;
  let bits = 0;
  w.worn.forEach((c, k) => { if (c && c.model === model) bits |= 1 << k; });
  return bits;
}

/** wearGarb, for its cape alone: true when its cape is cloth now. */
export function wearCape(b: Float32Array, cx: number, cy: number, cz: number): boolean {
  return (wearGarb(b, cx, cy, cz) & GARB.cape) !== 0;
}

/** A garment's points as drawn in its wearer's torso's frame, and their drape there (outfit.ts drape), as long as the most points of any garment. */
let LOC = new Float64Array(0), OFF = new Float64Array(0);
/** Each frame's carry from a pose as stepped to one as drawn (12 numbers a frame: its axes as columns, its place), and whether it is made yet. */
const CARRY = new Float64Array(12 * FRAME.n), MADE = new Uint8Array(FRAME.n);
/** Frame f's carry from pose S to pose P into CARRY: P's frame f after S's taken back, by Cramer's rule. */
function carry(S: Pose, P: Pose, f: number): void {
  const o = 12 * f, C = CARRY;
  const a = S[o], b = S[o + 1], c = S[o + 2], d = S[o + 3], e = S[o + 4], g = S[o + 5], h = S[o + 6], i = S[o + 7], k = S[o + 8];
  const det = a * (e * k - g * i) - d * (b * k - c * i) + h * (b * g - c * e);
  // (S's axes taken back: the inverse's rows)
  const n0 = (e * k - g * i) / det, n1 = (h * g - d * k) / det, n2 = (d * i - h * e) / det;
  const n3 = (c * i - b * k) / det, n4 = (a * k - h * c) / det, n5 = (h * b - a * i) / det;
  const n6 = (b * g - c * e) / det, n7 = (d * c - a * g) / det, n8 = (a * e - d * b) / det;
  for (let r = 0; r < 3; r++) {
    const p0 = P[o + r], p1 = P[o + 3 + r], p2 = P[o + 6 + r];
    C[o + r] = p0 * n0 + p1 * n3 + p2 * n6; C[o + 3 + r] = p0 * n1 + p1 * n4 + p2 * n7; C[o + 6 + r] = p0 * n2 + p1 * n5 + p2 * n8;
    C[o + 9 + r] = P[o + 9 + r] - C[o + r] * S[o + 9] - C[o + 3 + r] * S[o + 10] - C[o + 6 + r] * S[o + 11];
  }
}

/**
 * Block `b`'s garment `bit` (GARB) into `out` (world m, 3 numbers a point, as its cut), each point carried by its joint
 * from where its wearer was when the garment last stepped to where it stands as last drawn (a draped point by its
 * torso, as its drape there is of legs that have moved since); then what drapes, draped as it lies over its legs as
 * drawn, and off them by OUTFIT.thick. False (out untouched) when that garment is not cloth.
 * shortcut: each point on one joint (all the clothes are); weigh its joints' carries if a garment ever blends them.
 */
export function drawGarb(b: Float32Array, bit: number, out: Float64Array): boolean {
  const w = wearers.get(b), c = w?.worn[31 - Math.clz32(bit)];
  if (!w || !c || c.model !== w.model) return false;
  const p = c.pts, k = c.g.cut, n = k.held.length, P = w.pose, C = CARRY;
  MADE.fill(0);
  for (let i = 0; i < n; i++) {
    // (a joint's frame at rest is its frame's place moved, so the carry is the frame's alone)
    const f = c.g.frames[k.bone[4 * i]], o = 12 * f;
    if (!MADE[f]) { carry(c.pose, P, f); MADE[f] = 1; }
    const x = p[3 * i], y = p[3 * i + 1], z = p[3 * i + 2];
    for (let d = 0; d < 3; d++) out[3 * i + d] = C[o + 9 + d] + C[o + d] * x + C[o + 3 + d] * y + C[o + 6 + d] * z;
  }
  if (!c.g.drape) return true;
  // (its columns hung afresh from where they lie in its torso's frame over its legs as drawn: each link as long as it is,
  // turned out the least that keeps it off them, so a leg swung since the step lifts it whole, not point by point)
  if (LOC.length < 3 * n) { LOC = new Float64Array(3 * n); OFF = new Float64Array(3 * n); }
  for (let i = 0; i < n; i++) {
    const dx = out[3 * i] - P[9], dy = out[3 * i + 1] - P[10], dz = out[3 * i + 2] - P[11];
    for (let a = 0; a < 3; a++) LOC[3 * i + a] = P[3 * a] * dx + P[3 * a + 1] * dy + P[3 * a + 2] * dz;
  }
  drape(c.g, P, OFF, LOC, OUTFIT.thick, true);
  for (let i = 0; i < n; i++) for (let d = 0; d < 3; d++) out[3 * i + d] += P[d] * OFF[3 * i] + P[3 + d] * OFF[3 * i + 1] + P[6 + d] * OFF[3 * i + 2];
  // (and off its legs as drawn by its thickness, for the little between its columns)
  for (const L of LIMBS) pushOut(P, L, OUTFIT.thick, out, n);
  return true;
}

/** Each of the n points in `out` (world m) that is within `thick` m of leg L in pose P put that far off it, straight out from its middle line. */
function pushOut(P: Pose, L: (typeof LIMBS)[number], thick: number, out: Float64Array, n: number): void {
  const f = 12 * L.f, ax = P[f + 9], ay = P[f + 10], az = P[f + 11], ex = -P[f + 3] * L.len, ey = -P[f + 4] * L.len, ez = -P[f + 5] * L.len;
  for (let i = 0; i < n; i++) {
    const px = out[3 * i] - ax, py = out[3 * i + 1] - ay, pz = out[3 * i + 2] - az;
    const t = Math.max(0, Math.min(1, (px * ex + py * ey + pz * ez) / (L.len * L.len)));
    const dx = px - t * ex, dy = py - t * ey, dz = pz - t * ez, d = Math.sqrt(dx * dx + dy * dy + dz * dz), r = L.top + (L.foot - L.top) * t + thick;
    if (d < r && d > 1e-9) { const k = r / d - 1; out[3 * i] += dx * k; out[3 * i + 1] += dy * k; out[3 * i + 2] += dz * k; }
  }
}

/** A piece of cloth to draw (rocks/field.ts clothDrawn's): its points (world m, row by row, `nx` a row), its faces, its kind and its dress. */
export type ClothPiece = { pts: Float64Array; faces: readonly number[]; nx: number; kind?: number; dress?: number };
/** How the plain outfit's pieces are marked for the cloth's draw (rocks.wgsl.ts: after the capes' armors' models). */
export const OUTFIT_KIND = { hair: 12, skirt: 13, flap: 14, sleeve: 15 } as const;
/** An nx × ny grid's faces (row by row), by nx * 256 + ny. */
const GRIDS = new Map<number, number[]>();
function gridFaces(nx: number, ny: number): number[] {
  let f = GRIDS.get(nx * 256 + ny);
  if (f) return f;
  GRIDS.set(nx * 256 + ny, f = []);
  for (let j = 0; j + 1 < ny; j++) for (let i = 0; i + 1 < nx; i++) { const a = j * nx + i; f.push(a, a + 1, a + nx, a + 1, a + nx + 1, a + nx); }
  return f;
}
/** Each hero block's garments' points as drawn (by kind) and its sleeves' closed round (by piece). */
const DRAWN = new WeakMap<Float32Array, { garb: Float64Array[]; round: Float64Array[] }>();

/**
 * Hero block b's clothes that are cloth now, as pieces of cloth to draw into `out` (drawGarb, then rocks/field.ts
 * packCloth): a cape whole, marked with its armor; each piece of the tunic and each lock of the hair a grid of its own,
 * a sleeve's first column again after its last (so its weave meets round it), the tunic in the nearest of the
 * characters' dresses to the block's.
 * shortcut: a dress is one of CHARACTERS'; carry its colour if a dress ever is not.
 */
export function clothOf(b: Float32Array, out: ClothPiece[]): void {
  const w = wearers.get(b);
  if (!w) return;
  let d = DRAWN.get(b), dress = 0, best = Infinity;
  if (!d) DRAWN.set(b, d = { garb: [], round: [] });
  CHARACTERS.forEach((c, i) => {
    const e = (c.dress[0] - b[HERO_UNIFORM.dress]) ** 2 + (c.dress[1] - b[HERO_UNIFORM.dress + 1]) ** 2 + (c.dress[2] - b[HERO_UNIFORM.dress + 2]) ** 2;
    if (e < best) { best = e; dress = i; }
  });
  for (let k = 0; k < w.worn.length; k++) {
    const c = w.worn[k];
    if (!c) continue;
    const pts = (d.garb[k] ??= new Float64Array(3 * c.g.cut.held.length));
    if (!drawGarb(b, 1 << k, pts)) continue;
    if (k === 0) { out.push({ pts, faces: gridFaces(CAPE.nx, CAPE.ny), nx: CAPE.nx, kind: w.model }); continue; }
    c.g.pieces.forEach((pc, i) => {
      const n = pc.nx * pc.ny;
      if (k === 2) { out.push({ pts: pts.subarray(3 * pc.at, 3 * (pc.at + n)), faces: gridFaces(pc.nx, pc.ny), nx: pc.nx, kind: OUTFIT_KIND.hair }); return; }
      if (!pc.tube) {
        const kind = pc.nx === TUNIC_CUT.cols ? OUTFIT_KIND.skirt : OUTFIT_KIND.flap;
        out.push({ pts: pts.subarray(3 * pc.at, 3 * (pc.at + n)), faces: gridFaces(pc.nx, pc.ny), nx: pc.nx, kind, dress });
        return;
      }
      const nx = pc.nx + 1, s = (d.round[i] ??= new Float64Array(3 * nx * pc.ny));
      for (let j = 0; j < pc.ny; j++) for (let x = 0; x < nx; x++) {
        const q = 3 * (pc.at + j * pc.nx + (x % pc.nx)), o = 3 * (j * nx + x);
        s[o] = pts[q]; s[o + 1] = pts[q + 1]; s[o + 2] = pts[q + 2];
      }
      out.push({ pts: s, faces: gridFaces(nx, pc.ny), nx, kind: OUTFIT_KIND.sleeve, dress });
    });
  }
}

/** drawGarb, for its cape (row by row from the top). */
export function drawCape(b: Float32Array, out: Float64Array): boolean {
  return drawGarb(b, GARB.cape, out);
}

/** After each draw: the next begins, and a wearer not drawn for CAPE.prune draws is forgotten. */
export function capesFrame(): void {
  draws++;
  for (const [b, w] of wearers) if (draws - w.seen > CAPE.prune) wearers.delete(b);
}

/** Where a wearer was when drawn: the time (s, the engine's clock and what it had not stepped) and its pose. */
type Sample = { T: number; pose: Pose };
/** A garment in the engine: its kind, its handle, its points as stepped (with the pose it hung from), its joints' matrices (12 numbers each), its drape as last hung. */
type Part = { k: number; c: number; worn: Worn; M: Float64Array; off: Float64Array };
/**
 * A wearer's clothes in the engine: its wearer and the armor they are for, the draw it last took its pose from, the
 * garments, where its wearer was when drawn since they last stepped (oldest first), and the pose they hang from now.
 */
type Rec = { w: Wearer; model: number; seen: number; parts: Part[]; hist: Sample[]; at: Pose };
/**
 * The wind over the land at (x, z) at `t` s: its x and z (m/s) into `out` (banners.ts breeze; handed in, so that the
 * renderer, which draws the clothes, does not load the engine's modules with this one).
 */
type Wind = (x: number, z: number, t: number, out: number[]) => number[];
/**
 * How far (s) a wearer is played back behind the engine's clock: the most a frame steps it (3 steps), so a step never
 * runs past where its wearer was last drawn.
 */
const LAG = 3 / 60;

/** The clothes in one physics world. */
export class Capes {
  private worn = new Map<Float32Array, Rec>();
  private want: [number, Float32Array, Wearer][] = [];
  private spare: Sample[] = [];
  /** The engine's clock (s), and the steps this frame. */
  private t = 0;
  private k = 0;
  private L = pose();
  private X = pose();
  private gust = [0, 0];
  constructor(private world: PhysicsWorld, private wind: Wind) {}

  /** How many garments are cloth. */
  get count(): number {
    let n = 0;
    for (const r of this.worn.values()) n += r.parts.length;
    return n;
  }

  /**
   * Before the engine's steps this frame, the hero at (x, z) world m: the CAPE.most caped wearers nearest it drawn of
   * late within CAPE.range and the OUTFIT.most plain ones within OUTFIT.range wear their clothes as cloth (made, or
   * dropped for a wearer gone or changed); where each was drawn since is noted, with when; one moved more than
   * CAPE.jump since its last is hung there at once.
   */
  frame(x: number, z: number): void {
    const want = this.want, now = this.t + this.world.behind;
    want.length = 0;
    for (const [b, w] of wearers) {
      const d = Math.hypot(w.pose[9] - x, w.pose[11] - z);
      if (draws - w.seen <= CAPE.stale && d <= (w.model === 0 ? OUTFIT.range : CAPE.range)) want.push([d, b, w]);
    }
    want.sort((p, q) => p[0] - q[0]);
    let n = 0, plain = 0, caped = 0;
    for (const e of want) if (e[2].model === 0 ? plain++ < OUTFIT.most : caped++ < CAPE.most) want[n++] = e;
    want.length = n;
    for (const [b, r] of this.worn) if (wearers.get(b) !== r.w || r.w.model !== r.model || !want.some((e) => e[1] === b)) this.drop(b, r);
    for (const [, b, w] of want) {
      const r = this.worn.get(b) ?? this.add(b, w, now);
      if (r.seen === w.seen) continue;
      r.seen = w.seen;
      const h = r.hist, last = h[h.length - 1].pose, P = w.pose;
      if (Math.hypot(P[9] - last[9], P[10] - last[10], P[11] - last[11]) > CAPE.jump) {
        for (const s of h) this.spare.push(s);
        h.length = 0;
        r.at.set(P);
        this.hang(r, true);
      }
      h.push(this.sample(now, P));
    }
    this.k = 0;
  }

  /** Before each engine step (`dt` s): each wearer's clothes hung from where it was LAG s before the step's end, and the wind on them there. */
  step(dt: number): void {
    this.t += dt;
    this.k++;
    const tau = this.t - LAG, g = this.gust, L = this.L;
    for (const r of this.worn.values()) {
      const h = r.hist;
      while (h.length > 1 && h[1].T <= tau) this.spare.push(h.shift()!);
      const a = h[0], A = a.pose, at = r.at;
      if (h.length > 1 && tau > a.T) {
        const B = h[1].pose, s = (tau - a.T) / (h[1].T - a.T);
        for (let i = 0; i < L.length; i++) L[i] = A[i] + (B[i] - A[i]) * s;
        for (let f = 0; f < FRAME.n; f++) square(L, at, 12 * f);
      } else at.set(A);
      // (its legs run on from its last draw to the draw after these steps, the engine's clock less what is not yet stepped:
      // the game steps the engine before it poses the hero; by the draw at least 0.9 step before it, at most 4 times as
      // far; so the drape is of the legs the draw will show, near enough)
      const X = this.X, e = h[h.length - 1];
      X.set(e.pose);
      let qi = h.length - 2;
      while (qi > 0 && e.T - h[qi].T < 0.9 * dt) qi--;
      if (qi >= 0 && e.T - h[qi].T > 1e-9) {
        const q = h[qi], s = Math.min(4, (this.t + this.world.behind - dt - e.T) / (e.T - q.T));
        for (let i = 0; i < X.length; i++) X[i] += (e.pose[i] - q.pose[i]) * s;
        for (let f = 0; f < FRAME.n; f++) square(X, X, 12 * f);
      }
      this.hang(r, false, X);
      this.wind(at[9], at[11], this.t, g);
      // (clamp extreme storm gusts so skinned cloth does not invert against its back stops)
      const wMag = Math.hypot(g[0], g[1]);
      const ws = wMag > 14 ? 14 / wMag : 1;
      for (const p of r.parts) this.world.skinnedWind(p.c, g[0] * ws, 0, g[1] * ws);
    }
  }

  /** After the engine's steps: each garment's points as stepped, for drawing. */
  after(): void {
    if (this.k === 0) return;
    for (const r of this.worn.values()) for (const p of r.parts) {
      this.world.readSkinned(p.c, p.worn.pts);
      p.worn.pose.set(r.at);
      r.w.worn[p.k] = p.worn;
    }
  }

  /** Takes every garment out of the engine. */
  dispose(): void {
    for (const [b, r] of this.worn) this.drop(b, r);
  }

  private add(b: Float32Array, w: Wearer, now: number): Rec {
    const P = w.pose, r: Rec = { w, model: w.model, seen: w.seen, parts: [], hist: [this.sample(now, P)], at: pose() };
    r.at.set(P);
    garments(w.model).forEach((g, k) => {
      if (!g) return;
      const c = this.world.addSkinned(g.cut, P[9], P[10], P[11]), n = g.cut.held.length;
      r.parts.push({ k, c, worn: { g, model: w.model, pts: new Float64Array(3 * n), pose: pose() }, M: new Float64Array(12 * g.frames.length), off: new Float64Array(3 * n) });
    });
    this.hang(r, true);
    for (const p of r.parts) {
      this.world.readSkinned(p.c, p.worn.pts);
      p.worn.pose.set(P);
      w.worn[p.k] = p.worn;
    }
    this.worn.set(b, r);
    return r;
  }

  private drop(b: Float32Array, r: Rec): void {
    for (const p of r.parts) {
      this.world.removeSkinned(p.c);
      if (r.w.worn[p.k] === p.worn) r.w.worn[p.k] = null;
    }
    this.worn.delete(b);
    for (const s of r.hist) this.spare.push(s);
  }

  private sample(T: number, P: Pose): Sample {
    const s = this.spare.pop() ?? { T: 0, pose: pose() };
    s.T = T;
    s.pose.set(P);
    return s;
  }

  /**
   * Hangs wearer `r`'s clothes from its pose `at` (`hard`: every point there at once, still), each point on a joint of its
   * own where the drape over its legs puts it (outfit.ts drape): over `legs` (a pose: its legs as last drawn, or run on to
   * the next draw) about its torso then, so that the cloth is held off the legs the draw shows, not those of LAG before.
   */
  private hang(r: Rec, hard: boolean, legs: Pose = r.w.pose): void {
    const P = r.at;
    for (const p of r.parts) {
      const g = p.worn.g, fr = g.frames, M = p.M, D = g.drape;
      drape(g, legs, p.off);
      for (let j = 0; j < fr.length; j++) {
        const f = 12 * fr[j], o = D ? 3 * D.joint[j] : -3;
        M.set(P.subarray(f, f + 12), 12 * j);
        if (o >= 0) for (let d = 0; d < 3; d++) M[12 * j + 9 + d] += P[f + d] * p.off[o] + P[f + 3 + d] * p.off[o + 1] + P[f + 6 + d] * p.off[o + 2];
      }
      this.world.skinSkinned(p.c, M, hard);
    }
  }
}

/** The axes at `o` of `a` (right, up, forward, near square) made square into `out` (right, up square to it, forward their cross), its place copied. */
function square(a: Float64Array, out: Float64Array, o: number): void {
  let l = Math.hypot(a[o], a[o + 1], a[o + 2]) || 1;
  out[o] = a[o] / l; out[o + 1] = a[o + 1] / l; out[o + 2] = a[o + 2] / l;
  const d = out[o] * a[o + 3] + out[o + 1] * a[o + 4] + out[o + 2] * a[o + 5];
  out[o + 3] = a[o + 3] - d * out[o]; out[o + 4] = a[o + 4] - d * out[o + 1]; out[o + 5] = a[o + 5] - d * out[o + 2];
  l = Math.hypot(out[o + 3], out[o + 4], out[o + 5]) || 1;
  out[o + 3] /= l; out[o + 4] /= l; out[o + 5] /= l;
  out[o + 6] = out[o + 1] * out[o + 5] - out[o + 2] * out[o + 4]; out[o + 7] = out[o + 2] * out[o + 3] - out[o] * out[o + 5]; out[o + 8] = out[o] * out[o + 4] - out[o + 1] * out[o + 3];
  out[o + 9] = a[o + 9]; out[o + 10] = a[o + 10]; out[o + 11] = a[o + 11];
}
