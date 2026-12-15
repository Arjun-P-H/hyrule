/**
 * The camps' pots (docs/PHYSICS.md, "Camp pots"): an iron pot hung over each camp's fire from a tripod, its chain on
 * the engine's cone joint at the tripod's top (kept clear of the legs) and the pot on a point joint at the chain's end.
 * Walked into, it swings; a blade through the chain drops it into the fire.
 */
import { beforeAll, expect, test } from 'bun:test';
import { CHUNK_SIZE, DEFAULT_SEED as SEED, PLAYER } from '../src/lib/constants';
import { spawnCamp } from '../src/lib/combat/foes';
import { elevation } from '../src/lib/terrainMath';
import { createRockFrame, packRocks, piecesDrawn, resetRocks, ropeLines } from '../src/lib/rocks/field';
import { ROCK_KINDS } from '../src/lib/rocks/models';
import { PROP_TIER } from '../src/lib/rocks/tiers';
import { PHYS, loadJolt, sampleWindow, type JoltModule, type PhysicsWorld } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';
import { CAMP_POT, potOf } from '../src/lib/physics/pots';

const DT = PHYS.dt, E = (x: number, z: number) => elevation(x, z, SEED, 0);
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

const camp = spawnCamp(SEED)!, pot = potOf(camp, SEED);
/** The engine's own body count. */
const engine = (w: PhysicsWorld) => (w as unknown as { sys: { GetNumBodies(): number } }).sys.GetNumBodies();
/** The pot drawn (piecesDrawn: 11 numbers a piece, kind 2 a barrel): its middle and full height, or null. */
const drawnPot = () => {
  for (let k = 0; k + 10 < piecesDrawn.length; k += 11) if (piecesDrawn[k + 10] === 2) return { x: piecesDrawn[k], y: piecesDrawn[k + 1], z: piecesDrawn[k + 2], tall: piecesDrawn[k + 8] };
  return null;
};
/** The chain drawn (the rope line from the tripod's top), its far end, or null. */
const chain = () => {
  for (let k = 0; k + 5 < ropeLines.length; k += 6) if (Math.hypot(ropeLines[k] - pot.top[0], ropeLines[k + 1] - pot.top[1], ropeLines[k + 2] - pot.top[2]) < 1e-6) return [ropeLines[k + 3], ropeLines[k + 4], ropeLines[k + 5]];
  return null;
};
/** How far (rad) the chain hangs off plumb. */
const tilt = () => { const c = chain()!; return Math.atan2(Math.hypot(c[0] - pot.top[0], c[2] - pot.top[2]), pot.top[1] - c[1]); };

test("a camp's tripod stands over its fire: its top over the fire, its three feet on the land a third of a turn apart", () => {
  expect(pot.top[0]).toBeCloseTo(camp.x, 9);
  expect(pot.top[2]).toBeCloseTo(camp.z, 9);
  expect(pot.top[1]).toBeCloseTo(E(camp.x, camp.z) + CAMP_POT.apex, 9);
  expect(pot.feet.length).toBe(3);
  const a = pot.feet.map(([x, , z]) => Math.atan2(z - camp.z, x - camp.x));
  for (let i = 0; i < 3; i++) {
    const [x, y, z] = pot.feet[i];
    expect(Math.hypot(x - camp.x, z - camp.z)).toBeCloseTo(CAMP_POT.splay, 9);
    expect(y).toBeCloseTo(E(x, z), 9);
    const d = Math.abs(((a[(i + 1) % 3] - a[i]) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI));
    expect(d).toBeCloseTo(2 * Math.PI / 3, 9);
  }
  // (its cone keeps the chain clear of the legs: they lean out further than it may swing)
  expect(Math.atan2(CAMP_POT.splay, CAMP_POT.apex)).toBeGreaterThan(CAMP_POT.cone + 10 * Math.PI / 180);
});

const at = async (x: number, z: number) => {
  resetRocks();
  const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), x, E(x, z), z);
  const run = async (n: number, hx = x, hz = z) => { for (let i = 0; i < n; i++) { ses.frame(DT, hx, E(hx, hz), hz); await Promise.resolve(); } };
  return { ses, run };
};

test('in play it hangs still and plumb over the fire, the pot clear of the land', async () => {
  const { ses, run } = await at(camp.x, camp.z);
  await run(120);
  const a = drawnPot()!;
  expect(a).not.toBeNull();
  await run(30);
  const b = drawnPot()!, low = b.y - b.tall / 2 - E(camp.x, camp.z);
  console.log(`hung: ${Math.hypot(b.x - camp.x, b.z - camp.z).toFixed(3)} m off the fire, its bottom ${low.toFixed(2)} m over it, the chain ${(tilt() * 180 / Math.PI).toFixed(2)}° off plumb`);
  expect(Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z)).toBeLessThan(0.005);
  expect(Math.hypot(b.x - camp.x, b.z - camp.z)).toBeLessThan(0.02);
  expect(low).toBeGreaterThan(0.4);
  expect(tilt()).toBeLessThan(0.01);
  ses.dispose();
});

/** The hero walking at 2 m/s for 2 s along x, `off` m to the side of the fire, from 2 m before it; then still. */
const walk = async (off: number) => {
  const { ses, run } = await at(camp.x, camp.z);
  await run(60);
  const h = { x: camp.x - 2, y: 0, z: camp.z + off, yaw: Math.PI / 2, vx: 2, vz: 0 };
  let most = 0;
  for (let i = 0; i < 120; i++) {
    h.x += h.vx * DT; h.y = E(h.x, h.z) + PLAYER.groundBias;
    ses.frame(DT, h.x, h.y, h.z, h);
    await Promise.resolve();
    most = Math.max(most, tilt());
  }
  // (then how long until it hangs plumb, within 0.01 rad, for half a second)
  let rest = -1;
  for (let i = 0; i < 900 && (rest < 0 || i - rest < 30); i++) { await run(1, h.x, h.z); if (tilt() > 0.01) rest = -1; else if (rest < 0) rest = i; }
  const hooked = chain() !== null;
  ses.dispose();
  return { most, rest, hooked };
};

test('brushed in passing, it swings on its chain, no further than its cone, and comes to rest plumb again', async () => {
  // (the hero's body 0.35 m round passing 0.45 m from the fire: 0.12 m into the pot)
  const { most, rest, hooked } = await walk(0.45);
  console.log(`brushed: the chain swung ${(most * 180 / Math.PI).toFixed(1)}° off plumb (its cone ${(CAMP_POT.cone * 180 / Math.PI).toFixed(0)}°); plumb again ${(rest * DT).toFixed(2)} s after the hero had gone by`);
  expect(most).toBeGreaterThan(3 * Math.PI / 180);
  expect(most).toBeLessThan(CAMP_POT.cone + 5 * Math.PI / 180);
  expect(rest).toBeGreaterThanOrEqual(0);
  expect(hooked).toBe(true);
}, 30000);

test('walked straight through, it is shoved past its cone (the hero cannot be stopped), still hooked, and hangs plumb again soon after', async () => {
  const { most, rest, hooked } = await walk(0.1);
  console.log(`walked through: the chain shoved ${(most * 180 / Math.PI).toFixed(1)}° off plumb; plumb again ${(rest * DT).toFixed(2)} s after the hero had gone by`);
  expect(hooked).toBe(true);
  expect(rest).toBeGreaterThanOrEqual(0);
  expect(rest * DT).toBeLessThan(5);
}, 30000);

test('a blade through its chain drops the pot into the fire; a stroke beside it does nothing', async () => {
  const { ses, run } = await at(camp.x + 3, camp.z);
  await run(60);
  const [tx, ty, tz] = pot.top, y = ty - CAMP_POT.hook - CAMP_POT.chain / 2;
  expect(ses.cut(tx - 0.5, y, tz + 2, tx - 0.5, y, tz - 2)).toBe(false);
  await run(30);
  expect(chain()).not.toBeNull();
  expect(ses.cut(tx, y, tz + 0.6, tx, y, tz - 0.6)).toBe(true);
  await run(120);
  const p = drawnPot()!, low = p.y - p.tall / 2 - E(p.x, p.z);
  console.log(`cut: the pot lies ${Math.hypot(p.x - camp.x, p.z - camp.z).toFixed(2)} m from the fire, its bottom ${low.toFixed(2)} m over the land`);
  expect(chain()).toBeNull();
  expect(Math.hypot(p.x - camp.x, p.z - camp.z)).toBeLessThan(0.8);
  expect(low).toBeLessThan(0.15);
  ses.dispose();
});

test('once the hero is far off it leaves the world, and is hung again when they come back', async () => {
  const fx = camp.x + 1000;
  const { ses, run } = await at(fx, camp.z);
  await run(5);
  const none = engine(ses.world);
  expect(drawnPot()).toBeNull();
  await run(5, camp.x, camp.z);
  expect(drawnPot()).not.toBeNull();
  await run(5);
  expect(drawnPot()).toBeNull();
  expect(engine(ses.world)).toBe(none);
  ses.dispose();
});

test('kept as left (docs/PHYSICS.md, "Kept as left"): cut down, then left till it leaves the world, it lies where it fell when the hero comes back, its chain still cut', async () => {
  const { ses, run } = await at(camp.x + 3, camp.z);
  await run(60);
  const [tx, ty, tz] = pot.top, y = ty - CAMP_POT.hook - CAMP_POT.chain / 2;
  expect(ses.cut(tx, y, tz + 0.6, tx, y, tz - 0.6)).toBe(true);
  await run(300);
  const lay = drawnPot()!;
  await run(5, camp.x + 1000, camp.z);
  expect(drawnPot()).toBeNull();
  await run(5, camp.x + 3, camp.z);
  const back = drawnPot()!;
  expect(back).not.toBeNull();
  const off = Math.hypot(back.x - lay.x, back.y - lay.y, back.z - lay.z);
  console.log(`cut, it lay ${Math.hypot(lay.x - camp.x, lay.z - camp.z).toFixed(2)} m from the fire; back, ${(off * 1000).toFixed(3)} mm from there, hung: ${chain() !== null}`);
  expect(chain()).toBeNull();
  expect(off).toBeLessThan(0.001);
  ses.dispose();
});

test("a pot piece is in the rocks' list as a barrel stretched to its size", () => {
  resetRocks();
  ropeLines.length = 0;
  piecesDrawn.length = 0;
  piecesDrawn.push(CHUNK_SIZE + 3, 40, 2, 0, 0, 0, 1, 0.44, 0.3, 0.44, 2);
  const fr = packRocks(CHUNK_SIZE + 1, 1, createRockFrame());
  const f = new Float32Array(fr.list, 0, 16), u = new Uint32Array(fr.list, 0, 16);
  expect(fr.nList).toBe(1);
  // (a barrel of size 1 is 1 m tall and 0.8 m across)
  expect([f[0], f[1], f[2], f[3]]).toEqual([3, 40, 2, 1]);
  expect([f[8], f[9], f[10]].map((v) => +v.toFixed(4))).toEqual([0.55, 0.3, 0.55]);
  expect([u[12], u[13]]).toEqual([PROP_TIER, ROCK_KINDS.indexOf('barrel')]);
  piecesDrawn.length = 0;
});
