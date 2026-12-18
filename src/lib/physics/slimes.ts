/**
 * Slimes (docs/PHYSICS.md, "Slimes"): creatures of jelly, each the engine's soft body held to its volume
 * (PhysicsWorld.addSlime). A few keep about a spot on dry, gentle land (one in some of the SLIME.cell m cells), in play
 * within SLIME.in m of the hero where the land's window holds them. Each hops every SLIME.wait s, about its spot or at
 * the hero within SLIME.sees m, moved by the game of the hero nearest it; one against the hero bites them (act's bites,
 * for combat to hurt them); a stroke or an arrow through one (strike) knocks it back and takes one of its SLIME.health,
 * and with none left it bursts, gone.
 */
import { hash01 } from '../noise';
import { clothDrawn } from '../rocks/field';
import { elevation, waterLevel } from '../terrainMath';
import type { PhysicsWorld } from './world';

/**
 * A slime: `r` m round, `mass` kg, `roll` its rolling resistance (a ball's); a spot in a `cell` m cell by `chance`, on
 * land `dry` m over the water and no steeper than `steep`, its `most` slimes `apart` m about it; in play within `in` m
 * of the hero (looked for again each `step` m). It hops each `wait` s (the least, the most), `hop` m/s up and along,
 * within `about` m of its spot, or at the hero within `sees` m; it bites a hero whose middle line is within `bite` m
 * of its skin, `quarters` of a heart, knocked `knock` m/s, once each `every` s. A stroke through it knocks it `hit` m/s
 * along and up, once each `again` s, and takes one of its `health`: a blade's (level) as a swing, its middle up to
 * `swing` m more than its radius beside the stroke's line or under it, or up to `over` m over it; an arrow's step, within
 * its radius of the step.
 */
export const SLIME = {
  r: 0.35, mass: 12, roll: 0.3, cell: 96, chance: 0.5, dry: 0.3, steep: 0.35, most: 3, apart: 1.4, in: 48, step: 8,
  wait: [1, 2.2], hop: [4.5, 2.2], about: 5, sees: 10, bite: 0.5, quarters: 1, knock: 3, every: 2, hit: [3, 2.5],
  again: 0.3, health: 3, swing: 0.35, over: 1.2,
} as const;
/** How long (s) after another player's game last told of a slime it is theirs to move here (follow). */
const FOLLOW = 1;
/** A slime's place: its name (its spot's cell, its number there), where it starts, and its spot. */
type Site = { key: string; cx: number; cz: number; k: number; x: number; z: number; hx: number; hz: number };
type Out = { site: Site; b: number; drawn: (typeof clothDrawn)[number]; wait: number; hops: number; biteAt: number; struckAt: number };
/** A slime's bite this frame: where it bit from, and how hard (combat's hurt). */
export type Bite = { x: number; z: number; quarters: number; knock: number };
/** The cape colour the cloth shader gives kind 4: a slime's green (gpu/rocks.wgsl.ts capeColor). */
const GREEN = 4;
const S = new Float64Array(6);

/** The slimes of cell (cx, cz) (SLIME.cell m), if it has a spot on dry, gentle land; else none. */
export function slimeSites(cx: number, cz: number, seed: number): Site[] {
  const C = SLIME, out: Site[] = [];
  if (hash01(cx, cz, seed + 71021) >= C.chance) return out;
  const hx = (cx + 0.15 + 0.7 * hash01(cx, cz, seed + 71022)) * C.cell, hz = (cz + 0.15 + 0.7 * hash01(cx, cz, seed + 71023)) * C.cell;
  const E = (x: number, z: number) => elevation(x, z, seed, 0), e = E(hx, hz);
  if (e < waterLevel(hx, hz, seed) + C.dry || Math.hypot(E(hx + 1, hz) - E(hx - 1, hz), E(hx, hz + 1) - E(hx, hz - 1)) / 2 > C.steep) return out;
  const n = 1 + Math.floor(hash01(cx, cz, seed + 71024) * C.most);
  for (let k = 0; k < n; k++) {
    const a = 2 * Math.PI * (k / n + hash01(cx, cz, seed + 71025));
    out.push({ key: `s${cx},${cz},${k}`, cx, cz, k, x: hx + Math.cos(a) * C.apart * (n > 1 ? 1 : 0), z: hz + Math.sin(a) * C.apart * (n > 1 ? 1 : 0), hx, hz });
  }
  return out;
}

/** The slimes in play about the hero, in one physics world. */
export class Slimes {
  private out = new Map<string, Out>();
  private sites: Site[] = [];
  private looked = [NaN, NaN];
  private hero = [NaN, NaN];
  /** Each slime's health left, by name (none: whole); at 0 it has burst. */
  private health = new Map<string, number>();
  /** Each slime another player's game moves (follow), by name: when it was last told (the session's clock, s). */
  private theirs = new Map<string, number>();
  /** The slimes this game is telling the others of (states): moved here, and not yet at rest since. */
  private told = new Set<string>();
  /** The slimes burst here not yet told (states): each one's place and middle. */
  private burst: { s: Site; x: number; y: number; z: number }[] = [];
  /** This frame's bites of the hero (act). */
  readonly bites: Bite[] = [];
  constructor(private world: PhysicsWorld, private seed: number) {}

  /**
   * Once a frame, the hero at (x, z): puts out each slime within SLIME.in not yet out, not burst, whose place the land's
   * window holds (just over the land at its start), and takes out each the window left.
   * shortcut: one taken out comes back at its start (as hurt as it was); keep where it went if it should be found there
   */
  near(x: number, z: number): void {
    const C = SLIME, w = this.world, L = this.looked;
    this.hero[0] = x; this.hero[1] = z;
    if (!(Math.hypot(x - L[0], z - L[1]) < C.step)) {
      L[0] = x; L[1] = z;
      this.sites.length = 0;
      const r = C.in + C.about + C.cell;
      for (let cx = Math.floor((x - r) / C.cell); cx <= Math.floor((x + r) / C.cell); cx++) {
        for (let cz = Math.floor((z - r) / C.cell); cz <= Math.floor((z + r) / C.cell); cz++) this.sites.push(...slimeSites(cx, cz, this.seed));
      }
    }
    for (const [key, o] of this.out) {
      w.ballState(o.b, S);
      if (w.windowHolds(S[0], S[2]) && Math.hypot(S[0] - x, S[2] - z) <= C.in + C.about) continue;
      w.removeBall(o.b);
      this.out.delete(key);
    }
    for (const s of this.sites) {
      if (this.out.has(s.key) || this.gone(s.key) || Math.hypot(s.x - x, s.z - z) > C.in || !w.windowHolds(s.x, s.z)) continue;
      const b = w.addSlime(C.r, s.x, elevation(s.x, s.z, this.seed, 0) + C.r + 0.05, s.z, C.mass, 0, C.roll);
      this.out.set(s.key, { site: s, b, drawn: { pts: new Float64Array(w.ballPoints(b) * 3), faces: w.ballFaces(b), nx: w.ballPoints(b), kind: GREEN }, wait: this.waitOf(s, 0), hops: 0, biteAt: -Infinity, struckAt: -Infinity });
    }
  }

  /** Whether the slime of that name has burst. */
  private gone(key: string): boolean { return (this.health.get(key) ?? SLIME.health) <= 0; }

  /** How long slime s waits before its hop number `hops` (s). */
  private waitOf(s: Site, hops: number): number {
    const [a, b] = SLIME.wait;
    return a + (b - a) * hash01(s.cx * 8 + s.k, s.cz * 4096 + hops, this.seed + 71026);
  }

  /**
   * Once a frame, after the engine's steps (dt s; the session's clock at `clock` s): each slime this game moves (not
   * another player's game's: told of in the last FOLLOW s, or one of the `others`, the other players, nearer it than
   * `hero`) hops when its wait is up and it lies on the land, at `hero` within SLIME.sees (on its feet: hero.y), else
   * about its spot; and each against the hero bites them (bites).
   * shortcut: on the land only (it does not hop off a crate or a rock: it waits there); judge from what it touches if
   * slimes are seen stuck on things
   */
  act(dt: number, hero: { x: number; y: number; z: number } | undefined, clock: number, others: readonly { x: number; z: number }[] = []): void {
    const C = SLIME, w = this.world;
    this.bites.length = 0;
    for (const [key, o] of this.out) {
      w.ballState(o.b, S);
      const ground = elevation(S[0], S[2], this.seed, 0);
      if (hero && clock - o.biteAt >= C.every && S[1] > hero.y - C.r && S[1] < hero.y + 1.8 + C.r && Math.hypot(S[0] - hero.x, S[2] - hero.z) < C.r + C.bite) {
        o.biteAt = clock;
        this.bites.push({ x: S[0], z: S[2], quarters: C.quarters, knock: C.knock });
      }
      if (clock - (this.theirs.get(key) ?? -Infinity) < FOLLOW) continue;
      // (or still while their game's is resting: it would hop away here, untold there)
      const mine = hero ? Math.hypot(hero.x - S[0], hero.z - S[2]) : Infinity;
      if (others.some((p) => Math.hypot(p.x - S[0], p.z - S[2]) < mine)) continue;
      o.wait -= dt;
      if (o.wait > 0 || S[1] - ground > C.r + 0.1 || Math.abs(S[4]) > 1) continue;
      const s = o.site, near = mine < C.sees;
      const a = 2 * Math.PI * hash01(s.cx * 8 + s.k, s.cz * 4096 + o.hops, this.seed + 71027), d = C.about * hash01(s.cx * 8 + s.k, s.cz * 4096 + o.hops, this.seed + 71028);
      const tx = near ? hero!.x : s.hx + Math.cos(a) * d, tz = near ? hero!.z : s.hz + Math.sin(a) * d;
      const l = Math.hypot(tx - S[0], tz - S[2]), along = Math.min(C.hop[1], 2 * l);
      w.pushBall(o.b, l > 0 ? (tx - S[0]) / l * along - S[3] : -S[3], C.hop[0] - S[4], l > 0 ? (tz - S[2]) / l * along - S[5] : -S[5]);
      o.hops++;
      o.wait = this.waitOf(s, o.hops);
    }
  }

  /**
   * A stroke from (x0, y0, z0) to (x1, y1, z1) (a blade's swing, an arrow's step; a stroke another player's game told,
   * played here): each slime it strikes (SLIME: a blade's, level, as a swing; an arrow's step through it), not struck in
   * the last SLIME.again s, is knocked along the stroke and up (SLIME.hit) and loses one of its health; with none left it
   * bursts (taken out, gone). True if it struck one.
   */
  strike(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, clock: number): boolean {
    const C = SLIME, w = this.world, dx = x1 - x0, dy = y1 - y0, dz = z1 - z0, ll = dx * dx + dy * dy + dz * dz;
    // (a blade's stroke is level, an arrow's step is not: combat strikes foes with a blade in its arc, not on its line,
    // and the line is knee high, under a slime mid-hop)
    const blade = y0 === y1, level = Math.hypot(dx, dz);
    let any = false;
    for (const [key, o] of this.out) {
      w.ballState(o.b, S);
      if (clock - o.struckAt < C.again) continue;
      if (blade) {
        const t = level > 0 ? Math.max(0, Math.min(1, ((S[0] - x0) * dx + (S[2] - z0) * dz) / (level * level))) : 0, up = S[1] - y0;
        if (Math.hypot(x0 + dx * t - S[0], z0 + dz * t - S[2]) > C.r + C.swing || up < -C.r - C.swing || up > C.over) continue;
      } else {
        const t = ll > 0 ? Math.max(0, Math.min(1, ((S[0] - x0) * dx + (S[1] - y0) * dy + (S[2] - z0) * dz) / ll)) : 0;
        if (Math.hypot(x0 + dx * t - S[0], y0 + dy * t - S[1], z0 + dz * t - S[2]) > C.r) continue;
      }
      any = true;
      o.struckAt = clock;
      const left = (this.health.get(key) ?? C.health) - 1;
      if (left <= 0) { this.burst.push({ s: o.site, x: S[0], y: S[1], z: S[2] }); this.pop(key); continue; }
      this.health.set(key, left);
      w.pushBall(o.b, level > 0 ? dx / level * C.hit[0] : 0, C.hit[1], level > 0 ? dz / level * C.hit[0] : 0);
    }
    return any;
  }

  /**
   * For the others (session.outgoing, every 100 ms; the session's clock at `clock` s): each slime this game moves
   * (awake, not another player's game's to move: told of in the last FOLLOW s), once more each it moved that has come
   * to rest, and each burst here since: its name (three numbers), its middle, its points' mean velocity, how far the
   * hero is from it on the level (m), 1 if at rest, else 0, and its health left (docs/PHYSICS.md, "Slimes").
   */
  states(out: number[][], clock: number): number[][] {
    out.length = 0;
    const [hx, hz] = this.hero;
    for (const { s, x, y, z } of this.burst) out.push([s.cx, s.cz, s.k, x, y, z, 0, 0, 0, Math.hypot(hx - x, hz - z), 1, 0]);
    this.burst.length = 0;
    for (const [key, o] of this.out) {
      if (clock - (this.theirs.get(key) ?? -Infinity) < FOLLOW) continue;
      const awake = this.world.ballAwake(o.b);
      if (awake) this.told.add(key); else if (!this.told.delete(key)) continue;
      this.world.ballState(o.b, S);
      const v = awake ? 1 : 0, s = o.site;
      out.push([s.cx, s.cz, s.k, S[0], S[1], S[2], S[3] * v, S[4] * v, S[5] * v, Math.hypot(hx - S[0], hz - S[2]), 1 - v, this.health.get(key) ?? SLIME.health]);
    }
    return out;
  }

  /** Whether soft body b (the engine's handle) is a slime. */
  has(b: number): boolean {
    for (const o of this.out.values()) if (o.b === b) return true;
    return false;
  }

  /**
   * Another player's game tells of slime k of cell (cx, cz): s its middle, mean velocity, how far their player is from
   * it, 1 at rest, its health left (states). Hurt there, it is so here (burst at 0). It is put there, moving as they had
   * it, and is theirs to move here for FOLLOW s; unless this game's hero is nearer it than theirs is: then they are to
   * follow this one. False (and nothing done) for an s no slime's (faster than 50 m/s, a distance under 0, at rest
   * neither 0 nor 1, a health not a whole number up to SLIME.health), or a hurt for a name no slime has.
   * shortcut: one not in play here is not put there (it comes into play at its start); keep it as balls do if it shows
   */
  follow(cx: number, cz: number, k: number, s: readonly number[], clock: number): boolean {
    const h = s[8];
    if (s.length < 9 || !s.every(Number.isFinite) || Math.hypot(s[3], s[4], s[5]) > 50 || !(s[6] >= 0) || (s[7] !== 0 && s[7] !== 1) || !Number.isInteger(h) || h < 0 || h > SLIME.health) return false;
    const key = `s${cx},${cz},${k}`, o = this.out.get(key), w = this.world;
    if (h < (this.health.get(key) ?? SLIME.health)) {
      if (!o && !slimeSites(cx, cz, this.seed).some((t) => t.key === key)) return false;
      if (h === 0) { this.pop(key); return true; }
      this.health.set(key, h);
    }
    if (!o) return true;
    w.ballState(o.b, S);
    if (w.ballAwake(o.b) && !(s[6] < Math.hypot(this.hero[0] - S[0], this.hero[1] - S[2]))) { this.theirs.delete(key); return true; }
    w.setBall(o.b, s[0], s[1], s[2], s[3], s[4], s[5], s[7] === 1);
    this.theirs.set(key, clock);
    this.told.delete(key);
    return true;
  }

  /** Once a frame, after act: each slime's points and faces into clothDrawn (as cloth, green). */
  draw(): void {
    for (const o of this.out.values()) {
      this.world.readBall(o.b, o.drawn.pts);
      clothDrawn.push(o.drawn);
    }
  }

  /** Slime `key` burst: out of the world, its health 0, neither told of nor followed again. */
  private pop(key: string): void {
    const o = this.out.get(key);
    if (o) this.world.removeBall(o.b);
    this.out.delete(key);
    this.theirs.delete(key);
    this.told.delete(key);
    this.health.set(key, 0);
  }

  /** Takes every slime out of the world. */
  dispose(): void {
    for (const o of this.out.values()) this.world.removeBall(o.b);
    this.out.clear();
    this.theirs.clear();
    this.told.clear();
    this.burst.length = 0;
  }
}
