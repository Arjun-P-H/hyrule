/**
 * Objects heard going along each other (docs/PHYSICS.md, "Sliding and rolling"): what a frame of the session by the
 * spawn camp costs at rest, and with a pile of 12 crates shoved over (their first second: many bodies touching, awake),
 * with the rubs it names then. Frames: the median frame of 60; each the median of 9 runs.
 * bun bench/physicsRubs.ts
 */
import { elevation } from '../src/lib/terrainMath';
import { DEFAULT_SEED as SEED } from '../src/lib/constants';
import { spawnCamp } from '../src/lib/combat/foes';
import { PROP_TIER, ROCK_PROP_KIND } from '../src/lib/rocks/tiers';
import { addFree, freeRocks, looseBody, resetRocks } from '../src/lib/rocks/field';
import { PHYS, loadJolt, sampleWindow } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';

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

const rows: Record<string, number[]> = {};
const put = (name: string, v: number) => (rows[name] ??= []).push(v);
for (let run = 0; run < RUNS; run++) {
  resetRocks();
  const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), camp.x, CY, camp.z);
  for (let i = 0; i < 180; i++) await frame(ses);
  const ts: number[] = [];
  for (let i = 0; i < 60; i++) ts.push(await frame(ses));
  put('a frame at rest by the camp', med(ts));
  // (12 crates of 0.6 m, 2 x 2 x 3, 6 m east of the camp's middle, shoved east at 2 m/s)
  const x0 = camp.x + 6, z0 = camp.z;
  for (let k = 0; k < 12; k++) {
    const b = looseBody(PROP_TIER, 9100, 77000 + k, ROCK_PROP_KIND, 0.6, 0.5);
    b.x = x0 + (k & 1) * 0.62; b.z = z0 + ((k >> 1) & 1) * 0.62; b.y = E(b.x, b.z) + 0.31 + Math.floor(k / 4) * 0.62 + 0.05;
    b.vx = 2; b.state = 'rolling'; b.still = 0;
    addFree(b, SEED);
  }
  ts.length = 0;
  let heard = 0;
  for (let i = 0; i < 60; i++) { ts.push(await frame(ses)); heard += ses.rubs.length; }
  put('a frame, 12 crates shoved over each other (their first second)', med(ts));
  put('(rubs named a frame then)', heard / 60);
  ses.dispose();
}
for (const [name, v] of Object.entries(rows)) {
  const u = name.startsWith('(') ? '' : ' us';
  console.log(`${name}: ${med(v).toFixed(1)}${u} (runs ${Math.min(...v).toFixed(1)} to ${Math.max(...v).toFixed(1)})`);
}
