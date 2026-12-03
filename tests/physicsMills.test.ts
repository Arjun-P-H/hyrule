/**
 * Water-wheel mills (docs/PHYSICS.md, "Mills"): every water wheel turns between two timber posts and is drawn as a
 * paddle wheel; a wheel with a lift also drives a millstone on the bank beside the lift's drum (geared, three times as
 * fast) and has a sluice gate just upstream of it: shut by the action key beside the millstone, the wheel stops, and
 * the millstone and the lift with it; opened again, it turns.
 */
import { beforeAll, describe, expect, test } from 'bun:test';
import { elevation, lastFlow, surfaceAt } from '../src/lib/terrainMath';
import { DEFAULT_SEED as SEED, HERO, PLAYER } from '../src/lib/constants';
import { stoneClass } from '../src/lib/combat/stones';
import { PROP_TIER } from '../src/lib/rocks/tiers';
import { ROCK_KINDS } from '../src/lib/rocks/models';
import { collideRocks, freeRocks, resetRocks, type RockBody } from '../src/lib/rocks/field';
import { PHYS, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';
import { LIFT, MILL, Props, WHEEL, cellName } from '../src/lib/physics/props';

const DT = PHYS.dt, E = (x: number, z: number) => elevation(x, z, SEED, 0), OUT: [number, number] = [0, 0];
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

/** A body's own y axis in the world (a wheel's axle; a pier's or millstone's upright). */
const axis = (b: RockBody): [number, number, number] => {
  const { qx: x, qy: y, qz: z, qw: w } = b;
  return [2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x)];
};
/** The first wheel cell with a mill (rows of cells out from the origin's, as the lift's test looks). */
const CELL = ((): [number, number] => {
  for (let r = 0; r <= 24; r++) for (let i = 0; i <= r; i++) for (let k = -r; k <= r; k++) {
    if (Math.max(i, Math.abs(k)) !== r) continue;
    resetRocks();
    if (new Props(SEED).ofCell(cellName(MILL, i), 4 * k + 3)) return [i, k];
  }
  throw new Error('no mill within 24 cells');
})();
/** The wheel, its lift's drum and platform, its piers, sluice gate and millstone as Props makes them. */
const parts = () => {
  resetRocks();
  const p = new Props(SEED), [cx, cz] = CELL, m = (k: number) => p.ofCell(cellName(MILL, cx), 4 * cz + k)!;
  return { wheel: p.ofCell(cellName(WHEEL, cx), cz)!, drum: p.ofCell(cellName(LIFT, cx), 2 * cz)!, deck: p.ofCell(cellName(LIFT, cx), 2 * cz + 1)!, piers: [m(0), m(1)], gate: m(2), stone: m(3) };
};
const flowAt = (x: number, z: number) => { surfaceAt(x, z, SEED, OUT); return [...lastFlow(), OUT[0], OUT[1]] as const; };

describe('a water wheel and its mill, as made', () => {
  test('every wheel is drawn as a paddle wheel and turns between two timber posts standing in the river either side of it along its axle', () => {
    let wheels = 0, mills = 0;
    for (let cx = 0; cx < 25; cx++) for (let cz = -12; cz <= 12; cz++) {
      resetRocks();
      const p = new Props(SEED), w = p.ofCell(cellName(WHEEL, cx), cz);
      if (!w) continue;
      wheels++;
      if (p.ofCell(cellName(MILL, cx), 4 * cz + 3)) mills++;
      expect(ROCK_KINDS[w.kind]).toBe('waterwheel');
      expect(0.5 * w.size * Math.max(w.ax, w.az)).toBeCloseTo(WHEEL.r, 3);
      const a = axis(w), [, , , land, water] = flowAt(w.x, w.z);
      expect(w.y - WHEEL.r).toBeCloseTo(water - WHEEL.dip, 3);
      for (const k of [0, 1]) {
        const q = p.ofCell(cellName(MILL, cx), 4 * cz + k)!;
        expect(q).toBeDefined();
        expect(ROCK_KINDS[q.kind]).toBe('log');
        expect(axis(q)[1]).toBeCloseTo(1, 6);
        // (along the axle from the wheel's middle, clear of its face; none across it)
        const dx = q.x - w.x, dz = q.z - w.z, along = dx * a[0] + dz * a[2], across = -dx * a[2] + dz * a[0];
        expect(Math.abs(along)).toBeCloseTo(WHEEL.wide / 2 + MILL.gap + MILL.pier / 2, 3);
        expect(Math.sign(along)).toBe(k === 0 ? -1 : 1);
        expect(Math.abs(across)).toBeLessThan(1e-6);
        // (from in the bed up past the axle)
        const top = q.y + q.size * q.ay / 2, foot = q.y - q.size * q.ay / 2;
        expect(top).toBeCloseTo(w.y + MILL.over, 3);
        expect(foot).toBeLessThanOrEqual(E(q.x, q.z) - MILL.sunk + 1e-6);
      }
      void land;
    }
    console.log(`${wheels} wheels in the 25 x 25 cells east of x = 0 about z = 0, ${mills} with a mill`);
    expect(wheels).toBeGreaterThan(5);
    expect(mills).toBeGreaterThan(0);
  });

  test("a wheel with a lift has a millstone on dry land beside the drum, upright, and a sluice gate just upstream of the wheel, raised out of the water", () => {
    const { wheel, drum, stone, gate } = parts(), [fx, fz, , , water] = flowAt(wheel.x, wheel.z);
    console.log(`mill of wheel cell ${CELL}: millstone ${Math.hypot(stone.x - drum.x, stone.z - drum.z).toFixed(2)} m from the drum, ${Math.hypot(stone.x - wheel.x, stone.z - wheel.z).toFixed(1)} m from the wheel`);
    expect(ROCK_KINDS[stone.kind]).toBe('millstone');
    expect(axis(stone)[1]).toBeCloseTo(1, 6);
    expect(0.5 * stone.size * Math.max(stone.ax, stone.az)).toBeCloseTo(MILL.stone[0], 3);
    expect(stone.size * stone.ay).toBeCloseTo(MILL.stone[1], 3);
    // (beside the drum along the flow, on dry land, resting on its highest point)
    const dx = stone.x - drum.x, dz = stone.z - drum.z;
    expect(Math.hypot(dx, dz)).toBeCloseTo(MILL.away, 3);
    expect(Math.abs(dx * fz - dz * fx)).toBeLessThan(1e-6);
    const foot = stone.y - MILL.stone[1] / 2;
    let hi = -Infinity;
    for (let k = 0; k < 8; k++) { const t = (k / 8) * 2 * Math.PI, x = stone.x + Math.cos(t) * MILL.stone[0], z = stone.z + Math.sin(t) * MILL.stone[0]; hi = Math.max(hi, E(x, z)); expect(E(x, z)).toBeGreaterThan(water + MILL.dry - 1e-6); }
    expect(foot).toBeGreaterThanOrEqual(hi - 1e-6);
    expect(foot - hi).toBeLessThan(MILL.lift + 0.3);
    // (the gate across the flow upstream of the wheel's rim, as wide as the wheel and more, its foot over the water)
    const up = -((gate.x - wheel.x) * fx + (gate.z - wheel.z) * fz);
    expect(up).toBeGreaterThan(WHEEL.r);
    expect(gate.y - gate.size * gate.ay / 2).toBeGreaterThanOrEqual(water + MILL.top - 1e-6);
    for (const b of [stone, gate]) expect(b.size).toBe(MILL.size);
  });
});

describe('a mill in play', () => {
  /** A session about the mill, the hero at `h` (by the millstone unless given), run(n) steps it n frames; `jitter`: frames of any length, 0.5 to 3 engine steps each (the game's), else one step each. */
  const at = async (h0?: { x: number; z: number }, jitter = false) => {
    const { stone: s0 } = parts(), x = h0?.x ?? s0.x + 1, z = h0?.z ?? s0.z, h = { x, y: E(x, z), z, vx: 0, vz: 0, yaw: 0 };
    resetRocks();
    const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), x, h.y, z);
    let r0 = 7;
    const run = async (n: number, each?: () => void) => {
      for (let i = 0; i < n; i++) {
        const dt = jitter ? DT * (0.5 + 2.5 * ((r0 = (r0 * 16807) % 2147483647) / 2147483647)) : DT;
        h.y = Math.max(E(h.x, h.z), collideRocks(h, h.y, SEED, 0.35, 0.5, 1.7, HERO.walkSlope)) + PLAYER.groundBias;
        ses.frame(dt, h.x, h.y, h.z, h);
        for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') ses.stepRock(r, dt);
        each?.();
        await Promise.resolve();
      }
    };
    await run(60);
    const [cx, cz] = CELL, find = (ix: number, iz: number) => freeRocks().find((b) => b.tier === PROP_TIER && b.ix === ix && b.iz === iz)!;
    const m = (k: number) => find(cellName(MILL, cx), 4 * cz + k);
    const p = { wheel: find(cellName(WHEEL, cx), cz), deck: find(cellName(LIFT, cx), 2 * cz + 1), piers: [m(0), m(1)], gate: m(2), stone: m(3) };
    for (const b of Object.values(p).flat()) expect(b).toBeDefined();
    return { ses, run, h, ...p };
  };
  /** What the river eases the wheel w to (rad/s), as turnWheels does. */
  const eased = (w: RockBody) => flowAt(w.x, w.z)[2] / (WHEEL.r - WHEEL.dip / 2);
  /** b's turning about its own y axis now (rad/s). */
  const spin = (b: RockBody) => { const a = axis(b); return b.wx * a[0] + b.wy * a[1] + b.wz * a[2]; };

  test('the millstone turns with the wheel, three times as far; the posts and the millstone stay where they are, none of it taken', async () => {
    const { ses, run, wheel, stone, piers } = await at();
    const p0 = piers.map((b) => [b.x, b.y, b.z]), s0 = [stone.x, stone.y, stone.z];
    let tw = 0, ts = 0;
    await run(600, () => { tw += spin(wheel) * DT; ts += spin(stone) * DT; });
    const moved = Math.max(...piers.map((b, i) => Math.hypot(b.x - p0[i][0], b.y - p0[i][1], b.z - p0[i][2]))), sm = Math.hypot(stone.x - s0[0], stone.y - s0[1], stone.z - s0[2]);
    console.log(`10 s: the wheel turned ${tw.toFixed(2)} rad (${spin(wheel).toFixed(3)} rad/s at the end, eased toward ${eased(wheel).toFixed(3)}), the millstone ${ts.toFixed(2)} (${(ts / tw).toFixed(2)} times); the posts moved ${moved.toFixed(4)} m, the millstone ${sm.toFixed(4)} m`);
    // (4.11 rad measured on this 0.53 m/s river; 1.82 while pins were joined where their body had fallen: off its axle,
    // the wheel barely got over the top each turn)
    expect(Math.abs(tw)).toBeGreaterThan(3);
    expect(Math.abs(ts / tw)).toBeCloseTo(MILL.ratio, 1);
    expect(moved).toBeLessThan(0.001);
    expect(sm).toBeLessThan(0.01);
    for (const b of [...piers, stone]) expect(stoneClass(b)).toBe(0);
    ses.dispose();
  });

  test('the action key beside the millstone shuts the sluice: the gate goes down into the water and the wheel stops, the millstone with it; again, it opens and the wheel turns', async () => {
    const { ses, run, h, wheel, stone, gate } = await at();
    await run(300);
    const g0 = gate.y, w0 = spin(wheel);
    expect(ses.pull(h)).toBe(true);
    await run(240);
    const down = g0 - gate.y;
    await run(600);
    const w1 = spin(wheel), s1 = spin(stone);
    expect(ses.pull(h)).toBe(true);
    await run(240);
    const up = gate.y - (g0 - down);
    await run(600);
    const w2 = spin(wheel);
    console.log(`turning ${w0.toFixed(3)} rad/s (eased toward ${eased(wheel).toFixed(3)}); shut, the gate went ${down.toFixed(2)} m down and 10 s on the wheel turned ${w1.toFixed(3)} rad/s, the millstone ${s1.toFixed(3)}; opened, it went ${up.toFixed(2)} m up and 10 s on the wheel turned ${w2.toFixed(3)} rad/s`);
    expect(Math.abs(w0)).toBeGreaterThan(0.05);
    expect(down).toBeGreaterThan(0.5);
    expect(Math.abs(w1)).toBeLessThan(0.01);
    expect(Math.abs(s1)).toBeLessThan(0.03);
    expect(up).toBeCloseTo(down, 1);
    expect(Math.abs(w2)).toBeGreaterThan(0.05);
    ses.dispose();
  });

  test("frames of any length (0.5 to 3 engine steps each, as the game's): the wheel turns no faster than its river eases it, and shut it stops", async () => {
    const { ses, run, h, wheel } = await at(undefined, true);
    let most = 0;
    await run(300, () => { most = Math.max(most, Math.abs(spin(wheel))); });
    expect(ses.pull(h)).toBe(true);
    await run(360);
    const w1 = spin(wheel);
    console.log(`irregular frames: the wheel turning at most ${most.toFixed(3)} rad/s (eased toward ${eased(wheel).toFixed(3)}); shut, 10 s on ${w1.toFixed(3)} rad/s`);
    // (the wheel hung off its axle, measured: here shut it still turned 0.23 rad/s 10 s on; on cell (72, 84)'s 1.44 m/s
    // river it turned 2.4 to 3.3 rad/s open, and shut rocked 0.7 rad/s each way)
    expect(most).toBeLessThan(eased(wheel) * 1.05);
    expect(Math.abs(w1)).toBeLessThan(0.01);
    ses.dispose();
  });

  test("shut, the lift's clutch thrown does not raise its platform; opened, it does", async () => {
    const { deck: d0 } = parts(), { ses, run, h, deck, stone } = await at({ x: d0.x, z: d0.z });
    const low = deck.y, onDeck = () => { h.x = deck.x; h.z = deck.z; }, byStone = () => { h.x = stone.x + 1; h.z = stone.z; };
    byStone();
    await run(10);
    expect(ses.pull(h)).toBe(true);
    await run(300);
    onDeck();
    await run(30);
    expect(ses.pull(h)).toBe(true);
    await run(300);
    const shut = deck.y - low;
    byStone();
    await run(10);
    expect(ses.pull(h)).toBe(true);
    await run(420);
    const open = deck.y - low;
    console.log(`the clutch in: shut, the platform rose ${shut.toFixed(2)} m in 5 s; opened, ${open.toFixed(2)} m 7 s on`);
    expect(shut).toBeLessThan(0.1);
    expect(open).toBeGreaterThan(0.5);
    ses.dispose();
  });

  test('away from the millstone (2.5 m beyond it), the key does not work the sluice', async () => {
    const { stone: s0, drum } = parts(), dx = s0.x - drum.x, dz = s0.z - drum.z, d = Math.hypot(dx, dz);
    const { ses, run, h, gate } = await at({ x: s0.x + (dx / d) * 2.5, z: s0.z + (dz / d) * 2.5 });
    const g0 = gate.y;
    ses.pull(h);
    await run(240);
    expect(Math.abs(gate.y - g0)).toBeLessThan(0.02);
    ses.dispose();
  });
});
