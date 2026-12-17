/** The rocks' adapter against the game's own rocks, trees and land (seed 193 round the spawn). */
import { beforeAll, describe, expect, test } from 'bun:test';
import { elevation, slope, surfaceAt } from '../src/lib/terrainMath';
import { DEFAULT_SEED as SEED, PLAYER, SPAWN } from '../src/lib/constants';
import { addFree, freeRocks, looseBody, resetRocks, rockBodiesNear, stepRock, takeRock, type RockBody } from '../src/lib/rocks/field';
import { PROP_TIER } from '../src/lib/rocks/tiers';
import { trunksNear, type Trunk } from '../src/lib/forest/collision';
import { PHYS, PhysicsWorld, loadJolt, sampleWindow, windowOrigin, type JoltModule } from '../src/lib/physics/world';
import { Obstacles, RockBodies, rockHull, rockShape } from '../src/lib/physics/rocks';
import { ROCK_KINDS } from '../src/lib/rocks/models';
import type Jolt from 'jolt-physics/wasm-compat';

const DT = PHYS.dt, E = (x: number, z: number) => elevation(x, z, SEED, 0);
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

function landAt(x: number, z: number): PhysicsWorld {
  const w = new PhysicsWorld(J, PLAYER.gravity, Math.round(x / 64) * 64, Math.round(E(x, z)), Math.round(z / 64) * 64);
  const [x0, z0] = windowOrigin(x, z, PHYS.windowN, PHYS.spacing, PHYS.snap, [0, 0]);
  w.setWindow(x0, z0, PHYS.windowN, PHYS.spacing, sampleWindow(E, x0, z0, PHYS.windowN, PHYS.spacing, w.oy));
  return w;
}
/** Rocks on their cells within r of the spawn, by tier. */
function rocksRound(r: number): RockBody[] {
  const seen = new Map<number, RockBody>(), out: RockBody[] = [];
  for (let dx = -r; dx <= r; dx += 6) for (let dz = -r; dz <= r; dz += 6) for (const b of rockBodiesNear(SPAWN.x + dx, SPAWN.z + dz, SEED, 1, out)) if (b.state === 'ground') seen.set(b.key, b);
  return [...seen.values()];
}
/** Throw rock b as combat does (world.ts throwStone): free, flying, with a speed. */
function throwRock(b: RockBody, vx: number, vy: number, vz: number, up = 1.5): void {
  takeRock(b);
  b.state = 'flying'; b.y += up;
  b.vx = vx; b.vy = vy; b.vz = vz; b.wx = 4; b.wy = 0; b.wz = 0;
  b.struck = 0; b.still = 0; b.age = 0;
}
/** One frame as combat/world.ts stepStones() will run it. */
function frame(w: PhysicsWorld, rocks: RockBodies, obstacles: Obstacles | null, log: string[]): void {
  w.advance(DT);
  rocks.sweep(freeRocks());
  for (const b of freeRocks()) {
    if (b.state !== 'flying' && b.state !== 'rolling') continue;
    if (obstacles) obstacles.near(b.x, b.z);
    const what = rocks.step(b, DT);
    if (what) log.push(what);
  }
  if (obstacles) obstacles.sweep(DT);
}

describe('rocks as bodies', () => {
  test('every kind of rock makes a hull, in under 1 ms each', () => {
    resetRocks();
    const all = rocksRound(60), kinds = new Set(all.map((b) => b.kind));
    expect(all.length).toBeGreaterThan(5);
    const w = new PhysicsWorld(J, PLAYER.gravity);
    const t: number[] = [];
    for (const b of all.slice(0, 60)) { const a = performance.now(); const h = w.addHull(rockHull(b), 0, 0, 0, 0, 0, 0, 1); t.push(performance.now() - a); w.remove(h); }
    t.sort((a, b) => a - b);
    console.log(`hulls: ${all.length} rocks, kinds ${[...kinds].join(',')}, points ${rockHull(all[0]).length / 3}, build p50 ${t[t.length >> 1].toFixed(3)} ms max ${t[t.length - 1].toFixed(3)} ms`);
    expect(t[t.length >> 1]).toBeLessThan(1);
    w.dispose();
  });

  test('a thrown rock flies, thuds, rolls and comes to rest on the land, tumbling as a solid', () => {
    resetRocks();
    const b = rocksRound(40).filter((r) => r.size < 0.8 && r.tier >= 2)[0] ?? rocksRound(40)[0];
    const w = landAt(b.x, b.z), rocks = new RockBodies(w, SEED), log: string[] = [];
    const from = [b.x, b.z];
    throwRock(b, 6, 5, 2);
    let frames = 0;
    while (b.state !== 'loose' && frames < 1200) { frame(w, rocks, null, log); frames++; }
    console.log(`thrown rock: size ${b.size.toFixed(2)} reach ${b.reach.toFixed(2)} at rest after ${frames} frames, ${Math.hypot(b.x - from[0], b.z - from[1]).toFixed(2)} m away, origin ${(b.y - E(b.x, b.z)).toFixed(2)} m over the land (roll ${b.roll.toFixed(2)}), events ${log.join(' ')}`);
    expect(b.state).toBe('loose');
    expect(log).toContain('ground');
    expect(log[log.length - 1]).toBe('rest');
    expect(Math.hypot(b.x - from[0], b.z - from[1])).toBeGreaterThan(2);
    expect(b.y - E(b.x, b.z)).toBeGreaterThan(-0.05);
    expect(b.y - E(b.x, b.z)).toBeLessThan(b.reach + b.height);
    expect(Math.abs(Math.hypot(b.qx, b.qy, b.qz, b.qw) - 1)).toBeLessThan(1e-4);
    expect(rocks.has(b)).toBe(true); // (asleep, still solid to the next rock)
    // a second rock dropped on it knocks it awake: it rolls again
    const c = rocksRound(40).filter((r) => r !== b)[0];
    takeRock(c);
    c.state = 'flying'; c.x = b.x + 0.05; c.z = b.z; c.y = b.y + b.height + c.height + 1.5;
    c.vx = 0; c.vy = -6; c.vz = 0; c.wx = 0; c.wy = 0; c.wz = 0;
    let woke = false;
    for (let i = 0; i < 240; i++) { frame(w, rocks, null, log); if (b.state === 'rolling') woke = true; }
    expect(woke).toBe(true);
    // shoved as it lies (combat's shove: a speed on a rock at rest): it rolls off
    for (let i = 0; i < 600 && (b.state as string) !== 'loose'; i++) frame(w, rocks, null, log);
    expect(b.state as string).toBe('loose');
    const lay = [b.x, b.z];
    b.state = 'rolling'; b.vx = 5; b.vy = 0; b.vz = 0; b.still = 0;
    for (let i = 0; i < 60; i++) frame(w, rocks, null, log);
    expect(Math.hypot(b.x - lay[0], b.z - lay[1])).toBeGreaterThan(0.5);
    // moved by the game (a puppet's place from another player): the body follows
    b.x += 3; b.y += 2;
    const put = [b.x, b.y];
    frame(w, rocks, null, log);
    expect(Math.abs(b.x - put[0])).toBeLessThan(0.3);
    expect(Math.abs(b.y - put[1])).toBeLessThan(0.3);
    // thuds are not a drum roll: fewer than four a second over the whole of it
    expect(log.filter((e) => e === 'ground').length).toBeLessThan(4 * 20);
    // taken up: its body is given back
    b.state = 'carried';
    rocks.sweep(freeRocks());
    expect(rocks.has(b)).toBe(false);
    w.dispose();
  });

  test('a rock the window does not hold is still stepRock()’s, to the same place', () => {
    resetRocks();
    const [b] = rocksRound(40);
    const w = landAt(b.x + 500, b.z), rocks = new RockBodies(w, SEED);
    throwRock(b, 4, 4, 0);
    const twin = { ...b };
    for (let i = 0; i < 30; i++) { rocks.step(b, DT); stepRock(twin as RockBody, DT, SEED); }
    expect(rocks.count).toBe(0);
    expect([b.x, b.y, b.z]).toEqual([twin.x, twin.y, twin.z]);
    w.dispose();
  });

  test('a rock thrown into water is told so', () => {
    resetRocks();
    const S: [number, number] = [0, 0];
    let wx = NaN, wz = NaN;
    find: for (let r = 50; r < 3000; r += 50) for (let a = 0; a < 16; a++) {
      const x = SPAWN.x + r * Math.cos(a * 0.3927), z = SPAWN.z + r * Math.sin(a * 0.3927), [land, water] = surfaceAt(x, z, SEED, S);
      if (water > land + 1) { wx = x; wz = z; break find; }
    }
    expect(wx).not.toBeNaN();
    const [b] = rocksRound(40), [land, water] = surfaceAt(wx, wz, SEED, S);
    const w = landAt(wx, wz), rocks = new RockBodies(w, SEED), log: string[] = [];
    takeRock(b);
    b.state = 'flying'; b.x = wx; b.z = wz; b.y = water + 3; b.vx = 0; b.vy = 0; b.vz = 0; b.wx = 0; b.wy = 0; b.wz = 0;
    for (let i = 0; i < 120 && !log.length; i++) { w.advance(DT); const what = rocks.step(b, DT); if (what) log.push(what); }
    expect(log).toEqual(['water']);
    expect(b.y).toBeGreaterThan(land);
    expect(rocks.has(b)).toBe(false);
    w.dispose();
  });
});

describe('obstacles', () => {
  test('a rock thrown at a tree is stopped by its trunk; the trunks go when nothing is near', () => {
    resetRocks();
    const T: Trunk[] = [];
    let tree: Trunk | null = null;
    find: for (let r = 10; r < 1500; r += 15) for (let a = 0; a < 12; a++) {
      const x = SPAWN.x + r * Math.cos(a * 0.5236), z = SPAWN.z + r * Math.sin(a * 0.5236);
      for (const t of trunksNear(x, z, SEED, T, false)) if (t.r > 0.2 && t.top > 3 && Math.abs(t.y - E(t.x, t.z)) < 1) { tree = { ...t }; break find; }
    }
    expect(tree).not.toBeNull();
    const t = tree!;
    const w = landAt(t.x, t.z), rocks = new RockBodies(w, SEED), obstacles = new Obstacles(w, SEED), log: string[] = [];
    const b = rocksRound(40).filter((r) => r.reach < 0.6)[0] ?? rocksRound(40)[0];
    takeRock(b);
    // from 4 m west of the trunk, straight at it, 1.2 m up
    b.state = 'flying'; b.x = t.x - 4; b.z = t.z; b.y = Math.max(E(b.x, b.z), t.y) + 1.2;
    b.vx = 14; b.vy = 1.5; b.vz = 0; b.wx = 0; b.wy = 0; b.wz = 0;
    let far = -Infinity;
    for (let i = 0; i < 180; i++) { frame(w, rocks, obstacles, log); far = Math.max(far, b.x - t.x); }
    console.log(`tree r ${t.r.toFixed(2)} top ${t.top.toFixed(1)}: rock (reach ${b.reach.toFixed(2)}) got to ${far.toFixed(2)} m past the trunk's middle; obstacles ${obstacles.count}`);
    expect(far).toBeLessThan(0.5);
    expect(obstacles.count).toBeGreaterThan(0);
    b.state = 'carried';
    for (let i = 0; i < 150; i++) frame(w, rocks, obstacles, log);
    expect(obstacles.count).toBe(0);
    expect(w.count).toBe(1); // (the land's window alone)
    w.dispose();
  });

  test('a boulder on its cell is a solid where it is drawn', () => {
    resetRocks();
    const big = rocksRound(80).filter((r) => r.tier >= 2).sort((a, b) => b.size - a.size)[0];
    expect(big).toBeDefined();
    const w = landAt(big.x, big.z), obstacles = new Obstacles(w, SEED);
    const bare = w.rayDown(big.x, big.y + 30, big.z, 60);
    obstacles.near(big.x, big.z);
    w.advance(DT);
    const top = w.rayDown(big.x, big.y + 30, big.z, 60);
    console.log(`boulder size ${big.size.toFixed(2)} height ${big.height.toFixed(2)}: origin ${(big.y - E(big.x, big.z)).toFixed(2)} m over the land; ray meets it ${(top - bare).toFixed(2)} m over the bare land`);
    expect(top - bare).toBeGreaterThan(0.2 * big.height);
    expect(top - bare).toBeLessThan(1.5 * big.height + 0.5);
    w.dispose();
  });
});

/** A flat spot near the spawn: gentle ground over 3 m all round. */
function flatSpot(): { x: number; z: number } {
  for (let r = 0; r < 600; r += 4) for (let a = 0; a < 8; a++) {
    const x = SPAWN.x + r * Math.cos(a * 0.785), z = SPAWN.z + r * Math.sin(a * 0.785);
    let ok = true;
    for (let k = 0; k < 8 && ok; k++) ok = Math.abs(E(x + 3 * Math.cos(k * 0.785), z + 3 * Math.sin(k * 0.785)) - E(x, z)) < 0.1 && slope(x, z, SEED) < 0.08;
    if (ok) return { x, z };
  }
  throw new Error('no flat spot');
}
/** A crate (0.8 m) with its origin at (x, y, z), in play. */
function crate(n: number, x: number, y: number, z: number): RockBody {
  const b = looseBody(PROP_TIER, 0, n, 8, 0.8, 1);
  b.x = x; b.y = y; b.z = z;
  addFree(b, SEED);
  return b;
}
/** One frame with the objects given their bodies, as the session runs it. */
function pframe(w: PhysicsWorld, rocks: RockBodies, log: string[]): void {
  for (const b of freeRocks()) if (b.tier === PROP_TIER && b.state === 'loose') rocks.ensure(b);
  frame(w, rocks, null, log);
}

describe('crates as bodies', () => {
  test('two crates put one on the other rest stacked; lifting the lower one away lets the upper one fall', () => {
    resetRocks();
    const { x, z } = flatSpot(), land = E(x, z), w = landAt(x, z), rocks = new RockBodies(w, SEED), log: string[] = [];
    const a = crate(0, x, land + 0.4, z), b = crate(1, x, land + 0.4 + 0.85, z);
    for (let i = 0; i < 240; i++) pframe(w, rocks, log);
    expect(a.state).toBe('loose'); expect(b.state).toBe('loose');
    expect(b.y - a.y).toBeCloseTo(0.8, 1);
    expect(Math.hypot(b.x - a.x, b.z - a.z)).toBeLessThan(0.1);
    // the hero takes a
    a.state = 'carried';
    for (let i = 0; i < 180; i++) pframe(w, rocks, log);
    expect(b.y - land).toBeLessThan(0.55);
    expect(b.state).toBe('loose');
    w.dispose();
  });

  test('a stone thrown at a crate at rest sets it moving, and it comes to rest again', () => {
    resetRocks();
    const { x, z } = flatSpot(), land = E(x, z), w = landAt(x, z), rocks = new RockBodies(w, SEED), log: string[] = [];
    const c = crate(0, x, land + 0.4, z);
    for (let i = 0; i < 120; i++) pframe(w, rocks, log);
    expect(c.state).toBe('loose');
    const [x0, z0] = [c.x, c.z];
    const stone = rocksRound(60).filter((r) => r.tier === 1)[0];
    takeRock(stone);
    stone.state = 'flying'; stone.x = x0 - 4; stone.z = z0; stone.y = E(x0 - 4, z0) + 0.6;
    stone.vx = 17; stone.vy = 0; stone.vz = 0; stone.wx = 0; stone.wy = 0; stone.wz = 0; stone.struck = 0; stone.still = 0; stone.age = 0;
    let moved = false;
    for (let i = 0; i < 60; i++) { pframe(w, rocks, log); if (c.state === 'rolling') moved = true; }
    expect(moved).toBe(true);
    for (let i = 0; i < 480 && c.state !== 'loose'; i++) pframe(w, rocks, log);
    expect(c.state).toBe('loose');
    expect(Math.hypot(c.x - x0, c.z - z0)).toBeGreaterThan(0.002);
    w.dispose();
  });

  test('a crate the window does not hold stops where it is: it is never a rolling ball', () => {
    resetRocks();
    const { x, z } = flatSpot(), w = landAt(x, z), rocks = new RockBodies(w, SEED);
    const far = { x: x + 200, y: E(x + 200, z), z };
    const b = crate(0, far.x, far.y + 3, far.z);
    b.state = 'flying'; b.vx = 6; b.vy = 2;
    expect(rocks.step(b, DT)).toBe('rest');
    expect(b.state as string).toBe('loose');
    expect([b.vx, b.vy, b.vz, b.wx, b.wy, b.wz]).toEqual([0, 0, 0, 0, 0, 0]);
    expect([b.x, b.y, b.z]).toEqual([far.x, far.y + 3, far.z]);
    expect(rocks.has(b)).toBe(false);
    w.dispose();
  });

  test('ensure() gives nothing to a carried crate or one off the window, and one body however often it is asked', () => {
    resetRocks();
    const { x, z } = flatSpot(), land = E(x, z), w = landAt(x, z), rocks = new RockBodies(w, SEED);
    const carried = crate(0, x, land + 0.4, z);
    carried.state = 'carried';
    rocks.ensure(carried);
    expect(rocks.count).toBe(0);
    const off = crate(1, x + 200, E(x + 200, z) + 0.4, z);
    rocks.ensure(off);
    expect(rocks.count).toBe(0);
    const b = crate(2, x, land + 0.4, z);
    rocks.ensure(b); rocks.ensure(b); rocks.ensure(b);
    expect(rocks.count).toBe(1);
    w.dispose();
  });

  test('a crate woken by another is passive until it has moved 0.25 m, or the game sets it going', () => {
    // a resting crate, and a second dropped on its edge: sweep() wakes the first
    const woken = (): { w: PhysicsWorld; rocks: RockBodies; a: RockBody } => {
      resetRocks();
      const { x, z } = flatSpot(), land = E(x, z), w = landAt(x, z), rocks = new RockBodies(w, SEED), log: string[] = [];
      const a = crate(0, x, land + 0.4, z), c = crate(1, x + 0.3, land + 0.4 + 1.5, z);
      c.state = 'flying';
      expect(rocks.passive(a)).toBe(false);
      for (let i = 0; i < 20; i++) pframe(w, rocks, log);
      for (let i = 0; i < 240 && !rocks.passive(a); i++) pframe(w, rocks, log);
      return { w, rocks, a };
    };
    const one = woken();
    expect(one.a.state).toBe('rolling');
    expect(one.rocks.passive(one.a)).toBe(true);
    one.a.x += 0.3;
    expect(one.rocks.passive(one.a)).toBe(false);
    one.w.dispose();
    const two = woken();
    expect(two.rocks.passive(two.a)).toBe(true);
    two.a.state = 'flying';
    expect(two.rocks.passive(two.a)).toBe(false);
    two.w.dispose();
  });
});

describe("a rock's body: its kind's one hull, scaled (the engine's scaled shape)", () => {
  type Inside = { bodies: Jolt.Body[] };
  const body = (w: PhysicsWorld, h: number) => (w as unknown as Inside).bodies[h];
  /** The hull a body's scaled shape is made over (its address), or -1 if its shape is not a scaled one. */
  const hullOf = (w: PhysicsWorld, h: number) => {
    const s = body(w, h).GetShape();
    return s.GetSubType() === J.EShapeSubType_Scaled ? J.getPointer(J.castObject(s, J.ScaledShape).GetInnerShape()) : -1;
  };
  const q = [0.31, -0.42, 0.17, 0.84].map((v, _, a) => v / Math.hypot(...a)) as [number, number, number, number];

  test('weighs, balances, turns and fills the room of its own hull, every kind; a pebble\'s own drops points, it does not', () => {
    const w = new PhysicsWorld(J, PLAYER.gravity);
    // (each read copied out at once: the engine hands back one object for every vector, matrix and box it returns)
    const read = (h: number) => {
      const B = body(w, h), c = B.GetCenterOfMassPosition(), com = [c.GetX(), c.GetY(), c.GetZ()];
      const m = B.GetInverseInertia(), turn: number[] = [];
      for (let k = 0; k < 3; k++) { const u = m.GetColumn3(k); turn.push(u.GetX(), u.GetY(), u.GetZ()); }
      const box = B.GetWorldSpaceBounds(), room = [box.mMin.GetX(), box.mMin.GetY(), box.mMin.GetZ(), box.mMax.GetX(), box.mMax.GetY(), box.mMax.GetZ()];
      return { mass: w.mass(h), com, turn, room };
    };
    const worst = new Map<number, { mass: number; lighter: number; com: number; turn: number; room: number }>();
    for (let k = 0; k < ROCK_KINDS.length; k++) for (const size of [0.07, 0.37, 4.6, 8.5]) {
      const b = looseBody(1, 0, 0, k, size, 0, 0.83, 1.12, 1.05), com = k % 3 ? undefined : ([0, 0.3 * size, 0.1 * size] as const);
      const a = w.addHull(rockHull(b), 1, 2, 3, ...q, 'dynamic', 0.05, 1700, com), A = read(a);
      const s = w.addScaledHull(...rockShape(b), 1, 2, 3, ...q, 'dynamic', 0.05, 1700, com), S = read(s);
      const most = Math.max(...A.turn.map(Math.abs)), e = worst.get(size) ?? { mass: 0, lighter: 0, com: 0, turn: 0, room: 0 };
      e.mass = Math.max(e.mass, Math.abs(S.mass / A.mass - 1));
      e.lighter = Math.max(e.lighter, 1 - S.mass / A.mass);
      e.com = Math.max(e.com, Math.hypot(...A.com.map((v, i) => v - S.com[i])) / size);
      e.turn = Math.max(e.turn, ...A.turn.map((v, i) => Math.abs(v - S.turn[i]) / most));
      e.room = Math.max(e.room, ...A.room.map((v, i) => Math.abs(v - S.room[i]) / size));
      worst.set(size, e);
      w.remove(a); w.remove(s);
    }
    for (const [size, e] of worst) {
      console.log(`size ${size} m, scaled hull against its own, worst: mass ${e.mass.toExponential(2)}, centre of mass ${e.com.toExponential(2)} of its size, turning ${e.turn.toExponential(2)}, room ${e.room.toExponential(2)} of its size`);
      // (the hull builder lets points 1 mm inside the hull go: a pebble's own hull loses some, the kind's at its size
      // none, so the scaled one is never the lighter, and the same body where 1 mm is small beside the rock)
      expect(e.lighter).toBeLessThan(1e-5);
      expect(e.mass).toBeLessThan(size < 0.1 ? 0.02 : 2e-3);
      expect(e.turn).toBeLessThan(size < 0.1 ? 0.03 : 3e-3);
      expect(e.com).toBeLessThan(1e-3);
      expect(e.room).toBeLessThan(1e-4);
    }
    w.dispose();
  });

  test('a kind (and density) has one hull: built once, the bodies scaled from it, quicker to make than its own', () => {
    const w = new PhysicsWorld(J, PLAYER.gravity), own: number[] = [], scaled: number[] = [], hulls = new Map<string, Set<number>>();
    for (let i = 0; i < 160; i++) {
      const k = [0, 1, 2, 4, 6, 8][i % 6], b = looseBody(1, i, 0, k, 0.1 + 0.05 * i, 0, 0.82 + (i % 5) * 0.09, 0.85 + (i % 7) * 0.05, 0.82 + (i % 3) * 0.18);
      let t = performance.now();
      const a = w.addHull(rockHull(b), 0, 0, 0, 0, 0, 0, 1, 'static');
      own.push(performance.now() - t);
      t = performance.now();
      const s = w.addScaledHull(...rockShape(b), 0, 0, 0, 0, 0, 0, 1, 'static', 0.05, Math.floor(i / 6) % 2 ? 1000 : 2600);
      scaled.push(performance.now() - t);
      const key = `${k}:${Math.floor(i / 6) % 2}`;
      hulls.set(key, (hulls.get(key) ?? new Set()).add(hullOf(w, s)));
      w.remove(a); w.remove(s);
    }
    own.sort((a, b) => a - b); scaled.sort((a, b) => a - b);
    console.log(`a rock's body made: own hull p50 ${(own[80] * 1000).toFixed(0)} µs, scaled p50 ${(scaled[80] * 1000).toFixed(0)} µs`);
    expect([...hulls.values()].every((s) => s.size === 1 && !s.has(-1))).toBe(true);
    expect(new Set([...hulls.values()].map((s) => [...s][0])).size).toBe(12);
    expect(scaled[80]).toBeLessThan(own[80]);
    w.dispose();
  });

  test('rocks thrown, crates and boulders on their cells: each a scaled body over its kind\'s one hull', () => {
    resetRocks();
    const { x, z } = flatSpot(), w = landAt(x, z), rocks = new RockBodies(w, SEED);
    const by = new Map<number, Set<number>>(), add = (w: PhysicsWorld, k: number, h: number) => by.set(k, (by.get(k) ?? new Set()).add(hullOf(w, h)));
    for (let i = 0; i < 8; i++) {
      const b = looseBody(1, i, 7, [0, 1, 8, 14][i % 4], 0.3 + 0.1 * i, 0, 0.9, 1.1, 1);
      b.x = x + (i % 4) * 2 - 3; b.z = z + (i < 4 ? -1.5 : 1.5); b.y = E(b.x, b.z) + 1;
      rocks.ensure(b);
      add(w, b.kind, rocks.handle(b)!);
    }
    // (boulders: on their cells round the biggest near the spawn, the obstacles' static bodies)
    const big = rocksRound(80).filter((r) => r.tier >= 2).sort((a, b) => b.size - a.size)[0];
    const v = landAt(big.x, big.z), obstacles = new Obstacles(v, SEED);
    obstacles.near(big.x, big.z);
    let boulders = 0;
    for (const o of (obstacles as unknown as { of: Map<string, { h: number; rock?: RockBody }> }).of.values()) if (o.rock) { add(v, 100 + o.rock.kind, o.h); boulders++; }
    console.log(`thrown kinds ${[0, 1, 8, 14].join(',')}; ${boulders} boulders on their cells, kinds ${[...by.keys()].filter((k) => k >= 100).map((k) => k - 100).join(',')}`);
    expect(boulders).toBeGreaterThan(0);
    for (const s of by.values()) { expect(s.size).toBe(1); expect(s.has(-1)).toBe(false); }
    w.dispose(); v.dispose();
  });

  test('worlds made and disposed with scaled rocks give their hulls back', () => {
    const probe = new PhysicsWorld(J, PLAYER.gravity), before = probe.memoryUsed();
    for (let i = 0; i < 40; i++) {
      const w = new PhysicsWorld(J, PLAYER.gravity);
      for (let k = 0; k < 8; k++) w.addScaledHull(...rockShape(looseBody(1, k, i, k, 0.5 + 0.1 * k, 0)), k * 3, 0, 0, 0, 0, 0, 1);
      w.advance(PHYS.dt);
      w.dispose();
    }
    expect(probe.memoryUsed() - before).toBeLessThan(256 * 1024);
    probe.dispose();
  });
});
