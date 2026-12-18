import { describe, expect, test } from 'bun:test';
import { CELL, compileCell, drawn, poseAt, realSeconds, type Compiled } from '../src/lib/hero/travellers';
import { surfaceAt } from '../src/lib/terrainMath';
import { advanceClock, createSkyClock } from '../src/lib/sky/clock';

// The spawn these tests were written on: seed 1337's old demo spawn (the default spawn moved with the default seed).
const SPAWN = { x: 2648, z: -4031 };
const SEED = 1337;            // the seed of that spawn
const STEP = 0.25;            // s of real time between checks
const SECONDS = 120;          // s of walking checked per traveller
const HALF = 8;               // cells either side of the spawn cell: a 16 × 16 square (1.6 km)

function* timeline(seconds: number): Generator<number> {
  for (let T = 0; T <= seconds; T += STEP) yield T;
}

type Found = { cx: number; cz: number; c: Compiled };

/** The square of cells around spawn, compiled on a seed: how many cells there are, and the travellers in them. */
function square(seed: number): { cells: number; found: Found[] } {
  const sx = Math.floor(SPAWN.x / CELL), sz = Math.floor(SPAWN.z / CELL);
  const found: Found[] = [];
  let cells = 0;
  for (let i = -HALF; i < HALF; i++) for (let j = -HALF; j < HALF; j++) {
    cells++;
    const c = compileCell(sx + i, sz + j, seed);
    if (c) found.push({ cx: sx + i, cz: sz + j, c });
  }
  return { cells, found };
}

describe('cells on seed 1337 at its old spawn', () => {
  const { cells, found } = square(SEED);
  const sample = found.slice(0, 20).map((f) => f.c);

  test('about half the cells around spawn hold a traveller', () => {
    expect(found.length / cells).toBeGreaterThan(0.4);
  });

  test('a cell compiles the same way every time', () => {
    const { cx, cz, c } = found[0];
    const again = compileCell(cx, cz, SEED)!;
    expect(again.name).toBe(c.name);
    for (const T of [0, 37.3, 555.5, 1199.9]) expect(poseAt(again, T)).toEqual(poseAt(c, T));
  });

  test(`travellers stay on dry ground for ${SECONDS} s`, () => {
    let worst = 0, bad = 0;
    for (const c of sample) for (const T of timeline(SECONDS)) {
      const p = poseAt(c, T);
      const [g, w] = surfaceAt(p.x, p.z, SEED);
      if (!(g > w)) bad++;
      worst = Math.max(worst, Math.abs(g - p.y));
    }
    expect(bad).toBe(0);
    expect(worst).toBeLessThan(0.25);      // the sampled height against the terrain under the hero
  });

  test('none stands still for 10 s or more', () => {
    for (const c of sample) {
      let prev = poseAt(c, 0), still = 0, longest = 0;
      for (const T of timeline(SECONDS)) {
        if (T === 0) continue;
        const p = poseAt(c, T);
        still = Math.hypot(p.x - prev.x, p.z - prev.z) > 1e-3 ? 0 : still + STEP;
        longest = Math.max(longest, still);
        prev = p;
      }
      expect(longest).toBeLessThan(10);
    }
  });
});

describe('drawing rule', () => {
  test('a traveller is drawn from within 200 m of the hero, and not beyond', () => {
    expect(drawn(false, 199)).toBe(true);
    expect(drawn(false, 200)).toBe(false);
  });

  test('a drawn traveller stays drawn to 240 m, so it does not pop out at the edge', () => {
    expect(drawn(true, 239)).toBe(true);
    expect(drawn(true, 240)).toBe(false);
  });
});

describe('real seconds', () => {
  test('match the sky clock advance for each day length', () => {
    for (const dm of [12, 24, 48]) {
      const clk = createSkyClock(6, dm);
      const start = realSeconds(clk.days, dm);
      for (let i = 0; i < 7200; i++) advanceClock(clk, 0.5);
      expect(Math.abs(realSeconds(clk.days, dm) - start - 3600)).toBeLessThan(0.5);
    }
  });
});
