/**
 * Sail rafts (docs/PHYSICS.md, "Sail rafts"): on still water (a lake), a raft moored at its windward shore with a mast
 * on its middle log and a square sail on the mast, furled while moored; aboard, the action key casts it off and sets
 * the sail square to the hero's facing; the wind drives it by the sail, downwind or across it, never into it.
 */
import { beforeAll, describe, expect, test } from 'bun:test';
import { DEFAULT_SEED as SEED, HERO, PLAYER } from '../src/lib/constants';
import { spawnCamp } from '../src/lib/combat/foes';
import { elevation, lastFlow, surfaceAt } from '../src/lib/terrainMath';
import { PROP_TIER } from '../src/lib/rocks/tiers';
import { ROCK_KINDS, ROCK_LODS, ROCK_VERTEX_BYTES, buildRockModels } from '../src/lib/rocks/models';
import { collideRocks, dropRock, freeRocks, resetRocks, type RockBody } from '../src/lib/rocks/field';
import { PHYS, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';
import { turned } from '../src/lib/physics/joints';
import { WIND } from '../src/lib/physics/forces';
import { Props, RAFT, SAIL, cellName, sailAt, type RaftSite } from '../src/lib/physics/props';

const DT = PHYS.dt, E = (x: number, z: number) => elevation(x, z, SEED, 0), LOG = ROCK_KINDS.indexOf('log'), CANVAS = ROCK_KINDS.indexOf('sail'), S: [number, number] = [0, 0];
const WL = Math.hypot(WIND.x, WIND.z), WX = WIND.x / WL, WZ = WIND.z / WL;
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

/** The sail rafts of the 256 m cells within `r` cells of (x, z), nearest first. */
const sailsNear = (x: number, z: number, r: number) => {
  const out: { cx: number; cz: number; s: RaftSite }[] = [];
  const x0 = Math.floor(x / RAFT.cell), z0 = Math.floor(z / RAFT.cell);
  for (let cx = x0 - r; cx <= x0 + r; cx++) for (let cz = z0 - r; cz <= z0 + r; cz++) { const s = sailAt(cx, cz, SEED); if (s) out.push({ cx, cz, s }); }
  return out.sort((a, b) => Math.hypot(a.s.x - x, a.s.z - z) - Math.hypot(b.s.x - x, b.s.z - z));
};
const spawn = spawnCamp(SEED)!;
const SITES = sailsNear(spawn.x, spawn.z, 12);
const depth = (x: number, z: number) => { const [l, w] = surfaceAt(x, z, SEED, S); return w - l; };
/** Sail raft (cx, cz)'s part k (logs 0 to 4 from the water's side to the bank's, 5 its stake, 6 its mast, 7 its sail). */
const part = (cx: number, cz: number, k: number) => freeRocks().find((b) => b.tier === PROP_TIER && b.ix === cellName(SAIL, cx) && b.iz === cz * 8 + k);
/** b's own z, level and of unit length (a sail's face). */
const face = (b: RockBody) => { const [x, , z] = turned(b, [0, 0, 1]), dx = x - b.x, dz = z - b.z, l = Math.hypot(dx, dz); return [dx / l, dz / l]; };

test('a sail is drawn as canvas: a thin box within its unit cube', () => {
  expect(CANVAS).toBeGreaterThanOrEqual(0);
  const m = buildRockModels(), dv = new DataView(m.vertices);
  for (let lod = 0; lod < ROCK_LODS; lod++) {
    const mesh = m.meshes[CANVAS * ROCK_LODS + lod];
    expect(mesh.count).toBeGreaterThan(0);
    for (let v = 0; v < mesh.count; v++) {
      const o = (mesh.first + v) * ROCK_VERTEX_BYTES;
      for (let a = 0; a < 3; a++) expect(Math.abs(dv.getFloat32(o + a * 4, true))).toBeLessThanOrEqual(0.5 + 1e-6);
      // (canvas: its vertices' material, between wood's 0 and iron's 128)
      expect(dv.getUint8(o + 19)).toBe(64);
    }
  }
});

describe('sail rafts on still water', () => {
  test('about the spawn, a few lakes have one moored at a shore: on deep still water, open water downwind of it', () => {
    console.log(`${SITES.length} sail rafts in the 625 cells about the spawn camp, the nearest ${Math.hypot(SITES[0].s.x - spawn.x, SITES[0].s.z - spawn.z).toFixed(0)} m from it`);
    expect(SITES.length).toBeGreaterThanOrEqual(3);
    for (const { s } of SITES) {
      const [L, D] = RAFT.log, w = RAFT.logs * (D + RAFT.gap) / 2;
      for (const [a, c] of [[0, 0], [1, 1], [1, -1], [-1, 1], [-1, -1]]) expect(depth(s.x + s.fx * a * L / 2 + s.sx * c * w, s.z + s.fz * a * L / 2 + s.sz * c * w)).toBeGreaterThanOrEqual(RAFT.under);
      surfaceAt(s.x, s.z, SEED, S);
      expect(lastFlow()[2]).toBeLessThan(RAFT.flow[0]);
      const [kx, , kz] = s.stake, [kl, kw] = surfaceAt(kx, kz, SEED, S);
      expect(kl).toBeGreaterThanOrEqual(kw + RAFT.bank);
      // (open water downwind, and 45° either side of it)
      for (let d = SAIL.room / 3; d <= SAIL.room; d += SAIL.room / 3) for (const a of [-Math.PI / 4, 0, Math.PI / 4]) {
        const ox = WX * Math.cos(a) - WZ * Math.sin(a), oz = WZ * Math.cos(a) + WX * Math.sin(a);
        expect(depth(s.x + ox * d, s.z + oz * d)).toBeGreaterThanOrEqual(RAFT.under);
      }
    }
  });

  test('its eight parts: a raft and its stake, a mast standing on its middle log, a sail on the mast over the hero\'s head', () => {
    resetRocks();
    const { cx, cz, s } = SITES[0];
    new Props(SEED).near(s.x, s.z);
    const logs = [0, 1, 2, 3, 4].map((k) => part(cx, cz, k)!), stake = part(cx, cz, 5)!, mast = part(cx, cz, 6)!, sail = part(cx, cz, 7)!;
    expect(logs.every((b) => b?.kind === LOG)).toBe(true);
    expect(stake).toBeDefined();
    expect(mast?.kind).toBe(LOG);
    expect(sail?.kind).toBe(CANVAS);
    const deck = s.water + RAFT.log[1] / 2, [H] = [SAIL.mast[1]];
    // (upright, its foot on the middle log's top)
    const [ux, uy, uz] = turned(mast, [0, 1, 0]);
    expect(Math.hypot(ux - mast.x, uy - mast.y - 1, uz - mast.z)).toBeLessThan(1e-6);
    expect(Math.hypot(mast.x - logs[2].x, mast.z - logs[2].z)).toBeLessThan(1e-6);
    expect(mast.y - H / 2).toBeCloseTo(deck + SAIL.gap, 6);
    // (furled to the wind: square to it, before the mast, its foot over a standing hero)
    const [nx, nz] = face(sail);
    expect(nx * WX + nz * WZ).toBeCloseTo(1, 6);
    expect(sail.y - SAIL.cloth[1] / 2).toBeCloseTo(deck + SAIL.foot, 6);
    expect(SAIL.foot).toBeGreaterThan(1.8);
    expect(Math.hypot(sail.x - mast.x, sail.z - mast.z)).toBeCloseTo(SAIL.mast[0] / 2 + SAIL.cloth[2] / 2 + SAIL.gap, 6);
  });

  test('west of x = 0 too, built by their names', () => {
    resetRocks();
    const west = sailsNear(-Math.abs(spawn.x) - 1500, spawn.z, 12).find((r) => r.cx < 0)!;
    expect(west).toBeDefined();
    new Props(SEED).near(west.s.x, west.s.z);
    expect([0, 1, 2, 3, 4, 5, 6, 7].every((k) => part(west.cx, west.cz, k))).toBe(true);
  }, 120000);
});

describe('a sail raft in play', () => {
  /** A session with the hero on the sail raft's middle log (or by its stake) once it has settled on its rope; run(n) steps it n frames, standing them on it. */
  const at = async (cx: number, cz: number, s: RaftSite, aboard = true) => {
    resetRocks();
    const [x, , z] = s.stake, h = { x, y: E(x, z), z, yaw: 0, vx: 0, vy: 0, vz: 0 };
    const ses = new PhysicsSession(J, SEED, async (x0, z0, n, ss, oy) => sampleWindow(E, x0, z0, n, ss, oy), x, h.y, z);
    let on = false;
    const run = async (n: number) => {
      for (let i = 0; i < n; i++) {
        if (on) { const top = collideRocks(h, h.y, SEED, 0.35, 0.5, 1.7, HERO.walkSlope); if (top > -Infinity) h.y = top + PLAYER.groundBias; }
        ses.frame(DT, h.x, h.y, h.z, h);
        for (const r of freeRocks()) if ((r.state === 'flying' || r.state === 'rolling') && ses.stepRock(r, DT) === 'water') dropRock(r);
        await Promise.resolve();
      }
    };
    await run(120);
    const logs = [0, 1, 2, 3, 4].map((k) => part(cx, cz, k)!), mid = logs[2];
    // (0.5 m upwind of the mast, which stands on the middle log's middle)
    if (aboard) { h.x = mid.x - WX * 0.5; h.z = mid.z - WZ * 0.5; h.y = mid.y + RAFT.log[1] / 2 + PLAYER.groundBias; on = true; }
    await run(30);
    return { ses, run, h, logs, mid, stake: part(cx, cz, 5)!, sail: part(cx, cz, 7)! };
  };
  /** The hero facing `a` rad from downwind (clockwise seen from above: toward +x from +z). */
  const facing = (a: number) => Math.atan2(WX, WZ) + a;

  test('moored in the wind, its sail furled, it stays', async () => {
    const { cx, cz, s } = SITES[0];
    const { ses, run, logs, stake } = await at(cx, cz, s);
    await run(600);
    const d = Math.hypot(logs[4].x - stake.x, logs[4].z - stake.z), v = Math.hypot(logs[2].vx, logs[2].vz);
    console.log(`moored 10 s: its bank log ${d.toFixed(2)} m from the stake, moving ${v.toFixed(3)} m/s`);
    expect(d).toBeLessThan(RAFT.moor + RAFT.log[0]);
    expect(v).toBeLessThan(0.2);
    ses.dispose();
  });

  test('its sail weighs what canvas does, so moored with no one aboard it settles and sleeps', async () => {
    const { cx, cz, s } = SITES[0];
    const { ses, run } = await at(cx, cz, s, false);
    const rk = ses['rocks'], parts = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => part(cx, cz, k)!);
    const kg = ses.world.mass(rk.handle(parts[7])!);
    let slept = -1;
    for (let t = 0; t < 30 && slept < 0; t++) { await run(60); if (parts.every((b) => !ses.world.isActive(rk.handle(b)!))) slept = t + 1; }
    console.log(`the sail ${kg.toFixed(2)} kg; moored with no one aboard, every part asleep after ${slept} s`);
    expect(kg).toBeLessThan(2);
    expect(slept).toBeGreaterThan(0);
    ses.dispose();
  }, 60000);

  test('asleep at its mooring, its rope cut: the wind alone wakes it and carries it off', async () => {
    const { cx, cz, s } = SITES[0];
    const { ses, run, logs } = await at(cx, cz, s, false);
    await run(120);
    expect(ses.world.isActive(ses['rocks'].handle(logs[2])!)).toBe(false);
    // (a stroke through the rope's middle, across it)
    const mx = (s.stake[0] + s.x) / 2, mz = (s.stake[2] + s.z) / 2, my = s.water + 0.4;
    ses.cut(mx - s.fx * 3, my, mz - s.fz * 3, mx + s.fx * 3, my, mz + s.fz * 3);
    const x0 = logs[2].x, z0 = logs[2].z;
    await run(300);
    const d = (logs[2].x - x0) * WX + (logs[2].z - z0) * WZ;
    console.log(`asleep, its rope cut: ${d.toFixed(2)} m downwind in 5 s`);
    expect(d).toBeGreaterThan(2);
    ses.dispose();
  }, 60000);

  test('cast off facing downwind, the sail set square to the facing, the wind carries it on with the hero aboard', async () => {
    const { cx, cz, s } = SITES[0];
    const { ses, run, h, mid, sail } = await at(cx, cz, s);
    h.yaw = facing(0);
    const x0 = mid.x, z0 = mid.z;
    expect(ses.pull(h)).toBe(true);
    await run(2);
    const [nx, nz] = face(sail);
    expect(nx * Math.sin(h.yaw) + nz * Math.cos(h.yaw)).toBeGreaterThan(0.999);
    await run(900);
    const went = (mid.x - x0) * WX + (mid.z - z0) * WZ;
    console.log(`cast off facing downwind: ${went.toFixed(2)} m downwind in 15 s, moving ${Math.hypot(mid.vx, mid.vz).toFixed(2)} m/s; the hero ${Math.hypot(h.x - mid.x, h.z - mid.z).toFixed(2)} m from its middle`);
    expect(went).toBeGreaterThan(10);
    expect(Math.hypot(h.x - mid.x, h.z - mid.z)).toBeLessThan(RAFT.log[0] / 2);
    ses.dispose();
  });

  test('pressed again facing another way, the sail turns square to it', async () => {
    const { cx, cz, s } = SITES[0];
    const { ses, run, h, sail } = await at(cx, cz, s);
    h.yaw = facing(0);
    expect(ses.pull(h)).toBe(true);
    await run(60);
    h.yaw = facing(0.9);
    expect(ses.pull(h)).toBe(true);
    await run(2);
    const [nx, nz] = face(sail);
    expect(nx * Math.sin(h.yaw) + nz * Math.cos(h.yaw)).toBeGreaterThan(0.99);
    ses.dispose();
  });

  test('set 60° off the wind, it sails across it; set any way, never into it', async () => {
    const { cx, cz, s } = SITES[0];
    const across: number[] = [], along: number[] = [];
    for (const a of [Math.PI / 3, -Math.PI / 3, Math.PI * 2 / 3, Math.PI]) {
      const { ses, run, h, mid } = await at(cx, cz, s);
      h.yaw = facing(a);
      expect(ses.pull(h)).toBe(true);
      await run(180);
      const x0 = mid.x, z0 = mid.z;
      await run(420);
      // (across: to the facing's side of the wind, +x from +z)
      across.push(((mid.x - x0) * WZ - (mid.z - z0) * WX) * Math.sign(Math.sin(a)));
      along.push(mid.vx * WX + mid.vz * WZ);
      ses.dispose();
    }
    console.log(`7 s set 60° off the wind: ${across[0].toFixed(2)} and ${across[1].toFixed(2)} m across it; moving downwind at ${along.map((v) => v.toFixed(2)).join(', ')} m/s set 60°, -60°, 120°, 180° off`);
    expect(across[0]).toBeGreaterThan(2);
    expect(across[1]).toBeGreaterThan(2);
    for (const v of along) expect(v).toBeGreaterThan(-0.05);
  }, 60000);
});
