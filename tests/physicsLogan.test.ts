/**
 * Rocking stones (docs/PHYSICS.md, "Rocking stones"): the engine's offset centre of mass, and a logan stone balanced on
 * a hilltop that rocks under a push and settles back upright.
 */
import { beforeAll, describe, expect, test } from 'bun:test';
import { DEFAULT_SEED as SEED, HERO, PLAYER } from '../src/lib/constants';
import { spawnCamp } from '../src/lib/combat/foes';
import { STONE } from '../src/lib/combat/stones';
import { elevation, surfaceAt } from '../src/lib/terrainMath';
import { trunksNear } from '../src/lib/forest/collision';
import { PROP_TIER } from '../src/lib/rocks/tiers';
import { LOGAN_FOOT, ROCK_KINDS, ROCK_LODS, ROCK_VERTEX_BYTES, buildRockModels } from '../src/lib/rocks/models';
import { collideRocks, dropRock, freeRocks, looseBody, resetRocks, type RockBody } from '../src/lib/rocks/field';
import { PHYS, PhysicsWorld, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';
import { LOGAN, Props, cellName, loganAt, type LoganSite } from '../src/lib/physics/props';
import { createHeroState } from '../src/lib/hero/locomotion';

const G = 22, DT = PHYS.dt, E = (x: number, z: number) => elevation(x, z, SEED, 0), KIND = ROCK_KINDS.indexOf('logan'), S: [number, number] = [0, 0];
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

/**
 * Points of a squat stone (unit scale) on a foot: a cap of the ball of radius 0.9 about (0, 0.1, 0) to 25° (coarse, so
 * its hull is flat faces), a cone tangent to it out to radius 1.2, a dome over it to y = 0.8.
 */
function footStone(): Float32Array {
  const p: number[] = [0, -0.8, 0], k = Math.tan(Math.PI * 25 / 180);
  for (const a of [12, 25]) for (let i = 0; i < 12; i++) {
    const f = (a * Math.PI) / 180, t = (i / 12) * Math.PI * 2;
    p.push(0.9 * Math.sin(f) * Math.cos(t), 0.1 - 0.9 * Math.cos(f), 0.9 * Math.sin(f) * Math.sin(t));
  }
  const rc = 0.9 * Math.sin((25 * Math.PI) / 180), yc = 0.1 - 0.9 * Math.cos((25 * Math.PI) / 180), y1 = yc + (1.2 - rc) * k;
  for (let r = 1; r <= 4; r++) for (let a = 0; a < 16; a++) {
    const t = (a / 16) * Math.PI * 2, e = (r / 4) * (Math.PI / 2);
    p.push(Math.cos(t) * 1.2 * Math.cos(e), y1 + (0.8 - y1) * Math.sin(e), Math.sin(t) * 1.2 * Math.cos(e));
  }
  for (let a = 0; a < 16; a++) { const t = (a / 16) * Math.PI * 2; p.push(Math.cos(t) * 1.2, y1, Math.sin(t) * 1.2); }
  return new Float32Array(p);
}
/** The tilt (rad) of body h from upright: its own y against the world's. */
function tilt(w: PhysicsWorld, h: number): number {
  const B = w.read(h, new Float64Array(16)), [x, y, z, s] = [B[3], B[4], B[5], B[6]];
  return Math.acos(Math.min(1, 1 - 2 * (x * x + z * z)));
  void y; void s;
}

describe('the engine\'s offset centre of mass', () => {
  test('a hull\'s centre of mass goes where it is asked, its origin staying where it was put', () => {
    const w = new PhysicsWorld(J, G);
    const a = w.addHull(footStone(), 0, 5, 0, 0, 0, 0, 1, 'dynamic', 0.05, 2600);
    const b = w.addHull(footStone(), 10, 5, 0, 0, 0, 0, 1, 'dynamic', 0.05, 2600, [0, 0.25, 0]);
    const ca = w.centre(a), cb = w.centre(b), Bb = w.read(b, new Float64Array(16));
    console.log(`centre of mass: ${ca[1].toFixed(3)} m as made, ${cb[1].toFixed(3)} m asked 5.25; origin ${Bb[1].toFixed(3)}`);
    expect(Math.abs(cb[0] - 10)).toBeLessThan(1e-4);
    expect(Math.abs(cb[1] - 5.25)).toBeLessThan(1e-4);
    expect(Math.abs(Bb[1] - 5)).toBeLessThan(1e-4);
    expect(Math.abs(w.mass(a) - w.mass(b))).toBeLessThan(1e-3);
    w.dispose();
  });

  test('hung by a point over its centre of mass, a stone tipped 0.15 rad swings back through upright and settles; hung under it, it turns over', () => {
    const run = (com: number): { least: number; last: number } => {
      const w = new PhysicsWorld(J, G);
      const t = 0.15, q = [Math.sin(t / 2), 0, 0, Math.cos(t / 2)] as const;
      const h = w.addHull(footStone(), 0, 5, 0, ...q, 'dynamic', 0.3, 2600, [0, com, 0]);
      // (the pin: the stone's own (0, -0.6, 0))
      w.joinPoint(-1, h, 0, 5 - 0.6 * Math.cos(t), -0.6 * Math.sin(t));
      w.allowSleep(h, false);
      let least = Infinity, side = 0;
      for (let i = 0; i < 1200; i++) {
        w.advance(PHYS.dt);
        const B = w.read(h, new Float64Array(16)), s = Math.sign(B[3]);
        if (side && s !== side) least = Math.min(least, tilt(w, h));
        side = s || side;
      }
      const last = tilt(w, h);
      w.dispose();
      return { least, last };
    };
    // (centres of mass 0.05 m under the pin and 0.05 m over it)
    const low = run(-0.65), high = run(-0.55);
    console.log(`tipped 0.15 rad and let go 20 s: centre of mass under the pin, through upright within ${low.least.toFixed(3)} rad, ${low.last.toFixed(3)} rad at the end; over it, ${high.last.toFixed(2)} rad`);
    expect(low.least).toBeLessThan(0.02);
    expect(low.last).toBeLessThan(0.01);
    expect(high.last).toBeGreaterThan(1);
  });
});

/** The rocking stones of the 256 m cells within `r` cells of (x, z), nearest first. */
const stonesNear = (x: number, z: number, r: number) => {
  const out: { cx: number; cz: number; s: LoganSite }[] = [];
  const x0 = Math.floor(x / LOGAN.cell), z0 = Math.floor(z / LOGAN.cell);
  for (let cx = x0 - r; cx <= x0 + r; cx++) for (let cz = z0 - r; cz <= z0 + r; cz++) { const s = loganAt(cx, cz, SEED); if (s) out.push({ cx, cz, s }); }
  return out.sort((a, b) => Math.hypot(a.s.x - x, a.s.z - z) - Math.hypot(b.s.x - x, b.s.z - z));
};
const spawn = spawnCamp(SEED)!;
const SITES = stonesNear(spawn.x, spawn.z, 12);
/** The rocking stone of cell (cx, cz), in play. */
const stone = (cx: number, cz: number) => freeRocks().find((b) => b.tier === PROP_TIER && b.ix === cellName(LOGAN, cx) && b.iz === cz);
/** b's tilt (rad) from upright, and its own up's level lean (x, z). */
const lean = (b: RockBody): [number, number, number] => {
  const x = 2 * (b.qx * b.qy - b.qw * b.qz), y = 1 - 2 * (b.qx * b.qx + b.qz * b.qz), z = 2 * (b.qy * b.qz + b.qw * b.qx);
  return [Math.acos(Math.min(1, y)), x, z];
};

describe('rocking stones on hilltops', () => {
  test('drawn as stone on a rounded foot: its lowest the cap of its foot\'s ball, the ball inside it elsewhere', () => {
    const m = buildRockModels(), { first, count } = m.meshes[KIND * ROCK_LODS], dv = new DataView(m.vertices), F = LOGAN_FOOT;
    const P: [number, number, number][] = [];
    for (let v = 0; v < count; v++) {
      const o = (first + v) * ROCK_VERTEX_BYTES;
      P.push([dv.getFloat32(o, true), dv.getFloat32(o + 4, true), dv.getFloat32(o + 8, true)]);
      expect(dv.getUint8(o + 19)).toBe(255);
    }
    const capTop = F.y - F.r * Math.cos(F.cap);
    let onCap = 0;
    for (const [x, y, z] of P) if (y < capTop - 1e-4) { onCap++; expect(Math.abs(Math.hypot(x, y - F.y, z) - F.r)).toBeLessThan(1e-3); }
    let worst = -Infinity;
    for (let i = 0; i < 400; i++) {
      const u = 2 * ((i * 0.618034) % 1) - 1, a = i * 2.39996, dy = -0.25 + 1.25 * ((i * 0.381966) % 1), l = Math.sqrt(Math.max(0, 1 - dy * dy)), d = [l * Math.cos(a), dy, l * Math.sin(a)];
      void u;
      const hull = Math.max(...P.map((p) => p[0] * d[0] + p[1] * d[1] + p[2] * d[2])), ball = F.y * d[1] + F.r;
      worst = Math.max(worst, ball - hull);
    }
    console.log(`its finest mesh: ${onCap} vertices on the foot's cap; the ball reaches past the stone by ${worst.toFixed(3)} at worst (unit)`);
    expect(onCap).toBeGreaterThan(5);
    expect(worst).toBeLessThan(0.03);
  });

  test('about the spawn, a few hilltops have one: on the summit\'s height-field point, dry, standing over the land about it, clear of trees, too big to roll', () => {
    console.log(`${SITES.length} rocking stones in the 625 cells about the spawn camp, the nearest ${Math.hypot(SITES[0].s.x - spawn.x, SITES[0].s.z - spawn.z).toFixed(0)} m from it`);
    expect(SITES.length).toBeGreaterThanOrEqual(3);
    for (const { s } of SITES) {
      expect(Math.abs(s.x * 2 - Math.round(s.x * 2))).toBeLessThan(1e-9);
      expect(Math.abs(s.z * 2 - Math.round(s.z * 2))).toBeLessThan(1e-9);
      const top = E(s.x, s.z);
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) expect(E(s.x + dx * 0.5, s.z + dz * 0.5)).toBeLessThanOrEqual(top);
      for (let a = 0; a < 8; a++) expect(E(s.x + LOGAN.ring * Math.cos(a * Math.PI / 4), s.z + LOGAN.ring * Math.sin(a * Math.PI / 4))).toBeLessThan(top - LOGAN.rise);
      const [l, w] = surfaceAt(s.x, s.z, SEED, S);
      expect(l).toBeGreaterThan(w + LOGAN.dry);
      for (const t of trunksNear(s.x, s.z, SEED, [], false)) expect(Math.hypot(t.x - s.x, t.z - s.z)).toBeGreaterThan(LOGAN.clear);
      expect(looseBody(PROP_TIER, 0, 0, KIND, s.size, 0).reach).toBeGreaterThan(STONE.rollMax);
    }
  });

  test('west of x = 0 too, built by its name', () => {
    resetRocks();
    const west = stonesNear(-Math.abs(spawn.x) - 1500, spawn.z, 12).find((r) => r.cx < 0)!;
    expect(west).toBeDefined();
    new Props(SEED).near(west.s.x, west.s.z);
    expect(stone(west.cx, west.cz)).toBeDefined();
  }, 120000);
});

type Walked = { x: number; y: number; z: number; yaw: number; vx: number; vy: number; vz: number };
describe('a rocking stone in play', () => {
  /** A session about the stone nearest the spawn, the hero `off` m from it (or on it); run(n) steps it n frames. */
  // (jitter: frames as long as the game's, 0.5 to 3 engine steps, some taking none; a fixed step hid a wake decided in a
  // frame that took none)
  const at = async (off: number, onTop = false, jitter = false) => {
    resetRocks();
    const { cx, cz, s } = SITES[0], h = { x: s.x + off, y: E(s.x + off, s.z), z: s.z, yaw: 0, vx: 0, vy: 0, vz: 0 };
    const ses = new PhysicsSession(J, SEED, async (x0, z0, n, ss, oy) => sampleWindow(E, x0, z0, n, ss, oy), h.x, h.y, h.z);
    let on = false, f = 0;
    const run = async (n: number, each?: () => void, others?: Walked[]) => {
      for (let i = 0; i < n; i++) {
        const dt = jitter ? DT * (0.5 + 2.5 * ((f++ * 0.6180339887) % 1)) : DT;
        if (on) { const top = collideRocks(h, h.y, SEED, 0.35, 0.5, 1.7, HERO.walkSlope); if (top > -Infinity) h.y = top + PLAYER.groundBias; }
        each?.();
        ses.frame(dt, h.x, h.y, h.z, h, others as never);
        for (const r of freeRocks()) if ((r.state === 'flying' || r.state === 'rolling') && ses.stepRock(r, dt) === 'water') dropRock(r);
        await Promise.resolve();
      }
    };
    await run(60);
    const b = stone(cx, cz)!;
    // (on top beyond `off`, then walking in to it: a weight stood still on a stone asleep does not wake it)
    if (onTop) { h.x = b.x + off + 0.3; h.z = b.z; h.y = b.y + b.height; on = true; await run(30, () => { h.x -= 0.01; }); }
    return { ses, run, b, h, x: b.x, y: b.y, z: b.z };
  };

  test('at rest it stays upright on its summit, and sleeps', async () => {
    const { ses, run, b, x, z } = await at(6);
    await run(360);
    const [t] = lean(b), asleep = !ses.world.isActive(ses['rocks'].handle(b)!);
    console.log(`at rest 6 s: ${(t * 180 / Math.PI).toFixed(2)}° from upright, ${Math.hypot(b.x - x, b.z - z).toFixed(3)} m from where it was put, ${asleep ? 'asleep' : 'awake'}; ${(ses.world.mass(ses['rocks'].handle(b)!) / 1000).toFixed(1)} t`);
    expect(t).toBeLessThan(0.5 * Math.PI / 180);
    expect(Math.hypot(b.x - x, b.z - z)).toBeLessThan(0.02);
    expect(asleep).toBe(true);
    ses.dispose();
  }, 60000);

  test('pushed as the hero pushes (9 kN for 1 s), it rocks through upright and settles back, then sleeps', async () => {
    const { ses, run, b } = await at(6);
    const h = ses['rocks'].handle(b)!;
    let most = 0, crossed = false, side = 0, i = 0;
    // (at a walker's chest, 1.2 m over the summit)
    await run(60, () => { ses.world.addForceAt(h, 9000, 0, 0, b.x, SITES[0].s.land + 1.2, b.z, true); });
    await run(2400, () => {
      const [t, lx] = lean(b);
      most = Math.max(most, t);
      const sd = Math.sign(lx);
      if (side && sd && sd !== side) crossed = true;
      side = sd || side;
      i++;
    });
    const [t] = lean(b), asleep = !ses.world.isActive(h);
    console.log(`pushed 9 kN 1 s: rocked to ${(most * 180 / Math.PI).toFixed(1)}°${crossed ? ', through upright' : ''}; after 40 s ${(t * 180 / Math.PI).toFixed(2)}°, ${asleep ? 'asleep' : 'awake'}`);
    expect(most).toBeGreaterThan(2 * Math.PI / 180);
    expect(crossed).toBe(true);
    expect(t).toBeLessThan(0.5 * Math.PI / 180);
    expect(asleep).toBe(true);
    ses.dispose();
  }, 120000);

  test('the hero standing on it off its middle tips it toward them (frames as long as the game\'s)', async () => {
    const { ses, run, b, h } = await at(0.8, true, true);
    await run(180);
    const [t, lx] = lean(b);
    console.log(`the hero standing 0.8 m from its middle: tipped ${(t * 180 / Math.PI).toFixed(2)}° toward them (lean ${lx.toFixed(3)}), the hero ${(h.y - b.y).toFixed(2)} m over its origin`);
    expect(lx).toBeGreaterThan(Math.sin(0.8 * Math.PI / 180));
    ses.dispose();
  }, 60000);

  test('another player standing on it off its middle (a walker this game never walked: their game places them) tips it toward them as the hero does; nothing of it is sent', async () => {
    const { ses, run, b } = await at(6, false, true);
    // (walking in to it from 0.3 m beyond, as the hero does: where their game has them, on its top under them; their body
    // made as the game makes another player's (net/remoteHeroes.ts: createHeroState, which stands it on the ground once))
    const r: Walked = createHeroState(b.x + 0.8 + 0.3, b.z, 0, SEED), top = new Float64Array(1);
    const place = () => { if (ses.world.bodyDown(r.x, b.y + b.height + 1, r.z, b.height + 3, top) >= 0) r.y = top[0] + PLAYER.groundBias; };
    const name = (d: readonly number[]) => d[1] === b.tier && d[2] === b.ix && d[3] === b.iz;
    const sentOf: number[][] = [];
    let t0 = 0;
    await run(30, () => { r.x -= 0.01; place(); sentOf.push(...ses.outgoing(t0 += 100).filter(name)); }, [r]);
    await run(180, () => { place(); sentOf.push(...ses.outgoing(t0 += 100).filter(name)); }, [r]);
    const [t, lx] = lean(b);
    console.log(`another player standing 0.8 m from its middle: tipped ${(t * 180 / Math.PI).toFixed(2)}° toward them (lean ${lx.toFixed(3)}), ${(r.y - b.y).toFixed(2)} m over its origin`);
    expect(lx).toBeGreaterThan(Math.sin(0.8 * Math.PI / 180));
    expect(sentOf).toEqual([]);
    // (gone off it, it rocks back upright)
    await run(600);
    expect(lean(b)[0]).toBeLessThan(0.5 * Math.PI / 180);
    ses.dispose();
  }, 60000);

  test('struck by a trebuchet\'s stone (170 kg at 22 m/s), it rocks and settles back, and sleeps', async () => {
    const { ses, run, b } = await at(6);
    const w = ses.world, r = Math.cbrt((170 / 2600) * 3 / (4 * Math.PI));
    const shot = w.addCompound([{ ball: r, at: [0, 0, 0], density: 2600 }], b.x - 4, b.y + 0.5, b.z);
    w.setVelocity(shot, 22, 0, 0);
    let most = 0;
    await run(1800, () => { most = Math.max(most, lean(b)[0]); });
    const [t] = lean(b);
    console.log(`struck: rocked to ${(most * 180 / Math.PI).toFixed(1)}°; after 30 s ${(t * 180 / Math.PI).toFixed(2)}°, ${Math.hypot(b.x - SITES[0].s.x, b.z - SITES[0].s.z).toFixed(2)} m from its summit`);
    expect(most).toBeGreaterThan(1 * Math.PI / 180);
    expect(t).toBeLessThan(0.5 * Math.PI / 180);
    expect(ses.world.isActive(ses['rocks'].handle(b)!)).toBe(false);
    ses.dispose();
  }, 120000);
});
