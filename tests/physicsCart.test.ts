/**
 * The hand cart (docs/PHYSICS.md, "Carts"): through a real session on the flattest ground near the spawn camp.
 */
import { beforeAll, expect, test } from 'bun:test';
import { elevation, lastLava, surfaceAt, waterLevel } from '../src/lib/terrainMath';
import { COMBAT, DEFAULT_SEED as SEED, HERO, PLAYER } from '../src/lib/constants';
import { CombatWorld, createCombatInput } from '../src/lib/combat/world';
import { createHeroState, heroPushes, placeHero } from '../src/lib/hero/locomotion';
import { createHeroRig, updateHeroRig } from '../src/lib/hero/rig';
import { spawnCamp } from '../src/lib/combat/foes';
import { PROP_TIER } from '../src/lib/rocks/tiers';
import { ROCK_MSG, collideRocks, freeRocks, resetRocks, type RockBody } from '../src/lib/rocks/field';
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
  expect(pairs(ses).filter((p) => p.kind === 'hinge').length).toBe(4);
  const at = parts.map((b) => [b.x, b.y, b.z]);
  await step(ses, 300);
  for (let i = 0; i < 6; i++) expect(Math.hypot(parts[i].x - at[i][0], parts[i].y - at[i][1], parts[i].z - at[i][2])).toBeLessThan(0.05);
  ses.dispose();
});

test('shoved, it rolls on well past where a crate stops, and comes to rest as one', async () => {
  const { ses, parts, deck, wheels } = await carted();
  const gaps = wheels.map((w) => apart(w, deck)), from = along(deck);
  shove(parts, 3);
  await step(ses, 5); await rested(ses, parts);
  const went = along(deck) - from;
  console.log(`the cart shoved at 3 m/s rolled ${went.toFixed(2)} m (a crate slides 0.41 m)`);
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
  expect(ses.outgoing(2e6).filter((d) => d[4] === 5 && d[3] === wheels[0].iz).length).toBe(1);
  // (and no cart while a part is in the hands)
  expect(ses.cart(hero(0))).toBe(false);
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

// ---- driving (docs/PHYSICS.md, "Motors") ----
/** A hero standing on the deck's middle: not walking, carried by the cart as the session carries them. */
type Rider = { x: number; y: number; z: number; vx: number; vz: number; yaw: number };
const rider = (deck: RockBody): Rider => ({ x: deck.x, y: deck.y + 0.1 + PLAYER.groundBias, z: deck.z, vx: 0, vz: 0, yaw: YAW });
/** The way the deck faces (its own z). */
const heading = (b: RockBody) => Math.atan2(2 * (b.qx * b.qz + b.qw * b.qy), 1 - 2 * (b.qx * b.qx + b.qy * b.qy));
const wrap = (a: number) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));
/** n frames of the rider on the cart, the stick held at (forward, strafe) with the camera looking along cam. */
function ride(ses: PhysicsSession, h: Rider, n: number, forward = 0, strafe = 0, cam = YAW): void {
  for (let i = 0; i < n; i++) {
    const floor = collideRocks(h, h.y, SEED, 0.35, 0.5, 1.7, HERO.walkSlope);
    h.y = Math.max(E(h.x, h.z), floor) + PLAYER.groundBias;
    const face = ses.steer(forward, strafe, cam);
    if (!Number.isNaN(face)) h.yaw = face;
    ses.frame(DT, h.x, h.y, h.z, h);
    for (const b of freeRocks()) if (b.state === 'flying' || b.state === 'rolling') ses.stepRock(b, DT);
  }
}

test('the hero on the deck drives the cart the way the camera looks, at a steady speed, riding along; let go, it coasts to rest', async () => {
  const { ses, parts, deck } = await carted();
  const h = rider(deck);
  ride(ses, h, 10);
  expect(ses.steer(1, 0, YAW)).toBeNaN();
  expect(ses.drive()).toBe(true);
  expect(ses.driving).toBe(true);
  const from = along(deck);
  ride(ses, h, 120, 1);
  const speed = deck.vx * SX + deck.vz * CZ;
  console.log(`drive: ${(along(deck) - from).toFixed(2)} m in 2 s, ${speed.toFixed(2)} m/s, heading off by ${wrap(heading(deck) - YAW).toFixed(3)} rad, upright ${up(deck).toFixed(3)}, the hero ${Math.hypot(h.x - deck.x, h.z - deck.z).toFixed(2)} m from the deck's middle`);
  expect(along(deck) - from).toBeGreaterThan(4);
  expect(speed).toBeGreaterThan(2.5);
  expect(speed).toBeLessThan(5);
  expect(Math.abs(wrap(heading(deck) - YAW))).toBeLessThan(0.2);
  expect(up(deck)).toBeGreaterThan(0.95);
  expect(Math.hypot(h.x - deck.x, h.z - deck.z)).toBeLessThan(0.6);
  expect(h.yaw).toBeCloseTo(heading(deck), 1);
  expect(ses.driving).toBe(true);
  // (the stick let go: it slows to a stop under the driver, still driven)
  ride(ses, h, 90);
  expect(Math.hypot(deck.vx, deck.vz)).toBeLessThan(0.3);
  // (pressed again: no longer driven, it rests)
  expect(ses.drive()).toBe(true);
  expect(ses.driving).toBe(false);
  for (let i = 0; i < 600 && moving(parts); i++) ride(ses, h, 1);
  expect(moving(parts)).toBe(false);
  ses.dispose();
}, 30000);

test('the stick held to the side turns it round toward that way', async () => {
  const { ses, deck } = await carted();
  const h = rider(deck);
  ride(ses, h, 10);
  expect(ses.drive()).toBe(true);
  ride(ses, h, 90, 0, 1);
  const turned = wrap(heading(deck) - YAW);
  console.log(`steer right: turned ${(turned * 180 / Math.PI).toFixed(1)}° in 1.5 s, upright ${up(deck).toFixed(3)}`);
  expect(turned).toBeGreaterThan(1.0);
  expect(turned).toBeLessThan(2.2);
  expect(up(deck)).toBeGreaterThan(0.95);
  ses.dispose();
}, 30000);

test('stepping off the deck ends the drive; off it, or with no cart, the press is no drive', async () => {
  const { ses, deck } = await carted();
  const h = rider(deck);
  ride(ses, h, 10);
  expect(ses.drive()).toBe(true);
  ride(ses, h, 30, 1);
  // (off beside it)
  h.x += CZ * 3; h.z -= SX * 3; h.y = E(h.x, h.z) + PLAYER.groundBias;
  ride(ses, h, 30, 1);
  expect(ses.driving).toBe(false);
  expect(ses.drive()).toBe(false);
  ses.dispose();
  const { ses: none } = await scene();
  expect(none.drive()).toBe(false);
  none.dispose();
}, 30000);

test('in the game the cart key on the deck drives it: the hero rides it, facing the way it goes, and does not walk off it', async () => {
  const { ses } = await scene();
  const s = createHeroState(F.x, F.z, YAW, SEED);
  const w = new CombatWorld(s, SEED), inp = createCombatInput(), rig = createHeroRig();
  w.campsOn = false;
  w.rockPhysics = ses;
  expect(ses.cart(hero())).toBe(true);
  const parts = ses.carted, deck = parts[0];
  await step(ses, 5); await rested(ses, parts);
  placeHero(s, deck.x, deck.y + 0.2, deck.z, 0, 0, 0, YAW, SEED);
  updateHeroRig(rig, s, DT, w.pose);
  w.heroLocal = rig.local;
  inp.camYaw = YAW;
  const go = async (n: number, f: (i: number) => void) => {
    for (let i = 0; i < n; i++) { f(i); w.step(DT, inp); updateHeroRig(rig, w.hero, w.heroDt, w.pose); await Promise.resolve(); }
  };
  const poofs: string[] = [];
  try {
    await go(20, () => {});
    await go(2, (i) => { inp.cart = i === 0; poofs.push(...w.events.slice(0, w.eventCount).map((e) => e.type)); });
    expect(ses.driving).toBe(true);
    expect(poofs).not.toContain('poof');
    const from = along(deck);
    await go(120, () => { inp.forward = 1; });
    console.log(`game drive: the cart went ${(along(deck) - from).toFixed(2)} m, the hero ${s.move} ${Math.hypot(s.x - deck.x, s.z - deck.z).toFixed(2)} m from the deck's middle, facing ${wrap(s.yaw - heading(deck)).toFixed(3)} rad off its way`);
    expect(along(deck) - from).toBeGreaterThan(4);
    expect(s.move).toBe('ground');
    expect(Math.hypot(s.x - deck.x, s.z - deck.z)).toBeLessThan(0.6);
    expect(Math.abs(wrap(s.yaw - heading(deck)))).toBeLessThan(0.3);
    expect(w.health).toBe(COMBAT.hearts * 4);
  } finally { heroPushes.on = false; }
  ses.dispose();
}, 30000);
