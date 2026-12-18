/**
 * Mine carts on rails (docs/PHYSICS.md, "Mine carts"): a hillside track of two iron rails on sleepers, climbing from
 * its low end in 2 m steps, and a mine cart held to it by the engine's path joint: walked into it is pushed up the
 * track, hauled by its rope it follows, and let go it rolls back down to its low end and stops against the end.
 */
import { beforeAll, describe, expect, test } from 'bun:test';
import { elevation, slope, waterLevel } from '../src/lib/terrainMath';
import { DEFAULT_SEED as SEED, HERO, PLAYER } from '../src/lib/constants';
import { stoneClass } from '../src/lib/combat/stones';
import { CombatWorld, createCombatInput } from '../src/lib/combat/world';
import { createHeroState, heroPushes } from '../src/lib/hero/locomotion';
import { createHeroRig, updateHeroRig } from '../src/lib/hero/rig';
import { trunksNear } from '../src/lib/forest/collision';
import { ruinSiteAt, toBoxLocal } from '../src/lib/ruins';
import { PROP_TIER, ROCK_EXTENT } from '../src/lib/rocks/tiers';
import { ROCK_KINDS } from '../src/lib/rocks/models';
import { chainLines, collideRocks, freeRocks, laidRocksNear, piecesDrawn, resetRocks, rockTopAt, type RockBody } from '../src/lib/rocks/field';
import { PHYS, PhysicsWorld, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';
import { Props, RAIL, cellName } from '../src/lib/physics/props';
import { railAt, railNear, railTurn } from '../src/lib/physics/rails';
import type { Rail } from '../src/lib/physics/joints';

const DT = PHYS.dt, E = (x: number, z: number) => elevation(x, z, SEED, 0);
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

/** The first cell with a track (rows of cells out from the origin's, as the mills' test looks), and its track. */
const [CELL, TRACK] = ((): [[number, number], Rail] => {
  for (let r = 0; r <= 24; r++) for (let i = 0; i <= r; i++) for (let k = -r; k <= r; k++) {
    if (Math.max(i, Math.abs(k)) !== r) continue;
    resetRocks();
    const t = new Props(SEED).track(i, k);
    if (t) return [[i, k], t];
  }
  throw new Error('no track within 24 cells');
})();
const n = TRACK.pts.length / 3, P = [0, 0, 0, 0, 0, 0];
/** Where b is along the track (m from its low end), and how far off its path. */
const along = (b: { x: number; y: number; z: number }) => {
  const t = railNear(TRACK.pts, b.x, b.y, b.z);
  railAt(TRACK.pts, t, P);
  return { m: t * RAIL.step, off: Math.hypot(b.x - P[0], b.y - P[1], b.z - P[2]), t };
};
/** The way along the track at its low end (level, a unit vector). */
const UX = TRACK.top[3] - TRACK.top[0], UZ = TRACK.top[5] - TRACK.top[2], UL = Math.hypot(UX, UZ), FX = UX / UL, FZ = UZ / UL;

describe('the path joint', () => {
  test('a cart joined midway up a track starts where it is, not at the track\'s low end', () => {
    // (a straight track climbing 0.3 m a point from its low end, as the hillside tracks do; the cart set on it at t = 6)
    const pts: number[] = [], at = [0, 0, 0, 0, 0, 0], pose = new Float64Array(13);
    for (let i = 0; i < 12; i++) pts.push(10 + 2 * i, 5 + 0.3 * i, 0);
    railAt(pts, 6, at);
    const w = new PhysicsWorld(J, PLAYER.gravity), b = w.addBox(0.45, 0.2, 0.3, at[0], at[1], at[2], 'dynamic', ...railTurn(at[3], at[4], at[5]));
    const j = w.joinRail(b, pts);
    expect(w.angle(j)).toBeCloseTo(6, 3);
    // (let go, it rolls back down on the track: its middle on the curve at the joint's fraction every step)
    let worst = 0;
    for (let i = 0; i < 120; i++) {
      w.advance(DT);
      railAt(pts, w.angle(j), at);
      w.read(b, pose);
      worst = Math.max(worst, Math.hypot(pose[0] - at[0], pose[1] - at[1], pose[2] - at[2]));
    }
    expect(w.angle(j)).toBeLessThan(5.5);
    expect(worst).toBeLessThan(0.01);
    w.dispose();
  });
});

describe('a track as made', () => {
  test('tracks climb hillsides in 2 m steps from their low end, each 0.02 to 0.12 up, on dry land, clear of trees, the seed\'s boulders and ruins', () => {
    let found = 0;
    for (let i = 0; i < 25; i++) for (let k = -12; k <= 12; k++) {
      resetRocks();
      const t = new Props(SEED).track(i, k);
      if (!t) continue;
      found++;
      const m = t.top.length / 3;
      expect(m).toBeGreaterThanOrEqual(RAIL.steps[0] + 1);
      expect(m).toBeLessThanOrEqual(RAIL.steps[1] + 1);
      expect(t.top[3 * m - 2] - t.top[1]).toBeGreaterThanOrEqual(RAIL.rise);
      for (let j = 0; j < m; j++) {
        const x = t.top[3 * j], y = t.top[3 * j + 1], z = t.top[3 * j + 2], land = E(x, z);
        // (on the land, its sleepers and rails over it)
        expect(y - land).toBeGreaterThanOrEqual(RAIL.bed - 0.001);
        expect(y - land).toBeLessThan(RAIL.bed + RAIL.raise + 0.001);
        expect(land).toBeGreaterThanOrEqual(waterLevel(x, z, SEED) + RAIL.dry);
        expect(trunksNear(x, z, SEED, [], false).every((q) => Math.hypot(q.x - x, q.z - z) >= q.r + RAIL.clear)).toBe(true);
        expect(laidRocksNear(x, z, SEED, []).every((q) => Math.hypot(q.x - x, q.z - z) >= q.r + RAIL.clear)).toBe(true);
        expect((ruinSiteAt(x, z, SEED)?.boxes ?? []).every((q) => { const [u, v] = toBoxLocal(q, x, z); return Math.abs(u) >= q.hx + RAIL.clear || Math.abs(v) >= q.hz + RAIL.clear; })).toBe(true);
        if (j === 0) continue;
        const d = Math.hypot(x - t.top[3 * j - 3], z - t.top[3 * j - 1]), g = (y - t.top[3 * j - 2]) / d;
        expect(d).toBeCloseTo(RAIL.step, 2);
        expect(g).toBeGreaterThanOrEqual(RAIL.grade[0] - 0.001);
        expect(g).toBeLessThanOrEqual(0.12);
      }
      // (the cart's path: the rails' top raised by the cart's wheels to its middle)
      for (let j = 0; j < m; j++) expect(t.pts[3 * j + 1] - t.top[3 * j + 1]).toBeCloseTo(RAIL.ride, 3);
    }
    console.log(`${found} tracks in the 25 x 25 cells east of x = 0 about z = 0; the first, cell (${CELL}): ${((n - 1) * RAIL.step).toFixed(0)} m, rising ${(TRACK.top[3 * n - 2] - TRACK.top[1]).toFixed(2)} m, slope at its foot ${slope(TRACK.top[0], TRACK.top[2], SEED).toFixed(2)}`);
    expect(found).toBeGreaterThanOrEqual(3);
  }, 30000);

  test('its cart is a mine cart at the low end, on the rails and along them, too big to lift, pushed not climbed', () => {
    resetRocks();
    const b = new Props(SEED).ofCell(cellName(RAIL, CELL[0]), CELL[1])!;
    expect(b).not.toBeNull();
    expect(ROCK_KINDS[b.kind]).toBe('minecart');
    expect(Math.hypot(b.x - TRACK.pts[0], b.y - TRACK.pts[1], b.z - TRACK.pts[2])).toBeLessThan(0.01);
    // (its own x along the track's first step)
    const ax = 1 - 2 * (b.qy * b.qy + b.qz * b.qz), az = 2 * (b.qx * b.qz - b.qw * b.qy);
    expect(ax * FX + az * FZ).toBeGreaterThan(0.99);
    // (too big to take in the hands: pushed, as a camp's big crate is)
    expect([1, 2]).not.toContain(stoneClass(b));
    // (walked into on the ground, a prop under size 1 is pushed, not climbed (hero/locomotion.ts, pushNotClimb): at 1.05
    // the game's hero climbed onto it, and the session never pushed it)
    expect(b.size).toBeLessThan(1);
  });
});

describe('a cart in play', () => {
  /** A walker the session sees (moved by hand, met by the rocks as the game's hero is). */
  type Walker = { x: number; y: number; z: number; vx: number; vz: number; yaw: number };
  const at = async (h: Walker, cell: readonly [number, number] = CELL) => {
    resetRocks();
    const ses = new PhysicsSession(J, SEED, async (x0, z0, k, s, oy) => sampleWindow(E, x0, z0, k, s, oy), h.x, h.y, h.z);
    const run = async (frames: number, vx = 0, vz = 0, each?: () => void) => {
      for (let i = 0; i < frames; i++) {
        h.vx = vx; h.vz = vz; h.x += vx * DT; h.z += vz * DT;
        if (vx || vz) h.yaw = Math.atan2(vx, vz);
        h.y = Math.max(E(h.x, h.z), collideRocks(h, h.y, SEED, 0.35, 0.5, 1.7, HERO.walkSlope)) + PLAYER.groundBias;
        ses.frame(DT, h.x, h.y, h.z, h);
        for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') ses.stepRock(r, DT);
        each?.();
        await Promise.resolve();
      }
    };
    await run(30);
    const cart = freeRocks().find((b) => b.tier === PROP_TIER && b.ix === cellName(RAIL, cell[0]) && b.iz === cell[1])!;
    expect(cart).toBeDefined();
    return { ses, run, cart };
  };
  /** A walker `back` m behind the low end along the track (beside it by `side` m), facing up it. */
  const walker = (back: number, side = 0): Walker => {
    const x = TRACK.top[0] - FX * back - FZ * side, z = TRACK.top[2] - FZ * back + FX * side;
    return { x, y: E(x, z) + PLAYER.groundBias, z, vx: 0, vz: 0, yaw: Math.atan2(FX, FZ) };
  };
  const speed = (b: RockBody) => Math.hypot(b.vx, b.vy, b.vz);

  test('left alone it stays at the low end, on the rails', async () => {
    const { ses, run, cart } = await at(walker(6, 3));
    const x0 = cart.x, y0 = cart.y, z0 = cart.z;
    await run(300);
    const moved = Math.hypot(cart.x - x0, cart.y - y0, cart.z - z0), a = along(cart);
    console.log(`left 5 s: moved ${moved.toFixed(4)} m, ${a.m.toFixed(3)} m along the track, ${a.off.toFixed(4)} m off its path`);
    expect(moved).toBeLessThan(0.01);
    expect(a.off).toBeLessThan(0.01);
    ses.dispose();
  });

  test('walked into from below it is pushed up the track, on its rails; let go, it rolls back down to the low end and stops there', async () => {
    const h = walker(1.2);
    const { ses, run, cart } = await at(h);
    let off = 0;
    const watch = () => { off = Math.max(off, along(cart).off); };
    await run(150, FX * 1.5, FZ * 1.5, watch);
    const up = along(cart).m;
    // (out of its way, beside the track)
    h.x += -FZ * 3; h.z += FX * 3;
    let fastest = 0;
    await run(900, 0, 0, () => { watch(); fastest = Math.max(fastest, speed(cart)); });
    const back = along(cart).m;
    console.log(`walked into 2.5 s at 1.5 m/s: ${up.toFixed(2)} m up the track; let go, back to ${back.toFixed(3)} m, ${fastest.toFixed(2)} m/s at most; at most ${off.toFixed(4)} m off its path`);
    expect(up).toBeGreaterThan(2);
    expect(back).toBeLessThan(0.05);
    expect(speed(cart)).toBeLessThan(0.05);
    expect(off).toBeLessThan(0.02);
    ses.dispose();
  }, 30000);

  test('its tub is a wall to the walk to its rim: not stepped down into', async () => {
    const { ses, cart } = await at(walker(6, 3));
    const rim = cart.y + ROCK_EXTENT[cart.kind].top * cart.size;
    console.log(`the walk's top at its middle ${(rockTopAt(cart, cart.x, cart.z) - cart.y).toFixed(3)} m over it (its rim ${(rim - cart.y).toFixed(3)})`);
    expect(rockTopAt(cart, cart.x, cart.z)).toBeGreaterThan(rim - 0.05);
    ses.dispose();
  });

  test("the game's hero walking into it from below pushes it up the track: neither steps into its tub nor vaults onto it (frames as the game's)", async () => {
    const h = walker(1.6);
    const { ses, cart } = await at(h);
    const yaw = Math.atan2(FX, FZ), s = createHeroState(h.x, h.z, yaw, SEED);
    const w = new CombatWorld(s, SEED), inp = createCombatInput(), rig = createHeroRig();
    w.campsOn = false;
    w.rockPhysics = ses;
    inp.camYaw = yaw;
    updateHeroRig(rig, s, DT, w.pose);
    w.heroLocal = rig.local;
    const from = along(cart).m;
    let high = 0;
    try {
      // (frames of 0.5 to 3 engine steps, as the game's)
      for (let i = 0, t = 0; t < 2.5; i++) {
        const dt = DT * [1, 0.5, 3, 1.5, 2, 0.5, 1, 2.5][i % 8];
        t += dt;
        inp.forward = 1;
        w.step(dt, inp); updateHeroRig(rig, w.hero, w.heroDt, w.pose);
        high = Math.max(high, w.hero.y - PLAYER.groundBias - E(w.hero.x, w.hero.z));
        await Promise.resolve();
      }
    } finally { heroPushes.on = false; }
    const up = along(cart).m - from;
    console.log(`the game's hero walked into it 2.5 s: ${up.toFixed(2)} m up the track, the hero's feet at most ${high.toFixed(2)} m over the land`);
    expect(up).toBeGreaterThan(1);
    expect(high).toBeLessThan(0.3);
    ses.dispose();
  });

  test('hauled by its rope it follows the hauler up the track; let go, it rolls back down', async () => {
    const h = walker(-0.3, 0.9);
    const { ses, run, cart } = await at(h);
    expect(ses.haul(h)).toBe(true);
    // (along the track, 0.9 m beside it there)
    let i = 0;
    for (let k = 0; k < 6; k++) {
      const j = Math.min(n - 2, k + 1), ux = TRACK.top[3 * j + 3] - TRACK.top[3 * j - 3], uz = TRACK.top[3 * j + 5] - TRACK.top[3 * j - 1], ul = Math.hypot(ux, uz);
      const x = TRACK.top[3 * j] - (uz / ul) * 0.9, z = TRACK.top[3 * j + 2] + (ux / ul) * 0.9, d = Math.hypot(x - h.x, z - h.z), f = Math.ceil(d / (1.5 * DT));
      await run(f, ((x - h.x) / d) * 1.5, ((z - h.z) / d) * 1.5);
      i += f;
    }
    const up = along(cart).m;
    expect(ses.hauling).toBe(true);
    expect(ses.haul(h)).toBe(true);
    expect(ses.hauling).toBe(false);
    h.x += -FZ * 3; h.z += FX * 3;
    await run(900);
    const back = along(cart).m;
    console.log(`hauled ${(i * DT).toFixed(1)} s up the track: the cart ${up.toFixed(2)} m along it; let go, back to ${back.toFixed(3)} m`);
    expect(up).toBeGreaterThan(5);
    expect(back).toBeLessThan(0.05);
    ses.dispose();
  }, 30000);

  test('a hauler straying off its line lets the rope go before it pulls across the rails: the cart is never flung along them', async () => {
    const h = walker(-0.3, 0.9);
    const { ses, run, cart } = await at(h);
    expect(ses.haul(h)).toBe(true);
    // (on up the track's first way at 1.5 m/s, drifting off it at 0.6 m/s, as a hauler walking straight beside a bend)
    let fastest = 0, held = 0;
    await run(300, FX * 1.5 - FZ * 0.6, FZ * 1.5 + FX * 0.6, () => { if (ses.hauling) { held++; fastest = Math.max(fastest, speed(cart)); } });
    console.log(`hauled 5 s drifting off its line: the cart ${fastest.toFixed(2)} m/s at most while the rope held; it let go after ${(held * DT).toFixed(2)} s; 5 s on the cart ${along(cart).m.toFixed(2)} m along`);
    expect(fastest).toBeLessThan(2.5);
    expect(ses.hauling).toBe(false);
    ses.dispose();
  }, 30000);

  test('let go at the top it rolls the whole track down, on its rails, and stops at the low end', async () => {
    const { ses, run, cart } = await at(walker(6, 3));
    // (put at the top, as the game puts a body elsewhere)
    railAt(TRACK.pts, n - 1.5, P);
    cart.x = P[0]; cart.y = P[1]; cart.z = P[2]; [cart.qx, cart.qy, cart.qz, cart.qw] = railTurn(P[3], P[4], P[5]);
    (ses as unknown as { rocks: { put(b: RockBody): void } }).rocks.put(cart);
    let off = 0, fastest = 0, t = 0;
    await run(1800, 0, 0, () => { off = Math.max(off, along(cart).off); fastest = Math.max(fastest, speed(cart)); if (!t && along(cart).m < 0.05) t = 1; });
    const a = along(cart);
    console.log(`from ${((n - 1.5) * RAIL.step).toFixed(1)} m up: down to ${a.m.toFixed(3)} m, ${fastest.toFixed(2)} m/s at most, at most ${off.toFixed(4)} m off its path`);
    expect(a.m).toBeLessThan(0.05);
    expect(fastest).toBeGreaterThan(2);
    expect(off).toBeLessThan(0.05);
    expect(speed(cart)).toBeLessThan(0.05);
    ses.dispose();
  }, 60000);

  test('sent up from anywhere on its track it turns and rolls back down: never left asleep where it turned', async () => {
    // (the track nearest the game's start, gentle in places: the tests' track is steep enough everywhere)
    const G = [73, 82] as const;
    resetRocks();
    const g = new Props(SEED).track(G[0], G[1])!, gn = g.top.length / 3;
    railAt(g.top, (gn - 1) / 2, P);
    const h = { x: P[0] - P[5] * 3, y: 0, z: P[2] + P[3] * 3, vx: 0, vz: 0, yaw: 0 };
    h.y = E(h.x, h.z) + PLAYER.groundBias;
    const { ses, run, cart } = await at(h, G);
    const stuck: string[] = [];
    for (let m = 4; m <= (gn - 3) * RAIL.step; m += 1) {
      // (1.5 m/s up the track from m: it turns a metre or so on, where the engine would put a still body to sleep)
      railAt(g.pts, m / RAIL.step, P);
      cart.x = P[0]; cart.y = P[1]; cart.z = P[2]; [cart.qx, cart.qy, cart.qz, cart.qw] = railTurn(P[3], P[4], P[5]);
      cart.vx = P[3] * 1.5; cart.vy = P[4] * 1.5; cart.vz = P[5] * 1.5; cart.wx = cart.wy = cart.wz = 0; cart.state = 'rolling'; cart.still = 0;
      (ses as unknown as { rocks: { put(b: RockBody): void } }).rocks.put(cart);
      await run(180);
      const t = railNear(g.pts, cart.x, cart.y, cart.z) * RAIL.step;
      if ((cart.state as RockBody['state']) === 'loose' && t > 0.1) stuck.push(`${m} m: at rest at ${t.toFixed(2)} m`);
    }
    console.log(`sent up 1.5 m/s from every metre of the track of cell (${G}): ${stuck.length ? `left asleep where it turned: ${stuck.join('; ')}` : 'rolling back down 3 s on from each'}`);
    expect(stuck).toEqual([]);
    ses.dispose();
  }, 60000);

  test('near, its rails are drawn as iron along the track and its sleepers under them; far, neither', async () => {
    const h = walker(6, 3);
    const { ses, run } = await at(h);
    await run(1);
    const near = (l: number[], k: number) => Math.hypot(l[k] - TRACK.top[0], l[k + 2] - TRACK.top[2]) < (n - 1) * RAIL.step + 2;
    let rails = 0, sleepers = 0;
    for (let k = 0; k + 5 < chainLines.length; k += 6) if (near(chainLines, k)) rails++;
    for (let k = 0; k + 10 < piecesDrawn.length; k += 11) if (near(piecesDrawn, k) && piecesDrawn[k + 10] === 0) sleepers++;
    console.log(`near: ${rails} rail pieces, ${sleepers} sleepers`);
    expect(rails).toBe(2 * (n - 1));
    expect(sleepers).toBeGreaterThanOrEqual(Math.floor(((n - 1) * RAIL.step) / RAIL.every));
    h.x += FZ * 200; h.z -= FX * 200;
    await run(1);
    rails = 0;
    for (let k = 0; k + 5 < chainLines.length; k += 6) if (near(chainLines, k)) rails++;
    expect(rails).toBe(0);
    ses.dispose();
  });
});
