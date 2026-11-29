/**
 * Wheels (docs/PHYSICS.md, "Wagons"): the engine's wheeled vehicle without an engine. A body set on wheels: sprung,
 * gripping the ground as tyres do (rolling on, not sliding sideways), braked, its front wheels steered. Nothing drives
 * it: it rolls when pushed or pulled.
 */
import { beforeAll, expect, test } from 'bun:test';
import { PHYS, PhysicsWorld, loadJolt, type JoltModule } from '../src/lib/physics/world';

const DT = PHYS.dt;
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

/** Four wheels 0.4 m round under a 1.2 × 0.2 × 2 m bed, sprung from its underside; the front pair (+z) steers up to 0.6 rad. */
const WHEELS = [-1, 1].flatMap((fz) => [-1, 1].map((fx) => ({ at: [0.7 * fx, -0.1, 0.8 * fz] as const, r: 0.4, width: 0.1, steer: fz > 0 ? 0.6 : 0 })));
/** A world with a static floor through the origin turned by q (about x: `tilt` rad, downhill toward +z), and a wagon on it, its bed's middle `up` m along the floor's up. */
const wagon = (tilt = 0, ox = 0, oy = 0, oz = 0) => {
  const w = new PhysicsWorld(J, 9.81, ox, oy, oz), s = Math.sin(tilt / 2), c = Math.cos(tilt / 2), ny = Math.cos(tilt), nz = Math.sin(tilt);
  w.addBox(12, 0.5, 12, ox, oy - 0.5 * ny, oz - 0.5 * nz, 'static', s, 0, 0, c);
  const h = w.addBox(0.6, 0.1, 1, ox, oy + 0.7 * ny, oz + 0.7 * nz, 'dynamic', s, 0, 0, c);
  w.addWheels(h, WHEELS);
  return { w, h, B: new Float64Array(13), W: new Float64Array(7) };
};
const run = (w: PhysicsWorld, n: number, each?: () => void) => { for (let i = 0; i < n; i++) { if (each) each(); w.advance(DT); } };

test('set on flat ground it stands on its four wheels, its springs taking its weight', () => {
  const { w, h, B, W } = wagon();
  run(w, 120);
  w.read(h, B);
  const heights = [0, 1, 2, 3].map((i) => w.wheel(h, i, W)[1]);
  console.log(`at rest: the bed's middle ${B[1].toFixed(3)} m up, its wheels' middles ${heights.map((y) => y.toFixed(3)).join(', ')} m`);
  for (const y of heights) expect(Math.abs(y - 0.4)).toBeLessThan(0.02);
  // (on its springs, not on their stops: 0.4 + 0.1 + between 0.05 and 0.2 m of travel)
  expect(B[1]).toBeGreaterThan(0.56);
  expect(B[1]).toBeLessThan(0.69);
  expect(Math.hypot(B[7], B[8], B[9])).toBeLessThan(0.01);
  expect(Math.abs(B[3]) + Math.abs(B[5])).toBeLessThan(0.01);
  w.dispose();
});

test('pushed it rolls on; braked it stops', () => {
  const go = (brake: number) => {
    const { w, h, B } = wagon();
    run(w, 60);
    w.setVelocity(h, 0, 0, 3);
    run(w, 120, () => w.drive(h, 0, brake, 0));
    w.read(h, B);
    w.dispose();
    return { z: B[2], v: Math.hypot(B[7], B[9]) };
  };
  const free = go(0), braked = go(1);
  console.log(`pushed at 3 m/s: free ${free.z.toFixed(2)} m in 2 s (${free.v.toFixed(2)} m/s), braked ${braked.z.toFixed(2)} m (${braked.v.toFixed(3)} m/s)`);
  expect(free.z).toBeGreaterThan(5);
  expect(braked.z).toBeLessThan(1.5);
  expect(braked.v).toBeLessThan(0.05);
});

test('it grips the ground as tyres do: pushed sideways it stops at once', () => {
  const { w, h, B } = wagon();
  run(w, 60);
  w.setVelocity(h, 3, 0, 0);
  run(w, 60);
  w.read(h, B);
  console.log(`pushed sideways at 3 m/s: ${B[0].toFixed(2)} m in 1 s, then ${Math.abs(B[7]).toFixed(3)} m/s`);
  // (stopped by the tyres' grip, about 0.8 g: 0.6 m, measured; pushed forward as hard it rolls 5.4 m in 2 s)
  expect(B[0]).toBeLessThan(1);
  expect(Math.abs(B[7])).toBeLessThan(0.05);
  w.dispose();
});

test('on a slope its hand brake holds it; let off, it rolls down', () => {
  const slide = (hand: number) => {
    const { w, h, B } = wagon(0.25);
    run(w, 30, () => w.drive(h, 0, 0, 1));
    const z0 = w.read(h, B)[2];
    run(w, 120, () => w.drive(h, 0, 0, hand));
    const d = w.read(h, B)[2] - z0;
    w.dispose();
    return d;
  };
  const held = slide(1), free = slide(0);
  console.log(`on a slope of 0.25 rad for 2 s: ${held.toFixed(3)} m held by its hand brake, ${free.toFixed(2)} m let off`);
  expect(Math.abs(held)).toBeLessThan(0.05);
  expect(free).toBeGreaterThan(1);
});

test('steered (+1), its front wheels turn and it curves toward its +x as it rolls; its back wheels do not turn', () => {
  const { w, h, B, W } = wagon();
  run(w, 60);
  w.setVelocity(h, 0, 0, 3);
  run(w, 120, () => w.drive(h, 1, 0, 0));
  w.read(h, B);
  const [, , , qx, qy, qz, qw] = B, fx = 2 * (qx * qz + qw * qy), fz = 1 - 2 * (qx * qx + qy * qy);
  // (a wheel's axle is its model's y, turned onto the world)
  const axle = (i: number) => { const [, , , ax, ay, az, aw] = w.wheel(h, i, W); return [2 * (ax * ay - aw * az), 1 - 2 * (ax * ax + az * az), 2 * (ay * az + aw * ax)]; };
  const side = [1 - 2 * (qy * qy + qz * qz), 2 * (qx * qy + qw * qz), 2 * (qx * qz - qw * qy)];
  const turned = (i: number) => { const a = axle(i); return Math.acos(Math.min(1, Math.abs(a[0] * side[0] + a[1] * side[1] + a[2] * side[2]))); };
  console.log(`steered 2 s from 3 m/s: at (${B[0].toFixed(2)}, ${B[2].toFixed(2)}), heading ${(Math.atan2(fx, fz) * 180 / Math.PI).toFixed(1)}°; front axles ${(turned(2) * 180 / Math.PI).toFixed(1)}° and ${(turned(3) * 180 / Math.PI).toFixed(1)}° off the bed's, back ${(turned(0) * 180 / Math.PI).toFixed(1)}°`);
  expect(B[0]).toBeGreaterThan(0.5);
  expect(Math.atan2(fx, fz)).toBeGreaterThan(0.5);
  expect(turned(2)).toBeGreaterThan(0.5);
  expect(turned(3)).toBeGreaterThan(0.5);
  expect(turned(0)).toBeLessThan(0.02);
  expect(turned(1)).toBeLessThan(0.02);
  w.dispose();
});

test('its wheels turn as it rolls, a turn for each 2πr it goes', () => {
  const { w, h, B, W } = wagon();
  run(w, 60);
  const z0 = w.read(h, B)[2];
  w.setVelocity(h, 0, 0, 2);
  // (the angle of wheel 0's model x about its axle, the world's x: in the y–z plane, summed step by step)
  const spoke = () => { const [, , , ax, ay, az, aw] = w.wheel(h, 0, W); return Math.atan2(2 * (ax * ay + aw * az), 2 * (ax * az - aw * ay)); };
  let a = spoke(), turned = 0;
  run(w, 60, () => { const b = spoke(); turned += Math.atan2(Math.sin(b - a), Math.cos(b - a)); a = b; });
  const went = w.read(h, B)[2] - z0;
  console.log(`rolled ${went.toFixed(2)} m: wheel 0 turned ${Math.abs(turned).toFixed(2)} rad (${(went / 0.4).toFixed(2)} for its going)`);
  expect(Math.abs(Math.abs(turned) - went / 0.4) / (went / 0.4)).toBeLessThan(0.1);
  w.dispose();
});

test('with the origin moved it stands where it did', () => {
  const { w, h, B } = wagon(0, 4096, 30, -4096);
  run(w, 60);
  const a = [...w.read(h, B).slice(0, 3)];
  w.rebase(64, 0, -64);
  run(w, 60);
  w.read(h, B);
  expect(Math.hypot(B[0] - a[0], B[1] - a[1], B[2] - a[2])).toBeLessThan(0.01);
  expect(a[1] - 30).toBeGreaterThan(0.56);
  w.dispose();
});

test('removed with its body, it leaves the engine as it was', () => {
  const w = new PhysicsWorld(J, 9.81), free = () => J.JoltInterface.prototype.sGetFreeMemory();
  w.addBox(12, 0.5, 12, 0, -0.5, 0, 'static');
  const churn = (n: number) => {
    for (let i = 0; i < n; i++) {
      const h = w.addBox(0.6, 0.1, 1, 0, 0.7, 0);
      w.addWheels(h, WHEELS);
      w.advance(DT);
      w.drive(h, 0.5, 0, 1);
      w.remove(h);
    }
  };
  churn(10);
  const before = free(), n = (w as unknown as { sys: { GetNumBodies(): number } }).sys.GetNumBodies();
  churn(200);
  console.log(`heap free: ${before} → ${free()} bytes after 200 made and removed`);
  expect((w as unknown as { sys: { GetNumBodies(): number } }).sys.GetNumBodies()).toBe(n);
  expect(before - free()).toBeLessThan(4096);
  w.dispose();
});
