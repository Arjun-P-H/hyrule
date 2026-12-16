/**
 * Felled trees (docs/PHYSICS.md, "Felled trees"). A blade's level stroke cuts into each trunk it meets; a tree the blade
 * has been in for as long as its girth asks (FELL.per s a metre of the trunk's radius where struck, the frames it met
 * the stroke added up) is felled: its stump stays (forest/felled.ts, where the hero, arrows and rocks meet it and the
 * forest no longer draws the tree), and its trunk, from the stump's top to the top of the trunk (where the crown begins),
 * falls as the engine's body: a log (physics/rocks.ts: the engine's cylinder, which floats and rolls as a raft's log
 * does), tipped the way the stroke drove into it, and held at the stump by the wood the blade left (a hinge at the
 * stump's top, on the side it falls to) till it lies still: free, a bare cylinder's foot skidded off the stump on the
 * way down and struck the land on its rim, which spun it on its length at up to 47 rad/s for 6 s (measured).
 * shortcut: the crown goes with the felling (the trunk falls bare), upgrade when a falling tree should be drawn whole.
 * shortcut: any stroke fells, a club's as a blade's (the game's stroke carries no weapon, as for ropes and crates),
 * upgrade when combat/world.ts passes its weapon's edge to cut().
 * The others are told of the felling, not of the log (it has no name they know, rocks/field.ts key NaN): `told` holds
 * each tree felled here for the session to send, and fellNamed fells one another player felled (docs/PHYSICS.md,
 * "Others see it"); each game's log then falls on its own.
 */
import { PLAYER } from '../constants';
import { trunkSection, trunksNear, type Trunk } from '../forest/collision';
import { STUMP, fellTree, stumps, type Stump } from '../forest/felled';
import { CELL } from '../forest/species';
import { addFree, looseBody, movedRock, piecesDrawn, type RockBody } from '../rocks/field';
import { ROCK_KINDS } from '../rocks/models';
import { PROP_TIER } from '../rocks/tiers';
import { turned } from './joints';
import { BOARD, CELL0 } from './props';
import type { Obstacles, RockBodies } from './rocks';
import type { PhysicsWorld } from './world';

/**
 * Felling: the logs' names (ix, from `from`), seconds of blade a metre of the trunk's radius where struck takes
 * (`per`), how far past the bark a stroke still bites (`edge`, m), how fast the trunk starts to tip (`tip`, rad/s),
 * its rolling resistance on land (`roll`, as a rockslide's stone's: bark and stubs, not a true cylinder), how far off
 * the stumps are drawn (`drawn`, m), how far under its foot a stump is drawn (`sunk`, m: on a slope), and when a log
 * leaves its stump: turning under `still` rad/s for `rest` s, or held `hold` s; another player's felling is taken from a
 * stroke at most `told` m from the trunk.
 */
export const FELL = { from: BOARD.to, to: BOARD.to + 2 * CELL0, per: 0.8, edge: 0.1, tip: 0.4, roll: 0.15, drawn: 160, sunk: 0.15, still: 0.3, rest: 0.15, hold: 4, told: 10 } as const;
const LOG = ROCK_KINDS.indexOf('log');
const TR: Trunk[] = [], SEC = new Float64Array(3);
/** The hinge log() found: its point and its level axis (x, z). */
const RIM = new Float64Array(5);
/** Logs named so far (never reset: a name is not used twice in a page). */
let named = 0;

/** The distance in the level from (px, pz) to the segment from (x0, z0) to (x1, z1). */
function toSegment(px: number, pz: number, x0: number, z0: number, x1: number, z1: number): number {
  const dx = x1 - x0, dz = z1 - z0, l2 = dx * dx + dz * dz;
  const f = l2 > 1e-12 ? Math.min(1, Math.max(0, ((px - x0) * dx + (pz - z0) * dz) / l2)) : 0;
  return Math.hypot(px - x0 - dx * f, pz - z0 - dz * f);
}

/** b is a felled tree's trunk. */
export const isFelledLog = (b: RockBody): boolean => b.tier === PROP_TIER && b.ix >= FELL.from && b.ix < FELL.to;

export class Felling {
  /** The trees a blade met this frame (by cell): the trunk, where its stroke came from, the trunk's radius there. */
  private met = new Map<string, { t: Trunk; x: number; z: number; r: number }>();
  /** Seconds of blade each tree has taken (by cell). */
  private cuts = new Map<string, number>();
  /** The logs still held at their stumps: the hinge, how long it has held, how long the log has been still. */
  private hinged = new Map<RockBody, { j: number; age: number; still: number }>();
  /** The trees felled here since the session last took them, for the others: each its cell (ix, iz) and where its stroke came from (x, z). */
  readonly told: number[] = [];
  constructor(private world: PhysicsWorld, private seed: number, private obstacles: Obstacles, private rocks: RockBodies) {}

  /** A blade's level stroke from (x0, y, z0) to (x1, y, z1): each tree it meets takes it this frame. True if one did. */
  chop(x0: number, y: number, z0: number, x1: number, z1: number): boolean {
    let hit = false;
    for (const t of trunksNear((x0 + x1) / 2, (z0 + z1) / 2, this.seed, TR, false)) {
      // (a tree of the land: not a stump, a cactus (neither has a profile), nor an island's (the engine has no land under it))
      if (!t.prof || t.sky || t.ix === undefined || t.iz === undefined) continue;
      const h = y - t.y;
      if (h < -0.3 || h > t.top) continue;
      trunkSection(t, Math.max(0, h), SEC);
      if (toSegment(SEC[0], SEC[1], x0, z0, x1, z1) > SEC[2] + FELL.edge) continue;
      const k = `${t.ix},${t.iz}`;
      if (!this.met.has(k)) this.met.set(k, { t, x: x0, z: z0, r: SEC[2] });
      hit = true;
    }
    return hit;
  }

  /**
   * Once a frame (dt s): each tree a blade was in this frame has taken dt more; one that has taken enough falls. A log
   * still (turning under FELL.still rad/s) for FELL.rest s, or held FELL.hold s, leaves its stump.
   */
  step(dt: number): void {
    for (const [b, o] of this.hinged) {
      o.age += dt;
      o.still = Math.hypot(b.wx, b.wy, b.wz) < FELL.still ? o.still + dt : 0;
      if (this.world.joined(o.j) && o.still < FELL.rest && o.age < FELL.hold) continue;
      this.world.unjoin(o.j);
      this.hinged.delete(b);
    }
    for (const [k, m] of this.met) {
      const had = (this.cuts.get(k) ?? 0) + dt;
      if (had < FELL.per * m.r) { this.cuts.set(k, had); continue; }
      this.cuts.delete(k);
      if (this.fell(m.t, m.x, m.z)) this.told.push(m.t.ix!, m.t.iz!, m.x, m.z);
    }
    this.met.clear();
  }

  /**
   * Another player's game felled the tree of the land in cell (ix, iz), its stroke from (x, z): it falls here too (as
   * one felled here, though the window may not hold its log). False if no such tree stands here, or (x, z) is not
   * within FELL.told m of it (a stroke comes from beside it).
   */
  fellNamed(ix: number, iz: number, x: number, z: number): boolean {
    const t = trunksNear((ix + 0.5) * CELL, (iz + 0.5) * CELL, this.seed, TR, false).find((u) => u.ix === ix && u.iz === iz && u.prof && !u.sky);
    if (!t || Math.hypot(x - t.x, z - t.z) > FELL.told) return false;
    this.cuts.delete(`${ix},${iz}`);
    return this.fell(t, x, z);
  }

  /** Tree t falls, the stroke having come from (x, z): its stump stays, its trunk falls away from there. False if it was felled already. */
  private fell(t: Trunk, x: number, z: number): boolean {
    trunkSection(t, STUMP, SEC);
    const s: Stump = { x: t.x, z: t.z, y: t.y, r: t.r, top: STUMP, ix: t.ix!, iz: t.iz!, sky: false, cx: SEC[0], cz: SEC[1], cr: SEC[2] };
    if (!fellTree(this.seed, s)) return false;
    // (the tree's body goes; the stump's is made before the trunk's first step)
    this.obstacles.drop(t);
    this.obstacles.near(t.x, t.z);
    const b = this.log(t, s, x, z);
    addFree(b, this.seed);
    // (held at the stump: not when the window does not hold it, as it has no body then)
    const h = this.rocks.body(b);
    if (h !== undefined) this.hinged.set(b, { j: this.world.joinHingeAt(-1, h, RIM[0], RIM[1], RIM[2], RIM[3], 0, RIM[4], -0.1, 2), age: 0, still: 0 });
    // (what leant on it or lay on its roots wakes)
    const R = t.top;
    this.world.wakeBox(t.x - R, t.y - 1, t.z - R, t.x + R, t.y + t.top + 1, t.z + R);
    return true;
  }

  /**
   * Tree t's trunk (its stump s) as a log, tipping away from (x, z): from the stump's top to the top of the trunk (along
   * its lean), as thick as the trunk is on average there. It turns about its hinge (RIM: its foot's rim that way, square
   * to the log; free to turn the way it tips, from a little back to past level down a slope, and no other way) as fast as
   * brings its middle over the hinge with FELL.tip rad/s to spare (a thick oak's, 4 m long and 0.43 m round, at 0.4
   * rad/s rocked back and stood).
   */
  private log(t: Trunk, s: Stump, x: number, z: number): RockBody {
    const x0 = s.cx, y0 = t.y + STUMP, z0 = s.cz;
    trunkSection(t, t.top, SEC);
    let ax = SEC[0] - x0, ay = t.top - STUMP, az = SEC[1] - z0;
    const L = Math.hypot(ax, ay, az);
    ax /= L; ay /= L; az /= L;
    let r = 0;
    for (let i = 0; i < 8; i++) r += trunkSection(t, STUMP + ((i + 0.5) / 8) * (t.top - STUMP), SEC)[2] / 8;
    const rnd = (Math.imul(s.ix, 73856093) ^ Math.imul(s.iz, 19349663)) >>> 0;
    const b = looseBody(PROP_TIER, FELL.from + (named++ % (FELL.to - FELL.from)), 0, LOG, 2 * r, rnd, 1, L / (2 * r), 1);
    // (a rock without a cell has no name the others know: not sent; each game's log falls on its own)
    b.key = NaN;
    b.x = x0 + (ax * L) / 2; b.y = y0 + (ay * L) / 2; b.z = z0 + (az * L) / 2;
    // (its own up, the log's length, turned onto the trunk's axis)
    const ql = Math.hypot(az, -ax, 1 + ay);
    b.qx = az / ql; b.qy = 0; b.qz = -ax / ql; b.qw = (1 + ay) / ql;
    let dx = t.x - x, dz = t.z - z;
    const d = Math.hypot(dx, dz) || 1;
    dx /= d; dz /= d;
    const du = dx * ax + dz * az;
    let ex = dx - du * ax, ey = -du * ay, ez = dz - du * az;
    const el = Math.hypot(ex, ey, ez);
    ex /= el; ey /= el; ez /= el;
    RIM[0] = x0 + ex * r; RIM[1] = y0 + ey * r; RIM[2] = z0 + ez * r; RIM[3] = dz; RIM[4] = -dx;
    // (its middle from the hinge, square to the hinge's axis (dz, 0, −dx): the height it must rise to pass over, none if already past)
    const cx = b.x - RIM[0], cy = b.y - RIM[1], cz = b.z - RIM[2], on = cx * dz - cz * dx;
    const sx = cx - on * dz, sz = cz + on * dx, rho = Math.hypot(sx, cy, sz), lift = sx * dx + sz * dz > 0 ? 0 : rho - cy;
    const w = Math.sqrt(FELL.tip ** 2 + (2 * PLAYER.gravity * lift) / ((L * L) / 12 + (r * r) / 4 + rho * rho));
    b.wx = w * dz; b.wy = 0; b.wz = -w * dx;
    b.vx = b.wy * cz - b.wz * cy; b.vy = b.wz * cx - b.wx * cz; b.vz = b.wx * cy - b.wy * cx;
    b.state = 'flying'; b.still = 0; b.age = 0;
    movedRock(b);
    return b;
  }

  /** A felled log b on the move: the trunks round both its ends are bodies too (not only round its middle). */
  reach(b: RockBody): void {
    if (!isFelledLog(b)) return;
    for (const e of [-1, 1]) {
      const p = turned(b, [0, e * 0.5 * b.size * b.ay, 0]);
      this.obstacles.near(p[0], p[2]);
    }
  }

  /** Each frame, after the trebuchets (which clear piecesDrawn): the stumps within FELL.drawn m of (x, z), as sawn logs. */
  draw(x: number, z: number): void {
    const h = STUMP + FELL.sunk;
    for (const s of stumps(this.seed)) {
      if (Math.abs(s.cx - x) > FELL.drawn || Math.abs(s.cz - z) > FELL.drawn) continue;
      piecesDrawn.push(s.cx, s.y + STUMP - h / 2, s.cz, 0, 0, 0, 1, 2 * s.cr, h, 2 * s.cr, 4);
    }
  }
}
