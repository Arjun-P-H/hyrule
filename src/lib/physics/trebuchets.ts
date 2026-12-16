/**
 * Trebuchets (docs/PHYSICS.md, "Trebuchets"): a counterweight trebuchet near each camp, facing it. Its arm is one
 * compound body (a beam and a counterweight box, each of its own wood or stone) hinged on a static frame and held
 * cocked by a rope; the action key beside it, or a blade or arrow through the rope, lets it go, and the arm slings a
 * stone at the camp. The action key again winds it back and loads it.
 */
import { FOE } from '../constants';
import { campsNear, type Camp } from '../combat/foes';
import { hash01 } from '../noise';
import { addFree, dropRock, looseBody, movedRock, piecesDrawn, ropeLines, type RockBody } from '../rocks/field';
import { ROCK_KINDS } from '../rocks/models';
import { elevation, slope, waterLevel } from '../terrainMath';
import { segments } from './joints';
import type { KeptBody, PhysicsWorld } from './world';

const DEG = Math.PI / 180;
/**
 * A trebuchet: one of `far` m from its camp, on dry land no steeper than `slope` and within `uneven` m of level at each
 * of `along` (m before its foot) under its base (`base`: m behind and before its foot); its axle `pivot` m up between two posts `posts` m either side; its arm `long` m from the axle to the long
 * end (a beam `beam` m thick of oak, `oak` kg/m³) and its counterweight (a stone box of `stone` kg/m³, `weight` m along
 * the arm, through its swing and across: 8.4 t, 50 × its stone; no wider, or it meets the posts) `short` m the other way; cocked with its long end `cock` rad below level behind, its stone let go once the long end
 * has risen back over to `loose` rad (its speed then 45° up), `cup` m past the long end, a ball of `shot` kg/m³ (granite:
 * 170 kg, the slung stone's own body 165 kg) that is part of the arm while it lies there; the hold rope tied to the base
 * under the long end. `reach` m: the action key from its foot. `wind`: the winding at `windSpeed` rad/s with up to so many N·m
 * (1.5 × the counterweight's most pull at the game's gravity, 22 m/s²: 8448 kg × 22 × 1 m ≈ 186 kN·m).
 * In play within `in` m of the hero (looked for again each `step` m), out beyond `out`. A slung stone is `size` m,
 * named (tier 1, `name`, a count); the `kept` last ones stay.
 */
export const TREB = {
  far: [30, 26, 34], slope: 0.5, uneven: 0.4, along: [-3.6, -1.8, 0, 1.6], base: [3.6, 1.6], pivot: 3, posts: 0.7, long: 4, short: 1, beam: 0.12, oak: 500, weight: [1.2, 1.6, 1.1], stone: 4000, shot: 2600,
  cock: -150 * DEG, loose: 135 * DEG, cup: 0.35, reach: 3.5, wind: 279000, windSpeed: 0.8,
  in: 96, step: 8, out: 128, size: 0.5, name: 1_000_000, kept: 6,
} as const;
/** Where a trebuchet stands: its name, its foot (x, z, world m) and the land it is built on there, the way it faces (fx, fz, a unit vector to its camp). */
type TrebuchetSite = { key: string; x: number; z: number; land: number; fx: number; fz: number };
/** One built: its frame and arm bodies, the axle's hinge and the hold rope (joint handles), the stone in the cup (its part of the arm, −1 when thrown), winding back, where the rope is tied and its length, the way it faces. */
type Built = { site: TrebuchetSite; frame: number; arm: number; hinge: number; rope: number; stone: number; winding: boolean; anchor: [number, number, number]; len: number; yaw: number; made: number[]; born: number };
/** One taken down, kept by name (docs/PHYSICS.md, "Kept as left"): loaded or not, winding back or not, its arm's body and its pose when its hinge was last made, its hinge's and hold rope's (null once untied). */
type Kept = { loaded: boolean; winding: boolean; arm: KeptBody; made: number[]; hinge: Uint8Array; rope: Uint8Array | null };

const CAMPS: Camp[] = [];
const STONE_KIND = ROCK_KINDS.indexOf('stone');
/** The arm's parts about its axle (local x along the beam to the long end, z across). */
const ARM = [
  { box: [(TREB.long + TREB.short) / 2, TREB.beam, TREB.beam] as const, at: [(TREB.long - TREB.short) / 2, 0, 0] as const, density: TREB.oak },
  { box: [TREB.weight[0] / 2, TREB.weight[1] / 2, TREB.weight[2] / 2] as const, at: [-TREB.short, 0, 0] as const, density: TREB.stone },
];
/** The frame's parts about its foot (local x forward, z across): the base beam along, its foot across, the two posts. */
/** The stone in the cup, a part of the arm while it lies there. */
const SHOT = { ball: TREB.size / 2, at: [TREB.long + TREB.cup, 0, 0] as const, density: TREB.shot };
const FRAME = [
  { box: [(TREB.base[0] + TREB.base[1]) / 2, 0.15, 0.15] as const, at: [(TREB.base[1] - TREB.base[0]) / 2, 0.15, 0] as const },
  { box: [0.15, 0.15, TREB.posts + 0.1] as const, at: [0, 0.15, 0] as const },
  { box: [0.1, TREB.pivot / 2 + 0.1, 0.1] as const, at: [0, TREB.pivot / 2 + 0.1, TREB.posts] as const },
  { box: [0.1, TREB.pivot / 2 + 0.1, 0.1] as const, at: [0, TREB.pivot / 2 + 0.1, -TREB.posts] as const },
];

/**
 * Camp c's trebuchet: on one of 8 ways round it (from a hashed start) at the first of TREB.far, the first place whose
 * land is dry and near level under its whole base (24 tried: all of 100 camps about the spawn have one, measured);
 * built on the highest of that land. Null if none is.
 * shortcut: a tree, a ruin or another camp's ring may stand where it does (the frame goes through them); keep them clear if it shows.
 */
export function trebuchetOf(c: Camp, seed: number): TrebuchetSite | null {
  const T = TREB, cx = Math.floor(c.x / FOE.campCell), cz = Math.floor(c.z / FOE.campCell);
  const a0 = 2 * Math.PI * hash01(cx, cz * 4 + (c.key === -1 ? 3 : 1), seed + 23040);
  for (const far of T.far) ways: for (let k = 0; k < 8; k++) {
    const a = a0 + k * Math.PI / 4, fx = -Math.cos(a), fz = -Math.sin(a), x = c.x - fx * far, z = c.z - fz * far;
    let land = -Infinity, low = Infinity;
    for (const u of T.along) {
      const px = x + fx * u, pz = z + fz * u, e = elevation(px, pz, seed, 0);
      land = Math.max(land, e); low = Math.min(low, e);
      if (land - low > T.uneven || e < waterLevel(px, pz, seed) + 0.3) continue ways;
    }
    // (the slopes last: each is four more looks at the land)
    for (const u of T.along) if (slope(x + fx * u, z + fz * u, seed) > T.slope) continue ways;
    return { key: `t${Math.round(c.x)},${Math.round(c.z)}`, x, z, land, fx, fz };
  }
  return null;
}

/** Each camp's trebuchet as found (by seed and camp), up to SITES_KEPT of them: finding one can look at the land ≈500 times. */
const SITES = new Map<string, TrebuchetSite | null>();
const SITES_KEPT = 512;

/** The trebuchets whose foot is within `range` of (x, z), into `out`. */
export function trebuchetSites(x: number, z: number, range: number, seed: number, out: TrebuchetSite[]): TrebuchetSite[] {
  out.length = 0;
  for (const c of campsNear(x, z, range + Math.max(...TREB.far), seed, CAMPS)) {
    const k = `${seed},${c.x},${c.z},${c.key}`;
    let s = SITES.get(k);
    if (s === undefined) {
      if (SITES.size >= SITES_KEPT) SITES.clear();
      SITES.set(k, s = trebuchetOf(c, seed));
    }
    if (s && Math.hypot(s.x - x, s.z - z) <= range) out.push(s);
  }
  return out;
}

const B = new Float64Array(13);
const V = [0, 0, 0];
/** v turned by the quaternion (qx, qy, qz, qw), into V. */
function turn(qx: number, qy: number, qz: number, qw: number, x: number, y: number, z: number): number[] {
  const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
  V[0] = x + qw * tx + qy * tz - qz * ty; V[1] = y + qw * ty + qz * tx - qx * tz; V[2] = z + qw * tz + qx * ty - qy * tx;
  return V;
}

/** The trebuchets in play about the hero, in one physics world. */
export class Trebuchets {
  private built = new Map<string, Built>();
  private kept = new Map<string, Kept>();
  private sites: TrebuchetSite[] = [];
  private looked = [NaN, NaN];
  private thrown: RockBody[] = [];
  private count = 0;
  /** Steps so far (step): one made in the last two came into play just now (set). */
  private steps = 0;
  constructor(private world: PhysicsWorld, private seed: number) {}

  /** Once a frame, the hero at (x, z): builds each trebuchet within TREB.in not yet built (looking again each TREB.step m), takes down each beyond TREB.out. */
  near(x: number, z: number): void {
    const T = TREB, L = this.looked;
    if (!(Math.hypot(x - L[0], z - L[1]) < T.step)) {
      L[0] = x; L[1] = z;
      for (const s of trebuchetSites(x, z, T.in, this.seed, this.sites)) if (!this.built.has(s.key)) this.build(s);
    }
    for (const [key, t] of this.built) if (Math.hypot(t.site.x - x, t.site.z - z) > T.out) { this.takeDown(t); this.built.delete(key); }
  }

  /**
   * The frame, cocked: the arm turned to `yaw` and its long end TREB.cock below level, hinged on the frame about the
   * axle (positive: the long end rising forward), the hold rope from the base to the long end, a stone in the cup.
   * One taken down before comes back as it was left: thrown or loaded, tied or not, its arm where it was (made so,
   * cocked, then put as kept: docs/PHYSICS.md, "Kept as left").
   */
  private build(s: TrebuchetSite): void {
    const T = TREB, w = this.world, yaw = Math.atan2(-s.fz, s.fx), sy = Math.sin(yaw / 2), cy = Math.cos(yaw / 2);
    const sz = Math.sin(T.cock / 2), cz = Math.cos(T.cock / 2), py = s.land + T.pivot, k = this.kept.get(s.key);
    const loaded = !k || k.loaded;
    // (one kept is made where its arm was when its hinge was last made: a joint's frames are where its bodies are as
    // it is made, and the hinge is made again at each throw and load, where the arm is then)
    const [ax, ay, az, qx, qy, qz, qw] = k ? k.made : [s.x, py, s.z, sy * sz, sy * cz, cy * sz, cy * cz];
    const frame = w.addCompound(FRAME, s.x, s.land, s.z, 0, sy, 0, cy, 'static');
    const arm = w.addMutable(loaded ? [...ARM, SHOT] : ARM, ax, ay, az, qx, qy, qz, qw);
    const t: Built = { site: s, frame, arm, hinge: -1, rope: -1, stone: loaded ? ARM.length : -1, winding: false, anchor: [0, 0, 0], len: 0, yaw, made: [], born: this.steps };
    this.hinge(t);
    const u = T.long * Math.cos(T.cock);
    t.anchor = [s.x + s.fx * u, s.land + 0.3, s.z + s.fz * u];
    t.len = py + T.long * Math.sin(T.cock) - t.anchor[1];
    if (!k || k.rope) this.tie(t);
    if (k) {
      // (its winding's motor set again: the hinge's kept state holds its speed, not how hard it may push)
      if (k.winding) { t.winding = true; w.motor(t.hinge, T.windSpeed, T.wind); }
      w.restoreBody(arm, k.arm);
      w.restoreJoint(t.hinge, k.hinge);
      if (k.rope) w.restoreJoint(t.rope, k.rope);
    }
    this.built.set(s.key, t);
  }

  /** The axle's hinge, the arm on its frame, from where the arm is now (no limits, 400 N·m of friction). */
  private hinge(t: Built): void {
    const s = t.site;
    t.made = Array.from(this.world.read(t.arm, B).subarray(0, 7));
    t.hinge = this.world.joinHingeAt(t.frame, t.arm, s.x, s.land + TREB.pivot, s.z, -s.fz, 0, s.fx, -Math.PI, Math.PI, 400);
  }

  /**
   * The arm's stone put in the cup (`on`) or taken out: the engine's joints hold to the arm's centre of mass, which
   * moves with it, so the hinge is made again about the axle, where the arm is now.
   */
  private load(t: Built, on: boolean): void {
    const w = this.world;
    w.unjoin(t.hinge);
    if (on) t.stone = w.addPart(t.arm, SHOT);
    else { w.dropPart(t.arm, t.stone); t.stone = -1; }
    this.hinge(t);
  }

  /** The long end's angle over level forward (rad: positive rising toward the camp, the arm's rotation in B). */
  private pitch(t: Built): number {
    const [dx, dy, dz] = turn(B[3], B[4], B[5], B[6], 1, 0, 0);
    return Math.atan2(dy, dx * t.site.fx + dz * t.site.fz);
  }

  /** The hold rope, from the base to the long end where it is now. */
  private tie(t: Built): void {
    const w = this.world, [ax, ay, az] = t.anchor;
    w.read(t.arm, B);
    const [dx, dy, dz] = turn(B[3], B[4], B[5], B[6], TREB.long, 0, 0);
    const ex = B[0] + dx, ey = B[1] + dy, ez = B[2] + dz;
    t.rope = w.joinRope(t.frame, t.arm, ax, ay, az, ex, ey, ez, Math.max(t.len, Math.hypot(ex - ax, ey - ay, ez - az)));
  }

  private takeDown(t: Built): void {
    const w = this.world;
    this.kept.set(t.site.key, { loaded: t.stone >= 0, winding: t.winding, arm: w.saveBody(t.arm), made: t.made, hinge: w.saveJoint(t.hinge), rope: w.joined(t.rope) ? w.saveJoint(t.rope) : null });
    w.remove(t.arm);
    w.remove(t.frame);
  }

  /**
   * The action key at (hero): within TREB.reach of a trebuchet's foot, a cocked one is let go (its hold rope untied),
   * one that has thrown is wound back. Which (its name) and how (let go or wound back), or null if none was.
   */
  pull(hero: { x: number; y: number; z: number }): { key: string; loose: boolean } | null {
    const w = this.world;
    for (const t of this.built.values()) {
      if (Math.hypot(hero.x - t.site.x, hero.z - t.site.z) > TREB.reach || Math.abs(hero.y - t.site.land) > 2.5) continue;
      if (w.joined(t.rope)) { w.unjoin(t.rope); return { key: t.site.key, loose: true }; }
      if (t.stone >= 0 || t.winding) return null;
      this.wind(t);
      return { key: t.site.key, loose: false };
    }
    return null;
  }

  /** A stroke from (x0, y0, z0) to (x1, y1, z1) through a hold rope (within `rad` m) unties it: the trebuchet goes off. Its name if one did, else null. */
  cut(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, rad: number): string | null {
    const w = this.world;
    for (const t of this.built.values()) {
      if (!w.joined(t.rope)) continue;
      w.read(t.arm, B);
      const [dx, dy, dz] = turn(B[3], B[4], B[5], B[6], TREB.long, 0, 0), [ax, ay, az] = t.anchor;
      if (segments(x0, y0, z0, x1, y1, z1, ax, ay, az, B[0] + dx, B[1] + dy, B[2] + dz) > rad) continue;
      w.unjoin(t.rope);
      return t.site.key;
    }
    return null;
  }

  /**
   * Trebuchet `key` let go (`loose`) or wound back, as another player's game had it (docs/PHYSICS.md, "Others see it"),
   * if it is in play and not so already: a cocked one is let go; one that has thrown its stone, and is not winding, is
   * wound back. One let go as it comes into play (made in the last two steps: let go while it was out of play here)
   * throws nothing: its stone is taken off first. True if it was.
   */
  set(key: string, loose: boolean): boolean {
    const t = this.built.get(key), w = this.world;
    if (!t || t.winding) return false;
    if (loose && w.joined(t.rope)) {
      w.unjoin(t.rope);
      // (its stone taken off once the rope is untied: the engine keeps the parts of a body a joint holds)
      if (this.steps - t.born < 2 && t.stone >= 0) this.load(t, false);
      return true;
    }
    if (loose || w.joined(t.rope) || t.stone >= 0) return false;
    this.wind(t);
    return true;
  }

  /** Trebuchet t winds back: its hinge's motor takes the long end up and over (back the way it came or on round: never down through the base). */
  private wind(t: Built): void {
    t.winding = true;
    this.world.motor(t.hinge, TREB.windSpeed, TREB.wind);
  }

  /**
   * Once a frame, after the engine's steps: a loaded arm let go slings its stone once its long end has come over to
   * TREB.loose (from the cup, at the speed the arm gives it there); one winding back is tied again once cocked.
   * The stone is never sent: each game that lets its trebuchet go (told of it: session.ts SAY.set) throws its own.
   */
  step(): void {
    const T = TREB, w = this.world;
    this.steps++;
    for (const t of this.built.values()) {
      if (t.winding) {
        // (how far round past cocked, the way it winds)
        w.read(t.arm, B);
        const a = ((this.pitch(t) - T.cock) % (2 * Math.PI) + 3 * Math.PI) % (2 * Math.PI) - Math.PI;
        if (a > -0.03 && a < 0.5) { w.motor(t.hinge, 0, 0); this.load(t, true); this.tie(t); t.winding = false; }
        continue;
      }
      if (t.stone < 0 || w.joined(t.rope)) continue;
      w.read(t.arm, B);
      const up = this.pitch(t), [dx, dy, dz] = turn(B[3], B[4], B[5], B[6], 1, 0, 0);
      if (up <= 0 || up > T.loose) continue;
      const r = T.long + T.cup, rx = dx * r, ry = dy * r, rz = dz * r;
      const b = looseBody(1, T.name, this.count++ % 1_000_000, STONE_KIND, T.size, Math.floor(hash01(this.count, 0, this.seed) * 4294967295));
      // (no cell: never sent to the others, never given back to one)
      b.key = NaN;
      b.x = B[0] + rx; b.y = B[1] + ry; b.z = B[2] + rz;
      b.vx = B[11] * rz - B[12] * ry; b.vy = B[12] * rx - B[10] * rz; b.vz = B[10] * ry - B[11] * rx;
      b.wx = 0; b.wy = 0; b.wz = 0;
      b.state = 'flying'; b.still = 0; b.age = 0;
      // (it harms whoever it comes down on)
      b.struck = 0;
      movedRock(b);
      addFree(b, this.seed);
      this.thrown.push(b);
      // (one in the hero's hands stays)
      if (this.thrown.length > T.kept) { const old = this.thrown.shift()!; if (old.state !== 'carried') dropRock(old); }
      // (out of the cup: the arm goes on without its weight)
      this.load(t, false);
    }
  }

  /** Once a frame, after the engine's steps and the ropes: each trebuchet's pieces into piecesDrawn, its hold rope into ropeLines. */
  draw(): void {
    const w = this.world, P = piecesDrawn;
    P.length = 0;
    for (const t of this.built.values()) {
      const s = t.site, sy = Math.sin(t.yaw / 2), cy = Math.cos(t.yaw / 2);
      for (const f of FRAME) {
        const [x, y, z] = turn(0, sy, 0, cy, f.at[0], f.at[1], f.at[2]);
        P.push(s.x + x, s.land + y, s.z + z, 0, sy, 0, cy, 2 * f.box[0], 2 * f.box[1], 2 * f.box[2], 0);
      }
      w.read(t.arm, B);
      const qx = B[3], qy = B[4], qz = B[5], qw = B[6];
      for (const p of ARM) {
        const [x, y, z] = turn(qx, qy, qz, qw, p.at[0], p.at[1], p.at[2]);
        P.push(B[0] + x, B[1] + y, B[2] + z, qx, qy, qz, qw, 2 * p.box[0], 2 * p.box[1], 2 * p.box[2], 0);
      }
      if (t.stone >= 0) {
        const [x, y, z] = turn(qx, qy, qz, qw, TREB.long + TREB.cup, 0, 0);
        P.push(B[0] + x, B[1] + y, B[2] + z, 0, 0, 0, 1, TREB.size, TREB.size, TREB.size, 1);
      }
      if (w.joined(t.rope)) {
        const [x, y, z] = turn(qx, qy, qz, qw, TREB.long, 0, 0);
        ropeLines.push(...t.anchor, B[0] + x, B[1] + y, B[2] + z);
      }
    }
  }

  /** Takes every trebuchet out of the world and the drawn list. */
  dispose(): void {
    for (const t of this.built.values()) { this.world.remove(t.arm); this.world.remove(t.frame); }
    this.built.clear();
    this.kept.clear();
    piecesDrawn.length = 0;
  }
}
