/**
 * What lies against a body (docs/PHYSICS.md, "Sticking objects together"): the engine's shape query, the body's own
 * shape where it lies now, every other body within a gap of it, with how far (negative: into it).
 */
import { beforeAll, expect, test } from 'bun:test';
import { PhysicsWorld, loadJolt, type JoltModule } from '../src/lib/physics/world';

let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

/** Static 0.8 m boxes (nothing falls), the first at (ox, oy, oz) + (x, 0, z). */
const boxes = (w: PhysicsWorld, at: readonly [number, number][], ox = 0, oy = 0, oz = 0) =>
  at.map(([x, z]) => w.addBox(0.4, 0.4, 0.4, ox + x, oy, oz + z, 'static'));

test('one 3 cm off lies against it, with its gap; one 15 cm off does not, unless the gap asked for is wider', () => {
  const w = new PhysicsWorld(J, 9.81);
  const [a, b, c] = boxes(w, [[0, 0], [0.83, 0], [0, 0.95]]);
  const near = w.against(a, 0.05);
  expect([...near.keys()]).toEqual([b]);
  expect(near.get(b)!).toBeCloseTo(0.03, 3);
  const wide = w.against(a, 0.2);
  expect([...wide.keys()].sort()).toEqual([b, c].sort());
  expect(wide.get(c)!).toBeCloseTo(0.15, 3);
  w.dispose();
});

test('one pressed into it is against it, its gap negative; itself, a sensor and an actor in it are not', () => {
  const w = new PhysicsWorld(J, 9.81);
  const [a, b] = boxes(w, [[0, 0], [0.78, 0]]);
  w.addSensor(1, 1, 1, 0, 0, 0);
  w.addActor(0.5, 0.3, -0.5, 0, 0);
  const near = w.against(a, 0.05);
  expect([...near.keys()]).toEqual([b]);
  expect(near.get(b)!).toBeCloseTo(-0.02, 3);
  w.dispose();
});

test('with the origin moved, the same', () => {
  const w = new PhysicsWorld(J, 9.81, 4000, 200, -3000);
  const [a, b] = boxes(w, [[0, 0], [0.83, 0], [0, 0.95]], 4000, 200, -3000);
  const near = w.against(a, 0.05);
  expect([...near.keys()]).toEqual([b]);
  expect(near.get(b)!).toBeCloseTo(0.03, 3);
  w.dispose();
});
