/**
 * Felled trees (docs/PHYSICS.md, "Felled trees"): the cells whose tree was cut down (physics/felling.ts), each leaving
 * its stump. forest/collision.ts trunksNear gives the stump in the tree's place, so all that meets trunks (the hero,
 * arrows, horses, the engine's obstacles, rocks on the move) meets 0.4 m of stump; placement still sees its circle, so
 * nothing new is put where the tree stood. gpu/forest.ts draws the tree no more: the tile it grew in is made again
 * with its cell marked (felledMask). Forgotten when the seed changes, as the rocks' free list is (rocks/field.ts).
 */
import { TILE_CELLS, type TileJob, type TileWindow } from './tiles';

/** How high a felled tree's stump stands over its foot (m). */
export const STUMP = 0.4;

/**
 * A felled tree's stump: as forest/collision.ts Trunk (its circle's middle x, z, the height it stands on, its radius,
 * STUMP), with no climbing profile; its cell (ix, iz) and layer (sky: an island's); and as it is drawn: its middle
 * (cx, cz) and radius cr at its top (the trunk there).
 */
export type Stump = { x: number; z: number; y: number; r: number; top: number; ix: number; iz: number; sky: boolean; cx: number; cz: number; cr: number };

type Felled = { s: Stump; seq: number };
const felled = new Map<number, Felled>();
let seedOf = NaN;
/** Counts fellings, never reset: a forest asks for those since the last it saw. */
let seq = 0;

// (cells within ±2^25 of the origin, 200,000 km: exact in a double)
const keyOf = (ix: number, iz: number, sky: boolean) => ((ix + 33554432) * 67108864 + (iz + 33554432)) * 2 + (sky ? 1 : 0);

/** The tree of stump s's cell is felled (seed: the world's; another forgets those of the last). False if it was already. */
export function fellTree(seed: number, s: Stump): boolean {
  if (seed !== seedOf) { felled.clear(); seedOf = seed; }
  const k = keyOf(s.ix, s.iz, s.sky);
  if (felled.has(k)) return false;
  felled.set(k, { s, seq: ++seq });
  return true;
}

/** The stump of cell (ix, iz)'s tree (sky: the island's), if it was felled. */
export function stumpOf(seed: number, ix: number, iz: number, sky: boolean): Stump | undefined {
  if (felled.size === 0 || seed !== seedOf) return undefined;
  return felled.get(keyOf(ix, iz, sky))?.s;
}

/** The stumps of the world `seed`. */
export function* stumps(seed: number): IterableIterator<Stump> {
  if (seed === seedOf) for (const f of felled.values()) yield f.s;
}

/**
 * Tile (tx, tz)'s felled cells into out[o … o + 3], as forestGen reads them (forest.wgsl.ts): bit (row × 8 + column) of
 * the cell in the tile, the land's in the first two words, the islands' in the last two.
 */
// shortcut: scans every felled tree (64 felled: 0.075 us a tile, bench/physicsFelled.ts), index them by tile if a session
// fells thousands
export function felledMask(tx: number, tz: number, seed: number, out: Int32Array, o: number): void {
  out[o] = 0; out[o + 1] = 0; out[o + 2] = 0; out[o + 3] = 0;
  if (seed !== seedOf) return;
  for (const { s } of felled.values()) {
    const lx = s.ix - tx * TILE_CELLS, lz = s.iz - tz * TILE_CELLS;
    if (lx < 0 || lx >= TILE_CELLS || lz < 0 || lz >= TILE_CELLS) continue;
    const b = lz * TILE_CELLS + lx;
    out[o + (s.sky ? 2 : 0) + (b >> 5)] |= 1 << (b & 31);
  }
}

/**
 * The tiles of the window that hold a tree felled since felling `seen` (and are not in `jobs` already) into `jobs`, to
 * be made again. Returns the last felling's number, for the next call.
 */
export function felledTiles(window: TileWindow, jobs: TileJob[], seed: number, seen: number): number {
  if (seq === seen || seed !== seedOf) return seq;
  for (const { s, seq: n } of felled.values()) {
    if (n <= seen) continue;
    const tx = Math.floor(s.ix / TILE_CELLS), tz = Math.floor(s.iz / TILE_CELLS);
    if (window.holds(tx, tz) && !jobs.some((j) => j[0] === tx && j[1] === tz)) jobs.push([tx, tz, window.slot(tx, tz)]);
  }
  return seq;
}

/** Forget every felled tree (tests). */
export function resetFelled(): void {
  felled.clear();
  seedOf = NaN;
}
