/**
 * The camps' balls (docs/PHYSICS.md, "Soft balls"): a leather ball by each camp's fire, opposite its standard, the
 * engine's soft body round a gas; walked into, the hero knocks it on; out of play once the hero is far off.
 */
import { beforeAll, expect, test } from 'bun:test';
import { DEFAULT_SEED as SEED, PLAYER } from '../src/lib/constants';
import { spawnCamp } from '../src/lib/combat/foes';
import { elevation, waterLevel } from '../src/lib/terrainMath';
import { clothDrawn, resetRocks } from '../src/lib/rocks/field';
import { PHYS, loadJolt, sampleWindow, type JoltModule, type PhysicsWorld } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';
import { standardOf } from '../src/lib/physics/props';
import { CAMP_BALL, ballSite } from '../src/lib/physics/balls';

const DT = PHYS.dt, E = (x: number, z: number) => elevation(x, z, SEED, 0);
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

const camp = spawnCamp(SEED)!, site = ballSite(camp, SEED)!;
/** The engine's balls alive (the banners, props and trebuchet near a camp come and go with it too). */
const live = (w: PhysicsWorld) => (w as unknown as { balls: unknown[] }).balls.filter(Boolean).length;
/** The ball drawn (a closed skin of 80 faces) and its points' middle and lowest, or null. */
const drawnBall = () => {
  const d = clothDrawn.find((c) => c.faces.length === 240);
  if (!d) return null;
  let x = 0, y = 0, z = 0, low = Infinity;
  const n = d.pts.length / 3;
  for (let i = 0; i < d.pts.length; i += 3) { x += d.pts[i]; y += d.pts[i + 1]; z += d.pts[i + 2]; low = Math.min(low, d.pts[i + 1]); }
  return { x: x / n, y: y / n, z: z / n, low };
};

test("a camp's ball lies by its fire on dry land, opposite its standard", () => {
  expect(site).not.toBeNull();
  expect(Math.hypot(site.x - camp.x, site.z - camp.z)).toBeCloseTo(CAMP_BALL.far, 6);
  expect(E(site.x, site.z)).toBeGreaterThan(waterLevel(site.x, site.z, SEED) + 0.3);
  const s = standardOf(camp, SEED);
  if (s) expect(Math.hypot(site.x - s.px, site.z - s.pz)).toBeGreaterThan(4);
});

const at = async (x: number, z: number) => {
  resetRocks();
  const y = E(x, z);
  const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), x, y, z);
  const run = async (n: number, hx = x, hz = z, h?: { x: number; y: number; z: number; yaw: number; vx: number; vz: number }) => {
    for (let i = 0; i < n; i++) { ses.frame(DT, hx, E(hx, hz), hz, h); await Promise.resolve(); }
  };
  return { ses, run };
};

test('in play it comes to rest on the land, still, by its place (its rolling resistance holds it on the camp slope)', async () => {
  const { ses, run } = await at(camp.x, camp.z);
  await run(240);
  const b = drawnBall()!;
  expect(b).not.toBeNull();
  await run(30);
  const c = drawnBall()!;
  console.log(`at rest ${Math.hypot(c.x - site.x, c.z - site.z).toFixed(3)} m from its place (${(E(site.x, site.z) - E(c.x, c.z)).toFixed(2)} m lower), lowest ${(c.low - E(c.x, c.z)).toFixed(3)} m over the land`);
  expect(Math.hypot(c.x - b.x, c.y - b.y, c.z - b.z)).toBeLessThan(0.01);
  expect(Math.abs(c.low - E(c.x, c.z))).toBeLessThan(0.1);
  expect(E(c.x, c.z)).toBeLessThanOrEqual(E(site.x, site.z) + 0.05);
  expect(Math.hypot(c.x - site.x, c.z - site.z)).toBeLessThan(0.5);
  ses.dispose();
});

test('walked into, the hero knocks it on the way they walk', async () => {
  const { ses, run } = await at(camp.x, camp.z);
  await run(180);
  const b0 = drawnBall()!, ux = (b0.x - camp.x) / Math.hypot(b0.x - camp.x, b0.z - camp.z), uz = (b0.z - camp.z) / Math.hypot(b0.x - camp.x, b0.z - camp.z);
  // (from 2 m on the fire's side, walking out through it at 4 m/s for 1.5 s)
  const h = { x: b0.x - ux * 2, y: 0, z: b0.z - uz * 2, yaw: Math.atan2(ux, uz), vx: ux * 4, vz: uz * 4 };
  for (let i = 0; i < 90; i++) {
    h.x += h.vx * DT; h.z += h.vz * DT; h.y = E(h.x, h.z) + PLAYER.groundBias;
    ses.frame(DT, h.x, h.y, h.z, h);
    await Promise.resolve();
  }
  await run(60, h.x, h.z);
  const b1 = drawnBall()!, on = (b1.x - b0.x) * ux + (b1.z - b0.z) * uz;
  console.log(`knocked ${on.toFixed(2)} m on, ${Math.abs((b1.x - b0.x) * uz - (b1.z - b0.z) * ux).toFixed(2)} m aside`);
  expect(on).toBeGreaterThan(1);
  ses.dispose();
});

test('put in play only over land the engine holds: from 45 m off it is not dropped through the land, and lies on it when the hero comes near', async () => {
  const { ses, run } = await at(site.x + 45, site.z);
  await run(180);
  const far = drawnBall();
  console.log(`the hero 45 m off: ${far ? `a ball ${(far.low - E(far.x, far.z)).toFixed(2)} m over the land` : 'no ball'}`);
  if (far) expect(far.low - E(far.x, far.z)).toBeGreaterThan(-0.1);
  await run(120, site.x + 4, site.z);
  const near = drawnBall()!;
  expect(near).not.toBeNull();
  console.log(`the hero 4 m off: its lowest point ${(near.low - E(near.x, near.z)).toFixed(2)} m over the land, ${Math.hypot(near.x - site.x, near.z - site.z).toFixed(2)} m from its place`);
  expect(Math.abs(near.low - E(near.x, near.z))).toBeLessThan(0.1);
  ses.dispose();
});

test('once the hero is far off it leaves the world and is no longer drawn', async () => {
  const fx = camp.x + 1000;
  const { ses, run } = await at(fx, camp.z);
  await run(5);
  expect(live(ses.world)).toBe(0);
  await run(5, camp.x, camp.z);
  expect(drawnBall()).not.toBeNull();
  expect(live(ses.world)).toBe(1);
  await run(5);
  expect(drawnBall()).toBeNull();
  expect(live(ses.world)).toBe(0);
  ses.dispose();
});

test('kept as left (docs/PHYSICS.md, "Kept as left"): knocked away, then left till the window leaves it, it lies where it was knocked when the hero comes back, not by its fire', async () => {
  const { ses, run } = await at(camp.x, camp.z);
  await run(180);
  const b0 = drawnBall()!, ux = (b0.x - camp.x) / Math.hypot(b0.x - camp.x, b0.z - camp.z), uz = (b0.z - camp.z) / Math.hypot(b0.x - camp.x, b0.z - camp.z);
  const h = { x: b0.x - ux * 2, y: 0, z: b0.z - uz * 2, yaw: Math.atan2(ux, uz), vx: ux * 4, vz: uz * 4 };
  for (let i = 0; i < 90; i++) {
    h.x += h.vx * DT; h.z += h.vz * DT; h.y = E(h.x, h.z) + PLAYER.groundBias;
    ses.frame(DT, h.x, h.y, h.z, h);
    await Promise.resolve();
  }
  await run(300, h.x, h.z);
  const lay = drawnBall()!;
  await run(30, camp.x + 1000, camp.z);
  expect(drawnBall()).toBeNull();
  expect(live(ses.world)).toBe(0);
  await run(30, h.x, h.z);
  const back = drawnBall()!;
  expect(back).not.toBeNull();
  console.log(`knocked ${Math.hypot(lay.x - site.x, lay.z - site.z).toFixed(2)} m from its place; back, ${(Math.hypot(back.x - lay.x, back.y - lay.y, back.z - lay.z) * 1000).toFixed(3)} mm from where it lay`);
  expect(Math.hypot(lay.x - site.x, lay.z - site.z)).toBeGreaterThan(1);
  expect(Math.hypot(back.x - lay.x, back.y - lay.y, back.z - lay.z)).toBeLessThan(0.001);
  ses.dispose();
});
