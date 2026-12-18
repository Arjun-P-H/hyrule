/**
 * Soft bodies telling what they touch (docs/PHYSICS.md, "What soft bodies touch"): the engine's soft-body contact
 * listener reports each ball's meeting with a body (which, where, how fast they closed) and each banner's touch on the
 * bodies the session marks hot (what burns).
 */
import { beforeAll, expect, test } from 'bun:test';
import { PHYS, PhysicsWorld, loadJolt, type JoltModule } from '../src/lib/physics/world';

const DT = PHYS.dt, G = 22;
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

/** The frame's ball hits, 6 numbers each, as arrays. */
const hitsOf = (w: PhysicsWorld) => Array.from({ length: w.ballHits.length / 6 }, (_, k) => w.ballHits.slice(6 * k, 6 * k + 6));

test('a ball tells what it meets as it lands, once, and how fast they closed', () => {
  const w = new PhysicsWorld(J, G), fl = w.addBox(20, 0.5, 20, 0, -0.5, 0, 'static'), b = w.addBall(0.3, 0.5, 1.2, -0.5, 0.45, 60);
  const hits: number[][] = [];
  for (let i = 0; i < 240; i++) { w.advance(DT); hits.push(...hitsOf(w)); }
  // (it falls till its lowest points, 0.3 m under its middle, are a point's radius (2 cm) over the floor, its skin's
  // damping (1/s, world.ts BALL) slowing it as the engine steps it)
  let v = 0;
  for (let x = 0; x < 1.2 - 0.3 - 0.02; x += v * DT) v = (v + G * DT) * (1 - DT);
  console.log(`a ball dropped from 0.9 m: told ${hits.map((h) => h[5].toFixed(2)).join(', ')} m/s (fell at ${v.toFixed(2)})`);
  expect(hits.length).toBeGreaterThan(0);
  const [hb, hh, x, y, z, sp] = hits[0];
  expect([hb, hh]).toEqual([b, fl]);
  expect(Math.hypot(x - 0.5, z + 0.5)).toBeLessThan(0.15);
  expect(Math.abs(y)).toBeLessThan(0.06);
  expect(sp).toBeGreaterThan(0.93 * v);
  expect(sp).toBeLessThan(1.07 * v);
  // (resting on it after: told again only as it bounces, each softer)
  expect(hits.length).toBeLessThan(6);
  for (let i = 1; i < hits.length; i++) expect(hits[i][5]).toBeLessThan(hits[i - 1][5]);
  w.dispose();
});

test('a ball an actor walks into tells the actor, about as fast as it came', () => {
  const w = new PhysicsWorld(J, G);
  w.addBox(20, 0.5, 20, 0, -0.5, 0, 'static');
  const b = w.addBall(0.3, 0, 0.32, 0, 0.45, 60), a = w.addActor(0.55, 0.35, -2, 0.9, 0);
  for (let i = 0; i < 240; i++) w.advance(DT);
  const hits: number[][] = [];
  let x = -2;
  for (let i = 0; i < 60; i++) { w.advance(DT, () => { x += 4 * DT; w.moveKinematic(a, x, 0.9, 0); }); hits.push(...hitsOf(w)); }
  const kicks = hits.filter((h) => h[1] === a);
  console.log(`walked into at 4 m/s: told ${kicks.map((h) => h[5].toFixed(2)).join(', ')} m/s`);
  expect(kicks.length).toBeGreaterThan(0);
  expect(kicks[0][0]).toBe(b);
  expect(kicks[0][5]).toBeGreaterThan(3);
  expect(kicks[0][5]).toBeLessThan(5);
  for (const k of kicks.slice(1)) expect(k[5]).toBeLessThan(kicks[0][5]);
  w.dispose();
});

test('a banner tells which hot bodies its points touch, once a step each, and no others', () => {
  const w = new PhysicsWorld(J, G);
  // (a banner's top row from (0, 2, 0) along +x: it hangs in the x–y plane down to y 0.4)
  const c = w.addCloth(5, 9, 0.2, 0, 2, 0, 1, 0), hot = w.addActor(0.3, 0.15, 0.2, 1, -1), cold = w.addActor(0.3, 0.15, 0.6, 1, -1);
  w.hot.add(hot);
  const told: number[][] = [];
  let z = -1, steps = 0;
  for (let i = 0; i < 60; i++) {
    steps += w.advance(DT, () => { z += 2 * DT; w.moveKinematic(hot, 0.2, 1, z); w.moveKinematic(cold, 0.6, 1, z); });
    for (let k = 0; k < w.clothTouches.length; k += 3) told.push(w.clothTouches.slice(k, k + 3));
  }
  console.log(`two bodies walked through a banner: ${told.length} touches told in ${steps} steps, points ${[...new Set(told.map((t) => t[1]))].join(', ')}`);
  expect(told.length).toBeGreaterThan(0);
  expect(told.length).toBeLessThanOrEqual(steps);
  for (const [tc, p, h] of told) {
    expect(tc).toBe(c);
    expect(h).toBe(hot);
    // (a point of the column it went through, 0.2 m along the row, or the next)
    expect(Math.abs((p % 5) - 1)).toBeLessThanOrEqual(1);
  }
  expect(told.some((t) => t[2] === cold)).toBe(false);
  w.dispose();
});
