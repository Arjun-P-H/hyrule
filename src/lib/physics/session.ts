/**
 * One physics world for the game, kept round the player. It is CombatWorld.rockPhysics: combat's stepStones() calls
 * frame() once, then stepRock() for each flying or rolling rock in place of rocks/field.ts stepRock().
 *
 * The land's window is sampled off the main thread (a full window is ~150 ms of elevation()): `sample` resolves with
 * its heights, and until it has, rocks the window does not hold are still the old stepRock()'s.
 *
 * Crates and barrels (Props) are free rocks lying still: each has a body at rest, so they stack and are knocked about,
 * and their names (tier, cell) go in the messages like a rock's.
 *
 * Multiplayer: the engine is not the same on two machines, so each moving rock has one owner (the player whose game
 * set it moving), who sends its state ten times a second (outgoing); the others' is a puppet corrected by it (receive).
 */
import { PLAYER } from '../constants';
import { elevation } from '../terrainMath';
import { ROCK_MSG, dropRock, freeRocks, movedRock, rockOfCell, takeRock, type RockBody } from '../rocks/field';
import { PHYS, PhysicsWorld, loadJolt, sampleWindow, windowOrigin, type JoltModule } from './world';
import { Obstacles, RockBodies } from './rocks';
import { Props } from './props';
import { PROP_TIER } from '../rocks/tiers';
import type { WindowReply, WindowRequest } from './windowWorker';

/** n × n heights s apart from (x0, z0), each the land's height − oy, heights[z * n + x]. */
export type Sampler = (x0: number, z0: number, n: number, s: number, oy: number, seed: number) => Promise<Float32Array>;

const O: [number, number] = [0, 0];
const near64 = (v: number) => Math.round(v / 64) * 64;

export class PhysicsSession {
  readonly world: PhysicsWorld;
  private rocks: RockBodies;
  private obstacles: Obstacles;
  private props: Props;
  private pending = false;
  private live = true;
  /** Its own clock (s): combat's dt, so a pause holds the puppets too. */
  private clock = 0;
  /** Rocks another player owns, and when each was last heard of. */
  private puppets = new Map<RockBody, number>();
  /** The moving rocks last sent: one that has stopped since is sent once more. */
  private owned = new Set<RockBody>();
  private sentAt = -Infinity;
  private out: number[][] = [];

  /** `stop`: called on dispose (the sampler's worker goes with the session). */
  constructor(J: JoltModule, readonly seed: number, private sample: Sampler, x: number, y: number, z: number, private stop: () => void = () => {}) {
    this.world = new PhysicsWorld(J, PLAYER.gravity, near64(x), Math.round(y), near64(z));
    this.rocks = new RockBodies(this.world, seed);
    this.obstacles = new Obstacles(this.world, seed);
    this.props = new Props(seed);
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
    this.clock += dt;
    // (not heard of for a second, or in this hero's hands: this game's own rock again)
    for (const [b, at] of this.puppets) if (this.clock - at > 1 || b.state === 'carried') this.puppets.delete(b);
    this.props.near(x, z);
    for (const b of freeRocks()) if (b.tier === PROP_TIER && b.state === 'loose') this.rocks.ensure(b);
    w.advance(dt);
    const free = freeRocks();
    this.rocks.sweep(free);
    for (const b of free) if (this.rocks.has(b) && b.state !== 'loose') this.obstacles.near(b.x, b.z);
    this.obstacles.sweep(dt);
  }

  /** One flying or rolling rock, after frame(). */
  stepRock = (b: RockBody, dt: number): 'water' | 'ground' | 'rest' | null => this.rocks.step(b, dt);

  get bodies(): number { return this.world.count; }

  /** For the other players, at most every 100 ms (`now` in ms): each moving rock of this game's, and once more each that stopped or sank. */
  outgoing(now: number): readonly number[][] {
    const out = this.out, free = freeRocks();
    out.length = 0;
    if (now - this.sentAt < 100) return out;
    this.sentAt = now;
    for (const b of this.owned) {
      const moving = b.state === 'flying' || b.state === 'rolling', gone = !free.includes(b);
      if (moving && !gone && !this.puppets.has(b)) continue;
      this.owned.delete(b);
      if (b.key === b.key && !this.puppets.has(b) && (gone || b.state === 'loose')) out.push(encode(b, gone ? 3 : 2));
    }
    for (const b of free) {
      // (a rock without a cell has no name the others know)
      if ((b.state !== 'flying' && b.state !== 'rolling') || b.key !== b.key || this.puppets.has(b) || this.rocks.passive(b)) continue;
      this.owned.add(b);
      out.push(encode(b, b.state === 'flying' ? 0 : 1));
    }
    return out;
  }

  /** Another player's rock (ROCK_MSG.state): this game's rock of that cell follows it. Anything malformed is dropped. */
  receive(d: readonly number[]): void {
    if (d.length !== 18 || d[0] !== ROCK_MSG.state) return;
    for (let i = 1; i < 18; i++) if (!Number.isFinite(d[i])) return;
    const [, tier, ix, iz, st] = d;
    if (!Number.isInteger(tier) || !Number.isInteger(ix) || !Number.isInteger(iz) || !Number.isInteger(st) || st < 0 || st > 3) return;
    if (Math.abs(Math.hypot(d[8], d[9], d[10], d[11]) - 1) > 0.01) return;
    const b = tier === PROP_TIER ? this.props.ofCell(ix, iz) : rockOfCell(tier, ix, iz, this.seed);
    if (!b) return;
    if (b.state === 'ground') takeRock(b);
    if (b.state === 'carried') return;
    if (st === 3) { this.puppets.delete(b); if (tier === PROP_TIER) this.props.sunk(b); dropRock(b); return; }
    // (the wake box goes where this game's body is, before it is moved to the sender's)
    if (st === 2) this.rocks.release(b);
    b.x = d[5]; b.y = d[6]; b.z = d[7];
    b.qx = d[8]; b.qy = d[9]; b.qz = d[10]; b.qw = d[11];
    if (st === 2) {
      b.state = 'loose';
      b.vx = 0; b.vy = 0; b.vz = 0; b.wx = 0; b.wy = 0; b.wz = 0;
      // shortcut: a puppet at rest gives its body back (it lies exactly where its owner's does, but is solid to other
      // rocks only once it moves again; a prop gets a body again in ensure() the next frame), upgrade when piles should agree between players.
    } else {
      b.state = st === 0 ? 'flying' : 'rolling';
      b.vx = d[12]; b.vy = d[13]; b.vz = d[14]; b.wx = d[15]; b.wy = d[16]; b.wz = d[17];
      b.still = 0;
    }
    // (a rock another player owns harms no foe here)
    b.struck = 0xffffffff;
    movedRock(b);
    this.puppets.set(b, this.clock);
  }

  dispose(): void {
    this.live = false;
    this.stop();
    this.world.dispose();
  }
}

/** Rock b's state for the other players: st 0 flying, 1 rolling, 2 at rest, 3 sunk. shortcut: corrections snap (no smoothing), upgrade if rocks visibly jump at 100 ms steps. */
function encode(b: RockBody, st: number): number[] {
  return [ROCK_MSG.state, b.tier, b.ix, b.iz, st, b.x, b.y, b.z, b.qx, b.qy, b.qz, b.qw, b.vx, b.vy, b.vz, b.wx, b.wy, b.wz];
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
