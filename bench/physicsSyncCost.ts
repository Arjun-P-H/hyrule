/**
 * Others see it (docs/PHYSICS.md "Others see it"): what keeping to what the others told costs a frame. In a session at
 * the spawn camp (the engine alone, no browser): the levers' things kept to each frame (keepTold) with 0, 16 and 256
 * told (SAY.most), naming nothing near; the owed changes tried again (payOwed, every 0.5 s) with 0, 16 and 256 owed
 * strokes (SAY.owed) by the camp, meeting nothing (at most SAY.tries of them played a time); and a stroke told played
 * here (receive). Each the mean of 200 calls, the median of 9 runs.
 * bun bench/physicsSyncCost.ts
 */
import { DEFAULT_SEED as SEED } from '../src/lib/constants';
import { spawnCamp } from '../src/lib/combat/foes';
import { elevation } from '../src/lib/terrainMath';
import { freeRocks, resetRocks } from '../src/lib/rocks/field';
import { PHYS, loadJolt, sampleWindow } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';

const J = await loadJolt(), DT = PHYS.dt, N = 200, RUNS = 9, E = (x: number, z: number) => elevation(x, z, SEED, 0);
const med = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1];
const camp = spawnCamp(SEED)!, y = E(camp.x, camp.z);
const zero = (n: number) => Array(n).fill(0);

resetRocks();
const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), camp.x, y, camp.z);
for (let i = 0; i < 120; i++) {
  ses.frame(DT, camp.x, y, camp.z);
  for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') ses.stepRock(r, DT);
  await Promise.resolve();
}
const inner = ses as unknown as { told: Map<string, unknown>; owed: number[][]; owedAt: number; keepTold(): void; payOwed(x: number, z: number): void };

/** µs a call of f, the median over RUNS of the mean of N. */
function time(f: () => void): number {
  const runs: number[] = [];
  for (let r = 0; r < RUNS; r++) {
    const t0 = performance.now();
    for (let i = 0; i < N; i++) f();
    runs.push((performance.now() - t0) * 1000 / N);
  }
  return med(runs);
}

for (const n of [0, 16, 256]) {
  inner.told.clear();
  // (each a drawbridge told down, of a name no bridge near has: as one far off is kept to)
  for (let i = 0; i < n; i++) ses.receive([30, 0, 100000 + i, 7, 12, 1, 1, ...zero(11)]);
  console.log(`levers kept to, ${String(n).padStart(4)} told: ${time(() => inner.keepTold()).toFixed(2)} µs a frame`);
}
inner.told.clear();

for (const n of [0, 16, 256]) {
  inner.owed.length = 0;
  // (strokes through the air by the camp, 1.75 m long: each meets nothing, so each stays owed)
  for (let i = 0; i < n; i++) inner.owed.push([30, 0, 0, 0, 10, camp.x + 20 + (i % 16), y + 40, camp.z + 20 + (i >> 4), camp.x + 21.75 + (i % 16), y + 40, camp.z + 20 + (i >> 4), ...zero(7)]);
  // (owedAt set back each call: every call is one that tries them all)
  console.log(`owed tried again, ${String(n).padStart(4)} owed: ${time(() => { inner.owedAt = -1; inner.payOwed(camp.x, camp.z); }).toFixed(2)} µs a try (one each 0.5 s)`);
}
inner.owed.length = 0;
console.log(`a stroke told, played here (meeting nothing): ${time(() => ses.receive([30, 0, 0, 0, 13, camp.x + 20, y + 40, camp.z + 20, camp.x + 21.75, y + 40, camp.z + 20, ...zero(7)])).toFixed(2)} µs`);
ses.dispose();
