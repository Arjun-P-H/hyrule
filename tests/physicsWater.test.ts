/**
 * Water (docs/PHYSICS.md, "Water"): through a real session on a lake and a river near the camp, wood floats (and drifts
 * with a current) and stone sinks.
 */
import { beforeAll, expect, test } from 'bun:test';
import { elevation, lastFlow, lastIce, lastLava, surfaceAt } from '../src/lib/terrainMath';
import { CHUNK_SIZE, DEFAULT_SEED as SEED, HERO, PLAYER } from '../src/lib/constants';
import { spawnCamp } from '../src/lib/combat/foes';
import { PROP_TIER, ROCK_PROP_KIND } from '../src/lib/rocks/tiers';
import { ROCK_KINDS } from '../src/lib/rocks/models';
import { addFree, collideRocks, createRockFrame, dropRock, freeRocks, looseBody, packRocks, resetRocks, type RockBody } from '../src/lib/rocks/field';
import { PHYS, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { BURN, PhysicsSession } from '../src/lib/physics/session';
import { createHeroState, heroPushes, placeHero } from '../src/lib/hero/locomotion';
import { createHeroRig, updateHeroRig } from '../src/lib/hero/rig';
import { CombatWorld, createCombatInput } from '../src/lib/combat/world';

const DT = PHYS.dt, E = (x: number, z: number) => elevation(x, z, SEED, 0);
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

const camp = spawnCamp(SEED)!;
/**
 * The first place over 2 m under water on rays out from the camp (the land's own numbers: the same every run): still
 * water 6 m round (a lake), or water flowing (a river).
 */
function site(still: boolean): [number, number, number, number] {
  const out: [number, number] = [0, 0], deep = (x: number, z: number, d: number) => {
    const [land, water] = surfaceAt(x, z, SEED, out);
    return water > land + d && !lastIce() && lastLava() <= 0 && (lastFlow()[2] === 0) === still;
  };
  for (let r = 10; r <= 4000; r += 10) for (let a = 0; a < 32; a++) {
    const x = camp.x + r * Math.cos(a * Math.PI / 16), z = camp.z + r * Math.sin(a * Math.PI / 16);
    if (deep(x, z, 2) && (!still || [[6, 0], [-6, 0], [0, 6], [0, -6]].every(([dx, dz]) => deep(x + dx, z + dz, 1.5)))) return [x, z, ...surfaceAt(x, z, SEED, out)];
  }
  throw new Error('no such water within 4 km of the camp');
}
const [LX, LZ, LAND, WATER] = site(true), [RX, RZ] = site(false);

/** A session on the lake (or at x, z), its window there. What it says went into the water leaves play, as combat/world.ts does it. */
async function lake(x = LX, z = LZ): Promise<{ ses: PhysicsSession; run(n: number, each?: () => void): Promise<string[]> }> {
  resetRocks();
  const y = surfaceAt(x, z, SEED, [0, 0])[1];
  const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), x, y, z);
  const run = async (n: number, each?: () => void) => {
    const log: string[] = [];
    for (let i = 0; i < n; i++) {
      ses.frame(DT, x, y, z);
      for (const r of freeRocks()) {
        if (r.state !== 'flying' && r.state !== 'rolling') continue;
        const what = ses.stepRock(r, DT);
        if (what === 'water') { log.push('water'); dropRock(r); }
      }
      each?.();
      await Promise.resolve();
    }
    return log;
  };
  await run(30);
  expect(ses.world.windowHolds(x, z)).toBe(true);
  return { ses, run };
}
let n = 0;
/** A thing let fall from 2 m over the water. */
function fall(tier: number, kind: number, size: number, x = LX, z = LZ): RockBody {
  const b = looseBody(tier, 9000, 74000 + n++, kind, size, 0.5);
  b.x = x; b.z = z; b.y = surfaceAt(x, z, SEED, [0, 0])[1] + 2;
  b.state = 'flying'; b.still = 0;
  addFree(b, SEED);
  return b;
}

for (const [name, kind, size] of [['crate', ROCK_PROP_KIND, 0.8], ['barrel', ROCK_KINDS.indexOf('barrel'), 0.9]] as const) {
  test(`a ${name} let fall into a lake bobs up and comes to rest floating at the water line`, async () => {
    const { ses, run } = await lake();
    const b = fall(PROP_TIER, kind, size);
    let low = Infinity, at = -1, f = 0;
    const log = await run(900, () => { f++; low = Math.min(low, b.y); if (at < 0 && b.state === 'loose') at = f; });
    console.log(`${name}: lake ${(WATER - LAND).toFixed(2)} m deep; went down to ${(low - WATER).toFixed(2)} m, rests ${(b.y - WATER).toFixed(2)} m from the water line (reach ${b.reach.toFixed(2)}) after ${(at / 60).toFixed(1)} s`);
    expect(log).toEqual([]);
    expect(freeRocks()).toContain(b);
    expect(b.state).toBe('loose');
    // (it went under further than where it floats, and came up)
    expect(low).toBeLessThan(b.y - 0.1);
    expect(Math.abs(b.y - WATER)).toBeLessThan(b.reach);
    expect(b.y - b.reach).toBeGreaterThan(LAND + 0.2);
    ses.dispose();
  }, 30000);
}

test('a crate floating asleep, shoved, drifts off and comes to rest floating again', async () => {
  const { ses, run } = await lake();
  const b = fall(PROP_TIER, ROCK_PROP_KIND, 0.8);
  await run(600);
  expect(b.state).toBe('loose');
  const x0 = b.x;
  // (as the game shoves a thing: moving again, at 2 m/s)
  b.state = 'flying'; b.still = 0; b.vx = 2;
  let woke = false;
  const log = await run(600, () => { woke ||= ses.world.isActive(ses['rocks'].handle(b)!); });
  expect(log).toEqual([]);
  expect(woke).toBe(true);
  expect(b.x - x0).toBeGreaterThan(0.3);
  // (b.state was set 'flying' above; the engine has moved it on since)
  expect(b.state as string).toBe('loose');
  expect(Math.abs(b.y - WATER)).toBeLessThan(b.reach);
  ses.dispose();
}, 30000);

test('a stone let fall into a lake still sinks: told so, out of play', async () => {
  const { ses, run } = await lake();
  const b = fall(1, ROCK_KINDS.indexOf('stone'), 0.3);
  const log = await run(240);
  expect(log).toEqual(['water']);
  expect(freeRocks()).not.toContain(b);
  ses.dispose();
}, 30000);

test('a crate let fall into a river is carried downstream by the current, afloat (Jolt\'s fluid velocity)', async () => {
  const out: [number, number] = [0, 0], [land, water] = surfaceAt(RX, RZ, SEED, out), [fx, fz, speed] = lastFlow();
  expect(water - land).toBeGreaterThan(1.5);
  expect(speed).toBeGreaterThan(0.5);
  const { ses, run } = await lake(RX, RZ);
  const b = fall(PROP_TIER, ROCK_PROP_KIND, 0.8, RX, RZ);
  let lowest = Infinity, highest = -Infinity;
  const log = await run(300, () => {
    if (ses['rocks'].handle(b) === undefined) return;
    const w = surfaceAt(b.x, b.z, SEED, out)[1];
    lowest = Math.min(lowest, b.y - w); highest = Math.max(highest, b.y - w);
  });
  const down = (b.x - RX) * fx + (b.z - RZ) * fz;
  console.log(`river: ${(water - land).toFixed(2)} m deep, flows ${speed.toFixed(2)} m/s; the crate went ${down.toFixed(2)} m downstream in 5 s, rode ${lowest.toFixed(2)}..${highest.toFixed(2)} m about the water line`);
  expect(log).toEqual([]);
  expect(freeRocks()).toContain(b);
  expect(down).toBeGreaterThan(3);
  expect(Math.abs(b.y - surfaceAt(b.x, b.z, SEED, out)[1])).toBeLessThan(b.reach);
  ses.dispose();
}, 30000);

test('a crate asleep on a lake is drawn bobbing on the water, and stays asleep where it lies', async () => {
  const { ses, run } = await lake();
  const b = fall(PROP_TIER, ROCK_PROP_KIND, 0.8);
  await run(600);
  expect(b.state).toBe('loose');
  const y = b.y, frame = createRockFrame(), drawn: number[] = [];
  for (let t = 0; t < 3; t += 0.1) {
    const f = new Float32Array(packRocks(b.x, b.z, frame, t).list), u = new Uint32Array(frame.list);
    // (the crate's own entry, the nearest of its kind to where it lies: a lake's sail raft may be drawn after it)
    let i = -1, best = Infinity;
    for (let j = 0; j < frame.nList; j++) {
      const d = Math.hypot(f[j * 16] - (b.x - Math.floor(b.x / CHUNK_SIZE) * CHUNK_SIZE), f[j * 16 + 2] - (b.z - Math.floor(b.z / CHUNK_SIZE) * CHUNK_SIZE));
      if (u[j * 16 + 13] === b.kind && d < best) { best = d; i = j; }
    }
    expect(best).toBeLessThan(0.01);
    drawn.push(f[i * 16 + 1]);
  }
  const range = Math.max(...drawn) - Math.min(...drawn);
  console.log(`lake bob: drawn ${range.toFixed(3)} m up and down over 3 s`);
  expect(range).toBeGreaterThan(0.04);
  expect(range).toBeLessThan(0.15);
  expect(b.y).toBe(y);
  ses.dispose();
}, 30000);

test('a crate drifting down a river keeps bobbing on it (the engine\'s buoyancy on a moving surface)', async () => {
  const { ses, run } = await lake(RX, RZ);
  const b = fall(PROP_TIER, ROCK_PROP_KIND, 0.8, RX, RZ);
  await run(420);
  const out: [number, number] = [0, 0], rel: number[] = [];
  await run(150, () => { if (ses['rocks'].handle(b) !== undefined) rel.push(b.y - surfaceAt(b.x, b.z, SEED, out)[1]); });
  const range = Math.max(...rel) - Math.min(...rel);
  console.log(`river bob: ${range.toFixed(3)} m up and down over the last 2.5 s`);
  expect(rel.length).toBe(150);
  expect(range).toBeGreaterThan(0.03);
  expect(range).toBeLessThan(0.3);
  ses.dispose();
}, 30000);

/** A stand-in hero (as tests/physicsSession.test.ts's walker): stands where it is, on what is under it, one frame. */
type Stander = { x: number; y: number; z: number; vx: number; vz: number; yaw: number };
function stand(ses: PhysicsSession, h: Stander): void {
  const floor = collideRocks(h, h.y, SEED, 0.35, 0.5, 1.7, HERO.walkSlope);
  h.y = Math.max(E(h.x, h.z), floor) + PLAYER.groundBias;
  ses.frame(DT, h.x, h.y, h.z, h);
  for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') ses.stepRock(r, DT);
}

test('the hero standing on a floating crate presses it lower in the water, and it holds them up', async () => {
  const { ses, run } = await lake();
  const b = fall(PROP_TIER, ROCK_PROP_KIND, 0.8);
  await run(600);
  expect(b.state).toBe('loose');
  const y0 = b.y, h: Stander = { x: b.x, y: b.y + b.height, z: b.z, vx: 0, vz: 0, yaw: 0 };
  let woke = false;
  for (let i = 0; i < 300; i++) { stand(ses, h); woke ||= ses.world.isActive(ses['rocks'].handle(b)!); }
  console.log(`weight: crate ${ses.world.mass(ses['rocks'].handle(b)!).toFixed(0)} kg; ${(y0 - WATER).toFixed(2)} m from the water line alone, ${(b.y - WATER).toFixed(2)} m with the hero on it (feet ${(h.y - WATER).toFixed(2)} m)`);
  expect(woke).toBe(true);
  expect(freeRocks()).toContain(b);
  expect(b.y).toBeLessThan(y0 - 0.05);
  // (afloat still, and the hero on it, over the water)
  expect(b.y - WATER).toBeGreaterThan(-b.reach);
  expect(h.y).toBeGreaterThan(WATER);
  expect(Math.hypot(h.x - b.x, h.z - b.z)).toBeLessThan(0.5);
  ses.dispose();
}, 30000);

/** The real game on the lake: its world (made first: it empties the free list), a crate floating at rest, the hero swimming `back` m west of it facing it. */
async function swimmer(back: number) {
  const { ses, run } = await lake();
  const s = createHeroState(LX - back, LZ, Math.PI / 2, SEED);
  const w = new CombatWorld(s, SEED), inp = createCombatInput(), rig = createHeroRig();
  w.campsOn = false;
  w.rockPhysics = ses;
  const b = fall(PROP_TIER, ROCK_PROP_KIND, 0.8);
  await run(600);
  expect(b.state).toBe('loose');
  placeHero(s, LX - back, WATER - HERO.swimFloat, LZ, 0, 0, 0, Math.PI / 2, SEED);
  expect(s.move).toBe('swim');
  inp.camYaw = Math.PI / 2;
  updateHeroRig(rig, s, DT, w.pose);
  w.heroLocal = rig.local;
  const play = async (n: number, each: (i: number) => void) => {
    for (let i = 0; i < n; i++) { each(i); w.step(DT, inp); updateHeroRig(rig, w.hero, w.heroDt, w.pose); await Promise.resolve(); }
  };
  return { ses, s, w, inp, b, play };
}

test('the hero swimming into a floating crate pushes it across the water', async () => {
  const { ses, s, inp, b, play } = await swimmer(2.5);
  const x0 = b.x;
  try { await play(300, () => { inp.forward = 1; }); } finally { heroPushes.on = false; }
  console.log(`swim push: the crate went ${(b.x - x0).toFixed(2)} m; the hero ${s.move} ${(b.x - s.x).toFixed(2)} m behind it`);
  expect(s.move).toBe('swim');
  expect(b.x - x0).toBeGreaterThan(1);
  expect(Math.abs(b.y - WATER)).toBeLessThan(b.reach);
  ses.dispose();
}, 30000);

test('the hero swimming beside a floating crate climbs on to it with a jump, and stands on it afloat', async () => {
  const { ses, s, inp, b, play } = await swimmer(1.2);
  try {
    await play(240, (i) => { inp.forward = i < 20 ? 1 : 0; inp.jump = i >= 20 && i < 26; });
  } finally { heroPushes.on = false; }
  console.log(`swim climb: the hero ${s.move}, feet ${(s.y - WATER).toFixed(2)} m over the water, ${Math.hypot(s.x - b.x, s.z - b.z).toFixed(2)} m from the crate's middle`);
  expect(s.move).toBe('ground');
  expect(s.y).toBeGreaterThan(WATER);
  expect(Math.hypot(s.x - b.x, s.z - b.z)).toBeLessThan(0.6);
  expect(b.y).toBeLessThan(WATER);
  ses.dispose();
}, 30000);

/** This player's cart made on the dry land by the lake (the first place on rays out from it where it can stand), then let fall whole on to the water at (x, z). */
function raft(ses: PhysicsSession, x = LX, z = LZ): readonly RockBody[] {
  let made = false;
  for (let r = 8; r <= 60 && !made; r += 2) for (let a = 0; a < 16 && !made; a++) {
    const hx = x + r * Math.cos(a * Math.PI / 8), hz = z + r * Math.sin(a * Math.PI / 8);
    if (!ses.world.windowHolds(hx, hz)) continue;
    made = ses.cart({ x: hx, y: E(hx, hz) + PLAYER.groundBias, z: hz, yaw: a * Math.PI / 8 });
  }
  expect(made).toBe(true);
  const parts = ses.carted, deck = parts[0], dx = x - deck.x, dz = z - deck.z, dy = surfaceAt(x, z, SEED, [0, 0])[1] + 0.6 - deck.y;
  for (const b of parts) { b.x += dx; b.y += dy; b.z += dz; b.vx = b.vy = b.vz = b.wx = b.wy = b.wz = 0; b.state = 'flying'; b.still = 0; }
  return parts;
}

test('the cart let down on a lake floats whole as a raft, and holds up the hero standing on its deck', async () => {
  const { ses, run } = await lake();
  const parts = raft(ses), deck = parts[0];
  const log = await run(600);
  expect(log).toEqual([]);
  for (const b of parts) expect(freeRocks()).toContain(b);
  const y0 = deck.y;
  console.log(`raft: deck ${(y0 - WATER).toFixed(2)} m from the water line, upright ${(1 - 2 * (deck.qx ** 2 + deck.qz ** 2)).toFixed(2)}`);
  expect(deck.afloat).toBe(true);
  expect(Math.abs(y0 - WATER)).toBeLessThan(0.5);
  const h: Stander = { x: deck.x, y: deck.y + 0.5, z: deck.z, vx: 0, vz: 0, yaw: 0 };
  for (let i = 0; i < 300; i++) stand(ses, h);
  console.log(`raft: with the hero on it the deck is ${(deck.y - WATER).toFixed(2)} m from the water line (feet ${(h.y - WATER).toFixed(2)} m)`);
  for (const b of parts) expect(freeRocks()).toContain(b);
  expect(deck.y).toBeLessThan(y0 - 0.01);
  expect(h.y).toBeGreaterThan(WATER);
  expect(Math.hypot(h.x - deck.x, h.z - deck.z)).toBeLessThan(0.8);
  ses.dispose();
}, 30000);

test('the hero standing on the cart afloat on a river rides it downstream, kept up out of the water', async () => {
  const { ses, run } = await lake(RX, RZ);
  const s = createHeroState(RX, RZ, 0, SEED);
  const w = new CombatWorld(s, SEED), inp = createCombatInput(), rig = createHeroRig();
  w.campsOn = false;
  w.rockPhysics = ses;
  const deck = raft(ses, RX, RZ)[0];
  await run(120);
  expect(deck.afloat).toBe(true);
  placeHero(s, deck.x, deck.y + 0.5, deck.z, 0, 0, 0, 0, SEED);
  updateHeroRig(rig, s, DT, w.pose);
  w.heroLocal = rig.local;
  const out: [number, number] = [0, 0], [fx, fz] = (surfaceAt(RX, RZ, SEED, out), lastFlow()), x0 = s.x, z0 = s.z;
  let wet = 0;
  try {
    for (let i = 0; i < 240; i++) {
      w.step(DT, inp); updateHeroRig(rig, w.hero, w.heroDt, w.pose);
      if (s.move === 'swim') wet++;
      await Promise.resolve();
    }
  } finally { heroPushes.on = false; }
  const down = (s.x - x0) * fx + (s.z - z0) * fz;
  console.log(`river raft: the hero ${s.move}, rode ${down.toFixed(2)} m downstream in 4 s, ${Math.hypot(s.x - deck.x, s.z - deck.z).toFixed(2)} m from the deck's middle, feet ${(s.y - surfaceAt(s.x, s.z, SEED, out)[1]).toFixed(2)} m over the water; swam ${wet} frames`);
  expect(wet).toBe(0);
  expect(s.move).toBe('ground');
  expect(down).toBeGreaterThan(2);
  expect(Math.hypot(s.x - deck.x, s.z - deck.z)).toBeLessThan(0.8);
  ses.dispose();
}, 30000);

test('the cart made by a hero swimming on the lake appears afloat before them, and floats whole as a raft', async () => {
  const { ses, run } = await lake();
  const hero = { x: LX - 2.4, y: WATER - HERO.swimFloat, z: LZ, yaw: Math.PI / 2 };
  expect(ses.cart(hero)).toBe(true);
  const parts = ses.carted, deck = parts[0];
  console.log(`made afloat: deck appeared ${(deck.y - WATER).toFixed(2)} m from the water line, ${Math.hypot(deck.x - LX, deck.z - LZ).toFixed(2)} m from where the hero faced`);
  expect(Math.hypot(deck.x - LX, deck.z - LZ)).toBeLessThan(0.1);
  expect(Math.abs(deck.y - WATER)).toBeLessThan(0.5);
  const log = await run(600);
  console.log(`made afloat: after 10 s the deck is ${(deck.y - WATER).toFixed(2)} m from the water line, upright ${(1 - 2 * (deck.qx ** 2 + deck.qz ** 2)).toFixed(2)}`);
  expect(log).toEqual([]);
  for (const b of parts) expect(freeRocks()).toContain(b);
  expect(deck.afloat).toBe(true);
  expect(Math.abs(deck.y - WATER)).toBeLessThan(0.5);
  expect(1 - 2 * (deck.qx ** 2 + deck.qz ** 2)).toBeGreaterThan(0.9);
  ses.dispose();
}, 30000);

test('a burning crate let fall into a lake is put out, and floats on unbroken', async () => {
  const { ses, run } = await lake();
  const b = fall(PROP_TIER, ROCK_PROP_KIND, 0.8);
  await run(1);
  expect(ses.ignite(b.x, b.y, b.z, 0.1)).toBe(true);
  expect(await run(Math.ceil(BURN.time / DT) + 60)).toEqual([]);
  expect(freeRocks()).toContain(b);
  expect(b.burn).toBeGreaterThan(0);
  expect(b.burn).toBeLessThan(0.5);
  console.log(`put out in the lake, ${(100 * b.burn).toFixed(0)} % burnt`);
  ses.dispose();
});
