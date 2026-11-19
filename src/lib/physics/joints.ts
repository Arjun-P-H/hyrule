/**
 * Objects stuck together (docs/PHYSICS.md, "Sticking objects together"): pairs of rocks, and the engine's joint of
 * each pair while both have engine bodies. The pairs are kept by the objects, not by engine handles: an object gets a
 * new engine body every time it comes back into play, and its joint is made again then.
 */
import type { RockBody } from '../rocks/field';
import type { RockBodies } from './rocks';
import type { PhysicsWorld } from './world';

type Pair = { a: RockBody; b: RockBody; kind: 'fixed' | 'hinge'; j: number; ha: number; hb: number };
/**
 * A hinge to the world: about the axis (ax, ay, az) through (x, y, z), from `lo` to `hi` rad of the turn `q0` (the
 * object's when pinned). `slide`: a slider instead, along the axis from `lo` to `hi` m of (x, y, z), its middle's then.
 */
export type Pin = { x: number; y: number; z: number; ax: number; ay: number; az: number; lo: number; hi: number; q0: readonly [number, number, number, number]; slide?: boolean };
/** A rope from the point `pa` of a (its own frame; a null: the world, `pa` a world point) to `pb` of b, `len` m long. */
export type Rope = { a: RockBody | null; pa: readonly [number, number, number]; b: RockBody; pb: readonly [number, number, number]; len: number };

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

export class Joints {
  private pairs: Pair[] = [];
  private lifted: RockBody[] = [];
  private pins: Array<{ b: RockBody; p: Pin; j: number; hb: number; at: number }> = [];
  private ropes: Array<{ r: Rope; j: number; ha: number; hb: number }> = [];
  private links: Link[] = [];
  /** `friction`: a hinge's (N·m). */
  constructor(private world: PhysicsWorld, private rocks: RockBodies, private friction = 0) {}

  get count(): number { return this.pairs.length; }

  /** a and b are stuck from now on (nothing if they are the same or already are): `fixed`, or b turning on a about b's own y axis (`hinge`). True if the pair is new. */
  add(a: RockBody, b: RockBody, kind: 'fixed' | 'hinge' = 'fixed'): boolean {
    if (a === b || this.pairs.some((p) => (p.a === a && p.b === b) || (p.a === b && p.b === a))) return false;
    this.pairs.push({ a, b, kind, j: -1, ha: -1, hb: -1 });
    return true;
  }

  /** b turns on the world from now on (a gate's leaf on its post): not a pair, so not in `count`, `group` or `forget`. */
  pin(b: RockBody, p: Pin): void {
    this.pins.push({ b, p, j: -1, hb: -1, at: 0 });
  }

  /** r's two ends are tied from now on (a rope bridge's planks): joined while each end that is an object has a body. */
  rope(r: Rope): void {
    this.ropes.push({ r, j: -1, ha: -1, hb: -1 });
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

  /** b is stuck to nothing any more. True if it was stuck. */
  forget(b: RockBody): boolean {
    let was = false;
    for (let i = this.pairs.length - 1; i >= 0; i--) {
      const p = this.pairs[i];
      if (p.a !== b && p.b !== b) continue;
      if (p.j >= 0) this.world.unjoin(p.j);
      this.pairs.splice(i, 1);
      was = true;
    }
    return was;
  }

  /**
   * Once a frame, after the engine has stepped: pairs with a carried object are forgotten (the carried objects are
   * returned, for the message); then each joint missing is made (bind).
   */
  sweep(): readonly RockBody[] {
    const lifted = this.lifted;
    lifted.length = 0;
    for (const p of this.pairs) {
      if (p.a.state === 'carried' && !lifted.includes(p.a)) lifted.push(p.a);
      if (p.b.state === 'carried' && !lifted.includes(p.b)) lifted.push(p.b);
    }
    for (const o of lifted) this.forget(o);
    this.bind();
    return lifted;
  }

  /** Each pair, pin, rope and link whose objects have engine bodies and no live joint gets its joint. */
  private bind(): void {
    for (const p of this.pairs) {
      const ha = this.rocks.handle(p.a) ?? -1, hb = this.rocks.handle(p.b) ?? -1;
      if (p.j >= 0 && this.world.joined(p.j) && ha === p.ha && hb === p.hb) continue;
      // (a body that went took its joint with it; one of the pair alone that is new has a stale one)
      if (p.j >= 0) this.world.unjoin(p.j);
      p.j = -1;
      if (ha < 0 || hb < 0) continue;
      p.j = p.kind === 'hinge' ? this.world.joinHinge(ha, hb, this.friction) : this.world.joinFixed(ha, hb);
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
        const now = (b.x - p.x) * p.ax + (b.y - p.y) * p.ay + (b.z - p.z) * p.az;
        n.j = this.world.joinSliderAt(-1, hb, p.ax, p.ay, p.az, p.lo - now, p.hi - now, this.friction);
        n.hb = hb; n.at = now;
        continue;
      }
      // (r = q·q0⁻¹, its turn since pinned in world axes; its twist about the axis is how far it has swung)
      const rx = w0 * b.qx - x0 * b.qw - b.qy * z0 + b.qz * y0, ry = w0 * b.qy - y0 * b.qw - b.qz * x0 + b.qx * z0;
      const rz = w0 * b.qz - z0 * b.qw - b.qx * y0 + b.qy * x0, rw = w0 * b.qw + x0 * b.qx + y0 * b.qy + z0 * b.qz;
      const now = 2 * Math.atan2(rx * p.ax + ry * p.ay + rz * p.az, rw);
      // (a full turn or more: no limits, a wheel on its axle)
      const free = p.hi - p.lo >= 2 * Math.PI;
      n.j = this.world.joinHingeAt(-1, hb, p.x, p.y, p.z, p.ax, p.ay, p.az, free ? -Math.PI : p.lo - now, free ? Math.PI : p.hi - now, this.friction);
      n.hb = hb; n.at = now;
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
