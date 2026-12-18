/**
 * Players shove each other (docs/PHYSICS.md, "Players shove each other"): another player's body is in the way of the hero's
 * walker (the engine's character meets their capsule, as it meets loose objects), and pressing into them tells their game
 * a shove (SAY 22), which moves them that way: each player's own game moves its own hero.
 */
import { beforeAll, expect, test } from 'bun:test';
import { elevation, slope } from '../src/lib/terrainMath';
import { DEFAULT_SEED as SEED, HERO, PLAYER } from '../src/lib/constants';
import { spawnCamp } from '../src/lib/combat/foes';
import { PROP_TIER } from '../src/lib/rocks/tiers';
import { ROCK_KINDS } from '../src/lib/rocks/models';
import { addFree, collideRocks, freeRocks, looseBody, resetRocks, type RockBody } from '../src/lib/rocks/field';
import { PHYS, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';

const DT = PHYS.dt, E = (x: number, z: number) => elevation(x, z, SEED, 0), BIAS = PLAYER.groundBias;
const CRATE = ROCK_KINDS.indexOf('crate');
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

type Hero = { x: number; y: number; z: number; vx: number; vy: number; vz: number; yaw: number; move?: string; riding?: boolean };
type Body = { x: number; y: number; z: number; yaw: number };
const camp = spawnCamp(SEED)!;
/** Level land near the spawn camp: the first spot 12 to 60 m out level within 8 % for 3 m round. */
const [LX, LZ] = (() => {
  for (let d = 12; d < 60; d++) for (let a = 0; a < 24; a++) {
    const x = camp.x + d * Math.cos(a * Math.PI / 12), z = camp.z + d * Math.sin(a * Math.PI / 12);
    let worst = slope(x, z, SEED);
    for (let k = 0; k < 8; k++) worst = Math.max(worst, slope(x + 3 * Math.cos(k * Math.PI / 4), z + 3 * Math.sin(k * Math.PI / 4), SEED));
    if (worst < 0.08) return [x, z];
  }
  throw new Error('no level land');
})();

async function session(): Promise<PhysicsSession> {
  resetRocks();
  return new PhysicsSession(J, SEED, async (x0, z0, k, s, oy) => sampleWindow(E, x0, z0, k, s, oy), LX, E(LX, LZ), LZ);
}
const hero = (x: number, z: number): Hero => ({ x, y: E(x, z) + BIAS, z, vx: 0, vy: 0, vz: 0, yaw: 0, move: 'ground' });
/** Another player standing at (x, z), as their own game places them. */
const other = (x: number, z: number): Body => ({ x, y: E(x, z) + BIAS, z, yaw: 0 });
let n = 0;
/** A crate 0.8 m a side let down onto (x, z). */
function crate(x: number, z: number): RockBody {
  const b = looseBody(PROP_TIER, -9002, 78001 + n++, CRATE, 1, 0.5, 0.8, 0.8, 0.8);
  b.x = x; b.y = E(x, z) + 0.42; b.z = z; b.state = 'flying'; b.still = 0;
  addFree(b, SEED);
  return b;
}
/** One frame: the hero walks at (vx, vz) (collideRocks, as its own movement calls it), then the session's frame, given
 *  the other players (who are walkers too) and the foes. */
function walk(ses: PhysicsSession, h: Hero, vx: number, vz: number, players: Body[] = [], foes: Body[] = []): void {
  h.vx = vx; h.vz = vz; h.x += vx * DT; h.z += vz * DT;
  if (vx || vz) h.yaw = Math.atan2(vx, vz);
  const floor = collideRocks(h, h.y, SEED, 0.35, 0.5, 1.7, HERO.walkSlope);
  h.y = Math.max(E(h.x, h.z), floor) + BIAS;
  ses.frame(DT, h.x, h.y, h.z, h, [...foes, ...players], [], players);
  for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') ses.stepRock(r, DT);
}
let now = 0;
/** The shoves this frame's outgoing tells (SAY 22). */
const shoves = (ses: PhysicsSession) => ses.outgoing(now += 1000 * DT).filter((d) => d[4] === 22).map((d) => [...d]);
/** A shove as another player's game tells it: for whoever stands at (tx, tz), pushed at (ux, uz) m/s, from (sx, sz). */
const shove = (tx: number, tz: number, ux: number, uz: number, sx: number, sz: number) => [30, 0, 0, 0, 22, tx, tz, ux, uz, sx, sz, 0, 0, 0, 0, 0, 0, 0];

test('walking at 4 m/s into another player the hero stops against them (their middles 0.7 m apart, no nearer) and goes round one met off its middle; a foe is passed as before (the combat world keeps foes apart)', async () => {
  for (const [who, off] of [['player', 0], ['player', 0.3], ['foe', 0]] as const) {
    const ses = await session();
    const P = other(LX, LZ + 1.5), h = hero(LX + off, LZ);
    const players = who === 'player' ? [P] : [], foes = who === 'foe' ? [P] : [];
    for (let i = 0; i < 3; i++) walk(ses, h, 0, 0, players, foes);
    let least = Infinity;
    for (let i = 0; i < 90; i++) { walk(ses, h, 0, 4, players, foes); least = Math.min(least, Math.hypot(h.x - P.x, h.z - P.z)); }
    console.log(`${who} ${off} m off its middle: the hero came ${least.toFixed(3)} m from them, ended ${(h.z - P.z).toFixed(3)} m along`);
    if (who === 'foe') expect(least).toBeLessThan(0.1);
    else {
      expect(least).toBeGreaterThan(0.66);
      if (off === 0) expect(h.z).toBeGreaterThan(P.z - 0.75); else expect(h.z).toBeGreaterThan(P.z + 0.5);
    }
    ses.dispose();
  }
}, 30000);

test('pressing into another player tells their game a shove twenty times a second: SAY 22 with where they stand, the push their way (the press, at most 3 m/s) and where the hero stands; none once the hero stands still or walks away', async () => {
  const ses = await session();
  const P = other(LX, LZ + 1.5), h = hero(LX, LZ);
  for (let i = 0; i < 3; i++) walk(ses, h, 0, 0, [P]);
  shoves(ses);
  const got: number[][] = [];
  for (let i = 0; i < 60; i++) { walk(ses, h, 0, 4, [P]); got.push(...shoves(ses)); }
  console.log(`pressing for a second: ${got.length} shoves told, the first ${got[0]?.map((v) => +v.toFixed(3)).join(' ')}`);
  expect(got.length).toBeGreaterThanOrEqual(12);
  expect(got.length).toBeLessThanOrEqual(20);
  for (const d of got) {
    expect(d.length).toBe(18);
    expect(d.slice(0, 5)).toEqual([30, 0, 0, 0, 22]);
    expect(Math.hypot(d[5] - P.x, d[6] - P.z)).toBeLessThan(0.01);
    expect(Math.abs(d[7])).toBeLessThan(0.05);
    expect(d[8]).toBeCloseTo(3, 2);
    expect(Math.hypot(d[9] - h.x, d[10] - h.z)).toBeLessThan(0.2);
    expect(d.slice(11)).toEqual([0, 0, 0, 0, 0, 0, 0]);
  }
  for (let i = 0; i < 10; i++) { walk(ses, h, 0, 0, [P]); shoves(ses); }
  let after = 0;
  for (let i = 0; i < 20; i++) { walk(ses, h, 0, 0, [P]); after += shoves(ses).length; }
  for (let i = 0; i < 20; i++) { walk(ses, h, 0, -4, [P]); after += shoves(ses).length; }
  expect(after).toBe(0);
  ses.dispose();
}, 30000);

test('a shove told for where the hero stands moves them its way at its speed while the words keep coming, easing to a stop 0.25 s after the last; through the engine’s character, so a crate in the way stops them', async () => {
  for (const blocked of [false, true]) {
    const ses = await session();
    const h = hero(LX, LZ), b = blocked ? crate(LX, LZ + 1.3) : null;
    for (let i = 0; i < 120; i++) walk(ses, h, 0, 0);
    const z0 = h.z;
    for (let i = 0; i < 30; i++) {
      if (i % 3 === 0) ses.receive(shove(h.x, h.z, 0, 2, h.x, h.z - 0.7));
      walk(ses, h, 0, 0);
    }
    const pushed = h.z - z0;
    for (let i = 0; i < 15; i++) walk(ses, h, 0, 0);
    const easing = h.z - z0 - pushed, z1 = h.z;
    for (let i = 0; i < 15; i++) walk(ses, h, 0, 0);
    console.log(`${blocked ? 'a crate ahead' : 'open ground'}: shoved ${pushed.toFixed(3)} m in 0.5 s, ${easing.toFixed(3)} m more easing, then ${(h.z - z1).toFixed(3)} m; ${(h.x - LX).toFixed(3)} m aside`);
    expect(Math.abs(h.x - LX)).toBeLessThan(0.05);
    expect(h.z - z1).toBeLessThan(0.002);
    if (!blocked) {
      expect(pushed).toBeGreaterThan(0.85);
      expect(pushed).toBeLessThan(1.05);
      expect(easing).toBeGreaterThan(0.1);
      expect(easing).toBeLessThan(0.3);
    } else expect(h.z).toBeLessThan(b!.z - 0.4 - 0.3);
    ses.dispose();
  }
}, 30000);

test('a shove is not taken when told for elsewhere, when another player (not the shover) stands nearer where it was told, while riding, or when it is malformed', async () => {
  const cases: [string, (h: Hero) => number[], boolean?][] = [
    ['elsewhere', (h) => shove(h.x + 3, h.z, 0, 2, h.x + 3, h.z - 0.7)],
    ['another nearer', (h) => shove(h.x + 1.2, h.z, 0, 2, h.x + 1.2, h.z - 0.7)],
    ['riding', (h) => shove(h.x, h.z, 0, 2, h.x, h.z - 0.7), true],
    ['too fast', (h) => shove(h.x, h.z, 0, 3.5, h.x, h.z - 0.7)],
    ['shover far off', (h) => shove(h.x, h.z, 0, 2, h.x, h.z - 2.5)],
    ['tail not 0', (h) => { const d = shove(h.x, h.z, 0, 2, h.x, h.z - 0.7); d[11] = 1; return d; }],
    ['a name given', (h) => { const d = shove(h.x, h.z, 0, 2, h.x, h.z - 0.7); d[2] = 5; return d; }],
  ];
  for (const [what, make, riding] of cases) {
    const ses = await session();
    // (the one told of stands 0.05 m from where it was told, the shover where it says, both clear of the hero)
    const h = hero(LX, LZ), players = what === 'another nearer' ? [other(LX + 1.2, LZ + 0.05), other(LX + 1.2, LZ - 0.7)] : [];
    for (let i = 0; i < 60; i++) walk(ses, h, 0, 0, players);
    if (riding) h.riding = true;
    const z0 = h.z;
    for (let i = 0; i < 30; i++) {
      if (i % 3 === 0) ses.receive(make(h));
      walk(ses, h, 0, 0, players);
    }
    expect([what, Math.abs(h.z - z0) < 0.002]).toEqual([what, true]);
    ses.dispose();
  }
}, 30000);
