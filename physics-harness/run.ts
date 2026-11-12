/**
 * The experiments of THRESHOLDS.md, each on one engine: `bun run.ts <engine> <experiment> [seed]` prints one JSON
 * object a line. Engines: jolt8, jolt16, jolt16e, jolt16t, jolt16te, rapier, rapiere, rapiert (8, 16: bits a height
 * sample; e: the engine's internal-edge fix on; t: more solver passes, Jolt 20 velocity + 4 position, Rapier 8).
 * The land is the game's own elevation(), imported unmodified.
 */
import { elevation } from '../src/lib/terrainMath';
import { DEFAULT_SEED, PLAYER, SPAWN } from '../src/lib/constants';
import { createJolt } from './jolt';
import { createRapier } from './rapier';
import type { Sim } from './sim';

const G = PLAYER.gravity, DT = 1 / 60;
const N = Number(process.env.N ?? 64);          // samples a side of a tile
const CCD = process.env.CCD !== '0';            // continuous collision on the bodies of perf and window (CCD=0: off)
const [engine = 'jolt8', exp = 'ground', seedArg] = process.argv.slice(2);
const seed = seedArg ? Number(seedArg) : DEFAULT_SEED;
const P = new Float64Array(3), V = new Float64Array(3);

async function make(): Promise<Sim> {
  if (engine === 'jolt8') return createJolt({ bits: 8 });
  if (engine === 'jolt16') return createJolt({ bits: 16 });
  if (engine === 'jolt16e') return createJolt({ bits: 16, edgeFix: true });
  if (engine === 'jolt16t') return createJolt({ bits: 16, velSteps: 20, posSteps: 4 });
  if (engine === 'jolt16te') return createJolt({ bits: 16, velSteps: 20, posSteps: 4, edgeFix: true });
  if (engine === 'rapiert') return createRapier({ iters: 8 });
  if (engine === 'rapier') return createRapier();
  if (engine === 'rapiere') return createRapier({ edgeFix: true });
  throw new Error(`engine ${engine}`);
}

const emit = (o: object) => console.log(JSON.stringify({ exp, engine, seed, n: N, ...o }));
const r3 = (v: number) => Math.round(v * 1e5) / 1e5;
function stats(a: number[]) {
  const s = a.filter((v) => v === v).sort((x, y) => x - y), at = (p: number) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return s.length ? { n: s.length, p50: r3(at(0.5)), p99: r3(at(0.99)), max: r3(s[s.length - 1]) } : { n: 0 };
}
function rng(a: number) {
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const E = (x: number, z: number) => elevation(x, z, seed, 0);
const slope = (x: number, z: number) => Math.hypot(E(x + 0.25, z) - E(x - 0.25, z), E(x, z + 0.25) - E(x, z - 0.25)) / 0.5;
function sample(x0: number, z0: number, s: number): Float64Array {
  const h = new Float64Array(N * N);
  for (let zi = 0; zi < N; zi++) for (let xi = 0; xi < N; xi++) h[zi * N + xi] = E(x0 + xi * s, z0 + zi * s);
  return h;
}
const snap = (v: number, s: number) => Math.round(v / s) * s;

/** The spawn, the steepest 30 m within 3 km of it, and a place 32 km out. */
function sites(): { name: string; x: number; z: number }[] {
  let best = -1, bx = 0, bz = 0;
  for (let i = -20; i <= 20; i++) for (let j = -20; j <= 20; j++) {
    const x = SPAWN.x + i * 150, z = SPAWN.z + j * 150;
    let m = 0;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) m += slope(x + a * 10, z + b * 10);
    if (m > best) { best = m; bx = x; bz = z; }
  }
  return [{ name: 'spawn', x: SPAWN.x, z: SPAWN.z }, { name: 'steep', x: bx, z: bz }, { name: 'far32km', x: 32000, z: -32000 }];
}

/** G1, G2: what the collider is against the land it was sampled from. */
function ground(sim: Sim) {
  for (const site of sites()) for (const s of [0.25, 0.5, 1]) {
    const span = (N - 1) * s, x0 = snap(site.x - span / 2, s), z0 = snap(site.z - span / 2, s);
    const t = performance.now();
    const h = sample(x0, z0, s);
    const sampling = (performance.now() - t) * 1000 / (N * N);
    let lo = Infinity, hi = -Infinity;
    for (const v of h) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    sim.world(G, site.x, Math.round(h[(N >> 1) * N + (N >> 1)]), site.z);
    sim.addTile(x0, z0, N, s, h);
    sim.step(DT);
    const top = hi + 5, reach = hi - lo + 10;
    const g1: number[] = [], gentle: number[] = [], all: number[] = [];
    let miss = 0;
    for (let zi = 1; zi < N - 1; zi++) for (let xi = 1; xi < N - 1; xi++) {
      const y = sim.rayDown(x0 + xi * s, top, z0 + zi * s, reach);
      if (y !== y) miss++; else g1.push(Math.abs(y - h[zi * N + xi]));
    }
    const rnd = rng(12345);
    let miss2 = 0;
    for (let k = 0; k < 10000; k++) {
      const x = x0 + s + rnd() * (span - 2 * s), z = z0 + s + rnd() * (span - 2 * s);
      const y = sim.rayDown(x, top, z, reach);
      if (y !== y) { miss2++; continue; }
      const e = Math.abs(y - E(x, z));
      all.push(e);
      if (slope(x, z) < 1) gentle.push(e);
    }
    emit({ site: site.name, s, relief: r3(hi - lo), sampling_us: r3(sampling), g1: stats(g1), g1miss: miss, gentle: stats(gentle), all: stats(all), g2miss: miss2 });
  }
}

/** G3: the engine's own cost to take a tile in and to drop it (the heights already sampled). */
function tilecost(sim: Sim) {
  const s = 0.5, span = (N - 1) * s, x0 = snap(SPAWN.x, s), z0 = snap(SPAWN.z, s), count = 200;
  const hs: Float64Array[] = [];
  for (let i = 0; i < count; i++) hs.push(sample(x0 + i * span, z0, s));
  sim.world(G, SPAWN.x, Math.round(hs[0][0]), SPAWN.z);
  sim.addSphere(0.25, x0, hs[0][0] + 3, z0, { dynamic: true });
  const add: number[] = [], rem: number[] = [], first: number[] = [], live: number[] = [];
  for (let i = 0; i < count; i++) {
    let t = performance.now();
    live.push(sim.addTile(x0 + i * span, z0, N, s, hs[i]));
    add.push(performance.now() - t);
    t = performance.now();
    sim.step(DT);
    first.push(performance.now() - t);
    if (live.length > 9) {
      t = performance.now();
      sim.removeTile(live.shift()!);
      rem.push(performance.now() - t);
    }
  }
  emit({ s, add_ms: stats(add.slice(20)), stepAfter_ms: stats(first.slice(20)), remove_ms: stats(rem.slice(20)) });
}

/** G4: a box sliding and a ball rolling over level ground: a plane, one tile, and the seam of two tiles. */
function seam(sim: Sim) {
  const s = 0.5, span = (N - 1) * s, flat = new Float64Array(N * N);
  for (const ground of ['plane', 'one', 'two', 'joined'] as const) for (const kind of ['box', 'ball'] as const) {
    if (ground === 'joined' && !sim.addTilesJoined) continue;
    sim.world(G);
    if (ground === 'joined') sim.addTilesJoined!([{ x0: -span, z0: -span / 2, h: flat }, { x0: 0, z0: -span / 2, h: flat }], N, s);
    else if (ground === 'plane') sim.addBox(40, 0.5, 40, 0, -0.5, 0, { dynamic: false });
    else if (ground === 'one') sim.addTile(-span / 2, -span / 2, N, s, flat);
    else { sim.addTile(-span, -span / 2, N, s, flat); sim.addTile(0, -span / 2, N, s, flat); }
    const b = kind === 'box' ? sim.addBox(0.25, 0.25, 0.25, -0.6, 0.25, 0.13, { dynamic: true, vel: [5, 0, 0] })
      : sim.addSphere(0.25, -3, 0.25, 0.13, { dynamic: true, vel: [5, 0, 0] });
    let bump = 0, side = 0;
    for (let i = 0; i < (kind === 'box' ? 60 : 120); i++) {
      sim.step(DT);
      sim.pos(b, P);
      bump = Math.max(bump, Math.abs(P[1] - 0.25));
      side = Math.max(side, Math.abs(P[2] - 0.13));
    }
    sim.vel(b, V);
    emit({ ground, kind, endX: r3(P[0]), endVx: r3(V[0]), bump: r3(bump), side: r3(side) });
  }
}

/** C1–C5: scenes whose answers are worked out by hand. */
function closed(sim: Sim) {
  // C1 free fall, 1 s
  sim.world(G);
  let b = sim.addSphere(0.2, 0, 100, 0, { dynamic: true });
  for (let i = 0; i < 60; i++) sim.step(DT);
  const fell = 100 - sim.pos(b, P)[1];
  emit({ test: 'C1 fall', fell: r3(fell), exact: r3(0.5 * G), bound: r3(G * DT / 2 + 0.001), pass: Math.abs(fell - 0.5 * G) <= G * DT / 2 + 0.001 });

  // C2 a block on a ramp turned θ about z: friction 0.5 holds it under 26.6°
  for (const deg of [20, 35]) {
    const th = deg * Math.PI / 180, nx = -Math.sin(th), ny = Math.cos(th);
    const rot: [number, number, number, number] = [0, 0, Math.sin(th / 2), Math.cos(th / 2)];
    sim.world(G);
    sim.addBox(60, 0.5, 20, 0, 0, 0, { dynamic: false, rot });
    b = sim.addBox(0.25, 0.25, 0.25, nx * 0.75 + Math.cos(th) * 40, ny * 0.75 + Math.sin(th) * 40, 0, { dynamic: true, rot, noSleep: true });
    const down = (p: Float64Array) => -(p[0] * Math.cos(th) + p[1] * Math.sin(th));
    const d: number[] = [];
    for (let i = 0; i <= 300; i++) { if (i % 30 === 0) d.push(down(sim.pos(b, P))); sim.step(DT); }
    if (deg === 20) {
      const drift = Math.abs(d[10] - d[1]);
      emit({ test: 'C2 holds at 20°', drift: r3(drift), pass: drift <= 0.01 });
    } else {
      const a = (d[4] - d[2]) / 1.5, exact = G * (Math.sin(th) - 0.5 * Math.cos(th)); // d(2 s) − d(1 s) = 1.5 a
      emit({ test: 'C2 slides at 35°', a: r3(a), exact: r3(exact), off: r3(a / exact - 1), pass: Math.abs(a / exact - 1) <= 0.05 });
    }
  }

  // C3 pendulum: 2 m, let go 5° off
  {
    const L = 2, a0 = 5 * Math.PI / 180;
    sim.world(G);
    b = sim.addSphere(0.1, L * Math.sin(a0), 10 - L * Math.cos(a0), 0, { dynamic: true, noSleep: true });
    sim.pendulum(b, 0, 10, 0);
    const cross: number[] = [];
    let prev = sim.pos(b, P)[0];
    for (let i = 1; i <= 900; i++) {
      sim.step(DT);
      const x = sim.pos(b, P)[0];
      if (prev > 0 && x <= 0) cross.push((i - 1 + prev / (prev - x)) * DT);
      prev = x;
    }
    const T = (cross[cross.length - 1] - cross[0]) / (cross.length - 1), exact = 2 * Math.PI * Math.sqrt(L / G);
    emit({ test: 'C3 pendulum', T: r3(T), exact: r3(exact), off: r3(T / exact - 1), swings: cross.length, pass: Math.abs(T / exact - 1) <= 0.01 });
  }

  // C4 ten boxes stacked, 10 s
  {
    sim.world(G);
    sim.addBox(10, 0.5, 10, 0, -0.5, 0, { dynamic: false });
    const ids: number[] = [];
    for (let i = 0; i < 10; i++) ids.push(sim.addBox(0.25, 0.25, 0.25, 0, 0.25 + 0.5 * i, 0, { dynamic: true }));
    for (let i = 0; i < 600; i++) sim.step(DT);
    sim.pos(ids[9], P); sim.vel(ids[9], V);
    const off = Math.hypot(P[0], P[1] - 4.75, P[2]), speed = Math.hypot(V[0], V[1], V[2]);
    emit({ test: 'C4 stack of 10', off: r3(off), speed: r3(speed), pass: off <= 0.02 && speed < 0.02 });
  }

  // C5 a small ball at 80 m/s onto the land
  for (const ccd of [true, false]) {
    const s = 0.5, span = (N - 1) * s, x0 = snap(SPAWN.x - span / 2, s), z0 = snap(SPAWN.z - span / 2, s), h = sample(x0, z0, s);
    const cx = x0 + span / 2 + 0.11, cz = z0 + span / 2 + 0.07, e = E(cx, cz);
    sim.world(G, SPAWN.x, Math.round(e), SPAWN.z);
    sim.addTile(x0, z0, N, s, h);
    b = sim.addSphere(0.15, cx, e + 20, cz, { dynamic: true, ccd, vel: [3, -80, 0] });
    let low = Infinity;
    for (let i = 0; i < 120; i++) { sim.step(DT); sim.pos(b, P); low = Math.min(low, P[1] - E(P[0], P[2])); }
    emit({ test: `C5 80 m/s ball, ccd ${ccd ? 'on' : 'off'}`, lowest: r3(low), pass: low >= -0.02 });
  }
}

/** P1, P2: the step with `count` boxes and balls dropped on the land round the spawn (nine tiles). */
function perf(sim: Sim, count: number) {
  const s = 0.5, span = (N - 1) * s, x0 = snap(SPAWN.x - span / 2, s), z0 = snap(SPAWN.z - span / 2, s);
  sim.world(G, SPAWN.x, Math.round(E(SPAWN.x, SPAWN.z)), SPAWN.z);
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) sim.addTile(x0 + i * span, z0 + j * span, N, s, sample(x0 + i * span, z0 + j * span, s));
  const rnd = rng(777), half = count > 200 ? 14 : 10, ids: number[] = [];
  for (let k = 0; k < count; k++) {
    const x = SPAWN.x + (rnd() * 2 - 1) * half, z = SPAWN.z + (rnd() * 2 - 1) * half, y = E(x, z) + 1 + rnd() * (count > 200 ? 30 : 6);
    ids.push(k & 1 ? sim.addBox(0.25, 0.25, 0.25, x, y, z, { dynamic: true, damping: 0.05, ccd: CCD }) : sim.addSphere(0.25, x, y, z, { dynamic: true, damping: 0.05, ccd: CCD }));
  }
  const t: number[] = [];
  for (let i = 0; i < 600; i++) { const a = performance.now(); sim.step(DT); t.push(performance.now() - a); }
  // under: below the land while still over the tiles (fallen through); left: rolled off the edge of the tiles
  let under = 0, left = 0;
  const lo = x0 - span, hi = x0 + 2 * span, zlo = z0 - span, zhi = z0 + 2 * span;
  for (const id of ids) {
    sim.pos(id, P);
    if (P[0] < lo || P[0] > hi || P[2] < zlo || P[2] > zhi) left++;
    else if (P[1] - E(P[0], P[2]) < -0.3) under++;
  }
  emit({ count, ccd: CCD, step_ms: stats(t), mean_ms: r3(t.reduce((a, v) => a + v, 0) / t.length), first60: stats(t.slice(0, 60)), last300: stats(t.slice(300)), under, left });
}

/**
 * The shipping shape of the land: one window of N samples that follows the player, swapped in place. 100 bodies and a
 * stack of five come to rest on it; then the window moves 16 m and back twenty times. What a swap costs, and whether
 * anything at rest on ground both windows share is disturbed.
 */
function windowSwap(sim: Sim, awake: boolean) {
  const s = 0.5, span = (N - 1) * s, ax = snap(SPAWN.x - span / 2, s), az = snap(SPAWN.z - span / 2, s), bx = ax + 16;
  const ha = sample(ax, az, s), hb = sample(bx, az, s);
  sim.world(G, SPAWN.x, Math.round(E(SPAWN.x, SPAWN.z)), SPAWN.z);
  const w = sim.addWindow(ax, az, N, s, ha);
  const rnd = rng(777), ids: number[] = [];
  for (let k = 0; k < 100; k++) {
    const x = SPAWN.x + 8 + (rnd() * 2 - 1) * 8, z = SPAWN.z + (rnd() * 2 - 1) * 10, y = E(x, z) + 1 + rnd() * 6;
    ids.push(k & 1 ? sim.addBox(0.25, 0.25, 0.25, x, y, z, { dynamic: true, damping: 0.05, ccd: CCD, noSleep: awake }) : sim.addSphere(0.25, x, y, z, { dynamic: true, damping: 0.05, ccd: CCD, noSleep: awake }));
  }
  let fx = SPAWN.x + 8, fz = SPAWN.z, flat = Infinity;
  for (let i = -6; i <= 6; i++) for (let j = -6; j <= 6; j++) { const sl = slope(SPAWN.x + 8 + i, SPAWN.z + j); if (sl < flat) { flat = sl; fx = SPAWN.x + 8 + i; fz = SPAWN.z + j; } }
  for (let i = 0; i < 5; i++) ids.push(sim.addBox(0.25, 0.25, 0.25, fx, E(fx, fz) + 0.26 + 0.5 * i, fz, { dynamic: true, ccd: CCD, noSleep: awake }));
  const t: number[] = [];
  for (let i = 0; i < 900; i++) { const a = performance.now(); sim.step(DT); t.push(performance.now() - a); }
  const read = () => { const o: number[] = []; for (const id of ids) { sim.pos(id, P); o.push(P[0], P[1], P[2]); } return o; };
  const before = read(), swap: number[] = [], after: number[] = [];
  // the bodies to watch: at rest now, on ground both windows hold (2 m in from their shared edges)
  const still = ids.map((id, k) => { sim.vel(id, V); const x = before[3 * k], z = before[3 * k + 2]; return Math.hypot(V[0], V[1], V[2]) < 0.01 && x > bx + 2 && x < ax + span - 2 && z > az + 2 && z < az + span - 2; });
  let moved = 0;
  for (let k = 0; k < 20; k++) {
    const a = performance.now();
    if (k & 1) sim.moveWindow(w, ax, az, N, s, ha); else sim.moveWindow(w, bx, az, N, s, hb);
    swap.push(performance.now() - a);
    for (let i = 0; i < 30; i++) { const c = performance.now(); sim.step(DT); if (i === 0) after.push(performance.now() - c); }
    const now = read();
    for (let i = 0; i < now.length; i++) if (still[Math.floor(i / 3)]) moved = Math.max(moved, Math.abs(now[i] - before[i]));
  }
  sim.pos(ids[ids.length - 1], P);
  const stackTop = P[1] - (E(fx, fz) + 2.25);
  emit({ awake, ccd: CCD, slopeUnderStack: r3(flat), watched: still.filter(Boolean).length, stackTopOff: r3(stackTop), step_ms: stats(t), settled_ms: stats(t.slice(600)), swap_ms: stats(swap), stepAfterSwap_ms: stats(after), movedBySwaps: r3(moved) });
}

/** P3: a box at rest far out, simulated in coordinates relative to a nearby origin and in absolute ones. */
function far(sim: Sim) {
  for (const dist of [32000, 1e6]) for (const mode of ['relative', 'absolute'] as const) {
    const s = 0.5, span = (N - 1) * s;
    let cx = dist, cz = -dist, bestSlope = Infinity;
    for (let i = 0; i < 400; i++) { const x = dist + (i % 20) * 7, z = -dist + Math.floor(i / 20) * 7, sl = slope(x, z); if (sl < bestSlope) { bestSlope = sl; cx = x; cz = z; } }
    const x0 = snap(cx - span / 2, s), z0 = snap(cz - span / 2, s), e = E(cx, cz);
    if (mode === 'relative') sim.world(G, snap(cx, 64), Math.round(e), snap(cz, 64)); else sim.world(G);
    sim.addTile(x0, z0, N, s, sample(x0, z0, s));
    const b = sim.addBox(0.25, 0.25, 0.25, cx, e + 0.3, cz, { dynamic: true, noSleep: true });
    const ys: number[] = [], xs: number[] = [];
    for (let i = 0; i < 300; i++) { sim.step(DT); if (i >= 180) { sim.pos(b, P); ys.push(P[1]); xs.push(P[0]); } }
    const mean = (a: number[]) => a.reduce((p, v) => p + v, 0) / a.length, dev = (a: number[]) => { const m = mean(a); return Math.max(...a.map((v) => Math.abs(v - m))); };
    // a body drifting at 0.1 m/s with no gravity: how far it gets in a second (0.1 m when positions are fine enough)
    if (mode === 'relative') sim.world(0, snap(cx, 64), Math.round(e), snap(cz, 64)); else sim.world(0);
    const c = sim.addSphere(0.2, cx, e + 5, cz, { dynamic: true, noSleep: true, vel: [0.1, 0, 0] });
    for (let i = 0; i < 60; i++) sim.step(DT);
    const crept = sim.pos(c, P)[0] - cx;
    emit({ dist, mode, slope: r3(bestSlope), jitterY: r3(dev(ys)), driftX: r3(Math.abs(xs[xs.length - 1] - xs[0])), restError: r3(mean(ys) - 0.25 - E(mean(xs), cz)), crept: r3(crept) });
  }
}

/** M1: memory over 2,000 tiles taken in and dropped. */
function mem(sim: Sim) {
  const s = 0.5, span = (N - 1) * s, x0 = snap(SPAWN.x - span / 2, s), z0 = snap(SPAWN.z - span / 2, s), h = sample(x0, z0, s);
  sim.world(G, SPAWN.x, Math.round(h[0]), SPAWN.z);
  const cycle = () => { const t = sim.addTile(x0, z0, N, s, h); sim.step(DT); sim.removeTile(t); };
  for (let i = 0; i < 50; i++) cycle();
  const before = sim.memory();
  for (let i = 0; i < 2000; i++) cycle();
  const after = sim.memory();
  emit({ before, after, growth: after - before, perCycle: r3((after - before) / 2000) });
}

/** S1: the state of 100 bodies saved and put back. */
function snapshot(sim: Sim) {
  sim.world(G);
  sim.addBox(30, 0.5, 30, 0, -0.5, 0, { dynamic: false });
  const rnd = rng(99), ids: number[] = [];
  for (let k = 0; k < 100; k++) ids.push(sim.addBox(0.25, 0.25, 0.25, (rnd() * 2 - 1) * 6, 1 + rnd() * 8, (rnd() * 2 - 1) * 6, { dynamic: true, noSleep: true }));
  for (let i = 0; i < 120; i++) sim.step(DT);
  const save: number[] = [], rest: number[] = [];
  let st: unknown = null;
  for (let i = 0; i < 50; i++) { const t = performance.now(); st = sim.save(); save.push(performance.now() - t); }
  const read = () => { const o: number[] = []; for (const id of ids) { sim.pos(id, P); o.push(P[0], P[1], P[2]); } return o; };
  for (let i = 0; i < 60; i++) sim.step(DT);
  const a = read();
  for (let i = 0; i < 50; i++) { const t = performance.now(); sim.restore(st); rest.push(performance.now() - t); }
  for (let i = 0; i < 60; i++) sim.step(DT);
  const b = read();
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff = Math.max(diff, Math.abs(a[i] - b[i]));
  const bytes = st instanceof Uint8Array ? st.length : NaN;
  emit({ save_ms: stats(save), restore_ms: stats(rest), bytes, replayDiff: diff });
}

const sim = await make();
if (exp === 'ground') ground(sim);
else if (exp === 'tilecost') tilecost(sim);
else if (exp === 'seam') seam(sim);
else if (exp === 'closed') closed(sim);
else if (exp === 'perf100') perf(sim, 100);
else if (exp === 'perf1000') perf(sim, 1000);
else if (exp === 'far') far(sim);
else if (exp === 'window') windowSwap(sim, false);
else if (exp === 'windowAwake') windowSwap(sim, true);
else if (exp === 'mem') mem(sim);
else if (exp === 'snap') snapshot(sim);
else throw new Error(`experiment ${exp}`);
