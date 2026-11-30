/**
 * Counterweight lifts (docs/PHYSICS.md, "Counterweight lifts"): a platform and its counterweight hung on the engine's
 * pulley joint over two fixed wheels at the top of a drop, the hero riding it up and down.
 */
import { beforeAll, describe, expect, test } from 'bun:test';
import { DEFAULT_SEED as SEED, HERO, PLAYER } from '../src/lib/constants';
import { PHYS, PhysicsWorld, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';
import { PROP_TIER } from '../src/lib/rocks/tiers';
import { elevation, waterLevel } from '../src/lib/terrainMath';
import { collideRocks, freeRocks, resetRocks, ropeLines, type RockBody } from '../src/lib/rocks/field';
import { HOIST, Props, ZIP, cellName } from '../src/lib/physics/props';
import { turned, type Pin, type Pulley } from '../src/lib/physics/joints';

const DT = PHYS.dt, G = PLAYER.gravity;
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });
const run = (w: PhysicsWorld, n: number) => { for (let i = 0; i < n; i++) w.advance(DT); };
const pose = new Float64Array(13);
const y = (w: PhysicsWorld, b: number) => { w.read(b, pose); return pose[1]; };

/** The rope drawn into ropeLines from (x, y, z) on, piece to piece (its points), and how long it is. */
const chain = (x: number, y: number, z: number): { p: number[]; len: number } => {
  const p = [x, y, z];
  let len = 0;
  for (let k = 0; k < 200; k++) {
    let i = 0;
    while (i < ropeLines.length && Math.hypot(ropeLines[i] - x, ropeLines[i + 1] - y, ropeLines[i + 2] - z) > 0.01) i += 6;
    if (i >= ropeLines.length) break;
    len += Math.hypot(ropeLines[i + 3] - x, ropeLines[i + 4] - y, ropeLines[i + 5] - z);
    x = ropeLines[i + 3]; y = ropeLines[i + 4]; z = ropeLines[i + 5];
    p.push(x, y, z);
  }
  return { p, len };
};

describe('a pulley joint', () => {
  // (a 1000 kg box hung from its top under the wheel at (0, 10, 0), a 216 kg one under (2, 10, 0): rope 4.5 + 4.7 m)
  const rig = (ratio = 1) => {
    const w = new PhysicsWorld(J, G), a = w.addBox(0.5, 0.5, 0.5, 0, 5, 0), b = w.addBox(0.3, 0.3, 0.3, 2, 5, 0);
    const len = 4.5 + ratio * 4.7;
    const j = w.joinPulley(a, b, 0, 5.5, 0, 2, 5.3, 0, 0, 10, 0, 2, 10, 0, ratio, len, len);
    return { w, a, b, j };
  };

  test('the heavier side sinks and the lighter rises as far, the rope held', () => {
    const { w, a, b, j } = rig();
    run(w, 30);
    const da = 5 - y(w, a), db = y(w, b) - 5;
    // (Atwood: (m1 − m2)/(m1 + m2)·g over ½ s, about 2 m)
    expect(da).toBeGreaterThan(1);
    expect(Math.abs(da - db)).toBeLessThan(0.05);
    expect(w.ropeLength(j)).toBeCloseTo(9.2, 1);
    w.read(a, pose);
    expect(Math.abs(pose[0])).toBeLessThan(0.05);
    w.dispose();
  });

  test('at ratio 2 the first side moves twice as far as the second', () => {
    const { w, a, b } = rig(2);
    run(w, 30);
    const da = 5 - y(w, a), db = y(w, b) - 5;
    expect(da).toBeGreaterThan(0.5);
    expect(da / db).toBeCloseTo(2, 1);
    w.dispose();
  });

  test('a pulley joined and unjoined again and again leaks nothing', () => {
    const { w, a, b, j } = rig();
    w.unjoin(j);
    const cycle = () => { const k = w.joinPulley(a, b, 0, 5.5, 0, 2, 5.3, 0, 0, 10, 0, 2, 10, 0, 1, 9.2, 9.2); w.advance(DT); w.unjoin(k); };
    for (let i = 0; i < 20; i++) cycle();
    const m0 = w.memoryUsed();
    for (let i = 0; i < 500; i++) cycle();
    expect(w.memoryUsed() - m0).toBeLessThan(4096);
    w.dispose();
  });
});

describe('counterweight lifts in the land', () => {
  const E = (x: number, z: number) => elevation(x, z, SEED, 0);
  /** Lift cell (cx, cz)'s parts made by a new Props (deck, weight, gangway), the pins and the pulley it was told of. */
  const parts = (cx: number, cz: number) => {
    resetRocks();
    const pins = new Map<RockBody, Pin>(), ropes: Pulley[] = [];
    const p = new Props(SEED, (b, q) => pins.set(b, q), undefined, undefined, undefined, (r) => ropes.push(r));
    const deck = p.ofCell(cellName(HOIST, cx), cz * 8), weight = p.ofCell(cellName(HOIST, cx), cz * 8 + 1), gang = p.ofCell(cellName(HOIST, cx), cz * 8 + 2);
    return { deck, weight, gang, pins, ropes, none: p.ofCell(cellName(HOIST, cx), cz * 8 + 3) };
  };
  /** The first cell with a lift (rings out from cell (0, 0); none west of x = 0). */
  const CELL = ((): [number, number] => {
    const t0 = performance.now();
    let looked = 0, found = 0, first: [number, number] | null = null;
    for (let r = 0; r <= 6; r++) for (let i = 0; i <= r; i++) for (let k = -r; k <= r; k++) {
      if (Math.max(i, Math.abs(k)) !== r) continue;
      looked++;
      if (parts(i, k).deck) { found++; first ??= [i, k]; }
    }
    console.log(`hoists: ${found} of ${looked} cells, ${((performance.now() - t0) / looked).toFixed(1)} ms a cell`);
    if (!first) throw new Error('no hoist within 6 cells');
    return first;
  })();

  test("its names follow the ziplines' and end at the conjured", () => {
    expect(ZIP.to).toBe(ZIP.from + 8192);
    expect(HOIST.from).toBe(ZIP.to);
    expect(HOIST.to).toBe(524288);
  });

  test('a deck at the foot of a rise on dry, flat land and a counterweight beside it, each on an upright slider as long as the rise', () => {
    const { deck, weight, pins, none } = parts(...CELL);
    expect(none).toBeNull();
    const dp = pins.get(deck!)!, wp = pins.get(weight!)!, rise = dp.hi;
    console.log(`hoist of cell ${CELL}: ${rise.toFixed(1)} m up`);
    expect(rise).toBeGreaterThanOrEqual(HOIST.rise[0]);
    expect(rise).toBeLessThanOrEqual(HOIST.rise[1]);
    for (const [p, lo, hi] of [[dp, 0, rise], [wp, -rise, 0]] as const) {
      expect([p.slide, p.ax, p.ay, p.az, p.lo]).toEqual([true, 0, 1, 0, lo]);
      expect(p.hi).toBeCloseTo(hi, 9);
    }
    // (each resting on its land at its low end: the deck made there, the weight made at its high)
    for (const [b, up] of [[deck!, 0], [weight!, rise]] as const) {
      const foot = b.y - up - b.size * b.ay / 2, w = b.size * b.ax / 2, d = b.size * b.az / 2;
      let top = -Infinity;
      for (const [a, c] of [[-1, -1], [-1, 1], [1, -1], [1, 1], [0, 0]]) top = Math.max(top, E(b.x + a * w, b.z + c * d));
      expect(foot).toBeGreaterThanOrEqual(top);
      expect(foot - top).toBeLessThan(0.1);
      expect(E(b.x, b.z)).toBeGreaterThan(waterLevel(b.x, b.z, SEED) + 0.3);
    }
    expect(Math.hypot(weight!.x - deck!.x, weight!.z - deck!.z)).toBeCloseTo(HOIST.side, 6);
  });

  test('a level gangway from the top of the deck\'s rise to the land, clear of the land under it', () => {
    const { deck, gang, pins } = parts(...CELL);
    const rise = pins.get(deck!)!.hi, top = deck!.y + deck!.size * deck!.ay / 2 + rise;
    const g = gang!, half = g.size * g.ax / 2, thick = g.size * g.ay;
    expect(Math.abs(g.qx) + Math.abs(g.qz)).toBeLessThan(1e-9);
    expect(g.y + thick / 2).toBeCloseTo(top, 6);
    const [nx, , nz] = turned(g, [-half, 0, 0]), [fx, , fz] = turned(g, [half, 0, 0]);
    // (its near end at the deck's edge, its far end on the land)
    expect(Math.hypot(nx - deck!.x, nz - deck!.z)).toBeLessThan(deck!.size * deck!.ax / 2 + 0.1);
    expect(Math.hypot(fx - deck!.x, fz - deck!.z)).toBeGreaterThan(Math.hypot(nx - deck!.x, nz - deck!.z));
    expect(top - E(fx, fz)).toBeGreaterThanOrEqual(0);
    expect(top - E(fx, fz)).toBeLessThan(0.2);
    for (let t = 0.05; t < 0.85; t += 0.05) expect(E(nx + (fx - nx) * t, nz + (fz - nz) * t)).toBeLessThan(top - thick);
    expect(pins.get(g)!.hi - pins.get(g)!.lo).toBeLessThan(0.01);
  });

  test('a rope from the deck over two wheels above to the weight, as long as it is, the weight below its wheel', () => {
    const { deck, weight, ropes } = parts(...CELL);
    expect(ropes.length).toBe(1);
    const r = ropes[0];
    expect(r.a).toBe(deck!);
    expect(r.b).toBe(weight!);
    const pa = turned(deck!, r.pa), pb = turned(weight!, r.pb);
    expect(Math.hypot(r.fa[0] - pa[0], r.fa[2] - pa[2])).toBeLessThan(1e-6);
    expect(Math.hypot(r.fb[0] - pb[0], r.fb[2] - pb[2])).toBeLessThan(1e-6);
    expect(r.len).toBeCloseTo(r.fa[1] - pa[1] + r.fb[1] - pb[1], 6);
    expect(pb[1]).toBeLessThanOrEqual(r.fb[1] - 0.3);
    // (the deck at its top still under its wheel, with room for the hero)
    expect(r.fa[1] - pa[1]).toBeGreaterThan(HOIST.rise[0]);
  });

  /** A session at the lift's deck; run(n, h) steps it n frames, the hero (if any) standing on what is under them. */
  const atLift = async () => {
    const { deck: d0, pins, ropes } = parts(...CELL), wheel = ropes[0].fa[1], rise = pins.get(d0!)!.hi, x = d0!.x, z = d0!.z, y = E(x, z);
    resetRocks();
    const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), x, y, z);
    const run = async (n: number, h?: { x: number; y: number; z: number; vx: number; vy: number; vz: number; yaw: number; clinging: boolean; move: 'ground' }) => {
      for (let i = 0; i < n; i++) {
        if (h) h.y = Math.max(E(h.x, h.z), collideRocks(h, h.y, SEED, 0.35, 0.5, 1.7, HERO.walkSlope)) + PLAYER.groundBias;
        ses.frame(DT, x, y, z, h);
        for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') ses.stepRock(r, DT);
        await Promise.resolve();
      }
    };
    await run(60);
    const live = (n: number) => freeRocks().find((b) => b.tier === PROP_TIER && b.ix === cellName(HOIST, CELL[0]) && b.iz === CELL[1] * 8 + n)!;
    const deck = live(0), weight = live(1);
    expect(deck).toBeDefined();
    expect(weight).toBeDefined();
    const top = () => deck.y + deck.size * deck.ay / 2;
    const h = { x, y: top(), z, vx: 0, vy: 0, vz: 0, yaw: 0, clinging: false, move: 'ground' as const };
    return { ses, run, deck, weight, wheel, rise, low: deck.y, wlow: weight.y, top, h };
  };

  test('the action key on the deck sends it up its rise with the hero on it, the weight going down as far; held there, again it comes back down', async () => {
    const { ses, run, deck, weight, rise, low, wlow, top, h } = await atLift();
    await run(30, h);
    expect(deck.y - low).toBeLessThan(0.05);
    expect(ses.pull(h)).toBe(true);
    let was = low, steady = 0;
    const n = Math.ceil((rise / HOIST.speed + 2) / DT);
    for (let i = 0; i < n; i += 30) { await run(30, h); steady = Math.max(steady, (deck.y - was) / (30 * DT)); was = deck.y; }
    console.log(`hoist: ${rise.toFixed(2)} m rise, ${steady.toFixed(2)} m/s at most, ${(deck.y - low).toFixed(2)} m up, weight ${(wlow - weight.y).toFixed(2)} m down`);
    expect(deck.y - low).toBeCloseTo(rise, 1);
    expect(wlow - weight.y).toBeCloseTo(rise, 1);
    expect(steady).toBeLessThan(HOIST.speed * 1.3);
    expect(h.y).toBeCloseTo(top() + PLAYER.groundBias, 1);
    await run(60, h);
    expect(deck.y - low).toBeCloseTo(rise, 1);
    expect(ses.pull(h)).toBe(true);
    await run(n, h);
    expect(deck.y - low).toBeLessThan(0.05);
    expect(weight.y - wlow).toBeGreaterThan(-0.05);
    ses.dispose();
  });

  test('away from the lift the action key does nothing', async () => {
    const { ses, h } = await atLift();
    expect(ses.pull({ ...h, x: h.x + 30 })).toBe(false);
    ses.dispose();
  });

  test('a blade across its rope with the hero up there: the deck sinks to its foot (its motor alone cannot hold them), the weight drops to its own', async () => {
    const { ses, run, deck, weight, wheel, rise, low, wlow, h } = await atLift();
    await run(30, h);
    ses.pull(h);
    await run(Math.ceil((rise / HOIST.speed + 2) / DT), h);
    expect(deck.y - low).toBeCloseTo(rise, 1);
    // (a stroke 3 m off the rope misses it; one down through it between the two wheels cuts it)
    const mx = (deck.x + weight.x) / 2, mz = (deck.z + weight.z) / 2, l = Math.hypot(weight.x - deck.x, weight.z - deck.z);
    const px = -(weight.z - deck.z) / l * 3, pz = (weight.x - deck.x) / l * 3;
    expect(ses.cut(mx + px, wheel - 0.5, mz + pz, mx + px, wheel + 0.5, mz + pz)).toBe(false);
    expect(ses.cut(mx, wheel + 0.5, mz, mx, wheel - 0.5, mz)).toBe(true);
    await run(240, h);
    expect(deck.y - low).toBeLessThan(0.1);
    expect(weight.y - (wlow - rise)).toBeLessThan(0.1);
    expect(ses.pull(h)).toBe(false);
    ses.dispose();
  });

  test('cut, its rope hangs in two from the deck and the weight, as long as it was all told, none of it under the land', async () => {
    const { ses, run, deck, weight, wheel } = await atLift();
    const r = parts(...CELL).ropes[0];
    const mx = (deck.x + weight.x) / 2, mz = (deck.z + weight.z) / 2;
    expect(ses.cut(mx, wheel + 0.5, mz, mx, wheel - 0.5, mz)).toBe(true);
    await run(240);
    const a = chain(...turned(deck, r.pa)), b = chain(...turned(weight, r.pb)), all = r.len + Math.hypot(r.fb[0] - r.fa[0], r.fb[2] - r.fa[2]);
    let under = Infinity;
    for (const { p } of [a, b]) for (let i = 0; i < p.length; i += 3) under = Math.min(under, p[i + 1] - E(p[i], p[i + 2]));
    console.log(`a cut lift rope: ${a.len.toFixed(2)} m from the deck and ${b.len.toFixed(2)} m from the weight, of ${all.toFixed(2)} m, its lowest point ${under.toFixed(3)} m over the land`);
    expect(Math.min(a.len, b.len)).toBeGreaterThan(1);
    expect(Math.abs(a.len + b.len - all) / all).toBeLessThan(0.05);
    expect(under).toBeGreaterThan(-0.05);
    ses.dispose();
  });
});
