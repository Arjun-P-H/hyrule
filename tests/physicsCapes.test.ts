/**
 * Capes (docs/PHYSICS.md, "Capes"): a caped armor's cape as the engine's skinned cloth, hung from its wearer's torso,
 * streaming out behind as it runs, kept off its back, drawn on the wearer as it stands when drawn.
 */
import { beforeAll, expect, test } from 'bun:test';
import { elevation } from '../src/lib/terrainMath';
import { DEFAULT_SEED as SEED, HERO, PLAYER } from '../src/lib/constants';
import { PHYS, PhysicsWorld, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';
import { breeze } from '../src/lib/physics/banners';
import { CAPE, Capes, capeShape, capesFrame, drawCape, wearCape } from '../src/lib/physics/capes';
import { HERO_UNIFORM } from '../src/lib/hero/rig';
import * as weapons from '../src/lib/combat/weapons';

// The armors' models by name: combat/weapons.ts ARMOR_MODEL where the armor's code is in the tree (so the numbers
// capes.ts keys by are checked against it), else those numbers, so this builds and runs without it.
const MODELS = { none: 0, emberhide: 1, frostscale: 2, duskplate: 3, aether: 4, storm: 5, terra: 6, tide: 7, sky: 8, shadowveil: 9, radiant: 10, abyssal: 11 };
const A: typeof MODELS = 'ARMOR_MODEL' in weapons ? (weapons.ARMOR_MODEL as typeof MODELS) : MODELS;

const DT = PHYS.dt, N = CAPE.nx * CAPE.ny, E = (x: number, z: number) => elevation(x, z, SEED, 0);
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

/** A hero block (packHeroUniforms' layout, relative to a camera at the origin) of armor `model`, its pelvis at (x, y, z), facing (sin yaw, 0, cos yaw). */
function block(model: number, x: number, y: number, z: number, yaw: number, out: Float32Array = new Float32Array(HERO_UNIFORM.length)): Float32Array {
  const s = Math.sin(yaw), c = Math.cos(yaw), t = HERO_UNIFORM.torso;
  out[0] = x; out[1] = y; out[2] = z;
  out.set([c, 0, -s, 0, 1, 0, s, 0, c], t);
  out[HERO_UNIFORM.bound] = x; out[HERO_UNIFORM.bound + 1] = y; out[HERO_UNIFORM.bound + 2] = z; out[HERO_UNIFORM.bound + 3] = 1.2;
  out[HERO_UNIFORM.dress + 3] = model;
  return out;
}
/** World point i of `pts` in the wearer's torso frame (right, up, forward from the pelvis). */
function local(b: Float32Array, pts: Float64Array, i: number): [number, number, number] {
  const t = HERO_UNIFORM.torso, dx = pts[3 * i] - b[0], dy = pts[3 * i + 1] - b[1], dz = pts[3 * i + 2] - b[2];
  return [b[t] * dx + b[t + 1] * dy + b[t + 2] * dz, b[t + 3] * dx + b[t + 4] * dy + b[t + 5] * dz, b[t + 6] * dx + b[t + 7] * dy + b[t + 8] * dz];
}
/** The farthest point of row `r` (or all rows) from where it hangs from (capeShape) about its wearer. */
function offShape(b: Float32Array, pts: Float64Array, model: number, rows: number = CAPE.ny): number {
  const S = capeShape(model)!;
  let m = 0;
  for (let i = 0; i < CAPE.nx * rows; i++) { const L = local(b, pts, i); m = Math.max(m, Math.hypot(L[0] - S[3 * i], L[1] - S[3 * i + 1], L[2] - S[3 * i + 2])); }
  return m;
}
/** How far the hem's middle stands out behind the top's middle from straight down (°). */
function flare(b: Float32Array, pts: Float64Array): number {
  const mid = (CAPE.nx - 1) / 2, top = local(b, pts, mid), hem = local(b, pts, (CAPE.ny - 1) * CAPE.nx + mid);
  return Math.atan2(top[2] - hem[2], top[1] - hem[1]) * 180 / Math.PI;
}
/** The most any edge of the grid is stretched over its length in capeShape (a share). */
function stretch(pts: Float64Array, model: number): number {
  const S = capeShape(model)!, d = (a: ArrayLike<number>, i: number, j: number) => Math.hypot(a[3 * i] - a[3 * j], a[3 * i + 1] - a[3 * j + 1], a[3 * i + 2] - a[3 * j + 2]);
  let m = 0;
  for (let r = 0; r < CAPE.ny; r++) for (let k = 0; k < CAPE.nx; k++) {
    const i = r * CAPE.nx + k;
    if (k + 1 < CAPE.nx) m = Math.max(m, d(pts, i, i + 1) / d(S, i, i + 1) - 1);
    if (r + 1 < CAPE.ny) m = Math.max(m, d(pts, i, i + CAPE.nx) / d(S, i, i + CAPE.nx) - 1);
  }
  return m;
}
/** How far (m) any point within the torso's width is in front of 0.13 m behind its middle: into its back. */
function intoBack(b: Float32Array, pts: Float64Array): number {
  let m = -Infinity;
  for (let i = CAPE.nx; i < N; i++) { const L = local(b, pts, i); if (Math.abs(L[0]) < 0.12 && L[1] < 0.37 && L[1] > -0.4) m = Math.max(m, L[2] + 0.13); }
  return m;
}

/** A world with nothing in it but capes, run as the game runs: the engine's steps, then the draw. */
function capeWorld() {
  const w = new PhysicsWorld(J, PLAYER.gravity), capes = new Capes(w, breeze), pts = new Float64Array(N * 3);
  return {
    w, capes, pts,
    /** One frame of `dt` s: the engine's steps (about the first wearer), then each block drawn: whether its cape is cloth. */
    frame(dt: number, blocks: Float32Array[]): boolean[] {
      capes.frame(blocks[0]?.[0] ?? 0, blocks[0]?.[2] ?? 0);
      w.advance(dt, () => capes.step(DT));
      capes.after();
      const worn = blocks.map((b) => wearCape(b, 0, 0, 0));
      capesFrame();
      return worn;
    },
    done() { capes.dispose(); w.dispose(); for (let k = 0; k < 8; k++) capesFrame(); },
  };
}

test('the caped armors each wear a cape the shape the hero shader drew; the others none', () => {
  for (const m of [A.none, A.emberhide, A.frostscale, A.duskplate, A.terra, A.sky, A.radiant, A.abyssal]) expect(capeShape(m)).toBeNull();
  const hem = { [A.aether]: -0.33, [A.storm]: -0.3, [A.tide]: -0.05, [A.shadowveil]: -0.3 };
  for (const [m, y] of Object.entries(hem)) {
    const S = capeShape(+m)!;
    expect(S.length).toBe(N * 3);
    for (let k = 0; k < CAPE.nx; k++) { expect(S[3 * k + 1]).toBeCloseTo(0.37, 5); expect(S[3 * ((CAPE.ny - 1) * CAPE.nx + k) + 1]).toBeCloseTo(y, 5); }
  }
  // (Shadowveil's a wider cloak, 0.05 m more each side, hung 0.05 m further back)
  const st = capeShape(A.storm)!, sv = capeShape(A.shadowveil)!;
  expect(sv[3 * (CAPE.nx - 1)] - st[3 * (CAPE.nx - 1)]).toBeCloseTo(0.05, 5);
  expect(sv[3 * 2 + 2] - st[3 * 2 + 2]).toBeCloseTo(-0.05, 5);
});

test('standing still the cape hangs behind from the shoulders, drawn on them, off the back, unstretched', () => {
  const W = capeWorld(), b = block(A.aether, 0, 0, 0, 0.4);
  let worn: boolean[] = [];
  for (let k = 0; k < 180; k++) worn = W.frame(DT, [b]);
  expect(worn[0]).toBe(true);
  expect(drawCape(b, W.pts)).toBe(true);
  const top = offShape(b, W.pts, A.aether, 1), hem = local(b, W.pts, N - 3), into = intoBack(b, W.pts), s = stretch(W.pts, A.aether);
  console.log(`stood 3 s: its top row ${(top * 1000).toFixed(2)} mm off the shoulders, its hem ${hem[1].toFixed(3)} m down, ${(-hem[2]).toFixed(3)} m behind (the shader's ${0.354}), ${flare(b, W.pts).toFixed(1)}° out; into the back ${into.toFixed(3)} m; stretched ${(s * 100).toFixed(1)} %`);
  expect(top).toBeLessThan(1e-4);
  expect(hem[1]).toBeLessThan(-0.25);
  expect(into).toBeLessThan(0);
  expect(s).toBeLessThan(0.03);
  W.done();
});

test('running the cape streams out behind, more the faster, and stays on the shoulders, off the back, unstretched', () => {
  const run = (v: number) => {
    const W = capeWorld(), b = block(A.storm, 0, 0, 0, 0), out: number[] = [];
    let into = -Infinity, s = 0, top = 0;
    for (let k = 0; k < 120; k++) {
      block(A.storm, 0, 0, v * k * DT, 0, b);
      W.frame(DT, [b]);
      expect(drawCape(b, W.pts)).toBe(k > 0);
      if (k < 60 || !drawCape(b, W.pts)) continue;
      out.push(flare(b, W.pts)); into = Math.max(into, intoBack(b, W.pts)); s = Math.max(s, stretch(W.pts, A.storm)); top = Math.max(top, offShape(b, W.pts, A.storm, 1));
    }
    W.done();
    out.sort((p, q) => p - q);
    return { flare: out[out.length >> 1], into, s, top };
  };
  const walk = run(HERO.walkSpeed), jog = run(HERO.runSpeed), dash = run(HERO.sprintSpeed);
  console.log(`out behind (the median of its second second): walking ${walk.flare.toFixed(1)}°, running ${jog.flare.toFixed(1)}°, sprinting ${dash.flare.toFixed(1)}°; its top row at most ${(Math.max(walk.top, jog.top, dash.top) * 1000).toFixed(2)} mm off; into the back at most ${Math.max(walk.into, jog.into, dash.into).toFixed(3)} m; stretched ${(Math.max(walk.s, jog.s, dash.s) * 100).toFixed(1)} %`);
  expect(walk.flare).toBeLessThan(jog.flare);
  expect(jog.flare).toBeLessThan(dash.flare);
  expect(jog.flare).toBeGreaterThan(25);
  expect(dash.flare).toBeLessThan(85);
  for (const r of [walk, jog, dash]) { expect(r.top).toBeLessThan(1e-4); expect(r.into).toBeLessThan(0.01); expect(r.s).toBeLessThan(0.05); }
});

/** Block `out` running along z (at z) at t s, its torso bobbing `bob` m, twisting `twist` rad at 1.5 strides a second, leaned `lean` rad forward. */
function runner(model: number, z: number, t: number, bob: number, twist: number, lean: number, out: Float32Array): Float32Array {
  const ph = t * 2 * Math.PI * 1.5, T = HERO_UNIFORM.torso, cl = Math.cos(lean), sl = Math.sin(lean);
  block(model, 0, bob * Math.abs(Math.sin(ph)), z, twist * Math.sin(ph), out);
  const u = [out[T + 3], out[T + 4], out[T + 5]], f = [out[T + 6], out[T + 7], out[T + 8]];
  for (let i = 0; i < 3; i++) { out[T + 3 + i] = u[i] * cl + f[i] * sl; out[T + 6 + i] = f[i] * cl - u[i] * sl; }
  return out;
}

test('frames of 0.5 to 3 steps, as the game\'s, its wearer bobbing and twisting as it runs: as steady, off the back', () => {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (const v of [HERO.runSpeed, HERO.sprintSpeed]) {
    const W = capeWorld(), b = block(A.storm, 0, 0, 0, 0), out: number[] = [];
    let t = 0, into = -Infinity, s = 0, top = 0;
    for (let k = 0; k < 240; k++) {
      const dt = DT * (0.5 + 2.5 * rnd());
      t += dt;
      W.frame(dt, [runner(A.storm, v * t, t, 0.05, 0.15, 0.2, b)]);
      if (t < 1 || !drawCape(b, W.pts)) continue;
      out.push(flare(b, W.pts)); into = Math.max(into, intoBack(b, W.pts)); s = Math.max(s, stretch(W.pts, A.storm)); top = Math.max(top, offShape(b, W.pts, A.storm, 1));
    }
    W.done();
    out.sort((p, q) => p - q);
    console.log(`at ${v} m/s: out behind ${out[0].toFixed(0)}° to ${out[out.length - 1].toFixed(0)}° (median ${out[out.length >> 1].toFixed(0)}°), into the back at most ${into.toFixed(3)} m, stretched ${(s * 100).toFixed(1)} %, its top row ${(top * 1000).toFixed(2)} mm off`);
    expect(out[0]).toBeGreaterThan(0);
    expect(out[out.length - 1]).toBeLessThan(100);
    expect(into).toBeLessThan(0.01);
    expect(s).toBeLessThan(0.08);
    expect(top).toBeLessThan(1e-4);
  }
});

test('turned about in 0.4 s it swings round and does not go into the back', () => {
  const W = capeWorld(), b = block(A.shadowveil, 0, 0, 0, 0);
  for (let k = 0; k < 60; k++) W.frame(DT, [b]);
  let into = -Infinity, top = 0;
  for (let k = 0; k < 90; k++) {
    block(A.shadowveil, 0, 0, 0, Math.PI * Math.min(1, (k + 1) / 24), b);
    W.frame(DT, [b]);
    drawCape(b, W.pts);
    into = Math.max(into, intoBack(b, W.pts)); top = Math.max(top, offShape(b, W.pts, A.shadowveil, 1));
  }
  console.log(`turned about: into the back at most ${into.toFixed(3)} m, its top row at most ${(top * 1000).toFixed(2)} mm off`);
  expect(into).toBeLessThan(0.01);
  expect(top).toBeLessThan(1e-4);
  W.done();
});

test('drawn between the engine\'s steps it is on its wearer as it stands then; carried 30 m at once it hangs there at once', () => {
  const W = capeWorld(), b = block(A.tide, 5, 1, 5, 1);
  for (let k = 0; k < 60; k++) W.frame(DT, [b]);
  drawCape(b, W.pts);
  const before = W.pts.slice();
  // (a frame too short for a step: the drawn cape goes with the wearer, moved 0.1 m, whole)
  block(A.tide, 5.1, 1, 5, 1, b);
  W.frame(0.002, [b]);
  drawCape(b, W.pts);
  let moved = 0;
  for (let i = 0; i < N; i++) moved = Math.max(moved, Math.abs(W.pts[3 * i] - before[3 * i] - 0.1) + Math.abs(W.pts[3 * i + 1] - before[3 * i + 1]) + Math.abs(W.pts[3 * i + 2] - before[3 * i + 2]));
  const top = offShape(b, W.pts, A.tide, 1);
  block(A.tide, 35, 1, 5, 1, b);
  W.frame(DT, [b]);
  W.frame(DT, [b]);
  drawCape(b, W.pts);
  const far = offShape(b, W.pts, A.tide);
  console.log(`between steps: its top row ${(top * 1000).toFixed(2)} mm off, each point moved with the wearer within ${(moved * 1000).toFixed(2)} mm; carried 30 m: ${(far * 100).toFixed(2)} cm off its shape there`);
  expect(top).toBeLessThan(1e-4);
  expect(moved).toBeLessThan(1e-4);
  expect(far).toBeLessThan(0.02);
  W.done();
});

test('a cape only for the caped armors near the wearer, at most CAPE.most; out of view, or another armor, and it is gone', () => {
  const W = capeWorld(), me = block(A.aether, 0, 0, 0, 0), plain = block(A.terra, 1, 0, 0, 0), far = block(A.storm, CAPE.range + 5, 0, 0, 0);
  const crowd = Array.from({ length: CAPE.most + 2 }, (_, k) => block(A.storm, 2 + k, 0, 3, 0));
  let worn: boolean[] = [];
  for (let k = 0; k < 3; k++) worn = W.frame(DT, [me, plain, far, ...crowd]);
  console.log(`worn: me ${worn[0]}, another armor ${worn[1]}, ${CAPE.range + 5} m off ${worn[2]}, the crowd ${worn.slice(3).map(Number).join('')}; ${W.capes.count} capes`);
  expect(worn[0]).toBe(true);
  expect(worn[1]).toBe(false);
  expect(worn[2]).toBe(false);
  expect(worn.slice(3).filter(Boolean).length).toBe(CAPE.most - 1);
  expect(worn.slice(3, 3 + CAPE.most - 1).every(Boolean)).toBe(true);
  expect(W.capes.count).toBe(CAPE.most);
  // (the crowd gone from view: their capes go; Aether Core's taken off for Shadowveil's: a wider one)
  me[HERO_UNIFORM.dress + 3] = A.shadowveil;
  for (let k = 0; k < 6; k++) worn = W.frame(DT, [me]);
  drawCape(me, W.pts);
  expect(W.capes.count).toBe(1);
  expect(offShape(me, W.pts, A.shadowveil, 1)).toBeLessThan(1e-4);
  // (the draw sees it taken off first; the engine drops the cape on its next frame)
  me[HERO_UNIFORM.dress + 3] = A.terra;
  worn = W.frame(DT, [me]);
  expect(worn[0]).toBe(false);
  W.frame(DT, [me]);
  expect(W.capes.count).toBe(0);
  W.done();
});

test('the origin moved, a cape keeps its place; the world gone, no cape is drawn', () => {
  const W = capeWorld(), b = block(A.aether, 20, 3, -7, 2);
  for (let k = 0; k < 30; k++) W.frame(DT, [b]);
  drawCape(b, W.pts);
  const was = W.pts.slice();
  // (and stepped there: unmoved, it would hang from its shoulders hundreds of metres from where it was)
  W.w.rebase(512, 64, -512);
  W.frame(DT, [b]);
  drawCape(b, W.pts);
  let d = 0;
  for (let i = 0; i < N * 3; i++) d = Math.max(d, Math.abs(W.pts[i] - was[i]));
  console.log(`rebased: its points ${(d * 1000).toFixed(3)} mm off`);
  expect(d).toBeLessThan(0.02);
  W.capes.dispose();
  expect(wearCape(b, 0, 0, 0)).toBe(false);
  W.done();
});

test('in a game\'s physics session the hero\'s cape is cloth once the session has stepped, and not once it is gone', () => {
  const x = 30, z = 40, y = E(x, z) + 1, ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), x, y, z);
  const b = block(A.aether, 0, 1, 0, 0);
  wearCape(b, x, y, z); capesFrame();
  ses.frame(DT, x, y, z);
  const worn = wearCape(b, x, y, z); capesFrame();
  ses.dispose();
  const after = wearCape(b, x, y, z); capesFrame();
  expect(worn).toBe(true);
  expect(after).toBe(false);
});
