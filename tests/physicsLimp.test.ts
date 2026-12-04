/**
 * The limp body in the engine (docs/PHYSICS.md, "The limp body"): the thrown hero as twelve capsules on joints with
 * the limits of a body (knees and elbows hinges, hips, shoulders and neck swing-twist cones), so it bends as a body
 * does and shoves what it lands among.
 */
import { beforeAll, expect, test } from 'bun:test';
import { elevation, waterLevel } from '../src/lib/terrainMath';
import { DEFAULT_SEED as SEED, PLAYER } from '../src/lib/constants';
import { CombatWorld, createCombatInput } from '../src/lib/combat/world';
import { harmFoe, spawnCamp } from '../src/lib/combat/foes';
import { freeRocks, resetRocks } from '../src/lib/rocks/field';
import { trunksNear } from '../src/lib/forest/collision';
import { PHYS, PhysicsWorld, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';
import { LimpBody } from '../src/lib/physics/limp';
import { Ragdoll, RAG_N } from '../src/lib/hero/ragdoll';
import { createHeroRig, updateHeroRig, J as JOINT } from '../src/lib/hero/rig';
import { createHeroState } from '../src/lib/hero/locomotion';

const DT = PHYS.dt, E = (x: number, z: number) => elevation(x, z, SEED, 0);
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

/** A standing hero's joints (hero-local, y from the feet), facing +z. */
const pose = (() => { const rig = createHeroRig(); updateHeroRig(rig, createHeroState(0, 0, 0, SEED), 1 / 60); return rig.local; })();
const BONES: [number, number][] = [
  [JOINT.pelvis, JOINT.chest], [JOINT.chest, JOINT.head],
  [JOINT.chest, JOINT.shoulderL], [JOINT.shoulderL, JOINT.elbowL], [JOINT.elbowL, JOINT.handL],
  [JOINT.chest, JOINT.shoulderR], [JOINT.shoulderR, JOINT.elbowR], [JOINT.elbowR, JOINT.handR],
  [JOINT.pelvis, JOINT.hipL], [JOINT.hipL, JOINT.kneeL], [JOINT.kneeL, JOINT.ankleL], [JOINT.ankleL, JOINT.toeL],
  [JOINT.pelvis, JOINT.hipR], [JOINT.hipR, JOINT.kneeR], [JOINT.kneeR, JOINT.ankleR], [JOINT.ankleR, JOINT.toeR],
];
const sub = (p: Float64Array, a: number, b: number) => [p[3 * a] - p[3 * b], p[3 * a + 1] - p[3 * b + 1], p[3 * a + 2] - p[3 * b + 2]];
const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: number[]) => Math.sqrt(dot(a, a));
/** The knee's bend (deg): 0 straight, more as the shin folds back under the thigh, below 0 bent the wrong way (forward, about the hips' line). */
function bend(p: Float64Array, hip: number, knee: number, ankle: number): number {
  const t = sub(p, knee, hip), s = sub(p, ankle, knee), side = sub(p, JOINT.hipR, JOINT.hipL);
  const c = [t[1] * s[2] - t[2] * s[1], t[2] * s[0] - t[0] * s[2], t[0] * s[1] - t[1] * s[0]];
  return Math.atan2(dot(c, side) / len(side), dot(t, s)) * 180 / Math.PI;
}
const fastest = (v: Float64Array) => { let m = 0; for (let i = 0; i < v.length; i += 3) m = Math.max(m, Math.hypot(v[i], v[i + 1], v[i + 2])); return m; };

test('thrown on a floor: the knees never bend the wrong way or past a fold, the bones keep their length, nothing goes through the floor, and it comes to rest', () => {
  const w = new PhysicsWorld(J, PLAYER.gravity);
  w.addBox(40, 0.5, 40, 0, -0.5, 0, 'static');
  const p = new Float64Array(RAG_N * 3), v = new Float64Array(RAG_N * 3);
  for (let j = 0; j < RAG_N; j++) {
    p[3 * j] = pose[3 * j]; p[3 * j + 1] = pose[3 * j + 1] + 0.05; p[3 * j + 2] = pose[3 * j + 2];
    // (the upper body thrown harder than the legs, as the game throws it: it goes head over heels)
    const k = p[3 * j + 1] > 1 ? 1.4 : 0.8;
    v[3 * j] = 0.5; v[3 * j + 1] = 4; v[3 * j + 2] = 7 * k;
  }
  const rest = BONES.map(([a, b]) => len(sub(p, a, b)));
  const L = new LimpBody(w);
  expect(L.begin(p, v)).toBe(true);
  let lo = Infinity, hi = -Infinity, stretch = 0, under = Infinity, still = 0, at = -1;
  for (let k = 0; k < 60 * 5 && at < 0; k++) {
    w.advance(DT);
    L.read(p, v);
    for (const [h, n, a] of [[JOINT.hipL, JOINT.kneeL, JOINT.ankleL], [JOINT.hipR, JOINT.kneeR, JOINT.ankleR]]) {
      const b = bend(p, h, n, a); lo = Math.min(lo, b); hi = Math.max(hi, b);
    }
    BONES.forEach(([a, b], i) => { stretch = Math.max(stretch, Math.abs(len(sub(p, a, b)) - rest[i])); });
    for (let j = 0; j < RAG_N; j++) under = Math.min(under, p[3 * j + 1]);
    still = fastest(v) < 0.45 ? still + DT : 0;
    if (still > 0.35) at = (k + 1) * DT;
  }
  console.log(`limp on a floor: knees ${lo.toFixed(1)}°..${hi.toFixed(1)}°, bones within ${(stretch * 100).toFixed(1)} cm, lowest point ${under.toFixed(3)} m, at rest after ${at.toFixed(2)} s, ${p[3 * JOINT.pelvis + 2].toFixed(2)} m on`);
  expect(lo).toBeGreaterThan(-10);
  expect(hi).toBeLessThan(160);
  expect(stretch).toBeLessThan(0.03);
  expect(under).toBeGreaterThan(-0.01);
  expect(at).toBeGreaterThan(0);
  expect(at).toBeLessThan(3.5);
  // (it went on the way it was thrown)
  expect(p[3 * JOINT.pelvis + 2]).toBeGreaterThan(1);
  L.dispose();
  expect(w.count).toBe(1);
  w.dispose();
});

/** The fold at the hips (deg): 0 with the thighs on the torso's line, more as the body folds there (the more folded leg). */
function fold(p: Float64Array): number {
  const u = sub(p, JOINT.chest, JOINT.pelvis);
  return Math.max(...[[JOINT.hipL, JOINT.kneeL], [JOINT.hipR, JOINT.kneeR]].map(([h, k]) => {
    const d = sub(p, h, k);
    return Math.acos(Math.max(-1, Math.min(1, dot(u, d) / (len(u) * len(d))))) * 180 / Math.PI;
  }));
}
/** The 17 points in the torso's frame: the pelvis the origin, up to the chest, across the hips. */
function framed(p: Float64Array): number[] {
  const o = [p[3 * JOINT.pelvis], p[3 * JOINT.pelvis + 1], p[3 * JOINT.pelvis + 2]], u = sub(p, JOINT.chest, JOINT.pelvis), lu = len(u);
  for (let i = 0; i < 3; i++) u[i] /= lu;
  const s = sub(p, JOINT.hipR, JOINT.hipL), k = dot(s, u);
  for (let i = 0; i < 3; i++) s[i] -= u[i] * k;
  const ls = len(s);
  for (let i = 0; i < 3; i++) s[i] /= ls;
  const f = [u[1] * s[2] - u[2] * s[1], u[2] * s[0] - u[0] * s[2], u[0] * s[1] - u[1] * s[0]], r: number[] = [];
  for (let j = 0; j < RAG_N; j++) { const d = [p[3 * j] - o[0], p[3 * j + 1] - o[1], p[3 * j + 2] - o[2]]; r.push(dot(d, s), dot(d, u), dot(d, f)); }
  return r;
}
/** How far (m, the root mean square of the 17 points) the body's shape is from another's. */
const unlike = (a: number[], b: number[]) => { let q = 0; for (let i = 0; i < a.length; i++) q += (a[i] - b[i]) ** 2; return Math.sqrt(q / RAG_N); };
type Fall = { fold: number; shape: number; stretch: number; under: number; at: number; asleep: boolean };
/** A standing hero on a floor set moving at `vel` (from each point's height), 4 s: with its muscles' tone (tense) or not. */
function fall(vel: (y: number) => [number, number, number], tense: boolean): Fall {
  const w = new PhysicsWorld(J, PLAYER.gravity);
  w.addBox(40, 0.5, 40, 0, -0.5, 0, 'static');
  const p = new Float64Array(RAG_N * 3), v = new Float64Array(RAG_N * 3);
  for (let j = 0; j < RAG_N; j++) { p[3 * j] = pose[3 * j]; p[3 * j + 1] = pose[3 * j + 1] + 0.02; p[3 * j + 2] = pose[3 * j + 2]; v.set(vel(p[3 * j + 1]), 3 * j); }
  const rest = BONES.map(([a, b]) => len(sub(p, a, b))), start = framed(p), L = new LimpBody(w);
  expect(L.begin(p, v)).toBe(true);
  const r: Fall = { fold: 0, shape: 0, stretch: 0, under: Infinity, at: -1, asleep: false };
  let still = 0;
  for (let k = 1; k <= 60 * 4; k++) {
    w.advance(DT, tense ? () => L.tense(DT) : undefined);
    L.read(p, v);
    if (k * DT <= 0.3) { r.fold = Math.max(r.fold, fold(p)); r.shape = Math.max(r.shape, unlike(framed(p), start)); }
    BONES.forEach(([a, b], i) => { r.stretch = Math.max(r.stretch, Math.abs(len(sub(p, a, b)) - rest[i])); });
    for (let j = 0; j < RAG_N; j++) r.under = Math.min(r.under, p[3 * j + 1]);
    still = fastest(v) < 0.45 ? still + DT : 0;
    if (still > 0.35 && r.at < 0) r.at = k * DT;
  }
  // (the floor is body 0, the twelve parts 1 to 12)
  r.asleep = Array.from({ length: 12 }, (_, i) => w.isActive(i + 1)).every((a) => !a);
  L.dispose(); w.dispose();
  return r;
}
/** The upper body thrown harder than the legs, so it goes head over heels (as the game does, if far more gently). */
const THROWN = (y: number): [number, number, number] => [0.5, 4, 7 * (y > 1 ? 1.4 : 0.8)];

test('with its muscles\' tone a thrown body goes head over heels whole, not folded at the hips in the air as a limp one, then lies still and sleeps', () => {
  const limp = fall(THROWN, false), tone = fall(THROWN, true);
  console.log(`thrown: folded at the hips at most ${limp.fold.toFixed(0)}° limp, ${tone.fold.toFixed(0)}° with tone in the first 0.3 s; its shape ${(limp.shape * 100).toFixed(1)} and ${(tone.shape * 100).toFixed(1)} cm off its start; with tone bones within ${(tone.stretch * 100).toFixed(1)} cm, lowest point ${tone.under.toFixed(3)} m, at rest after ${tone.at.toFixed(2)} s (limp ${limp.at.toFixed(2)}), asleep ${tone.asleep} (limp ${limp.asleep})`);
  expect(limp.fold).toBeGreaterThan(60);
  expect(tone.fold).toBeLessThan(35);
  expect(tone.stretch).toBeLessThan(0.03);
  expect(tone.under).toBeGreaterThan(-0.01);
  expect(tone.at).toBeGreaterThan(0);
  expect(tone.at).toBeLessThan(limp.at + 0.1);
  expect(tone.asleep).toBe(true);
});

test('with its muscles\' tone a body knocked flat, or struck down from the side, keeps its shape better as it falls', () => {
  for (const [what, vel] of [['knocked flat', (y: number) => [0, 0.3, -3.2 * y / 1.7]], ['struck from the side', (y: number) => [2.6 * y / 1.7, 0.4, 0]]] as const) {
    const limp = fall(vel as (y: number) => [number, number, number], false), tone = fall(vel as (y: number) => [number, number, number], true);
    console.log(`${what}: its shape ${(limp.shape * 100).toFixed(1)} cm off its start limp, ${(tone.shape * 100).toFixed(1)} with tone in the first 0.3 s; at rest after ${limp.at.toFixed(2)} and ${tone.at.toFixed(2)} s; with tone asleep ${tone.asleep}`);
    expect(tone.shape).toBeLessThan(limp.shape - 0.02);
    expect(tone.at).toBeGreaterThan(0);
    expect(tone.asleep).toBe(true);
  }
});

test('the limp body begun again leaves no bodies or joints of the first behind', () => {
  const w = new PhysicsWorld(J, PLAYER.gravity), p = new Float64Array(RAG_N * 3), v = new Float64Array(RAG_N * 3);
  for (let j = 0; j < RAG_N * 3; j++) p[j] = pose[j] + (j % 3 === 1 ? 2 : 0);
  const L = new LimpBody(w);
  // (after a first step: the engine sets up its step's buffers once)
  L.begin(p, v); w.advance(DT);
  const n = w.count, mem = w.memoryUsed();
  for (let i = 0; i < 20; i++) { L.begin(p, v); w.advance(DT); }
  expect(w.count).toBe(n);
  expect(w.memoryUsed() - mem).toBeLessThan(64 * 1024);
  L.dispose();
  L.dispose();
  expect(w.count).toBe(0);
  w.dispose();
});

// ---- in the game's world ----
const camp = spawnCamp(SEED)!;
/** Level dry ground near the camp, with no trunk within 4 m of the 8 m along +YAW from it. */
const F = (() => {
  for (let r = 20; r <= 600; r += 10) for (let k = 0; k < 24; k++) {
    const a = k * Math.PI / 12, x = camp.x + Math.sin(a) * r, z = camp.z + Math.cos(a) * r;
    let worst = 0;
    for (let i = -6; i <= 6; i += 1.5) for (let j = -6; j <= 6; j += 1.5) worst = Math.max(worst, Math.abs(E(x + i, z + j) - E(x, z)));
    if (worst > 0.1 || E(x, z) < waterLevel(x, z, SEED) + 0.5) continue;
    const trunks = trunksNear(x, z, SEED, [], false);
    for (let q = 0; q < 8; q++) {
      const yaw = q * Math.PI / 4, s = Math.sin(yaw), c = Math.cos(yaw);
      if (trunks.every((t) => { const u = (t.x - x) * s + (t.z - z) * c, v = (t.x - x) * c - (t.z - z) * s; return u < -4 || u > 10 || Math.abs(v) > 4; })) return { x, z, y: E(x, z), yaw };
    }
  }
  throw new Error('no level open ground within 600 m of the camp');
})();
const SX = Math.sin(F.yaw), CZ = Math.cos(F.yaw);
async function step(ses: PhysicsSession, x: number, y: number, z: number): Promise<void> {
  ses.frame(DT, x, y, z);
  const free = freeRocks();
  for (let k = free.length - 1; k >= 0; k--) if (free[k].state === 'flying' || free[k].state === 'rolling') ses.stepRock(free[k], DT);
  await Promise.resolve();
}
async function scene(): Promise<PhysicsSession> {
  resetRocks();
  const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), F.x, F.y, F.z);
  for (let i = 0; i < 60; i++) await step(ses, F.x, F.y, F.z);
  return ses;
}

test('thrown into a crate the limp body shoves it; the engine’s bodies are there while it flies and gone after', async () => {
  const ses = await scene();
  expect(ses.conjure({ x: F.x, y: F.y + PLAYER.groundBias, z: F.z, yaw: F.yaw })).toBe(true);
  const c = ses.conjured!;
  for (let i = 0; i < 600 && (i < 5 || c.state !== 'loose'); i++) await step(ses, F.x, F.y, F.z);
  expect(c.state).toBe('loose');
  const cx = c.x, cz = c.z;
  // (from 1.2 m before the crate, square at it: from further its tumble lifts its legs over)
  const x0 = c.x - SX * 1.2, z0 = c.z - CZ * 1.2, R = new Ragdoll();
  R.start(pose, x0, E(x0, z0) + PLAYER.groundBias, z0, F.yaw, SX * 8, 2, CZ * 8, DT);
  let limp = false, shove = 0;
  for (let k = 0; k < 400 && !R.settled; k++) {
    const px = R.p[3 * JOINT.pelvis], py = R.p[3 * JOINT.pelvis + 1], pz = R.p[3 * JOINT.pelvis + 2], y = E(px, pz);
    await step(ses, px, py, pz);
    R.step(DT, { x: px, z: pz, y, gx: (E(px + 0.5, pz) - y) / 0.5, gz: (E(px, pz + 0.5) - y) / 0.5 }, ses.solids);
    limp ||= ses.limping;
    shove = Math.max(shove, (c.x - cx) * SX + (c.z - cz) * CZ);
  }
  expect(R.settled).toBe(true);
  for (let i = 0; i < 120; i++) await step(ses, c.x, c.y, c.z);
  // (the crate is 512 kg, the body 99: 8 m/s of it slides the crate a few cm; the Verlet body, a ghost to it, none)
  console.log(`thrown at a crate 1.2 m off at 8 m/s: the crate slid ${(shove * 100).toFixed(1)} cm on at most`);
  expect(limp).toBe(true);
  expect(shove).toBeGreaterThan(0.03);
  // (no longer asked for: the session takes them away)
  expect(ses.limping).toBe(false);
  ses.dispose();
});

test('in the game: thrown, the hero is the engine’s limp body till it gets up, then the bodies are gone', async () => {
  const ses = await scene();
  const s = createHeroState(F.x, F.z, F.yaw, SEED), w = new CombatWorld(s, SEED), inp = createCombatInput(), rig = createHeroRig();
  w.campsOn = false;
  w.rockPhysics = ses;
  updateHeroRig(rig, s, DT, w.pose);
  w.heroLocal = rig.local;
  w.throwHero(SX * 7, 4, CZ * 7, rig.local);
  expect(w.act).toBe('thrown');
  const acts = new Set<string>();
  let limp = 0, frames = 0;
  for (let k = 0; k < 60 * 8 && w.act !== 'idle'; k++) {
    w.step(DT, inp); updateHeroRig(rig, w.hero, w.heroDt, w.pose); acts.add(w.act);
    if (w.act === 'thrown') { frames++; if (ses.limping) limp++; }
    await Promise.resolve();
  }
  console.log(`thrown in the game: ${limp} of ${frames} thrown frames the engine's body`);
  expect([...acts]).toContain('rising');
  expect(w.act).toBe('idle');
  // (all but the first, which makes it)
  expect(limp).toBeGreaterThanOrEqual(frames - 1);
  expect(ses.limping).toBe(false);
  // (it went the way it was thrown)
  expect((s.x - F.x) * SX + (s.z - F.z) * CZ).toBeGreaterThan(1.5);
  ses.dispose();
});

test('in the game: two foes slain as the hero is thrown lie limp, each its own engine body, drawn from it; gone with the corpses', async () => {
  const ses = await scene();
  const s = createHeroState(F.x, F.z, F.yaw, SEED), w = new CombatWorld(s, SEED), inp = createCombatInput(), rig = createHeroRig();
  w.campsOn = false;
  w.rockPhysics = ses;
  // (two foes 4 m ahead, 1.5 m either side, facing the hero; a few frames to stand them in their rigs)
  const foes = [-1, 1].map((side) => w.spawnFoe(0, F.x + SX * 4 + CZ * side * 1.5, F.z + CZ * 4 - SX * side * 1.5, F.yaw + Math.PI)!);
  for (const f of foes) { f.roused = true; f.mind = 'stun'; f.t = -1e3; }
  for (let k = 0; k < 10; k++) { w.step(DT, inp); await Promise.resolve(); }
  const at = foes.map((f) => (f.body.x - F.x) * SX + (f.body.z - F.z) * CZ);
  for (const f of foes) expect(harmFoe(f, 999, F.x, F.z, 6, false)).toBe(true);
  updateHeroRig(rig, s, DT, w.pose);
  w.heroLocal = rig.local;
  w.throwHero(-SX * 5, 3, -CZ * 5, rig.local);
  let most = 0, drawn = 0, frames = 0;
  const far = [0, 0];
  for (let k = 0; k < 60 * 8 && (foes.some((f) => f.live) || w.act !== 'idle'); k++) {
    w.step(DT, inp); updateHeroRig(rig, w.hero, w.heroDt, w.pose);
    // (the world steps the engine: CombatWorld.stepStones)
    await Promise.resolve();
    most = Math.max(most, ses.limpCount);
    foes.forEach((f, i) => {
      if (!f.live) return;
      frames++;
      // (drawn from its body: the rig's pelvis is the limp body's)
      const R = f.pose.rag, P = 3 * JOINT.pelvis, L = f.rig.local, b = f.body, yaw = b.yaw + f.rig.spin;
      const x = b.x + Math.cos(yaw) * L[P] + Math.sin(yaw) * L[P + 2], z = b.z - Math.sin(yaw) * L[P] + Math.cos(yaw) * L[P + 2];
      if (R && f.pose.ragW === 1 && Math.hypot(x - R[P], z - R[P + 2]) < 0.05) drawn++;
      far[i] = Math.max(far[i], (f.body.x - F.x) * SX + (f.body.z - F.z) * CZ - at[i]);
    });
  }
  console.log(`two foes slain, the hero thrown: at most ${most} engine bodies; foes drawn limp ${drawn} of ${frames} frames, knocked on ${far.map((d) => d.toFixed(2)).join(', ')} m`);
  expect(most).toBe(3);
  expect(foes.every((f) => !f.live)).toBe(true);
  expect(drawn).toBeGreaterThanOrEqual(frames - 4);
  // (flung at the blow's knock, 6 m/s: a few metres, not twice as far)
  for (const d of far) { expect(d).toBeGreaterThan(0.5); expect(d).toBeLessThan(6); }
  for (let i = 0; i < 12; i++) await step(ses, s.x, s.y, s.z);
  expect(ses.limpCount).toBe(0);
  ses.dispose();
});

test('in the game: a foe knocked flat goes limp, is handed back to its rig without a jump, and gets up', async () => {
  const ses = await scene();
  const s = createHeroState(F.x, F.z, F.yaw, SEED), w = new CombatWorld(s, SEED), inp = createCombatInput();
  w.campsOn = false;
  w.rockPhysics = ses;
  const f = w.spawnFoe(0, F.x + SX * 4, F.z + CZ * 4, F.yaw + Math.PI)!;
  f.roused = true; f.mind = 'stun'; f.t = -1e3;
  for (let k = 0; k < 10; k++) { w.step(DT, inp); await Promise.resolve(); }
  const at = (f.body.x - F.x) * SX + (f.body.z - F.z) * CZ;
  harmFoe(f, 1, F.x, F.z, 6, true);
  // (read through a call: TypeScript still thinks it 'stun', as set above)
  const mind = (): string => f.mind;
  expect(mind()).toBe('down');
  const pelvis = () => {
    const P = 3 * JOINT.pelvis, L = f.rig.local, b = f.body, yaw = b.yaw + f.rig.spin;
    return [b.x + Math.cos(yaw) * L[P] + Math.sin(yaw) * L[P + 2], b.y + L[P + 1], b.z - Math.sin(yaw) * L[P] + Math.cos(yaw) * L[P + 2]];
  };
  let last: number[] | null = null, jump = 0, limp = 0, most = 0, lyingLimp = 0, lay: number[] | null = null, handed = Infinity;
  for (let k = 0; k < 60 * 3 && mind() === 'down'; k++) {
    w.step(DT, inp);
    await Promise.resolve();
    most = Math.max(most, ses.limpCount);
    if (f.pose.ragW === 1) limp++;
    // (still limp when it starts getting up: it would rise from where its rig lay, not its body)
    if (f.pose.act !== 'down' && f.pose.ragW > 0) lyingLimp++;
    const p = pelvis();
    // (the first frame takes it from its standing rig; after that the drawn pelvis moves as a body does)
    if (last && limp > 1) jump = Math.max(jump, Math.hypot(p[0] - last[0], p[1] - last[1], p[2] - last[2]));
    last = p;
    // (where the body last lay, and how far from it the rig lies once it has the body back)
    if (f.pose.ragW === 1) lay = p;
    else if (lay && f.pose.ragW === 0 && handed === Infinity) handed = Math.hypot(p[0] - lay[0], p[2] - lay[2]);
  }
  const on = (f.body.x - F.x) * SX + (f.body.z - F.z) * CZ - at;
  console.log(`knocked flat: limp ${limp} frames on ${most} engine body, knocked on ${on.toFixed(2)} m, drawn pelvis moved at most ${(jump * 100).toFixed(1)} cm a frame, lying ${(handed * 100).toFixed(1)} cm from where the body lay once handed back`);
  expect(f.live).toBe(true);
  expect(mind()).not.toBe('down');
  expect(most).toBe(1);
  expect(limp).toBeGreaterThan(20);
  expect(lyingLimp).toBe(0);
  expect(on).toBeGreaterThan(0.5);
  expect(jump).toBeLessThan(0.25);
  expect(handed).toBeLessThan(0.4);
  for (let i = 0; i < 12; i++) { w.step(DT, inp); await Promise.resolve(); }
  expect(ses.limpCount).toBe(0);
  ses.dispose();
});
