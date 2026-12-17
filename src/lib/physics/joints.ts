/**
 * Objects stuck together (docs/PHYSICS.md, "Sticking objects together"): pairs of rocks, and the engine's joint of
 * each pair while both have engine bodies. The pairs are kept by the objects, not by engine handles: an object gets a
 * new engine body every time it comes back into play, and its joint is made again then.
 */
import { movedRock, type RockBody } from '../rocks/field';
import type { RockBodies } from './rocks';
import { WHEEL, type PhysicsWorld } from './world';
import { GROUND } from './ground';
import { railAt, railNear, railTurn } from './rails';

/** A wheel on the engine's wheels of the object it is on (PhysicsWorld.addWheels): where its spring hangs from in that object's frame, its radius and width. */
type WheelAt = Parameters<PhysicsWorld['addWheels']>[1][number];
/**
 * A pair stuck together (`fixed`, by the engine's joint j while both have bodies; `at`: a ball joint there instead, in
 * a's frame), or b a wheel on a's wheels (`wheel`: no joint; see Joints.ride).
 */
type Pair = { a: RockBody; b: RockBody; kind: 'fixed' | 'wheel'; j: number; ha: number; hb: number; f: number; s?: number; at?: readonly [number, number, number] };
const WP = new Float64Array(7), PS = new Float64Array(16), RA = new Float64Array(6);
/**
 * How fast (m/s) an object on wheels must go for its wheels' friction to be let off while they are locked. The engine's
 * brake locks a wheel turning too slowly for it to stop in a step (here under 40 N·m × 0.3 m / (0.9 kg·m² × 60/s) =
 * 0.22 m/s), and a locked wheel never turns again: let off for the step a push sets them turning, they are a brake after.
 */
const ROLLS = 0.3;
/**
 * How far a joint's eased force goes to its force each sweep (a time of ~4 frames): a joint breaks on a load, not on
 * the one step a stack lands in (a 125 kg crate stopped from 10 m/s in a step is ~75 kN). Measured eased peaks: stuck
 * stacks 18 kN, a cart's wheels 25 kN, a thrown stuck pair landing 147 kN (docs/PHYSICS.md, "Snapping and cutting").
 */
const EASE = 0.25;
/**
 * A hinge to the world: about the axis (ax, ay, az) through (x, y, z), from `lo` to `hi` rad of the turn `q0` (the
 * object's when pinned). `slide`: a slider instead, along the axis from `lo` to `hi` m of (x, y, z), its middle's then.
 * `sprung` [stiffness N/m or N·m/rad, damping N·s/m or N·m·s/rad]: pushed back to where it was pinned by a spring each
 * step (Joints.spring; a trampoline's bed, a springboard), `lo` to `hi` its end stops. `friction`: its hinge's or
 * slider's own, else the carts'.
 */
export type Pin = { x: number; y: number; z: number; ax: number; ay: number; az: number; lo: number; hi: number; q0: readonly [number, number, number, number]; slide?: boolean; springs?: readonly PinSpring[]; friction?: number; sprung?: readonly [number, number] };
/** A spring from the world point `a` to the point `pb` of a pinned object (its own frame), `len` m at rest, of `stiffness` N/m and `damping` N·s/m (a gate's closer). */
type PinSpring = { a: readonly [number, number, number]; pb: readonly [number, number, number]; len: number; stiffness: number; damping: number };
/**
 * A rope from the point `pa` of a (its own frame; a null: the world, `pa` a world point) to `pb` of b, `len` m long.
 * `strength` (N): it snaps pulled harder. `gaps`: a rope bridge's, the first and last gap it spans (gap k between
 * plank k − 1 and plank k; 0 and n at the banks): one that spans one gap is a rope that is there to be seen and cut,
 * one that spans more holds the planks' shape (docs/PHYSICS.md, "Rope bridges"). `chain`: iron, drawn as such.
 */
export type Rope = { a: RockBody | null; pa: readonly [number, number, number]; b: RockBody; pb: readonly [number, number, number]; len: number; strength?: number; gaps?: readonly [number, number]; chain?: boolean };

/** A counterweight lift's rope: from pa of a (in a's own frame) up to the wheel at fa, across to the wheel at fb (both fixed in the world) and down to pb of b; `len` m in all (it goes slack, never longer). */
export type Pulley = { a: RockBody; pa: readonly [number, number, number]; fa: readonly [number, number, number]; b: RockBody; pb: readonly [number, number, number]; fb: readonly [number, number, number]; len: number };
/** A zipline's cable: from (x1, y1, z1) to (x2, y2, z2), sagging `sag` m at its middle under the straight line (a parabola). */
export type Cable = { x1: number; y1: number; z1: number; x2: number; y2: number; z2: number; sag: number; friction?: number };
/** A mine cart's track: the curve its cart's middle runs on (`pts`, rails.ts), the rails' tops' (`top`, under it), rubbing at `friction` N. */
export type Rail = { pts: readonly number[]; top: readonly number[]; friction?: number };

/**
 * A link between two pinned objects' joints to the world: b's hinge turning k times as far as a's (the other way; the
 * same way for k < 0: gears), or (`rack`) b's slider sliding k m for each rad a's hinge turns. Joined while `on` (a
 * clutch let out holds nothing).
 */
export type Link = { readonly a: RockBody; readonly b: RockBody; readonly k: number; readonly rack: boolean; on: boolean; j: number; ja: number; jb: number };

/** The world point of the point p of b's own frame, where b lies now. */
export function turned(b: Pick<RockBody, 'x' | 'y' | 'z' | 'qx' | 'qy' | 'qz' | 'qw'>, p: readonly [number, number, number]): [number, number, number] {
  // (v + 2w(q×v) + 2q×(q×v), q = (qx, qy, qz), w = qw)
  const [x, y, z] = p, tx = 2 * (b.qy * z - b.qz * y), ty = 2 * (b.qz * x - b.qx * z), tz = 2 * (b.qx * y - b.qy * x);
  return [b.x + x + b.qw * tx + b.qy * tz - b.qz * ty, b.y + y + b.qw * ty + b.qz * tx - b.qx * tz, b.z + z + b.qw * tz + b.qx * ty - b.qy * tx];
}

/** The turn a then b (quaternions x, y, z, w), into out[o..o+3]. */
export function twist(ax: number, ay: number, az: number, aw: number, bx: number, by: number, bz: number, bw: number, out: number[] | Float64Array, o: number): void {
  out[o] = aw * bx + ax * bw + ay * bz - az * by;
  out[o + 1] = aw * by - ax * bz + ay * bw + az * bx;
  out[o + 2] = aw * bz + ax * by - ay * bx + az * bw;
  out[o + 3] = aw * bw - ax * bx - ay * by - az * bz;
}

/** Wheel w's place and turn in deck a's own frame, into r (7 numbers). */
function onDeck(a: RockBody, w: RockBody, r: number[]): void {
  const p = turned({ x: 0, y: 0, z: 0, qx: -a.qx, qy: -a.qy, qz: -a.qz, qw: a.qw }, [w.x - a.x, w.y - a.y, w.z - a.z]);
  r[0] = p[0]; r[1] = p[1]; r[2] = p[2];
  twist(-a.qx, -a.qy, -a.qz, a.qw, w.qx, w.qy, w.qz, w.qw, r, 3);
}

export class Joints {
  private pairs: Pair[] = [];
  /** Per object with wheels on it: the handle its wheels were set on (−1: none), the wheels in order and where each is, each one's pose on it when last put (onDeck), and whether they changed since. */
  private decks = new Map<RockBody, { h: number; on: RockBody[]; at: WheelAt[]; rel: number[][]; changed: boolean }>();
  private lifted: RockBody[] = [];
  /** The objects with wheels on them whose hand brake is on (brake). */
  private hands = new Set<RockBody>();
  /** `l`: the pin's point in b's own frame, as b was when pinned. */
  private pins: Array<{ b: RockBody; p: Pin; j: number; hb: number; at: number; s: number[]; l: [number, number, number] }> = [];
  private ropes: Array<{ r: Rope; j: number; ha: number; hb: number; f: number }> = [];
  private links: Link[] = [];
  private cables: Array<{ b: RockBody; c: Cable; j: number; hb: number }> = [];
  private rails: Array<{ b: RockBody; r: Rail; j: number; hb: number }> = [];
  private pulleys: Array<{ p: Pulley; j: number; ha: number; hb: number }> = [];
  /** The ropes that snapped in the last sweep (gone for good). */
  readonly snapped: Rope[] = [];
  /** The lashings that gave in the last sweep: each its two objects. */
  readonly gave: Array<readonly [RockBody, RockBody]> = [];
  /** `friction`: a hinge's and a wheel's (N·m). `strength` (N): a stuck pair pulled (or pushed) apart harder tears. */
  constructor(private world: PhysicsWorld, private rocks: RockBodies, private friction = 0, private strength = Infinity) {}

  /** The pairs stuck, lashings not counted. */
  get count(): number { return this.pairs.length - this.lashings; }
  /** The lashings holding (pairs with a strength of their own). */
  get lashings(): number { return this.pairs.reduce((n, p) => n + (p.s === undefined ? 0 : 1), 0); }

  /**
   * a and b are stuck from now on (nothing if they are the same or already are): `fixed`, or b a wheel at `w` on a's
   * engine wheels (`wheel`: it has no body while it is, and is put where its wheel is). `strength` (N): a lashing, which
   * gives alone held harder (not at the joints' own strength, freeing the looser one of everything). `at`: held only at
   * that world point (as both lie now), each free to turn about it, as a lashing holds. True if the pair is new.
   */
  add(a: RockBody, b: RockBody, kind: 'fixed' | 'wheel' = 'fixed', w?: WheelAt, strength?: number, at?: readonly [number, number, number]): boolean {
    if (a === b || this.pairs.some((p) => (p.a === a && p.b === b) || (p.a === b && p.b === a))) return false;
    const local = at && turned({ x: 0, y: 0, z: 0, qx: -a.qx, qy: -a.qy, qz: -a.qz, qw: a.qw }, [at[0] - a.x, at[1] - a.y, at[2] - a.z]);
    this.pairs.push({ a, b, kind, j: -1, ha: -1, hb: -1, f: 0, s: strength, at: local });
    if (kind === 'wheel') {
      const d = this.decks.get(a) ?? this.decks.set(a, { h: -1, on: [], at: [], rel: [], changed: true }).get(a)!;
      const r: number[] = [];
      onDeck(a, b, r);
      d.on.push(b); d.at.push(w!); d.rel.push(r); d.changed = true;
      this.rocks.mount(b, a);
    }
    return true;
  }

  /** b turns on the world from now on (a gate's leaf on its post): not a pair, so not in `count`, `group` or `forget`. */
  pin(b: RockBody, p: Pin): void {
    this.pins.push({ b, p, j: -1, hb: -1, at: 0, s: [], l: turned({ x: 0, y: 0, z: 0, qx: -b.qx, qy: -b.qy, qz: -b.qz, qw: b.qw }, [p.x - b.x, p.y - b.y, p.z - b.z]) });
  }

  /** Whether b is pinned with no play (a post, a springboard's block): a wall to the walker, not a thing to push. */
  fixed(b: RockBody): boolean {
    return this.pins.some((n) => n.b === b && n.p.hi - n.p.lo <= 0.002 && !n.p.sprung);
  }

  /**
   * Each step: a sprung pin (Pin.sprung) pushed back toward where it was pinned, −k·x − c·v along its slider (a torque
   * about its hinge), its own weight carried there (it rests where it was put; only what bears on it moves it). A force,
   * as Hooke's: the engine's own soft limits (Catto's soft constraints, implicit) ate a quarter of each swing at 400 kg
   * on 40 kN/m, half at the hero's 86 kg, and a trampoline threw nobody up.
   */
  spring(): void {
    for (const n of this.pins) {
      const p = n.p, k = p.sprung;
      if (!k || n.j < 0 || !this.world.joined(n.j)) continue;
      const x = this.world.angle(n.j) + n.at;
      this.world.read(n.hb, PS);
      // (its weight's pull along the slider, or its turn about the hinge: (r × (0, −mg, 0))·a, r from the hinge to its middle)
      const mg = this.world.mass(n.hb) * this.world.gravity, own = p.slide ? -mg * p.ay : mg * ((PS[2] - p.z) * p.ax - (PS[0] - p.x) * p.az);
      const f = -k[0] * x - k[1] * (p.slide ? PS[7] * p.ax + PS[8] * p.ay + PS[9] * p.az : PS[10] * p.ax + PS[11] * p.ay + PS[12] * p.az) - own;
      // (not waking it: at rest it sleeps, its weight carried; what bears on it wakes it)
      if (p.slide) this.world.addForceAt(n.hb, f * p.ax, f * p.ay, f * p.az, PS[0], PS[1], PS[2], false);
      else this.world.addTorque(n.hb, f * p.ax, f * p.ay, f * p.az, false);
    }
  }

  /** Whether b is stuck to anything. */
  tied(b: RockBody): boolean {
    return this.pairs.some((p) => p.a === b || p.b === b);
  }

  /** r's two ends are tied from now on (a rope bridge's planks): joined while each end that is an object has a body. */
  rope(r: Rope): void {
    this.ropes.push({ r, j: -1, ha: -1, hb: -1, f: 0 });
  }

  /** b runs along cable c from now on (a zipline's trolley): joined while it has a body. */
  cable(b: RockBody, c: Cable): void {
    this.cables.push({ b, c, j: -1, hb: -1 });
  }

  /** b runs along track r from now on (a mine cart): joined while it has a body. */
  rail(b: RockBody, r: Rail): void {
    this.rails.push({ b, r, j: -1, hb: -1 });
  }

  /** b's joint on its cable this frame (angle(): how far along it is), or −1. */
  cabled(b: RockBody): number {
    const n = this.cables.find((n) => n.b === b);
    return n && n.j >= 0 && this.world.joined(n.j) ? n.j : -1;
  }

  /** The trolley whose cable passes within `rad` m of the stroke (x0, y0, z0)–(x1, y1, z1), its cable and where it was
   *  cut, the cable gone for good; else null. */
  uncable(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, rad: number): { b: RockBody; c: Cable; at: [number, number, number] } | null {
    const on = [0], y = (c: Cable, t: number) => c.y1 + (c.y2 - c.y1) * t - 4 * c.sag * t * (1 - t);
    for (let i = 0; i < this.cables.length; i++) {
      const n = this.cables[i], c = n.c;
      // (the sagging cable as 16 straight pieces: ≤ 2 cm off it at its 1 % sag)
      for (let k = 0; k < 16; k++) {
        const t = k / 16, u = (k + 1) / 16;
        if (segments(x0, y0, z0, x1, y1, z1, c.x1 + (c.x2 - c.x1) * t, y(c, t), c.z1 + (c.z2 - c.z1) * t, c.x1 + (c.x2 - c.x1) * u, y(c, u), c.z1 + (c.z2 - c.z1) * u, on) > rad) continue;
        if (n.j >= 0) this.world.unjoin(n.j);
        this.cables.splice(i, 1);
        const s = (k + on[0]) / 16;
        return { b: n.b, c, at: [c.x1 + (c.x2 - c.x1) * s, y(c, s), c.z1 + (c.z2 - c.z1) * s] };
      }
    }
    return null;
  }

  /** p's two objects hung on its rope over its two wheels from now on (a counterweight lift): joined while both have bodies. */
  pulley(p: Pulley): void {
    this.pulleys.push({ p, j: -1, ha: -1, hb: -1 });
  }

  /** The joint of the pulley a hangs from this frame (ropeLength(): how much of it is out), or −1. */
  pulleyed(a: RockBody): number {
    const n = this.pulleys.find((n) => n.p.a === a || n.p.b === a);
    return n && n.j >= 0 && this.world.joined(n.j) ? n.j : -1;
  }

  /** The pulley (a lift's) whose rope passes within `rad` m of the stroke, where it was cut and how much rope is left
   *  from there to its first object and to its second, the rope gone for good; else null. */
  unpulley(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, rad: number): { p: Pulley; at: [number, number, number]; left: number; right: number } | null {
    const on = [0];
    for (let i = 0; i < this.pulleys.length; i++) {
      const n = this.pulleys[i], { a, b, fa, fb } = n.p;
      // (its three straight runs: up from the deck, across between the wheels, down to the weight)
      const run = [turned(a, n.p.pa), fa, fb, turned(b, n.p.pb)], len = [0, 1, 2].map((k) => Math.hypot(run[k + 1][0] - run[k][0], run[k + 1][1] - run[k][1], run[k + 1][2] - run[k][2]));
      for (let k = 0; k < 3; k++) {
        const [p, q] = [run[k], run[k + 1]];
        if (segments(x0, y0, z0, x1, y1, z1, p[0], p[1], p[2], q[0], q[1], q[2], on) > rad) continue;
        if (n.j >= 0) this.world.unjoin(n.j);
        this.pulleys.splice(i, 1);
        const t = on[0], left = len.slice(0, k).reduce((s, l) => s + l, 0) + t * len[k];
        return { p: n.p, at: [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t], left, right: len[0] + len[1] + len[2] - left };
      }
    }
    return null;
  }

  /** a's and b's joints to the world linked from now on, joined while it is on (both pinned: see Link). */
  link(a: RockBody, b: RockBody, k: number, rack: boolean, on: boolean): Link {
    const l: Link = { a, b, k, rack, on, j: -1, ja: -1, jb: -1 };
    this.links.push(l);
    return l;
  }

  /**
   * Link l thrown in (on) or let out. Thrown in, the joints to the world of every object it reaches through links are
   * made anew, so each starts where its object is and the links are made matching (the engine's gears take their
   * error mod 2π: a hinge that turned on its own since would be snapped up to half a turn).
   */
  engage(l: Link, on: boolean): void {
    l.on = on;
    if (!on) { this.world.enable(l.j, false); return; }
    const reach = [l.a, l.b];
    for (let i = 0; i < reach.length; i++) for (const m of this.links) {
      const o = m.a === reach[i] ? m.b : m.b === reach[i] ? m.a : null;
      if (o && !reach.includes(o)) reach.push(o);
    }
    for (const n of this.pins) if (reach.includes(n.b) && n.j >= 0) { this.world.unjoin(n.j); n.j = -1; }
    this.bind();
  }

  /** The hand brake of the wheels under a (a cart's deck) on or off: on, they are held by the engine's hand brake (WHEEL.hand) and do not turn. */
  brake(a: RockBody, on: boolean): void {
    if (on) this.hands.add(a); else this.hands.delete(a);
    const d = this.decks.get(a);
    if (d && d.h >= 0 && this.world.wheeled(d.h)) this.world.drive(d.h, 0, this.axle(a), on ? 1 : 0);
  }
  braked(a: RockBody): boolean { return this.hands.has(a); }

  /** b is pinned no more: its joint to the world (and its springs) go, and are not made again. */
  unpin(b: RockBody): void {
    const i = this.pins.findIndex((n) => n.b === b);
    if (i < 0) return;
    const n = this.pins[i];
    if (n.j >= 0) this.world.unjoin(n.j);
    for (const j of n.s) this.world.unjoin(j);
    this.pins.splice(i, 1);
  }

  /** b's hinge to the world this frame (j) and how far it had turned from its pin's q0 when joined (at, rad; a slider's m), or null. */
  pinned(b: RockBody): { j: number; at: number } | null {
    const n = this.pins.find((n) => n.b === b);
    return n && n.j >= 0 && this.world.joined(n.j) ? n : null;
  }

  /** The engine's joint of the pair (a, b) this frame, or −1 (no such pair, or one of them has no body). */
  joint(a: RockBody, b: RockBody): number {
    const p = this.pairs.find((p) => p.a === a && p.b === b);
    return p && p.j >= 0 && this.world.joined(p.j) ? p.j : -1;
  }

  /** Every object stuck to b, directly or through others (not b itself). */
  group(b: RockBody): RockBody[] {
    const out = [b];
    for (let i = 0; i < out.length; i++) for (const p of this.pairs) {
      const o = p.a === out[i] ? p.b : p.b === out[i] ? p.a : null;
      if (o && !out.includes(o)) out.push(o);
    }
    return out.slice(1);
  }

  /** a and b are stuck no more (to each other: each stays stuck to the rest). True if they were. */
  unpair(a: RockBody, b: RockBody): boolean {
    const i = this.pairs.findIndex((p) => (p.a === a && p.b === b) || (p.a === b && p.b === a));
    if (i < 0) return false;
    if (this.pairs[i].j >= 0) this.world.unjoin(this.pairs[i].j);
    this.pairs.splice(i, 1);
    return true;
  }

  /** b is stuck to nothing any more. True if it was stuck. */
  forget(b: RockBody): boolean {
    let was = false;
    for (let i = this.pairs.length - 1; i >= 0; i--) {
      const p = this.pairs[i];
      if (p.a !== b && p.b !== b) continue;
      if (p.j >= 0) this.world.unjoin(p.j);
      if (p.kind === 'wheel') this.unwheel(p.a, p.b);
      this.pairs.splice(i, 1);
      was = true;
    }
    return was;
  }

  /** Whether rope r is still tied (not cut). */
  has(r: Rope): boolean { return this.ropes.some((n) => n.r === r); }

  /** Each body hung by a chain (a rope marked chain) still tied, into out. */
  chained(out: RockBody[]): RockBody[] {
    out.length = 0;
    for (const n of this.ropes) if (n.r.chain) out.push(n.r.b);
    return out;
  }

  /** The ropes that `cut` says to, gone for good (their joints with them). */
  cut(cut: (r: Rope) => boolean): Rope[] {
    const out: Rope[] = [];
    for (let i = this.ropes.length - 1; i >= 0; i--) {
      const n = this.ropes[i];
      if (!cut(n.r)) continue;
      if (n.j >= 0) this.world.unjoin(n.j);
      this.ropes.splice(i, 1);
      out.push(n.r);
    }
    return out;
  }

  /**
   * The rope there to be seen (one spanning one gap of its bridge, or one of no bridge: a log trap's) nearest the
   * stroke (x0, y0, z0)–(x1, y1, z1) as it lies now, if within `rad` m of it; else null.
   */
  ropeAt(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, rad: number): Rope | null {
    let best: Rope | null = null, bd = rad;
    for (const { r } of this.ropes) {
      if (r.gaps && r.gaps[0] !== r.gaps[1]) continue;
      const p = r.a ? turned(r.a, r.pa) : r.pa, q = turned(r.b, r.pb);
      const d = segments(x0, y0, z0, x1, y1, z1, p[0], p[1], p[2], q[0], q[1], q[2]);
      if (d < bd) { bd = d; best = r; }
    }
    return best;
  }

  /**
   * Every rope there to be seen as straight pieces into `out` (6 numbers each), where its ends lie now: a bridge's ropes
   * spanning one gap (hang), each zipline's cable, each counterweight lift's rope (taut: up, across, down).
   */
  strands(out: number[], chains: number[] = out): void {
    for (const { r } of this.ropes) {
      if (r.gaps && r.gaps[0] !== r.gaps[1]) continue;
      const [x1, y1, z1] = r.a ? turned(r.a, r.pa) : r.pa, [x2, y2, z2] = turned(r.b, r.pb);
      hang(r.chain ? chains : out, x1, y1, z1, x2, y2, z2, r.len);
    }
    for (const { c } of this.cables) sag(out, c.x1, c.y1, c.z1, c.x2, c.y2, c.z2, c.sag, Math.hypot(c.x2 - c.x1, c.y2 - c.y1, c.z2 - c.z1));
    for (const { p } of this.pulleys) out.push(...turned(p.a, p.pa), ...p.fa, ...p.fa, ...p.fb, ...p.fb, ...turned(p.b, p.pb));
    for (const n of this.pins) if (n.s.length && this.world.joined(n.s[0])) for (const k of n.p.springs!) out.push(...k.a, ...turned(n.b, k.pb));
  }

  /**
   * Once a frame, after the engine has stepped: pairs with a carried object are forgotten, and a pair the engine
   * held with more than its strength (eased: EASE) tears (the one of it stuck to fewest is freed of everything; the freed objects
   * are returned, for the message); a rope pulled past its strength snaps (`snapped`); then each joint missing is
   * made (bind). A lashing (a pair with its own strength) held past it gives alone (`gave`). A pair with a `driven` object (moved by the game, not the engine: its joint's force is whatever
   * it takes, measured 195 kN eased dragging a partner through a rewind) does not tear, and its force starts afresh.
   */
  sweep(driven?: (b: RockBody) => boolean): readonly RockBody[] {
    const lifted = this.lifted;
    lifted.length = 0;
    this.snapped.length = 0;
    this.gave.length = 0;
    for (const p of this.pairs) {
      if (p.a.state === 'carried' && !lifted.includes(p.a)) lifted.push(p.a);
      if (p.b.state === 'carried' && !lifted.includes(p.b)) lifted.push(p.b);
    }
    for (const o of lifted) this.forget(o);
    for (let i = this.pairs.length - 1; i >= 0; i--) {
      const p = this.pairs[i];
      if (!p || p.j < 0 || !this.world.joined(p.j)) continue;
      if (driven && (driven(p.a) || driven(p.b))) { p.f = 0; continue; }
      p.f += (this.world.force(p.j) - p.f) * EASE;
      if (!(p.f > (p.s ?? this.strength))) continue;
      // (a lashing: only it gives; the others are not told)
      if (p.s !== undefined) { this.gave.push([p.a, p.b]); this.unpair(p.a, p.b); continue; }
      // shortcut: a torn stack frees a whole object, not the one joint (a pair's tear frees the looser end of everything), upgrade if stacks should split pair by pair
      const ties = (b: RockBody) => this.pairs.reduce((n, q) => n + (q.a === b || q.b === b ? 1 : 0), 0);
      const o = ties(p.a) < ties(p.b) ? p.a : p.b;
      this.forget(o);
      lifted.push(o);
      i = Math.min(i, this.pairs.length);
    }
    for (let i = this.ropes.length - 1; i >= 0; i--) {
      const n = this.ropes[i];
      if (n.j < 0 || !this.world.joined(n.j)) continue;
      n.f += (this.world.force(n.j) - n.f) * EASE;
      if (!(n.f > (n.r.strength ?? Infinity))) continue;
      this.world.unjoin(n.j);
      this.ropes.splice(i, 1);
      this.snapped.push(n.r);
    }
    this.bind();
    this.ride();
    return lifted;
  }

  /** The brake (0–1 of WHEEL.brake) of the wheels under deck a: their friction on their axles, more on sand and mud (the ground under the deck). */
  private axle(a: RockBody): number {
    return this.friction * GROUND[this.world.ground(a.x, a.z)].axle / WHEEL.brake;
  }

  /**
   * Each object wheels are on (a cart's deck) set on the engine's wheels (made again when its body or its wheels change,
   * each braked by `friction` as on an axle), and, while it is awake, each of its wheels put where the engine's is.
   */
  private ride(): void {
    for (const [a, d] of this.decks) {
      const h = this.rocks.handle(a) ?? -1;
      // (a body that went took its wheels with it; a new one under the same handle has none)
      if (d.changed || h !== d.h || (h >= 0 && !this.world.wheeled(h))) {
        d.h = h; d.changed = false;
        if (!d.on.length) { if (h >= 0) this.world.unwheel(h); this.decks.delete(a); continue; }
        if (h >= 0) { this.world.addWheels(h, d.at); this.world.drive(h, 0, this.axle(a), this.hands.has(a) ? 1 : 0); }
      }
      // (no body, beyond play: another player's word moves the deck alone, and its wheels go with it as they last lay on it)
      // shortcut: they do not turn as it goes, upgrade if a cart rolling beyond play is ever seen close enough to tell
      if (h < 0) {
        for (let i = 0; i < d.on.length; i++) {
          const w = d.on[i], r = d.rel[i], p = turned(a, [r[0], r[1], r[2]]);
          w.x = p[0]; w.y = p[1]; w.z = p[2];
          twist(a.qx, a.qy, a.qz, a.qw, r[3], r[4], r[5], r[6], WP, 0);
          w.qx = WP[0]; w.qy = WP[1]; w.qz = WP[2]; w.qw = WP[3];
          w.vx = a.vx; w.vy = a.vy; w.vz = a.vz;
          movedRock(w);
        }
        continue;
      }
      if (!this.world.isActive(h)) continue;
      let locked = true;
      for (let i = 0; i < d.on.length && locked; i++) locked = this.world.spin(h, i) === 0;
      this.world.drive(h, 0, locked && Math.hypot(a.vx, a.vz) > ROLLS ? 0 : this.axle(a), this.hands.has(a) ? 1 : 0);
      for (let i = 0; i < d.on.length; i++) {
        const w = d.on[i], P = this.world.wheel(h, i, WP);
        w.x = P[0]; w.y = P[1]; w.z = P[2]; w.qx = P[3]; w.qy = P[4]; w.qz = P[5]; w.qw = P[6];
        w.vx = a.vx; w.vy = a.vy; w.vz = a.vz;
        movedRock(w);
        onDeck(a, w, d.rel[i]);
      }
    }
  }

  /** Wheel b off a's wheels: a barrel of its own again. */
  private unwheel(a: RockBody, b: RockBody): void {
    const d = this.decks.get(a)!, i = d.on.indexOf(b);
    d.on.splice(i, 1); d.at.splice(i, 1); d.rel.splice(i, 1); d.changed = true;
    this.rocks.mount(b, null);
  }

  /** Each pair, pin, rope and link whose objects have engine bodies and no live joint gets its joint. */
  private bind(): void {
    for (const p of this.pairs) {
      const ha = this.rocks.handle(p.a) ?? -1, hb = this.rocks.handle(p.b) ?? -1;
      if (p.kind === 'wheel' || (p.j >= 0 && this.world.joined(p.j) && ha === p.ha && hb === p.hb)) continue;
      // (a body that went took its joint with it; one of the pair alone that is new has a stale one)
      if (p.j >= 0) this.world.unjoin(p.j);
      p.j = -1;
      if (ha < 0 || hb < 0) continue;
      p.j = p.at ? this.world.joinPoint(ha, hb, ...turned(p.a, p.at)) : this.world.joinFixed(ha, hb);
      p.ha = ha; p.hb = hb;
    }
    for (const n of this.pins) {
      const hb = this.rocks.handle(n.b) ?? -1;
      if (n.j >= 0 && this.world.joined(n.j) && hb === n.hb) continue;
      if (n.j >= 0) this.world.unjoin(n.j);
      n.j = -1;
      if (hb < 0) continue;
      // (its limits are from where it is now: back in play swung open, it is that far through them already)
      const { p, b } = n, [x0, y0, z0, w0] = p.q0;
      if (p.slide) {
        // (from where its body is: made before this frame's steps, it fell through them, 37 mm in 3)
        this.world.read(hb, PS);
        const now = (PS[0] - p.x) * p.ax + (PS[1] - p.y) * p.ay + (PS[2] - p.z) * p.az;
        n.j = this.world.joinSliderAt(-1, hb, p.ax, p.ay, p.az, p.lo - now, p.hi - now, p.friction ?? this.friction);
        n.hb = hb; n.at = now;
        continue;
      }
      // (its body was made before this frame's steps and fell through them: hung back on its pin as it is turned, or it
      // swings off its middle, a wheel faster and slower each turn; measured 18 mm off)
      this.world.read(hb, PS);
      b.x = PS[0]; b.y = PS[1]; b.z = PS[2]; b.qx = PS[3]; b.qy = PS[4]; b.qz = PS[5]; b.qw = PS[6];
      const [ex, ey, ez] = turned(b, n.l);
      b.x += p.x - ex; b.y += p.y - ey; b.z += p.z - ez;
      b.vx = 0; b.vy = 0; b.vz = 0; b.wx = PS[10]; b.wy = PS[11]; b.wz = PS[12];
      this.rocks.put(b);
      // (r = q·q0⁻¹, its turn since pinned in world axes; its twist about the axis is how far it has swung)
      const rx = w0 * b.qx - x0 * b.qw - b.qy * z0 + b.qz * y0, ry = w0 * b.qy - y0 * b.qw - b.qz * x0 + b.qx * z0;
      const rz = w0 * b.qz - z0 * b.qw - b.qx * y0 + b.qy * x0, rw = w0 * b.qw + x0 * b.qx + y0 * b.qy + z0 * b.qz;
      const now = 2 * Math.atan2(rx * p.ax + ry * p.ay + rz * p.az, rw);
      // (a full turn or more: no limits, a wheel on its axle)
      const free = p.hi - p.lo >= 2 * Math.PI;
      n.j = this.world.joinHingeAt(-1, hb, p.x, p.y, p.z, p.ax, p.ay, p.az, free ? -Math.PI : p.lo - now, free ? Math.PI : p.hi - now, p.friction ?? this.friction);
      n.hb = hb; n.at = now;
      // (its springs with it: at their length when it is where it was pinned, so swung they pull it back)
      for (const j of n.s) this.world.unjoin(j);
      n.s.length = 0;
      for (const k of p.springs ?? []) n.s.push(this.world.joinSpring(-1, hb, ...k.a, ...turned(b, k.pb), k.len, k.stiffness, k.damping));
    }
    for (const n of this.ropes) {
      const { r } = n, ha = r.a ? this.rocks.handle(r.a) ?? -1 : -1, hb = this.rocks.handle(r.b) ?? -1;
      if (n.j >= 0 && this.world.joined(n.j) && ha === n.ha && hb === n.hb) continue;
      if (n.j >= 0) this.world.unjoin(n.j);
      n.j = -1;
      if (hb < 0 || (r.a && ha < 0)) continue;
      const [x1, y1, z1] = r.a ? turned(r.a, r.pa) : r.pa, [x2, y2, z2] = turned(r.b, r.pb);
      n.j = this.world.joinRope(ha, hb, x1, y1, z1, x2, y2, z2, r.len);
      n.ha = ha; n.hb = hb;
    }
    for (const n of this.cables) {
      const hb = this.rocks.handle(n.b) ?? -1;
      if (n.j >= 0 && this.world.joined(n.j) && hb === n.hb) continue;
      if (n.j >= 0) this.world.unjoin(n.j);
      n.j = -1;
      if (hb < 0) continue;
      const { c } = n;
      n.j = this.world.joinCable(hb, c.x1, c.y1, c.z1, c.x2, c.y2, c.z2, c.sag, c.friction ?? 0);
      n.hb = hb;
    }
    for (const n of this.rails) {
      const hb = this.rocks.handle(n.b) ?? -1;
      if (n.j >= 0 && this.world.joined(n.j) && hb === n.hb) continue;
      if (n.j >= 0) this.world.unjoin(n.j);
      n.j = -1;
      if (hb < 0) continue;
      // (its body was made before this frame's steps and fell through them: set back on the track where it is nearest,
      // turned along it, its speed along it kept, or it runs that far off it for good)
      const { b, r } = n;
      this.world.read(hb, PS);
      railAt(r.pts, railNear(r.pts, PS[0], PS[1], PS[2]), RA);
      const v = PS[7] * RA[3] + PS[8] * RA[4] + PS[9] * RA[5];
      [b.qx, b.qy, b.qz, b.qw] = railTurn(RA[3], RA[4], RA[5]);
      b.x = RA[0]; b.y = RA[1]; b.z = RA[2]; b.vx = v * RA[3]; b.vy = v * RA[4]; b.vz = v * RA[5]; b.wx = 0; b.wy = 0; b.wz = 0;
      this.rocks.put(b);
      n.j = this.world.joinRail(hb, r.pts, r.friction ?? 0);
      n.hb = hb;
    }
    for (const n of this.pulleys) {
      const { p } = n, ha = this.rocks.handle(p.a) ?? -1, hb = this.rocks.handle(p.b) ?? -1;
      if (n.j >= 0 && this.world.joined(n.j) && ha === n.ha && hb === n.hb) continue;
      if (n.j >= 0) this.world.unjoin(n.j);
      n.j = -1;
      if (ha < 0 || hb < 0) continue;
      // (min 0: a rope, slack when the two are pushed together, never longer than it is)
      n.j = this.world.joinPulley(ha, hb, ...turned(p.a, p.pa), ...turned(p.b, p.pb), ...p.fa, ...p.fb, 1, 0, p.len);
      n.ha = ha; n.hb = hb;
    }
    for (const l of this.links) {
      const ja = this.pinned(l.a)?.j ?? -1, jb = this.pinned(l.b)?.j ?? -1;
      if (l.j >= 0 && this.world.joined(l.j) && ja === l.ja && jb === l.jb) continue;
      // shortcut: a link made again while only one of its joints was (an object back in play) snaps up to half a turn; rejoin both if it shows
      if (l.j >= 0) this.world.unjoin(l.j);
      l.j = -1;
      if (ja < 0 || jb < 0) continue;
      l.j = l.rack ? this.world.joinRack(ja, jb, l.k) : this.world.joinGear(ja, jb, l.k);
      l.ja = ja; l.jb = jb;
      if (!l.on) this.world.enable(l.j, false);
    }
  }
}

/** A rope drawn: at most this many straight pieces, each about `piece` m along it. */
const DRAWN = { most: 12, piece: 0.6 };
/** How many straight pieces a slack rope `len` m long is drawn as. */
export function pieces(len: number): number { return Math.min(DRAWN.most, Math.max(2, Math.ceil(len / DRAWN.piece))); }

/**
 * A rope `len` m long from (x1, y1, z1) to (x2, y2, z2) as straight pieces into `out` (6 numbers each, end to end):
 * taut, one; slack, a parabola sagging as far as one `len` long would (s = √(3d(len − d)/8), from len ≈ d + 8s²/3d).
 */
export function hang(out: number[], x1: number, y1: number, z1: number, x2: number, y2: number, z2: number, len: number): void {
  const d = Math.hypot(x2 - x1, y2 - y1, z2 - z1);
  sag(out, x1, y1, z1, x2, y2, z2, len > d ? Math.min(len / 2, Math.sqrt(3 * d * (len - d) / 8)) : 0, len);
}

/** (x1, y1, z1) to (x2, y2, z2) sagging `s` m at its middle under the straight line (a parabola), about `len` m along, as pieces. */
function sag(out: number[], x1: number, y1: number, z1: number, x2: number, y2: number, z2: number, s: number, len: number): void {
  const n = s < 0.01 ? 1 : pieces(len);
  for (let k = 0; k < n; k++) {
    const t = k / n, u = (k + 1) / n;
    out.push(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t - 4 * s * t * (1 - t), z1 + (z2 - z1) * t, x1 + (x2 - x1) * u, y1 + (y2 - y1) * u - 4 * s * u * (1 - u), z1 + (z2 - z1) * u);
  }
}

/** The least distance between the segments p0–p1 and q0–q1 (`on`: on[0] set to how far along q0–q1 the nearest point is, 0 to 1). */
export function segments(px: number, py: number, pz: number, qx: number, qy: number, qz: number, rx: number, ry: number, rz: number, sx: number, sy: number, sz: number, on?: number[]): number {
  const ux = qx - px, uy = qy - py, uz = qz - pz, vx = sx - rx, vy = sy - ry, vz = sz - rz, wx = px - rx, wy = py - ry, wz = pz - rz;
  const a = ux * ux + uy * uy + uz * uz, b = ux * vx + uy * vy + uz * vz, c = vx * vx + vy * vy + vz * vz;
  const d = ux * wx + uy * wy + uz * wz, e = vx * wx + vy * wy + vz * wz, den = a * c - b * b;
  const cl = (t: number) => Math.min(1, Math.max(0, t));
  // (the nearest points' parameters: s on the first, t on the second, each clamped and the other refit)
  let s = den > 1e-12 ? cl((b * e - c * d) / den) : 0;
  let t = c > 1e-12 ? (b * s + e) / c : 0;
  if (t < 0 || t > 1) { t = cl(t); s = a > 1e-12 ? cl((b * t - d) / a) : 0; }
  if (on) on[0] = t;
  return Math.hypot(wx + s * ux - t * vx, wy + s * uy - t * vy, wz + s * uz - t * vz);
}
