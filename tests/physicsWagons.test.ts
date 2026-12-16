/**
 * The camps' wagons (docs/PHYSICS.md, "Wagons"): a four-wheeled wagon by each camp on the engine's wheels, with no
 * engine: hauled by its pole on foot or hitched to the hero's horse with the cart key, its front wheels turning after
 * the pull; braked while nobody hauls it.
 */
import { beforeAll, expect, test } from 'bun:test';
import { DEFAULT_SEED as SEED, PLAYER } from '../src/lib/constants';
import { campsNear, spawnCamp } from '../src/lib/combat/foes';
import { elevation, slope, waterLevel } from '../src/lib/terrainMath';
import { piecesDrawn, resetRocks, setRocksOn } from '../src/lib/rocks/field';
import { PHYS, loadJolt, sampleWindow, type JoltModule, type PhysicsWorld } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';
import { WAGON, wagonOf } from '../src/lib/physics/wagons';
import { MATTER, WOOD, groundKind } from '../src/lib/physics/ground';

const DT = PHYS.dt, E = (x: number, z: number) => elevation(x, z, SEED, 0);
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

const camp = spawnCamp(SEED)!, site = wagonOf(camp, SEED)!;
/** Its front, a unit vector, and its right (the hero's yaw: forward is (sin, cos)). */
const FX = Math.sin(site.yaw), FZ = Math.cos(site.yaw);
const engine = (w: PhysicsWorld) => (w as unknown as { sys: { GetNumBodies(): number } }).sys.GetNumBodies();
type Pose = { x: number; y: number; z: number; qx: number; qy: number; qz: number; qw: number };
/** The wagon's bed as drawn (the kind 0 piece of the bed's size), or null. */
const bed = (): Pose | null => {
  const [bx, by, bz] = WAGON.bed;
  for (let k = 0; k + 10 < piecesDrawn.length; k += 11) {
    const p = piecesDrawn;
    if (p[k + 10] === 0 && Math.abs(p[k + 7] - 2 * bx) < 1e-9 && Math.abs(p[k + 8] - 2 * by) < 1e-9 && Math.abs(p[k + 9] - 2 * bz) < 1e-9) return { x: p[k], y: p[k + 1], z: p[k + 2], qx: p[k + 3], qy: p[k + 4], qz: p[k + 5], qw: p[k + 6] };
  }
  return null;
};
/** Its wheels as drawn (kind 2 barrels of a wheel's size): their middles. */
const wheels = () => {
  const out: number[][] = [];
  for (let k = 0; k + 10 < piecesDrawn.length; k += 11) if (piecesDrawn[k + 10] === 2 && Math.abs(piecesDrawn[k + 8] - WAGON.wheel.width) < 1e-9) out.push([piecesDrawn[k], piecesDrawn[k + 1], piecesDrawn[k + 2]]);
  return out;
};
const heading = (p: Pose) => Math.atan2(2 * (p.qx * p.qz + p.qw * p.qy), 1 - 2 * (p.qx * p.qx + p.qy * p.qy));
const up = (p: Pose) => 1 - 2 * (p.qx * p.qx + p.qz * p.qz);
const wrap = (a: number) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));
const along = (p: { x: number; z: number }) => (p.x - site.x) * FX + (p.z - site.z) * FZ;

type Walker = { x: number; y: number; z: number; vx: number; vz: number; yaw: number; riding?: boolean };
/** A walker `d` m before the wagon's middle along its front, facing away from it. */
const walker = (d: number): Walker => ({ x: site.x + FX * d, y: E(site.x + FX * d, site.z + FZ * d) + PLAYER.groundBias, z: site.z + FZ * d, vx: 0, vz: 0, yaw: site.yaw });
/** A session about the wagon's place, the hero `d` m before it, run for 1 s. */
async function scene(d = WAGON.tip + 0.6) {
  resetRocks();
  const h = walker(d);
  const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), h.x, h.y, h.z);
  await walk(ses, h, 60);
  return { ses, h };
}
/** n frames of the walker going at (vx, vz) m/s. */
async function walk(ses: PhysicsSession, h: Walker, n: number, vx = 0, vz = 0): Promise<void> {
  for (let i = 0; i < n; i++) {
    h.x += vx * DT; h.z += vz * DT; h.vx = vx; h.vz = vz;
    if (vx || vz) h.yaw = Math.atan2(vx, vz);
    h.y = E(h.x, h.z) + PLAYER.groundBias;
    ses.frame(DT, h.x, h.y, h.z, h);
    await Promise.resolve();
  }
}

test("a camp's wagon stands 11 m from its fire on gentle dry land, square across the way to the fire", () => {
  const d = Math.hypot(site.x - camp.x, site.z - camp.z);
  expect(d).toBeCloseTo(WAGON.far, 9);
  expect(slope(site.x, site.z, SEED)).toBeLessThan(WAGON.slope);
  expect(E(site.x, site.z)).toBeGreaterThan(waterLevel(site.x, site.z, SEED) + 0.3);
  expect(Math.abs(FX * (camp.x - site.x) / d + FZ * (camp.z - site.z) / d)).toBeLessThan(1e-9);
});

test("where a camp's wagon stands is the seed's alone: the same with no rocks in the world, as in a view without them", () => {
  resetRocks();
  const camps = campsNear(0, 0, 6000, SEED, []).slice(0, 300), was = camps.map((c) => wagonOf(c, SEED));
  setRocksOn(false);
  try { expect(camps.map((c) => wagonOf(c, SEED))).toEqual(was); } finally { setRocksOn(true); }
});

test('in play it stands on its four wheels on the land, braked: still on the slope there', async () => {
  const { ses, h } = await scene();
  const a = bed()!;
  expect(a).not.toBeNull();
  await walk(ses, h, 180);
  const b = bed()!, ws = wheels();
  console.log(`stood 3 s on land of slope ${slope(site.x, site.z, SEED).toFixed(3)}: moved ${Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z).toFixed(4)} m, upright ${up(b).toFixed(4)}; its wheels' middles ${ws.map((p) => (p[1] - E(p[0], p[2])).toFixed(3)).join(', ')} m over the land`);
  expect(Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z)).toBeLessThan(0.03);
  // (leaning with the land, as steep there as it is)
  expect(up(b)).toBeGreaterThan(Math.cos(Math.atan(slope(site.x, site.z, SEED))) - 0.02);
  expect(ws.length).toBe(4);
  for (const p of ws) expect(Math.abs(p[1] - E(p[0], p[2]) - WAGON.wheel.r)).toBeLessThan(0.08);
  ses.dispose();
});

test('the cart key at its pole takes it in hand: walked away from, it follows; round a bend it turns after; let go, it stays', async () => {
  const { ses, h } = await scene();
  expect(ses.haul(h)).toBe(true);
  expect(ses.hauling).toBe(true);
  const from = along(bed()!);
  // (3 s on along its front at 2 m/s)
  await walk(ses, h, 180, FX * 2, FZ * 2);
  const b = bed()!, went = along(b) - from;
  console.log(`hauled 3 s at 2 m/s: ${went.toFixed(2)} m, heading off ${wrap(heading(b) - site.yaw).toFixed(3)} rad, upright ${up(b).toFixed(3)}, the rope's pull ${ses.haulForce.toFixed(0)} N`);
  expect(went).toBeGreaterThan(4.5);
  expect(Math.abs(wrap(heading(b) - site.yaw))).toBeLessThan(0.2);
  expect(up(b)).toBeGreaterThan(0.95);
  expect(ses.hauling).toBe(true);
  // (3 s on a quarter circle of 4 m to the right at 2 m/s, then 1 s on)
  for (let i = 0; i < 180; i++) { const a = site.yaw + (Math.PI / 2) * (i / 180); await walk(ses, h, 1, Math.sin(a) * 2, Math.cos(a) * 2); }
  await walk(ses, h, 60, Math.sin(site.yaw + Math.PI / 2) * 2, Math.cos(site.yaw + Math.PI / 2) * 2);
  const c = bed()!, turned = wrap(heading(c) - site.yaw);
  console.log(`round a bend: it turned ${(turned * 180 / Math.PI).toFixed(1)}°, upright ${up(c).toFixed(3)}, still in hand ${ses.hauling}`);
  expect(Math.abs(Math.abs(turned) - Math.PI / 2)).toBeLessThan(0.6);
  expect(up(c)).toBeGreaterThan(0.9);
  expect(ses.hauling).toBe(true);
  // (let go: braked, it stops and stays as the walker goes on)
  expect(ses.haul(h)).toBe(true);
  expect(ses.hauling).toBe(false);
  await walk(ses, h, 60);
  const d = bed()!;
  await walk(ses, h, 120, Math.sin(site.yaw + Math.PI / 2) * 2, Math.cos(site.yaw + Math.PI / 2) * 2);
  const e = bed()!;
  console.log(`let go: ${Math.hypot(e.x - d.x, e.z - d.z).toFixed(3)} m in the 2 s after`);
  expect(Math.hypot(e.x - d.x, e.z - d.z)).toBeLessThan(0.1);
  ses.dispose();
}, 30000);

test('hitched from the saddle a horse\'s length off, it goes with the horse at a canter', async () => {
  const { ses, h } = await scene(WAGON.tip + 2.5);
  const rider: Walker = { ...h, riding: true };
  // (a frame on horseback first: the hauler's body is the one the session last stepped)
  await walk(ses, rider, 1);
  expect(ses.haul(rider)).toBe(true);
  // (easing from a walk into a canter of 8 m/s over 1.5 s, then 1 s at it)
  for (let i = 0; i < 150; i++) { const v = Math.min(8, 1 + 7 * i / 90); await walk(ses, rider, 1, FX * v, FZ * v); }
  const a = bed()!;
  await walk(ses, rider, 6, FX * 8, FZ * 8);
  const b = bed()!, v = Math.hypot(b.x - a.x, b.z - a.z) / (6 * DT);
  console.log(`hitched: at ${v.toFixed(2)} m/s with the horse, upright ${up(b).toFixed(3)}, the pull ${ses.haulForce.toFixed(0)} N, in hand ${ses.hauling}`);
  expect(v).toBeGreaterThan(6);
  expect(up(b)).toBeGreaterThan(0.9);
  expect(ses.hauling).toBe(true);
  ses.dispose();
}, 30000);

test('walked into from behind, it is shoved: the hero does not pass through it', async () => {
  const { ses, h } = await scene(-2.4);
  h.yaw = site.yaw;
  const a = bed()!;
  await walk(ses, h, 120, FX * 1.5, FZ * 1.5);
  const b = bed()!;
  console.log(`walked into from behind at 1.5 m/s for 2 s: it went ${(along(b) - along(a)).toFixed(2)} m`);
  expect(along(b) - along(a)).toBeGreaterThan(1);
  ses.dispose();
});

test('once the land under it is out of play it leaves the world, and stands again by its camp when the hero comes back', async () => {
  resetRocks();
  const fx = site.x + 1000, y = E(fx, site.z);
  const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), fx, y, site.z);
  const run = async (n: number, x: number, z: number) => { for (let i = 0; i < n; i++) { ses.frame(DT, x, E(x, z), z); await Promise.resolve(); } };
  await run(30, fx, site.z);
  const none = engine(ses.world);
  expect(bed()).toBeNull();
  const h = walker(6);
  await run(30, h.x, h.z);
  expect(bed()).not.toBeNull();
  // (its middle 0.69 m up a bed leaning with the land: off its place on the level by that much of the lean)
  const lean = Math.atan(slope(site.x, site.z, SEED));
  expect(Math.hypot(bed()!.x - site.x, bed()!.z - site.z)).toBeLessThan(0.69 * Math.sin(lean) + 0.05);
  await run(30, fx, site.z);
  expect(bed()).toBeNull();
  expect(engine(ses.world)).toBe(none);
  ses.dispose();
});

test('kept as left (docs/PHYSICS.md, "Kept as left"): hauled off and let go, then left till the land under it is out of play, it stands where it was left when the hero comes back', async () => {
  const { ses, h } = await scene();
  expect(ses.haul(h)).toBe(true);
  await walk(ses, h, 180, FX * 2, FZ * 2);
  expect(ses.haul(h)).toBe(true);
  await walk(ses, h, 120);
  const left = bed()!;
  h.x += 1000;
  await walk(ses, h, 30);
  expect(bed()).toBeNull();
  h.x -= 1000;
  await walk(ses, h, 30);
  const back = bed()!;
  expect(back).not.toBeNull();
  const off = Math.hypot(back.x - left.x, back.y - left.y, back.z - left.z), turned = Math.abs(wrap(heading(back) - heading(left)));
  console.log(`left ${along(left).toFixed(2)} m along from its place; back, ${(off * 1000).toFixed(3)} mm and ${turned.toExponential(1)} rad from where it was left`);
  expect(along(left)).toBeGreaterThan(4);
  expect(off).toBeLessThan(0.001);
  expect(turned).toBeLessThan(0.001);
  ses.dispose();
}, 30000);

test('hauled, it is heard rolling along the land on its wheels, wood on the ground there (docs/PHYSICS.md, "Sliding and rolling")', async () => {
  const { ses, h } = await scene();
  expect(ses.haul(h)).toBe(true);
  const heard: { roll: boolean; m: number; n: number; speed: number }[] = [];
  for (let i = 0; i < 120; i++) { await walk(ses, h, 1, FX * 2, FZ * 2); heard.push(...ses.rubs.map((r) => ({ ...r }))); }
  console.log(`hauled 2 s at 2 m/s: heard ${heard.length} ticks, ${heard.filter((r) => r.roll).length} rolling, ${[...new Set(heard.map((r) => `${MATTER[r.m]} on ${MATTER[r.n]}`))].join(', ')}, up to ${Math.max(0, ...heard.map((r) => r.speed)).toFixed(2)} m/s`);
  expect(heard.length).toBeGreaterThan(60);
  expect(heard.every((r) => r.roll && r.m === WOOD && r.n === groundKind(site.x, site.z, SEED))).toBe(true);
  ses.dispose();
}, 30000);
