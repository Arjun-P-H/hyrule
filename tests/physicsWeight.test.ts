/**
 * The hero's weight (docs/PHYSICS.md, "The hero's weight"): whatever loose object the hero stands on bears their weight
 * where they stand, and their landing on it is a blow there (as the engine's own character presses on what it stands
 * on), through a real session.
 */
import { beforeAll, expect, test } from 'bun:test';
import { elevation, lastFlow, lastIce, lastLava, surfaceAt, waterLevel } from '../src/lib/terrainMath';
import { DEFAULT_SEED as SEED, HERO, PLAYER } from '../src/lib/constants';
import { spawnCamp } from '../src/lib/combat/foes';
import { PROP_TIER, ROCK_PROP_KIND } from '../src/lib/rocks/tiers';
import { addFree, collideRocks, dropRock, freeRocks, looseBody, resetRocks, type RockBody } from '../src/lib/rocks/field';
import { trunksNear } from '../src/lib/forest/collision';
import { PHYS, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';

const DT = PHYS.dt, E = (x: number, z: number) => elevation(x, z, SEED, 0);
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

const camp = spawnCamp(SEED)!, out: [number, number] = [0, 0];
/** Level dry ground near the camp, no trunk within 8 m (as tests/physicsCart.test.ts finds it). */
const F = (() => {
  for (let r = 20; r <= 400; r += 10) for (let k = 0; k < 24; k++) {
    const a = k * Math.PI / 12, x = camp.x + Math.sin(a) * r, z = camp.z + Math.cos(a) * r;
    let worst = 0;
    for (let i = -6; i <= 6; i += 1.5) for (let j = -6; j <= 6; j += 1.5) worst = Math.max(worst, Math.abs(E(x + i, z + j) - E(x, z)));
    if (worst < 0.07 && E(x, z) > waterLevel(x, z, SEED) + 0.5 && trunksNear(x, z, SEED, [], false).every((t) => Math.hypot(t.x - x, t.z - z) > 8)) return { x, z, y: E(x, z) };
  }
  throw new Error('no level ground within 400 m of the camp');
})();
/** Still water over 2 m deep, 6 m round, on rays out from the camp. */
const [LX, LZ, , WATER] = (() => {
  const deep = (x: number, z: number, d: number) => { const [l, w] = surfaceAt(x, z, SEED, out); return w > l + d && !lastIce() && lastLava() <= 0 && lastFlow()[2] === 0; };
  for (let r = 10; r <= 4000; r += 10) for (let a = 0; a < 32; a++) {
    const x = camp.x + r * Math.cos(a * Math.PI / 16), z = camp.z + r * Math.sin(a * Math.PI / 16);
    if (deep(x, z, 2) && [[6, 0], [-6, 0], [0, 6], [0, -6]].every(([dx, dz]) => deep(x + dx, z + dz, 1.5))) return [x, z, ...surfaceAt(x, z, SEED, out)];
  }
  throw new Error('no lake within 4 km of the camp');
})();

/** A session at (x, y, z); run(n) steps it n frames, each moving object stepped (what goes into the water leaves play). */
async function at(x: number, y: number, z: number): Promise<{ ses: PhysicsSession; run(n: number, each?: () => void): Promise<void> }> {
  resetRocks();
  const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), x, y, z);
  const run = async (n: number, each?: () => void) => {
    for (let i = 0; i < n; i++) {
      if (each) each(); else ses.frame(DT, x, y, z);
      for (const r of freeRocks()) if ((r.state === 'flying' || r.state === 'rolling') && ses.stepRock(r, DT) === 'water') dropRock(r);
      await Promise.resolve();
    }
  };
  await run(30);
  return { ses, run };
}
type Hero = { x: number; y: number; z: number; vx: number; vy: number; vz: number; yaw: number };
/** One frame of a stand-in hero (as tests/physicsWater.test.ts's): falling at vy, landing on the land or what is under it. */
function hop(ses: PhysicsSession, h: Hero): void {
  h.vy -= PLAYER.gravity * DT;
  const y = h.y + h.vy * DT, floor = Math.max(E(h.x, h.z), collideRocks(h, y, SEED, 0.35, 0.5, 1.7, HERO.walkSlope)) + PLAYER.groundBias;
  if (y <= floor) { h.y = floor; h.vy = 0; } else h.y = y;
  ses.frame(DT, h.x, h.y, h.z, h);
}
let n = 0;
function crate(x: number, z: number, y: number): RockBody {
  const b = looseBody(PROP_TIER, 9000, 76000 + n++, ROCK_PROP_KIND, 0.8, 0.5);
  b.x = x; b.y = y; b.z = z; b.state = 'flying'; b.still = 0;
  addFree(b, SEED);
  return b;
}
/** v (local) turned by b's rotation. */
const turned = (b: RockBody, x: number, y: number, z: number): [number, number, number] => {
  const { qx, qy, qz, qw } = b, tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
  return [x + qw * tx + qy * tz - qz * ty, y + qw * ty + qz * tx - qx * tz, z + qw * tz + qx * ty - qy * tx];
};

test('the hero standing at one end of a cart’s deck presses it down on its springs, lowest at that end', async () => {
  const { ses, run } = await at(F.x, F.y, F.z);
  expect(ses.cart({ x: F.x, y: F.y + PLAYER.groundBias, z: F.z, yaw: 0 })).toBe(true);
  const deck = ses.carted[0];
  await run(240);
  // (the deck's two ends along its length, and which is nearer the place the hero will stand)
  const [ax, , az] = turned(deck, 0, 0, 1), along = Math.hypot(ax, az) > 0.5 ? [0, 0, 1] : [1, 0, 0];
  const ends = () => [1, -1].map((s) => { const p = turned(deck, along[0] * 0.7 * s, 0, along[2] * 0.7 * s); return { x: deck.x + p[0], y: deck.y + p[1], z: deck.z + p[2] }; });
  const [e0, e1] = ends(), at0 = { x: deck.x + (e0.x - deck.x) * 0.6, z: deck.z + (e0.z - deck.z) * 0.6 };
  const h: Hero = { x: at0.x, y: deck.y + 0.5, z: at0.z, vx: 0, vy: 0, vz: 0, yaw: 0 };
  await run(180, () => hop(ses, h));
  const [f0, f1] = ends();
  console.log(`the hero on the deck (${(h.y - PLAYER.groundBias - deck.y).toFixed(3)} m over its middle): their end ${((f0.y - e0.y) * 100).toFixed(1)} cm, the other ${((f1.y - e1.y) * 100).toFixed(1)} cm`);
  expect(h.y - PLAYER.groundBias - deck.y).toBeLessThan(0.3);
  expect(f0.y - e0.y).toBeLessThan(-0.01);
  expect(f0.y - e0.y).toBeLessThan(f1.y - e1.y - 0.005);
  ses.dispose();
}, 60000);

test('the hero standing on a crate on level land does not move it, and it sleeps again once they step off', async () => {
  const { ses, run } = await at(F.x, F.y, F.z);
  const b = crate(F.x + 3, F.z, E(F.x + 3, F.z) + 0.5);
  await run(240);
  expect(b.state).toBe('loose');
  const x0 = b.x, y0 = b.y, z0 = b.z, h: Hero = { x: b.x + 0.25, y: b.y + 0.5, z: b.z + 0.2, vx: 0, vy: 0, vz: 0, yaw: 0 };
  await run(300, () => hop(ses, h));
  const moved = Math.hypot(b.x - x0, b.y - y0, b.z - z0);
  h.x = F.x - 3; h.z = F.z;
  await run(180, () => hop(ses, h));
  console.log(`stood on for 5 s: it moved ${(moved * 1000).toFixed(1)} mm; 3 s after: ${b.state}`);
  expect(moved).toBeLessThan(0.02);
  expect(b.state).toBe('loose');
  ses.dispose();
}, 60000);

test('a hero landing on a floating crate from 2 m up dunks it deeper than standing on it does', async () => {
  const { ses, run } = await at(LX, WATER, LZ);
  const b = crate(LX, LZ, WATER + 1);
  await run(480);
  const h: Hero = { x: b.x, y: b.y + 2.5, z: b.z, vx: 0, vy: 0, vz: 0, yaw: 0 };
  let low = Infinity, landed = false;
  await run(240, () => { hop(ses, h); if (h.vy === 0) landed = true; if (landed) low = Math.min(low, b.y); });
  const stood = b.y;
  console.log(`landing from 2 m: the crate dunked to ${(low - WATER).toFixed(3)} m from the water line; standing, it rests at ${(stood - WATER).toFixed(3)} m`);
  expect(landed).toBe(true);
  expect(Math.hypot(h.x - b.x, h.z - b.z)).toBeLessThan(0.5);
  expect(low).toBeLessThan(stood - 0.08);
  ses.dispose();
}, 60000);
