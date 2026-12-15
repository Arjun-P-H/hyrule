/**
 * The camps' pots (docs/PHYSICS.md, "Camp pots"): an iron pot hung over each camp's fire from a tripod of three poles,
 * its chain on the engine's cone joint at the tripod's top (kept within a cone clear of the legs) and the pot on a
 * point joint at the chain's end. Walked into, it swings; a blade through the chain drops it into the fire.
 */
import { FOE } from '../constants';
import { campsNear, type Camp } from '../combat/foes';
import { hash01 } from '../noise';
import { piecesDrawn, ropeLines } from '../rocks/field';
import { elevation } from '../terrainMath';
import { segments } from './joints';
import type { KeptBody, PhysicsWorld } from './world';

const DEG = Math.PI / 180;
/**
 * A camp's pot: the tripod's top `apex` m over the fire, its three poles (`leg` m half thick) to feet `splay` m out
 * (they lean 34.5° out, the chain may swing 20°); from a hook `hook` m under the top, a chain `chain` m long (`link` m
 * half thick, iron of `iron` kg/m³: 2.1 kg) within `cone` rad of plumb; under its end, by a bail `bail` m long, a pot `r`
 * m round and `tall` m tall of `kg` kg; both slowed (`damp`: their speed and turning, 1/s), as the hook's rub would
 * (as made, a pendulum swings on for minutes). In play within `in` m of the hero
 * (looked for again each `step` m), out beyond `out`.
 */
export const CAMP_POT = {
  apex: 1.6, splay: 1.1, leg: 0.04, hook: 0.3, chain: 0.3, link: 0.015, iron: 7800, cone: 20 * DEG,
  r: 0.22, tall: 0.3, bail: 0.1, kg: 12, damp: [1.5, 2], in: 64, step: 8, out: 96,
} as const;
type Vec = [number, number, number];
/** Where a camp's pot hangs: its name, the tripod's top (world m) and its three feet on the land. */
type PotSite = { key: string; top: Vec; feet: Vec[] };
/** One hung: its tripod, chain and pot bodies, the chain's cone joint at the top and the pot's point joint, the poles drawn. */
type Hung = { site: PotSite; tripod: number; chain: number; pot: number; hook: number; bail: number; legs: number[] };
/** One taken down, kept by name (docs/PHYSICS.md, "Kept as left"): its chain's and pot's bodies, its joints' (the hook's null once cut). */
type Kept = { chain: KeptBody; pot: KeptBody; hook: Uint8Array | null; bail: Uint8Array };
const CAMPS: Camp[] = [];

/** Camp c's pot: the tripod over its fire, its feet a third of a turn apart from a hashed start. */
export function potOf(c: Camp, seed: number): PotSite {
  const P = CAMP_POT, a0 = 2 * Math.PI * hash01(Math.floor(c.x / FOE.campCell), Math.floor(c.z / FOE.campCell), seed + 23060);
  const feet: Vec[] = [0, 1, 2].map((k) => {
    const a = a0 + k * 2 * Math.PI / 3, x = c.x + Math.cos(a) * P.splay, z = c.z + Math.sin(a) * P.splay;
    return [x, elevation(x, z, seed, 0), z];
  });
  return { key: `p${Math.round(c.x)},${Math.round(c.z)}`, top: [c.x, elevation(c.x, c.z, seed, 0) + P.apex, c.z], feet };
}

const B = new Float64Array(13);
const V: Vec = [0, 0, 0], A: Vec = [0, 0, 0], E: Vec = [0, 0, 0];
/** v turned by the quaternion (qx, qy, qz, qw), into V. */
function turn(qx: number, qy: number, qz: number, qw: number, x: number, y: number, z: number): Vec {
  const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
  V[0] = x + qw * tx + qy * tz - qz * ty; V[1] = y + qw * ty + qz * tx - qx * tz; V[2] = z + qw * tz + qx * ty - qy * tx;
  return V;
}

/** The camps' pots in play about the hero, in one physics world. */
export class Pots {
  private hung = new Map<string, Hung>();
  private kept = new Map<string, Kept>();
  private looked = [NaN, NaN];
  constructor(private world: PhysicsWorld, private seed: number) {}

  /** Once a frame, the hero at (x, z): hangs each pot within CAMP_POT.in not yet hung (looking again each CAMP_POT.step m), takes down each beyond CAMP_POT.out. */
  near(x: number, z: number): void {
    const P = CAMP_POT, L = this.looked;
    if (!(Math.hypot(x - L[0], z - L[1]) < P.step)) {
      L[0] = x; L[1] = z;
      for (const c of campsNear(x, z, P.in, this.seed, CAMPS)) {
        const s = potOf(c, this.seed);
        if (!this.hung.has(s.key)) this.hang(s);
      }
    }
    for (const [key, t] of this.hung) if (Math.hypot(t.site.top[0] - x, t.site.top[2] - z) > P.out) { this.takeDown(t); this.hung.delete(key); }
  }

  /**
   * The tripod (one static compound of its three poles), the chain hung plumb from it on a cone joint at its top, the
   * pot hung plumb from the chain's end on a point joint. One taken down before comes back as it was: swinging,
   * still, or cut down where it fell (made as at first, then put as kept: docs/PHYSICS.md, "Kept as left").
   */
  private hang(s: PotSite): void {
    const P = CAMP_POT, w = this.world, [tx, ty, tz] = s.top, legs: number[] = [];
    const poles = s.feet.map(([fx, fy, fz]) => {
      const dx = fx - tx, dy = fy - ty, dz = fz - tz, l = Math.hypot(dx, dy, dz), ux = dx / l, uy = dy / l, uz = dz / l;
      // (the pole's own up turned onto the way from the top to its foot)
      const qx = uz, qz = -ux, qw = 1 + uy, n = Math.hypot(qx, qz, qw), turn = [qx / n, 0, qz / n, qw / n] as const;
      legs.push(tx + dx / 2, ty + dy / 2, tz + dz / 2, turn[0], 0, turn[2], turn[3], 2 * P.leg, l, 2 * P.leg, 0);
      return { box: [P.leg, l / 2, P.leg] as const, at: [dx / 2, dy / 2, dz / 2] as const, turn };
    });
    const tripod = w.addCompound(poles, tx, ty, tz, 0, 0, 0, 1, 'static');
    const end = ty - P.hook - P.chain;
    const chain = w.addCompound([{ box: [P.link, P.chain / 2, P.link], at: [0, 0, 0], density: P.iron }], tx, end + P.chain / 2, tz, 0, 0, 0, 1, 'dynamic');
    const pot = w.addCompound([{ drum: [P.tall / 2, P.r], at: [0, 0, 0], density: P.kg / (Math.PI * P.r * P.r * P.tall) }], tx, end - P.bail - P.tall / 2, tz, 0, 0, 0, 1, 'dynamic');
    for (const h of [chain, pot]) w.setDamping(h, P.damp[0], P.damp[1]);
    const k = this.kept.get(s.key);
    const hook = k && !k.hook ? -1 : w.joinCone(tripod, chain, tx, ty, tz, 0, -1, 0, P.cone);
    const bail = w.joinPoint(chain, pot, tx, end, tz);
    if (k) {
      w.restoreBody(chain, k.chain); w.restoreBody(pot, k.pot);
      if (k.hook) w.restoreJoint(hook, k.hook);
      w.restoreJoint(bail, k.bail);
    }
    this.hung.set(s.key, { site: s, tripod, chain, pot, hook, bail, legs });
  }

  private takeDown(t: Hung): void {
    const w = this.world;
    this.kept.set(t.site.key, { chain: w.saveBody(t.chain), pot: w.saveBody(t.pot), hook: w.joined(t.hook) ? w.saveJoint(t.hook) : null, bail: w.saveJoint(t.bail) });
    for (const h of [t.pot, t.chain, t.tripod]) w.remove(h);
  }

  /** True if engine body h is a hung pot (the hero's body knocks it, as it does no other body that is not a rock). */
  knocks(h: number): boolean {
    for (const t of this.hung.values()) if (t.pot === h) return true;
    return false;
  }

  /** The chain's ends where it is now (into a and b): its top and its end. */
  private ends(t: Hung, a: Vec, b: Vec): void {
    this.world.read(t.chain, B);
    const [x, y, z] = turn(B[3], B[4], B[5], B[6], 0, CAMP_POT.chain / 2, 0);
    a[0] = B[0] + x; a[1] = B[1] + y; a[2] = B[2] + z;
    b[0] = B[0] - x; b[1] = B[1] - y; b[2] = B[2] - z;
  }

  /** A stroke from (x0, y0, z0) to (x1, y1, z1) through a hung chain, from the tripod's top to its end (within `rad` m), unhooks it: chain and pot fall. True if one did. */
  cut(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, rad: number): boolean {
    const w = this.world;
    for (const t of this.hung.values()) {
      if (!w.joined(t.hook)) continue;
      this.ends(t, A, E);
      const [tx, ty, tz] = t.site.top;
      if (segments(x0, y0, z0, x1, y1, z1, tx, ty, tz, E[0], E[1], E[2]) > rad) continue;
      w.unjoin(t.hook);
      return true;
    }
    return false;
  }

  /** Once a frame, after the trebuchets (which clear piecesDrawn): each tripod's poles and pot into piecesDrawn, each chain into ropeLines (from the top while it hangs). */
  draw(): void {
    const w = this.world, P = CAMP_POT;
    for (const t of this.hung.values()) {
      piecesDrawn.push(...t.legs);
      w.read(t.pot, B);
      piecesDrawn.push(B[0], B[1], B[2], B[3], B[4], B[5], B[6], 2 * P.r, P.tall, 2 * P.r, 2);
      this.ends(t, A, E);
      if (w.joined(t.hook)) ropeLines.push(...t.site.top, E[0], E[1], E[2]);
      else ropeLines.push(A[0], A[1], A[2], E[0], E[1], E[2]);
    }
  }

  /** Takes every pot out of the world. */
  dispose(): void {
    for (const t of this.hung.values()) for (const h of [t.pot, t.chain, t.tripod]) this.world.remove(h);
    this.hung.clear();
    this.kept.clear();
  }
}
