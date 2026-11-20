/**
 * Compound bodies (docs/PHYSICS.md, "Compound bodies"): one rigid body made of several boxes, balls and drums, each
 * with its own place, turn and density, so its mass and its centre of mass are the parts' (a trebuchet's arm).
 */
import { beforeAll, expect, test } from 'bun:test';
import { PHYS, PhysicsWorld, loadJolt, type JoltModule } from '../src/lib/physics/world';

const DT = PHYS.dt;
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

/** A 3 m beam (60 kg of oak) with a 0.5 m box of 500 kg (stone) at its −x end: an arm, its origin mid-beam. */
const ARM = [
  { box: [1.5, 0.1, 0.1] as const, at: [0, 0, 0] as const, density: 500 },
  { box: [0.25, 0.25, 0.25] as const, at: [-1.5, 0, 0] as const, density: 4000 },
];

test('a compound weighs what its parts weigh, each at its own density', () => {
  const w = new PhysicsWorld(J, 9.81);
  const h = w.addCompound(ARM, 0, 5, 0);
  console.log(`arm: ${w.mass(h).toFixed(1)} kg`);
  expect(w.mass(h)).toBeCloseTo(560, -1);
  w.dispose();
});

test("hung by its origin, the arm swings its heavy end down: its centre of mass is the parts', not its origin", () => {
  const w = new PhysicsWorld(J, 9.81), B = new Float64Array(13);
  const post = w.addBox(0.1, 0.1, 0.1, 0, 5, -1, 'static');
  const arm = w.addCompound(ARM, 0, 5, 0);
  w.joinHingeAt(post, arm, 0, 5, 0, 0, 0, 1, -Math.PI, Math.PI, 5);
  // (the weight's height: the arm's origin plus its rotation of (−1.5, 0, 0); lowest over 2 s, a pendulum's swing)
  const weightY = () => { w.read(arm, B); const [, , , qx, qy, qz, qw] = B; return B[1] + -1.5 * 2 * (qx * qy + qw * qz); };
  let low = Infinity;
  for (let i = 0; i < 120; i++) { w.advance(DT); low = Math.min(low, weightY()); }
  console.log(`weight down to y ${low.toFixed(2)} (pivot 5); origin at ${B[0].toFixed(2)}, ${B[1].toFixed(2)}`);
  expect(low).toBeLessThan(5 - 1.45);
  expect(Math.hypot(B[0], B[1] - 5)).toBeLessThan(0.05);
  w.dispose();
});

test('each part is solid where it was put: rays meet the two balls of a dumbbell and pass between them', () => {
  const w = new PhysicsWorld(J, 9.81);
  w.addCompound([{ ball: 0.3, at: [-1, 0, 0] as const }, { ball: 0.3, at: [1, 0, 0] as const }, { drum: [0.2, 0.5] as const, at: [0, 0, 3] as const }], 0, 2, 0, 0, 0, 0, 1, 'static');
  expect(w.rayDown(-1, 5, 0, 10)).toBeCloseTo(2.3, 2);
  expect(w.rayDown(1, 5, 0, 10)).toBeCloseTo(2.3, 2);
  expect(w.rayDown(0, 5, 0, 10)).toBeNaN();
  // (a drum stands on its own y)
  expect(w.rayDown(0, 5, 3, 10)).toBeCloseTo(2.2, 2);
  w.dispose();
});

test('a part turned in the compound is turned: a box laid on its side by its own quaternion', () => {
  const w = new PhysicsWorld(J, 9.81), s = Math.SQRT1_2;
  // (a 2 m tall post laid along x by 90° about z)
  w.addCompound([{ box: [0.1, 1, 0.1] as const, at: [0, 0, 0] as const, turn: [0, 0, s, s] as const }], 0, 2, 0, 0, 0, 0, 1, 'static');
  expect(w.rayDown(0.9, 5, 0, 10)).toBeCloseTo(2.1, 2);
  expect(w.rayDown(0, 5, 0.5, 10)).toBeNaN();
  w.dispose();
});

test('a dropped compound lands on all its parts as one body and comes to rest', () => {
  const w = new PhysicsWorld(J, 9.81), B = new Float64Array(13);
  w.addBox(10, 0.5, 10, 0, -0.5, 0, 'static');
  // (a sledge: two runners joined by a plank above them)
  const h = w.addCompound([
    { box: [1, 0.1, 0.1] as const, at: [0, 0, -0.5] as const },
    { box: [1, 0.1, 0.1] as const, at: [0, 0, 0.5] as const },
    { box: [0.8, 0.05, 0.6] as const, at: [0, 0.3, 0] as const },
  ], 0, 2, 0);
  for (let i = 0; i < 300; i++) w.advance(DT);
  w.read(h, B);
  console.log(`sledge rests at y ${B[1].toFixed(3)}, tilt ${(2 * Math.asin(Math.hypot(B[3], B[5]))).toFixed(3)} rad`);
  // (on its runners: origin 0.1 m up, level)
  expect(B[1]).toBeCloseTo(0.1, 1);
  expect(Math.hypot(B[3], B[5])).toBeLessThan(0.01);
  expect(Math.hypot(B[7], B[8], B[9])).toBeLessThan(0.01);
  w.dispose();
});

test('a compound with no parts is refused', () => {
  const w = new PhysicsWorld(J, 9.81);
  expect(() => w.addCompound([], 0, 0, 0)).toThrow();
  w.dispose();
});

test('adding and removing compounds leaves the engine heap as it was', () => {
  const w = new PhysicsWorld(J, 9.81);
  const free = () => J.JoltInterface.prototype.sGetFreeMemory();
  const churn = (n: number) => { for (let i = 0; i < n; i++) w.remove(w.addCompound(ARM, 0, 5, 0)); };
  churn(20);
  const before = free(), n = w.count;
  churn(500);
  console.log(`heap free: ${before} → ${free()} bytes after 500 compounds made and freed`);
  expect(w.count).toBe(n);
  expect(before - free()).toBeLessThan(4096);
  w.dispose();
});
