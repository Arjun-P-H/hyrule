/**
 * A broken crate's or barrel's splinters (docs/PHYSICS.md, "Breakable crates"): its boards or staves, the engine's
 * boxes, flung from where it broke and left lying, drawn as wooden beams (piecesDrawn, rocks/field.ts; charred ones
 * burnt through) and shrunk away at the end of their time. Their landings are heard (the session's impacts, `heard`).
 * shortcut: not kept when they leave play, and the others are not told (another player's crate vanishes here whole); send them if they should be seen.
 */
import { piecesDrawn, type RockBody } from '../rocks/field';
import { ROCK_KINDS } from '../rocks/models';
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
  ] as readonly (readonly number[])[],
  /**
   * A barrel's: its eight staves round it (two broken short), each turned (the 7th, rad about its own y) so its
   * thickness is across the way out, as thick for its size as a crate's boards; and its two heads (the 8th, 1: round,
   * the engine's cylinder of the half width across), small enough that none starts inside another. Across its width
   * and thickness by the barrel's size across (its widest).
   */
  staves: [
    ...[0, 1, 2, 3, 4, 5, 6, 7].map((k) => {
      const a = k * Math.PI / 4, short = k === 2 ? 1 : k === 5 ? -1 : 0;
      return [0.37 * Math.sin(a), 0.2 * short, 0.37 * Math.cos(a), 0.12, short ? 0.25 : 0.45, 0.04, a];
    }),
    [0, 0.46, 0, 0.22, 0.04, 0.22, 0, 1], [0, -0.46, 0, 0.22, 0.04, 0.22, 0, 1],
  ] as readonly (readonly number[])[],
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

type Splinter = { h: number; age: number; size: [number, number, number]; charred: boolean; hit: number; round: boolean; from: RockBody };

const P = new Float64Array(13), SURF: [number, number] = [0, 0], BARREL = ROCK_KINDS.indexOf('barrel');

export class Splinters {
  /** Those lying now, oldest first. */
  readonly list: Splinter[] = [];

  constructor(private readonly world: PhysicsWorld, private readonly seed: number) {}

  /** b's boards (a barrel's staves) where it is, in its turn, flying apart; drawn at once (the frame's pieces are drawn before it broke). */
  burst(b: RockBody, charred: boolean): void {
    const S = SPLINTER, w = this.world, out = charred ? S.ash : S.burst, staves = b.kind === BARREL, set = staves ? S.staves : S.boards;
    const sy = b.size * b.ay, sx = staves ? b.size * Math.max(b.ax, b.az) : b.size * b.ax, sz = staves ? sx : b.size * b.az;
    // (each one's turn: the body's, then its own about the body's y)
    const qs = set.map((o) => { const a = (o[6] ?? 0) / 2, c = Math.cos(a), s = Math.sin(a); return [b.qx * c - b.qz * s, b.qy * c + b.qw * s, b.qz * c + b.qx * s, b.qw * c - b.qy * s]; });
    // (where each starts, all looked at before any is made: none starts under what is under it, the land a crate thrown
    // down into it was already in; how far down each of its own axes reaches, by its turn's row for y)
    const at = set.map(([mx, my, mz, hx, hy, hz], k) => {
      const [qx, qy, qz, qw] = qs[k], ux = Math.abs(2 * (qx * qy + qw * qz)), uy = Math.abs(1 - 2 * (qx * qx + qz * qz)), uz = Math.abs(2 * (qy * qz - qw * qx));
      const p = turned(b, [mx * sx, my * sy, mz * sz]), low = p[1] - (ux * hx * sx + uy * hy * sy + uz * hz * sz);
      const under = w.rayDown(p[0], b.y + b.size, p[2], 2 * b.size);
      if (low < under + S.over) p[1] += under + S.over - low;
      return p;
    });
    for (let k = 0; k < set.length; k++) {
      const [, , , hx, hy, hz, , round = 0] = set[k], [x, y, z] = at[k], [qx, qy, qz, qw] = qs[k];
      const h = round ? w.addCylinder(hy * sy, hx * sx, x, y, z, 'dynamic', qx, qy, qz, qw) : w.addBox(hx * sx, hy * sy, hz * sz, x, y, z, 'dynamic', qx, qy, qz, qw);
      // (out from its middle, turning a way of its own: the same for the same crate)
      const dx = x - b.x, dy = y - b.y, dz = z - b.z, d = Math.hypot(dx, dy, dz) || 1, r = (b.rnd * 7919 + k * 0.618) % 1;
      w.setVelocity(h, S.keep * b.vx + (dx / d) * out, S.keep * b.vy + (dy / d) * out + S.up, S.keep * b.vz + (dz / d) * out,
        S.spin * (r - 0.5), S.spin * (((r * 3.7) % 1) - 0.5), S.spin * (((r * 9.1) % 1) - 0.5));
      while (this.list.length >= S.most) this.world.remove(this.list.shift()!.h);
      const p: Splinter = { h, age: 0, size: [2 * hx * sx, 2 * hy * sy, round ? 2 * hx * sx : 2 * hz * sz], charred, hit: -Infinity, round: round === 1, from: b };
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

  /**
   * Body h is a splinter, and has made no impact for `every` s before `now` (and now has): heard as it lands and
   * strikes, once each `every`, as a rock is.
   */
  heard(h: number, now: number, every: number): boolean {
    for (const p of this.list) if (p.h === h) { if (now - p.hit < every) return false; p.hit = now; return true; }
    return false;
  }

  /** The splinter whose body is h, if one is. */
  of(h: number): Splinter | undefined {
    return this.list.find((p) => p.h === h);
  }

  /** Once a frame, after the trebuchets (which clear piecesDrawn): each into piecesDrawn, shrinking at the end. */
  draw(): void {
    for (const p of this.list) this.drawOne(p);
  }

  private drawOne(p: Splinter): void {
    const k = Math.max(0, Math.min(1, (SPLINTER.life + SPLINTER.fade - p.age) / SPLINTER.fade));
    this.world.readInterpolated(p.h, P);
    // (a beam, or a round head as a sawn log is drawn; each charred as it is burnt through)
    piecesDrawn.push(P[0], P[1], P[2], P[3], P[4], P[5], P[6], p.size[0] * k, p.size[1] * k, p.size[2] * k, p.round ? (p.charred ? 5 : 4) : p.charred ? 3 : 0);
  }

  /** Takes every splinter out of the world. */
  dispose(): void {
    for (const p of this.list) this.world.remove(p.h);
    this.list.length = 0;
  }
}
