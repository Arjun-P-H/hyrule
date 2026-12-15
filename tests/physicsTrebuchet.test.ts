/**
 * Trebuchets (docs/PHYSICS.md, "Trebuchets"): a counterweight trebuchet stands near each camp, facing it; its arm is
 * one compound body (a beam and a counterweight box) hinged on its frame, held cocked by a rope. The action key beside
 * it (or a blade through the rope) lets it go: the arm swings and slings a stone at the camp.
 */
import { beforeAll, describe, expect, test } from 'bun:test';
import { DEFAULT_SEED as SEED } from '../src/lib/constants';
import { spawnCamp } from '../src/lib/combat/foes';
import { elevation, slope, waterLevel } from '../src/lib/terrainMath';
import { CHUNK_SIZE } from '../src/lib/constants';
import { createRockFrame, freeRocks, packRocks, piecesDrawn, resetRocks, ropeLines, type RockBody } from '../src/lib/rocks/field';
import { ROCK_KINDS } from '../src/lib/rocks/models';
import { PROP_TIER } from '../src/lib/rocks/tiers';
import { PHYS, loadJolt, sampleWindow, type JoltModule, type PhysicsWorld } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';
import { TREB, trebuchetOf, trebuchetSites } from '../src/lib/physics/trebuchets';

const DT = PHYS.dt, E = (x: number, z: number) => elevation(x, z, SEED, 0);
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

const camp = spawnCamp(SEED)!;
const site = trebuchetOf(camp, SEED)!;
/** The engine's own body count. */
const engine = (w: PhysicsWorld) => (w as unknown as { sys: { GetNumBodies(): number } }).sys.GetNumBodies();
/** A stone the trebuchet slung (by its name). */
const slung = () => freeRocks().filter((b) => b.tier === 1 && b.ix === TREB.name);
/** The stone drawn in the cup (piecesDrawn: 11 numbers a piece, the last its kind, 1 a stone). */
const cupStone = () => { for (let k = 0; k + 10 < piecesDrawn.length; k += 11) if (piecesDrawn[k + 10] === 1) return [piecesDrawn[k], piecesDrawn[k + 1], piecesDrawn[k + 2]]; return null; };

describe('a trebuchet site', () => {
  test('stands 26 to 34 m from its camp on dry land that is near level under its whole base, facing the camp', () => {
    expect(site).not.toBeNull();
    const d = Math.hypot(camp.x - site.x, camp.z - site.z);
    expect(TREB.far.some((f) => Math.abs(d - f) < 1e-6)).toBe(true);
    expect(Math.hypot(site.fx, site.fz)).toBeCloseTo(1, 9);
    expect(((camp.x - site.x) * site.fx + (camp.z - site.z) * site.fz) / d).toBeCloseTo(1, 9);
    // (its base's ends and between: dry, none steep, within TREB.uneven of each other; built on the highest)
    const hs = TREB.along.map((u) => {
      const x = site.x + site.fx * u, z = site.z + site.fz * u, e = E(x, z);
      expect(e).toBeGreaterThan(waterLevel(x, z, SEED) + 0.3);
      expect(slope(x, z, SEED)).toBeLessThanOrEqual(TREB.slope);
      return e;
    });
    expect(TREB.along[0] as number).toBe(-TREB.base[0]);
    expect(TREB.along.at(-1)).toBe(TREB.base[1]);
    expect(Math.max(...hs) - Math.min(...hs)).toBeLessThanOrEqual(TREB.uneven);
    expect(site.land).toBeCloseTo(Math.max(...hs), 6);
  });

  test('is found near its camp and not far from it', () => {
    expect(trebuchetSites(camp.x, camp.z, 40, SEED, []).some((s) => s.key === site.key)).toBe(true);
    expect(trebuchetSites(site.x + 500, site.z, 40, SEED, []).some((s) => s.key === site.key)).toBe(false);
  });
});

describe('a trebuchet in play', () => {
  /** A session at the trebuchet; run(n) steps it n frames, the hero at (hx, hz), slung stones flying on. */
  const at = async () => {
    resetRocks();
    const x = site.x - site.fx * 2 + site.fz * 1.5, z = site.z - site.fz * 2 - site.fx * 1.5, y = E(x, z);
    const h = { x, y, z, yaw: 0 };
    const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), x, y, z);
    const run = async (n: number, until?: () => boolean) => {
      for (let i = 0; i < n; i++) {
        ses.frame(DT, h.x, h.y, h.z, h);
        for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') ses.stepRock(r, DT);
        await Promise.resolve();
        if (until?.()) return i + 1;
      }
      return n;
    };
    await run(60);
    return { ses, run, h };
  };
  /** Flies stone b on till it lies still (or 6 s): where it came down. */
  const land = async (run: (n: number, u?: () => boolean) => Promise<number>, b: RockBody) => {
    let down: number[] | null = null;
    await run(360, () => {
      if (!down && b.state !== 'flying') down = [b.x, b.y, b.z];
      return down !== null;
    });
    return down ?? [b.x, b.y, b.z];
  };

  test('comes into play cocked, a stone in its cup behind it, low, and its hold rope drawn', async () => {
    const { ses } = await at();
    const s = cupStone();
    expect(s).not.toBeNull();
    const back = (s![0] - site.x) * site.fx + (s![2] - site.z) * site.fz;
    console.log(`cup stone ${back.toFixed(2)} m along, ${(s![1] - site.land).toFixed(2)} m up`);
    expect(back).toBeLessThan(-3);
    expect(s![1] - site.land).toBeLessThan(1.5);
    expect(slung().length).toBe(0);
    // (the frame's four beams, the arm's two, the stone: those within 6 m of its foot, the camp's pot being drawn too)
    let near = 0;
    for (let k = 0; k + 10 < piecesDrawn.length; k += 11) if (Math.hypot(piecesDrawn[k] - site.x, piecesDrawn[k + 2] - site.z) < 6) near++;
    expect(near).toBe(7);
    expect(ropeLines.length).toBeGreaterThanOrEqual(6);
    ses.dispose();
  });

  /** The trebuchet's arm in the engine: its handle and its mass now. */
  const armOf = (ses: PhysicsSession) => {
    const t = [...(ses as unknown as { trebs: { built: Map<string, { arm: number }> } }).trebs.built.values()][0];
    return { h: t.arm, kg: ses.world.mass(t.arm) };
  };
  const STONE_KG = TREB.shot * 4 / 3 * Math.PI * (TREB.size / 2) ** 3;

  test("its stone is part of its arm: the arm weighs it while loaded, and that much less once it is slung; loaded again, it weighs it again", async () => {
    const { ses, run, h } = await at();
    const loaded = armOf(ses).kg;
    ses.pull(h);
    await run(120, () => slung().length > 0);
    const empty = armOf(ses).kg;
    const stone = (ses as unknown as { rocks: { handle(b: RockBody): number | undefined } }).rocks.handle(slung()[0]);
    console.log(`arm ${loaded.toFixed(1)} kg loaded, ${empty.toFixed(1)} kg once it threw; the slung stone's own body ${stone === undefined ? '(none yet)' : ses.world.mass(stone).toFixed(1) + ' kg'}`);
    expect(loaded - empty).toBeCloseTo(STONE_KG, 0);
    ses.pull(h);
    await run(600, () => cupStone() !== null);
    expect(armOf(ses).kg).toBeCloseTo(loaded, 0);
    ses.dispose();
  });

  test('the stone in its cup is solid: a ray from above meets its top', async () => {
    const { ses } = await at();
    const s = cupStone()!;
    expect(ses.world.rayDown(s[0], s[1] + 3, s[2], 3)).toBeCloseTo(s[1] + TREB.size / 2, 2);
    ses.dispose();
  });

  test('the action key from too far does nothing', async () => {
    const { ses, h } = await at();
    expect(ses.pull({ ...h, x: site.x + site.fz * 8, z: site.z - site.fx * 8 })).toBe(false);
    ses.dispose();
  });

  test('the action key beside it lets it go: the arm swings and slings its stone at the camp, about 30 m', async () => {
    const { ses, run, h } = await at();
    expect(ses.pull(h)).toBe(true);
    const n = await run(120, () => slung().length > 0);
    const b = slung()[0];
    expect(b).toBeDefined();
    expect(b.state).toBe('flying');
    expect(cupStone()).toBeNull();
    const speed = Math.hypot(b.vx, b.vy, b.vz), up = b.vy / speed;
    const [lx, , lz] = await land(run, b);
    const along = (lx - site.x) * site.fx + (lz - site.z) * site.fz, aside = (lx - site.x) * site.fz - (lz - site.z) * site.fx;
    console.log(`let go after ${n} frames at ${speed.toFixed(1)} m/s, ${(Math.asin(up) * 180 / Math.PI).toFixed(0)}° up; came down ${along.toFixed(1)} m on, ${aside.toFixed(2)} m aside (camp at ${Math.hypot(camp.x - site.x, camp.z - site.z).toFixed(0)})`);
    expect(up).toBeGreaterThan(0.4);
    expect(along).toBeGreaterThan(20);
    expect(along).toBeLessThan(45);
    expect(Math.abs(aside)).toBeLessThan(3);
    ses.dispose();
  });

  test('a blade through its hold rope lets it go too', async () => {
    const { ses, run } = await at();
    // (knee high, as a blade's stroke is, across the rope under the long end: just behind the base's back end)
    const u = -TREB.base[0] + 0.15, x = site.x + site.fx * u, z = site.z + site.fz * u, y = site.land + 0.3;
    expect(ses.cut(x - site.fz * 1.5, y, z + site.fx * 1.5, x + site.fz * 1.5, y, z - site.fx * 1.5)).toBe(true);
    await run(120, () => slung().length > 0);
    expect(slung().length).toBe(1);
    ses.dispose();
  });

  test('the action key once more winds it back and loads it again; it slings a second stone', async () => {
    const { ses, run, h } = await at();
    ses.pull(h);
    await run(120, () => slung().length > 0);
    expect(ses.pull(h)).toBe(true);
    const n = await run(600, () => cupStone() !== null);
    console.log(`wound back and loaded in ${(n * DT).toFixed(2)} s`);
    expect(cupStone()).not.toBeNull();
    // (cocked as it was)
    const s = cupStone()!;
    expect((s[0] - site.x) * site.fx + (s[2] - site.z) * site.fz).toBeLessThan(-3);
    // (left to stand, it holds)
    await run(120);
    expect(slung().length).toBe(1);
    expect(cupStone()).not.toBeNull();
    expect(ses.pull(h)).toBe(true);
    await run(120, () => slung().length > 1);
    expect(slung().length).toBe(2);
    ses.dispose();
  });

  test('once the hero is far off it leaves the world, and the engine holds what it did before', async () => {
    resetRocks();
    const fx = site.x + 1000, fy = E(fx, site.z);
    const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), fx, fy, site.z);
    for (let i = 0; i < 5; i++) { ses.frame(DT, fx, fy, site.z); await Promise.resolve(); }
    const before = engine(ses.world);
    for (let i = 0; i < 5; i++) { ses.frame(DT, site.x, site.land, site.z); await Promise.resolve(); }
    expect(engine(ses.world)).toBeGreaterThanOrEqual(before + 2);
    expect(piecesDrawn.length).toBeGreaterThan(0);
    for (let i = 0; i < 5; i++) { ses.frame(DT, fx, fy, site.z); await Promise.resolve(); }
    expect(piecesDrawn.length).toBe(0);
    ses.dispose();
    expect(piecesDrawn.length).toBe(0);
  });

  test('kept as left (docs/PHYSICS.md, "Kept as left"): once it has thrown, left till it leaves the world, it comes back as it was left: empty, untied, its arm swinging on where it was', async () => {
    // (thrown, and its arm let swing on 10 s: a beam of 8.6 t on a rubbed axle, it still swings then)
    const thrown = async () => {
      const o = await at();
      o.ses.pull(o.h);
      await o.run(120, () => slung().length > 0);
      await o.run(600);
      return o;
    };
    const arm = (ses: PhysicsSession) => Float64Array.from(ses.world.read(armOf(ses).h, new Float64Array(13)));
    // (one that stays: where its arm is 5 frames on)
    const twin = await thrown();
    const swing = Math.hypot(...arm(twin.ses).subarray(10, 13));
    await twin.run(5);
    const T = arm(twin.ses);
    twin.ses.dispose();
    // (one left for 5 frames, then 5 frames back: the frame it is taken down in, it is not stepped; the frame it comes
    // back in, it is: so it too is 5 frames on)
    const { ses, run, h } = await thrown();
    const empty = armOf(ses).kg, x0 = h.x;
    expect(cupStone()).toBeNull();
    h.x = x0 + 1000;
    await run(5);
    expect(piecesDrawn.length).toBe(0);
    h.x = x0;
    await run(5);
    const B = arm(ses), kg = armOf(ses).kg;
    // (the turn between the two: 2 asin of the vector part of T's inverse times B; 2 acos of the dot product reads
    // 0.05 deg between two quaternions the same to the last bit, as rounding leaves it just under 1)
    const vx = T[6] * B[3] - B[6] * T[3] - (T[4] * B[5] - T[5] * B[4]), vy = T[6] * B[4] - B[6] * T[4] - (T[5] * B[3] - T[3] * B[5]), vz = T[6] * B[5] - B[6] * T[5] - (T[3] * B[4] - T[4] * B[3]);
    const off = Math.hypot(B[0] - T[0], B[1] - T[1], B[2] - T[2]), turned = 2 * Math.asin(Math.min(1, Math.hypot(vx, vy, vz)));
    console.log(`swinging at ${swing.toFixed(2)} rad/s when left; back, its arm ${(off * 1000).toFixed(4)} mm and ${(turned * 180 / Math.PI).toExponential(1)} deg off the one that stayed, ${kg.toFixed(1)} kg (empty ${empty.toFixed(1)}), a stone in its cup: ${cupStone() !== null}`);
    expect(swing).toBeGreaterThan(0.5);
    expect(cupStone()).toBeNull();
    expect(kg).toBeCloseTo(empty, 1);
    // (a frame's swing is 1.4 deg; made cocked, not where its hinge was last made, it was 2 mm off)
    expect(off).toBeLessThan(1e-6);
    expect(turned).toBeLessThan(1e-6);
    // (untied: the action key winds it back, as after a throw)
    expect(ses.pull(h)).toBe(true);
    await run(600, () => cupStone() !== null);
    expect(cupStone()).not.toBeNull();
    ses.dispose();
  }, 30000);
});

test("each piece is in the rocks' list after the ropes: a beam a crate stretched to its size, a stone a field stone", () => {
  resetRocks();
  ropeLines.length = 0;
  piecesDrawn.length = 0;
  piecesDrawn.push(CHUNK_SIZE + 3, 40, 2, 0, 0.6, 0, 0.8, 5.2, 0.3, 0.3, 0, CHUNK_SIZE + 4, 41, 3, 0, 0, 0, 1, 0.5, 0.5, 0.5, 1);
  const fr = packRocks(CHUNK_SIZE + 1, 1, createRockFrame());
  expect(fr.nList).toBe(2);
  const f = new Float32Array(fr.list, 0, 32), u = new Uint32Array(fr.list, 0, 32);
  // (the beam: chunk-local, size 1, its full sizes as its scale, wood)
  expect([f[0], f[1], f[2], f[3]]).toEqual([3, 40, 2, 1]);
  expect([f[4], f[5], f[6], f[7]].map((v) => +v.toFixed(4))).toEqual([0, 0.6, 0, 0.8]);
  expect([f[8], f[9], f[10]].map((v) => +v.toFixed(4))).toEqual([5.2, 0.3, 0.3]);
  expect([u[12], u[13], u[15]]).toEqual([PROP_TIER, ROCK_KINDS.indexOf('crate'), 0]);
  expect(fr.nProps).toBe(1);
  // (the stone: its size across, unscaled)
  expect([f[16], f[17], f[18], f[19]]).toEqual([4, 41, 3, 0.5]);
  expect([f[24], f[25], f[26]]).toEqual([1, 1, 1]);
  expect([u[28], u[29]]).toEqual([1, ROCK_KINDS.indexOf('stone')]);
  piecesDrawn.length = 0;
});
