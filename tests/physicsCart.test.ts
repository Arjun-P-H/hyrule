/**
 * The hand cart (docs/PHYSICS.md, "Carts"): through a real session on the flattest ground near the spawn camp.
 */
import { beforeAll, expect, test } from 'bun:test';
import { elevation, lastLava, surfaceAt, waterLevel } from '../src/lib/terrainMath';
import { COMBAT, DEFAULT_SEED as SEED, HERO, HORSE, PLAYER } from '../src/lib/constants';
import { CombatWorld, createCombatInput } from '../src/lib/combat/world';
import { createHeroState, heroPushes, placeHero } from '../src/lib/hero/locomotion';
import { createHeroRig, updateHeroRig } from '../src/lib/hero/rig';
import { spawnCamp } from '../src/lib/combat/foes';
import { PROP_TIER } from '../src/lib/rocks/tiers';
import { ROCK_MSG, collideRocks, freeRocks, resetRocks, ropeLines, type RockBody } from '../src/lib/rocks/field';
import { trunksNear } from '../src/lib/forest/collision';
import { PHYS, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';

const DT = PHYS.dt, E = (x: number, z: number) => elevation(x, z, SEED, 0);
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

const camp = spawnCamp(SEED)!;
/** Level ground: within 6 m every height within 7 cm of the middle's, dry, the same every run. */
const F = (() => {
  for (let r = 20; r <= 400; r += 10) for (let k = 0; k < 24; k++) {
    const a = k * Math.PI / 12, x = camp.x + Math.sin(a) * r, z = camp.z + Math.cos(a) * r;
    let worst = 0;
    for (let i = -6; i <= 6; i += 1.5) for (let j = -6; j <= 6; j += 1.5) worst = Math.max(worst, Math.abs(E(x + i, z + j) - E(x, z)));
    if (worst < 0.07 && E(x, z) > waterLevel(x, z, SEED) + 0.5) return { x, z, y: E(x, z) };
  }
  throw new Error('no level ground within 400 m of the camp');
})();
/** The way from F with no trunk within 2.5 m of the 12 m ahead. */
const YAW = (() => {
  const trunks = trunksNear(F.x, F.z, SEED, [], false);
  for (let k = 0; k < 16; k++) {
    const yaw = k * Math.PI / 8, s = Math.sin(yaw), c = Math.cos(yaw);
    if (trunks.every((t) => { const u = (t.x - F.x) * s + (t.z - F.z) * c, v = (t.x - F.x) * c - (t.z - F.z) * s; return u < -4 || u > 14 || Math.abs(v) > 2.5; })) return yaw;
  }
  throw new Error('no clear way on the level ground');
})();
const SX = Math.sin(YAW), CZ = Math.cos(YAW);

async function step(ses: PhysicsSession, n: number): Promise<void> {
  for (let i = 0; i < n; i++) {
    ses.frame(DT, F.x, F.y, F.z);
    const free = freeRocks();
    for (let k = free.length - 1; k >= 0; k--) if (free[k].state === 'flying' || free[k].state === 'rolling') ses.stepRock(free[k], DT);
    await Promise.resolve();
  }
}
const moving = (bs: readonly RockBody[]) => bs.some((b) => b.state === 'flying' || b.state === 'rolling');
async function rested(ses: PhysicsSession, bs: readonly RockBody[], most = 1200): Promise<void> {
  for (let i = 0; i < most && (i < 5 || moving(bs)); i++) await step(ses, 1);
  expect(moving(bs)).toBe(false);
}
/** A hero `d` m along the way from F (standing behind where the cart will be), facing along it. */
const hero = (d = 0) => ({ x: F.x + SX * d, y: E(F.x + SX * d, F.z + CZ * d) + PLAYER.groundBias, z: F.z + CZ * d, yaw: YAW });
async function scene(): Promise<{ ses: PhysicsSession }> {
  resetRocks();
  const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), F.x, F.y, F.z);
  await step(ses, 60);
  return { ses };
}
/** A session with the cart at rest before a hero at F. */
async function carted(): Promise<{ ses: PhysicsSession; parts: readonly RockBody[]; deck: RockBody; wheels: RockBody[]; board: RockBody }> {
  const { ses } = await scene();
  expect(ses.cart(hero())).toBe(true);
  const parts = ses.carted;
  await step(ses, 5); await rested(ses, parts);
  return { ses, parts, deck: parts[0], wheels: parts.slice(1, 5), board: parts[5] };
}
const along = (b: { x: number; z: number }) => (b.x - F.x) * SX + (b.z - F.z) * CZ;
const up = (b: RockBody) => 1 - 2 * (b.qx * b.qx + b.qz * b.qz);
const shove = (bs: readonly RockBody[], v: number) => { for (const b of bs) { b.state = 'rolling'; b.vx = SX * v; b.vz = CZ * v; b.vy = 0; b.still = 0; } };
const pairs = (ses: PhysicsSession) => (ses as unknown as { stuck: { pairs: { a: RockBody; b: RockBody; kind: string }[] } }).stuck.pairs;
const apart = (a: RockBody, b: RockBody) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
/** b's engine body, if it has one. */
const body = (ses: PhysicsSession, b: RockBody) => (ses as unknown as { rocks: { handle(b: RockBody): number | undefined } }).rocks.handle(b);
/** The wheels riding on deck's engine wheels, in their order there. */
const onWheels = (ses: PhysicsSession, deck: RockBody) => (ses as unknown as { stuck: { decks: Map<RockBody, { on: RockBody[] }> } }).stuck.decks.get(deck)?.on ?? [];
/** Engine body h is set on wheels. */
const wheeled = (ses: PhysicsSession, h: number | undefined) => h !== undefined && (ses.world as unknown as { vehicles: Map<number, unknown> }).vehicles.has(h);
const let_go = (b: RockBody, x: number, y: number, z: number) => { b.x = x; b.y = y; b.z = z; b.vx = 0; b.vy = 0; b.vz = 0; b.wx = 0; b.wy = 0; b.wz = 0; b.state = 'flying'; b.still = 0; };

test('the cart appears before the hero: six objects, upright on its wheels, jointed, and it does not creep', async () => {
  const { ses, parts, deck, wheels, board } = await carted();
  expect(parts.length).toBe(6);
  for (const b of parts) { expect(freeRocks()).toContain(b); expect(b.tier).toBe(PROP_TIER); }
  expect(Math.abs(along(deck) - 2.4)).toBeLessThan(0.2);
  expect(up(deck)).toBeGreaterThan(0.99);
  expect(deck.y - E(deck.x, deck.z)).toBeGreaterThan(0.3); expect(deck.y - E(deck.x, deck.z)).toBeLessThan(0.5);
  for (const w of wheels) { expect(Math.abs(w.y - E(w.x, w.z) - 0.3)).toBeLessThan(0.06); expect(Math.abs(up(w))).toBeLessThan(0.05); }
  // (the board at the hero's end, standing)
  expect(along(board)).toBeLessThan(along(deck) - 0.6);
  expect(board.y).toBeGreaterThan(deck.y + 0.4);
  expect(ses.joints).toBe(5);
  // (its deck on the engine's wheels, its four wheels drawn where those are: no bodies of their own)
  expect(pairs(ses).filter((p) => p.kind === 'wheel').length).toBe(4);
  expect(onWheels(ses, deck)).toEqual(wheels);
  expect(wheeled(ses, body(ses, deck))).toBe(true);
  for (const w of wheels) expect(body(ses, w)).toBeUndefined();
  const at = parts.map((b) => [b.x, b.y, b.z]);
  await step(ses, 300);
  for (let i = 0; i < 6; i++) expect(Math.hypot(parts[i].x - at[i][0], parts[i].y - at[i][1], parts[i].z - at[i][2])).toBeLessThan(0.05);
  ses.dispose();
});

test('shoved, it rolls on well past where a crate stops, and comes to rest as one', async () => {
  const { ses, parts, deck, wheels } = await carted();
  const gaps = wheels.map((w) => apart(w, deck)), from = along(deck);
  // (wheel 0's turn about its axle: the angle of its model's x in the deck's up–forward plane, summed frame by frame)
  const spoke = () => {
    const w = wheels[0], d = deck, mx = [1 - 2 * (w.qy * w.qy + w.qz * w.qz), 2 * (w.qx * w.qy + w.qw * w.qz), 2 * (w.qx * w.qz - w.qw * w.qy)];
    const u = [2 * (d.qx * d.qy - d.qw * d.qz), 1 - 2 * (d.qx * d.qx + d.qz * d.qz), 2 * (d.qy * d.qz + d.qw * d.qx)], f = [2 * (d.qx * d.qz + d.qw * d.qy), 2 * (d.qy * d.qz - d.qw * d.qx), 1 - 2 * (d.qx * d.qx + d.qy * d.qy)];
    return Math.atan2(mx[0] * f[0] + mx[1] * f[1] + mx[2] * f[2], mx[0] * u[0] + mx[1] * u[1] + mx[2] * u[2]);
  };
  let a = spoke(), turned = 0;
  shove(parts, 3);
  for (let i = 0; i < 1200 && (i < 5 || moving(parts)); i++) { await step(ses, 1); const b = spoke(); turned += Math.atan2(Math.sin(b - a), Math.cos(b - a)); a = b; }
  expect(moving(parts)).toBe(false);
  const went = along(deck) - from;
  console.log(`the cart shoved at 3 m/s rolled ${went.toFixed(2)} m (a crate slides 0.41 m); wheel 0 turned ${Math.abs(turned).toFixed(2)} rad (${(went / 0.3).toFixed(2)} for its going)`);
  expect(Math.abs(Math.abs(turned) - went / 0.3)).toBeLessThan(0.15 * went / 0.3);
  expect(went).toBeGreaterThan(2);
  expect(went).toBeLessThan(12);
  expect(up(deck)).toBeGreaterThan(0.99);
  wheels.forEach((w, i) => expect(Math.abs(apart(w, deck) - gaps[i])).toBeLessThan(0.03));
  ses.dispose();
});

test('walked into at the board it goes with the hero, and stops soon after the hero does', async () => {
  const { ses, parts, deck } = await carted();
  const h = { ...hero(0.2), vx: 0, vz: 0 }, from = along(deck);
  const walk = (v: number) => {
    h.vx = SX * v; h.vz = CZ * v; h.x += h.vx * DT; h.z += h.vz * DT;
    const floor = collideRocks(h, h.y, SEED, 0.35, 0.5, 1.7, HERO.walkSlope);
    h.y = Math.max(E(h.x, h.z), floor) + PLAYER.groundBias;
    ses.frame(DT, h.x, h.y, h.z, h);
    for (const b of freeRocks()) if (b.state === 'flying' || b.state === 'rolling') ses.stepRock(b, DT);
  };
  for (let i = 0; i < 180; i++) walk(4);
  const pushed = along(deck) - from;
  expect(pushed).toBeGreaterThan(2);
  // (it does not run away from the hero, who stays behind the board)
  expect(along(deck) - along(h)).toBeLessThan(2.2);
  for (let i = 0; i < 600 && moving(parts); i++) walk(0);
  expect(moving(parts)).toBe(false);
  expect(along(deck) - from - pushed).toBeLessThan(2.5);
  console.log(`walked into for 3 s the cart went ${pushed.toFixed(2)} m, and ${(along(deck) - from - pushed).toFixed(2)} m more after the hero stopped`);
  ses.dispose();
});

test('a crate on the deck rides along; an armed one sticks to the deck or the board, never to a wheel', async () => {
  const { ses, parts, deck, wheels } = await carted();
  expect(ses.conjure(hero(-4))).toBe(true);
  const c = ses.conjured!;
  await step(ses, 5); await rested(ses, [c]);
  let_go(c, deck.x, deck.y + 0.7, deck.z);
  await step(ses, 5); await rested(ses, [c, ...parts]);
  expect(c.y - deck.y).toBeGreaterThan(0.4);
  const from = along(deck);
  shove(parts, 3);
  await step(ses, 5); await rested(ses, [c, ...parts]);
  expect(along(deck) - from).toBeGreaterThan(0.8);
  expect(Math.hypot(c.x - deck.x, c.z - deck.z)).toBeLessThan(0.35);
  expect(c.y - deck.y).toBeGreaterThan(0.4);
  // armed and put down on the deck again
  ses.stick(c);
  let_go(c, deck.x, deck.y + 0.7, deck.z);
  await step(ses, 5); await rested(ses, [c, ...parts]); await step(ses, 30);
  const mine = pairs(ses).filter((p) => p.a === c || p.b === c);
  expect(mine.length).toBeGreaterThanOrEqual(1);
  for (const p of mine) expect(wheels).not.toContain(p.a === c ? p.b : p.a);
  ses.dispose();
});

test('a second press moves all of it and leaves nothing behind; a lifted wheel is off the cart', async () => {
  const { ses, parts, wheels } = await carted();
  const n = freeRocks().length, old = parts.map((b) => [b.x, b.z]);
  expect(ses.cart(hero(8))).toBe(true);
  expect(ses.carted).toEqual(parts);
  await step(ses, 5); await rested(ses, parts);
  expect(freeRocks().length).toBe(n);
  for (const b of parts) { expect(Math.abs(along(b) - 10.4)).toBeLessThan(1.2); for (const o of old) expect(Math.hypot(b.x - o[0], b.z - o[1])).toBeGreaterThan(3); }
  expect(ses.joints).toBe(5);
  ses.outgoing(1e6);
  wheels[0].state = 'carried';
  await step(ses, 2);
  expect(ses.joints).toBe(4);
  expect(onWheels(ses, parts[0])).toEqual(wheels.slice(1));
  expect(ses.outgoing(2e6).filter((d) => d[4] === 5 && d[3] === wheels[0].iz).length).toBe(1);
  // (and no cart while a part is in the hands)
  expect(ses.cart(hero(0))).toBe(false);
  // (put down flat 2 m beside the cart, it is a barrel of its own: a body, come to rest on the land)
  const d = parts[0], x = d.x + CZ * 2, z = d.z - SX * 2;
  let_go(wheels[0], x, E(x, z) + 1, z);
  wheels[0].qx = 0; wheels[0].qy = 0; wheels[0].qz = 0; wheels[0].qw = 1;
  await step(ses, 5);
  expect(body(ses, wheels[0])).toBeDefined();
  await rested(ses, [wheels[0]]);
  expect(wheels[0].y - E(wheels[0].x, wheels[0].z)).toBeLessThan(0.5);
  ses.dispose();
});

test('refused where it could not stand: by a crate, on lava (on water it floats: tests/physicsWater.test.ts)', async () => {
  const { ses } = await scene();
  expect(ses.conjure(hero(0.8))).toBe(true);
  await step(ses, 60);
  expect(ses.cart(hero())).toBe(false);
  let hot: { x: number; z: number } | null = null;
  for (let r = 10; r < 8000 && !hot; r += 20) for (let k = 0; k < 32 && !hot; k++) {
    const x = F.x + Math.sin(k * Math.PI / 16) * r, z = F.z + Math.cos(k * Math.PI / 16) * r, [land, top] = surfaceAt(x, z, SEED);
    if (top > land + 0.5 && lastLava() > 0.5) hot = { x, z };
  }
  expect(hot).not.toBeNull();
  expect(ses.cart({ x: hot!.x - SX * 2.4, y: 0, z: hot!.z - CZ * 2.4, yaw: YAW })).toBe(false);
  expect(ses.carted.length).toBe(0);
  ses.dispose();
});

test('it is sent part by part and then its joints; a player who hears that has a cart that moves as one', async () => {
  const first = await carted();
  // (made anew, to hear all of it from the start)
  first.ses.outgoing(1e6);
  expect(first.ses.cart(hero(1))).toBe(true);
  const heard = first.ses.outgoing(2e6).map((d) => [...d]);
  const states = heard.filter((d) => d[4] <= 2), hinges = heard.filter((d) => d[4] === 6), fixed = heard.filter((d) => d[4] === 4);
  expect(new Set(states.map((d) => d[3])).size).toBe(6);
  expect(hinges.length).toBe(4); expect(fixed.length).toBe(1);
  // (every part is said before the first joint)
  const joint = heard.findIndex((d) => d[4] === 6 || d[4] === 4);
  for (let iz = 1; iz <= 6; iz++) { const at = heard.findIndex((d) => d[4] <= 2 && d[3] === iz); expect(at).toBeGreaterThanOrEqual(0); expect(at).toBeLessThan(joint); }
  await step(first.ses, 5); await rested(first.ses, first.parts);
  const rest = first.parts.map((b) => [ROCK_MSG.state, b.tier, b.ix + 1, b.iz, 2, b.x, b.y, b.z, b.qx, b.qy, b.qz, b.qw, 0, 0, 0, 0, 0, 0]);
  first.ses.dispose();

  // another player's game: the same cart under another name
  const { ses } = await scene();
  const n = freeRocks().length;
  for (const d of heard) { const e = [...d]; e[2] += 1; if (e[4] >= 4) e[6] += 1; ses.receive(e); }
  expect(freeRocks().length).toBe(n + 6);
  for (const d of rest) ses.receive(d);
  await step(ses, 90);
  expect(ses.joints).toBe(5);
  expect(ses.carted.length).toBe(0);
  const theirs = freeRocks().filter((b) => b.tier === PROP_TIER && b.iz >= 1), deck = theirs.find((b) => b.iz === 1)!, wheels = theirs.filter((b) => b.iz >= 2 && b.iz <= 5);
  // (their deck on the engine's wheels too)
  expect(onWheels(ses, deck).length).toBe(4);
  for (const w of wheels) expect(body(ses, w)).toBeUndefined();
  const gaps = wheels.map((w) => apart(w, deck)), from = along(deck);
  shove([deck], 4);
  await step(ses, 5); await rested(ses, theirs);
  expect(along(deck) - from).toBeGreaterThan(1);
  wheels.forEach((w, i) => expect(Math.abs(apart(w, deck) - gaps[i])).toBeLessThan(0.05));
  // malformed and unknown: dropped
  const bad = [...heard.find((d) => d[4] === 6)!]; bad[2] += 1; bad[6] += 7;
  ses.receive(bad);
  ses.receive([ROCK_MSG.state, PROP_TIER, 600000, 7, 1, F.x, F.y + 1, F.z, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0]);
  // (a name no player can have: beyond twice the first, where two names would share a key)
  ses.receive([ROCK_MSG.state, PROP_TIER, 2 ** 51 + 2, 1, 1, F.x, F.y + 1, F.z, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0]);
  ses.receive([ROCK_MSG.state, PROP_TIER, 600000, 1, 7, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  expect(ses.joints).toBe(5);
  expect(freeRocks().length).toBe(n + 6);
  ses.dispose();
});

test("another player's cart beyond this player's play goes where its owner's word puts its deck, its wheels with it", async () => {
  const first = await carted();
  first.ses.outgoing(1e6);
  expect(first.ses.cart(hero(1))).toBe(true);
  const heard = first.ses.outgoing(2e6).map((d) => [...d]);
  await step(first.ses, 5); await rested(first.ses, first.parts);
  const rest = first.parts.map((b) => [ROCK_MSG.state, b.tier, b.ix + 1, b.iz, 2, b.x, b.y, b.z, b.qx, b.qy, b.qz, b.qw, 0, 0, 0, 0, 0, 0]);
  first.ses.dispose();

  // (this player 300 m off: none of it has an engine body here)
  resetRocks();
  const fx = F.x + 300, fy = E(fx, F.z) + PLAYER.groundBias;
  const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), fx, fy, F.z);
  const away = async (n: number) => {
    for (let i = 0; i < n; i++) {
      ses.frame(DT, fx, fy, F.z);
      const free = freeRocks();
      for (let k = free.length - 1; k >= 0; k--) if (free[k].state === 'flying' || free[k].state === 'rolling') ses.stepRock(free[k], DT);
      await Promise.resolve();
    }
  };
  await away(60);
  for (const d of heard) { const e = [...d]; e[2] += 1; if (e[4] >= 4) e[6] += 1; ses.receive(e); }
  for (const d of rest) ses.receive(d);
  await away(10);
  const theirs = freeRocks().filter((b) => b.tier === PROP_TIER && b.ix === rest[0][2]), deck = theirs.find((b) => b.iz === 1)!, wheels = theirs.filter((b) => b.iz >= 2 && b.iz <= 5);
  expect(onWheels(ses, deck).length).toBe(4);
  expect(body(ses, deck)).toBeUndefined();
  const from = along(deck), gaps = wheels.map((w) => [w.x - deck.x, w.y - deck.y, w.z - deck.z]);
  // (its owner's word ten times a second: the deck rolling 3 m along at 1.5 m/s)
  const d0 = rest.find((d) => d[3] === 1)!;
  for (let k = 1; k <= 20; k++) {
    const e = [...d0]; e[4] = 1; e[5] += SX * 0.15 * k; e[7] += CZ * 0.15 * k; e[12] = SX * 1.5; e[14] = CZ * 1.5;
    ses.receive(e);
    await away(6);
  }
  expect(along(deck) - from).toBeCloseTo(3, 5);
  wheels.forEach((w, i) => expect(Math.hypot(w.x - deck.x - gaps[i][0], w.y - deck.y - gaps[i][1], w.z - deck.z - gaps[i][2])).toBeLessThan(0.01));
  ses.dispose();
});

test('let fall 4 m no part breaks; a gust sends it further than a crate and not out of play', async () => {
  const { ses, parts, deck } = await carted();
  for (const b of parts) let_go(b, b.x, b.y + 4, b.z);
  await step(ses, 5); await rested(ses, parts);
  for (const b of parts) expect(freeRocks()).toContain(b);
  // made whole and upright again, then blown from 2 m behind the board
  expect(ses.cart(hero())).toBe(true);
  await step(ses, 5); await rested(ses, parts);
  const from = along(deck);
  expect(ses.gust(hero(-1))).toBe(true);
  await step(ses, 5); await rested(ses, parts, 2400);
  const went = along(deck) - from;
  console.log(`a gust from 2 m behind the board sent the cart ${went.toFixed(2)} m`);
  expect(went).toBeGreaterThan(3.5);
  expect(went).toBeLessThan(25);
  ses.dispose();
});

test('a session made anew finds its cart again: the same six objects, none made twice', async () => {
  const { ses, parts } = await carted();
  const n = freeRocks().length;
  ses.dispose();
  // (the rocks are kept: the game's free list outlives a session)
  const next = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), F.x, F.y, F.z);
  await step(next, 60);
  expect(next.cart(hero(0.5))).toBe(true);
  expect(freeRocks().length).toBe(n);
  expect([...next.carted]).toEqual([...parts]);
  next.dispose();
});

test('the hero who walks the cart from its board is never struck by it', async () => {
  // (the world first: making it empties the free list, which would take the cart with it)
  const { ses } = await scene();
  const h = hero(0.2), s = createHeroState(h.x, h.z, YAW, SEED);
  const w = new CombatWorld(s, SEED), inp = createCombatInput(), rig = createHeroRig();
  w.campsOn = false;
  w.rockPhysics = ses;
  expect(ses.cart(hero())).toBe(true);
  const parts = ses.carted, deck = parts[0];
  await step(ses, 5); await rested(ses, parts);
  const from = along(deck);
  inp.camYaw = YAW;
  updateHeroRig(rig, s, DT, w.pose);
  w.heroLocal = rig.local;
  const acts = new Set<string>();
  try {
    for (let i = 0; i < 900 && (i < 180 || moving(parts)); i++) {
      inp.forward = i < 180 ? 1 : 0;
      w.step(DT, inp); updateHeroRig(rig, w.hero, w.heroDt, w.pose); acts.add(w.act);
      await Promise.resolve();
    }
  } finally { heroPushes.on = false; }
  expect(along(deck) - from).toBeGreaterThan(2);
  expect(w.health).toBe(COMBAT.hearts * 4);
  expect(acts.has('thrown')).toBe(false);
  expect(acts.has('hurt')).toBe(false);
  ses.dispose();
});

// ---- hauling (docs/PHYSICS.md, "Hauling") ----
/** A walker the session sees (not the game's hero): moved by hand, on the land. */
type Walker = { x: number; y: number; z: number; vx: number; vz: number; yaw: number; riding?: boolean };
/** A walker `d` m along the way from F, facing back along it (away from the cart ahead). */
const walker = (d: number): Walker => ({ ...hero(d), vx: 0, vz: 0, yaw: YAW + Math.PI });
/** The way the deck faces (its own z). */
const heading = (b: RockBody) => Math.atan2(2 * (b.qx * b.qz + b.qw * b.qy), 1 - 2 * (b.qx * b.qx + b.qy * b.qy));
const wrap = (a: number) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));
/** n frames of the walker going at (vx, vz) m/s; its most distance from the board's middle (its capsule's middle, 0.9 m over its feet). */
function walk(ses: PhysicsSession, h: Walker, board: RockBody, n: number, vx = 0, vz = 0): number {
  let most = 0;
  for (let i = 0; i < n; i++) {
    h.x += vx * DT; h.z += vz * DT; h.vx = vx; h.vz = vz;
    if (vx || vz) h.yaw = Math.atan2(vx, vz);
    h.y = E(h.x, h.z) + PLAYER.groundBias;
    ses.frame(DT, h.x, h.y, h.z, h);
    for (const b of freeRocks()) if (b.state === 'flying' || b.state === 'rolling') ses.stepRock(b, DT);
    most = Math.max(most, Math.hypot(h.x - board.x, h.y + 0.9 - board.y, h.z - board.z));
  }
  return most;
}

test('the cart key by the board takes it in hand: walked away from, the cart follows a steady way behind; pressed again it is let go and stays', async () => {
  const { ses, parts, deck, board } = await carted();
  const h = walker(0.9);
  walk(ses, h, board, 10);
  expect(ses.hauling).toBe(false);
  expect(ses.haul(h)).toBe(true);
  expect(ses.hauling).toBe(true);
  const from = along(deck);
  // (2.5 s straight back along the way at 2.5 m/s)
  const most = walk(ses, h, board, 150, -SX * 2.5, -CZ * 2.5);
  const went = from - along(deck), speed = -(deck.vx * SX + deck.vz * CZ);
  console.log(`hauled: ${went.toFixed(2)} m in 2.5 s, ${speed.toFixed(2)} m/s, the hand at most ${most.toFixed(2)} m from the board, heading off ${wrap(heading(deck) - YAW).toFixed(3)} rad, upright ${up(deck).toFixed(3)}, the rope's pull ${ses.haulForce.toFixed(0)} N`);
  expect(went).toBeGreaterThan(5);
  expect(speed).toBeGreaterThan(2);
  expect(most).toBeLessThan(1.6);
  expect(Math.abs(wrap(heading(deck) - YAW))).toBeLessThan(0.2);
  expect(up(deck)).toBeGreaterThan(0.95);
  // (let go, it rolls to a stop, and stays when the walker goes on)
  expect(ses.haul(h)).toBe(true);
  expect(ses.hauling).toBe(false);
  for (let i = 0; i < 600 && moving(parts); i++) walk(ses, h, board, 1);
  expect(moving(parts)).toBe(false);
  const at = along(deck);
  walk(ses, h, board, 60, -SX * 2.5, -CZ * 2.5);
  expect(Math.abs(along(deck) - at)).toBeLessThan(0.1);
  ses.dispose();
}, 30000);

test('hauled round a bend the cart turns after the walker', async () => {
  const { ses, deck, board } = await carted();
  const h = walker(0.9);
  walk(ses, h, board, 10);
  expect(ses.haul(h)).toBe(true);
  // (1 s back along the way, then 3 s on a quarter circle of 4 m to the right, at 2 m/s)
  walk(ses, h, board, 60, -SX * 2, -CZ * 2);
  for (let i = 0; i < 180; i++) {
    const a = YAW + Math.PI + (Math.PI / 2) * (i / 180);
    walk(ses, h, board, 1, Math.sin(a) * 2, Math.cos(a) * 2);
  }
  walk(ses, h, board, 30, Math.sin(YAW + 1.5 * Math.PI) * 2, Math.cos(YAW + 1.5 * Math.PI) * 2);
  const turned = wrap(heading(deck) - YAW);
  console.log(`hauled round a bend: the cart turned ${(turned * 180 / Math.PI).toFixed(1)}°, upright ${up(deck).toFixed(3)}, still in hand ${ses.hauling}`);
  expect(Math.abs(Math.abs(turned) - Math.PI / 2)).toBeLessThan(0.6);
  expect(up(deck)).toBeGreaterThan(0.9);
  expect(ses.hauling).toBe(true);
  ses.dispose();
}, 30000);

test('the rope in hand is drawn from the hands to the board as a rope that hangs: slack, and the walker stepping across it and standing, it swings on', async () => {
  const { ses, board } = await carted();
  const h = walker(0.9);
  walk(ses, h, board, 10);
  expect(ses.haul(h)).toBe(true);
  // (0.5 m toward the board at 2 m/s, slow enough to pass by the cart and not shove it: the rope falls slack; a second
  // to settle; then 0.4 m across the way in 0.2 s, and stood)
  walk(ses, h, board, 15, SX * 2, CZ * 2);
  walk(ses, h, board, 60);
  walk(ses, h, board, 12, CZ * 2, -SX * 2);
  const a = (ses as unknown as { actors: Map<object, { x: number; y: number; z: number }> }).actors.get(h)!;
  /** The rope drawn from the hands: its points, piece to piece from the one that starts at the hands. */
  const rope = () => {
    const L = ropeLines, pts: number[] = [];
    let k = 0;
    while (k < L.length && Math.hypot(L[k] - a.x, L[k + 1] - a.y, L[k + 2] - a.z) > 1e-6) k += 6;
    expect(k).toBeLessThan(L.length);
    pts.push(L[k], L[k + 1], L[k + 2]);
    for (; k < L.length && Math.hypot(L[k] - pts[pts.length - 3], L[k + 1] - pts[pts.length - 2], L[k + 2] - pts[pts.length - 1]) < 1e-6; k += 6) pts.push(L[k + 3], L[k + 4], L[k + 5]);
    return pts;
  };
  // (how far across the way the rope's middle is, while the walker stands)
  let lo = Infinity, hi = -Infinity, p = rope();
  for (let i = 0; i < 30; i++) {
    walk(ses, h, board, 1);
    p = rope();
    const m = 3 * Math.floor(p.length / 6), across = p[m] * CZ - p[m + 2] * SX;
    lo = Math.min(lo, across); hi = Math.max(hi, across);
  }
  const n = p.length;
  console.log(`the rope in hand, slack, the walker stepped 0.4 m across it and stood: ${n / 3 - 1} pieces, its middle swung ${(hi - lo).toFixed(3)} m across in the 1/2 s after`);
  // (the board is where it was drawn to within what it settled since)
  expect(Math.hypot(p[n - 3] - board.x, p[n - 2] - board.y, p[n - 1] - board.z)).toBeLessThan(0.005);
  expect(hi - lo).toBeGreaterThan(0.02);
  // (let go, the engine's rope goes with it)
  const held = ses as unknown as { heldRope: number; world: { ropePoints(r: number): number } }, r = held.heldRope;
  expect(held.world.ropePoints(r)).toBe(n / 3);
  expect(ses.haul(h)).toBe(true);
  expect(held.world.ropePoints(r)).toBe(0);
  ses.dispose();
}, 30000);

test('too far from the board, or with no cart, the press takes nothing; riding, a horse\'s length off is near enough', async () => {
  const { ses, board } = await carted();
  const far = walker(-1);
  walk(ses, far, board, 5);
  expect(ses.haul(far)).toBe(false);
  expect(ses.hauling).toBe(false);
  // (in the saddle, 1.6 m over the land, a horse's length from the board)
  const rider = { ...walker(-0.6), riding: true };
  rider.y += 1.6;
  ses.frame(DT, rider.x, rider.y, rider.z, rider);
  expect(ses.haul(rider)).toBe(true);
  expect(ses.hauling).toBe(true);
  ses.dispose();
  const { ses: none } = await scene();
  expect(none.haul(walker(0.9))).toBe(false);
  none.dispose();
}, 30000);

test('hitched from the saddle, a horse setting off into a canter hauls it along, upright, the rope holding', async () => {
  const { ses, parts, deck, board } = await carted();
  const rider: Walker = { ...walker(-0.6), riding: true };
  const seat = () => { rider.y = E(rider.x, rider.z) + PLAYER.groundBias + 1.6; };
  seat();
  for (let i = 0; i < 5; i++) ses.frame(DT, rider.x, rider.y, rider.z, rider);
  expect(ses.haul(rider)).toBe(true);
  // (the horse eases toward a canter, HORSE.gaitSpeed[3], at HORSE.accel, for 1.5 s)
  let v = 0, most = 0;
  for (let i = 0; i < 90; i++) {
    v += (HORSE.gaitSpeed[3] - v) * (1 - Math.exp(-HORSE.accel * DT));
    rider.x -= SX * v * DT; rider.z -= CZ * v * DT; rider.vx = -SX * v; rider.vz = -CZ * v;
    seat();
    ses.frame(DT, rider.x, rider.y, rider.z, rider);
    for (const b of freeRocks()) if (b.state === 'flying' || b.state === 'rolling') ses.stepRock(b, DT);
    most = Math.max(most, ses.haulForce);
  }
  const speed = Math.hypot(deck.vx, deck.vz);
  console.log(`horse haul: the horse at ${v.toFixed(2)} m/s, the cart at ${speed.toFixed(2)} m/s, upright ${up(deck).toFixed(3)}, the rope's pull at most ${most.toFixed(0)} N, in hand ${ses.hauling}`);
  expect(ses.hauling).toBe(true);
  expect(speed).toBeGreaterThan(5);
  expect(up(deck)).toBeGreaterThan(0.9);
  expect(parts.every((p) => p.state !== 'carried')).toBe(true);
  ses.dispose();
}, 30000);

test('hitched from the saddle with the horse\'s own body under the rider: it hauls the cart as before, and stopped, the cart comes to rest behind it', async () => {
  const { ses, deck, board } = await carted();
  const rider: Walker = { ...walker(-0.6), riding: true };
  const horse = { x: rider.x, y: 0, z: rider.z, yaw: YAW + Math.PI };
  const seat = () => { horse.x = rider.x; horse.z = rider.z; horse.y = E(rider.x, rider.z); rider.y = horse.y + PLAYER.groundBias + 1.6; };
  const go = (v: number) => {
    rider.x -= SX * v * DT; rider.z -= CZ * v * DT; rider.vx = -SX * v; rider.vz = -CZ * v;
    seat();
    ses.frame(DT, rider.x, rider.y, rider.z, rider, undefined, [horse]);
    for (const b of freeRocks()) if (b.state === 'flying' || b.state === 'rolling') ses.stepRock(b, DT);
  };
  seat();
  for (let i = 0; i < 5; i++) go(0);
  expect(ses.haul(rider)).toBe(true);
  let v = 0, most = 0;
  for (let i = 0; i < 90; i++) { v += (HORSE.gaitSpeed[3] - v) * (1 - Math.exp(-HORSE.accel * DT)); go(v); most = Math.max(most, ses.haulForce); }
  const speed = Math.hypot(deck.vx, deck.vz);
  expect(ses.hauling).toBe(true);
  expect(speed).toBeGreaterThan(5);
  expect(up(deck)).toBeGreaterThan(0.9);
  // (reined in over 1 s, then standing 3 s)
  for (let i = 0; i < 60; i++) { v = Math.max(0, v - 8 * DT); go(v); most = Math.max(most, ses.haulForce); }
  for (let i = 0; i < 180; i++) go(0);
  const behind = (horse.x - board.x) * -SX + (horse.z - board.z) * -CZ;
  console.log(`hitched with the horse's body: at ${speed.toFixed(2)} m/s at a canter; reined in, the board rests ${behind.toFixed(2)} m behind the horse's middle, the cart at ${Math.hypot(deck.vx, deck.vz).toFixed(2)} m/s, upright ${up(deck).toFixed(3)}, the rope's pull at most ${most.toFixed(0)} N, in hand ${ses.hauling}`);
  expect(ses.hauling).toBe(true);
  expect(behind).toBeGreaterThan(1.3);
  expect(Math.hypot(deck.vx, deck.vz)).toBeLessThan(0.3);
  expect(up(deck)).toBeGreaterThan(0.9);
  ses.dispose();
}, 30000);

test('yanked away faster than any walker the grip gives: the cart is let go, not flung', async () => {
  const { ses, deck, board } = await carted();
  const h = walker(0.9);
  walk(ses, h, board, 10);
  expect(ses.haul(h)).toBe(true);
  walk(ses, h, board, 20, -SX * 40, -CZ * 40);
  console.log(`yanked at 40 m/s: still in hand ${ses.hauling}, the deck at ${Math.hypot(deck.vx, deck.vy, deck.vz).toFixed(2)} m/s`);
  expect(ses.hauling).toBe(false);
  expect(Math.hypot(deck.vx, deck.vy, deck.vz)).toBeLessThan(12);
  ses.dispose();
}, 30000);

test('remade, or a part of it taken in the hands, the cart is let go', async () => {
  const { ses, parts, board } = await carted();
  const h = walker(0.9);
  walk(ses, h, board, 10);
  expect(ses.haul(h)).toBe(true);
  parts[1].state = 'carried';
  walk(ses, h, board, 2);
  expect(ses.hauling).toBe(false);
  parts[1].state = 'loose';
  ses.dispose();
  const again = await carted();
  const g = walker(0.9);
  walk(again.ses, g, again.board, 10);
  expect(again.ses.haul(g)).toBe(true);
  expect(again.ses.cart(hero(-3))).toBe(true);
  expect(again.ses.hauling).toBe(false);
  again.ses.dispose();
}, 30000);

test('in the game the cart key by the board takes it in hand: the hero walks it away slower, no sprint, and the key again lets go', async () => {
  const { ses } = await scene();
  const s = createHeroState(F.x, F.z, YAW, SEED);
  const w = new CombatWorld(s, SEED), inp = createCombatInput(), rig = createHeroRig();
  w.campsOn = false;
  w.rockPhysics = ses;
  expect(ses.cart(hero())).toBe(true);
  const parts = ses.carted, deck = parts[0];
  await step(ses, 5); await rested(ses, parts);
  const h = hero(0.9);
  placeHero(s, h.x, h.y, h.z, 0, 0, 0, YAW, SEED);
  updateHeroRig(rig, s, DT, w.pose);
  w.heroLocal = rig.local;
  inp.camYaw = YAW + Math.PI;
  const go = async (n: number, f: (i: number) => void) => {
    for (let i = 0; i < n; i++) { f(i); w.step(DT, inp); updateHeroRig(rig, w.hero, w.heroDt, w.pose); await Promise.resolve(); }
  };
  const poofs: string[] = [];
  try {
    await go(20, () => {});
    await go(2, (i) => { inp.cart = i === 0; poofs.push(...w.events.slice(0, w.eventCount).map((e) => e.type)); });
    expect(ses.hauling).toBe(true);
    expect(poofs).not.toContain('poof');
    const from = along(deck), x0 = s.x, z0 = s.z;
    await go(120, () => { inp.forward = 1; inp.sprint = true; });
    const pace = Math.hypot(s.x - x0, s.z - z0) / 2;
    console.log(`game haul: the hero at ${pace.toFixed(2)} m/s (sprint held), the cart ${(from - along(deck)).toFixed(2)} m back along the way`);
    expect(pace).toBeLessThan(HERO.runSpeed * 0.7);
    expect(pace).toBeGreaterThan(1.5);
    expect(from - along(deck)).toBeGreaterThan(2.5);
    expect(w.health).toBe(COMBAT.hearts * 4);
    await go(2, (i) => { inp.forward = 0; inp.sprint = false; inp.cart = i === 0; poofs.push(...w.events.slice(0, w.eventCount).map((e) => e.type)); });
    expect(ses.hauling).toBe(false);
    expect(poofs).not.toContain('poof');
  } finally { heroPushes.on = false; }
  ses.dispose();
}, 30000);

test('the haul rope is drawn from the hauler to the board while hauling, and not once let go or the session is gone', async () => {
  const { ses, board } = await carted();
  const h = walker(0.9);
  // (the rope's pieces: from the hauler's capsule middle, 0.9 m over its feet, to the board's middle)
  const rope = () => {
    const at = ropeLines.findIndex((_, k) => k % 6 === 0 && Math.hypot(ropeLines[k] - h.x, ropeLines[k + 1] - h.y - 0.9, ropeLines[k + 2] - h.z) < 0.05);
    if (at < 0) return null;
    let k = at;
    while (k + 6 < ropeLines.length && Math.hypot(ropeLines[k + 6] - ropeLines[k + 3], ropeLines[k + 7] - ropeLines[k + 4], ropeLines[k + 8] - ropeLines[k + 5]) < 1e-6) k += 6;
    return [ropeLines[k + 3], ropeLines[k + 4], ropeLines[k + 5]];
  };
  walk(ses, h, board, 2);
  expect(rope()).toBeNull();
  expect(ses.haul(h)).toBe(true);
  walk(ses, h, board, 30, -SX * 2, -CZ * 2);
  const end = rope();
  expect(end).not.toBeNull();
  expect(Math.hypot(end![0] - board.x, end![1] - board.y, end![2] - board.z)).toBeLessThan(0.05);
  expect(ses.haul(h)).toBe(true);
  walk(ses, h, board, 2);
  expect(rope()).toBeNull();
  expect(ses.haul(h)).toBe(true);
  walk(ses, h, board, 2);
  ses.dispose();
  expect(ropeLines.length).toBe(0);
}, 30000);
