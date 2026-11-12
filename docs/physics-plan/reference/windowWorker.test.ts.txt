/** The worker's heights are the main thread's, sample for sample. */
import { expect, test } from 'bun:test';
import { elevation } from '../../src/lib/terrainMath';
import { DEFAULT_SEED as SEED, SPAWN } from '../../src/lib/constants';
import { PHYS, sampleWindow, windowOrigin } from './physicsWorld';
import type { WindowReply, WindowRequest } from './windowWorker';

test('the window worker returns the heights sampleWindow() makes on the main thread', async () => {
  const [x0, z0] = windowOrigin(SPAWN.x, SPAWN.z, PHYS.windowN, PHYS.spacing, PHYS.snap, [0, 0]);
  const req: WindowRequest = { id: 7, x0, z0, n: PHYS.windowN, s: PHYS.spacing, oy: 120, seed: SEED };
  const worker = new Worker(new URL('./windowWorker.ts', import.meta.url).href, { type: 'module' });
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
