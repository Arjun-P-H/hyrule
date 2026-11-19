/**
 * Ropes and rope bridges (docs/PHYSICS.md, "Rope bridges"): the engine's distance joint as a rope (never longer than
 * its length, slack when shorter), and planks hung on ropes across a river.
 */
import { beforeAll, describe, expect, test } from 'bun:test';
import { DEFAULT_SEED as SEED, HERO, PLAYER } from '../src/lib/constants';
import { elevation, surfaceAt } from '../src/lib/terrainMath';
import { stoneClass } from '../src/lib/combat/stones';
import { PROP_TIER } from '../src/lib/rocks/tiers';
import { collideRocks, freeRocks, resetRocks } from '../src/lib/rocks/field';
import { PHYS, PhysicsWorld, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';
import { ROPE, WHEEL } from '../src/lib/physics/props';

const DT = PHYS.dt, E = (x: number, z: number) => elevation(x, z, SEED, 0), S = new Float64Array(13);
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

describe('a rope', () => {
  /** A 0.5 m box (125 kg) whose top hangs from the world at (0, 8, 0) by a 3 m rope, made 0.25 m slack. */
  const room = () => {
    const w = new PhysicsWorld(J, PLAYER.gravity);
    const b = w.addBox(0.25, 0.25, 0.25, 0, 5, 0);
    return { w, b, j: w.joinRope(-1, b, 0, 8, 0, 0, 5.25, 0, 3) };
  };
  const run = (w: PhysicsWorld, n: number, f?: () => void) => { for (let i = 0; i < n; i++) w.advance(DT, f); };

  test('holds the box at its length under the anchor, and swung aside it stays on that length', () => {
    const { w, b, j } = room();
    expect(w.joined(j)).toBe(true);
    run(w, 120);
    w.read(b, S);
    expect(S[1]).toBeCloseTo(4.75, 1);
    expect(Math.hypot(S[0], S[2])).toBeLessThan(0.01);
    // (the rope is tied to the box's top, (0, 0.25, 0) turned with the box: pushed at its middle, the box tips)
    const tie = () => {
      const [x, y, z, s] = [S[3], S[4], S[5], S[6]], h = 0.25;
      return Math.hypot(S[0] + h * 2 * (x * y - s * z), S[1] + h * (1 - 2 * (x * x + z * z)) - 8, S[2] + h * 2 * (y * z + s * x));
    };
    let far = 0;
    run(w, 60, () => { w.addForce(b, 3000, 0, 0); w.read(b, S); far = Math.max(far, tie()); });
    w.read(b, S);
    expect(S[0]).toBeGreaterThan(1);
    expect(far).toBeLessThan(3.02);
    w.dispose();
  });

  test('is slack when shorter: thrown up, the box rises past where the rope at its length would hold it', () => {
    const { w, b } = room();
    run(w, 120);
    w.setVelocity(b, 0, 5, 0);
    let top = -Infinity;
    run(w, 30, () => { w.read(b, S); top = Math.max(top, S[1]); });
    expect(top).toBeGreaterThan(5.1);
    w.dispose();
  });
});

// (a narrow river with banks of a height: found by a scan over the finder)
const SPANNED: [number, number] = [1552.1, -3183.3];
type Hero = { x: number; y: number; z: number; vx: number; vz: number; yaw: number };

describe('a rope bridge', () => {
  const planks = () => freeRocks().filter((b) => b.tier === PROP_TIER && b.ix >= ROPE.from && b.ix < ROPE.to).sort((a, b) => a.iz - b.iz);
  async function at(where: [number, number]) {
    resetRocks();
    const [x, z] = where, y = E(x, z);
    const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), x, y, z);
    // (the hero stands on what collideRocks finds under it, as combat does: the session reads that record)
    const run = async (n: number, h?: Hero) => {
      for (let i = 0; i < n; i++) {
        if (h) h.y = Math.max(E(h.x, h.z), collideRocks(h, h.y, SEED, 0.35, 0.5, 1.7, HERO.walkSlope)) + PLAYER.groundBias;
        ses.frame(DT, x, y, z, h);
        for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') ses.stepRock(r, DT);
        await Promise.resolve();
      }
    };
    await run(1);
    const made = planks().map((b) => [b.x, b.y, b.z]);
    await run(119);
    return { ses, run, made };
  }

  test('spans the river: a row of planks over the water from bank to bank, none breakable or taken', async () => {
    const { ses, made } = await at(SPANNED);
    const ps = planks();
    expect(ps.length).toBeGreaterThanOrEqual(ROPE.span[0] / ROPE.pitch);
    expect(ps.length).toBe(made.length);
    let wet = 0;
    for (let k = 0; k < ps.length; k++) {
      const b = ps[k], [land, water] = surfaceAt(b.x, b.z, SEED, [0, 0]);
      if (water > land) { wet++; expect(b.y - b.size * b.ay / 2).toBeGreaterThan(water); }
      expect(stoneClass(b)).toBe(0);
      if (k) expect(Math.hypot(b.x - ps[k - 1].x, b.z - ps[k - 1].z)).toBeCloseTo(ROPE.pitch, 1);
    }
    expect(wet).toBeGreaterThan(ps.length / 2);
    // (clear of the river's water wheels: none within its rim and half a plank of a plank)
    for (const w of freeRocks().filter((r) => r.tier === PROP_TIER && r.ix >= WHEEL.from && r.ix < WHEEL.to))
      for (const b of ps) expect(Math.hypot(b.x - w.x, b.z - w.z)).toBeGreaterThan(WHEEL.r + ROPE.plank[2] / 2);
    ses.dispose();
  });

  test('settles where it was made: still, and no plank more than 0.15 m off its made place', async () => {
    const { ses, run, made } = await at(SPANNED);
    await run(180);
    const was = planks().map((b) => b.y);
    await run(60);
    const ps = planks();
    for (let k = 0; k < ps.length; k++) {
      expect(Math.abs(ps[k].y - was[k])).toBeLessThan(0.01);
      expect(Math.hypot(ps[k].x - made[k][0], ps[k].y - made[k][1], ps[k].z - made[k][2])).toBeLessThan(0.15);
    }
    ses.dispose();
  });

  test('the hero on its middle plank dips it, and stepping off, it rises back', async () => {
    const { ses, run } = await at(SPANNED);
    await run(60);
    const ps = planks(), m = ps[ps.length >> 1], y0 = m.y, top = () => m.y + m.size * m.ay / 2;
    await run(180, { x: m.x, y: top(), z: m.z, vx: 0, vz: 0, yaw: 0 });
    const dip = y0 - m.y;
    console.log(`the hero on the middle plank of ${ps.length}: it dips ${dip.toFixed(3)} m`);
    // (the LRA ropes hold the chain near its rest length: 70 kg dips it ~0.015 m, measured)
    expect(dip).toBeGreaterThan(0.01);
    const [a] = ps, b = ps[ps.length - 1], ux = (a.x - b.x) / Math.hypot(a.x - b.x, a.z - b.z), uz = (a.z - b.z) / Math.hypot(a.x - b.x, a.z - b.z);
    const bx = a.x + ux * 2, bz = a.z + uz * 2;
    await run(180, { x: bx, y: E(bx, bz), z: bz, vx: 0, vz: 0, yaw: 0 });
    // (back up at least where it was: the bridge is still easing up to its rest a few cm, so not to it exactly)
    expect(m.y).toBeGreaterThan(y0 - 0.005);
    ses.dispose();
  });
});
