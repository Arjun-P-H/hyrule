/**
 * Log traps (docs/PHYSICS.md, "Log traps"): a log hung by two ropes under a ruin's lintel (not the gate's), held back
 * over the platform by a catch rope staked on it, let go when anyone or anything comes into the gap under it (an
 * engine sensor there) or the catch rope is cut; it swings out through the gap, striking what stands in it.
 */
import { beforeAll, describe, expect, test } from 'bun:test';
import { elevation } from '../src/lib/terrainMath';
import { DEFAULT_SEED as SEED, PLAYER, RUINS } from '../src/lib/constants';
import { PROP_TIER } from '../src/lib/rocks/tiers';
import { addFree, freeRocks, looseBody, movedRock, resetRocks, ROCK_MSG, type RockBody } from '../src/lib/rocks/field';
import { ruinSitesNear, siteInCell, toBoxLocal } from '../src/lib/ruins';
import { PHYS, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';
import { gateGap, trapOf, TRAP, type TrapSite } from '../src/lib/physics/props';

const DT = PHYS.dt, E = (x: number, z: number) => elevation(x, z, SEED, 0), G = PLAYER.gravity;
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

const SITES = ruinSitesNear(0, 0, 30000, SEED, 300);

describe('a log trap’s place', () => {
  test('about half the ruins have one, under a lintel that is not the gate’s, the log hanging TRAP.rest m over the platform', () => {
    let n = 0;
    for (const s of SITES) {
      const t = trapOf(s);
      if (!t) continue;
      n++;
      // (under a lintel: the gap's middle on its line, within its span; not over the gate's pillars)
      const lintel = s.boxes.find((b) => { const [u, v] = toBoxLocal(b, t.x, t.z); return b.hy === 0.45 && b.hz === 0.7 && Math.abs(v) < 0.01 && Math.abs(u) < 0.01; });
      expect(lintel).toBeDefined();
      expect(t.under).toBeCloseTo(lintel!.y - lintel!.hy, 6);
      expect(t.wide).toBeCloseTo(2 * (lintel!.hx - 0.7) - 1.2, 6);
      const g = gateGap(s);
      if (g) {
        const yaw = s.boxes[0].yaw, cs = Math.cos(yaw), sn = Math.sin(yaw), dx = t.x - s.x, dz = t.z - s.z;
        expect(Math.abs(cs * dx - sn * dz - (g.ua + g.ub) / 2) + Math.abs(sn * dx + cs * dz - g.v)).toBeGreaterThan(0.5);
      }
      expect(t.len).toBeCloseTo(t.under - t.top - TRAP.rest - TRAP.thick / 2, 6);
      expect(t.long).toBeCloseTo(t.wide - 2 * TRAP.clear, 6);
      expect(t.tilt).toBeGreaterThanOrEqual(TRAP.tilt[0] * Math.PI / 180 - 1e-9);
      expect(t.tilt).toBeLessThanOrEqual(TRAP.tilt[1] * Math.PI / 180 + 1e-9);
      // (held back into the ruin, its catch rope staked on the platform further in, on the gap's middle line)
      expect((s.x - t.x) * t.nx + (s.z - t.z) * t.nz).toBeGreaterThan(0);
      const [sx, sy, sz] = t.stake, inward = (sx - t.x) * t.nx + (sz - t.z) * t.nz;
      expect(inward).toBeGreaterThan(t.len * Math.sin(t.tilt));
      expect(Math.abs((sx - t.x) * t.nz - (sz - t.z) * t.nx)).toBeLessThan(1e-6);
      expect(sy).toBeCloseTo(t.top + TRAP.stake, 6);
    }
    console.log(`${n} of ${SITES.length} ruins have a log trap`);
    expect(n / SITES.length).toBeGreaterThan(0.4);
    expect(n / SITES.length).toBeLessThan(0.75);
  });

  test('is the same each time, from the seed alone', () => {
    for (const s of SITES.slice(0, 60)) {
      const a = trapOf(s), b = trapOf(siteInCell(Math.floor(s.x / RUINS.cell), Math.floor(s.z / RUINS.cell), SEED)!);
      expect(b).toEqual(a);
    }
  });
});

type Hero = { x: number; y: number; z: number; yaw: number };
const S0 = SITES.find((s) => trapOf(s))!, T: TrapSite = trapOf(S0)!;

describe('a log trap in play', () => {
  const logOf = () => freeRocks().find((b) => b.tier === PROP_TIER && b.ix >= TRAP.from && b.ix < TRAP.to)!;
  const lv = T.len * Math.sin(T.tilt);
  const raised = [T.x + T.nx * lv, T.under - T.len * Math.cos(T.tilt) - TRAP.thick / 2, T.z + T.nz * lv];
  const off = (b: RockBody) => Math.hypot(b.x - raised[0], b.y - raised[1], b.z - raised[2]);
  /** How far b is in from the gap's line (out of the ruin below 0). */
  const across = (b: { x: number; z: number }) => (b.x - T.x) * T.nx + (b.z - T.z) * T.nz;
  /** The hero `a` m in from the gap's middle and `u` m along its row, on the platform (or the land out of it). */
  const hero = (a: number, u = 0): Hero => {
    const x = T.x + T.nx * a + T.nz * u, z = T.z + T.nz * a - T.nx * u;
    return { x, y: (a > -1 ? T.top : E(x, z)) + PLAYER.groundBias, z, yaw: Math.atan2(T.nx, T.nz) };
  };
  const word = (b: RockBody, st: number, d5 = 0) => [ROCK_MSG.state, PROP_TIER, b.ix, b.iz, st, d5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  async function at(): Promise<{ ses: PhysicsSession; run: (n: number, h?: Hero, each?: () => void) => Promise<void>; log: RockBody }> {
    resetRocks();
    const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), T.x, T.top, T.z);
    const run = async (n: number, h?: Hero, each?: () => void) => {
      for (let i = 0; i < n; i++) {
        ses.frame(DT, T.x, T.top, T.z, h);
        for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') ses.stepRock(r, DT);
        each?.();
        await Promise.resolve();
      }
    };
    await run(120);
    return { ses, run, log: logOf() };
  }

  test('hangs held back over the platform, still, its ropes taut', async () => {
    const { ses, run, log } = await at();
    expect(log).toBeDefined();
    await run(240);
    const v = Math.hypot(log.vx, log.vy, log.vz);
    console.log(`site (${T.x.toFixed(1)}, ${T.z.toFixed(1)}): a ${T.long.toFixed(2)} m log on ${T.len.toFixed(2)} m ropes, held back ${(T.tilt * 180 / Math.PI).toFixed(0)} deg; ${off(log).toFixed(3)} m off its place, ${v.toFixed(3)} m/s`);
    expect(off(log)).toBeLessThan(0.15);
    expect(v).toBeLessThan(0.05);
    expect(across(log)).toBeGreaterThan(2);
    ses.dispose();
  });

  test('the hero walking into the gap lets it go: it swings out through the gap near as fast as its fall gives', async () => {
    const { ses, run, log } = await at();
    await run(60, hero(-1.5));
    expect(off(log)).toBeLessThan(0.15);
    let a = -1.5;
    for (let i = 0; i < 30 && off(log) < 0.3; i++) { a += 0.05; await run(1, hero(a)); }
    // (the hero steps well aside, out of the ruin, and the log swings on its own)
    let most = 0, out = Infinity;
    await run(120, hero(-12, 8), () => { most = Math.max(most, Math.hypot(log.vx, log.vy, log.vz)); out = Math.min(out, across(log)); });
    const fall = Math.sqrt(2 * G * T.len * (1 - Math.cos(T.tilt)));
    console.log(`let go at ${a.toFixed(2)} m in: at most ${most.toFixed(2)} m/s (a free fall gives ${fall.toFixed(2)}), out to ${out.toFixed(2)} m past the gap`);
    expect(a).toBeLessThan(0.3);
    expect(most).toBeGreaterThan(0.85 * fall);
    expect(out).toBeLessThan(-1);
    const said = ses.outgoing(0).filter((d) => d[4] === 9);
    expect(said).toEqual([word(log, 9)]);
    ses.dispose();
  });

  test('let go, it swings ever less and comes to rest within a minute, hanging in the gap', async () => {
    const { ses, run, log } = await at();
    ses.receive(word(log, 9));
    const amp: number[] = [];
    let lo = 0, hi = 0, rest = -1;
    for (let s = 0; s < 60 && rest < 0; s++) {
      lo = Infinity; hi = -Infinity;
      await run(60, undefined, () => { lo = Math.min(lo, across(log)); hi = Math.max(hi, across(log)); });
      amp.push(hi - lo);
      if (log.state === 'loose') rest = s + 1;
    }
    console.log(`let go: it swings ${amp.filter((_, i) => i % 5 === 0).map((a) => a.toFixed(2)).join(', ')} m (each 5 s); at rest after ${rest} s, ${across(log).toFixed(2)} m across the gap, ${(log.y - T.top).toFixed(2)} m over the platform`);
    expect(rest).toBeGreaterThan(0);
    expect(Math.abs(across(log))).toBeLessThan(0.3);
    expect(log.y - T.top).toBeGreaterThan(TRAP.rest - 0.1);
    ses.dispose();
  });

  test('strikes a hero standing in the gap', async () => {
    const { ses, run, log } = await at();
    const h = hero(0);
    let blow = 0;
    await run(90, h, () => { for (const k of ses.blows) if (k.on === h && k.b === log) blow = Math.max(blow, k.speed); });
    console.log(`the log struck the hero at ${blow.toFixed(2)} m/s`);
    expect(blow).toBeGreaterThan(5);
    ses.dispose();
  });

  test('a horse walking into the gap lets it go', async () => {
    const { ses, log } = await at();
    // (the same horse each frame, as the game passes its horses)
    const horse = { x: 0, y: 0, z: 0, yaw: Math.atan2(T.nx, T.nz) };
    for (let i = 0; i < 90; i++) {
      const a = Math.min(0, -1.5 + 0.05 * i);
      horse.x = T.x + T.nx * a; horse.z = T.z + T.nz * a; horse.y = a > -1 ? T.top : E(horse.x, horse.z);
      ses.frame(DT, T.x, T.top, T.z, undefined, undefined, [horse]);
      for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') ses.stepRock(r, DT);
      await Promise.resolve();
    }
    console.log(`after the horse: the log ${off(log).toFixed(2)} m from where it was held`);
    expect(off(log)).toBeGreaterThan(1);
    ses.dispose();
  });

  test('a crate thrown through the gap lets it go', async () => {
    const { ses, run, log } = await at();
    const c = looseBody(PROP_TIER, 7, 9001, 8, 0.8, 1);
    c.x = T.x - T.nx * 2.5; c.z = T.z - T.nz * 2.5; c.y = T.top + 0.7; c.state = 'flying';
    c.vx = T.nx * 6; c.vy = 1; c.vz = T.nz * 6;
    movedRock(c);
    addFree(c, SEED);
    await run(90);
    console.log(`after the crate: the log ${off(log).toFixed(2)} m from where it was held`);
    expect(off(log)).toBeGreaterThan(1);
    ses.dispose();
  });

  test('cutting its catch rope lets it go, and the others are told', async () => {
    const { ses, run, log } = await at();
    const h = TRAP.thick / 2, p = [raised[0] + T.nx * h, raised[1], raised[2] + T.nz * h], m = [(p[0] + T.stake[0]) / 2, (p[1] + T.stake[1]) / 2, (p[2] + T.stake[2]) / 2];
    expect(ses.cut(m[0] - T.nz * 0.6, m[1], m[2] + T.nx * 0.6, m[0] + T.nz * 0.6, m[1], m[2] - T.nx * 0.6)).toBe(true);
    await run(45);
    expect(off(log)).toBeGreaterThan(1);
    expect(ses.outgoing(0).filter((d) => d[4] === 9)).toEqual([word(log, 9)]);
    ses.dispose();
  });

  test('cutting a rope it hangs from drops that end', async () => {
    const { ses, run, log } = await at();
    const e = T.long / 2 - TRAP.inset, ux = T.nz, uz = -T.nx;
    const top = [T.x + ux * e, T.under, T.z + uz * e], end = [raised[0] + ux * e, raised[1] + TRAP.thick / 2, raised[2] + uz * e];
    const m = [(top[0] + end[0]) / 2, (top[1] + end[1]) / 2, (top[2] + end[2]) / 2];
    expect(ses.cut(m[0] - ux * 0.4, m[1], m[2] - uz * 0.4, m[0] + ux * 0.4, m[1], m[2] + uz * 0.4)).toBe(true);
    await run(120);
    // (its own x along the row: the cut end now hangs lower than the other)
    const tip = T.long * 2 * (log.qx * log.qy + log.qw * log.qz);
    const sign = Math.sign((1 - 2 * (log.qy * log.qy + log.qz * log.qz)) * ux + 2 * (log.qx * log.qz - log.qw * log.qy) * uz);
    console.log(`one rope cut: the log's ends ${(tip * sign).toFixed(2)} m apart in height`);
    expect(tip * sign).toBeLessThan(-0.5);
    ses.dispose();
  });

  test('another player’s word lets it go here; a malformed one is dropped', async () => {
    const { ses, run, log } = await at();
    ses.receive(word(log, 9, 1));
    ses.receive([...word(log, 9)].fill(0.5, 17));
    ses.receive([ROCK_MSG.state, PROP_TIER, 7, 9001, 9, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    await run(45);
    expect(off(log)).toBeLessThan(0.15);
    ses.receive(word(log, 9));
    await run(45);
    expect(off(log)).toBeGreaterThan(1);
    // (let go by the word, it is not said again)
    expect(ses.outgoing(0).filter((d) => d[4] === 9)).toEqual([]);
    ses.dispose();
  });
});
