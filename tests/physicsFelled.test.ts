/**
 * Felled trees (docs/PHYSICS.md, "Felled trees"): a blade's strokes fell a tree near the spawn camp, its trunk falls as
 * the engine's body, rolls down a slope and floats on a lake; its stump stays, and the forest draws the tree no more.
 */
import { beforeAll, expect, test } from 'bun:test';
import { elevation, surfaceAt } from '../src/lib/terrainMath';
import { DEFAULT_SEED as SEED, PLAYER } from '../src/lib/constants';
import { spawnCamp } from '../src/lib/combat/foes';
import { PROP_TIER } from '../src/lib/rocks/tiers';
import { ROCK_KINDS } from '../src/lib/rocks/models';
import { freeRocks, piecesDrawn, resetRocks, type RockBody } from '../src/lib/rocks/field';
import { trunksNear, trunkSection, type Trunk } from '../src/lib/forest/collision';
import { STUMP, felledMask, felledTiles, fellTree, resetFelled, stumpOf } from '../src/lib/forest/felled';
import { TILE_CELLS, TileWindow } from '../src/lib/forest/tiles';
import { CELL } from '../src/lib/forest/species';
import { PHYS, PhysicsWorld, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';
import { FELL } from '../src/lib/physics/felling';
import { turned } from '../src/lib/physics/joints';

const DT = PHYS.dt, E = (x: number, z: number) => elevation(x, z, SEED, 0), LOG = ROCK_KINDS.indexOf('log');
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

const camp = spawnCamp(SEED)!, T: Trunk[] = [];
/** The land's tree standing nearest (x, z) (within 2 m), as trunksNear gives it. */
function tree(x: number, z: number): Trunk {
  const t = trunksNear(x, z, SEED, T, false).filter((u) => u.prof && !u.sky).sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z))[0];
  if (!t || Math.hypot(t.x - x, t.z - z) > 2) throw new Error(`no tree at ${x}, ${z}`);
  return t;
}
/** What stands in t's place now: the tree, or its stump. */
const standing = (t: Trunk) => trunksNear(t.x, t.z, SEED, T, false).find((u) => u.x === t.x && u.z === t.z)!;
const logs = () => freeRocks().filter((b) => b.tier === PROP_TIER && b.ix >= FELL.from && b.ix < FELL.to);
// Three trees by the spawn camp (seed 193): a birch on gentle ground, an oak on gentle ground, an oak on a slope of 0.35.
const BIRCH = [19093.6, 21194.9], OAK = [19051.0, 21215.0], STEEP = [19033.1, 21191.2];

type Scene = { ses: PhysicsSession; t: Trunk; run(n: number): Promise<void> };
/** A session at tree (x, z) (its window there), the felled trees forgotten; `run` steps it as combat/world.ts does. */
let last: PhysicsSession | null = null;
async function at(x: number, z: number, wx = x, wz = z): Promise<Scene> {
  last?.dispose();
  resetRocks();
  resetFelled();
  const t = tree(x, z), y = E(wx, wz);
  const ses = last = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), wx, y, wz);
  const run = async (n: number) => {
    for (let i = 0; i < n; i++) {
      ses.frame(DT, wx, y, wz);
      const free = freeRocks();
      for (let k = free.length - 1; k >= 0; k--) {
        const r = free[k];
        if (r.state === 'flying' || r.state === 'rolling') ses.stepRock(r, DT);
      }
      await Promise.resolve();
    }
  };
  await run(30);
  expect(ses.world.windowHolds(t.x, t.z)).toBe(true);
  return { ses, t, run };
}
/** `n` slashes at the tree by a hero facing `yaw`, standing against its bark: each the slash's hit window (8 frames, as
 * combat/world.ts swingHits strokes knee high from 0.5 m ahead to its 2.25 m reach), 4 frames apart. */
async function slash(s: Scene, yaw: number, n: number): Promise<void> {
  const fx = Math.sin(yaw), fz = Math.cos(yaw), d = s.t.r + 0.4, hx = s.t.x - fx * d, hz = s.t.z - fz * d;
  const y = E(hx, hz) + PLAYER.groundBias + 0.3;
  for (let k = 0; k < n; k++) {
    for (let i = 0; i < 8; i++) { s.ses.cut(hx + fx * 0.5, y, hz + fz * 0.5, hx + fx * 2.25, y, hz + fz * 2.25); await s.run(1); }
    await s.run(4);
  }
}
/** The log's two ends (world m): its butt (the end nearer the stump) first. */
function ends(b: RockBody, t: Trunk): [number[], number[]] {
  const h = 0.5 * b.size * b.ay, p = turned(b, [0, h, 0]), q = turned(b, [0, -h, 0]);
  return Math.hypot(p[0] - t.x, p[2] - t.z) < Math.hypot(q[0] - t.x, q[2] - t.z) ? [p, q] : [q, p];
}
/** Up to `most` frames until every log lies still. */
async function lie(s: Scene, most = 900): Promise<void> {
  for (let i = 0; i < most && logs().some((b) => b.state !== 'loose'); i++) await s.run(1);
  expect(logs().every((b) => b.state === 'loose')).toBe(true);
}

test('a blade fells a tree in as many strokes as its girth asks: a birch in 2, an oak in 5', async () => {
  for (const [[x, z], n] of [[BIRCH, 2], [OAK, 5]] as const) {
    const s = await at(x, z), yaw = Math.atan2(s.t.x - camp.x, s.t.z - camp.z);
    await slash(s, yaw, n - 1);
    expect(standing(s.t).prof).toBeDefined();
    expect(logs().length).toBe(0);
    await slash(s, yaw, 1);
    const st = standing(s.t);
    expect(st.prof).toBeUndefined();
    expect(st.top).toBe(STUMP);
    expect(logs().length).toBe(1);
    const b = logs()[0];
    // (the trunk from the stump's top to the tree's, as thick as it is on average)
    trunkSection(s.t, STUMP, SEC);
    expect(Math.abs(b.size * b.ay - (s.t.top - STUMP))).toBeLessThan(0.3);
    console.log(`${n} strokes: radius ${SEC[2].toFixed(2)} where cut, log ${(b.size * b.ay).toFixed(2)} m long, ${(b.size / 2).toFixed(3)} m round`);
  }
});
const SEC = new Float64Array(3);

test('the trunk falls the way the blade drove it and lies by its stump', async () => {
  const s = await at(BIRCH[0], BIRCH[1]), yaw = Math.atan2(s.t.x - camp.x, s.t.z - camp.z), fx = Math.sin(yaw), fz = Math.cos(yaw);
  await slash(s, yaw, 2);
  const b = logs()[0];
  const t0 = performance.now();
  let frames = 0;
  for (; frames < 900 && b.state !== 'loose'; frames++) await s.run(1);
  const [butt, tip] = ends(b, s.t), L = b.size * b.ay;
  const ax = (tip[0] - butt[0]) / L, ay = (tip[1] - butt[1]) / L, az = (tip[2] - butt[2]) / L;
  const along = (b.x - s.t.x) * fx + (b.z - s.t.z) * fz, aside = Math.abs(-(b.x - s.t.x) * fz + (b.z - s.t.z) * fx);
  console.log(`lay after ${(frames * DT).toFixed(2)} s: its axis ${(Math.asin(Math.abs(ay)) * 180 / Math.PI).toFixed(1)} deg off level, ${(Math.acos(ax * fx + az * fz) * 180 / Math.PI).toFixed(1)} deg off the stroke; middle ${along.toFixed(2)} m on, ${aside.toFixed(2)} aside; butt ${Math.hypot(butt[0] - s.t.x, butt[2] - s.t.z).toFixed(2)} m from the stump (${(performance.now() - t0).toFixed(0)} ms)`);
  expect(b.state).toBe('loose');
  expect(Math.abs(ay)).toBeLessThan(Math.sin((10 * Math.PI) / 180));
  expect(ax * fx + az * fz).toBeGreaterThan(Math.cos((20 * Math.PI) / 180));
  expect(along).toBeGreaterThan(0.4 * L);
  expect(Math.hypot(butt[0] - s.t.x, butt[2] - s.t.z)).toBeLessThan(2.5);
});

test('its stump stays, 0.4 m of it, drawn as a sawn log; the tree falls once; no other player is told', async () => {
  const s = await at(OAK[0], OAK[1]), yaw = Math.atan2(s.t.x - camp.x, s.t.z - camp.z);
  await slash(s, yaw, 5);
  const st = standing(s.t);
  expect([st.x, st.z, st.y, st.r, st.top]).toEqual([s.t.x, s.t.z, s.t.y, s.t.r, STUMP]);
  // (drawn: a log piece, 0.4 m over the tree's foot at its top, as wide as the trunk is there)
  trunkSection(s.t, STUMP, SEC);
  let drawn = -1;
  for (let k = 0; k + 10 < piecesDrawn.length; k += 11) if (piecesDrawn[k + 10] === 4 && Math.hypot(piecesDrawn[k] - SEC[0], piecesDrawn[k + 2] - SEC[1]) < 0.01) drawn = k;
  expect(drawn).toBeGreaterThanOrEqual(0);
  const top = piecesDrawn[drawn + 1] + piecesDrawn[drawn + 8] / 2;
  expect(Math.abs(top - (s.t.y + STUMP))).toBeLessThan(0.01);
  expect(Math.abs(piecesDrawn[drawn + 7] - 2 * SEC[2])).toBeLessThan(0.01);
  // (struck again: the stump takes no blow, and no second trunk falls)
  await slash(s, yaw, 6);
  expect(logs().length).toBe(1);
  // (the log has no name the others know: nothing of it is sent)
  const sent = s.ses.outgoing(1e9);
  expect(sent.some((m) => m[2] >= FELL.from && m[2] < FELL.to)).toBe(false);
});

test("an arrow's step through a trunk does not fell it", async () => {
  const s = await at(BIRCH[0], BIRCH[1]), y = s.t.y + 1.2;
  for (let i = 0; i < 120; i++) { s.ses.cut(s.t.x - 1, y + 0.02, s.t.z, s.t.x + 1, y, s.t.z); await s.run(1); }
  expect(standing(s.t).prof).toBeDefined();
  expect(logs().length).toBe(0);
});

test('a felled trunk rolls down a slope', async () => {
  const s = await at(STEEP[0], STEEP[1]);
  // (felled along the slope's level line: it comes down across the slope; the way with no tree below it, as the other
  // way it rolled into an oak 3.3 m off and stopped there, measured)
  const gx = E(s.t.x + 1, s.t.z) - E(s.t.x - 1, s.t.z), gz = E(s.t.x, s.t.z + 1) - E(s.t.x, s.t.z - 1), g = Math.hypot(gx, gz);
  const yaw = Math.atan2(gz / g, -gx / g);
  await slash(s, yaw, 6);
  const b = logs()[0];
  expect(b).toBeDefined();
  // (where it first lies across the slope: then down it)
  let first: number[] | null = null, roll = 0;
  for (let i = 0; i < 900 && b.state !== 'loose'; i++) {
    await s.run(1);
    const [butt, tip] = ends(b, s.t);
    if (!first && Math.abs(tip[1] - butt[1]) < 0.3 * b.size * b.ay && Math.hypot(b.vx, b.vy, b.vz) < 3) first = [b.x, b.y, b.z];
    if (first) roll += Math.hypot(b.wx, b.wy, b.wz) * DT;
  }
  expect(first).not.toBeNull();
  const down = -((b.x - first![0]) * gx + (b.z - first![2]) * gz) / g;
  console.log(`rolled ${down.toFixed(2)} m down the slope (${(first![1] - b.y).toFixed(2)} m lower), turning ${(roll / (2 * Math.PI)).toFixed(2)} times`);
  expect(down).toBeGreaterThan(2);
  expect(roll).toBeGreaterThan(2 * Math.PI);
});

test('a felled trunk floats', async () => {
  // (the first still lake out from the camp, 6 m round and over 2 m deep: the land's own numbers; and the tree 25 m from it)
  const out: [number, number] = [0, 0], LX = 18297.7, LZ = 22406.3, [land, water] = surfaceAt(LX, LZ, SEED, out);
  expect(water).toBeGreaterThan(land + 2);
  const s = await at(18306.6, 22382.8, LX, LZ);
  await slash(s, 0, 6);
  const b = logs()[0];
  expect(b).toBeDefined();
  await lie(s);
  // (set down over the lake, as if it had rolled in)
  b.x = LX; b.y = water + 1; b.z = LZ; b.qx = 0; b.qy = 0; b.qz = Math.SQRT1_2; b.qw = Math.SQRT1_2;
  b.vx = 0; b.vy = 0; b.vz = 0; b.wx = 0; b.wy = 0; b.wz = 0; b.state = 'flying'; b.still = 0;
  await s.run(600);
  console.log(`afloat ${b.afloat}: its middle ${(b.y - water).toFixed(3)} m off the water line, ${(b.size / 2).toFixed(3)} m round, ${b.state}`);
  expect(b.afloat).toBe(true);
  expect(Math.abs(b.y - water)).toBeLessThan(b.size / 2);
  expect(freeRocks().includes(b)).toBe(true);
});

test('the forest draws a felled tree no more: its tile is made again, its cell marked', () => {
  resetFelled();
  const t = tree(BIRCH[0], BIRCH[1]), ix = Math.floor(t.x / CELL), iz = Math.floor(t.z / CELL);
  const tx = Math.floor(ix / TILE_CELLS), tz = Math.floor(iz / TILE_CELLS), w = new TileWindow(4);
  w.update(tx, tz, SEED);
  const st = { x: t.x, z: t.z, y: t.y, r: t.r, top: STUMP, ix, iz, sky: false, cx: t.x, cz: t.z, cr: 0.2 };
  expect(fellTree(SEED, st)).toBe(true);
  expect(fellTree(SEED, st)).toBe(false);
  expect(stumpOf(SEED, ix, iz, false)).toBe(st);
  expect(stumpOf(SEED + 1, ix, iz, false)).toBeUndefined();
  // (its tile again, once)
  const jobs: [number, number, number][] = [];
  const seen = felledTiles(w, jobs, SEED, 0);
  expect(jobs).toEqual([[tx, tz, w.slot(tx, tz)]]);
  expect(felledTiles(w, jobs, SEED, seen)).toBe(seen);
  expect(jobs.length).toBe(1);
  // (its bit: the cell's row in the tile × 8 + its column, the land's in the first two words)
  const m = new Int32Array(4), bit = (iz - tz * TILE_CELLS) * TILE_CELLS + (ix - tx * TILE_CELLS);
  felledMask(tx, tz, SEED, m, 0);
  expect([...m]).toEqual([0, 1, 2, 3].map((k) => (k === bit >> 5 ? 1 << (bit & 31) : 0)));
  felledMask(tx + 1, tz, SEED, m, 0);
  expect([...m]).toEqual([0, 0, 0, 0]);
  // (another seed: the felled trees are forgotten)
  expect(fellTree(SEED + 1, { ...st })).toBe(true);
  expect(stumpOf(SEED, ix, iz, false)).toBeUndefined();
  resetFelled();
});

test("a log's own rolling resistance takes its turning about its length: falling free off its stump, it gains nothing once down and lies still sooner", () => {
  // (a felled birch's log as the session made it, 13.6 m long and 0.16 m round, a few steps into its fall, unhinged, over
  // level ground: its middle from the stump's foot, its turn, its speeds; the stump 0.30 m round)
  const L = 13.638, r = 0.1575, x = -0.7031, y = 7.1901, z = -0.225, q = [-0.01639, 0.00044, 0.04921, 0.99865];
  const out: string[] = [];
  const fall = (roll: number) => {
    const w = new PhysicsWorld(J, PLAYER.gravity), n = 256, S = new Float64Array(13);
    w.setWindow(-64, -64, n, 0.5, new Float32Array(n * n));
    w.groundOf = () => 0;
    w.addCylinder(0.2, 0.2971, 0, 0.2, 0);
    const h = w.addCylinder(L / 2, r, x, y, z, 'dynamic', q[0], q[1], q[2], q[3], 0.05);
    if (roll) w.setRoll(h, roll, true);
    w.setVelocity(h, -2.1808, -0.1887, -1.7474, -0.2569, 0, 0.3207);
    let down = -1, most = 0, rest = Infinity;
    for (let k = 0; k < 900 && rest === Infinity; k++) {
      w.advance(DT);
      w.read(h, S);
      // (its energy a kg: moving, turning (about its length and across it), and its height)
      const ux = 2 * (S[3] * S[4] - S[6] * S[5]), uy = 1 - 2 * (S[3] * S[3] + S[5] * S[5]), uz = 2 * (S[4] * S[5] + S[6] * S[3]);
      const wa = S[10] * ux + S[11] * uy + S[12] * uz, wc = S[10] ** 2 + S[11] ** 2 + S[12] ** 2 - wa * wa;
      const e = 0.5 * (S[7] ** 2 + S[8] ** 2 + S[9] ** 2) + 0.5 * ((r * r) / 2 * wa * wa + ((L * L) / 12 + (r * r) / 4) * wc) + PLAYER.gravity * S[1];
      if (down < 0 && S[1] < 2.5) down = e;
      if (down >= 0) most = Math.max(most, e);
      if (!w.isActive(h)) rest = (k + 1) * DT;
    }
    w.dispose();
    out.push(`${roll ? `rolling resistance ${roll}` : 'none'}: ${down.toFixed(1)} J/kg as it came down, at most ${most.toFixed(1)} after, still at ${rest.toFixed(2)} s`);
    return { down, most, rest };
  };
  const own = fall(FELL.roll), none = fall(0);
  console.log(out.join('; '));
  expect(own.most).toBeLessThanOrEqual(own.down * 1.001);
  expect(own.rest).toBeLessThan(10);
  expect(own.rest).toBeLessThan(none.rest - 3);
});
