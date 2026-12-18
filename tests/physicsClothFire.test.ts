/**
 * Banners on fire and balls heard (docs/PHYSICS.md, "What soft bodies touch"): a banner a fire reaches, a burning crate
 * touches or a Kindling stroke crosses catches there; the fire spreads over it, charring it, and burns it away; told to
 * the others and kept for a later joiner. A ball's landings and kicks are heard, as leather on what it met.
 */
import { beforeAll, describe, expect, test } from 'bun:test';
import { DEFAULT_SEED as SEED, PLAYER } from '../src/lib/constants';
import { spawnCamp } from '../src/lib/combat/foes';
import { elevation } from '../src/lib/terrainMath';
import { PROP_TIER } from '../src/lib/rocks/tiers';
import { ROCK_MSG, addFree, clothDrawn, freeRocks, looseBody, resetRocks, type RockBody } from '../src/lib/rocks/field';
import { ROCK_KINDS } from '../src/lib/rocks/models';
import { PHYS, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';
import { WIND } from '../src/lib/physics/forces';
import { standardOf } from '../src/lib/physics/props';
import { BANNER, bannerSites } from '../src/lib/physics/banners';
import { CLOTH } from '../src/lib/physics/ground';

const CRATE = ROCK_KINDS.indexOf('crate'), DT = PHYS.dt, E = (x: number, z: number) => elevation(x, z, SEED, 0);
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

const camp = spawnCamp(SEED)!, NX = BANNER.nx, NY = BANNER.ny, HALF = (NX - 1) * BANNER.s / 2;
const s = standardOf(camp, SEED)!;
const b = bannerSites(camp.x, camp.z, 10, SEED, []).find((q) => Math.hypot(q.x + q.ux * HALF - s.x, q.y - (s.y - 0.03), q.z + q.uz * HALF - s.z) < 0.01)!;
const mx = b.x + b.ux * HALF, mz = b.z + b.uz * HALF;
const wl = Math.hypot(WIND.x, WIND.z), sg = -b.uz * WIND.x / wl + b.ux * WIND.z / wl >= 0 ? 1 : -1, nx = -b.uz * sg, nz = b.ux * sg;
/** The banner as drawn this frame. */
const drawn = () => clothDrawn.find((d) => Math.hypot(d.pts[0] - b.x, d.pts[1] - b.y, d.pts[2] - b.z) < 0.01)!;
/** Point p of it (world m), as drawn. */
const at = (p: number) => { const q = drawn().pts; return [q[3 * p], q[3 * p + 1], q[3 * p + 2]]; };
const BOTTOM = (NY - 1) * NX + 2, TOP = 2;
/** The burn messages among a session's outgoing. */
const burns = (ses: PhysicsSession) => ses.outgoing(0).filter((d) => d[0] === ROCK_MSG.state && d[4] === 23);

async function camped() {
  resetRocks();
  const ses = new PhysicsSession(J, SEED, async (x0, z0, k, sp, oy) => sampleWindow(E, x0, z0, k, sp, oy), camp.x, E(camp.x, camp.z), camp.z);
  // (each frame as the game's: the session's frame, then each rock flying or rolling stepped by it)
  const run = async (n: number, each?: (i: number) => void) => {
    for (let i = 0; i < n; i++) {
      ses.frame(DT, camp.x, E(camp.x, camp.z), camp.z);
      for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') ses.stepRock(r, DT);
      await Promise.resolve();
      each?.(i);
    }
  };
  await run(240);
  return { ses, run };
}

describe('banners on fire', () => {
  test('a fire reaching it lights it there: it chars from there, burns away, and is gone', async () => {
    const { ses, run } = await camped();
    expect(drawn().char?.[BOTTOM] ?? 0).toBe(0);
    const [x, y, z] = at(BOTTOM);
    expect(ses.ignite(x, y, z, 0.1)).toBe(true);
    await run(30);
    const c = drawn().char!;
    console.log(`0.5 s after it caught at its foot: char ${c[BOTTOM].toFixed(2)} there, ${c[TOP].toFixed(2)} at its top; flames ${ses.clothFlames.length / 3}`);
    expect(c[BOTTOM]).toBeGreaterThan(0);
    expect(c[TOP]).toBe(0);
    expect(drawn().faces.length).toBe(3 * 2 * (NX - 1) * (NY - 1));
    expect(ses.clothFlames.length).toBeGreaterThan(0);
    await run(150);
    const mid = drawn().faces.length;
    expect(mid).toBeLessThan(3 * 2 * (NX - 1) * (NY - 1));
    await run(600);
    console.log(`burning: ${mid / 3} faces left after 3 s, ${drawn().faces.length / 3} after 13 s; flames ${ses.clothFlames.length / 3}`);
    expect(drawn().faces.length).toBe(0);
    expect(ses.clothFlames.length).toBe(0);
    ses.dispose();
  });

  test('a Kindling stroke through it lights it where it crossed; a plain one only tears it', async () => {
    for (const fire of [false, true]) {
      const { ses, run } = await camped();
      const hx = mx + 1.5 * nx, hz = mz + 1.5 * nz, hy = E(hx, hz) + PLAYER.groundBias;
      expect(ses.cut(hx - nx * 0.5, hy + 0.3, hz - nz * 0.5, hx - nx * 2.25, hy + 0.3, hz - nz * 2.25, fire)).toBe(true);
      await run(60);
      const c = drawn().char, lit = c ? Math.max(...c) : 0;
      console.log(`${fire ? 'a Kindling' : 'a plain'} blade through it: most char ${lit.toFixed(2)} after 1 s`);
      if (fire) expect(lit).toBeGreaterThan(0); else expect(lit).toBe(0);
      ses.dispose();
    }
  });

  test('a burning crate touching it lights it; one not burning does not', async () => {
    for (const hot of [false, true]) {
      const { ses, run } = await camped();
      // (a crate dropped against its lower rows, just off its face)
      const [x, y, z] = at(BOTTOM - NX);
      const k: RockBody = looseBody(PROP_TIER, -9002, 78101, CRATE, 1, 0.5, 0.8, 0.8, 0.8);
      k.x = x + 0.3 * nx; k.y = y; k.z = z + 0.3 * nz; k.state = 'flying'; k.still = 0;
      addFree(k, SEED);
      if (hot) (ses as unknown as { burning: Map<RockBody, number> }).burning.set(k, 0);
      await run(60);
      const c = drawn().char, lit = c ? Math.max(...c) : 0;
      console.log(`a ${hot ? 'burning' : 'cold'} crate against it: most char ${lit.toFixed(2)} after 1 s`);
      if (hot) expect(lit).toBeGreaterThan(0); else expect(lit).toBe(0);
      ses.dispose();
    }
  });

  test('told: lit here, the others light it at the same point; told long ago (a later joiner), it is burnt through', async () => {
    const one = await camped(), two = await camped();
    const [x, y, z] = at(BOTTOM);
    // (lit as the game lights it, before a frame; told after it)
    one.ses.ignite(x, y, z, 0.1);
    await one.run(1);
    const told = burns(one.ses);
    expect(told.length).toBe(1);
    const d = told[0];
    expect(d.slice(5, 8).map((v) => +v.toFixed(3))).toEqual([b.x, b.y, b.z].map((v) => +v.toFixed(3)));
    expect(d[8]).toBe(BOTTOM);
    two.ses.receive(d);
    await two.run(30);
    const c = drawn().char!;
    expect(c[BOTTOM]).toBeGreaterThan(0);
    expect(c[TOP]).toBe(0);
    // (not told again by the one that heard it)
    expect(burns(two.ses).length).toBe(0);
    two.ses.dispose();
    const three = await camped(), long = d.slice();
    long[16] = 1;
    three.ses.receive(long);
    await three.run(2);
    expect(drawn().faces.length).toBe(0);
    // (nonsense is not taken: no banner there, a point it has not, a tail)
    for (const bad of [[...d.slice(0, 5), b.x + 3, ...d.slice(6)], [...d.slice(0, 8), NX * NY, ...d.slice(9)], [...d.slice(0, 17), 1]]) {
      const four = await camped();
      four.ses.receive(bad);
      await four.run(30);
      expect(drawn().char ? Math.max(...drawn().char!) : 0).toBe(0);
      four.ses.dispose();
    }
    three.ses.dispose();
    one.ses.dispose();
  });
});

describe('balls heard', () => {
  /** The ball (its handle) of the camp, in play about it. */
  const ballOf = (ses: PhysicsSession) => (ses as unknown as { balls: { out: Map<string, { b: number }> } }).balls.out.values().next().value!.b;

  test('kicked and landing, a ball is heard as leather on what it met, and told to the others', async () => {
    const { ses, run } = await camped();
    const w = ses.world, bh = ballOf(ses);
    w.pushBall(bh, 0, 6, 0);
    const heard: number[][] = [], told: number[][] = [];
    await run(90, () => {
      for (const i of ses.impacts) if (i.m === CLOTH) heard.push([i.speed, i.n]);
      told.push(...ses.outgoing(0).filter((d) => d[4] === 14 && d[9] === CLOTH));
    });
    console.log(`a ball thrown up 6 m/s: heard ${heard.map((h) => `${h[0].toFixed(2)} m/s on ${h[1]}`).join(', ')}; told ${told.length}`);
    expect(heard.length).toBeGreaterThan(0);
    expect(heard[0][0]).toBeGreaterThan(4);
    expect(told.length).toBe(heard.length);
    ses.dispose();
  });

  test('a ball another player’s game moves is not heard here (theirs tells it)', async () => {
    const { ses, run } = await camped();
    const w = ses.world, bh = ballOf(ses), st = new Float64Array(6);
    w.ballState(bh, st);
    // (their word: it is at its place, going up 6 m/s, their player 1 m off it)
    ses.receive([ROCK_MSG.state, 0, Math.round(camp.x), Math.round(camp.z), 18, st[0], st[1], st[2], 0, 6, 0, 1, 0, 0, 0, 0, 0, 0]);
    const heard: number[] = [];
    await run(60, () => { for (const i of ses.impacts) if (i.m === CLOTH) heard.push(i.speed); });
    expect(heard).toEqual([]);
    ses.dispose();
  });
});
