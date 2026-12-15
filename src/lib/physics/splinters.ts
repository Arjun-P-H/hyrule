/**
 * A broken crate's splinters (docs/PHYSICS.md, "Breakable crates"): its boards, the engine's boxes, flung from where
 * it broke and left lying, drawn as wooden beams (piecesDrawn, rocks/field.ts; charred ones burnt through) and shrunk
 * away at the end of their time.
 * shortcut: their landings make no sound (they are not rocks, so no impacts); add them to the impacts if a clatter should be heard.
 * shortcut: not kept when they leave play, and the others are not told (another player's crate vanishes here whole); send them if they should be seen.
 */
import { piecesDrawn, type RockBody } from '../rocks/field';
import { turned } from './joints';
import { groundSurface, type PhysicsWorld } from './world';

export const SPLINTER = {
  /**
   * Each board in the crate's own axes, as shares of its size (× its axes' scale): its middle and its half size along
   * each axis. One off each side, the top and the bottom, two of them broken short; none in another, as made. 6.4 cm
   * thick at its 0.8 m: thinner ones went through the land (measured, ten throws and breaks, 8 boards each, 3 s on:
   * 3.2 cm 1 to 6 of 8 under the land of a throw down; 4.8 cm 1 of 80; 6.4 cm none).
   */
  boards: [
    [0.46, 0, -0.22, 0.04, 0.4, 0.1], [0.46, 0.2, 0.22, 0.04, 0.2, 0.1], [-0.46, 0, 0.22, 0.04, 0.4, 0.1],
    [0.22, 0, 0.46, 0.1, 0.4, 0.04], [-0.22, -0.2, -0.46, 0.1, 0.2, 0.04], [0, 0.46, 0.2, 0.44, 0.04, 0.1],
    [0, 0.46, -0.2, 0.3, 0.04, 0.1], [0, -0.46, 0, 0.44, 0.04, 0.1],
  ] as const,
  /**
   * The share of its velocity each keeps (all of it, 3 of the 80 went under the land and one flew 17 m), m/s out from
   * its middle besides (burnt through: `ash`), and up; rad/s of turning at most.
   */
  keep: 0.5, burst: 2, ash: 0.6, up: 1, spin: 6,
  /** s each lies, then s it takes to shrink away; at most `most` at once (the oldest go first), none past `far` m. */
  life: 20, fade: 1, most: 48, far: 80,
  /** m over what is under it each starts at least; m under the land its middle goes before it is put back on top. */
  over: 0.005, under: 0.1,
} as const;

type Splinter = { h: number; age: number; size: [number, number, number]; charred: boolean };

const P = new Float64Array(13), SURF: [number, number] = [0, 0];

export class Splinters {
  /** Those lying now, oldest first. */
  readonly list: Splinter[] = [];

  constructor(private readonly world: PhysicsWorld, private readonly seed: number) {}

  /** b's boards where it is, in its turn, flying apart; drawn at once (the frame's pieces are drawn before it broke). */
  burst(b: RockBody, charred: boolean): void {
    const S = SPLINTER, w = this.world, out = charred ? S.ash : S.burst, sx = b.size * b.ax, sy = b.size * b.ay, sz = b.size * b.az;
    // (its turn's row for y: how far down each of its own axes reaches)
    const ux = Math.abs(2 * (b.qx * b.qy + b.qw * b.qz)), uy = Math.abs(1 - 2 * (b.qx * b.qx + b.qz * b.qz)), uz = Math.abs(2 * (b.qy * b.qz - b.qw * b.qx));
    // (where each starts, all looked at before any is made: none starts under what is under it, the land a crate thrown
    // down into it was already in)
    const at = S.boards.map(([mx, my, mz, hx, hy, hz]) => {
      const p = turned(b, [mx * sx, my * sy, mz * sz]), low = p[1] - (ux * hx * sx + uy * hy * sy + uz * hz * sz);
      const under = w.rayDown(p[0], b.y + b.size, p[2], 2 * b.size);
      if (low < under + S.over) p[1] += under + S.over - low;
      return p;
    });
    for (let k = 0; k < S.boards.length; k++) {
      const [, , , hx, hy, hz] = S.boards[k], [x, y, z] = at[k];
      const h = w.addBox(hx * sx, hy * sy, hz * sz, x, y, z, 'dynamic', b.qx, b.qy, b.qz, b.qw);
      // (out from its middle, turning a way of its own: the same for the same crate)
      const dx = x - b.x, dy = y - b.y, dz = z - b.z, d = Math.hypot(dx, dy, dz) || 1, r = (b.rnd * 7919 + k * 0.618) % 1;
      w.setVelocity(h, S.keep * b.vx + (dx / d) * out, S.keep * b.vy + (dy / d) * out + S.up, S.keep * b.vz + (dz / d) * out,
        S.spin * (r - 0.5), S.spin * (((r * 3.7) % 1) - 0.5), S.spin * (((r * 9.1) % 1) - 0.5));
      while (this.list.length >= S.most) this.world.remove(this.list.shift()!.h);
      const p: Splinter = { h, age: 0, size: [2 * hx * sx, 2 * hy * sy, 2 * hz * sz], charred };
      this.list.push(p);
      this.drawOne(p);
    }
  }

  /** Once a frame: each a frame older; gone at the end of its time, or `far` m from (x, z). */
  frame(dt: number, x: number, z: number): void {
    const S = SPLINTER, w = this.world;
    for (let i = this.list.length - 1; i >= 0; i--) {
      const p = this.list[i];
      p.age += dt;
      w.read(p.h, P);
      if (p.age < S.life + S.fade && Math.hypot(P[0] - x, P[2] - z) < S.far) {
        // (gone under the land, as a board thrown down with its crate now and then still does (2 of 80): back on top
        // of it, as rocks.ts puts a rock back)
        if (!w.isActive(p.h)) continue;
        const land = groundSurface(P[0], P[2], this.seed, SURF)[0];
        if (P[1] < land - S.under) { w.teleport(p.h, P[0], land + Math.max(...p.size) / 2, P[2], P[3], P[4], P[5], P[6]); w.setVelocity(p.h, 0, 0, 0); }
        continue;
      }
      w.remove(p.h);
      this.list.splice(i, 1);
    }
  }

  /** Once a frame, after the trebuchets (which clear piecesDrawn): each into piecesDrawn, shrinking at the end. */
  draw(): void {
    for (const p of this.list) this.drawOne(p);
  }

  private drawOne(p: Splinter): void {
    const k = Math.max(0, Math.min(1, (SPLINTER.life + SPLINTER.fade - p.age) / SPLINTER.fade));
    this.world.readInterpolated(p.h, P);
    piecesDrawn.push(P[0], P[1], P[2], P[3], P[4], P[5], P[6], p.size[0] * k, p.size[1] * k, p.size[2] * k, p.charred ? 3 : 0);
  }

  /** Takes every splinter out of the world. */
  dispose(): void {
    for (const p of this.list) this.world.remove(p.h);
    this.list.length = 0;
  }
}
