/**
 * Banners (docs/PHYSICS.md, "Banners"): cloth hung at each camp from its standard (a pole by the fire and the crossbar
 * on it) and at each gated ruin from its two gate pillars, coming into play and going with the hero.
 */
import { beforeAll, describe, expect, test } from 'bun:test';
import { DEFAULT_SEED as SEED, FOE, PLAYER } from '../src/lib/constants';
import { spawnCamp } from '../src/lib/combat/foes';
import { stoneClass } from '../src/lib/combat/stones';
import { ruinSitesNear } from '../src/lib/ruins';
import { elevation } from '../src/lib/terrainMath';
import { PROP_TIER } from '../src/lib/rocks/tiers';
import { clothDrawn, resetRocks, rockBodiesNear } from '../src/lib/rocks/field';
import { PHYS, PhysicsWorld, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';
import { WIND } from '../src/lib/physics/forces';
import { STANDARD, gateGap, standardOf, cellName } from '../src/lib/physics/props';
import { BANNER, Banners, bannerSites, type BannerSite } from '../src/lib/physics/banners';

const DT = PHYS.dt, G = PLAYER.gravity, E = (x: number, z: number) => elevation(x, z, SEED, 0);
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

const camp = spawnCamp(SEED)!, CY = E(camp.x, camp.z);
/** Half a banner's width: the middle of its top row lies this far along its way from where the row starts. */
const HALF = (BANNER.nx - 1) * BANNER.s / 2;
const sites = (x: number, z: number, range: number) => bannerSites(x, z, range, SEED, []);
/** The banner whose top row's middle is at (x, y, z), within 1 cm. */
const hungAt = (list: readonly BannerSite[], x: number, y: number, z: number) => list.find((b) => Math.hypot(b.x + b.ux * HALF - x, b.y - y, b.z + b.uz * HALF - z) < 0.01);
/** Is a banner drawn whose first point (the start of its top row, which is held) is b's? */
const drawn = (b: BannerSite) => clothDrawn.some((d) => Math.hypot(d.pts[0] - b.x, d.pts[1] - b.y, d.pts[2] - b.z) < 0.01);
/** The engine's own body count. */
const engine = (w: PhysicsWorld) => (w as unknown as { sys: { GetNumBodies(): number } }).sys.GetNumBodies();

describe('a camp standard', () => {
  const s = standardOf(camp, SEED)!;

  test('stands by the fire, inside the ring the foes keep, its bar 2.5 m over the land', () => {
    expect(s).not.toBeNull();
    const d = Math.hypot(s.x - camp.x, s.z - camp.z);
    expect(d).toBeGreaterThan(2);
    expect(d).toBeLessThan(Math.min(4, FOE.campRadius - 1));
    expect(s.land).toBeCloseTo(E(s.px, s.pz), 6);
    expect(s.y - s.land).toBeCloseTo(2.5, 6);
  });

  test('its bar lies across the wind, and its pole stands just upwind of it', () => {
    expect(Math.hypot(s.ux, s.uz)).toBeCloseTo(1, 9);
    // (within 30° of square to the wind)
    expect(Math.abs(s.ux * WIND.x + s.uz * WIND.z) / Math.hypot(WIND.x, WIND.z)).toBeLessThanOrEqual(0.5 + 1e-9);
    const ox = s.px - s.x, oz = s.pz - s.z;
    expect(Math.hypot(ox, oz)).toBeCloseTo(0.11, 6);
    expect(ox * s.ux + oz * s.uz).toBeCloseTo(0, 6);
    expect(ox * WIND.x + oz * WIND.z).toBeLessThan(0);
  });

  test('its banner hangs from under the middle of its bar, along it', () => {
    const b = hungAt(sites(camp.x, camp.z, 10), s.x, s.y - 0.03, s.z);
    expect(b).toBeDefined();
    expect(b!.ux).toBeCloseTo(s.ux, 9);
    expect(b!.uz).toBeCloseTo(s.uz, 9);
  });

  test('in a session, the pole and its bar are in play, held where they stand, neither taken nor pushed; its banner is drawn', async () => {
    resetRocks();
    const ses = new PhysicsSession(J, SEED, async (x0, z0, n, sp, oy) => sampleWindow(E, x0, z0, n, sp, oy), camp.x, CY, camp.z);
    for (let i = 0; i < 120; i++) { ses.frame(DT, camp.x, CY, camp.z); await Promise.resolve(); }
    const ix = cellName(STANDARD, Math.floor(camp.x / FOE.campCell));
    const parts = rockBodiesNear(s.x, s.z, SEED, 3, []).filter((b) => b.tier === PROP_TIER && b.ix === ix);
    expect(parts.length).toBe(2);
    const pole = parts.find((b) => Math.hypot(b.x - s.px, b.z - s.pz) < 0.01), bar = parts.find((b) => Math.hypot(b.x - s.x, b.y - s.y, b.z - s.z) < 0.01);
    expect(pole).toBeDefined();
    expect(bar).toBeDefined();
    expect(pole!.y).toBeCloseTo(s.land + 2.65 / 2, 2);
    for (const b of parts) expect(stoneClass(b)).toBe(0);
    expect(drawn(hungAt(sites(camp.x, camp.z, 10), s.x, s.y - 0.03, s.z)!)).toBe(true);
    ses.dispose();
    expect(clothDrawn.length).toBe(0);
  });
});

describe('a gated ruin', () => {
  const r = ruinSitesNear(camp.x, camp.z, 6000, SEED, 400).find((s) => gateGap(s));

  test('hangs a banner from each gate pillar, 0.3 m under its top, both on the face the wind blows away from', () => {
    expect(r).toBeDefined();
    const g = gateGap(r!)!, yaw = r!.boxes[0].yaw, cs = Math.cos(yaw), sn = Math.sin(yaw);
    const uOf = (x: number, z: number) => cs * (x - r!.x) - sn * (z - r!.z), vOf = (x: number, z: number) => sn * (x - r!.x) + cs * (z - r!.z);
    // (the +v face's way is (sn, cs))
    const face = sn * WIND.x + cs * WIND.z >= 0 ? 1 : -1, list = sites(r!.x, r!.z, 60);
    for (const u of [g.ua, g.ub]) {
      const p = r!.boxes.find((q) => q.hx === 0.6 && q.hz === 0.6 && Math.abs(uOf(q.x, q.z) - u) < 1e-6 && Math.abs(vOf(q.x, q.z) - g.v) < 1e-6)!;
      const v = g.v + face * (0.6 + 0.05);
      const b = hungAt(list, r!.x + cs * u + sn * v, p.y + p.hy - 0.3, r!.z - sn * u + cs * v);
      expect(b).toBeDefined();
      expect(b!.ux).toBeCloseTo(cs, 6);
      expect(b!.uz).toBeCloseTo(-sn, 6);
    }
  });
});

test('no two banners share a name', () => {
  const list = sites(camp.x, camp.z, 3000);
  expect(list.length).toBeGreaterThan(2);
  expect(new Set(list.map((b) => b.key)).size).toBe(list.length);
});

describe('banners in play', () => {
  test('every banner within 96 m hangs, each once', () => {
    const w = new PhysicsWorld(J, G, Math.round(camp.x), Math.round(CY), Math.round(camp.z)), bs = new Banners(w, SEED);
    bs.near(camp.x, camp.z); bs.near(camp.x, camp.z); bs.draw();
    const want = sites(camp.x, camp.z, BANNER.in);
    expect(want.length).toBeGreaterThan(0);
    expect(clothDrawn.length).toBe(want.length);
    expect(engine(w)).toBe(want.length);
    for (const b of want) expect(drawn(b)).toBe(true);
    bs.dispose(); w.dispose();
  });

  test('one comes into play within 96 m and goes beyond 128 m; disposed, all leave the engine and the drawn list', () => {
    const s = standardOf(camp, SEED)!, b = hungAt(sites(camp.x, camp.z, 10), s.x, s.y - 0.03, s.z)!;
    const w = new PhysicsWorld(J, G, Math.round(b.x), Math.round(b.y), Math.round(b.z)), bs = new Banners(w, SEED);
    const at = (d: number) => { bs.near(b.x + d, b.z); bs.draw(); return drawn(b); };
    expect(at(100)).toBe(false);
    expect(at(90)).toBe(true);
    expect(at(120)).toBe(true);
    expect(at(130)).toBe(false);
    at(0);
    bs.dispose();
    expect(engine(w)).toBe(0);
    expect(clothDrawn.length).toBe(0);
    w.dispose();
  });

  test('keeping them in play costs little a frame: the land is looked over again only once the hero has moved on', () => {
    const w = new PhysicsWorld(J, G, Math.round(camp.x), Math.round(CY), Math.round(camp.z)), bs = new Banners(w, SEED);
    // (walking by the spawn camp at 6 m/s for 5 s: the dearest place to look over found, ≈190 µs a look)
    const frame = (i: number) => bs.near(camp.x - 15 + 6 * DT * i, camp.z);
    for (let i = 0; i < 60; i++) frame(i);
    const t0 = performance.now();
    for (let i = 60; i < 360; i++) frame(i);
    const us = (performance.now() - t0) * 1000 / 300;
    console.log(`banners kept in play, walking by the spawn camp: ${us.toFixed(1)} µs a frame`);
    expect(us).toBeLessThan(25);
    bs.dispose(); w.dispose();
  });
});

describe('banners in the wind and under the blade', () => {
  const s = standardOf(camp, SEED)!, b = hungAt(sites(camp.x, camp.z, 10), s.x, s.y - 0.03, s.z)!;
  const wl = Math.hypot(WIND.x, WIND.z), wx = WIND.x / wl, wz = WIND.z / wl;
  const mx = b.x + b.ux * HALF, mz = b.z + b.uz * HALF;
  // (the banner's normal on its downwind side)
  const sg = -b.uz * wx + b.ux * wz >= 0 ? 1 : -1, nx = -b.uz * sg, nz = b.ux * sg;
  const NX = BANNER.nx, BOTTOM = 3 * ((BANNER.ny - 1) * NX + 2), MID = 3 * (4 * NX + 2);
  const pointsOf = () => clothDrawn.find((d) => Math.hypot(d.pts[0] - b.x, d.pts[1] - b.y, d.pts[2] - b.z) < 0.01)!;
  /** How far the middle of its bottom row is from the middle of its top row, along the way (ax, az). */
  const off = (ax: number, az: number) => { const p = pointsOf().pts; return (p[BOTTOM] - mx) * ax + (p[BOTTOM + 2] - mz) * az; };
  /** The same for each point of its bottom row. */
  const bottomRow = (ax: number, az: number) => {
    const p = pointsOf().pts;
    return Array.from({ length: NX }, (_, k) => { const q = 3 * ((BANNER.ny - 1) * NX + k); return (p[q] - mx) * ax + (p[q + 2] - mz) * az; });
  };
  /** A session about (fx, fz) and a run of n frames there, `each` after each. */
  async function camped(fx = camp.x, fz = camp.z) {
    resetRocks();
    const ses = new PhysicsSession(J, SEED, async (x0, z0, k, sp, oy) => sampleWindow(E, x0, z0, k, sp, oy), fx, E(fx, fz), fz);
    const run = async (n: number, each?: (i: number) => void) => {
      for (let i = 0; i < n; i++) { ses.frame(DT, fx, E(fx, fz), fz); await Promise.resolve(); each?.(i); }
    };
    return { ses, run };
  }

  test('awake, it leans downwind and stirs as the wind comes and goes', async () => {
    const { ses, run } = await camped(), seen: number[] = [];
    await run(240);
    await run(240, () => seen.push(off(wx, wz)));
    const mean = seen.reduce((a, v) => a + v, 0) / seen.length, range = Math.max(...seen) - Math.min(...seen);
    console.log(`a camp banner in the wind: its bottom ${mean.toFixed(2)} m downwind on average, swaying over ${range.toFixed(2)} m`);
    expect(mean).toBeGreaterThan(0.1);
    expect(range).toBeGreaterThan(0.03);
    ses.dispose();
  });

  test('asleep (the hero 60 m off), it hangs still whatever the wind', async () => {
    const { ses, run } = await camped(camp.x + 60, camp.z);
    let first: Float64Array | undefined, moved = 0;
    await run(120, () => {
      const p = pointsOf().pts;
      first ??= p.slice();
      for (let i = 0; i < p.length; i++) moved = Math.max(moved, Math.abs(p[i] - first[i]));
    });
    expect(moved).toBe(0);
    ses.dispose();
  });

  test('the hero’s gust 3 m off blows it back against the wind', async () => {
    const hx = mx + 3 * nx, hz = mz + 3 * nz, hero = { x: hx, y: E(hx, hz) + PLAYER.groundBias, z: hz, yaw: Math.atan2(-nx, -nz) };
    const runs: number[][][] = [];
    for (const gusting of [false, true]) {
      const { ses, run } = await camped(), seen: number[][] = [];
      await run(280, (i) => {
        if (gusting && i === 239) expect(ses.gust(hero)).toBe(true);
        if (i >= 240) seen.push(bottomRow(nx, nz));
      });
      runs.push(seen);
      ses.dispose();
    }
    const [calm, gusted] = runs;
    // (the same banner in the same wind until the gust: what is drawn is a step behind)
    for (let k = 0; k < NX; k++) expect(gusted[0][k]).toBeCloseTo(calm[0][k], 3);
    // (each point of its bottom row: the middle one is in front of the pole)
    const back = Array.from({ length: NX }, (_, k) => Math.max(...calm.map((v, i) => v[k] - gusted[i][k])));
    console.log(`the hero's gust 3 m off: the banner's bottom row blown back ${back.map((v) => v.toFixed(2)).join(', ')} m`);
    expect(Math.max(...back)).toBeGreaterThan(0.3);
  });

  test('the hero’s gust from its downwind side lays it against its pole, not through it', async () => {
    const hx = mx + 3 * nx, hz = mz + 3 * nz, hero = { x: hx, y: E(hx, hz) + PLAYER.groundBias, z: hz, yaw: Math.atan2(-nx, -nz) };
    // (the pole stands STANDARD.off upwind of the bar, square to it: its downwind face is this far along n from the bar)
    const FACE = STANDARD.pole[0] / 2 - STANDARD.off;
    const { ses, run } = await camped();
    let least = Infinity;
    await run(300, (i) => {
      if (i === 239) expect(ses.gust(hero)).toBe(true);
      if (i < 240) return;
      // (its middle column hangs in front of the pole)
      const p = pointsOf().pts;
      for (let row = 1; row < BANNER.ny; row++) { const q = 3 * (row * NX + 2); least = Math.min(least, (p[q] - mx) * nx + (p[q + 2] - mz) * nz); }
    });
    console.log(`the hero's gust 3 m off: the banner's middle ${least.toFixed(3)} m along its normal (the pole's face at ${FACE.toFixed(2)})`);
    expect(least).toBeGreaterThan(FACE);
    ses.dispose();
  });

  test('a blade swung through it cuts it across: the part below falls to the land, the top still hangs', async () => {
    const { ses, run } = await camped();
    await run(240);
    const hx = mx + 1.5 * nx, hz = mz + 1.5 * nz, hy = E(hx, hz) + PLAYER.groundBias, fx = -nx, fz = -nz;
    // (as combat swings its shortest blade: level, 0.3 m over the hero's feet, from 0.5 m out to its reach)
    expect(ses.cut(hx + fx * 0.5, hy + 0.3, hz + fz * 0.5, hx + fx * 2.25, hy + 0.3, hz + fz * 2.25)).toBe(true);
    await run(180);
    const { pts, faces } = pointsOf();
    expect(faces.length).toBeLessThan(192);
    for (let k = 0; k < NX; k++) {
      const p = 3 * ((BANNER.ny - 1) * NX + k), y = pts[p + 1] - E(pts[p], pts[p + 2]);
      expect(y).toBeGreaterThan(-0.01);
      expect(y).toBeLessThan(0.3);
      expect(Math.hypot(pts[3 * k] - (b.x + k * BANNER.s * b.ux), pts[3 * k + 1] - b.y, pts[3 * k + 2] - (b.z + k * BANNER.s * b.uz))).toBeLessThan(1e-3);
    }
    ses.dispose();
  });

  test('what was cut off it, still falling when the land the session holds leaves it, sleeps where it is: it does not fall through the land', async () => {
    const { ses, run } = await camped();
    await run(240);
    const hx = mx + 1.5 * nx, hz = mz + 1.5 * nz, hy = E(hx, hz) + PLAYER.groundBias, fx = -nx, fz = -nz;
    expect(ses.cut(hx + fx * 0.5, hy + 0.3, hz + fz * 0.5, hx + fx * 2.25, hy + 0.3, hz + fz * 2.25)).toBe(true);
    await run(10);
    // (the hero 60 m off at once: the land's window goes with them)
    const go = async (n: number, x: number) => { for (let i = 0; i < n; i++) { ses.frame(DT, x, E(x, camp.z), camp.z); await Promise.resolve(); } };
    const lowest = () => { const p = pointsOf().pts; let m = Infinity; for (let i = 0; i < p.length; i += 3) m = Math.min(m, p[i + 1] - E(p[i], p[i + 2])); return m; };
    await go(120, camp.x + 60);
    const away = lowest();
    await go(240, camp.x);
    const back = lowest();
    console.log(`its lowest point 2 s after the hero left ${away.toFixed(3)} m over the land, 4 s after they came back ${back.toFixed(3)} m`);
    expect(away).toBeGreaterThan(-0.05);
    expect(back).toBeGreaterThan(-0.05);
    ses.dispose();
  });

  test('kept as left (docs/PHYSICS.md, "Kept as left"): cut across, then left till it is taken down, it hangs torn as it was left when the hero comes back', async () => {
    const { ses, run } = await camped();
    await run(240);
    const hx = mx + 1.5 * nx, hz = mz + 1.5 * nz, hy = E(hx, hz) + PLAYER.groundBias, fx = -nx, fz = -nz;
    expect(ses.cut(hx + fx * 0.5, hy + 0.3, hz + fz * 0.5, hx + fx * 2.25, hy + 0.3, hz + fz * 2.25)).toBe(true);
    await run(180);
    // (the hero 60 m off: put asleep, it hangs still, as does what fell; then 1000 m off, where it is taken down, and back)
    const go = async (n: number, x: number) => { for (let i = 0; i < n; i++) { ses.frame(DT, x, E(x, camp.z), camp.z); await Promise.resolve(); } };
    await go(120, camp.x + 60);
    const left = pointsOf(), P = left.pts.slice(), F = [...left.faces];
    expect(F.length).toBeLessThan(192);
    await go(5, camp.x + 1000);
    expect(clothDrawn.length).toBe(0);
    await go(5, camp.x + 60);
    const back = pointsOf();
    let off = 0;
    for (let i = 0; i < P.length; i++) off = Math.max(off, Math.abs(back.pts[i] - P[i]));
    console.log(`left with ${F.length / 3} of 64 faces; back, ${back.faces.length / 3}, its points ${(off * 1000).toFixed(3)} mm from where they were`);
    expect([...back.faces]).toEqual(F);
    expect(off).toBeLessThan(1e-6);
    // (and near again, it wakes torn: what hangs blows in the wind)
    await go(120, camp.x);
    expect([...pointsOf().faces]).toEqual(F);
    ses.dispose();
  });

  test('an arrow through it tears a hole; one beside it, or through it beyond the land the session holds, tears nothing', async () => {
    // (through its middle point, or du m along its way from there: from its downwind side, falling a little)
    const shot = (ses: PhysicsSession, du: number) => {
      const p = pointsOf().pts, x = p[MID] + du * b.ux, y = p[MID + 1], z = p[MID + 2] + du * b.uz;
      return ses.cut(x + 0.5 * nx, y + 0.02, z + 0.5 * nz, x - 0.5 * nx, y - 0.02, z - 0.5 * nz);
    };
    let { ses, run } = await camped();
    await run(180);
    expect(shot(ses, HALF + 0.6)).toBe(false);
    await run(1);
    expect(pointsOf().faces.length).toBe(192);
    expect(shot(ses, 0)).toBe(true);
    await run(1);
    expect(pointsOf().faces.length).toBeLessThan(192);
    ses.dispose();
    ({ ses, run } = await camped(camp.x + 40, camp.z));
    await run(60);
    expect(shot(ses, 0)).toBe(false);
    ses.dispose();
  });
});
