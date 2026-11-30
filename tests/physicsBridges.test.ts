/**
 * The ruins' drawbridges (docs/PHYSICS.md, "Drawbridges"): a deck standing up at the end of a ruin's platform, hinged
 * to the world at its foot, and a lever beside it; the action key at the lever lowers it onto the land, and raises it.
 */
import { beforeAll, expect, test } from 'bun:test';
import { elevation } from '../src/lib/terrainMath';
import { DEFAULT_SEED as SEED, PLAYER } from '../src/lib/constants';
import { stoneClass } from '../src/lib/combat/stones';
import { PROP_TIER } from '../src/lib/rocks/tiers';
import { collideRocks, freeRocks, resetRocks, type RockBody } from '../src/lib/rocks/field';
import { ruinSiteAt, type RuinSite } from '../src/lib/ruins';
import { PHYS, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';
import { DRAW, PLATE, Props, cellName } from '../src/lib/physics/props';

const DT = PHYS.dt, E = (x: number, z: number) => elevation(x, z, SEED, 0);
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

// (its platform's −u end stands 1.02 m over the land 2.6 m out)
const BRIDGED: [number, number] = [16014.7, 20969.5];
// (the ruin 418 m from the spawn: 0.29 m)
const UNBRIDGED: [number, number] = [18826.4, 20899.1];

const pieces = () => freeRocks().filter((b) => b.tier === PROP_TIER && b.ix >= DRAW.from && b.ix < PLATE.from);
const deckOf = () => pieces().find((b) => (b.iz & 1) === 0)!;
const leverOf = () => pieces().find((b) => (b.iz & 1) === 1)!;
const step = (ses: PhysicsSession, x: number, y: number, z: number) => {
  ses.frame(DT, x, y, z);
  for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') ses.stepRock(r, DT);
};
async function at([x, z]: [number, number], frames: number): Promise<{ ses: PhysicsSession; site: RuinSite }> {
  resetRocks();
  const site = ruinSiteAt(x, z, SEED)!;
  expect(site).not.toBeNull();
  const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), site.x, site.top, site.z);
  await run(ses, site, frames);
  return { ses, site };
}
async function run(ses: PhysicsSession, site: RuinSite, frames: number): Promise<void> {
  for (let i = 0; i < frames; i++) { step(ses, site.x, site.top, site.z); await Promise.resolve(); }
}
/** (x, z) in the site's frame: u along its front, v from its front to its back. */
const local = (s: RuinSite, x: number, z: number): [number, number] => {
  const yaw = s.boxes[0].yaw, cs = Math.cos(yaw), sn = Math.sin(yaw), dx = x - s.x, dz = z - s.z;
  return [cs * dx - sn * dz, sn * dx + cs * dz];
};
/** The world point at (0, ±half its height, 0) of b's own frame. */
const end = (b: RockBody, s: number): [number, number, number] => {
  const h = 0.5 * b.size * b.ay * s, { qx: x, qy: y, qz: z, qw: w } = b;
  return [b.x + h * 2 * (x * y - w * z), b.y + h * (1 - 2 * (x * x + z * z)), b.z + h * 2 * (y * z + w * x)];
};
const upright = (b: RockBody) => 1 - 2 * (b.qx * b.qx + b.qz * b.qz);
/** A hero standing 0.8 m from the lever on the platform. */
const byLever = (site: RuinSite) => { const l = leverOf(); return { x: l.x + 0.8, y: site.top + PLAYER.groundBias, z: l.z, yaw: 0 }; };

test('a ruin whose platform end stands over the land has a drawbridge there: a deck standing up and a lever by it', async () => {
  const { ses, site } = await at(BRIDGED, 240);
  expect(pieces().length).toBe(2);
  const d = deckOf(), l = leverOf(), hx = site.boxes[0].hx;
  const [du, dv] = local(site, d.x, d.z), [lu] = local(site, l.x, l.z);
  expect(du).toBeCloseTo(-hx + 0.1, 1);
  expect(Math.abs(dv)).toBeLessThan(0.05);
  expect(d.size * d.ay).toBeCloseTo(3, 1);
  expect(d.size * d.az).toBeCloseTo(2.4, 1);
  expect(upright(d)).toBeGreaterThan(0.999);
  expect(d.y).toBeCloseTo(site.top + 0.05 + 1.5, 1);
  expect(lu).toBeGreaterThan(-hx);
  expect(Math.hypot(l.x - d.x, l.z - d.z)).toBeLessThan(2.5);
  for (const b of [d, l]) expect(stoneClass(b)).toBe(0);
  ses.dispose();
});

test('the action key at the lever lowers the deck onto the land, a ramp the hero stands on; again, and it stands up', async () => {
  const { ses, site } = await at(BRIDGED, 120);
  const d = deckOf(), l = leverOf(), hx = site.boxes[0].hx, l0 = local(site, l.x, l.z)[0];
  expect(ses.pull(byLever(site))).toBe(true);
  await run(ses, site, 240);
  const top = end(d, 1), foot = end(d, -1);
  // (its far end out past the platform, on the land; its foot still at the platform's edge)
  expect(local(site, top[0], top[2])[0]).toBeLessThan(-hx - 2);
  expect(Math.abs(top[1] - E(top[0], top[2]))).toBeLessThan(0.3);
  expect(Math.abs(foot[1] - site.top)).toBeLessThan(0.2);
  expect(local(site, foot[0], foot[2])[0]).toBeGreaterThan(-hx - 0.3);
  // (the lever tipped the bridge's way)
  expect(local(site, end(l, 1)[0], end(l, 1)[2])[0]).toBeLessThan(l0 - 0.2);
  // (its middle is a floor the hero stands on, between the land and the platform)
  const h = { x: d.x, z: d.z, vx: 0, vz: 0 };
  const floor = collideRocks(h, d.y - 0.3, SEED, 0.35, 0.5, 1.7, 0.7);
  expect(floor).toBeGreaterThan(E(d.x, d.z) + 0.2);
  expect(Math.abs(floor - d.y)).toBeLessThan(0.3);
  // (at rest the motor lets go: it sleeps like any object lying still)
  await run(ses, site, 240);
  expect(d.state).toBe('loose');
  expect(ses.pull(byLever(site))).toBe(true);
  await run(ses, site, 300);
  expect(upright(d)).toBeGreaterThan(0.995);
  expect(local(site, d.x, d.z)[0]).toBeCloseTo(-hx + 0.1, 1);
  ses.dispose();
});

test('the action key away from any lever pulls nothing, and a ruin with its end low on the land has no drawbridge', async () => {
  const { ses, site } = await at(BRIDGED, 60);
  expect(ses.pull({ x: site.x + 30, y: site.top, z: site.z, yaw: 0 })).toBe(false);
  ses.dispose();
  const u = await at(UNBRIDGED, 60);
  expect(pieces().length).toBe(0);
  u.ses.dispose();
});

test('two games make the same deck and lever from the seed (ofCell, as another player names one)', () => {
  const ix = cellName(DRAW, Math.floor(BRIDGED[0] / 1024)), iz = Math.floor(BRIDGED[1] / 1024) * 2;
  for (const n of [0, 1]) {
    resetRocks();
    const a = new Props(SEED).ofCell(ix, iz + n)!;
    expect(a).not.toBeNull();
    const pose = [a.x, a.y, a.z, a.qy, a.qw, a.ax, a.ay, a.az];
    resetRocks();
    const b = new Props(SEED).ofCell(ix, iz + n)!;
    expect([b.x, b.y, b.z, b.qy, b.qw, b.ax, b.ay, b.az]).toEqual(pose);
  }
});
