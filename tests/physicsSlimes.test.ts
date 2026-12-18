/**
 * Slimes (docs/PHYSICS.md, "Slimes"): creatures of jelly, the engine's soft bodies held to their volume, a few about a
 * spot on dry, gentle land; they hop about it, or at the hero near; one against the hero bites; a stroke through one
 * knocks it back and hurts it, and three burst it; the others are told where each goes.
 */
import { beforeAll, expect, test } from 'bun:test';
import { DEFAULT_SEED as SEED, PLAYER } from '../src/lib/constants';
import { spawnCamp } from '../src/lib/combat/foes';
import { elevation, waterLevel } from '../src/lib/terrainMath';
import { clothDrawn, resetRocks } from '../src/lib/rocks/field';
import { PHYS, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';
import { SLIME, slimeSites } from '../src/lib/physics/slimes';

const DT = PHYS.dt, E = (x: number, z: number) => elevation(x, z, SEED, 0);
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

type Group = ReturnType<typeof slimeSites>;
const camp = spawnCamp(SEED)!;
/** The slimes of the spot nearest the spawn's camp. */
const group: Group = (() => {
  let best: Group = [], bd = Infinity;
  const x0 = Math.floor(camp.x / SLIME.cell), z0 = Math.floor(camp.z / SLIME.cell);
  for (let cx = x0 - 8; cx <= x0 + 8; cx++) for (let cz = z0 - 8; cz <= z0 + 8; cz++) {
    const g = slimeSites(cx, cz, SEED), d = g.length ? Math.hypot(g[0].hx - camp.x, g[0].hz - camp.z) : Infinity;
    if (d < bd) { bd = d; best = g; }
  }
  return best;
})();
const spot = { x: group[0].hx, z: group[0].hz };

type Drawn = (typeof clothDrawn)[number];
/** The slimes drawn (closed skins of 80 faces, green): each one's drawing, the same each frame while it is out. */
const slimes = () => clothDrawn.filter((c) => c.kind === 4 && c.faces.length === 240);
/** Each slime drawn: its middle and the volume its faces close. */
const drawn = () => slimes().map(shapeOf);
/** The drawing of the slime nearest the spot. */
const nearest = () => slimes().sort((a, b) => Math.hypot(shapeOf(a).x - spot.x, shapeOf(a).z - spot.z) - Math.hypot(shapeOf(b).x - spot.x, shapeOf(b).z - spot.z))[0];
function shapeOf(c: Drawn) {
  const p = c.pts, f = c.faces, n = p.length / 3;
  let x = 0, y = 0, z = 0, v = 0;
  for (let i = 0; i < p.length; i += 3) { x += p[i] / n; y += p[i + 1] / n; z += p[i + 2] / n; }
  for (let t = 0; t < f.length; t += 3) {
    const a = 3 * f[t], b = 3 * f[t + 1], d = 3 * f[t + 2];
    v += (p[a] * (p[b + 1] * p[d + 2] - p[b + 2] * p[d + 1]) - p[a + 1] * (p[b] * p[d + 2] - p[b + 2] * p[d]) + p[a + 2] * (p[b] * p[d + 1] - p[b + 1] * p[d])) / 6;
  }
  return { x, y, z, v };
}

type Body = { x: number; y: number; z: number; yaw: number; vx: number; vz: number };
/** A game with its hero h at (x, z); run(n, each) steps it n frames, `others` the other players there. */
async function game(x: number, z: number, others: Body[] = []) {
  resetRocks();
  const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), x, E(x, z), z);
  const h: Body = { x, y: E(x, z) + PLAYER.groundBias, z, yaw: 0, vx: 0, vz: 0 };
  const g = {
    ses, h,
    async run(n: number, each?: (i: number) => void) {
      for (let i = 0; i < n; i++) { each?.(i); h.y = E(h.x, h.z) + PLAYER.groundBias; ses.frame(DT, h.x, h.y, h.z, h, others, undefined, others); await Promise.resolve(); }
    },
  };
  return g;
}

test('a few keep about a spot on dry, gentle land; the nearest to the spawn is within reach of it', () => {
  console.log(`the spot nearest the spawn's camp: ${Math.hypot(spot.x - camp.x, spot.z - camp.z).toFixed(1)} m off, ${group.length} slime(s)`);
  expect(Math.hypot(spot.x - camp.x, spot.z - camp.z)).toBeLessThan(300);
  let spots = 0;
  for (let cx = -20; cx < 20; cx++) for (let cz = -20; cz < 20; cz++) {
    const g = slimeSites(cx, cz, SEED);
    if (!g.length) continue;
    spots++;
    const { hx, hz } = g[0];
    expect(g.length).toBeGreaterThanOrEqual(1);
    expect(g.length).toBeLessThanOrEqual(SLIME.most);
    expect(E(hx, hz)).toBeGreaterThan(waterLevel(hx, hz, SEED) + SLIME.dry);
    for (const s of g) expect(Math.hypot(s.x - hx, s.z - hz)).toBeLessThanOrEqual(SLIME.apart + 1e-9);
    // (the same every time it is asked)
    expect(slimeSites(cx, cz, SEED)).toEqual(g);
  }
  console.log(`${spots} spots in 1600 cells`);
  expect(spots).toBeGreaterThan(100);
});

test('in play near the hero, drawn green, each held to its volume as it hops about its spot; gone once the hero is far', async () => {
  const g = await game(spot.x + 25, spot.z);
  await g.run(60);
  const first = drawn();
  expect(first.length).toBe(group.length);
  const v0 = first.map((s) => s.v);
  let far = 0, least = Infinity;
  const from = first.map((s) => [s.x, s.z]);
  let moved = 0;
  await g.run(360, () => {
    for (const [k, s] of drawn().entries()) {
      far = Math.max(far, Math.hypot(s.x - spot.x, s.z - spot.z));
      least = Math.min(least, s.v / v0[k]);
      moved = Math.max(moved, Math.hypot(s.x - from[k][0], s.z - from[k][1]));
    }
  });
  console.log(`6 s with the hero 25 m off: the slimes went up to ${moved.toFixed(2)} m, at most ${far.toFixed(2)} m from their spot, each at least ${least.toFixed(3)} of its volume`);
  expect(moved).toBeGreaterThan(1);
  expect(far).toBeLessThan(SLIME.about + SLIME.apart + 1.5);
  expect(least).toBeGreaterThan(0.85);
  g.h.x = spot.x + 200;
  await g.run(2);
  expect(drawn().length).toBe(0);
  g.ses.dispose();
});

test('they hop at the hero near, and one against them bites: once each SLIME.every s at most', async () => {
  const g = await game(spot.x + 6, spot.z);
  let bites = 0, first = -1, nearest = Infinity;
  await g.run(360, (i) => {
    for (const s of drawn()) nearest = Math.min(nearest, Math.hypot(s.x - g.h.x, s.z - g.h.z));
    if (g.ses.bites.length) { bites += g.ses.bites.length; if (first < 0) first = i; }
  });
  console.log(`the hero standing 6 m from their spot: the nearest slime came to ${nearest.toFixed(2)} m of them; bitten ${bites} times in 6 s, first at ${(first / 60).toFixed(2)} s`);
  expect(nearest).toBeLessThan(SLIME.r + SLIME.bite);
  expect(bites).toBeGreaterThan(0);
  expect(bites).toBeLessThanOrEqual((Math.floor(6 / SLIME.every) + 1) * group.length);
  for (const b of g.ses.bites) expect(b.quarters).toBe(SLIME.quarters);
  // (no hero given, as combat gives none in a portal's void: none bites)
  let none = 0;
  for (let i = 0; i < 120; i++) { g.ses.frame(DT, g.h.x, g.h.y, g.h.z); none += g.ses.bites.length; await Promise.resolve(); }
  expect(none).toBe(0);
  g.ses.dispose();
});

test('a stroke through one knocks it along the stroke and hurts it; three strokes burst it, and it stays gone', async () => {
  const g = await game(spot.x + 25, spot.z);
  await g.run(60);
  // (the one nearest the spot, known by its drawing)
  const it = nearest();
  const n0 = drawn().length;
  for (let k = 0; k < SLIME.health; k++) {
    // (each a second apart, as the slime lies: a level blade's stroke through its middle, +x)
    const s = shapeOf(it);
    expect(g.ses.cut(s.x - 0.6, s.y, s.z, s.x + 0.6, s.y, s.z)).toBe(true);
    await g.run(12);
    if (k < SLIME.health - 1) {
      const t = shapeOf(it);
      console.log(`stroke ${k + 1}: knocked ${(t.x - s.x).toFixed(2)} m along the stroke in 0.2 s`);
      expect(t.x - s.x).toBeGreaterThan(0.2);
    }
    await g.run(48);
  }
  console.log(`after ${SLIME.health} strokes: ${drawn().length} of ${n0} drawn`);
  expect(slimes()).not.toContain(it);
  expect(drawn().length).toBe(n0 - 1);
  // (gone for the game: the hero away and back)
  g.h.x = spot.x + 200;
  await g.run(2);
  g.h.x = spot.x + 25;
  await g.run(2);
  expect(drawn().length).toBe(n0 - 1);
  // (a stroke through nothing strikes nothing)
  expect(g.ses.cut(spot.x + 40, 0, spot.z, spot.x + 41, 0, spot.z)).toBe(false);
  g.ses.dispose();
});

test("a blade's stroke strikes one as a swing does, beside its line or under it (a hop); an arrow's only through it", async () => {
  const g = await game(spot.x + 25, spot.z);
  await g.run(60);
  const it = nearest();
  // (each stroke along +x past its middle, `side` m off across, `up` m over it (under it, less than 0: as under one
  // mid-hop); level, a blade's; or not, an arrow's step)
  const struck = async (side: number, up: number, blade: boolean) => {
    const s = shapeOf(it), y = s.y + up;
    const hit = g.ses.cut(s.x - 0.8, y, s.z + side, s.x + 0.8, blade ? y : y - 0.05, s.z + side);
    await g.run(40);
    return hit;
  };
  const seen = [await struck(0.6, 0, true), await struck(0, -0.9, true), await struck(0.6, 0, false), await struck(1.1, 0, true), await struck(0, -1.6, true), await struck(0, 1, true)];
  console.log(`a blade 0.6 m beside its middle, 0.9 m under it; an arrow 0.6 m beside; a blade 1.1 m beside, 1.6 m under, 1 m over: ${seen.join(', ')}`);
  expect(seen).toEqual([true, true, false, false, false, false]);
  g.ses.dispose();
});

test("one nearer another player is theirs to move: still here, though their game tells nothing, till that player goes", async () => {
  const others: Body[] = [{ x: spot.x + 3, y: E(spot.x + 3, spot.z) + PLAYER.groundBias, z: spot.z, yaw: 0, vx: 0, vz: 0 }];
  const g = await game(spot.x + 15, spot.z, others);
  await g.run(60);
  const went = async () => {
    const from = drawn();
    let most = 0;
    await g.run(360, () => { for (const [k, q] of drawn().entries()) most = Math.max(most, Math.hypot(q.x - from[k].x, q.z - from[k].z)); });
    return most;
  };
  const held = await went();
  others.length = 0;
  const free = await went();
  console.log(`6 s with another player by their spot: the slimes went up to ${held.toFixed(2)} m here; that player gone, ${free.toFixed(2)} m`);
  expect(held).toBeLessThan(0.3);
  expect(free).toBeGreaterThan(1);
  g.ses.dispose();
});

test("the others see them: each slime this game moves is told, and the other game's goes where it is told; one burst there bursts here", async () => {
  // (the mover's game, its hero near: it moves them and tells, then bursts the one nearest the spot with three strokes a
  // second apart)
  const a = await game(spot.x + 6, spot.z);
  await a.run(30);
  let t = 1e6;
  a.ses.outgoing(t);
  const words: number[][][] = [], tell = (i: number) => { if (i % 6 === 5) words.push(a.ses.outgoing(t += 100).filter((d) => d[4] === 24).map((d) => [...d])); };
  await a.run(240, tell);
  const it = nearest();
  for (let k = 0; k < SLIME.health; k++) { const s = shapeOf(it); a.ses.cut(s.x - 0.6, s.y, s.z, s.x + 0.6, s.y, s.z); await a.run(60, tell); }
  const ends = drawn(), told = words.flat();
  a.ses.dispose();
  expect(ends.length).toBe(group.length - 1);
  expect(told.filter((d) => d[14] === 0).length).toBe(1);
  // (the other game, its hero farther, the mover's there too: nearer the slimes, so the mover's game moves them; told
  // the slimes' words only, not the strokes)
  const b = await game(spot.x + 15, spot.z, [{ ...a.h }]);
  b.ses.outgoing(1e6);
  await b.run(30);
  expect(drawn().length).toBe(group.length);
  let k = 0;
  await b.run(420, (i) => { if (i % 6 === 5) for (const d of words[k++] ?? []) b.ses.receive(d); });
  const here = drawn();
  const off = ends.map((e) => Math.min(...here.map((h) => Math.hypot(h.x - e.x, h.z - e.z))));
  console.log(`the other game, told ${told.length} words: ${here.length} of ${group.length} slimes left, ${off.map((d) => d.toFixed(2)).join(', ')} m from the mover's`);
  expect(here.length).toBe(ends.length);
  expect(Math.max(...off)).toBeLessThan(0.5);
  // (nonsense moves or bursts none: a slime past the eighth, at 60 m/s, more health than a slime has, a burst of a cell
  // with no spot)
  const before = drawn().map((q) => [q.x, q.z]);
  const w = told.find((d) => d[14] > 0)!, at = (i: number, v: number) => { const d = [...w]; d[i] = v; return d; };
  for (const bad of [at(5, 8), at(9, 60), at(14, SLIME.health + 1), at(2, w[2] + 1000)]) b.ses.receive(bad);
  b.ses.receive(at(2, w[2] + 1000).map((v, i) => (i === 14 ? 0 : v)));
  await b.run(1);
  const after = drawn().map((q) => [q.x, q.z]);
  expect(after.length).toBe(before.length);
  expect(Math.max(...after.map((p, i) => Math.hypot(p[0] - before[i][0], p[1] - before[i][1])))).toBeLessThan(0.3);
  b.ses.dispose();
}, 60000);
