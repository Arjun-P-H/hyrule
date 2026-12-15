/**
 * Quintains (docs/PHYSICS.md, "Quintains"): a camp's training post. A post, an arm turning on its top, a shield at one
 * end of the arm and a sack hung by a rope from the other: a blow on the shield turns the arm, and the sack swings
 * round on its rope.
 */
import { beforeAll, describe, expect, test } from 'bun:test';
import { DEFAULT_SEED as SEED, FOE } from '../src/lib/constants';
import { spawnCamp, campsNear, type Camp } from '../src/lib/combat/foes';
import { elevation, surfaceAt } from '../src/lib/terrainMath';
import { PROP_TIER } from '../src/lib/rocks/tiers';
import { freeRocks, resetRocks, dropRock, type RockBody } from '../src/lib/rocks/field';
import { PHYS, sampleWindow, loadJolt, type JoltModule } from '../src/lib/physics/world';
import { PhysicsSession, type HeroBody } from '../src/lib/physics/session';
import { QUINTAIN, cellName, quintainOf, standardOf, tentOf, type TentSite } from '../src/lib/physics/props';
import { wagonOf } from '../src/lib/physics/wagons';

const DT = PHYS.dt, E = (x: number, z: number) => elevation(x, z, SEED, 0), S: [number, number] = [0, 0];
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

const spawn = spawnCamp(SEED)!;
const CAMPS: Camp[] = campsNear(spawn.x, spawn.z, 1500, SEED, []);
/** Camps with a quintain, nearest the spawn camp first. */
const QS = CAMPS.map((c) => ({ c, q: quintainOf(c, SEED) })).filter((o): o is { c: Camp; q: TentSite } => !!o.q)
  .sort((a, b) => Math.hypot(a.c.x - spawn.x, a.c.z - spawn.z) - Math.hypot(b.c.x - spawn.x, b.c.z - spawn.z));

describe('quintains', () => {
  test('most camps have one: by the fire, on dry, level land, clear of the tent, standard and wagon', () => {
    console.log(`${QS.length} quintains at the ${CAMPS.length} camps within 1.5 km of the spawn camp`);
    expect(QS.length).toBeGreaterThan(CAMPS.length / 2);
    for (const { c, q } of QS) {
      expect(Math.abs(Math.hypot(q.x - c.x, q.z - c.z) - QUINTAIN.far)).toBeLessThan(1e-6);
      const R = QUINTAIN.reach, lands: number[] = [];
      for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const x = q.x + q.ux * a * R - q.uz * b * R, z = q.z + q.uz * a * R + q.ux * b * R, [l, wl] = surfaceAt(x, z, SEED, S);
        expect(l).toBeGreaterThan(wl + 0.3);
        lands.push(l);
      }
      expect(Math.max(...lands) - Math.min(...lands)).toBeLessThanOrEqual(QUINTAIN.uneven);
      const t = tentOf(c, SEED), s = standardOf(c, SEED), wg = wagonOf(c, SEED);
      if (t) expect(Math.hypot(t.x - q.x, t.z - q.z)).toBeGreaterThan(QUINTAIN.tent);
      if (s) expect(Math.hypot(s.px - q.x, s.pz - q.z)).toBeGreaterThan(QUINTAIN.standard);
      if (wg) expect(Math.hypot(wg.x - q.x, wg.z - q.z)).toBeGreaterThan(QUINTAIN.wagon);
    }
  });
});

/** The parts of camp c's quintain in play: its post, arm, shield and sack. */
const parts = (c: Camp) => {
  const ix = cellName(QUINTAIN, Math.floor(c.x / FOE.campCell)), iz0 = Math.floor(c.z / FOE.campCell) * 8 + (c.key === -1 ? 4 : 0);
  return [0, 1, 2, 3].map((k) => freeRocks().find((b) => b.tier === PROP_TIER && b.ix === ix && b.iz === iz0 + k));
};
/** The arm's yaw (rad) from its quaternion: its own x turned. */
const yawOf = (b: { qx: number; qy: number; qz: number; qw: number }) => Math.atan2(-2 * (b.qx * b.qz - b.qw * b.qy), 1 - 2 * (b.qy * b.qy + b.qz * b.qz));

describe('a quintain in play', () => {
  /**
   * A session with the hero 1.5 m from the nearest quintain's shield, square to it (on the side the shield's face looks
   * to), facing it; run 120 frames. `foe`: one more body standing where the sack comes round, a quarter turn on.
   */
  const at = async (foe = false) => {
    resetRocks();
    const { c, q } = QS[0], R = QUINTAIN.arm[0] / 2 - QUINTAIN.shield[0] / 2;
    // (the shield's middle at rest, its face's normal (−uz, ux): the hero 1.5 m out along it, facing back along it)
    const sx = q.x + q.ux * R, sz = q.z + q.uz * R, nx = -q.uz, nz = q.ux;
    const h: HeroBody = { x: sx + nx * 1.5, y: 0, z: sz + nz * 1.5, yaw: Math.atan2(-nx, -nz) };
    h.y = E(h.x, h.z);
    // (the sack starts at −u·R; struck along −n the shield goes −n, so the arm turns from u toward −n and the sack from −u toward +n)
    const f: HeroBody = { x: q.x + nx * QUINTAIN.arm[0] / 2, y: 0, z: q.z + nz * QUINTAIN.arm[0] / 2, yaw: 0 };
    f.y = E(f.x, f.z);
    const ses = new PhysicsSession(J, SEED, async (x0, z0, n, ss, oy) => sampleWindow(E, x0, z0, n, ss, oy), h.x, h.y, h.z);
    const run = async (n: number, each?: (i: number) => void) => {
      for (let i = 0; i < n; i++) {
        each?.(i);
        ses.frame(DT, h.x, h.y, h.z, h, foe ? [f] : undefined);
        for (const r of freeRocks()) if ((r.state === 'flying' || r.state === 'rolling') && ses.stepRock(r, DT) === 'water') dropRock(r);
        await Promise.resolve();
      }
    };
    await run(120);
    /** The hero's blade stroke as combat hands it on: knee high, from 0.5 m ahead to its reach (2.25 m). */
    const stroke = () => { const fx = Math.sin(h.yaw), fz = Math.cos(h.yaw); ses.cut(h.x + fx * 0.5, h.y + 0.3, h.z + fz * 0.5, h.x + fx * 2.25, h.y + 0.3, h.z + fz * 2.25); };
    return { ses, run, c, q, h, f, stroke, n: [nx, nz] as const };
  };

  test('it stands: post, arm, shield and sack in play and still; the sack hangs plumb under the arm\'s end', async () => {
    const { ses, run, c, q } = await at();
    const ps = parts(c);
    expect(ps.every((b) => b !== undefined)).toBe(true);
    const before = ps.map((b) => [b!.x, b!.y, b!.z]);
    await run(300);
    const moved = Math.max(...ps.map((b, i) => Math.hypot(b!.x - before[i][0], b!.y - before[i][1], b!.z - before[i][2])));
    const [, arm, , sack] = ps, e = QUINTAIN.arm[0] / 2 - 0.05, ex = arm!.x - q.ux * e, ez = arm!.z - q.uz * e;
    console.log(`after 5 s: its parts moved at most ${moved.toFixed(4)} m; the sack ${Math.hypot(sack!.x - ex, sack!.z - ez).toFixed(3)} m off plumb under the arm's end, its foot ${(sack!.y - QUINTAIN.sack[1] / 2 - E(sack!.x, sack!.z)).toFixed(2)} m over the land`);
    expect(moved).toBeLessThan(0.01);
    expect(Math.hypot(sack!.x - ex, sack!.z - ez)).toBeLessThan(0.05);
    ses.dispose();
  }, 120000);

  test('a blade\'s stroke across its shield turns the arm the way it swept, and the sack swings out on its rope', async () => {
    const { ses, run, c, q, stroke } = await at();
    const [, arm, , sack] = parts(c), y0 = yawOf(arm!), rest = Math.hypot(sack!.x - q.x, sack!.z - q.z);
    let turned = 0, prev = y0, out = 0;
    // (combat hands the stroke on each frame of the blow: 20 frames)
    await run(150, (i) => {
      if (i < 20) stroke();
      const y = yawOf(arm!);
      turned += Math.atan2(Math.sin(y - prev), Math.cos(y - prev)); prev = y;
      out = Math.max(out, Math.hypot(sack!.x - q.x, sack!.z - q.z));
    });
    // (struck along −n at +u, the arm turns from u toward −n: the right-hand way about y is from x toward −z, u × (−n) = +y here)
    console.log(`struck: the arm turned ${(turned * 180 / Math.PI).toFixed(0)}° in 2.5 s; the sack out to ${out.toFixed(2)} m from the post (${rest.toFixed(2)} m hanging)`);
    expect(turned).toBeGreaterThan(Math.PI / 2);
    expect(out).toBeGreaterThan(rest + 0.05);
    ses.dispose();
  }, 120000);

  test('one blow a stroke: a stroke handed on over 20 frames turns it as handed on once', async () => {
    const turn = async (frames: number) => {
      const { ses, run, c, stroke } = await at();
      const [, arm] = parts(c), y0 = yawOf(arm!);
      await run(30, (i) => { if (i < frames) stroke(); });
      const d = yawOf(arm!) - y0, a = Math.atan2(Math.sin(d), Math.cos(d));
      ses.dispose();
      return a;
    };
    const once = await turn(1), held = await turn(20);
    console.log(`0.5 s after a stroke: ${(once * 180 / Math.PI).toFixed(1)}° handed on once, ${(held * 180 / Math.PI).toFixed(1)}° over 20 frames`);
    expect(once).toBeGreaterThan(0.1);
    expect(Math.abs(held - once)).toBeLessThan(0.05 * Math.abs(once));
  }, 120000);

  test('struck twice, its sack strikes one standing in its way (struck once it passes them: slower than objects that strike walkers)', async () => {
    const blow = async (strokes: number) => {
      const { ses, run, c, stroke } = await at(true);
      const [, , , sack] = parts(c);
      let hit = 0;
      // (strokes 0.5 s apart, each handed on over 20 frames)
      await run(240, (i) => { if (i % 30 < 20 && i < 30 * strokes) stroke(); for (const b of ses.blows) if (b.b === sack) hit = Math.max(hit, b.speed); });
      ses.dispose();
      return hit;
    };
    const once = await blow(1), twice = await blow(2);
    console.log(`the sack coming round on one standing a quarter turn on: struck once ${once ? `a blow at ${once.toFixed(2)} m/s` : 'no blow'}, twice ${twice ? `a blow at ${twice.toFixed(2)} m/s` : 'no blow'}`);
    expect(once).toBe(0);
    expect(twice).toBeGreaterThan(0);
  }, 120000);
  test('a stroke through its rope drops the sack', async () => {
    const { ses, run, c, q } = await at();
    const [, arm, , sack] = parts(c), e = QUINTAIN.arm[0] / 2 - 0.05;
    // (a level stroke across the rope's middle, from across the arm: a rope is cut where the stroke runs)
    const mx = arm!.x - q.ux * e, mz = arm!.z - q.uz * e, my = (arm!.y - QUINTAIN.arm[1] / 2 + sack!.y + QUINTAIN.sack[1] / 2) / 2, nx = -q.uz, nz = q.ux;
    ses.cut(mx - nx * 1, my, mz - nz * 1, mx + nx * 1, my, mz + nz * 1);
    await run(120);
    const foot = sack!.y - QUINTAIN.sack[1] / 2 - E(sack!.x, sack!.z);
    console.log(`its rope cut: 2 s on the sack's foot ${foot.toFixed(2)} m over the land`);
    expect(foot).toBeLessThan(0.2);
    ses.dispose();
  }, 120000);

  test('kept as left (docs/PHYSICS.md, "Kept as left"): its rope cut, then left till it is out of play, its sack lies where it fell when the hero comes back', async () => {
    const { ses, run, c, q, h } = await at();
    const ps = parts(c) as RockBody[], [, arm, , sack] = ps, e = QUINTAIN.arm[0] / 2 - 0.05;
    const mx = arm.x - q.ux * e, mz = arm.z - q.uz * e, my = (arm.y - QUINTAIN.arm[1] / 2 + sack.y + QUINTAIN.sack[1] / 2) / 2, nx = -q.uz, nz = q.ux;
    ses.cut(mx - nx * 1, my, mz - nz * 1, mx + nx * 1, my, mz + nz * 1);
    await run(120);
    const lay = [sack.x, sack.y, sack.z], x0 = h.x;
    h.x = x0 + 1000; h.y = E(h.x, h.z);
    let away = 0;
    for (; away < 600 && ps.some((p) => freeRocks().includes(p)); away++) await run(1);
    const out = !ps.some((p) => freeRocks().includes(p));
    h.x = x0; h.y = E(h.x, h.z);
    await run(120);
    const foot = sack.y - QUINTAIN.sack[1] / 2 - E(sack.x, sack.z), off = Math.hypot(sack.x - lay[0], sack.y - lay[1], sack.z - lay[2]);
    console.log(`its rope cut, out of play after ${away} frames away; back, the sack's foot ${foot.toFixed(2)} m over the land, ${(off * 1000).toFixed(1)} mm from where it lay`);
    expect(out).toBe(true);
    expect(freeRocks().includes(sack)).toBe(true);
    expect(foot).toBeLessThan(0.2);
    expect(off).toBeLessThan(0.05);
    ses.dispose();
  }, 120000);
});
