/**
 * Skinned cloth on several joints (PhysicsWorld.addSkinned, skinSkinned): each point where its weights put it between
 * its joints as they move, each joint's place at rest honoured (docs/PHYSICS.md, "The plain outfit").
 */
import { beforeAll, expect, test } from 'bun:test';
import { PLAYER } from '../src/lib/constants';
import { PHYS, PhysicsWorld, loadJolt, type JoltModule, type SkinCut } from '../src/lib/physics/world';

const DT = PHYS.dt;
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

/**
 * A strip 3 points across and 4 down from the origin, 0.1 m apart: its top row held on joint 0 (at rest at the origin),
 * each row below a third more on joint 1 (at rest 0.15 m down), the last on joint 1 alone.
 */
function strip(): SkinCut {
  const n = 12, shape = new Float32Array(n * 3), held = new Uint8Array(n), bone = new Uint8Array(n * 4), weight = new Float32Array(n * 4);
  const reach = new Float32Array(n), stop = new Float32Array(n), faces: number[] = [];
  for (let r = 0; r < 4; r++) for (let k = 0; k < 3; k++) {
    const i = r * 3 + k, w1 = r / 3;
    shape[3 * i] = 0.1 * (k - 1); shape[3 * i + 1] = -0.1 * r;
    held[i] = r === 0 ? 1 : 0;
    if (w1 === 1) { bone[4 * i] = 1; weight[4 * i] = 1; } else { bone[4 * i] = 0; weight[4 * i] = 1 - w1; bone[4 * i + 1] = 1; weight[4 * i + 1] = w1; }
    reach[i] = 0.05 * r;
    if (r < 3 && k < 2) faces.push(i, i + 1, i + 3, i + 1, i + 4, i + 3);
  }
  return { shape, faces: Int32Array.from(faces), held, rest: Float32Array.of(0, 0, 0, 0, -0.15, 0), bone, weight, reach, stop, round: new Float32Array(n).fill(0.2), density: 0.3, bend: 0.002, passes: 6, damping: 0.1 };
}

/** Joint frames (12 numbers a joint: its axes as columns, then its place): joint 0 at `p0`, joint 1 turned `a` rad about x at `p1`. */
function joints(p0: number[], a: number, p1: number[]): Float64Array {
  const c = Math.cos(a), s = Math.sin(a);
  return Float64Array.of(1, 0, 0, 0, 1, 0, 0, 0, 1, p0[0], p0[1], p0[2], 1, 0, 0, 0, c, s, 0, -s, c, p1[0], p1[1], p1[2]);
}

/** Where cut `k`'s point i is skinned to by frames M: the sum of its weights of each joint's frame taking it from its place at rest. */
function skinned(k: SkinCut, M: Float64Array, i: number): number[] {
  const o = [0, 0, 0];
  for (let s = 0; s < 4; s++) {
    const w = k.weight[4 * i + s];
    if (!w) break;
    const j = k.bone[4 * i + s], m = 12 * j;
    const x = k.shape[3 * i] - k.rest[3 * j], y = k.shape[3 * i + 1] - k.rest[3 * j + 1], z = k.shape[3 * i + 2] - k.rest[3 * j + 2];
    for (let d = 0; d < 3; d++) o[d] += w * (M[m + d] * x + M[m + 3 + d] * y + M[m + 6 + d] * z + M[m + 9 + d]);
  }
  return o;
}

test('hung hard, each point is where its weights put it between its joints, from their places at rest', () => {
  const w = new PhysicsWorld(J, PLAYER.gravity), k = strip(), M = joints([2, 5, -3], 1.05, [2, 4.85, -2.9]);
  const c = w.addSkinned(k, 2, 5, -3), out = new Float64Array(36);
  w.skinSkinned(c, M, true);
  w.readSkinned(c, out);
  let off = 0;
  for (let i = 0; i < 12; i++) { const s = skinned(k, M, i); off = Math.max(off, Math.hypot(out[3 * i] - s[0], out[3 * i + 1] - s[1], out[3 * i + 2] - s[2])); }
  console.log(`hung hard on two joints: ${(off * 1000).toFixed(4)} mm off its skin`);
  expect(off).toBeLessThan(1e-4);
  // (the last row on joint 1 alone, turned with it: 0.15 m below its place, then turned 60° about x)
  const last = skinned(k, M, 10);
  expect(last[1]).toBeCloseTo(4.85 - 0.15 * Math.cos(1.05), 5);
  expect(last[2]).toBeCloseTo(-2.9 - 0.15 * Math.sin(1.05), 5);
  w.removeSkinned(c);
  w.dispose();
});

test('stepped as its joints swing, its top row stays on its skin and the rest within reach of theirs', () => {
  const w = new PhysicsWorld(J, PLAYER.gravity), k = strip(), out = new Float64Array(36);
  let M = joints([0, 2, 0], 0, [0, 1.85, 0]);
  const c = w.addSkinned(k, 0, 2, 0);
  w.skinSkinned(c, M, true);
  let top = 0, past = -Infinity, t = 0;
  for (let f = 0; f < 90; f++) {
    w.advance(DT, () => {
      t += DT;
      M = joints([0.5 * t, 2, 0], 0.7 * Math.sin(t * 9), [0.5 * t, 1.85, 0]);
      w.skinSkinned(c, M, false);
    });
    w.readSkinned(c, out);
    for (let i = 0; i < 12; i++) {
      const s = skinned(k, M, i), d = Math.hypot(out[3 * i] - s[0], out[3 * i + 1] - s[1], out[3 * i + 2] - s[2]);
      if (k.held[i]) top = Math.max(top, d); else past = Math.max(past, d - k.reach[i]);
    }
  }
  console.log(`swung 1.5 s: its top row ${(top * 1000).toFixed(4)} mm off its skin, the rest at most ${(past * 1000).toFixed(2)} mm past their reach`);
  expect(top).toBeLessThan(1e-4);
  expect(past).toBeLessThan(0.002);
  w.dispose();
});
