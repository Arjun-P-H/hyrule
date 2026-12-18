import { describe, expect, test } from 'bun:test';
import { TravellerCast } from '../src/lib/hero/travellerCast';
import { MAX_TRAVELLER_SLOTS, poseAt, type Compiled } from '../src/lib/hero/travellers';

// The spawn these tests were written on: seed 1337's old demo spawn (the default spawn moved with the default seed).
const SPAWN = { x: 2648, z: -4031 };
const SEED = 1337;            // the seed of that spawn
const T = 0;                  // the real second the travellers are placed at
const DT = 1 / 60;

/** Steps a cast with the hero held at (hx, hz) for 400 frames: the cells round it compile in well under that. */
function settle(cast: TravellerCast, seed: number, hx: number, hz: number): void {
  for (let i = 0; i < 400; i++) cast.step(seed, T, DT, hx, hz);
}

/** Whether the cast holds a render slot for this traveller (its compiled loop, by identity). */
function held(cast: TravellerCast, c: Compiled): boolean {
  return (cast as unknown as { slots: { e: { c: Compiled | null } | null }[] }).slots.some((s) => s.e?.c === c);
}

const near = (c: Compiled, x: number, z: number) => {
  const p = poseAt(c, T);
  return Math.hypot(p.x - x, p.z - z);
};

describe('TravellerCast', () => {
  test('one output entry per render slot', () => {
    const cast = new TravellerCast();
    cast.step(SEED, T, DT, SPAWN.x, SPAWN.z);
    expect(cast.pack(SPAWN.x, 2, SPAWN.z).length).toBe(MAX_TRAVELLER_SLOTS);
  });

  test('the travellers within 200 m of the hero are drawn, and only those', () => {
    const cast = new TravellerCast();
    settle(cast, SEED, SPAWN.x, SPAWN.z);
    const inRange = cast.loops().filter((l) => near(l.c, SPAWN.x, SPAWN.z) < 200).length;
    const drawnCount = cast.pack(SPAWN.x, 2, SPAWN.z).filter((b) => b !== null).length;
    expect(inRange).toBeGreaterThan(0);
    expect(drawnCount).toBe(Math.min(inRange, MAX_TRAVELLER_SLOTS));
  });

  test('a traveller beyond 240 m holds no slot', () => {
    const cast = new TravellerCast();
    settle(cast, SEED, SPAWN.x, SPAWN.z);
    const far = cast.loops().find((l) => near(l.c, SPAWN.x, SPAWN.z) > 260);
    expect(far).toBeDefined();
    expect(held(cast, far!.c)).toBe(false);
  });

  test('a drawn traveller stays drawn until 240 m, then is let go', () => {
    const cast = new TravellerCast();
    settle(cast, SEED, SPAWN.x, SPAWN.z);
    const pick = cast.loops().find((l) => { const d = near(l.c, SPAWN.x, SPAWN.z); return d > 150 && d < 250; });
    expect(pick).toBeDefined();
    const p = poseAt(pick!.c, T);
    settle(cast, SEED, p.x + 190, p.z);                       // 190 m: drawn
    expect(held(cast, pick!.c)).toBe(true);
    for (let i = 0; i < 10; i++) cast.step(SEED, T, DT, p.x + 230, p.z);   // 230 m: still drawn
    expect(held(cast, pick!.c)).toBe(true);
    cast.step(SEED, T, DT, p.x + 250, p.z);                   // 250 m: let go
    expect(held(cast, pick!.c)).toBe(false);
  });

  test('two casts on one seed and clock hold the same travellers in the same cells', () => {
    const a = new TravellerCast(), b = new TravellerCast();
    settle(a, SEED, SPAWN.x, SPAWN.z);
    settle(b, SEED, SPAWN.x, SPAWN.z);
    const key = (l: { cx: number; cz: number }) => `${l.cx},${l.cz}`;
    const la = a.loops().sort((x, y) => key(x).localeCompare(key(y)));
    const lb = b.loops().sort((x, y) => key(x).localeCompare(key(y)));
    expect(la.map(key)).toEqual(lb.map(key));
    la.forEach((l, i) => expect(l.p).toEqual(lb[i].p));
  });

  test('nothing is drawn where the land around the hero is all water (seed 42 at spawn)', () => {
    const cast = new TravellerCast();
    settle(cast, 42, SPAWN.x, SPAWN.z);
    expect(cast.pack(SPAWN.x, 2, SPAWN.z).every((b) => b === null)).toBe(true);
  });
});
