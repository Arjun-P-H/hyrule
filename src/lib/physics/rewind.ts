/**
 * Rewinding an object (docs/PHYSICS.md, "Rewinding an object"): the pose of every moving crate and barrel is recorded
 * each engine step, and a rewind moves one back along its record as a kinematic body. Time at rest is not recorded.
 */
import type { RockBody } from '../rocks/field';
import type { RockBodies } from './rocks';
import { RewindTrack, type PhysicsWorld } from './world';

/** Seconds of movement kept; how far (m) from its record's first place an object must be to be rewound; the view's range (m) and cone (cosine); a step longer than `jump` m is no movement. */
const REWIND = { seconds: 8, least: 0.3, range: 30, cos: 0.95, jump: 2 } as const;

type Rec = { track: RewindTrack; fx: number; fy: number; fz: number; last: Float64Array; settling: boolean };
const S = new Float64Array(13);

/** Of `props`, the one `ok` allows whose middle is within `range` of the eye and nearest the view line (cosine ≥ `cos`), or null. */
export function viewPick(props: readonly RockBody[], ex: number, ey: number, ez: number, dx: number, dy: number, dz: number, range: number, cos: number, ok: (b: RockBody) => boolean): RockBody | null {
  let best: RockBody | null = null, bc = cos;
  for (const b of props) {
    const tx = b.x - ex, ty = b.y - ey, tz = b.z - ez, t = Math.hypot(tx, ty, tz);
    if (t > range || t < 1e-6) continue;
    const c = (tx * dx + ty * dy + tz * dz) / t;
    if (c >= bc && ok(b)) { bc = c; best = b; }
  }
  return best;
}

export class Rewinds {
  private recs = new Map<RockBody, Rec>();
  private cur: RockBody | null = null;
  private anew = new WeakSet<RockBody>();
  /** `stuckTo(b)`: the objects stuck to b. */
  constructor(private world: PhysicsWorld, private rocks: RockBodies, private stuckTo: (b: RockBody) => readonly RockBody[] = () => []) {}

  /** The object being rewound, or null. */
  get now(): RockBody | null { return this.cur; }

  /** Before each engine step: records the moving objects of `props` (not the one rewinding, not those `skip` says), and moves the rewinding one a pose back (ending it when its record is empty). */
  step(props: readonly RockBody[], skip: (b: RockBody) => boolean): void {
    const w = this.world;
    for (const b of props) {
      if (b === this.cur || skip(b)) continue;
      const h = this.rocks.handle(b);
      // (asleep ones too: the engine calls a body awake a step or two after it is set moving, and those poses are the start of the way back)
      if (h === undefined) continue;
      w.read(h, S);
      let r = this.recs.get(b);
      // (a body made for an object lying still drops and slides a little as it settles: that is not the object's
      // movement, and its record begins once it has slept; one made in flight, a throw, is recorded from the start)
      if (!r) this.recs.set(b, r = { track: new RewindTrack(REWIND.seconds), fx: S[0], fy: S[1], fz: S[2], last: new Float64Array(7).fill(NaN), settling: this.anew.delete(b) || b.state === 'loose' });
      if (r.settling) {
        if (w.isActive(h)) continue;
        r.settling = false; r.fx = S[0]; r.fy = S[1]; r.fz = S[2];
      }
      const l = r.last;
      // (put elsewhere at a stroke, not moved there: the way back ends at where it was put)
      if (Math.hypot(S[0] - l[0], S[1] - l[1], S[2] - l[2]) > REWIND.jump) { r.track = new RewindTrack(REWIND.seconds); r.fx = S[0]; r.fy = S[1]; r.fz = S[2]; }
      // (lying awake and still, as it is for a moment before it sleeps, is not movement)
      if (Math.hypot(S[0] - l[0], S[1] - l[1], S[2] - l[2]) < 1e-3 && Math.max(Math.abs(S[3] - l[3]), Math.abs(S[4] - l[4]), Math.abs(S[5] - l[5]), Math.abs(S[6] - l[6])) < 1e-4) continue;
      r.track.push(S);
      l.set(S.subarray(0, 7));
    }
    const b = this.cur;
    if (!b) return;
    const h = this.rocks.handle(b), r = this.recs.get(b);
    // (stopped in the very step its record runs out: a kinematic body keeps its speed and would go on a step)
    if (h === undefined || !r || !r.track.pop(S)) this.stop();
    else w.moveKinematic(h, S[0], S[1], S[2], S[3], S[4], S[5], S[6]);
  }

  /** Once a frame: drops the records of objects without an engine body, carried, or that `skip` says, and ends a rewind of such an object. */
  sweep(skip: (b: RockBody) => boolean): void {
    for (const b of this.recs.keys()) {
      if (this.rocks.handle(b) !== undefined && b.state !== 'carried' && !skip(b)) continue;
      if (b === this.cur) this.stop(); else this.recs.delete(b);
    }
    const b = this.cur;
    if (b && (this.rocks.handle(b) === undefined || b.state === 'carried' || skip(b))) this.stop();
  }

  /** The object to rewind for a view from (ex, ey, ez) along the unit (dx, dy, dz), or null. */
  pick(props: readonly RockBody[], ex: number, ey: number, ez: number, dx: number, dy: number, dz: number): RockBody | null {
    return viewPick(props, ex, ey, ez, dx, dy, dz, REWIND.range, REWIND.cos, (b) => {
      const r = this.recs.get(b);
      return !!r && this.rocks.handle(b) !== undefined && Math.hypot(b.x - r.fx, b.y - r.fy, b.z - r.fz) >= REWIND.least;
    });
  }

  /** b's record is thrown away, and its rewind ended if it is the one rewinding. `anew`: it was put somewhere (conjured), and its next record begins once it has come to rest there. */
  forget(b: RockBody, anew = false): void {
    if (b === this.cur) this.stop();
    this.recs.delete(b);
    if (anew) this.anew.add(b);
  }

  start(b: RockBody): void {
    const h = this.rocks.handle(b);
    if (h === undefined) return;
    this.world.setKinematic(h, true);
    // (a moving rock to the game: drawn, stood on and sent to the other players as one; it harms no one)
    b.state = 'rolling'; b.still = 0; b.struck = 0xffffffff;
    this.rocks.own(b);
    this.cur = b;
  }

  stop(): void {
    const b = this.cur;
    if (!b) return;
    const h = this.rocks.handle(b);
    if (h !== undefined) { this.world.setKinematic(h, false); this.world.setVelocity(h, 0, 0, 0); }
    this.recs.delete(b);
    // (what is stuck to it was dragged along: it stops with it, and its record of being dragged is not its own movement)
    for (const o of this.stuckTo(b)) {
      const ho = this.rocks.handle(o);
      if (ho !== undefined) this.world.setVelocity(ho, 0, 0, 0);
      this.recs.delete(o);
    }
    this.cur = null;
  }
}
