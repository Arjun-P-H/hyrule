/**
 * Banners (docs/PHYSICS.md, "Banners"): cloth hung at each camp from its standard's bar and at each gated ruin from its
 * two gate pillars, on the face the wind blows away from; and each camp's tent's cloth, over its ridge pole (docs/PHYSICS.md,
 * "Tents"). In play within BANNER.in of the hero, out beyond BANNER.out, the nearest few awake.
 */
import { campsNear, type Camp } from '../combat/foes';
import { ruinSitesNear } from '../ruins';
import { vnoise } from '../noise';
import { clothDrawn } from '../rocks/field';
import { WIND, activeWind, type Forces } from './forces';
import { STANDARD, TENT, gateGap, standardOf, tentOf, type TentSite } from './props';
import { elevation } from '../terrainMath';
import type { KeptCloth, PhysicsWorld } from './world';

/**
 * A banner: nx × ny points s m apart; in play within `in` m of the hero (where its top row starts), looked for again
 * once the hero is `step` m from where it was last looked for (so in play by in − step at the latest), out beyond
 * `out`; awake the `most` nearest within `awake` m; a ruin's hangs `under` m below its pillar's top, `off` m off its face.
 */
export const BANNER = { nx: 5, ny: 9, s: 0.2, in: 96, step: 8, out: 128, awake: 48, most: 4, under: 0.3, off: 0.05 } as const;
/** Where a banner hangs: its name, where its top row starts (x, y, z, world m) and the way the row runs (ux, uz, a unit vector); a tent's, where its ridge starts and the tent. */
export type BannerSite = { key: string; x: number; y: number; z: number; ux: number; uz: number; tent?: TentSite };
type Hung = { site: BannerSite; c: number; awake: boolean; d: number; drawn: (typeof clothDrawn)[number]; torn: boolean; fire?: Fire };
/**
 * A banner on fire (docs/PHYSICS.md, "What soft bodies touch"): the fire goes out over the cloth from where it caught at
 * `speed` m/s (measured over the cloth as hung), each point charring for `char` s once it comes, then burnt through; a
 * face goes once its three points have. Flames are drawn at `flames` of the points burning, a banner, at most; a fire
 * stroke lights the point it passes nearest within `reach` m.
 */
const CLOTH_FIRE = { speed: 0.25, char: 1.5, flames: 6, reach: 0.3 } as const;
/** A banner's fire: the point it caught at, when (the session's clock, s), when it comes to each point (s after) and
 *  which points have burnt through; done once all have. */
type Fire = { p: number; t0: number; come: Float32Array; burnt: Uint8Array; done: boolean };

/**
 * The wind on a banner: the grass's wind × `speed` (m/s), a light breeze: 1.9 m/s on average, 4.2 m/s one moment in
 * ten (sampled over 400 places × 60 s).
 */
const BLOW = { speed: 14 };
/**
 * The wind over the land at (x, z) at `t` s, as the grass sways to it (WIND, BLOW): its x and z (m/s) into `out`.
 */
export function breeze(x: number, z: number, t: number, out: number[]): number[] {
  const W = activeWind();
  const g = 0.5 + 0.5 * vnoise(x * W.gust - W.x * t * 0.35, z * W.gust - W.z * t * 0.35, 991);
  const flutter = Math.sin((x * W.x + z * W.z) * 1.7 - t * 3.1 + x * 0.3) * 0.12;
  const v = Math.max(0, W.strength * (g * g * 1.4 + flutter) * BLOW.speed);
  out[0] = W.x * v; out[1] = W.z * v;
  return out;
}
/** A blade's swing slices `up` m over the level stroke the fight gives (chest high), within `cos` of the way it swings. */
const BLADE = { up: 0.9, cos: Math.cos(50 * Math.PI / 180) };
const CAMPS: Camp[] = [];
/** A ruin's gate pillars stand at most this far (m) from its middle (half its widest diagonal, with room to spare). */
const RUIN_REACH = 32;

/** The banners whose top row starts within `range` of (x, z), into `out`. */
export function bannerSites(x: number, z: number, range: number, seed: number, out: BannerSite[]): BannerSite[] {
  out.length = 0;
  const half = (BANNER.nx - 1) * BANNER.s / 2;
  // (mx, y, mz) the middle of its top row
  const add = (key: string, mx: number, y: number, mz: number, ux: number, uz: number) => {
    const bx = mx - ux * half, bz = mz - uz * half;
    if (Math.hypot(bx - x, bz - z) <= range) out.push({ key, x: bx, y, z: bz, ux, uz });
  };
  for (const c of campsNear(x, z, range + TENT.far + TENT.ridge, seed, CAMPS)) {
    const s = standardOf(c, seed), t = tentOf(c, seed);
    // (from under its bar)
    if (s && Math.hypot(c.x - x, c.z - z) <= range + STANDARD.far + 1) add(`c${Math.round(c.x)},${Math.round(c.z)}`, s.x, s.y - STANDARD.bar[1] / 2, s.z, s.ux, s.uz);
    // (a tent's: its ridge, from its start)
    const bx = t ? t.x - t.ux * TENT.ridge / 2 : 0, bz = t ? t.z - t.uz * TENT.ridge / 2 : 0;
    if (t && Math.hypot(bx - x, bz - z) <= range) out.push({ key: `t${Math.round(c.x)},${Math.round(c.z)}`, x: bx, y: t.land + TENT.high, z: bz, ux: t.ux, uz: t.uz, tent: t });
  }
  for (const r of ruinSitesNear(x, z, range + RUIN_REACH, seed, 8)) {
    const g = gateGap(r);
    if (!g) continue;
    const yaw = r.boxes[0].yaw, cs = Math.cos(yaw), sn = Math.sin(yaw);
    // (on the face the wind blows away from: the +v face's way is (sn, cs); a gate pillar is 1.2 m thick)
    const v = g.v + (sn * WIND.x + cs * WIND.z >= 0 ? 1 : -1) * (0.6 + BANNER.off);
    add(`r${Math.round(r.x)},${Math.round(r.z)},0`, r.x + cs * g.ua + sn * v, g.ta - BANNER.under, r.z - sn * g.ua + cs * v, cs, -sn);
    add(`r${Math.round(r.x)},${Math.round(r.z)},1`, r.x + cs * g.ub + sn * v, g.tb - BANNER.under, r.z - sn * g.ub + cs * v, cs, -sn);
  }
  return out;
}

/** How far along its top row (a tent's ridge) the middle of banner s lies (m). */
const halfOf = (s: BannerSite) => (s.tent ? (TENT.nx - 1) * TENT.s : (BANNER.nx - 1) * BANNER.s) / 2;

/**
 * Tent s's cloth about where its ridge starts: each point's place (the ridge row on the ridge, each bottom row pegged
 * 3 cm over the land, the rows between straight between them) and which are held (the ridge and the pegs).
 */
function tentCloth(s: BannerSite, seed: number): [Float32Array, Uint8Array] {
  const T = TENT, shape = new Float32Array(T.nx * T.ny * 3), held = new Uint8Array(T.nx * T.ny), nx = -s.uz, nz = s.ux;
  for (let k = 0; k < T.nx; k++) {
    const ax = s.ux * k * T.s, az = s.uz * k * T.s;
    for (const side of [-1, 1]) {
      const px = ax + nx * side * T.wide / 2, pz = az + nz * side * T.wide / 2, py = elevation(s.x + px, s.z + pz, seed, 0) + 0.03 - s.y;
      for (let r = 0; r <= T.side; r++) {
        const f = r / T.side, j = T.side + side * r, o = 3 * (j * T.nx + k);
        shape[o] = ax + (px - ax) * f; shape[o + 1] = py * f; shape[o + 2] = az + (pz - az) * f;
        held[j * T.nx + k] = r === 0 || r === T.side ? 1 : 0;
      }
    }
  }
  return [shape, held];
}

/** The banners in play about the hero, in one physics world. */
export class Banners {
  private hung = new Map<string, Hung>();
  /** Each torn one taken down, kept by name (docs/PHYSICS.md, "Kept as left"): the engine's state, and awake or not. */
  private kept = new Map<string, { k: KeptCloth; awake: boolean }>();
  private sites: BannerSite[] = [];
  private order: Hung[] = [];
  private t = 0;
  private gust = [0, 0];
  private wind = [0, 0];
  private seg = [0, 0, 0, 0, 0, 0];
  /** Where the hero was when the land was last looked over for banners. */
  private looked = [NaN, NaN];
  /** Each banner set alight, by name: the point it caught at and when (the session's clock, s; -Infinity: long ago). */
  private burns = new Map<string, { p: number; t0: number }>();
  /** The banners set alight here since the session last told the others (it empties it), and where each caught. */
  readonly lit: { site: BannerSite; p: number }[] = [];
  /** Where the flames on the banners alight are this frame (3 numbers each, world m: draw). */
  readonly flames: number[] = [];
  constructor(private world: PhysicsWorld, private seed: number) {}

  /**
   * Before each engine step (`dt` s), before the gust's own step: the wind over the land, as the grass sways to it, and
   * the hero's gust on each banner awake, both taken at the middle of its top row.
   * shortcut: this clock is the session's own, out of phase with the grass's; share one if a banner and the grass by it sway apart.
   */
  blow(dt: number, forces: Forces): void {
    const t = (this.t += dt), G = this.gust, B = this.wind;
    for (const h of this.order) {
      if (!h.awake) continue;
      const half = halfOf(h.site), mx = h.site.x + h.site.ux * half, mz = h.site.z + h.site.uz * half;
      breeze(mx, mz, t, B);
      forces.gustAt(mx, mz, G);
      this.world.clothWind(h.c, B[0] + G[0], 0, B[1] + G[1]);
    }
  }

  /**
   * A stroke from (x0, y0, z0) to (x1, y1, z1) through the banners: a level one (a blade's) slices each it sweeps,
   * BLADE.up over its line; any other (an arrow's step) tears what it crosses. True: one tore.
   * shortcut: an arrow's step dead level is taken for a blade, rare as each one falls; tell them apart by caller if it shows.
   */
  cut(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, fire = false, clock = 0): boolean {
    const w = this.world, s = this.seg, len = Math.hypot(x1 - x0, z1 - z0);
    s[0] = x0; s[1] = y0; s[2] = z0; s[3] = x1; s[4] = y1; s[5] = z1;
    let torn = false;
    for (const h of this.hung.values()) {
      const half = halfOf(h.site), mx = h.site.x + h.site.ux * half, mz = h.site.z + h.site.uz * half;
      // (its points lie within 2 m of there; and off the sampled land what is torn off would fall through it)
      if (Math.hypot(mx - x0, mz - z0) > len + 2 || !w.windowHolds(mx, mz, 4)) continue;
      const level = y0 === y1 && len > 1e-6, t = level ? w.sliceCloth(h.c, x0, y0 + BLADE.up, z0, (x1 - x0) / len, (z1 - z0) / len, len, BLADE.cos) : w.tearCloth(h.c, s);
      h.torn ||= t;
      torn ||= t;
      // (a fire stroke, Kindling's, sets it alight where it passed nearest: along the slice, for a blade)
      if (t && fire && !h.fire) {
        const up = level ? BLADE.up : 0, p = this.nearest(h, (x, y, z) => segDist(x, y, z, x0, y0 + up, z0, x1, y1 + up, z1), CLOTH_FIRE.reach);
        if (p >= 0) this.light(h, p, clock, true);
      }
    }
    return torn;
  }

  /** A fire at (x, y, z) reaching `r` m (a camp's fire, a foe alight): each banner with a point within it is set alight
   *  at its nearest (the session's clock at `clock` s). True: one caught. */
  ignite(x: number, y: number, z: number, r: number, clock: number): boolean {
    let any = false;
    for (const h of this.hung.values()) {
      // (its points lie within 4 m of where its top row starts, a tent's too)
      if (h.fire || Math.hypot(h.site.x - x, h.site.z - z) > r + 4) continue;
      const p = this.nearest(h, (px, py, pz) => Math.hypot(px - x, py - y, pz - z), r);
      if (p >= 0) any = this.light(h, p, clock, true) || any;
    }
    return any;
  }

  /** Banner `c` (the engine's handle) touched at its point p by something burning (PhysicsWorld.clothTouches): set alight there. */
  touched(c: number, p: number, clock: number): void {
    for (const h of this.hung.values()) if (h.c === c) { this.light(h, p, clock, true); return; }
  }

  /**
   * A banner another player's game set alight: its top row starts at (x, y, z) (as told: within 5 cm), it caught at its
   * point p, and `long` if told long ago (kept for a later joiner: burnt through at once). One not hung here is kept
   * by name, burning from when it was told, for when it is. False (and nothing done): no banner starts there, or has no
   * point p.
   */
  told(x: number, y: number, z: number, p: number, long: boolean, clock: number): boolean {
    const t0 = long ? -Infinity : clock, near = (q: BannerSite) => Math.abs(q.x - x) <= 0.05 && Math.abs(q.y - y) <= 0.05 && Math.abs(q.z - z) <= 0.05;
    for (const h of this.hung.values()) {
      if (!near(h.site)) continue;
      if (p >= h.drawn.pts.length / 3) return false;
      this.light(h, p, t0, false);
      return true;
    }
    const s = bannerSites(x, z, 1, this.seed, []).find(near);
    if (!s || p >= (s.tent ? TENT.nx * TENT.ny : BANNER.nx * BANNER.ny)) return false;
    if (!this.burns.has(s.key)) this.burns.set(s.key, { p, t0 });
    return true;
  }

  /** Banner h set alight at its point p at `t0` (the session's clock, s); `tell`: to be told to the others (lit). False:
   *  it was alight already, or has burnt. */
  private light(h: Hung, p: number, t0: number, tell: boolean): boolean {
    if (h.fire || this.burns.has(h.site.key)) return false;
    this.burns.set(h.site.key, { p, t0 });
    h.fire = this.fireOf(h, p, t0);
    if (tell) this.lit.push({ site: h.site, p });
    return true;
  }

  /** The fire on banner h from its point p at `t0`: when it comes to each point, by their places in the cloth as hung. */
  private fireOf(h: Hung, p: number, t0: number): Fire {
    const nx = h.drawn.nx, np = h.drawn.pts.length / 3, S = h.site.tent ? TENT.s : BANNER.s, come = new Float32Array(np);
    for (let q = 0; q < np; q++) come[q] = Math.hypot((q % nx) - (p % nx), Math.floor(q / nx) - Math.floor(p / nx)) * S / CLOTH_FIRE.speed;
    return { p, t0, come, burnt: new Uint8Array(np), done: false };
  }

  /** Of banner h's points a face still holds (as last drawn), the one `far` puts nearest, if within `r`; else -1. */
  private nearest(h: Hung, far: (x: number, y: number, z: number) => number, r: number): number {
    const pts = h.drawn.pts;
    let best = -1, d = r;
    for (const q of this.world.clothFaces(h.c)) {
      const e = far(pts[3 * q], pts[3 * q + 1], pts[3 * q + 2]);
      if (e <= d) { d = e; best = q; }
    }
    return best;
  }

  /**
   * Once a frame, before draw, the session's clock at `clock` s: each banner alight chars as its fire comes (drawn's
   * char), and the faces whose points have burnt through go (what no longer hangs falls).
   */
  burn(clock: number): void {
    for (const h of this.hung.values()) {
      const f = h.fire;
      if (!f || f.done) continue;
      const t = clock - f.t0, np = f.come.length, char = (h.drawn.char ??= new Float32Array(np));
      let left = false, fresh = false;
      for (let q = 0; q < np; q++) {
        const c = Math.min(1, Math.max(0, (t - f.come[q]) / CLOTH_FIRE.char));
        char[q] = c;
        if (c >= 1 && !f.burnt[q]) { f.burnt[q] = 1; fresh = true; }
        left ||= c < 1;
      }
      // (kept as it was left once burnt: Kept as left)
      if (fresh && this.world.burnCloth(h.c, f.burnt)) h.torn = true;
      f.done = !left;
    }
  }

  /**
   * Under heavy rain or blizzard, stop active cloth fires from spreading further by advancing their
   * burn origin (keeping already-burnt faces burnt). Returns the number of fires quenched.
   */
  extinguishAll(): number {
    let n = 0;
    for (const h of this.hung.values()) {
      const f = h.fire;
      if (!f || f.done) continue;
      f.done = true;
      n++;
    }
    return n;
  }

  /**
   * Once a frame, the hero at (x, z): hangs each banner within BANNER.in not yet hung (looking the land over again only
   * once the hero is BANNER.step from where it last did: a look costs up to ≈190 µs, measured), takes down each beyond
   * BANNER.out, and keeps the BANNER.most nearest within BANNER.awake awake, the rest asleep. One taken down torn is
   * kept by name: it comes back torn as it was left, what hangs and what fell where they were (docs/PHYSICS.md, "Kept
   * as left"); one whole comes back whole, as it was made.
   */
  near(x: number, z: number): void {
    const B = BANNER, w = this.world, L = this.looked;
    if (!(Math.hypot(x - L[0], z - L[1]) < B.step)) {
      L[0] = x; L[1] = z;
      for (const s of bannerSites(x, z, B.in, this.seed, this.sites)) {
        if (this.hung.has(s.key)) continue;
        const C = s.tent ? TENT : B, c = s.tent ? w.addCloth(C.nx, C.ny, C.s, s.x, s.y, s.z, s.ux, s.uz, ...tentCloth(s, this.seed)) : w.addCloth(C.nx, C.ny, C.s, s.x, s.y, s.z, s.ux, s.uz);
        const k = this.kept.get(s.key);
        if (k) w.restoreCloth(c, k.k);
        const h: Hung = { site: s, c, awake: k ? k.awake : true, d: 0, drawn: { pts: new Float64Array(C.nx * C.ny * 3), faces: w.clothFaces(c), nx: C.nx, canvas: !!s.tent }, torn: !!k };
        // (one set alight before, here or in another player's game: burning on from then, or burnt)
        const f = this.burns.get(s.key);
        if (f) h.fire = this.fireOf(h, f.p, f.t0);
        this.hung.set(s.key, h);
        this.kept.delete(s.key);
      }
    }
    const order = this.order;
    order.length = 0;
    for (const [key, h] of this.hung) {
      h.d = Math.hypot(h.site.x - x, h.site.z - z);
      if (h.d <= B.out) { order.push(h); w.holdLoose(h.c); continue; }
      // (only a torn one: a whole one comes back as made, and each kept takes some 3.6 kB)
      if (h.torn) this.kept.set(key, { k: w.saveCloth(h.c), awake: h.awake });
      w.removeCloth(h.c); this.hung.delete(key);
    }
    order.sort((a, b) => a.d - b.d);
    for (let i = 0; i < order.length; i++) {
      const h = order[i], on = i < B.most && h.d <= B.awake;
      w.wakeCloth(h.c, on);
      h.awake = on;
    }
  }

  /** Once a frame, after the engine's steps: fills clothDrawn with each banner's points and faces. */
  draw(): void {
    clothDrawn.length = 0;
    this.flames.length = 0;
    for (const h of this.hung.values()) {
      this.world.readCloth(h.c, h.drawn.pts);
      h.drawn.faces = this.world.clothFaces(h.c);
      clothDrawn.push(h.drawn);
      if (h.fire && !h.fire.done) this.flamesOn(h);
    }
  }

  /** Flames at up to CLOTH_FIRE.flames of banner h's points burning (charring, a face still holding them), spread over them. */
  private flamesOn(h: Hung): void {
    const ch = h.drawn.char!, pts = h.drawn.pts, on: number[] = [], seen = new Uint8Array(ch.length);
    for (const q of h.drawn.faces) if (!seen[q] && ch[q] > 0 && ch[q] < 1) { seen[q] = 1; on.push(q); }
    const step = Math.max(1, on.length / CLOTH_FIRE.flames);
    for (let i = 0; i < on.length; i += step) { const q = on[Math.floor(i)]; this.flames.push(pts[3 * q], pts[3 * q + 1], pts[3 * q + 2]); }
  }

  /** Takes every banner out of the world and the drawn list. */
  dispose(): void {
    for (const h of this.hung.values()) this.world.removeCloth(h.c);
    this.hung.clear();
    this.kept.clear();
    this.burns.clear();
    this.lit.length = 0;
    this.flames.length = 0;
    clothDrawn.length = 0;
  }
}

/** How far (x, y, z) is from the segment (x0, y0, z0)–(x1, y1, z1) (m). */
function segDist(x: number, y: number, z: number, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number {
  const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0, l = dx * dx + dy * dy + dz * dz;
  const t = l > 0 ? Math.min(1, Math.max(0, ((x - x0) * dx + (y - y0) * dy + (z - z0) * dz) / l)) : 0;
  return Math.hypot(x - x0 - t * dx, y - y0 - t * dy, z - z0 - t * dz);
}
