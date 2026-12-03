/**
 * Springy things (docs/PHYSICS.md, "Springy things"): a slider or hinge pushed back to where it was pinned by a spring
 * each step (Joints.spring), the hero's weight carried by a 70 kg body joined at their feet on what gives under them, a camp's
 * trampoline (a hide on a slider straight up, between four posts) and a springboard (a plank hinged on a bank,
 * out over deep water): each gives under the hero, throws them back up as it springs back, and a jump from it as it
 * rises goes higher than one from the ground.
 */
import { beforeAll, describe, expect, test } from 'bun:test';
import { elevation, surfaceAt, waterLevel } from '../src/lib/terrainMath';
import { DEFAULT_SEED as SEED, FOE, HERO, PLAYER } from '../src/lib/constants';
import { spawnCamp, campsNear, type Camp } from '../src/lib/combat/foes';
import { CombatWorld, createCombatInput } from '../src/lib/combat/world';
import { createHeroState, heroPushes, updateHero } from '../src/lib/hero/locomotion';
import { createHeroRig, updateHeroRig } from '../src/lib/hero/rig';
import { trunksNear } from '../src/lib/forest/collision';
import { PROP_TIER } from '../src/lib/rocks/tiers';
import { freeRocks, laidRocksNear, resetRocks, type RockBody } from '../src/lib/rocks/field';
import { PHYS, PhysicsWorld, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';
import { BOARD, Props, TRAMP, boardAt, cellName, quintainOf, tentOf, trampOf, type BoardSite, type TentSite } from '../src/lib/physics/props';

const DT = PHYS.dt, G = PLAYER.gravity, E = (x: number, z: number) => elevation(x, z, SEED, 0), SURF = [0, 0] as [number, number];
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

describe('the hero\'s weight', () => {
  test('a weight meets nothing: let go over a box it falls through it as anything falls', () => {
    const w = new PhysicsWorld(J, G), B = new Float64Array(13);
    w.addBox(2, 0.5, 2, 0, 0, 0, 'static');
    const crate = w.addBox(0.4, 0.4, 0.4, 0, 1.0, 0);
    const g = w.addWeight(70, 0, 2, 0);
    for (let i = 0; i < 30; i++) w.advance(DT);
    // (the engine's 30 steps: each step's speed, G·dt more than the last's, over the step)
    const y = w.read(g, B)[1], fell = 2 - y, want = G * DT * DT * (30 * 31) / 2;
    console.log(`a ${w.mass(g).toFixed(1)} kg weight fell ${fell.toFixed(3)} m in 0.5 s through a crate and a box (30 steps of free fall ${want.toFixed(3)})`);
    expect(w.mass(g)).toBeCloseTo(70, 0);
    expect(Math.abs(fell - want)).toBeLessThan(0.05);
    expect(Math.abs(w.read(crate, B)[1] - 0.9)).toBeLessThan(0.05);
    w.dispose();
  });
});

const spawn = spawnCamp(SEED)!;
const CAMPS: Camp[] = campsNear(spawn.x, spawn.z, 1500, SEED, []);
/** Camps with a trampoline, nearest the spawn camp first. */
const TS = CAMPS.map((c) => ({ c, t: trampOf(c, SEED) })).filter((o): o is { c: Camp; t: TentSite } => !!o.t)
  .sort((a, b) => Math.hypot(a.c.x - spawn.x, a.c.z - spawn.z) - Math.hypot(b.c.x - spawn.x, b.c.z - spawn.z));

describe('trampolines', () => {
  test('many camps have one: by the fire, on dry, level land, clear of the tent and quintain', () => {
    console.log(`${TS.length} trampolines at the ${CAMPS.length} camps within 1.5 km of the spawn camp`);
    expect(TS.length).toBeGreaterThanOrEqual(5);
    for (const { c, t } of TS) {
      expect(Math.abs(Math.hypot(t.x - c.x, t.z - c.z) - TRAMP.far)).toBeLessThan(1e-6);
      const R = TRAMP.bed[0] / 2 + TRAMP.post, lands: number[] = [];
      for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const x = t.x + t.ux * a * R - t.uz * b * R, z = t.z + t.uz * a * R + t.ux * b * R, [l, wl] = surfaceAt(x, z, SEED, SURF);
        expect(l).toBeGreaterThan(wl + 0.3);
        lands.push(l);
      }
      expect(Math.max(...lands) - Math.min(...lands)).toBeLessThanOrEqual(TRAMP.uneven);
      const tt = tentOf(c, SEED), q = quintainOf(c, SEED);
      if (tt) expect(Math.hypot(tt.x - t.x, tt.z - t.z)).toBeGreaterThan(TRAMP.tent);
      if (q) expect(Math.hypot(q.x - t.x, q.z - t.z)).toBeGreaterThan(TRAMP.quintain);
    }
  });
});

/** A frame of the session with a walker standing at h, its moving rocks stepped as the game steps them. */
const frame = (ses: PhysicsSession, h: { x: number; y: number; z: number; yaw: number }) => {
  ses.frame(DT, h.x, h.y, h.z, h);
  for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') ses.stepRock(r, DT);
};

/** The hero as the game walks them (the combat world, its locomotion), put at (x, z) facing yaw; the session attached. */
const gameHero = (ses: PhysicsSession, x: number, z: number, yaw: number) => {
  const s = createHeroState(x, z, yaw, SEED), w = new CombatWorld(s, SEED), inp = createCombatInput(), rig = createHeroRig();
  w.campsOn = false;
  w.rockPhysics = ses;
  // (the combat world's foes are made asking the rock field with seed 0, which empties it: a frame of the session puts
  // its things back; and a step of a hero 5 m off makes the walk gather afresh what it can climb, not the last test's)
  frame(ses, s);
  updateHero(createHeroState(x + 5, z + 5, yaw, SEED), { forward: 1, strafe: 0, sprint: false, jump: false, sneak: false, camYaw: yaw }, DT, SEED);
  inp.camYaw = yaw;
  updateHeroRig(rig, s, DT, w.pose);
  w.heroLocal = rig.local;
  /** Frames of 0.5 to 3 engine steps, as the game's, for t s; `each` before each frame (set the input), `after` after it. */
  const play = async (t: number, each?: () => void, after?: () => void) => {
    for (let i = 0, s0 = 0; s0 < t; i++) {
      const dt = DT * [1, 0.5, 3, 1.5, 2, 0.5, 1, 2.5][i % 8];
      s0 += dt;
      each?.();
      w.step(dt, inp); updateHeroRig(rig, w.hero, w.heroDt, w.pose);
      after?.();
      await Promise.resolve();
    }
  };
  return { w, inp, play, hero: w.hero };
};

/** The tops of the hero's flights over `from` (m), each time they turn from rising to falling. */
const apexes = () => {
  const tops: number[] = [];
  let last = 0;
  return { tops, see: (h: { y: number; vy: number }, from: number) => { if (last > 0 && h.vy <= 0) tops.push(h.y - PLAYER.groundBias - from); last = h.vy; } };
};

describe('a trampoline in play', () => {
  /** Its bed and posts in play (bed first). */
  const parts = (c: Camp) => {
    const ix = cellName(TRAMP, Math.floor(c.x / FOE.campCell)), iz0 = Math.floor(c.z / FOE.campCell) * 16 + (c.key === -1 ? 8 : 0);
    return [0, 1, 2, 3, 4].map((k) => freeRocks().find((b) => b.tier === PROP_TIER && b.ix === ix && b.iz === iz0 + k));
  };
  /** A session by the nearest trampoline, a walker `back` m from its middle along −u; 120 frames run. */
  const at = async (back = 3) => {
    resetRocks();
    const { c, t } = TS[0], hx = t.x - t.ux * back, hz = t.z - t.uz * back;
    const ses = new PhysicsSession(J, SEED, async (x0, z0, n, ss, oy) => sampleWindow(E, x0, z0, n, ss, oy), hx, E(hx, hz), hz);
    const h = { x: hx, y: E(hx, hz) + PLAYER.groundBias, z: hz, yaw: Math.atan2(t.ux, t.uz) };
    for (let i = 0; i < 120; i++) { frame(ses, h); await Promise.resolve(); }
    const ps = parts(c) as RockBody[];
    return { ses, c, t, bed: ps[0], posts: ps.slice(1), top0: t.land + TRAMP.high };
  };

  test('it stands: its bed and four posts in play and still, the bed\'s top where it was put less its own weight', async () => {
    const { ses, c, bed, posts, top0 } = await at();
    expect([bed, ...posts].every((b) => b !== undefined)).toBe(true);
    const before = [bed, ...posts].map((b) => [b.x, b.y, b.z]);
    const h = { x: bed.x - 3, y: 0, z: bed.z, yaw: 0 };
    h.y = E(h.x, h.z) + PLAYER.groundBias;
    for (let i = 0; i < 300; i++) { frame(ses, h); await Promise.resolve(); }
    const moved = Math.max(...[bed, ...posts].map((b, i) => Math.hypot(b.x - before[i][0], b.y - before[i][1], b.z - before[i][2])));
    const top = bed.y + TRAMP.bed[1] / 2;
    console.log(`camp ${Math.hypot(c.x - spawn.x, c.z - spawn.z).toFixed(0)} m from the spawn camp's: 5 s on its parts moved at most ${moved.toFixed(4)} m; the bed's top ${(top - top0).toFixed(4)} m off where it was put`);
    expect(moved).toBeLessThan(0.001);
    expect(Math.abs(top - top0)).toBeLessThan(0.01);
    ses.dispose();
  }, 60000);

  test('made in a frame of 3 engine steps (as the game\'s), its bed rests where it was put: pinned where it fell to, its slider measured from there', async () => {
    resetRocks();
    const { c, t } = TS[0], hx = t.x - t.ux * 3, hz = t.z - t.uz * 3, top0 = t.land + TRAMP.high;
    const ses = new PhysicsSession(J, SEED, async (x0, z0, n, ss, oy) => sampleWindow(E, x0, z0, n, ss, oy), hx, E(hx, hz), hz);
    const h = { x: hx, y: E(hx, hz) + PLAYER.groundBias, z: hz, yaw: 0 };
    for (let i = 0; i < 200; i++) { ses.frame(3 * DT, h.x, h.y, h.z, h); for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') ses.stepRock(r, 3 * DT); await Promise.resolve(); }
    const bed = parts(c)[0]!, top = bed.y + TRAMP.bed[1] / 2;
    console.log(`frames of 3 steps, 10 s: its bed's top ${(top - top0).toFixed(4)} m off where it was put (3 steps' fall: ${(-G * DT * DT * 6).toFixed(4)})`);
    expect(Math.abs(top - top0)).toBeLessThan(0.003);
    ses.dispose();
  }, 60000);

  test("the game's hero walks onto it: it gives under them, their weight over its stiffness, and they stand on it", async () => {
    const { ses, t, bed } = await at(2.5);
    const g = gameHero(ses, t.x - t.ux * 2.5, t.z - t.uz * 2.5, Math.atan2(t.ux, t.uz)), rest = bed.y + TRAMP.bed[1] / 2;
    try {
      g.inp.walk = true;
      await g.play(2.2, () => { g.inp.forward = Math.hypot(g.hero.x - t.x, g.hero.z - t.z) > 0.2 ? 1 : 0; });
      g.inp.forward = 0;
      await g.play(2);
    } finally { heroPushes.on = false; }
    const sank = rest - (bed.y + TRAMP.bed[1] / 2), feet = g.hero.y - PLAYER.groundBias - (bed.y + TRAMP.bed[1] / 2);
    console.log(`stood on it: it sank ${sank.toFixed(4)} m (their 70 kg's weight over its stiffness ${(70 * G / TRAMP.spring).toFixed(4)}); their feet ${feet.toFixed(3)} m over its top, ${Math.hypot(g.hero.x - t.x, g.hero.z - t.z).toFixed(2)} m from its middle; on it: ${ses.bouncing === bed}`);
    expect(ses.bouncing === bed).toBe(true);
    expect(Math.abs(sank - 70 * G / TRAMP.spring)).toBeLessThan(0.3 * 70 * G / TRAMP.spring);
    expect(Math.abs(feet)).toBeLessThan(0.05);
    ses.dispose();
  }, 60000);

  test('dropped onto it from 2 m the hero is thrown back up, less high than they fell, and comes to stand on it', async () => {
    const { ses, t, bed, top0 } = await at(2.5);
    const g = gameHero(ses, t.x, t.z, Math.atan2(t.ux, t.uz)), a = apexes();
    g.hero.y = top0 + 2 + PLAYER.groundBias; g.hero.vy = 0; g.hero.move = 'air';
    try { await g.play(4, undefined, () => a.see(g.hero, top0)); } finally { heroPushes.on = false; }
    console.log(`dropped from 2 m: thrown back up to ${a.tops.slice(0, 4).map((v) => v.toFixed(2)).join(', ')} m over its top; 4 s on standing on it: ${ses.bouncing === bed}, ${(g.hero.y - PLAYER.groundBias - bed.y - TRAMP.bed[1] / 2).toFixed(3)} m over its top`);
    expect(a.tops.length).toBeGreaterThanOrEqual(1);
    expect(a.tops[0]).toBeGreaterThan(0.4);
    expect(a.tops[0]).toBeLessThan(1.9);
    expect(ses.bouncing === bed).toBe(true);
    ses.dispose();
  }, 60000);

  test('jumping each time it springs up under them, the hero goes higher than a jump from the ground, but no higher than 8 m', async () => {
    const { ses, t, bed, top0 } = await at(2.5);
    const g = gameHero(ses, t.x, t.z, Math.atan2(t.ux, t.uz)), a = apexes();
    g.hero.y = top0 + 1.2 + PLAYER.groundBias; g.hero.vy = 0; g.hero.move = 'air';
    // (the jump key pressed as the bed rises under them; let go otherwise, so each press is a new one)
    try { await g.play(10, () => { g.inp.jump = ses.bouncing === bed && bed.vy > 0.3; }, () => a.see(g.hero, top0)); } finally { heroPushes.on = false; }
    const best = Math.max(...a.tops), ground = HERO.jumpVelocity ** 2 / (2 * G);
    console.log(`bounced 10 s, jumping as it rose: ${a.tops.length} flights, tops ${a.tops.map((v) => v.toFixed(1)).join(', ')} m over its top (a jump from the ground: about ${ground.toFixed(2)} m)`);
    expect(best).toBeGreaterThan(2 * ground);
    expect(best).toBeLessThan(8);
    ses.dispose();
  }, 60000);
});

/** The first cell with a springboard, rows of cells out from the origin's, and its board. */
const [CELL, SITE] = ((): [[number, number], BoardSite] => {
  for (let r = 0; r <= 24; r++) for (let i = 0; i <= r; i++) for (let k = -r; k <= r; k++) {
    if (Math.max(i, Math.abs(k)) !== r) continue;
    resetRocks();
    const s = new Props(SEED).board(i, k);
    if (s) return [[i, k], s];
  }
  throw new Error('no springboard within 24 cells');
})();

describe('springboards', () => {
  test('a board lies from a bank out over deep water: its root on the bank, its end over water deep enough to dive into, clear of trees and boulders', () => {
    let found = 0;
    for (let i = 0; i < 25; i++) for (let k = -12; k <= 12; k++) {
      const s = boardAt(i, k, SEED, () => true);
      if (!s) continue;
      found++;
      const L = BOARD.board[0], land = E(s.x, s.z), water = waterLevel(s.x, s.z, SEED);
      expect(land).toBeGreaterThanOrEqual(s.water + BOARD.bank - 0.001);
      expect(land).toBeLessThanOrEqual(s.water + BOARD.cliff + 0.001);
      // (its top over its root's land, and over the land where it is climbed onto from behind)
      expect(s.top - land).toBeGreaterThanOrEqual(BOARD.top - 0.001);
      expect(s.top - E(s.x - s.fx * BOARD.behind, s.z - s.fz * BOARD.behind)).toBeGreaterThanOrEqual(BOARD.step - 0.001);
      expect(s.top - E(s.x - s.fx * BOARD.behind, s.z - s.fz * BOARD.behind)).toBeLessThanOrEqual(BOARD.vault + 0.001);
      expect(water).toBeLessThan(land);
      // (its end, and a metre past it, over deep water)
      for (const d of [L, L + BOARD.beyond]) {
        const [l, t] = surfaceAt(s.x + s.fx * d, s.z + s.fz * d, SEED, SURF);
        expect(t - l).toBeGreaterThanOrEqual(BOARD.deep);
      }
      for (let d = 0; d <= L; d += 0.5) {
        const x = s.x + s.fx * d, z = s.z + s.fz * d;
        expect(E(x, z)).toBeLessThan(s.top - BOARD.board[1] + 0.001);
        expect(trunksNear(x, z, SEED, [], false).every((q) => Math.hypot(q.x - x, q.z - z) >= q.r + BOARD.clear)).toBe(true);
        expect(laidRocksNear(x, z, SEED, []).every((q) => Math.hypot(q.x - x, q.z - z) >= q.r + BOARD.clear)).toBe(true);
      }
    }
    console.log(`${found} springboards in the 25 x 25 cells east of x = 0 about z = 0; the first, cell (${CELL}): on a bank ${(E(SITE.x, SITE.z) - SITE.water).toFixed(2)} m over the water`);
    expect(found).toBeGreaterThanOrEqual(3);
  }, 60000);
});

describe('a springboard in play', () => {
  const L = BOARD.board[0];
  /** A session by the first springboard, a walker `back` m behind its root (on the bank); 120 frames run. */
  const at = async (back = 2) => {
    resetRocks();
    const s = SITE, hx = s.x - s.fx * back, hz = s.z - s.fz * back;
    const ses = new PhysicsSession(J, SEED, async (x0, z0, n, ss, oy) => sampleWindow(E, x0, z0, n, ss, oy), hx, E(hx, hz), hz);
    const h = { x: hx, y: E(hx, hz) + PLAYER.groundBias, z: hz, yaw: Math.atan2(s.fx, s.fz) };
    for (let i = 0; i < 120; i++) { frame(ses, h); await Promise.resolve(); }
    const board = freeRocks().find((b) => b.tier === PROP_TIER && b.ix === cellName(BOARD, CELL[0]) && b.iz === 2 * CELL[1])!;
    expect(board).toBeDefined();
    /** Its top at d m out from its root (its own x out along it, its own y up through it). */
    const topAt = (d: number) => board.y + 2 * (board.qx * board.qy + board.qw * board.qz) * (d - L / 2) + (1 - 2 * (board.qx ** 2 + board.qz ** 2)) * BOARD.board[1] / 2;
    return { ses, s, board, topAt, top0: s.top };
  };

  test('at rest it lies level out from its bank, held at its root', async () => {
    const { ses, s, board, topAt, top0 } = await at();
    const end = topAt(L), root = topAt(0);
    console.log(`at rest: its top ${(root - top0).toFixed(3)} m off where it was put at its root, its end ${(end - root).toFixed(3)} m over its root; ${(E(s.x + s.fx * L, s.z + s.fz * L) < s.water ? 'over water' : 'over land')}`);
    expect(Math.abs(end - root)).toBeLessThan(0.03);
    expect(Math.abs(root - top0)).toBeLessThan(0.02);
    expect(board.state).toBe('loose');
    ses.dispose();
  }, 60000);

  test("the game's hero walks out to its end: it bends down under them, and they stand on it", async () => {
    const { ses, s, board, topAt } = await at();
    const g = gameHero(ses, s.x - s.fx * 1.5, s.z - s.fz * 1.5, Math.atan2(s.fx, s.fz));
    const end0 = topAt(L);
    try {
      g.inp.walk = true;
      await g.play(4, () => { g.inp.forward = (g.hero.x - s.x) * s.fx + (g.hero.z - s.z) * s.fz < L - 0.4 ? 1 : 0; });
      g.inp.forward = 0;
      await g.play(2);
    } finally { heroPushes.on = false; }
    const out = (g.hero.x - s.x) * s.fx + (g.hero.z - s.z) * s.fz, dip = end0 - topAt(L);
    console.log(`walked out ${out.toFixed(2)} m along it: its end ${dip.toFixed(3)} m lower; on it: ${ses.bouncing === board}; their feet ${(g.hero.y - PLAYER.groundBias - topAt(out)).toFixed(3)} m over its top there`);
    expect(ses.bouncing === board).toBe(true);
    expect(out).toBeGreaterThan(L - 0.8);
    expect(dip).toBeGreaterThan(0.08);
    expect(dip).toBeLessThan(0.4);
    ses.dispose();
  }, 60000);

  test('bounced on at its end, jumping as it springs up, the hero goes higher than a jump from the ground', async () => {
    const { ses, s, board, topAt } = await at();
    const d = L - 0.4, x = s.x + s.fx * d, z = s.z + s.fz * d, from = topAt(d), end0 = topAt(L);
    const g = gameHero(ses, x, z, Math.atan2(s.fx, s.fz)), a = apexes();
    g.hero.y = from + 1.2 + PLAYER.groundBias; g.hero.vy = 0; g.hero.move = 'air';
    let pressed = 0;
    try {
      await g.play(3, () => {
        // (twice: once as it springs up after the drop, once after that landing; as it rises fastest, coming back up
        // through where it rests: at the bottom the board has given them nothing yet)
        const go = ses.bouncing === board && rising(board, s) > 0.3 && topAt(L) > end0 - 0.1 && pressed < 2;
        if (go && !g.inp.jump) pressed++;
        g.inp.jump = go;
      }, () => a.see(g.hero, from));
    } finally { heroPushes.on = false; }
    const best = Math.max(...a.tops), ground = HERO.jumpVelocity ** 2 / (2 * G);
    console.log(`dropped on its end from 1.2 m and jumped ${pressed} times as it rose: tops ${a.tops.map((v) => v.toFixed(2)).join(', ')} m over where they stood (a jump from the ground: about ${ground.toFixed(2)} m)`);
    expect(pressed).toBeGreaterThanOrEqual(1);
    expect(best).toBeGreaterThan(1.3 * ground);
    ses.dispose();
  }, 60000);
});

/** How fast the board's end is rising (m/s): its turning about its hinge's axis times its length. */
function rising(b: RockBody, s: BoardSite): number {
  // (the axis across it, level: (−fz, 0, fx); turning about it the right-hand way lifts its end, out along +f)
  return (b.wx * -s.fz + b.wz * s.fx) * BOARD.board[0];
}
