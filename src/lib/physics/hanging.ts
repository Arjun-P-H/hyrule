/**
 * Cut ropes left hanging (docs/PHYSICS.md, "Ropes drawn"): each half of a cut zipline cable from its post, of a cut lift
 * rope from its deck and its weight; the engine's rope with its cut end loose, there for the rest of the session.
 */
import { ropeLines, type RockBody } from '../rocks/field';
import { turned } from './joints';
import type { PhysicsWorld } from './world';

/** A hanging rope's pieces: `piece` m long, at most `most` of them; one shorter than `least` m is not hung. */
const HUNG = { piece: 1, most: 32, least: 0.3 } as const;

type Hung = { r: number; tie: RockBody | null; at: readonly [number, number, number]; pts: Float64Array };

export class Hanging {
  private hung: Hung[] = [];

  constructor(private world: PhysicsWorld) {}

  /** A rope `len` m long tied at `at` (on `tie`, turned with it; none: in the world), laid to (x, y, z), its end there loose. */
  add(tie: RockBody | null, at: readonly [number, number, number], len: number, x: number, y: number, z: number): void {
    if (len < HUNG.least) return;
    const [ax, ay, az] = tie ? turned(tie, at) : at, w = this.world;
    const r = w.addRope(len, Math.min(HUNG.most, Math.ceil(len / HUNG.piece)), ax, ay, az, x, y, z, true);
    this.hung.push({ r, tie, at, pts: new Float64Array(3 * w.ropePoints(r)) });
  }

  /** Each frame: every hanging rope into ropeLines, its tied end drawn where its tie is now and held there for the next steps. */
  draw(dt: number): void {
    const w = this.world;
    for (const h of this.hung) {
      const [x, y, z] = h.tie ? turned(h.tie, h.at) : h.at, p = w.readRope(h.r, h.pts);
      p[0] = x; p[1] = y; p[2] = z;
      for (let i = 0; i < p.length - 3; i += 3) ropeLines.push(p[i], p[i + 1], p[i + 2], p[i + 3], p[i + 4], p[i + 5]);
      w.holdRope(h.r, x, y, z, x, y, z, dt);
    }
  }
}
