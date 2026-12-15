/**
 * Breakable crates, finished (docs/PHYSICS.md "Breakable crates"): what a frame of the session by the spawn camp costs
 * with a broken crate's splinters (8 flying, the first second; 8 and 48 lying), and what the game's calls cost there: a
 * blade's stroke (cut, all it scans: through the air 3 m from a crate, breaking none), a fire at a point (ignite, none
 * caught), and a frame's burning with a crate alight past the time it spreads (its scan for crates to light). Frames: the
 * median frame of 60; calls: the mean of 1,000; each the median of 9 runs.
 * bun bench/physicsCrates.ts
 */
import { elevation } from '../src/lib/terrainMath';
import { DEFAULT_SEED as SEED } from '../src/lib/constants';
import { spawnCamp } from '../src/lib/combat/foes';
import { PROP_TIER } from '../src/lib/rocks/tiers';
import { freeRocks, resetRocks, type RockBody } from '../src/lib/rocks/field';
import { PHYS, loadJolt, sampleWindow } from '../src/lib/physics/world';
import { BURN, PhysicsSession } from '../src/lib/physics/session';

const J = await loadJolt(), DT = PHYS.dt, RUNS = 9, E = (x: number, z: number) => elevation(x, z, SEED, 0);
const camp = spawnCamp(SEED)!, CY = E(camp.x, camp.z);
const med = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1];

async function frame(ses: PhysicsSession): Promise<number> {
  const t0 = performance.now();
  ses.frame(DT, camp.x, CY, camp.z);
  const free = freeRocks();
  for (let k = free.length - 1; k >= 0; k--) if (free[k].state === 'flying' || free[k].state === 'rolling') ses.stepRock(free[k], DT);
  const t = performance.now() - t0;
  await Promise.resolve();
  return t * 1000;
}
async function session(): Promise<{ ses: PhysicsSession; A: RockBody }> {
  resetRocks();
  const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), camp.x, CY, camp.z);
  for (let i = 0; i < 180; i++) await frame(ses);
  const A = freeRocks().find((r) => r.tier === PROP_TIER && Math.abs(r.size - 0.8) < 0.01)!;
  return { ses, A };
}
/** A crate's splinters as if it broke `k` times over where A lies, 1 m up each. */
function burst(ses: PhysicsSession, A: RockBody, k: number): void {
  for (let i = 0; i < k; i++) ses.splinters.burst({ ...A, y: A.y + 1 + i, vx: 0, vy: 0, vz: 0, rnd: i * 0.13 }, false);
}

const rows: Record<string, number[]> = {};
const put = (name: string, v: number) => (rows[name] ??= []).push(v);
for (let run = 0; run < RUNS; run++) {
  const { ses, A } = await session();
  const ts: number[] = [];
  for (let i = 0; i < 60; i++) ts.push(await frame(ses));
  put('a frame, no splinters', med(ts));
  burst(ses, A, 1);
  ts.length = 0; for (let i = 0; i < 60; i++) ts.push(await frame(ses));
  put('a frame, 8 splinters flying (their first second)', med(ts));
  for (let i = 0; i < 240; i++) await frame(ses);
  ts.length = 0; for (let i = 0; i < 60; i++) ts.push(await frame(ses));
  put('a frame, 8 splinters lying', med(ts));
  burst(ses, A, 5);
  for (let i = 0; i < 420; i++) await frame(ses);
  ts.length = 0; for (let i = 0; i < 60; i++) ts.push(await frame(ses));
  put('a frame, 48 splinters lying', med(ts));
  // (a stroke knee high past A, 1.5 m clear of every crate: the scan, none met)
  const x = A.x + 3, y = A.y - 0.1;
  let t0 = performance.now();
  for (let i = 0; i < 1000; i++) ses.cut(x, y, A.z - 1, x, y, A.z + 1);
  put('cut (a blade\'s stroke, none met)', (performance.now() - t0));
  t0 = performance.now();
  for (let i = 0; i < 1000; i++) ses.ignite(x, y, A.z, 0.45);
  put('ignite (a fire, none caught)', (performance.now() - t0));
  ses.ignite(A.x, A.y, A.z, 0.1);
  const burn = (ses as unknown as { burn(dt: number): void }).burn.bind(ses);
  burn(BURN.spread);
  t0 = performance.now();
  for (let i = 0; i < 1000; i++) burn(DT / 1e4);
  put('burning past the spread time, a frame', (performance.now() - t0));
  put('(crates alight then)', [...ses.alight].length);
  ses.dispose();
}
for (const [name, v] of Object.entries(rows)) {
  const u = name.startsWith('(') ? '' : ' us';
  console.log(`${name}: ${med(v).toFixed(1)}${u} (runs ${Math.min(...v).toFixed(1)} to ${Math.max(...v).toFixed(1)})`);
}
