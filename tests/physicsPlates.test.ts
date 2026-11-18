/**
 * Sensors and pressure plates (docs/PHYSICS.md, "Pressure plates"): the engine's sensor bodies, which feel what is in
 * them and hold nothing up, and a plate on the land beside each drawbridge whose weight lowers the deck.
 */
import { beforeAll, describe, expect, test } from 'bun:test';
import { elevation } from '../src/lib/terrainMath';
import { DEFAULT_SEED as SEED, PLAYER } from '../src/lib/constants';
import { PROP_TIER } from '../src/lib/rocks/tiers';
import { addFree, freeRocks, looseBody, movedRock, resetRocks, type RockBody } from '../src/lib/rocks/field';
import { ruinSiteAt, type RuinSite } from '../src/lib/ruins';
import { PHYS, PhysicsWorld, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';
import { DRAW, PLATE } from '../src/lib/physics/props';

const DT = PHYS.dt, E = (x: number, z: number) => elevation(x, z, SEED, 0), S = new Float64Array(13);
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

describe('a sensor', () => {
  /** A world with a floor whose top is y = 0 and a sensor 1 × 0.3 × 1 m from 0.05 under it. */
  const room = () => {
    const w = new PhysicsWorld(J, PLAYER.gravity);
    w.addBox(10, 0.5, 10, 0, -0.5, 0, 'static');
    return { w, s: w.addSensor(0.5, 0.15, 0.5, 0, 0.1, 0) };
  };

  test('feels a crate that falls through it onto the floor, still once it sleeps, and no more once it is gone', () => {
    const { w, s } = room();
    const c = w.addBox(0.2, 0.2, 0.2, 0, 1, 0);
    for (let i = 0; i < 300; i++) {
      w.advance(DT);
      for (let k = 0; k < w.contacts.length; k += 6) expect([w.contacts[k], w.contacts[k + 1]]).not.toContain(s);
    }
    w.read(c, S);
    expect(S[1]).toBeCloseTo(0.2, 1);
    expect(w.isActive(c)).toBe(false);
    expect([...w.touching(s)]).toEqual([c]);
    w.remove(c);
    w.advance(DT);
    expect(w.touching(s).size).toBe(0);
    w.dispose();
  });

  test('feels a capsule walked into it, and lets it go when it walks out', () => {
    const { w, s } = room();
    const a = w.addActor(0.55, 0.35, 3, 0.9, 0);
    const felt: boolean[] = [];
    for (const x of [3, 2, 1, 0.4, 0, 0, 1, 2, 3]) {
      for (let i = 0; i < 10; i++) w.advance(DT, () => w.moveKinematic(a, x, 0.9, 0));
      felt.push(w.touching(s).has(a));
    }
    expect(felt).toEqual([false, false, false, true, true, true, false, false, false]);
    w.dispose();
  });
});

// (its platform's −u end stands 1.02 m over the land 2.6 m out, as in physicsBridges.test.ts)
const BRIDGED: [number, number] = [16014.7, 20969.5];
type Hero = { x: number; y: number; z: number; yaw: number };

describe('a pressure plate', () => {
  const parts = () => freeRocks().filter((b) => b.tier === PROP_TIER && b.ix >= DRAW.from && b.ix < DRAW.from + 65536);
  const deckOf = () => parts().find((b) => b.ix < PLATE.from && (b.iz & 1) === 0)!;
  const plateOf = () => parts().find((b) => b.ix >= PLATE.from)!;
  const upright = (b: RockBody) => 1 - 2 * (b.qx * b.qx + b.qz * b.qz);
  const local = (s: RuinSite, x: number, z: number): [number, number] => {
    const yaw = s.boxes[0].yaw, cs = Math.cos(yaw), sn = Math.sin(yaw), dx = x - s.x, dz = z - s.z;
    return [cs * dx - sn * dz, sn * dx + cs * dz];
  };
  async function at(): Promise<{ ses: PhysicsSession; site: RuinSite; run: (n: number, h?: Hero) => Promise<void> }> {
    resetRocks();
    const site = ruinSiteAt(...BRIDGED, SEED)!;
    const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), site.x, site.top, site.z);
    const run = async (n: number, h?: Hero) => {
      for (let i = 0; i < n; i++) {
        ses.frame(DT, site.x, site.top, site.z, h);
        for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') ses.stepRock(r, DT);
        await Promise.resolve();
      }
    };
    await run(120);
    return { ses, site, run };
  }
  /** A crate of `size` m made in the air over the plate, falling onto it. */
  const dropOn = (p: RockBody, size: number) => {
    const c = looseBody(PROP_TIER, 7, 9001, 8, size, 1);
    c.x = p.x + 0.1; c.z = p.z - 0.1; c.y = p.y + 1; c.state = 'flying'; c.vx = 0; c.vy = 0; c.vz = 0;
    movedRock(c);
    addFree(c, SEED);
    return c;
  };

  test('lies level on the land beside where the drawbridge’s deck comes down, clear of it', async () => {
    const { ses, site } = await at();
    const p = plateOf(), hx = site.boxes[0].hx;
    expect(p).toBeDefined();
    const [u, v] = local(site, p.x, p.z);
    expect(u).toBeLessThan(-hx - 0.8);
    expect(Math.abs(v)).toBeGreaterThan(DRAW.deck[2] / 2 + 0.4);
    expect(upright(p)).toBeGreaterThan(0.999);
    expect(p.y - p.size * p.ay / 2).toBeGreaterThan(E(p.x, p.z) - 0.02);
    expect(p.y - p.size * p.ay / 2).toBeLessThan(E(p.x, p.z) + 0.2);
    ses.dispose();
  });

  test('the hero stepping onto it lowers the deck; standing on, it stays down; standing beside it, nothing', async () => {
    const { ses, run } = await at();
    const p = plateOf(), d = deckOf(), top = p.y + p.size * p.ay / 2;
    await run(120, { x: p.x + 2.5, y: E(p.x + 2.5, p.z) + PLAYER.groundBias, z: p.z, yaw: 0 });
    expect(upright(d)).toBeGreaterThan(0.99);
    await run(240, { x: p.x, y: top + PLAYER.groundBias, z: p.z, yaw: 0 });
    console.log(`the hero on the plate: the deck's upright ${upright(d).toFixed(3)} (1 standing, 0 flat)`);
    expect(upright(d)).toBeLessThan(0.5);
    ses.dispose();
  });

  test('a crate dropped on it lowers the deck; a small one does not', async () => {
    {
      const { ses, run } = await at();
      dropOn(plateOf(), 0.2);
      await run(240);
      expect(upright(deckOf())).toBeGreaterThan(0.99);
      ses.dispose();
    }
    {
      const { ses, run } = await at();
      dropOn(plateOf(), 0.8);
      await run(240);
      console.log(`a 0.8 m crate on the plate: the deck's upright ${upright(deckOf()).toFixed(3)}`);
      expect(upright(deckOf())).toBeLessThan(0.5);
      ses.dispose();
    }
  });

  test('the lever still raises the deck the plate lowered, while the weight stays on it', async () => {
    const { ses, site, run } = await at();
    dropOn(plateOf(), 0.8);
    await run(240);
    const l = parts().find((b) => b.ix < PLATE.from && (b.iz & 1) === 1)!;
    expect(ses.pull({ x: l.x + 0.8, y: site.top + PLAYER.groundBias, z: l.z, yaw: 0 })).toBe(true);
    await run(240);
    expect(upright(deckOf())).toBeGreaterThan(0.99);
    ses.dispose();
  });
});
