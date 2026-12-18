/**
 * The session as the engine will drive it: a hero running across the real land, throwing a rock as it goes. And the
 * worker's heights: the main thread's, sample for sample.
 */
import { beforeAll, expect, test } from 'bun:test';
import { elevation, slope } from '../src/lib/terrainMath';
import { COMBAT, DEFAULT_SEED as SEED, HERO, PLAYER, SPAWN } from '../src/lib/constants';
import { createHeroState } from '../src/lib/hero/locomotion';
import { createHeroRig, heroLocalToWorld, updateHeroRig } from '../src/lib/hero/rig';
import { CombatWorld, createCombatInput } from '../src/lib/combat/world';
import { STONE, stoneClass } from '../src/lib/combat/stones';
import { spawnCamp } from '../src/lib/combat/foes';
import { PROP_TIER } from '../src/lib/rocks/tiers';
import { ROCK_MSG, addFree, collideRocks, rockMeet, rockTopAt, freeRocks, resetRocks, rockBodiesNear, rockOfCell, takeRock, type RockBody } from '../src/lib/rocks/field';
import { PHYS, loadJolt, sampleWindow, windowOrigin, type JoltModule } from '../src/lib/physics/world';
import { PhysicsSession, startPhysics, type Sampler } from '../src/lib/physics/session';
import type { WindowReply, WindowRequest } from '../src/lib/physics/windowWorker';
import { DRAW, STANDARD, TOWER } from '../src/lib/physics/props';

const DT = PHYS.dt, E = (x: number, z: number) => elevation(x, z, SEED, 0);
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

/** A sampler that answers `late` frames after it was asked (the worker's ~150 ms is 9 frames). */
function lateSampler(late: number): { sample: Sampler; tick(): void; asked: number } {
  const waiting: Array<{ at: number; go: () => void }> = [];
  let now = 0;
  const s = {
    asked: 0,
    sample: ((x0, z0, n, sp, oy) => new Promise<Float32Array>((res) => { s.asked++; waiting.push({ at: now + late, go: () => res(sampleWindow(E, x0, z0, n, sp, oy)) }); })) as Sampler,
    tick() { now++; while (waiting.length && waiting[0].at <= now) waiting.shift()!.go(); },
  };
  return s;
}

test('a hero sprinting 500 m throws a rock again and again: within 20 m of the hero it is always the engine’s, and it rests on the land', async () => {
  resetRocks();
  const near: RockBody[] = [];
  let b: RockBody | undefined;
  for (let d = 0; d < 60 && !b; d += 6) b = rockBodiesNear(SPAWN.x + d, SPAWN.z, SEED, 1, near).find((r) => r.state === 'ground' && r.size < 0.8);
  expect(b).toBeDefined();
  const rock = b!;
  takeRock(rock);
  let hx = SPAWN.x, hz = SPAWN.z;
  const s = lateSampler(9), ses = new PhysicsSession(J, SEED, s.sample, hx, E(hx, hz), hz);
  let before = 0, held = 0, frames = 0, rests = 0, throws = 0, engine = 0, old = 0, oldNear = 0, lowest = Infinity, maxBodies = 0, since = 0;
  for (let f = 0; f < 60 * 60; f++) {
    hx += 8.5 * DT; hz += 1.3 * DT;
    since++;
    // (thrown once the first window is there, then whenever it has come to rest, or 12 s on)
    if (f === 30 || (f > 30 && ((rock.state === 'loose' && since > 60) || since > 720))) {
      rock.state = 'flying'; rock.x = hx; rock.z = hz; rock.y = E(hx, hz) + 1.6;
      rock.vx = 12 + 8.5 * 0.5; rock.vy = 9; rock.vz = (throws & 1 ? -6 : 6); rock.wx = 9; rock.wy = 0; rock.wz = 0; rock.still = 0; rock.age = 0;
      throws++; since = 0;
    }
    s.tick();
    await Promise.resolve(); await Promise.resolve();
    ses.frame(DT, hx, E(hx, hz), hz);
    for (const r of freeRocks()) {
      if (r.state !== 'flying' && r.state !== 'rolling') continue;
      if (ses.world.windowHolds(r.x, r.z)) engine++; else { old++; if (Math.hypot(r.x - hx, r.z - hz) < 20) oldNear++; }
      const what = ses.stepRock(r, DT);
      if (what === 'rest') { rests++; lowest = Math.min(lowest, r.y - E(r.x, r.z)); }
    }
    frames++;
    if (ses.world.windowHolds(hx, hz, 0)) held++;
    maxBodies = Math.max(maxBodies, ses.bodies);
    if (f === 600) before = ses.world.memoryUsed();
  }
  const grew = ses.world.memoryUsed() - before;
  console.log(`session: ${throws} throws, windows asked ${s.asked}, hero inside the window ${(100 * held / frames).toFixed(1)} % of frames, rock steps by the engine ${engine} / by the old path ${old} (${oldNear} of them within 20 m of the hero), rests ${rests}, lowest rest ${lowest.toFixed(2)} m over the land, most bodies ${maxBodies}, heap grew ${grew} bytes`);
  expect(held / frames).toBeGreaterThan(0.99);
  expect(oldNear).toBe(0);
  expect(engine).toBeGreaterThan(old);
  expect(rests).toBeGreaterThanOrEqual(3);
  expect(lowest).toBeGreaterThan(-0.05);
  expect(maxBodies).toBeLessThan(40);
  expect(grew).toBeLessThan(256 * 1024);
  ses.dispose();
}, 60000);

test('a session far out moves its origin with the hero and keeps a rock at rest where it lay', async () => {
  resetRocks();
  const near: RockBody[] = [];
  let hx = SPAWN.x;
  const hz = SPAWN.z;
  const rock = rockBodiesNear(hx, hz, SEED, 60, near).find((r) => r.state === 'ground')!;
  takeRock(rock);
  const s = lateSampler(0), ses = new PhysicsSession(J, SEED, s.sample, hx, E(hx, hz), hz);
  const step = async () => { s.tick(); await Promise.resolve(); await Promise.resolve(); ses.frame(DT, hx, E(hx, hz), hz); for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') ses.stepRock(r, DT); };
  rock.state = 'flying'; rock.x = hx + 2; rock.z = hz; rock.y = E(hx + 2, hz) + 1; rock.vx = 0; rock.vy = 0; rock.vz = 0;
  for (let i = 0; i < 600 && (rock.state as string) !== 'loose'; i++) await step();
  expect(rock.state as string).toBe('loose');
  const at = [rock.x, rock.y, rock.z], o0 = ses.world.ox;
  // the hero is carried 3 km east in one frame (a portal): the origin follows
  hx += 3000;
  for (let i = 0; i < 30; i++) await step();
  expect(ses.world.ox).not.toBe(o0);
  expect(ses.world.windowHolds(hx, hz, 0)).toBe(true);
  expect([rock.x, rock.y, rock.z]).toEqual(at);
  ses.dispose();
}, 60000);

test('startPhysics() loads the engine, samples its first window on the worker and holds the hero', async () => {
  resetRocks();
  const hx = SPAWN.x, hz = SPAWN.z, ses = await startPhysics(SEED, hx, E(hx, hz), hz);
  for (let i = 0; i < 200 && !ses.world.windowHolds(hx, hz, 0); i++) { ses.frame(DT, hx, E(hx, hz), hz); await new Promise((ok) => setTimeout(ok, 10)); }
  expect(ses.world.windowHolds(hx, hz, 0)).toBe(true);
  expect(Math.abs(ses.world.rayDown(hx + 3, E(hx + 3, hz) + 20, hz, 40) - E(hx + 3, hz))).toBeLessThan(0.05);
  ses.dispose();
}, 30000);

test('combat throws a stone with a session attached: it flies as a body of the engine and comes to rest on the land', async () => {
  resetRocks();
  // (tests/stones.test.ts's harness, as far as a throw needs it: a small stone alone on gentle ground, the hero before it)
  const seen = new Map<number, RockBody>(), out: RockBody[] = [];
  for (let dx = -300; dx <= 300; dx += 6) for (let dz = -300; dz <= 300; dz += 6) for (const r of rockBodiesNear(SPAWN.x + dx, SPAWN.z + dz, SEED, 1, out)) seen.set(r.key, r);
  const all = [...seen.values()];
  const b0 = all
    .filter((r) => stoneClass(r) === 1 && slope(r.x, r.z, SEED) < 0.25 && all.every((o) => o === r || Math.hypot(o.x - r.x, o.z - r.z) > 4 + o.reach))
    .sort((p, q) => Math.hypot(p.x - SPAWN.x, p.z - SPAWN.z) - Math.hypot(q.x - SPAWN.x, q.z - SPAWN.z))[0];
  expect(b0).toBeDefined();
  const back = b0.reach + 0.6;
  let yaw = 0, bm = Infinity;
  for (let k = 0; k < 16; k++) {
    const a = (k / 16) * Math.PI * 2;
    const m = slope(b0.x - Math.sin(a) * (back + 3), b0.z - Math.cos(a) * (back + 3), SEED) + slope(b0.x + Math.sin(a) * 9, b0.z + Math.cos(a) * 9, SEED);
    if (m < bm) { bm = m; yaw = a; }
  }
  const hero = createHeroState(b0.x - Math.sin(yaw) * back, b0.z - Math.cos(yaw) * back, yaw, SEED);
  hero.yaw = yaw;
  const w = new CombatWorld(hero, SEED), inp = createCombatInput(), rig = createHeroRig(), RK = new Float64Array(3);
  w.campsOn = false;
  inp.camYaw = yaw; inp.camPitch = 0.1;
  inp.eyeX = hero.x - Math.sin(yaw) * 4; inp.eyeY = hero.y + 1.8; inp.eyeZ = hero.z - Math.cos(yaw) * 4;
  inp.dirX = Math.sin(yaw) * Math.cos(0.1); inp.dirY = Math.sin(0.1); inp.dirZ = Math.cos(yaw) * Math.cos(0.1);
  const run = (seconds: number, each?: () => void) => {
    for (let i = 0; i < Math.round(seconds / DT); i++) {
      each?.();
      w.step(DT, inp);
      updateHeroRig(rig, w.hero, w.heroDt, w.pose);
      if (w.stone && rig.rockAt[0] === rig.rockAt[0]) {
        heroLocalToWorld(rig, w.hero, rig.rockAt[0], rig.rockAt[1], rig.rockAt[2], RK);
        w.holdStone(RK[0], RK[1], RK[2]);
      }
    }
  };
  const press = (key: 'action' | 'attack') => { inp[key] = true; run(2 * DT); inp[key] = false; };

  const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), hero.x, hero.y, hero.z);
  for (let i = 0; i < 4; i++) { ses.frame(DT, hero.x, hero.y, hero.z); await Promise.resolve(); }
  expect(ses.world.windowHolds(hero.x, hero.z)).toBe(true);
  w.rockPhysics = ses;

  press('action');
  run(STONE.liftTime[0] + 0.2);
  expect(w.act).toBe('carry');
  const b = w.stone!;
  expect(b.key).toBe(b0.key);
  press('attack');
  expect(w.act).toBe('hurl');
  let flew = false, bodies = 0;
  run(8, () => { if (b.state === 'flying') { flew = true; bodies = Math.max(bodies, ses.bodies); } });
  expect(flew).toBe(true);
  expect(bodies).toBeGreaterThanOrEqual(2); // (the land's window and the rock)
  expect(['loose', 'rolling']).toContain(b.state);
  expect(b.y - E(b.x, b.z)).toBeGreaterThan(-0.05);
  ses.dispose();
});

/** A session round the spawn with its window there, and a small rock on its cell near by. */
async function sessionAndRock(): Promise<{ ses: PhysicsSession; b: RockBody; y: number }> {
  resetRocks();
  const near: RockBody[] = [];
  let b: RockBody | undefined;
  for (let d = 0; d < 60 && !b; d += 6) b = rockBodiesNear(SPAWN.x + d, SPAWN.z, SEED, 1, near).find((r) => r.state === 'ground' && r.size < 0.8);
  expect(b).toBeDefined();
  const y = E(SPAWN.x, SPAWN.z);
  const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), SPAWN.x, y, SPAWN.z);
  for (let i = 0; i < 4; i++) { ses.frame(DT, SPAWN.x, y, SPAWN.z); await Promise.resolve(); }
  return { ses, b: b!, y };
}
const msg = (b: RockBody, st: number, x: number, y: number, z: number, v = [3, 4, 1, 2, 0, 1]) =>
  [ROCK_MSG.state, b.tier, b.ix, b.iz, st, x, y, z, 0, 0.6, 0, 0.8, ...v];

test('another player’s rock: a message takes the rock from its cell and puts it where its owner has it', async () => {
  const { ses, b } = await sessionAndRock();
  expect(rockOfCell(b.tier, b.ix, b.iz, SEED)).toBe(b);
  ses.receive(msg(b, 0, b.x + 2, b.y + 3, b.z + 1));
  expect(b.state).toBe('flying');
  expect(freeRocks()).toContain(b);
  expect(rockOfCell(b.tier, b.ix, b.iz, SEED)).toBe(b);
  expect([b.qy, b.qw, b.vx, b.vy, b.vz, b.wx]).toEqual([0.6, 0.8, 3, 4, 1, 2]);
  expect(b.struck).toBe(0xffffffff);
  // (a puppet is not sent back)
  expect(rocksSent(ses, 0)).toHaveLength(0);
  // at rest where its owner says, then sunk
  ses.receive(msg(b, 2, b.x + 5, b.y, b.z));
  expect(b.state).toBe('loose');
  expect(Math.hypot(b.vx, b.vy, b.vz, b.wx, b.wy, b.wz)).toBe(0);
  ses.receive(msg(b, 3, b.x, b.y, b.z));
  expect(freeRocks()).not.toContain(b);
  expect(rockOfCell(b.tier, b.ix, b.iz, SEED)).toBeNull();
  ses.dispose();
});

test('a rock’s own message applied to it changes nothing; one that stopped is sent once more; a malformed message is dropped', async () => {
  const { ses, b } = await sessionAndRock();
  takeRock(b);
  b.state = 'flying'; b.y += 2; b.vx = 5; b.vy = 6; b.vz = -2; b.wx = 3;
  const sent = rocksSent(ses, 1000);
  expect(sent).toHaveLength(1);
  const m = [...sent[0]];
  expect(m).toHaveLength(18);
  expect(rocksSent(ses, 1050)).toHaveLength(0); // (ten times a second)
  const was = [b.x, b.y, b.z, b.qx, b.qy, b.qz, b.qw, b.vx, b.vy, b.vz, b.wx, b.wy, b.wz];
  // malformed: short, not a cell, no such state, not a turn, not a number
  for (const bad of [m.slice(0, 17), m.with(2, 0.5), m.with(4, 4), m.with(11, 3), m.with(5, NaN)]) {
    ses.receive(bad.with(6, b.y + 50));
    expect(b.y).toBe(was[1]);
  }
  b.state = 'loose';
  const last = rocksSent(ses, 1200);
  expect(last).toHaveLength(1);
  expect(last[0][4]).toBe(2);
  expect(rocksSent(ses, 1400)).toHaveLength(0);
  ses.receive(m);
  const now = [b.x, b.y, b.z, b.qx, b.qy, b.qz, b.qw, b.vx, b.vy, b.vz, b.wx, b.wy, b.wz];
  for (let i = 0; i < 13; i++) expect(Math.abs(now[i] - was[i])).toBeLessThan(1e-6);
  expect(b.state as string).toBe('flying'); // (as string: the compiler still holds it to be 'loose')
  ses.dispose();
});

test('a puppet not heard of for a second is this game’s own rock again', async () => {
  const { ses, b, y } = await sessionAndRock();
  ses.receive(msg(b, 1, b.x, b.y, b.z, [0, 0, 0, 0, 0, 0]));
  for (let f = 0; f < 30; f++) ses.frame(DT, SPAWN.x, y, SPAWN.z);
  b.state = 'rolling';
  expect(rocksSent(ses, 0)).toHaveLength(0);
  for (let f = 0; f < 32; f++) ses.frame(DT, SPAWN.x, y, SPAWN.z);
  b.state = 'rolling';
  const sent = rocksSent(ses, 200);
  expect(sent).toHaveLength(1);
  expect(sent[0].slice(1, 4)).toEqual([b.tier, b.ix, b.iz]);
  ses.dispose();
});

/** What the session sends now, its ask of the relay for what lasts (kind 17: docs/PHYSICS.md "Others see it") left out. */
// (not the ask, nor the slimes by the spawn camp: they hop)
const rocksSent = (ses: PhysicsSession, now: number) => ses.outgoing(now).filter((d) => d[4] !== 17 && d[4] !== 24);

/** A session at the spawn camp, its window there, stepped as combat does for 'frames' frames. */
async function campSession(frames: number): Promise<{ ses: PhysicsSession; camp: { x: number; z: number }; y: number }> {
  resetRocks();
  const camp = spawnCamp(SEED)!, y = E(camp.x, camp.z);
  const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), camp.x, y, camp.z);
  for (let i = 0; i < frames; i++) {
    ses.frame(DT, camp.x, y, camp.z);
    for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') ses.stepRock(r, DT);
    await Promise.resolve();
  }
  return { ses, camp, y };
}
/** The crates and barrels in play (not a camp standard's pole and bar, which stand pinned: physicsBanners.test.ts has those; nor a watchtower's parts: physicsTower.test.ts). */
const propsNow = () => freeRocks().filter((b) => b.tier === PROP_TIER && (b.ix < STANDARD.from || b.ix >= DRAW.from) && (b.ix < TOWER.from || b.ix >= TOWER.to));

test('a session near a camp has its crates as bodies at rest on the land within 3 s', async () => {
  const { ses } = await campSession(180);
  const props = propsNow();
  expect(props.length).toBeGreaterThanOrEqual(1);
  for (const b of props) {
    expect(b.state).toBe('loose');
    expect(b.y - E(b.x, b.z)).toBeGreaterThan(0.2);
    expect(b.y - E(b.x, b.z)).toBeLessThan(0.5 * b.size + 0.35);
  }
  expect(ses.bodies).toBeGreaterThanOrEqual(props.length + 1); // (and the land's window)
  ses.dispose();
});

test('another player’s crate: a game that never met the camp gets it where its owner has it, and makes no second one there', async () => {
  const a = await campSession(30);
  const b0 = propsNow()[0], [ix, iz, kind, size] = [b0.ix, b0.iz, b0.kind, b0.size];
  a.ses.dispose();
  resetRocks();
  const hx = a.camp.x + 110, hz = a.camp.z, hy = E(hx, hz);
  const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), hx, hy, hz);
  for (let i = 0; i < 4; i++) { ses.frame(DT, hx, hy, hz); await Promise.resolve(); }
  expect(propsNow().length).toBe(0);
  const X = hx + 3, Z = hz, Y = E(X, Z) + 0.5 * size;
  ses.receive([ROCK_MSG.state, PROP_TIER, ix, iz, 2, X, Y, Z, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0]);
  const got = propsNow();
  expect(got.length).toBe(1);
  expect([got[0].kind, got[0].size]).toEqual([kind, size]);
  expect([got[0].x, got[0].y, got[0].z]).toEqual([X, Y, Z]);
  // it walks 20 m toward the camp: the camp's objects come into range, and this one is not made twice
  ses.frame(DT, hx - 20, E(hx - 20, hz), hz);
  expect(freeRocks().filter((b) => b.ix === ix && b.iz === iz).length).toBe(1);
  expect(propsNow().length).toBeGreaterThan(1); // (the camp's others now exist)
  // malformed: a non-integer iz, and a name with no camp
  const n = freeRocks().length;
  ses.receive([ROCK_MSG.state, PROP_TIER, ix, 0.5, 2, X, Y, Z, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0]);
  ses.receive([ROCK_MSG.state, PROP_TIER, ix + 100000, 3, 2, X, Y, Z, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0]);
  expect(freeRocks().length).toBe(n);
  ses.dispose();
});

test('a crate another player says sank stays gone for 120 frames, and a later message does not bring it back', async () => {
  const { ses, camp } = await campSession(60);
  const b = propsNow()[0], n = propsNow().length;
  expect(b.state).toBe('loose');
  const at = (st: number) => [ROCK_MSG.state, PROP_TIER, b.ix, b.iz, st, b.x, b.y, b.z, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0];
  ses.receive(at(3));
  const y = E(camp.x, camp.z);
  for (let i = 0; i < 120; i++) { ses.frame(DT, camp.x, y, camp.z); await Promise.resolve(); }
  expect(freeRocks()).not.toContain(b);
  expect(propsNow().length).toBe(n - 1);
  ses.receive(at(2));
  for (let i = 0; i < 30; i++) { ses.frame(DT, camp.x, y, camp.z); await Promise.resolve(); }
  expect(freeRocks()).not.toContain(b);
  ses.dispose();
});

test('a crate thrown by this game is sent by its name and, once at rest, once more', async () => {
  const { ses, camp, y } = await campSession(120);
  const b = propsNow()[0];
  b.state = 'flying'; b.y += 1; b.vx = 4; b.vy = 3; b.vz = 0; b.wx = 2; b.wy = 0; b.wz = 0; b.still = 0; b.age = 0;
  const sent: number[][] = [];
  let now = 1000;
  for (let i = 0; i < 900 && !((b.state as string) === 'loose' && sent.length && sent[sent.length - 1][4] === 2); i++) {
    ses.frame(DT, camp.x, y, camp.z);
    for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') ses.stepRock(r, DT);
    now += 16.7;
    for (const m of ses.outgoing(now)) if (m[2] === b.ix && m[3] === b.iz) sent.push([...m]);
  }
  expect(b.state as string).toBe('loose');
  expect(sent.length).toBeGreaterThanOrEqual(2);
  for (const m of sent) { expect(m[1]).toBe(PROP_TIER); expect(m[2]).toBe(b.ix); expect(m[3]).toBe(b.iz); }
  expect(sent[sent.length - 1][4]).toBe(2);
  ses.dispose();
});

test('two games at two touching crates fall silent', async () => {
  const { ses, camp, y } = await campSession(180);
  const [y0, x0] = [propsNow()[0], propsNow()[1]];
  expect(x0).toBeDefined();
  let now = 1000;
  const run = (frames: number, into?: number[][]) => {
    for (let i = 0; i < frames; i++) {
      ses.frame(DT, camp.x, y, camp.z);
      for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') ses.stepRock(r, DT);
      now += 16.7;
      const sent = ses.outgoing(now);
      if (into) for (const m of sent) into.push([...m]);
    }
  };
  // x0 put on y0 and let settle (what was sent while it settled is not looked at)
  x0.x = y0.x; x0.z = y0.z; x0.y = y0.y + 0.5 * y0.size + 0.5 * x0.size + 0.05; x0.state = 'rolling'; x0.still = 0;
  run(300);
  expect(y0.state as string).toBe('loose'); expect(x0.state as string).toBe('loose');
  expect(x0.y - y0.y).toBeGreaterThan(0.4 * (y0.size + x0.size));
  // the other player's "at rest" for x0 at its own pose
  ses.receive([ROCK_MSG.state, PROP_TIER, x0.ix, x0.iz, 2, x0.x, x0.y, x0.z, x0.qx, x0.qy, x0.qz, x0.qw, 0, 0, 0, 0, 0, 0]);
  const got: number[][] = [];
  run(300, got);
  expect(got.filter((m) => m[1] === PROP_TIER && m[2] === y0.ix && m[3] === y0.iz)).toEqual([]);
  expect(got.filter((m) => m[1] === PROP_TIER && m[2] === x0.ix && m[3] === x0.iz)).toEqual([]);
  expect(y0.state as string).toBe('loose'); expect(x0.state as string).toBe('loose');
  ses.dispose();
});

test('the window worker returns the heights sampleWindow() makes on the main thread', async () => {
  const [x0, z0] = windowOrigin(SPAWN.x, SPAWN.z, PHYS.windowN, PHYS.spacing, PHYS.snap, [0, 0]);
  const req: WindowRequest = { id: 7, x0, z0, n: PHYS.windowN, s: PHYS.spacing, oy: 120, seed: SEED };
  const worker = new Worker(new URL('../src/lib/physics/windowWorker.ts', import.meta.url).href, { type: 'module' });
  const t = performance.now();
  const reply = await new Promise<WindowReply>((ok, no) => { worker.onmessage = (e: MessageEvent<WindowReply>) => ok(e.data); worker.onerror = (e) => no(e); worker.postMessage(req); });
  const ms = performance.now() - t;
  worker.terminate();
  const got = new Float32Array(reply.h), want = sampleWindow((x, z) => elevation(x, z, SEED, 0), x0, z0, req.n, req.s, req.oy);
  console.log(`window worker: ${got.length} heights in ${ms.toFixed(0)} ms (with the worker's start)`);
  expect(reply.id).toBe(7);
  expect(got.length).toBe(want.length);
  let worst = 0;
  for (let i = 0; i < got.length; i++) worst = Math.max(worst, Math.abs(got[i] - want[i]));
  expect(worst).toBe(0);
}, 30000);

// ---- the hero among the crates: pushing by walking, riding ------------------------------------------------------
type Walker = { x: number; y: number; z: number; vx: number; vz: number; yaw: number; face?: number };
/** A stand-in hero walking at (vx, vz): one frame of collideRocks, the session, and the moving rocks, as combat does. */
function walk(ses: PhysicsSession, h: Walker, vx: number, vz: number, feet?: number, give = true): void {
  h.vx = vx; h.vz = vz; h.x += vx * DT; h.z += vz * DT;
  if (vx || vz) h.yaw = h.face ?? Math.atan2(vx, vz);
  const floor = collideRocks(h, feet ?? h.y, SEED, 0.35, 0.5, 1.7, HERO.walkSlope);
  h.y = feet ?? Math.max(E(h.x, h.z), floor) + PLAYER.groundBias;
  if (give) ses.frame(DT, h.x, h.y, h.z, h); else ses.frame(DT, h.x, h.y, h.z);
  for (const b of freeRocks()) if (b.state === 'flying' || b.state === 'rolling') ses.stepRock(b, DT);
}
const idle = (ses: PhysicsSession, h: Walker) => {
  ses.frame(DT, h.x, h.y, h.z, h);
  for (const b of freeRocks()) if (b.state === 'flying' || b.state === 'rolling') ses.stepRock(b, DT);
};
/** The camp's object of that size, a hero 1.2 m from it on the fire's side, and the way from the hero to it. */
async function atProp(size: number): Promise<{ ses: PhysicsSession; b: RockBody; h: Walker; dx: number; dz: number; at: [number, number] }> {
  const { ses, camp } = await campSession(180);
  const b = propsNow().find((r) => Math.abs(r.size - size) < 0.01)!;
  expect(b).toBeDefined();
  const d = Math.hypot(b.x - camp.x, b.z - camp.z), dx = (b.x - camp.x) / d, dz = (b.z - camp.z) / d;
  const x = b.x - dx * 1.2, z = b.z - dz * 1.2;
  return { ses, b, h: { x, y: E(x, z) + PLAYER.groundBias, z, vx: 0, vz: 0, yaw: 0 }, dx, dz, at: [b.x, b.z] };
}
/** A frame of walking at 4 m/s toward b's middle (a round barrel slips aside of a walker who does not steer). */
function steer(ses: PhysicsSession, h: Walker, b: RockBody): void {
  const d = Math.hypot(b.x - h.x, b.z - h.z);
  walk(ses, h, (b.x - h.x) / d * 4, (b.z - h.z) / d * 4);
}
const movedFrom = (b: RockBody, at: [number, number]) => Math.hypot(b.x - at[0], b.z - at[1]);

test('walking into a crate pushes it ahead of the hero', async () => {
  const { ses, b, h, dx, dz, at } = await atProp(0.8);
  let fastest = 0;
  for (let i = 0; i < 120; i++) { walk(ses, h, dx * 4, dz * 4); fastest = Math.max(fastest, Math.hypot(b.vx, b.vz)); }
  expect(movedFrom(b, at)).toBeGreaterThan(1.0);
  expect(movedFrom(b, at)).toBeLessThan(4.0);
  expect(fastest).toBeLessThan(1.9);
  const gap = Math.hypot(h.x - b.x, h.z - b.z);
  expect(gap).toBeLessThan(1.0);
  expect(gap).toBeGreaterThanOrEqual(0.6);
  ses.dispose();
});

test('the hero stops: the crate stops within 0.15 m', async () => {
  const { ses, b, h, dx, dz } = await atProp(0.8);
  for (let i = 0; i < 60; i++) walk(ses, h, dx * 4, dz * 4);
  const at: [number, number] = [b.x, b.z];
  for (let i = 0; i < 60; i++) walk(ses, h, 0, 0);
  expect(movedFrom(b, at)).toBeLessThan(0.15);
  for (let i = 0; i < 180 && b.state !== 'loose'; i++) walk(ses, h, 0, 0);
  expect(b.state).toBe('loose');
  ses.dispose();
});

test('the big crate does not move by walking', async () => {
  const { ses, b, h, dx, dz, at } = await atProp(1.3);
  for (let i = 0; i < 120; i++) walk(ses, h, dx * 4, dz * 4);
  expect(movedFrom(b, at)).toBeLessThan(0.1);
  ses.dispose();
});

test('the barrel is pushed', async () => {
  const { ses, b, h, at } = await atProp(0.9);
  for (let i = 0; i < 120; i++) steer(ses, h, b);
  expect(movedFrom(b, at)).toBeGreaterThan(1.0);
  ses.dispose();
});

test('no hero given: nothing is pushed', async () => {
  const { ses, b, h, dx, dz, at } = await atProp(0.8);
  for (let i = 0; i < 120; i++) walk(ses, h, dx * 4, dz * 4, undefined, false);
  expect(movedFrom(b, at)).toBeLessThan(0.05);
  ses.dispose();
});

test('a frame without the hero’s step does not push', async () => {
  const { ses, b, h, dx, dz, at } = await atProp(0.8);
  for (let i = 0; i < 20; i++) walk(ses, h, dx * 4, dz * 4);
  for (let i = 0; i < 110; i++) idle(ses, h);
  expect(movedFrom(b, at)).toBeLessThan(0.5);
  ses.dispose();
});

test('another player’s crate is not pushed', async () => {
  const { ses, b, h, dx, dz, at } = await atProp(0.8);
  for (let i = 0; i < 120; i++) {
    if (i % 20 === 0) ses.receive([ROCK_MSG.state, b.tier, b.ix, b.iz, 2, b.x, b.y, b.z, b.qx, b.qy, b.qz, b.qw, 0, 0, 0, 0, 0, 0]);
    walk(ses, h, dx * 4, dz * 4);
  }
  expect(movedFrom(b, at)).toBeLessThan(0.1);
  ses.dispose();
});

test('the hero on a crate that is shoved is carried with it; in the air over it, not', async () => {
  for (const up of [0, 1]) {
    const { ses, b, at } = await atProp(1.3);
    const feet = () => (up ? b.y + 0.65 + up : undefined);
    const h: Walker = { x: b.x + 0.2, y: b.y + 0.7 + up, z: b.z + 0.1, vx: 0, vz: 0, yaw: 0 };
    for (let i = 0; i < 30; i++) walk(ses, h, 0, 0, feet());
    const off = [h.x - b.x, h.z - b.z], was = [h.x, h.z];
    b.state = 'rolling'; b.vx = 3; b.vz = 0; b.still = 0;
    for (let i = 0; i < 60; i++) walk(ses, h, 0, 0, feet());
    expect(movedFrom(b, at)).toBeGreaterThan(0.15);
    if (up) expect([h.x, h.z]).toEqual(was);
    else expect(Math.hypot(h.x - b.x - off[0], h.z - b.z - off[1])).toBeLessThan(0.05);
    ses.dispose();
  }
});

test('a foe on a crate that is shoved is carried with it; one in the air over it, not; another player\'s body (placed by its own game, never stepped here), not', async () => {
  for (const kind of ['foe', 'air', 'other'] as const) {
    const { ses, b, h, at } = await atProp(1.3);
    // (the hero stands on the land 1.2 m off; the foe on the crate, or 1 m over it)
    const up = kind === 'air' ? 1 : 0, feet = () => (up ? b.y + 0.65 + up : undefined);
    const f: Walker = { x: b.x + 0.2, y: b.y + 0.7 + up, z: b.z + 0.1, vx: 0, vz: 0, yaw: 0 };
    /** One frame: the foe stepped among the rocks as combat steps it (the other player's body is not), then the session with the hero and it. */
    const frame = () => {
      if (kind !== 'other') { const floor = collideRocks(f, feet() ?? f.y, SEED, 0.35, 0.5, 1.7, HERO.walkSlope); f.y = feet() ?? Math.max(E(f.x, f.z), floor) + PLAYER.groundBias; }
      ses.frame(DT, h.x, h.y, h.z, h, [f]);
      for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') ses.stepRock(r, DT);
    };
    for (let i = 0; i < 30; i++) frame();
    const off = [f.x - b.x, f.z - b.z], was = [f.x, f.z];
    b.state = 'rolling'; b.vx = 3; b.vz = 0; b.still = 0;
    for (let i = 0; i < 60; i++) frame();
    // (the other player's capsule, not marked as standing on it, rubs its top: 0.13 m where the others let it go 0.16)
    expect(movedFrom(b, at)).toBeGreaterThan(0.1);
    if (kind === 'foe') expect(Math.hypot(f.x - b.x - off[0], f.z - b.z - off[1])).toBeLessThan(0.05);
    else expect([f.x, f.z]).toEqual(was);
    ses.dispose();
  }
});

test('in the combat world a foe standing on a crate that moves rides it, its feet on its top, and is not knocked down', async () => {
  for (const how of ['driven', 'shoved'] as const) {
    const { ses, b, at } = await atProp(1.3);
    // (the hero 30 m off, out of the foe's sight; the foe set on the crate's top)
    const w = new CombatWorld(createHeroState(b.x + 30, b.z, 0, SEED), SEED), inp = createCombatInput();
    w.campsOn = false;
    w.rockPhysics = ses;
    const fo = w.spawnFoe(0, b.x + 0.2, b.z + 0.1, 0)!;
    /** The crate's top under the foe; one frame, the foe idle where it stands (its stroll's goal kept under it). */
    const top = () => rockTopAt(b, fo.body.x, fo.body.z), step = async () => { fo.goalX = fo.body.x; fo.goalZ = fo.body.z; w.step(DT, inp); await Promise.resolve(); };
    fo.body.y = top() + PLAYER.groundBias; fo.body.vy = 0;
    for (let i = 0; i < 30; i++) await step();
    const off = [fo.body.x - b.x, fo.body.z - b.z], on0 = fo.body.y - PLAYER.groundBias - top(), hp = fo.hp;
    // (driven along at 1 m/s for 2 s, as a cart hauled at a walk; or shoved once at 3 m/s, over STONE.rollHarm: before
    // the foe rode, the crate went from under it and then bowled it over, knocked down within 10 frames)
    let most = 0;
    if (how === 'shoved') { b.state = 'rolling'; b.vx = 3; b.vz = 0; b.still = 0; }
    for (let i = 0; i < 120; i++) {
      if (how === 'driven') { b.state = 'rolling'; b.vx = 1; b.vz = 0; b.still = 0; }
      await step();
      most = Math.max(most, Math.abs(fo.body.y - PLAYER.groundBias - top() - on0));
    }
    const slid = Math.hypot(fo.body.x - b.x - off[0], fo.body.z - b.z - off[1]);
    console.log(`a foe on a crate ${how === 'driven' ? 'driven at 1 m/s for 2 s' : 'shoved at 3 m/s'}: the crate went ${movedFrom(b, at).toFixed(2)} m, the foe ${slid.toFixed(3)} m off where it stood on it, its feet ${on0.toFixed(3)} m over its top under its middle before (the crate leans), at most ${most.toFixed(3)} m more or less while it moved, its mind ${fo.mind}, its hp ${fo.hp} of ${hp}`);
    expect(movedFrom(b, at)).toBeGreaterThan(how === 'driven' ? 0.8 : 0.1);
    expect(fo.mind).toBe('idle');
    expect(fo.hp).toBe(hp);
    expect(slid).toBeLessThan(0.1);
    expect(most).toBeLessThan(0.1);
    ses.dispose();
  }
}, 60000);

test('backing into a crate (facing away from it) does not push it', async () => {
  const { ses, b, h, dx, dz, at } = await atProp(0.8);
  h.face = Math.atan2(-dx, -dz);
  for (let i = 0; i < 120; i++) walk(ses, h, dx * 4, dz * 4);
  expect(movedFrom(b, at)).toBeLessThan(0.05);
  expect(ses.pushing).toBe(false);
  ses.dispose();
});

test('walking into a boulder or a rolling stone is no push: the hero is not slowed and the stone is not kicked', async () => {
  const { ses } = await sessionAndRock();
  const near: RockBody[] = [];
  let big: RockBody | undefined;
  for (let dx = -300; dx <= 300 && !big; dx += 6) for (let dz = -300; dz <= 300 && !big; dz += 6) big = rockBodiesNear(SPAWN.x + dx, SPAWN.z + dz, SEED, 1, near).find((r) => r.state === 'ground' && r.tier >= 2);
  expect(big).toBeDefined();
  const h: Walker = { x: big!.x - big!.reach - 0.5, y: E(big!.x - big!.reach - 0.5, big!.z) + PLAYER.groundBias, z: big!.z, vx: 0, vz: 0, yaw: 0 };
  let met = false;
  let touched = false;
  for (let i = 0; i < 60; i++) { h.vx = 4; h.vz = 0; h.x += 4 * DT; h.yaw = Math.PI / 2; collideRocks(h, h.y, SEED, 0.35, 0.5, 1.7, HERO.walkSlope); touched ||= rockMeet(h)!.wall === big; ses.frame(DT, h.x, h.y, h.z, h); met ||= ses.pushing; }
  expect(touched).toBe(true);
  expect(met).toBe(false);
  ses.dispose();
});

test('the real hero walks into a crate: with the session it pushes it and does not climb; without one it climbs as before', async () => {
  for (const on of [true, false]) {
    const { ses, camp } = await campSession(180);
    const b = propsNow().find((r) => Math.abs(r.size - 0.8) < 0.01)!;
    const d = Math.hypot(b.x - camp.x, b.z - camp.z), dx = (b.x - camp.x) / d, dz = (b.z - camp.z) / d, yaw = Math.atan2(dx, dz);
    const at: [number, number] = [b.x, b.z];
    const hero = createHeroState(b.x - dx * 1.5, b.z - dz * 1.5, yaw, SEED);
    const w = new CombatWorld(hero, SEED), inp = createCombatInput();
    w.campsOn = false;
    // (making the world empties the free list; the session puts its crates back, without one the test does)
    if (on) w.rockPhysics = ses; else addFree(b, SEED);
    inp.camYaw = yaw; inp.forward = 1;
    let climbed = false;
    const acts = new Set<string>();
    for (let i = 0; i < 120; i++) { w.step(DT, inp); climbed ||= hero.move === 'climb'; acts.add(w.act); }
    expect(climbed).toBe(!on);
    // (the crate it walks ahead of it never strikes it)
    expect(w.health).toBe(COMBAT.hearts * 4);
    expect(acts.has('hurt') || acts.has('thrown')).toBe(false);
    if (on) expect(movedFrom(b, at)).toBeGreaterThan(0.8); else expect(movedFrom(b, at)).toBeLessThan(0.05);
    ses.dispose();
  }
});

test('a foe running at the hero through a crate pushes it ahead and does not climb it', async () => {
  const { ses, camp } = await campSession(180);
  const b = propsNow().find((r) => Math.abs(r.size - 0.8) < 0.01)!;
  const d = Math.hypot(b.x - camp.x, b.z - camp.z), dx = (b.x - camp.x) / d, dz = (b.z - camp.z) / d, yaw = Math.atan2(dx, dz);
  const at: [number, number] = [b.x, b.z];
  // (the hero 3.5 m beyond the crate, the foe 1.2 m short of it, on one line)
  const hero = createHeroState(b.x + dx * 3.5, b.z + dz * 3.5, yaw + Math.PI, SEED);
  const w = new CombatWorld(hero, SEED), inp = createCombatInput();
  w.campsOn = false;
  w.rockPhysics = ses;
  const f = w.spawnFoe(0, b.x - dx * 1.2, b.z - dz * 1.2, yaw)!;
  f.roused = true; f.mind = 'chase'; f.t = 0;
  let climbed = false, fastest = 0;
  for (let i = 0; i < 60; i++) {
    w.step(DT, inp);
    await Promise.resolve();
    climbed ||= f.body.move === 'climb';
    fastest = Math.max(fastest, Math.hypot(b.vx, b.vz));
  }
  const moved = movedFrom(b, at), ahead = (b.x - at[0]) * dx + (b.z - at[1]) * dz;
  console.log(`a foe ran into the 0.8 m crate for 1 s: it moved ${moved.toFixed(2)} m (${ahead.toFixed(2)} m on its way), at most ${fastest.toFixed(2)} m/s; the hero ${w.health} quarters`);
  expect(climbed).toBe(false);
  expect(ahead).toBeGreaterThan(0.4);
  expect(fastest).toBeLessThan(1.9);
  expect(w.health).toBe(COMBAT.hearts * 4);
  ses.dispose();
});

test('a crate thrown at the hero stops against the hero’s body', async () => {
  const { ses, b, h, dx, dz } = await atProp(0.8);
  // (the hero 2.5 m beyond the crate, facing it; the crate hurled at the hero's middle at 8 m/s)
  h.x = b.x + dx * 2.5; h.z = b.z + dz * 2.5; h.y = E(h.x, h.z) + PLAYER.groundBias; h.yaw = Math.atan2(-dx, -dz);
  b.y += 0.5; b.state = 'flying'; b.vx = 8 * dx; b.vy = 1.5; b.vz = 8 * dz; b.still = 0;
  let beyond = -Infinity;
  for (let i = 0; i < 90; i++) { idle(ses, h); beyond = Math.max(beyond, (b.x - h.x) * dx + (b.z - h.z) * dz); }
  console.log(`a crate hurled at a standing hero at 8 m/s: its middle came ${beyond.toFixed(2)} m past the hero's (− short of it), it rests ${Math.hypot(b.x - h.x, b.z - h.z).toFixed(2)} m from them`);
  expect(beyond).toBeLessThan(-0.4);
  ses.dispose();
});

/** The camp barrel at rest, and a hero 3 m beyond it on the far side from the fire, facing the fire. */
async function heroByBarrel() {
  const { ses, camp } = await campSession(4);
  const barrel = propsNow().find((r) => Math.abs(r.size - 0.9) < 0.01)!;
  expect(barrel).toBeDefined();
  const d = Math.hypot(barrel.x - camp.x, barrel.z - camp.z), ux = (barrel.x - camp.x) / d, uz = (barrel.z - camp.z) / d;
  const hero = createHeroState(barrel.x + ux * 3, barrel.z + uz * 3, Math.atan2(-ux, -uz), SEED);
  const w = new CombatWorld(hero, SEED), inp = createCombatInput(), rig = createHeroRig();
  w.campsOn = false;
  w.rockPhysics = ses;
  inp.camYaw = hero.yaw;
  updateHeroRig(rig, hero, DT, w.pose);
  w.heroLocal = rig.local;
  const frame = async () => { w.step(DT, inp); updateHeroRig(rig, w.hero, w.heroDt, w.pose); await Promise.resolve(); };
  return { ses, w, hero, barrel, ux, uz, frame };
}

test('another player’s barrel, flying at the hero, throws it', async () => {
  const { ses, w, hero, barrel, ux, uz, frame } = await heroByBarrel();
  // (a peer streams its object: from 2.5 m off, its middle 1 m over the land, coming on at 8 m/s)
  for (let i = 0; i < 40 && w.act !== 'thrown'; i++) {
    const x = hero.x - ux * (2.5 - 8 * DT * i), z = hero.z - uz * (2.5 - 8 * DT * i);
    ses.receive(msg(barrel, 0, x, E(x, z) + 1 - barrel.roll, z, [8 * ux, 0, 8 * uz, 0, 0, 0]));
    await frame();
  }
  expect(barrel.struck).toBe(0xffffffff);
  expect(w.act).toBe('thrown');
  expect(w.health).toBe(COMBAT.hearts * 4 - 2);
  ses.dispose();
});

test('this game’s barrel hurled at the hero in the engine throws it, and the engine keeps its lost speed', async () => {
  const { ses, w, barrel, ux, uz, frame } = await heroByBarrel();
  // (thrown: off the land, so it flies the 3 m rather than sliding to a stop on them)
  barrel.y += 0.6; barrel.state = 'flying'; barrel.vx = 8 * ux; barrel.vy = 3; barrel.vz = 8 * uz; barrel.still = 0; barrel.struck = 0;
  for (let i = 0; i < 40 && w.act !== 'thrown'; i++) await frame();
  expect(w.act).toBe('thrown');
  await frame(); await frame();
  expect(Math.hypot(barrel.vx, barrel.vy, barrel.vz)).toBeLessThan(5);
  ses.dispose();
});
