/**
 * Gears and lifts (docs/PHYSICS.md, "Lifts"): the engine's gear joint (two hinges turning together at a ratio), its
 * rack and pinion (a hinge's turning slides a slider), a joint switched off and on (a clutch); and a lift beside a
 * water wheel: the wheel's turning, through a clutch and a gear, winds a drum that raises a platform.
 */
import { beforeAll, describe, expect, test } from 'bun:test';
import { DEFAULT_SEED as SEED, HERO, PLAYER } from '../src/lib/constants';
import { elevation, lastFlow, surfaceAt } from '../src/lib/terrainMath';
import { stoneClass } from '../src/lib/combat/stones';
import { PROP_TIER } from '../src/lib/rocks/tiers';
import { collideRocks, freeRocks, resetRocks, ropeLines, type RockBody } from '../src/lib/rocks/field';
import { PHYS, PhysicsWorld, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';
import { LIFT, Props, WHEEL, cellName } from '../src/lib/physics/props';

const DT = PHYS.dt;
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });
const run = (w: PhysicsWorld, n: number) => { for (let i = 0; i < n; i++) w.advance(DT); };

describe('a gear', () => {
  /** Two barrels in the air, each on its own hinge to the world about z; the first driven at 1 rad/s. */
  const room = () => {
    const w = new PhysicsWorld(J, PLAYER.gravity);
    const a = w.addBox(0.3, 0.3, 0.1, 0, 5, 0), b = w.addBox(0.1, 0.1, 0.1, 2, 5, 0);
    const ja = w.joinHingeAt(-1, a, 0, 5, 0, 0, 0, 1, -Math.PI, Math.PI), jb = w.joinHingeAt(-1, b, 2, 5, 0, 0, 0, 1, -Math.PI, Math.PI);
    return { w, ja, jb };
  };

  test('turns the second hinge `ratio` times as far as the first, the other way (meshed teeth)', () => {
    const { w, ja, jb } = room();
    const g = w.joinGear(ja, jb, 3);
    expect(w.joined(g)).toBe(true);
    w.motor(ja, 0.5, 1e4);
    run(w, 30);
    expect(w.angle(ja)).toBeGreaterThan(0.2);
    expect(w.angle(jb)).toBeCloseTo(-3 * w.angle(ja), 1);
    w.dispose();
  });

  test('holds its ratio over many turns (each hinge passing ±π again and again)', () => {
    const { w, ja, jb } = room();
    w.joinGear(ja, jb, 4);
    w.motor(ja, 2, 1e4);
    // (the turns summed from step to step: a hinge's angle wraps at ±π)
    const wrap = (d: number) => d - 2 * Math.PI * Math.round(d / (2 * Math.PI));
    let ta = 0, tb = 0, pa = 0, pb = 0;
    for (let i = 0; i < 300; i++) {
      w.advance(DT);
      const a = w.angle(ja), b = w.angle(jb);
      ta += wrap(a - pa); tb += wrap(b - pb); pa = a; pb = b;
    }
    expect(ta).toBeGreaterThan(9);
    expect(tb / ta).toBeCloseTo(-4, 1);
    w.dispose();
  });

  test('a negative ratio turns it the same way (a chain), and a hinge gone takes its gear with it', () => {
    const { w, ja, jb } = room();
    const g = w.joinGear(ja, jb, -2);
    w.motor(ja, 0.5, 1e4);
    run(w, 30);
    expect(w.angle(jb)).toBeCloseTo(2 * w.angle(ja), 1);
    w.unjoin(ja);
    expect(w.joined(g)).toBe(false);
    w.dispose();
  });
});

describe('a rack and pinion', () => {
  /** A barrel on a hinge about z, and a 50 kg box on a slider up the world's y from 0 to 3 m. */
  const room = () => {
    const w = new PhysicsWorld(J, PLAYER.gravity);
    const p = w.addBox(0.2, 0.2, 0.1, 0, 5, 0), r = w.addBox(0.3, 0.1, 0.3, 2, 1, 0);
    const jp = w.joinHingeAt(-1, p, 0, 5, 0, 0, 0, 1, -Math.PI, Math.PI), jr = w.joinSliderAt(-1, r, 0, 1, 0, 0, 3);
    return { w, jp, jr };
  };

  test('slides the slider `pitch` m for each rad the hinge turns, lifting the box against its weight', () => {
    const { w, jp, jr } = room();
    w.joinRack(jp, jr, 0.25);
    w.motor(jp, 2, 1e4);
    run(w, 60);
    expect(w.angle(jp)).toBeGreaterThan(1.5);
    expect(w.angle(jr)).toBeCloseTo(0.25 * w.angle(jp), 1);
    w.dispose();
  });

  test('switched off it holds nothing (the box drops back), switched on it drives again', () => {
    const { w, jp, jr } = room();
    const k = w.joinRack(jp, jr, 0.25);
    w.motor(jp, 2, 1e4);
    run(w, 60);
    const up = w.angle(jr);
    w.enable(k, false);
    w.motor(jp, 0, 0);
    run(w, 60);
    expect(w.angle(jr)).toBeLessThan(0.05);
    expect(up).toBeGreaterThan(0.3);
    w.enable(k, true);
    w.motor(jp, 2, 1e4);
    const a0 = w.angle(jp);
    run(w, 30);
    expect(w.angle(jr)).toBeGreaterThan(0.1);
    expect(w.angle(jp) - a0).toBeGreaterThan(0.5);
    w.dispose();
  });
});

describe('a lift beside a water wheel', () => {
  const E = (x: number, z: number) => elevation(x, z, SEED, 0), OUT: [number, number] = [0, 0];
  /** The first wheel cell with a lift (rows of cells out from the origin's). */
  const CELL = ((): [number, number] => {
    for (let r = 0; r <= 24; r++) for (let i = 0; i <= r; i++) for (let k = -r; k <= r; k++) {
      if (Math.max(i, Math.abs(k)) !== r) continue;
      resetRocks();
      if (new Props(SEED).ofCell(cellName(LIFT, i), 2 * k + 1)) return [i, k];
    }
    throw new Error('no lift within 24 cells');
  })();
  const parts = () => {
    resetRocks();
    const p = new Props(SEED), deck = p.ofCell(cellName(LIFT, CELL[0]), 2 * CELL[1] + 1)!;
    return { wheel: p.ofCell(cellName(WHEEL, CELL[0]), CELL[1])!, drum: p.ofCell(cellName(LIFT, CELL[0]), 2 * CELL[1])!, deck };
  };
  /** A body's own y axis in the world (a barrel's axle). */
  const axle = (b: RockBody): [number, number, number] => {
    const { qx: x, qy: y, qz: z, qw: w } = b;
    return [2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x)];
  };

  test("stands on the bank along the wheel's axle: a drum turning about the same axle, a platform beyond it on dry land", () => {
    const { wheel, drum, deck } = parts(), a = axle(wheel), d = axle(drum);
    console.log(`lift of wheel cell ${CELL}: drum ${Math.hypot(drum.x - wheel.x, drum.z - wheel.z).toFixed(1)} m from the wheel`);
    // (the drum's axle is the wheel's, and it stands on it, off the river)
    expect(Math.abs(a[0] * d[0] + a[2] * d[2])).toBeGreaterThan(1 - 1e-6);
    expect(Math.abs((drum.x - wheel.x) * a[2] - (drum.z - wheel.z) * a[0])).toBeLessThan(1e-6);
    for (const b of [drum, deck]) {
      const [land, water] = surfaceAt(b.x, b.z, SEED, OUT);
      expect(land).toBeGreaterThan(water);
      expect(stoneClass(b)).toBe(0);
    }
    expect(0.4 * drum.size * drum.ax).toBeCloseTo(LIFT.r, 3);
    expect(drum.y - LIFT.r).toBeGreaterThan(E(drum.x, drum.z));
    // (the platform's top within reach of the drum, as a lever is: the clutch is worked from it)
    expect(Math.hypot(deck.x - drum.x, deck.z - drum.z)).toBeLessThan(1.6);
    expect(deck.y - deck.size * deck.ay / 2).toBeGreaterThanOrEqual(E(deck.x, deck.z) - 1e-6);
  });

  test('the clutch thrown, the river raises the hero on the platform to the top; thrown back, it lowers them', async () => {
    const { deck: d0 } = parts(), x = d0.x, z = d0.z, y = E(x, z);
    resetRocks();
    const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), x, y, z);
    const run = async (n: number, h?: { x: number; y: number; z: number; vx: number; vz: number; yaw: number }) => {
      for (let i = 0; i < n; i++) {
        if (h) h.y = Math.max(E(h.x, h.z), collideRocks(h, h.y, SEED, 0.35, 0.5, 1.7, HERO.walkSlope)) + PLAYER.groundBias;
        ses.frame(DT, x, y, z, h);
        for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') ses.stepRock(r, DT);
        await Promise.resolve();
      }
    };
    await run(60);
    const deck = freeRocks().find((b) => b.tier === PROP_TIER && b.ix === cellName(LIFT, CELL[0]) && b.iz === 2 * CELL[1] + 1)!;
    const wheel = freeRocks().find((b) => b.tier === PROP_TIER && b.ix === cellName(WHEEL, CELL[0]) && b.iz === CELL[1])!;
    expect(deck).toBeDefined();
    // (its rope drawn: from the drum's rim, on top, down to the platform's near edge)
    const drum = freeRocks().find((b) => b.tier === PROP_TIER && b.ix === cellName(LIFT, CELL[0]) && b.iz === 2 * CELL[1])!;
    const rope = Array.from({ length: ropeLines.length / 6 }, (_, i) => ropeLines.slice(i * 6, i * 6 + 6))
      .find((s) => Math.hypot(s[0] - drum.x, s[1] - drum.y, s[2] - drum.z) < LIFT.r * 1.5);
    expect(rope).toBeDefined();
    expect(rope![1]).toBeCloseTo(drum.y + LIFT.r, 3);
    expect(Math.hypot(rope![3] - deck.x, rope![5] - deck.z)).toBeCloseTo(LIFT.deck[0] / 2, 3);
    const top = () => deck.y + deck.size * deck.ay / 2, low = deck.y, h = { x, y: top(), z, vx: 0, vz: 0, yaw: 0 };
    await run(30, h);
    expect(ses.pull(h)).toBe(true);
    surfaceAt(wheel.x, wheel.z, SEED, OUT);
    // (the platform rises at the drum's rim speed: the wheel's at the river's, times the gear's)
    const rate = (lastFlow()[2] / (WHEEL.r - WHEEL.dip / 2)) * LIFT.ratio * LIFT.r, n = Math.ceil((LIFT.rise / rate + 3) / DT);
    let was = low, steady = 0;
    for (let i = 0; i < n; i += 30) { await run(30, h); steady = Math.max(steady, (deck.y - was) / (30 * DT)); was = deck.y; }
    console.log(`the lift: ${rate.toFixed(2)} m/s wanted, ${steady.toFixed(2)} m/s at most, ${(deck.y - low).toFixed(2)} m up after ${(n * DT).toFixed(1)} s`);
    expect(deck.y - low).toBeCloseTo(LIFT.rise, 1);
    expect(h.y).toBeCloseTo(top() + PLAYER.groundBias, 1);
    expect(steady).toBeLessThan(rate * 1.3);
    // (held at the top: the wheel stopped there, its motor holding it)
    await run(60, h);
    expect(deck.y - low).toBeCloseTo(LIFT.rise, 1);
    expect(ses.pull(h)).toBe(true);
    await run(Math.ceil((LIFT.rise / LIFT.down + 2) / DT), h);
    expect(deck.y - low).toBeLessThan(0.05);
    expect(h.y).toBeCloseTo(top() + PLAYER.groundBias, 1);
    ses.dispose();
  });
});
