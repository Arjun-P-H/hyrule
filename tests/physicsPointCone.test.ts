/**
 * Point and cone joints (docs/PHYSICS.md, "Camp pots"): the engine's ball-and-socket joints. A point joint holds a
 * point of one body to a point of another and leaves it free to turn every way; a cone joint does too, but keeps an
 * axis of the second within a cone about the first's, leaving it free to twist about that axis.
 */
import { beforeAll, expect, test } from 'bun:test';
import { PHYS, PhysicsWorld, loadJolt, type JoltModule } from '../src/lib/physics/world';

const DT = PHYS.dt, G = 9.81;
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

/** A static anchor at (0, 10, 0) and, hung from it, a thin rod of length 1 (its top at the anchor) or a small ball 1 m under it. */
const hang = (what: 'rod' | 'ball', g = G) => {
  const w = new PhysicsWorld(J, g, 0, 0, 0), B = new Float64Array(13);
  const top = w.addBox(0.05, 0.05, 0.05, 0, 10.1, 0, 'static');
  const b = what === 'rod' ? w.addBox(0.03, 0.5, 0.03, 0, 9.5, 0) : w.addMutable([{ ball: 0.05, at: [0, 0, 0] }], 0, 9, 0);
  // (no drag on it: a pendulum's swing and a spin keep what they have)
  (w as unknown as { bodies: { GetMotionProperties(): { SetAngularDamping(d: number): void; SetLinearDamping(d: number): void } }[] }).bodies[b].GetMotionProperties().SetAngularDamping(0);
  (w as unknown as { bodies: { GetMotionProperties(): { SetAngularDamping(d: number): void; SetLinearDamping(d: number): void } }[] }).bodies[b].GetMotionProperties().SetLinearDamping(0);
  return { w, top, b, B };
};
/** The angle (rad) of body b's local up from the world's down-pointing hang, i.e. how far a hung rod swings off plumb. */
const tilt = (w: PhysicsWorld, b: number, B: Float64Array) => {
  w.read(b, B);
  const [, , , qx, qy, qz, qw] = B, uy = 1 - 2 * (qx * qx + qz * qz);
  return Math.acos(Math.max(-1, Math.min(1, uy)));
};

test('a point joint: a ball hung 1 m under it swings at its period, 2π√(L/g)', () => {
  const { w, top, b, B } = hang('ball');
  w.joinPoint(top, b, 0, 10, 0);
  // (let go 0.1 rad off plumb: time its crossings of plumb)
  w.teleport(b, Math.sin(0.1), 10 - Math.cos(0.1), 0, 0, 0, 0, 1);
  const cross: number[] = [];
  let last = Math.sin(0.1);
  for (let i = 1; i <= 360; i++) { w.advance(DT); w.read(b, B); if (last > 0 && B[0] <= 0) cross.push(i * DT); last = B[0]; }
  const period = (cross.at(-1)! - cross[0]) / (cross.length - 1), want = 2 * Math.PI * Math.sqrt((1 + 0.4 * 0.05 ** 2) / G);
  console.log(`period ${period.toFixed(4)} s over ${cross.length - 1} swings (2π√(L/g) ${want.toFixed(4)})`);
  expect(cross.length).toBeGreaterThanOrEqual(3);
  expect(Math.abs(period - want) / want).toBeLessThan(0.03);
  w.dispose();
});

test('a point joint holds its weight: hung still, its force is the body’s weight', () => {
  const { w, top, b } = hang('rod');
  const j = w.joinPoint(top, b, 0, 10, 0);
  for (let i = 0; i < 120; i++) w.advance(DT);
  console.log(`hung still: ${w.force(j).toFixed(2)} N for a body of ${(w.mass(b) * G).toFixed(2)} N`);
  expect(w.force(j)).toBeCloseTo(w.mass(b) * G, 0);
  w.dispose();
});

test('a point joint leaves it free every way: knocked hard, a rod swings up past level', () => {
  const { w, top, b, B } = hang('rod');
  w.joinPoint(top, b, 0, 10, 0);
  // (turning about its top: 8 rad/s, its middle 0.5 m down at 4 m/s)
  w.setVelocity(b, 4, 0, 0, 0, 0, 8);
  let most = 0;
  for (let i = 0; i < 90; i++) { w.advance(DT); most = Math.max(most, tilt(w, b, B)); }
  console.log(`point: swung up to ${(most * 180 / Math.PI).toFixed(1)}° off plumb`);
  expect(most).toBeGreaterThan(Math.PI / 2);
  w.dispose();
});

test('a cone joint keeps it within its cone: the same knock swings the rod to its half angle (a step over at most), not past level', () => {
  const { w, top, b, B } = hang('rod');
  const half = 30 * Math.PI / 180;
  w.joinCone(top, b, 0, 10, 0, 0, -1, 0, half);
  // (turning about its top: 8 rad/s, its middle 0.5 m down at 4 m/s)
  w.setVelocity(b, 4, 0, 0, 0, 0, 8);
  let most = 0, out = 0;
  for (let i = 0; i < 90; i++) { w.advance(DT); const t = tilt(w, b, B); most = Math.max(most, t); if (t > half + Math.PI / 180) out++; }
  console.log(`cone of 30°: swung up to ${(most * 180 / Math.PI).toFixed(1)}° off plumb, ${out} step(s) more than 1° past it`);
  expect(most).toBeGreaterThan(half * 0.8);
  // (the engine meets its limit once it is past it: at most a step's turn over, 8 rad/s for 1/60 s, stopped there and
  // eased back in over some steps; more position steps on the joint barely hasten it, measured)
  expect(most).toBeLessThan(half + 8 * DT);
  expect(out).toBeLessThanOrEqual(10);
  w.read(b, B);
  // (and still held at its top: the rod's top within a centimetre of the anchor)
  const [x, y, z, qx, qy, qz, qw] = B, tx = x + 0.5 * 2 * (qx * qy - qw * qz), ty = y + 0.5 * (1 - 2 * (qx * qx + qz * qz)), tz = z + 0.5 * 2 * (qy * qz + qw * qx);
  expect(Math.hypot(tx, ty - 10, tz)).toBeLessThan(0.01);
  w.dispose();
});

test('a cone joint leaves it free to twist: spun about its own axis it keeps turning', () => {
  const { w, top, b, B } = hang('rod');
  w.joinCone(top, b, 0, 10, 0, 0, -1, 0, 0.5);
  w.setVelocity(b, 0, 0, 0, 0, 3, 0);
  for (let i = 0; i < 60; i++) w.advance(DT);
  w.read(b, B);
  console.log(`spun at 3 rad/s about its axis: ${B[11].toFixed(3)} rad/s after 1 s`);
  expect(B[11]).toBeGreaterThan(2.9);
  w.dispose();
});

test('a joint is a joint: unjoined, the body falls', () => {
  const { w, top, b, B } = hang('rod');
  const p = w.joinPoint(top, b, 0, 10, 0), c = w.joinCone(top, b, 0, 10, 0, 0, -1, 0, 0.5);
  expect(w.joined(p) && w.joined(c)).toBe(true);
  w.unjoin(p); w.unjoin(c);
  for (let i = 0; i < 60; i++) w.advance(DT);
  expect(w.read(b, B)[1]).toBeLessThan(6);
  w.dispose();
});

test('the origin moved under it, it hangs where it did in the world', () => {
  const { w, top, b, B } = hang('rod');
  w.joinCone(top, b, 0, 10, 0, 0, -1, 0, 0.5);
  for (let i = 0; i < 30; i++) w.advance(DT);
  const a = [...w.read(b, B).slice(0, 3)];
  w.rebase(64, 0, -64);
  for (let i = 0; i < 30; i++) w.advance(DT);
  w.read(b, B);
  expect(Math.hypot(B[0] - a[0], B[1] - a[1], B[2] - a[2])).toBeLessThan(0.01);
  w.dispose();
});

test('slowed (setDamping), a hung ball swings down to rest; left as made it swings on', () => {
  const swing = (damp: boolean) => {
    const { w, top, b, B } = hang('ball');
    w.joinPoint(top, b, 0, 10, 0);
    if (damp) w.setDamping(b, 1, 1);
    w.teleport(b, Math.sin(0.3), 10 - Math.cos(0.3), 0, 0, 0, 0, 1);
    // (its widest swing over the 8th second)
    let most = 0;
    for (let i = 0; i < 480; i++) { w.advance(DT); w.read(b, B); if (i >= 420) most = Math.max(most, Math.atan2(Math.abs(B[0]), 10 - B[1])); }
    w.dispose();
    return most;
  };
  const slowed = swing(true), free = swing(false);
  console.log(`8 s after letting go 0.3 rad off plumb, swinging ${slowed.toFixed(4)} rad slowed by 1/s, ${free.toFixed(3)} rad as made`);
  expect(free).toBeGreaterThan(0.29);
  expect(slowed).toBeLessThan(free / 4);
});
