/**
 * Contact events (docs/PHYSICS.md, "Impacts"): the engine reports where two bodies met and how fast they closed; the
 * session turns its crates', barrels' and rocks' blows into impacts (and their fall into water into splashes); the
 * game sounds and shows each, louder and dustier the harder it was.
 */
import { beforeAll, expect, test } from 'bun:test';
import { elevation, surfaceAt } from '../src/lib/terrainMath';
import { DEFAULT_SEED as SEED } from '../src/lib/constants';
import { spawnCamp } from '../src/lib/combat/foes';
import { PROP_TIER, ROCK_PROP_KIND } from '../src/lib/rocks/tiers';
import { addFree, dropRock, freeRocks, looseBody, resetRocks, type RockBody } from '../src/lib/rocks/field';
import { PHYS, PhysicsWorld, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';
import { createHeroState } from '../src/lib/hero/locomotion';
import { CombatWorld, createCombatInput } from '../src/lib/combat/world';
import { CombatScene } from '../src/lib/combat/scene';
import { createHeroRig } from '../src/lib/hero/rig';

const DT = PHYS.dt, G = 9.81, E = (x: number, z: number) => elevation(x, z, SEED, 0);
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

test('the engine reports a box landing on the floor: where, and its closing speed √(2gh); at rest, nothing more', () => {
  const w = new PhysicsWorld(J, G);
  const floor = w.addBox(10, 0.5, 10, 0, -0.5, 0, 'static');
  const box = w.addBox(0.3, 0.3, 0.3, 1, 3.3, 2);
  const hits: number[][] = [];
  for (let i = 0; i < 180; i++) { w.advance(DT); for (let k = 0; k < w.contacts.length; k += 6) hits.push(w.contacts.slice(k, k + 6)); }
  const first = hits[0];
  console.log(`engine: ${hits.length} contacts; first ${first[5].toFixed(2)} m/s at (${first.slice(2, 5).map((v) => v.toFixed(2)).join(', ')})`);
  expect(hits.length).toBeGreaterThan(0);
  expect([first[0], first[1]].sort()).toEqual([floor, box].sort());
  expect(Math.abs(first[5] - Math.sqrt(2 * G * 3))).toBeLessThan(0.6);
  expect(Math.hypot(first[2] - 1, first[3], first[4] - 2)).toBeLessThan(0.6);
  // (asleep on the floor: no more blows)
  w.advance(DT);
  expect(w.isActive(box)).toBe(false);
  expect(w.contacts.length).toBe(0);
  w.dispose();
});

const camp = spawnCamp(SEED)!;
/** Dry, flat land near the camp; and still water over 2 m deep (as tests/physicsWater.test.ts finds it). */
const SURF: [number, number] = [0, 0];
function spot(wet: boolean): [number, number] {
  for (let r = 10; r <= 4000; r += 10) for (let a = 0; a < 32; a++) {
    const x = camp.x + r * Math.cos(a * Math.PI / 16), z = camp.z + r * Math.sin(a * Math.PI / 16);
    const [land, water] = surfaceAt(x, z, SEED, SURF);
    if (wet ? water > land + 2 : water < land && Math.abs(E(x + 1, z) - E(x - 1, z)) + Math.abs(E(x, z + 1) - E(x, z - 1)) < 0.2) return [x, z];
  }
  throw new Error('no such spot');
}
const [DX, DZ] = spot(false), [WX, WZ] = spot(true);

async function session(x: number, z: number) {
  resetRocks();
  const y = surfaceAt(x, z, SEED, SURF)[1];
  const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), x, y, z);
  const seen: { x: number; y: number; z: number; speed: number; water: boolean }[] = [];
  const run = async (n: number) => {
    for (let i = 0; i < n; i++) {
      ses.frame(DT, x, y, z);
      seen.push(...ses.impacts);
      for (const r of freeRocks()) if ((r.state === 'flying' || r.state === 'rolling') && ses.stepRock(r, DT) === 'water') dropRock(r);
      await Promise.resolve();
    }
  };
  await run(30);
  expect(ses.world.windowHolds(x, z)).toBe(true);
  seen.length = 0;
  return { ses, seen, run };
}
let n = 0;
/** The big crate (a small one breaks at a fall of 2.3 m; this one too from higher, so the falls here are short). */
function crate(x: number, z: number, high: number): RockBody {
  const b = looseBody(PROP_TIER, 9000, 76000 + n++, ROCK_PROP_KIND, 1.3, 0.5);
  b.x = x; b.z = z; b.y = Math.max(...surfaceAt(x, z, SEED, SURF)) + high;
  b.state = 'flying'; b.still = 0;
  addFree(b, SEED);
  return b;
}

test('a crate let fall on the land makes one impact there, harder from higher; none while it lies still', async () => {
  const speeds: number[] = [];
  for (const high of [1, 2]) {
    const { ses, seen, run } = await session(DX, DZ);
    const b = crate(DX, DZ, high);
    await run(120);
    // (a crate thrown down hard tumbles a while)
    for (let i = 0; i < 20 && b.state !== 'loose'; i++) await run(30);
    console.log(`land, from ${high} m: ${seen.map((i) => i.speed.toFixed(2)).join(', ')} m/s; the crate ${b.state}`);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((i) => !i.water)).toBe(true);
    expect(Math.hypot(seen[0].x - DX, seen[0].z - DZ)).toBeLessThan(1);
    expect(Math.abs(seen[0].y - E(DX, DZ))).toBeLessThan(0.8);
    speeds.push(seen[0].speed);
    expect(b.state).toBe('loose');
    seen.length = 0;
    await run(60);
    expect(seen).toEqual([]);
    ses.dispose();
  }
  expect(speeds[1]).toBeGreaterThan(speeds[0] + 2);
}, 30000);

test('a crate let fall into still water makes a splash at the water line', async () => {
  const { ses, seen, run } = await session(WX, WZ);
  crate(WX, WZ, 3);
  await run(240);
  const water = surfaceAt(WX, WZ, SEED, SURF)[1], wet = seen.filter((i) => i.water);
  console.log(`water: ${seen.map((i) => `${i.water ? 'splash' : 'thud'} ${i.speed.toFixed(2)}`).join(', ')}`);
  expect(wet.length).toBe(1);
  expect(Math.abs(wet[0].y - water)).toBeLessThan(0.1);
  expect(wet[0].speed).toBeGreaterThan(5);
  ses.dispose();
}, 30000);

test('in the game a crate landing sounds an impact as hard as it hit, and one falling into water a splash', async () => {
  for (const [x, z, want] of [[DX, DZ, 'impact'], [WX, WZ, 'splash']] as const) {
    const { ses, run } = await session(x, z);
    const s = createHeroState(x + 6, z, 0, SEED);
    const w = new CombatWorld(s, SEED), inp = createCombatInput();
    w.campsOn = false;
    w.rockPhysics = ses;
    await run(10);
    crate(x, z, 4);
    const got: { type: string; a: number }[] = [];
    for (let i = 0; i < 240; i++) { w.step(DT, inp); got.push(...w.events.slice(0, w.eventCount).filter((e) => e.type === want || e.type === 'thud').map((e) => ({ type: e.type, a: e.a }))); await Promise.resolve(); }
    console.log(`game, ${want}: ${got.map((e) => `${e.type} ${e.a.toFixed(2)}`).join(', ')}`);
    expect(got.length).toBeGreaterThan(0);
    expect(got[0].type).toBe(want);
    expect(got[0].a).toBeGreaterThan(5);
    // (the session's impact is the one sound: the old landing thud is not heard over it)
    expect(got.some((e) => e.type === 'thud')).toBe(false);
    ses.dispose();
  }
}, 30000);

test('a hard impact raises more dust than a light one', () => {
  const dust = (speed: number) => {
    const s = createHeroState(DX, DZ, 0, SEED), w = new CombatWorld(s, SEED), sc = new CombatScene();
    w.campsOn = false;
    Object.assign(w.events[0], { type: 'impact', x: s.x + 3, y: s.y, z: s.z, a: speed });
    w.eventCount = 1;
    sc.update(w, createHeroRig(), DT);
    return sc.pack(w, s.x - 3, s.y + 2, s.z).nSprites;
  };
  const light = dust(2), hard = dust(14);
  console.log(`dust: ${light} sprites at 2 m/s, ${hard} at 14`);
  expect(light).toBeGreaterThan(0);
  expect(hard).toBeGreaterThan(light * 2);
});
