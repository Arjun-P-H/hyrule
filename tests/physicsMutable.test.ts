/**
 * Mutable compounds (docs/PHYSICS.md, "Trebuchets"): the engine's compound shape whose parts can be put on and taken
 * off while it is in play, its mass and centre of mass following what it holds, the body left where it was.
 */
import { beforeAll, expect, test } from 'bun:test';
import { PHYS, PhysicsWorld, loadJolt, type JoltModule } from '../src/lib/physics/world';

const DT = PHYS.dt;
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

/** Two 0.4 m boxes of water's density 1 m either side of the origin (64 kg each). */
const ENDS = [
  { box: [0.2, 0.2, 0.2] as const, at: [-1, 0, 0] as const },
  { box: [0.2, 0.2, 0.2] as const, at: [1, 0, 0] as const },
];

test('made of its parts: it weighs what they weigh, and rays meet each where it was put', () => {
  const w = new PhysicsWorld(J, 9.81), h = w.addMutable(ENDS, 0, 5, 0);
  expect(w.mass(h)).toBeCloseTo(128, 1);
  expect(w.partsOf(h)).toEqual([0, 1]);
  expect(w.rayDown(-1, 8, 0, 10)).toBeCloseTo(5.2, 3);
  expect(w.rayDown(1, 8, 0, 10)).toBeCloseTo(5.2, 3);
  expect(w.rayDown(0, 8, 0, 10)).toBeNaN();
  w.dispose();
});

test('a part taken off: lighter by its weight, gone to a ray, the rest and the body left where they were', () => {
  const w = new PhysicsWorld(J, 9.81), B = new Float64Array(13), h = w.addMutable(ENDS, 0, 5, 0, 0, 0, Math.sin(0.3), Math.cos(0.3));
  const before = w.read(h, new Float64Array(13)).slice(0, 7);
  w.dropPart(h, 1);
  expect(w.mass(h)).toBeCloseTo(64, 1);
  expect(w.partsOf(h)).toEqual([0]);
  w.read(h, B);
  expect([...B.slice(0, 7)].map((v, i) => Math.abs(v - before[i])).every((d) => d < 1e-5)).toBe(true);
  // (turned 0.6 rad about z: the ends at (±cos 0.6, ±sin 0.6))
  const c = Math.cos(0.6), s = Math.sin(0.6);
  expect(w.rayDown(-c, 8, 0, 10)).toBeCloseTo(5 - s + 0.2 / c, 1);
  expect(w.rayDown(c, 8, 0, 10)).toBeNaN();
  w.dispose();
});

test('its centre of mass follows what it holds: a beam balanced on a hinge tips once one end is taken off', () => {
  const swing = (drop: boolean) => {
    const w = new PhysicsWorld(J, 9.81), B = new Float64Array(13);
    const post = w.addBox(0.1, 0.1, 0.1, 0, 5, -1, 'static');
    const beam = w.addMutable([...ENDS, { box: [1, 0.05, 0.05] as const, at: [0, 0, 0] as const }], 0, 5, 0);
    let j = w.joinHingeAt(post, beam, 0, 5, 0, 0, 0, 1, -Math.PI, Math.PI);
    for (let i = 0; i < 30; i++) w.advance(DT);
    if (drop) {
      // (the engine's joints hold to the centre of mass: while one holds it, it keeps its parts; so off, changed, on again)
      expect(() => w.dropPart(beam, 1)).toThrow();
      expect(w.partsOf(beam)).toEqual([0, 1, 2]);
      w.unjoin(j);
      w.dropPart(beam, 1);
      j = w.joinHingeAt(post, beam, 0, 5, 0, 0, 0, 1, -Math.PI, Math.PI);
    }
    for (let i = 0; i < 60; i++) w.advance(DT);
    const a = w.angle(j);
    w.read(beam, B);
    w.dispose();
    return { a, at: Math.hypot(B[0], B[1] - 5) };
  };
  const kept = swing(false), dropped = swing(true);
  console.log(`after 1 s: ${kept.a.toFixed(3)} rad with both ends, ${dropped.a.toFixed(3)} rad with one taken off`);
  expect(Math.abs(kept.a)).toBeLessThan(0.01);
  // (the end left, at −x, goes down: turning the right-hand way about +z)
  expect(dropped.a).toBeGreaterThan(1);
  expect(dropped.at).toBeLessThan(0.02);
});

test('a part put on: heavier by its weight, met by a ray where it was put, taken off again by its own number', () => {
  const w = new PhysicsWorld(J, 9.81), h = w.addMutable(ENDS, 0, 5, 0);
  w.dropPart(h, 0);
  const id = w.addPart(h, { ball: 0.25, at: [0, 0, 1.5], density: 4000 });
  expect(id).toBe(2);
  expect(w.partsOf(h)).toEqual([1, 2]);
  expect(w.mass(h)).toBeCloseTo(64 + 4000 * 4 / 3 * Math.PI * 0.25 ** 3, 0);
  expect(w.rayDown(0, 8, 1.5, 10)).toBeCloseTo(5.25, 2);
  w.dropPart(h, 2);
  expect(w.mass(h)).toBeCloseTo(64, 1);
  expect(w.rayDown(0, 8, 1.5, 10)).toBeNaN();
  expect(w.rayDown(1, 8, 0, 10)).toBeCloseTo(5.2, 3);
  w.dispose();
});

test('a moving body that loses a part goes on at the speed it had', () => {
  const w = new PhysicsWorld(J, 9.81), B = new Float64Array(13), h = w.addMutable(ENDS, 0, 50, 0);
  w.setVelocity(h, 3, 0, -2);
  for (let i = 0; i < 10; i++) w.advance(DT);
  const v = w.read(h, new Float64Array(13)).slice(7, 13);
  w.dropPart(h, 0);
  w.read(h, B);
  expect([...B.slice(7, 13)].map((x, i) => Math.abs(x - v[i])).every((d) => d < 1e-5)).toBe(true);
  w.dispose();
});

test('its last part cannot be taken off, nor one it does not have', () => {
  const w = new PhysicsWorld(J, 9.81), h = w.addMutable(ENDS, 0, 5, 0);
  w.dropPart(h, 0);
  expect(() => w.dropPart(h, 1)).toThrow();
  expect(() => w.dropPart(h, 7)).toThrow();
  expect(w.partsOf(h)).toEqual([1]);
  w.dispose();
});

test('made, changed and removed, it leaves the engine as it was', () => {
  const w = new PhysicsWorld(J, 9.81);
  const free = () => J.JoltInterface.prototype.sGetFreeMemory();
  const churn = (n: number) => {
    for (let i = 0; i < n; i++) {
      const h = w.addMutable(ENDS, 0, 5, 0);
      w.dropPart(h, 0);
      w.addPart(h, { ball: 0.2, at: [0, 1, 0] });
      w.remove(h);
    }
  };
  churn(10);
  const before = free(), n = (w as unknown as { sys: { GetNumBodies(): number } }).sys.GetNumBodies();
  churn(200);
  console.log(`heap free: ${before} → ${free()} bytes after 200 made, changed and freed`);
  expect((w as unknown as { sys: { GetNumBodies(): number } }).sys.GetNumBodies()).toBe(n);
  expect(before - free()).toBeLessThan(4096);
  w.dispose();
});
