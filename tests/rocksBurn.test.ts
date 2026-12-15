/**
 * Burning crates drawn (docs/PHYSICS.md, "Breakable crates"): packRocks carries how far a crate has burnt, and a
 * charred splinter as wood burnt through, in its record's fourth scale (s.w) for the rocks' GPU side.
 */
import { afterEach, expect, test } from 'bun:test';
import { DEFAULT_SEED as SEED } from '../src/lib/constants';
import { addFree, createRockFrame, looseBody, packRocks, piecesDrawn, resetRocks } from '../src/lib/rocks/field';
import { PROP_TIER, ROCK_PROP_KIND } from '../src/lib/rocks/tiers';

afterEach(() => { piecesDrawn.length = 0; resetRocks(); });

/** The record packed at (x, z) (the camera in chunk 0, so chunk-local is world), as [floats, words, its offset]. */
function record(x: number, z: number): [Float32Array, Uint32Array, number] {
  const fr = packRocks(10, 10, createRockFrame()), f = new Float32Array(fr.list), u = new Uint32Array(fr.list);
  for (let m = 0; m < fr.nList; m++) if (f[m * 16] === x && f[m * 16 + 2] === z) return [f, u, m * 16];
  throw new Error(`nothing packed at ${x}, ${z}`);
}

test('a burning crate is packed with how far it has burnt; a charred piece as wood burnt through', () => {
  resetRocks();
  const b = looseBody(PROP_TIER, 7, 9, ROCK_PROP_KIND, 0.8, 0.5);
  b.x = 10; b.y = 5; b.z = 10; b.state = 'loose'; b.burn = 0.4;
  addFree(b, SEED);
  piecesDrawn.push(12, 5, 12, 0, 0, 0, 1, 0.8, 0.03, 0.16, 3);
  let [f, u, o] = record(10, 10);
  expect(f[o + 11]).toBeCloseTo(0.4, 6);
  [f, u, o] = record(12, 12);
  expect(f[o + 11]).toBe(1);
  expect(u[o + 12]).toBe(PROP_TIER);
  expect(u[o + 13]).toBe(ROCK_PROP_KIND);
  // (one not burning, and an unburnt board: none)
  b.burn = 0;
  piecesDrawn[10] = 0;
  expect(record(10, 10)[0][record(10, 10)[2] + 11]).toBe(0);
  expect(record(12, 12)[0][record(12, 12)[2] + 11]).toBe(0);
});
