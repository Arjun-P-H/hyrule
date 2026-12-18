/**
 * A slime's body (docs/PHYSICS.md, "Slimes"): the engine's soft body held to its volume (PhysicsWorld.addSlime), a soft
 * skin round a point at its middle, each face's tetrahedron with that point kept to its rest volume: pressed flat it
 * bulges to the sides, and stands again once let go.
 */
import { beforeAll, expect, test } from 'bun:test';
import { PHYS, PhysicsWorld, loadJolt, type JoltModule } from '../src/lib/physics/world';

const DT = PHYS.dt, G = 22, R = 0.35, M = 12;
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

/** Soft body b's skin: how tall and wide (x), its lowest point, the volume its faces close (m³), its points' widest reach from their middle. */
const shape = (w: PhysicsWorld, b: number) => {
  const p = w.readBall(b, new Float64Array(w.ballPoints(b) * 3)), f = w.ballFaces(b), n = p.length / 3;
  let y0 = Infinity, y1 = -Infinity, x0 = Infinity, x1 = -Infinity, v = 0, mx = 0, my = 0, mz = 0, reach = 0;
  for (let i = 0; i < p.length; i += 3) { mx += p[i] / n; my += p[i + 1] / n; mz += p[i + 2] / n; }
  for (let i = 0; i < p.length; i += 3) reach = Math.max(reach, Math.hypot(p[i] - mx, p[i + 1] - my, p[i + 2] - mz));
  for (let t = 0; t < f.length; t += 3) {
    const a = 3 * f[t], c = 3 * f[t + 1], d = 3 * f[t + 2];
    for (const i of [a, c, d]) { y0 = Math.min(y0, p[i + 1]); y1 = Math.max(y1, p[i + 1]); x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]); }
    // (each face's signed tetrahedron with the origin: their sum is the volume a closed, outward-wound skin holds)
    v += (p[a] * (p[c + 1] * p[d + 2] - p[c + 2] * p[d + 1]) - p[a + 1] * (p[c] * p[d + 2] - p[c + 2] * p[d]) + p[a + 2] * (p[c] * p[d + 1] - p[c + 1] * p[d])) / 6;
  }
  return { tall: y1 - y0, wide: x1 - x0, low: y0, vol: v, reach };
};
const floor = (w: PhysicsWorld) => w.addBox(20, 0.5, 20, 0, -0.5, 0, 'static');

/** A slime let settle 2 s, pressed by a kinematic plate to 60% of its height over 1 s and held 1 s, then lifted off. */
function press(give: number) {
  const w = new PhysicsWorld(J, G);
  floor(w);
  const s = w.addSlime(R, 0, R + 0.05, 0, M, give), v0 = shape(w, s).vol;
  for (let i = 0; i < 120; i++) w.advance(DT);
  const free = shape(w, s), plate = w.addBox(0.6, 0.05, 0.6, 0, free.tall + 0.06, 0, 'actor');
  for (let i = 0; i < 120; i++) { w.moveKinematic(plate, 0, Math.max(0.6, 1 - 0.4 * (i + 1) / 60) * free.tall + 0.05, 0); w.advance(DT); }
  const under = shape(w, s);
  // (lifted off, 0.4 m in 0.5 s: a kinematic body taken out wakes nothing it held asleep)
  for (let i = 0; i < 30; i++) { w.moveKinematic(plate, 0, 0.6 * free.tall + 0.05 + 0.4 * (i + 1) / 30, 0); w.advance(DT); }
  w.remove(plate);
  for (let i = 0; i < 120; i++) w.advance(DT);
  const after = shape(w, s);
  w.dispose();
  return { free, under, after, v0 };
}

test('pressed flat it bulges to the sides and keeps its volume, where with its volume let go it does not; let go, it stands again', () => {
  const held = press(0), loose = press(1e3);
  const at = (p: typeof held) => `free ${p.free.tall.toFixed(3)} m tall, ${p.free.wide.toFixed(3)} wide; pressed ${p.under.tall.toFixed(3)} tall, ${p.under.wide.toFixed(3)} wide, ${(p.under.vol / p.v0).toFixed(3)} of its volume; let go ${p.after.tall.toFixed(3)} tall`;
  console.log(`held to its volume: ${at(held)}\nits volume let go: ${at(loose)}`);
  expect(held.free.vol / held.v0).toBeGreaterThan(0.97);
  expect(held.under.tall).toBeLessThan(0.65 * held.free.tall);
  expect(held.under.wide).toBeGreaterThan(1.1 * held.free.wide);
  expect(held.under.vol / held.v0).toBeGreaterThan(0.93);
  expect(loose.under.vol / loose.v0).toBeLessThan(held.under.vol / held.v0 - 0.1);
  expect(held.after.tall).toBeGreaterThan(0.95 * held.free.tall);
});

test("the hero's capsule walked through it and landed on it: shoved and squashed, never torn", () => {
  const w = new PhysicsWorld(J, G);
  floor(w);
  const s = w.addSlime(R, 0, R + 0.05, 0, M, 0), v0 = shape(w, s).vol;
  for (let i = 0; i < 120; i++) w.advance(DT);
  const a = w.addActor(0.6, 0.35, -2, 0.95, 0);
  let worst = 0, least = Infinity;
  const look = () => { const q = shape(w, s); worst = Math.max(worst, Number.isFinite(q.reach) ? q.reach : Infinity); least = Math.min(least, q.vol / v0); };
  // (through its middle at 3 m/s, back at 6, then 0.2 and 0.4 m off its middle)
  for (const [v, off] of [[3, 0], [-6, 0], [3, 0.2], [3, 0.4]]) {
    const x0 = v > 0 ? -2 : 2;
    for (let i = 0; i < Math.ceil(240 / Math.abs(v)); i++) { w.moveKinematic(a, x0 + v * (i + 1) * DT, 0.95, off); w.advance(DT); look(); }
  }
  w.remove(a);
  for (let i = 0; i < 60; i++) { w.advance(DT); look(); }
  // (landed on from 2.6 m, at 4 m/s, to its feet 0.25 m over the ground, held there 0.5 s)
  const m = w.readBall(s, new Float64Array(w.ballPoints(s) * 3)), cx = m[m.length - 3], cz = m[m.length - 1];
  const f = w.addActor(0.6, 0.35, cx, 2.6, cz);
  for (let i = 0; i < 90; i++) { w.moveKinematic(f, cx, Math.max(1.2, 2.6 - 4 * (i + 1) * DT), cz); w.advance(DT); look(); }
  w.remove(f);
  for (let i = 0; i < 120; i++) { w.advance(DT); look(); }
  const end = shape(w, s);
  console.log(`walked through and landed on: its points at most ${worst.toFixed(3)} m from their middle (${R} round), its volume at least ${least.toFixed(3)} of its own; 2 s on ${end.tall.toFixed(3)} m tall, ${(end.vol / v0).toFixed(3)} of its volume`);
  expect(worst).toBeLessThan(2 * R);
  expect(end.vol / v0).toBeGreaterThan(0.95);
  expect(end.low).toBeGreaterThan(-0.05);
  w.dispose();
});
