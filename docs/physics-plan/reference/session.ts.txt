/**
 * REFERENCE (throwaway harness): one physics world for the game, kept round the player. The plan ports this as
 * src/lib/physics/session.ts. It is CombatWorld.rockPhysics: combat's stepStones() calls frame() once, then stepRock()
 * for each flying or rolling rock in place of rocks/field.ts stepRock().
 *
 * The land's window is sampled off the main thread (a full window is ~150 ms of elevation()): `sample` resolves with
 * its heights, and until it has, rocks the window does not hold are still the old stepRock()'s.
 */
import { PLAYER } from '../../src/lib/constants';
import { elevation } from '../../src/lib/terrainMath';
import { freeRocks, type RockBody } from '../../src/lib/rocks/field';
import { PHYS, PhysicsWorld, loadJolt, sampleWindow, windowOrigin, type JoltModule } from './physicsWorld';
import { Obstacles, RockBodies } from './rockBodies';
import type { WindowReply, WindowRequest } from './windowWorker';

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

  /** `stop`: called on dispose (the sampler's worker goes with the session). */
  constructor(J: JoltModule, readonly seed: number, private sample: Sampler, x: number, y: number, z: number, private stop: () => void = () => {}) {
    this.world = new PhysicsWorld(J, PLAYER.gravity, near64(x), Math.round(y), near64(z));
    this.rocks = new RockBodies(this.world, seed);
    this.obstacles = new Obstacles(this.world, seed);
  }

  /** Once a frame, ahead of the rocks' steps: (x, y, z) the hero. */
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

  /** One flying or rolling rock, after frame(). */
  stepRock = (b: RockBody, dt: number): 'water' | 'ground' | 'rest' | null => this.rocks.step(b, dt);

  get bodies(): number { return this.world.count; }

  dispose(): void {
    this.live = false;
    this.stop();
    this.world.dispose();
  }
}

/** A sampler on a worker (windowWorker.ts); where no worker can be had, on the main thread (a long frame each window). */
function workerSampler(): { sample: Sampler; stop(): void } {
  let worker: Worker | null = null, next = 1;
  const waiting = new Map<number, { ok: (h: Float32Array) => void; no: (e: unknown) => void }>();
  try {
    worker = new Worker(new URL('./windowWorker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<WindowReply>) => {
      const w = waiting.get(e.data.id);
      waiting.delete(e.data.id);
      if (w) w.ok(new Float32Array(e.data.h));
    };
    worker.onerror = () => {
      for (const w of waiting.values()) w.no(new Error('window worker failed'));
      waiting.clear();
      worker = null;
    };
  } catch {
    worker = null;
  }
  return {
    sample: (x0, z0, n, s, oy, seed) => {
      const w = worker;
      if (!w) return Promise.resolve(sampleWindow((x, z) => elevation(x, z, seed, 0), x0, z0, n, s, oy));
      return new Promise<Float32Array>((ok, no) => {
        const req: WindowRequest = { id: next++, x0, z0, n, s, oy, seed };
        waiting.set(req.id, { ok, no });
        w.postMessage(req);
      });
    },
    stop: () => { if (worker) worker.terminate(); },
  };
}

/** Loads the engine and starts a session round (x, y, z): the engine's entry (its own chunk; nothing of it loads before). */
export async function startPhysics(seed: number, x: number, y: number, z: number): Promise<PhysicsSession> {
  const J = await loadJolt(), ws = workerSampler();
  return new PhysicsSession(J, seed, ws.sample, x, y, z, ws.stop);
}
