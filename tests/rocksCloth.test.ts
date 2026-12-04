/**
 * The banners drawn (docs/PHYSICS.md, "Banners"): packRocks packs clothDrawn, as the physics session leaves it, into
 * the frame's cloth vertices and indices for the rocks' GPU side.
 */
import { afterEach, expect, test } from 'bun:test';
import { CHUNK_SIZE } from '../src/lib/constants';
import { clothDrawn, createRockFrame, packCloth, packRocks } from '../src/lib/rocks/field';
import { ROCK_VERTEX_BYTES as V } from '../src/lib/rocks/models';
import { CLOTH_IDX_CAP, CLOTH_VERT_CAP } from '../src/lib/rocks/tiers';

const NX = 5, NY = 9, S = 0.2, FACES = (NX - 1) * (NY - 1) * 6;

/** A flat banner in the plane z = z0 from (x0, y0) down, its faces as the engine makes them (world.ts addCloth). */
function banner(x0: number, y0: number, z0: number): { pts: Float64Array; faces: number[]; nx: number } {
  const pts = new Float64Array(NX * NY * 3), faces: number[] = [];
  for (let j = 0; j < NY; j++) for (let k = 0; k < NX; k++) {
    const o = 3 * (j * NX + k);
    pts[o] = x0 + k * S; pts[o + 1] = y0 - j * S; pts[o + 2] = z0;
  }
  for (let j = 0; j + 1 < NY; j++) for (let k = 0; k + 1 < NX; k++) {
    const a = j * NX + k, b = a + 1, c = a + NX, d = c + 1;
    faces.push(a, c, b, b, c, d);
  }
  return { pts, faces, nx: NX };
}

afterEach(() => { clothDrawn.length = 0; });

test('a banner is packed chunk-local: its points, a normal each across its face, where each lies on the cloth, its faces', () => {
  // (the camera's chunk starts at (2, -1) chunks)
  clothDrawn.push(banner(2 * CHUNK_SIZE + 3, 10, -CHUNK_SIZE + 5));
  const fr = packRocks(2 * CHUNK_SIZE + 10, -CHUNK_SIZE + 10, createRockFrame());
  expect(fr.nCloth).toBe(NX * NY);
  expect(fr.nClothIdx).toBe(FACES);
  const f = new Float32Array(fr.cloth), n = new Int8Array(fr.cloth), uv = new Uint8Array(fr.cloth);
  for (let p = 0; p < NX * NY; p++) {
    const j = Math.floor(p / NX), k = p % NX, o = p * V;
    expect(f[o / 4]).toBeCloseTo(3 + k * S, 4);
    expect(f[o / 4 + 1]).toBeCloseTo(10 - j * S, 4);
    expect(f[o / 4 + 2]).toBeCloseTo(5, 4);
    // (the plane z = z0: its normal along z, the same way at every point, a unit vector)
    expect(Math.abs(n[o + 14])).toBeGreaterThanOrEqual(126);
    expect(Math.sign(n[o + 14])).toBe(Math.sign(n[14]));
    expect(Math.hypot(n[o + 12], n[o + 13], n[o + 14]) / 127).toBeCloseTo(1, 1);
    expect(uv[o + 16]).toBe(Math.round(255 * k / (NX - 1)));
    expect(uv[o + 17]).toBe(Math.round(255 * j / (NY - 1)));
  }
  expect(Array.from(fr.clothIdx.subarray(0, fr.nClothIdx))).toEqual(clothDrawn[0].faces as number[]);
});

test("two banners: the second's faces come after the first's points; a torn face is not drawn", () => {
  const a = banner(1, 10, 1), b = banner(4, 10, 1);
  // (its first cell torn out)
  b.faces = b.faces.slice(6);
  clothDrawn.push(a, b);
  const fr = packRocks(0, 0, createRockFrame());
  expect(fr.nCloth).toBe(2 * NX * NY);
  expect(fr.nClothIdx).toBe(2 * FACES - 6);
  expect(Array.from(fr.clothIdx.subarray(FACES, fr.nClothIdx))).toEqual(b.faces.map((i) => i + NX * NY));
});

test("a cape (gpu/rocks.ts) packed after the frame's banners: chunk-local, its faces after theirs, marked with its armor; a tunic's piece with its kind and dress", () => {
  clothDrawn.push(banner(1, 10, 1));
  const fr = packRocks(0, 0, createRockFrame()), cape = { ...banner(2 * CHUNK_SIZE + 3, 10, -CHUNK_SIZE + 5), kind: 9 };
  packCloth(fr, [cape], 2 * CHUNK_SIZE, -CHUNK_SIZE);
  expect(fr.nCloth).toBe(2 * NX * NY);
  expect(fr.nClothIdx).toBe(2 * FACES);
  expect(Array.from(fr.clothIdx.subarray(FACES, fr.nClothIdx))).toEqual(cape.faces.map((i) => i + NX * NY));
  const f = new Float32Array(fr.cloth), uv = new Uint8Array(fr.cloth), o = NX * NY * V;
  expect(f[o / 4]).toBeCloseTo(3, 4);
  expect(f[o / 4 + 2]).toBeCloseTo(5, 4);
  for (let p = 0; p < NX * NY; p++) { expect(uv[p * V + 19]).toBe(0); expect(uv[o + p * V + 19]).toBe(9); expect(uv[o + p * V + 18]).toBe(0); }
  // (a tunic's piece: its kind (physics/capes.ts OUTFIT_KIND) in the same byte, its dress (a character) in the next)
  packCloth(fr, [{ ...banner(1, 10, 1), kind: 13, dress: 3 }], 0, 0);
  for (let p = 0; p < NX * NY; p++) { expect(uv[2 * o + p * V + 19]).toBe(13); expect(uv[2 * o + p * V + 18]).toBe(3); }
  // (the next frame's: its banners alone)
  packRocks(0, 0, fr);
  expect(fr.nCloth).toBe(NX * NY);
  expect(fr.nClothIdx).toBe(FACES);
});

test('more banners than the buffers hold: the last are left out whole, within both caps', () => {
  for (let i = 0; i < 128; i++) clothDrawn.push(banner(i, 10, 1));
  const fr = packRocks(0, 0, createRockFrame());
  const fit = Math.min(Math.floor(CLOTH_VERT_CAP / (NX * NY)), Math.floor(CLOTH_IDX_CAP / FACES));
  expect(fit).toBeLessThan(128);
  expect(fr.nCloth).toBe(fit * NX * NY);
  expect(fr.nClothIdx).toBe(fit * FACES);
});
