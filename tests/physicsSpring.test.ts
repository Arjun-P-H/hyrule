/**
 * Springs (docs/PHYSICS.md, "Springs"): the engine's soft distance joint, a spring of a stiffness (N/m) and a damping
 * (N·s/m) between two points that pulls when longer than its length and pushes when shorter.
 */
import { beforeAll, expect, test } from 'bun:test';
import { PHYS, PhysicsWorld, loadJolt, type JoltModule } from '../src/lib/physics/world';

const DT = PHYS.dt;
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

/** A 0.2 m box hung 1 m under a fixed point on a spring of stiffness k and damping c; its mass m. */
const hung = (g: number, k: number, c: number, len = 1) => {
  const w = new PhysicsWorld(J, g), B = new Float64Array(13);
  const h = w.addBox(0.1, 0.1, 0.1, 0, 10 - len, 0);
  const j = w.joinSpring(-1, h, 0, 10, 0, 0, 10 - len, 0, len, k, c);
  const y = () => w.read(h, B)[1];
  return { w, h, j, m: w.mass(h), y, B };
};

test('hung still, it stretches by its weight over its stiffness', () => {
  const { w, m, y } = hung(9.81, 1000, 2 * Math.sqrt(1000 * 8));
  for (let i = 0; i < 300; i++) w.advance(DT);
  const stretch = 10 - y() - 1;
  console.log(`${m.toFixed(2)} kg on 1000 N/m: stretched ${stretch.toFixed(4)} m (mg/k ${(m * 9.81 / 1000).toFixed(4)})`);
  expect(stretch).toBeCloseTo(m * 9.81 / 1000, 2);
  w.dispose();
});

test('undamped, it bounces at its own period, 2π√(m/k)', () => {
  const { w, m, y } = hung(9.81, 1000, 0);
  // (let go at its length: it bounces about mg/k lower; time the upward crossings of that)
  const mid = 9 - m * 9.81 / 1000, ups: number[] = [];
  let last = y();
  for (let i = 1; i <= 240; i++) { w.advance(DT); const now = y(); if (last < mid && now >= mid) ups.push(i * DT); last = now; }
  const period = (ups.at(-1)! - ups[0]) / (ups.length - 1), want = 2 * Math.PI * Math.sqrt(m / 1000);
  console.log(`period ${period.toFixed(4)} s over ${ups.length - 1} bounces (2π√(m/k) ${want.toFixed(4)})`);
  expect(ups.length).toBeGreaterThanOrEqual(4);
  expect(Math.abs(period - want) / want).toBeLessThan(0.05);
  w.dispose();
});

test('shorter than its length, it pushes the body back out', () => {
  const { w, h, y, B } = hung(0, 1000, 0);
  // (squeezed 0.3 m toward its fixed end, nothing else on it)
  w.teleport(h, 0, 9.3, 0, 0, 0, 0, 1);
  w.advance(DT);
  w.read(h, B);
  expect(B[8]).toBeLessThan(-0.1);
  for (let i = 0; i < 20; i++) w.advance(DT);
  expect(y()).toBeLessThan(9.1);
  w.dispose();
});

test('damped critically, it comes to rest without bouncing', () => {
  const k = 1000, { w, m, y, B } = hung(9.81, k, 0);
  w.dispose();
  const d = hung(9.81, k, 2 * Math.sqrt(k * m)), rest = 9 - m * 9.81 / k;
  let low = Infinity;
  for (let i = 0; i < 180; i++) { d.w.advance(DT); low = Math.min(low, d.y()); }
  d.w.read(d.h, B);
  console.log(`critically damped: lowest ${(low - rest).toFixed(4)} m from rest, ${Math.abs(B[8]).toFixed(4)} m/s after 3 s`);
  // (no overshoot past rest worth the name, and still)
  expect(low - rest).toBeGreaterThan(-0.005);
  expect(Math.abs(d.y() - rest)).toBeLessThan(0.002);
  expect(Math.abs(B[8])).toBeLessThan(0.01);
  void y;
  d.w.dispose();
});

test('a spring is a joint: unjoined, the body falls', () => {
  const { w, j, y } = hung(9.81, 1000, 100);
  expect(w.joined(j)).toBe(true);
  w.unjoin(j);
  expect(w.joined(j)).toBe(false);
  for (let i = 0; i < 60; i++) w.advance(DT);
  expect(y()).toBeLessThan(5);
  w.dispose();
});
