/**
 * The game's frames are uneven: 0.5 to 3 of the engine's 60 Hz steps each (a long frame, then a short one). A
 * walker's capsule goes where they were at each step's own time (docs/PHYSICS.md, "Carts", uneven frames), so what it
 * holds, a cart by its shafts, is not yanked by how the frames fall.
 */
import { beforeAll, expect, test } from 'bun:test';
import { elevation } from '../src/lib/terrainMath';
import { DEFAULT_SEED as SEED, PLAYER } from '../src/lib/constants';
import { spawnCamp } from '../src/lib/combat/foes';
import { createHeroState } from '../src/lib/hero/locomotion';
import { ROCK_MSG, freeRocks, resetRocks } from '../src/lib/rocks/field';
import { PHYS, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';
import { turned } from '../src/lib/physics/joints';

const DT = PHYS.dt, E = (x: number, z: number) => elevation(x, z, SEED, 0);
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });
const camp = spawnCamp(SEED)!;
type Walker = { x: number; y: number; z: number; vx: number; vz: number; yaw: number; move?: string };
/** Each frame's length: a steady 60 or 30 a second, or uneven (0.5 to `most` steps; to 3 as physicsCart's jitter). */
const frames = (kind: 'even' | 'slow' | 'uneven', most = 3) => {
  let i = 0;
  return () => kind === 'even' ? DT : kind === 'slow' ? 2 * DT : DT * (0.5 + (most - 0.5) * ((i++ * 0.6180339887) % 1));
};
type Private = { actors: Map<unknown, { h: number }>; hauled: { j: number; f: number } | null; world: { read(h: number, o: Float64Array): Float64Array } };

/**
 * The seat bench's scene (bench/physicsSync.ts --seat): this player's cart made 12 m from the spawn camp facing it, on
 * land of slope 0.225, another player told sitting on it; the hauler 0.9 m behind its board, facing away from its deck.
 */
async function scene() {
  resetRocks();
  let ses: PhysicsSession | null = null;
  for (let k = 0; k < 16 && !ses?.carted.length; k++) {
    const a = k * Math.PI / 8, x = camp.x + Math.sin(a) * 12, z = camp.z + Math.cos(a) * 12;
    if (!ses) {
      ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), x, E(x, z), z);
      for (let i = 0; i < 60; i++) { ses.frame(DT, x, E(x, z), z); await Promise.resolve(); }
    }
    ses.cart({ x, y: E(x, z) + PLAYER.groundBias, z, vx: 0, vz: 0, yaw: a + Math.PI });
  }
  const s = ses!, deck = s.carted[0], board = s.carted[5], l = Math.hypot(board.x - deck.x, board.z - deck.z);
  const ux = (board.x - deck.x) / l, uz = (board.z - deck.z) / l;
  const h: Walker = { x: board.x + ux * 0.9, y: 0, z: board.z + uz * 0.9, vx: 0, vz: 0, yaw: Math.atan2(ux, uz), move: 'ground' };
  h.y = E(h.x, h.z) + PLAYER.groundBias;
  const seat = () => turned(deck, [0, 0.5 * deck.size * deck.ay, 0.3]), s0 = seat();
  const rider = createHeroState(s0[0], s0[2], 0, SEED) as unknown as Walker;
  /** n frames of the hauler going at v m/s away from the deck, the rider shown where they sit. */
  const go = async (n: number, v: number, next: () => number) => {
    for (let i = 0; i < n; i++) {
      const dt = next(), q = seat();
      h.x += ux * v * dt; h.z += uz * v * dt; h.vx = ux * v; h.vz = uz * v; h.y = E(h.x, h.z) + PLAYER.groundBias;
      rider.x = q[0]; rider.y = q[1] + PLAYER.groundBias; rider.z = q[2];
      s.frame(dt, h.x, h.y, h.z, h, [rider], undefined, [rider]);
      for (const b of freeRocks()) if (b.state === 'flying' || b.state === 'rolling') s.stepRock(b, dt);
      await Promise.resolve();
    }
  };
  await go(30, 0, frames('even'));
  s.receive([ROCK_MSG.state, 0, deck.ix, 1, 20, 1, rider.x, rider.y, rider.z, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  await go(60, 0, frames('even'));
  return { ses: s, h, go };
}

// (a frame longer than the engine takes, PHYS.maxSteps with what was left over, is caught up in its steps: up to 3
// steps, with what is left never a whole one, the engine takes each frame whole)
test('walked at a steady 2.8 m/s over uneven frames (0.5 to 2 steps), the capsule goes 2.8 m/s in each of the engine\'s steps', async () => {
  const { ses, h, go } = await scene();
  const P = ses as unknown as Private, B = new Float64Array(16), next = frames('uneven', 2);
  let worst = 0;
  for (let i = 0; i < 120; i++) {
    await go(1, 2.8, next);
    P.world.read(P.actors.get(h)!.h, B);
    if (i >= 10) worst = Math.max(worst, Math.abs(Math.hypot(B[7], B[9]) - 2.8));
  }
  console.log(`walked at 2.8 m/s over uneven frames: its capsule's pace in a step at most ${worst.toFixed(3)} m/s off`);
  expect(worst).toBeLessThan(0.05);
  ses.dispose();
}, 60000);

test('a ridden cart hauled by its shafts at 2.8 m/s over even, slow and uneven frames stays in hand; its pull (over 0.3 s) under half the most', async () => {
  const out: string[] = [];
  for (const kind of ['even', 'slow', 'uneven'] as const) {
    const { ses, h, go } = await scene();
    const P = ses as unknown as Private, next = frames(kind);
    expect(ses.haul(h as never)).toBe(true);
    let most = 0, held = true;
    // (3 s on, then stopped 1.5 s)
    for (let t = 0; t < 4.5 && held; ) {
      const before = t;
      await go(1, t < 3 ? 2.8 : 0, () => { const dt = next(); t += dt; return dt; });
      held = ses.hauling;
      if (P.hauled) most = Math.max(most, P.hauled.f);
      void before;
    }
    out.push(`${kind}: ${held ? 'held' : 'LET GO'}, its pull at most ${most.toFixed(0)} N`);
    expect(held).toBe(true);
    expect(most).toBeLessThan(3000);
    ses.dispose();
  }
  console.log(`a ridden cart hauled at 2.8 m/s 3 s, then stopped: ${out.join('; ')}`);
}, 90000);
