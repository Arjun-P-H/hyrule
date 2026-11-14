/**
 * Sticking crates together (docs/PHYSICS.md, "Sticking objects together"): through a real session at the spawn camp.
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
async function step(ses: PhysicsSession, n: number, x = camp.x, z = camp.z): Promise<void> {
  for (let i = 0; i < n; i++) {
    ses.frame(DT, x, E(x, z), z);
    for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') ses.stepRock(r, DT);
    await Promise.resolve();
  }
}
type Scene = { ses: PhysicsSession; A: RockBody; B: RockBody; ux: number; uz: number };
/** A session at the camp with its objects at rest: the two 0.8 m crates, and the level way across the line from the fire to A. */
async function scene(): Promise<Scene> {
  resetRocks();
  const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), camp.x, CY, camp.z);
  await step(ses, 180);
  const [A, B] = freeRocks().filter((r) => r.tier === PROP_TIER && Math.abs(r.size - 0.8) < 0.01);
  expect(B).toBeDefined();
  const d = Math.hypot(A.x - camp.x, A.z - camp.z);
  return { ses, A, B, ux: -(A.z - camp.z) / d, uz: (A.x - camp.x) / d };
}
/** B let go in the air `far` m from A (0.84: beside it), and 4 s for it to come to rest. */
async function put(s: Scene, far = 0.84): Promise<void> {
  const { A, B } = s;
  B.x = A.x + s.ux * far; B.z = A.z + s.uz * far; B.y = E(B.x, B.z) + 0.45;
  B.state = 'flying'; B.vx = 0; B.vy = 0; B.vz = 0; B.wx = 0; B.wy = 0; B.wz = 0; B.still = 0;
  await step(s.ses, 240);
}
const apart = (a: RockBody, b: RockBody) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const shove = (s: Scene) => { s.A.state = 'rolling'; s.A.vx = -s.ux * 3; s.A.vz = -s.uz * 3; s.A.vy = 0; s.A.still = 0; };
const name = (b: RockBody) => [b.tier, b.ix, b.iz];
const zeros = (n: number) => new Array<number>(n).fill(0);

test('an armed crate put down beside another sticks to it, and they move as one', async () => {
  const s = await scene();
  s.ses.stick(s.B);
  await put(s);
  expect(s.ses.joints).toBe(1);
  const was = apart(s.A, s.B), bx = s.B.x, bz = s.B.z;
  shove(s);
  await step(s.ses, 120);
  expect(Math.hypot(s.B.x - bx, s.B.z - bz)).toBeGreaterThan(0.1);
  expect(Math.abs(apart(s.A, s.B) - was)).toBeLessThan(0.03);
  s.ses.dispose();
});

test('not armed, nothing sticks: a shove takes A away from B', async () => {
  const s = await scene();
  await put(s);
  expect(s.ses.joints).toBe(0);
  const was = apart(s.A, s.B);
  shove(s);
  await step(s.ses, 120);
  expect(apart(s.A, s.B) - was).toBeGreaterThan(0.1);
  s.ses.dispose();
});

test('armed but alone at rest: not armed any more', async () => {
  const s = await scene();
  s.ses.stick(s.B);
  await put(s, -3);
  expect(s.ses.joints).toBe(0);
  await put(s);
  expect(s.ses.joints).toBe(0);
  s.ses.dispose();
});

test('lifting one unsticks it and leaves the other where it is', async () => {
  const s = await scene();
  s.ses.stick(s.B);
  await put(s);
  const at = [s.A.x, s.A.y, s.A.z];
  s.B.state = 'carried';
  await step(s.ses, 2);
  expect(s.ses.joints).toBe(0);
  s.B.x += 5;
  await step(s.ses, 60);
  expect(Math.hypot(s.A.x - at[0], s.A.y - at[1], s.A.z - at[2])).toBeLessThan(0.02);
  s.ses.dispose();
});

test('still stuck after 140 m away and back', async () => {
  const s = await scene();
  s.ses.stick(s.B);
  await put(s);
  await step(s.ses, 30, camp.x + 140, camp.z);
  expect(freeRocks()).not.toContain(s.A);
  await step(s.ses, 240);
  expect(s.ses.joints).toBe(1);
  expect(freeRocks()).toContain(s.A);
  expect(freeRocks()).toContain(s.B);
  const was = apart(s.A, s.B), bx = s.B.x, bz = s.B.z;
  shove(s);
  await step(s.ses, 120);
  expect(Math.hypot(s.B.x - bx, s.B.z - bz)).toBeGreaterThan(0.1);
  expect(Math.abs(apart(s.A, s.B) - was)).toBeLessThan(0.03);
  s.ses.dispose();
});

test('one sinks: the pair is forgotten', async () => {
  const s = await scene();
  s.ses.stick(s.B);
  await put(s);
  s.ses.receive([ROCK_MSG.state, ...name(s.B), 3, s.B.x, s.B.y, s.B.z, 0, 0, 0, 1, ...zeros(6)]);
  expect(s.ses.joints).toBe(0);
  await step(s.ses, 60);
  s.ses.dispose();
});

test('the message: made, broken, and malformed ones dropped', async () => {
  const s = await scene();
  await put(s);
  const stuck = [ROCK_MSG.state, ...name(s.A), 4, ...name(s.B), ...zeros(10)];
  s.ses.receive(stuck);
  await step(s.ses, 2);
  expect(s.ses.joints).toBe(1);
  const was = apart(s.A, s.B);
  shove(s);
  await step(s.ses, 120);
  expect(Math.abs(apart(s.A, s.B) - was)).toBeLessThan(0.03);
  s.ses.receive([ROCK_MSG.state, ...name(s.A), 5, ...zeros(13)]);
  expect(s.ses.joints).toBe(0);
  const bad = [
    [ROCK_MSG.state, ...name(s.A), 4, ...name(s.A), ...zeros(10)],
    [ROCK_MSG.state, ...name(s.A), 4, s.B.tier, s.B.ix + 0.5, s.B.iz, ...zeros(10)],
    [ROCK_MSG.state, ...name(s.A), 4, 1, s.B.ix, s.B.iz, ...zeros(10)],
    [ROCK_MSG.state, ...name(s.A), 4, s.B.tier, 123456, 7, ...zeros(10)],
    [ROCK_MSG.state, ...name(s.A), 4, ...name(s.B), ...zeros(9), 1],
    stuck.slice(0, 17),
    [ROCK_MSG.state, ...name(s.A), 5, 1, ...zeros(12)],
  ];
  for (const d of bad) s.ses.receive(d);
  expect(s.ses.joints).toBe(0);
  s.ses.dispose();
});

test('sticking and lifting are sent once each', async () => {
  const s = await scene();
  s.ses.stick(s.B);
  await put(s);
  const st4 = s.ses.outgoing(1e6).filter((d) => d[4] === 4).map((d) => [...d]);
  expect(st4).toHaveLength(1);
  expect([st4[0].slice(1, 4), st4[0].slice(5, 8)].map(String).sort()).toEqual([name(s.A), name(s.B)].map(String).sort());
  expect(st4[0].slice(8)).toEqual(zeros(10));
  expect(s.ses.outgoing(2e6).filter((d) => d[4] === 4)).toHaveLength(0);
  s.B.state = 'carried';
  await step(s.ses, 2);
  const st5 = s.ses.outgoing(3e6).filter((d) => d[4] === 5).map((d) => [...d]);
  expect(st5).toHaveLength(1);
  expect(st5[0].slice(1, 4)).toEqual(name(s.B));
  s.ses.dispose();
});

test('walking into a crate pushes it; stuck to another, it does not move', async () => {
  for (const stuck of [false, true]) {
    const s = await scene();
    if (stuck) s.ses.stick(s.B);
    await put(s);
    expect(s.ses.joints).toBe(stuck ? 1 : 0);
    // (into A from the fire's side, across the pair)
    const dx = s.uz, dz = -s.ux, at = [s.A.x, s.A.z];
    const h = { x: s.A.x - dx * 1.2, y: 0, z: s.A.z - dz * 1.2, vx: 0, vz: 0, yaw: Math.atan2(dx, dz) };
    for (let i = 0; i < 120; i++) {
      h.vx = dx * 4; h.vz = dz * 4; h.x += h.vx * DT; h.z += h.vz * DT;
      const floor = collideRocks(h, E(h.x, h.z), SEED, 0.35, 0.5, 1.7, HERO.walkSlope);
      h.y = Math.max(E(h.x, h.z), floor) + PLAYER.groundBias;
      s.ses.frame(DT, h.x, h.y, h.z, h);
      for (const b of freeRocks()) if (b.state === 'flying' || b.state === 'rolling') s.ses.stepRock(b, DT);
    }
    const moved = Math.hypot(s.A.x - at[0], s.A.z - at[1]);
    if (stuck) expect(moved).toBeLessThan(0.1); else expect(moved).toBeGreaterThan(1.0);
    s.ses.dispose();
  }
});

test('a message that sticks two crates 3 m apart is dropped', async () => {
  const s = await scene();
  await put(s, -3);
  s.ses.receive([ROCK_MSG.state, ...name(s.A), 4, ...name(s.B), ...zeros(10)]);
  await step(s.ses, 2);
  expect(s.ses.joints).toBe(0);
  s.ses.dispose();
});
