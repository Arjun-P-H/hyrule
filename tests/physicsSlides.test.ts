/**
 * Rockslides (docs/PHYSICS.md, "Rockslides"): stones perched on a slope over a camp, held back by a wedge log pinned
 * across the fall line. A blade's or an arrow's stroke through the log, or a stone striking it hard, lets it go, and
 * the stones roll down onto the camp, striking whoever stands in their way.
 */
import { beforeAll, describe, expect, test } from 'bun:test';
import { DEFAULT_SEED as SEED, FOE } from '../src/lib/constants';
import { spawnCamp, campsNear, type Camp } from '../src/lib/combat/foes';
import { elevation, surfaceAt } from '../src/lib/terrainMath';
import { PROP_TIER } from '../src/lib/rocks/tiers';
import { addFree, freeRocks, looseBody, movedRock, resetRocks, type RockBody } from '../src/lib/rocks/field';
import { PHYS, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { PhysicsSession, type HeroBody } from '../src/lib/physics/session';
import { SLIDE, cellName, slideOf, type SlideSite } from '../src/lib/physics/props';

const DT = PHYS.dt, E = (x: number, z: number) => elevation(x, z, SEED, 0), S: [number, number] = [0, 0];
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

const spawn = spawnCamp(SEED)!;
const CAMPS: Camp[] = campsNear(spawn.x, spawn.z, 1500, SEED, []);
/** Camps with a rockslide over them, nearest the spawn camp first. */
const SL = CAMPS.map((c) => ({ c, s: slideOf(c, SEED) })).filter((o): o is { c: Camp; s: SlideSite } => !!o.s)
  .sort((a, b) => Math.hypot(a.c.x - spawn.x, a.c.z - spawn.z) - Math.hypot(b.c.x - spawn.x, b.c.z - spawn.z));

describe('rockslides', () => {
  test('many camps have one: on a dry slope over the camp, falling toward it', () => {
    console.log(`${SL.length} rockslides over the ${CAMPS.length} camps within 1.5 km of the spawn camp`);
    expect(SL.length).toBeGreaterThan(CAMPS.length / 4);
    for (const { c, s } of SL) {
      const d = Math.hypot(s.x - c.x, s.z - c.z);
      expect(d).toBeGreaterThanOrEqual(SLIDE.near[0] - 1e-6);
      expect(d).toBeLessThanOrEqual(SLIDE.near[1] + 1e-6);
      expect(((c.x - s.x) * s.dx + (c.z - s.z) * s.dz) / d).toBeGreaterThan(SLIDE.aim);
      expect(s.slope).toBeGreaterThanOrEqual(SLIDE.slope[0]);
      expect(s.slope).toBeLessThanOrEqual(SLIDE.slope[1]);
      expect(s.land - E(c.x, c.z)).toBeGreaterThanOrEqual(SLIDE.rise);
      const [l, wl] = surfaceAt(s.x, s.z, SEED, S);
      expect(l).toBeGreaterThan(wl + SLIDE.dry);
    }
  });
});

/** The parts of camp c's rockslide in play: 0 its wedge log, 1… its stones. */
const parts = (c: Camp) => {
  const ix = cellName(SLIDE, Math.floor(c.x / FOE.campCell)), iz0 = Math.floor(c.z / FOE.campCell) * 8 + (c.key === -1 ? 4 : 0);
  return Array.from({ length: SLIDE.stones + 1 }, (_, k) => freeRocks().find((b) => b.tier === PROP_TIER && b.ix === ix && b.iz === iz0 + k));
};

describe('every rockslide', () => {
  test('held: its log pinned where it lies, its stones at rest against it (5 s)', async () => {
    const lines: string[] = [];
    let worst = 0, log = 0, fastest = 0;
    for (const { c, s } of SL) {
      resetRocks();
      // (the hero 3.2 m along the log from its middle, out of the stones' way)
      const hx = s.x - s.dz * 3.2, hz = s.z + s.dx * 3.2, hy = E(hx, hz);
      const ses = new PhysicsSession(J, SEED, async (x0, z0, n, ss, oy) => sampleWindow(E, x0, z0, n, ss, oy), hx, hy, hz);
      const run = async (n: number) => { for (let i = 0; i < n; i++) { ses.frame(DT, hx, hy, hz); for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') ses.stepRock(r, DT); await Promise.resolve(); } };
      await run(60);
      const ps = parts(c) as RockBody[];
      expect(ps.every((b) => b !== undefined)).toBe(true);
      const before = ps.map((b) => [b.x, b.y, b.z]);
      await run(300);
      const moved = ps.map((b, i) => Math.hypot(b.x - before[i][0], b.y - before[i][1], b.z - before[i][2]));
      log = Math.max(log, moved[0]); worst = Math.max(worst, ...moved.slice(1)); fastest = Math.max(fastest, ...ps.map((b) => Math.hypot(b.vx, b.vy, b.vz)));
      lines.push(`${s.slope.toFixed(2)}: ${moved.slice(1).map((m) => m.toFixed(3)).join('/')}`);
      ses.dispose();
    }
    console.log(`${SL.length} rockslides held 5 s: the logs moved ${log.toFixed(4)} m at most, the stones (by the slope under them) ${lines.join(', ')} m; the fastest ${fastest.toFixed(3)} m/s at the end`);
    expect(log).toBeLessThan(0.01);
    expect(worst).toBeLessThan(0.15);
    expect(fastest).toBeLessThan(0.02);
  }, 600000);
});

describe('a rockslide in play', () => {
  const { c, s } = SL[0];
  /** Along the log (across the fall line). */
  const ax = -s.dz, az = s.dx;
  /** The hero 1.2 m past the log's end, facing back along it (out of the stones' way). */
  const h: HeroBody = { x: s.x + ax * (SLIDE.log[0] / 2 + 1.2), y: 0, z: s.z + az * (SLIDE.log[0] / 2 + 1.2), yaw: Math.atan2(-ax, -az) };
  h.y = E(h.x, h.z);
  /** A body standing on the fall line `d` m below the log. */
  const below = (d: number): HeroBody => { const x = s.x + s.dx * d, z = s.z + s.dz * d; return { x, y: E(x, z), z, yaw: 0 }; };
  const at = async (foe?: HeroBody) => {
    resetRocks();
    const ses = new PhysicsSession(J, SEED, async (x0, z0, n, ss, oy) => sampleWindow(E, x0, z0, n, ss, oy), h.x, h.y, h.z);
    const run = async (n: number, each?: (i: number) => void) => {
      for (let i = 0; i < n; i++) {
        each?.(i);
        ses.frame(DT, h.x, h.y, h.z, h, foe ? [foe] : undefined);
        for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') ses.stepRock(r, DT);
        await Promise.resolve();
      }
    };
    await run(120);
    /** The hero's blade stroke as combat hands it on: knee high, from 0.5 m ahead to its reach (2.25 m). */
    const stroke = () => { const fx = Math.sin(h.yaw), fz = Math.cos(h.yaw); ses.cut(h.x + fx * 0.5, h.y + 0.3, h.z + fz * 0.5, h.x + fx * 2.25, h.y + 0.3, h.z + fz * 2.25); };
    return { ses, run, ps: parts(c) as RockBody[], stroke };
  };
  /** How far b is from the camp's fire. */
  const toCamp = (b: { x: number; z: number }) => Math.hypot(b.x - c.x, b.z - c.z);

  test('a blade’s stroke through its log lets it go: the stones roll down toward the camp', async () => {
    const { ses, run, ps, stroke } = await at();
    const d0 = ps.map(toCamp), y0 = ps.map((b) => b.y);
    await run(360, (i) => { if (i < 20) stroke(); });
    const d1 = ps.map(toCamp);
    console.log(`struck: 6 s on, toward the camp by ${d0.map((d, i) => (d - d1[i]).toFixed(1)).join(', ')} m (the log first), down by ${y0.map((y, i) => (y - ps[i].y).toFixed(1)).join(', ')} m`);
    for (let i = 1; i < ps.length; i++) expect(d0[i] - d1[i]).toBeGreaterThan(4);
    ses.dispose();
  }, 120000);

  test('kept as left (docs/PHYSICS.md, "Kept as left"): let go, then left till it is out of play, its log and stones lie where they came to rest when the hero comes back, not set again', async () => {
    const { run, ps, stroke, ses } = await at();
    const d0 = ps.map(toCamp);
    await run(360, (i) => { if (i < 20) stroke(); });
    // (5 s more: what still rolls comes to rest)
    await run(300);
    const lay = ps.map((b) => [b.x, b.y, b.z]), x0 = h.x, y0 = h.y;
    h.x = x0 + 1000; h.y = E(h.x, h.z);
    let away = 0;
    for (; away < 600 && ps.some((p) => freeRocks().includes(p)); away++) await run(1);
    const out = !ps.some((p) => freeRocks().includes(p));
    h.x = x0; h.y = y0;
    await run(120);
    const off = ps.map((b, i) => Math.hypot(b.x - lay[i][0], b.y - lay[i][1], b.z - lay[i][2]));
    console.log(`let go, out of play after ${away} frames away; back, toward the camp by ${d0.map((d, i) => (d - toCamp(ps[i])).toFixed(1)).join(', ')} m, at most ${(Math.max(...off) * 1000).toFixed(1)} mm from where they lay`);
    expect(out).toBe(true);
    for (let i = 1; i < ps.length; i++) expect(d0[i] - toCamp(ps[i])).toBeGreaterThan(4);
    // (each is made again where it lay and settles there again, as every object coming back into play does: 0.105 m)
    expect(Math.max(...off)).toBeLessThan(0.2);
    ses.dispose();
  }, 120000);

  test('a body striking its log hard lets it go (a crate falling onto it at 8 m/s)', async () => {
    const { ses, run, ps } = await at();
    // (over the log's downhill side, clear of the stones that lean over it)
    const k = looseBody(PROP_TIER, 7, 9002, 8, 0.8, 1), [log] = ps;
    k.x = log.x + s.dx * 0.5; k.z = log.z + s.dz * 0.5; k.y = log.y + 1.5; k.state = 'flying';
    k.vx = 0; k.vy = -8; k.vz = 0;
    movedRock(k);
    addFree(k, SEED);
    const d0 = ps.map(toCamp);
    await run(360);
    const d1 = ps.map(toCamp);
    console.log(`struck by a falling crate: 6 s on, the stones toward the camp by ${d0.slice(1).map((d, i) => (d - d1[i + 1]).toFixed(1)).join(', ')} m`);
    for (let i = 1; i < ps.length; i++) expect(d0[i] - d1[i]).toBeGreaterThan(4);
    ses.dispose();
  }, 120000);

  test('a crate set down on its log at 1 m/s does not let it go', async () => {
    const { ses, run, ps } = await at();
    const k = looseBody(PROP_TIER, 7, 9003, 8, 0.8, 1), [log] = ps, before = ps.map((b) => [b.x, b.z]);
    k.x = log.x + s.dx * 0.5; k.z = log.z + s.dz * 0.5; k.y = log.y + 0.8; k.state = 'flying';
    k.vx = 0; k.vy = -1; k.vz = 0;
    movedRock(k);
    addFree(k, SEED);
    await run(240);
    const moved = Math.max(...ps.map((b, i) => Math.hypot(b.x - before[i][0], b.z - before[i][1])));
    console.log(`a crate set down on it at 1 m/s: the most any part moved ${moved.toFixed(3)} m, the log ${ses['stuck'].pinned(log) ? 'still pinned' : 'let go'}`);
    expect(moved).toBeLessThan(0.05);
    ses.dispose();
  }, 120000);

  test('a stroke beside its log does not let it go', async () => {
    const { ses, run, ps } = await at();
    const before = ps.map((b) => [b.x, b.z]);
    // (a level stroke along the fall line 1 m past the log's end)
    const ex = s.x + ax * (SLIDE.log[0] / 2 + 1), ez = s.z + az * (SLIDE.log[0] / 2 + 1);
    await run(120, (i) => { if (i < 20) ses.cut(ex - s.dx, E(ex, ez) + 0.3, ez - s.dz, ex + s.dx, E(ex, ez) + 0.3, ez + s.dz); });
    const moved = Math.max(...ps.map((b, i) => Math.hypot(b.x - before[i][0], b.z - before[i][1])));
    console.log(`a stroke 1 m past its end: the most any part moved ${moved.toFixed(3)} m`);
    expect(moved).toBeLessThan(0.05);
    ses.dispose();
  }, 120000);

  test('let go, its stones strike one standing below', async () => {
    const foe = below(8), { ses, run, ps, stroke } = await at(foe);
    let hit = 0;
    await run(360, (i) => { if (i < 20) stroke(); for (const b of ses.blows) if (b.on === foe && ps.includes(b.b)) hit = Math.max(hit, b.speed); });
    console.log(`one standing 8 m below on the fall line: ${hit ? `struck at ${hit.toFixed(2)} m/s` : 'no blow'}`);
    expect(hit).toBeGreaterThan(2.5);
    ses.dispose();
  }, 120000);
});
