/**
 * Breakable crates (docs/PHYSICS.md, "Breakable crates"): through a real session at the spawn camp.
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
/** What each stepRock() said, and which rock the session named as broken, since the last clear. */
const said: (string | null)[] = [], broke: RockBody[] = [];
async function step(ses: PhysicsSession, n: number, each?: () => void): Promise<void> {
  for (let i = 0; i < n; i++) {
    if (each) each(); else ses.frame(DT, camp.x, CY, camp.z);
    const free = freeRocks();
    // (backwards, as combat's stepStones)
    for (let k = free.length - 1; k >= 0; k--) {
      const r = free[k];
      if (r.state !== 'flying' && r.state !== 'rolling') continue;
      const what = ses.stepRock(r, DT);
      if (what) said.push(what);
      if (ses.broke) broke.push(ses.broke);
    }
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
  // (15 s: a barrel thrown hard can roll on downhill for 8 m and more before it lies still)
  for (let i = 0; i < 900 && (i < 5 || b.state !== 'loose'); i++) await step(s.ses, 1);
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

const clear = () => { said.length = 0; broke.length = 0; };
/** b thrown level at `v` m/s along −u from 1 m up, tipped a little down: into the land a few metres on. */
/** b thrown from 1 m up at v across and `down`·v down (a shallow throw, 1 or less, can glance off the camp's slope unbroken). */
const hurl = (s: Scene, b: RockBody, v = 16, down = 0.6) => { b.y += 1; b.state = 'flying'; b.vx = -s.ux * v; b.vz = -s.uz * v; b.vy = -v * down; b.wx = 0; b.wy = 0; b.wz = 0; b.still = 0; b.struck = 0; };
const restMsg = (b: RockBody, st = 2) => [ROCK_MSG.state, b.tier, b.ix, b.iz, st, b.x, b.y, b.z, b.qx, b.qy, b.qz, b.qw, 0, 0, 0, 0, 0, 0];

test('thrown hard into the land a crate breaks: gone, told to the game for that step, sent as gone', async () => {
  const s = await scene(), A = s.A, n = props().length;
  s.ses.outgoing(1e6); clear();
  hurl(s, A, 16, 2);
  let now = 2e6, gone = 0;
  for (let i = 0; i < 120; i++) { await step(s.ses, 1); for (const d of s.ses.outgoing(now += 1000)) if (d[2] === A.ix && d[3] === A.iz && d[4] === 3) gone++; }
  expect(freeRocks()).not.toContain(A);
  expect(props().length).toBe(n - 1);
  expect(broke).toEqual([A]);
  expect(said).toContain('ground');
  expect(s.ses.broke).toBeNull();
  expect(gone).toBe(1);
  // (a camp's crate that broke stays gone)
  await step(s.ses, 120);
  expect(props().length).toBe(n - 1);
  s.ses.dispose();
});

test('a shove, a drop from the hands, a gust and a toppled stack break nothing', async () => {
  const s = await scene(), n = props().length;
  clear();
  shove(s, s.A, 4); await rested(s, s.A);
  s.A.y += 0.5; s.A.state = 'flying'; s.A.vx = 0; s.A.vy = 0; s.A.vz = 0; s.A.still = 0;
  await step(s.ses, 5); await rested(s, s.A);
  s.ses.gust({ x: s.A.x + s.ux * 2, y: s.A.y, z: s.A.z + s.uz * 2, yaw: Math.atan2(-s.ux, -s.uz) });
  await step(s.ses, 5); await rested(s, s.A);
  // B on A, and A shoved from under it
  s.B.x = s.A.x; s.B.z = s.A.z; s.B.y = s.A.y + 0.85; s.B.state = 'flying'; s.B.vx = 0; s.B.vy = 0; s.B.vz = 0; s.B.wx = 0; s.B.wy = 0; s.B.wz = 0; s.B.still = 0;
  await step(s.ses, 5); await rested(s, s.B);
  shove(s, s.A, 6);
  await step(s.ses, 5); await rested(s, s.A); await rested(s, s.B);
  expect(broke).toEqual([]);
  expect(props().length).toBe(n);
  s.ses.dispose();
});

test('the big crate and the barrel thrown as hard do not break', async () => {
  const s = await scene(), n = props().length, barrel = props().find((r) => r !== s.A && r !== s.B && r !== s.C)!;
  clear();
  hurl(s, s.C); await step(s.ses, 5); await rested(s, s.C);
  hurl(s, barrel); await step(s.ses, 5); await rested(s, barrel);
  expect(broke).toEqual([]);
  expect(props().length).toBe(n);
  s.ses.dispose();
});

test('another player’s crate does not break here', async () => {
  const s = await scene(), A = s.A, n = props().length;
  clear();
  // (their word of it: flying down at 16 m/s, then at rest on the land the next moment)
  const fly = restMsg(A, 0); fly[6] += 1; fly[13] = -16;
  s.ses.receive(fly);
  await step(s.ses, 30);
  expect(broke).toEqual([]);
  expect(props().length).toBe(n);
  s.ses.dispose();
});

test('stuck, floating and recorded: nothing of a broken crate is left', async () => {
  // a stuck pair thrown as one
  let s = await scene();
  s.ses.stick(s.B);
  s.B.x = s.A.x + s.ux * 0.84; s.B.z = s.A.z + s.uz * 0.84; s.B.y = E(s.B.x, s.B.z) + 0.45; s.B.state = 'flying'; s.B.vx = 0; s.B.vy = 0; s.B.vz = 0; s.B.still = 0;
  await step(s.ses, 5); await rested(s, s.B);
  expect(s.ses.joints).toBe(1);
  clear();
  for (const b of [s.A, s.B]) { b.y += 3; b.state = 'flying'; b.vx = 0; b.vz = 0; b.vy = -18; b.still = 0; }
  await step(s.ses, 60);
  expect(broke.length).toBeGreaterThanOrEqual(1);
  expect(s.ses.joints).toBe(0);
  s.ses.dispose();
  // a floating one struck down
  s = await scene();
  const A = s.A;
  expect(s.ses.floatAt(...view(s, A))).toBe(true);
  await step(s.ses, 60);
  clear();
  A.vy = -20;
  await step(s.ses, 30);
  expect(broke).toEqual([A]);
  expect(s.ses.floating).toBe(false);
  expect((s.ses as unknown as { rewinds: { recs: Map<RockBody, unknown> } }).rewinds.recs.has(A)).toBe(false);
  await step(s.ses, 30);
  s.ses.dispose();
});

test('the conjured crate breaks, and is conjured again', async () => {
  const s = await scene(), h = open(s);
  s.ses.conjure(h);
  const c = s.ses.conjured!;
  await step(s.ses, 5); await rested(s, c);
  clear();
  c.y += 1; c.state = 'flying'; c.vx = Math.sin(h.yaw) * 8; c.vz = Math.cos(h.yaw) * 8; c.vy = -16; c.still = 0;
  await step(s.ses, 120);
  expect(broke).toEqual([c]);
  expect(freeRocks()).not.toContain(c);
  expect(s.ses.conjure(h)).toBe(true);
  expect(freeRocks()).toContain(s.ses.conjured!);
  await step(s.ses, 5); await rested(s, s.ses.conjured!);
  s.ses.dispose();
});

test('a rewind that ends, a crate conjured away in flight and one thrown up break nothing', async () => {
  const s = await scene(), A = s.A, h = open(s), n = props().length;
  clear();
  // thrown far and rewound: the way back is fast, and ends at a stroke
  A.y += 1; A.state = 'flying'; A.vx = -s.ux * 9; A.vz = -s.uz * 9; A.vy = 6; A.still = 0;
  await step(s.ses, 5); await rested(s, A);
  expect(aim(s, A)).toBe(true);
  await done(s);
  await rested(s, A);
  // thrown straight up
  A.state = 'flying'; A.vx = 0; A.vz = 0; A.vy = 9; A.still = 0;
  await step(s.ses, 5); await rested(s, A);
  // conjured away in flight
  s.ses.conjure(h);
  const c = s.ses.conjured!;
  await step(s.ses, 5); await rested(s, c);
  c.state = 'flying'; c.vx = Math.sin(h.yaw) * 14; c.vz = Math.cos(h.yaw) * 14; c.vy = 8; c.still = 0;
  await step(s.ses, 10);
  expect(s.ses.conjure(h)).toBe(true);
  await step(s.ses, 5); await rested(s, c);
  expect(broke).toEqual([]);
  expect(props().length).toBe(n + 1);
  s.ses.dispose();
});

test('thrown level at the hero’s throwing speed into something upright it breaks; onto the land it does not', async () => {
  // into the big crate (2197 kg: a wall to it), from 3 m, at 11 m/s (the speed measured for a thrown crate in the game)
  let s = await scene();
  const d = Math.hypot(s.C.x - s.A.x, s.C.z - s.A.z), dx = (s.C.x - s.A.x) / d, dz = (s.C.z - s.A.z) / d;
  clear();
  s.A.x = s.C.x - dx * 3; s.A.z = s.C.z - dz * 3; s.A.y = s.C.y + 0.1; s.A.state = 'flying'; s.A.vx = dx * 11; s.A.vz = dz * 11; s.A.vy = 1.5; s.A.still = 0;
  await step(s.ses, 60);
  expect(broke).toEqual([s.A]);
  s.ses.dispose();
  // onto open land, as thrown: 11 m/s, 35° up
  s = await scene();
  const h = open(s);
  clear();
  s.A.x = h.x; s.A.z = h.z; s.A.y = h.y + 1.5; s.A.state = 'flying'; s.A.vx = Math.sin(h.yaw) * 9; s.A.vz = Math.cos(h.yaw) * 9; s.A.vy = 6.3; s.A.still = 0;
  await step(s.ses, 5); await rested(s, s.A);
  expect(broke).toEqual([]);
  s.ses.dispose();
});

test('a crate the game turns back off a foe does not break of that', async () => {
  const s = await scene(), h = open(s), A = s.A;
  clear();
  A.x = h.x; A.z = h.z; A.y = h.y + 1.5; A.state = 'flying'; A.vx = Math.sin(h.yaw) * 9; A.vz = Math.cos(h.yaw) * 9; A.vy = 6.3; A.still = 0;
  await step(s.ses, 10);
  // (combat's stone on a foe: its velocity turned back at a quarter)
  A.vx *= -0.25; A.vz *= -0.25;
  await step(s.ses, 5); await rested(s, A);
  expect(broke).toEqual([]);
  s.ses.dispose();
});

test('a crate dragged by its partner’s rewind does not break when the rewind ends', async () => {
  const s = await scene(), { A, B } = s;
  s.ses.stick(B);
  B.x = A.x + s.ux * 0.84; B.z = A.z + s.uz * 0.84; B.y = E(B.x, B.z) + 0.45;
  B.state = 'flying'; B.vx = 0; B.vy = 0; B.vz = 0; B.wx = 0; B.wy = 0; B.wz = 0; B.still = 0;
  await step(s.ses, 240);
  expect(s.ses.joints).toBe(1);
  clear();
  // thrown far together, and gently down
  for (const b of [A, B]) { b.state = 'flying'; b.vx = s.uz * 9; b.vz = -s.ux * 9; b.vy = 7; b.still = 0; }
  await step(s.ses, 5); await rested(s);
  expect(broke).toEqual([]);
  expect(aim(s, A)).toBe(true);
  // (the way back ends at the throw, at its full speed, and stops there at a stroke)
  let top = 0;
  for (let i = 0; i < 900 && s.ses.rewinding; i++) { await step(s.ses, 1); top = Math.max(top, Math.hypot(B.vx, B.vy, B.vz)); }
  expect(s.ses.rewinding).toBe(false);
  expect(top).toBeGreaterThan(10.5);
  await step(s.ses, 5); await rested(s); await rested(s, B);
  expect(broke).toEqual([]);
  s.ses.dispose();
});
