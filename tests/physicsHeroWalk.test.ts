/**
 * The hero on the engine's character (docs/PHYSICS.md, "The hero on the engine's character"): among the loose objects
 * that have engine bodies the session walks the hero (the object it is given each frame) as Jolt's CharacterVirtual,
 * through collideRocks, which the hero's own movement calls; so it steps up what is low, stands under what is over it,
 * and everything else (the land, the other rocks) is as before.
 */
import { beforeAll, expect, test } from 'bun:test';
import { elevation, slope } from '../src/lib/terrainMath';
import { DEFAULT_SEED as SEED, HERO, PLAYER } from '../src/lib/constants';
import { spawnCamp } from '../src/lib/combat/foes';
import { PROP_TIER } from '../src/lib/rocks/tiers';
import { ROCK_KINDS } from '../src/lib/rocks/models';
import { addFree, collideRocks, freeRocks, looseBody, resetRocks, type RockBody } from '../src/lib/rocks/field';
import { PHYS, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';

const DT = PHYS.dt, E = (x: number, z: number) => elevation(x, z, SEED, 0), BIAS = PLAYER.groundBias;
const CRATE = ROCK_KINDS.indexOf('crate');
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

type Hero = { x: number; y: number; z: number; vx: number; vy: number; vz: number; yaw: number; move?: string };
const camp = spawnCamp(SEED)!;
/** Level land near the spawn camp (which is on a slope of 0.27): the first spot 12 to 60 m out level within 8 % for 3 m round. */
const [LX, LZ] = (() => {
  for (let d = 12; d < 60; d++) for (let a = 0; a < 24; a++) {
    const x = camp.x + d * Math.cos(a * Math.PI / 12), z = camp.z + d * Math.sin(a * Math.PI / 12);
    let worst = slope(x, z, SEED);
    for (let k = 0; k < 8; k++) worst = Math.max(worst, slope(x + 3 * Math.cos(k * Math.PI / 4), z + 3 * Math.sin(k * Math.PI / 4), SEED));
    if (worst < 0.08) return [x, z];
  }
  throw new Error('no level land');
})();

let n = 0;
/** A crate made sx by sy by sz m (a board, a pillar, a slab), let down onto (x, z) or at `y`. */
function box(sx: number, sy: number, sz: number, x: number, z: number, y = E(x, z) + sy / 2 + 0.02): RockBody {
  const b = looseBody(PROP_TIER, -9001, 77001 + n++, CRATE, 1, 0.5, sx, sy, sz);
  b.x = x; b.y = y; b.z = z; b.state = 'flying'; b.still = 0;
  addFree(b, SEED);
  return b;
}
async function frames(ses: PhysicsSession, k: number, h?: Hero): Promise<void> {
  for (let i = 0; i < k; i++) {
    if (h) ses.frame(DT, h.x, h.y, h.z, h); else ses.frame(DT, LX, E(LX, LZ), LZ);
    for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') ses.stepRock(r, DT);
    await Promise.resolve();
  }
}
async function session(): Promise<PhysicsSession> {
  resetRocks();
  return new PhysicsSession(J, SEED, async (x0, z0, k, s, oy) => sampleWindow(E, x0, z0, k, s, oy), LX, E(LX, LZ), LZ);
}
/** A stand-in hero walking on the ground at (vx, vz): one frame of collideRocks, its feet on what it found, the session. */
function walk(ses: PhysicsSession, h: Hero, vx: number, vz: number): void {
  h.vx = vx; h.vz = vz; h.x += vx * DT; h.z += vz * DT;
  if (vx || vz) h.yaw = Math.atan2(vx, vz);
  const floor = collideRocks(h, h.y, SEED, 0.35, 0.5, 1.7, HERO.walkSlope);
  h.y = Math.max(E(h.x, h.z), floor) + BIAS;
  ses.frame(DT, h.x, h.y, h.z, h);
  for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') ses.stepRock(r, DT);
}
const hero = (x: number, z: number, move = 'ground'): Hero => ({ x, y: E(x, z) + BIAS, z, vx: 0, vy: 0, vz: 0, yaw: 0, move });

test('walking at 4 m/s into a board 0.15 m high the hero steps up onto it and stands on its top, the board not pushed, as before (12 cm over its feet, 8 cm over the ground); at one 0.4 m high it stops', async () => {
  for (const tall of [0.15, 0.4]) {
    const ses = await session();
    const b = box(0.8, tall, 0.8, LX, LZ + 1.5);
    await frames(ses, 120);
    expect(freeRocks().filter((r) => r !== b && Math.hypot(r.x - LX, r.z - LZ) < 5)).toEqual([]);
    const at = [b.x, b.z], h = hero(LX, LZ);
    await frames(ses, 2, h);
    let most = -Infinity;
    for (let i = 0; i < 25; i++) { walk(ses, h, 0, 4); most = Math.max(most, h.y - E(h.x, h.z) - BIAS); }
    if (tall === 0.15) {
      expect(h.z).toBeGreaterThan(b.z - 0.2);
      expect(h.y - BIAS).toBeCloseTo(b.y + tall / 2, 1);
      expect(Math.abs(h.y - BIAS - (b.y + tall / 2))).toBeLessThan(0.02);
      expect(Math.hypot(b.x - at[0], b.z - at[1])).toBeLessThan(0.02);
    } else expect(most).toBeLessThan(0.05);
    console.log(tall === 0.15 ? `into a board 0.15 m high at 4 m/s: its feet ${(h.y - BIAS - (b.y + tall / 2)).toFixed(4)} m off its top, the board moved ${Math.hypot(b.x - at[0], b.z - at[1]).toFixed(4)} m` : `into one 0.4 m high: its feet at most ${most.toFixed(4)} m over the land, its middle ${(b.z - 0.4 - h.z).toFixed(3)} m from the face`);
    ses.dispose();
  }
}, 30000);

test('jumping (or gliding) between two pillars under a slab laid across them, the hero’s head stops at the slab, not shoved out from under it; climbing, the rocks are met as before (its own movement holds a climber to a face)', async () => {
  for (const move of ['air', 'glide', 'climb']) {
    const ses = await session();
    const tall = 1.84;
    const L = box(0.8, tall, 0.8, LX - 1, LZ), R = box(0.8, tall, 0.8, LX + 1, LZ);
    await frames(ses, 120);
    const S = box(2.8, 0.1, 0.8, LX, LZ, Math.max(L.y, R.y) + tall / 2 + 0.07);
    await frames(ses, 180);
    const under = S.y - 0.05;
    expect(under - E(LX, LZ)).toBeGreaterThan(1.75);
    const h = hero(LX, LZ);
    await frames(ses, 2, h);
    h.move = move; h.vy = 3;
    let high = -Infinity, stopped = false;
    for (let i = 0; i < 40; i++) {
      h.vy -= 9.81 * DT; h.y += h.vy * DT;
      const vy = h.vy;
      collideRocks(h, h.y, SEED, 0.35, 0.5, 1.7, HERO.walkSlope);
      if (vy > 0 && h.vy === 0) stopped = true;
      if (h.y < E(h.x, h.z) + BIAS) { h.y = E(h.x, h.z) + BIAS; h.vy = 0; }
      high = Math.max(high, h.y);
      await frames(ses, 1, h);
    }
    if (move === 'climb') expect(Math.hypot(h.x - LX, h.z - LZ)).toBeGreaterThan(0.2);
    else {
      expect(stopped).toBe(true);
      expect(high - BIAS + 1.7).toBeLessThan(under + 0.01);
      expect(high - BIAS + 1.7).toBeGreaterThan(under - 0.03);
      expect(Math.hypot(h.x - LX, h.z - LZ)).toBeLessThan(0.02);
      console.log(`${move} under the slab: its head at most ${(high - BIAS + 1.7 - under).toFixed(4)} m off its underside, ${Math.hypot(h.x - LX, h.z - LZ).toFixed(4)} m from where it rose`);
    }
    ses.dispose();
  }
}, 30000);

test('put over a crate from against its side (0.75 m across and 1.8 m up, still: a respawn, a teleport) the hero stays where it was put, the crate’s top its floor, not stopped at its side', async () => {
  const ses = await session();
  const b = box(0.8, 0.8, 0.8, LX, LZ + 1.5);
  await frames(ses, 120);
  const h = hero(LX, b.z - 0.75);
  await frames(ses, 2, h);
  walk(ses, h, 0, 0);
  h.x = b.x; h.z = b.z; h.y = b.y + 0.4 + 1.4 + BIAS; h.vx = h.vy = h.vz = 0; h.move = 'air';
  const floor = collideRocks(h, h.y, SEED, 0.35, 0.5, 1.7, HERO.walkSlope);
  expect(Math.hypot(h.x - b.x, h.z - b.z)).toBeLessThan(0.001);
  console.log(`put over a crate from against its side: ${Math.hypot(h.x - b.x, h.z - b.z).toFixed(4)} m from where it was put, its floor ${(floor - b.y - 0.4).toFixed(4)} m off the crate's top`);
  expect(floor).toBeCloseTo(b.y + 0.4, 2);
  ses.dispose();
}, 30000);

