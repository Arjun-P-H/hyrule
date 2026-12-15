/**
 * Felled trees (docs/PHYSICS.md "Felled trees"): what a frame of the session at a birch on level ground costs with no
 * tree felled, with its log falling (held at its stump, its first second) and lying still; what the calls cost: a blade's
 * stroke into a tree (cut, which chops it), trunksNear (all that meets trunks asks it) with no tree felled and with 64
 * felled round it, and a tile's felled cells for the forest (felledMask, 64 felled). Frames: the median frame of 60;
 * calls: the mean of 1,000 (trunksNear and felledMask 100,000); each the median of 9 runs.
 * bun bench/physicsFelled.ts
 */
import { elevation } from '../src/lib/terrainMath';
import { DEFAULT_SEED as SEED } from '../src/lib/constants';
import { freeRocks, resetRocks } from '../src/lib/rocks/field';
import { trunksNear, type Trunk } from '../src/lib/forest/collision';
import { STUMP, felledMask, fellTree, resetFelled } from '../src/lib/forest/felled';
import { TILE_CELLS } from '../src/lib/forest/tiles';
import { CELL } from '../src/lib/forest/species';
import { PHYS, loadJolt, sampleWindow } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';

const J = await loadJolt(), DT = PHYS.dt, RUNS = 9, E = (x: number, z: number) => elevation(x, z, SEED, 0);
const med = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1];
// (the birch on level ground by the spawn camp the tests fell: tests/physicsFelled.test.ts)
const T: Trunk[] = [], X = 19024.3, Z = 21175.6;
const tree = trunksNear(X, Z, SEED, T, false).filter((t) => t.prof).sort((a, b) => Math.hypot(a.x - X, a.z - Z) - Math.hypot(b.x - X, b.z - Z))[0];
const Y = E(tree.x, tree.z);

async function frame(ses: PhysicsSession): Promise<number> {
  const t0 = performance.now();
  ses.frame(DT, tree.x, Y, tree.z);
  const free = freeRocks();
  for (let k = free.length - 1; k >= 0; k--) if (free[k].state === 'flying' || free[k].state === 'rolling') ses.stepRock(free[k], DT);
  const t = performance.now() - t0;
  await Promise.resolve();
  return t * 1000;
}
const frames = async (ses: PhysicsSession, n: number) => { const ts: number[] = []; for (let i = 0; i < n; i++) ts.push(await frame(ses)); return med(ts); };
/** 64 trees round the birch felled (their stumps only: no logs), as fellTree() keeps them. */
function fell64(): void {
  const seen = new Set<string>();
  for (let dz = -24; dz <= 24 && seen.size < 64; dz += 6) for (let dx = -24; dx <= 24 && seen.size < 64; dx += 6) {
    for (const t of trunksNear(tree.x + dx, tree.z + dz, SEED, [], false)) {
      if (!t.prof || t.ix === undefined || t.iz === undefined || seen.has(`${t.ix},${t.iz}`) || seen.size >= 64) continue;
      seen.add(`${t.ix},${t.iz}`);
      fellTree(SEED, { x: t.x, z: t.z, y: t.y, r: t.r, top: STUMP, ix: t.ix, iz: t.iz, sky: false, cx: t.x, cz: t.z, cr: t.r });
    }
  }
}

const rows: Record<string, number[]> = {};
const put = (name: string, v: number) => (rows[name] ??= []).push(v);
for (let run = 0; run < RUNS; run++) {
  resetRocks();
  resetFelled();
  const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), tree.x, Y, tree.z);
  for (let i = 0; i < 120; i++) await frame(ses);
  put('a frame, no tree felled', await frames(ses, 60));
  // (a stroke knee high through the trunk from 1 m off: it chops, and fells none in one call)
  const sy = Y + 0.3;
  let t0 = performance.now();
  for (let i = 0; i < 1000; i++) ses.cut(tree.x - 1, sy, tree.z, tree.x + 1, sy, tree.z);
  put('cut (a blade\'s stroke into a tree)', performance.now() - t0);
  // (felled: a frame's worth of strokes, so it falls on the next frame)
  for (let i = 0; i < 20; i++) { ses.cut(tree.x - 1, sy, tree.z, tree.x + 1, sy, tree.z); await frame(ses); }
  if (!freeRocks().some((b) => b.key !== b.key)) throw new Error('the birch did not fall');
  put('a frame, its log falling (its first second)', await frames(ses, 60));
  for (let i = 0; i < 600; i++) await frame(ses);
  put('a frame, its log lying still', await frames(ses, 60));
  ses.dispose();
  // trunksNear by the birch, then with 64 trees felled round it
  resetFelled();
  t0 = performance.now();
  for (let i = 0; i < 100000; i++) trunksNear(tree.x + (i & 7), tree.z, SEED, T, false);
  put('trunksNear, no tree felled', (performance.now() - t0) / 100);
  fell64();
  t0 = performance.now();
  for (let i = 0; i < 100000; i++) trunksNear(tree.x + (i & 7), tree.z, SEED, T, false);
  put('trunksNear, 64 felled round it', (performance.now() - t0) / 100);
  const m = new Int32Array(4), tx = Math.floor(Math.floor(tree.x / CELL) / TILE_CELLS), tz = Math.floor(Math.floor(tree.z / CELL) / TILE_CELLS);
  t0 = performance.now();
  for (let i = 0; i < 100000; i++) felledMask(tx, tz, SEED, m, 0);
  put('felledMask (a tile, 64 felled)', (performance.now() - t0) / 100);
  resetFelled();
}
for (const [name, v] of Object.entries(rows)) console.log(`${name}: ${med(v).toFixed(3)} us (runs ${Math.min(...v).toFixed(3)} to ${Math.max(...v).toFixed(3)})`);
