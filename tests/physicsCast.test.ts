/**
 * Shape casts (docs/PHYSICS.md, "A conjured crate"): the engine's swept-shape query. A convex hull is swept along a
 * way and the share of the way it goes before it meets a solid is returned (1 if it meets none, 0 if it starts in one).
 */
import { beforeAll, expect, test } from 'bun:test';
import { PhysicsWorld, loadJolt, type JoltModule } from '../src/lib/physics/world';

let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

/** A 0.8 m cube about its middle, as a hull's corners. */
const CUBE = new Float32Array([-1, 1].flatMap((x) => [-1, 1].flatMap((y) => [-1, 1].flatMap((z) => [0.4 * x, 0.4 * y, 0.4 * z]))));
/** A world with a static floor whose top is at y = 0 (10 m across). */
const floor = (ox = 0, oy = 0, oz = 0) => {
  const w = new PhysicsWorld(J, 9.81, ox, oy, oz);
  w.addBox(5, 0.5, 5, ox, oy - 0.5, oz, 'static');
  return w;
};
/** Where the cube's middle stops, swept 10 m down from (x, 5, z). */
const drop = (w: PhysicsWorld, x = 0, z = 0, q = [0, 0, 0, 1], skip = -1) => 5 - 10 * w.castHull(CUBE, x, 5, z, q[0], q[1], q[2], q[3], 0, -10, 0, skip);

test('swept down onto a floor, it stops with its bottom on it', () => {
  const w = floor();
  expect(drop(w)).toBeCloseTo(0.4, 2);
  w.dispose();
});

test('a box in its way stops it first; one beside its way does not', () => {
  const w = floor();
  w.addBox(0.25, 0.25, 0.25, 0, 2, 0);
  w.addBox(0.25, 0.25, 0.25, 1.5, 2, 0);
  expect(drop(w)).toBeCloseTo(2.65, 2);
  expect(drop(w, 1.5 + 0.4 + 0.25 + 0.05)).toBeCloseTo(0.4, 2);
  w.dispose();
});

test('turned, it meets the floor with its lowest edge', () => {
  const w = floor(), s = Math.sin(Math.PI / 8), c = Math.cos(Math.PI / 8);
  const y = drop(w, 0, 0, [0, 0, s, c]);
  console.log(`turned 45° about z: stops ${y.toFixed(3)} m up (its edge ${(0.4 * Math.SQRT2).toFixed(3)} m under its middle, rounded by the hull's convex radius)`);
  expect(Math.abs(y - 0.4 * Math.SQRT2)).toBeLessThan(0.03);
  w.dispose();
});

test('started inside a solid it goes nowhere: 0; meeting nothing it goes the whole way: 1', () => {
  const w = floor();
  expect(w.castHull(CUBE, 0, 0.2, 0, 0, 0, 0, 1, 0, -10, 0)).toBe(0);
  // (and in a trunk it is swept along, whose nearest way out is across the sweep)
  w.addCylinder(5, 0.25, 3, 5, 0);
  expect(w.castHull(CUBE, 3, 2.4, 0, 0, 0, 0, 1, 0, -2.1, 0)).toBe(0);
  expect(w.castHull(CUBE, 0, 5, 0, 0, 0, 0, 1, -10, 0, 0)).toBe(1);
  w.dispose();
});

test('it passes through the body it is told to skip, sensors and the heroes’ bodies', () => {
  const w = floor();
  const box = w.addBox(0.25, 0.25, 0.25, 0, 2, 0, 'static');
  expect(drop(w)).toBeCloseTo(2.65, 2);
  expect(drop(w, 0, 0, undefined, box)).toBeCloseTo(0.4, 2);
  w.remove(box);
  w.addSensor(1, 1, 1, 0, 2, 0);
  w.addActor(0.5, 0.3, 0, 3, 0);
  expect(drop(w)).toBeCloseTo(0.4, 2);
  w.dispose();
});

test('with the origin moved, it meets the same floor', () => {
  const w = floor(4096, 30, -4096);
  expect(5 + 30 - 10 * w.castHull(CUBE, 4096, 35, -4096, 0, 0, 0, 1, 0, -10, 0) - 30).toBeCloseTo(0.4, 2);
  w.rebase(64, 0, -64);
  expect(5 - 10 * w.castHull(CUBE, 4096, 35, -4096, 0, 0, 0, 1, 0, -10, 0)).toBeCloseTo(0.4, 2);
  w.dispose();
});

test('cast many times, it leaves the engine as it was', () => {
  const w = floor(), free = () => J.JoltInterface.prototype.sGetFreeMemory();
  for (let i = 0; i < 20; i++) drop(w);
  const before = free();
  for (let i = 0; i < 500; i++) drop(w, (i % 7) * 0.1);
  console.log(`heap free: ${before} → ${free()} bytes after 500 casts`);
  expect(before - free()).toBeLessThan(4096);
  w.dispose();
});
