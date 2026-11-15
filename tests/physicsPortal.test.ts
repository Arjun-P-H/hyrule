/**
 * Objects through portals (docs/PHYSICS.md, "Objects through portals"): through a real session at the spawn camp.
 */
import { beforeAll, expect, test } from 'bun:test';
import { elevation, slope, waterLevel } from '../src/lib/terrainMath';
import { DEFAULT_SEED as SEED, PLAYER } from '../src/lib/constants';
import { spawnCamp } from '../src/lib/combat/foes';
import { PROP_TIER } from '../src/lib/rocks/tiers';
import { ROCK_MSG, freeRocks, resetRocks, type RockBody } from '../src/lib/rocks/field';
import { PHYS, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';
import { portalPass, type PortalEnd, type PortalPair } from '../src/lib/physics/portalPass';

const DT = PHYS.dt, E = (x: number, z: number) => elevation(x, z, SEED, 0);
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

const camp = spawnCamp(SEED)!, CY = E(camp.x, camp.z);
async function step(ses: PhysicsSession, n: number, each?: () => void): Promise<void> {
  for (let i = 0; i < n; i++) {
    if (each) each(); else ses.frame(DT, camp.x, CY, camp.z);
    for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') ses.stepRock(r, DT);
    await Promise.resolve();
  }
}
type Scene = { ses: PhysicsSession; A: RockBody; B: RockBody; C: RockBody; ux: number; uz: number };
/** A session at the camp with its objects at rest: the two 0.8 m crates, the 1.3 m one, and the level way across the line from the fire to A. */
async function scene(): Promise<Scene> {
  resetRocks();
  const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), camp.x, CY, camp.z);
  await step(ses, 180);
  const props = freeRocks().filter((r) => r.tier === PROP_TIER);
  const [A, B] = props.filter((r) => Math.abs(r.size - 0.8) < 0.01), C = props.find((r) => r.size > 1.2)!;
  expect(B).toBeDefined(); expect(C).toBeDefined();
  const d = Math.hypot(A.x - camp.x, A.z - camp.z);
  return { ses, A, B, C, ux: -(A.z - camp.z) / d, uz: (A.x - camp.x) / d };
}
const apart = (a: RockBody, b: RockBody) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const from = (b: RockBody, p: number[]) => Math.hypot(b.x - p[0], b.y - p[1], b.z - p[2]);
const place = (b: RockBody) => [b.x, b.y, b.z];
const shove = (s: Scene, b = s.A, v = 4) => { b.state = 'rolling'; b.vx = -s.ux * v; b.vz = -s.uz * v; b.vy = 0; b.still = 0; };
async function rested(s: Scene, b = s.A): Promise<void> {
  for (let i = 0; i < 480 && (i < 5 || b.state !== 'loose'); i++) await step(s.ses, 1);
  expect(b.state).toBe('loose');
  await step(s.ses, 30);
}
/** The key, with the view from 6 m off on the (ux, uz) side, 1.6 m up, pointing at b's middle (or away from it). */
function aim(s: Scene, b: RockBody, away = false): boolean {
  const ex = b.x + s.ux * 6, ez = b.z + s.uz * 6, ey = E(ex, ez) + 1.6;
  const d = Math.hypot(b.x - ex, b.y - ey, b.z - ez), k = away ? -1 : 1;
  return s.ses.rewindAt(ex, ey, ez, k * (b.x - ex) / d, k * (b.y - ey) / d, k * (b.z - ez) / d);
}
async function done(s: Scene): Promise<void> {
  for (let i = 0; i < 600 && s.ses.rewinding; i++) await step(s.ses, 1);
  expect(s.ses.rewinding).toBe(false);
}


// ---- the rule by itself ---------------------------------------------------------------------------------------
const PA: PortalEnd = { x: 0, y: 0, z: 0, yaw: 0 }, PB: PortalEnd = { x: 20, y: 5, z: 0, yaw: Math.PI / 2 };
const pose = (x: number, y: number, z: number, vx: number, vz: number) => Float64Array.of(x, y, z, 0, 0, 0, 1, vx, 0, vz, 0, 2, 0);
const near = (got: ArrayLike<number>, want: number[]) => want.forEach((w, i) => expect(Math.abs(got[i] - w)).toBeLessThan(1e-9));

test('through the front, it comes out of the other turned with the pair', () => {
  const p = pose(0.3, 1.0, 0.1, 0, 3);
  expect(portalPass([{ a: PA, b: PB }], 0.3, -0.2, p)).toBe(true);
  near(p, [20.1, 6.0, -0.3, 0, Math.sin(Math.PI / 4), 0, Math.cos(Math.PI / 4), 3, 0, 0, 0, 2, 0]);
});

test('and back the other way through b', () => {
  const p = pose(20.1, 6, 0.2, 3, 0);
  expect(portalPass([{ a: PA, b: PB }], 19.8, 0.2, p)).toBe(true);
  near(p, [-0.2, 1, 0.1]);
  near(p.subarray(7, 10), [0, 0, 3]);
});

test('not from behind, beside, under, over, a lone portal, or without crossing', () => {
  const cases: [PortalPair, number, number, Float64Array][] = [
    [{ a: PA, b: PB }, 0.3, 0.2, pose(0.3, 1, -0.1, 0, -3)],
    [{ a: PA, b: PB }, 0.95, -0.2, pose(0.95, 1, 0.1, 0, 3)],
    [{ a: PA, b: PB }, 0.3, -0.2, pose(0.3, -0.6, 0.1, 0, 3)],
    [{ a: PA, b: PB }, 0.3, -0.2, pose(0.3, 2.4, 0.1, 0, 3)],
    [{ a: PA, b: null }, 0.3, -0.2, pose(0.3, 1, 0.1, 0, 3)],
    [{ a: PA, b: PB }, 0.3, 0.1, pose(0.3, 1, 0.4, 0, 3)],
  ];
  for (const [pair, px, pz, p] of cases) {
    const was = Array.from(p);
    expect(portalPass([pair], px, pz, p)).toBe(false);
    expect(Array.from(p)).toEqual(was);
  }
});

test('what it left through does not take it back', () => {
  const p = pose(0.3, 1.0, 0.1, 0, 3);
  portalPass([{ a: PA, b: PB }], 0.3, -0.2, p);
  const px = p[0], pz = p[2];
  p[0] += p[7] * 0.05; p[2] += p[9] * 0.05;
  expect(portalPass([{ a: PA, b: PB }], px, pz, p)).toBe(false);
});

// ---- through a session ----------------------------------------------------------------------------------------
function view(s: Scene, b: RockBody): [number, number, number, number, number, number] {
  const ex = b.x + s.ux * 6, ez = b.z + s.uz * 6, ey = E(ex, ez) + 1.6, d = Math.hypot(b.x - ex, b.y - ey, b.z - ez);
  return [ex, ey, ez, (b.x - ex) / d, (b.y - ey) / d, (b.z - ez) / d];
}
const props = () => freeRocks().filter((r) => r.tier === PROP_TIER);
const flat = (b: { x: number; z: number }, p: { x: number; z: number }) => Math.hypot(b.x - p.x, b.z - p.z);
const ahead = (p: PortalEnd, b: { x: number; z: number }) => (b.x - p.x) * Math.sin(p.yaw) + (b.z - p.z) * Math.cos(p.yaw);
/** The far portal: `far` m from the fire on open, gentle land away from the camp's objects, facing away from the fire. */
function farEnd(s: Scene, far: number): PortalEnd {
  const a0 = Math.atan2(s.A.x - camp.x, s.A.z - camp.z) + Math.PI;
  for (let k = 0; k < 12; k++) {
    const yaw = a0 + (k % 2 ? -1 : 1) * Math.ceil(k / 2) * Math.PI / 6, x = camp.x + Math.sin(yaw) * far, z = camp.z + Math.cos(yaw) * far;
    if ([0, 3, 6].every((d) => { const cx = x + Math.sin(yaw) * d, cz = z + Math.cos(yaw) * d; return slope(cx, cz, SEED) < 0.3 && E(cx, cz) > waterLevel(cx, cz, SEED) + 0.5 && props().every((r) => Math.hypot(r.x - cx, r.z - cz) > 3); })) return { x, y: E(x, z), z, yaw };
  }
  throw new Error('no open ground for the far portal');
}
/** A pair: `a` `gap` m from b along the way it will be shoved (−u), facing that way; the far end `far` m from the fire. */
function pair(s: Scene, b: RockBody, far = 14, gap = 1.2): PortalPair & { b: PortalEnd } {
  const x = b.x - s.ux * gap, z = b.z - s.uz * gap;
  return { a: { x, y: E(x, z), z, yaw: Math.atan2(-s.ux, -s.uz) }, b: farEnd(s, far) };
}
const rollMsg = (b: RockBody, x: number, z: number, vx: number, vz: number) => [ROCK_MSG.state, b.tier, b.ix, b.iz, 1, x, b.y, z, b.qx, b.qy, b.qz, b.qw, vx, 0, vz, 0, 0, 0];
/** Steps until b is within r of the far end (true), at most n frames. */
async function arrives(s: Scene, b: RockBody, p: PortalEnd, r = 3, n = 120): Promise<boolean> {
  for (let i = 0; i < n; i++) { await step(s.ses, 1); if (flat(b, p) < r) return true; }
  return false;
}

test('a shoved crate goes in one portal and out of the other, moving on', async () => {
  const s = await scene(), A = s.A, P = pair(s, A);
  s.ses.portals = [P];
  shove(s, A, 5);
  expect(await arrives(s, A, P.b)).toBe(true);
  await step(s.ses, 2);
  const v = Math.hypot(A.vx, A.vz);
  expect(v).toBeGreaterThan(2);
  expect((A.vx * Math.sin(P.b.yaw) + A.vz * Math.cos(P.b.yaw)) / v).toBeGreaterThan(Math.cos(0.35));
  await rested(s);
  expect(ahead(P.b, A)).toBeGreaterThan(0);
  expect(flat(A, P.b)).toBeLessThan(8);
  expect(flat(A, P.a)).toBeGreaterThan(8);
  s.ses.dispose();
});

test('a flying crate keeps its height over the base', async () => {
  const s = await scene(), A = s.A, P = pair(s, A, 14, 1);
  s.ses.portals = [P];
  A.y = P.a.y + 1.5; A.state = 'flying'; A.vx = -s.ux * 6; A.vz = -s.uz * 6; A.vy = 0; A.still = 0;
  let over = NaN;
  for (let i = 0; i < 60 && flat(A, P.b) > 3; i++) { over = A.y - P.a.y; await step(s.ses, 1); }
  expect(flat(A, P.b)).toBeLessThan(3);
  expect(Math.abs(A.y - P.b.y - over)).toBeLessThan(0.4);
  s.ses.dispose();
});

test('from behind, and through a lone portal, it flies on', async () => {
  const plain = await scene();
  shove(plain, plain.A, 5); await rested(plain);
  const end = place(plain.A);
  plain.ses.dispose();
  for (const turn of [true, false]) {
    const s = await scene(), P = pair(s, s.A);
    s.ses.portals = [turn ? { a: { ...P.a, yaw: P.a.yaw + Math.PI }, b: P.b } : { a: P.a, b: null }];
    shove(s, s.A, 5); await rested(s);
    expect(from(s.A, end)).toBeLessThan(1);
    s.ses.dispose();
  }
});

test('a stuck crate, another player’s, and the one rewinding do not pass', async () => {
  const s = await scene(), { A, B } = s;
  s.ses.stick(B);
  B.x = A.x + s.ux * 0.84; B.z = A.z + s.uz * 0.84; B.y = E(B.x, B.z) + 0.45;
  B.state = 'flying'; B.vx = 0; B.vy = 0; B.vz = 0; B.wx = 0; B.wy = 0; B.wz = 0; B.still = 0;
  await step(s.ses, 240);
  expect(s.ses.joints).toBe(1);
  const P = pair(s, A, 14, 0.6);
  s.ses.portals = [P];
  A.state = 'rolling'; A.vx = -s.ux * 12; A.vz = -s.uz * 12; A.vy = 0; A.still = 0;
  let nearest = Infinity, went = 0;
  const at0 = place(A);
  for (let i = 0; i < 240; i++) { await step(s.ses, 1); nearest = Math.min(nearest, flat(A, P.b), flat(B, P.b)); went = Math.max(went, from(A, at0)); }
  console.log(`the stuck pair, shoved at the portal 0.6 m off, went ${went.toFixed(2)} m`);
  expect(nearest).toBeGreaterThan(5);
  s.ses.dispose();

  const t = await scene(), Q = pair(t, t.A);
  t.ses.portals = [Q];
  let x = t.A.x, z = t.A.z;
  for (let i = 0; i < 6; i++) { x -= t.ux * 0.4; z -= t.uz * 0.4; t.ses.receive(rollMsg(t.A, x, z, -t.ux * 4, -t.uz * 4)); await step(t.ses, 1); }
  expect(flat(t.A, { x, z })).toBeLessThan(0.5);
  expect(flat(t.A, Q.b)).toBeGreaterThan(5);
  t.ses.dispose();

  const r = await scene(), was = place(r.A);
  shove(r, r.A, 5); await rested(r);
  const mx = (was[0] + r.A.x) / 2, mz = (was[2] + r.A.z) / 2;
  r.ses.portals = [{ a: { x: mx, y: E(mx, mz), z: mz, yaw: Math.atan2(r.ux, r.uz) }, b: farEnd(r, 14) }];
  expect(r.ses.rewindAt(...view(r, r.A))).toBe(true);
  for (let i = 0; i < 600 && r.ses.rewinding; i++) await step(r.ses, 1);
  expect(from(r.A, was)).toBeLessThan(0.1);
  r.ses.dispose();
});

test('its record begins anew at the far side', async () => {
  const s = await scene(), A = s.A, P = pair(s, A);
  s.ses.portals = [P];
  shove(s, A, 5);
  expect(await arrives(s, A, P.b)).toBe(true);
  await rested(s);
  s.ses.portals = [];
  expect(s.ses.rewindAt(...view(s, A))).toBe(true);
  let furthest = 0;
  for (let i = 0; i < 600 && s.ses.rewinding; i++) { await step(s.ses, 1); furthest = Math.max(furthest, flat(A, P.b)); }
  expect(furthest).toBeLessThan(9);
  expect(Math.abs(ahead(P.b, A))).toBeLessThan(1.5);
  s.ses.dispose();
});

test('a floating crate that passes hangs as high over the far base', async () => {
  const s = await scene(), A = s.A;
  let P = pair(s, A, 14, 2);
  for (let k = 1; k <= 5 && Math.abs(P.b.y - P.a.y) < 0.3; k++) P = pair(s, A, 14 + 4 * k, 2);
  if (Math.abs(P.b.y - P.a.y) < 0.3) { console.log('no far portal on land of another height: not tested'); s.ses.dispose(); return; }
  expect(s.ses.floatAt(...view(s, A))).toBe(true);
  await step(s.ses, 120);
  const over = A.y - P.a.y;
  s.ses.portals = [P];
  expect(s.ses.gust({ x: A.x + s.ux * 2, y: A.y, z: A.z + s.uz * 2, yaw: Math.atan2(-s.ux, -s.uz) })).toBe(true);
  expect(await arrives(s, A, P.b, 4, 240)).toBe(true);
  await step(s.ses, 180);
  expect(s.ses.floating).toBe(true);
  expect(Math.abs(A.y - P.b.y - over)).toBeLessThan(0.3);
  s.ses.dispose();
});

test('beyond the land the engine knows it waits at the far side, and moves on with its speed when the hero comes', async () => {
  const s = await scene(), A = s.A, P = pair(s, A, 260);
  s.ses.portals = [P];
  s.ses.outgoing(1e6);
  shove(s, A, 5);
  let now = 2e6, rests = 0;
  for (let i = 0; i < 120; i++) { await step(s.ses, 1); for (const d of s.ses.outgoing(now += 1000)) if (d[2] === A.ix && d[3] === A.iz && d[4] === 2 && Math.hypot(d[5] - P.b.x, d[7] - P.b.z) < 2) rests++; }
  expect(A.state).toBe('loose');
  expect(flat(A, P.b)).toBeLessThan(2);
  expect(Math.hypot(A.vx, A.vy, A.vz)).toBe(0);
  expect(rests).toBe(1);
  const hung = { x: A.x, z: A.z };
  let fastest = 0;
  for (let i = 0; i < 600; i++) {
    s.ses.frame(DT, P.b.x, P.b.y, P.b.z);
    for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') s.ses.stepRock(r, DT);
    await Promise.resolve();
    fastest = Math.max(fastest, A.vx * Math.sin(P.b.yaw) + A.vz * Math.cos(P.b.yaw));
    if (i > 120 && A.state === 'loose' && A.y - E(A.x, A.z) < 0.6) break;
  }
  expect(A.state).toBe('loose');
  expect(A.y - E(A.x, A.z)).toBeLessThan(0.6);
  // (out of the far portal as it went in: at speed, along the portal's facing)
  expect(fastest).toBeGreaterThan(3);
  expect(ahead(P.b, A) - ahead(P.b, hung)).toBeGreaterThan(0.5);
  s.ses.dispose();
});

test('it is sent from the far side', async () => {
  const s = await scene(), A = s.A, P = pair(s, A);
  s.ses.portals = [P];
  s.ses.outgoing(1e6);
  shove(s, A, 5);
  let now = 2e6, seen = false;
  for (let i = 0; i < 60; i++) { await step(s.ses, 1); for (const d of s.ses.outgoing(now += 1000)) if (d[2] === A.ix && d[3] === A.iz && Math.hypot(d[5] - P.b.x, d[7] - P.b.z) < 4) seen = true; }
  expect(seen).toBe(true);
  s.ses.dispose();
});

test('the frame it passes is told to the game (no harm along the gap), and it moves on the very next frame', async () => {
  const s = await scene(), A = s.A, P = pair(s, A);
  s.ses.portals = [P];
  shove(s, A, 5);
  let told = 0;
  for (let i = 0; i < 120 && flat(A, P.b) > 3; i++) {
    s.ses.frame(DT, camp.x, CY, camp.z);
    for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') { s.ses.stepRock(r, DT); if (s.ses.passed === r) told++; else expect(s.ses.passed).toBeNull(); }
    await Promise.resolve();
  }
  expect(told).toBe(1);
  const at = place(A), v = Math.hypot(A.vx, A.vz);
  await step(s.ses, 1);
  expect(s.ses.passed).toBeNull();
  expect(from(A, at)).toBeGreaterThan(0.5 * v * DT);
  s.ses.dispose();
});
