/**
 * REFERENCE (throwaway harness): the game's free rocks as bodies of the physics world, and the trees and lying
 * boulders round them as its obstacles. The plan ports this as src/lib/physics/rocks.ts.
 *
 * RockBodies.step() stands in for rocks/field.ts stepRock(): the same rock, the same answers ('water', 'ground', 'rest'),
 * so combat/world.ts stepStones() keeps its loop and its foe strikes. A rock the land's window does not hold is still
 * stepRock()'s.
 */
import { movedRock, rockBodiesNear, stepRock, type RockBody } from '../../src/lib/rocks/field';
import { buildRockModels, ROCK_KINDS, ROCK_LODS, ROCK_VERTEX_BYTES } from '../../src/lib/rocks/models';
import { trunksNear, type Trunk } from '../../src/lib/forest/collision';
import { surfaceAt } from '../../src/lib/terrainMath';
import type { PhysicsWorld } from './physicsWorld';

let unit: Float32Array[] | null = null;
/** Kind k's coarsest mesh, its vertices' positions (unit scale), for the rock's hull. */
function unitHull(k: number): Float32Array {
  if (!unit) {
    const m = buildRockModels(), dv = new DataView(m.vertices);
    unit = ROCK_KINDS.map((_, kind) => {
      const { first, count } = m.meshes[kind * ROCK_LODS + ROCK_LODS - 1];
      const p = new Float32Array(count * 3);
      for (let v = 0; v < count; v++) {
        const o = (first + v) * ROCK_VERTEX_BYTES;
        p[v * 3] = dv.getFloat32(o, true); p[v * 3 + 1] = dv.getFloat32(o + 4, true); p[v * 3 + 2] = dv.getFloat32(o + 8, true);
      }
      return p;
    });
  }
  return unit[k];
}

/** Rock b's hull points about its origin, scaled as drawn (rocks/field.ts buildShape: ax·size, ay·size, az·size). */
export function rockHull(b: RockBody): Float32Array {
  const u = unitHull(b.kind), p = new Float32Array(u.length), sx = b.ax * b.size, sy = b.ay * b.size, sz = b.az * b.size;
  for (let i = 0; i < u.length; i += 3) { p[i] = u[i] * sx; p[i + 1] = u[i + 1] * sy; p[i + 2] = u[i + 2] * sz; }
  return p;
}

const S = new Float64Array(13), SURF: [number, number] = [0, 0];

export class RockBodies {
  private of = new Map<RockBody, number>();
  /** The velocity last written to each rock (3 a body handle): combat changing it (a foe struck) is seen and passed on. */
  private wrote = new Float64Array(64 * 3);
  constructor(private world: PhysicsWorld, private seed: number) {}

  get count(): number { return this.of.size; }
  has(b: RockBody): boolean { return this.of.has(b); }

  /** One flying or rolling rock, after world.advance() this frame: stepRock()'s stand-in. */
  step(b: RockBody, dt: number): 'water' | 'ground' | 'rest' | null {
    const w = this.world;
    if (!w.windowHolds(b.x, b.z)) { this.release(b); return stepRock(b, dt, this.seed); }
    let h = this.of.get(b);
    if (h === undefined) {
      h = w.addHull(rockHull(b), b.x, b.y, b.z, b.qx, b.qy, b.qz, b.qw);
      w.setVelocity(h, b.vx, b.vy, b.vz, b.wx, b.wy, b.wz);
      this.of.set(b, h);
      this.remember(h, b);
      return null;
    }
    const o = h * 3, k = this.wrote;
    if (b.vx !== k[o] || b.vy !== k[o + 1] || b.vz !== k[o + 2]) w.setVelocity(h, b.vx, b.vy, b.vz, b.wx, b.wy, b.wz);
    const vy0 = k[o + 1];
    w.read(h, S);
    b.age += dt;
    b.x = S[0]; b.y = S[1]; b.z = S[2];
    b.qx = S[3]; b.qy = S[4]; b.qz = S[5]; b.qw = S[6];
    b.vx = S[7]; b.vy = S[8]; b.vz = S[9];
    b.wx = S[10]; b.wy = S[11]; b.wz = S[12];
    this.remember(h, b);
    movedRock(b);
    const [land, water] = surfaceAt(b.x, b.z, this.seed, SURF);
    if (b.y - b.roll < water && water > land + 0.3) { this.release(b); return 'water'; }
    // (pressed under the land by a pile, measured at 2 in 1,000: back on top of it)
    if (b.y + b.reach < land - 0.5) { w.teleport(h, b.x, land + b.roll, b.z, b.qx, b.qy, b.qz, b.qw); w.setVelocity(h, 0, 0, 0); return null; }
    if (!w.isActive(h)) {
      b.state = 'loose';
      b.vx = 0; b.vy = 0; b.vz = 0; b.wx = 0; b.wy = 0; b.wz = 0;
      this.remember(h, b);
      return 'rest';
    }
    // a thud: it was coming down and was stopped this step
    if (vy0 < -1.5 && b.vy - vy0 > 1.5) { b.state = 'rolling'; return 'ground'; }
    return null;
  }

  /** Once a frame: a rock taken up, sunk or forgotten gives its body back; one lying still that was knocked rolls again. */
  sweep(free: readonly RockBody[]): void {
    for (const [b, h] of this.of) {
      if (b.state === 'carried' || b.state === 'ground' || !free.includes(b)) this.release(b);
      else if (b.state === 'loose' && this.world.isActive(h)) { b.state = 'rolling'; b.still = 0; }
    }
  }

  release(b: RockBody): void {
    const h = this.of.get(b);
    if (h === undefined) return;
    this.world.remove(h);
    this.of.delete(b);
  }

  private remember(h: number, b: RockBody): void {
    if ((h + 1) * 3 > this.wrote.length) { const g = new Float64Array(Math.max(this.wrote.length * 2, (h + 1) * 3)); g.set(this.wrote); this.wrote = g; }
    this.wrote[h * 3] = b.vx; this.wrote[h * 3 + 1] = b.vy; this.wrote[h * 3 + 2] = b.vz;
  }
}

const TR: Trunk[] = [], RB: RockBody[] = [];

/**
 * The trunks (upright cylinders) and the boulders on their cells (hulls) round the moving bodies: asked for with near(),
 * kept while asked for, gone `keep` s after the last asking.
 * shortcut: a tree is one cylinder of its hip radius (no branches, no lean), upgrade when bodies should rest in trees.
 */
export class Obstacles {
  private of = new Map<string, { h: number; seen: number; rock?: RockBody }>();
  private now = 0;
  constructor(private world: PhysicsWorld, private seed: number, private keep = 2) {}

  get count(): number { return this.of.size; }

  near(x: number, z: number): void {
    for (const t of trunksNear(x, z, this.seed, TR, false)) {
      const key = `t${t.x},${t.z}`, o = this.of.get(key);
      if (o) o.seen = this.now;
      else this.of.set(key, { h: this.world.addCylinder(t.top / 2, t.r, t.x, t.y + t.top / 2, t.z), seen: this.now });
    }
    for (const b of rockBodiesNear(x, z, this.seed, 8, RB)) {
      if (b.state !== 'ground' || b.tier < 2) continue;
      const key = `r${b.key}`, o = this.of.get(key);
      if (o) o.seen = this.now;
      else this.of.set(key, { h: this.world.addHull(rockHull(b), b.x, b.y, b.z, b.qx, b.qy, b.qz, b.qw, 'static'), seen: this.now, rock: b });
    }
  }

  /** Once a frame. A boulder that left its cell (pushed, lifted) goes at once: it is a moving body now. */
  sweep(dt: number): void {
    this.now += dt;
    for (const [key, o] of this.of) {
      if (this.now - o.seen > this.keep || (o.rock && o.rock.state !== 'ground')) { this.world.remove(o.h); this.of.delete(key); }
    }
  }
}
