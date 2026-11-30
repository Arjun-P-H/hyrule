/**
 * Slack ropes (docs/PHYSICS.md, "Ropes drawn"): the engine's soft body as a rope, a line of points with its two ends
 * held where they are put, so it hangs, swings and lies on the land as a rope does.
 */
import { beforeAll, expect, test } from 'bun:test';
import { PHYS, PhysicsWorld, loadJolt, type JoltModule } from '../src/lib/physics/world';
import { hang } from '../src/lib/physics/joints';

const DT = PHYS.dt, G = 22;
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

const floor = (w: PhysicsWorld) => w.addBox(20, 0.5, 20, 0, -0.5, 0, 'static');
const points = (w: PhysicsWorld, r: number) => w.readRope(r, new Float64Array(w.ropePoints(r) * 3));
const length = (p: Float64Array) => {
  let l = 0;
  for (let i = 3; i < p.length; i += 3) l += Math.hypot(p[i] - p[i - 3], p[i + 1] - p[i - 2], p[i + 2] - p[i - 1]);
  return l;
};
const lowest = (p: Float64Array) => { let y = Infinity; for (let i = 1; i < p.length; i += 3) y = Math.min(y, p[i]); return y; };
const run = (w: PhysicsWorld, n: number) => { for (let i = 0; i < n; i++) w.advance(DT); };

test('a slack rope hangs between its ends as long as it is, sagging as a hung rope does', () => {
  const w = new PhysicsWorld(J, G);
  floor(w);
  const r = w.addRope(3, 5, -1, 3, 0, 1, 3, 0);
  run(w, 180);
  const p = points(w, r), n = p.length;
  expect(w.ropePoints(r)).toBe(6);
  expect([p[0], p[1], p[2], p[n - 3], p[n - 2], p[n - 1]].map((v) => +v.toFixed(4))).toEqual([-1, 3, 0, 1, 3, 0]);
  // (five pieces of 0.6 m hung across 2 m rest 0.956 m low, worked by hand: the outer pieces' slope twice the inner
  // ones', the middle one level; a smooth rope, a catenary, would hang 1.006 m low)
  const sag = 3 - lowest(p);
  console.log(`a 3 m rope hung across 2 m: ${length(p).toFixed(3)} m along it, sagging ${sag.toFixed(3)} m`);
  expect(Math.abs(length(p) - 3)).toBeLessThan(0.06);
  expect(Math.abs(sag - 0.956)).toBeLessThan(0.02);
  for (let i = 2; i < n; i += 3) expect(Math.abs(p[i])).toBeLessThan(1e-3);
  w.dispose();
});

test('a rope longer than its ends need lies on the land where a hung curve would pass through it', () => {
  const w = new PhysicsWorld(J, G);
  floor(w);
  // (the curve drawn for a rope this slack goes 0.4 m into the ground)
  const curve: number[] = [];
  hang(curve, 0, 0.8, 0, 1, 0.5, 0, 4);
  expect(Math.min(...curve.filter((_, i) => i % 3 === 1))).toBeLessThan(-0.3);
  const r = w.addRope(4, 7, 0, 0.8, 0, 1, 0.5, 0);
  run(w, 240);
  const p = points(w, r);
  let touching = 0;
  for (let i = 1; i < p.length; i += 3) { expect(p[i]).toBeGreaterThan(-0.005); if (p[i] < 0.05) touching++; }
  console.log(`a 4 m rope from 0.8 m and 0.5 m up, 1 m apart: lowest point ${lowest(p).toFixed(3)} m, ${touching} of ${p.length / 3} points on the ground, ${length(p).toFixed(3)} m along it`);
  expect(touching).toBeGreaterThanOrEqual(2);
  expect(Math.abs(length(p) - 4)).toBeLessThan(0.12);
  w.dispose();
});

test('it swings: its ends carried aside and stopped, its middle goes on past where it then hangs, and comes to hang there', () => {
  const w = new PhysicsWorld(J, G);
  const r = w.addRope(3, 5, -1, 3, 0, 1, 3, 0);
  run(w, 120);
  const mid = () => { const p = points(w, r); return (p[8] + p[11]) / 2; };
  // (both ends 1 m along z in 0.25 s, then held there)
  for (let i = 1; i <= 15; i++) { const z = i / 15; w.holdRope(r, -1, 3, z, 1, 3, z, DT); w.advance(DT); }
  let most = mid();
  for (let i = 0; i < 90; i++) { w.holdRope(r, -1, 3, 1, 1, 3, 1, DT); w.advance(DT); most = Math.max(most, mid()); }
  for (let i = 0; i < 270; i++) { w.holdRope(r, -1, 3, 1, 1, 3, 1, DT); w.advance(DT); }
  console.log(`its ends carried 1 m aside in 0.25 s: its middle swung ${(most - 1).toFixed(3)} m past, ${Math.abs(mid() - 1).toFixed(3)} m off 6 s later`);
  expect(most).toBeGreaterThan(1.05);
  expect(Math.abs(mid() - 1)).toBeLessThan(0.05);
  w.dispose();
});

test('left hanging it sleeps; held where it is it sleeps on; an end moved wakes it', () => {
  const w = new PhysicsWorld(J, G);
  const r = w.addRope(3, 5, -1, 3, 0, 1, 3, 0);
  run(w, 300);
  expect(w.ropeAwake(r)).toBe(false);
  w.holdRope(r, -1, 3, 0, 1, 3, 0, DT);
  expect(w.ropeAwake(r)).toBe(false);
  w.holdRope(r, -1, 3, 0.2, 1, 3, 0, DT);
  expect(w.ropeAwake(r)).toBe(true);
  w.dispose();
});

test('the origin moved, it hangs where it hung', () => {
  const w = new PhysicsWorld(J, G);
  const r = w.addRope(3, 5, -1, 3, 0, 1, 3, 0);
  run(w, 180);
  const before = points(w, r);
  w.rebase(40, -2, -30);
  run(w, 10);
  const after = points(w, r);
  for (let i = 0; i < before.length; i++) expect(Math.abs(after[i] - before[i])).toBeLessThan(0.01);
  w.dispose();
});

test('taken out, its handle is given out again and the engine has its memory back', () => {
  const w = new PhysicsWorld(J, G);
  const r = w.addRope(3, 5, -1, 3, 0, 1, 3, 0);
  // (the engine's first step with a soft body grows its pools once, 96 kB: not counted)
  run(w, 2);
  w.removeRope(r);
  expect(w.ropePoints(r)).toBe(0);
  const m0 = w.memoryUsed();
  for (let i = 0; i < 20; i++) { const s = w.addRope(2, 4, 0, 2, 0, 1, 2, 0); run(w, 2); w.removeRope(s); }
  expect(w.addRope(2, 4, 0, 2, 0, 1, 2, 0)).toBe(r);
  w.removeRope(r);
  expect(w.memoryUsed() - m0).toBeLessThan(1024);
  w.dispose();
});

test('one end loose, it hangs straight down from its held end, as long as it is', () => {
  const w = new PhysicsWorld(J, G);
  floor(w);
  const r = w.addRope(2, 4, 0, 3, 0, 1.5, 3, 0, true);
  run(w, 240);
  const p = points(w, r), n = p.length;
  console.log(`a 2 m rope let hang from 3 m up: its loose end at ${p[n - 3].toFixed(3)}, ${p[n - 2].toFixed(3)}, ${p[n - 1].toFixed(3)}, ${length(p).toFixed(3)} m along it`);
  expect([p[0], p[1], p[2]]).toEqual([0, 3, 0]);
  for (let i = 0; i < n; i += 3) { expect(Math.abs(p[i])).toBeLessThan(0.02); expect(Math.abs(p[i + 2])).toBeLessThan(0.02); }
  expect(Math.abs(p[n - 2] - 1)).toBeLessThan(0.04);
  expect(Math.abs(length(p) - 2)).toBeLessThan(0.04);
  w.dispose();
});

test('one end loose and longer than the drop, it lies on the land from under its held end', () => {
  const w = new PhysicsWorld(J, G);
  floor(w);
  const r = w.addRope(3, 6, 0, 1, 0, 2.8, 1, 0, true);
  run(w, 300);
  const p = points(w, r);
  let touching = 0;
  for (let i = 1; i < p.length; i += 3) { expect(p[i]).toBeGreaterThan(-0.005); if (p[i] < 0.05) touching++; }
  console.log(`a 3 m rope let hang from 1 m up: ${touching} of ${p.length / 3} points on the ground, ${length(p).toFixed(3)} m along it`);
  expect(touching).toBeGreaterThanOrEqual(3);
  expect(Math.abs(length(p) - 3)).toBeLessThan(0.09);
  w.dispose();
});

test('held, a rope with a loose end has only its held end moved: the loose one goes where the rope takes it', () => {
  const w = new PhysicsWorld(J, G);
  const r = w.addRope(2, 4, 0, 3, 0, 0, 1, 0, true);
  run(w, 60);
  for (let i = 1; i <= 30; i++) { w.holdRope(r, i * 0.02, 3, 0, 50, 50, 50, DT); w.advance(DT); }
  const p = points(w, r), n = p.length;
  expect(p[0]).toBeCloseTo(0.6, 3);
  expect(Math.hypot(p[n - 3] - p[0], p[n - 2] - p[1], p[n - 1] - p[2])).toBeLessThanOrEqual(2.01);
  expect(p[n - 2]).toBeLessThan(3);
  w.dispose();
});

test('past the land\'s window a rope comes to rest on the land it is told of there, and sleeps', () => {
  const w = new PhysicsWorld(J, G);
  // (no window: all of it is past it)
  w.beyond = (x) => 0.5 + 0.1 * x;
  const r = w.addRope(4, 8, 0, 3, 0, 3, 3, 0, true);
  run(w, 600);
  const p = points(w, r);
  let resting = 0;
  for (let i = 3; i < p.length; i += 3) { const g = 0.5 + 0.1 * p[i]; expect(p[i + 1]).toBeGreaterThan(g - 0.005); if (p[i + 1] < g + 0.05) resting++; }
  console.log(`a 4 m rope from 3 m over land 0.5 m up, past the window: ${resting} of ${p.length / 3 - 1} points on it, ${length(p).toFixed(3)} m along it, awake ${w.ropeAwake(r)}`);
  expect(resting).toBeGreaterThanOrEqual(3);
  expect(Math.abs(length(p) - 4)).toBeLessThan(0.12);
  expect(w.ropeAwake(r)).toBe(false);
  w.dispose();
});
