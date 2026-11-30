/**
 * Watchtowers (docs/PHYSICS.md, "Watchtowers"): a lashed timber tower in a camp, where the camp's trebuchet's stone
 * comes down; its parts the game's own objects, held where they meet by lashings that give (ball joints: it stands
 * by its braces), so a hard enough blow brings it down.
 */
import { beforeAll, describe, expect, test } from 'bun:test';
import { DEFAULT_SEED as SEED, FOE, HERO, PLAYER } from '../src/lib/constants';
import { campsNear, spawnCamp } from '../src/lib/combat/foes';
import { elevation, waterLevel } from '../src/lib/terrainMath';
import { PROP_TIER } from '../src/lib/rocks/tiers';
import { ROCK_MSG, collideRocks, freeRocks, resetRocks, rockMeet, setRocksOn, type RockBody } from '../src/lib/rocks/field';
import { PHYS, PhysicsWorld, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';
import { Joints, turned, type Pin } from '../src/lib/physics/joints';
import { RockBodies } from '../src/lib/physics/rocks';
import { Props, TOWER, towerOf } from '../src/lib/physics/props';
import { trebuchetOf } from '../src/lib/physics/trebuchets';

const DT = PHYS.dt, G = PLAYER.gravity, E = (x: number, z: number) => elevation(x, z, SEED, 0);
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });
const run = (w: PhysicsWorld, n: number) => { for (let i = 0; i < n; i++) w.advance(DT); };

/** Engine bodies for plain objects (Joints asks only for each object's handle): physicsSnap.test.ts's. */
function room() {
  const w = new PhysicsWorld(J, G), hs = new Map<RockBody, number>();
  const rocks = { handle: (b: RockBody) => hs.get(b) } as unknown as RockBodies;
  const S = new Float64Array(13);
  const body = (h: number) => {
    w.read(h, S);
    const b = { x: S[0], y: S[1], z: S[2], qx: S[3], qy: S[4], qz: S[5], qw: S[6], state: 'flying' } as unknown as RockBody;
    hs.set(b, h);
    return b;
  };
  const sync = () => { for (const [b, h] of hs) { w.read(h, S); b.x = S[0]; b.y = S[1]; b.z = S[2]; b.qx = S[3]; b.qy = S[4]; b.qz = S[5]; b.qw = S[6]; } };
  return { w, rocks, body, sync };
}

describe('lashings that give', () => {
  test('a lashing (a pair with a strength of its own) gives alone past it, not past the joints\' own', () => {
    for (const strong of [true, false]) {
      const { w, rocks, body, sync } = room();
      const top = body(w.addBox(0.25, 0.25, 0.25, 0, 5, 0)), a = body(w.addBox(0.2, 0.2, 0.2, 0, 4.55, 0));
      w.joinRope(-1, rocks.handle(top)!, 0, 8, 0, 0, 5.25, 0, 2.75);
      const weight = w.mass(rocks.handle(a)!) * G, js = new Joints(w, rocks, 0, weight * 10);
      js.add(top, a, 'fixed', undefined, weight * (strong ? 2 : 0.5));
      // (and a second box lashed under that one, for good: it goes with it, still lashed)
      const c = body(w.addBox(0.2, 0.2, 0.2, 0, 4.1, 0));
      js.add(a, c, 'fixed', undefined, weight * 100);
      js.sweep();
      let freed = 0;
      for (let i = 0; i < 120; i++) { run(w, 1); sync(); freed += js.sweep().length; }
      expect(freed).toBe(0);
      expect(js.lashings).toBe(strong ? 2 : 1);
      expect(js.count).toBe(0);
      if (!strong) { expect(js.tied(a)).toBe(true); expect(js.tied(top)).toBe(false); expect(c.y).toBeLessThan(0); }
      w.dispose();
    }
  });

  test('a lashing at a point is a ball joint there: what hangs from it turns about it', () => {
    const { w, rocks, body, sync } = room();
    const top = body(w.addBox(0.1, 0.1, 0.1, 0, 5, 0, 'static')), bar = body(w.addBox(0.5, 0.05, 0.05, 0.8, 5, 0));
    const js = new Joints(w, rocks, 0, 1e9);
    js.add(top, bar, 'fixed', undefined, 1e6, [0.3, 5, 0]);
    js.sweep();
    for (let i = 0; i < 30; i++) { run(w, 1); sync(); js.sweep(); }
    const [ex, ey, ez] = turned(bar, [-0.5, 0, 0]);
    console.log(`a bar lashed at its end: its middle ${(5 - bar.y).toFixed(3)} m lower 0.5 s on, its end ${Math.hypot(ex - 0.3, ey - 5, ez).toFixed(4)} m from the lashing`);
    expect(5 - bar.y).toBeGreaterThan(0.2);
    expect(Math.hypot(ex - 0.3, ey - 5, ez)).toBeLessThan(0.02);
    expect(js.tied(bar)).toBe(true);
    w.dispose();
  });
});

test('an object with an anchor has its body while the window holds the anchor, whether or not it holds the object', () => {
  const w = new PhysicsWorld(J, G);
  // (the window from (0, 0) to (64, 64), flat at 0)
  w.setWindow(0, 0, 129, 0.5, new Float32Array(129 * 129));
  const rocks = new RockBodies(w, SEED);
  const b = { x: 63.5, y: 0.5, z: 32, qx: 0, qy: 0, qz: 0, qw: 1, vx: 0, vy: 0, vz: 0, wx: 0, wy: 0, wz: 0, state: 'loose', kind: 8, size: 0.5, ax: 1, ay: 1, az: 1, tier: PROP_TIER } as unknown as RockBody;
  rocks.ensure(b);
  expect(rocks.handle(b)).toBeUndefined();
  rocks.anchor = (o) => (o === b ? [58, 32, 2] : null);
  rocks.ensure(b);
  expect(rocks.handle(b)).toBeDefined();
  rocks.sweep([b]);
  expect(rocks.handle(b)).toBeDefined();
  // (its anchor out of the window, it has none)
  rocks.anchor = (o) => (o === b ? [63, 32, 2] : null);
  rocks.sweep([b]);
  expect(rocks.handle(b)).toBeUndefined();
  w.dispose();
});

const camp = spawnCamp(SEED)!, CX = Math.floor(camp.x / FOE.campCell), CZ = Math.floor(camp.z / FOE.campCell);
const site = towerOf(camp, SEED)!;
/** The spawn camp's tower's part k's name. */
const named = (k: number): [number, number] => [TOWER.from + 32768 + CX, CZ * 32 + 16 + k];

describe('a watchtower in a camp', () => {
  test("the spawn camp's stands where its trebuchet's stone comes down, a corner to the trebuchet", () => {
    const t = trebuchetOf(camp, SEED)!;
    expect(site).not.toBeNull();
    expect(site.x).toBeCloseTo(t.x + t.fx * TOWER.hit, 9);
    expect(site.z).toBeCloseTo(t.z + t.fz * TOWER.hit, 9);
    // (its nearest post on the trebuchet's line)
    const near = site.posts.reduce((a, p) => (Math.hypot(p[0] - t.x, p[2] - t.z) < Math.hypot(a[0] - t.x, a[2] - t.z) ? p : a));
    expect(Math.abs((near[0] - t.x) * -t.fz + (near[2] - t.z) * t.fx)).toBeLessThan(1e-9);
  });

  test('about the spawn, a share of camps have one, each dry under its feet and clear of the fire', () => {
    const camps = campsNear(0, 0, 3000, SEED, []).slice(0, 100);
    let n = 0;
    for (const c of camps) {
      const s = towerOf(c, SEED);
      if (!s) continue;
      n++;
      expect(Math.hypot(s.x - c.x, s.z - c.z)).toBeGreaterThanOrEqual(TOWER.fire);
      for (const p of s.posts) expect(E(p[0], p[2])).toBeGreaterThan(waterLevel(p[0], p[2], SEED) + 0.3);
    }
    console.log(`watchtowers: ${n} of ${camps.length} camps`);
    expect(n).toBeGreaterThan(camps.length / 4);
  });

  test('where a tower stands is the seed\'s alone: the same with the rocks about it taken into play, and with no rocks in the world', async () => {
    const camps = campsNear(0, 0, 3000, SEED, []).slice(0, 100), was = camps.map((c) => towerOf(c, SEED));
    setRocksOn(false);
    try { expect(camps.map((c) => towerOf(c, SEED))).toEqual(was); } finally { setRocksOn(true); }
    // (a session about the spawn's: its rocks in play)
    resetRocks();
    const s0 = towerOf(camp, SEED), ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), site.x + 6, E(site.x + 6, site.z), site.z);
    for (let i = 0; i < 120; i++) { ses.frame(DT, site.x + 6, E(site.x + 6, site.z), site.z); for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') ses.stepRock(r, DT); await Promise.resolve(); }
    expect(freeRocks().some((b) => b.tier >= 2)).toBe(true);
    expect(towerOf(camp, SEED)).toEqual(s0);
    ses.dispose();
  });

  test('a camp west of the origin (its key below 0, as only the spawn camp\'s was taken to be) has its crates and its tower in play', () => {
    resetRocks();
    const c = campsNear(-6000, 0, 3000, SEED, []).find((c) => c.x < 0 && towerOf(c, SEED))!;
    expect(c.key).toBeLessThan(0);
    const p = new Props(SEED), s = towerOf(c, SEED)!;
    p.near(c.x, c.z);
    const parts = freeRocks().filter((b) => b.tier === PROP_TIER && b.ix >= TOWER.from && b.ix < TOWER.to);
    expect(freeRocks().filter((b) => b.tier === PROP_TIER && b.ix === Math.floor(c.x / FOE.campCell)).length).toBeGreaterThanOrEqual(1);
    expect(parts.length).toBe(13);
    expect(Math.hypot(parts[4].x - s.x, parts[4].z - s.z)).toBeLessThan(1e-6);
  });

  test('its 13 parts: four posts on the land at its corners, a floor between them, a rail round it and a brace on each side, told of its 20 lashings', () => {
    resetRocks();
    const pins: Array<[RockBody, Pin]> = [], sticks: Array<[RockBody, RockBody, number, readonly [number, number, number]]> = [];
    const p = new Props(SEED, (b, q) => pins.push([b, q]), undefined, undefined, undefined, undefined, (a, b, s, at) => sticks.push([a, b, s, at]));
    const parts = Array.from({ length: 13 }, (_, k) => p.ofCell(...named(k)));
    expect(parts.every((b) => b !== null)).toBe(true);
    expect(p.ofCell(...named(13))).toBeNull();
    const posts = parts.slice(0, 4) as RockBody[], floor = parts[4]!;
    for (const b of posts) {
      const foot = b.y - b.size * b.ay / 2;
      expect(foot - E(b.x, b.z)).toBeGreaterThan(0);
      expect(foot - E(b.x, b.z)).toBeLessThan(0.1);
    }
    const highest = Math.max(...site.posts.map((q) => E(q[0], q[2])));
    expect(floor.y - highest).toBeGreaterThan(TOWER.deck - 0.1);
    expect(floor.y - highest).toBeLessThan(TOWER.deck + 0.1);
    expect(pins.length).toBe(0);
    expect(sticks.length).toBe(20);
    // (each lashed at a point by its post: within its post's reach of its axis, between its foot and its top)
    for (const [a, , s, at] of sticks) {
      expect(posts).toContain(a);
      expect(s).toBe(TOWER.lash);
      expect(Math.hypot(at[0] - a.x, at[2] - a.z)).toBeLessThan(TOWER.post / 2 + TOWER.brace + TOWER.gap + 1e-6);
      expect(Math.abs(at[1] - a.y)).toBeLessThan(a.size * a.ay / 2);
    }
  });
});

describe('a watchtower in play', () => {
  /** A session at (x, z), the hero there; run(n) steps it n frames, what flies flying on. */
  const at = async (x: number, z: number) => {
    resetRocks();
    const y = E(x, z), h = { x, y, z, yaw: 0 };
    const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), x, y, z);
    const run = async (n: number) => {
      for (let i = 0; i < n; i++) {
        ses.frame(DT, h.x, h.y, h.z, h);
        for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') ses.stepRock(r, DT);
        await Promise.resolve();
      }
    };
    await run(60);
    const parts = Array.from({ length: 13 }, (_, k) => freeRocks().find((b) => b.tier === PROP_TIER && b.ix === named(k)[0] && b.iz === named(k)[1])!);
    return { ses, run, h, parts };
  };
  const lashings = (ses: PhysicsSession) => (ses as unknown as { stuck: Joints }).stuck.lashings;

  test('it stands: 5 s on, every part where it was built, none given', async () => {
    const { ses, run, parts } = await at(site.x + 6, site.z);
    expect(parts.every((b) => b !== undefined)).toBe(true);
    const was = parts.map((b) => [b.x, b.y, b.z]);
    await run(300);
    const moved = Math.max(...parts.map((b, i) => Math.hypot(b.x - was[i][0], b.y - was[i][1], b.z - was[i][2])));
    console.log(`standing 5 s: its parts moved at most ${moved.toFixed(4)} m, ${lashings(ses)} lashings`);
    expect(moved).toBeLessThan(0.02);
    expect(lashings(ses)).toBe(20);
    ses.dispose();
  });

  test('walked into, a standing tower is a wall: the hero pushes none of it and no lashing gives', async () => {
    for (const k of [0, 2]) {
      const [px, , pz] = site.posts[k], l = Math.hypot(px - site.x, pz - site.z), ux = (px - site.x) / l, uz = (pz - site.z) / l;
      const { ses, h } = await at(px + ux * 2, pz + uz * 2);
      const walker = h as typeof h & { vx: number; vz: number };
      let met = false, pushed = false;
      for (let i = 0; i < 180; i++) {
        walker.vx = -ux * 4; walker.vz = -uz * 4; walker.x += walker.vx * DT; walker.z += walker.vz * DT;
        walker.yaw = Math.atan2(-ux, -uz); walker.y = E(walker.x, walker.z) + PLAYER.groundBias;
        collideRocks(walker, walker.y, SEED, 0.35, 0.5, 1.7, HERO.walkSlope);
        met ||= rockMeet(walker)?.wall?.ix === TOWER.from + 32768 + CX;
        ses.frame(DT, walker.x, walker.y, walker.z, walker);
        pushed ||= ses.pushing;
        await Promise.resolve();
      }
      expect(met).toBe(true);
      expect(pushed).toBe(false);
      expect(lashings(ses)).toBe(20);
      ses.dispose();
    }
  });

  test("its trebuchet let go: the stone strikes it and it comes down", async () => {
    const t = trebuchetOf(camp, SEED)!;
    // (the hero beside the trebuchet's foot, the land's window over both)
    const { ses, run, h, parts } = await at(t.x - t.fx * 2 + t.fz * 1.5, t.z - t.fz * 2 - t.fx * 1.5);
    const floor = parts[4], y0 = floor.y, was = parts.map((b) => [b.x, b.y, b.z]);
    expect(ses.pull(h)).toBe(true);
    await run(420);
    const fell = parts.filter((b, i) => Math.hypot(b.x - was[i][0], b.y - was[i][1], b.z - was[i][2]) > 1).length;
    console.log(`the trebuchet let go: its floor ${(y0 - floor.y).toFixed(2)} m lower, ${fell} of 13 parts over 1 m from where they stood, ${lashings(ses)} of 20 lashings left`);
    expect(y0 - floor.y).toBeGreaterThan(1.5);
    expect(fell).toBeGreaterThanOrEqual(6);
    ses.dispose();
  });

  test('a crate flung into a post at 12 m/s knocks lashings loose', async () => {
    const { ses, run, parts } = await at(site.x + 6, site.z);
    const post = parts[0], crate = freeRocks().find((b) => b.tier === PROP_TIER && b.ix === CX && b.iz === CZ * 8 + 4)!;
    expect(crate).toBeDefined();
    const ux = post.x - site.x, uz = post.z - site.z, l = Math.hypot(ux, uz);
    crate.x = post.x + ux / l * 3; crate.z = post.z + uz / l * 3; crate.y = post.y;
    crate.vx = -ux / l * 12; crate.vy = 2; crate.vz = -uz / l * 12;
    crate.state = 'flying'; crate.still = 0;
    await run(120);
    console.log(`a crate flung into a post: ${lashings(ses)} of 20 lashings left, the post ${Math.hypot(post.x - (site.x + ux), post.z - (site.z + uz)).toFixed(2)} m from where it stood`);
    expect(lashings(ses)).toBeLessThan(20);
    // (the others are told of each lashing that gave, once: the two parts it held)
    const gave = ses.outgoing(0).filter((d) => d[4] === 8);
    expect(gave.length).toBe(20 - lashings(ses));
    for (const d of gave) expect([d[0], d[1], d[2], d[5], d[6], ...d.slice(8)]).toEqual([ROCK_MSG.state, PROP_TIER, TOWER.from + 32768 + CX, PROP_TIER, TOWER.from + 32768 + CX, ...Array(10).fill(0)]);
    ses.dispose();
  });

  test("another player's word that a lashing gave lets it go here; one naming parts not lashed, or malformed, is dropped", async () => {
    const { ses, parts } = await at(site.x + 6, site.z);
    const word = (a: RockBody, b: RockBody, extra = 0) => [ROCK_MSG.state, PROP_TIER, a.ix, a.iz, 8, PROP_TIER, b.ix, b.iz, extra, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    ses.receive(word(parts[1], parts[3]));
    ses.receive(word(parts[0], parts[4], 1));
    expect(lashings(ses)).toBe(20);
    ses.receive(word(parts[4], parts[0]));
    expect(lashings(ses)).toBe(19);
    expect((ses as unknown as { stuck: Joints }).stuck.tied(parts[0])).toBe(true);
    ses.dispose();
  });
});
