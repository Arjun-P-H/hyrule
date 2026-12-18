/**
 * The hand cart (docs/PHYSICS.md, "Carts"): through a real session on the flattest ground near the spawn camp.
 */
import { beforeAll, expect, test } from 'bun:test';
import { elevation, lastLava, surfaceAt, waterLevel } from '../src/lib/terrainMath';
import { COMBAT, DEFAULT_SEED as SEED, HERO, HORSE, PLAYER } from '../src/lib/constants';
import { CombatWorld, createCombatInput } from '../src/lib/combat/world';
import { createHeroState, heroPushes, placeHero } from '../src/lib/hero/locomotion';
import { J as JOINT, createHeroRig, updateHeroRig } from '../src/lib/hero/rig';
import { RemoteHeroes, encodeSnapshot } from '../src/lib/net/remoteHeroes';
import { RAG_N } from '../src/lib/hero/ragdoll';
import { spawnCamp } from '../src/lib/combat/foes';
import { PROP_TIER } from '../src/lib/rocks/tiers';
import { ROCK_MSG, collideRocks, freeRocks, piecesDrawn, resetRocks, ropeLines, type RockBody } from '../src/lib/rocks/field';
import { trunksNear } from '../src/lib/forest/collision';
import { PHYS, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';
import { turned } from '../src/lib/physics/joints';
import { WorldKept } from '../src/lib/net/relayKept.mjs';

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
  for (const d of heard) { const e = [...d]; e[2] += 1; if (e[4] === 4 || e[4] === 6) e[6] += 1; ses.receive(e); }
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
  for (const d of heard) { const e = [...d]; e[2] += 1; if (e[4] === 4 || e[4] === 6) e[6] += 1; ses.receive(e); }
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
type Walker = { x: number; y: number; z: number; vx: number; vz: number; yaw: number; riding?: boolean; lift?: number };
/** A walker `d` m along the way from F, facing back along it (away from the cart ahead). */
const walker = (d: number): Walker => ({ ...hero(d), vx: 0, vz: 0, yaw: YAW + Math.PI });
/** The way the deck faces (its own z). */
const heading = (b: RockBody) => Math.atan2(2 * (b.qx * b.qz + b.qw * b.qy), 1 - 2 * (b.qx * b.qx + b.qy * b.qy));
const wrap = (a: number) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));
/** n frames of the walker going at (vx, vz) m/s; its most distance from the board's middle (its capsule's middle, 0.9 m over its feet). */
function walk(ses: PhysicsSession, h: Walker, board: RockBody, n: number, vx = 0, vz = 0, face = true): number {
  let most = 0;
  for (let i = 0; i < n; i++) {
    h.x += vx * DT; h.z += vz * DT; h.vx = vx; h.vz = vz;
    if (face && (vx || vz)) h.yaw = Math.atan2(vx, vz);
    h.y = E(h.x, h.z) + PLAYER.groundBias + (h.lift ?? 0);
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
  console.log(`hauled: ${went.toFixed(2)} m in 2.5 s, ${speed.toFixed(2)} m/s, the hand at most ${most.toFixed(2)} m from the board, heading off ${wrap(heading(deck) - YAW).toFixed(3)} rad, upright ${up(deck).toFixed(3)}, the pull ${ses.haulForce.toFixed(0)} N`);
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

test('the rope in hand (from the saddle) is drawn from the hands to the board as a rope that hangs: slack, and the rider stepping across it and standing, it swings on', async () => {
  const { ses, board } = await carted();
  const h: Walker = { ...walker(-0.6), riding: true, lift: 1.6 };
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

test('the haul rope (from the saddle) is drawn from the hauler to the board while hauling, and not once let go or the session is gone', async () => {
  const { ses, board } = await carted();
  const h: Walker = { ...walker(-0.6), riding: true, lift: 1.6 };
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

// ---- the hand brake and the shafts (docs/PHYSICS.md, "Carts") ----
/** A steady slope of 0.15 (within 0.05 of it from 6 m up to 14 m down its fall line), dry, no trunk within 12 m; (fx, fz) the way down it. */
const SL = (() => {
  const g = (x: number, z: number) => Math.hypot((E(x + 1, z) - E(x - 1, z)) / 2, (E(x, z + 1) - E(x, z - 1)) / 2);
  for (let r = 30; r <= 900; r += 10) for (let k = 0; k < 24; k++) {
    const a = k * Math.PI / 12, x = camp.x + Math.sin(a) * r, z = camp.z + Math.cos(a) * r;
    const gx = (E(x + 1, z) - E(x - 1, z)) / 2, gz = (E(x, z + 1) - E(x, z - 1)) / 2, n = Math.hypot(gx, gz);
    if (Math.abs(n - 0.15) > 0.02 || E(x, z) < waterLevel(x, z, SEED) + 1) continue;
    const fx = -gx / n, fz = -gz / n;
    let ok = true;
    for (let d = -6; d <= 14 && ok; d++) ok = Math.abs(g(x + fx * d, z + fz * d) - 0.15) <= 0.05;
    if (ok && trunksNear(x, z, SEED, [], false).every((t) => Math.hypot(t.x - x, t.z - z) > 12)) return { x, z, fx, fz };
  }
  throw new Error('no steady slope of 0.15 within 900 m of the camp');
})();
/** A session on SL. */
async function sloped(): Promise<PhysicsSession> {
  resetRocks();
  const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), SL.x, E(SL.x, SL.z), SL.z);
  for (let i = 0; i < 60; i++) { ses.frame(DT, SL.x, E(SL.x, SL.z), SL.z); await Promise.resolve(); }
  return ses;
}
/** n frames with the play's middle on b (a cart that runs away stays in play). */
async function stepOn(ses: PhysicsSession, b: RockBody, n: number): Promise<void> {
  for (let i = 0; i < n; i++) {
    ses.frame(DT, b.x, E(b.x, b.z), b.z);
    for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') ses.stepRock(r, DT);
    await Promise.resolve();
  }
}
/** Someone `d` m down SL from its middle (+ up it), on the land, facing `yaw`. */
const onSL = (d: number, yaw: number): Walker => ({ x: SL.x + SL.fx * d, y: E(SL.x + SL.fx * d, SL.z + SL.fz * d) + PLAYER.groundBias, z: SL.z + SL.fz * d, vx: 0, vz: 0, yaw });
/** From the hands to the board's middle on the level (the shafts hold it across; up and down it is free). */
const reach = (h: Walker, board: RockBody) => Math.hypot(h.x - board.x, h.z - board.z);

test('made on a slope of 0.15 facing down it, its hand brake is on and it stays; let off (the action key by its board) it runs away; on again it stays', async () => {
  const ses = await sloped();
  const down = Math.atan2(SL.fx, SL.fz);
  // (made 2.4 m before the hero, at SL's middle, facing down it)
  expect(ses.cart(onSL(-2.4, down))).toBe(true);
  const deck = ses.carted[0], board = ses.carted[5];
  /** Someone at (x, z) on the land, facing up SL. */
  const at = (x: number, z: number): Walker => ({ x, y: E(x, z) + PLAYER.groundBias, z, vx: 0, vz: 0, yaw: down + Math.PI });
  const by = (d: number) => at(board.x - SL.fx * d, board.z - SL.fz * d);
  expect(ses.braked).toBe(true);
  let x0 = deck.x, z0 = deck.z;
  // (a second for it to settle on its wheels where it was put down, then 10 s)
  await stepOn(ses, deck, 60);
  const settled = Math.hypot(deck.x - x0, deck.z - z0);
  x0 = deck.x; z0 = deck.z;
  await stepOn(ses, deck, 600);
  const held = Math.hypot(deck.x - x0, deck.z - z0);
  // (from 2.5 m behind its board the key does nothing to it)
  expect(ses.pull(by(2.5))).toBe(false);
  expect(ses.braked).toBe(true);
  expect(ses.pull(by(0.9))).toBe(true);
  expect(ses.braked).toBe(false);
  x0 = deck.x; z0 = deck.z;
  await stepOn(ses, deck, 300);
  const ran = Math.hypot(deck.x - x0, deck.z - z0);
  // (rolling: put on again from beside its board, it stops and stays)
  const v = Math.hypot(deck.vx, deck.vz);
  expect(ses.pull(at(board.x - deck.vx / v * 0.9, board.z - deck.vz / v * 0.9))).toBe(true);
  expect(ses.braked).toBe(true);
  // (it skids to a stop and settles: 11 mm from 2 s to 4 s on, then nothing)
  await stepOn(ses, deck, 240);
  x0 = deck.x; z0 = deck.z;
  await stepOn(ses, deck, 300);
  const after = Math.hypot(deck.x - x0, deck.z - z0);
  console.log(`made on a slope of 0.15 facing down it: braked, ${settled.toFixed(4)} m settling in 1 s, then ${held.toFixed(4)} m in 10 s; let off, ${ran.toFixed(2)} m in 5 s (${v.toFixed(2)} m/s); braked again, ${after.toFixed(4)} m in 5 s from 4 s on`);
  expect(held).toBeLessThan(0.01);
  expect(ran).toBeGreaterThan(10);
  expect(after).toBeLessThan(0.01);
  ses.dispose();
}, 60000);

test('braked on a slope of 0.225 (the seat bench\'s ground, 12 m from the spawn camp) and kept awake, as the game kept it, it holds: parked, as a locked wheel\'s tyre holds at rest', async () => {
  // (made as the bench makes it: from 12 m off the camp, facing it, the first way round that takes)
  resetRocks();
  let ses: PhysicsSession | null = null;
  for (let k = 0; k < 16 && !ses?.carted.length; k++) {
    const a = k * Math.PI / 8, x = camp.x + Math.sin(a) * 12, z = camp.z + Math.cos(a) * 12;
    if (!ses) {
      ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), x, E(x, z), z);
      for (let i = 0; i < 60; i++) { ses.frame(DT, x, E(x, z), z); await Promise.resolve(); }
    }
    ses.cart({ x, y: E(x, z) + PLAYER.groundBias, z, vx: 0, vz: 0, yaw: a + Math.PI });
  }
  const deck = ses!.carted[0];
  const slope = Math.hypot((E(deck.x + 0.5, deck.z) - E(deck.x - 0.5, deck.z)), (E(deck.x, deck.z + 0.5) - E(deck.x, deck.z - 0.5)));
  expect(slope).toBeGreaterThan(0.2);
  expect(ses!.braked).toBe(true);
  // (woken each frame: in the game it lay awake 8 to 14 s, creeping 0.045 m/s)
  const awake = async (n: number) => { for (let i = 0; i < n; i++) { const k = body(ses!, deck); if (k !== undefined) ses!.world.wake(k); await stepOn(ses!, deck, 1); } };
  await awake(60);
  const x0 = deck.x, z0 = deck.z;
  await awake(180);
  const crept = Math.hypot(deck.x - x0, deck.z - z0);
  console.log(`braked on a slope of ${slope.toFixed(3)}, kept awake: ${(crept * 1000).toFixed(1)} mm in 3 s after 1 s, ${deck.state}`);
  expect(deck.state).not.toBe('loose');
  expect(crept).toBeLessThan(0.005);
  ses!.dispose();
}, 60000);

test('its hand brake is told the others as a lever\'s thing by its deck\'s name, as it is made, let off, set and taken in hand; the other game\'s deck is held and let go as told', async () => {
  const ses = await sloped();
  const down = Math.atan2(SL.fx, SL.fz);
  ses.outgoing(1e6);
  expect(ses.cart(onSL(-2.4, down))).toBe(true);
  const deck = ses.carted[0], board = ses.carted[5];
  const heard = ses.outgoing(2e6).map((d) => [...d]);
  const brakes = (ds: readonly (readonly number[])[]) => ds.filter((d) => d[4] === 12).map((d) => [...d]);
  const said = (v: number) => [ROCK_MSG.state, 0, deck.ix, deck.iz, 12, 7, v, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  // (made on the slope its brake is on: told with the cart, after its parts)
  expect(brakes(heard)).toEqual([said(1)]);
  expect(heard.findIndex((d) => d[4] === 12)).toBeGreaterThan(heard.findIndex((d) => d[4] === 0));
  const by = (d: number): Walker => { const x = board.x - SL.fx * d, z = board.z - SL.fz * d; return { x, y: E(x, z) + PLAYER.groundBias, z, vx: 0, vz: 0, yaw: down + Math.PI }; };
  await stepOn(ses, deck, 60);
  expect(ses.pull(by(0.9))).toBe(true);
  const off = brakes(ses.outgoing(3e6));
  expect(ses.pull(by(0.9))).toBe(true);
  const on = brakes(ses.outgoing(4e6));
  expect(off).toEqual([said(0)]);
  expect(on).toEqual([said(1)]);
  // (taken in hand by its shafts, it is let off)
  const h = by(0.9);
  walk(ses, h, board, 1);
  expect(ses.haul(h)).toBe(true);
  expect(brakes(ses.outgoing(5e6))).toEqual([said(0)]);
  // (what sets it nothing told is not told again: nothing more of it)
  walk(ses, h, board, 30);
  expect(brakes(ses.outgoing(6e6))).toEqual([]);
  ses.dispose();

  // another player's game: the same cart under another name, told as above
  const B = await sloped();
  const theirs = (d: readonly number[]) => { const e = [...d]; e[2] += 1; if (e[4] === 4 || e[4] === 6) e[6] += 1; return e; };
  for (const d of heard) B.receive(theirs(d));
  const deckB = freeRocks().find((b) => b.tier === PROP_TIER && b.ix === deck.ix + 1 && b.iz === 1)!;
  const braked = () => (B as unknown as { stuck: { braked(b: RockBody): boolean } }).stuck.braked(deckB);
  // (its parts lapse from the told states to this game's own engine within 1 s; then 3 s held)
  await stepOn(B, deckB, 90);
  expect(braked()).toBe(true);
  let x0 = deckB.x, z0 = deckB.z;
  await stepOn(B, deckB, 180);
  const held = Math.hypot(deckB.x - x0, deckB.z - z0);
  B.receive(theirs(said(0)));
  await stepOn(B, deckB, 1);
  expect(braked()).toBe(false);
  x0 = deckB.x; z0 = deckB.z;
  await stepOn(B, deckB, 180);
  const ran = Math.hypot(deckB.x - x0, deckB.z - z0);
  B.receive(theirs(said(1)));
  await stepOn(B, deckB, 1);
  expect(braked()).toBe(true);
  console.log(`the other game's cart, told its brake: held ${held.toFixed(4)} m in 3 s; told off, ${ran.toFixed(2)} m in 3 s`);
  expect(held).toBeLessThan(0.01);
  expect(ran).toBeGreaterThan(2);
  // (a brake told of a name no cart has here, or a deck of no cart, changes nothing and is no fault)
  B.receive([ROCK_MSG.state, 0, deck.ix + 7, 1, 12, 7, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  await stepOn(B, deckB, 1);
  expect(braked()).toBe(true);
  B.dispose();
}, 60000);

test('held by its shafts down a slope of 0.15, it comes on at the walker\'s pace and stops when they stop, never nearer the hands', async () => {
  const ses = await sloped();
  const up = Math.atan2(-SL.fx, -SL.fz);
  // (facing up the slope, its board at its low end; the walker 0.9 m below the board, facing down)
  expect(ses.cart(onSL(2.4, up))).toBe(true);
  const deck = ses.carted[0], board = ses.carted[5];
  const h = onSL(0.76 + 0.9, up + Math.PI);
  walk(ses, h, board, 1);
  expect(ses.haul(h)).toBe(true);
  const r0 = reach(h, board);
  let lo = r0, hi = r0;
  for (let i = 0; i < 120; i++) { walk(ses, h, board, 1, SL.fx * 1.25, SL.fz * 1.25); lo = Math.min(lo, reach(h, board)); hi = Math.max(hi, reach(h, board)); }
  const pace = Math.hypot(deck.vx, deck.vz);
  for (let i = 0; i < 120; i++) { walk(ses, h, board, 1); lo = Math.min(lo, reach(h, board)); hi = Math.max(hi, reach(h, board)); }
  const after = Math.hypot(deck.vx, deck.vz);
  console.log(`held by its shafts down a slope of 0.15: ${pace.toFixed(2)} m/s with the walker at 1.25, 2 s after they stop ${after.toFixed(3)} m/s; the hands ${lo.toFixed(3)} to ${hi.toFixed(3)} m from the board (${r0.toFixed(3)} taken); in hand ${ses.hauling}`);
  expect(ses.hauling).toBe(true);
  expect(Math.abs(pace - 1.25)).toBeLessThan(0.2);
  expect(after).toBeLessThan(0.1);
  expect(r0 - lo).toBeLessThan(0.15);
  expect(hi - r0).toBeLessThan(0.15);
  ses.dispose();
}, 60000);

test('held by its shafts, walked back toward it the cart goes back before the walker, in line, the hands never nearer its board', async () => {
  const { ses, deck, board } = await carted();
  // (made on level land its hand brake is off)
  expect(ses.braked).toBe(false);
  const h = walker(0.9);
  walk(ses, h, board, 10);
  expect(ses.haul(h)).toBe(true);
  // (1 s away from it, then 2 s back toward it, at the hauler's pace)
  walk(ses, h, board, 60, -SX * 1.25, -CZ * 1.25);
  const r0 = reach(h, board), from = along(deck);
  let lo = r0, hi = r0;
  for (let i = 0; i < 120; i++) { walk(ses, h, board, 1, SX * 1.25, CZ * 1.25); lo = Math.min(lo, reach(h, board)); hi = Math.max(hi, reach(h, board)); }
  const went = along(deck) - from;
  const off0 = wrap(heading(deck) - YAW);
  // (jostled 0.3 m to the side in 0.25 s as it is pushed, facing on, then on straight 5 s: it turns back under the hands
  // and square again, never away)
  walk(ses, h, board, 15, SX * 1.25 + CZ * 1.2, CZ * 1.25 - SX * 1.2, false);
  let worst = 0;
  for (let i = 0; i < 300; i++) { walk(ses, h, board, 1, SX * 1.25, CZ * 1.25); worst = Math.max(worst, Math.abs(wrap(heading(deck) - YAW))); }
  const end = Math.abs(wrap(heading(deck) - YAW)), aside = (board.x - h.x) * CZ - (board.z - h.z) * SX;
  console.log(`held by its shafts, walked back toward it 2 s at 1.25 m/s: it went back ${went.toFixed(2)} m, heading off ${off0.toFixed(3)} rad, the hands ${lo.toFixed(3)} to ${hi.toFixed(3)} m from the board (${r0.toFixed(3)} at the turn); jostled 0.3 m aside and pushed on 5 s: heading off at most ${worst.toFixed(3)} rad, ${end.toFixed(3)} at the end, the board ${aside.toFixed(3)} m across the walker's way`);
  expect(went).toBeGreaterThan(2.2);
  expect(Math.abs(off0)).toBeLessThan(0.02);
  expect(r0 - lo).toBeLessThan(0.15);
  expect(hi - r0).toBeLessThan(0.15);
  expect(worst).toBeLessThan(0.35);
  expect(end).toBeLessThan(0.02);
  expect(Math.abs(aside)).toBeLessThan(0.05);
  expect(ses.hauling).toBe(true);
  ses.dispose();
}, 30000);

test('held by its shafts and pushed round a bend of 4 m, it turns with the walker and stays on its wheels', async () => {
  const { ses, deck, board } = await carted();
  const h = walker(0.9);
  walk(ses, h, board, 10);
  expect(ses.haul(h)).toBe(true);
  // (1 s away from it, 1 s back toward it, then a quarter circle of 4 m to the right pushing it, at 1.25 m/s)
  walk(ses, h, board, 60, -SX * 1.25, -CZ * 1.25);
  walk(ses, h, board, 60, SX * 1.25, CZ * 1.25);
  let low = 1;
  for (let i = 0; i < 300; i++) {
    const a = YAW + (Math.PI / 2) * (i / 300);
    walk(ses, h, board, 1, Math.sin(a) * 1.25, Math.cos(a) * 1.25);
    low = Math.min(low, up(deck));
  }
  walk(ses, h, board, 30, Math.sin(YAW + Math.PI / 2) * 1.25, Math.cos(YAW + Math.PI / 2) * 1.25);
  const turned = wrap(heading(deck) - YAW);
  console.log(`pushed round a bend: the cart turned ${(turned * 180 / Math.PI).toFixed(1)}°, upright at least ${low.toFixed(3)}, still in hand ${ses.hauling}`);
  expect(Math.abs(Math.abs(turned) - Math.PI / 2)).toBeLessThan(0.3);
  expect(low).toBeGreaterThan(0.9);
  expect(ses.hauling).toBe(true);
  ses.dispose();
}, 30000);

test('held on foot, two shafts are drawn from its board to the hands, and no rope; let go, none', async () => {
  const { ses, board } = await carted();
  const h = walker(0.9);
  walk(ses, h, board, 10);
  expect(ses.haul(h)).toBe(true);
  walk(ses, h, board, 30, -SX * 1.25, -CZ * 1.25);
  // (a drawn piece's two ends: its middle ± half its length along its own y)
  const ends = (k: number) => {
    const P = piecesDrawn, [qx, qy, qz, qw] = [P[k + 3], P[k + 4], P[k + 5], P[k + 6]], L = P[k + 8] / 2;
    const ux = 2 * (qx * qy - qw * qz), uy = 1 - 2 * (qx * qx + qz * qz), uz = 2 * (qy * qz + qw * qx);
    return [[P[k] + ux * L, P[k + 1] + uy * L, P[k + 2] + uz * L], [P[k] - ux * L, P[k + 1] - uy * L, P[k + 2] - uz * L]];
  };
  const hands = [h.x, h.y + 0.9, h.z], near = (p: number[], q: number[], r: number) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < r;
  const shafts = () => {
    let n = 0;
    for (let k = 0; k + 10 < piecesDrawn.length; k += 11) {
      const [a, b] = ends(k);
      if ((near(a, hands, 0.45) && near(b, [board.x, board.y, board.z], 0.7)) || (near(b, hands, 0.45) && near(a, [board.x, board.y, board.z], 0.7))) n++;
    }
    return n;
  };
  const fromHands = () => ropeLines.some((_, k) => k % 6 === 0 && near([ropeLines[k], ropeLines[k + 1], ropeLines[k + 2]], hands, 0.05));
  expect(shafts()).toBe(2);
  expect(fromHands()).toBe(false);
  expect(ses.haul(h)).toBe(true);
  walk(ses, h, board, 2);
  expect(shafts()).toBe(0);
  ses.dispose();
}, 30000);

// ---- the seat (docs/PHYSICS.md, "Carts": "The seat") ----

/** Someone who may sit: as the game's hero, held by the session while sat (clinging). */
type Sitter = Walker & { clinging?: boolean; move?: string };
/** Where a rider sits on a deck (their feet's level): its top, 0.3 m from its middle away from its board (they face it). */
const seatOf = (deck: RockBody) => turned(deck, [0, 0.5 * deck.size * deck.ay, 0.3]);
/** How far h is from deck's seat. */
const offSeat = (h: { x: number; y: number; z: number }, deck: RockBody) => { const s = seatOf(deck); return Math.hypot(h.x - s[0], h.y - PLAYER.groundBias - s[1], h.z - s[2]); };
/** Someone on the land `d` m to the right of a deck's middle (`f` m toward its front), facing it. */
const beside = (deck: RockBody, d = 1, f = 0): Sitter => {
  const [x, , z] = turned(deck, [d, 0, f]);
  return { x, y: E(x, z) + PLAYER.groundBias, z, vx: 0, vz: 0, yaw: Math.atan2(deck.x - x, deck.z - z), move: 'ground' };
};
/**
 * n frames with h as this game's hero (and `foes` walking here), the rocks stepped; `jitter`: frames as long as the
 * game's (0.5 to 3 engine steps), not one step each.
 */
let jf = 0;
async function sat(ses: PhysicsSession, h: Sitter, n: number, foes?: Sitter[], jitter = false): Promise<void> {
  for (let i = 0; i < n; i++) {
    const dt = jitter ? DT * (0.5 + 2.5 * ((jf++ * 0.6180339887) % 1)) : DT;
    ses.frame(dt, h.x, h.y, h.z, h, foes);
    for (const b of freeRocks()) if (b.state === 'flying' || b.state === 'rolling') ses.stepRock(b, dt);
    await Promise.resolve();
  }
}
const seatSaid = (ds: readonly (readonly number[])[]) => ds.filter((d) => d[4] === 20).map((d) => [...d]);

test('the action key beside its deck sits the hero on its seat, facing its board (the way it is hauled): held there as it rolls; let go, they stand on the deck', async () => {
  const { ses, deck, parts } = await carted();
  const h = beside(deck);
  await sat(ses, h, 2);
  expect(ses.pull(h)).toBe(true);
  expect(h.clinging).toBe(true);
  expect(ses.seated).toBe(true);
  await sat(ses, h, 1);
  expect(offSeat(h, deck)).toBeLessThan(0.01);
  expect(Math.abs(wrap(h.yaw - heading(deck) - Math.PI))).toBeLessThan(0.01);
  // (the cart they sit on, any part of it, is no blow to them however fast)
  for (const b of parts) expect(ses.rides(b)).toBe(true);
  // (shoved, it rolls with them on it)
  const a0 = along(deck);
  shove(parts, 3);
  let worst = 0;
  for (let i = 0; i < 120; i++) { await sat(ses, h, 1, undefined, true); worst = Math.max(worst, offSeat(h, deck)); }
  console.log(`sat on, shoved at 3 m/s (frames as long as the game's): the cart went ${(along(deck) - a0).toFixed(2)} m, the rider at most ${worst.toFixed(4)} m off the seat`);
  expect(along(deck) - a0).toBeGreaterThan(1.5);
  expect(worst).toBeLessThan(0.01);
  // (let go: where they sat, falling on as it moved; the key at once is no seat again)
  expect(ses.letGo(h)).toBe(true);
  expect(h.clinging).toBe(false);
  expect(h.move).toBe('air');
  expect(ses.seated).toBe(false);
  ses.pull(h);
  expect(ses.seated).toBe(false);
  ses.dispose();
}, 30000);

test('canSit (the HUD\'s hint) says what the action key would do: where it sits the hero, not where it brakes or is out of reach; not while sat, nor just after standing up', async () => {
  const { ses, deck } = await carted();
  let sits = 0, not = 0, wrong = 0;
  for (let d = -2.4; d <= 2.41; d += 0.4) for (let f = -1.6; f <= 1.61; f += 0.4) {
    const h = beside(deck, d, f), hint = ses.canSit(h);
    const did = ses.pull(h) && ses.seated;
    if (hint !== did) wrong++;
    if (did) {
      sits++;
      expect(ses.canSit(h)).toBe(false);
      ses.letGo(h);
      await sat(ses, beside(deck, 3), 31);
    } else not++;
  }
  console.log(`round the cart: the key sat the hero at ${sits} spots and not at ${not}; the hint said otherwise at ${wrong}`);
  expect(wrong).toBe(0);
  expect(sits).toBeGreaterThan(3);
  expect(not).toBeGreaterThan(sits);
  // (stood up a moment ago: no seat; SEAT.again on, one)
  const h = beside(deck);
  expect(ses.pull(h)).toBe(true);
  ses.letGo(h);
  expect(ses.canSit(beside(deck))).toBe(false);
  await sat(ses, beside(deck, 3), 31);
  expect(ses.canSit(beside(deck))).toBe(true);
  // (its cost, asked once a frame by the HUD: beside the seat, and 3 m off)
  const us = (o: Sitter) => { const t: number[] = []; for (let r = 0; r < 9; r++) { const t0 = performance.now(); for (let i = 0; i < 10000; i++) ses.canSit(o); t.push((performance.now() - t0) / 10); } return t.sort((x, y) => x - y)[4]; };
  console.log(`canSit: ${us(beside(deck)).toFixed(3)} µs a call beside the seat, ${us(beside(deck, 3)).toFixed(3)} µs 3 m off (medians of 9 × 10,000)`);
  ses.dispose();
}, 60000);

/** Whether the hero is drawn sitting (HeroState.seated, set by the seat). */
const seatedOf = (h: object) => (h as { seated?: boolean }).seated === true;
/** The rig's joint j, hero-local (x right, y up from the feet's place, z ahead). */
const jointOf = (rig: ReturnType<typeof createHeroRig>, j: number) => [rig.local[3 * j], rig.local[3 * j + 1], rig.local[3 * j + 2]];

test('sat, the hero sits (the rig\'s seated pose): hips on the deck, knees up, feet out before them, hands on the knees; stood up, they stand', async () => {
  const { ses, deck } = await carted();
  const b = beside(deck), h = createHeroState(b.x, b.z, b.yaw, SEED);
  h.y = b.y;
  await sat(ses, h, 2);
  expect(ses.pull(h)).toBe(true);
  expect(seatedOf(h)).toBe(true);
  const rig = createHeroRig();
  for (let i = 0; i < 60; i++) { await sat(ses, h, 1); updateHeroRig(rig, h, 1 / 60); }
  const [pelvis, chest, knee, ankle, hand] = [JOINT.pelvis, JOINT.chest, JOINT.kneeL, JOINT.ankleL, JOINT.handL].map((j) => jointOf(rig, j));
  console.log(`sat: hips ${pelvis[1].toFixed(2)} m over the deck, chest ${chest[1].toFixed(2)}, knee ${knee[1].toFixed(2)} up; `
    + `the foot ${ankle[2].toFixed(2)} m ahead, ${ankle[1].toFixed(2)} up; the hand ${Math.hypot(hand[0] - knee[0], hand[1] - knee[1], hand[2] - knee[2]).toFixed(2)} m from the knee`);
  expect(pelvis[1]).toBeLessThan(0.25);
  expect(chest[1] - pelvis[1]).toBeGreaterThan(0.3);
  expect(knee[1]).toBeGreaterThan(pelvis[1] + 0.1);
  expect(ankle[2]).toBeGreaterThan(0.4);
  expect(ankle[1]).toBeLessThan(0.15);
  expect(Math.hypot(hand[0] - knee[0], hand[1] - knee[1], hand[2] - knee[2])).toBeLessThan(0.15);
  // (stood up: the seat's flag down, and they stand again as they fall)
  expect(ses.letGo(h)).toBe(true);
  expect(seatedOf(h)).toBe(false);
  for (let i = 0; i < 60; i++) updateHeroRig(rig, h, 1 / 60);
  console.log(`stood up: hips ${jointOf(rig, JOINT.pelvis)[1].toFixed(2)} m over their feet`);
  expect(jointOf(rig, JOINT.pelvis)[1]).toBeGreaterThan(0.7);
  ses.dispose();
}, 30000);

test('the others see them sit: their snapshot says so, and the body drawn for them sits, then stands once they stood up', () => {
  const sp = spawnCamp(SEED)!, s = createHeroState(sp.x, sp.z, 0, SEED);
  const inbox: Array<[string, number, number[]]> = [];
  const link = {
    inWorld: () => true, peers: () => new Map([['a', 0]]), peerName: (id: string) => id,
    drain: (take: (id: string, at: number, d: number[]) => void) => { for (const [id, at, d] of inbox) take(id, at, d); inbox.length = 0; },
    sendState: () => {}, drainCombat: () => {}, sendCombat: () => {}, takeClock: () => null, sendClock: () => {}, keepsClock: () => false,
  };
  const r = new RemoteHeroes();
  let local = 0;
  /** 1 s of their snapshots (every 100 ms) and this game's frames; the drawn hips' height over their feet. */
  const play = (from: number) => {
    for (let t = from; t < from + 1000; t += 100) {
      inbox.push(['a', t, encodeSnapshot(s, t, [])]);
      for (; local < t + 100; local += 1000 / 60) r.update(link as never, local, 1 / 60);
    }
    return r.pack(sp.x, 0, sp.z, 4)[0][3 * JOINT.pelvis + 1] - (s.y - PLAYER.groundBias);
  };
  (s as { seated?: boolean }).seated = true;
  s.clinging = true;
  const sitting = play(0);
  const told = seatedOf(r.list()[0].body);
  (s as { seated?: boolean }).seated = false;
  s.clinging = false;
  const standing = play(1000);
  console.log(`drawn for the others: sat, the hips ${sitting.toFixed(2)} m over the feet (told ${told}); stood up, ${standing.toFixed(2)} m`);
  expect(told).toBe(true);
  expect(sitting).toBeLessThan(0.25);
  expect(standing).toBeGreaterThan(0.7);
});

/**
 * The hero sat on the cart's seat in the game's combat world, and a crate thrown at them from their left at v m/s, at its
 * highest as it meets them (its side 0.75 m from their middle, 0.15 s after it was thrown), its middle `over` m over their
 * feet, level: what the world made of it. `theirs`: another player's camp crate instead, streamed by its owner at v m/s
 * along a level line `over` m over the rider's feet, from 2.5 m to their left to past them (their objects the engine lets
 * pass through the hero's body: the game judges those by their path).
 */
async function strikeSat(v: number, over: number, theirs = false) {
  // (the world first: making it empties the free list, which would take the cart with it)
  const s = createHeroState(F.x, F.z, 0, SEED), w = new CombatWorld(s, SEED), inp = createCombatInput(), rig = createHeroRig();
  w.campsOn = false;
  const { ses, deck } = await carted();
  w.rockPhysics = ses;
  const b = beside(deck);
  placeHero(s, b.x, b.y, b.z, 0, 0, 0, b.yaw, SEED);
  const frame = async () => { w.step(DT, inp); updateHeroRig(rig, w.hero, w.heroDt, w.pose); w.heroLocal = rig.local; await Promise.resolve(); };
  for (let i = 0; i < 3; i++) await frame();
  expect(ses.pull(s)).toBe(true);
  for (let i = 0; i < 30; i++) await frame();
  expect(ses.seated).toBe(true);
  const health = w.health, acts = new Set<string>();
  if (theirs) {
    const lx = -Math.cos(s.yaw), lz = Math.sin(s.yaw), feet = s.y - PLAYER.groundBias;
    // (their conjured crate: a name in the conjured run (from 2^19, as the cart's deck's) other than this player's; its word
    // gives its middle)
    const ix = deck.ix + (deck.ix + 1 < 2 * 524288 ? 1 : -1);
    for (let i = 0; i < 40; i++) {
      const a = 2.5 - v * DT * i, x = s.x + lx * a, z = s.z + lz * a;
      ses.receive([ROCK_MSG.state, PROP_TIER, ix, 0, 0, x, feet + over, z, 0, 0, 0, 1, -lx * v, 0, -lz * v, 0, 0, 0]);
      await frame(); acts.add(w.act);
    }
    const out = { acts, lost: health - w.health, seated: ses.seated, off: offSeat(s, deck) };
    ses.dispose();
    return out;
  }
  // (this player's crate, made on the land 5 m to their left (not before them: the cart is there), then thrown from there)
  const lx = -Math.cos(s.yaw), lz = Math.sin(s.yaw), t = 0.15, d = 0.75 + v * t, g = PLAYER.gravity, feet = s.y - PLAYER.groundBias;
  const gx = s.x + lx * 5, gz = s.z + lz * 5;
  expect(ses.conjure({ x: gx, y: E(gx, gz) + PLAYER.groundBias, z: gz, yaw: Math.atan2(lx, lz) })).toBe(true);
  const c = freeRocks().filter((r) => r.tier === PROP_TIER && !ses.carted.includes(r)).sort((p, q) => Math.hypot(p.x - gx, p.z - gz) - Math.hypot(q.x - gx, q.z - gz))[0];
  // (thrown as by another hand: harming as a camp crate does, not as a fresh conjured one, which harms no one till at rest)
  let_go(c, s.x + lx * d, feet + over - g * t * t / 2, s.z + lz * d);
  c.vx = -lx * v; c.vz = -lz * v; c.vy = g * t; c.struck = 0;
  for (let i = 0; i < 60; i++) { await frame(); acts.add(w.act); }
  const out = { acts, lost: health - w.health, seated: ses.seated, off: offSeat(s, deck) };
  ses.dispose();
  return out;
}

test('sat, what flies at them strikes them as it would standing: a crate at 8 m/s throws them limp off the seat; at 4 m/s a knock, and they stay on', async () => {
  const hard = await strikeSat(8, 0.5), soft = await strikeSat(4, 0.5);
  console.log(`struck sat at 8 m/s: ${[...hard.acts].join(', ')}, ${hard.lost} quarter(s) lost, seated ${hard.seated}; at 4 m/s: `
    + `${[...soft.acts].join(', ')}, ${soft.lost} lost, seated ${soft.seated}, ${soft.off.toFixed(4)} m off the seat`);
  expect(hard.acts.has('thrown')).toBe(true);
  expect(hard.lost).toBeGreaterThan(0);
  expect(hard.seated).toBe(false);
  expect(soft.acts.has('hurt')).toBe(true);
  expect(soft.acts.has('thrown')).toBe(false);
  expect(soft.lost).toBe(1);
  expect(soft.seated).toBe(true);
  expect(soft.off).toBeLessThan(0.01);
}, 60000);

test('sat, a crate flying over their head (its middle 1.7 m over their feet, where a standing hero is) passes them by', async () => {
  const over = await strikeSat(8, 1.7);
  console.log(`a crate at 8 m/s 1.7 m over a seated rider's feet: ${[...over.acts].join(', ')}, ${over.lost} lost, seated ${over.seated}`);
  expect(over.lost).toBe(0);
  expect(over.seated).toBe(true);
}, 60000);

test("sat, another player's crate (which passes through the hero's body in the engine) strikes them by its path as the seated body is: at their middle it throws them off; 2 m over their feet (it would graze the head of one standing) it passes", async () => {
  const at = await strikeSat(8, 0.5, true), over = await strikeSat(8, 2, true);
  console.log(`another player's crate at 8 m/s at a seated rider's middle: ${[...at.acts].join(', ')}, ${at.lost} lost, seated ${at.seated}; `
    + `2 m over their feet: ${[...over.acts].join(', ')}, ${over.lost} lost, seated ${over.seated}`);
  expect(at.acts.has('thrown')).toBe(true);
  expect(at.seated).toBe(false);
  expect(over.lost).toBe(0);
  expect(over.seated).toBe(true);
}, 60000);

test("the owner's key by the board works its hand brake, beside its deck the seat; sat, the cart key does nothing", async () => {
  const { ses, deck, parts } = await carted();
  const b0 = ses.braked;
  const h: Sitter = { ...walker(0.9), move: 'ground' };
  expect(ses.pull(h)).toBe(true);
  expect(ses.braked).toBe(!b0);
  expect(h.clinging ?? false).toBe(false);
  // (within the seat's reach of the deck's middle but by the board: beside its end, and behind it; each the brake)
  for (const [d, f] of [[1, -0.6], [0.3, -1.1]]) {
    const k = ses.braked, o = beside(deck, d, f);
    expect(ses.pull(o)).toBe(true);
    expect(ses.braked).toBe(!k);
    expect(o.clinging ?? false).toBe(false);
    expect(ses.seated).toBe(false);
  }
  const s = beside(deck, 1, -0.2);
  expect(ses.pull(s)).toBe(true);
  expect(s.clinging).toBe(true);
  const at = parts.map((b) => [b.x, b.z]);
  expect(ses.cart(s)).toBe(false);
  expect(ses.haul(s)).toBe(false);
  for (let i = 0; i < 6; i++) expect(Math.hypot(parts[i].x - at[i][0], parts[i].z - at[i][1])).toBeLessThan(1e-9);
  // (mounted on a horse while sat: let go)
  s.riding = true;
  await sat(ses, s, 1);
  expect(ses.seated).toBe(false);
  expect(s.clinging).toBe(false);
  s.riding = false;
  // (too far from the deck: nothing)
  await sat(ses, s, 40);
  expect(ses.pull(beside(deck, 2.2))).toBe(false);
  ses.dispose();
}, 30000);

test("sat on, the deck bears the rider's weight: it sits lower on its springs, and rises again once they stand up and step off", async () => {
  const { ses, deck } = await carted();
  const h = beside(deck);
  await sat(ses, h, 60);
  const y0 = deck.y;
  expect(ses.pull(h)).toBe(true);
  await sat(ses, h, 120);
  const y1 = deck.y;
  ses.letGo(h);
  Object.assign(h, beside(deck, 3));
  await sat(ses, h, 120);
  const y2 = deck.y;
  console.log(`the deck ${y0.toFixed(4)} m empty, ${y1.toFixed(4)} m sat on (${((y0 - y1) * 1000).toFixed(1)} mm lower), ${y2.toFixed(4)} m after`);
  expect(y0 - y1).toBeGreaterThan(0.008);
  expect(Math.abs(y2 - y0)).toBeLessThan(0.005);
  ses.dispose();
}, 30000);

test('sat and stood up again, the others are told: the seat by its deck\'s name and where they sit, then that they stood up', async () => {
  const { ses, deck } = await carted();
  ses.outgoing(1e6);
  const h = beside(deck);
  expect(ses.pull(h)).toBe(true);
  const sit = seatSaid(ses.outgoing(2e6));
  expect(sit.length).toBe(1);
  expect(sit[0].slice(0, 6)).toEqual([ROCK_MSG.state, 0, deck.ix, 1, 20, 1]);
  expect(Math.hypot(sit[0][6] - h.x, sit[0][7] - h.y, sit[0][8] - h.z)).toBeLessThan(1e-9);
  expect(offSeat({ x: sit[0][6], y: sit[0][7], z: sit[0][8] }, deck)).toBeLessThan(0.01);
  expect(sit[0].slice(9)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0]);
  await sat(ses, h, 30);
  expect(seatSaid(ses.outgoing(3e6))).toEqual([]);
  ses.letGo(h);
  expect(seatSaid(ses.outgoing(4e6))).toEqual([[ROCK_MSG.state, 0, deck.ix, 1, 20, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]]);
  ses.dispose();
}, 30000);

test('sat, the hero put elsewhere by the game (a respawn, a portal: placeHero) or thrown limp is let go as they are, and the others are told', async () => {
  const { ses, deck } = await carted();
  const b = beside(deck), h = createHeroState(b.x, b.z, b.yaw, SEED);
  expect(ses.pull(h)).toBe(true);
  await sat(ses, h, 5);
  ses.outgoing(1e6);
  const stood = [[ROCK_MSG.state, 0, deck.ix, 1, 20, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]];
  // (put 30 m off, as a respawn puts them: not brought back to the seat)
  const x1 = b.x + 30, y1 = E(x1, b.z) + PLAYER.groundBias;
  placeHero(h, x1, y1, b.z, 0, 0, 0, 0, SEED);
  await sat(ses, h, 1);
  expect(ses.seated).toBe(false);
  expect(h.x).toBe(x1);
  expect(seatSaid(ses.outgoing(2e6))).toEqual(stood);
  // (sat again, then thrown limp: the engine's parts have their body now, and the seat lets go of it)
  placeHero(h, b.x, b.y, b.z, 0, 0, 0, b.yaw, SEED);
  await sat(ses, h, 40);
  expect(ses.pull(h)).toBe(true);
  await sat(ses, h, 5);
  ses.outgoing(3e6);
  const pose = (() => { const rig = createHeroRig(); updateHeroRig(rig, createHeroState(0, 0, 0, SEED), 1 / 60); return rig.local; })();
  const p = new Float64Array(RAG_N * 3), v = new Float64Array(RAG_N * 3);
  for (let j = 0; j < RAG_N; j++) { p[3 * j] = h.x + pose[3 * j]; p[3 * j + 1] = h.y - PLAYER.groundBias + pose[3 * j + 1] + 0.05; p[3 * j + 2] = h.z + pose[3 * j + 2]; }
  expect(ses.solids.limp!.begin(p, v)).toBe(true);
  await sat(ses, h, 1);
  expect(ses.seated).toBe(false);
  expect(h.clinging).toBe(false);
  expect(seatSaid(ses.outgoing(4e6))).toEqual(stood);
  ses.dispose();
}, 30000);

test("told another player sits on this game's cart: their body, once where they sat, is held on this seat as it rolls and weighs on it; told they stood up, it is let be", async () => {
  const { ses, deck, parts } = await carted();
  const me: Sitter = { ...walker(-3), move: 'ground' };
  const s = seatOf(deck), there = { x: s[0], y: s[1] + PLAYER.groundBias, z: s[2] };
  // (made as the game makes another player's body, and put each frame where their own game shows them: 0.2 m off)
  const r = createHeroState(there.x + 0.2, there.z, 0, SEED) as unknown as Sitter;
  const shown = () => { r.x = there.x + 0.2; r.y = there.y; r.z = there.z; };
  shown(); await sat(ses, me, 60, [r]);
  const y0 = deck.y;
  // (what is not a seat told of a cart here changes nothing)
  const said = (ix: number, iz: number, on: number, tail = 0) => [ROCK_MSG.state, 0, ix, iz, 20, on, there.x, there.y, there.z, tail, 0, 0, 0, 0, 0, 0, 0, 0];
  for (const d of [said(deck.ix, 2, 1), said(5, 1, 1), said(deck.ix, 1, 2), said(deck.ix, 1, 1, 1), said(deck.ix + 3, 1, 1)]) ses.receive(d);
  shown(); await sat(ses, me, 1, [r]);
  expect(r.x).toBe(there.x + 0.2);
  ses.receive(said(deck.ix, 1, 1));
  shown(); await sat(ses, me, 1, [r]);
  expect(offSeat(r, deck)).toBeLessThan(0.01);
  for (let i = 0; i < 120; i++) { shown(); await sat(ses, me, 1, [r]); }
  const y1 = deck.y;
  const a0 = along(deck);
  shove(parts, 3);
  let worst = 0;
  for (let i = 0; i < 120; i++) { shown(); await sat(ses, me, 1, [r], true); worst = Math.max(worst, offSeat(r, deck)); }
  console.log(`another player sat on it: the deck ${((y0 - y1) * 1000).toFixed(1)} mm lower; shoved, it went ${(along(deck) - a0).toFixed(2)} m, their body at most ${worst.toFixed(4)} m off the seat`);
  expect(y0 - y1).toBeGreaterThan(0.008);
  expect(along(deck) - a0).toBeGreaterThan(1.5);
  expect(worst).toBeLessThan(0.01);
  // (this game's own hero may not sit where they sit: the key there works the owner's brake, as by the board)
  ses.pull(beside(deck));
  expect(ses.seated).toBe(false);
  ses.receive([ROCK_MSG.state, 0, deck.ix, 1, 20, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  shown(); await sat(ses, me, 1, [r]);
  expect(r.x).toBe(there.x + 0.2);
  ses.dispose();
}, 60000);

test("told another player sits on this game's cart while their body is still shown beside it (the word comes first): their body is held on the seat once shown near it, and coming onto it barely moves the cart", async () => {
  const { ses, deck } = await carted();
  const me: Sitter = { ...walker(-3), move: 'ground' };
  const b = beside(deck), r = createHeroState(b.x, b.z, b.yaw, SEED) as unknown as Sitter;
  await sat(ses, me, 60, [r]);
  const x0 = deck.x, z0 = deck.z, s = seatOf(deck), there = [s[0], s[1] + PLAYER.groundBias, s[2]];
  ses.receive([ROCK_MSG.state, 0, deck.ix, 1, 20, 1, there[0], there[1], there[2], 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  // (their body as their snapshots show it: from where they stood to the seat in 4 frames (17 m/s), then there)
  for (let k = 1; k <= 30; k++) {
    const f = Math.min(1, k / 4);
    r.x = b.x + (there[0] - b.x) * f; r.y = b.y + (there[1] - b.y) * f; r.z = b.z + (there[2] - b.z) * f;
    await sat(ses, me, 1, [r]);
    if (k >= 4) expect(offSeat(r, deck)).toBeLessThan(0.01);
  }
  console.log(`a rider's body shown coming onto the seat: the cart moved ${(Math.hypot(deck.x - x0, deck.z - z0) * 1000).toFixed(1)} mm`);
  // (it moves 2.7–7.0 mm as the deck's size is nudged by 1e-7..1e-5: the solver's rounding; so within 1 cm)
  expect(Math.hypot(deck.x - x0, deck.z - z0)).toBeLessThan(0.01);
  ses.dispose();
}, 30000);

test("another player's cart: this hero sits on it as on their own, pressing nothing on it, and is let go once it is put far off", async () => {
  // the owner's game: their cart, all they tell of it
  const { ses: A } = await scene();
  A.outgoing(1e6);
  expect(A.cart(hero())).toBe(true);
  const name = A.carted[0].ix, heard = A.outgoing(2e6).map((d) => [...d]);
  A.dispose();
  // this game: the same cart under another name
  const { ses: B } = await scene();
  const theirs = (d: readonly number[]) => { const e = [...d]; e[2] += 1; if (e[4] === 4 || e[4] === 6) e[6] += 1; return e; };
  for (const d of heard) B.receive(theirs(d));
  const deck = freeRocks().find((b) => b.tier === PROP_TIER && b.ix === name + 1 && b.iz === 1)!;
  const h = beside(deck);
  await sat(B, h, 120);
  const y0 = deck.y;
  expect(B.pull(h)).toBe(true);
  expect(seatSaid(B.outgoing(3e6))[0].slice(0, 6)).toEqual([ROCK_MSG.state, 0, deck.ix, 1, 20, 1]);
  await sat(B, h, 120);
  expect(offSeat(h, deck)).toBeLessThan(0.01);
  expect(Math.abs(deck.y - y0)).toBeLessThan(0.002);
  expect(B.rides(deck)).toBe(true);
  expect(freeRocks().filter((b) => b.ix === deck.ix && b.iz > 0 && B.rides(b)).length).toBe(6);
  // (its owner puts it 20 m off: the rider is let go where they were, not taken with it)
  const at = [h.x, h.z];
  B.receive([ROCK_MSG.state, PROP_TIER, deck.ix, 1, 1, deck.x + 20, deck.y, deck.z, deck.qx, deck.qy, deck.qz, deck.qw, 0, 0, 0, 0, 0, 0]);
  await sat(B, h, 1);
  expect(h.clinging).toBe(false);
  expect(Math.hypot(h.x - at[0], h.z - at[1])).toBeLessThan(0.1);
  expect(seatSaid(B.outgoing(4e6))).toEqual([[ROCK_MSG.state, 0, deck.ix, 1, 20, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]]);
  B.dispose();
}, 60000);

test("sat on another player's cart, a word come late puts this game's copy of it far on at once: the rider goes with it, as far as the cart went since the word before; put as far a frame after a word, they are let go", async () => {
  const { ses: A } = await scene();
  A.outgoing(1e6);
  expect(A.cart(hero())).toBe(true);
  const name = A.carted[0].ix, heard = A.outgoing(2e6).map((d) => [...d]);
  A.dispose();
  const { ses: B } = await scene();
  const theirs = (d: readonly number[]) => { const e = [...d]; e[2] += 1; if (e[4] === 4 || e[4] === 6) e[6] += 1; return e; };
  for (const d of heard) B.receive(theirs(d));
  const deck = freeRocks().find((b) => b.tier === PROP_TIER && b.ix === name + 1 && b.iz === 1)!;
  const h = beside(deck);
  await sat(B, h, 120);
  expect(B.pull(h)).toBe(true);
  await sat(B, h, 30);
  // (its owner's word: the deck at x, z going v m/s its own way)
  const f = turned(deck, [0, 0, 1]), fx = f[0] - deck.x, fz = f[2] - deck.z;
  const word = (x: number, z: number, v: number) =>
    B.receive([ROCK_MSG.state, PROP_TIER, deck.ix, 1, 1, x, deck.y, z, deck.qx, deck.qy, deck.qz, deck.qw, v * fx, 0, v * fz, 0, 0, 0]);
  // (hauled at 3.5 m/s, told each frame; then no word for 0.9 s, and the next puts it 3 m on from where its copy went)
  for (let i = 0; i < 30; i++) { word(deck.x + 3.5 * DT * fx, deck.z + 3.5 * DT * fz, 3.5); await sat(B, h, 1); }
  expect(h.clinging).toBe(true);
  await sat(B, h, 54);
  word(deck.x + 3 * fx, deck.z + 3 * fz, 3.5);
  await sat(B, h, 1);
  const late = [h.clinging, offSeat(h, deck)] as const;
  // (a frame on, told it is 3 m further and still: put there, as no cart goes in a frame)
  const at = [h.x, h.z];
  word(deck.x + 3 * fx, deck.z + 3 * fz, 0);
  await sat(B, h, 1);
  expect(late[0]).toBe(true);
  expect(late[1]).toBeLessThan(0.01);
  expect(h.clinging).toBe(false);
  expect(Math.hypot(h.x - at[0], h.z - at[1])).toBeLessThan(0.1);
  B.dispose();
}, 60000);

test('braked on a slope of 0.15, a rider on its seat: it comes to rest lower under them and sleeps, held as it is empty; stood up, it rises and sleeps again', async () => {
  const ses = await sloped();
  const down = Math.atan2(SL.fx, SL.fz);
  expect(ses.cart(onSL(-2.4, down))).toBe(true);
  const deck = ses.carted[0];
  expect(ses.braked).toBe(true);
  await stepOn(ses, deck, 120);
  const y0 = deck.y;
  const h = beside(deck);
  expect(ses.pull(h)).toBe(true);
  await stepOn(ses, deck, 60);
  let x0 = deck.x, z0 = deck.z;
  await stepOn(ses, deck, 180);
  // (its body asleep, the rock lies 'loose': woken, the session's sweep sets it rolling)
  const crept = Math.hypot(deck.x - x0, deck.z - z0), awake = deck.state !== 'loose', y1 = deck.y;
  // (stood up and gone 3 m off)
  ses.letGo(h);
  Object.assign(h, beside(deck, 3));
  x0 = deck.x; z0 = deck.z;
  await stepOn(ses, deck, 180);
  const after = Math.hypot(deck.x - x0, deck.z - z0), awake2 = deck.state !== 'loose', y2 = deck.y;
  console.log(`braked on 0.15 with a rider: ${(crept * 1000).toFixed(1)} mm in 3 s after 1 s, asleep ${!awake}, ${((y0 - y1) * 1000).toFixed(1)} mm lower; stood up: ${((y2 - y1) * 1000).toFixed(1)} mm up, ${(after * 1000).toFixed(1)} mm on, asleep ${!awake2}`);
  expect(crept).toBeLessThan(0.003);
  expect(awake).toBe(false);
  expect(y0 - y1).toBeGreaterThan(0.005);
  expect(Math.abs(y2 - y0)).toBeLessThan(0.003);
  expect(after).toBeLessThan(0.003);
  expect(awake2).toBe(false);
  ses.dispose();
}, 60000);

test('hauled by its shafts, with or without another player on its seat, a frame as long as 100 ms (the game hitching) does not make the hauler let go', async () => {
  const got: string[] = [];
  let ok = true;
  for (const rider of [false, true]) for (const hitch of [0.04, 0.05, 0.06, 0.08, 0.1]) {
    const { ses, deck } = await carted();
    const h = walker(0.9);
    let foes: Sitter[] | undefined;
    if (rider) {
      // (another player told sat on it, their body made as the game makes it and held there)
      const s = seatOf(deck), r = createHeroState(s[0], s[2], 0, SEED) as unknown as Sitter;
      r.x = s[0]; r.y = s[1] + PLAYER.groundBias; r.z = s[2];
      foes = [r];
      ses.receive([ROCK_MSG.state, 0, deck.ix, 1, 20, 1, r.x, r.y, r.z, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    }
    const frame = (dt: number, vx = 0, vz = 0) => {
      h.x += vx * dt; h.z += vz * dt; h.vx = vx; h.vz = vz; h.y = E(h.x, h.z) + PLAYER.groundBias;
      ses.frame(dt, h.x, h.y, h.z, h, foes);
      for (const b of freeRocks()) if (b.state === 'flying' || b.state === 'rolling') ses.stepRock(b, dt);
    };
    for (let i = 0; i < 30; i++) frame(DT);
    expect(ses.haul(h)).toBe(true);
    const from = along(deck);
    // (2.5 s back along the way at 2.5 m/s, its 17th frame `hitch` s long and the next 7 ms: so the shafts let go in the
    // game two frames after one of 45.6 ms, a rider on the cart)
    for (let i = 0; i < 150; i++) frame(i === 16 ? hitch : i === 17 ? 0.007 : DT, -SX * 2.5, -CZ * 2.5);
    const went = from - along(deck), held = !foes || offSeat(foes[0], deck) < 0.01;
    got.push(`${rider ? 'ridden' : 'empty'} ${hitch * 1000} ms: ${ses.hauling ? 'held' : 'LET GO'} ${went.toFixed(2)} m${foes ? held ? '' : ' RIDER OFF' : ''}`);
    ok &&= ses.hauling && went > 5 && held;
    ses.dispose();
  }
  console.log(`hauled through a long frame: ${got.join('; ')}`);
  expect(ok).toBe(true);
}, 180000);

test('held by its shafts, a cart wedged fast lets go of the walker in a moment, the pull judged past its most', async () => {
  const { ses, deck, board } = await carted();
  const h = walker(0.9);
  walk(ses, h, board, 10);
  expect(ses.haul(h)).toBe(true);
  walk(ses, h, board, 30, -SX * 2.5, -CZ * 2.5);
  expect(ses.hauling).toBe(true);
  // (its deck held fast, as wedged: made immovable in the engine)
  ses.world.setKinematic(body(ses, deck)!, true);
  let n = 0, most = 0, far = 0;
  for (; n < 60 && ses.hauling; n++) { far = walk(ses, h, board, 1, -SX * 2.5, -CZ * 2.5); most = Math.max(most, ses.haulForce); }
  console.log(`wedged: let go after ${n} frames (${(n * DT).toFixed(2)} s), the judged pull at most ${most.toFixed(0)} N before, the hand ${far.toFixed(2)} m from the board`);
  expect(ses.hauling).toBe(false);
  expect(n * DT).toBeLessThan(0.5);
  ses.dispose();
});

test("sat on another player's cart, this game never tells the others it moves (its owner's to move): woken here as the rider sits, as in the game, it is not sent", async () => {
  // the owner's game: their cart, all they tell of it
  const { ses: A } = await scene();
  A.outgoing(1e6);
  expect(A.cart(hero())).toBe(true);
  const name = A.carted[0].ix, heard = A.outgoing(2e6).map((d) => [...d]);
  A.dispose();
  // this game: the same cart under another name, its owner's word over a second old (asleep there): this game's here
  const { ses: B } = await scene();
  const theirs = (d: readonly number[]) => { const e = [...d]; e[2] += 1; if (e[4] === 4 || e[4] === 6) e[6] += 1; return e; };
  for (const d of heard) B.receive(theirs(d));
  const deck = freeRocks().find((b) => b.tier === PROP_TIER && b.ix === name + 1 && b.iz === 1)!;
  const h = beside(deck);
  await sat(B, h, 120);
  B.outgoing(3e6);
  expect(B.pull(h)).toBe(true);
  // (woken here and moving a little: in the game the rider's body coming onto it woke it, and its copy here, out of its
  // owner's word, was 0.23 m from theirs when they next heard of it)
  const parts = freeRocks().filter((b) => b.tier === PROP_TIER && b.ix === deck.ix && b.iz > 0);
  for (const b of parts) { const k = body(B, b); if (k !== undefined) B.world.wake(k); }
  await sat(B, h, 1);
  for (const b of parts) { b.vx += 0.5; b.still = 0; }
  const x0 = deck.x;
  let told = 0;
  for (let i = 0; i < 30; i++) { await sat(B, h, 1); told += B.outgoing(4e6 + i * 200).filter((d) => d[2] === deck.ix && d[4] <= 3).length; }
  const moved = Math.abs(deck.x - x0);
  console.log(`sat on another's cart, woken and moving: ${(moved * 1000).toFixed(0)} mm, ${deck.state}, its state told ${told} times`);
  expect(moved).toBeGreaterThan(0.05);
  expect(B.seated).toBe(true);
  expect(told).toBe(0);
  B.dispose();
}, 60000);

test('hauled by its shafts at a steady 30 or 20 frames a second (each frame two or three engine steps), with or without another player on its seat, the hauler keeps hold and it goes at their pace', async () => {
  const got: string[] = [];
  let ok = true;
  for (const rider of [false, true]) for (const fr of [1 / 30, 1 / 20]) {
    const { ses, deck } = await carted();
    const h = walker(0.9);
    let foes: Sitter[] | undefined;
    if (rider) {
      const s = seatOf(deck), r = createHeroState(s[0], s[2], 0, SEED) as unknown as Sitter;
      r.x = s[0]; r.y = s[1] + PLAYER.groundBias; r.z = s[2];
      foes = [r];
      ses.receive([ROCK_MSG.state, 0, deck.ix, 1, 20, 1, r.x, r.y, r.z, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    }
    const frame = (dt: number, vx = 0, vz = 0) => {
      h.x += vx * dt; h.z += vz * dt; h.vx = vx; h.vz = vz; h.y = E(h.x, h.z) + PLAYER.groundBias;
      ses.frame(dt, h.x, h.y, h.z, h, foes);
      for (const b of freeRocks()) if (b.state === 'flying' || b.state === 'rolling') ses.stepRock(b, dt);
    };
    for (let i = 0; i < 30; i++) frame(DT);
    expect(ses.haul(h)).toBe(true);
    const from = along(deck);
    // (3 s back along the way at the game's hauling pace, 2.7 m/s: HAUL_PACE of the run)
    let most = 0;
    for (let t = 0; t < 3 - 1e-9 && ses.hauling; t += fr) { frame(fr, -SX * 2.7, -CZ * 2.7); most = Math.max(most, ses.haulForce); }
    const went = from - along(deck), held = !foes || offSeat(foes[0], deck) < 0.01;
    got.push(`${rider ? 'ridden' : 'empty'} ${(fr * 1000).toFixed(1)} ms: ${ses.hauling ? 'held' : 'LET GO'} ${went.toFixed(2)} m, the judged pull at most ${most.toFixed(0)} N${foes ? held ? '' : ' RIDER OFF' : ''}`);
    ok &&= ses.hauling && went > 7 && held;
    ses.dispose();
  }
  console.log(`hauled at a steady frame: ${got.join('; ')}`);
  expect(ok).toBe(true);
}, 180000);

test('a player who joins later finds another player\'s cart where it was left: whole, on its wheels, braked, and its rider, who sat before it was hauled away, held on its seat', async () => {
  const { ses, deck, parts, board } = await carted();
  const h = walker(0.9);
  const s0 = seatOf(deck), r = createHeroState(s0[0], s0[2], 0, SEED) as unknown as Sitter;
  r.x = s0[0]; r.y = s0[1] + PLAYER.groundBias; r.z = s0[2];
  // (the rider's game's word as they sat, before the cart was hauled away with them on it)
  const sat0 = [ROCK_MSG.state, 0, deck.ix, 1, 20, 1, r.x, r.y, r.z, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  ses.receive(sat0);
  const sent: number[][] = [sat0];
  let t = 1e6, i = 0;
  const frame = (vx = 0, vz = 0) => {
    h.x += vx * DT; h.z += vz * DT; h.vx = vx; h.vz = vz; h.y = E(h.x, h.z) + PLAYER.groundBias;
    ses.frame(DT, h.x, h.y, h.z, h, [r]);
    for (const b of freeRocks()) if (b.state === 'flying' || b.state === 'rolling') ses.stepRock(b, DT);
    if (++i % 6 === 0) for (const d of ses.outgoing(t += 100)) sent.push([...d]);
  };
  for (let k = 0; k < 30; k++) frame();
  expect(ses.haul(h)).toBe(true);
  for (let k = 0; k < 180; k++) frame(-SX * 2.7, -CZ * 2.7);
  expect(ses.hauling).toBe(true);
  expect(ses.haul(h)).toBe(true);
  expect(ses.hauling).toBe(false);
  for (let k = 0; k < 600 && moving(parts); k++) frame();
  expect(moving(parts)).toBe(false);
  // (braked by its board, and left)
  h.x = board.x - SX * 0.9; h.z = board.z - CZ * 0.9; h.yaw = YAW;
  for (let k = 0; k < 2; k++) frame();
  expect(ses.pull(h)).toBe(true);
  expect(ses.braked).toBe(true);
  for (let k = 0; k < 60; k++) frame();
  const end = parts.map((b) => [b.x, b.y, b.z]), stale = Math.hypot(sat0[6] - r.x, sat0[8] - r.z);
  ses.dispose();
  const told = (() => { const k = new WorldKept(); for (const d of sent) k.take(d); return [...k.all()]; })();
  // (one word for the cart as it was left, by its deck's name; its seat and its brake by that name too)
  expect(told.filter((d) => d[4] === 21).map((d) => [d[2], d[3]])).toEqual([[deck.ix, 1]]);
  expect(told.filter((d) => d[4] === 20).length).toBe(1);

  // another player's game, joining now: the same cart under another name, the rider where their own game sits them
  const { ses: B } = await scene();
  const theirs = (d: readonly number[]) => { const e = [...d]; if (e[2] === deck.ix) e[2] += 1; if ((e[4] === 4 || e[4] === 6) && e[6] === deck.ix) e[6] += 1; return e; };
  const n = freeRocks().length, me: Sitter = { ...hero(), vx: 0, vz: 0, move: 'ground' }, r2 = { ...r } as Sitter;
  for (const d of told) B.receive(theirs(d));
  await sat(B, me, 60, [r2]);
  const mine = freeRocks().filter((b) => b.tier === PROP_TIER && b.ix === deck.ix + 1), deckB = mine.find((b) => b.iz === 1)!;
  expect(freeRocks().length).toBe(n + 6);
  const offs = [1, 2, 3, 4, 5, 6].map((iz, k) => { const b = mine.find((o) => o.iz === iz)!; return Math.hypot(b.x - end[k][0], b.y - end[k][1], b.z - end[k][2]); });
  const braked = (B as unknown as { stuck: { braked(b: RockBody): boolean } }).stuck.braked(deckB);
  // (their snapshot a little off the seat each frame: held on it here)
  let worst = 0;
  for (let k = 0; k < 30; k++) { r2.x += 0.2; await sat(B, me, 1, [r2]); worst = Math.max(worst, offSeat(r2, deckB)); }
  const x0 = deckB.x, z0 = deckB.z;
  await sat(B, me, 180, [r2]);
  const crept = Math.hypot(deckB.x - x0, deckB.z - z0);
  console.log(`joined later: its parts ${offs.map((d) => d.toFixed(3)).join(', ')} m from where they were left, ${B.joints} joints, ${onWheels(B, deckB).length} on its wheels, braked ${braked}; its rider (their word from where they sat, ${stale.toFixed(2)} m back) at most ${worst.toFixed(4)} m off the seat; 3 s on it crept ${(crept * 1000).toFixed(1)} mm`);
  expect(stale).toBeGreaterThan(5);
  expect(Math.max(...offs)).toBeLessThan(0.05);
  expect(B.joints).toBe(5);
  expect(onWheels(B, deckB).length).toBe(4);
  expect(braked).toBe(true);
  expect(worst).toBeLessThan(0.01);
  expect(crept).toBeLessThan(0.02);
  // malformed, or not a cart's deck: nothing made, nothing moved
  const d0 = told.find((d) => d[4] === 21)!, bad = (f: (e: number[]) => void) => { const e = theirs(d0); e[2] += 5; f(e); return e; };
  for (const e of [bad((e) => { e[3] = 2; }), bad((e) => { e[1] = 0; }), bad((e) => { e[11] = 2; }), bad((e) => { e[2] = 2 ** 51 + 2; })]) B.receive(e);
  await sat(B, me, 2, [r2]);
  expect(freeRocks().length).toBe(n + 6);
  expect(B.joints).toBe(5);
  B.dispose();
}, 60000);


test('a player coming into the world takes nothing out of play here: the body made for them looks at this world, not seed 0', async () => {
  const { ses, parts } = await carted();
  const n = freeRocks().length;
  const sp = hero(3), s = createHeroState(sp.x, sp.z, 0, SEED), inbox: Array<[string, number, number[]]> = [['c', 0, encodeSnapshot(s, 0, [])]];
  const link = {
    inWorld: () => true, peers: () => new Map([['c', 0]]), peerName: (id: string) => id,
    drain: (take: (id: string, at: number, d: number[]) => void) => { for (const [id, at, d] of inbox) take(id, at, d); inbox.length = 0; },
    sendState: () => {}, drainCombat: () => {}, sendCombat: () => {}, takeClock: () => null, sendClock: () => {}, keepsClock: () => false,
  };
  new RemoteHeroes().update(link as never, 100, 1 / 60, 0, SEED);
  await step(ses, 30);
  const out = parts.filter((b) => !freeRocks().includes(b)).length;
  console.log(`a player came: ${freeRocks().length} of ${n} objects in play, the cart's parts out of play ${out}`);
  expect(out).toBe(0);
  expect(freeRocks().length).toBe(n);
  ses.dispose();
}, 30000);
