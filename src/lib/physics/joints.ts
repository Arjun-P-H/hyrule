/**
 * Objects stuck together (docs/PHYSICS.md, "Sticking objects together"): pairs of rocks, and the engine's joint of
 * each pair while both have engine bodies. The pairs are kept by the objects, not by engine handles: an object gets a
 * new engine body every time it comes back into play, and its joint is made again then.
 */
import type { RockBody } from '../rocks/field';
import type { RockBodies } from './rocks';
import type { PhysicsWorld } from './world';

type Pair = { a: RockBody; b: RockBody; kind: 'fixed' | 'hinge'; j: number; ha: number; hb: number };

export class Joints {
  private pairs: Pair[] = [];
  private lifted: RockBody[] = [];
  /** `friction`: a hinge's (N·m). */
  constructor(private world: PhysicsWorld, private rocks: RockBodies, private friction = 0) {}

  get count(): number { return this.pairs.length; }

  /** a and b are stuck from now on (nothing if they are the same or already are): `fixed`, or b turning on a about b's own y axis (`hinge`). True if the pair is new. */
  add(a: RockBody, b: RockBody, kind: 'fixed' | 'hinge' = 'fixed'): boolean {
    if (a === b || this.pairs.some((p) => (p.a === a && p.b === b) || (p.a === b && p.b === a))) return false;
    this.pairs.push({ a, b, kind, j: -1, ha: -1, hb: -1 });
    return true;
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
   * returned, for the message); a pair whose two objects both have engine bodies and no live joint gets its joint.
   */
  sweep(): readonly RockBody[] {
    const lifted = this.lifted;
    lifted.length = 0;
    for (const p of this.pairs) {
      if (p.a.state === 'carried' && !lifted.includes(p.a)) lifted.push(p.a);
      if (p.b.state === 'carried' && !lifted.includes(p.b)) lifted.push(p.b);
    }
    for (const o of lifted) this.forget(o);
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
    return lifted;
  }
}
