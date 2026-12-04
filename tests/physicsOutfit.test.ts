/**
 * The plain outfit (docs/PHYSICS.md, "The plain outfit"): the hero without armor wears a knee-length tunic whose skirt,
 * split front flap and short sleeves are the engine's skinned cloth, hung from its torso as draped over its legs and from
 * its arms, and
 * shoulder-length hair of 20 locks of the same cloth on its head; kept off the body and the eyes; drawn on the wearer as
 * it stands when drawn. The hero is the game's: its locomotion and rig, run on level ground.
 */
import { beforeAll, expect, test } from 'bun:test';
import { elevation, slope, waterLevel } from '../src/lib/terrainMath';
import { DEFAULT_SEED as SEED, PLAYER, SPAWN } from '../src/lib/constants';
import { PHYS, PhysicsWorld, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';
import { breeze } from '../src/lib/physics/banners';
import { CAPE, Capes, GARB, OUTFIT_KIND, capesFrame, clothOf, drawCape, drawGarb, wearGarb, type ClothPiece } from '../src/lib/physics/capes';
import { CHARACTERS } from '../src/lib/hero/characters';
import { FRAME, HAIR, LIMBS, OUTFIT, TUNIC, drape, type Garment } from '../src/lib/physics/outfit';
import { HERO_SHAPE } from '../src/lib/constants';
import { createHeroRig, updateHeroRig, packHeroUniforms, HERO_UNIFORM, J as JT } from '../src/lib/hero/rig';
import { createHeroState, updateHero, type HeroInput } from '../src/lib/hero/locomotion';

const DT = PHYS.dt, NT = TUNIC.cut.held.length, NH = HAIR.cut.held.length;
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

// (level open ground near the spawn: flat there and 12 m round it, dry)
const FLAT = (() => {
  for (let r = 0; r <= 2500; r += 4) for (let a = 0; a < 64; a++) {
    const x = SPAWN.x + r * Math.cos(a / 64 * 2 * Math.PI), z = SPAWN.z + r * Math.sin(a / 64 * 2 * Math.PI);
    if (slope(x, z, SEED) < 0.06 && elevation(x, z, SEED, 0) > waterLevel(x, z, SEED) + 2.9
      && [0, 1, 2, 3, 4, 5, 6, 7].every((k) => slope(x + 12 * Math.cos(k * Math.PI / 4), z + 12 * Math.sin(k * Math.PI / 4), SEED) < 0.08)) return [x, z];
  }
  throw new Error('no level ground');
})();
const input = (o: Partial<HeroInput> = {}): HeroInput => ({ forward: 0, strafe: 0, sprint: false, jump: false, sneak: false, camYaw: 0, ...o });

/** The game's hero on that ground, its rig, and its block (packHeroUniforms) about a camera where it starts. */
function hero(yaw = 0) {
  const s = createHeroState(FLAT[0], FLAT[1], yaw, SEED), r = createHeroRig(), b = new Float32Array(HERO_UNIFORM.length);
  const cam = [s.x, s.y, s.z];
  return {
    s, b, cam,
    step(dt: number, inp: HeroInput) { updateHero(s, inp, dt, SEED); updateHeroRig(r, s, dt); packHeroUniforms(r, s, cam[0], cam[1], cam[2], b); },
  };
}

/** A world with nothing in it but clothes, about the level ground (as the game keeps its origin by the hero), run as the game runs: the engine's steps, then the draw. */
function garbWorld() {
  const w = new PhysicsWorld(J, PLAYER.gravity, FLAT[0], elevation(FLAT[0], FLAT[1], SEED, 0), FLAT[1]), capes = new Capes(w, breeze);
  return {
    w, capes,
    /** One frame of `dt` s about the first block: the engine's steps, then each block drawn: which of its clothes are cloth. */
    frame(dt: number, blocks: Float32Array[], cam: number[]): number[] {
      capes.frame(blocks[0][0] + cam[0], blocks[0][2] + cam[2]);
      w.advance(dt, () => capes.step(DT));
      capes.after();
      const worn = blocks.map((b) => wearGarb(b, cam[0], cam[1], cam[2]));
      capesFrame();
      return worn;
    },
    done() { capes.dispose(); w.dispose(); for (let k = 0; k < 64; k++) capesFrame(); },
  };
}

/** Joint j of block b (world m). */
const joint = (b: Float32Array, cam: number[], j: number) => [b[3 * j] + cam[0], b[3 * j + 1] + cam[1], b[3 * j + 2] + cam[2]];
/** World point i of `pts` in the frame at `base` of block b (HERO_UNIFORM.torso about the pelvis, or .head about the head). */
function local(b: Float32Array, cam: number[], pts: Float64Array, i: number, base: number = HERO_UNIFORM.torso): number[] {
  const o = joint(b, cam, base === HERO_UNIFORM.torso ? JT.pelvis : JT.head), d = [pts[3 * i] - o[0], pts[3 * i + 1] - o[1], pts[3 * i + 2] - o[2]];
  return [0, 1, 2].map((c) => b[base + 3 * c] * d[0] + b[base + 3 * c + 1] * d[1] + b[base + 3 * c + 2] * d[2]);
}
/** How far point i of `pts` is inside the limb from joint a (radius ra) to joint e (radius re): below 0 outside. */
function into(b: Float32Array, cam: number[], pts: Float64Array, i: number, a: number, e: number, ra: number, re: number): number {
  const A = joint(b, cam, a), E = joint(b, cam, e), ae = [E[0] - A[0], E[1] - A[1], E[2] - A[2]], ap = [pts[3 * i] - A[0], pts[3 * i + 1] - A[1], pts[3 * i + 2] - A[2]];
  const t = Math.max(0, Math.min(1, (ap[0] * ae[0] + ap[1] * ae[1] + ap[2] * ae[2]) / (ae[0] ** 2 + ae[1] ** 2 + ae[2] ** 2)));
  return ra + (re - ra) * t - Math.hypot(ap[0] - t * ae[0], ap[1] - t * ae[1], ap[2] - t * ae[2]);
}
const SKIRT = TUNIC.pieces[0], FLAPS = [TUNIC.pieces[1], TUNIC.pieces[2]], SLEEVES = [TUNIC.pieces[3], TUNIC.pieces[4]];
/** The most any of the skirt's or flaps' points is inside a leg, or a sleeve's inside its upper arm (the hero shader's limbs). */
function intoLegs(b: Float32Array, cam: number[], tp: Float64Array): number {
  let m = -Infinity;
  for (let i = 0; i < SLEEVES[0].at; i++) {
    m = Math.max(m, into(b, cam, tp, i, JT.hipL, JT.kneeL, 0.078, 0.06), into(b, cam, tp, i, JT.hipR, JT.kneeR, 0.078, 0.06));
    m = Math.max(m, into(b, cam, tp, i, JT.kneeL, JT.ankleL, 0.06, 0.052), into(b, cam, tp, i, JT.kneeR, JT.ankleR, 0.06, 0.052));
  }
  SLEEVES.forEach((p, k) => { for (let i = p.at; i < p.at + p.nx * p.ny; i++) m = Math.max(m, into(b, cam, tp, i, k ? JT.shoulderR : JT.shoulderL, k ? JT.elbowR : JT.elbowL, 0.054, 0.047)); });
  return m;
}
/** The most any hair point is inside the skull (0.108 m round its middle, the hero shader's), and how many lie over the eyes. */
function intoHead(b: Float32Array, cam: number[], hp: Float64Array): { skull: number; eyes: number } {
  let skull = -Infinity, eyes = 0;
  for (let i = 0; i < NH; i++) {
    const h = local(b, cam, hp, i, HERO_UNIFORM.head);
    skull = Math.max(skull, 0.108 - Math.hypot(h[0], h[1] - 0.005, h[2] + 0.005));
    if (Math.abs(h[0]) < 0.065 && h[1] > -0.03 && h[1] < 0.03 && h[2] > 0.06) eyes++;
  }
  return { skull, eyes };
}
/**
 * The most any edge of garment g's faces is stretched over its length at rest (a share): along its threads (an edge
 * along a row or a column of its piece), and across them (a diagonal: how much it is sheared).
 */
function stretch(g: Garment, pts: Float64Array): { warp: number; shear: number } {
  const k = g.cut, d = (a: ArrayLike<number>, i: number, j: number) => Math.hypot(a[3 * i] - a[3 * j], a[3 * i + 1] - a[3 * j + 1], a[3 * i + 2] - a[3 * j + 2]);
  let warp = 0, shear = 0;
  for (let t = 0; t < k.faces.length; t += 3) for (let e = 0; e < 3; e++) {
    const i = k.faces[t + e], j = k.faces[t + (e + 1) % 3], p = g.pieces.find((q) => i >= q.at && i < q.at + q.nx * q.ny)!, a = i - p.at, c = j - p.at;
    const v = d(pts, i, j) / d(k.shape, i, j) - 1;
    if (Math.floor(a / p.nx) === Math.floor(c / p.nx) || a % p.nx === c % p.nx) warp = Math.max(warp, v); else shear = Math.max(shear, v);
  }
  return { warp, shear };
}
/** How far the held points are off where they hang: the belt rows from their places on the torso, each sleeve's top ring from its distance to the shoulder, each lock's root from its place on the head. */
function heldOff(b: Float32Array, cam: number[], tp: Float64Array, hp: Float64Array): number {
  const S = TUNIC.cut.shape, H = HAIR.cut.shape, rh = HAIR.cut.rest;
  let m = 0;
  for (const p of [SKIRT, ...FLAPS]) for (let i = p.at; i < p.at + p.nx; i++) {
    const L = local(b, cam, tp, i);
    m = Math.max(m, Math.hypot(L[0] - S[3 * i], L[1] - S[3 * i + 1], L[2] - S[3 * i + 2]));
  }
  SLEEVES.forEach((p, k) => {
    const sh = joint(b, cam, k ? JT.shoulderR : JT.shoulderL), r = TUNIC.cut.rest, j = 3 * TUNIC.frames.indexOf(k ? FRAME.armR : FRAME.armL);
    for (let i = p.at; i < p.at + p.nx; i++) {
      const was = Math.hypot(S[3 * i] - r[j], S[3 * i + 1] - r[j + 1], S[3 * i + 2] - r[j + 2]);
      m = Math.max(m, Math.abs(Math.hypot(tp[3 * i] - sh[0], tp[3 * i + 1] - sh[1], tp[3 * i + 2] - sh[2]) - was));
    }
  });
  for (let i = 0; i < NH; i++) if (HAIR.cut.held[i]) {
    const h = local(b, cam, hp, i, HERO_UNIFORM.head);
    m = Math.max(m, Math.hypot(h[0] - (H[3 * i] - rh[0]), h[1] - (H[3 * i + 1] - rh[1]), h[2] - (H[3 * i + 2] - rh[2])));
  }
  return m;
}

/**
 * A pose about the origin (outfit.ts FRAME), the torso level and facing +z and every frame where it is at rest, but the
 * right thigh lifted `lift` rad forward about its hip and its shin `shin` rad forward of straight down, the left thigh
 * `back` rad forward (below 0: behind) with its shin straight down.
 */
function legPose(lift: number, shin: number, back = 0): Float64Array {
  const P = new Float64Array(FRAME.n * 12), sh = HERO_SHAPE;
  for (let f = 0; f < FRAME.n; f++) { P[12 * f] = 1; P[12 * f + 4] = 1; P[12 * f + 8] = 1; }
  const leg = (f: number, a: number, x: number, y: number, z: number) => {
    P.set([1, 0, 0, 0, Math.cos(a), -Math.sin(a), 0, Math.sin(a), Math.cos(a), x, y, z], 12 * f);
    return [x, y - sh.thigh * Math.cos(a), z + sh.thigh * Math.sin(a)];
  };
  const kr = leg(FRAME.thighR, lift, sh.hipW, -sh.hipDrop, 0), kl = leg(FRAME.thighL, back, -sh.hipW, -sh.hipDrop, 0);
  leg(FRAME.shinR, shin, kr[0], kr[1], kr[2]); leg(FRAME.shinL, 0, kl[0], kl[1], kl[2]);
  return P;
}
/** How near (m) the segment from p to q comes to leg L in pose P, less its radius there (below 0: into it), by 41 points along it. */
function legGap(P: Float64Array, L: (typeof LIMBS)[number], p: number[], q: number[]): number {
  const f = 12 * L.f, a = [P[f + 9], P[f + 10], P[f + 11]], e = [-P[f + 3] * L.len, -P[f + 4] * L.len, -P[f + 5] * L.len];
  let m = Infinity;
  for (let k = 0; k <= 40; k++) {
    const x = [0, 1, 2].map((d) => p[d] + (q[d] - p[d]) * k / 40 - a[d]);
    const t = Math.max(0, Math.min(1, (x[0] * e[0] + x[1] * e[1] + x[2] * e[2]) / (L.len * L.len)));
    m = Math.min(m, Math.hypot(x[0] - t * e[0], x[1] - t * e[1], x[2] - t * e[2]) - (L.top + (L.foot - L.top) * t));
  }
  return m;
}

test('the tunic hangs from a drape over the legs: as cut over legs at rest; over a thigh lifted high, a leg swung out straight or back, each column as long as cut and off every leg (by OUTFIT.clear, or as far as it is cut or the point above is)', () => {
  const S = TUNIC.cut.shape, cols = TUNIC.drape!.cols, off = new Float64Array(NT * 3), rest = legPose(0, 0);
  drape(TUNIC, rest, off);
  const still = Math.max(...off.map(Math.abs));
  expect(still).toBeLessThan(1e-9);
  for (const [lift, shin, back] of [[1.29, -0.37, -0.24], [0.7, 0.7, -0.2], [1.0, 0, 0.3], [-0.24, -0.6, 1.29]]) {
    const P = legPose(lift, shin, back);
    drape(TUNIC, P, off);
    let gap = Infinity, long = 0, up = 0, held = 0;
    for (const col of cols) for (let j = 0; j < col.length; j++) {
      const i = col[j], p = [0, 1, 2].map((d) => S[3 * i + d] + off[3 * i + d]);
      up = Math.max(up, Math.hypot(off[3 * i], off[3 * i + 1], off[3 * i + 2]));
      if (j === 0) { held = Math.max(held, Math.hypot(off[3 * i], off[3 * i + 1], off[3 * i + 2])); continue; }
      const q = col[j - 1], o = [0, 1, 2].map((d) => S[3 * q + d] + off[3 * q + d]);
      long = Math.max(long, Math.abs(Math.hypot(p[0] - o[0], p[1] - o[1], p[2] - o[2]) - Math.hypot(S[3 * i] - S[3 * q], S[3 * i + 1] - S[3 * q + 1], S[3 * i + 2] - S[3 * q + 2])));
      const so = [0, 1, 2].map((d) => S[3 * q + d]), si = [0, 1, 2].map((d) => S[3 * i + d]);
      for (const L of LIMBS) gap = Math.min(gap, legGap(P, L, o, p) - Math.min(OUTFIT.clear, legGap(P, L, o, o), legGap(rest, L, so, si)));
    }
    console.log(`thighs ${(lift * 57.3).toFixed(0)}° and ${(back * 57.3).toFixed(0)}°, a shin ${(shin * 57.3).toFixed(0)}°: draped at most ${up.toFixed(3)} m off the cut, its links ${(long * 1000).toFixed(4)} mm off their length, ${(gap * 1000).toFixed(1)} mm nearer the legs than it may be at most, the belt ${held.toFixed(6)} m`);
    expect(up).toBeGreaterThan(0.1);
    expect(long).toBeLessThan(1e-6);
    expect(gap).toBeGreaterThan(-0.002);
    expect(held).toBe(0);
  }
});

test('the plain outfit wears a tunic and hair; a caped armor its cape; another armor nothing', () => {
  const W = garbWorld(), h = hero();
  h.step(DT, input());
  const caped = h.b.slice(), plate = h.b.slice();
  // (in the same place: wearers are blocks, not places)
  caped[HERO_UNIFORM.dress + 3] = 4; plate[HERO_UNIFORM.dress + 3] = 3;
  let worn: number[] = [];
  for (let k = 0; k < 3; k++) worn = W.frame(DT, [h.b, caped, plate], h.cam);
  console.log(`worn: plain ${worn[0]}, Aether Core ${worn[1]}, Duskplate ${worn[2]} (cape ${GARB.cape}, tunic ${GARB.tunic}, hair ${GARB.hair})`);
  expect(worn).toEqual([GARB.tunic | GARB.hair, GARB.cape, 0]);
  W.done();
});

test('standing, the tunic hangs from the belt to above the knees and the hair to the shoulders, off the body and the eyes', () => {
  const W = garbWorld(), h = hero();
  for (let k = 0; k < 180; k++) { h.step(DT, input()); W.frame(DT, [h.b], h.cam); }
  const tp = new Float64Array(NT * 3), hp = new Float64Array(NH * 3);
  expect(drawGarb(h.b, GARB.tunic, tp)).toBe(true);
  expect(drawGarb(h.b, GARB.hair, hp)).toBe(true);
  let hem = 0, tip = Infinity;
  for (let i = SKIRT.at + SKIRT.nx * (SKIRT.ny - 1); i < SKIRT.at + SKIRT.nx * SKIRT.ny; i++) hem += local(h.b, h.cam, tp, i)[1] / SKIRT.nx;
  for (let i = 0; i < NH; i++) tip = Math.min(tip, local(h.b, h.cam, hp, i, HERO_UNIFORM.head)[1]);
  const held = heldOff(h.b, h.cam, tp, hp), legs = intoLegs(h.b, h.cam, tp), head = intoHead(h.b, h.cam, hp), st = stretch(TUNIC, tp), sth = stretch(HAIR, hp), s = st.warp, sh = sth.warp;
  console.log(`stood 3 s: held points ${(held * 1000).toFixed(3)} mm off; the hem ${hem.toFixed(3)} m about the pelvis; the hair's tips ${tip.toFixed(3)} m below the head; into the legs or arms at most ${(legs * 1000).toFixed(1)} mm, into the skull ${(head.skull * 1000).toFixed(1)} mm, ${head.eyes} over the eyes; stretched ${(s * 100).toFixed(1)} % along its threads, ${(st.shear * 100).toFixed(1)} % on its diagonals (the hair ${(sh * 100).toFixed(1)} %, ${(sth.shear * 100).toFixed(1)} %)`);
  expect(held).toBeLessThan(1e-4);
  expect(hem).toBeLessThan(-0.36);
  expect(hem).toBeGreaterThan(-0.46);
  expect(tip).toBeLessThan(-0.14);
  expect(tip).toBeGreaterThan(-0.26);
  expect(legs).toBeLessThan(0.005);
  expect(head.skull).toBeLessThan(0.003);
  expect(head.eyes).toBe(0);
  expect(s).toBeLessThan(0.03);
  expect(sh).toBeLessThan(0.03);
  W.done();
});

test('running and sprinting in the game\'s frames of 0.5 to 3 steps, the skirt swings, pushed by the legs, the hair streams back, off the body', () => {
  let seed = 11;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (const sprint of [false, true]) {
    const W = garbWorld(), h = hero(), tp = new Float64Array(NT * 3), hp = new Float64Array(NH * 3);
    let t = 0, legs = -Infinity, skull = -Infinity, eyes = 0, s = 0, sh = 0, held = 0, ss = 0, ssh = 0;
    const swing: number[] = [], trail: number[] = [];
    const back = SKIRT.at + SKIRT.nx * (SKIRT.ny - 1) + (SKIRT.nx >> 1), top = SKIRT.at + (SKIRT.nx >> 1);
    for (let k = 0; k < 220; k++) {
      const dt = DT * (0.5 + 2.5 * rnd());
      t += dt;
      h.step(dt, input({ forward: 1, sprint }));
      W.frame(dt, [h.b], h.cam);
      if (t < 1 || !drawGarb(h.b, GARB.tunic, tp) || !drawGarb(h.b, GARB.hair, hp)) continue;
      const head = intoHead(h.b, h.cam, hp);
      legs = Math.max(legs, intoLegs(h.b, h.cam, tp)); skull = Math.max(skull, head.skull); eyes += head.eyes;
      const st = stretch(TUNIC, tp), sth = stretch(HAIR, hp);
      s = Math.max(s, st.warp); sh = Math.max(sh, sth.warp); ss = Math.max(ss, st.shear); ssh = Math.max(ssh, sth.shear); held = Math.max(held, heldOff(h.b, h.cam, tp, hp));
      const a = local(h.b, h.cam, tp, top), z = local(h.b, h.cam, tp, back);
      swing.push(Math.atan2(z[2] - a[2], a[1] - z[1]) * 180 / Math.PI);
      let tz = 0;
      for (let l = 0; l < 7; l++) tz += local(h.b, h.cam, hp, 8 * l + 7, HERO_UNIFORM.head)[2] / 7;
      trail.push(tz);
    }
    swing.sort((p, q) => p - q); trail.sort((p, q) => p - q);
    console.log(`${sprint ? 'sprinting' : 'running'} ${Math.hypot(h.s.vx, h.s.vz).toFixed(2)} m/s: the back hem ${swing[0].toFixed(0)}° to ${swing[swing.length - 1].toFixed(0)}° behind; the back locks' tips ${(-trail[trail.length >> 1]).toFixed(3)} m behind the head (median); into the legs or arms at most ${(legs * 1000).toFixed(1)} mm, into the skull ${(skull * 1000).toFixed(1)} mm, ${eyes} over the eyes; stretched ${(s * 100).toFixed(1)} % along its threads, ${(ss * 100).toFixed(1)} % on its diagonals (the hair ${(sh * 100).toFixed(1)} %, ${(ssh * 100).toFixed(1)} %); held points ${(held * 1000).toFixed(3)} mm off`);
    // (held as it hangs, reach 0, the back hem swings 0°)
    expect(swing[swing.length - 1] - swing[0]).toBeGreaterThan(5);
    expect(legs).toBeLessThan(0.012);
    expect(skull).toBeLessThan(0.005);
    expect(eyes).toBe(0);
    expect(s).toBeLessThan(0.08);
    expect(sh).toBeLessThan(0.08);
    expect(held).toBeLessThan(1e-4);
    W.done();
  }
});

test('drawn between the engine\'s steps, it is on the wearer as it stands then: the flap goes with its thigh swung forward, the belt and the hair stay', () => {
  const W = garbWorld(), h = hero();
  for (let k = 0; k < 60; k++) { h.step(DT, input()); W.frame(DT, [h.b], h.cam); }
  const tp = new Float64Array(NT * 3), hp = new Float64Array(NH * 3);
  drawGarb(h.b, GARB.tunic, tp); drawGarb(h.b, GARB.hair, hp);
  const t0 = tp.slice(), h0 = hp.slice();
  // (the left leg swung 40° forward about the hip: a turn of −40° round the torso's right)
  const T = HERO_UNIFORM.torso, rt = [h.b[T], h.b[T + 1], h.b[T + 2]], hip = [h.b[3 * JT.hipL], h.b[3 * JT.hipL + 1], h.b[3 * JT.hipL + 2]], c = Math.cos(-0.7), s = Math.sin(-0.7);
  for (const j of [JT.kneeL, JT.ankleL, JT.toeL]) {
    const v = [h.b[3 * j] - hip[0], h.b[3 * j + 1] - hip[1], h.b[3 * j + 2] - hip[2]], k = rt[0] * v[0] + rt[1] * v[1] + rt[2] * v[2];
    const x = [rt[1] * v[2] - rt[2] * v[1], rt[2] * v[0] - rt[0] * v[2], rt[0] * v[1] - rt[1] * v[0]];
    for (let d = 0; d < 3; d++) h.b[3 * j + d] = hip[d] + v[d] * c + x[d] * s + rt[d] * k * (1 - c);
  }
  W.frame(0.002, [h.b], h.cam);
  drawGarb(h.b, GARB.tunic, tp); drawGarb(h.b, GARB.hair, hp);
  const moved = (p: Float64Array, q: Float64Array, i: number) => Math.hypot(p[3 * i] - q[3 * i], p[3 * i + 1] - q[3 * i + 1], p[3 * i + 2] - q[3 * i + 2]);
  const L = FLAPS[1], flapHem = L.at + L.nx * (L.ny - 1) + 1, f0 = local(h.b, h.cam, t0, flapHem), f1 = local(h.b, h.cam, tp, flapHem);
  let belt = 0, hair = 0;
  for (const p of [SKIRT, ...FLAPS]) for (let i = p.at; i < p.at + p.nx; i++) belt = Math.max(belt, moved(tp, t0, i));
  for (let i = 0; i < NH; i++) hair = Math.max(hair, moved(hp, h0, i));
  const legs = intoLegs(h.b, h.cam, tp);
  console.log(`a thigh swung 40° between steps: its flap's hem ${(f1[2] - f0[2]).toFixed(3)} m further forward; the belt rows ${(belt * 1000).toFixed(3)} mm, the hair ${(hair * 1000).toFixed(3)} mm moved; into the legs at most ${(legs * 1000).toFixed(1)} mm`);
  expect(f1[2] - f0[2]).toBeGreaterThan(0.03);
  expect(belt).toBeLessThan(1e-4);
  expect(hair).toBeLessThan(1e-4);
  expect(legs).toBeLessThan(0.012);
  W.done();
});

test('only the OUTFIT.most plain wearers nearest the hero within range; one that puts on a caped armor wears its cape instead', () => {
  // (any wearer another test left drawn is forgotten first)
  for (let k = 0; k <= 64; k++) capesFrame();
  const W = garbWorld(), h = hero();
  h.step(DT, input());
  const crowd = Array.from({ length: OUTFIT.most + 1 }, (_, k) => {
    const c = h.b.slice();
    for (let j = 0; j < 18; j++) c[3 * j] += 1.5 * (k + 1);
    return c;
  });
  const far = h.b.slice();
  for (let j = 0; j < 18; j++) far[3 * j] += OUTFIT.range + 5;
  let worn: number[] = [];
  for (let k = 0; k < 3; k++) worn = W.frame(DT, [h.b, ...crowd, far], h.cam);
  console.log(`worn: me ${worn[0]}, the crowd ${worn.slice(1, -1).join(' ')}, ${OUTFIT.range + 5} m off ${worn[worn.length - 1]}`);
  expect(worn[0]).toBe(GARB.tunic | GARB.hair);
  expect(worn.slice(1, OUTFIT.most).every((v) => v === (GARB.tunic | GARB.hair))).toBe(true);
  expect(worn.slice(OUTFIT.most).every((v) => v === 0)).toBe(true);
  // (the draw sees the armor first; the engine changes its clothes on its next frame)
  h.b[HERO_UNIFORM.dress + 3] = 4;
  worn = W.frame(DT, [h.b], h.cam);
  expect(worn[0]).toBe(0);
  worn = W.frame(DT, [h.b], h.cam);
  expect(worn[0]).toBe(GARB.cape);
  // (and the plain slot it left goes to the next of the crowd, still in view)
  expect(W.capes.count).toBe(1 + 2 * OUTFIT.most);
  W.done();
});

test("drawn: each piece of the tunic and each lock of the hair a grid of its own, a sleeve closed round, the tunic in its wearer's dress; a cape whole", () => {
  for (let k = 0; k <= 64; k++) capesFrame();
  const W = garbWorld(), h = hero();
  for (let k = 0; k < 3; k++) { h.step(DT, input()); W.frame(DT, [h.b], h.cam); }
  // (packHeroUniforms writes the dress each step: dressed as Azure, near enough, since)
  for (let c = 0; c < 3; c++) h.b[HERO_UNIFORM.dress + c] = CHARACTERS[2].dress[c] + 0.004;
  const out: ClothPiece[] = [], tp = new Float64Array(NT * 3), hp = new Float64Array(NH * 3);
  clothOf(h.b, out);
  drawGarb(h.b, GARB.tunic, tp); drawGarb(h.b, GARB.hair, hp);
  const K = OUTFIT_KIND;
  expect(out.map((c) => c.kind)).toEqual([K.skirt, K.flap, K.flap, K.sleeve, K.sleeve, ...HAIR.pieces.map(() => K.hair)]);
  // (the tunic in the nearest of the characters' dresses, the hair in its own colour)
  expect(out.map((c) => c.dress ?? -1)).toEqual([2, 2, 2, 2, 2, ...HAIR.pieces.map(() => -1)]);
  const pieces = [...TUNIC.pieces.map((pc) => ({ pc, p: tp })), ...HAIR.pieces.map((pc) => ({ pc, p: hp }))];
  pieces.forEach(({ pc, p }, k) => {
    const c = out[k], nx = pc.tube ? pc.nx + 1 : pc.nx;
    expect(c.nx).toBe(nx);
    expect(c.pts.length).toBe(3 * nx * pc.ny);
    // (its points as drawn, row by row; round a sleeve its first column again after its last)
    for (let j = 0; j < pc.ny; j++) for (let x = 0; x < nx; x++) for (let d = 0; d < 3; d++) expect(c.pts[3 * (j * nx + x) + d]).toBe(p[3 * (pc.at + j * pc.nx + (x % pc.nx)) + d]);
    // (an nx × ny grid's faces)
    expect(c.faces.length).toBe(6 * (nx - 1) * (pc.ny - 1));
    expect(Math.max(...c.faces)).toBe(nx * pc.ny - 1);
  });
  console.log(`drawn: ${out.length} pieces, ${out.reduce((n, c) => n + c.pts.length / 3, 0)} points, ${out.reduce((n, c) => n + c.faces.length / 3, 0)} faces`);
  // (in a caped armor: its cape whole, marked with the armor)
  h.b[HERO_UNIFORM.dress + 3] = 4;
  for (let k = 0; k < 2; k++) W.frame(DT, [h.b], h.cam);
  out.length = 0;
  clothOf(h.b, out);
  const cp = new Float64Array(CAPE.nx * CAPE.ny * 3);
  drawCape(h.b, cp);
  expect(out.length).toBe(1);
  expect(out[0].kind).toBe(4);
  expect(out[0].nx).toBe(CAPE.nx);
  expect(Array.from(out[0].pts)).toEqual(Array.from(cp));
  expect(out[0].faces.length).toBe(6 * (CAPE.nx - 1) * (CAPE.ny - 1));
  W.done();
});

test('the origin moved, the outfit keeps its place', () => {
  const W = garbWorld(), h = hero();
  for (let k = 0; k < 30; k++) { h.step(DT, input()); W.frame(DT, [h.b], h.cam); }
  const tp = new Float64Array(NT * 3), hp = new Float64Array(NH * 3);
  drawGarb(h.b, GARB.tunic, tp); drawGarb(h.b, GARB.hair, hp);
  const t0 = tp.slice(), h0 = hp.slice();
  W.w.rebase(512, 64, -512);
  W.frame(DT, [h.b], h.cam);
  drawGarb(h.b, GARB.tunic, tp); drawGarb(h.b, GARB.hair, hp);
  let d = 0;
  for (let i = 0; i < tp.length; i++) d = Math.max(d, Math.abs(tp[i] - t0[i]));
  for (let i = 0; i < hp.length; i++) d = Math.max(d, Math.abs(hp[i] - h0[i]));
  console.log(`rebased: its points ${(d * 1000).toFixed(3)} mm off`);
  expect(d).toBeLessThan(0.02);
  W.done();
});

test('in a game\'s physics session the hero\'s tunic and hair are cloth once the session has stepped, and not once it is gone', () => {
  const h = hero(), [x, y, z] = h.cam;
  h.step(DT, input());
  const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow((a, c) => elevation(a, c, SEED, 0), x0, z0, n, s, oy), x, y, z);
  wearGarb(h.b, x, y, z); capesFrame();
  ses.frame(DT, x, y, z);
  const worn = wearGarb(h.b, x, y, z); capesFrame();
  ses.dispose();
  const after = wearGarb(h.b, x, y, z); capesFrame();
  expect(worn).toBe(GARB.tunic | GARB.hair);
  expect(after).toBe(0);
});
