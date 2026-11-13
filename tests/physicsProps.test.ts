import { beforeEach, expect, test } from 'bun:test';
import { DEFAULT_SEED as SEED, FOE } from '../src/lib/constants';
import { spawnCamp } from '../src/lib/combat/foes';
import { dropRock, freeRocks, resetRocks } from '../src/lib/rocks/field';
import { PROP_TIER } from '../src/lib/rocks/tiers';
import { elevation } from '../src/lib/terrainMath';
import { worldOf, worldSeed } from '../src/lib/world';
import { PROPS, Props } from '../src/lib/physics/props';

const camp = spawnCamp(SEED)!;
const props = () => freeRocks().filter((b) => b.tier === PROP_TIER);
beforeEach(() => resetRocks());

test('the spawn has a camp (the tests below stand on it)', () => { expect(camp).not.toBeNull(); });

test('a camp in range has its crates, barrel and big crate in a row 8.5 m from the fire, on the land', () => {
  const p = new Props(SEED);
  p.near(camp.x, camp.z);
  const got = props();
  expect(got.length).toBeGreaterThanOrEqual(1);
  expect(got.length).toBeLessThanOrEqual(4);
  for (const b of got) {
    expect(Math.hypot(b.x - camp.x, b.z - camp.z)).toBeCloseTo(PROPS.ring, 1);
    expect(b.y - elevation(b.x, b.z, SEED, 0)).toBeCloseTo(0.5 * b.size, 1);
    expect(b.state).toBe('loose');
    expect([8, 9]).toContain(b.kind);
  }
  p.near(camp.x, camp.z);
  expect(props().length).toBe(got.length);
});

test('two games make the same objects', () => {
  const a = new Props(SEED); a.near(camp.x, camp.z);
  const mine = props().map((b) => [b.ix, b.iz, b.kind, b.size, b.x, b.y, b.z, b.qy, b.qw, b.rnd]);
  resetRocks();
  const b = new Props(SEED); b.near(camp.x + 20, camp.z - 15);
  expect(props().map((r) => [r.ix, r.iz, r.kind, r.size, r.x, r.y, r.z, r.qy, r.qw, r.rnd])).toEqual(mine);
});

test('nothing beyond 96 m of the hero; a crate carried off is where it was left after a walk of 130 m and back', () => {
  const p = new Props(SEED);
  p.near(camp.x + PROPS.in + PROPS.ring + 5, camp.z);
  expect(props().length).toBe(0);
  p.near(camp.x, camp.z);
  const b = props()[0], n = props().length;
  b.x += 6; b.z += 2;
  p.near(b.x + 130, b.z);
  expect(freeRocks()).not.toContain(b);
  p.near(b.x, b.z);
  expect(freeRocks()).toContain(b);
  expect(props().length).toBe(n);
  expect(Math.hypot(b.x - camp.x, b.z - camp.z)).toBeGreaterThan(PROPS.ring - 7);
});

test('a moving object is not taken out, however far the hero is', () => {
  const p = new Props(SEED);
  p.near(camp.x, camp.z);
  const b = props()[0];
  b.state = 'flying';
  p.near(camp.x + 400, camp.z);
  expect(freeRocks()).toContain(b);
});

test('one the game dropped (sunk) stays gone, and is not brought back by name', () => {
  const p = new Props(SEED);
  p.near(camp.x, camp.z);
  const b = props()[0], n = props().length;
  b.state = 'rolling'; // (sunk while moving, as stepStones drops it)
  dropRock(b);
  p.near(camp.x, camp.z);
  b.state = 'loose'; // (a later write from outside cannot undo it)
  for (let i = 0; i < 20; i++) p.near(camp.x, camp.z);
  p.near(camp.x + 300, camp.z);
  p.near(camp.x, camp.z);
  expect(props().length).toBe(n - 1);
  expect(p.ofCell(b.ix, b.iz)).toBeNull();
  expect(freeRocks()).not.toContain(b);
});

test('sunk(b), as another player tells it: gone whatever its state', () => {
  const p = new Props(SEED);
  p.near(camp.x, camp.z);
  const b = props()[0], n = props().length;
  p.sunk(b);
  dropRock(b);
  for (let i = 0; i < 20; i++) p.near(camp.x, camp.z);
  expect(b.state).toBe('loose');
  expect(props().length).toBe(n - 1);
  expect(p.ofCell(b.ix, b.iz)).toBeNull();
});

test('the field of rocks cleared under them (a hero made with another seed): they are back in play, where they lay', () => {
  const p = new Props(SEED);
  p.near(camp.x, camp.z);
  const got = [...props()], at = got.map((b) => [b.x, b.z]);
  resetRocks();
  expect(props().length).toBe(0);
  p.near(camp.x, camp.z);
  expect(props()).toEqual(got);
  expect(props().map((b) => [b.x, b.z])).toEqual(at);
});

test('ofCell makes an object this game has not met, the same one near() would; a name with no camp is null', () => {
  const p = new Props(SEED);
  const cx = Math.floor(camp.x / FOE.campCell), cz = Math.floor(camp.z / FOE.campCell);
  const made = [4, 5, 6, 7].map((n) => p.ofCell(cx, cz * 8 + n)).filter((b) => b);
  expect(made.length).toBeGreaterThanOrEqual(1);
  const before = props().length;
  p.near(camp.x, camp.z);
  expect(props().length).toBe(before);
  expect(p.ofCell(cx + 100000, 3)).toBeNull();
});

test('no objects in the cloud world', () => {
  const clouds = worldSeed(SEED, 'clouds');
  expect(worldOf(clouds)).toBe('clouds');
  const p = new Props(clouds);
  p.near(camp.x, camp.z);
  expect(props().length).toBe(0);
});
