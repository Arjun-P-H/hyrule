/**
 * What slides and what rolls on the land, for its sound and its dust (docs/PHYSICS.md, "Sliding and rolling"): each
 * frame the session names the things going on the land (`rubs`), whether they roll or slide, what each is made of and
 * the ground under it; the game plays each as long as it goes (combat/sfx.ts) and throws up the ground's dust
 * (combat/scene.ts).
 */
import { beforeAll, expect, test } from 'bun:test';
import { slope, surfaceAt } from '../src/lib/terrainMath';
import { DEFAULT_SEED as SEED, PLAYER } from '../src/lib/constants';
import { spawnCamp } from '../src/lib/combat/foes';
import { trunksNear } from '../src/lib/forest/collision';
import { PROP_TIER, ROCK_PROP_KIND } from '../src/lib/rocks/tiers';
import { ROCK_KINDS } from '../src/lib/rocks/models';
import { addFree, dropRock, freeRocks, looseBody, resetRocks, type RockBody } from '../src/lib/rocks/field';
import { PHYS, PhysicsWorld, groundAt, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { EARTH, MATTER, MUD, SNOW, STONE, WOOD, groundKind } from '../src/lib/physics/ground';
import { PhysicsSession, type Rub } from '../src/lib/physics/session';
import { createHeroState } from '../src/lib/hero/locomotion';
import { CombatWorld, createCombatInput, type CombatEvent } from '../src/lib/combat/world';
import { CombatScene } from '../src/lib/combat/scene';
import { createHeroRig } from '../src/lib/hero/rig';
import { SPRITE, SPRITE_BYTES } from '../src/lib/gpu/combat.wgsl';

const DT = PHYS.dt, G = (x: number, z: number) => groundAt(x, z, SEED);
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

const camp = spawnCamp(SEED)!, out: [number, number] = [0, 0];
/** On rays out from the camp, the first place `ok` holds. */
function along(ok: (x: number, z: number) => boolean, far: number, step = 20): [number, number] {
  for (let r = step; r <= far; r += step) for (let a = 0; a < 32; a++) {
    const x = camp.x + r * Math.cos(a * Math.PI / 16), z = camp.z + r * Math.sin(a * Math.PI / 16);
    if (ok(x, z)) return [x, z];
  }
  throw new Error(`no such place within ${far} m of the camp`);
}
const dry = (x: number, z: number) => { const [l, w] = surfaceAt(x, z, SEED, out); return l > w + 0.3; };
const earth = (x: number, z: number) => [[1, 0], [-1, 0], [0, 1], [0, -1], [0, 0]].every(([dx, dz]) => { for (let d = 0; d <= 12; d += 2) if (groundKind(x + dx * d, z + dz * d, SEED) !== EARTH) return false; return true; });
const clear = (x: number, z: number) => !trunksNear(x, z, SEED, [], false).some((t) => Math.hypot(t.x - x, t.z - z) < 14);
const [EX, EZ] = along((x, z) => slope(x, z, SEED) < 0.04 && dry(x, z) && earth(x, z) && clear(x, z), 4000);

/** A session at (EX, EZ); `run` steps it n frames, each frame's rubs into `seen`. */
async function at() {
  resetRocks();
  const y = G(EX, EZ), seen: Rub[][] = [];
  const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(G, x0, z0, n, s, oy), EX, y, EZ);
  const run = async (n: number) => {
    for (let i = 0; i < n; i++) {
      ses.frame(DT, EX, y, EZ);
      seen.push(ses.rubs.map((r) => ({ ...r })));
      for (const r of freeRocks()) if ((r.state === 'flying' || r.state === 'rolling') && ses.stepRock(r, DT) === 'water') dropRock(r);
      await Promise.resolve();
    }
  };
  await run(30);
  seen.length = 0;
  return { ses, seen, run };
}
let n = 0;
/** A thing of kind `kind` (`size` m) set down on the land at (x, z), going vx m/s. */
function put(kind: number, size: number, x: number, z: number, vx: number, tier = PROP_TIER): RockBody {
  const b = looseBody(tier, 9000, 79000 + n++, kind, size, 0.5);
  b.x = x; b.z = z; b.y = G(x, z) + 0.5 * size + 0.02; b.vx = vx;
  b.state = 'rolling'; b.still = 0;
  addFree(b, SEED);
  return b;
}
const K = (name: string) => ROCK_KINDS.indexOf(name as (typeof ROCK_KINDS)[number]);
/** The frames b was heard in: its rubs, by its body's place (within 1 m). */
const of = (seen: Rub[][], b: RockBody, from: number, to: number) => seen.slice(from, to).flatMap((f) => f.filter((r) => Math.hypot(r.x - b.x, r.z - b.z) < 1.5));

test('a crate shoved along level earth slides there, wood on earth, as long as it goes, and is heard no more once still', async () => {
  const { ses, seen, run } = await at();
  const b = put(ROCK_PROP_KIND, 0.8, EX, EZ, 4);
  await run(120);
  const going = seen.findIndex((f) => f.length === 0 && seen.indexOf(f) > 3);
  const heard = seen.slice(0, 10).flat();
  console.log(`a crate shoved at 4 m/s: heard ${seen.filter((f) => f.length).length} frames of 120, the first ${heard.slice(0, 3).map((r) => `${MATTER[r.m]} on ${MATTER[r.n]} ${r.roll ? 'rolling' : 'sliding'} ${r.speed.toFixed(2)} m/s`).join(', ')}; still from frame ${going}`);
  expect(heard.length).toBeGreaterThan(5);
  expect(heard.every((r) => r.m === WOOD && r.n === EARTH && !r.roll)).toBe(true);
  expect(Math.max(...heard.map((r) => r.speed))).toBeGreaterThan(2);
  // (still, it is heard no more)
  expect(seen.slice(-20).every((f) => f.length === 0)).toBe(true);
  expect(b.state).toBe('loose');
  ses.dispose();
}, 30000);

test('a stone set rolling rolls, stone on earth (one shoved slides); a cart pushed along rolls on its wheels, wood on earth', async () => {
  for (const spin of [true, false]) {
    const { ses, seen, run } = await at();
    const b = put(K('stone'), 0.5, EX, EZ, 5, 1);
    // (turning as a ball of its size rolling at its speed would)
    if (spin) b.wz = -5 / 0.25;
    await run(60);
    const all = seen.flat(), rolled = all.filter((r) => r.roll).length;
    console.log(`a stone ${spin ? 'set rolling' : 'shoved'} at 5 m/s: ${all.length} rubs, ${rolled} rolling; ${all.slice(0, 2).map((r) => `${MATTER[r.m]} on ${MATTER[r.n]}`).join(', ')}`);
    expect(all.length).toBeGreaterThan(5);
    expect(all[0].m).toBe(STONE);
    if (spin) expect(rolled / all.length).toBeGreaterThan(0.5);
    else expect(rolled / all.length).toBeLessThan(0.2);
    ses.dispose();
  }
  {
    const { ses, seen, run } = await at();
    expect(ses.cart({ x: EX, y: G(EX, EZ) + PLAYER.groundBias, z: EZ, vx: 0, vz: 0, yaw: 0 })).toBe(true);
    await run(60);
    expect(ses.braked).toBe(false);
    seen.length = 0;
    for (const p of ses.carted) { p.vz = 3; p.state = 'rolling'; p.still = 0; }
    await run(30);
    const all = seen.flat();
    console.log(`a cart shoved at 3 m/s: ${all.length} rubs in 30 frames, ${all.filter((r) => r.roll).length} rolling; ${all.filter((r) => !r.roll || r.m !== WOOD || r.n !== EARTH).map((r) => `${MATTER[r.m]} on ${MATTER[r.n]} ${r.roll}`).join(", ")}; ${all.slice(0, 1).map((r) => `${MATTER[r.m]} on ${MATTER[r.n]} ${r.speed.toFixed(2)} m/s`).join('')}`);
    expect(all.length).toBeGreaterThan(10);
    expect(all.every((r) => r.roll && r.m === WOOD && r.n === EARTH)).toBe(true);
    ses.dispose();
  }
  {
    // (braked, by the hauler's key at its board, and dragged: its wheels held, it slides)
    const { ses, seen, run } = await at();
    expect(ses.cart({ x: EX, y: G(EX, EZ) + PLAYER.groundBias, z: EZ, vx: 0, vz: 0, yaw: 0 })).toBe(true);
    await run(60);
    const deck = ses.carted[0], board = ses.carted[5], d = Math.hypot(board.x - deck.x, board.z - deck.z);
    const fx = (board.x - deck.x) / d, fz = (board.z - deck.z) / d, bx = board.x + fx * 0.9, bz = board.z + fz * 0.9;
    if (!ses.braked) expect(ses.pull({ x: bx, y: G(bx, bz) + PLAYER.groundBias, z: bz, vx: 0, vz: 0, yaw: Math.atan2(fx, fz) })).toBe(true);
    expect(ses.braked).toBe(true);
    await run(30);
    seen.length = 0;
    for (const p of ses.carted) { p.vz = 3; p.state = 'rolling'; p.still = 0; }
    await run(20);
    const all = seen.flat();
    console.log(`a braked cart shoved at 3 m/s: ${all.length} rubs in 20 frames, ${all.filter((r) => !r.roll).length} sliding`);
    expect(all.length).toBeGreaterThan(5);
    expect(all.every((r) => !r.roll)).toBe(true);
    ses.dispose();
  }
}, 30000);

test('a crate shoved across a bigger crate slides on it, wood on wood, and is heard no more once still on it', async () => {
  const { ses, seen, run } = await at();
  const a = put(ROCK_PROP_KIND, 1.3, EX, EZ, 0);
  await run(60);
  const b = put(ROCK_PROP_KIND, 0.6, a.x - 0.3, a.z, 2);
  b.y = a.y + 0.65 + 0.3 + 0.01;
  seen.length = 0;
  await run(90);
  const on = of(seen, b, 0, 90), wood = on.filter((r) => r.n === WOOD);
  console.log(`a crate shoved at 2 m/s over a 1.3 m crate: ${wood.length} frames wood on wood (${on.length - wood.length} other), the first ${wood.slice(0, 3).map((r) => `${MATTER[r.m]} on ${MATTER[r.n]} ${r.roll ? 'rolling' : 'sliding'} ${r.speed.toFixed(2)} m/s`).join(', ')}; it came to rest ${(b.y - a.y).toFixed(2)} m over the big one's middle, ${(b.x - a.x + 0.3).toFixed(2)} m on`);
  expect(b.y - a.y).toBeGreaterThan(0.85);
  expect(wood.length).toBeGreaterThan(5);
  expect(on.every((r) => r.m === WOOD && r.n === WOOD && !r.roll)).toBe(true);
  expect(Math.max(...wood.map((r) => r.speed))).toBeGreaterThan(1);
  expect(seen.slice(-20).every((f) => f.length === 0)).toBe(true);
  ses.dispose();
}, 30000);

test('a cart shoved from under its load: the load slides on the deck, wood on wood, till it goes with it; the cart\'s own parts are not heard on each other', async () => {
  const { ses, seen, run } = await at();
  expect(ses.cart({ x: EX, y: G(EX, EZ) + PLAYER.groundBias, z: EZ, vx: 0, vz: 0, yaw: 0 })).toBe(true);
  await run(60);
  const deck = ses.carted[0], load = put(ROCK_PROP_KIND, 0.5, deck.x, deck.z, 0);
  load.y = deck.y + 0.1 + 0.25 + 0.02;
  await run(60);
  expect(Math.abs(load.y - (deck.y + 0.35))).toBeLessThan(0.05);
  seen.length = 0;
  for (const p of ses.carted) { p.vz = 3; p.state = 'rolling'; p.still = 0; }
  // (where the load was each frame: the cart takes it on)
  const was: number[][] = [];
  for (let i = 0; i < 30; i++) { await run(1); was.push([load.x, load.z]); }
  const all = seen.flat(), wood = all.filter((r) => r.n === WOOD);
  const offLoad = seen.flatMap((f, i) => f.filter((r) => r.n === WOOD && Math.hypot(r.x - was[i][0], r.z - was[i][1]) > 0.6));
  console.log(`a cart shoved at 3 m/s from under a 0.5 m crate: ${wood.length} rubs wood on wood (${offLoad.length} away from the load), the first ${wood.slice(0, 3).map((r) => `${r.roll ? 'rolling' : 'sliding'} ${r.speed.toFixed(2)} m/s`).join(', ')}; the load ${(load.z - deck.z).toFixed(2)} m along the deck, going ${Math.hypot(load.vx, load.vz).toFixed(2)} m/s with it at ${Math.hypot(deck.vx, deck.vz).toFixed(2)}`);
  expect(wood.length).toBeGreaterThan(3);
  expect(wood.every((r) => r.m === WOOD && !r.roll)).toBe(true);
  expect(offLoad.length).toBe(0);
  ses.dispose();
}, 30000);

test('the engine names a body going along another, either moving or fixed: the one on top first, then what it goes along', () => {
  const w = new PhysicsWorld(J, PLAYER.gravity), out: number[] = [];
  const slab = w.addBox(4, 0.25, 4, 0, -0.25, 0, 'static'), box = w.addBox(0.3, 0.3, 0.3, -2, 0.3, 0, 'dynamic');
  w.advance(DT);
  w.setVelocity(box, 4, 0, 0);
  const got: number[][] = [];
  for (let i = 0; i < 30; i++) { w.advance(DT); w.rubs(out); for (let k = 0; k < out.length; k += 7) got.push(out.slice(k, k + 7)); }
  console.log(`a box shoved at 4 m/s over a fixed slab: ${got.length} rubs in 30 steps, the first ${got.slice(0, 2).map((r) => `${r[0]} on ${r[1]} ${r[6] ? 'rolling' : 'sliding'} ${r[5].toFixed(2)} m/s`).join(', ')}`);
  expect(got.length).toBeGreaterThan(5);
  expect(got.every((r) => r[0] === box && r[1] === slab && r[6] === 0)).toBe(true);
  expect(got[0][5]).toBeGreaterThan(3);
  w.dispose();
});

test('in the game a thing going along the land is a slide or roll event each tick it goes, with what it is and the ground', async () => {
  const { ses, run } = await at();
  const w = new CombatWorld(createHeroState(EX + 6, EZ, 0, SEED), SEED), inp = createCombatInput();
  w.campsOn = false;
  w.rockPhysics = ses;
  await run(10);
  put(ROCK_PROP_KIND, 0.8, EX, EZ, 4);
  const got: { type: string; m: number; n: number; a: number }[] = [];
  let ticks = 0;
  for (let i = 0; i < 60; i++) {
    w.step(DT, inp);
    // (slide, roll, m and n are in combat/world.ts's CombatEvent, the owner's uncommitted lines)
    const es = w.events.slice(0, w.eventCount).filter((e) => (e.type as string) === 'slide' || (e.type as string) === 'roll') as (CombatEvent & { m: number; n: number })[];
    if (es.length) ticks++;
    for (const e of es) got.push({ type: e.type, m: e.m, n: e.n, a: e.a });
    await Promise.resolve();
  }
  console.log(`game: ${ticks} ticks heard, the first ${got.slice(0, 2).map((e) => `${e.type} ${MATTER[e.m]} on ${MATTER[e.n]} ${e.a.toFixed(2)}`).join(', ')}`);
  expect(ticks).toBeGreaterThan(5);
  expect(got.every((e) => e.type === 'slide' && e.m === WOOD && e.n === EARTH)).toBe(true);
  ses.dispose();
}, 30000);

test('the dust is the ground\'s: a slide on snow throws up white powder thickly, on mud a little dark, an impact on snow white', () => {
  const s = createHeroState(EX, EZ, 0, SEED), rig = createHeroRig();
  /** The puffs a scene holds after 30 ticks of eight things sliding (or one impact) on ground n: how many, their mean red. */
  const dust = (type: 'slide' | 'impact', n: number) => {
    const w = new CombatWorld(s, SEED), sc = new CombatScene();
    w.campsOn = false;
    for (let t = 0; t < (type === 'slide' ? 30 : 1); t++) {
      for (let k = 0; k < 8; k++) Object.assign(w.events[k], { type, x: s.x + 3 + k, y: s.y, z: s.z, a: type === 'slide' ? 4 : 10, m: WOOD, n });
      w.eventCount = type === 'slide' ? 8 : 1;
      sc.update(w, rig, DT);
    }
    const f = sc.pack(w, s.x - 3, s.y + 2, s.z), q = SPRITE_BYTES / 4;
    let puffs = 0, red = 0;
    for (let i = 0; i < f.nSprites; i++) if (f.sprites[i * q + 3] === SPRITE.puff) { puffs++; red += f.sprites[i * q + 16]; }
    return { puffs, red: puffs ? red / puffs : 0 };
  };
  const snow = dust('slide', SNOW), mud = dust('slide', MUD), earth = dust('slide', EARTH), hit = dust('impact', SNOW);
  console.log(`dust in 0.5 s of eight sliding at 4 m/s: snow ${snow.puffs} puffs (red ${snow.red.toFixed(2)}), earth ${earth.puffs} (${earth.red.toFixed(2)}), mud ${mud.puffs} (${mud.red.toFixed(2)}); an impact on snow ${hit.puffs} (${hit.red.toFixed(2)})`);
  expect(snow.puffs).toBeGreaterThan(2.5 * Math.max(1, mud.puffs));
  expect(snow.red).toBeGreaterThan(0.85);
  expect(earth.red).toBeCloseTo(0.36, 2);
  if (mud.puffs) expect(mud.red).toBeLessThan(0.25);
  expect(hit.red).toBeGreaterThan(0.85);
});
