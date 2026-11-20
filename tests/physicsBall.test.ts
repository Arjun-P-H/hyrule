/**
 * Soft balls (docs/PHYSICS.md, "Soft balls"): the engine's soft body closed round a gas at a pressure, so it keeps its
 * roundness, squashes where it lands and is pushed about by what meets it.
 */
import { beforeAll, expect, test } from 'bun:test';
import { PHYS, PhysicsWorld, loadJolt, type JoltModule } from '../src/lib/physics/world';

const DT = PHYS.dt, G = 22;
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

/** Ball b's points' middle and its extent along y and x (from readBall). */
const shape = (w: PhysicsWorld, b: number) => {
  const p = w.readBall(b, new Float64Array(w.ballPoints(b) * 3));
  let x = 0, y = 0, z = 0, y0 = Infinity, y1 = -Infinity, x0 = Infinity, x1 = -Infinity;
  const n = p.length / 3;
  for (let i = 0; i < p.length; i += 3) {
    x += p[i]; y += p[i + 1]; z += p[i + 2];
    y0 = Math.min(y0, p[i + 1]); y1 = Math.max(y1, p[i + 1]); x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]);
  }
  return { x: x / n, y: y / n, z: z / n, low: y0, tall: y1 - y0, wide: x1 - x0 };
};
const floor = (w: PhysicsWorld) => w.addBox(20, 0.5, 20, 0, -0.5, 0, 'static');

test('made round: its points on a sphere of its radius about where it was put, its faces closing it', () => {
  const w = new PhysicsWorld(J, G), b = w.addBall(0.3, 1, 2, 3, 0.45, 60);
  const s = shape(w, b), p = w.readBall(b, new Float64Array(w.ballPoints(b) * 3));
  expect([s.x, s.y, s.z].map((v) => +v.toFixed(6))).toEqual([1, 2, 3]);
  for (let i = 0; i < p.length; i += 3) expect(Math.hypot(p[i] - 1, p[i + 1] - 2, p[i + 2] - 3)).toBeCloseTo(0.3, 6);
  // (a closed surface: every edge in two faces)
  const f = w.ballFaces(b), edges = new Map<string, number>();
  for (let t = 0; t < f.length; t += 3) for (let e = 0; e < 3; e++) {
    const a = f[t + e], c = f[t + (e + 1) % 3], k = a < c ? `${a},${c}` : `${c},${a}`;
    edges.set(k, (edges.get(k) ?? 0) + 1);
  }
  expect([...edges.values()].every((n) => n === 2)).toBe(true);
  w.dispose();
});

test('dropped on the ground it lands and rests there still round, a little squashed', () => {
  const w = new PhysicsWorld(J, G);
  floor(w);
  const b = w.addBall(0.3, 0, 1, 0, 0.45, 60);
  for (let i = 0; i < 240; i++) w.advance(DT);
  const s = shape(w, b);
  console.log(`at rest: lowest ${s.low.toFixed(3)} m, ${s.tall.toFixed(3)} m tall, ${s.wide.toFixed(3)} m wide (0.6 round)`);
  expect(s.low).toBeGreaterThan(-0.05);
  expect(s.low).toBeLessThan(0.05);
  expect(s.tall).toBeGreaterThan(0.54);
  expect(s.tall).toBeLessThan(0.6);
  expect(s.wide).toBeGreaterThan(0.56);
  w.dispose();
});

test('its gas holds it up: with none it slumps flatter', () => {
  const tall = (pressure: number) => {
    const w = new PhysicsWorld(J, G);
    floor(w);
    const b = w.addBall(0.3, 0, 1, 0, 0.45, pressure);
    for (let i = 0; i < 240; i++) w.advance(DT);
    const t = shape(w, b).tall;
    w.dispose();
    return t;
  };
  const full = tall(60), flat = tall(0);
  console.log(`tall at rest: ${full.toFixed(3)} m with its gas, ${flat.toFixed(3)} m with none`);
  expect(flat).toBeLessThan(full - 0.05);
});

test('a box slid into it knocks it on', () => {
  const w = new PhysicsWorld(J, G);
  floor(w);
  const b = w.addBall(0.3, 0, 0.32, 0, 0.45, 60);
  for (let i = 0; i < 60; i++) w.advance(DT);
  const x0 = shape(w, b).x, box = w.addBox(0.2, 0.2, 0.2, -1.5, 0.2, 0);
  w.setVelocity(box, 6, 0, 0);
  for (let i = 0; i < 90; i++) w.advance(DT);
  const moved = shape(w, b).x - x0;
  console.log(`knocked ${moved.toFixed(2)} m on`);
  expect(moved).toBeGreaterThan(0.3);
  w.dispose();
});

test('rolling resistance holds it on a slope it would roll down without, and slows it on the flat', () => {
  const slide = (roll: number) => {
    const w = new PhysicsWorld(J, G), t = Math.atan(0.25), s = Math.sin(t / 2), c = Math.cos(t / 2);
    // (a board tilted 0.25 down toward +x, its top through the origin)
    w.addBox(20, 0.5, 20, 0.5 * Math.sin(t), -0.5 * Math.cos(t), 0, 'static', 0, 0, -s, c);
    const b = w.addBall(0.3, 0, 0.32, 0, 0.45, 60, roll);
    for (let i = 0; i < 30; i++) w.advance(DT);
    const x0 = shape(w, b).x;
    for (let i = 0; i < 120; i++) w.advance(DT);
    const d = shape(w, b).x - x0;
    w.dispose();
    return d;
  };
  const held = slide(0.3), rolled = slide(0);
  console.log(`on a 0.25 slope over 2 s: ${held.toFixed(3)} m with rolling resistance 0.3, ${rolled.toFixed(2)} m with none`);
  expect(Math.abs(held)).toBeLessThan(0.05);
  expect(rolled).toBeGreaterThan(1);
  // (on the flat, sent off at 4 m/s: it slides first, losing most of its speed either way, then rolls and stops well
  // short of where it rolls with none, and sleeps)
  const run = (roll: number) => {
    const w = new PhysicsWorld(J, G);
    floor(w);
    const b = w.addBall(0.3, 0, 0.32, 0, 0.45, 60, roll);
    for (let i = 0; i < 30; i++) w.advance(DT);
    const x0 = shape(w, b).x;
    w.pushBall(b, 4, 0, 0);
    for (let i = 0; i < 240; i++) w.advance(DT);
    const r = { d: shape(w, b).x - x0, awake: w.ballAwake(b) };
    w.dispose();
    return r;
  };
  const slowed = run(0.3), free = run(0);
  console.log(`sent off at 4 m/s on the flat: ${slowed.d.toFixed(2)} m with rolling resistance 0.3 (asleep: ${!slowed.awake}), ${free.d.toFixed(2)} m with none`);
  expect(slowed.d).toBeGreaterThan(0.2);
  expect(slowed.d).toBeLessThan(free.d * 0.75);
  expect(slowed.awake).toBe(false);
});

test('the origin moved under it, it stays where it was in the world', () => {
  const w = new PhysicsWorld(J, G, 0, 0, 0);
  floor(w);
  const b = w.addBall(0.3, 0, 0.32, 0, 0.45, 60);
  for (let i = 0; i < 120; i++) w.advance(DT);
  const a = shape(w, b);
  w.rebase(64, 0, 64);
  for (let i = 0; i < 2; i++) w.advance(DT);
  const c = shape(w, b);
  expect(Math.hypot(c.x - a.x, c.y - a.y, c.z - a.z)).toBeLessThan(0.01);
  w.dispose();
});

test('made and removed, it leaves the engine as it was', () => {
  const w = new PhysicsWorld(J, G);
  const free = () => J.JoltInterface.prototype.sGetFreeMemory();
  const churn = (n: number) => { for (let i = 0; i < n; i++) w.removeBall(w.addBall(0.3, 0, 2, 0, 0.45, 60)); };
  churn(10);
  const before = free(), n = (w as unknown as { sys: { GetNumBodies(): number } }).sys.GetNumBodies();
  churn(200);
  console.log(`heap free: ${before} → ${free()} bytes after 200 balls made and freed`);
  expect((w as unknown as { sys: { GetNumBodies(): number } }).sys.GetNumBodies()).toBe(n);
  expect(before - free()).toBeLessThan(4096);
  w.dispose();
});
