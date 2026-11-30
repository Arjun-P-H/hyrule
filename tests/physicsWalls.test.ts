/**
 * Walls that come down (docs/PHYSICS.md, "Walls"): a dry-stone wall in a camp, across its trebuchet's line where the
 * stone comes down (in place of its tower at every other camp); each block one of the game's own objects, laid in
 * courses and held by nothing but its weight, so whatever strikes it hard enough (the trebuchet's stone, a crate
 * flung) knocks it down.
 */
import { beforeAll, describe, expect, test } from 'bun:test';
import { DEFAULT_SEED as SEED, FOE, HERO, PLAYER } from '../src/lib/constants';
import { campsNear, spawnCamp } from '../src/lib/combat/foes';
import { elevation, surfaceAt, waterLevel } from '../src/lib/terrainMath';
import { PROP_TIER } from '../src/lib/rocks/tiers';
import { ROCK_KINDS, ROCK_LODS, ROCK_VERTEX_BYTES, buildRockModels } from '../src/lib/rocks/models';
import { collideRocks, dropRock, freeRocks, resetRocks, rockMeet, type RockBody } from '../src/lib/rocks/field';
import { PHYS, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';
import { turned } from '../src/lib/physics/joints';
import { Props, TOWER, WALL, cellName, towerOf, wallOf } from '../src/lib/physics/props';
import { trebuchetOf } from '../src/lib/physics/trebuchets';

const DT = PHYS.dt, E = (x: number, z: number) => elevation(x, z, SEED, 0), ASHLAR = ROCK_KINDS.indexOf('ashlar');
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

// (the spawn camp's land is too steep for one: the nearest camp to it with a wall)
const spawn = spawnCamp(SEED)!;
const WALLED = campsNear(spawn.x, spawn.z, 3000, SEED, []).filter((c) => wallOf(c, SEED)).sort((a, b) => Math.hypot(a.x - spawn.x, a.z - spawn.z) - Math.hypot(b.x - spawn.x, b.z - spawn.z));
const camp = WALLED[0];
const CX = Math.floor(camp.x / FOE.campCell), CZ = Math.floor(camp.z / FOE.campCell), SP = camp.key === -1;
const site = wallOf(camp, SEED)!;
/** The camp's wall's block k's name, and its first ring crate's. */
const named = (k: number): [number, number] => [cellName(WALL, CX), CZ * 128 + (SP ? 64 : 0) + k];
const CRATE: [number, number] = [CX, CZ * 8 + (SP ? 4 : 0)];
/** A block's footprint corners and middle, on the land. */
const under = (b: RockBody) => [[0, 0], [-1, -1], [1, -1], [-1, 1], [1, 1]].map(([u, v]) => turned(b, [u * b.ax * b.size / 2, 0, v * b.az * b.size / 2]));

test('a stone block is drawn as dressed stone, and its body is a box', () => {
  expect(ASHLAR).toBeGreaterThanOrEqual(0);
  const m = buildRockModels(), dv = new DataView(m.vertices);
  const fine = m.meshes[ASHLAR * ROCK_LODS], coarse = m.meshes[ASHLAR * ROCK_LODS + ROCK_LODS - 1];
  expect(fine.count).toBeGreaterThan(coarse.count);
  // (the body is the coarsest mesh's hull: every point a corner of the unit cube)
  for (let v = 0; v < coarse.count; v++) {
    const o = (coarse.first + v) * ROCK_VERTEX_BYTES;
    for (let a = 0; a < 3; a++) expect(Math.abs(dv.getFloat32(o + 4 * a, true))).toBeCloseTo(0.5, 6);
  }
  // (stone, not wood: its vertices' material)
  for (let v = 0; v < fine.count; v++) expect(dv.getUint8((fine.first + v) * ROCK_VERTEX_BYTES + 19)).toBe(255);
});

describe('a wall in a camp', () => {
  test("a camp's stands on its trebuchet's line about where a tower would (where the stone comes down)", () => {
    const t = trebuchetOf(camp, SEED)!, along = (site.x - t.x) * t.fx + (site.z - t.z) * t.fz;
    expect(site).not.toBeNull();
    expect(Math.abs((site.x - t.x) * -t.fz + (site.z - t.z) * t.fx)).toBeLessThan(1e-9);
    expect(Math.abs(along - TOWER.hit)).toBeLessThan(2.5);
    // (it runs square across the line)
    expect(Math.abs(site.ux * t.fx + site.uz * t.fz)).toBeLessThan(1e-9);
  });

  test('about the spawn, a share of camps have one (and no tower), dry under every block and clear of the fire; about as many keep their tower', () => {
    const camps = campsNear(0, 0, 3000, SEED, []).slice(0, 100);
    let n = 0, towers = 0;
    const p = new Props(SEED);
    for (const c of camps) {
      const s = wallOf(c, SEED);
      if (towerOf(c, SEED)) towers++;
      if (!s) continue;
      n++;
      expect(towerOf(c, SEED)).toBeNull();
      resetRocks();
      const cx = Math.floor(c.x / FOE.campCell), cz = Math.floor(c.z / FOE.campCell);
      const blocks = Array.from({ length: WALL.blocks }, (_, k) => p.ofCell(cellName(WALL, cx), cz * 128 + (c.key === -1 ? 64 : 0) + k)!);
      expect(blocks.every((b) => b !== null)).toBe(true);
      for (const b of blocks) for (const [x, , z] of under(b)) {
        expect(E(x, z)).toBeGreaterThan(waterLevel(x, z, SEED) + 0.3);
        expect(Math.hypot(x - c.x, z - c.z)).toBeGreaterThanOrEqual(WALL.fire);
      }
    }
    console.log(`walls: ${n} of ${camps.length} camps, towers ${towers}`);
    expect(n).toBeGreaterThan(camps.length / 5);
    expect(towers).toBeGreaterThan(camps.length / 4);
  });

  test(`its ${WALL.blocks} blocks: courses in a running bond, the bottom one on the land, each course on the one under it, all one way`, () => {
    resetRocks();
    const p = new Props(SEED), blocks = Array.from({ length: WALL.blocks }, (_, k) => p.ofCell(...named(k)));
    expect(blocks.every((b) => b !== null)).toBe(true);
    expect(p.ofCell(...named(WALL.blocks))).toBeNull();
    const bs = blocks as RockBody[], H = WALL.block[1];
    for (const b of bs) {
      expect(b.kind).toBe(ASHLAR);
      // (its long side runs along the wall)
      const [ex, , ez] = turned(b, [1, 0, 0]);
      expect(Math.abs((ex - b.x) * site.ux + (ez - b.z) * site.uz)).toBeCloseTo(1, 6);
    }
    const tops = new Map<number, number[]>(), mids = new Map<number, number[]>();
    for (const b of bs) {
      const c = Math.round((b.y + b.size * b.ay / 2 - site.bed) / (H + WALL.gap));
      (tops.get(c) ?? tops.set(c, []).get(c)!).push(b.y + b.size * b.ay / 2);
      (mids.get(c) ?? mids.set(c, []).get(c)!).push((b.x - site.x) * site.ux + (b.z - site.z) * site.uz);
      if (c === 0) {
        // (the bottom course stands on the land: its foot on the highest land under it, its top the bed's)
        const foot = b.y - b.size * b.ay / 2, land = Math.max(...under(b).map(([x, , z]) => E(x, z)));
        expect(foot - land).toBeGreaterThanOrEqual(0);
        expect(foot - land).toBeLessThan(0.02);
      }
    }
    expect([...tops.keys()].sort()).toEqual(Array.from({ length: WALL.courses }, (_, c) => c));
    // (each course level, and a gap over the one under it)
    for (const [c, t] of tops) for (const y of t) expect(y).toBeCloseTo(site.bed + c * (H + WALL.gap), 6);
    // (a running bond: no joint over a joint; each joint of a course is over the middle of a block under it)
    const L = WALL.block[0] + WALL.gap;
    for (let c = 1; c < WALL.courses; c++) {
      const joints = (k: number) => mids.get(k)!.sort((a, b) => a - b).slice(0, -1).map((m, i, a) => (m + mids.get(k)![i + 1]) / 2);
      for (const j of joints(c)) expect(Math.min(...joints(c - 1).map((o) => Math.abs(o - j)))).toBeGreaterThan(L / 4);
    }
  });

  test('a camp west of x = 0 has its wall in play', () => {
    resetRocks();
    const c = campsNear(-6000, 0, 3000, SEED, []).find((c) => c.x < 0 && wallOf(c, SEED))!;
    new Props(SEED).near(c.x, c.z);
    const cx = Math.floor(c.x / FOE.campCell);
    expect(freeRocks().filter((b) => b.tier === PROP_TIER && b.ix === cellName(WALL, cx)).length).toBe(WALL.blocks);
  });
});

describe('a wall in play', () => {
  /** A session at (x, z), the hero there; run(n) steps it n frames, what flies flying on and what sinks gone. */
  const at = async (x: number, z: number) => {
    resetRocks();
    const y = E(x, z), h = { x, y, z, yaw: 0 };
    const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), x, y, z), sank = new Set<RockBody>();
    const run = async (n: number) => {
      for (let i = 0; i < n; i++) {
        ses.frame(DT, h.x, h.y, h.z, h);
        for (const r of freeRocks()) if ((r.state === 'flying' || r.state === 'rolling') && ses.stepRock(r, DT) === 'water') { sank.add(r); dropRock(r); }
        await Promise.resolve();
      }
    };
    await run(60);
    const blocks = Array.from({ length: WALL.blocks }, (_, k) => freeRocks().find((b) => b.tier === PROP_TIER && b.ix === named(k)[0] && b.iz === named(k)[1])!);
    return { ses, run, h, blocks, sank };
  };
  const moved = (bs: RockBody[], was: number[][], m: number) => bs.filter((b, i) => Math.hypot(b.x - was[i][0], b.y - was[i][1], b.z - was[i][2]) > m).length;
  // (the camp's side of the wall: the hero there faces it)
  const side = () => { const l = Math.hypot(camp.x - site.x, camp.z - site.z); return [site.x + (camp.x - site.x) / l * 3, site.z + (camp.z - site.z) / l * 3]; };

  test('it stands: 5 s on, every block where it was laid', async () => {
    const [x, z] = side();
    const { ses, run, blocks } = await at(x, z);
    expect(blocks.every((b) => b !== undefined)).toBe(true);
    const was = blocks.map((b) => [b.x, b.y, b.z]);
    await run(300);
    const most = Math.max(...blocks.map((b, i) => Math.hypot(b.x - was[i][0], b.y - was[i][1], b.z - was[i][2])));
    console.log(`standing 5 s: its blocks moved at most ${most.toFixed(4)} m`);
    expect(most).toBeLessThan(0.02);
    ses.dispose();
  });

  test('walked into, a standing wall is a wall: the hero pushes none of it', async () => {
    const [x, z] = side(), l = Math.hypot(x - site.x, z - site.z), ux = (x - site.x) / l, uz = (z - site.z) / l;
    const { ses, h, blocks } = await at(x, z);
    const was = blocks.map((b) => [b.x, b.y, b.z]);
    const walker = h as typeof h & { vx: number; vz: number };
    let met = false, pushed = false;
    for (let i = 0; i < 180; i++) {
      walker.vx = -ux * 4; walker.vz = -uz * 4; walker.x += walker.vx * DT; walker.z += walker.vz * DT;
      walker.yaw = Math.atan2(-ux, -uz); walker.y = E(walker.x, walker.z) + PLAYER.groundBias;
      collideRocks(walker, walker.y, SEED, 0.35, 0.5, 1.7, HERO.walkSlope);
      met ||= rockMeet(walker)?.wall?.ix === named(0)[0];
      ses.frame(DT, walker.x, walker.y, walker.z, walker);
      pushed ||= ses.pushing;
      await Promise.resolve();
    }
    expect(met).toBe(true);
    expect(pushed).toBe(false);
    expect(moved(blocks, was, 0.05)).toBe(0);
    ses.dispose();
  });

  test("its trebuchet's stone strikes it: the first shot knocks blocks out, the second breaches it (the three camps' nearest the spawn)", async () => {
    const fell: string[] = [];
    for (const c of WALLED.slice(0, 3)) {
      const t = trebuchetOf(c, SEED)!, ix = cellName(WALL, Math.floor(c.x / FOE.campCell));
      // (the hero by the trebuchet's foot, as to let it go: the window must hold the wall from there)
      const { ses, run, h } = await at(t.x - t.fx * 2 + t.fz * 1.5, t.z - t.fz * 2 - t.fx * 1.5);
      const blocks = freeRocks().filter((b) => b.tier === PROP_TIER && b.ix === ix), was = blocks.map((b) => [b.x, b.y, b.z]);
      expect(blocks.length).toBe(WALL.blocks);
      expect(blocks.every((b) => (ses as unknown as { rocks: { handle(b: RockBody): number | undefined } }).rocks.handle(b) !== undefined)).toBe(true);
      expect(ses.pull(h)).toBe(true);
      await run(300);
      const first = moved(blocks, was, 0.5);
      // (wound back, the action key again; once cocked, let go again)
      expect(ses.pull(h)).toBe(true);
      await run(720);
      expect(ses.pull(h)).toBe(true);
      await run(300);
      const second = moved(blocks, was, 0.5);
      fell.push(`${first} then ${second}`);
      expect(first).toBeGreaterThanOrEqual(1);
      expect(second).toBeGreaterThanOrEqual(6);
      ses.dispose();
    }
    console.log(`the trebuchet's stone: ${fell.join(', ')} of ${WALL.blocks} blocks over 0.5 m from where they were laid`);
  }, 120000);

  test('a crate flung into it at 12 m/s knocks blocks out of it', async () => {
    const [x, z] = side();
    const { ses, run, blocks } = await at(x, z);
    const crate = freeRocks().find((b) => b.tier === PROP_TIER && b.ix === CRATE[0] && b.iz === CRATE[1])!;
    expect(crate).toBeDefined();
    const was = blocks.map((b) => [b.x, b.y, b.z]), l = Math.hypot(x - site.x, z - site.z), ux = (x - site.x) / l, uz = (z - site.z) / l;
    // (at the top courses' middle, from the camp's side)
    crate.x = site.x + ux * 3; crate.z = site.z + uz * 3; crate.y = site.bed + (WALL.courses - 1.5) * WALL.block[1];
    crate.vx = -ux * 12; crate.vy = 1; crate.vz = -uz * 12;
    crate.state = 'flying'; crate.still = 0;
    await run(120);
    const out = moved(blocks, was, 0.2);
    console.log(`a crate flung into it: ${out} of ${WALL.blocks} blocks over 0.2 m from where they were laid`);
    expect(out).toBeGreaterThanOrEqual(1);
    ses.dispose();
  });

  test('a block fallen into deep water sinks, as stone does (a crate there floats)', async () => {
    // (the first deep water on rays out from the camp)
    const out: [number, number] = [0, 0];
    let wx = NaN, wz = NaN;
    for (let r = 20; r <= 3000 && Number.isNaN(wx); r += 20) for (let a = 0; a < 32; a++) {
      const x = camp.x + r * Math.cos(a * Math.PI / 16), z = camp.z + r * Math.sin(a * Math.PI / 16), [l, w] = surfaceAt(x, z, SEED, out);
      if (w > l + 2) { wx = x; wz = z; break; }
    }
    const { ses, run, sank } = await at(wx + 0.5, wz);
    const p = (ses as unknown as { props: Props }).props, block = p.ofCell(...named(WALL.courses * 3))!, crate = p.ofCell(...CRATE)!;
    const water = waterLevel(wx, wz, SEED);
    for (const [b, dx] of [[block, 0], [crate, 1.5]] as const) {
      b.x = wx + dx; b.z = wz; b.y = water + 1; b.vx = 0; b.vy = 0; b.vz = 0; b.state = 'flying'; b.still = 0;
    }
    await run(300);
    console.log(`let fall into water: the block ${sank.has(block) ? 'sank' : `at ${(block.y - water).toFixed(2)} m`}, the crate ${sank.has(crate) ? 'sank' : `${(crate.y - water).toFixed(2)} m from the line`}`);
    expect(sank.has(block)).toBe(true);
    expect(sank.has(crate)).toBe(false);
    ses.dispose();
  });
});
