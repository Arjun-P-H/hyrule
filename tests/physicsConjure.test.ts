/**
 * A conjured crate (docs/PHYSICS.md, "A conjured crate"): through a real session at the spawn camp.
 */
import { beforeAll, expect, test } from 'bun:test';
import { elevation, slope, waterLevel } from '../src/lib/terrainMath';
import { DEFAULT_SEED as SEED, PLAYER } from '../src/lib/constants';
import { spawnCamp } from '../src/lib/combat/foes';
import { PROP_TIER } from '../src/lib/rocks/tiers';
import { ROCK_MSG, freeRocks, resetRocks, rockBodiesNear, type RockBody } from '../src/lib/rocks/field';
import { PHYS, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';
import { trunksNear, type Trunk } from '../src/lib/forest/collision';
import { rockHull } from '../src/lib/physics/rocks';

/** How high over the land the crate's middle appears on open land (CONJURE.over). */
const CONJURED_OVER = 0.7, CONJURED_HALF = 0.4;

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

test('the crate appears before the hero and settles as a crate', async () => {
  const s = await scene(), n = props().length, h = open(s);
  expect(s.ses.conjured).toBeNull();
  expect(s.ses.conjure(h)).toBe(true);
  const c = s.ses.conjured!;
  expect(freeRocks().includes(c)).toBe(true);
  expect(c.tier).toBe(PROP_TIER); expect(c.size).toBe(0.8); expect(c.ix).toBeGreaterThanOrEqual(524288);
  expect(level(c, ahead(h))).toBeLessThan(0.05);
  await step(s.ses, 5); await rested(s, c);
  // (the land is not flat there: it slides a little as it settles)
  expect(level(c, ahead(h))).toBeLessThan(0.4);
  expect(c.y - E(c.x, c.z)).toBeGreaterThan(0.3); expect(c.y - E(c.x, c.z)).toBeLessThan(0.5);
  expect(props().length).toBe(n + 1);
  s.ses.dispose();
});

test('a second press moves it: one crate, at the new place', async () => {
  const s = await scene(), n = props().length, h = open(s);
  s.ses.conjure(h);
  const c = s.ses.conjured!;
  await step(s.ses, 5); await rested(s, c);
  const old = place(c), h2 = on(h, 6);
  expect(s.ses.conjure(h2)).toBe(true);
  expect(s.ses.conjured).toBe(c);
  await step(s.ses, 5); await rested(s, c);
  expect(level(c, ahead(h2))).toBeLessThan(0.4);
  expect(props().length).toBe(n + 1);
  expect(props().every((r) => from(r, old) > 1)).toBe(true);
  s.ses.dispose();
});

test('what rested on it falls when it goes', async () => {
  const s = await scene(), h = open(s), A = s.A;
  s.ses.conjure(h);
  const c = s.ses.conjured!;
  await step(s.ses, 5); await rested(s, c);
  A.x = c.x; A.z = c.z; A.y = c.y + 0.85; A.qx = c.qx; A.qy = c.qy; A.qz = c.qz; A.qw = c.qw;
  A.state = 'flying'; A.vx = 0; A.vy = 0; A.vz = 0; A.wx = 0; A.wy = 0; A.wz = 0; A.still = 0;
  await step(s.ses, 5); await rested(s, A);
  await step(s.ses, 60);
  const y = A.y;
  expect(y - c.y).toBeGreaterThan(0.6);
  expect(s.ses.conjure(on(h, 6))).toBe(true);
  await step(s.ses, 240);
  expect(y - A.y).toBeGreaterThan(0.6);
  s.ses.dispose();
});

test('its joints, record and float do not follow it', async () => {
  const s = await scene(), h = open(s), A = s.A;
  s.ses.conjure(h);
  const c = s.ses.conjured!;
  await step(s.ses, 5); await rested(s, c);
  s.ses.stick(A);
  // (1 cm into it, pushed back out by the engine to touching: it sticks only to what it touches)
  A.x = c.x + Math.cos(h.yaw) * 0.79; A.z = c.z - Math.sin(h.yaw) * 0.79; A.y = E(A.x, A.z) + 0.45; A.qx = c.qx; A.qy = c.qy; A.qz = c.qz; A.qw = c.qw;
  A.state = 'flying'; A.vx = 0; A.vy = 0; A.vz = 0; A.wx = 0; A.wy = 0; A.wz = 0; A.still = 0;
  await step(s.ses, 240);
  expect(s.ses.joints).toBe(1);
  expect(s.ses.floatAt(...view(s, c))).toBe(true);
  await step(s.ses, 30);
  s.ses.outgoing(1e6);
  const h2 = on(h, 6);
  expect(s.ses.conjure(h2)).toBe(true);
  expect(s.ses.joints).toBe(0);
  expect(s.ses.floating).toBe(false);
  expect(s.ses.outgoing(2e6).some((d) => d[2] === c.ix && d[4] === 5)).toBe(true);
  await step(s.ses, 5); await rested(s, c);
  expect(c.y - E(c.x, c.z)).toBeLessThan(0.5);
  expect(level(c, ahead(h2))).toBeLessThan(0.4);
  expect(s.ses.rewindAt(...view(s, c))).toBe(false);
  s.ses.dispose();
});

test('moved while it rewinds: the rewind ends and it is an ordinary crate at the new place', async () => {
  const s = await scene(), h = open(s);
  s.ses.conjure(h);
  const c = s.ses.conjured!;
  await step(s.ses, 5); await rested(s, c);
  shove(s, c); await rested(s, c);
  expect(s.ses.rewindAt(...view(s, c))).toBe(true);
  await step(s.ses, 5);
  const h2 = on(h, 6);
  expect(s.ses.conjure(h2)).toBe(true);
  expect(s.ses.rewinding).toBe(false);
  await step(s.ses, 5); await rested(s, c);
  expect(level(c, ahead(h2))).toBeLessThan(0.4);
  const was = place(c);
  shove(s, c); await rested(s, c);
  expect(from(c, was)).toBeGreaterThan(0.3);
  s.ses.dispose();
});

test('refused: in the hands, on a crate, on water, on a steep slope', async () => {
  const s = await scene(), h = open(s), n = props().length;
  // on a camp crate
  const d = Math.hypot(s.A.x - camp.x, s.A.z - camp.z), dx = (s.A.x - camp.x) / d, dz = (s.A.z - camp.z) / d;
  expect(s.ses.conjure(at(s.A.x - dx * 1.6, s.A.z - dz * 1.6, Math.atan2(dx, dz)))).toBe(false);
  expect(props().length).toBe(n);
  expect(s.ses.conjured).toBeNull();
  // water, and a steep slope: the nearest of each within 300 m
  let wet: number[] | null = null, steep: number[] | null = null;
  for (let r = 10; r <= 300 && (!wet || !steep); r += 5) for (let k = 0; k < 24; k++) {
    const x = camp.x + Math.sin(k * Math.PI / 12) * r, z = camp.z + Math.cos(k * Math.PI / 12) * r;
    if (!wet && E(x, z) < waterLevel(x, z, SEED)) wet = [x, 0, z];
    if (!steep && slope(x, z, SEED) > 0.7 && E(x, z) > waterLevel(x, z, SEED) + 1) steep = [x, 0, z];
  }
  for (const [what, p] of [['water', wet], ['a steep slope', steep]] as const) {
    if (!p) { console.log(`no ${what} within 300 m of the camp: not tested`); continue; }
    expect(s.ses.conjure(at(p[0], p[2] - 1.6, 0))).toBe(false);
  }
  // in the hands
  expect(s.ses.conjure(h)).toBe(true);
  const c = s.ses.conjured!;
  await step(s.ses, 5); await rested(s, c);
  c.state = 'carried';
  const was = place(c);
  expect(s.ses.conjure(on(h, 6))).toBe(false);
  expect(from(c, was)).toBe(0);
  s.ses.dispose();
});

test('another player’s conjured crate is made on its first message and follows the next', async () => {
  const s = await scene(), h = open(s), p = ahead(h), q = ahead(h, 5.6);
  s.ses.receive(msg(1, 600000, p[0], E(p[0], p[2]) + 0.4, p[2]));
  const o = named(600000)!;
  expect(o).toBeDefined();
  expect(level(o, p)).toBeLessThan(0.01); expect(o.size).toBe(0.8);
  await step(s.ses, 3);
  s.ses.receive(msg(2, 600000, q[0], E(q[0], q[2]) + 0.4, q[2]));
  expect(named(600000)).toBe(o);
  expect(level(o, q)).toBeLessThan(0.01); expect(o.state).toBe('loose');
  expect(s.ses.conjure(on(h, 9))).toBe(true);
  expect(s.ses.conjured).not.toBe(o);
  expect(s.ses.conjured!.ix).not.toBe(600000);
  s.ses.dispose();
});

test('a peer cannot make crates without end, nor a camp’s that is none', async () => {
  const s = await scene(), h = open(s), p = ahead(h), n = props().length, y = E(p[0], p[2]) + 0.4;
  for (let i = 0; i < 120; i++) s.ses.receive(msg(2, 600000 + i, p[0] + i * 2, y, p[2]));
  // (sixteen players' crates and carts at most, 112 objects: the ones heard of longest ago made way)
  expect(props().length).toBe(n + 112);
  expect(named(600000)).toBeUndefined(); expect(named(600119)).toBeDefined();
  const m = props().length;
  s.ses.receive(msg(1, 5000, p[0], y, p[2]));
  s.ses.receive(msg(3, 700000, p[0], y, p[2]));
  const odd = msg(1, 700001, p[0], y, p[2]); odd[3] = 3;
  s.ses.receive(odd);
  expect(props().length).toBe(m);
  // one that sank is out of play, and its owner's next word brings the same one back
  const o = named(600100)!;
  s.ses.receive(msg(3, 600100, o.x, o.y, o.z));
  expect(named(600100)).toBeUndefined();
  s.ses.receive(msg(2, 600100, o.x, o.y, o.z));
  expect(named(600100)).toBe(o);
  await step(s.ses, 30);
  s.ses.dispose();
});

test('the crate is sent as it appears, and again where it moved', async () => {
  const s = await scene(), h = open(s);
  s.ses.outgoing(1e6);
  s.ses.conjure(h);
  const c = s.ses.conjured!;
  let now = 2e6, seen = 0, last: readonly number[] | null = null;
  const watch = async (n: number) => { for (let i = 0; i < n; i++) { await step(s.ses, 1); for (const d of s.ses.outgoing(now += 1000)) if (d[2] === c.ix && d[4] <= 2) { seen++; last = d; } } };
  await watch(60);
  expect(seen).toBeGreaterThanOrEqual(1);
  await rested(s, c); await watch(5);
  const h2 = on(h, 6);
  seen = 0;
  s.ses.conjure(h2);
  await watch(60);
  expect(seen).toBeGreaterThanOrEqual(1);
  expect(Math.hypot(last![5] - ahead(h2)[0], last![7] - ahead(h2)[2])).toBeLessThan(1);
  s.ses.dispose();
});

/** The boulders on gentle dry land within 150 m of the camp, nearest first, each with its top (its hull's highest point) over the land. */
function boulders(): { rock: RockBody; high: number }[] {
  const seen = new Map<number, RockBody>(), out: RockBody[] = [];
  for (let dx = -150; dx <= 150; dx += 6) for (let dz = -150; dz <= 150; dz += 6) for (const r of rockBodiesNear(camp.x + dx, camp.z + dz, SEED, 1, out)) seen.set(r.key, r);
  return [...seen.values()].filter((r) => r.tier >= 2 && r.state === 'ground' && slope(r.x, r.z, SEED) < 0.3 && E(r.x, r.z) > waterLevel(r.x, r.z, SEED) + 0.5)
    .sort((p, q) => Math.hypot(p.x - camp.x, p.z - camp.z) - Math.hypot(q.x - camp.x, q.z - camp.z))
    .map((rock) => {
      const p = rockHull(rock), { qx, qy, qz, qw } = rock;
      let top = -Infinity;
      for (let i = 0; i < p.length; i += 3) {
        const [x, y, z] = [p[i], p[i + 1], p[i + 2]], tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
        top = Math.max(top, y + qw * ty + qz * tx - qx * tz);
      }
      return { rock, high: rock.y + top - E(rock.x, rock.z) };
    });
}
/** A session by the boulder, the hero 1.6 m from its middle facing it, run for a second. */
async function byBoulder(rock: RockBody) {
  resetRocks();
  const y0 = E(rock.x, rock.z);
  const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), rock.x, y0, rock.z);
  const run = async (n: number, each?: () => void) => { for (let i = 0; i < n; i++) { ses.frame(DT, rock.x, y0, rock.z); for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') ses.stepRock(r, DT); if (each) each(); await Promise.resolve(); } };
  await run(60);
  return { ses, run, y0 };
}

test('conjured over a low boulder it appears over it, not in it to be shoved out, and comes to rest on it', async () => {
  const low = boulders().find((b) => b.high > 0.5 && b.high < 1.6);
  if (!low) { console.log('no low boulder on gentle land within 150 m of the camp: not tested'); return; }
  const { rock, high } = low, { ses, run, y0 } = await byBoulder(rock);
  expect(ses.conjure(at(rock.x, rock.z - 1.6, 0))).toBe(true);
  const c = ses.conjured!, y1 = c.y;
  let top = 0, n = 0;
  await run(5);
  while (c.state !== 'loose' && n++ < 600) await run(1, () => { top = Math.max(top, Math.hypot(c.vx, c.vy, c.vz)); });
  console.log(`conjured over a boulder ${high.toFixed(2)} m tall: it appeared ${(y1 - y0).toFixed(2)} m over the land; top speed ${top.toFixed(2)} m/s; at rest ${Math.hypot(c.x - rock.x, c.z - rock.z).toFixed(2)} m (level) from where it was conjured, its middle ${(c.y - E(c.x, c.z)).toFixed(2)} m over the land, after ${(n / 60).toFixed(1)} s`);
  expect(c.state).toBe('loose');
  // (over the boulder, not 0.7 m over the land inside it; on open land its middle rests 0.4 m up)
  expect(y1 - y0).toBeGreaterThan(CONJURED_OVER + 0.3);
  expect(y1 - CONJURED_HALF).toBeLessThan(y0 + high + 0.5);
  expect(Math.hypot(c.x - rock.x, c.z - rock.z)).toBeLessThan(0.5);
  expect(c.y - E(c.x, c.z)).toBeGreaterThan(0.6);
  ses.dispose();
});

test('refused where a boulder stands taller than its place is swept from', async () => {
  const tall = boulders().find((b) => b.high > 3);
  if (!tall) { console.log('no tall boulder on gentle land within 150 m of the camp: not tested'); return; }
  const { ses } = await byBoulder(tall.rock);
  expect(ses.conjure(at(tall.rock.x, tall.rock.z - 1.6, 0))).toBe(false);
  expect(ses.conjured).toBeNull();
  ses.dispose();
});

test('refused where a tree trunk stands in its place', async () => {
  const seen = new Map<string, Trunk>(), out: Trunk[] = [];
  for (let dx = -150; dx <= 150; dx += 12) for (let dz = -150; dz <= 150; dz += 12) for (const t of trunksNear(camp.x + dx, camp.z + dz, SEED, out, false)) seen.set(`${t.x},${t.z}`, { ...t });
  const t = [...seen.values()].filter((t) => t.top > 3 && slope(t.x, t.z, SEED) < 0.3 && slope(t.x, t.z - 1.6, SEED) < 0.3 && E(t.x, t.z) > waterLevel(t.x, t.z, SEED) + 0.5)
    .sort((p, q) => Math.hypot(p.x - camp.x, p.z - camp.z) - Math.hypot(q.x - camp.x, q.z - camp.z))[0];
  if (!t) { console.log('no tree on gentle land within 150 m of the camp: not tested'); return; }
  resetRocks();
  const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), t.x, E(t.x, t.z), t.z);
  for (let i = 0; i < 60; i++) { ses.frame(DT, t.x, E(t.x, t.z - 1.6), t.z - 1.6); await Promise.resolve(); }
  console.log(`a trunk ${t.r.toFixed(2)} m round, ${t.top.toFixed(1)} m tall, ${Math.hypot(t.x - camp.x, t.z - camp.z).toFixed(0)} m from the camp`);
  expect(ses.conjure(at(t.x, t.z - 1.6, 0))).toBe(false);
  expect(ses.conjured).toBeNull();
  ses.dispose();
});

test('a session made anew (back from the clouds) conjures under the same name; a crate once thrown harms no one as it appears', async () => {
  const s = await scene(), h = open(s);
  s.ses.conjure(h);
  const c = s.ses.conjured!, ix = c.ix;
  await step(s.ses, 5); await rested(s, c);
  c.struck = 0; // (as a throw leaves it)
  expect(s.ses.conjure(on(h, 6))).toBe(true);
  expect(c.struck).toBe(0xffffffff);
  s.ses.dispose();
  const t = await scene();
  expect(t.ses.conjure(open(t))).toBe(true);
  expect(t.ses.conjured!.ix).toBe(ix);
  t.ses.dispose();
});

test('in the clouds there is no conjuring, and no other player’s conjured crate', async () => {
  resetRocks();
  const ses = new PhysicsSession(J, SEED + 2 ** 32, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), camp.x, CY, camp.z);
  for (let i = 0; i < 10; i++) { ses.frame(DT, camp.x, CY, camp.z); await Promise.resolve(); }
  const n = props().length;
  expect(ses.conjure(at(camp.x + 12, camp.z, 0))).toBe(false);
  ses.receive(msg(1, 600000, camp.x + 12, CY + 0.4, camp.z));
  expect(props().length).toBe(n);
  ses.dispose();
});

test('the crate in the hero’s hands is not the one that makes way', async () => {
  const s = await scene(), p = [s.A.x + s.ux * 30, 0, s.A.z + s.uz * 30], y = E(p[0], p[2]) + 0.4;
  for (let i = 0; i < 112; i++) s.ses.receive(msg(2, 600000 + i, p[0] + i * 2, y, p[2]));
  named(600000)!.state = 'carried';
  s.ses.receive(msg(2, 600200, p[0] - 2, y, p[2]));
  expect(named(600000)).toBeDefined();
  expect(named(600001)).toBeUndefined();
  expect(named(600200)).toBeDefined();
  s.ses.dispose();
});
