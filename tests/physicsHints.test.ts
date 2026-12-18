/**
 * What the keys would do by a cart (docs/PHYSICS.md, "Carts"): the session says whether the action key there sets or
 * lets off this player's cart's hand brake (canBrake) and whether the cart key takes something in hand or lets it go
 * (canHaul), as pull() and haul() would; the game's prompt names them.
 */
import { beforeAll, expect, test } from 'bun:test';
import { elevation, waterLevel } from '../src/lib/terrainMath';
import { DEFAULT_SEED as SEED, PLAYER } from '../src/lib/constants';
import { spawnCamp } from '../src/lib/combat/foes';
import { freeRocks, resetRocks, type RockBody } from '../src/lib/rocks/field';
import { trunksNear } from '../src/lib/forest/collision';
import { PHYS, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';
import { WAGON, wagonOf } from '../src/lib/physics/wagons';

const DT = PHYS.dt, E = (x: number, z: number) => elevation(x, z, SEED, 0);
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

// (level ground by the spawn camp with a clear way, as tests/physicsCart.test.ts finds it)
const camp = spawnCamp(SEED)!;
const F = (() => {
  for (let r = 20; r <= 400; r += 10) for (let k = 0; k < 24; k++) {
    const a = k * Math.PI / 12, x = camp.x + Math.sin(a) * r, z = camp.z + Math.cos(a) * r;
    let worst = 0;
    for (let i = -6; i <= 6; i += 1.5) for (let j = -6; j <= 6; j += 1.5) worst = Math.max(worst, Math.abs(E(x + i, z + j) - E(x, z)));
    if (worst < 0.07 && E(x, z) > waterLevel(x, z, SEED) + 0.5) return { x, z, y: E(x, z) };
  }
  throw new Error('no level ground within 400 m of the camp');
})();
const YAW = (() => {
  const trunks = trunksNear(F.x, F.z, SEED, [], false);
  for (let k = 0; k < 16; k++) {
    const yaw = k * Math.PI / 8, s = Math.sin(yaw), c = Math.cos(yaw);
    if (trunks.every((t) => { const u = (t.x - F.x) * s + (t.z - F.z) * c, v = (t.x - F.x) * c - (t.z - F.z) * s; return u < -4 || u > 14 || Math.abs(v) > 2.5; })) return yaw;
  }
  throw new Error('no clear way on the level ground');
})();
const SX = Math.sin(YAW), CZ = Math.cos(YAW);
type Walker = { x: number; y: number; z: number; vx: number; vz: number; yaw: number };
const hero = (d = 0) => ({ x: F.x + SX * d, y: E(F.x + SX * d, F.z + CZ * d) + PLAYER.groundBias, z: F.z + CZ * d, yaw: YAW });
const walker = (d: number): Walker => ({ ...hero(d), vx: 0, vz: 0, yaw: YAW + Math.PI });

/** n frames with the walker h standing (its body made), each rock moving stepped as the game does. */
async function stand(ses: PhysicsSession, h: Walker | undefined, n: number): Promise<void> {
  for (let i = 0; i < n; i++) {
    ses.frame(DT, h?.x ?? F.x, h?.y ?? F.y, h?.z ?? F.z, h);
    for (const b of freeRocks()) if (b.state === 'flying' || b.state === 'rolling') ses.stepRock(b, DT);
    await Promise.resolve();
  }
}
const moving = (bs: readonly RockBody[]) => bs.some((b) => b.state === 'flying' || b.state === 'rolling');

/** A session with this player's cart at rest before a hero at F. */
async function carted() {
  resetRocks();
  const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), F.x, F.y, F.z);
  await stand(ses, undefined, 60);
  expect(ses.cart(hero())).toBe(true);
  for (let i = 0; i < 1200 && (i < 5 || moving(ses.carted)); i++) await stand(ses, undefined, 1);
  return { ses, board: ses.carted[5] };
}

test('by a cart\'s board: the action key would set or let off its brake, the cart key take it; not 2.5 m off; hauling, let go', async () => {
  const { ses } = await carted();
  const near = walker(0.9), off = walker(-1.6);
  await stand(ses, near, 10);
  const was = ses.braked;
  expect(ses.canBrake(near)).toBe(true);
  expect(ses.canHaul(near)).toBe(true);
  // (as the keys find it: the brake set or let off, and back)
  expect(ses.pull(near)).toBe(true);
  expect(ses.braked).toBe(!was);
  expect(ses.canBrake(near)).toBe(true);
  expect(ses.pull(near)).toBe(true);
  expect(ses.braked).toBe(was);
  // (2.5 m behind the board: neither)
  await stand(ses, off, 10);
  expect(Math.hypot(off.x - ses.carted[5].x, off.z - ses.carted[5].z)).toBeGreaterThan(2.4);
  expect(ses.canBrake(off)).toBe(false);
  expect(ses.canHaul(off)).toBe(false);
  expect(ses.haul(off)).toBe(false);
  // (taken in hand: the cart key lets go)
  await stand(ses, near, 10);
  expect(ses.haul(near)).toBe(true);
  expect(ses.hauling).toBe(true);
  expect(ses.canHaul(near)).toBe(true);
  expect(ses.haul(near)).toBe(true);
  expect(ses.hauling).toBe(false);
  ses.dispose();
}, 60000);

test('by a camp wagon\'s pole the cart key would take it; with no body of theirs there yet, nothing', async () => {
  resetRocks();
  const site = wagonOf(camp, SEED);
  if (!site) throw new Error('no wagon at the spawn camp');
  // (where tests/physicsWagons.test.ts stands its walker: 0.6 m beyond the pole's tip)
  const d = WAGON.tip + 0.6, x = site.x + Math.sin(site.yaw) * d, z = site.z + Math.cos(site.yaw) * d;
  const h: Walker = { x, y: E(x, z) + PLAYER.groundBias, z, vx: 0, vz: 0, yaw: site.yaw };
  const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), h.x, h.y, h.z);
  // (the wagon in play, the walker's body not made yet)
  for (let i = 0; i < 60; i++) { ses.frame(DT, h.x, h.y, h.z); await Promise.resolve(); }
  expect(ses.canHaul(h)).toBe(false);
  await stand(ses, h, 10);
  expect(ses.canHaul(h)).toBe(true);
  expect(ses.canBrake(h)).toBe(false);
  expect(ses.haul(h)).toBe(true);
  expect(ses.hauling).toBe(true);
  ses.dispose();
}, 60000);
