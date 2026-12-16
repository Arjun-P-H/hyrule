/**
 * Rope swings (docs/PHYSICS.md, "Rope swings"): a rope from a bough of a tall tree at the edge of a drop (a bank, a
 * ravine's side), a bar at its end hanging over the ground; the action key, the bar within reach overhead, hangs the
 * hero from it with the run carried into the swing, out over the drop and back; let go, the hero flies on as it
 * swung; hung, the hero's feet never go under the land; a blade through the rope drops the bar and the hero.
 */
import { beforeAll, describe, expect, test } from 'bun:test';
import { DEFAULT_SEED as SEED } from '../src/lib/constants';
import { spawnCamp } from '../src/lib/combat/foes';
import { elevation, slope, surfaceAt } from '../src/lib/terrainMath';
import { trunkSection, trunksNear, type Trunk } from '../src/lib/forest/collision';
import { PROP_TIER } from '../src/lib/rocks/tiers';
import { ROCK_KINDS } from '../src/lib/rocks/models';
import { dropRock, freeRocks, resetRocks, type RockBody } from '../src/lib/rocks/field';
import { PHYS, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { PhysicsSession, type HeroBody } from '../src/lib/physics/session';
import { turned } from '../src/lib/physics/joints';
import { Props, SWING, cellName, swingAt, type SwingSite } from '../src/lib/physics/props';

const DT = PHYS.dt, E = (x: number, z: number) => elevation(x, z, SEED, 0), LOG = ROCK_KINDS.indexOf('log'), S: [number, number] = [0, 0];
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

/** The rope swings of the 256 m cells within `r` cells of (x, z), nearest first. */
const swingsNear = (x: number, z: number, r: number) => {
  const out: { cx: number; cz: number; s: SwingSite }[] = [];
  const x0 = Math.floor(x / SWING.cell), z0 = Math.floor(z / SWING.cell);
  for (let cx = x0 - r; cx <= x0 + r; cx++) for (let cz = z0 - r; cz <= z0 + r; cz++) { const s = swingAt(cx, cz, SEED); if (s) out.push({ cx, cz, s }); }
  return out.sort((a, b) => Math.hypot(a.s.x - x, a.s.z - z) - Math.hypot(b.s.x - x, b.s.z - z));
};
const spawn = spawnCamp(SEED)!;
const SITES = swingsNear(spawn.x, spawn.z, 12);
/** The land, or the water over it, at (x, z). */
const ground = (x: number, z: number) => Math.max(...surfaceAt(x, z, SEED, S));
/** Swing (cx, cz)'s part k: 0 its bough, 1 its bar. */
const part = (cx: number, cz: number, k: number) => freeRocks().find((b) => b.tier === PROP_TIER && b.ix === cellName(SWING, cx) && b.iz === cz * 2 + k);

describe('rope swings at the edges of drops', () => {
  test('about the spawn, many cells have one: from a bough of a tall tree, over dry, gentle ground, swinging out over a drop or water', () => {
    console.log(`${SITES.length} rope swings in the 625 cells about the spawn camp, the nearest ${Math.hypot(SITES[0].s.x - spawn.x, SITES[0].s.z - spawn.z).toFixed(0)} m from it; ropes ${Math.min(...SITES.map((r) => r.s.len)).toFixed(1)} to ${Math.max(...SITES.map((r) => r.s.len)).toFixed(1)} m`);
    expect(SITES.length).toBeGreaterThanOrEqual(15);
    const T: Trunk[] = [], at = new Float64Array(3);
    for (const { s } of SITES) {
      // (its tree: tall, the bough SWING.bough m out from its trunk's middle at the bough's height, over the ground it swings from)
      const t = trunksNear(s.tx, s.tz, SEED, T, false).find((u) => u.x === s.tx && u.z === s.tz)!;
      expect(t).toBeDefined();
      expect(t.top).toBeGreaterThanOrEqual(SWING.tall);
      trunkSection(t, s.py - t.y, at);
      expect([s.bx, s.bz]).toEqual([at[0], at[1]]);
      expect(Math.hypot(s.x - at[0], s.z - at[1])).toBeCloseTo(SWING.bough, 6);
      expect(s.py).toBeLessThanOrEqual(t.y + t.top);
      // (swinging out square to the bough)
      expect(Math.abs((s.x - at[0]) * s.dx + (s.z - at[1]) * s.dz)).toBeLessThan(1e-6);
      const [l, w] = surfaceAt(s.x, s.z, SEED, S);
      expect(l).toBeGreaterThanOrEqual(w + SWING.dry);
      expect(slope(s.x, s.z, SEED)).toBeLessThanOrEqual(SWING.flat);
      expect(s.land).toBeCloseTo(l, 6);
      expect(s.len).toBeGreaterThanOrEqual(SWING.rope);
      expect(s.py - s.len - SWING.bar[1] / 2).toBeCloseTo(l + SWING.rest, 6);
      // (out over a drop, or water)
      const ox = s.x + s.dx * SWING.out * s.len, oz = s.z + s.dz * SWING.out * s.len, [ol, ow] = surfaceAt(ox, oz, SEED, S);
      expect(ow > ol + SWING.dry || ol <= l - SWING.drop).toBe(true);
      // (no other trunk across its swing)
      for (const u of trunksNear(s.x, s.z, SEED, T, false)) {
        if (u.x === s.tx && u.z === s.tz) continue;
        const px = u.x - s.x, pz = u.z - s.z, a = Math.max(-SWING.out * s.len, Math.min(SWING.out * s.len, px * s.dx + pz * s.dz));
        expect(Math.hypot(px - a * s.dx, pz - a * s.dz)).toBeGreaterThanOrEqual(SWING.clear + u.r);
      }
    }
  });

  test('its two parts: a bough from the trunk, pinned, its end over the ground; a bar hung under it, across the swing', () => {
    resetRocks();
    const { cx, cz, s } = SITES[0];
    new Props(SEED).near(s.x, s.z);
    const bough = part(cx, cz, 0)!, bar = part(cx, cz, 1)!;
    expect(bough?.kind).toBe(LOG);
    expect(bar?.kind).toBe(LOG);
    // (the bough's far end, its own +y, at the knot; its near end in the trunk)
    const [ex, ey, ez] = turned(bough, [0, SWING.size * bough.ay / 2 - SWING.past, 0]);
    expect(Math.hypot(ex - s.x, ey - s.py, ez - s.z)).toBeLessThan(1e-6);
    // (the bar level, along the bough, hanging at rest over the ground)
    const [ax, ay, az] = turned(bar, [0, 1, 0]);
    expect(Math.abs(ay - bar.y)).toBeLessThan(1e-6);
    expect(Math.abs((ax - bar.x) * s.dx + (az - bar.z) * s.dz)).toBeLessThan(1e-6);
    expect(Math.hypot(bar.x - s.x, bar.z - s.z)).toBeLessThan(1e-6);
    expect(bar.y).toBeCloseTo(s.land + SWING.rest, 6);
  });

  test('west of x = 0 too, built by their names', () => {
    resetRocks();
    const west = swingsNear(-Math.abs(spawn.x) - 1500, spawn.z, 12).find((r) => r.cx < 0)!;
    expect(west).toBeDefined();
    new Props(SEED).near(west.s.x, west.s.z);
    expect(part(west.cx, west.cz, 0) && part(west.cx, west.cz, 1)).toBeTruthy();
  });
});

describe('a rope swing in play', () => {
  /** A session with the hero standing `back` m behind the bar (against its swing) moving at (vx, vz); run(n) steps it n frames, `each` called after each. */
  const at = async (s: SwingSite, cx: number, cz: number, back: number, vx = 0, vz = 0) => {
    resetRocks();
    const x = s.x - s.dx * back, z = s.z - s.dz * back;
    const h: Required<Omit<HeroBody, 'riding' | 'seated'>> = { x, y: E(x, z), z, yaw: Math.atan2(s.dx, s.dz), vx, vy: 0, vz, clinging: false, move: 'walk' };
    const ses = new PhysicsSession(J, SEED, async (x0, z0, n, ss, oy) => sampleWindow(E, x0, z0, n, ss, oy), x, h.y, z);
    const run = async (n: number, each?: () => void) => {
      for (let i = 0; i < n; i++) {
        ses.frame(DT, h.x, h.y, h.z, h);
        for (const r of freeRocks()) if ((r.state === 'flying' || r.state === 'rolling') && ses.stepRock(r, DT) === 'water') dropRock(r);
        each?.();
        await Promise.resolve();
      }
    };
    // (the hero stood still while it settles, then given its run)
    const v = [vx, vz];
    h.vx = 0; h.vz = 0;
    await run(120);
    [h.vx, h.vz] = v;
    return { ses, run, h, bar: part(cx, cz, 1)! as RockBody };
  };
  const out = (p: { x: number; z: number }, s: SwingSite) => (p.x - s.x) * s.dx + (p.z - s.z) * s.dz;

  test('hanging, it stays: 5 s at rest under its bough', async () => {
    const { cx, cz, s } = SITES[0];
    const { ses, run, bar } = await at(s, cx, cz, 3);
    expect(bar).toBeDefined();
    await run(300);
    console.log(`at rest 5 s: the bar ${Math.hypot(bar.x - s.x, bar.y - s.land - SWING.rest, bar.z - s.z).toFixed(3)} m from where it hung`);
    expect(Math.hypot(bar.x - s.x, bar.y - s.land - SWING.rest, bar.z - s.z)).toBeLessThan(0.1);
    ses.dispose();
  });

  test('run at and grabbed with the action key, it swings out over the drop carrying the hero, and back', async () => {
    const { cx, cz, s } = SITES[0];
    const { ses, run, h, bar } = await at(s, cx, cz, 1, s.dx * 5, s.dz * 5);
    expect(ses.pull(h)).toBe(true);
    expect(h.clinging).toBe(true);
    let far = 0, back = Infinity, under = 0;
    await run(420, () => {
      if (!h.clinging) return;
      under = Math.max(under, Math.abs(h.y - (bar.y - SWING.hang)) + Math.hypot(h.x - bar.x, h.z - bar.z));
      far = Math.max(far, out(h, s));
      if (far > 2) back = Math.min(back, out(h, s));
    });
    console.log(`grabbed at 5 m/s on a ${s.len.toFixed(1)} m rope: out ${far.toFixed(2)} m over the drop, back to ${back.toFixed(2)} m; the hero ${under.toExponential(1)} m from under the bar at worst`);
    expect(far).toBeGreaterThan(2);
    expect(back).toBeLessThan(far / 2);
    expect(under).toBeLessThan(1e-6);
    ses.dispose();
  });

  test('let go as it swings out, the hero flies on with its speed, no longer hung', async () => {
    const { cx, cz, s } = SITES[0];
    const { ses, run, h, bar } = await at(s, cx, cz, 1, s.dx * 5, s.dz * 5);
    expect(ses.pull(h)).toBe(true);
    await run(20);
    const v = h.vx * s.dx + h.vz * s.dz;
    expect(ses.letGo(h)).toBe(true);
    expect(h.clinging).toBe(false);
    expect(v).toBeGreaterThan(1.5);
    expect(h.vx * s.dx + h.vz * s.dz).toBeCloseTo(v, 6);
    const was = { x: h.x, y: h.y, z: h.z };
    await run(10);
    // (the session moves the hero no more)
    expect([h.x, h.y, h.z]).toEqual([was.x, was.y, was.z]);
    expect(Math.hypot(bar.vx, bar.vy, bar.vz)).toBeGreaterThan(0.5);
    ses.dispose();
  });

  test("hung, the hero's feet never go under the land: it lets go where they would", async () => {
    let landed = 0;
    for (const { cx, cz, s } of SITES.slice(0, 3)) for (const way of [1, -1]) {
      const { ses, run, h } = await at(s, cx, cz, way, s.dx * 6 * way, s.dz * 6 * way);
      expect(ses.pull(h)).toBe(true);
      let low = Infinity;
      await run(420, () => { if (h.clinging) low = Math.min(low, h.y - ground(h.x, h.z)); });
      if (!h.clinging) landed++;
      expect(low).toBeGreaterThan(-0.05);
      ses.dispose();
    }
    console.log(`${landed} of 6 rides let go at the land`);
  });

  test('a stroke through its rope drops the bar, and the hero hung from it', async () => {
    const { cx, cz, s } = SITES[0];
    const { ses, run, h, bar } = await at(s, cx, cz, 1);
    expect(ses.pull(h)).toBe(true);
    await run(10);
    const my = (s.py + bar.y) / 2;
    expect(ses.cut(s.x - s.dx, my, s.z - s.dz, s.x + s.dx, my, s.z + s.dz)).toBe(true);
    expect(h.clinging).toBe(false);
    // (the hero, falling, out from under it)
    h.x -= s.dx * 3; h.z -= s.dz * 3; h.y = E(h.x, h.z);
    await run(90);
    expect(bar.y).toBeLessThan(s.land + 0.5);
    // (and none to grab)
    h.x = bar.x; h.y = E(bar.x, bar.z); h.z = bar.z;
    expect(ses.pull(h)).toBe(false);
    ses.dispose();
  });
});
