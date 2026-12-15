/**
 * Cable ferries (docs/PHYSICS.md, "Cable ferries"): where a river is too deep to pole a raft across, a raft runs on a
 * ring along a cable stretched from bank to bank, tied to it by a rope; the current holds it against the cable. Aboard,
 * each press of the action key pulls it along the cable the way the hero faces; at the cable's end it stops; a blade or
 * an arrow through the cable cuts it, and the river takes the raft.
 */
import { beforeAll, describe, expect, test } from 'bun:test';
import { DEFAULT_SEED as SEED, HERO, PLAYER } from '../src/lib/constants';
import { spawnCamp } from '../src/lib/combat/foes';
import { elevation, lastFlow, surfaceAt } from '../src/lib/terrainMath';
import { PROP_TIER } from '../src/lib/rocks/tiers';
import { ROCK_KINDS } from '../src/lib/rocks/models';
import { collideRocks, dropRock, freeRocks, resetRocks, type RockBody } from '../src/lib/rocks/field';
import { PHYS, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';
import { turned } from '../src/lib/physics/joints';
import { FERRY, RAFT, cellName, ferryAt, raftAt, type FerrySite } from '../src/lib/physics/props';

const DT = PHYS.dt, E = (x: number, z: number) => elevation(x, z, SEED, 0), LOG = ROCK_KINDS.indexOf('log'), S: [number, number] = [0, 0];
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

/** The ferries of the 256 m cells within `r` cells of (x, z), nearest first. */
const ferriesNear = (x: number, z: number, r: number) => {
  const out: { cx: number; cz: number; s: FerrySite }[] = [];
  const x0 = Math.floor(x / FERRY.cell), z0 = Math.floor(z / FERRY.cell);
  for (let cx = x0 - r; cx <= x0 + r; cx++) for (let cz = z0 - r; cz <= z0 + r; cz++) { const s = ferryAt(cx, cz, SEED); if (s) out.push({ cx, cz, s }); }
  return out.sort((a, b) => Math.hypot(a.s.x - x, a.s.z - z) - Math.hypot(b.s.x - x, b.s.z - z));
};
const spawn = spawnCamp(SEED)!;
const SITES = ferriesNear(spawn.x, spawn.z, 12);
const depth = (x: number, z: number) => { const [l, w] = surfaceAt(x, z, SEED, S); return w - l; };
/** Ferry (cx, cz)'s part k: logs 0 to 4, 5 the post at the cable's first end, 6 at its second, 7 the ring. */
const part = (cx: number, cz: number, k: number) => freeRocks().find((b) => b.tier === PROP_TIER && b.ix === cellName(FERRY, cx) && b.iz === cz * 8 + k);
/** How far along its cable (m from its first end, level) a body is, and how far downstream of it. */
const along = (s: FerrySite, b: { x: number; z: number }) => (b.x - s.c.x1) * s.ux + (b.z - s.c.z1) * s.uz;
const down = (s: FerrySite, b: { x: number; z: number }) => (b.x - s.c.x1) * s.fx + (b.z - s.c.z1) * s.fz;
const span = (s: FerrySite) => Math.hypot(s.c.x2 - s.c.x1, s.c.z2 - s.c.z1);
const lashed = (logs: RockBody[]) => logs.slice(1).every((b, k) => Math.abs(Math.hypot(b.x - logs[k].x, b.y - logs[k].y, b.z - logs[k].z) - RAFT.log[1] - RAFT.gap) < 0.05);

describe('cable ferries on the rivers', () => {
  test('where a river is too deep to pole across and 20 to 80 m wide: a cable from bank to bank across the flow, a raft by its first bank', () => {
    console.log(`${SITES.length} ferries in the 625 cells about the spawn camp, the nearest ${Math.hypot(SITES[0].s.x - spawn.x, SITES[0].s.z - spawn.z).toFixed(0)} m from it; cables ${SITES.map(({ s }) => span(s).toFixed(0)).join(', ')} m`);
    expect(SITES.length).toBeGreaterThanOrEqual(8);
    for (const { s } of SITES) {
      expect(depth(s.x, s.z)).toBeGreaterThan(RAFT.pole);
      surfaceAt(s.x, s.z, SEED, S);
      expect(lastFlow()[2]).toBeGreaterThanOrEqual(FERRY.flow[0]);
      // (across the flow, its ends over the water by `high`)
      expect(Math.abs(s.ux * s.fx + s.uz * s.fz)).toBeLessThan(1e-6);
      expect(span(s)).toBeGreaterThanOrEqual(FERRY.wide[0]);
      expect(span(s)).toBeLessThanOrEqual(FERRY.wide[1] + 2 * FERRY.up);
      for (const y of [s.c.y1, s.c.y2]) expect(y - s.water).toBeCloseTo(FERRY.high, 3);
      // (its posts on dry land past its ends)
      for (const [x, , z] of s.posts) { const [l, w] = surfaceAt(x, z, SEED, S); expect(l).toBeGreaterThanOrEqual(w + FERRY.bank); }
      // (the raft on water deep enough under all of it)
      const [L, D] = RAFT.log, w = RAFT.logs * (D + RAFT.gap) / 2;
      for (const [a, c] of [[0, 0], [1, 1], [1, -1], [-1, 1], [-1, -1]]) expect(depth(s.raft[0] + s.fx * a * L / 2 + s.ux * c * w, s.raft[1] + s.fz * a * L / 2 + s.uz * c * w)).toBeGreaterThanOrEqual(RAFT.under);
    }
  });

  test('worked out quickly: a cell looked over in under 20 ms (warm), the widest rivers too', () => {
    // (ferryAt alone, the faster of two calls (a collection mid-call doubled one): the cell's raft found first, as the game finds it, its bridge not looked for; once a cell, the first time it comes near: a river wider than `wide` is given up on without walking 80 m of shore from every look point)
    const x0 = Math.floor(spawn.x / FERRY.cell), z0 = Math.floor(spawn.z / FERRY.cell), ms: number[] = [];
    for (let cx = x0 - 12; cx <= x0 + 12; cx++) for (let cz = z0 - 12; cz <= z0 + 12; cz++) { const r = raftAt(cx, cz, SEED), t = [0, 1].map(() => { const t0 = performance.now(); ferryAt(cx, cz, SEED, null, r); return performance.now() - t0; }); ms.push(Math.min(...t)); }
    ms.sort((a, b) => a - b);
    console.log(`ferryAt: ${(ms.reduce((a, b) => a + b, 0) / ms.length).toFixed(2)} ms on average, ${ms[ms.length - 1].toFixed(1)} ms at worst of ${ms.length} cells`);
    expect(ms[ms.length - 1]).toBeLessThan(20);
  }, 60000);
});

describe('a cable ferry in play', () => {
  /**
   * A session with the hero by the ferry's first post, the ferry settled 2 s (`aboard`: then the hero stepped onto its
   * middle log, and stood on it as the game stands them on a rock); run(n, each) steps it n frames.
   */
  const at = async (cx: number, cz: number, s: FerrySite, aboard: boolean) => {
    resetRocks();
    const [x, , z] = s.posts[0], h = { x, y: E(x, z), z, yaw: 0, vx: 0, vy: 0, vz: 0 };
    const ses = new PhysicsSession(J, SEED, async (x0, z0, n, ss, oy) => sampleWindow(E, x0, z0, n, ss, oy), x, h.y, z);
    let on = false;
    const run = async (n: number, each?: (i: number) => void) => {
      for (let i = 0; i < n; i++) {
        each?.(i);
        if (on) { const top = collideRocks(h, h.y, SEED, 0.35, 0.5, 1.7, HERO.walkSlope); if (top > -Infinity) h.y = top + PLAYER.groundBias; }
        ses.frame(DT, h.x, h.y, h.z, h);
        for (const r of freeRocks()) if ((r.state === 'flying' || r.state === 'rolling') && ses.stepRock(r, DT) === 'water') dropRock(r);
        await Promise.resolve();
      }
    };
    await run(120);
    const logs = [0, 1, 2, 3, 4].map((k) => part(cx, cz, k)!), ring = part(cx, cz, 7)!;
    if (aboard) { h.x = logs[2].x; h.z = logs[2].z; h.y = logs[2].y + RAFT.log[1] / 2 + PLAYER.groundBias; on = true; await run(30); }
    return { ses, run, h, logs, ring, posts: [part(cx, cz, 5)!, part(cx, cz, 6)!] };
  };
  /** Whether the hero is on the raft (over its logs, about its middle log). */
  const aboardOf = (h: { x: number; z: number }, m: RockBody) => {
    const [ex, , ez] = turned(m, [0, 1, 0]), ax = ex - m.x, az = ez - m.z, dx = h.x - m.x, dz = h.z - m.z;
    return Math.abs(dx * ax + dz * az) <= RAFT.log[0] / 2 + 0.3 && Math.abs(-dx * az + dz * ax) <= RAFT.logs * (RAFT.log[1] + RAFT.gap) / 2 + 0.3;
  };

  test('its parts: five logs along the flow, two posts on the banks, a ring on the cable; left alone 10 s it stays, held by its rope against the current', async () => {
    const { cx, cz, s } = SITES[0];
    const { ses, run, logs, ring, posts } = await at(cx, cz, s, false);
    expect(logs.every((b) => b?.kind === LOG)).toBe(true);
    expect(posts.every((b) => b)).toBe(true);
    expect(ring).toBeDefined();
    const a0 = along(s, logs[2]);
    await run(600);
    const ra = along(s, ring), rd = down(s, ring), ld = down(s, logs[2]), drift = Math.abs(along(s, logs[2]) - a0);
    console.log(`left 10 s on a ${surfaceAt(s.x, s.z, SEED, S) && lastFlow()[2].toFixed(2)} m/s river, a ${span(s).toFixed(1)} m cable: the ring ${ra.toFixed(2)} m along it, ${rd.toFixed(3)} m off it; the raft's middle ${ld.toFixed(2)} m downstream of it, ${drift.toFixed(2)} m along it from where it was`);
    expect(Math.abs(rd)).toBeLessThan(0.05);
    expect(ld).toBeGreaterThan(RAFT.log[0] / 2);
    expect(ld).toBeLessThan(FERRY.tie + RAFT.log[0] / 2 + 0.5);
    expect(drift).toBeLessThan(2);
    expect(lashed(logs)).toBe(true);
    ses.dispose();
  }, 120000);

  test('aboard, each press pulls it along the cable the way the hero faces: across the river, the hero with it', async () => {
    const { cx, cz, s } = SITES[0];
    const { ses, run, h, logs } = await at(cx, cz, s, true);
    h.yaw = Math.atan2(s.ux, s.uz);
    const a0 = along(s, logs[2]);
    let pulled = 0;
    await run(600, (i) => { if (i % 30 === 0 && ses.pull(h)) pulled++; });
    const went = along(s, logs[2]) - a0;
    console.log(`pulled ${pulled} times in 10 s facing the far bank: it went ${went.toFixed(2)} m along the cable (of ${span(s).toFixed(1)}), the hero ${aboardOf(h, logs[2]) ? 'aboard' : 'off it'}, ${down(s, logs[2]).toFixed(2)} m downstream of the cable`);
    expect(pulled).toBe(20);
    expect(went).toBeGreaterThan(10);
    expect(aboardOf(h, logs[2])).toBe(true);
    expect(lashed(logs)).toBe(true);
    // (facing back: it comes back)
    h.yaw = Math.atan2(-s.ux, -s.uz);
    const a1 = along(s, logs[2]);
    await run(300, (i) => { if (i % 30 === 0) ses.pull(h); });
    console.log(`then 5 s facing back: ${(a1 - along(s, logs[2])).toFixed(2)} m back`);
    expect(a1 - along(s, logs[2])).toBeGreaterThan(4);
    ses.dispose();
  }, 120000);

  test('pulled to the far bank, it stops there (at the cable’s end, or aground in the shallows under it), and stays', async () => {
    const { cx, cz, s } = SITES[0];
    const { ses, run, h, logs, ring } = await at(cx, cz, s, true);
    h.yaw = Math.atan2(s.ux, s.uz);
    // (pulled twice a second, a second at a time, till its ring stops: 5 cm in a second)
    let t = 0;
    for (; t < 120; t++) { const r0 = along(s, ring); await run(60, (i) => { if (i % 30 === 0) ses.pull(h); }); if (t > 5 && along(s, ring) - r0 < 0.05) break; }
    const r1 = along(s, ring);
    await run(300);
    const r = along(s, ring), [l, w] = surfaceAt(logs[2].x, logs[2].z, SEED, S);
    console.log(`stopped at the far bank in ${t + 1} s: the ring ${r1.toFixed(2)} m along the ${span(s).toFixed(1)} m cable, ${r.toFixed(2)} after 5 s more, the raft's middle on water ${(w - l).toFixed(2)} m deep, the hero ${aboardOf(h, logs[2]) ? 'aboard' : 'off it'}`);
    expect(r1).toBeGreaterThan(span(s) - 4);
    expect(r1).toBeLessThanOrEqual(span(s) + 0.01);
    expect(Math.abs(r - r1)).toBeLessThan(0.5);
    expect(aboardOf(h, logs[2])).toBe(true);
    ses.dispose();
  }, 300000);

  test('off it, the action key does not pull it', async () => {
    const { cx, cz, s } = SITES[0];
    const { ses, run, h, logs } = await at(cx, cz, s, false);
    h.yaw = Math.atan2(s.ux, s.uz);
    const a0 = along(s, logs[2]);
    ses.pull(h);
    await run(120);
    expect(Math.abs(along(s, logs[2]) - a0)).toBeLessThan(0.3);
    ses.dispose();
  }, 120000);

  test('a stroke through its cable cuts it: the river takes the raft', async () => {
    const { cx, cz, s } = SITES[0];
    const { ses, run, logs, ring } = await at(cx, cz, s, false);
    const d0 = down(s, logs[2]);
    // (an arrow's step through the cable, 3 m along it from the ring toward its middle, square to it)
    const k = along(s, ring) + 3 * Math.sign(span(s) / 2 - along(s, ring)), x = s.c.x1 + s.ux * k, z = s.c.z1 + s.uz * k, y = ring.y;
    expect(ses.cut(x - s.fx, y, z - s.fz, x + s.fx, y, z + s.fz)).toBe(true);
    await run(600);
    const went = down(s, logs[2]) - d0;
    console.log(`its cable cut: 10 s on the raft ${went.toFixed(2)} m farther downstream`);
    expect(went).toBeGreaterThan(5);
    ses.dispose();
  }, 120000);

  test('kept as left (docs/PHYSICS.md, "Kept as left"): its cable cut, then left till it is out of play, it is not tied again when the hero comes back', async () => {
    const { cx, cz, s } = SITES[0];
    const { ses, run, h, logs, ring } = await at(cx, cz, s, false);
    const d0 = down(s, logs[2]);
    const k = along(s, ring) + 3 * Math.sign(span(s) / 2 - along(s, ring)), x = s.c.x1 + s.ux * k, z = s.c.z1 + s.uz * k, y = ring.y;
    expect(ses.cut(x - s.fx, y, z - s.fz, x + s.fx, y, z + s.fz)).toBe(true);
    await run(600);
    const went = down(s, logs[2]) - d0, x0 = h.x, y0 = h.y;
    h.x = x0 + 1000; h.y = E(h.x, h.z);
    let away = 0;
    for (; away < 600 && logs.some((p) => freeRocks().includes(p)); away++) await run(1);
    const out = !logs.some((p) => freeRocks().includes(p));
    h.x = x0; h.y = y0;
    await run(300);
    const back = down(s, logs[2]) - d0;
    console.log(`its cable cut, 10 s on ${went.toFixed(2)} m downstream; out of play after ${away} frames away: ${out}; back, 5 s on ${back.toFixed(2)} m downstream`);
    expect(went).toBeGreaterThan(5);
    expect(back).toBeGreaterThan(went - 0.5);
    ses.dispose();
  }, 120000);
});
