/**
 * Cloth (docs/PHYSICS.md, "Banners"): a soft body hung by its top row, leaned and stirred by the wind, torn by a
 * blade or an arrow, the part torn off falling to the land; walkers push it aside, a crate holds it back, rays go
 * through it.
 */
import { beforeAll, describe, expect, test } from 'bun:test';
import { PLAYER } from '../src/lib/constants';
import { PHYS, PhysicsWorld, loadJolt, type JoltModule } from '../src/lib/physics/world';

const DT = PHYS.dt, G = PLAYER.gravity;
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });
const run = (w: PhysicsWorld, n: number, each?: () => void) => { for (let i = 0; i < n; i++) w.advance(DT, each); };
/** A banner 5 points across, 10 down, 0.25 m apart: 1 m by 2.25 m. */
const NX = 5, NY = 10, S = 0.25, DROP = (NY - 1) * S;
const pts = (w: PhysicsWorld, c: number) => w.readCloth(c, new Float64Array(NX * NY * 3));
const at = (p: Float64Array, col: number, row: number) => [p[3 * (row * NX + col)], p[3 * (row * NX + col) + 1], p[3 * (row * NX + col) + 2]];
const flat = (w: PhysicsWorld) => w.setWindow(-16, -16, 64, 0.5, new Float32Array(64 * 64));
/** Cuts across a banner's whole width between rows `row` and `row + 1`: along +z through the middle of each cell's
 *  upper triangle, where it is now (well inside it: readCloth is a step behind the engine at alpha 0). */
function cutAcross(w: PhysicsWorld, c: number, row: number): void {
  const p = pts(w, c);
  for (let col = 0; col < NX - 1; col++) {
    const a = at(p, col, row), b = at(p, col + 1, row), d = at(p, col, row + 1);
    const x = (a[0] + b[0] + d[0]) / 3, y = (a[1] + b[1] + d[1]) / 3, z = (a[2] + b[2] + d[2]) / 3;
    w.tearCloth(c, [x, y, z - 1, x, y, z + 1]);
  }
}

describe('a banner', () => {
  test('hangs from its top row, straight down in still air', () => {
    const w = new PhysicsWorld(J, G), c = w.addCloth(NX, NY, S, 10, 5, -3, 1, 0);
    run(w, 180);
    const p = pts(w, c);
    for (let k = 0; k < NX; k++) {
      const q = at(p, k, 0);
      expect(q[0]).toBeCloseTo(10 + k * S, 4); expect(q[1]).toBeCloseTo(5, 4); expect(q[2]).toBeCloseTo(-3, 4);
    }
    const bottom = at(p, 2, NY - 1);
    expect(bottom[1]).toBeCloseTo(5 - DROP, 1);
    expect(Math.abs(bottom[2] + 3)).toBeLessThan(0.02);
    w.dispose();
  });

  test('runs along the way it is given', () => {
    const w = new PhysicsWorld(J, G), c = w.addCloth(NX, NY, S, 0, 5, 0, 0.6, 0.8);
    const q = at(pts(w, c), NX - 1, 0);
    expect(q[0]).toBeCloseTo(0.6 * (NX - 1) * S, 4); expect(q[2]).toBeCloseTo(0.8 * (NX - 1) * S, 4);
    w.dispose();
  });

  test('leans downwind in a wind across it, and is not stirred by a wind along it', () => {
    const w = new PhysicsWorld(J, G), across = w.addCloth(NX, NY, S, 0, 5, 0, 1, 0), along = w.addCloth(NX, NY, S, 0, 5, 10, 1, 0);
    run(w, 240, () => { w.clothWind(across, 0, 0, 4); w.clothWind(along, 4, 0, 0); });
    const a = at(pts(w, across), 2, NY - 1), b = at(pts(w, along), 2, NY - 1);
    expect(a[2]).toBeGreaterThan(0.5);
    expect(a[1]).toBeGreaterThan(5 - DROP + 0.1);
    expect(Math.abs(b[0] - 2 * S)).toBeLessThan(0.05);
    expect(Math.abs(b[2] - 10)).toBeLessThan(0.05);
    w.dispose();
  });

  test('a cut through it tears a hole; a cut beside it tears nothing', () => {
    const w = new PhysicsWorld(J, G), c = w.addCloth(NX, NY, S, 0, 5, 0, 1, 0);
    run(w, 60);
    const n = w.clothFaces(c).length;
    expect(n).toBe((NX - 1) * (NY - 1) * 2 * 3);
    expect(w.tearCloth(c, [0.55, 3.95, -1, 0.55, 3.95, 1])).toBe(true);
    const m = w.clothFaces(c).length;
    expect(m).toBeLessThan(n);
    expect(m).toBeGreaterThan(n * 0.8);
    expect(w.tearCloth(c, [3, 4, -1, 3, 4, 1])).toBe(false);
    expect(w.clothFaces(c).length).toBe(m);
    run(w, 60);
    expect(at(pts(w, c), 2, NY - 1)[1]).toBeCloseTo(5 - DROP, 1);
    w.dispose();
  });

  test('a level slice, as a blade sweeps, tears the one row of faces it passes through: all below falls, the top hangs', () => {
    const w = new PhysicsWorld(J, G), c = w.addCloth(NX, NY, S, 0, 5, 0, 1, 0), y = 5 - 4.5 * S;
    run(w, 60);
    // (a sweep 1.5 m in front of it, facing it: away from it, or short of it, it meets nothing)
    expect(w.sliceCloth(c, 0.5, y, 1.5, 0, 1, 2, 0.64)).toBe(false);
    expect(w.sliceCloth(c, 0.5, y, 1.5, 0, -1, 1, 0.64)).toBe(false);
    expect(w.clothFaces(c).length).toBe((NX - 1) * (NY - 1) * 2 * 3);
    expect(w.sliceCloth(c, 0.5, y, 1.5, 0, -1, 2, 0.64)).toBe(true);
    expect(w.clothFaces(c).length).toBe((NX - 1) * (NY - 2) * 2 * 3);
    run(w, 30);
    const p = pts(w, c);
    for (let col = 0; col < NX; col++) {
      expect(at(p, col, NY - 1)[1]).toBeLessThan(5 - DROP - 1);
      expect(at(p, col, 4)[1]).toBeGreaterThan(5 - 4 * S - 0.1);
    }
    w.dispose();
  });

  test('cut across its width, the part below falls from where it was blown; the top still hangs', () => {
    const w = new PhysicsWorld(J, G), c = w.addCloth(NX, NY, S, 0, 5, 0, 1, 0), wind = () => w.clothWind(c, 0, 0, 4);
    run(w, 120, wind);
    const before = pts(w, c).slice();
    cutAcross(w, c, 4);
    // (two steps: readCloth shows the one before last, so this is the first step the rebuilt parts took)
    run(w, 2, wind);
    const after = pts(w, c);
    let jump = 0;
    for (let i = 0; i < before.length; i += 3) jump = Math.max(jump, Math.hypot(after[i] - before[i], after[i + 1] - before[i + 1], after[i + 2] - before[i + 2]));
    expect(jump).toBeLessThan(0.1);
    const fell = before[3 * ((NY - 1) * NX + 2) + 1];
    run(w, 30, wind);
    const p = pts(w, c);
    expect(at(p, 2, NY - 1)[1]).toBeLessThan(fell - 1);
    expect(at(p, 2, 2)[1]).toBeGreaterThan(5 - 2 * S - 0.1);
    w.dispose();
  });

  test('a piece torn off comes to rest on the land, not under it', () => {
    const w = new PhysicsWorld(J, G);
    flat(w);
    const c = w.addCloth(NX, NY, S, 0, 3, 0, 1, 0);
    run(w, 30);
    cutAcross(w, c, 2);
    run(w, 240);
    // (lying on it, rows 3 down: not under it, and not landed standing on its edge, balanced)
    const p = pts(w, c);
    for (let row = 3; row < NY; row++) for (let col = 0; col < NX; col++) {
      const y = at(p, col, row)[1];
      expect(y).toBeGreaterThan(-0.01);
      expect(y).toBeLessThan(0.3);
    }
    w.dispose();
  });

  test('a walker going through it pushes its middle aside', () => {
    const w = new PhysicsWorld(J, G), c = w.addCloth(NX, NY, S, 0, 2.4, 0, 1, 0);
    let z = -1.5;
    const a = w.addActor(0.5, 0.3, 0.5, 1, z);
    run(w, 30);
    let most = 0;
    run(w, 40, () => { z += 0.05; w.moveKinematic(a, 0.5, 1, z); });
    for (let i = 0; i < 20; i++) { run(w, 1); most = Math.max(most, at(pts(w, c), 2, 5)[2]); }
    expect(most).toBeGreaterThan(0.2);
    w.dispose();
  });

  test('a crate in its way holds it back: the wind lays it against the crate, not through it', () => {
    const w = new PhysicsWorld(J, G);
    flat(w);
    // (a crate 0.2 m deep resting on the land, wider than the banner, up to 1.5 m: its near face 0.25 m downwind)
    const FACE = 0.25, TOP = 1.5;
    w.addBox(0.7, TOP / 2, 0.1, 0.5, TOP / 2, FACE + 0.1);
    const c = w.addCloth(NX, NY, S, 0, 3, 0, 1, 0);
    let most = -Infinity;
    run(w, 240, () => {
      w.clothWind(c, 0, 0, 4);
      const p = pts(w, c);
      for (let row = 0; row < NY; row++) for (let col = 0; col < NX; col++) { const q = at(p, col, row); if (q[1] < TOP) most = Math.max(most, q[2]); }
    });
    expect(most).toBeLessThan(FACE);
    w.dispose();
  });

  test('rays go through it', () => {
    const w = new PhysicsWorld(J, G);
    flat(w);
    w.addCloth(NX, NY, S, 0, 3, 0, 1, 0);
    run(w, 30);
    expect(w.rayTo(0.5, 2, -2, 0.5, 2, 2)).toBe(1);
    expect(w.rayTo(0.5, 2, -2, 0.5, -1, 2)).toBeLessThan(1);
    w.dispose();
  });

  test('moving the origin leaves it hanging and blowing as it was', () => {
    const a = new PhysicsWorld(J, G), b = new PhysicsWorld(J, G);
    const ca = a.addCloth(NX, NY, S, 0, 5, 0, 1, 0), cb = b.addCloth(NX, NY, S, 0, 5, 0, 1, 0);
    run(a, 60, () => a.clothWind(ca, 0, 0, 3)); run(b, 60, () => b.clothWind(cb, 0, 0, 3));
    b.rebase(100, 50, -80);
    run(a, 30, () => a.clothWind(ca, 0, 0, 3)); run(b, 30, () => b.clothWind(cb, 0, 0, 3));
    const pa = pts(a, ca), pb = pts(b, cb);
    for (let i = 0; i < pa.length; i++) expect(Math.abs(pa[i] - pb[i])).toBeLessThan(1e-3);
    // (and a cut after the move tears where the banner is)
    expect(b.tearCloth(cb, [0.5, 4, -1, 0.5, 4, 2])).toBe(true);
    a.dispose(); b.dispose();
  });

  test('put to sleep it stays still in the wind; woken it moves on from there', () => {
    const w = new PhysicsWorld(J, G), c = w.addCloth(NX, NY, S, 0, 5, 0, 1, 0), wind = () => w.clothWind(c, 0, 0, 4);
    run(w, 30);
    w.wakeCloth(c, false);
    run(w, 1);
    const still = pts(w, c).slice();
    run(w, 60, wind);
    const p = pts(w, c);
    for (let i = 0; i < p.length; i++) expect(p[i]).toBe(still[i]);
    w.wakeCloth(c, true);
    // (no wind gathered while it slept: its first step awake moves it little)
    run(w, 2, wind);
    expect(Math.abs(at(pts(w, c), 2, NY - 1)[2])).toBeLessThan(0.05);
    run(w, 90, wind);
    expect(at(pts(w, c), 2, NY - 1)[2]).toBeGreaterThan(0.3);
    w.dispose();
  });

  test('put to sleep just after a cut, the piece torn off still falls to the land (it sleeps on its own, once still)', () => {
    const w = new PhysicsWorld(J, G);
    flat(w);
    const c = w.addCloth(NX, NY, S, 0, 3, 0, 1, 0);
    run(w, 30);
    cutAcross(w, c, 2);
    w.wakeCloth(c, false);
    run(w, 1);
    const still = pts(w, c).slice(0, 3 * 3 * NX);
    run(w, 240);
    const p = pts(w, c);
    for (let i = 0; i < still.length; i++) expect(p[i]).toBe(still[i]);
    for (let row = 3; row < NY; row++) for (let col = 0; col < NX; col++) expect(at(p, col, row)[1]).toBeLessThan(0.3);
    w.dispose();
  });

  test('removed, it leaves the engine and its handle is given out again', () => {
    const w = new PhysicsWorld(J, G), c = w.addCloth(NX, NY, S, 0, 5, 0, 1, 0);
    run(w, 10);
    cutAcross(w, c, 4);
    // (the engine's own count: a hanging part and a part torn off)
    const engine = () => (w as unknown as { sys: { GetNumBodies(): number } }).sys.GetNumBodies();
    expect(engine()).toBe(2);
    w.removeCloth(c);
    expect(engine()).toBe(0);
    expect(w.addCloth(NX, NY, S, 0, 5, 0, 1, 0)).toBe(c);
    w.dispose();
  });

  test('made, torn and removed again and again, it leaks nothing', () => {
    const w = new PhysicsWorld(J, G);
    const cycle = () => { const c = w.addCloth(NX, NY, S, 0, 5, 0, 1, 0); run(w, 2); cutAcross(w, c, 4); run(w, 2); w.removeCloth(c); };
    cycle();
    const m0 = w.memoryUsed();
    for (let i = 0; i < 40; i++) cycle();
    expect(w.memoryUsed() - m0).toBeLessThan(4096);
    w.dispose();
  });
});
