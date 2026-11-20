/**
 * Sliders and portcullises (docs/PHYSICS.md, "Portcullises"): the engine's slider joint, which lets a body move along
 * one line and nothing else, and a ruin's portcullis on one, held up while the pressure plate behind it is weighed.
 */
import { beforeAll, describe, expect, test } from 'bun:test';
import { elevation } from '../src/lib/terrainMath';
import { DEFAULT_SEED as SEED, PLAYER } from '../src/lib/constants';
import { stoneClass } from '../src/lib/combat/stones';
import { PROP_TIER } from '../src/lib/rocks/tiers';
import { addFree, freeRocks, looseBody, movedRock, resetRocks, type RockBody } from '../src/lib/rocks/field';
import { ruinSiteAt, type RuinSite } from '../src/lib/ruins';
import { PHYS, PhysicsWorld, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';
import { GATE, PORT, STANDARD } from '../src/lib/physics/props';

const DT = PHYS.dt, E = (x: number, z: number) => elevation(x, z, SEED, 0), S = new Float64Array(13);
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

describe('a slider', () => {
  /** A 1 × 1 × 0.2 m slab 1 m over a floor, on a slider to the world straight up, from 0 to 2 m of where it is. */
  const room = () => {
    const w = new PhysicsWorld(J, PLAYER.gravity);
    w.addBox(10, 0.5, 10, 0, -0.5, 0, 'static');
    const b = w.addBox(0.5, 0.5, 0.1, 0, 1.5, 0);
    return { w, b, j: w.joinSliderAt(-1, b, 0, 1, 0, 0, 2) };
  };
  const run = (w: PhysicsWorld, n: number, f?: () => void) => { for (let i = 0; i < n; i++) w.advance(DT, f); };

  test('holds the slab at its low limit against gravity, and it does not move aside or turn when shoved', () => {
    const { w, b, j } = room();
    run(w, 60, () => w.addForce(b, 4000, 0, 3000));
    w.read(b, S);
    expect(S[1]).toBeCloseTo(1.5, 2);
    expect(Math.abs(S[0])).toBeLessThan(0.01);
    expect(Math.abs(S[2])).toBeLessThan(0.01);
    expect(S[6]).toBeGreaterThan(0.9999);
    expect(w.angle(j)).toBeCloseTo(0, 2);
    w.dispose();
  });

  test('its motor drives the slab up to a place and holds it there; off, the slab drops back onto its low limit', () => {
    const { w, b, j } = room();
    // (the slab is 200 kg: 4400 N of weight here)
    w.motorTo(j, 1.5, 10000);
    run(w, 180);
    w.read(b, S);
    expect(w.angle(j)).toBeCloseTo(1.5, 2);
    expect(S[1]).toBeCloseTo(3, 2);
    expect(Math.abs(S[0]) + Math.abs(S[2])).toBeLessThan(0.01);
    w.motorTo(j, 0, 0);
    run(w, 120);
    w.read(b, S);
    expect(S[1]).toBeCloseTo(1.5, 2);
    w.dispose();
  });
});

// (a ruin 4.7 km from the gated one of physicsGates.test.ts whose gate is a portcullis; that one's stays leaves)
const PORTED: [number, number] = [22930.2, 23155.9];
const GATED: [number, number] = [18826.4, 20899.1];
type Hero = { x: number; y: number; z: number; yaw: number };

describe('a portcullis', () => {
  const ofGate = () => freeRocks().filter((b) => b.tier === PROP_TIER && b.ix >= GATE.from && b.ix < STANDARD.from);
  const portOf = () => ofGate().find((b) => b.ix >= PORT.from && (b.iz & 1) === 0)!;
  const plateOf = () => ofGate().find((b) => b.ix >= PORT.from && (b.iz & 1) === 1)!;
  const local = (s: RuinSite, x: number, z: number): [number, number] => {
    const yaw = s.boxes[0].yaw, cs = Math.cos(yaw), sn = Math.sin(yaw), dx = x - s.x, dz = z - s.z;
    return [cs * dx - sn * dz, sn * dx + cs * dz];
  };
  async function at(where: [number, number]): Promise<{ ses: PhysicsSession; site: RuinSite; run: (n: number, h?: Hero) => Promise<void> }> {
    resetRocks();
    const site = ruinSiteAt(...where, SEED)!;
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
  /** How far the portcullis stands over the platform (m: 0.05 down). */
  const raised = (b: RockBody, s: RuinSite) => b.y - b.size * b.ay / 2 - s.top;

  test('stands down between the gate’s pillars in place of its leaves, with a plate on the platform behind it', async () => {
    const { ses, site } = await at(PORTED);
    const b = portOf(), p = plateOf();
    expect(ofGate().filter((r) => r.ix < PORT.from).length).toBe(0);
    expect(b).toBeDefined();
    expect(p).toBeDefined();
    expect(raised(b, site)).toBeCloseTo(0.05, 1);
    expect(b.size * b.ay).toBeCloseTo(PORT.tall, 2);
    expect(Math.hypot(b.qx, b.qz)).toBeLessThan(0.01);
    expect(stoneClass(b)).toBe(0);
    expect(stoneClass(p)).toBe(0);
    const [ub, vb] = local(site, b.x, b.z), [up, vp] = local(site, p.x, p.z);
    expect(Math.abs(up - ub)).toBeLessThan(0.01);
    expect(vp - vb).toBeCloseTo(PORT.back, 1);
    expect(p.y - p.size * p.ay / 2).toBeCloseTo(site.top, 1);
    ses.dispose();
  });

  test('a ruin whose gate is leaves has no portcullis', async () => {
    const { ses } = await at(GATED);
    expect(ofGate().filter((r) => r.ix < PORT.from).length).toBe(2);
    expect(ofGate().filter((r) => r.ix >= PORT.from).length).toBe(0);
    ses.dispose();
  });

  test('the hero on the plate raises it and holds it up; stepping off, it drops back down', async () => {
    const { ses, site, run } = await at(PORTED);
    const b = portOf(), p = plateOf(), top = p.y + p.size * p.ay / 2;
    await run(180, { x: p.x, y: top + PLAYER.groundBias, z: p.z, yaw: 0 });
    console.log(`the hero on the plate: the portcullis ${raised(b, site).toFixed(2)} m up`);
    expect(raised(b, site)).toBeGreaterThan(PORT.lift - 0.1);
    await run(120, { x: p.x, y: top + PLAYER.groundBias, z: p.z, yaw: 0 });
    expect(raised(b, site)).toBeGreaterThan(PORT.lift - 0.1);
    const [u, v] = local(site, p.x, p.z), yaw = site.boxes[0].yaw, cs = Math.cos(yaw), sn = Math.sin(yaw), v2 = v + 2.5;
    await run(120, { x: site.x + cs * u + sn * v2, y: site.top + PLAYER.groundBias, z: site.z - sn * u + cs * v2, yaw: 0 });
    expect(raised(b, site)).toBeCloseTo(0.05, 1);
    ses.dispose();
  });

  test('a big crate left on the plate holds it up; a small one does not', async () => {
    for (const [size, up] of [[0.2, false], [0.8, true]] as const) {
      const { ses, site, run } = await at(PORTED);
      const p = plateOf(), c = looseBody(PROP_TIER, 7, 9001, 8, size, 1);
      c.x = p.x; c.z = p.z; c.y = p.y + 1; c.state = 'flying'; c.vx = 0; c.vy = 0; c.vz = 0;
      movedRock(c);
      addFree(c, SEED);
      await run(240);
      console.log(`a ${size} m crate on the plate: the portcullis ${raised(portOf(), site).toFixed(2)} m up`);
      if (up) expect(raised(portOf(), site)).toBeGreaterThan(PORT.lift - 0.1);
      else expect(raised(portOf(), site)).toBeLessThan(0.1);
      ses.dispose();
    }
  });
});
