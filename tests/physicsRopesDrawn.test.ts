/**
 * The ropes drawn (docs/PHYSICS.md, "Ropes drawn"): each rope, cable and pulley rope the joints hold as straight
 * pieces (a slack one sagging), and the pieces in the rocks' GPU list as thin stretched barrels.
 */
import { expect, test } from 'bun:test';
import { Joints, hang } from '../src/lib/physics/joints';
import { createRockFrame, packRocks, resetRocks, ropeLines, type RockBody } from '../src/lib/rocks/field';
import { ROCK_KINDS } from '../src/lib/rocks/models';
import { CHUNK_SIZE } from '../src/lib/constants';
import type { PhysicsWorld } from '../src/lib/physics/world';
import type { RockBodies } from '../src/lib/physics/rocks';

/** Pieces of 6 numbers each into [p, q] pairs. */
const pieces = (a: readonly number[]) => Array.from({ length: a.length / 6 }, (_, i) => a.slice(i * 6, i * 6 + 6));
const len = (s: readonly number[]) => Math.hypot(s[3] - s[0], s[4] - s[1], s[5] - s[2]);
/** The pieces run end to end from (x1, y1, z1) to (x2, y2, z2). */
function joined(out: readonly number[], from: readonly number[], to: readonly number[]): void {
  const ps = pieces(out);
  expect(ps.length).toBeGreaterThan(0);
  for (let k = 0; k < 3; k++) { expect(ps[0][k]).toBeCloseTo(from[k], 5); expect(ps.at(-1)![3 + k]).toBeCloseTo(to[k], 5); }
  for (let i = 1; i < ps.length; i++) for (let k = 0; k < 3; k++) expect(ps[i][k]).toBeCloseTo(ps[i - 1][3 + k], 5);
}
const body = (x: number, y: number, z: number) => ({ x, y, z, qx: 0, qy: 0, qz: 0, qw: 1 }) as RockBody;
const joints = () => new Joints({} as PhysicsWorld, {} as RockBodies);

test('a slack rope hangs: end to end, its middle sunk, about as long as the rope', () => {
  const out: number[] = [];
  hang(out, 0, 5, 0, 1.5, 5, 0, 2);
  joined(out, [0, 5, 0], [1.5, 5, 0]);
  const ps = pieces(out), low = Math.min(...ps.map((s) => s[4]));
  const along = ps.reduce((n, s) => n + len(s), 0);
  console.log(`a 2 m rope over 1.5 m: ${ps.length} pieces, its middle ${(5 - low).toFixed(2)} m down, ${along.toFixed(2)} m along it`);
  expect(5 - low).toBeGreaterThan(0.4);
  expect(Math.abs(along - 2)).toBeLessThan(0.2);
});

test('a taut rope is one straight piece', () => {
  const out: number[] = [];
  hang(out, 0, 5, 0, 3, 6, 4, 5);
  expect(out).toEqual([0, 5, 0, 3, 6, 4]);
});

test('a bridge\'s ropes: the one spanning one gap is drawn, one holding the planks\' shape is not', () => {
  const j = joints(), a = body(0, 1, 0), b = body(0.5, 1, 0), out: number[] = [];
  j.rope({ a, pa: [0.2, 0, 0], b, pb: [-0.2, 0, 0], len: 0.1, gaps: [1, 1] });
  j.rope({ a: null, pa: [-5, 1, 0], b, pb: [0, 0, 0], len: 5.5, gaps: [0, 1] });
  j.strands(out);
  joined(out, [0.2, 1, 0], [0.3, 1, 0]);
});

test('a zipline\'s cable sags its sag at its middle; a counterweight lift\'s rope runs deck, wheel, wheel, weight', () => {
  const j = joints(), out: number[] = [];
  j.cable(body(0, 0, 0), { x1: 0, y1: 10, z1: 0, x2: 20, y2: 6, z2: 0, sag: 0.4 });
  j.strands(out);
  joined(out, [0, 10, 0], [20, 6, 0]);
  const mid = pieces(out).find((s) => Math.abs(s[3] - 10) < 1e-6)!;
  expect(mid[4]).toBeCloseTo(8 - 0.4, 5);
  const k = joints(), lift: number[] = [];
  k.pulley({ a: body(0, 1, 0), pa: [0, 0.1, 0], fa: [0, 6, 0], b: body(1, 4, 0), pb: [0, 0.3, 0], fb: [1, 6, 0], len: 7 });
  k.strands(lift);
  expect(lift).toEqual([0, 1.1, 0, 0, 6, 0, 0, 6, 0, 1, 6, 0, 1, 6, 0, 1, 4.3, 0]);
});

test('each piece is in the rocks\' list after the rocks: a barrel as long as it, turned along it, thin, marked a rope', () => {
  resetRocks();
  ropeLines.length = 0;
  ropeLines.push(CHUNK_SIZE + 3, 40, 2, CHUNK_SIZE + 5, 41, 4);
  const fr = packRocks(CHUNK_SIZE + 1, 1, createRockFrame());
  const n = fr.nList - 1, f = new Float32Array(fr.list, n * 64, 16), u = new Uint32Array(fr.list, n * 64, 16);
  expect(u[13]).toBe(ROCK_KINDS.indexOf('barrel'));
  expect(u[15]).toBe(2);
  expect(fr.nProps).toBeGreaterThan(0);
  // (its middle, chunk-local; its size its length)
  expect([f[0], f[1], f[2]].map((v) => +v.toFixed(4))).toEqual([4, 40.5, 3]);
  expect(f[3]).toBeCloseTo(3, 5);
  // (its own y turned onto the piece: q·(0, 1, 0)·q⁻¹)
  const [x, y, z, w] = [f[4], f[5], f[6], f[7]];
  const dir = [2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x)];
  expect(dir.map((v) => +v.toFixed(4))).toEqual([2 / 3, 1 / 3, 2 / 3].map((v) => +v.toFixed(4)));
  // (thin: a few cm across, its full length along)
  expect(f[9]).toBe(1);
  expect(f[8] * f[3]).toBeLessThan(0.1);
  expect(f[8]).toBe(f[10]);
  ropeLines.length = 0;
});

test('a piece far from the camera is left out of the list', () => {
  resetRocks();
  ropeLines.length = 0;
  ropeLines.push(5000, 40, 0, 5001, 40, 0);
  const fr = packRocks(0, 0, createRockFrame());
  expect(fr.nList).toBe(0);
  ropeLines.length = 0;
});
