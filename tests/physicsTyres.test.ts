/**
 * A cart's tyres on the ground (docs/PHYSICS.md, "The ground"): each wheel grips as the ground under it does, snow
 * less than earth and ice far less (the engine's tyre friction, combined per wheel with the ground's kind).
 */
import { beforeAll, expect, test } from 'bun:test';
import { lastIce, slope, surfaceAt } from '../src/lib/terrainMath';
import { DEFAULT_SEED as SEED, PLAYER } from '../src/lib/constants';
import { spawnCamp } from '../src/lib/combat/foes';
import { trunksNear } from '../src/lib/forest/collision';
import { dropRock, freeRocks, resetRocks, type RockBody } from '../src/lib/rocks/field';
import { PHYS, groundAt, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { EARTH, GROUND, SNOW, groundKind } from '../src/lib/physics/ground';
import { PhysicsSession } from '../src/lib/physics/session';

const DT = PHYS.dt, G = (x: number, z: number) => groundAt(x, z, SEED);
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

const camp = spawnCamp(SEED)!, out: [number, number] = [0, 0];
/** On rays out from the camp (the land's own numbers: the same every run), the first place `ok` holds. */
function along(ok: (x: number, z: number) => boolean, far: number): [number, number] {
  for (let r = 20; r <= far; r += 20) for (let a = 0; a < 32; a++) {
    const x = camp.x + r * Math.cos(a * Math.PI / 16), z = camp.z + r * Math.sin(a * Math.PI / 16);
    if (ok(x, z)) return [x, z];
  }
  throw new Error(`no such place within ${far} m of the camp`);
}
const round = (ok: (x: number, z: number) => boolean, x: number, z: number, r: number, step: number) => [[1, 0], [-1, 0], [0, 1], [0, -1]].every(([dx, dz]) => { for (let d = step; d <= r; d += step) if (!ok(x + dx * d, z + dz * d)) return false; return true; });
const dry = (x: number, z: number) => { const [l, w] = surfaceAt(x, z, SEED, out); return l > w + 0.3; };
const level = (x: number, z: number) => slope(x, z, SEED) < 0.05;
const clear = (x: number, z: number, r: number) => !trunksNear(x, z, SEED, [], false).some((t) => Math.hypot(t.x - x, t.z - z) < r);
/** Level dry ground of kind k, 20 m round, no trunk within 25 m. */
const field = (k: number, far: number): [number, number] => along((x, z) => groundKind(x, z, SEED) === k && level(x, z) && round((a, b) => groundKind(a, b, SEED) === k && level(a, b) && dry(a, b), x, z, 20, 4) && clear(x, z, 25), far);
const frozen = (x: number, z: number) => { const [l, w] = surfaceAt(x, z, SEED, out); return w > l + 0.5 && lastIce(); };
/** A frozen lake (ice 20 m round), level snow, level earth. */
const PLACES = [along((x, z) => frozen(x, z) && round(frozen, x, z, 20, 2), 12000), field(SNOW, 12000), field(EARTH, 4000)];
const NAMES = ['ice', 'snow', 'earth'];

/** A session at (x, z), its land the engine's ground (as the game's window worker samples it). */
async function at(x: number, z: number): Promise<{ ses: PhysicsSession; run(n: number, each?: () => void): Promise<void> }> {
  resetRocks();
  const y = G(x, z);
  const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(G, x0, z0, n, s, oy), x, y, z);
  const run = async (n: number, each?: () => void) => {
    for (let i = 0; i < n; i++) {
      ses.frame(DT, x, y, z);
      for (const r of freeRocks()) if ((r.state === 'flying' || r.state === 'rolling') && ses.stepRock(r, DT) === 'water') dropRock(r);
      each?.();
      await Promise.resolve();
    }
  };
  await run(30);
  expect(ses.world.windowHolds(x, z)).toBe(true);
  return { ses, run };
}
/** A cart made at (x, z) facing +x, settled on its wheels 4 s; its parts. */
async function cartAt(x: number, z: number) {
  const s = await at(x, z);
  expect(s.ses.cart({ x: x - 2.4, y: G(x - 2.4, z) + PLAYER.groundBias, z, yaw: Math.PI / 2 })).toBe(true);
  const parts = s.ses.carted;
  await s.run(240);
  return { ...s, parts, deck: parts[0], board: parts[5] };
}
const shove = (parts: readonly RockBody[], vx: number, vz: number) => { for (const b of parts) { b.state = 'rolling'; b.vx = vx; b.vz = vz; b.vy = 0; b.still = 0; } };
const upright = (b: RockBody) => 1 - 2 * (b.qx * b.qx + b.qz * b.qz);

/** Where the land falls steadily at `lo` to `hi` (within 0.03 over 3 m either way down its fall line), dry ground of kind k all along, no trunk within 8 m: the place, its slope and its way down. */
function slopeOf(k: number, lo: number, hi: number, far: number) {
  const e = 0.5, fall = (x: number, z: number) => { const gx = (G(x + e, z) - G(x - e, z)) / (2 * e), gz = (G(x, z + e) - G(x, z - e)) / (2 * e), s = Math.hypot(gx, gz); return { s, fx: -gx / s, fz: -gz / s }; };
  const [x, z] = along((x, z) => {
    if (groundKind(x, z, SEED) !== k || !dry(x, z) || !clear(x, z, 8)) return false;
    const { s, fx, fz } = fall(x, z);
    return s >= lo && s <= hi && [-3, -1.5, 1.5, 3].every((d) => { const px = x + fx * d, pz = z + fz * d; return Math.abs(fall(px, pz).s - s) <= 0.03 && groundKind(px, pz, SEED) === k && dry(px, pz); });
  }, far);
  return { x, z, ...fall(x, z) };
}

test('braked on a snowy slope of 0.28 a cart slides down it on locked wheels; on earth as steep it holds', async () => {
  const moved: number[] = [], at_: string[] = [];
  for (const k of [SNOW, EARTH]) {
    const p = slopeOf(k, 0.26, 0.3, 12000);
    const { ses, run } = await at(p.x, p.z);
    // (made facing down it, its hand brake on)
    expect(ses.cart({ x: p.x - p.fx * 2.4, y: G(p.x - p.fx * 2.4, p.z - p.fz * 2.4) + PLAYER.groundBias, z: p.z - p.fz * 2.4, yaw: Math.atan2(p.fx, p.fz) })).toBe(true);
    expect(ses.braked).toBe(true);
    const deck = ses.carted[0];
    await run(60);
    const x0 = deck.x, z0 = deck.z;
    await run(600);
    moved.push(Math.hypot(deck.x - x0, deck.z - z0));
    at_.push(`${GROUND[k].name} ${p.s.toFixed(3)} ${Math.hypot(p.x - camp.x, p.z - camp.z).toFixed(0)} m from the camp`);
    ses.dispose();
  }
  console.log(`braked, made facing down a slope (${at_.join('; ')}): ${moved[0].toFixed(4)} m on snow in 10 s, ${moved[1].toFixed(4)} m on earth`);
  expect(moved[0]).toBeGreaterThan(1);
  expect(moved[1]).toBeLessThan(0.01);
}, 120000);

test('a cart shoved sideways at 2 m/s slides across snow and ice, where on earth its tyres stop it', async () => {
  const slid: number[] = [];
  for (const [x, z] of PLACES) {
    const { ses, run, parts, deck } = await cartAt(x, z);
    const z0 = deck.z;
    let up = 1;
    shove(parts, 0, 2);
    await run(600, () => { up = Math.min(up, upright(deck)); });
    slid.push(deck.z - z0);
    expect(up).toBeGreaterThan(0.9);
    ses.dispose();
  }
  console.log(`shoved sideways at 2 m/s: ${slid.map((d, i) => `${d.toFixed(2)} m on ${NAMES[i]}`).join(', ')}`);
  expect(slid[2]).toBeLessThan(0.6);
  expect(slid[1]).toBeGreaterThan(2 * slid[2]);
  expect(slid[0]).toBeGreaterThan(3 * slid[1]);
}, 90000);

test('braked, a cart shoved along at 3 m/s skids farther on snow and much farther on ice than on earth', async () => {
  const skid: number[] = [];
  for (const [x, z] of PLACES) {
    const { ses, run, parts, deck, board } = await cartAt(x, z);
    // (the action key from beside its board)
    expect(ses.pull({ x: board.x, y: board.y, z: board.z - 0.9, yaw: 0 })).toBe(true);
    expect(ses.braked).toBe(true);
    await run(60);
    const x0 = deck.x;
    shove(parts, 3, 0);
    await run(600);
    skid.push(deck.x - x0);
    ses.dispose();
  }
  console.log(`braked, shoved along at 3 m/s: ${skid.map((d, i) => `${d.toFixed(2)} m on ${NAMES[i]}`).join(', ')} (ground friction ${GROUND.map((g) => `${g.name} ${g.friction}`).join(', ')})`);
  expect(skid[2]).toBeLessThan(1.2);
  expect(skid[1]).toBeGreaterThan(2 * skid[2]);
  expect(skid[0]).toBeGreaterThan(3 * skid[1]);
}, 90000);

type Walker = { x: number; y: number; z: number; vx: number; vz: number; yaw: number };
const heading = (b: RockBody) => Math.atan2(2 * (b.qx * b.qz + b.qw * b.qy), 1 - 2 * (b.qx * b.qx + b.qy * b.qy));
const wrap = (a: number) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));
/** n frames of the walker going at (vx, vz) m/s on the engine's ground (facing that way if `face`), every frame `each`. */
async function walk(ses: PhysicsSession, h: Walker, n: number, vx = 0, vz = 0, face = true, each?: () => void): Promise<void> {
  for (let i = 0; i < n; i++) {
    h.x += vx * DT; h.z += vz * DT; h.vx = vx; h.vz = vz;
    if (face && (vx || vz)) h.yaw = Math.atan2(vx, vz);
    h.y = G(h.x, h.z) + PLAYER.groundBias;
    ses.frame(DT, h.x, h.y, h.z, h);
    for (const b of freeRocks()) if (b.state === 'flying' || b.state === 'rolling') ses.stepRock(b, DT);
    each?.();
    if (i % 30 === 0) await Promise.resolve();
  }
}
/** A cart at rest at (x, z) taken by its shafts by a walker 0.7 m beyond its board, facing away from it; the way from its deck to its board (sx, sz). */
async function inHand(x: number, z: number) {
  const s = await cartAt(x, z), { ses, deck, board } = s, d = Math.hypot(board.x - deck.x, board.z - deck.z), sx = (board.x - deck.x) / d, sz = (board.z - deck.z) / d;
  const h: Walker = { x: board.x + sx * 0.7, y: 0, z: board.z + sz * 0.7, vx: 0, vz: 0, yaw: Math.atan2(sx, sz) };
  await walk(ses, h, 10);
  expect(ses.haul(h)).toBe(true);
  return { ...s, h, sx, sz, yaw: heading(deck) };
}

test('held by its shafts on snow and ice as on earth: pulled, walked back toward it and jostled aside, it goes back in line and turns square again', async () => {
  const rows: string[] = [];
  for (const [i, [x, z]] of PLACES.entries()) {
    const { ses, deck, board, h, sx, sz, yaw } = await inHand(x, z);
    // (1 s away from it, then 2 s back toward it, at 1.25 m/s)
    await walk(ses, h, 60, sx * 1.25, sz * 1.25);
    const from = deck.x * sx + deck.z * sz;
    await walk(ses, h, 120, -sx * 1.25, -sz * 1.25);
    const went = from - (deck.x * sx + deck.z * sz), off0 = wrap(heading(deck) - yaw);
    // (jostled 0.3 m to the side in 0.25 s as it is pushed, facing on, then on straight 5 s)
    await walk(ses, h, 15, -sx * 1.25 + sz * 1.2, -sz * 1.25 - sx * 1.2, false);
    let worst = 0;
    await walk(ses, h, 300, -sx * 1.25, -sz * 1.25, true, () => { worst = Math.max(worst, Math.abs(wrap(heading(deck) - yaw))); });
    const end = Math.abs(wrap(heading(deck) - yaw)), aside = (board.x - h.x) * sz - (board.z - h.z) * sx;
    rows.push(`${NAMES[i]}: back ${went.toFixed(2)} m, heading off ${off0.toFixed(3)} rad; jostled, at most ${worst.toFixed(3)}, ${end.toFixed(3)} at the end, the board ${aside.toFixed(3)} m aside, in hand ${ses.hauling}`);
    expect(ses.hauling).toBe(true);
    expect(went).toBeGreaterThan(2);
    expect(worst).toBeLessThan(0.5);
    expect(end).toBeLessThan(0.05);
    ses.dispose();
  }
  console.log(`by its shafts: ${rows.join('; ')}`);
}, 120000);

test('held by its shafts on snow and ice as on earth: pulled round a bend of 4 m it turns after the walker, upright', async () => {
  const rows: string[] = [];
  for (const [i, [x, z]] of PLACES.entries()) {
    const { ses, deck, h, sx, sz, yaw } = await inHand(x, z);
    const a0 = Math.atan2(sx, sz);
    let low = 1;
    // (1 s away from it, then a quarter circle of 4 m to the right in 3 s, then 0.5 s on, at 2 m/s)
    await walk(ses, h, 60, sx * 2, sz * 2);
    for (let k = 0; k < 180; k++) { const a = a0 + (Math.PI / 2) * (k / 180); await walk(ses, h, 1, Math.sin(a) * 2, Math.cos(a) * 2, true, () => { low = Math.min(low, upright(deck)); }); }
    await walk(ses, h, 30, Math.sin(a0 + Math.PI / 2) * 2, Math.cos(a0 + Math.PI / 2) * 2);
    const turned = wrap(heading(deck) - yaw);
    rows.push(`${NAMES[i]} ${(turned * 180 / Math.PI).toFixed(1)}° (upright at least ${low.toFixed(3)}, in hand ${ses.hauling})`);
    expect(Math.abs(Math.abs(turned) - Math.PI / 2)).toBeLessThan(0.6);
    expect(low).toBeGreaterThan(0.9);
    expect(ses.hauling).toBe(true);
    ses.dispose();
  }
  console.log(`pulled round a bend by its shafts it turned: ${rows.join(', ')}`);
}, 120000);
