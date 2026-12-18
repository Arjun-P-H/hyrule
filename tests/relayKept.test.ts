/**
 * What the multiplayer relay (server.mjs) keeps of the world for a player who joins it later (docs/PHYSICS.md, "Others
 * see it"): the lasting changes the games tell each other, as object messages (ROCK_MSG.state, 18 numbers).
 */
import { expect, test } from 'bun:test';
import { WorldKept, isAsk } from '../src/lib/net/relayKept.mjs';

/** An object message of kind st, its name (tier, ix, iz) and what follows (d[5] on). */
const msg = (st: number, ix = 0, iz = 0, ...rest: number[]) => { const d = [30, 0, ix, iz, st, ...rest]; while (d.length < 18) d.push(0); return d; };

test('keeps cuts, traps let go, lasting strokes and fellings as they came; a passing stroke, an impact, a rope or a rock\'s state not at all', () => {
  const k = new WorldKept();
  const kept = [msg(7, 900, 4, 2), msg(9, 901, 8), msg(10, 0, 0, 1, 2, 3, 4, 5, 6), msg(11, 3170, 3531, 19093, 21194)];
  for (const d of kept) expect(k.take(d)).toBe(true);
  for (const d of [msg(13, 0, 0, 1, 2, 3, 4, 5, 6), msg(14, 0, 0, 1, 2, 3, 4), msg(15, 1, 2), msg(0, 5, 6), msg(2, 5, 6), msg(4, 5, 6)]) expect(k.take(d)).toBe(false);
  // (and nothing that is not an object message: another length, another kind of message)
  expect(k.take([30, 0, 0, 0, 10])).toBe(false);
  expect(k.take([1, 0, 0, 0, 10, ...Array(13).fill(0)])).toBe(false);
  expect([...k.all()]).toEqual(kept);
  // (one told twice is kept once)
  k.take(msg(10, 0, 0, 1, 2, 3, 4, 5, 6));
  expect(k.size).toBe(4);
});

test('keeps a lever\'s thing and a wagon by name: only the latest of each, last in order', () => {
  const k = new WorldKept();
  k.take(msg(12, 5, 6, 1, 1));
  k.take(msg(12, 5, 6, 2, 1));
  k.take(msg(16, 7, 8, 1, 2, 3));
  k.take(msg(12, 5, 6, 1, 0));
  k.take(msg(16, 7, 8, 4, 5, 6));
  expect([...k.all()]).toEqual([msg(12, 5, 6, 2, 1), msg(12, 5, 6, 1, 0), msg(16, 7, 8, 4, 5, 6)]);
});

test('keeps a ride as it was left (21) by its name, tier too, and a seat (20) by its deck\'s player: only the latest of each, last in order', () => {
  const k = new WorldKept(), tier = (d: number[], t: number) => { d[1] = t; return d; };
  expect(k.take(tier(msg(21, 900, 2, 1, 2, 3, 0, 0, 0, 1), 7))).toBe(true);
  expect(k.take(msg(20, 524300, 1, 1, 4, 5, 6))).toBe(true);
  k.take(tier(msg(21, 900, 2, 7, 8, 9, 0, 0, 0, 1), 7));
  k.take(tier(msg(21, 900, 2, 1, 1, 1, 0, 0, 0, 1), 6));
  k.take(msg(20, 524300, 1, 0));
  k.take(msg(20, 524301, 1, 1, 7, 8, 9));
  expect([...k.all()]).toEqual([tier(msg(21, 900, 2, 7, 8, 9, 0, 0, 0, 1), 7), tier(msg(21, 900, 2, 1, 1, 1, 0, 0, 0, 1), 6), msg(20, 524300, 1, 0), msg(20, 524301, 1, 1, 7, 8, 9)]);
});

test('keeps a camp\'s ball by name (18), its latest only; a crate broken (19) as it came, marked as told long ago (d[16] 1)', () => {
  const k = new WorldKept();
  expect(k.take(msg(18, 7, 8, 1, 2, 3, 4, 5, 6, 0, 0, 0, 1))).toBe(true);
  k.take(msg(18, 7, 8, 9, 9, 9, 0, 0, 0, 0, 0, 0, 2));
  const broke = msg(19, 901, 4, 1, 2, 3, 0, 0, 0, 1, 4, 5, 6, 0.5);
  expect(k.take(broke)).toBe(true);
  // (told twice, kept once; what was told is not changed)
  k.take(broke);
  expect(broke[16]).toBe(0);
  const late = [...broke];
  late[16] = 1;
  expect([...k.all()]).toEqual([msg(18, 7, 8, 9, 9, 9, 0, 0, 0, 0, 0, 0, 2), late]);
});

test('keeps a banner set alight (23) by where it hangs, its first only, marked as told long ago (d[16] 1)', () => {
  const k = new WorldKept();
  const lit = msg(23, 0, 0, 19084.5, 37.2, 21223.1, 42), again = msg(23, 0, 0, 19084.5, 37.2, 21223.1, 3), other = msg(23, 0, 0, 19090, 37, 21220, 0);
  expect(k.take(lit)).toBe(true);
  // (it burns once: a later word of the same banner is kept as the first)
  k.take(again);
  k.take(other);
  expect(lit[16]).toBe(0);
  const late = (d: number[]) => { const l = [...d]; l[16] = 1; return l; };
  expect([...k.all()]).toEqual([late(lit), late(other)]);
});

test('keeps a slime burst (24, its health d[14] 0) by its name, d[2], d[3] and d[5]; a slime moving, whole or hurt, not at all', () => {
  const k = new WorldKept();
  // (cell (210, 233), its first slime: hopping whole, hurt, then burst; its second burst)
  const hop = msg(24, 210, 233, 0, 20160.4, 31.2, 22368.9, 1.5, 4.2, 0.3, 6.1, 0, 3), hurt = msg(24, 210, 233, 0, 20161, 31, 22369, 0, 0, 0, 6, 1, 1);
  const burst = msg(24, 210, 233, 0, 20161, 31.2, 22369.4, 0, 0, 0, 5.9, 1, 0), other = msg(24, 210, 233, 1, 20162, 31, 22370, 0, 0, 0, 7, 1, 0);
  expect(k.take(hop)).toBe(false);
  expect(k.take(hurt)).toBe(false);
  expect(k.take(burst)).toBe(true);
  expect(k.take(other)).toBe(true);
  expect([...k.all()]).toEqual([burst, other]);
});

test('keeps at most its bound, the oldest going first; cleared, keeps nothing', () => {
  const k = new WorldKept(3);
  for (let i = 0; i < 5; i++) k.take(msg(11, i, 0));
  expect([...k.all()].map((d) => d[2])).toEqual([2, 3, 4]);
  k.clear();
  expect(k.size).toBe(0);
  expect([...k.all()]).toEqual([]);
});

test('its bound leaves room in a joiner\'s inbox (src/lib/net/session.ts holds 512 combat messages a frame)', () => {
  const k = new WorldKept();
  for (let i = 0; i < 1000; i++) k.take(msg(11, i, 0));
  expect(k.size).toBeLessThanOrEqual(384);
});

test('knows a game asking for what lasts (an object message of kind 17, its seed in d[5]) from all else', () => {
  expect(isAsk(msg(17, 0, 0, 12345))).toBe(true);
  expect(isAsk(msg(16, 0, 0, 12345))).toBe(false);
  expect(isAsk([30, 0, 0, 0, 17])).toBe(false);
  expect(isAsk([31, 0, 0, 0, 17, ...Array(13).fill(0)])).toBe(false);
  // (and does not keep one)
  const k = new WorldKept();
  expect(k.take(msg(17, 0, 0, 12345))).toBe(false);
});
