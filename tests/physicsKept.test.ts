/**
 * Kept as left (docs/PHYSICS.md, "Kept as left"): the engine's own saved state (Jolt's StateRecorder) of a body, a
 * joint, a ball and a banner, put into one made anew in its place: as it was, and on as the first would have gone.
 */
import { beforeAll, expect, test } from 'bun:test';
import { PLAYER } from '../src/lib/constants';
import { PHYS, PhysicsWorld, loadJolt, type JoltModule } from '../src/lib/physics/world';

const G = PLAYER.gravity, DT = PHYS.dt;
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

const S = new Float64Array(13), T = new Float64Array(13);
/** The largest difference between the first n numbers of a and b. */
const off = (a: ArrayLike<number>, b: ArrayLike<number>, n = a.length) => {
  let m = 0;
  for (let i = 0; i < n; i++) m = Math.max(m, Math.abs(a[i] - b[i]));
  return m;
};
/** n engine steps exactly. */
const steps = (w: PhysicsWorld, n: number) => { for (let k = 0; k < n;) k += w.advance(DT); };

test("a body's saved state put into one made anew of its shape: where it was, as fast and as turned, and on exactly as the first went", () => {
  const w = new PhysicsWorld(J, G);
  const h = w.addBox(0.4, 0.3, 0.2, 3, 50, 4);
  w.setVelocity(h, 2, 5, -1, 1, 2, 3);
  steps(w, 20);
  w.read(h, S);
  // (drawn between its last two steps, as each frame draws it)
  const D = Float64Array.from(w.readInterpolated(h, new Float64Array(7)));
  const kept = w.saveBody(h);
  steps(w, 40);
  const first = Float64Array.from(w.read(h, T));
  w.remove(h);
  const h2 = w.addBox(0.4, 0.3, 0.2, -30, 9, 12);
  w.restoreBody(h2, kept);
  expect(off(S, w.read(h2, T))).toBe(0);
  expect(off(D, w.readInterpolated(h2, new Float64Array(7)))).toBe(0);
  steps(w, 40);
  console.log(`made anew: 0 off as kept; 40 steps on ${off(first, w.read(h2, T)).toExponential(1)} off the first`);
  expect(off(first, T)).toBe(0);
});

test('saved asleep it is put back asleep, saved awake awake, each where it was', () => {
  const w = new PhysicsWorld(J, G);
  w.addBox(20, 0.5, 20, 0, -0.5, 0, 'static');
  const a = w.addBox(0.3, 0.3, 0.3, 0, 0.3, 0), b = w.addBox(0.3, 0.3, 0.3, 4, 0.3, 0);
  steps(w, 240);
  expect(w.isActive(a)).toBe(false);
  w.read(a, S);
  const ka = w.saveBody(a);
  w.setVelocity(b, 0, 3, 0);
  const kb = w.saveBody(b);
  w.remove(a); w.remove(b);
  const c = w.addBox(0.3, 0.3, 0.3, -8, 5, 3), d = w.addBox(0.3, 0.3, 0.3, 8, 5, 3, 'dynamic');
  w.sleep(d);
  w.restoreBody(c, ka); w.restoreBody(d, kb);
  expect(w.isActive(c)).toBe(false);
  expect(w.isActive(d)).toBe(true);
  steps(w, 10);
  expect(off(S, w.read(c, T), 7)).toBe(0);
  // (the awake one was thrown up at 3 m/s from its place, 0.3 m up: a sixth of a second on it is 0.49 m up there, not
  // falling from where its body was made)
  w.read(d, T);
  expect(Math.hypot(T[0] - 4, T[2])).toBeLessThan(1e-3);
  expect(T[1]).toBeGreaterThan(0.45);
});

test('saved before the origin moves and put back after: the same place in the world', () => {
  const w = new PhysicsWorld(J, G);
  const h = w.addBox(0.4, 0.4, 0.4, 1000, 40, -700);
  w.setVelocity(h, 1, 0, 0);
  steps(w, 1);
  w.read(h, S);
  const k = w.saveBody(h);
  w.rebase(w.ox + 512, w.oy + 30, w.oz - 256);
  const h2 = w.addBox(0.4, 0.4, 0.4, 0, 0, 0);
  w.restoreBody(h2, k);
  console.log(`kept across a move of the origin: ${off(S, w.read(h2, T), 3).toExponential(1)} m off`);
  expect(off(S, T, 3)).toBeLessThan(1e-4);
  expect(off(S, T)).toBeLessThan(1e-4);
});

test('a ball saved and made anew: every point where it was, and on exactly as the first went; at rest, where it lay', () => {
  const w = new PhysicsWorld(J, G);
  const b = w.addBall(0.3, 0, 60, 0, 0.45, 60, 0.3);
  w.pushBall(b, 3, 4, -2);
  steps(w, 20);
  const n = w.ballPoints(b) * 3, P = new Float64Array(n), Q = new Float64Array(n), D = Float64Array.from(w.readBall(b, new Float64Array(n)));
  const kept = w.saveBall(b);
  steps(w, 30);
  w.readBall(b, P);
  w.removeBall(b);
  const b2 = w.addBall(0.3, 40, 2, -10, 0.45, 60, 0.3);
  w.restoreBall(b2, kept);
  expect(off(D, w.readBall(b2, Q))).toBe(0);
  steps(w, 30);
  w.readBall(b2, Q);
  console.log(`a ball in flight, 30 steps on: ${off(P, Q).toExponential(1)} m off the first`);
  expect(off(P, Q)).toBe(0);

  // at rest on a floor: put back asleep where it lay, every point within 1e-5 m
  w.addBox(20, 0.5, 20, 0, -0.5, 0, 'static');
  const c = w.addBall(0.3, 2, 0.35, 2, 0.45, 60, 0.3);
  steps(w, 400);
  expect(w.ballAwake(c)).toBe(false);
  w.readBall(c, P);
  const k2 = w.saveBall(c);
  w.removeBall(c);
  const c2 = w.addBall(0.3, -5, 3, -5, 0.45, 60, 0.3);
  w.restoreBall(c2, k2);
  expect(w.ballAwake(c2)).toBe(false);
  steps(w, 5);
  console.log(`a ball at rest: ${off(P, w.readBall(c2, Q)).toExponential(1)} m off where it lay`);
  expect(off(P, Q)).toBeLessThan(1e-5);
});

test('a torn banner saved and made anew: the same faces torn, what hangs and what fell where they were, and on as the first went', () => {
  const w = new PhysicsWorld(J, G);
  w.addBox(20, 0.5, 20, 0, -0.5, 0, 'static');
  const c = w.addCloth(5, 9, 0.2, 0, 2.5, 0, 1, 0);
  steps(w, 60);
  // (a level stroke through the fifth row: what is under it falls)
  const cuts: number[] = [];
  for (const x of [0.1, 0.3, 0.5, 0.7]) cuts.push(x, 1.62, -1, x, 1.62, 1);
  expect(w.tearCloth(c, cuts)).toBe(true);
  steps(w, 240);
  const P = new Float64Array(45 * 3), Q = new Float64Array(45 * 3), first = new Float64Array(45 * 3);
  w.readCloth(c, P);
  const faces = [...w.clothFaces(c)];
  // (the faces the stroke crossed and those about them are gone; what fell keeps its own)
  expect(faces.length).toBeLessThan(64 * 3);
  const kept = w.saveCloth(c);
  steps(w, 30);
  w.readCloth(c, first);
  w.removeCloth(c);
  const c2 = w.addCloth(5, 9, 0.2, 0, 2.5, 0, 1, 0);
  w.restoreCloth(c2, kept);
  expect([...w.clothFaces(c2)]).toEqual(faces);
  // (drawn as it was when kept: between its last two steps)
  expect(off(P, w.readCloth(c2, Q))).toBe(0);
  console.log(`a torn banner made anew: ${faces.length / 3} faces of 64 left (hanging and fallen), drawn as it was`);
  steps(w, 30);
  console.log(`30 steps on: ${off(first, w.readCloth(c2, Q)).toExponential(1)} m off the first`);
  expect(off(first, Q)).toBeLessThan(1e-5);
});

test("a swinging arm's hinge saved with it and made anew in its place: on exactly as the first went", () => {
  const w = new PhysicsWorld(J, G);
  // (the arm hung 0.2 m off the axle: nothing touches, so nothing but the joint and the body is in play)
  const frame = w.addBox(0.05, 0.05, 0.05, 0, 10, 0, 'static');
  const arm = w.addBox(1, 0.1, 0.1, 1.2, 10, 0);
  const j = w.joinHingeAt(frame, arm, 0, 10, 0, 0, 0, 1, -Math.PI, Math.PI, 0);
  steps(w, 30);
  const ka = w.saveBody(arm), kj = w.saveJoint(j);
  steps(w, 60);
  w.read(arm, S);
  w.remove(arm);
  // (made as the first was, where it was made, the hinge with it: a joint's frames are where its bodies are as it is
  // made; joined after the arm was put back mid-swing it went 9.5 mm off; then each put as it was)
  const arm2 = w.addBox(1, 0.1, 0.1, 1.2, 10, 0);
  const j2 = w.joinHingeAt(frame, arm2, 0, 10, 0, 0, 0, 1, -Math.PI, Math.PI, 0);
  w.restoreBody(arm2, ka);
  w.restoreJoint(j2, kj);
  steps(w, 60);
  console.log(`a swinging arm made anew, 60 steps on: ${off(S, w.read(arm2, T)).toExponential(1)} off the first`);
  expect(off(S, T)).toBe(0);
});
