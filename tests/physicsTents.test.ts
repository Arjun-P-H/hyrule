/**
 * Camp tents (docs/PHYSICS.md, "Tents"): cloth over poles. A camp's tent: two poles and a ridge pole across them, its
 * cloth (one of the engine's soft bodies, as a banner) laid over the ridge and pegged along its two bottom edges; the
 * wind stirs it, a blade slits it.
 */
import { beforeAll, describe, expect, test } from 'bun:test';
import { DEFAULT_SEED as SEED, FOE } from '../src/lib/constants';
import { spawnCamp, campsNear, type Camp } from '../src/lib/combat/foes';
import { elevation, surfaceAt } from '../src/lib/terrainMath';
import { PROP_TIER } from '../src/lib/rocks/tiers';
import { freeRocks, resetRocks, dropRock } from '../src/lib/rocks/field';
import { PHYS, PhysicsWorld, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';
import { TENT, cellName, standardOf, tentOf, type TentSite } from '../src/lib/physics/props';
import { wagonOf } from '../src/lib/physics/wagons';
import { WIND } from '../src/lib/physics/forces';

const DT = PHYS.dt, E = (x: number, z: number) => elevation(x, z, SEED, 0), S: [number, number] = [0, 0];
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

describe('the engine\'s cloth in a shape of its own', () => {
  test('a sheet laid flat and held along two edges keeps them where held, and between them keeps near its shape (it does not stretch)', () => {
    const w = new PhysicsWorld(J, 22);
    // (5 × 9 points 0.25 m apart, flat at y = 5: rows along x, the first and last rows held)
    const shape = new Float32Array(5 * 9 * 3), held = new Uint8Array(5 * 9);
    for (let j = 0; j < 9; j++) for (let k = 0; k < 5; k++) {
      const p = j * 5 + k;
      shape[3 * p] = k * 0.25; shape[3 * p + 1] = 0; shape[3 * p + 2] = j * 0.25;
      held[p] = j === 0 || j === 8 ? 1 : 0;
    }
    const c = w.addCloth(5, 9, 0.25, 0, 5, 0, 1, 0, shape, held);
    w.wakeCloth(c, true);
    for (let i = 0; i < 180; i++) w.advance(DT);
    const P = w.readCloth(c, new Float64Array(5 * 9 * 3));
    let edge = 0;
    for (const j of [0, 8]) for (let k = 0; k < 5; k++) { const p = 3 * (j * 5 + k); edge = Math.max(edge, Math.hypot(P[p] - k * 0.25, P[p + 1] - 5, P[p + 2] - j * 0.25)); }
    const mid = P[3 * (4 * 5 + 2) + 1];
    console.log(`held along two edges 3 s: the edges ${edge.toFixed(4)} m from where held, the middle sagged to ${mid.toFixed(2)} m (laid at 5)`);
    expect(edge).toBeLessThan(1e-3);
    expect(mid).toBeLessThan(5);
    expect(mid).toBeGreaterThan(4.8);
    w.dispose();
  });
});

/** The camps within `r` m of the spawn camp. */
const spawn = spawnCamp(SEED)!;
const CAMPS: Camp[] = campsNear(spawn.x, spawn.z, 1500, SEED, []);
/** Camps with a tent, nearest the spawn camp first. */
const TENTS = CAMPS.map((c) => ({ c, t: tentOf(c, SEED) })).filter((o): o is { c: Camp; t: TentSite } => !!o.t)
  .sort((a, b) => Math.hypot(a.c.x - spawn.x, a.c.z - spawn.z) - Math.hypot(b.c.x - spawn.x, b.c.z - spawn.z));
/** The tent's corners on the land: (±ridge/2 along it, ±wide/2 across). */
const corners = (t: TentSite) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => {
  const x = t.x + t.ux * a * TENT.ridge / 2 - t.uz * b * TENT.wide / 2, z = t.z + t.uz * a * TENT.ridge / 2 + t.ux * b * TENT.wide / 2;
  return [x, E(x, z), z] as const;
});

describe('camp tents', () => {
  test('most camps have one: by the fire, on dry, level land, clear of what the camp holds', () => {
    console.log(`${TENTS.length} tents at the ${CAMPS.length} camps within 1.5 km of the spawn camp`);
    expect(TENTS.length).toBeGreaterThan(CAMPS.length / 2);
    for (const { c, t } of TENTS) {
      expect(Math.abs(Math.hypot(t.x - c.x, t.z - c.z) - TENT.far)).toBeLessThan(1e-6);
      const cs = corners(t), lands = cs.map((p) => p[1]);
      expect(Math.max(...lands) - Math.min(...lands)).toBeLessThanOrEqual(TENT.uneven);
      for (const [x, , z] of cs) { const [l, wl] = surfaceAt(x, z, SEED, S); expect(l).toBeGreaterThan(wl + 0.3); }
      const s = standardOf(c, SEED), wg = wagonOf(c, SEED);
      if (s) expect(Math.hypot(s.px - t.x, s.pz - t.z)).toBeGreaterThan(TENT.standard);
      if (wg) expect(Math.hypot(wg.x - t.x, wg.z - t.z)).toBeGreaterThan(TENT.wagon);
    }
  });
});

/** The parts of camp c's tent in play: 0, 1 its poles, 2 its ridge pole. */
const parts = (c: Camp) => {
  const ix = cellName(TENT, Math.floor(c.x / FOE.campCell)), iz0 = Math.floor(c.z / FOE.campCell) * 8 + (c.key === -1 ? 4 : 0);
  return [0, 1, 2].map((k) => freeRocks().find((b) => b.tier === PROP_TIER && b.ix === ix && b.iz === iz0 + k));
};

describe('a camp tent in play', () => {
  /** A session with the hero `off` m from the tent nearest the spawn camp (or the nearest whose side faces the wind), run 120 frames. */
  const at = async (off: number, windward = false) => {
    resetRocks();
    const { c, t } = windward ? TENTS.find(({ t }) => Math.abs(t.ux * WIND.x + t.uz * WIND.z) < 0.5 * Math.hypot(WIND.x, WIND.z))! : TENTS[0], h = { x: t.x - t.uz * off, y: 0, z: t.z + t.ux * off, yaw: 0 };
    h.y = E(h.x, h.z);
    const ses = new PhysicsSession(J, SEED, async (x0, z0, n, ss, oy) => sampleWindow(E, x0, z0, n, ss, oy), h.x, h.y, h.z);
    const run = async (n: number, each?: () => void) => {
      for (let i = 0; i < n; i++) {
        each?.();
        ses.frame(DT, h.x, h.y, h.z, h);
        for (const r of freeRocks()) if ((r.state === 'flying' || r.state === 'rolling') && ses.stepRock(r, DT) === 'water') dropRock(r);
        await Promise.resolve();
      }
    };
    await run(120);
    const banners = (ses as unknown as { banners: { hung: Map<string, { c: number; site: { key: string } }> } }).banners;
    const cloth = [...banners.hung.values()].find((v) => v.site.key.startsWith('t'));
    return { ses, run, c, t, h, cloth };
  };

  test('it stands: its two poles and ridge pole in play, pinned; its cloth hung over the ridge and pegged, on its pitch', async () => {
    const { ses, run, c, t, cloth } = await at(5);
    const ps = parts(c);
    expect(ps.every((b) => b !== undefined)).toBe(true);
    expect(cloth).toBeDefined();
    const before = ps.map((b) => [b!.x, b!.y, b!.z]);
    await run(300);
    const moved = Math.max(...ps.map((b, i) => Math.hypot(b!.x - before[i][0], b!.y - before[i][1], b!.z - before[i][2])));
    const w = ses.world, n = TENT.nx * TENT.ny, P = w.readCloth(cloth!.c, new Float64Array(n * 3));
    // (its ridge row's middle, and each side's middle 3 rows of 7 down from it, against where that lies pitched: on the line from the ridge to the peg)
    const mid = (j: number) => { const p = 3 * (j * TENT.nx + (TENT.nx >> 1)); return [P[p], P[p + 1], P[p + 2]]; };
    const ridge = mid(TENT.side), land = Math.max(...corners(t).map((q) => q[1])), top = land + TENT.high, r = 3, f = r / TENT.side;
    const off = [-1, 1].map((side) => {
      const px = t.x - t.uz * side * TENT.wide / 2, pz = t.z + t.ux * side * TENT.wide / 2, py = E(px, pz) + 0.03;
      const [x, y, z] = mid(TENT.side + side * r);
      return Math.hypot(x - (t.x + (px - t.x) * f), y - (top + (py - top) * f), z - (t.z + (pz - t.z) * f));
    });
    console.log(`after 5 s: its poles moved at most ${moved.toFixed(4)} m; its ridge ${(ridge[1] - land).toFixed(2)} m over the highest corner; its sides ${off.map((d) => d.toFixed(2)).join(' and ')} m off their pitch`);
    expect(moved).toBeLessThan(0.005);
    expect(Math.abs(ridge[1] - land - TENT.high)).toBeLessThan(0.1);
    for (const d of off) expect(d).toBeLessThan(0.2);
    ses.dispose();
  }, 120000);

  test('the wind stirs its sides (a tent whose side faces it)', async () => {
    const { ses, run, cloth } = await at(5, true);
    const w = ses.world, n = TENT.nx * TENT.ny, P = new Float64Array(n * 3), p = 3 * (3 * TENT.nx + (TENT.nx >> 1));
    let lo = Infinity, hi = -Infinity;
    await run(180, () => { w.readCloth(cloth!.c, P); const v = P[p] * 0.7 + P[p + 2] * 0.7 + P[p + 1]; lo = Math.min(lo, v); hi = Math.max(hi, v); });
    console.log(`3 s in the wind: a side's middle moved through ${(hi - lo).toFixed(3)} m`);
    expect(hi - lo).toBeGreaterThan(0.01);
    ses.dispose();
  }, 120000);

  test('a blade swung across its side slits it, and it still stands', async () => {
    const { ses, run, t, cloth } = await at(5);
    await run(60);
    const w = ses.world, before = w.clothFaces(cloth!.c).length;
    // (a level stroke along its near side, 1 m out, the blade 0.9 m over it: chest high on the side)
    const nx = -t.uz, nz = t.ux, ox = t.x + nx * 1.6, oz = t.z + nz * 1.6, y = Math.max(...corners(t).map((q) => q[1])) - 0.3;
    ses.cut(ox - t.ux * 1.5, y, oz - t.uz * 1.5, ox + t.ux * 1.5, y, oz + t.uz * 1.5);
    await run(120);
    const after = w.clothFaces(cloth!.c).length, n = TENT.nx * TENT.ny, P = w.readCloth(cloth!.c, new Float64Array(n * 3)), p = 3 * (TENT.side * TENT.nx + (TENT.nx >> 1));
    const land = Math.max(...corners(t).map((q) => q[1]));
    console.log(`slit: ${before - after} of its ${before / 3} faces cut; 2 s on its ridge ${(P[p + 1] - land).toFixed(2)} m over the highest corner`);
    expect(after).toBeLessThan(before);
    expect(Math.abs(P[p + 1] - land - TENT.high)).toBeLessThan(0.1);
    ses.dispose();
  }, 120000);

  test('kept as left (docs/PHYSICS.md, "Kept as left"): slit, then left till it is taken down, it is slit as it was left when the hero comes back', async () => {
    const { ses, run, t, h, cloth } = await at(5);
    await run(60);
    const whole = ses.world.clothFaces(cloth!.c).length;
    const nx = -t.uz, nz = t.ux, ox = t.x + nx * 1.6, oz = t.z + nz * 1.6, y = Math.max(...corners(t).map((q) => q[1])) - 0.3;
    ses.cut(ox - t.ux * 1.5, y, oz - t.uz * 1.5, ox + t.ux * 1.5, y, oz + t.uz * 1.5);
    await run(120);
    const F = ses.world.clothFaces(cloth!.c);
    expect(F.length).toBeLessThan(whole);
    const x0 = h.x;
    h.x = x0 + 1000; h.y = E(h.x, h.z);
    await run(5);
    h.x = x0; h.y = E(h.x, h.z);
    await run(5);
    const banners = (ses as unknown as { banners: { hung: Map<string, { c: number; site: { key: string } }> } }).banners;
    const again = [...banners.hung.values()].find((v) => v.site.key.startsWith('t'))!;
    console.log(`slit, ${F.length / 3} of ${whole / 3} faces left; back, ${ses.world.clothFaces(again.c).length / 3}`);
    expect(ses.world.clothFaces(again.c)).toEqual(F);
    ses.dispose();
  }, 120000);
});
