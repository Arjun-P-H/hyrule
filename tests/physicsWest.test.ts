/**
 * The world west of x = 0 (docs/PHYSICS.md, "Names"): its water wheels, lifts, rope bridges, ziplines, hoists, gates,
 * portcullises, drawbridges, plates and camp standards are named and put in play as east of it (a cell's name is its
 * range's start + CELL0 + its cell x, so a cell west of 0 is named inside its range too).
 */
import { expect, test } from 'bun:test';
import { DEFAULT_SEED as SEED, FOE, RUINS } from '../src/lib/constants';
import { spawnCamp } from '../src/lib/combat/foes';
import { PROP_TIER } from '../src/lib/rocks/tiers';
import { freeRocks, resetRocks, type RockBody } from '../src/lib/rocks/field';
import { DRAW, GATE, HOIST, LIFT, PLATE, PORT, Props, ROPE, STANDARD, WHEEL, ZIP, cellName } from '../src/lib/physics/props';

const camp = spawnCamp(SEED)!;
/** The spawn camp's mirror across x = 0: a place well west of it. */
const WX = -camp.x, WZ = camp.z;

type Range = { readonly from: number };
/** Each feature: its range, its cells' size (m), the iz of one of its parts in cell row cz, how many rings to look in, and the range after it. */
const FEATURES: [string, Range, number, (cz: number) => number, number, number][] = [
  ['water wheel', WHEEL, WHEEL.cell, (cz) => cz, 24, LIFT.from],
  ['lift', LIFT, WHEEL.cell, (cz) => 2 * cz + 1, 24, ROPE.from],
  ['rope bridge', ROPE, ROPE.cell, (cz) => cz * 64, 24, ZIP.from],
  ['zipline', ZIP, ZIP.cell, (cz) => cz * 4 + 2, 24, HOIST.from],
  ['hoist', HOIST, HOIST.cell, (cz) => cz * 8, 24, HOIST.to],
  ['gate', GATE, RUINS.cell, (cz) => cz * 2, 16, PORT.from],
  ['portcullis', PORT, RUINS.cell, (cz) => cz * 2, 16, STANDARD.from],
  ['drawbridge', DRAW, RUINS.cell, (cz) => cz * 2, 16, PLATE.from],
  ['plate', PLATE, RUINS.cell, (cz) => cz, 16, WHEEL.from],
  ['camp standard', STANDARD, FOE.campCell, (cz) => cz * 4, 30, DRAW.from],
];

/** The first part of a feature found in rings of cells round (WX, WZ), and its cell; null if none. */
function westmost(R: Range, cell: number, iz: (cz: number) => number, rings: number): { b: RockBody; cx: number } | null {
  const c0 = Math.floor(WX / cell), r0 = Math.floor(WZ / cell), p = new Props(SEED);
  for (let r = 0; r <= rings; r++) for (let i = -r; i <= r; i++) for (let k = -r; k <= r; k++) {
    if (Math.max(Math.abs(i), Math.abs(k)) !== r) continue;
    const b = p.ofCell(cellName(R, c0 + i), iz(r0 + k));
    if (b) return { b, cx: c0 + i };
  }
  return null;
}

test('west of x = 0 each feature is named in its own range and stands in its own cell', () => {
  expect(WX).toBeLessThan(-1000);
  resetRocks();
  const found: string[] = [], wrong: string[] = [];
  for (const [name, R, cell, iz, rings, to] of FEATURES) {
    const f = westmost(R, cell, iz, rings);
    if (!f) { wrong.push(`${name}: none`); continue; }
    found.push(`${name} at (${f.b.x.toFixed(0)}, ${f.b.z.toFixed(0)})`);
    if (f.b.ix < R.from || f.b.ix >= to) wrong.push(`${name}: named ${f.b.ix}, outside its range`);
    // (a part may reach a little past its cell: a span or a cable leaves it)
    if (f.b.x < f.cx * cell - 100 || f.b.x > (f.cx + 1) * cell + 100) wrong.push(`${name}: at x ${f.b.x.toFixed(0)}, not in cell ${f.cx}`);
  }
  console.log(`west of x = 0: ${found.join(', ')}`);
  expect(wrong).toEqual([]);
}, 120000);

test('west of x = 0 the hero coming near a feature brings it into play', () => {
  const missing: string[] = [];
  for (const [name, R, cell, iz, rings, to] of FEATURES) {
    resetRocks();
    const f = westmost(R, cell, iz, rings);
    if (!f) { missing.push(`${name}: none to come near`); continue; }
    const { x, z } = f.b;
    resetRocks();
    new Props(SEED).near(x, z);
    if (!freeRocks().some((b) => b.tier === PROP_TIER && b.ix >= R.from && b.ix < to && Math.hypot(b.x - x, b.z - z) < 1)) missing.push(name);
  }
  expect(missing).toEqual([]);
}, 120000);
