/**
 * Water (docs/PHYSICS.md, "Water"): through a real session on a lake near the camp, wood floats and stone sinks.
 */
import { beforeAll, expect, test } from 'bun:test';
import { elevation, surfaceAt } from '../src/lib/terrainMath';
import { DEFAULT_SEED as SEED } from '../src/lib/constants';
import { spawnCamp } from '../src/lib/combat/foes';
import { PROP_TIER, ROCK_PROP_KIND } from '../src/lib/rocks/tiers';
import { ROCK_KINDS } from '../src/lib/rocks/models';
import { addFree, dropRock, freeRocks, looseBody, resetRocks, type RockBody } from '../src/lib/rocks/field';
import { PHYS, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';

const DT = PHYS.dt, E = (x: number, z: number) => elevation(x, z, SEED, 0);
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

const camp = spawnCamp(SEED)!;
/** The first place over 2 m under water on rays out from the camp (the land's own numbers: the same every run). */
const [LX, LZ, LAND, WATER] = (() => {
  const out: [number, number] = [0, 0];
  for (let r = 10; r <= 1500; r += 10) for (let a = 0; a < 16; a++) {
    const x = camp.x + r * Math.cos(a * Math.PI / 8), z = camp.z + r * Math.sin(a * Math.PI / 8), [land, water] = surfaceAt(x, z, SEED, out);
    if (water > land + 2) return [x, z, land, water];
  }
  throw new Error('no water within 1.5 km of the camp');
})();

/** A session on the lake, its window there. What it says went into the water leaves play, as combat/world.ts does it. */
async function lake(): Promise<{ ses: PhysicsSession; run(n: number, each?: () => void): Promise<string[]> }> {
  resetRocks();
  const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), LX, WATER, LZ);
  const run = async (n: number, each?: () => void) => {
    const log: string[] = [];
    for (let i = 0; i < n; i++) {
      ses.frame(DT, LX, WATER, LZ);
      for (const r of freeRocks()) {
        if (r.state !== 'flying' && r.state !== 'rolling') continue;
        const what = ses.stepRock(r, DT);
        if (what === 'water') { log.push('water'); dropRock(r); }
      }
      each?.();
      await Promise.resolve();
    }
    return log;
  };
  await run(30);
  expect(ses.world.windowHolds(LX, LZ)).toBe(true);
  return { ses, run };
}
let n = 0;
/** A thing let fall from 2 m over the water. */
function fall(tier: number, kind: number, size: number): RockBody {
  const b = looseBody(tier, 9000, 74000 + n++, kind, size, 0.5);
  b.x = LX; b.z = LZ; b.y = WATER + 2;
  b.state = 'flying'; b.still = 0;
  addFree(b, SEED);
  return b;
}

for (const [name, kind, size] of [['crate', ROCK_PROP_KIND, 0.8], ['barrel', ROCK_KINDS.indexOf('barrel'), 0.9]] as const) {
  test(`a ${name} let fall into a lake bobs up and comes to rest floating at the water line`, async () => {
    const { ses, run } = await lake();
    const b = fall(PROP_TIER, kind, size);
    let low = Infinity, at = -1, f = 0;
    const log = await run(900, () => { f++; low = Math.min(low, b.y); if (at < 0 && b.state === 'loose') at = f; });
    console.log(`${name}: lake ${(WATER - LAND).toFixed(2)} m deep; went down to ${(low - WATER).toFixed(2)} m, rests ${(b.y - WATER).toFixed(2)} m from the water line (reach ${b.reach.toFixed(2)}) after ${(at / 60).toFixed(1)} s`);
    expect(log).toEqual([]);
    expect(freeRocks()).toContain(b);
    expect(b.state).toBe('loose');
    // (it went under further than where it floats, and came up)
    expect(low).toBeLessThan(b.y - 0.1);
    expect(Math.abs(b.y - WATER)).toBeLessThan(b.reach);
    expect(b.y - b.reach).toBeGreaterThan(LAND + 0.2);
    ses.dispose();
  }, 30000);
}

test('a crate floating asleep, shoved, drifts off and comes to rest floating again', async () => {
  const { ses, run } = await lake();
  const b = fall(PROP_TIER, ROCK_PROP_KIND, 0.8);
  await run(600);
  expect(b.state).toBe('loose');
  const x0 = b.x;
  // (as the game shoves a thing: moving again, at 2 m/s)
  b.state = 'flying'; b.still = 0; b.vx = 2;
  let woke = false;
  const log = await run(600, () => { woke ||= ses.world.isActive(ses.rocks.handle(b)!); });
  expect(log).toEqual([]);
  expect(woke).toBe(true);
  expect(b.x - x0).toBeGreaterThan(0.3);
  expect(b.state).toBe('loose');
  expect(Math.abs(b.y - WATER)).toBeLessThan(b.reach);
  ses.dispose();
}, 30000);

test('a stone let fall into a lake still sinks: told so, out of play', async () => {
  const { ses, run } = await lake();
  const b = fall(1, ROCK_KINDS.indexOf('stone'), 0.3);
  const log = await run(240);
  expect(log).toEqual(['water']);
  expect(freeRocks()).not.toContain(b);
  ses.dispose();
}, 30000);
