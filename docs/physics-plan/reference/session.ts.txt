/**
 * REFERENCE (throwaway harness): one physics world for the game, kept round the player. The plan ports this as
 * src/lib/physics/session.ts. The engine calls frame() once a frame ahead of combat's step, and hands stepRock to
 * combat (CombatWorld.rockStep) in place of rocks/field.ts stepRock().
 *
 * The land's window is sampled off the main thread (a full window is ~150 ms of elevation()): `sample` resolves with
 * its heights, and until it has, rocks the window does not hold are still the old stepRock()'s.
 */
import { PLAYER } from '../../src/lib/constants';
import { freeRocks, type RockBody } from '../../src/lib/rocks/field';
import { PHYS, PhysicsWorld, windowOrigin, type JoltModule } from './physicsWorld';
import { Obstacles, RockBodies } from './rockBodies';

/** n × n heights s apart from (x0, z0), each the land's height − oy, heights[z * n + x]. */
export type Sampler = (x0: number, z0: number, n: number, s: number, oy: number, seed: number) => Promise<Float32Array>;

const O: [number, number] = [0, 0];
const near64 = (v: number) => Math.round(v / 64) * 64;

export class PhysicsSession {
  readonly world: PhysicsWorld;
  private rocks: RockBodies;
  private obstacles: Obstacles;
  private pending = false;
  private live = true;

  constructor(J: JoltModule, private seed: number, private sample: Sampler, x: number, y: number, z: number) {
    this.world = new PhysicsWorld(J, PLAYER.gravity, near64(x), Math.round(y), near64(z));
    this.rocks = new RockBodies(this.world, seed);
    this.obstacles = new Obstacles(this.world, seed);
  }

  /** Once a frame, ahead of combat's step: (x, y, z) the hero. */
  frame(dt: number, x: number, y: number, z: number): void {
    const w = this.world;
    if (w.originStale(x, y, z)) w.rebase(near64(x), Math.round(y), near64(z));
    if (!this.pending && w.windowStale(x, z)) {
      this.pending = true;
      const [x0, z0] = windowOrigin(x, z, PHYS.windowN, PHYS.spacing, PHYS.snap, O), oy = w.oy;
      this.sample(x0, z0, PHYS.windowN, PHYS.spacing, oy, this.seed).then((h) => {
        this.pending = false;
        if (!this.live) return;
        // (the origin moved while it was being sampled)
        if (w.oy !== oy) for (let i = 0; i < h.length; i++) h[i] += oy - w.oy;
        w.setWindow(x0, z0, PHYS.windowN, PHYS.spacing, h);
      }, () => { this.pending = false; });
    }
    w.advance(dt);
    const free = freeRocks();
    this.rocks.sweep(free);
    for (const b of free) if (this.rocks.has(b) && b.state !== 'loose') this.obstacles.near(b.x, b.z);
    this.obstacles.sweep(dt);
  }

  /** CombatWorld.rockStep: one flying or rolling rock, after frame(). */
  stepRock = (b: RockBody, dt: number): 'water' | 'ground' | 'rest' | null => this.rocks.step(b, dt);

  get bodies(): number { return this.world.count; }

  dispose(): void {
    this.live = false;
    this.world.dispose();
  }
}
