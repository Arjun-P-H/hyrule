/**
 * The physics world against answers worked out by hand and against the land's own function.
 */
import { beforeAll, describe, expect, test } from 'bun:test';
import { elevation } from '../src/lib/terrainMath';
import { DEFAULT_SEED, PLAYER, SPAWN } from '../src/lib/constants';
import { LAYER, PHYS, PhysicsWorld, RewindTrack, loadJolt, sampleWindow, windowOrigin, type JoltModule } from '../src/lib/physics/world';

const G = PLAYER.gravity, DT = PHYS.dt, S = new Float64Array(13), T = new Float64Array(13);
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

const E = (seed: number) => (x: number, z: number) => elevation(x, z, seed, 0);
const run = (w: PhysicsWorld, steps: number, each?: (i: number) => void) => { for (let i = 0; i < steps; i++) { w.advance(DT); if (each) each(i); } };
/** A world on the real land round (x, z): its origin there, its window centred there. */
function onLand(seed: number, x: number, z: number): PhysicsWorld {
  const e = E(seed), w = new PhysicsWorld(J, G, Math.round(x / 64) * 64, Math.round(e(x, z)), Math.round(z / 64) * 64);
  const [x0, z0] = windowOrigin(x, z, PHYS.windowN, PHYS.spacing, PHYS.snap, [0, 0]);
  w.setWindow(x0, z0, PHYS.windowN, PHYS.spacing, sampleWindow(e, x0, z0, PHYS.windowN, PHYS.spacing, w.oy));
  return w;
}
/** The flattest spot within 10 m of (x, z). */
function flatSpot(seed: number, x: number, z: number): [number, number] {
  const e = E(seed);
  let best = Infinity, bx = x, bz = z;
  for (let i = -10; i <= 10; i++) for (let j = -10; j <= 10; j++) {
    const px = x + i, pz = z + j, sl = Math.hypot(e(px + 0.25, pz) - e(px - 0.25, pz), e(px, pz + 0.25) - e(px, pz - 0.25)) / 0.5;
    if (sl < best) { best = sl; bx = px; bz = pz; }
  }
  return [bx, bz];
}

describe('answers worked out by hand', () => {
  test('a body falls ½gt² in a second (to within the integrator’s g·dt·t/2)', () => {
    const w = new PhysicsWorld(J, G);
    const b = w.addSphere(0.2, 0, 100, 0);
    run(w, 60);
    // (the layer's bodies have 0.05 damping: 5 % a second off the speed, 0.3 m here at most)
    expect(Math.abs(100 - w.read(b, S)[1] - 0.5 * G)).toBeLessThan(G * DT / 2 + 0.3);
    w.dispose();
  });

  test('friction 0.5 holds a block on a 20° slope and lets it slide at 35° at g(sin θ − μ cos θ)', () => {
    for (const deg of [20, 35]) {
      const th = deg * Math.PI / 180, w = new PhysicsWorld(J, G);
      w.addBox(60, 0.5, 20, 0, 0, 0, 'static', 0, 0, Math.sin(th / 2), Math.cos(th / 2));
      const b = w.addBox(0.25, 0.25, 0.25, -Math.sin(th) * 0.75 + Math.cos(th) * 40, Math.cos(th) * 0.75 + Math.sin(th) * 40, 0, 'dynamic', 0, 0, Math.sin(th / 2), Math.cos(th / 2));
      const down = () => { w.read(b, S); return -(S[0] * Math.cos(th) + S[1] * Math.sin(th)); };
      const d: number[] = [];
      run(w, 121, (i) => { if (i % 60 === 0) d.push(down()); });
      if (deg === 20) expect(Math.abs(d[2] - d[1])).toBeLessThan(0.01);
      else {
        // d(2 s) − d(1 s) = 1.5 a, less what 0.05 damping takes
        const a = (d[2] - d[1]) / 1.5, exact = G * (Math.sin(th) - 0.5 * Math.cos(th));
        expect(a / exact).toBeGreaterThan(0.85);
        expect(a / exact).toBeLessThan(1.05);
      }
      w.dispose();
    }
  });

  test('ten boxes stay stacked for ten seconds at the game’s gravity', () => {
    const w = new PhysicsWorld(J, G);
    w.addBox(10, 0.5, 10, 0, -0.5, 0, 'static');
    const ids: number[] = [];
    for (let i = 0; i < 10; i++) ids.push(w.addBox(0.25, 0.25, 0.25, 0, 0.25 + 0.5 * i, 0));
    let side = 0;
    run(w, 600, () => { w.read(ids[9], S); side = Math.max(side, Math.hypot(S[0], S[2])); });
    expect(side).toBeLessThan(0.1);
    expect(Math.abs(S[1] - 4.75)).toBeLessThan(0.06);
    w.dispose();
  });

  test('a 15 cm ball at 80 m/s does not go through the land', () => {
    const w = onLand(DEFAULT_SEED, SPAWN.x, SPAWN.z), e = E(DEFAULT_SEED);
    const b = w.addSphere(0.15, SPAWN.x + 0.11, e(SPAWN.x + 0.11, SPAWN.z) + 20, SPAWN.z);
    w.setVelocity(b, 3, -80, 0);
    let low = Infinity;
    run(w, 120, () => { w.read(b, S); if (w.windowHolds(S[0], S[2], 0)) low = Math.min(low, S[1] - e(S[0], S[2])); });
    expect(low).toBeGreaterThan(-0.02);
    w.dispose();
  });
});

describe('the land’s window', () => {
  test('is the land: within 2 cm (p99) of elevation() on ground gentler than 45°, three seeds', () => {
    for (const seed of [DEFAULT_SEED, 7, 4242]) {
      const e = E(seed), w = onLand(seed, SPAWN.x, SPAWN.z);
      w.advance(DT);
      const [x0, z0] = windowOrigin(SPAWN.x, SPAWN.z, PHYS.windowN, PHYS.spacing, PHYS.snap, [0, 0]), span = (PHYS.windowN - 1) * PHYS.spacing;
      const err: number[] = [];
      let seedRnd = 12345;
      const rnd = () => { seedRnd = (Math.imul(seedRnd, 1664525) + 1013904223) | 0; return (seedRnd >>> 0) / 4294967296; };
      for (let k = 0; k < 4000; k++) {
        const x = x0 + 1 + rnd() * (span - 2), z = z0 + 1 + rnd() * (span - 2);
        if (Math.hypot(e(x + 0.25, z) - e(x - 0.25, z), e(x, z + 0.25) - e(x, z - 0.25)) / 0.5 >= 1) continue;
        const y = w.rayDown(x, e(x, z) + 50, z, 100);
        expect(y).not.toBeNaN();
        err.push(Math.abs(y - e(x, z)));
      }
      err.sort((a, b) => a - b);
      expect(err[Math.floor(0.99 * err.length)]).toBeLessThan(0.02);
      w.dispose();
    }
  });

  test('is replaced in place without moving what rests on ground both windows hold, in under 4 ms', () => {
    const e = E(DEFAULT_SEED), w = onLand(DEFAULT_SEED, SPAWN.x, SPAWN.z);
    const [fx, fz] = flatSpot(DEFAULT_SEED, SPAWN.x + 8, SPAWN.z);
    const ids: number[] = [];
    for (let i = 0; i < 5; i++) ids.push(w.addBox(0.25, 0.25, 0.25, fx, e(fx, fz) + 0.26 + 0.5 * i, fz));
    run(w, 600);
    const before = ids.map((h) => Array.from(w.read(h, S).subarray(0, 3)));
    const [ax, az] = windowOrigin(SPAWN.x, SPAWN.z, PHYS.windowN, PHYS.spacing, PHYS.snap, [0, 0]);
    const a = sampleWindow(e, ax, az, PHYS.windowN, PHYS.spacing, w.oy), b = sampleWindow(e, ax + 16, az, PHYS.windowN, PHYS.spacing, w.oy);
    const cost: number[] = [];
    for (let k = 0; k < 20; k++) {
      const t = performance.now();
      if (k & 1) w.setWindow(ax, az, PHYS.windowN, PHYS.spacing, a); else w.setWindow(ax + 16, az, PHYS.windowN, PHYS.spacing, b);
      cost.push(performance.now() - t);
      run(w, 30);
    }
    ids.forEach((h, i) => { w.read(h, S); for (let c = 0; c < 3; c++) expect(Math.abs(S[c] - before[i][c])).toBeLessThan(0.02); });
    cost.sort((x, y) => x - y);
    expect(cost[10]).toBeLessThan(1.5);
    expect(cost[19]).toBeLessThan(4);
    expect(w.windowHolds(fx, fz)).toBe(true);
    expect(w.windowStale(fx, fz)).toBe(false);
    expect(w.windowStale(fx + 30, fz)).toBe(true);
    w.dispose();
  });

  test('100 bodies on it step in under 4 ms (p99)', () => {
    const e = E(DEFAULT_SEED), w = onLand(DEFAULT_SEED, SPAWN.x, SPAWN.z);
    for (let k = 0; k < 100; k++) {
      const x = SPAWN.x - 9 + (k % 10) * 2, z = SPAWN.z - 9 + Math.floor(k / 10) * 2, y = e(x, z) + 1 + (k % 7);
      if (k & 1) w.addBox(0.25, 0.25, 0.25, x, y, z); else w.addSphere(0.25, x, y, z);
    }
    const t: number[] = [];
    run(w, 60);
    for (let i = 0; i < 600; i++) { const a = performance.now(); w.advance(DT); t.push(performance.now() - a); }
    t.sort((a, b) => a - b);
    expect(t[Math.floor(0.99 * t.length)]).toBeLessThan(4);
    w.dispose();
  });
});

describe('far from the origin', () => {
  test('32 km out a body drifting at 0.1 m/s goes 0.1 m in a second, and a rebase keeps every pose', () => {
    const w = new PhysicsWorld(J, 0, 32000, 0, -32000);
    const b = w.addSphere(0.2, 32010, 5, -32010);
    w.setVelocity(b, 0.1, 0, 0);
    w.setGravityFactor(b, 0);
    run(w, 60);
    // (0.05 damping: 0.0975 m)
    expect(Math.abs(w.read(b, S)[0] - 32010 - 0.1)).toBeLessThan(0.004);
    const box = w.addBox(0.25, 0.25, 0.25, 32020, 7, -32000, 'dynamic', 0, 0.38268, 0, 0.92388);
    w.read(b, S); const s = Array.from(S); w.read(box, S); const q = Array.from(S);
    expect(w.originStale(32000 + PHYS.rebaseXZ + 1, 0, -32000)).toBe(true);
    w.rebase(34048, 128, -32000);
    w.read(b, T);
    for (let i = 0; i < 13; i++) expect(Math.abs(T[i] - s[i])).toBeLessThan(1e-3);
    w.read(box, T);
    for (let i = 0; i < 13; i++) expect(Math.abs(T[i] - q[i])).toBeLessThan(1e-3);
    w.dispose();
  });

  test('a rebase carries the land’s window with it', () => {
    const e = E(DEFAULT_SEED), w = onLand(DEFAULT_SEED, SPAWN.x, SPAWN.z);
    const [fx, fz] = flatSpot(DEFAULT_SEED, SPAWN.x, SPAWN.z);
    const b = w.addBox(0.25, 0.25, 0.25, fx, e(fx, fz) + 0.3, fz);
    run(w, 240);
    const y = w.read(b, S)[1];
    w.rebase(w.ox + 640, w.oy + 100, w.oz - 640);
    run(w, 120);
    expect(Math.abs(w.read(b, S)[1] - y)).toBeLessThan(0.005);
    expect(Math.abs(w.rayDown(fx + 3, e(fx + 3, fz) + 20, fz, 40) - e(fx + 3, fz))).toBeLessThan(0.05);
    w.dispose();
  });

  test('hinged, ball-jointed and on a cable to the world, and woken after a rebase, bodies stay where they hung', () => {
    const w = new PhysicsWorld(J, G);
    const leaf = w.addBox(0.5, 1, 0.05, 0.5, 5, 0), bob = w.addSphere(0.2, 3, 4, 0), trolley = w.addBox(0.2, 0.2, 0.2, 10, 5, 0);
    w.joinHingeAt(-1, leaf, 0, 5, 0, 0, 1, 0, -1, 1, 0);
    w.joinPoint(-1, bob, 3, 5, 0);
    // (a level cable, the trolley gripped so it does not run along it)
    w.joinCable(trolley, 8, 5, 0, 12, 5, 0, 0, 1e5);
    run(w, 60);
    const at = [leaf, bob, trolley].map((h) => Array.from(w.read(h, S).slice(0, 3)));
    w.rebase(100, 0, -100);
    for (const h of [leaf, bob, trolley]) w.addForce(h, 1, 0, 0);
    run(w, 30);
    const d = [leaf, bob, trolley].map((h, i) => Math.hypot(w.read(h, S)[0] - at[i][0], S[1] - at[i][1], S[2] - at[i][2]));
    console.log(`after a rebase of 141 m, woken: the leaf ${d[0].toFixed(3)} m from where it hung, the bob ${d[1].toFixed(3)} m, the trolley ${d[2].toFixed(3)} m`);
    for (const x of d) expect(x).toBeLessThan(0.01);
    w.dispose();
  });
});

describe('shapes, actors and layers', () => {
  test('a hull of points comes to rest on a floor; a cylinder stops a ball; the layers are as the table says', () => {
    expect([LAYER.STATIC, LAYER.MOVING, LAYER.ACTOR]).toEqual([0, 1, 2]);
    const w = new PhysicsWorld(J, G);
    w.addBox(20, 0.5, 20, 0, -0.5, 0, 'static');
    const pts: number[] = [];
    for (let i = 0; i < 40; i++) { const a = i * 2.399963, y = 1 - 2 * (i + 0.5) / 40, r = Math.sqrt(1 - y * y); pts.push(0.5 * r * Math.cos(a), 0.3 * y, 0.4 * r * Math.sin(a)); }
    const rock = w.addHull(new Float32Array(pts), 0, 2, 0, 0, 0, 0, 1);
    w.addCylinder(2, 0.3, 5, 2, 0);
    const ball = w.addSphere(0.2, 2, 0.2, 0);
    w.setVelocity(ball, 12, 0, 0);
    run(w, 240);
    w.read(rock, S);
    expect(S[1]).toBeGreaterThan(0.2);
    expect(S[1]).toBeLessThan(0.6);
    expect(w.isActive(rock)).toBe(false);
    expect(w.read(ball, S)[0]).toBeLessThan(4.6);
    expect(w.count).toBe(4);
    w.dispose();
  });

  test('a kinematic actor pushes a box out of its way and is not stopped by it', () => {
    const w = new PhysicsWorld(J, G);
    w.addBox(20, 0.5, 20, 0, -0.5, 0, 'static');
    const box = w.addBox(0.25, 0.25, 0.25, 2, 0.25, 0);
    const hero = w.addActor(0.55, 0.3, 0, 0.85, 0);
    let x = 0;
    for (let i = 0; i < 120; i++) { x += 3 * DT; w.advance(DT, () => w.moveKinematic(hero, x, 0.85, 0)); }
    expect(Math.abs(w.read(hero, S)[0] - x)).toBeLessThan(0.06);
    expect(w.read(box, S)[0]).toBeGreaterThan(x + 0.4);
    w.dispose();
  });

  test('advance() takes fixed steps, never more than three a frame, and blends between them', () => {
    const w = new PhysicsWorld(J, G);
    const b = w.addSphere(0.2, 0, 50, 0);
    expect(w.advance(DT * 0.5)).toBe(0);
    expect(w.advance(DT * 0.6)).toBe(1);
    expect(w.alpha).toBeCloseTo(0.1, 5);
    expect(w.advance(1)).toBe(3);
    const now = w.read(b, S)[1], drawn = w.readInterpolated(b, T)[1];
    expect(drawn).toBeGreaterThanOrEqual(now);
    w.dispose();
  });
});

describe('hooks for the mechanics to come', () => {
  test('gravity for one body and for all; a force; a teleport that keeps the speed', () => {
    const w = new PhysicsWorld(J, G);
    const a = w.addSphere(0.2, 0, 50, 0), b = w.addSphere(0.2, 5, 50, 0), c = w.addSphere(0.2, 10, 50, 0);
    w.setGravityFactor(a, 0);
    w.setGravityFactor(c, 0);
    const mass = 1000 * (4 / 3) * Math.PI * 0.2 ** 3;
    expect(Math.abs(w.mass(a) / mass - 1)).toBeLessThan(0.01);
    run(w, 60, () => w.addForce(c, mass * 4, 0, 0));
    expect(Math.abs(w.read(a, S)[1] - 50)).toBeLessThan(1e-3);
    expect(50 - w.read(b, S)[1]).toBeGreaterThan(0.4 * G);
    // 4 m/s² for a second: 2 m, less the damping
    expect(w.read(c, S)[0] - 10).toBeGreaterThan(1.8);
    expect(S[0] - 10).toBeLessThan(2.1);
    w.setGravity(G / 2);
    w.read(b, S);
    const v = S[8];
    w.teleport(b, 100, 80, -40, 0, 0.7071068, 0, 0.7071068);
    w.read(b, S);
    expect([S[0], S[1], S[2]]).toEqual([100, 80, -40]);
    expect(S[8]).toBeCloseTo(v, 4);
    expect(S[4]).toBeCloseTo(0.7071068, 5);
    w.advance(DT);
    expect(w.read(b, S)[8] - v).toBeGreaterThan(-G / 2 * DT * 1.05);
    w.dispose();
  });

  test('a solid that appears holds a body; gone, the body sleeps on in the air until wakeBox()', () => {
    const w = new PhysicsWorld(J, G);
    const shelf = w.addBox(1, 0.1, 1, 0, 3, 0, 'static');
    const b = w.addBox(0.25, 0.25, 0.25, 0, 3.4, 0);
    run(w, 240);
    expect(w.isActive(b)).toBe(false);
    expect(Math.abs(w.read(b, S)[1] - 3.35)).toBeLessThan(0.03);
    w.remove(shelf);
    run(w, 30);
    expect(w.isActive(b)).toBe(false);
    w.wakeBox(-1, 2, -1, 1, 5, 1);
    run(w, 30);
    expect(w.read(b, S)[1]).toBeLessThan(3.0);
    w.dispose();
  });

  test('a rewind: the recorded path played back newest first on a kinematic body', () => {
    const w = new PhysicsWorld(J, G);
    w.addBox(20, 0.5, 20, 0, -0.5, 0, 'static');
    const b = w.addSphere(0.25, 0, 0.25, 0);
    w.setVelocity(b, 6, 4, 0);
    const track = new RewindTrack(3);
    w.read(b, S);
    const start = [S[0], S[1], S[2]];
    run(w, 90, () => track.push(w.read(b, S)));
    expect(track.length).toBe(90);
    expect(w.read(b, S)[0]).toBeGreaterThan(2);
    w.setKinematic(b, true);
    for (let i = 0; i < 91; i++) w.advance(DT, () => { if (track.pop(T)) w.moveKinematic(b, T[0], T[1], T[2], T[3], T[4], T[5], T[6]); });
    w.read(b, S);
    // (back to the first pose recorded: one step after the start)
    expect(Math.hypot(S[0] - start[0], S[1] - start[1], S[2] - start[2])).toBeLessThan(0.15);
    w.setKinematic(b, false);
    run(w, 60);
    expect(w.read(b, S)[1]).toBeGreaterThan(0.2);
    w.dispose();
  });
});

describe('memory', () => {
  test('the engine’s heap does not grow over 300 window swaps and 300 bodies made and removed', () => {
    const e = E(DEFAULT_SEED), w = onLand(DEFAULT_SEED, SPAWN.x, SPAWN.z);
    const [x0, z0] = windowOrigin(SPAWN.x, SPAWN.z, PHYS.windowN, PHYS.spacing, PHYS.snap, [0, 0]);
    const h = sampleWindow(e, x0, z0, PHYS.windowN, PHYS.spacing, w.oy);
    const pts = new Float32Array([0.3, 0, 0, -0.3, 0, 0, 0, 0.3, 0, 0, -0.3, 0, 0, 0, 0.3, 0, 0, -0.3]);
    const cycle = () => {
      w.setWindow(x0, z0, PHYS.windowN, PHYS.spacing, h);
      const a = w.addHull(pts, SPAWN.x, e(SPAWN.x, SPAWN.z) + 2, SPAWN.z, 0, 0, 0, 1), b = w.addCylinder(1, 0.2, SPAWN.x + 3, e(SPAWN.x, SPAWN.z) + 1, SPAWN.z);
      w.advance(DT);
      w.remove(a); w.remove(b);
    };
    for (let i = 0; i < 30; i++) cycle();
    const before = w.memoryUsed();
    for (let i = 0; i < 300; i++) cycle();
    expect(w.memoryUsed() - before).toBeLessThan(64 * 1024);
    w.dispose();
  });

  test('a world disposed gives its memory back', () => {
    const probe = new PhysicsWorld(J, G);
    const before = probe.memoryUsed();
    for (let i = 0; i < 20; i++) {
      const w = new PhysicsWorld(J, G);
      w.addBox(5, 0.5, 5, 0, 0, 0, 'static');
      for (let k = 0; k < 20; k++) w.addBox(0.25, 0.25, 0.25, k, 2, 0);
      w.advance(DT);
      w.dispose();
    }
    expect(probe.memoryUsed() - before).toBeLessThan(256 * 1024);
    probe.dispose();
  });
});

describe('fixed joints', () => {
  const flat = () => { const w = new PhysicsWorld(J, G); w.addBox(200, 1, 200, 0, -1, 0, 'static'); return w; };
  const crate = (w: PhysicsWorld, x: number) => w.addBox(0.4, 0.4, 0.4, x, 0.4, 0);
  const apart = (w: PhysicsWorld, a: number, b: number) => { w.read(a, S); w.read(b, T); return Math.hypot(S[0] - T[0], S[1] - T[1], S[2] - T[2]); };

  test('the weld holds midway between the two middles, where the engine\'s own fixed joint puts it', () => {
    // (a post and a crate 4 m from it: the joint's point is 2 m from each, in each body's own frame)
    const w = flat(), a = w.addBox(0.4, 0.4, 0.4, 0, 3, 0, 'static'), b = w.addBox(0.4, 0.4, 0.4, 4, 3, 0);
    const j = w.joinFixed(a, b), c = J.castObject((w as unknown as { joints: Map<number, { c: object }> }).joints.get(j)!.c, J.TwoBodyConstraint);
    const t1 = c.GetConstraintToBody1Matrix().GetTranslation(), p1 = [t1.GetX(), t1.GetY(), t1.GetZ()];
    const t2 = c.GetConstraintToBody2Matrix().GetTranslation(), p2 = [t2.GetX(), t2.GetY(), t2.GetZ()];
    expect(Math.hypot(p1[0] - 2, p1[1], p1[2])).toBeLessThan(1e-4);
    expect(Math.hypot(p2[0] + 2, p2[1], p2[2])).toBeLessThan(1e-4);
    w.dispose();
  });
  /** Two crates 0.8 m apart at rest, struck by a stone: the widest they were apart, and whether both sleep at the end. */
  const struck = (join: boolean) => {
    const w = flat(), a = crate(w, 0), b = crate(w, 0.8);
    run(w, 120);
    if (join) w.joinFixed(a, b);
    w.setVelocity(w.addSphere(0.2, -3, 0.5, 0), 17, 1, 0);
    // (and shoved away from the other: a stone alone hardly moves half a tonne)
    w.setVelocity(a, -3, 0, 0);
    let widest = 0;
    run(w, 240, () => { widest = Math.max(widest, apart(w, a, b)); });
    const out = { widest, end: apart(w, a, b), asleep: !w.isActive(a) && !w.isActive(b) };
    w.dispose();
    return out;
  };

  test('two crates joined keep their pose to each other when one is struck', () => {
    const r = struck(true);
    expect(Math.abs(r.end - 0.8)).toBeLessThan(0.01);
    expect(r.asleep).toBe(true);
  });

  test('not joined, the struck crate leaves the other', () => {
    expect(struck(false).widest).toBeGreaterThan(0.85);
  });

  test('unjoin frees them; joined() follows', () => {
    const w = flat(), a = crate(w, 0), b = crate(w, 0.8);
    run(w, 60);
    const j = w.joinFixed(a, b);
    expect(w.joined(j)).toBe(true);
    w.unjoin(j);
    expect(w.joined(j)).toBe(false);
    w.unjoin(j);
    w.setVelocity(a, -3, 0, 0);
    run(w, 60);
    expect(apart(w, a, b)).toBeGreaterThan(0.85);
    w.dispose();
  });

  test('removing a body removes its joints', () => {
    const w = flat(), a = crate(w, 0), b = crate(w, 0.8), c = crate(w, 1.6);
    run(w, 60);
    const j = w.joinFixed(a, b);
    w.remove(a);
    expect(w.joined(j)).toBe(false);
    run(w, 60);
    expect(w.joined(w.joinFixed(b, c))).toBe(true);
    w.dispose();
  });

  test('a joint handle is never given out twice: a holder of an old one cannot mistake a new joint for its own', () => {
    const w = flat(), a = crate(w, 0), b = crate(w, 0.8), c = crate(w, 1.6);
    const j = w.joinFixed(a, b);
    w.remove(a);
    const k = w.joinFixed(b, c);
    expect(k).not.toBe(j);
    expect(w.joined(j)).toBe(false);
    w.unjoin(j);
    expect(w.joined(k)).toBe(true);
    w.dispose();
  });

  test('200 joints made and removed leave the heap as it was', () => {
    const w = flat(), a = crate(w, 0), b = crate(w, 0.8);
    w.unjoin(w.joinFixed(a, b));
    const before = w.memoryUsed();
    for (let i = 0; i < 200; i++) w.unjoin(w.joinFixed(a, b));
    expect(Math.abs(w.memoryUsed() - before)).toBeLessThan(4096);
    w.dispose();
  });

  test('dispose with joints alive does not throw', () => {
    const w = flat();
    w.joinFixed(crate(w, 0), crate(w, 0.8));
    expect(() => w.dispose()).not.toThrow();
  });
});

describe('hinges', () => {
  const R = Math.SQRT1_2;
  /** A 1 m block at rest on a floor, and a small box in the air beside it with its own y axis lying along z, hinged to the block about that axis. */
  const hung = (friction: number) => {
    const w = new PhysicsWorld(J, G);
    w.addBox(200, 1, 200, 0, -1, 0, 'static');
    const a = w.addBox(0.5, 0.5, 0.5, 0, 0.5, 0);
    run(w, 60);
    const b = w.addBox(0.1, 0.1, 0.1, 0, 0.5, 0.8, 'dynamic', R, 0, 0, R);
    const j = w.joinHinge(a, b, friction);
    return { w, a, b, j };
  };
  /** b's own y axis in the world, from its turn. */
  const axle = (w: PhysicsWorld, b: number): [number, number, number] => { const [, , , x, y, z, q] = w.read(b, S); return [2 * (x * y - q * z), 1 - 2 * (x * x + z * z), 2 * (y * z + q * x)]; };

  test('the hinged box hangs where it was put, turns freely about its axle and about nothing else', () => {
    const { w, b } = hung(0);
    expect(axle(w, b)[2]).toBeCloseTo(1, 3);
    // spun about the axle, and knocked about x
    w.setVelocity(b, 0, 0, 0, 3, 0, 10);
    run(w, 120);
    w.read(b, S);
    expect(Math.hypot(S[0], S[1] - 0.5, S[2] - 0.8)).toBeLessThan(0.03);
    expect(S[12]).toBeGreaterThan(8);
    expect(Math.abs(S[10])).toBeLessThan(0.3);
    expect(axle(w, b)[2]).toBeGreaterThan(0.995);
    w.dispose();
  });

  test('friction in the hinge stops the spin', () => {
    const { w, b } = hung(2);
    w.setVelocity(b, 0, 0, 0, 0, 0, 10);
    run(w, 120);
    expect(Math.abs(w.read(b, S)[12])).toBeLessThan(0.2);
    w.dispose();
  });

  test('a door hinged to the world (−1) at its edge turns about that edge to its limit and does not fall', () => {
    const w = new PhysicsWorld(J, G);
    // a 2 × 2 × 0.1 m door in the air, its edge on the y axis through (0, 2, 0)
    const d = w.addBox(1, 1, 0.05, 1, 2, 0);
    const j = w.joinHingeAt(-1, d, 0, 2, 0, 0, 1, 0, -1, 1);
    w.setVelocity(d, 0, 0, 0, 0, 3, 0);
    run(w, 120);
    w.read(d, S);
    expect(Math.hypot(S[0], S[2])).toBeCloseTo(1, 1);
    expect(S[1]).toBeCloseTo(2, 1);
    expect(Math.atan2(-S[2], S[0])).toBeCloseTo(1, 1);
    expect(w.angle(j)).toBeCloseTo(1, 1);
    w.dispose();
  });

  test('it is a joint like the fixed one: joined(), unjoin(), gone with a body', () => {
    const { w, a, b, j } = hung(0);
    expect(w.joined(j)).toBe(true);
    w.unjoin(j);
    expect(w.joined(j)).toBe(false);
    run(w, 60);
    expect(w.read(b, S)[1]).toBeLessThan(0.2); // (it fell)
    const k = w.joinHinge(a, b, 0);
    w.remove(b);
    expect(w.joined(k)).toBe(false);
    w.dispose();
  });
});
