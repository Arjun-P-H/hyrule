/**
 * Rafts (docs/PHYSICS.md, "Rafts"): five logs lashed side by side, moored by a rope to a stake on a river's bank; the
 * action key aboard casts it off and the river carries it, the hero with it; pressed again where the bed is within a
 * pole's reach it is poled the way the hero faces; a blade through its rope casts it off; a heavy blow knocks its logs
 * loose, and a loose log floats.
 */
import { beforeAll, describe, expect, test } from 'bun:test';
import { DEFAULT_SEED as SEED, HERO, PLAYER } from '../src/lib/constants';
import { spawnCamp } from '../src/lib/combat/foes';
import { elevation, lastFlow, surfaceAt } from '../src/lib/terrainMath';
import { PROP_TIER } from '../src/lib/rocks/tiers';
import { ROCK_KINDS, ROCK_LODS, ROCK_VERTEX_BYTES, buildRockModels } from '../src/lib/rocks/models';
import { addFree, collideRocks, dropRock, freeRocks, looseBody, movedRock, resetRocks, type RockBody } from '../src/lib/rocks/field';
import { PHYS, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';
import { turned } from '../src/lib/physics/joints';
import { Props, RAFT, cellName, raftAt, type RaftSite } from '../src/lib/physics/props';

const DT = PHYS.dt, E = (x: number, z: number) => elevation(x, z, SEED, 0), LOG = ROCK_KINDS.indexOf('log'), S: [number, number] = [0, 0];
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

/** The rafts of the 256 m cells within `r` cells of (x, z), nearest first. */
const raftsNear = (x: number, z: number, r: number) => {
  const out: { cx: number; cz: number; s: RaftSite }[] = [];
  const x0 = Math.floor(x / RAFT.cell), z0 = Math.floor(z / RAFT.cell);
  for (let cx = x0 - r; cx <= x0 + r; cx++) for (let cz = z0 - r; cz <= z0 + r; cz++) { const s = raftAt(cx, cz, SEED); if (s) out.push({ cx, cz, s }); }
  return out.sort((a, b) => Math.hypot(a.s.x - x, a.s.z - z) - Math.hypot(b.s.x - x, b.s.z - z));
};
const spawn = spawnCamp(SEED)!;
const SITES = raftsNear(spawn.x, spawn.z, 12);
const depth = (x: number, z: number) => { const [l, w] = surfaceAt(x, z, SEED, S); return w - l; };
/** Raft (cx, cz)'s part k's name (logs 0 to 4 from the river's side to the bank's, 5 its stake). */
const named = (cx: number, cz: number, k: number): [number, number] => [cellName(RAFT, cx), cz * 8 + k];
const part = (cx: number, cz: number, k: number) => freeRocks().find((b) => b.tier === PROP_TIER && b.ix === named(cx, cz, 0)[0] && b.iz === named(cx, cz, k)[1]);

test('a log is drawn as wood, and its body is a cylinder about its own y', () => {
  expect(LOG).toBeGreaterThanOrEqual(0);
  const m = buildRockModels(), dv = new DataView(m.vertices);
  const fine = m.meshes[LOG * ROCK_LODS], coarse = m.meshes[LOG * ROCK_LODS + ROCK_LODS - 1];
  expect(fine.count).toBeGreaterThan(coarse.count);
  let end = 0;
  for (const mesh of [fine, coarse]) for (let v = 0; v < mesh.count; v++) {
    const o = (mesh.first + v) * ROCK_VERTEX_BYTES, x = dv.getFloat32(o, true), y = dv.getFloat32(o + 4, true), z = dv.getFloat32(o + 8, true);
    expect(Math.hypot(x, z)).toBeLessThanOrEqual(0.5 + 1e-6);
    expect(Math.abs(y)).toBeLessThanOrEqual(0.5 + 1e-6);
    if (Math.abs(y) > 0.5 - 1e-6) end++;
  }
  expect(end).toBeGreaterThan(0);
  // (wood: its vertices' material)
  for (let v = 0; v < fine.count; v++) expect(dv.getUint8((fine.first + v) * ROCK_VERTEX_BYTES + 19)).toBe(0);
});

describe('rafts on the rivers', () => {
  test('about the spawn, most cells a river runs through have one moored at a bank: on deep water, flowing, its stake on dry land', () => {
    console.log(`${SITES.length} rafts in the 625 cells about the spawn camp, the nearest ${Math.hypot(SITES[0].s.x - spawn.x, SITES[0].s.z - spawn.z).toFixed(0)} m from it`);
    expect(SITES.length).toBeGreaterThanOrEqual(20);
    for (const { s } of SITES) {
      const [L, D] = RAFT.log, w = RAFT.logs * (D + RAFT.gap) / 2;
      for (const [a, c] of [[0, 0], [1, 1], [1, -1], [-1, 1], [-1, -1]]) expect(depth(s.x + s.fx * a * L / 2 + s.sx * c * w, s.z + s.fz * a * L / 2 + s.sz * c * w)).toBeGreaterThanOrEqual(RAFT.under);
      surfaceAt(s.x, s.z, SEED, S);
      expect(lastFlow()[2]).toBeGreaterThanOrEqual(RAFT.flow[0]);
      const [kx, , kz] = s.stake, [kl, kw] = surfaceAt(kx, kz, SEED, S);
      expect(kl).toBeGreaterThanOrEqual(kw + RAFT.bank);
      // (its stake up the bank, toward the shore from the raft)
      expect((kx - s.x) * s.sx + (kz - s.z) * s.sz).toBeGreaterThan(w);
    }
  });

  test('its six parts: five logs side by side along the flow, floating, and a stake standing on the bank', () => {
    resetRocks();
    const { cx, cz, s } = SITES[0];
    new Props(SEED).near(s.x, s.z);
    const logs = [0, 1, 2, 3, 4].map((k) => part(cx, cz, k)!), stake = part(cx, cz, 5)!;
    expect(logs.every((b) => b?.kind === LOG)).toBe(true);
    expect(stake).toBeDefined();
    for (const b of logs) {
      const [ax, ay, az] = turned(b, [0, 1, 0]);
      expect(Math.abs((ax - b.x) * s.fx + (az - b.z) * s.fz)).toBeGreaterThan(0.999);
      expect(Math.abs(ay - b.y)).toBeLessThan(1e-6);
      // (on the water, not on its bed)
      expect(Math.abs(b.y - s.water)).toBeLessThan(RAFT.log[1]);
    }
    for (let k = 1; k < 5; k++) expect(Math.hypot(logs[k].x - logs[k - 1].x, logs[k].z - logs[k - 1].z)).toBeCloseTo(RAFT.log[1] + RAFT.gap, 3);
    // (log 4 nearest the bank)
    expect((logs[4].x - logs[0].x) * s.sx + (logs[4].z - logs[0].z) * s.sz).toBeGreaterThan(0);
    expect(stake.y - stake.size * stake.ay / 2).toBeLessThan(E(stake.x, stake.z));
  });

  test('west of x = 0 too, built by their names', () => {
    resetRocks();
    const west = raftsNear(-Math.abs(spawn.x) - 1500, spawn.z, 12).find((r) => r.cx < 0)!;
    expect(west).toBeDefined();
    new Props(SEED).near(west.s.x, west.s.z);
    expect([0, 1, 2, 3, 4, 5].every((k) => part(west.cx, west.cz, k))).toBe(true);
  });
});

describe('a raft in play', () => {
  /**
   * A session with the hero by the raft's stake, the raft settled on its rope (`aboard`: then the hero stepped onto its
   * middle log, and stood on it as the game stands them on a rock); run(n) steps it n frames.
   */
  const at = async (cx: number, cz: number, s: RaftSite, aboard: boolean) => {
    resetRocks();
    const [x, , z] = s.stake, h = { x, y: E(x, z), z, yaw: 0, vx: 0, vy: 0, vz: 0 };
    const ses = new PhysicsSession(J, SEED, async (x0, z0, n, ss, oy) => sampleWindow(E, x0, z0, n, ss, oy), x, h.y, z);
    let logs: RockBody[] = [], on = false;
    const run = async (n: number) => {
      for (let i = 0; i < n; i++) {
        if (on) { const top = collideRocks(h, h.y, SEED, 0.35, 0.5, 1.7, HERO.walkSlope); if (top > -Infinity) h.y = top + PLAYER.groundBias; }
        ses.frame(DT, h.x, h.y, h.z, h);
        for (const r of freeRocks()) if ((r.state === 'flying' || r.state === 'rolling') && ses.stepRock(r, DT) === 'water') dropRock(r);
        await Promise.resolve();
      }
    };
    await run(1);
    logs = [0, 1, 2, 3, 4].map((k) => part(cx, cz, k)!);
    await run(119);
    if (aboard) { h.x = logs[2].x; h.z = logs[2].z; h.y = logs[2].y + RAFT.log[1] / 2 + PLAYER.groundBias; on = true; await run(30); }
    return { ses, run, h, logs, stake: part(cx, cz, 5)! };
  };
  const along = (b: RockBody, s: RaftSite, x0: number, z0: number) => (b.x - x0) * s.fx + (b.z - z0) * s.fz;
  const lashed = (logs: RockBody[]) => logs.slice(1).every((b, k) => Math.abs(Math.hypot(b.x - logs[k].x, b.y - logs[k].y, b.z - logs[k].z) - RAFT.log[1] - RAFT.gap) < 0.05);

  test('moored, it stays: 10 s on the river, held by its rope, its logs lashed', async () => {
    const { cx, cz, s } = SITES[0];
    const { ses, run, logs, stake } = await at(cx, cz, s, false);
    expect(logs.every((b) => b)).toBe(true);
    await run(600);
    const d = Math.hypot(logs[4].x - stake.x, logs[4].z - stake.z), v = Math.hypot(logs[2].vx, logs[2].vz);
    console.log(`moored 10 s on a ${surfaceAt(s.x, s.z, SEED, S) && lastFlow()[2].toFixed(2)} m/s river: its bank log ${d.toFixed(2)} m from the stake, moving ${v.toFixed(3)} m/s`);
    expect(d).toBeLessThan(RAFT.moor + RAFT.log[0]);
    expect(v).toBeLessThan(0.2);
    expect(lashed(logs)).toBe(true);
    ses.dispose();
  });

  test('aboard, the action key casts it off and the river carries it, the hero with it', async () => {
    const { cx, cz, s } = SITES[0];
    const { ses, run, h, logs } = await at(cx, cz, s, true);
    const x0 = logs[2].x, z0 = logs[2].z;
    expect(ses.pull(h)).toBe(true);
    await run(600);
    surfaceAt(s.x, s.z, SEED, S);
    const speed = lastFlow()[2], went = along(logs[2], s, x0, z0);
    const ux = h.x - logs[2].x, uz = h.z - logs[2].z;
    console.log(`cast off on a ${speed.toFixed(2)} m/s river: carried ${went.toFixed(2)} m down it in 10 s, the hero ${Math.hypot(ux, uz).toFixed(2)} m from its middle`);
    expect(went).toBeGreaterThan(speed * 10 * 0.4);
    expect(Math.abs(ux * s.fx + uz * s.fz)).toBeLessThan(RAFT.log[0] / 2);
    expect(Math.abs(ux * s.sx + uz * s.sz)).toBeLessThan(RAFT.logs * (RAFT.log[1] + RAFT.gap) / 2);
    expect(lashed(logs)).toBe(true);
    ses.dispose();
  });

  test('poled: where the bed is within reach, each press pushes it the way the hero faces', async () => {
    const shallow = SITES.find((r) => depth(r.s.x, r.s.z) <= RAFT.pole)!;
    expect(shallow).toBeDefined();
    const { cx, cz, s } = shallow;
    const away: number[] = [];
    for (const poled of [false, true]) {
      const { ses, run, h, logs } = await at(cx, cz, s, true);
      // (facing out across the river, away from the bank)
      h.yaw = Math.atan2(-s.sx, -s.sz);
      const x0 = logs[2].x, z0 = logs[2].z;
      expect(ses.pull(h)).toBe(true);
      for (let i = 0; i < 4; i++) { await run(45); if (poled) expect(ses.pull(h)).toBe(true); }
      await run(60);
      away.push(-((logs[2].x - x0) * s.sx + (logs[2].z - z0) * s.sz));
      ses.dispose();
    }
    console.log(`out from the bank in 4 s: ${away[0].toFixed(2)} m cast off alone, ${away[1].toFixed(2)} m poled 4 times`);
    expect(away[1] - away[0]).toBeGreaterThan(2);
  });

  test("a blade's stroke through its rope casts it off", async () => {
    const { cx, cz, s } = SITES[0];
    const { ses, run, logs, stake } = await at(cx, cz, s, false);
    const x0 = logs[2].x, z0 = logs[2].z, mx = (stake.x + logs[4].x) / 2, mz = (stake.z + logs[4].z) / 2, my = (stake.y + logs[4].y) / 2 + 0.1;
    // (a level stroke across the rope's middle)
    expect(ses.cut(mx - s.fx * 0.6, my, mz - s.fz * 0.6, mx + s.fx * 0.6, my, mz + s.fz * 0.6)).toBe(true);
    await run(600);
    expect(along(logs[2], s, x0, z0)).toBeGreaterThan(2);
    ses.dispose();
  });

  test('a crate hurled at 12 m/s knocks logs loose, and a loose log floats on', async () => {
    const { cx, cz, s } = SITES[0];
    const { ses, run, logs } = await at(cx, cz, s, false);
    const c = looseBody(PROP_TIER, 0, 999, ROCK_KINDS.indexOf('crate'), 0.9, 12345, 1.3 / 0.9, 1.3 / 0.9, 1.3 / 0.9);
    // (from over the river, square at the middle log's flank, waist high)
    c.x = logs[0].x - s.sx * 2.5; c.z = logs[0].z - s.sz * 2.5; c.y = logs[0].y + 0.5;
    c.vx = s.sx * 12; c.vz = s.sz * 12; c.state = 'flying';
    movedRock(c); addFree(c, SEED);
    await run(240);
    const gaps = logs.slice(1).map((b, k) => Math.hypot(b.x - logs[k].x, b.z - logs[k].z) - RAFT.log[1] - RAFT.gap);
    console.log(`struck: the gaps between its logs ${gaps.map((g) => g.toFixed(2)).join(', ')} m`);
    expect(gaps.some((g) => g > 0.2)).toBe(true);
    for (const b of logs) expect(b.y).toBeGreaterThan(s.water - RAFT.log[1]);
    ses.dispose();
  });
});
