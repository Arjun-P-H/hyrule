/**
 * The edges of the loose objects' slices (docs/PHYSICS.md): what each left open, closed: through a real session at the spawn camp.
 */
import { beforeAll, expect, test } from 'bun:test';
import { elevation, slope, waterLevel } from '../src/lib/terrainMath';
import { DEFAULT_SEED as SEED, PLAYER } from '../src/lib/constants';
import { spawnCamp } from '../src/lib/combat/foes';
import { PROP_TIER } from '../src/lib/rocks/tiers';
import { ROCK_MSG, freeRocks, resetRocks, rockBodiesNear, type RockBody } from '../src/lib/rocks/field';
import { PHYS, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';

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

function view(s: Scene, b: RockBody): [number, number, number, number, number, number] {
  const ex = b.x + s.ux * 6, ez = b.z + s.uz * 6, ey = E(ex, ez) + 1.6, d = Math.hypot(b.x - ex, b.y - ey, b.z - ez);
  return [ex, ey, ez, (b.x - ex) / d, (b.y - ey) / d, (b.z - ez) / d];
}
const props = () => freeRocks().filter((r) => r.tier === PROP_TIER);
const at = (x: number, z: number, yaw: number) => ({ x, y: E(x, z) + PLAYER.groundBias, z, yaw });
const ahead = (h: { x: number; z: number; yaw: number }, d = 1.6) => [h.x + Math.sin(h.yaw) * d, 0, h.z + Math.cos(h.yaw) * d];
const level = (b: RockBody, p: number[]) => Math.hypot(b.x - p[0], b.z - p[2]);
/** A hero `far` m from the fire, on the side away from the camp's objects, facing away from it: gentle land, nothing near where a crate would appear. */
function open(s: Scene, far = 12) {
  const a0 = Math.atan2(s.A.x - camp.x, s.A.z - camp.z) + Math.PI;
  for (let k = 0; k < 12; k++) {
    const yaw = a0 + (k % 2 ? -1 : 1) * Math.ceil(k / 2) * Math.PI / 6, h = at(camp.x + Math.sin(yaw) * far, camp.z + Math.cos(yaw) * far, yaw);
    const p = ahead(h), q = ahead(h, 7.6);
    if ([p, q].every((c) => slope(c[0], c[2], SEED) < 0.3 && E(c[0], c[2]) > waterLevel(c[0], c[2], SEED) + 0.5 && props().every((r) => level(r, c) > 3))) return h;
  }
  throw new Error('no open ground by the camp');
}
const on = (h: { x: number; z: number; yaw: number }, d: number) => at(h.x + Math.sin(h.yaw) * d, h.z + Math.cos(h.yaw) * d, h.yaw);
const msg = (st: number, ix: number, x: number, y: number, z: number, tier = PROP_TIER) => [ROCK_MSG.state, tier, ix, 0, st, x, y, z, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0];
const named = (ix: number) => props().find((r) => r.ix === ix);

const still = (b: RockBody) => { b.state = 'flying'; b.vx = 0; b.vy = 0; b.vz = 0; b.wx = 0; b.wy = 0; b.wz = 0; b.still = 0; };
/** b let go in the air `far` m from a along (ux, uz) (or across it). */
function beside(s: Scene, b: RockBody, a: RockBody, far: number, across = false): void {
  const ux = across ? s.uz : s.ux, uz = across ? -s.ux : s.uz;
  b.x = a.x + ux * far; b.z = a.z + uz * far; b.y = E(b.x, b.z) + 0.5 * b.size + 0.05;
  still(b);
}
const restMsg = (b: RockBody, st = 2) => [ROCK_MSG.state, b.tier, b.ix, b.iz, st, b.x, b.y, b.z, b.qx, b.qy, b.qz, b.qw, 0, 0, 0, 0, 0, 0];
const inner = (s: Scene) => s.ses as unknown as { rocks: { step: (b: RockBody, dt: number) => string | null; put(b: RockBody): void }; forces: { step(dt: number, props: RockBody[], skip: (b: RockBody) => boolean): void }; light: Set<RockBody> };

test('a crate at rest harms afresh: after a rewind, and after it is conjured', async () => {
  const s = await scene(), h = open(s);
  shove(s); await rested(s);
  expect(aim(s, s.A)).toBe(true);
  await step(s.ses, 3);
  expect(s.A.struck).toBe(0xffffffff);
  await done(s); await rested(s);
  expect(s.A.struck).toBe(0);
  s.ses.conjure(h);
  const c = s.ses.conjured!;
  await step(s.ses, 5); await rested(s, c);
  expect(c.struck).toBe(0);
  s.ses.dispose();
});

test('an armed crate’s rest is said before its joint, so the other player joins them where they lie', async () => {
  const s = await scene();
  s.ses.stick(s.B);
  beside(s, s.B, s.A, 0.84);
  await step(s.ses, 5); await rested(s, s.B);
  const out = s.ses.outgoing(1e6).map((d) => [...d]);
  const joint = out.findIndex((d) => d[4] === 4), rest = out.findIndex((d) => d[4] === 2 && d[2] === s.B.ix && d[3] === s.B.iz);
  expect(joint).toBeGreaterThan(0);
  expect(rest).toBeGreaterThanOrEqual(0);
  expect(rest).toBeLessThan(joint);
  s.ses.dispose();
});

test('an armed crate does not stick to one that is moving', async () => {
  const s = await scene();
  s.ses.stick(s.B);
  beside(s, s.B, s.A, 0.84);
  // (another player says A is rolling, where it lies, all the while)
  for (let i = 0; i < 300 && (i < 5 || s.B.state !== 'loose'); i++) { if (i % 6 === 0) s.ses.receive(restMsg(s.A, 1)); await step(s.ses, 1); }
  expect(s.B.state).toBe('loose');
  await step(s.ses, 3);
  expect(s.ses.joints).toBe(0);
  s.ses.dispose();
});

test('an armed crate sticks to three at most', async () => {
  const s = await scene(), h = open(s), barrel = props().find((r) => r !== s.A && r !== s.B && r !== s.C)!;
  expect(barrel).toBeDefined();
  s.ses.conjure(h);
  const c = s.ses.conjured!, B = s.B;
  // B in the open, the four others round it
  const p = ahead(h, 6);
  B.x = p[0]; B.z = p[2]; B.y = E(B.x, B.z) + 0.45; still(B);
  // (each 2 cm into it, squared up below: the engine parts them till they touch. Left 4 to 30 mm off, as first laid,
  // whether three of them ended within STICK.gap of it turned on the order the engine took its bodies in)
  const into = (o: RockBody) => 0.5 * (o.size + B.size) - 0.02;
  beside(s, s.A, B, into(s.A)); beside(s, barrel, B, -into(barrel)); beside(s, c, B, into(c), true); beside(s, s.C, B, -into(s.C), true);
  // (each crate upright and square to (ux, uz): turned as it lay at the camp, a corner of C's can point at B and hold it out of reach)
  const t = Math.atan2(s.ux, s.uz) / 2;
  for (const b of [s.A, c, s.C, B]) { b.qx = 0; b.qy = Math.sin(t); b.qz = 0; b.qw = Math.cos(t); }
  await step(s.ses, 5);
  for (const b of [s.A, barrel, c, s.C, B]) await rested(s, b);
  B.y += 0.1; still(B);
  s.ses.stick(B);
  await step(s.ses, 5); await rested(s, B);
  expect(props().filter((r) => r !== B && apart(r, B) <= 1.25 * 0.5 * (r.size + B.size)).length).toBe(4);
  expect(s.ses.joints).toBe(3);
  s.ses.dispose();
});

test('a stuck crate that sinks here is stuck no more', async () => {
  const s = await scene();
  s.ses.stick(s.B);
  beside(s, s.B, s.A, 0.84);
  await step(s.ses, 5); await rested(s, s.B);
  expect(s.ses.joints).toBe(1);
  inner(s).rocks.step = () => 'water';
  expect(s.ses.stepRock(s.B, DT)).toBe('water');
  expect(s.ses.joints).toBe(0);
  s.ses.dispose();
});

test('a crate put elsewhere at a stroke is rewound to there, not back across the gap', async () => {
  const s = await scene(), A = s.A, h = open(s), p = ahead(h, 3);
  shove(s); await rested(s);
  A.x = p[0]; A.z = p[2]; A.y = E(A.x, A.z) + 0.45; A.state = 'rolling'; A.still = 0;
  inner(s).rocks.put(A);
  await step(s.ses, 2);
  A.state = 'rolling'; A.vx = Math.sin(h.yaw) * 4; A.vz = Math.cos(h.yaw) * 4; A.vy = 0; A.still = 0;
  await step(s.ses, 5); await rested(s);
  expect(level(A, p)).toBeGreaterThan(0.5);
  expect(aim(s, A)).toBe(true);
  await done(s);
  expect(level(A, p)).toBeLessThan(0.5);
  s.ses.dispose();
});

test('the float gives no force to a crate that is no longer this game’s to move', async () => {
  const s = await scene();
  expect(s.ses.floatAt(...view(s, s.A))).toBe(true);
  await step(s.ses, 30);
  inner(s).forces.step(DT, [s.A], () => true);
  expect(s.ses.floating).toBe(false);
  s.ses.dispose();
});

test('another player’s crate sliding on the land keeps its weight here; one in the air has none', async () => {
  const s = await scene(), A = s.A, y = A.y;
  const say = (up: number) => s.ses.receive([ROCK_MSG.state, A.tier, A.ix, A.iz, 1, A.x, y + up, A.z, A.qx, A.qy, A.qz, A.qw, 0, 0, 0, 0, 0, 0]);
  say(0); await step(s.ses, 6); say(0);
  expect(inner(s).light.has(A)).toBe(false);
  say(1); await step(s.ses, 6); say(1);
  expect(inner(s).light.has(A)).toBe(true);
  s.ses.dispose();
});

test('conjured away while it rewinds, what was stuck to it stops there', async () => {
  const s = await scene(), h = open(s), A = s.A;
  s.ses.conjure(h);
  const c = s.ses.conjured!;
  await step(s.ses, 5); await rested(s, c);
  s.ses.stick(A);
  beside(s, A, c, 0.84);
  await step(s.ses, 5); await rested(s, A);
  expect(s.ses.joints).toBe(1);
  c.state = 'rolling'; c.vx = Math.sin(h.yaw) * 9; c.vz = Math.cos(h.yaw) * 9; c.vy = 0; c.still = 0;
  await step(s.ses, 5); await rested(s, c);
  expect(aim(s, c)).toBe(true);
  // (the way back starts from rest, as the roll ended: A going with it within 16 steps; the steps it lay settling at
  // the end of its record come first, 0 to 5 of them as the world's other bodies have it)
  for (let i = 0; i < 16 && Math.hypot(A.vx, A.vz) <= 0.3; i++) await step(s.ses, 1);
  expect(Math.hypot(A.vx, A.vz)).toBeGreaterThan(0.3);
  const was = place(A);
  expect(s.ses.conjure(on(h, -8))).toBe(true);
  await step(s.ses, 60);
  expect(from(A, was)).toBeLessThan(0.03);
  s.ses.dispose();
});

test('for 1 s after it is conjured, another player’s word of it is not heard', async () => {
  const s = await scene(), h = open(s);
  s.ses.conjure(h);
  const c = s.ses.conjured!, p = ahead(h), q = ahead(h, 6);
  await step(s.ses, 2);
  s.ses.receive(msg(1, c.ix, q[0], E(q[0], q[2]) + 0.4, q[2]));
  expect(level(c, p)).toBeLessThan(0.4);
  // (still unheard after the old 0.3 s)
  await step(s.ses, 30);
  s.ses.receive(msg(1, c.ix, q[0], E(q[0], q[2]) + 0.4, q[2]));
  expect(level(c, p)).toBeLessThan(0.4);
  await step(s.ses, 45);
  s.ses.receive(msg(1, c.ix, q[0], E(q[0], q[2]) + 0.4, q[2]));
  expect(level(c, q)).toBeLessThan(0.01);
  s.ses.dispose();
});
