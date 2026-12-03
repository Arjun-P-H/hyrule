/**
 * Water wheels (docs/PHYSICS.md, "Water wheels"): a wheel standing in a river, hinged to the world at its axle across
 * the flow, its foot in the water; the current turns it (its turning eased toward the river's at its foot).
 */
import { beforeAll, expect, test } from 'bun:test';
import { elevation, lastFlow, surfaceAt } from '../src/lib/terrainMath';
import { DEFAULT_SEED as SEED } from '../src/lib/constants';
import { spawnCamp } from '../src/lib/combat/foes';
import { stoneClass } from '../src/lib/combat/stones';
import { PROP_TIER } from '../src/lib/rocks/tiers';
import { ROCK_KINDS } from '../src/lib/rocks/models';
import { freeRocks, resetRocks, type RockBody } from '../src/lib/rocks/field';
import { PHYS, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';
import { Props, WHEEL, cellName } from '../src/lib/physics/props';

const DT = PHYS.dt, E = (x: number, z: number) => elevation(x, z, SEED, 0);
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

const camp = spawnCamp(SEED)!;
/** The wheel cell nearest the camp (rings of cells out from it). */
const CELL = ((): [number, number] => {
  const c0 = Math.floor(camp.x / WHEEL.cell), r0 = Math.floor(camp.z / WHEEL.cell);
  for (let r = 0; r <= 24; r++) for (let i = -r; i <= r; i++) for (let k = -r; k <= r; k++) {
    if (Math.max(Math.abs(i), Math.abs(k)) !== r) continue;
    resetRocks();
    if (new Props(SEED).ofCell(cellName(WHEEL, c0 + i), r0 + k)) return [cellName(WHEEL, c0 + i), r0 + k];
  }
  throw new Error('no wheel within 24 cells of the camp');
})();

const wheels = () => freeRocks().filter((b) => b.tier === PROP_TIER && b.ix >= WHEEL.from && b.ix < WHEEL.to);
/** The wheel's axle (its own y axis) in the world. */
const axle = (b: RockBody): [number, number, number] => {
  const { qx: x, qy: y, qz: z, qw: w } = b;
  return [2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x)];
};
const OUT: [number, number] = [0, 0];

/** A session at the wheel; `jitter`: frames of any length, 0.5 to 3 engine steps each (the game's), else one step each. */
async function at(jitter = false): Promise<{ ses: PhysicsSession; w: RockBody; run(n: number, each?: () => void): Promise<void> }> {
  resetRocks();
  const w0 = new Props(SEED).ofCell(...CELL)!, x = w0.x, z = w0.z, y = surfaceAt(x, z, SEED, OUT)[1];
  resetRocks();
  const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), x, y, z);
  let r0 = 7;
  const run = async (n: number, each?: () => void) => {
    for (let i = 0; i < n; i++) {
      const dt = jitter ? DT * (0.5 + 2.5 * ((r0 = (r0 * 16807) % 2147483647) / 2147483647)) : DT;
      ses.frame(dt, x, y, z);
      for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') ses.stepRock(r, dt);
      each?.();
      await Promise.resolve();
    }
  };
  await run(2);
  // (a neighbouring cell's wheel may be in reach too)
  const w = wheels().find((b) => b.ix === CELL[0] && b.iz === CELL[1]);
  expect(w).toBeDefined();
  return { ses, w: w!, run };
}

test('a river has a wheel standing in it: its axle level and across the flow, its foot in the water, not liftable', () => {
  resetRocks();
  const w = new Props(SEED).ofCell(...CELL)!;
  const [land, water] = surfaceAt(w.x, w.z, SEED, OUT), [fx, fz, speed] = lastFlow(), a = axle(w);
  console.log(`wheel cell ${CELL}: ${Math.hypot(w.x - camp.x, w.z - camp.z).toFixed(0)} m from the camp, river ${(water - land).toFixed(2)} m deep flowing ${speed.toFixed(2)} m/s`);
  expect(speed).toBeGreaterThanOrEqual(WHEEL.flow);
  expect(Math.abs(a[1])).toBeLessThan(1e-6);
  expect(Math.abs(a[0] * fx + a[2] * fz)).toBeLessThan(1e-6);
  // (drawn as a paddle wheel, a drum of radius 0.5 at unit scale: its body the engine's cylinder of that radius)
  expect(ROCK_KINDS[w.kind]).toBe('waterwheel');
  expect(0.5 * w.size * Math.max(w.ax, w.az)).toBeCloseTo(WHEEL.r, 3);
  expect(w.size * w.ay).toBeCloseTo(WHEEL.wide, 3);
  // (its foot `dip` under the water, and over the bed)
  expect(w.y - WHEEL.r).toBeCloseTo(water - WHEEL.dip, 3);
  expect(w.y - WHEEL.r).toBeGreaterThan(land + 0.1);
  expect(stoneClass(w)).toBe(0);
});

test('the current turns the wheel: its foot goes downstream, its axle stays put', async () => {
  const { ses, w, run } = await at();
  const x0 = w.x, y0 = w.y, z0 = w.z, a = axle(w);
  surfaceAt(x0, z0, SEED, OUT);
  const [fx, fz, speed] = lastFlow();
  let turned = 0, spin = 0, drift = 0;
  await run(600, () => {
    // (its turning about its axle; + : the right-hand way)
    spin = w.wx * a[0] + w.wy * a[1] + w.wz * a[2];
    turned += spin * DT;
    drift = Math.max(drift, Math.hypot(w.x - x0, w.y - y0, w.z - z0));
  });
  // (the foot's velocity along the flow: (ω a) × (0, −r, 0) = ω r (a_z, 0, −a_x))
  const footV = (a[2] * fx - a[0] * fz) * spin * WHEEL.r;
  console.log(`wheel: turned ${turned.toFixed(2)} rad in 10 s, ${spin.toFixed(3)} rad/s at the end (rim ${(Math.abs(spin) * WHEEL.r).toFixed(2)} m/s, river ${speed.toFixed(2)} m/s), axle moved ${drift.toFixed(3)} m`);
  expect(Math.abs(turned)).toBeGreaterThan(3);
  expect(footV).toBeGreaterThan(0.2);
  expect(drift).toBeLessThan(0.05);
  expect(w.state).not.toBe('loose');
  ses.dispose();
});

test("frames of any length (0.5 to 3 engine steps each, as the game's): the wheel turns about its middle, hung on its axle where it was made", async () => {
  resetRocks();
  const w0 = new Props(SEED).ofCell(...CELL)!;
  const { ses, w, run } = await at(true);
  let off = 0;
  await run(600, () => { off = Math.max(off, Math.hypot(w.x - w0.x, w.y - w0.y, w.z - w0.z)); });
  console.log(`irregular frames, 10 s: the wheel's middle at most ${(off * 1000).toFixed(1)} mm from its axle`);
  // (pinned only after the steps of the frame its body was made in, it fell first: hung 18 mm off its middle, it
  // swung faster and slower each turn, measured; a mill's millstone kept it turning with the sluice shut)
  expect(off).toBeLessThan(0.002);
  ses.dispose();
});

test('each game turns its own wheel: it is not sent to the other players', async () => {
  const { ses, w, run } = await at();
  let sent = 0, t = 0;
  await run(120, () => { for (const m of ses.outgoing(t += 200)) if (m[2] === w.ix && m[3] === w.iz) sent++; });
  expect(w.state).not.toBe('loose');
  expect(sent).toBe(0);
  ses.dispose();
});

test('two games make the same wheel from the seed; a cell with no river has none', () => {
  resetRocks();
  const a = new Props(SEED).ofCell(...CELL)!;
  const pose = [a.x, a.y, a.z, a.qx, a.qy, a.qz, a.qw, a.ax, a.ay, a.az];
  resetRocks();
  const b = new Props(SEED).ofCell(...CELL)!;
  expect([b.x, b.y, b.z, b.qx, b.qy, b.qz, b.qw, b.ax, b.ay, b.az]).toEqual(pose);
  // (the camp's own cell: the camp stands on dry land)
  resetRocks();
  const c = new Props(SEED);
  const t0 = performance.now(), none = c.ofCell(cellName(WHEEL, Math.floor(camp.x / WHEEL.cell)), Math.floor(camp.z / WHEEL.cell));
  console.log(`a cell looked over in ${(performance.now() - t0).toFixed(2)} ms`);
  if (CELL[0] !== cellName(WHEEL, Math.floor(camp.x / WHEEL.cell)) || CELL[1] !== Math.floor(camp.z / WHEEL.cell)) expect(none).toBeNull();
});
