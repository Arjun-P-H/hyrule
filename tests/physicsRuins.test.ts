/**
 * Ruins solid to loose objects (docs/PHYSICS.md, "Ruins"): through a real session at the ruin nearest the spawn camp.
 */
import { beforeAll, expect, test } from 'bun:test';
import { elevation } from '../src/lib/terrainMath';
import { DEFAULT_SEED as SEED, PLAYER } from '../src/lib/constants';
import { spawnCamp } from '../src/lib/combat/foes';
import { ruinSitesNear, toBoxLocal } from '../src/lib/ruins';
import { freeRocks, resetRocks, type RockBody } from '../src/lib/rocks/field';
import { PHYS, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';

const DT = PHYS.dt, E = (x: number, z: number) => elevation(x, z, SEED, 0);
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

const camp = spawnCamp(SEED)!, site = ruinSitesNear(camp.x, camp.z, 3000, SEED, 1)[0];
const cs = Math.cos(site.boxes[0].yaw), sn = Math.sin(site.boxes[0].yaw);
/** Site-local (u, v) → world, as ruins.ts places its boxes. */
const at = (u: number, v: number): [number, number] => [site.x + cs * u + sn * v, site.z - sn * u + cs * v];
async function step(ses: PhysicsSession, n: number): Promise<void> {
  for (let i = 0; i < n; i++) {
    ses.frame(DT, site.x, site.top, site.z);
    for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') ses.stepRock(r, DT);
    await Promise.resolve();
  }
}
async function rested(ses: PhysicsSession, b: RockBody): Promise<void> {
  for (let i = 0; i < 600 && (i < 5 || b.state !== 'loose'); i++) await step(ses, 1);
  expect(b.state).toBe('loose');
}
/** A session at the ruin, and a conjured crate (made beside the ruin, to be put where a test wants it). */
async function scene(): Promise<{ ses: PhysicsSession; c: RockBody }> {
  resetRocks();
  const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), site.x, site.top, site.z);
  // (the ruin's gate settles on its hinges in its first second, and the stone it woke goes 2 s after)
  await step(ses, 200);
  let c: RockBody | null = null;
  for (let k = 0; k < 16 && !c; k++) {
    const yaw = k * Math.PI / 8, x = site.x + Math.sin(yaw) * (site.radius + 4), z = site.z + Math.cos(yaw) * (site.radius + 4);
    if (ses.conjure({ x, y: E(x, z) + PLAYER.groundBias, z, yaw })) c = ses.conjured;
  }
  expect(c).not.toBeNull();
  await step(ses, 5); await rested(ses, c!);
  return { ses, c: c! };
}
const let_go = (c: RockBody, x: number, y: number, z: number, vx = 0, vz = 0) => {
  c.x = x; c.y = y; c.z = z; c.qx = 0; c.qy = 0; c.qz = 0; c.qw = 1;
  c.vx = vx; c.vy = 0; c.vz = vz; c.wx = 0; c.wy = 0; c.wz = 0; c.state = 'flying'; c.still = 0;
};
const platform = site.boxes[0], pillar = site.boxes.find((b) => b.hx === 0.6 && b.hz === 0.6 && b.hy > 2)!;

test('the ruin by the camp: a platform over the land, and a pillar on it', () => {
  expect(site.boxes.length).toBeGreaterThan(5);
  expect(pillar).toBeDefined();
  // (somewhere its top is well over the land: without a body there a crate sinks into it)
  expect(site.top - E(site.x, site.z)).toBeGreaterThan(0.3);
});

test('a crate let go over the platform rests on the stone, and the ruin’s bodies are freed after', async () => {
  const { ses, c } = await scene(), n = ses.bodies;
  let_go(c, site.x, site.top + 2, site.z);
  await step(ses, 5); await rested(ses, c);
  expect(ses.bodies).toBeGreaterThan(n);
  expect(Math.abs(c.y - (site.top + 0.4))).toBeLessThan(0.1);
  const during = ses.bodies;
  await step(ses, 200);
  expect(ses.bodies).toBeLessThanOrEqual(n);
  expect(ses.bodies).toBeLessThan(during);
  expect(Math.abs(c.y - (site.top + 0.4))).toBeLessThan(0.1);
  // (woken with the stone's body gone: the stone is back before it has sunk)
  c.state = 'rolling'; c.vx = cs * 2; c.vz = -sn * 2; c.vy = 0; c.still = 0;
  await step(ses, 5); await rested(ses, c);
  expect(Math.abs(c.y - (site.top + 0.4))).toBeLessThan(0.1);
  ses.dispose();
});

test('a crate thrown at a pillar does not pass it (thrown hard, it breaks on it)', async () => {
  const { ses, c } = await scene();
  // along the platform's width towards the pillar, from 4 m off, 0.6 m over the top
  const [pu, pv] = toBoxLocal(platform, pillar.x, pillar.z), side = pu > 0 ? -1 : 1;
  const [x, z] = at(pu + side * 4, pv), dx = (pillar.x - x) / 4, dz = (pillar.z - z) / 4;
  let_go(c, x, site.top + 0.6, z, dx * 4, dz * 4);
  await step(ses, 5); await rested(ses, c);
  expect((c.x - x) * dx + (c.z - z) * dz).toBeLessThan(4 - 0.6);
  expect(freeRocks()).toContain(c);
  // at the 11 m/s the hero throws a crate at, it breaks on the stone
  let_go(c, x, site.top + 0.6, z, dx * 11, dz * 11);
  await step(ses, 60);
  expect(freeRocks()).not.toContain(c);
  ses.dispose();
});

test('conjured by a hero standing on the platform it rests on the stone', async () => {
  const { ses, c } = await scene();
  expect(ses.conjure({ x: site.x - cs * 1.6, y: site.top, z: site.z + sn * 1.6, yaw: Math.atan2(cs, -sn) })).toBe(true);
  expect(Math.hypot(c.x - site.x, c.z - site.z)).toBeLessThan(0.05);
  expect(c.y).toBeGreaterThan(site.top + 0.4);
  await step(ses, 5); await rested(ses, c);
  expect(Math.abs(c.y - (site.top + 0.4))).toBeLessThan(0.1);
  ses.dispose();
});

test('not conjured into a pillar', async () => {
  const { ses, c } = await scene();
  const was = [c.x, c.z];
  // (a hero on the platform, 1.6 m from the pillar's middle and facing it)
  const d = Math.hypot(pillar.x - site.x, pillar.z - site.z) || 1, ux = (pillar.x - site.x) / d, uz = (pillar.z - site.z) / d;
  expect(ses.conjure({ x: pillar.x - ux * 1.6, y: site.top, z: pillar.z - uz * 1.6, yaw: Math.atan2(ux, uz) })).toBe(false);
  expect([c.x, c.z]).toEqual(was);
  ses.dispose();
});

test('no cart on a ruin: its stone is not the land the cart stands on', async () => {
  const { ses } = await scene();
  expect(ses.cart({ x: site.x - cs * 2.4, y: site.top, z: site.z + sn * 2.4, yaw: Math.atan2(cs, -sn) })).toBe(false);
  expect(ses.carted.length).toBe(0);
  ses.dispose();
});
