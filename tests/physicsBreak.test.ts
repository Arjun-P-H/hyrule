/**
 * Breakable crates (docs/PHYSICS.md, "Breakable crates"): through a real session at the spawn camp.
 */
import { beforeAll, expect, test } from 'bun:test';
import { elevation, slope, waterLevel } from '../src/lib/terrainMath';
import { DEFAULT_SEED as SEED, PLAYER } from '../src/lib/constants';
import { spawnCamp } from '../src/lib/combat/foes';
import { PROP_TIER } from '../src/lib/rocks/tiers';
import { ROCK_MSG, freeRocks, piecesDrawn, resetRocks, rockBodiesNear, type RockBody } from '../src/lib/rocks/field';
import { PHYS, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { BURN, PhysicsSession, type Impact } from '../src/lib/physics/session';
import { GROUND, MATTER, WOOD } from '../src/lib/physics/ground';
import { ROCK_KINDS } from '../src/lib/rocks/models';
import { SPLINTER } from '../src/lib/physics/splinters';
import { turned } from '../src/lib/physics/joints';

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

/** The camp's barrel (one standing as made: a barrel scaled thin is a wheel). */
const barrelOf = () => props().find((r) => r.kind === ROCK_KINDS.indexOf('barrel') && r.ay >= 0.5)!;
test('thrown as hard, the big crate and a barrel break: the big crate into boards as thick for its size, a barrel into its staves and heads', async () => {
  const s = await scene(), barrel = barrelOf();
  expect(barrel).toBeDefined();
  for (const [b, n, what] of [[s.C, SPLINTER.boards.length, 'the big crate'], [barrel, SPLINTER.staves.length, 'a barrel']] as const) {
    clear();
    const n0 = s.ses.splinters.list.length;
    hurl(s, b, 16, 2);
    for (let i = 0; i < 120 && !broke.length; i++) await step(s.ses, 1);
    expect(broke).toEqual([b]);
    const made = s.ses.splinters.list.slice(n0), thin = Math.min(...made.map((p) => Math.min(...p.size))), long = Math.max(...made.map((p) => Math.max(...p.size)));
    console.log(`${what} (${b.size.toFixed(2)} m) thrown at 16 m/s broke into ${made.length}, the thinnest ${thin.toFixed(3)} m, the longest ${long.toFixed(3)} m`);
    expect(made.length).toBe(n);
    // (as thick for its size as a 0.8 m crate's, 6.4 cm)
    expect(thin).toBeGreaterThan(0.064 * b.size / 0.8 * 0.9);
    expect(long).toBeLessThan(b.size * Math.max(b.ax, b.ay, b.az) * 1.01);
  }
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

// ---- broken by a blade, an arrow, a body, fire; its splinters (docs/PHYSICS.md, "Breakable crates") ----

/** b laid upright on the land at (x, z), turned `yaw`, and at rest there. */
async function lay(s: Scene, b: RockBody, x: number, z: number, yaw = 0): Promise<void> {
  b.x = x; b.z = z; b.y = E(x, z) + 0.5 * b.size * b.ay + 0.05; b.qx = 0; b.qy = Math.sin(yaw / 2); b.qz = 0; b.qw = Math.cos(yaw / 2);
  b.state = 'flying'; b.vx = 0; b.vy = 0; b.vz = 0; b.wx = 0; b.wy = 0; b.wz = 0; b.still = 0;
  await rested(s, b);
}
/** From the fire out through b: the way a stroke from outside the camp at it runs, reversed. */
const out = (s: Scene): [number, number] => [s.uz, -s.ux];
const R13 = new Float64Array(13);
const lying = (b: RockBody) => b.state === 'loose';

test('a blade’s level stroke through a crate lying still breaks it, at the game’s next step of it', async () => {
  const s = await scene(), A = s.A, n = props().length, [ox, oz] = out(s);
  clear();
  // (knee high, as combat's swing: from 1.4 m outside it to 0.2 m past its middle)
  const y = A.y - 0.1;
  expect(s.ses.cut(A.x + ox * 1.4, y, A.z + oz * 1.4, A.x - ox * 0.2, y, A.z - oz * 0.2)).toBe(true);
  await step(s.ses, 1);
  expect(broke).toEqual([A]);
  expect(props().length).toBe(n - 1);
  // (a camp's crate held something; the conjured one, conjured again and again, nothing)
  expect(s.ses.spoils(A)).toBe(true);
  expect(s.ses.spoils({ ...A, ix: 524288 })).toBe(false);
  s.ses.dispose();
});

test('a stroke 0.5 m clear of a crate breaks nothing; one through the big crate or a barrel breaks it', async () => {
  const s = await scene(), h = open(s), A = s.A, C = s.C, barrel = barrelOf();
  const [px, , pz] = ahead(h, 3);
  await lay(s, A, px, pz, h.yaw);
  const n = props().length, fx = Math.sin(h.yaw), fz = Math.cos(h.yaw), y = A.y - 0.1;
  clear();
  // (level, across the hero's way, its line 0.5 m past A's near face)
  const near = 0.5 * A.size * A.az + 0.5, cx = A.x - fx * near, cz = A.z - fz * near;
  expect(s.ses.cut(cx - fz * 1.5, y, cz + fx * 1.5, cx + fz * 1.5, y, cz - fx * 1.5)).toBe(false);
  // (short strokes in their middles)
  await step(s.ses, 5);
  expect(broke).toEqual([]);
  expect(props().length).toBe(n);
  for (const b of [C, barrel]) expect(s.ses.cut(b.x - 0.1, b.y, b.z, b.x + 0.1, b.y, b.z)).toBe(true);
  await step(s.ses, 5);
  expect(broke.length).toBe(2);
  expect(broke).toContain(C);
  expect(broke).toContain(barrel);
  expect(props().length).toBe(n - 2);
  s.ses.dispose();
});

test('a barrel set alight burns through in its time and breaks into charred staves', async () => {
  const s = await scene(), barrel = barrelOf();
  clear();
  expect(s.ses.ignite(barrel.x, barrel.y, barrel.z, 0.1)).toBe(true);
  let i = 0;
  for (; i < Math.ceil(2 * BURN.time / DT) && !broke.length; i++) await step(s.ses, 1);
  console.log(`a barrel alight broke ${(i * DT).toFixed(2)} s on, into ${s.ses.splinters.list.length} charred: ${s.ses.splinters.list.every((p) => p.charred)}`);
  expect(broke[0]).toBe(barrel);
  expect(Math.abs(i * DT - BURN.time)).toBeLessThan(0.05);
  expect(s.ses.splinters.list.length).toBe(SPLINTER.staves.length);
  expect(s.ses.splinters.list.every((p) => p.charred)).toBe(true);
  s.ses.dispose();
});

test('a broken crate\'s boards are heard landing: wood on the ground where they fall', async () => {
  const s = await scene(), A = s.A;
  clear();
  hurl(s, A, 16, 2);
  for (let i = 0; i < 120 && !broke.length; i++) await step(s.ses, 1);
  expect(broke).toEqual([A]);
  const at0 = place(A), heard: Impact[] = [];
  for (let i = 0; i < 120; i++) { await step(s.ses, 1); heard.push(...s.ses.impacts.filter((m) => Math.hypot(m.x - at0[0], m.z - at0[2]) < 8)); }
  console.log(`its boards, the 2 s after: heard ${heard.length}: ${heard.map((m) => `${MATTER[m.m]} on ${MATTER[m.n]} ${m.speed.toFixed(2)}`).join(', ')}`);
  expect(heard.length).toBeGreaterThanOrEqual(4);
  expect(heard.every((m) => m.m === WOOD)).toBe(true);
  expect(heard.some((m) => m.n < GROUND.length)).toBe(true);
  s.ses.dispose();
});

test('an arrow’s step through a crate breaks it; one passing 0.09 m over its top does not', async () => {
  const s = await scene(), h = open(s), A = s.A;
  const [px, , pz] = ahead(h, 3);
  await lay(s, A, px, pz);
  const top = 0.5 * A.size * A.ay;
  clear();
  // (a frame's step at 60 m/s, along its own x, dropping 1 cm, over its top in its own frame)
  let [x0, y0, z0] = turned(A, [-0.6, top + 0.1, 0]), [x1, y1, z1] = turned(A, [0.6, top + 0.09, 0]);
  s.ses.cut(x0, y0, z0, x1, y1, z1);
  await step(s.ses, 1);
  expect(broke).toEqual([]);
  [x0, y0, z0] = turned(A, [-0.6, 0.01, 0]); [x1, y1, z1] = turned(A, [0.6, -0.01, 0]);
  expect(s.ses.cut(x0, y0, z0, x1, y1, z1)).toBe(true);
  await step(s.ses, 1);
  expect(broke).toEqual([A]);
  s.ses.dispose();
});

test('a crate thrown at a foe as the hero throws it (both hands, 10.5 m/s) breaks on its body, in the frame it strikes it', async () => {
  const s = await scene(), h = open(s), A = s.A, foe = on(h, 4);
  clear();
  A.x = h.x; A.z = h.z; A.y = h.y + 1; A.state = 'flying'; A.vx = Math.sin(h.yaw) * 10.5; A.vz = Math.cos(h.yaw) * 10.5; A.vy = 1; A.still = 0; A.struck = 0;
  let blew = -1, i = 0;
  for (; i < 90 && !broke.length; i++) {
    await step(s.ses, 1, () => {
      s.ses.frame(DT, camp.x, CY, camp.z, undefined, [foe]);
      if (blew < 0 && s.ses.blows.some((k) => k.b === A && k.on === foe)) blew = i;
    });
  }
  expect(broke).toEqual([A]);
  expect(blew).toBe(i - 1);
  console.log(`thrown at a foe 4 m off: struck it in frame ${blew}, broke in the same frame`);
  s.ses.dispose();
});

test('a crate pushed into a foe at 2.5 m/s, or let fall onto the hero, does not break', async () => {
  const s = await scene(), h = open(s), A = s.A, fx = Math.sin(h.yaw), fz = Math.cos(h.yaw);
  const [px, , pz] = ahead(h, 3);
  await lay(s, A, px, pz, h.yaw);
  // (its middle 0.55 m past A's far side: its body some 0.2 m off it)
  const foe = on(h, 3 + 0.5 * A.size + 0.55);
  clear();
  A.state = 'rolling'; A.vx = fx * 2.5; A.vz = fz * 2.5; A.vy = 0; A.still = 0; A.struck = 0;
  let top = 0;
  const run = (hero?: { x: number; y: number; z: number; yaw: number }, foes?: { x: number; y: number; z: number; yaw: number }[]) => () => {
    s.ses.frame(DT, camp.x, CY, camp.z, hero, foes);
    for (const k of s.ses.blows) if (k.b === A) top = Math.max(top, k.speed);
  };
  for (let i = 0; i < 300 && (i < 5 || !lying(A)); i++) await step(s.ses, 1, run(undefined, [foe]));
  // (it reached the foe, whose body lets a body slower than 2.5 m/s by, unstruck: session.ts BODY.min)
  expect(level(A, [foe.x, 0, foe.z])).toBeLessThan(0.5 * A.size + 0.35);
  expect(broke).toEqual([]);
  console.log(`pushed into a foe: its middle came to ${level(A, [foe.x, 0, foe.z]).toFixed(3)} m from the foe's, the most blow ${top.toFixed(2)} m/s`);
  // (onto the hero's head from 1.5 m over it)
  const me = at(A.x, A.z, h.yaw);
  top = 0;
  A.x = me.x; A.z = me.z; A.y = me.y + 1.8 + 1.5; A.state = 'flying'; A.vx = 0; A.vy = 0; A.vz = 0; A.still = 0;
  const hit = { n: 0 };
  for (let i = 0; i < 300 && (i < 5 || !lying(A)); i++) await step(s.ses, 1, () => { run(me)(); if (s.ses.blows.some((k) => k.b === A && k.on === me)) hit.n++; });
  expect(hit.n).toBeGreaterThan(0);
  expect(top).toBeGreaterThan(3);
  expect(broke).toEqual([]);
  console.log(`let fall onto the hero: struck them at ${top.toFixed(2)} m/s`);
  s.ses.dispose();
});

test('a crate breaks into splinters: engine boards flying apart from where it broke, at rest on the land in 3 s, drawn, gone after their time', async () => {
  const s = await scene(), A = s.A, w = s.ses.world;
  await step(s.ses, 1);
  const pieces0 = piecesDrawn.length;
  clear();
  hurl(s, A, 16, 2);
  for (let i = 0; i < 120 && !broke.length; i++) await step(s.ses, 1);
  expect(broke).toEqual([A]);
  const at0 = place(A), sp = s.ses.splinters.list;
  expect(sp.length).toBe(SPLINTER.boards.length);
  for (const p of sp) { w.read(p.h, R13); expect(Math.hypot(R13[0] - at0[0], R13[1] - at0[1], R13[2] - at0[2])).toBeLessThan(0.7); }
  // (drawn: a wooden beam each)
  expect(piecesDrawn.length - pieces0).toBe(11 * sp.length);
  for (let k = pieces0; k < piecesDrawn.length; k += 11) expect(piecesDrawn[k + 10]).toBe(0);
  await step(s.ses, 180);
  let far = 0;
  for (const p of sp) {
    w.read(p.h, R13);
    const over = R13[1] - E(R13[0], R13[2]);
    expect(Math.hypot(R13[7], R13[8], R13[9])).toBeLessThan(0.05);
    expect(over).toBeLessThan(0.15);
    expect(over).toBeGreaterThan(-0.05);
    far = Math.max(far, Math.hypot(R13[0] - at0[0], R13[2] - at0[2]));
  }
  expect(far).toBeGreaterThan(0.5);
  console.log(`splinters: ${sp.length}, at rest 3 s on, the farthest ${far.toFixed(2)} m from where it broke`);
  // (the origin moved: they lie where they lay)
  const was = sp.map((p) => Array.from(w.read(p.h, R13).subarray(0, 3)));
  w.rebase(w.ox + 512, w.oy + 30, w.oz - 256);
  sp.forEach((p, k) => { w.read(p.h, R13); expect(Math.hypot(R13[0] - was[k][0], R13[1] - was[k][1], R13[2] - was[k][2])).toBeLessThan(1e-3); });
  w.rebase(w.ox - 512, w.oy - 30, w.oz + 256);
  // (shrinking at the end, then gone)
  await step(s.ses, Math.round((SPLINTER.life + SPLINTER.fade / 2) / DT) - 180);
  expect(s.ses.splinters.list.length).toBe(sp.length);
  const end = piecesDrawn.length - 11 * sp.length;
  sp.forEach((p, k) => expect(piecesDrawn[end + 11 * k + 7] / p.size[0]).toBeCloseTo(0.5, 1));
  await step(s.ses, Math.round(SPLINTER.fade / DT));
  expect(s.ses.splinters.list.length).toBe(0);
  expect(piecesDrawn.length).toBe(pieces0);
  s.ses.dispose();
});

test('a crate set alight burns through in its time and breaks into charred splinters; another 2 m off does not catch', async () => {
  const s = await scene(), h = open(s), A = s.A, B = s.B, fx = Math.sin(h.yaw), fz = Math.cos(h.yaw);
  const [px, , pz] = ahead(h, 3);
  await lay(s, A, px, pz);
  await lay(s, B, px - fz * 2.8, pz + fx * 2.8);
  clear();
  expect(s.ses.ignite(A.x, A.y, A.z, 0.1)).toBe(true);
  let i = 0, half = 0;
  for (; i < Math.ceil(2 * BURN.time / DT) && !broke.length; i++) { await step(s.ses, 1); if (i === Math.round(BURN.time / 2 / DT)) half = A.burn; }
  expect(broke).toEqual([A]);
  expect(Math.abs(i * DT - BURN.time)).toBeLessThan(0.05);
  expect(half).toBeCloseTo(0.5, 1);
  expect(B.burn).toBe(0);
  expect(s.ses.splinters.list.every((p) => p.charred)).toBe(true);
  // (drawn charred: a piece of kind 3)
  let charred = 0;
  for (let k = 0; k < piecesDrawn.length; k += 11) if (piecesDrawn[k + 10] === 3) charred++;
  expect(charred).toBe(s.ses.splinters.list.length);
  console.log(`burnt through in ${(i * DT).toFixed(2)} s, half burnt at half time: ${half.toFixed(3)}`);
  s.ses.dispose();
});

test('a burning crate sets alight the crate against it, which burns through after it', async () => {
  const s = await scene(), h = open(s), A = s.A, B = s.B, fx = Math.sin(h.yaw), fz = Math.cos(h.yaw);
  const [px, , pz] = ahead(h, 3);
  await lay(s, A, px, pz);
  // (B beside it, 0.1 m between their faces)
  await lay(s, B, px - fz * (0.5 * A.size + 0.5 * B.size + 0.1), pz + fx * (0.5 * A.size + 0.5 * B.size + 0.1));
  clear();
  s.ses.ignite(A.x, A.y, A.z, 0.1);
  let caught = -1;
  for (let i = 0; i < Math.ceil(3 * BURN.time / DT) && broke.length < 2; i++) { await step(s.ses, 1); if (caught < 0 && B.burn > 0) caught = i * DT; }
  expect(broke).toEqual([A, B]);
  expect(caught).toBeGreaterThan(BURN.spread - 0.05);
  expect(caught).toBeLessThan(BURN.spread + 0.05);
  console.log(`the crate against it caught ${caught.toFixed(2)} s on`);
  s.ses.dispose();
});

test('a fire stroke (the Emberhide’s Kindling) sets the crate it meets alight instead of breaking it; one through it alight half a second breaks it', async () => {
  const s = await scene(), A = s.A, [ox, oz] = out(s);
  clear();
  const y = A.y - 0.1, stroke = [A.x + ox * 1.4, y, A.z + oz * 1.4, A.x - ox * 0.2, y, A.z - oz * 0.2] as const;
  expect(s.ses.cut(...stroke, true)).toBe(true);
  await step(s.ses, 5);
  // (the same swing's later frames, a moment on: it burns on, whole)
  expect(s.ses.cut(...stroke, true)).toBe(false);
  await step(s.ses, 5);
  expect(broke).toEqual([]);
  expect([...s.ses.alight]).toContain(A);
  // (a second swing, BURN.again s after it was lit: it breaks)
  await step(s.ses, Math.ceil(BURN.again / DT) - 9);
  expect(s.ses.cut(...stroke, true)).toBe(true);
  await step(s.ses, 1);
  expect(broke).toEqual([A]);
  s.ses.dispose();
});

test('told: another player’s fire stroke sets the crate alight here too; a fire flag of 2 changes nothing', async () => {
  let s = await scene();
  const [ox, oz] = out(s), A = s.A, y = A.y - 0.1, name = [A.ix, A.iz];
  s.ses.outgoing(0);
  expect(s.ses.cut(A.x + ox * 1.4, y, A.z + oz * 1.4, A.x - ox * 0.2, y, A.z - oz * 0.2, true)).toBe(true);
  const told = s.ses.outgoing(1e6).find((d) => d[4] === 13 || d[4] === 10)!;
  expect(told[11]).toBe(1);
  s.ses.dispose();
  for (const flag of [1, 2]) {
    s = await scene();
    const here = props().find((r) => r.ix === name[0] && r.iz === name[1])!;
    s.ses.receive(told.map((v, i) => (i === 11 ? flag : v)));
    await step(s.ses, 5);
    console.log(`told a fire stroke with the flag ${flag}: alight here ${[...s.ses.alight].includes(here)}`);
    expect([...s.ses.alight].includes(here)).toBe(flag === 1);
    expect(props().includes(here)).toBe(true);
    s.ses.dispose();
  }
});

test('a barrel’s two heads are round: the engine’s cylinders, drawn as sawn wood (charred, burnt through), not square boxes', async () => {
  const s = await scene(), barrel = barrelOf();
  clear();
  hurl(s, barrel, 16, 2);
  for (let i = 0; i < 120 && !broke.length; i++) await step(s.ses, 1);
  expect(broke).toEqual([barrel]);
  const heads = s.ses.splinters.list.filter((p) => p.round), P0 = new Float64Array(13);
  expect(heads.length).toBe(2);
  for (const p of heads) expect(p.size[0]).toBe(p.size[2]);
  // (where each is 10 s on: a round head may roll on its rim, as a coin does)
  const from0 = heads.map((p) => { s.ses.world.read(p.h, P0); return [P0[0], P0[2]]; });
  await step(s.ses, 600);
  // (lying on the land, up to 26° tipped: a ray down through its middle meets its face; one through where its box's
  // corner would be meets the land under it)
  const P = new Float64Array(13);
  let flat = 0;
  heads.forEach((p, i) => {
    s.ses.world.read(p.h, P);
    const up = 1 - 2 * (P[3] * P[3] + P[5] * P[5]);
    console.log(`a head 10 s on: ${Math.hypot(P[0] - from0[i][0], P[2] - from0[i][1]).toFixed(2)} m from where it was 10 s before, going ${Math.hypot(P[7], P[8], P[9]).toFixed(2)} m/s, its face ${(Math.acos(Math.min(1, Math.abs(up))) * 180 / Math.PI).toFixed(1)}° off level`);
    if (Math.abs(up) < 0.9) return;
    flat++;
    const pose = { x: P[0], y: P[1], z: P[2], qx: P[3], qy: P[4], qz: P[5], qw: P[6] }, r = p.size[0] / 2 * 0.9, half = (up > 0 ? 1 : -1) * p.size[1] / 2;
    const face = turned(pose, [0, half, 0]), box = turned(pose, [r, half, r]);
    const mid = s.ses.world.rayDown(face[0], face[1] + 0.5, face[2], 2), corner = s.ses.world.rayDown(box[0], box[1] + 0.5, box[2], 2);
    console.log(`  lying (${p.size[0].toFixed(3)} m across): the ray through its middle ${(mid - face[1]).toFixed(3)} m from its face; through its box's corner ${(corner - box[1]).toFixed(3)} m from where that would be`);
    expect(Math.abs(mid - face[1])).toBeLessThan(0.02);
    expect(corner).toBeLessThan(box[1] - 0.02);
  });
  expect(flat).toBeGreaterThan(0);
  // (drawn as a sawn log: 4; from a barrel burnt half through: 5)
  piecesDrawn.length = 0;
  s.ses.splinters.draw();
  const kinds = [];
  for (let k = 10; k < piecesDrawn.length; k += 11) kinds.push(piecesDrawn[k]);
  expect(kinds.filter((k) => k === 4).length).toBe(2);
  s.ses.dispose();
});

test('a broken crate’s boards flying into a foe’s body are named as blows on it, with the crate they came from', async () => {
  // (thrown at a foe as the hero throws it, 10.5 m/s: it breaks on its body, and its boards fly on, half as fast and
  // out;
  // a second foe beside the first, 0.9 m to its side)
  const s = await scene(), h = open(s), A = s.A, f1 = on(h, 4), fx = Math.sin(h.yaw), fz = Math.cos(h.yaw);
  const f2 = { ...f1, x: f1.x + fz * 0.9, z: f1.z - fx * 0.9 };
  f2.y = E(f2.x, f2.z) + PLAYER.groundBias;
  clear();
  A.x = h.x; A.z = h.z; A.y = h.y + 1; A.state = 'flying'; A.vx = fx * 10.5; A.vz = fz * 10.5; A.vy = 1; A.still = 0; A.struck = 0;
  const hits: { on: unknown; speed: number; b: RockBody }[] = [];
  await step(s.ses, 90, () => { s.ses.frame(DT, camp.x, CY, camp.z, undefined, [f1, f2]); hits.push(...s.ses.boardBlows); });
  expect(broke).toEqual([A]);
  const on1 = hits.filter((k) => k.on === f1), on2 = hits.filter((k) => k.on === f2);
  console.log(`a crate thrown at a foe broke on it: its boards struck it ${on1.length} times (${on1.map((k) => k.speed.toFixed(2)).join(', ')} m/s), the foe beside it ${on2.length} (${on2.map((k) => k.speed.toFixed(2)).join(', ')} m/s)`);
  // (each met a body at 2.5 m/s or more, as a rock that strikes; named by its speed along the meeting's normal)
  expect(on2.length).toBeGreaterThan(0);
  expect(hits.every((k) => k.b === A)).toBe(true);
  s.ses.dispose();
});

test('the boards of a crate broken by another player’s stroke or word harm no one here: theirs are judged in their game', async () => {
  for (const how of ['stroke', 'word'] as const) {
    const s = await scene(), A = s.A, [ox, oz] = out(s), y = A.y - 0.1;
    clear();
    if (how === 'stroke') s.ses.receive([ROCK_MSG.state, 0, 0, 0, 13, A.x + ox * 1.4, y, A.z + oz * 1.4, A.x - ox * 0.2, y, A.z - oz * 0.2, 0, 0, 0, 0, 0, 0, 0]);
    else s.ses.receive([ROCK_MSG.state, A.tier, A.ix, A.iz, 19, A.x, A.y, A.z, A.qx, A.qy, A.qz, A.qw, 0, 0, 0, 0, 0, A.rnd]);
    await step(s.ses, 2);
    console.log(`broken by another player's ${how}: broke here ${broke.includes(A)}, its struck ${A.struck >>> 0}`);
    expect(broke).toEqual([A]);
    expect(A.struck >>> 0).toBe(0xffffffff);
    s.ses.dispose();
  }
});

test('told: another player’s fire stroke lights a crate their hero is pushing (theirs here); it burns on here until they tell it broke', async () => {
  const s = await scene(), [ox, oz] = out(s), A = s.A, y = A.y - 0.1;
  clear();
  // (pushed by their hero: rolling slowly, told each 0.2 s)
  const moving = () => s.ses.receive([ROCK_MSG.state, A.tier, A.ix, A.iz, 1, A.x, A.y, A.z, A.qx, A.qy, A.qz, A.qw, 0.05, 0, 0, 0, 0, 0]);
  moving();
  await step(s.ses, 2);
  s.ses.receive([ROCK_MSG.state, 0, 0, 0, 13, A.x + ox * 1.4, y, A.z + oz * 1.4, A.x - ox * 0.2, y, A.z - oz * 0.2, 1, 0, 0, 0, 0, 0, 0]);
  await step(s.ses, 2);
  expect([...s.ses.alight]).toContain(A);
  // (burnt through here, still theirs: whole until their word)
  for (let i = 0; i < Math.ceil((BURN.time + 1) / 0.2); i++) { moving(); await step(s.ses, Math.round(0.2 / DT)); }
  console.log(`a crate their hero pushes, lit by their fire stroke: burnt ${A.burn.toFixed(2)} here ${BURN.time + 1} s on, broken here ${broke.includes(A)}`);
  expect(broke).toEqual([]);
  s.ses.receive([ROCK_MSG.state, A.tier, A.ix, A.iz, 19, A.x, A.y, A.z, A.qx, A.qy, A.qz, A.qw, 0, 0, 0, 1, 0, A.rnd]);
  await step(s.ses, 2);
  expect(broke).toEqual([A]);
  s.ses.dispose();
});

test('a crate broken by a stroke is told broken too: a game where it was the striker’s to move breaks it from the word, boards and all; one that played the stroke breaks it once', async () => {
  let s = await scene();
  const [ox, oz] = out(s), A = s.A, y = A.y - 0.1, name = [A.ix, A.iz];
  const stroke = [ROCK_MSG.state, 0, 0, 0, 13, A.x + ox * 1.4, y, A.z + oz * 1.4, A.x - ox * 0.2, y, A.z - oz * 0.2, 0, 0, 0, 0, 0, 0, 0];
  s.ses.outgoing(0);
  expect(s.ses.cut(stroke[5], stroke[6], stroke[7], stroke[8], stroke[9], stroke[10])).toBe(true);
  await step(s.ses, 2);
  const told = s.ses.outgoing(1e6).find((d) => d[4] === 19);
  expect(told).toBeDefined();
  s.ses.dispose();
  for (const pushed of [true, false]) {
    s = await scene();
    clear();
    const here = props().find((r) => r.ix === name[0] && r.iz === name[1])!, n0 = s.ses.splinters.list.length;
    if (pushed) s.ses.receive([ROCK_MSG.state, here.tier, here.ix, here.iz, 1, here.x, here.y, here.z, here.qx, here.qy, here.qz, here.qw, 0.05, 0, 0, 0, 0, 0]);
    await step(s.ses, 1);
    s.ses.receive(stroke);
    await step(s.ses, 2);
    s.ses.receive(told!);
    await step(s.ses, 2);
    console.log(`${pushed ? 'theirs to move here' : 'at rest here'}: broken ${broke.filter((b) => b === here).length} time(s), into ${s.ses.splinters.list.length - n0} boards`);
    expect(broke).toEqual([here]);
    expect(s.ses.splinters.list.length - n0).toBe(8);
    s.ses.dispose();
  }
});
