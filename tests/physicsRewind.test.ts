/**
 * Rewinding a crate (docs/PHYSICS.md, "Rewinding an object"): through a real session at the spawn camp.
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

test('a shoved crate rewound goes back to where it lay and is an ordinary crate again', async () => {
  const s = await scene(), was = place(s.A);
  shove(s); await rested(s);
  expect(from(s.A, was)).toBeGreaterThan(0.5);
  expect(aim(s, s.A)).toBe(true);
  expect(s.ses.rewinding).toBe(true);
  await done(s);
  expect(from(s.A, was)).toBeLessThan(0.05);
  for (let i = 0; i < 300 && s.A.state !== 'loose'; i++) await step(s.ses, 1);
  expect(s.A.state).toBe('loose');
  expect(from(s.A, was)).toBeLessThan(0.1);
  s.ses.dispose();
});

test('it starts moving at once: time at rest is not in the record', async () => {
  const s = await scene();
  shove(s); await rested(s);
  await step(s.ses, 300);
  const at = place(s.A);
  expect(aim(s, s.A)).toBe(true);
  // (each step after the first a pose back that moved by the record's measure, 1 mm or a turn of 1e-4: a slow rock
  // at the end of a slide is mostly turn)
  let moved = 0;
  for (let i = 0; i < 3; i++) {
    const p = place(s.A), q = [s.A.qx, s.A.qy, s.A.qz, s.A.qw];
    await step(s.ses, 1);
    if (from(s.A, p) >= 1e-3 || Math.max(...[s.A.qx, s.A.qy, s.A.qz, s.A.qw].map((v, k) => Math.abs(v - q[k]))) >= 1e-4) moved++;
  }
  expect(moved).toBeGreaterThanOrEqual(2);
  expect(from(s.A, at)).toBeGreaterThan(0);
  s.ses.dispose();
});

test('nothing to rewind: a crate that only settled, or a view that points away', async () => {
  const s = await scene();
  expect(aim(s, s.A)).toBe(false);
  expect(s.ses.rewinding).toBe(false);
  shove(s); await rested(s);
  expect(aim(s, s.A, true)).toBe(false);
  expect(s.ses.rewinding).toBe(false);
  s.ses.dispose();
});

test('a second press ends it there, and that press starts nothing', async () => {
  const s = await scene(), was = place(s.A);
  shove(s); await rested(s);
  expect(aim(s, s.A)).toBe(true);
  await step(s.ses, 10);
  expect(aim(s, s.A)).toBe(false);
  expect(s.ses.rewinding).toBe(false);
  for (let i = 0; i < 300 && s.A.state !== 'loose'; i++) await step(s.ses, 1);
  expect(s.A.state).toBe('loose');
  expect(from(s.A, was)).toBeGreaterThan(0.2);
  s.ses.dispose();
});

test('lifted while rewinding: the rewind ends', async () => {
  const s = await scene();
  shove(s); await rested(s);
  expect(aim(s, s.A)).toBe(true);
  await step(s.ses, 10);
  s.A.state = 'carried';
  await step(s.ses, 2);
  expect(s.ses.rewinding).toBe(false);
  await step(s.ses, 60);
  s.ses.dispose();
});

test('another player’s crate is not rewound', async () => {
  const s = await scene();
  shove(s); await rested(s);
  s.ses.receive([ROCK_MSG.state, s.A.tier, s.A.ix, s.A.iz, 2, s.A.x, s.A.y, s.A.z, s.A.qx, s.A.qy, s.A.qz, s.A.qw, 0, 0, 0, 0, 0, 0]);
  expect(aim(s, s.A)).toBe(false);
  s.ses.dispose();
});

test('the hero on a rewinding crate goes with it', async () => {
  const s = await scene(), C = s.C;
  shove(s, C, 5); await rested(s, C);
  const h = { x: C.x, y: C.y + 0.65 + PLAYER.groundBias, z: C.z, vx: 0, vz: 0, yaw: 0 };
  const stand = () => {
    h.vx = 0; h.vz = 0;
    const floor = collideRocks(h, h.y, SEED, 0.35, 0.5, 1.7, HERO.walkSlope);
    h.y = Math.max(E(h.x, h.z), floor) + PLAYER.groundBias;
    s.ses.frame(DT, h.x, h.y, h.z, h);
  };
  await step(s.ses, 30, stand);
  expect(h.y - C.y).toBeGreaterThan(0.5);
  const off = [h.x - C.x, h.z - C.z], at = place(C);
  expect(aim(s, C)).toBe(true);
  for (let i = 0; i < 600 && s.ses.rewinding; i++) await step(s.ses, 1, stand);
  expect(from(C, at)).toBeGreaterThan(0.3);
  expect(Math.hypot(h.x - C.x - off[0], h.z - C.z - off[1])).toBeLessThan(0.1);
  expect(h.y - C.y).toBeGreaterThan(0.5);
  s.ses.dispose();
});

test('a rewinding crate is sent to the other players as a moving rock, and once more at rest', async () => {
  const s = await scene();
  shove(s); await rested(s);
  s.ses.outgoing(1e6);
  expect(aim(s, s.A)).toBe(true);
  let now = 2e6, moving = 0, rest = 0;
  const count = () => { for (const d of s.ses.outgoing(now += 1000)) if (d[2] === s.A.ix && d[3] === s.A.iz) { if (d[4] === 1) moving++; if (d[4] === 2) rest++; } };
  for (let i = 0; i < 600 && s.ses.rewinding; i++) { await step(s.ses, 1); count(); }
  for (let i = 0; i < 300 && s.A.state !== 'loose'; i++) { await step(s.ses, 1); count(); }
  await step(s.ses, 5); count();
  expect(moving).toBeGreaterThanOrEqual(1);
  expect(rest).toBe(1);
  s.ses.dispose();
});

test('a stuck pair rewound comes back as one', async () => {
  const s = await scene(), { A, B } = s;
  s.ses.stick(B);
  B.x = A.x + s.ux * 0.84; B.z = A.z + s.uz * 0.84; B.y = E(B.x, B.z) + 0.45;
  B.state = 'flying'; B.vx = 0; B.vy = 0; B.vz = 0; B.wx = 0; B.wy = 0; B.wz = 0; B.still = 0;
  await step(s.ses, 240);
  expect(s.ses.joints).toBe(1);
  // (across the pair, so the push does not run B into A)
  const was = place(A), gap = apart(A, B);
  A.state = 'rolling'; A.vx = s.uz * 5; A.vz = -s.ux * 5; A.vy = 0; A.still = 0;
  await rested(s);
  expect(from(A, was)).toBeGreaterThan(0.2);
  expect(aim(s, A)).toBe(true);
  await done(s);
  expect(from(A, was)).toBeLessThan(0.1);
  expect(Math.abs(apart(A, B) - gap)).toBeLessThan(0.03);
  s.ses.dispose();
});

test('a stuck pair stays where the rewind left it, and the partner has no record of the rewind', async () => {
  const s = await scene(), { A, B } = s;
  s.ses.stick(B);
  B.x = A.x + s.ux * 0.84; B.z = A.z + s.uz * 0.84; B.y = E(B.x, B.z) + 0.45;
  B.state = 'flying'; B.vx = 0; B.vy = 0; B.vz = 0; B.wx = 0; B.wy = 0; B.wz = 0; B.still = 0;
  await step(s.ses, 240);
  expect(s.ses.joints).toBe(1);
  const was = place(A);
  A.state = 'rolling'; A.vx = s.uz * 5; A.vz = -s.ux * 5; A.vy = 0; A.still = 0;
  await rested(s);
  expect(aim(s, A)).toBe(true);
  await done(s);
  await step(s.ses, 90);
  expect(from(A, was)).toBeLessThan(0.1);
  // shoved again and the rewind cut short by a second press: the partner cannot play that rewind back
  A.state = 'rolling'; A.vx = s.uz * 8; A.vz = -s.ux * 8; A.vy = 0; A.still = 0;
  await rested(s);
  expect(aim(s, A)).toBe(true);
  await step(s.ses, 5);
  expect(aim(s, A)).toBe(false);
  await rested(s);
  expect(aim(s, B)).toBe(false);
  s.ses.dispose();
});
