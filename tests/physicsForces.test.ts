/**
 * A gust and a float (docs/PHYSICS.md, "A gust and a float"): through a real session at the spawn camp.
 */
import { beforeAll, expect, test } from 'bun:test';
import { elevation } from '../src/lib/terrainMath';
import { DEFAULT_SEED as SEED, HERO, PLAYER } from '../src/lib/constants';
import { spawnCamp } from '../src/lib/combat/foes';
import { PROP_TIER } from '../src/lib/rocks/tiers';
import { ROCK_MSG, collideRocks, freeRocks, resetRocks, type RockBody } from '../src/lib/rocks/field';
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
const aimFloat = (s: Scene, b: RockBody) => s.ses.floatAt(...view(s, b));
/** A hero `back` m from b on the (ux, uz) side, facing it (or away). */
function hero(s: Scene, b: RockBody, back: number, away = false) {
  const x = b.x + s.ux * back, z = b.z + s.uz * back;
  return { x, y: E(x, z) + PLAYER.groundBias, z, yaw: Math.atan2(-s.ux, -s.uz) + (away ? Math.PI : 0) };
}
const level = (b: RockBody, p: number[]) => Math.hypot(b.x - p[0], b.z - p[2]);
const restMsg = (b: RockBody) => [ROCK_MSG.state, b.tier, b.ix, b.iz, 2, b.x, b.y, b.z, b.qx, b.qy, b.qz, b.qw, 0, 0, 0, 0, 0, 0];

test('a gust blows the small crate further than the big one, along the facing', async () => {
  const s = await scene(), was = place(s.A);
  expect(s.ses.gust(hero(s, s.A, 2))).toBe(true);
  await step(s.ses, 10); await rested(s);
  const a = level(s.A, was), along = (s.A.x - was[0]) * -s.ux + (s.A.z - was[2]) * -s.uz;
  expect(a).toBeGreaterThan(1);
  expect(along).toBeGreaterThan(0.9 * a);
  s.ses.dispose();
  const t = await scene(), wasC = place(t.C);
  expect(t.ses.gust(hero(t, t.C, 2))).toBe(true);
  await step(t.ses, 10); await rested(t, t.C);
  // (the camp's land falls away under C here, 0.95 m in 2.9: no flat-ground bound, only that it goes less far than A)
  expect(level(t.C, wasC)).toBeLessThan(0.75 * a);
  t.ses.dispose();
});

test('nothing behind the hero or beyond 8 m moves', async () => {
  for (const [back, away] of [[2, true], [9, false]] as const) {
    const s = await scene(), was = place(s.A);
    expect(s.ses.gust(hero(s, s.A, back, away))).toBe(true);
    await step(s.ses, 120);
    expect(from(s.A, was)).toBeLessThan(0.02);
    s.ses.dispose();
  }
});

test('a second gust within a second starts nothing; forces do not stack', async () => {
  const s = await scene(), was = place(s.A), h = hero(s, s.A, 2);
  s.ses.gust(h);
  await step(s.ses, 10); await rested(s);
  const one = level(s.A, was);
  s.ses.dispose();
  const t = await scene(), wasT = place(t.A), g = hero(t, t.A, 2);
  expect(t.ses.gust(g)).toBe(true);
  for (let i = 0; i < 20; i++) { await step(t.ses, 1); expect(t.ses.gust(g)).toBe(false); }
  await rested(t);
  expect(Math.abs(level(t.A, wasT) - one)).toBeLessThan(0.3);
  await step(t.ses, 60);
  expect(t.ses.gust(g)).toBe(true);
  t.ses.dispose();
});

test('a gust moves no carried crate and no other player’s', async () => {
  const s = await scene(), h = hero(s, s.A, 2);
  s.A.state = 'carried';
  const was = place(s.A);
  s.ses.gust(h);
  await step(s.ses, 60);
  expect(from(s.A, was)).toBe(0);
  s.ses.dispose();
  const t = await scene(), wasT = place(t.A);
  t.ses.receive(restMsg(t.A));
  t.ses.gust(hero(t, t.A, 2));
  await step(t.ses, 50);
  expect(from(t.A, wasT)).toBeLessThan(0.02);
  t.ses.dispose();
});

test('a floated crate rises a metre and hangs; the big crate too', async () => {
  for (const pick of [(s: Scene) => s.A, (s: Scene) => s.C]) {
    const s = await scene(), b = pick(s), was = place(b);
    expect(aimFloat(s, b)).toBe(true);
    expect(s.ses.floating).toBe(true);
    await step(s.ses, 120);
    const up = b.y - was[1];
    expect(up).toBeGreaterThan(0.9); expect(up).toBeLessThan(1.1);
    await step(s.ses, 120);
    expect(Math.abs(b.y - was[1] - up)).toBeLessThan(0.03);
    expect(level(b, was)).toBeLessThan(0.1);
    s.ses.dispose();
  }
});

test('it falls after 8 s and is an ordinary crate again', async () => {
  const plain = await scene(), p0 = place(plain.A);
  shove(plain); await rested(plain);
  const slid = level(plain.A, p0);
  plain.ses.dispose();
  const s = await scene(), was = place(s.A);
  aimFloat(s, s.A);
  await step(s.ses, 510);
  expect(s.ses.floating).toBe(false);
  await rested(s);
  expect(Math.abs(s.A.y - was[1])).toBeLessThan(0.1);
  const at = place(s.A);
  shove(s); await rested(s);
  expect(Math.abs(level(s.A, at) - slid)).toBeLessThan(0.5);
  s.ses.dispose();
});

test('a second press drops it and starts nothing', async () => {
  const s = await scene();
  aimFloat(s, s.A);
  await step(s.ses, 120);
  const hung = s.A.y;
  expect(aimFloat(s, s.A)).toBe(true);
  expect(s.ses.floating).toBe(false);
  await step(s.ses, 10);
  expect(s.A.y).toBeLessThan(hung - 0.02);
  s.ses.dispose();
});

test('lifted, or taken by another player, the float ends with its weight back', async () => {
  const s = await scene();
  aimFloat(s, s.A);
  await step(s.ses, 60);
  s.A.state = 'carried';
  await step(s.ses, 2);
  expect(s.ses.floating).toBe(false);
  s.ses.dispose();
  const t = await scene(), was = place(t.A);
  aimFloat(t, t.A);
  await step(t.ses, 60);
  t.ses.receive([ROCK_MSG.state, t.A.tier, t.A.ix, t.A.iz, 2, was[0], was[1], was[2], t.A.qx, t.A.qy, t.A.qz, t.A.qw, 0, 0, 0, 0, 0, 0]);
  await step(t.ses, 2);
  expect(t.ses.floating).toBe(false);
  // (its own again after a second unheard of: it has its weight and lies on the land)
  await step(t.ses, 240);
  expect(Math.abs(t.A.y - was[1])).toBeLessThan(0.15);
  t.ses.dispose();
});

test('a floating crate that gets a new body still floats', async () => {
  const s = await scene(), was = place(s.A);
  aimFloat(s, s.A);
  await step(s.ses, 120);
  const hung = s.A.y;
  (s.ses as unknown as { rocks: { release(b: RockBody): void } }).rocks.release(s.A);
  await step(s.ses, 60);
  expect(s.ses.floating).toBe(true);
  expect(Math.abs(s.A.y - hung)).toBeLessThan(0.15);
  await step(s.ses, 400);
  expect(s.ses.floating).toBe(false);
  await rested(s);
  expect(Math.abs(s.A.y - was[1])).toBeLessThan(0.1);
  s.ses.dispose();
});

test('a floating crate is blown further than one on the ground', async () => {
  const s = await scene();
  aimFloat(s, s.A);
  await step(s.ses, 120);
  const hung = place(s.A);
  expect(s.ses.gust(hero(s, s.A, 2))).toBe(true);
  await step(s.ses, 300);
  expect(level(s.A, hung)).toBeGreaterThan(3);
  expect(Math.abs(s.A.y - hung[1])).toBeLessThan(0.3);
  s.ses.dispose();
});

test('the walking push moves a floating big crate', async () => {
  const s = await scene(), C = s.C;
  aimFloat(s, C);
  await step(s.ses, 120);
  const hung = place(C), d = Math.hypot(C.x - camp.x, C.z - camp.z), dx = (C.x - camp.x) / d, dz = (C.z - camp.z) / d;
  const h = { x: C.x - dx * 1.5, y: 0, z: C.z - dz * 1.5, vx: 0, vz: 0, yaw: 0 };
  await step(s.ses, 120, () => {
    h.vx = dx * 4; h.vz = dz * 4; h.x += h.vx * DT; h.z += h.vz * DT; h.yaw = Math.atan2(dx, dz);
    const floor = collideRocks(h, h.y, SEED, 0.35, 0.5, 1.7, HERO.walkSlope);
    h.y = Math.max(E(h.x, h.z), floor) + PLAYER.groundBias;
    s.ses.frame(DT, h.x, h.y, h.z, h);
  });
  expect(level(C, hung)).toBeGreaterThan(1);
  s.ses.dispose();
});

test('a floating crate is sent to the other players while it hangs', async () => {
  const s = await scene();
  aimFloat(s, s.A);
  await step(s.ses, 30);
  s.ses.outgoing(1e6);
  let now = 2e6, moving = 0;
  for (let i = 0; i < 120; i++) { await step(s.ses, 1); for (const d of s.ses.outgoing(now += 1000)) if (d[2] === s.A.ix && d[3] === s.A.iz && d[4] === 1) moving++; }
  expect(moving).toBeGreaterThanOrEqual(2);
  s.ses.dispose();
});

test('a floated journey can be rewound', async () => {
  const s = await scene();
  aimFloat(s, s.A);
  await step(s.ses, 120);
  s.ses.gust(hero(s, s.A, 2));
  await step(s.ses, 400);
  expect(s.ses.floating).toBe(false);
  await rested(s);
  expect(s.ses.rewindAt(...view(s, s.A))).toBe(true);
  s.ses.dispose();
});

test('another player’s floating crate hangs still here between its messages, and falls when they stop', async () => {
  const s = await scene(), A = s.A, y = A.y + 1;
  const msg = () => s.ses.receive([ROCK_MSG.state, A.tier, A.ix, A.iz, 1, A.x, y, A.z, A.qx, A.qy, A.qz, A.qw, 0, 0, 0, 0, 0, 0]);
  msg(); await step(s.ses, 6); msg();
  let low = Infinity;
  for (let i = 0; i < 60; i++) { if (i % 6 === 0) msg(); await step(s.ses, 1); low = Math.min(low, A.y); }
  expect(y - low).toBeLessThan(0.02);
  // (unheard of for a second it is this game's own again, with its weight)
  await step(s.ses, 90); await rested(s);
  expect(A.y).toBeLessThan(y - 0.8);
  s.ses.dispose();
});

test('a floating crate that leaves the game frees the key for another', async () => {
  const s = await scene(), was = s.B.y;
  aimFloat(s, s.A);
  await step(s.ses, 30);
  // (another player says it sank: it is out of the game for good)
  const sank = restMsg(s.A); sank[4] = 3;
  s.ses.receive(sank);
  await step(s.ses, 2);
  expect(s.ses.floating).toBe(false);
  expect(aimFloat(s, s.B)).toBe(true);
  await step(s.ses, 120);
  expect(s.B.y - was).toBeGreaterThan(0.9);
  s.ses.dispose();
});
