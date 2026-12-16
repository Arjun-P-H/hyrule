/**
 * What things are made of, for their sounds (docs/PHYSICS.md, "Sounds by matter"): each impact names the matter of
 * the two things that met (MATTER): the ground's kind where the land was struck (rock on the steep is stone), an
 * object's kind as it is drawn, a tree's wood, a ruin's stone; the game hands them on with its 'impact' event, and
 * combat/sfx.ts plays each as it sounds.
 */
import { beforeAll, expect, test } from 'bun:test';
import { slope, surfaceAt } from '../src/lib/terrainMath';
import { DEFAULT_SEED as SEED } from '../src/lib/constants';
import { spawnCamp } from '../src/lib/combat/foes';
import { trunksNear } from '../src/lib/forest/collision';
import { PROP_TIER, ROCK_PROP_KIND } from '../src/lib/rocks/tiers';
import { ROCK_KINDS, ROCK_LODS, ROCK_VERTEX_BYTES, buildRockModels } from '../src/lib/rocks/models';
import { addFree, dropRock, freeRocks, looseBody, resetRocks, type RockBody } from '../src/lib/rocks/field';
import { PHYS, groundAt, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { CLOTH, EARTH, GROUND, IRON, MATTER, SNOW, STONE, WOOD, groundKind, kindMatter } from '../src/lib/physics/ground';
import { PhysicsSession, type Impact } from '../src/lib/physics/session';
import { createHeroState } from '../src/lib/hero/locomotion';
import { CombatWorld, createCombatInput } from '../src/lib/combat/world';

const DT = PHYS.dt, G = (x: number, z: number) => groundAt(x, z, SEED);
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

test('each kind of object sounds as it is drawn: the material most of its finest mesh is drawn in', () => {
  const m = buildRockModels(), dv = new DataView(m.vertices);
  // (the rocks' shader's materials: rocks/models.ts ROCK_VERTEX_BYTES)
  const DRAWN: Record<number, number> = { 255: STONE, 0: WOOD, 64: CLOTH, 128: IRON };
  const got: string[] = [];
  ROCK_KINDS.forEach((kind, k) => {
    const { first, count } = m.meshes[k * ROCK_LODS], area = new Map<number, number>();
    expect(count % 3).toBe(0);
    const p = (v: number, c: number) => dv.getFloat32((first + v) * ROCK_VERTEX_BYTES + c * 4, true);
    for (let v = 0; v < count; v += 3) {
      const ax = p(v + 1, 0) - p(v, 0), ay = p(v + 1, 1) - p(v, 1), az = p(v + 1, 2) - p(v, 2);
      const bx = p(v + 2, 0) - p(v, 0), by = p(v + 2, 1) - p(v, 1), bz = p(v + 2, 2) - p(v, 2);
      const a = Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx) / 2, mat = dv.getUint8((first + v) * ROCK_VERTEX_BYTES + 19);
      area.set(mat, (area.get(mat) ?? 0) + a);
    }
    const most = [...area].sort((a, b) => b[1] - a[1])[0][0];
    got.push(`${kind} ${MATTER[kindMatter(k)]}`);
    expect(DRAWN[most]).toBeDefined();
    expect(MATTER[kindMatter(k)]).toBe(MATTER[DRAWN[most]]);
  });
  console.log(`as drawn: ${got.join(', ')}`);
});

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
/** Ground of kind k all round (x, z) out to r m, every 2 m. */
const round = (k: number, x: number, z: number, r: number) => [[1, 0], [-1, 0], [0, 1], [0, -1], [0, 0]].every(([dx, dz]) => { for (let d = 0; d <= r; d += 2) if (groundKind(x + dx * d, z + dz * d, SEED) !== k || !dry(x + dx * d, z + dz * d)) return false; return true; });
const level = (x: number, z: number) => slope(x, z, SEED) < 0.05;
const clear = (x: number, z: number, r: number) => !trunksNear(x, z, SEED, [], false).some((t) => Math.hypot(t.x - x, t.z - z) < r);
const [EX, EZ] = along((x, z) => level(x, z) && round(EARTH, x, z, 8) && clear(x, z, 12), 4000);

test('the ground\'s kinds are the first matters, by name; rock on the steep is stone, and grips and drags as earth', () => {
  expect(MATTER.slice(0, GROUND.length)).toEqual(GROUND.map((g) => g.name));
  const [sx, sz] = along((x, z) => round(STONE, x, z, 4), 6000, 10);
  console.log(`stone ground ${Math.hypot(sx - camp.x, sz - camp.z).toFixed(0)} m from the camp, its slope ${slope(sx, sz, SEED).toFixed(2)}`);
  expect(slope(sx, sz, SEED)).toBeGreaterThan(0.7);
  const { friction, roll, axle } = GROUND[STONE];
  expect({ friction, roll, axle }).toEqual({ friction: GROUND[EARTH].friction, roll: GROUND[EARTH].roll, axle: GROUND[EARTH].axle });
  expect(groundKind(EX, EZ, SEED)).toBe(EARTH);
});

/** A session at (x, z), its land the engine's ground; every impact it makes, into `seen`. */
async function at(x: number, z: number) {
  resetRocks();
  const y = G(x, z), seen: Impact[] = [];
  const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(G, x0, z0, n, s, oy), x, y, z);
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
/** A thing of kind `kind` (`size` m) let fall from `up` m over (x, z), moving (vx, vy) m/s. */
function fall(kind: number, size: number, x: number, z: number, up: number, vx = 0, vy = 0, tier = PROP_TIER): RockBody {
  const b = looseBody(tier, 9000, 78000 + n++, kind, size, 0.5);
  b.x = x; b.z = z; b.y = G(x, z) + up; b.vx = vx; b.vy = vy;
  b.state = 'flying'; b.still = 0;
  addFree(b, SEED);
  return b;
}
const said = (i: Impact) => `${MATTER[i.m]} on ${MATTER[i.n]} ${i.speed.toFixed(2)} m/s`;
const K = (name: string) => ROCK_KINDS.indexOf(name as (typeof ROCK_KINDS)[number]);

test('an impact on the land names what struck and the ground there: a crate wood on earth, a cage iron, a sack cloth', async () => {
  for (const [kind, size, want] of [[ROCK_PROP_KIND, 1.3, WOOD], [K('cage'), 1, IRON], [K('sack'), 0.8, CLOTH]] as const) {
    const { ses, seen, run } = await at(EX, EZ);
    fall(kind, size, EX, EZ, 3);
    await run(90);
    console.log(`${ROCK_KINDS[kind]} let fall 3 m: ${seen.map(said).join(', ')}`);
    expect(seen.length).toBeGreaterThan(0);
    expect([seen[0].m, seen[0].n]).toEqual([want, EARTH]);
    ses.dispose();
  }
}, 30000);

test('a stone on snow is stone on snow; a crate on the steep rock is wood on stone; a crate on a crate is wood on wood', async () => {
  const [nx, nz] = along((x, z) => level(x, z) && round(SNOW, x, z, 8), 12000);
  {
    const { ses, seen, run } = await at(nx, nz);
    fall(K('stone'), 0.5, nx, nz, 3, 0, 0, 1);
    await run(90);
    console.log(`a stone on snow: ${seen.map(said).join(', ')}`);
    expect([seen[0].m, seen[0].n]).toEqual([STONE, SNOW]);
    ses.dispose();
  }
  const [sx, sz] = along((x, z) => round(STONE, x, z, 4), 6000, 10);
  {
    const { ses, seen, run } = await at(sx, sz);
    fall(ROCK_PROP_KIND, 1.3, sx, sz, 2);
    await run(60);
    console.log(`a crate on the steep rock: ${seen.map(said).join(', ')}`);
    expect([seen[0].m, seen[0].n]).toEqual([WOOD, STONE]);
    ses.dispose();
  }
  {
    const { ses, seen, run } = await at(EX, EZ);
    fall(ROCK_PROP_KIND, 1.3, EX, EZ, 0.8);
    await run(120);
    seen.length = 0;
    fall(ROCK_PROP_KIND, 0.6, EX, EZ, 4);
    await run(60);
    console.log(`a crate on a crate: ${seen.map(said).join(', ')}`);
    expect([seen[0].m, seen[0].n]).toEqual([WOOD, WOOD]);
    ses.dispose();
  }
}, 60000);

test('a stone thrown at a tree is stone on wood', async () => {
  // (a lone tree on gentle dry earth: nothing else within 4 m of its trunk)
  const lone = (x: number, z: number) => { const ts = trunksNear(x, z, SEED, [], false).filter((u) => Math.hypot(u.x - x, u.z - z) < 6); return ts.length === 1 && ts[0].prof && !ts[0].sky && ts[0].r > 0.15 && round(EARTH, ts[0].x - 3, ts[0].z, 2) && slope(ts[0].x - 2, ts[0].z, SEED) < 0.2 ? ts[0] : null; };
  const [lx, lz] = along((x, z) => lone(x, z) !== null, 4000, 10), t = lone(lx, lz)!;
  const { ses, seen, run } = await at(t.x - 3, t.z);
  fall(K('stone'), 0.4, t.x - 2.2 - t.r, t.z, 1.2, 9, 1, 1);
  await run(30);
  console.log(`a stone thrown at a tree ${t.r.toFixed(2)} m round: ${seen.map(said).join(', ')}`);
  expect([seen[0].m, seen[0].n]).toEqual([STONE, WOOD]);
  ses.dispose();
}, 30000);

/** The event as heard (its m and n are in combat/world.ts's CombatEvent, the owner's uncommitted lines). */
type Heard = { m: number; n: number };
test('in the game the impact event carries what met (m, n)', async () => {
  const { ses, run } = await at(EX, EZ);
  const s = createHeroState(EX + 6, EZ, 0, SEED);
  const w = new CombatWorld(s, SEED), inp = createCombatInput();
  w.campsOn = false;
  w.rockPhysics = ses;
  await run(10);
  fall(ROCK_PROP_KIND, 1.3, EX, EZ, 4);
  const got: { m: number; n: number; a: number }[] = [];
  for (let i = 0; i < 120; i++) { w.step(DT, inp); for (const e of w.events.slice(0, w.eventCount)) if (e.type === 'impact') got.push({ m: (e as typeof e & Heard).m, n: (e as typeof e & Heard).n, a: e.a }); await Promise.resolve(); }
  console.log(`game: ${got.map((e) => `${MATTER[e.m]} on ${MATTER[e.n]} ${e.a.toFixed(2)}`).join(', ')}`);
  expect(got.length).toBeGreaterThan(0);
  expect([got[0].m, got[0].n]).toEqual([WOOD, EARTH]);
  ses.dispose();
}, 30000);
