/**
 * The hero on the engine's character (docs/PHYSICS.md "The hero on the engine's character"): the time of collideRocks a
 * frame, which walks the hero as the engine's character among the loose objects, with the walker and without (the old
 * way: the session's walker taking no one), the hero running into a 0.8 m crate, standing on it, and passing 0.3 m
 * beside it; the median frame of 90, the median of 9 runs alternating.
 * bun bench/physicsWalker.ts
 */
import { elevation, slope } from '../src/lib/terrainMath';
import { DEFAULT_SEED as SEED, HERO, PLAYER } from '../src/lib/constants';
import { spawnCamp } from '../src/lib/combat/foes';
import { PROP_TIER } from '../src/lib/rocks/tiers';
import { ROCK_KINDS } from '../src/lib/rocks/models';
import { addFree, collideRocks, freeRocks, looseBody, resetRocks, type RockBody } from '../src/lib/rocks/field';
import { PHYS, loadJolt, sampleWindow } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';

const J = await loadJolt(), DT = PHYS.dt, E = (x: number, z: number) => elevation(x, z, SEED, 0), BIAS = PLAYER.groundBias;
const camp = spawnCamp(SEED)!;
// (level land near the spawn camp, as tests/physicsHeroWalk.test.ts finds it)
const [LX, LZ] = (() => {
  for (let d = 12; d < 60; d++) for (let a = 0; a < 24; a++) {
    const x = camp.x + d * Math.cos(a * Math.PI / 12), z = camp.z + d * Math.sin(a * Math.PI / 12);
    let worst = slope(x, z, SEED);
    for (let k = 0; k < 8; k++) worst = Math.max(worst, slope(x + 3 * Math.cos(k * Math.PI / 4), z + 3 * Math.sin(k * Math.PI / 4), SEED));
    if (worst < 0.08) return [x, z];
  }
  throw new Error('no level land');
})();
type Hero = { x: number; y: number; z: number; vx: number; vy: number; vz: number; yaw: number; move?: string };
async function frames(ses: PhysicsSession, k: number, h?: Hero): Promise<void> {
  for (let i = 0; i < k; i++) {
    if (h) ses.frame(DT, h.x, h.y, h.z, h); else ses.frame(DT, LX, E(LX, LZ), LZ);
    for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') ses.stepRock(r, DT);
    await Promise.resolve();
  }
}
/** One run: a crate 1.5 m ahead, the hero doing `what` 90 frames; the median of collideRocks' time (us). */
async function run(what: 'into' | 'atop' | 'beside', on: boolean): Promise<number> {
  resetRocks();
  const ses = new PhysicsSession(J, SEED, async (x0, z0, k, s, oy) => sampleWindow(E, x0, z0, k, s, oy), LX, E(LX, LZ), LZ);
  const b: RockBody = looseBody(PROP_TIER, -9001, 77001, ROCK_KINDS.indexOf('crate'), 1, 0.5, 0.8, 0.8, 0.8);
  b.x = LX; b.z = LZ + 1.5; b.y = E(b.x, b.z) + 0.42; b.state = 'flying'; b.still = 0;
  addFree(b, SEED);
  await frames(ses, 120);
  const walks = (ses as unknown as { walks: { takes: (s: object) => boolean } }).walks, takes = walks.takes;
  if (!on) walks.takes = () => false;
  const h: Hero = { x: what === 'beside' ? LX + 0.75 : LX, y: 0, z: what === 'atop' ? b.z : LZ, vx: 0, vy: 0, vz: 0, yaw: 0, move: 'ground' };
  h.y = (what === 'atop' ? b.y + 0.4 : E(h.x, h.z)) + BIAS;
  await frames(ses, 2, h);
  const t: number[] = [];
  for (let i = 0; i < 90; i++) {
    const vz = what === 'atop' ? 0 : 4;
    h.vz = vz; h.z += vz * DT;
    const t0 = performance.now();
    const floor = collideRocks(h, h.y, SEED, 0.35, 0.5, 1.7, HERO.walkSlope);
    t.push((performance.now() - t0) * 1000);
    h.y = Math.max(E(h.x, h.z), floor) + BIAS;
    await frames(ses, 1, h);
  }
  walks.takes = takes;
  ses.dispose();
  return med(t);
}
const med = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1];
for (const what of ['into', 'atop', 'beside'] as const) {
  for (let i = 0; i < 2; i++) { await run(what, true); await run(what, false); }
  const on: number[] = [], off: number[] = [];
  for (let i = 0; i < 9; i++) if (i % 2) { off.push(await run(what, false)); on.push(await run(what, true)); } else { on.push(await run(what, true)); off.push(await run(what, false)); }
  console.log(`collideRocks a frame, the hero ${what === 'into' ? 'running into a 0.8 m crate' : what === 'atop' ? 'standing on it' : 'running past it 0.3 m off'}: ${med(on).toFixed(1)} us with the walker, ${med(off).toFixed(1)} us without (runs ${on.map((x) => x.toFixed(1)).join(' ')} / ${off.map((x) => x.toFixed(1)).join(' ')})`);
}
