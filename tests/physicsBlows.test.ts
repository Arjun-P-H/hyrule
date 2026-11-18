/**
 * Blows on the hero (docs/PHYSICS.md, "Impacts"): the engine's own contacts between the hero's capsule and an object of
 * this game, as fast as the object's point that struck was coming at them (v + ω × r), not its middle's speed.
 */
import { beforeAll, expect, test } from 'bun:test';
import { elevation } from '../src/lib/terrainMath';
import { DEFAULT_SEED as SEED, PLAYER } from '../src/lib/constants';
import { spawnCamp } from '../src/lib/combat/foes';
import { PROP_TIER } from '../src/lib/rocks/tiers';
import { freeRocks, resetRocks, type RockBody } from '../src/lib/rocks/field';
import { PHYS, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';
import { DRAW, PLATE } from '../src/lib/physics/props';
import { ruinSiteAt } from '../src/lib/ruins';

// (a ruin whose platform's −u end stands 1.02 m over the land, as in physicsBridges.test.ts)
const BRIDGED: [number, number] = [16014.7, 20969.5];

const DT = PHYS.dt, E = (x: number, z: number) => elevation(x, z, SEED, 0);
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

type Hero = { x: number; y: number; z: number; yaw: number };
/** The camp's 0.8 m crate at rest in a session, and the way from the fire to it. */
async function atCrate(): Promise<{ ses: PhysicsSession; b: RockBody; dx: number; dz: number }> {
  resetRocks();
  const camp = spawnCamp(SEED)!, y = E(camp.x, camp.z);
  const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), camp.x, y, camp.z);
  for (let i = 0; i < 180; i++) {
    ses.frame(DT, camp.x, y, camp.z);
    for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') ses.stepRock(r, DT);
    await Promise.resolve();
  }
  const b = freeRocks().find((r) => r.tier === PROP_TIER && Math.abs(r.size - 0.8) < 0.01)!;
  expect(b).toBeDefined();
  const d = Math.hypot(b.x - camp.x, b.z - camp.z);
  return { ses, b, dx: (b.x - camp.x) / d, dz: (b.z - camp.z) / d };
}
/** n frames of a hero (or, with `foe`, a foe beside one far off) standing still at h; the hardest blow on them from b (m/s), and how many there were. */
function stand(ses: PhysicsSession, h: Hero, b: RockBody, n: number, foe = false): { hardest: number; count: number } {
  let hardest = 0, count = 0;
  const far = { x: h.x + 30, y: h.y, z: h.z, yaw: 0 };
  for (let i = 0; i < n; i++) {
    if (foe) ses.frame(DT, h.x, h.y, h.z, far, [h]); else ses.frame(DT, h.x, h.y, h.z, h);
    for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') ses.stepRock(r, DT);
    for (const k of ses.blows) if (k.b === b && k.on === h) { count++; hardest = Math.max(hardest, k.speed); }
  }
  return { hardest, count };
}

test('a crate hurled at the hero’s body is a blow on them, about as hard as it came', async () => {
  const { ses, b, dx, dz } = await atCrate();
  const h = { x: b.x + dx * 2.5, y: 0, z: b.z + dz * 2.5, yaw: Math.atan2(-dx, -dz) };
  h.y = E(h.x, h.z) + PLAYER.groundBias;
  b.y += 0.5; b.state = 'flying'; b.vx = 8 * dx; b.vy = 1.5; b.vz = 8 * dz; b.still = 0;
  const { hardest, count } = stand(ses, h, b, 60);
  console.log(`a crate hurled at the hero at 8 m/s: ${count} blow(s), the hardest ${hardest.toFixed(2)} m/s`);
  expect(count).toBe(1);
  expect(hardest).toBeGreaterThan(5);
  expect(hardest).toBeLessThan(10);
  ses.dispose();
});

test('a drawbridge deck lowered onto a hero on the land strikes them as fast as its swinging end comes, not its middle', async () => {
  resetRocks();
  const site = ruinSiteAt(...BRIDGED, SEED)!;
  const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), site.x, site.top, site.z);
  const idle = (h?: Hero) => { ses.frame(DT, site.x, site.top, site.z, h); for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') ses.stepRock(r, DT); };
  for (let i = 0; i < 120; i++) { idle(); await Promise.resolve(); }
  const parts = freeRocks().filter((r) => r.tier === PROP_TIER && r.ix >= DRAW.from && r.ix < PLATE.from);
  const deck = parts.find((r) => (r.iz & 1) === 0)!, lever = parts.find((r) => (r.iz & 1) === 1)!;
  // (on the land 2 m out from the platform's end, under where the deck comes down: u along the front, from the site's middle)
  const yaw = site.boxes[0].yaw, cs = Math.cos(yaw), sn = Math.sin(yaw), u = -site.boxes[0].hx - 2;
  const h = { x: site.x + cs * u, y: 0, z: site.z - sn * u, yaw: 0 };
  h.y = E(h.x, h.z) + PLAYER.groundBias;
  expect(ses.pull({ x: lever.x + 0.8, y: site.top + PLAYER.groundBias, z: lever.z, yaw: 0 })).toBe(true);
  let hardest = 0, middle = 0;
  for (let i = 0; i < 120; i++) {
    const was = Math.hypot(deck.vx, deck.vy, deck.vz);
    idle(h);
    for (const k of ses.blows) if (k.b === deck && k.speed > hardest) { hardest = k.speed; middle = was; }
  }
  console.log(`a drawbridge deck lowered onto a hero 2 m out: the hardest blow ${hardest.toFixed(2)} m/s, its middle then at ${middle.toFixed(2)} m/s`);
  expect(hardest).toBeGreaterThan(3);
  expect(hardest).toBeGreaterThan(middle * 1.3);
  ses.dispose();
});

test('a crate pushed slowly into the hero is no blow', async () => {
  const { ses, b, dx, dz } = await atCrate();
  const h = { x: b.x + dx * 1.2, y: 0, z: b.z + dz * 1.2, yaw: 0 };
  h.y = E(h.x, h.z) + PLAYER.groundBias;
  b.state = 'flying'; b.vx = 1.5 * dx; b.vy = 0; b.vz = 1.5 * dz; b.still = 0;
  const { count } = stand(ses, h, b, 60);
  expect(count).toBe(0);
  ses.dispose();
});

test('a crate hurled at a foe stops against the foe’s body, one blow on them', async () => {
  const { ses, b, dx, dz } = await atCrate();
  const f = { x: b.x + dx * 2.5, y: 0, z: b.z + dz * 2.5, yaw: Math.atan2(-dx, -dz) };
  f.y = E(f.x, f.z) + PLAYER.groundBias;
  b.y += 0.5; b.state = 'flying'; b.vx = 8 * dx; b.vy = 1.5; b.vz = 8 * dz; b.still = 0;
  const { hardest, count } = stand(ses, f, b, 60, true);
  const past = (b.x - f.x) * dx + (b.z - f.z) * dz;
  console.log(`a crate hurled at a foe at 8 m/s: ${count} blow(s), the hardest ${hardest.toFixed(2)} m/s; it rests ${past.toFixed(2)} m past the foe's middle (− short)`);
  expect(count).toBe(1);
  expect(hardest).toBeGreaterThan(5);
  expect(past).toBeLessThan(-0.4);
  ses.dispose();
});
