/**
 * What collideRocks() writes down about the body it was called with (rockMeet), and a moving crate's shape.
 */
import { beforeEach, expect, test } from 'bun:test';
import { DEFAULT_SEED as SEED, HERO } from '../src/lib/constants';
import { spawnCamp } from '../src/lib/combat/foes';
import { addFree, collideRocks, looseBody, resetRocks, rockFloorSlope, rockMeet, type RockBody } from '../src/lib/rocks/field';
import { PROP_TIER, ROCK_PROP_KIND } from '../src/lib/rocks/tiers';
import { elevation } from '../src/lib/terrainMath';

const E = (x: number, z: number) => elevation(x, z, SEED, 0);
const camp = spawnCamp(SEED)!;
/** The flattest spot within 10 m of the camp. */
const [CX, CZ] = (() => {
  let best = Infinity, bx = camp.x, bz = camp.z;
  for (let i = -10; i <= 10; i++) for (let j = -10; j <= 10; j++) {
    const px = camp.x + i, pz = camp.z + j, sl = Math.hypot(E(px + 0.25, pz) - E(px - 0.25, pz), E(px, pz + 0.25) - E(px, pz - 0.25)) / 0.5;
    if (sl < best) { best = sl; bx = px; bz = pz; }
  }
  return [bx, bz];
})();
const body = (tier: number, kind: number): RockBody => {
  const b = looseBody(tier, 9000, 9000 * 8, kind, 0.8, 0.5);
  b.x = CX; b.z = CZ; b.y = E(CX, CZ) + 0.4;
  addFree(b, SEED);
  return b;
};
const crate = () => body(PROP_TIER, ROCK_PROP_KIND);
const meet = (s: { x: number; z: number; vx: number; vz: number }, feet: number) => collideRocks(s, feet, SEED, 0.35, 0.5, 1.7, HERO.walkSlope);
const walker = () => ({ x: CX - 0.6, z: CZ, vx: 3, vz: 0 });
beforeEach(() => resetRocks());

test('walking into a crate: the record names it, the way out, and the speed lost', () => {
  const b = crate(), s = walker();
  meet(s, E(s.x, s.z));
  const m = rockMeet(s)!;
  expect(m.wall).toBe(b);
  expect(m.nx).toBeLessThan(-0.9);
  expect(m.into).toBeCloseTo(3, 2);
  expect(s.vx).toBeLessThanOrEqual(0.01);
  expect(m.floor).toBeNull();
});

test('touching without moving into it: into is 0', () => {
  const b = crate(), s = walker();
  s.vx = 0;
  meet(s, E(s.x, s.z));
  expect(rockMeet(s)!.wall).toBe(b);
  expect(rockMeet(s)!.into).toBe(0);
});

test('nothing near: wall and floor are null', () => {
  crate();
  const s = walker();
  meet(s, E(s.x, s.z));
  s.x = CX - 5;
  meet(s, E(s.x, s.z));
  expect(rockMeet(s)!.wall).toBeNull();
  expect(rockMeet(s)!.floor).toBeNull();
});

test('standing on a crate: the record names the floor and its top', () => {
  const b = crate(), s = { x: CX, z: CZ, vx: 0, vz: 0 };
  meet(s, b.y + 0.4);
  const m = rockMeet(s)!;
  expect(m.floor).toBe(b);
  expect(Math.abs(m.top - (b.y + 0.4))).toBeLessThan(0.05);
  expect(m.wall).toBeNull();
});

test('standing near a level top\'s edge, the floor is level there: no slope across the edge (it would slide them off)', () => {
  const b = crate(), s = { x: CX + 0.25, z: CZ - 0.2, vx: 0, vz: 0 };
  meet(s, b.y + 0.4);
  expect(rockMeet(s)!.floor).toBe(b);
  console.log(`0.25 m from its middle (its edge ${(0.4 - 0.25).toFixed(2)} m on): the floor's slope ${rockFloorSlope.gx.toFixed(3)}, ${rockFloorSlope.gz.toFixed(3)}`);
  expect(Math.hypot(rockFloorSlope.gx, rockFloorSlope.gz)).toBeLessThan(0.2);
});

test('a crate on the move keeps its faces and its top', () => {
  const b = crate();
  b.state = 'rolling';
  const s = walker();
  meet(s, E(s.x, s.z));
  expect(rockMeet(s)!.wall).toBe(b);
  expect(s.x).toBeLessThanOrEqual(CX - 0.4 - 0.35 + 0.06);
  const t = { x: CX, z: CZ, vx: 0, vz: 0 };
  expect(Math.abs(meet(t, b.y + 0.4) - (b.y + 0.4))).toBeLessThan(0.05);
});

test('a stone on the move is still a ball', () => {
  const b = body(1, 0);
  b.state = 'rolling';
  const s = { x: CX, z: CZ, vx: 0, vz: 0 };
  expect(meet(s, b.y + b.roll)).toBe(-Infinity);
  expect(rockMeet(s)!.floor).toBeNull();
});

test('two bodies keep two records', () => {
  const b = crate(), s1 = walker(), s2 = { x: CX - 5, z: CZ, vx: 0, vz: 0 };
  meet(s1, E(s1.x, s1.z));
  meet(s2, E(s2.x, s2.z));
  expect(rockMeet(s1)!.wall).toBe(b);
});
