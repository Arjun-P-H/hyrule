/**
 * The ground (docs/PHYSICS.md, "The ground"): what the land is made of where a body touches it, as it is drawn (snow,
 * sand, mud, earth, ice), how it grips what slides on it (the engine's contact friction) and how it drags what rolls
 * on it (rolling resistance, which the engine lacks; a cart's wheels on their axles).
 */
import { beforeAll, expect, test } from 'bun:test';
import { lastIce, lastRegions, slope, surfaceAt } from '../src/lib/terrainMath';
import { BI } from '../src/lib/biomes';
import { DEFAULT_SEED as SEED, PLAYER } from '../src/lib/constants';
import { spawnCamp } from '../src/lib/combat/foes';
import { trunksNear } from '../src/lib/forest/collision';
import { PROP_TIER, ROCK_PROP_KIND } from '../src/lib/rocks/tiers';
import { ROCK_KINDS } from '../src/lib/rocks/models';
import { addFree, dropRock, freeRocks, looseBody, resetRocks, type RockBody } from '../src/lib/rocks/field';
import { PHYS, groundAt, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { EARTH, GROUND, MUD, SAND, SNOW, groundKind } from '../src/lib/physics/ground';
import { PhysicsSession } from '../src/lib/physics/session';

const DT = PHYS.dt, G = (x: number, z: number) => groundAt(x, z, SEED);
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

const camp = spawnCamp(SEED)!, out: [number, number] = [0, 0];
/** On rays out from the camp (the land's own numbers: the same every run), the first place `ok` holds. */
function along(ok: (x: number, z: number) => boolean, far: number, step = 20): [number, number] {
  for (let r = step; r <= far; r += step) for (let a = 0; a < 32; a++) {
    const x = camp.x + r * Math.cos(a * Math.PI / 16), z = camp.z + r * Math.sin(a * Math.PI / 16);
    if (ok(x, z)) return [x, z];
  }
  throw new Error(`no such place within ${far} m of the camp`);
}
const round = (ok: (x: number, z: number) => boolean, x: number, z: number, r: number, step: number) => [[1, 0], [-1, 0], [0, 1], [0, -1]].every(([dx, dz]) => { for (let d = step; d <= r; d += step) if (!ok(x + dx * d, z + dz * d)) return false; return true; });
/** Over the water by `lo` to `hi` m, and the water's level. */
const over = (x: number, z: number, lo: number, hi: number) => { const [l, w] = surfaceAt(x, z, SEED, out); return l > w + lo && l < w + hi; };
const level = (x: number, z: number) => slope(x, z, SEED) < 0.05;
const clear = (x: number, z: number, r: number) => !trunksNear(x, z, SEED, [], false).some((t) => Math.hypot(t.x - x, t.z - z) < r);
/** Level dry ground of kind k, 20 m round, no trunk within 25 m. */
const field = (k: number, far: number): [number, number] => along((x, z) => groundKind(x, z, SEED) === k && level(x, z) && round((a, b) => groundKind(a, b, SEED) === k && level(a, b) && over(a, b, 0.3, 1e9), x, z, 20, 4) && clear(x, z, 25), far);

/** A session at (x, z), its land the engine's ground (as the game's window worker samples it). What it says went into the water leaves play. */
async function at(x: number, z: number): Promise<{ ses: PhysicsSession; run(n: number): Promise<void> }> {
  resetRocks();
  const y = G(x, z);
  const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(G, x0, z0, n, s, oy), x, y, z);
  const run = async (n: number) => {
    for (let i = 0; i < n; i++) {
      ses.frame(DT, x, y, z);
      for (const r of freeRocks()) if ((r.state === 'flying' || r.state === 'rolling') && ses.stepRock(r, DT) === 'water') dropRock(r);
      await Promise.resolve();
    }
  };
  await run(30);
  expect(ses.world.windowHolds(x, z)).toBe(true);
  return { ses, run };
}
let n = 0;
/** A thing let fall from `up` m over the ground at (x, z), moving `vx` m/s. */
function fall(tier: number, kind: number, size: number, x: number, z: number, up: number, vx = 0): RockBody {
  const b = looseBody(tier, 9000, 77000 + n++, kind, size, 0.5);
  b.x = x; b.z = z; b.y = G(x, z) + up; b.vx = vx;
  b.state = 'flying'; b.still = 0;
  addFree(b, SEED);
  return b;
}
/** The rays' first level dry earth, 20 m round, no trunk within 25 m. */
const [EX, EZ] = field(EARTH, 4000);

test('the ground is as drawn: ice on frozen water, snow on a frozen lake’s shore, sand in the desert, mud in a wetland, earth on level ground', () => {
  const [ix, iz] = along((x, z) => { const [l, w] = surfaceAt(x, z, SEED, out); return w > l + 0.5 && lastIce(); }, 12000);
  // (water freezes 80 m over the snow line: the dry, gentle land at a frozen lake's edge is snowed on)
  let sx = NaN, sz = NaN;
  for (let d = 1; d < 600 && Number.isNaN(sx); d++) for (let a = 0; a < 16; a++) {
    const x = ix + d * Math.cos(a * Math.PI / 8), z = iz + d * Math.sin(a * Math.PI / 8);
    if (over(x, z, 0, 1e9) && slope(x, z, SEED) < 0.5) { sx = x; sz = z; break; }
  }
  const [dx, dz] = along((x, z) => over(x, z, 0.3, 1e9) && lastRegions()[BI.desert] > 0.9 && slope(x, z, SEED) < 0.3, 40000, 40);
  const [mx, mz] = along((x, z) => over(x, z, 0.3, 1e9) && lastRegions()[BI.wetland] > 0.9 && slope(x, z, SEED) < 0.3, 12000);
  const kinds = [[ix, iz], [sx, sz], [dx, dz], [mx, mz], [EX, EZ]].map(([x, z]) => GROUND[groundKind(x, z, SEED)].name);
  console.log(`frozen lake, its edge, the desert, a wetland, level ground: ${kinds.join(', ')}`);
  expect(kinds).toEqual(['ice', 'snow', 'sand', 'mud', 'earth']);
});

test('a crate thrown along snow slides more than twice as far as on earth', async () => {
  const [sx, sz] = field(SNOW, 12000), slid: number[] = [];
  for (const [x, z] of [[sx - 10, sz], [EX - 10, EZ]]) {
    const { ses, run } = await at(x, z);
    const b = fall(PROP_TIER, ROCK_PROP_KIND, 0.8, x, z, 0.45, 5);
    await run(900);
    slid.push(Math.hypot(b.x - x, b.z - z));
    expect(b.state).toBe('loose');
    ses.dispose();
  }
  console.log(`thrown at 5 m/s: it slid ${slid[0].toFixed(2)} m on snow (friction ${GROUND[SNOW].friction}), ${slid[1].toFixed(2)} m on earth`);
  expect(slid[1]).toBeLessThan(3);
  expect(slid[0]).toBeGreaterThan(2 * slid[1]);
}, 60000);

test('a wheel rolled across mud or sand stops in under a third of the way it rolls on earth', async () => {
  const rolled: number[] = [];
  for (const [x, z] of [field(MUD, 12000), field(SAND, 40000), [EX, EZ]]) {
    const { ses, run } = await at(x - 10, z);
    // (a cart's wheel off its cart: a barrel 0.6 m across and 0.15 m wide, on its rim, rolling along x at 5 m/s)
    const b = looseBody(PROP_TIER, 9000, 77000 + n++, ROCK_KINDS.indexOf('barrel'), 0.75, 0.5, 1, 0.2, 1);
    b.qx = Math.SQRT1_2; b.qw = Math.SQRT1_2;
    b.x = x - 10; b.z = z; b.y = G(x - 10, z) + 0.35; b.vx = 5; b.wz = -5 / 0.3;
    b.state = 'flying'; b.still = 0;
    addFree(b, SEED);
    await run(900);
    rolled.push(Math.hypot(b.x - (x - 10), b.z - z));
    // (widened: the type checker holds b.state to the 'flying' set above)
    expect(b.state as RockBody['state']).toBe('loose');
    ses.dispose();
  }
  console.log(`rolled at 5 m/s: a wheel went ${rolled[0].toFixed(2)} m on mud (rolling resistance ${GROUND[MUD].roll}), ${rolled[1].toFixed(2)} m on sand (${GROUND[SAND].roll}), ${rolled[2].toFixed(2)} m on earth`);
  expect(rolled[2]).toBeGreaterThan(10);
  expect(rolled[0]).toBeLessThan(rolled[2] / 3);
  expect(rolled[1]).toBeLessThan(rolled[2] / 3);
}, 90000);

test('a cart shoved across sand rolls less than half as far as on earth', async () => {
  const [ax, az] = field(SAND, 40000), went: number[] = [];
  for (const [x, z] of [[ax, az], [EX, EZ]]) {
    const { ses, run } = await at(x, z);
    expect(ses.cart({ x: x - 2.4, y: G(x - 2.4, z) + PLAYER.groundBias, z, yaw: Math.PI / 2 })).toBe(true);
    const parts = ses.carted, deck = parts[0];
    await run(240);
    const x0 = deck.x;
    for (const b of parts) { b.state = 'rolling'; b.vx = 3; b.vz = 0; b.vy = 0; b.still = 0; }
    await run(600);
    went.push(deck.x - x0);
    ses.dispose();
  }
  console.log(`shoved at 3 m/s: the cart rolled ${went[0].toFixed(2)} m on sand (its axles × ${GROUND[SAND].axle}), ${went[1].toFixed(2)} m on earth`);
  expect(went[1]).toBeGreaterThan(2);
  expect(went[0]).toBeLessThan(0.5 * went[1]);
}, 60000);
