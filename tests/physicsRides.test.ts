/**
 * Rides others see (docs/PHYSICS.md, "Rides others see"): a ride one player takes — a zipline's trolley, a rope swing,
 * a raft cast off, a sail raft sailed, a cable ferry pulled — moves in the other games with them. Each test runs the
 * riding game, keeping what it sends each 100 ms and where the ride's parts end; then another game at the same place (a
 * new session, the shared state cleared, as on another machine, its hero on the bank) is given those messages at the
 * same frames, and its parts end where the rider's did.
 */
import { beforeAll, describe, expect, test } from 'bun:test';
import { DEFAULT_SEED as SEED, HERO, PLAYER } from '../src/lib/constants';
import { spawnCamp } from '../src/lib/combat/foes';
import { elevation } from '../src/lib/terrainMath';
import { PROP_TIER } from '../src/lib/rocks/tiers';
import { ROCK_MSG, collideRocks, dropRock, freeRocks, resetRocks, type RockBody } from '../src/lib/rocks/field';
import { resetFelled } from '../src/lib/forest/felled';
import { PHYS, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { PhysicsSession, type HeroBody } from '../src/lib/physics/session';
import { WIND } from '../src/lib/physics/forces';
import { FERRY, Props, RAFT, SAIL, SWING, ZIP, cellName, ferryAt, raftAt, sailAt, swingAt } from '../src/lib/physics/props';
import { turned, type Cable } from '../src/lib/physics/joints';
import { WorldKept } from '../src/lib/net/relayKept.mjs';

const DT = PHYS.dt, E = (x: number, z: number) => elevation(x, z, SEED, 0);
const WL = Math.hypot(WIND.x, WIND.z), WX = WIND.x / WL, WZ = WIND.z / WL;
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

const spawn = spawnCamp(SEED)!;
/** The first site `at` gives in the 256 m cells within 12 cells of the spawn, nearest first. */
function nearest<T extends { x: number; z: number }>(at: (cx: number, cz: number, seed: number) => T | null): { cx: number; cz: number; s: T } {
  const out: { cx: number; cz: number; s: T }[] = [], x0 = Math.floor(spawn.x / 256), z0 = Math.floor(spawn.z / 256);
  for (let cx = x0 - 12; cx <= x0 + 12; cx++) for (let cz = z0 - 12; cz <= z0 + 12; cz++) { const s = at(cx, cz, SEED); if (s) out.push({ cx, cz, s }); }
  return out.sort((a, b) => Math.hypot(a.s.x - spawn.x, a.s.z - spawn.z) - Math.hypot(b.s.x - spawn.x, b.s.z - spawn.z))[0];
}
/** b's own z, level and of unit length (a sail's face), as a yaw. */
const face = (b: RockBody) => { const [x, , z] = turned(b, [0, 0, 1]); return Math.atan2(x - b.x, z - b.z); };
const named = (ix: number, iz: number) => freeRocks().find((b) => b.tier === PROP_TIER && b.ix === ix && b.iz === iz);

type Hero = Required<Omit<HeroBody, 'riding' | 'seated'>>;
/** A game at (x, z) with its hero h (standing on what lies under them once `on`); run(n, each) steps it n frames. */
async function game(x: number, z: number, h: Hero) {
  resetRocks();
  resetFelled();
  const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), x, h.y, z);
  const g = {
    ses, h, on: false,
    async run(n: number, each?: (i: number) => void) {
      for (let i = 0; i < n; i++) {
        each?.(i);
        if (g.on && !h.clinging) { const top = collideRocks(h, h.y, SEED, 0.35, 0.5, 1.7, HERO.walkSlope); if (top > -Infinity) h.y = top + PLAYER.groundBias; }
        ses.frame(DT, h.x, h.y, h.z, h);
        for (const r of freeRocks()) if ((r.state === 'flying' || r.state === 'rolling') && ses.stepRock(r, DT) === 'water') dropRock(r);
        await Promise.resolve();
      }
    },
  };
  return g;
}
const hero = (x: number, z: number, yaw = 0): Hero => ({ x, y: E(x, z) + PLAYER.groundBias, z, yaw, vx: 0, vy: 0, vz: 0, clinging: false, move: 'ground' });

/**
 * A ride and its echo: `setup` makes a game (the rider's, then the other's) and returns the ride's part names; `start`
 * (the rider's game only) gets them going; `act(i)` each frame of the `n` ridden (the rider's only). Returns how far each
 * part ended in the other game from where it ended in the rider's, and how far the rider's went.
 */
type Setup = (rider: boolean) => Promise<{ g: Awaited<ReturnType<typeof game>>; parts: [number, number][] }>;
type Start = (g: Awaited<ReturnType<typeof game>>, parts: RockBody[]) => void;
type Act = (g: Awaited<ReturnType<typeof game>>, i: number) => void;
/** The rider's game alone: what it sent each 100 ms (with the frame), where the parts were as each frame began, and as they ended. */
async function rideOut(setup: Setup, start: Start, n: number, act?: Act) {
  const A = await setup(true), pa = A.parts.map(([ix, iz]) => named(ix, iz)!);
  expect(pa.every(Boolean)).toBe(true);
  const from = pa.map((b) => [b.x, b.y, b.z]);
  let t = 1e6;
  A.g.ses.outgoing(t);
  start(A.g, pa);
  const sent: [number, number[]][] = [], seen: number[][][] = [];
  await A.g.run(n, (i) => {
    act?.(A.g, i);
    if (i % 6 === 5) for (const d of A.g.ses.outgoing(t += 100)) sent.push([i, [...d]]);
    seen.push(pa.map((b) => [b.x, b.y, b.z]));
  });
  const end = pa.map((b) => [b.x, b.y, b.z]), went = Math.max(...pa.map((b, k) => Math.hypot(b.x - from[k][0], b.y - from[k][1], b.z - from[k][2])));
  A.g.ses.dispose();
  return { sent, seen, end, went, t };
}
async function echo(setup: Setup, start: Start, n: number, act?: Act) {
  const { sent, seen, end, went, t } = await rideOut(setup, start, n, act);
  const B = await setup(false), pb = B.parts.map(([ix, iz]) => named(ix, iz)!);
  B.g.ses.outgoing(t);
  let k = 0, worst = 0;
  await B.g.run(n + 1, (i) => {
    while (k < sent.length && sent[k][0] < i) B.g.ses.receive(sent[k++][1]);
    // (from the first message on: how far each part is from the rider's at the same frame)
    if (i > 6 && i <= n) worst = Math.max(worst, ...pb.map((b, j) => Math.hypot(b.x - seen[i - 1][j][0], b.y - seen[i - 1][j][1], b.z - seen[i - 1][j][2])));
  });
  const off = pb.map((b, j) => Math.hypot(b.x - end[j][0], b.y - end[j][1], b.z - end[j][2]));
  // (the messages stopped, as when the rider goes: 3 s on)
  const last = pb.map((b) => [b.x, b.y, b.z]);
  await B.g.run(180);
  const after = Math.max(...pb.map((b, j) => Math.hypot(b.x - last[j][0], b.y - last[j][1], b.z - last[j][2])));
  const facing = pb.map((b) => face(b));
  B.g.ses.dispose();
  return { off, went, sent, worst, after, last, now: pb.map((b) => [b.x, b.y, b.z]), facing };
}

/** The first zipline of the seed east of x = 0 near z = 0 (as tests/physicsZip.test.ts finds it): its trolley's name and cable. */
function firstZip(): { name: [number, number]; c: Cable } {
  resetRocks();
  const cables: Array<{ b: RockBody; c: Cable }> = [];
  const props = new Props(SEED, undefined, undefined, undefined, (b, c) => cables.push({ b, c }));
  for (let r = 0; r < 24; r++) for (let cx = 0; cx <= r; cx++) for (const cz of [r - cx, -(r - cx)]) {
    const t = props.ofCell(cellName(ZIP, cx), cz * 4 + 2);
    if (t) return { name: [t.ix, t.iz], c: cables.find((k) => k.b === t)!.c };
  }
  throw new Error('no zipline within 24 cells');
}
/** The middle log's top, for a hero standing on it. */
const onTop = (b: RockBody) => b.y + RAFT.log[1] / 2 + PLAYER.groundBias;
const LOGS = [0, 1, 2, 3, 4];

describe('a ride another player takes moves in this game with them', () => {
  test("a zipline's trolley, ridden down its cable", async () => {
    const { name, c } = firstZip();
    const r = await echo(async (rider) => {
      const g = await game(c.x1, c.z1, hero(c.x1, c.z1));
      await g.run(60);
      const t = named(...name)!;
      if (rider) { g.h.x = t.x; g.h.z = t.z; g.h.y = E(t.x, t.z); }
      return { g, parts: [name] };
    }, (g) => expect(g.ses.pull(g.h)).toBe(true), 180);
    console.log(`zipline: the trolley went ${r.went.toFixed(2)} m in 3 s (${r.sent.length} messages); in the other game it ended ${r.off[0].toFixed(3)} m from the rider's; at worst ${r.worst.toFixed(2)} m off during the ride; 3 s after the last message it moved ${r.after.toFixed(2)} m`);
    expect(r.went).toBeGreaterThan(5);
    expect(r.off[0]).toBeLessThan(0.5);
    // (its cable's motor let off in the other game as in the rider's, told so: it pulled it back between words, 0.34 m;
    // what is left is the frame a puppet loses at each word, its going in a frame: 0.167 m at 10 m/s, as at its end)
    expect(r.worst).toBeLessThan(0.2);
  }, 60000);

  test("a trolley told ridden by another player, no word of theirs moving it, hangs at its post again", async () => {
    // (the relay keeps the word: a player who joins later, or one whose rider dropped mid-ride, is told it ridden)
    const { name, c } = firstZip(), ride = [ROCK_MSG.state, 0, name[0], name[1], 12, 10, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    const g = await game(c.x1, c.z1, hero(c.x1, c.z1));
    await g.run(60);
    const t = named(...name)!, x0 = t.x, z0 = t.z;
    g.ses.receive(ride);
    let most = 0;
    await g.run(240, () => { most = Math.max(most, Math.hypot(t.x - x0, t.z - z0)); });
    const off = Math.hypot(t.x - x0, t.z - z0);
    g.ses.dispose();
    console.log(`told ridden, no word moving it: at most ${most.toFixed(2)} m down its cable, 4 s on ${off.toFixed(3)} m from where it hung`);
    expect(off).toBeLessThan(0.05);
  }, 60000);

  test('a rope swing, run at and grabbed', async () => {
    const { cx, cz, s } = nearest(swingAt);
    const bar: [number, number] = [cellName(SWING, cx), cz * 2 + 1];
    const r = await echo(async (rider) => {
      const back = rider ? 1 : 4, x = s.x - s.dx * back, z = s.z - s.dz * back;
      const g = await game(x, z, { ...hero(x, z, Math.atan2(s.dx, s.dz)), y: E(x, z), move: 'walk' });
      await g.run(120);
      return { g, parts: [bar] };
    }, (g) => { g.h.vx = s.dx * 5; g.h.vz = s.dz * 5; expect(g.ses.pull(g.h)).toBe(true); }, 120);
    console.log(`swing: the bar went ${r.went.toFixed(2)} m in 2 s (${r.sent.length} messages); in the other game it ended ${r.off[0].toFixed(3)} m from the rider's; at worst ${r.worst.toFixed(2)} m off during the ride; 3 s after the last message it moved ${r.after.toFixed(2)} m`);
    expect(r.went).toBeGreaterThan(1);
    expect(r.off[0]).toBeLessThan(0.5);
    expect(r.worst).toBeLessThan(0.5);
  }, 60000);

  test('a raft cast off, the river carrying it', async () => {
    const { cx, cz, s } = nearest(raftAt);
    const logs = LOGS.map((k): [number, number] => [cellName(RAFT, cx), cz * 8 + k]);
    const r = await echo(async (rider) => {
      const g = await game(s.stake[0], s.stake[2], hero(s.stake[0], s.stake[2]));
      await g.run(120);
      const mid = named(...logs[2])!;
      if (rider) { g.h.x = mid.x; g.h.z = mid.z; g.h.y = onTop(mid); g.on = true; }
      await g.run(30);
      return { g, parts: logs };
    }, (g) => expect(g.ses.pull(g.h)).toBe(true), 600);
    console.log(`raft: it went ${r.went.toFixed(2)} m in 10 s (${r.sent.length} messages); in the other game its logs ended ${r.off.map((d) => d.toFixed(2)).join(', ')} m from the rider's; at worst ${r.worst.toFixed(2)} m off during the ride; 3 s after the last message it moved ${r.after.toFixed(2)} m`);
    expect(r.went).toBeGreaterThan(3);
    expect(Math.max(...r.off)).toBeLessThan(0.5);
    expect(r.worst).toBeLessThan(0.5);
    // (cast off in the rider's game, it is here too: the messages stopped, it drifts on, not back to its stake)
    const st = (p: number[]) => Math.hypot(p[0] - s.stake[0], p[2] - s.stake[2]);
    console.log(`raft: 3 s after the last message its middle log ${st(r.last[2]).toFixed(2)} → ${st(r.now[2]).toFixed(2)} m from its stake`);
    expect(st(r.now[2])).toBeGreaterThan(st(r.last[2]) - 0.5);
    // (told once, as a lever's thing: the raft by its middle log's name)
    const cast = r.sent.filter(([, d]) => d[4] === 12 && d[5] === 8);
    expect(cast.length).toBe(1);
    expect([cast[0][1][2], cast[0][1][3], cast[0][1][6]]).toEqual([logs[2][0], logs[2][1], 1]);
  }, 120000);

  test('a sail raft cast off before the wind, its sail set', async () => {
    const { cx, cz, s } = nearest(sailAt);
    const parts = [...LOGS, 7].map((k): [number, number] => [cellName(SAIL, cx), cz * 8 + k]);
    const r = await echo(async (rider) => {
      const g = await game(s.stake[0], s.stake[2], hero(s.stake[0], s.stake[2]));
      await g.run(120);
      const mid = named(...parts[2])!;
      if (rider) { g.h.x = mid.x - WX * 0.5; g.h.z = mid.z - WZ * 0.5; g.h.y = onTop(mid); g.on = true; }
      await g.run(30);
      return { g, parts };
    }, (g) => { g.h.yaw = Math.atan2(WX, WZ); expect(g.ses.pull(g.h)).toBe(true); }, 600);
    console.log(`sail raft: it went ${r.went.toFixed(2)} m in 10 s (${r.sent.length} messages); in the other game its logs and sail ended ${r.off.map((d) => d.toFixed(2)).join(', ')} m from the rider's; at worst ${r.worst.toFixed(2)} m off during the ride; 3 s after the last message it moved ${r.after.toFixed(2)} m`);
    expect(r.went).toBeGreaterThan(5);
    expect(Math.max(...r.off)).toBeLessThan(0.5);
    expect(r.worst).toBeLessThan(0.5);
    // (its sail set here as the rider set it, square to their facing; and cast off: not back to its stake)
    const st = (p: number[]) => Math.hypot(p[0] - s.stake[0], p[2] - s.stake[2]), yaw = Math.atan2(WX, WZ);
    const turn = Math.abs(Math.atan2(Math.sin(r.facing[5] - yaw), Math.cos(r.facing[5] - yaw)));
    console.log(`sail raft: 3 s after the last message its sail ${(turn * 180 / Math.PI).toFixed(1)}° off the rider's facing; its middle log ${st(r.last[2]).toFixed(2)} → ${st(r.now[2]).toFixed(2)} m from its stake`);
    expect(turn).toBeLessThan(10 * Math.PI / 180);
    expect(st(r.now[2])).toBeGreaterThan(st(r.last[2]) - 0.5);
    const trim = r.sent.filter(([, d]) => d[4] === 12 && d[5] === 9);
    expect(trim.length).toBeGreaterThan(0);
    expect(trim[0][1][7]).toBeCloseTo(yaw, 6);
  }, 120000);

  test('a cable ferry, pulled across its river', async () => {
    const { cx, cz, s } = nearest(ferryAt);
    const parts = [...LOGS, 7].map((k): [number, number] => [cellName(FERRY, cx), cz * 8 + k]);
    const r = await echo(async (rider) => {
      const g = await game(s.posts[0][0], s.posts[0][2], hero(s.posts[0][0], s.posts[0][2]));
      await g.run(120);
      const mid = named(...parts[2])!;
      if (rider) { g.h.x = mid.x; g.h.z = mid.z; g.h.y = onTop(mid); g.on = true; }
      await g.run(30);
      return { g, parts };
    }, (g) => { g.h.yaw = Math.atan2(s.ux, s.uz); }, 600, (g, i) => { if (i % 30 === 0) g.ses.pull(g.h); });
    console.log(`ferry: it went ${r.went.toFixed(2)} m in 10 s (${r.sent.length} messages); in the other game its logs and ring ended ${r.off.map((d) => d.toFixed(2)).join(', ')} m from the rider's; at worst ${r.worst.toFixed(2)} m off during the ride; 3 s after the last message it moved ${r.after.toFixed(2)} m`);
    expect(r.went).toBeGreaterThan(5);
    expect(Math.max(...r.off)).toBeLessThan(0.5);
    expect(r.worst).toBeLessThan(0.5);
  }, 120000);

  // (the game says what is moving each frame, ten times a second; a ride's push is the rider's own, not a neighbour's
  // waking it: told at once, not 0.25 m on)
  test("a ride's own push is told in the next frame's word: a sail raft cast off, a ferry pulled", async () => {
    const sail = nearest(sailAt), ferry = nearest(ferryAt);
    const rides = [
      { what: 'sail raft', ix: cellName(SAIL, sail.cx), iz: sail.cz * 8 + 2, at: sail.s.stake, yaw: Math.atan2(WX, WZ) },
      { what: 'ferry', ix: cellName(FERRY, ferry.cx), iz: ferry.cz * 8 + 2, at: ferry.s.posts[0], yaw: Math.atan2(ferry.s.ux, ferry.s.uz) },
    ];
    for (const { what, ix, iz, at, yaw } of rides) {
      const g = await game(at[0], at[2], hero(at[0], at[2]));
      await g.run(120);
      const mid = named(ix, iz)!;
      g.h.x = mid.x; g.h.z = mid.z; g.h.y = onTop(mid); g.on = true;
      await g.run(30);
      g.h.yaw = yaw;
      g.ses.outgoing(1e6);
      expect(g.ses.pull(g.h)).toBe(true);
      await g.run(1);
      const word = g.ses.outgoing(1e6 + 17).find((d) => (d[4] === 0 || d[4] === 1) && d[1] === PROP_TIER && d[2] === ix && d[3] === iz);
      console.log(`${what}: the word 17 ms after the press ${word ? `tells its middle log going ${Math.hypot(word[12], word[14]).toFixed(2)} m/s` : 'tells nothing of it'}`);
      expect(word).toBeDefined();
      expect(Math.hypot(word![12], word![14])).toBeGreaterThan(1);
      g.ses.dispose();
    }
  }, 120000);
});

describe('told as a lever\'s thing', () => {
  const set = (ix: number, iz: number, what: number, v: number, y = 0) => [ROCK_MSG.state, 0, ix, iz, 12, what, v, y, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  /** A game by sail raft (cx, cz)'s stake, its hero on the bank, given `told` first; its middle log's way from its stake after 10 s, and its sail's yaw. */
  async function bank(told: number[][]) {
    const { cx, cz, s } = nearest(sailAt);
    const parts = [2, 7].map((k): [number, number] => [cellName(SAIL, cx), cz * 8 + k]);
    const g = await game(s.stake[0], s.stake[2], hero(s.stake[0], s.stake[2]));
    for (const d of told) g.ses.receive(d);
    await g.run(600);
    const [mid, sail] = parts.map((n) => named(...n)!);
    const out = { off: Math.hypot(mid.x - s.stake[0], mid.z - s.stake[2]), yaw: face(sail), mid: parts[0] };
    g.ses.dispose();
    return out;
  }

  test('a player who joins later, told the raft cast off and its sail set (as the relay keeps them), finds it so as it comes into play', async () => {
    // (set 60° off the wind: furled at its mooring, its sail faces downwind)
    const { cx, cz } = nearest(sailAt), ix = cellName(SAIL, cx), iz = cz * 8 + 2, yaw = Math.atan2(WX, WZ) + Math.PI / 3;
    const moored = await bank([]);
    const told = await bank([set(ix, iz, 8, 1), set(ix, iz, 9, 1, yaw)]);
    const turn = (a: number) => Math.abs(Math.atan2(Math.sin(a - yaw), Math.cos(a - yaw))) * 180 / Math.PI;
    console.log(`10 s on: moored, its middle log ${moored.off.toFixed(2)} m from its stake, its sail ${turn(moored.yaw).toFixed(1)}° off the yaw told; told cast off and set, ${told.off.toFixed(2)} m, ${turn(told.yaw).toFixed(1)}°`);
    expect(told.off).toBeGreaterThan(moored.off + 3);
    expect(turn(moored.yaw)).toBeGreaterThan(50);
    expect(turn(told.yaw)).toBeLessThan(10);
  }, 120000);

  test('malformed, it changes nothing: a sail with no yaw, a cast off with one, a lever past the last', async () => {
    const { cx, cz } = nearest(sailAt), ix = cellName(SAIL, cx), iz = cz * 8 + 2;
    const moored = await bank([]);
    const bad = await bank([set(ix, iz, 9, 1, NaN), set(ix, iz, 9, 1, 100), set(ix, iz, 8, 1, 0.5), set(ix, iz, 11, 1), set(ix, iz, 8, 2)]);
    console.log(`10 s on, told nonsense: ${bad.off.toFixed(2)} m from its stake (moored ${moored.off.toFixed(2)}), its sail's yaw ${bad.yaw.toFixed(3)} (${moored.yaw.toFixed(3)})`);
    expect(Math.abs(bad.off - moored.off)).toBeLessThan(0.3);
    expect(Math.abs(bad.yaw - moored.yaw)).toBeLessThan(0.02);
  }, 120000);
});

describe('kept for a player who joins later', () => {
  /** What the relay keeps of what was sent (net/relayKept.mjs), as it gives a player who joins. */
  const keep = (sent: [number, number[]][]) => { const k = new WorldKept(); for (const [, d] of sent) k.take(d); return [...k.all()]; };
  /** The frame the last word of kind st was sent at. */
  const lastAt = (sent: [number, number[]][], st: number) => sent.filter(([, d]) => d[4] === st).at(-1)?.[0] ?? -1;
  const off = (b: RockBody, p: number[]) => Math.hypot(b.x - p[0], b.y - p[1], b.z - p[2]);
  const handle = (g: Awaited<ReturnType<typeof game>>, b: RockBody) => (g.ses as unknown as { rocks: { handle(b: RockBody): number | undefined } }).rocks.handle(b);
  /**
   * The ride's parts after the kept words, in a game at (x, z); `far`: 400 m east as they come (none of it with an engine
   * body), then at (x, z), the parts as they were the frame the anchor came into play (`then`).
   */
  async function joiner(x: number, z: number, told: number[][], parts: [number, number][], far: boolean, before?: (pb: RockBody[]) => void) {
    const x0 = x + (far ? 400 : 0), g = await game(x0, z, hero(x0, z));
    await g.run(30);
    if (before) before(parts.map((n) => named(...n)!));
    for (const d of told) g.ses.receive(d);
    const pb = parts.map((n) => named(...n)!);
    expect(pb.every(Boolean)).toBe(true);
    await g.run(2);
    let then: RockBody[] = pb;
    if (far) {
      // (out of play there: in no list of the game's objects, with no engine body)
      expect(pb.some((b) => freeRocks().includes(b) || handle(g, b) !== undefined)).toBe(false);
      g.h.x = x; g.h.y = E(x, z) + PLAYER.groundBias; g.h.z = z;
      for (let i = 0; i < 240 && handle(g, pb[0]) === undefined; i++) await g.run(1);
      expect(handle(g, pb[0])).toBeDefined();
      then = pb.map((b) => ({ ...b }));
    }
    return { g, pb, then };
  }

  test('a raft cast off and carried down the river is found where it was left, near or come to from afar, not back at its stake', async () => {
    const { cx, cz, s } = nearest(raftAt);
    const logs = LOGS.map((k): [number, number] => [cellName(RAFT, cx), cz * 8 + k]);
    const r = await rideOut(async () => {
      const g = await game(s.stake[0], s.stake[2], hero(s.stake[0], s.stake[2]));
      await g.run(120);
      const mid = named(...logs[2])!;
      g.h.x = mid.x; g.h.z = mid.z; g.h.y = onTop(mid); g.on = true;
      await g.run(30);
      return { g, parts: logs };
    }, (g) => expect(g.ses.pull(g.h)).toBe(true), 600);
    const told = keep(r.sent), left = told.filter((d) => d[4] === 21), at = lastAt(r.sent, 21);
    // (kept once, by its middle log's name: the latest the rider's game told)
    expect(left.length).toBe(1);
    expect([left[0][2], left[0][3]]).toEqual(logs[2]);
    const st = (p: { x: number; z: number } | number[]) => Array.isArray(p) ? Math.hypot(p[0] - s.stake[0], p[2] - s.stake[2]) : Math.hypot(p.x - s.stake[0], p.z - s.stake[2]);
    for (const far of [false, true]) {
      const { g, pb, then } = await joiner(s.stake[0], s.stake[2], told, logs, far);
      const worst = Math.max(...then.map((b, j) => off(b, r.seen[at][j])));
      await g.run(180);
      console.log(`raft joined later${far ? ' (come to from 400 m, as it came into play)' : ''}: its logs at most ${worst.toFixed(3)} m from where the rider's were when last told (${st(r.seen[at][2]).toFixed(2)} m from its stake); 3 s on its middle log ${st(pb[2]).toFixed(2)} m from its stake`);
      expect(worst).toBeLessThan(0.1);
      expect(st(pb[2])).toBeGreaterThan(st(r.seen[at][2]) - 1);
      g.ses.dispose();
    }
  }, 180000);

  test('a raft its rider walked off from as it drifted is told where it came to rest there, not as sunk', async () => {
    const { cx, cz, s } = nearest(raftAt);
    const logs = LOGS.map((k): [number, number] => [cellName(RAFT, cx), cz * 8 + k]);
    let mid: RockBody | undefined, outAt = -1, where: number[] = [];
    const r = await rideOut(async () => {
      const g = await game(s.stake[0], s.stake[2], hero(s.stake[0], s.stake[2]));
      await g.run(120);
      mid = named(...logs[2])!;
      g.h.x = mid.x; g.h.z = mid.z; g.h.y = onTop(mid); g.on = true;
      await g.run(30);
      return { g, parts: logs };
    }, (g) => expect(g.ses.pull(g.h)).toBe(true), 2400, (g, i) => {
      // (2 s on, the rider is 400 m off: the raft drifts on, out of their sight, till it rests and goes out of play)
      if (i === 120) { g.on = false; g.h.x += 400; g.h.y = E(g.h.x, g.h.z) + PLAYER.groundBias; }
      if (outAt < 0 && i > 120 && !freeRocks().includes(mid!)) { outAt = i; where = [mid!.x, mid!.y, mid!.z]; }
    });
    const sunk = r.sent.filter(([, d]) => d[4] === 3 && d[1] === PROP_TIER && logs.some(([ix, iz]) => d[2] === ix && d[3] === iz));
    const left = keep(r.sent).find((d) => d[4] === 21), gap = left && outAt >= 0 ? Math.hypot(left[5] - where[0], left[7] - where[2]) : Infinity;
    console.log(`a raft walked off from: out of play there at ${(outAt / 60).toFixed(1)} s, ${where.length ? Math.hypot(where[0] - s.stake[0], where[2] - s.stake[2]).toFixed(2) : '-'} m from its stake; told sunk ${sunk.length} time(s); kept as left ${gap.toFixed(3)} m from there`);
    expect(outAt).toBeGreaterThan(0);
    expect(sunk.length).toBe(0);
    expect(gap).toBeLessThan(0.05);
  }, 180000);

  test('a sail raft sailed off is found where it was left, its sail set as the rider set it', async () => {
    const { cx, cz, s } = nearest(sailAt);
    const parts = [...LOGS, 6, 7].map((k): [number, number] => [cellName(SAIL, cx), cz * 8 + k]);
    const r = await rideOut(async () => {
      const g = await game(s.stake[0], s.stake[2], hero(s.stake[0], s.stake[2]));
      await g.run(120);
      const mid = named(...parts[2])!;
      g.h.x = mid.x - WX * 0.5; g.h.z = mid.z - WZ * 0.5; g.h.y = onTop(mid); g.on = true;
      await g.run(30);
      return { g, parts };
    }, (g) => { g.h.yaw = Math.atan2(WX, WZ); expect(g.ses.pull(g.h)).toBe(true); }, 600);
    const told = keep(r.sent), at = lastAt(r.sent, 21), yaw = Math.atan2(WX, WZ);
    expect(told.filter((d) => d[4] === 21).length).toBe(1);
    const { g, pb } = await joiner(s.stake[0], s.stake[2], told, parts, false);
    const worst = Math.max(...pb.map((b, j) => off(b, r.seen[at][j])));
    await g.run(30);
    const turn = Math.abs(Math.atan2(Math.sin(face(pb[6]) - yaw), Math.cos(face(pb[6]) - yaw))) * 180 / Math.PI;
    console.log(`sail raft joined later: its logs, mast and sail at most ${worst.toFixed(3)} m from the rider's when last told; its sail ${turn.toFixed(1)}° off the rider's facing`);
    expect(worst).toBeLessThan(0.1);
    expect(turn).toBeLessThan(10);
    g.ses.dispose();
  }, 180000);

  test('a ferry pulled across is found where it was left on its cable, not back at its first bank', async () => {
    const { cx, cz, s } = nearest(ferryAt);
    const parts = [...LOGS, 7].map((k): [number, number] => [cellName(FERRY, cx), cz * 8 + k]);
    const r = await rideOut(async () => {
      const g = await game(s.posts[0][0], s.posts[0][2], hero(s.posts[0][0], s.posts[0][2]));
      await g.run(120);
      const mid = named(...parts[2])!;
      g.h.x = mid.x; g.h.z = mid.z; g.h.y = onTop(mid); g.on = true;
      await g.run(30);
      return { g, parts };
    }, (g) => { g.h.yaw = Math.atan2(s.ux, s.uz); }, 600, (g, i) => { if (i % 30 === 0) g.ses.pull(g.h); });
    const told = keep(r.sent), left = told.filter((d) => d[4] === 21), at = lastAt(r.sent, 21);
    // (kept once, by its ring's name)
    expect(left.length).toBe(1);
    expect([left[0][2], left[0][3]]).toEqual(parts[5]);
    let home: number[] = [];
    const { g, pb } = await joiner(s.posts[0][0], s.posts[0][2], told, parts, false, (p) => { home = [p[5].x, p[5].y, p[5].z]; });
    const ring = off(pb[5], r.seen[at][5]), logs = Math.max(...pb.slice(0, 5).map((b, j) => off(b, r.seen[at][j])));
    await g.run(180);
    const away = off(pb[5], home), told0 = Math.hypot(r.seen[at][5][0] - home[0], r.seen[at][5][2] - home[2]);
    console.log(`ferry joined later: its ring ${ring.toFixed(3)} m from the rider's when last told (${told0.toFixed(2)} m along from its first bank), its logs at most ${logs.toFixed(2)} m; 3 s on its ring ${away.toFixed(2)} m from its first bank`);
    expect(told0).toBeGreaterThan(5);
    expect(ring).toBeLessThan(0.1);
    expect(logs).toBeLessThan(1);
    expect(away).toBeGreaterThan(told0 - 1);
    g.ses.dispose();
  }, 180000);

  test('malformed, or not a ride\'s anchor (a log not its middle one, its stake, another tier, a quaternion not of unit length), it moves nothing', async () => {
    const { cx, cz, s } = nearest(raftAt);
    const ix = cellName(RAFT, cx), names = [...LOGS, 5].map((k): [number, number] => [ix, cz * 8 + k]);
    const g = await game(s.stake[0], s.stake[2], hero(s.stake[0], s.stake[2]));
    await g.run(120);
    const pb = names.map((n) => named(...n)!), was = pb.map((b) => [b.x, b.y, b.z]);
    const word = (iz: number, tier = PROP_TIER, qw = 1) => [ROCK_MSG.state, tier, ix, iz, 21, s.stake[0] + 30, s.stake[1], s.stake[2], 0, 0, 0, qw, 0, 0, 0, 0, 0, 0];
    for (const d of [word(cz * 8), word(cz * 8 + 5), word(cz * 8 + 2, 0), word(cz * 8 + 2, PROP_TIER, 2)]) g.ses.receive(d);
    await g.run(2);
    const moved = Math.max(...pb.map((b, j) => off(b, was[j])));
    console.log(`told nonsense: its parts moved at most ${moved.toFixed(3)} m`);
    expect(moved).toBeLessThan(0.05);
    g.ses.dispose();
  }, 60000);
});

