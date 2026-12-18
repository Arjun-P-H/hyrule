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
/** How long (s) after another player's game last told of a ball it is theirs to move here (follow). */
const FOLLOW = 1;
const S = new Float64Array(6);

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
  /** Where the hero is (near's x and z). */
  private hero = [NaN, NaN];
  /** Each ball another player's game moves (follow), by name: when it was last told (the session's clock, s). */
  private theirs = new Map<string, number>();
  /** Where each ball not in play here was last told to be (follow): put there as it comes into play. */
  private toldAt = new Map<string, number[]>();
  /** The balls this game is telling the others of (states): moved here, and not yet at rest since. */
  private told = new Set<string>();
  /** The balls settling as they came into play here: not told of till they first lie still. */
  private settling = new Set<string>();
  constructor(private world: PhysicsWorld, private seed: number) {}

  /**
   * Once a frame, the hero at (x, z): puts out each ball within CAMP_BALL.in not yet out whose place the land's window
   * holds (just over the land there), takes in each the window left. One taken in is kept by name: it comes back where
   * it lay, as it lay (moving on if it was), when the hero is as near there (docs/PHYSICS.md, "Kept as left").
   */
  near(x: number, z: number): void {
    const B = CAMP_BALL, w = this.world, L = this.looked;
    this.hero[0] = x; this.hero[1] = z;
    for (const key of this.settling) { const o = this.out.get(key); if (!o || !w.ballAwake(o.b)) this.settling.delete(key); }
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
    // (one another player's game put elsewhere while it was not in play here: made there, moving as they had it)
    for (const [key, t] of this.toldAt) {
      if (this.out.has(key) || Math.hypot(t[0] - x, t[2] - z) > B.in || !w.windowHolds(t[0], t[2])) continue;
      // (round as it is made, about its told middle: a little over where a resting one's is)
      const b = w.addBall(B.r, t[0], t[1] + 0.02, t[2], B.mass, B.pressure, B.roll);
      if (t[7] === 0) w.pushBall(b, t[3], t[4], t[5]);
      this.put({ key, x: t[0], z: t[2] }, b);
      this.toldAt.delete(key);
    }
    for (const [key, k] of this.kept) {
      if (Math.hypot(k.x - x, k.z - z) > B.in || !w.windowHolds(k.x, k.z)) continue;
      const b = w.addBall(B.r, k.k.a[0], k.k.a[1], k.k.a[2], B.mass, B.pressure, B.roll);
      w.restoreBall(b, k.k);
      this.put(k.site, b);
      this.kept.delete(key);
    }
    for (const s of this.sites) {
      if (this.out.has(s.key) || this.kept.has(s.key) || this.toldAt.has(s.key) || Math.hypot(s.x - x, s.z - z) > B.in || !w.windowHolds(s.x, s.z)) continue;
      this.put(s, w.addBall(B.r, s.x, elevation(s.x, s.z, this.seed, 0) + B.r + 0.05, s.z, B.mass, B.pressure, B.roll));
    }
  }

  private put(site: BallSite, b: number): void {
    const w = this.world;
    this.out.set(site.key, { site, b, drawn: { pts: new Float64Array(w.ballPoints(b) * 3), faces: w.ballFaces(b), nx: w.ballPoints(b) } });
    this.settling.add(site.key);
  }

  /**
   * For the others (session.outgoing, every 100 ms; the session's clock at `clock` s): each ball this game moves (awake,
   * not settling as it came into play, nor another player's game's to move: told of in the last FOLLOW s), and once more
   * each it moved that has come to rest: its camp's name (two numbers), its middle, its points' mean velocity, how far
   * the hero is from it on the level (m), and 1 if at rest, else 0 (docs/PHYSICS.md, "Others see it").
   */
  states(out: number[][], clock: number): number[][] {
    out.length = 0;
    for (const [key, o] of this.out) {
      if (this.settling.has(key) || clock - (this.theirs.get(key) ?? -Infinity) < FOLLOW) continue;
      const awake = this.world.ballAwake(o.b);
      if (awake) this.told.add(key); else if (!this.told.delete(key)) continue;
      this.world.ballState(o.b, S);
      const i = key.indexOf(','), v = awake ? 1 : 0;
      out.push([Number(key.slice(1, i)), Number(key.slice(i + 1)), S[0], S[1], S[2], S[3] * v, S[4] * v, S[5] * v, Math.hypot(this.hero[0] - S[0], this.hero[1] - S[2]), 1 - v]);
    }
    return out;
  }

  /** Whether ball b (the engine's handle) is another player's game's to move here (told of in the last FOLLOW s). */
  isTheirs(b: number, clock: number): boolean {
    for (const [key, o] of this.out) if (o.b === b) return clock - (this.theirs.get(key) ?? -Infinity) < FOLLOW;
    return false;
  }

  /**
   * Another player's game moves the ball of the camp at (cx, cz) (rounded, as its name has them): s its middle, mean
   * velocity, how far their player is from it, 1 at rest (states). It is put there, moving as they had it, and is theirs
   * to move here for FOLLOW s; unless this game's hero moves it, nearer it than theirs is: then they are to follow this
   * one. One not in play here is put there as it comes into play (near). False (and nothing done) for a name no camp's
   * ball has, or an s no ball's (faster than 50 m/s, a distance under 0, at rest neither 0 nor 1).
   */
  follow(cx: number, cz: number, s: readonly number[], clock: number): boolean {
    if (Math.hypot(s[3], s[4], s[5]) > 50 || !(s[6] >= 0) || (s[7] !== 0 && s[7] !== 1)) return false;
    const key = `b${cx},${cz}`, o = this.out.get(key), w = this.world;
    if (!o && !campsNear(cx, cz, 1, this.seed, CAMPS).some((c) => Math.round(c.x) === cx && Math.round(c.z) === cz && ballSite(c, this.seed))) return false;
    if (!o) {
      this.kept.delete(key);
      this.toldAt.delete(key);
      this.toldAt.set(key, s.slice(0, 8));
      // (a bound on what another player's game can have this one keep)
      if (this.toldAt.size > 64) this.toldAt.delete(this.toldAt.keys().next().value!);
      return true;
    }
    if (w.ballAwake(o.b) && !this.settling.has(key)) {
      w.ballState(o.b, S);
      if (!(s[6] < Math.hypot(this.hero[0] - S[0], this.hero[1] - S[2]))) { this.theirs.delete(key); return true; }
    }
    w.setBall(o.b, s[0], s[1], s[2], s[3], s[4], s[5], s[7] === 1);
    this.theirs.set(key, clock);
    this.told.delete(key);
    return true;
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
    this.toldAt.clear();
    this.theirs.clear();
    this.told.clear();
    this.settling.clear();
  }
}
