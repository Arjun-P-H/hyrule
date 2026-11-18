/**
 * Motors on hinges (docs/PHYSICS.md, "Motors"): the engine turns a hinge at a speed, or to an angle, with at most a
 * torque; turned off, the hinge's friction stops it.
 */
import { beforeAll, expect, test } from 'bun:test';
import { PHYS, PhysicsWorld, loadJolt, type JoltModule } from '../src/lib/physics/world';

const DT = PHYS.dt;
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

/** A wheel (a cylinder 0.6 m across, upright) on a hinge about its own y to a post 2 m off (not touching it), `friction` N·m. */
function rig(friction: number) {
  const w = new PhysicsWorld(J, 9.81), B = new Float64Array(13);
  const post = w.addBox(0.1, 0.1, 0.1, 2, 5, 0, 'static');
  const wheel = w.addCylinder(0.1, 0.3, 0, 5, 0, 'dynamic', 0, 0, 0, 1, 0);
  const j = w.joinHinge(post, wheel, friction);
  return { w, j, spin: () => w.read(wheel, B)[11], run: (n: number) => { for (let i = 0; i < n; i++) w.advance(DT); } };
}

test('a hinge motor spins the wheel up to its speed and holds it there; off, the friction stops it', () => {
  const { w, j, spin, run } = rig(2);
  w.motor(j, 6, 20);
  run(60);
  const spun = spin();
  run(60);
  console.log(`motor: ${spun.toFixed(2)} rad/s after 1 s, ${spin().toFixed(2)} after 2`);
  expect(Math.abs(spun - 6)).toBeLessThan(0.3);
  expect(Math.abs(spin() - 6)).toBeLessThan(0.3);
  // (the other way: 9 rad/s of change at 8 rad/s² for a wheel of 2.5 kg·m²)
  w.motor(j, -3, 20);
  run(90);
  expect(Math.abs(spin() + 3)).toBeLessThan(0.3);
  w.motor(j, 0, 0);
  run(240);
  console.log(`motor off: ${spin().toFixed(3)} rad/s 4 s later`);
  expect(Math.abs(spin())).toBeLessThan(0.05);
  w.dispose();
});

test('a weak motor speeds the wheel up slowly; the motor torque, not the target, sets how fast', () => {
  const at = (torque: number) => { const { w, j, spin, run } = rig(0); w.motor(j, 50, torque); run(30); const s = spin(); w.dispose(); return s; };
  const weak = at(0.5), strong = at(5);
  console.log(`half a second at 0.5 N·m: ${weak.toFixed(2)} rad/s; at 5 N·m: ${strong.toFixed(2)}`);
  expect(weak).toBeGreaterThan(0);
  // (at its most torque all the way: ten times the torque, ten times the speed)
  expect(strong / weak).toBeGreaterThan(9);
  expect(strong / weak).toBeLessThan(11);
});

test('a hinge motor turns it to an angle and holds it there (a gate swinging open)', () => {
  const { w, j, spin, run } = rig(0);
  expect(Math.abs(w.angle(j))).toBeLessThan(1e-3);
  w.motorTo(j, Math.PI / 2, 50);
  run(180);
  console.log(`to 90°: at ${(w.angle(j) * 180 / Math.PI).toFixed(1)}°, ${spin().toFixed(3)} rad/s`);
  expect(Math.abs(w.angle(j) - Math.PI / 2)).toBeLessThan(0.03);
  expect(Math.abs(spin())).toBeLessThan(0.05);
  w.motorTo(j, 0, 50);
  run(180);
  expect(Math.abs(w.angle(j))).toBeLessThan(0.03);
  w.dispose();
});

test('a motor on a joint that is gone does nothing', () => {
  const { w, j } = rig(0);
  w.unjoin(j);
  expect(() => { w.motor(j, 3, 10); w.motorTo(j, 1, 10); }).not.toThrow();
  expect(w.angle(j)).toBeNaN();
  w.dispose();
});
