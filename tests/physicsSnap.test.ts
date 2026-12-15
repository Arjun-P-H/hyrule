/**
 * Joints that snap and ropes that are cut (docs/PHYSICS.md, "Snapping and cutting"): the engine's force on a joint,
 * read each step; a rope or a stuck pair over its strength gives; a rope bridge cut by a blade or an arrow.
 */
import { beforeAll, describe, expect, test } from 'bun:test';
import { DEFAULT_SEED as SEED, PLAYER } from '../src/lib/constants';
import { elevation } from '../src/lib/terrainMath';
import { PROP_TIER } from '../src/lib/rocks/tiers';
import { ROCK_MSG, freeRocks, resetRocks, type RockBody } from '../src/lib/rocks/field';
import { PHYS, PhysicsWorld, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';
import { Joints, turned } from '../src/lib/physics/joints';
import type { RockBodies } from '../src/lib/physics/rocks';
import { ROPE } from '../src/lib/physics/props';
import { createHeroState } from '../src/lib/hero/locomotion';
import { CombatWorld, createCombatInput } from '../src/lib/combat/world';
import { COMBAT } from '../src/lib/constants';

const DT = PHYS.dt, G = PLAYER.gravity, E = (x: number, z: number) => elevation(x, z, SEED, 0);
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });
const run = (w: PhysicsWorld, n: number) => { for (let i = 0; i < n; i++) w.advance(DT); };

describe("a joint's force", () => {
  test('a rope holding a box at rest pulls with its weight', () => {
    const w = new PhysicsWorld(J, G), b = w.addBox(0.25, 0.25, 0.25, 0, 5, 0);
    const j = w.joinRope(-1, b, 0, 8, 0, 0, 5.25, 0, 3);
    run(w, 120);
    expect(w.force(j) / (w.mass(b) * G)).toBeCloseTo(1, 1);
    w.unjoin(j);
    expect(w.force(j)).toBeNaN();
    w.dispose();
  });

  test('a fixed joint holds the weight of what hangs from it, the rope above both', () => {
    const w = new PhysicsWorld(J, G), a = w.addBox(0.25, 0.25, 0.25, 0, 5, 0), b = w.addBox(0.2, 0.2, 0.2, 0, 4.55, 0);
    const r = w.joinRope(-1, a, 0, 8, 0, 0, 5.25, 0, 2.75), f = w.joinFixed(a, b);
    run(w, 120);
    expect(w.force(f) / (w.mass(b) * G)).toBeCloseTo(1, 1);
    expect(w.force(r) / ((w.mass(a) + w.mass(b)) * G)).toBeCloseTo(1, 1);
    w.dispose();
  });

  test('a hinge to the world holds the weight of its body', () => {
    const w = new PhysicsWorld(J, G), b = w.addBox(0.3, 0.3, 0.1, 0, 5, 0);
    const j = w.joinHingeAt(-1, b, 0, 5, 0, 0, 0, 1, -Math.PI, Math.PI);
    run(w, 60);
    expect(w.force(j) / (w.mass(b) * G)).toBeCloseTo(1, 1);
    w.dispose();
  });

  test('a slider along x holds the weight of its body across it', () => {
    const w = new PhysicsWorld(J, G), b = w.addBox(0.3, 0.1, 0.3, 0, 5, 0);
    const j = w.joinSliderAt(-1, b, 1, 0, 0, -1, 1);
    run(w, 60);
    expect(w.force(j) / (w.mass(b) * G)).toBeCloseTo(1, 1);
    w.dispose();
  });
});

/** Engine bodies for plain objects (Joints asks only for each object's handle). */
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
  const sync = () => { for (const [b, h] of hs) { w.read(h, S); b.x = S[0]; b.y = S[1]; b.z = S[2]; } };
  return { w, rocks, body, sync, hs };
}

describe('joints that snap', () => {
  test('a rope over its strength snaps (and stays snapped); under it, it holds', () => {
    for (const strong of [true, false]) {
      const { w, rocks, body, sync } = room(), b = body(w.addBox(0.25, 0.25, 0.25, 0, 5, 0)), m = w.mass(rocks.handle(b)!);
      const js = new Joints(w, rocks);
      js.rope({ a: null, pa: [0, 8, 0], b, pb: [0, 0.25, 0], len: 2.75, strength: m * G * (strong ? 1.5 : 0.5) });
      js.sweep();
      for (let i = 0; i < 120; i++) { run(w, 1); sync(); js.sweep(); }
      if (strong) { expect(js.snapped.length).toBe(0); expect(b.y).toBeGreaterThan(4.5); }
      else expect(b.y).toBeLessThan(0);
      w.dispose();
    }
  });

  test('a stuck pair over its strength tears: the one stuck to fewest is freed of everything, and named', () => {
    const { w, rocks, body, sync } = room();
    const top = body(w.addBox(0.25, 0.25, 0.25, 0, 5, 0)), a = body(w.addBox(0.2, 0.2, 0.2, 0, 4.55, 0));
    w.joinRope(-1, rocks.handle(top)!, 0, 8, 0, 0, 5.25, 0, 2.75);
    const weight = w.mass(rocks.handle(a)!) * G;
    const js = new Joints(w, rocks, 0, weight * 0.5);
    js.add(top, a);
    js.sweep();
    let torn: readonly RockBody[] = [];
    for (let i = 0; i < 60 && !torn.length; i++) { run(w, 1); sync(); torn = [...js.sweep()]; }
    expect(torn).toEqual([a]);
    expect(js.count).toBe(0);
    // (strong enough, it holds)
    const r2 = room(), t2 = r2.body(r2.w.addBox(0.25, 0.25, 0.25, 0, 5, 0)), a2 = r2.body(r2.w.addBox(0.2, 0.2, 0.2, 0, 4.55, 0));
    r2.w.joinRope(-1, r2.rocks.handle(t2)!, 0, 8, 0, 0, 5.25, 0, 2.75);
    const js2 = new Joints(r2.w, r2.rocks, 0, weight * 2);
    js2.add(t2, a2);
    for (let i = 0; i < 120; i++) { r2.w.advance(DT); r2.sync(); expect(js2.sweep().length).toBe(0); }
    expect(js2.count).toBe(1);
    w.dispose(); r2.w.dispose();
  });
});

// (a narrow river with banks of a height: physicsRopes.test.ts's)
const SPANNED: [number, number] = [1552.1, -3183.3];
const planks = () => freeRocks().filter((b) => b.tier === PROP_TIER && b.ix >= ROPE.from && b.ix < ROPE.to).sort((a, b) => a.iz - b.iz);

describe('a rope bridge cut', () => {
  async function at() {
    resetRocks();
    const [x, z] = SPANNED, y = E(x, z);
    const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), x, y, z);
    const go = async (n: number) => {
      for (let i = 0; i < n; i++) {
        ses.frame(DT, x, y, z);
        for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') ses.stepRock(r, DT);
        await Promise.resolve();
      }
    };
    await go(240);
    return { ses, go };
  }
  /** A stroke across the bridge between planks k − 1 and k, at the ropes' height. */
  const across = (k: number): [number, number, number, number, number, number] => {
    const ps = planks(), p = ps[k - 1], q = ps[k], [ex, , ez] = turned(p, [ROPE.plank[0] / 2, 0, 0]), [nx, ny, nz] = turned(q, [-ROPE.plank[0] / 2, 0, 0]);
    const cx = (ex + nx) / 2, cz = (ez + nz) / 2, ux = q.x - p.x, uz = q.z - p.z, l = Math.hypot(ux, uz);
    return [cx + (uz / l) * 1.5, ny, cz - (ux / l) * 1.5, cx - (uz / l) * 1.5, ny, cz + (ux / l) * 1.5];
  };

  test('a stroke across it at a gap cuts it there: both halves fall to hang from their banks; one through the air cuts nothing', async () => {
    const { ses, go } = await at();
    const ps = planks(), n = ps.length, k = n >> 1, y0 = ps.map((p) => p.y);
    const [x0, y, z0] = across(k);
    expect(ses.cut(x0, y + 3, z0, x0 + 0.1, y + 3, z0 + 0.1)).toBe(false);
    expect(ses.cut(...across(k))).toBe(true);
    await go(240);
    const drop = ps.map((p, i) => y0[i] - p.y);
    console.log(`cut at plank ${k} of ${n}: the planks either side dropped ${drop[k - 1].toFixed(2)} and ${drop[k].toFixed(2)} m, the end ones ${drop[0].toFixed(2)} and ${drop[n - 1].toFixed(2)} m`);
    expect(drop[k - 1]).toBeGreaterThan(1);
    expect(drop[k]).toBeGreaterThan(1);
    expect(drop[0]).toBeLessThan(drop[k - 1]);
    // (the others are told where, once)
    const said = ses.outgoing(0).filter((d) => d[4] === 7);
    expect(said).toEqual([[ROCK_MSG.state, PROP_TIER, ps[k].ix, ps[k].iz, 7, k, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]]);
    ses.dispose();
  });

  test('kept as left (docs/PHYSICS.md, "Kept as left"): cut, then left till it is out of play, it is still cut when the hero comes back', async () => {
    const { ses, go } = await at();
    const ps = planks(), n = ps.length, k = n >> 1, y0 = ps.map((p) => p.y);
    expect(ses.cut(...across(k))).toBe(true);
    await go(240);
    const y1 = ps.map((p) => p.y);
    // (1000 m off till every plank is out of play: its engine body gone, its pose kept by the object)
    const [x, z] = SPANNED, fx = x + 1000, handle = (b: RockBody) => (ses as unknown as { rocks: { handle(b: RockBody): number | undefined } }).rocks.handle(b);
    let away = 0;
    for (; away < 600 && ps.some((p) => handle(p) !== undefined); away++) {
      ses.frame(DT, fx, E(fx, z), z);
      for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') ses.stepRock(r, DT);
      await Promise.resolve();
    }
    expect(ps.every((p) => handle(p) === undefined)).toBe(true);
    await go(240);
    expect(ps.every((p) => handle(p) !== undefined)).toBe(true);
    const back = ps.map((p, i) => Math.abs(p.y - y1[i]));
    console.log(`cut at plank ${k} of ${n}, out of play after ${away} frames away; back, the planks either side ${(y0[k - 1] - ps[k - 1].y).toFixed(2)} and ${(y0[k] - ps[k].y).toFixed(2)} m under where they were made, at most ${Math.max(...back).toFixed(3)} m from where they hung when left`);
    expect(y0[k - 1] - ps[k - 1].y).toBeGreaterThan(1);
    expect(y0[k] - ps[k].y).toBeGreaterThan(1);
    expect(Math.max(...back)).toBeLessThan(0.1);
    ses.dispose();
  }, 30000);

  test("another player's word cuts this game's bridge at the same gap; a malformed one is dropped", async () => {
    const { ses, go } = await at();
    const ps = planks(), k = ps.length >> 1, y0 = ps[k].y;
    ses.receive([ROCK_MSG.state, PROP_TIER, ps[k].ix, ps[k].iz, 7, ps.length + 5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    ses.receive([ROCK_MSG.state, PROP_TIER, ps[k].ix, ps[k].iz, 7, 1.5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    await go(60);
    expect(Math.abs(ps[k].y - y0)).toBeLessThan(0.05);
    ses.receive([ROCK_MSG.state, PROP_TIER, ps[k].ix, ps[k].iz, 7, k, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    await go(240);
    expect(y0 - ps[k].y).toBeGreaterThan(1);
    ses.dispose();
  });

  test('overloaded, it snaps: a 2 t block on its middle plank breaks it', async () => {
    const { ses, go } = await at();
    const ps = planks(), m = ps[ps.length >> 1], y0 = m.y;
    // (the session's rope strength against a weight ~25 heroes' on one plank: pressed on through its engine body)
    const inner = ses as unknown as { world: PhysicsWorld; rocks: RockBodies };
    for (let i = 0; i < 180; i++) {
      const h = inner.rocks.handle(m);
      if (h !== undefined) inner.world.addForceAt(h, 0, -2000 * G, 0, m.x, m.y, m.z);
      await go(1);
    }
    expect(y0 - m.y).toBeGreaterThan(1);
    expect(ses.outgoing(0).some((d) => d[4] === 7)).toBe(true);
    ses.dispose();
  });
});

describe('a blade and an arrow', () => {
  type Seg = [number, number, number, number, number, number];
  /** Each stroke and where the hero stood when it was made (a swing carries them forward). */
  const world = () => {
    const hero = createHeroState(0, 0, 0, SEED), w = new CombatWorld(hero, SEED), cuts: Seg[] = [], at: [number, number, number][] = [];
    w.campsOn = false;
    w.rockPhysics = { frame() {}, stepRock: () => null, cut: (...s: Seg) => { cuts.push(s); at.push([hero.x, hero.y, hero.z]); return false; } };
    const inp = createCombatInput();
    inp.camYaw = 0; inp.eyeX = hero.x; inp.eyeY = hero.y + 1.7; inp.eyeZ = hero.z - 4; inp.dirX = 0; inp.dirY = 0; inp.dirZ = 1;
    return { hero, w, cuts, at, inp };
  };

  test('a swing strokes the air ahead of the hero, low enough for a rope at their feet, not under them', () => {
    const { w, cuts, at, inp } = world();
    inp.attack = true;
    for (let i = 0; i < 30; i++) w.step(DT, inp);
    expect(cuts.length).toBeGreaterThan(0);
    cuts.forEach(([x0, y0, z0, x1, y1, z1], i) => {
      const [hx, hy, hz] = at[i];
      expect(z0 - hz).toBeGreaterThan(0.3);
      expect(z1 - hz).toBeGreaterThan(1);
      expect(Math.abs(x0 - hx) + Math.abs(x1 - hx)).toBeLessThan(1e-6);
      expect(Math.max(y0, y1) - hy).toBeLessThan(0.6);
    });
  });

  test("an arrow strokes each step of its flight", () => {
    const { w, cuts, inp } = world();
    inp.aim = true;
    for (let t = 0; t < COMBAT.nockTime + COMBAT.drawTime + 0.1; t += DT) w.step(DT, inp);
    cuts.length = 0;
    inp.attack = true; w.step(DT, inp); inp.attack = false;
    for (let i = 0; i < 10; i++) w.step(DT, inp);
    expect(cuts.length).toBeGreaterThanOrEqual(9);
    for (let i = 1; i < cuts.length; i++) expect(Math.hypot(cuts[i][0] - cuts[i - 1][3], cuts[i][1] - cuts[i - 1][4], cuts[i][2] - cuts[i - 1][5])).toBeLessThan(1e-6);
    expect(cuts[cuts.length - 1][5] - cuts[0][2]).toBeGreaterThan(5);
  });
});
