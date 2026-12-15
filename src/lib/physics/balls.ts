/**
 * The camps' balls (docs/PHYSICS.md, "Soft balls"): a leather ball by each camp's fire, opposite its standard, the
 * engine's soft body round a gas (PhysicsWorld.addBall); in play within CAMP_BALL.in of the hero where the land's window
 * holds its place, taken out when the window leaves it.
 */
import { FOE } from '../constants';
import { campsNear, type Camp } from '../combat/foes';
import { hash01 } from '../noise';
import { clothDrawn } from '../rocks/field';
import { elevation, waterLevel } from '../terrainMath';
import { standardOf } from './props';
import type { KeptBall, PhysicsWorld } from './world';

/**
 * A camp's ball: `far` m from its fire (on the far side from its standard's pole, or a hashed way if it has none),
 * `r` m round, `mass` kg, its gas at `pressure` (Pa·m³: it rests 0.57 m tall of 0.6, 0.48 with none, measured). In play
 * within `in` m of the hero (looked for again each `step` m) where the land's window holds its place (beyond it there is
 * no land in the engine: it would fall for ever), out when the window leaves it.
 */
export const CAMP_BALL = { far: 2.2, r: 0.3, mass: 0.45, pressure: 60, roll: 0.3, in: 64, step: 8 } as const;
type BallSite = { key: string; x: number; z: number };
type Out = { site: BallSite; b: number; drawn: (typeof clothDrawn)[number] };
/** A ball taken in, kept by its camp's name (docs/PHYSICS.md, "Kept as left"): the engine's state, and where it lay (x, z). */
type Kept = { site: BallSite; k: KeptBall; x: number; z: number };
const CAMPS: Camp[] = [];

/** Camp c's ball, or null where the land there is wet. */
export function ballSite(c: Camp, seed: number): BallSite | null {
  const s = standardOf(c, seed);
  const a = s ? Math.atan2(s.pz - c.z, s.px - c.x) + Math.PI : 2 * Math.PI * hash01(Math.floor(c.x / FOE.campCell), Math.floor(c.z / FOE.campCell), seed + 23050);
  const x = c.x + Math.cos(a) * CAMP_BALL.far, z = c.z + Math.sin(a) * CAMP_BALL.far;
  if (elevation(x, z, seed, 0) < waterLevel(x, z, seed) + 0.3) return null;
  return { key: `b${Math.round(c.x)},${Math.round(c.z)}`, x, z };
}

/** The camps' balls in play about the hero, in one physics world. */
export class Balls {
  private out = new Map<string, Out>();
  private kept = new Map<string, Kept>();
  private sites: BallSite[] = [];
  private looked = [NaN, NaN];
  constructor(private world: PhysicsWorld, private seed: number) {}

  /**
   * Once a frame, the hero at (x, z): puts out each ball within CAMP_BALL.in not yet out whose place the land's window
   * holds (just over the land there), takes in each the window left. One taken in is kept by name: it comes back where
   * it lay, as it lay (moving on if it was), when the hero is as near there (docs/PHYSICS.md, "Kept as left").
   */
  near(x: number, z: number): void {
    const B = CAMP_BALL, w = this.world, L = this.looked;
    if (!(Math.hypot(x - L[0], z - L[1]) < B.step)) {
      L[0] = x; L[1] = z;
      this.sites.length = 0;
      for (const c of campsNear(x, z, B.in + B.far, this.seed, CAMPS)) { const s = ballSite(c, this.seed); if (s) this.sites.push(s); }
    }
    for (const [key, o] of this.out) {
      w.readBall(o.b, o.drawn.pts);
      const px = o.drawn.pts[0], pz = o.drawn.pts[2];
      if (w.windowHolds(px, pz)) continue;
      this.kept.set(key, { site: o.site, k: w.saveBall(o.b), x: px, z: pz });
      w.removeBall(o.b); this.out.delete(key);
    }
    for (const [key, k] of this.kept) {
      if (Math.hypot(k.x - x, k.z - z) > B.in || !w.windowHolds(k.x, k.z)) continue;
      const b = w.addBall(B.r, k.k.a[0], k.k.a[1], k.k.a[2], B.mass, B.pressure, B.roll);
      w.restoreBall(b, k.k);
      this.put(k.site, b);
      this.kept.delete(key);
    }
    for (const s of this.sites) {
      if (this.out.has(s.key) || this.kept.has(s.key) || Math.hypot(s.x - x, s.z - z) > B.in || !w.windowHolds(s.x, s.z)) continue;
      this.put(s, w.addBall(B.r, s.x, elevation(s.x, s.z, this.seed, 0) + B.r + 0.05, s.z, B.mass, B.pressure, B.roll));
    }
  }

  private put(site: BallSite, b: number): void {
    const w = this.world;
    this.out.set(site.key, { site, b, drawn: { pts: new Float64Array(w.ballPoints(b) * 3), faces: w.ballFaces(b), nx: w.ballPoints(b) } });
  }

  /**
   * Once a frame, after the engine's steps and the banners: each ball's points and faces into clothDrawn.
   * shortcut: drawn as the banners' cloth (red wool, its gold band at one pole); give it leather if it shows.
   */
  draw(): void {
    for (const o of this.out.values()) {
      this.world.readBall(o.b, o.drawn.pts);
      clothDrawn.push(o.drawn);
    }
  }

  /** Takes every ball out of the world. */
  dispose(): void {
    for (const o of this.out.values()) this.world.removeBall(o.b);
    this.out.clear();
    this.kept.clear();
  }
}
