/**
 * The camps' wagons (docs/PHYSICS.md, "Wagons"): a four-wheeled wagon by each camp, a bed with sides and a pole, on
 * the engine's wheels with no engine (PhysicsWorld.addWheels): drawn by people and beasts only. The cart key at its
 * pole takes it in hand or hitches it to the hero's horse (session.haul); its front wheels turn after the pull; while
 * nobody hauls it, its hand brake holds it.
 */
import { FOE } from '../constants';
import { campsNear, type Camp } from '../combat/foes';
import { trunksNear, type Trunk } from '../forest/collision';
import { hash01 } from '../noise';
import { laidRocksNear, piecesDrawn, type RockCircle } from '../rocks/field';
import { ruinSiteAt, toBoxLocal } from '../ruins';
import { elevation, slope, waterLevel } from '../terrainMath';
import type { KeptBody, PhysicsWorld } from './world';

/**
 * A camp's wagon: `far` m from its fire (outside the camp's ring of crates), square across the way to it, where the
 * land is gentler than `slope` and dry, and no trunk, boulder or ruin's stone is within `clear` m (`tries` ways round
 * the fire from a hashed one). Its parts (half sizes, about the bed's middle, in its frame: x its right, y up, z its
 * front) of oak `oak` kg/m³: the bed, two sides, two end boards and the pole, whose end is `tip` m before the bed's
 * middle (207 kg in all). Four wheels `r` m round and `width` wide, `x` out and `z` along from the middle, sprung from
 * under the bed (`y`); the front pair turns up to `steer` rad. Put in play where the land's window holds its place,
 * within `look` m of the hero (looked for again each `step` m), taken out when the window leaves it.
 */
export const WAGON = {
  far: 11, slope: 0.35, clear: 3.2, tries: 8, oak: 600,
  bed: [0.6, 0.04, 1.1], side: [0.03, 0.15, 1.1], end: [0.6, 0.15, 0.03], pole: [0.04, 0.04, 0.9], tip: 2.9,
  wheel: { r: 0.45, width: 0.1, x: 0.7, z: 0.8, y: -0.04, steer: 0.6 },
  look: 40, step: 8,
} as const;
type Vec = [number, number, number];
/** Where a wagon stands: its name, its middle on the land (x, z) and the way it faces (yaw: its front is (sin, cos)). */
type WagonSite = { key: string; x: number; z: number; yaw: number };
const W = WAGON, [BX, BY, BZ] = W.bed, [SX, SY] = W.side, [, EY, EZ] = W.end, [, PY, PZ] = W.pole;
/** The bed's parts: each box's half sizes and its middle about the bed's middle. */
const PARTS = [
  { box: W.bed, at: [0, 0, 0] as const },
  { box: W.side, at: [BX - SX, BY + SY, 0] as const }, { box: W.side, at: [-(BX - SX), BY + SY, 0] as const },
  { box: W.end, at: [0, BY + EY, BZ - EZ] as const }, { box: W.end, at: [0, BY + EY, -(BZ - EZ)] as const },
  { box: W.pole, at: [0, -BY - PY, W.tip - PZ] as const },
].map((p) => ({ ...p, density: W.oak }));
const WHEELS = [-1, 1].flatMap((fz) => [-1, 1].map((fx) => ({ at: [W.wheel.x * fx, W.wheel.y, W.wheel.z * fz] as const, r: W.wheel.r, width: W.wheel.width, steer: fz > 0 ? W.wheel.steer : 0 })));
/** The pole's end about the bed's middle. */
const TIP: Vec = [0, -BY - PY, W.tip];
const CAMPS: Camp[] = [], TR: Trunk[] = [], LAID: RockCircle[] = [];

/** Camp c's wagon, or null where no way round its fire is gentle, dry and clear. */
export function wagonOf(c: Camp, seed: number): WagonSite | null {
  const a0 = 2 * Math.PI * hash01(Math.floor(c.x / FOE.campCell), Math.floor(c.z / FOE.campCell), seed + 23070);
  for (let k = 0; k < W.tries; k++) {
    const a = a0 + k * 2 * Math.PI / W.tries, x = c.x + Math.cos(a) * W.far, z = c.z + Math.sin(a) * W.far;
    if (slope(x, z, seed) > W.slope || elevation(x, z, seed, 0) < waterLevel(x, z, seed) + 0.3) continue;
    // (the seed's boulders, not the session's rocks: those move in play and are none in a view without them)
    const blocks = (t: { x: number; z: number; r: number }) => Math.hypot(t.x - x, t.z - z) < t.r + W.clear;
    if (trunksNear(x, z, seed, TR, false).some(blocks) || laidRocksNear(x, z, seed, LAID).some(blocks)) continue;
    if ((ruinSiteAt(x, z, seed)?.boxes ?? []).some((r) => { const [u, v] = toBoxLocal(r, x, z); return Math.abs(u) < r.hx + W.clear && Math.abs(v) < r.hz + W.clear; })) continue;
    // (its front square across the way to the fire)
    return { key: `w${Math.round(c.x)},${Math.round(c.z)}`, x, z, yaw: Math.atan2(-Math.sin(a), Math.cos(a)) };
  }
  return null;
}

const B = new Float64Array(13), WH = new Float64Array(7), V: Vec = [0, 0, 0];
/** v turned by the quaternion (qx, qy, qz, qw), into V. */
function turn(qx: number, qy: number, qz: number, qw: number, x: number, y: number, z: number): Vec {
  const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
  V[0] = x + qw * tx + qy * tz - qz * ty; V[1] = y + qw * ty + qz * tx - qx * tz; V[2] = z + qw * tz + qx * ty - qy * tx;
  return V;
}

/** The quaternion a then b (b turned first). */
function mul(a: number[], b: number[]): number[] {
  return [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
}

/** The camps' wagons in play about the hero, in one physics world. */
export class Wagons {
  /** Each in play: its place, its bed's body. */
  private out = new Map<string, { site: WagonSite; h: number }>();
  /** Each wagon taken out, kept by its camp's name (docs/PHYSICS.md, "Kept as left"): the engine's state and its pose then. */
  private kept = new Map<string, { site: WagonSite; k: KeptBody; p: number[] }>();
  private sites: WagonSite[] = [];
  private looked = [NaN, NaN];
  constructor(private world: PhysicsWorld, private seed: number) {}

  /**
   * Once a frame, the hero at (x, z): puts in play each wagon within WAGON.look whose place the land's window holds
   * (on its wheels, braked), takes out each the window left. One taken out is kept by name: it comes back where it was
   * left, as it was, when the window holds that place again (docs/PHYSICS.md, "Kept as left").
   */
  near(x: number, z: number): void {
    const w = this.world, L = this.looked;
    if (!(Math.hypot(x - L[0], z - L[1]) < W.step)) {
      L[0] = x; L[1] = z;
      this.sites.length = 0;
      for (const c of campsNear(x, z, W.look + W.far, this.seed, CAMPS)) { const s = wagonOf(c, this.seed); if (s) this.sites.push(s); }
    }
    for (const [key, o] of this.out) {
      w.read(o.h, B);
      if (w.windowHolds(B[0], B[2])) continue;
      this.kept.set(key, { site: o.site, k: w.saveBody(o.h), p: Array.from(B.subarray(0, 7)) });
      w.remove(o.h); this.out.delete(key);
    }
    for (const [key, k] of this.kept) {
      const [px, py, pz, qx, qy, qz, qw] = k.p;
      if (Math.hypot(px - x, pz - z) > W.look || !w.windowHolds(px, pz, W.tip + 1)) continue;
      const h = w.addCompound(PARTS, px, py, pz, qx, qy, qz, qw, 'dynamic');
      // (made as a fresh one is, braked, then put as it was: braked after, the input it knows would wake it)
      w.addWheels(h, WHEELS);
      w.drive(h, 0, 0, 1);
      w.restoreBody(h, k.k);
      this.out.set(key, { site: k.site, h });
      this.kept.delete(key);
    }
    for (const s of this.sites) {
      if (this.out.has(s.key) || this.kept.has(s.key) || Math.hypot(s.x - x, s.z - z) > W.look || !w.windowHolds(s.x, s.z, W.tip + 1)) continue;
      // (leaning on the land under its wheels, pitched and rolled to it, its springs nearly stretched: it does not
      // lurch onto a slope as it appears)
      const fx = Math.sin(s.yaw), fz = Math.cos(s.yaw), { x: ax, z: az } = W.wheel;
      const at = (px: number, pz: number) => elevation(s.x + fz * px + fx * pz, s.z - fx * px + fz * pz, this.seed, 0);
      const lf = at(-ax, az), rf = at(ax, az), lb = at(-ax, -az), rb = at(ax, -az);
      const pitch = Math.atan2((lf + rf - lb - rb) / 2, 2 * az), roll = Math.atan2((rf + rb - lf - lb) / 2, 2 * ax);
      const q = mul(mul([0, Math.sin(s.yaw / 2), 0, Math.cos(s.yaw / 2)], [Math.sin(-pitch / 2), 0, 0, Math.cos(pitch / 2)]), [0, 0, Math.sin(roll / 2), Math.cos(roll / 2)]);
      const [ux, uy, uz] = turn(q[0], q[1], q[2], q[3], 0, W.wheel.r + 0.2 - W.wheel.y, 0);
      const h = w.addCompound(PARTS, s.x + ux, (lf + rf + lb + rb) / 4 + uy, s.z + uz, q[0], q[1], q[2], q[3], 'dynamic');
      w.addWheels(h, WHEELS);
      w.drive(h, 0, 0, 1);
      this.out.set(s.key, { site: s, h });
    }
  }

  /** The middles (x, z) of the wagons moving now, into out (pairs): the trunks and boulders round them must be bodies. */
  moving(out: number[]): number[] {
    out.length = 0;
    for (const o of this.out.values()) if (this.world.isActive(o.h)) { this.world.read(o.h, B); out.push(B[0], B[2]); }
    return out;
  }

  /** The pole's end of the wagon in play nearest (x, y, z) within `reach` m: its bed's body and the end (world m), or null. */
  pole(x: number, y: number, z: number, reach: number): { h: number; at: Vec } | null {
    let best: { h: number; at: Vec } | null = null, d0 = reach;
    for (const o of this.out.values()) {
      const at: Vec = [0, 0, 0];
      this.end(o.h, at);
      const d = Math.hypot(at[0] - x, at[1] - y, at[2] - z);
      if (d <= d0) { d0 = d; best = { h: o.h, at }; }
    }
    return best;
  }

  /** Where the pole of the wagon whose bed is body h ends now, into out; false if it is not a wagon in play. */
  end(h: number, out: Vec | number[]): boolean {
    if (!this.knocks(h)) return false;
    this.world.read(h, B);
    const [x, y, z] = turn(B[3], B[4], B[5], B[6], TIP[0], TIP[1], TIP[2]);
    out[0] = B[0] + x; out[1] = B[1] + y; out[2] = B[2] + z;
    return true;
  }

  /** True if engine body h is a wagon's bed (the hero's body shoves it, as it does a camp's pot). */
  knocks(h: number): boolean {
    for (const o of this.out.values()) if (o.h === h) return true;
    return false;
  }

  /**
   * Once a frame, before the engine's steps: the wagon whose bed is body h (−1 none) hauled from (x, z): its brakes
   * off, its front wheels turned toward the hauler from its front axle; every other wagon held by its hand brake.
   */
  pull(h: number, x: number, z: number): void {
    for (const o of this.out.values()) {
      if (o.h !== h) { this.world.drive(o.h, 0, 0, 1); continue; }
      this.world.read(h, B);
      const [qx, qy, qz, qw] = [B[3], B[4], B[5], B[6]], yaw = Math.atan2(2 * (qx * qz + qw * qy), 1 - 2 * (qx * qx + qy * qy));
      const dx = x - B[0], dz = z - B[2], lx = dx * Math.cos(yaw) - dz * Math.sin(yaw), lz = dx * Math.sin(yaw) + dz * Math.cos(yaw);
      const a = Math.atan2(lx, lz - W.wheel.z);
      this.world.drive(h, Math.max(-1, Math.min(1, a / W.wheel.steer)), 0, 0);
    }
  }

  /** Once a frame, after the trebuchets (which clear piecesDrawn): each wagon's boards and pole (stretched crates) and wheels (barrels) into piecesDrawn. */
  draw(): void {
    const w = this.world;
    for (const o of this.out.values()) {
      w.read(o.h, B);
      const [x0, y0, z0, qx, qy, qz, qw] = B;
      for (const p of PARTS) {
        const [x, y, z] = turn(qx, qy, qz, qw, p.at[0], p.at[1], p.at[2]);
        piecesDrawn.push(x0 + x, y0 + y, z0 + z, qx, qy, qz, qw, 2 * p.box[0], 2 * p.box[1], 2 * p.box[2], 0);
      }
      for (let i = 0; i < WHEELS.length; i++) {
        w.wheel(o.h, i, WH);
        piecesDrawn.push(WH[0], WH[1], WH[2], WH[3], WH[4], WH[5], WH[6], 2 * W.wheel.r, W.wheel.width, 2 * W.wheel.r, 2);
      }
    }
  }

  /** Takes every wagon out of the world. */
  dispose(): void {
    for (const o of this.out.values()) this.world.remove(o.h);
    this.out.clear();
    this.kept.clear();
  }
}
