/**
 * The session as the engine will drive it: a hero running across the real land, throwing a rock as it goes. And the
 * worker's heights: the main thread's, sample for sample.
 */
import { beforeAll, expect, test } from 'bun:test';
import { elevation } from '../src/lib/terrainMath';
import { DEFAULT_SEED as SEED, SPAWN } from '../src/lib/constants';
import { freeRocks, resetRocks, rockBodiesNear, takeRock, type RockBody } from '../src/lib/rocks/field';
import { PHYS, loadJolt, sampleWindow, windowOrigin, type JoltModule } from '../src/lib/physics/world';
import { PhysicsSession, startPhysics, type Sampler } from '../src/lib/physics/session';
import type { WindowReply, WindowRequest } from '../src/lib/physics/windowWorker';

const DT = PHYS.dt, E = (x: number, z: number) => elevation(x, z, SEED, 0);
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

/** A sampler that answers `late` frames after it was asked (the worker's ~150 ms is 9 frames). */
function lateSampler(late: number): { sample: Sampler; tick(): void; asked: number } {
  const waiting: Array<{ at: number; go: () => void }> = [];
  let now = 0;
  const s = {
    asked: 0,
    sample: ((x0, z0, n, sp, oy) => new Promise<Float32Array>((res) => { s.asked++; waiting.push({ at: now + late, go: () => res(sampleWindow(E, x0, z0, n, sp, oy)) }); })) as Sampler,
    tick() { now++; while (waiting.length && waiting[0].at <= now) waiting.shift()!.go(); },
  };
  return s;
}

test('a hero sprinting 500 m throws a rock again and again: within 20 m of the hero it is always the engine’s, and it rests on the land', async () => {
  resetRocks();
  const near: RockBody[] = [];
  let b: RockBody | undefined;
  for (let d = 0; d < 60 && !b; d += 6) b = rockBodiesNear(SPAWN.x + d, SPAWN.z, SEED, 1, near).find((r) => r.state === 'ground' && r.size < 0.8);
  expect(b).toBeDefined();
  const rock = b!;
  takeRock(rock);
  let hx = SPAWN.x, hz = SPAWN.z;
  const s = lateSampler(9), ses = new PhysicsSession(J, SEED, s.sample, hx, E(hx, hz), hz);
  let before = 0, held = 0, frames = 0, rests = 0, throws = 0, engine = 0, old = 0, oldNear = 0, lowest = Infinity, maxBodies = 0, since = 0;
  for (let f = 0; f < 60 * 60; f++) {
    hx += 8.5 * DT; hz += 1.3 * DT;
    since++;
    // (thrown once the first window is there, then whenever it has come to rest, or 12 s on)
    if (f === 30 || (f > 30 && ((rock.state === 'loose' && since > 60) || since > 720))) {
      rock.state = 'flying'; rock.x = hx; rock.z = hz; rock.y = E(hx, hz) + 1.6;
      rock.vx = 12 + 8.5 * 0.5; rock.vy = 9; rock.vz = (throws & 1 ? -6 : 6); rock.wx = 9; rock.wy = 0; rock.wz = 0; rock.still = 0; rock.age = 0;
      throws++; since = 0;
    }
    s.tick();
    await Promise.resolve(); await Promise.resolve();
    ses.frame(DT, hx, E(hx, hz), hz);
    for (const r of freeRocks()) {
      if (r.state !== 'flying' && r.state !== 'rolling') continue;
      if (ses.world.windowHolds(r.x, r.z)) engine++; else { old++; if (Math.hypot(r.x - hx, r.z - hz) < 20) oldNear++; }
      const what = ses.stepRock(r, DT);
      if (what === 'rest') { rests++; lowest = Math.min(lowest, r.y - E(r.x, r.z)); }
    }
    frames++;
    if (ses.world.windowHolds(hx, hz, 0)) held++;
    maxBodies = Math.max(maxBodies, ses.bodies);
    if (f === 600) before = ses.world.memoryUsed();
  }
  const grew = ses.world.memoryUsed() - before;
  console.log(`session: ${throws} throws, windows asked ${s.asked}, hero inside the window ${(100 * held / frames).toFixed(1)} % of frames, rock steps by the engine ${engine} / by the old path ${old} (${oldNear} of them within 20 m of the hero), rests ${rests}, lowest rest ${lowest.toFixed(2)} m over the land, most bodies ${maxBodies}, heap grew ${grew} bytes`);
  expect(held / frames).toBeGreaterThan(0.99);
  expect(oldNear).toBe(0);
  expect(engine).toBeGreaterThan(old);
  expect(rests).toBeGreaterThanOrEqual(3);
  expect(lowest).toBeGreaterThan(-0.05);
  expect(maxBodies).toBeLessThan(40);
  expect(grew).toBeLessThan(256 * 1024);
  ses.dispose();
}, 60000);

test('a session far out moves its origin with the hero and keeps a rock at rest where it lay', async () => {
  resetRocks();
  const near: RockBody[] = [];
  let hx = SPAWN.x;
  const hz = SPAWN.z;
  const rock = rockBodiesNear(hx, hz, SEED, 60, near).find((r) => r.state === 'ground')!;
  takeRock(rock);
  const s = lateSampler(0), ses = new PhysicsSession(J, SEED, s.sample, hx, E(hx, hz), hz);
  const step = async () => { s.tick(); await Promise.resolve(); await Promise.resolve(); ses.frame(DT, hx, E(hx, hz), hz); for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') ses.stepRock(r, DT); };
  rock.state = 'flying'; rock.x = hx + 2; rock.z = hz; rock.y = E(hx + 2, hz) + 1; rock.vx = 0; rock.vy = 0; rock.vz = 0;
  for (let i = 0; i < 600 && (rock.state as string) !== 'loose'; i++) await step();
  expect(rock.state as string).toBe('loose');
  const at = [rock.x, rock.y, rock.z], o0 = ses.world.ox;
  // the hero is carried 3 km east in one frame (a portal): the origin follows
  hx += 3000;
  for (let i = 0; i < 30; i++) await step();
  expect(ses.world.ox).not.toBe(o0);
  expect(ses.world.windowHolds(hx, hz, 0)).toBe(true);
  expect([rock.x, rock.y, rock.z]).toEqual(at);
  ses.dispose();
}, 60000);

test('startPhysics() loads the engine, samples its first window on the worker and holds the hero', async () => {
  resetRocks();
  const hx = SPAWN.x, hz = SPAWN.z, ses = await startPhysics(SEED, hx, E(hx, hz), hz);
  for (let i = 0; i < 200 && !ses.world.windowHolds(hx, hz, 0); i++) { ses.frame(DT, hx, E(hx, hz), hz); await new Promise((ok) => setTimeout(ok, 10)); }
  expect(ses.world.windowHolds(hx, hz, 0)).toBe(true);
  expect(Math.abs(ses.world.rayDown(hx + 3, E(hx + 3, hz) + 20, hz, 40) - E(hx + 3, hz))).toBeLessThan(0.05);
  ses.dispose();
}, 30000);

test('the window worker returns the heights sampleWindow() makes on the main thread', async () => {
  const [x0, z0] = windowOrigin(SPAWN.x, SPAWN.z, PHYS.windowN, PHYS.spacing, PHYS.snap, [0, 0]);
  const req: WindowRequest = { id: 7, x0, z0, n: PHYS.windowN, s: PHYS.spacing, oy: 120, seed: SEED };
  const worker = new Worker(new URL('../src/lib/physics/windowWorker.ts', import.meta.url).href, { type: 'module' });
  const t = performance.now();
  const reply = await new Promise<WindowReply>((ok, no) => { worker.onmessage = (e: MessageEvent<WindowReply>) => ok(e.data); worker.onerror = (e) => no(e); worker.postMessage(req); });
  const ms = performance.now() - t;
  worker.terminate();
  const got = new Float32Array(reply.h), want = sampleWindow((x, z) => elevation(x, z, SEED, 0), x0, z0, req.n, req.s, req.oy);
  console.log(`window worker: ${got.length} heights in ${ms.toFixed(0)} ms (with the worker's start)`);
  expect(reply.id).toBe(7);
  expect(got.length).toBe(want.length);
  let worst = 0;
  for (let i = 0; i < got.length; i++) worst = Math.max(worst, Math.abs(got[i] - want[i]));
  expect(worst).toBe(0);
}, 30000);
