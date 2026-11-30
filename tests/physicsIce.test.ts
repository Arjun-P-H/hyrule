/**
 * Ice (docs/PHYSICS.md, "Ice"): frozen water is land to the engine, its top the ice. What lands there lies on it (it
 * neither floats nor sinks) and slides on it: each contact with the land on ice slips (GROUND[ICE].friction, the engine's
 * contact settings).
 */
import { beforeAll, expect, test } from 'bun:test';
import { elevation, lastIce, slope, surfaceAt } from '../src/lib/terrainMath';
import { DEFAULT_SEED as SEED, PLAYER } from '../src/lib/constants';
import { spawnCamp } from '../src/lib/combat/foes';
import { trunksNear } from '../src/lib/forest/collision';
import { PROP_TIER, ROCK_PROP_KIND } from '../src/lib/rocks/tiers';
import { ROCK_KINDS } from '../src/lib/rocks/models';
import { addFree, dropRock, freeRocks, looseBody, resetRocks, type RockBody } from '../src/lib/rocks/field';
import { PHYS, groundAt, groundSurface, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { GROUND, ICE } from '../src/lib/physics/ground';
import { PhysicsSession } from '../src/lib/physics/session';

const DT = PHYS.dt, G = (x: number, z: number) => groundAt(x, z, SEED);
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

const camp = spawnCamp(SEED)!, out: [number, number] = [0, 0];
/** On rays out from the camp (the land's own numbers: the same every run), the first place `ok` holds. */
function along(ok: (x: number, z: number) => boolean, far: number): [number, number] {
  for (let r = 20; r <= far; r += 20) for (let a = 0; a < 32; a++) {
    const x = camp.x + r * Math.cos(a * Math.PI / 16), z = camp.z + r * Math.sin(a * Math.PI / 16);
    if (ok(x, z)) return [x, z];
  }
  throw new Error(`no such place within ${far} m of the camp`);
}
const frozen = (x: number, z: number) => { const [l, w] = surfaceAt(x, z, SEED, out); return w > l + 0.5 && lastIce(); };
const round = (ok: (x: number, z: number) => boolean, x: number, z: number, r: number, step: number) => [[1, 0], [-1, 0], [0, 1], [0, -1]].every(([dx, dz]) => { for (let d = step; d <= r; d += step) if (!ok(x + dx * d, z + dz * d)) return false; return true; });
/** A frozen lake, ice 20 m round. */
const [IX, IZ] = along((x, z) => frozen(x, z) && round(frozen, x, z, 20, 2), 12000);
const ICE_TOP = surfaceAt(IX, IZ, SEED, out)[1], BED = out[0];
/** Flat dry land, no trunk within 25 m. */
const [LX, LZ] = along((x, z) => { const [l, w] = surfaceAt(x, z, SEED, out); return w < l - 0.5 && slope(x, z, SEED) < 0.03 && round((a, b) => slope(a, b, SEED) < 0.05, x, z, 20, 4) && !trunksNear(x, z, SEED, [], false).some((t) => Math.hypot(t.x - x, t.z - z) < 25); }, 4000);

/** A session at (x, z), its land the engine's ground (as the game's window worker samples it). What it says went into the water leaves play. */
async function at(x: number, z: number): Promise<{ ses: PhysicsSession; run(n: number, each?: () => void): Promise<string[]> }> {
  resetRocks();
  const y = G(x, z);
  const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(G, x0, z0, n, s, oy), x, y, z);
  const run = async (n: number, each?: () => void) => {
    const log: string[] = [];
    for (let i = 0; i < n; i++) {
      ses.frame(DT, x, y, z);
      for (const r of freeRocks()) {
        if (r.state !== 'flying' && r.state !== 'rolling') continue;
        if (ses.stepRock(r, DT) === 'water') { log.push('water'); dropRock(r); }
      }
      each?.();
      await Promise.resolve();
    }
    return log;
  };
  await run(30);
  expect(ses.world.windowHolds(x, z)).toBe(true);
  return { ses, run };
}
let n = 0;
/** A thing let fall from `up` m over the ground at (x, z), moving `vx` m/s. */
function fall(tier: number, kind: number, size: number, x: number, z: number, up = 2, vx = 0): RockBody {
  const b = looseBody(tier, 9000, 75000 + n++, kind, size, 0.5);
  b.x = x; b.z = z; b.y = G(x, z) + up; b.vx = vx;
  b.state = 'flying'; b.still = 0;
  addFree(b, SEED);
  return b;
}

test('the engine’s ground is the ice over frozen water; elsewhere the land, an open lake’s bed too', () => {
  console.log(`a frozen lake at (${IX.toFixed(1)}, ${IZ.toFixed(1)}): ice ${ICE_TOP.toFixed(2)} m over a bed at ${BED.toFixed(2)} m`);
  expect(ICE_TOP).toBeGreaterThan(BED + 0.5);
  expect(G(IX, IZ)).toBe(ICE_TOP);
  expect(groundSurface(IX, IZ, SEED, [0, 0])).toEqual([ICE_TOP, ICE_TOP]);
  expect(G(LX, LZ)).toBe(elevation(LX, LZ, SEED, 0));
  const [ox, oz] = along((x, z) => { const [l, w] = surfaceAt(x, z, SEED, out); return w > l + 1 && !lastIce(); }, 4000);
  expect(G(ox, oz)).toBe(elevation(ox, oz, SEED, 0));
  expect(groundSurface(ox, oz, SEED, [0, 0])[1]).toBeGreaterThan(G(ox, oz) + 1);
});

test('a crate let fall on the ice lies on it, not afloat, and stays in play', async () => {
  const { ses, run } = await at(IX, IZ);
  const b = fall(PROP_TIER, ROCK_PROP_KIND, 0.8, IX, IZ);
  const log = await run(300);
  console.log(`a crate on the ice: its foot ${(b.y - 0.4 - ICE_TOP).toFixed(3)} m over the ice, ${b.state}, afloat ${!!b.afloat}`);
  expect(log).toEqual([]);
  expect(freeRocks()).toContain(b);
  expect(Math.abs(b.y - 0.4 - ICE_TOP)).toBeLessThan(0.06);
  expect(b.afloat).toBeFalsy();
  ses.dispose();
}, 30000);

test('a stone let fall on the ice lies on it, in play (it sinks in open water)', async () => {
  const { ses, run } = await at(IX, IZ);
  const b = fall(1, ROCK_KINDS.indexOf('stone'), 0.3, IX + 3, IZ);
  const log = await run(300);
  console.log(`a stone on the ice: ${(b.y - ICE_TOP).toFixed(3)} m over the ice, ${b.state}`);
  expect(log).toEqual([]);
  expect(freeRocks()).toContain(b);
  expect(b.y - ICE_TOP).toBeGreaterThan(0);
  expect(b.y - ICE_TOP).toBeLessThan(0.5);
  ses.dispose();
}, 30000);

test('a crate thrown along the ice slides more than four times as far as on the land', async () => {
  const slid: number[] = [];
  for (const [x, z] of [[IX - 10, IZ], [LX, LZ]]) {
    const { ses, run } = await at(x, z);
    const b = fall(PROP_TIER, ROCK_PROP_KIND, 0.8, x, z, 0.45, 5);
    await run(900);
    slid.push(Math.hypot(b.x - x, b.z - z));
    expect(b.state).toBe('loose');
    ses.dispose();
  }
  console.log(`thrown at 5 m/s: it slid ${slid[0].toFixed(2)} m on the ice (friction ${GROUND[ICE].friction}), ${slid[1].toFixed(2)} m on the land`);
  expect(slid[1]).toBeLessThan(3);
  expect(slid[0]).toBeGreaterThan(4 * slid[1]);
}, 60000);

test('a cart made on the ice stands on it as on the land, not afloat', async () => {
  const deckOver: number[] = [];
  for (const [x, z] of [[IX, IZ], [LX, LZ]]) {
    const { ses, run } = await at(x, z);
    expect(ses.cart({ x: x - 2.4, y: G(x - 2.4, z) + PLAYER.groundBias, z, yaw: Math.PI / 2 })).toBe(true);
    const parts = ses.carted, deck = parts[0];
    const log = await run(240);
    expect(log).toEqual([]);
    for (const b of parts) expect(freeRocks()).toContain(b);
    expect(deck.afloat).toBeFalsy();
    deckOver.push(deck.y - G(deck.x, deck.z));
    ses.dispose();
  }
  console.log(`a cart: its deck ${deckOver[0].toFixed(3)} m over the ice, ${deckOver[1].toFixed(3)} m over the land`);
  expect(Math.abs(deckOver[0] - deckOver[1])).toBeLessThan(0.1);
}, 60000);
