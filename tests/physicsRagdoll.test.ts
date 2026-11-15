/**
 * The limp body among solids (docs/PHYSICS.md, "The limp body"): the game's ragdoll with a real session's solids,
 * at the ruin by the spawn camp and at a tree.
 */
import { beforeAll, expect, test } from 'bun:test';
import { elevation, slope } from '../src/lib/terrainMath';
import { DEFAULT_SEED as SEED, PLAYER } from '../src/lib/constants';
import { spawnCamp } from '../src/lib/combat/foes';
import { ruinSitesNear, toBoxLocal } from '../src/lib/ruins';
import { freeRocks, resetRocks, rockBodiesNear, type RockBody } from '../src/lib/rocks/field';
import { trunksNear, type Trunk } from '../src/lib/forest/collision';
import { PHYS, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';
import { Ragdoll, RAG_N } from '../src/lib/hero/ragdoll';
import { createHeroRig, updateHeroRig, J as JOINT } from '../src/lib/hero/rig';
import { createHeroState } from '../src/lib/hero/locomotion';

const DT = PHYS.dt, E = (x: number, z: number) => elevation(x, z, SEED, 0);
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

const camp = spawnCamp(SEED)!, site = ruinSitesNear(camp.x, camp.z, 3000, SEED, 1)[0];
const pillar = site.boxes.find((b) => b.hx === 0.6 && b.hz === 0.6 && b.hy > 2)!;
const session = (x: number, y: number, z: number) => { resetRocks(); return new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), x, y, z); };

/** A standing hero's joints (hero-local), as the game hands them to the ragdoll. */
const pose = (() => { const rig = createHeroRig(); updateHeroRig(rig, createHeroState(0, 0, 0, SEED), 1 / 60); return rig.local; })();
const P = (R: Ragdoll, j: number) => [R.p[3 * j], R.p[3 * j + 1], R.p[3 * j + 2]];

/**
 * A body thrown from (x, feet, z) along (ux, uz) at `v` m/s and `up`, stepped as combat's stepThrown does it (the
 * plane the land under the pelvis) till it rests; `each` after every tick. With `ses`, among its solids.
 */
async function thrown(ses: PhysicsSession | null, x: number, feet: number, z: number, ux: number, uz: number, v: number, up: number, each?: (R: Ragdoll) => void): Promise<Ragdoll> {
  const R = new Ragdoll();
  R.start(pose, x, feet + PLAYER.groundBias, z, Math.atan2(ux, uz), ux * v, up, uz * v, DT);
  for (let k = 0; k < 400 && !R.settled; k++) {
    const [px, py, pz] = P(R, JOINT.pelvis), y = E(px, pz);
    if (ses) { ses.frame(DT, px, py, pz); for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') ses.stepRock(r, DT); await Promise.resolve(); }
    R.step(DT, { x: px, z: pz, y, gx: (E(px + 0.5, pz) - y) / 0.5, gz: (E(px, pz + 0.5) - y) / 0.5 }, ses?.solids);
    each?.(R);
  }
  expect(R.settled).toBe(true);
  return R;
}
/** The engine's bodies for what stands about (x, z) made: the session is asked once, and stepped. */
async function ready(ses: PhysicsSession, x: number, y: number, z: number): Promise<void> {
  for (let i = 0; i < 90; i++) { ses.solids.top(x, y, z); ses.frame(DT, x, y, z); await Promise.resolve(); }
}

test('a ray along a segment: clear, or the share of it before the stone', async () => {
  const ses = session(site.x, site.top, site.z);
  await ready(ses, site.x, site.top, site.z);
  const d = Math.hypot(pillar.x - site.x, pillar.z - site.z), ux = (pillar.x - site.x) / d, uz = (pillar.z - site.z) / d, y = site.top + 1;
  const x0 = pillar.x - ux * 3, z0 = pillar.z - uz * 3;
  // (through the pillar, 1.2 m square: its near face is 2.4 m on at least, 2.4 × √2 at most if it stands askew to the line)
  const f = ses.world.rayTo(x0, y, z0, pillar.x + ux * 3, y, pillar.z + uz * 3);
  expect(f * 6).toBeGreaterThan(2.1); expect(f * 6).toBeLessThan(2.45);
  expect(ses.world.rayTo(x0, y, z0, x0, y + 0.5, z0)).toBe(1);
  expect(ses.solids.reach(x0, y, z0, pillar.x, y, pillar.z)).toBeCloseTo(f * 2, 5);
  expect(Math.abs(ses.solids.top(site.x, site.top + 0.3, site.z) - site.top)).toBeLessThan(0.02);
  expect(ses.solids.top(site.x, site.top + 30, site.z)).toBe(-Infinity);
  // (from inside the stone nothing is seen: no top over it, and the way out is free)
  expect(ses.solids.top(pillar.x, site.top + 1, pillar.z)).toBe(-Infinity);
  expect(ses.solids.reach(pillar.x, y, pillar.z, x0, y, z0)).toBe(1);
  ses.dispose();
});

test('thrown at a ruin’s pillar it stays before it, and lies on the stone; without the engine it flies through', async () => {
  const d = Math.hypot(pillar.x - site.x, pillar.z - site.z), ux = (pillar.x - site.x) / d, uz = (pillar.z - site.z) / d;
  const x0 = pillar.x - ux * 3, z0 = pillar.z - uz * 3, along = (p: number[]) => (p[0] - x0) * ux + (p[2] - z0) * uz;
  const ses = session(site.x, site.top, site.z);
  await ready(ses, x0, site.top, z0);
  let far = -Infinity, deep = -Infinity;
  const R = await thrown(ses, x0, site.top, z0, ux, uz, 9, 2, (R) => {
    far = Math.max(far, along(P(R, JOINT.pelvis)));
    // (how deep any point is in the pillar's stone: in from its nearest face)
    for (let j = 0; j < RAG_N; j++) { const p = P(R, j), [u, v] = toBoxLocal(pillar, p[0], p[2]); if (p[1] < pillar.y + pillar.hy) deep = Math.max(deep, Math.min(0.6 - Math.abs(u), 0.6 - Math.abs(v))); }
  });
  expect(deep).toBeLessThan(0.01);
  // (the pelvis, thrown square at it, stays before its middle)
  expect(far).toBeLessThan(3);
  expect(far).toBeGreaterThan(1.5);
  for (let j = 0; j < RAG_N; j++) if (Math.abs((P(R, j)[0] - site.x)) < 2 && Math.abs(P(R, j)[2] - site.z) < 2) expect(P(R, j)[1]).toBeGreaterThan(site.top);
  expect(P(R, JOINT.pelvis)[1]).toBeGreaterThan(site.top);
  // (lying on the platform: not carried up the pillar's side)
  expect(P(R, JOINT.pelvis)[1]).toBeLessThan(site.top + 0.6);
  console.log(`thrown at the pillar 3 m off at 9 m/s: no point was deeper than ${Math.max(0, deep).toFixed(3)} m in it; the pelvis got ${far.toFixed(2)} m at most and rests ${along(P(R, JOINT.pelvis)).toFixed(2)} m on, ${(P(R, JOINT.pelvis)[1] - site.top).toFixed(2)} m over the stone`);
  ses.dispose();
  const free = await thrown(null, x0, site.top, z0, ux, uz, 9, 2);
  expect(along(P(free, JOINT.pelvis))).toBeGreaterThan(3.6);
});

test('let fall over a crate it does not sink into it', async () => {
  const ses = session(site.x, site.top, site.z);
  await ready(ses, site.x, site.top, site.z);
  let c: RockBody | null = null;
  for (let k = 0; k < 16 && !c; k++) {
    const yaw = k * Math.PI / 8, x = site.x + Math.sin(yaw) * (site.radius + 4), z = site.z + Math.cos(yaw) * (site.radius + 4);
    if (slope(x, z, SEED) < 0.25 && ses.conjure({ x, y: E(x, z) + PLAYER.groundBias, z, yaw })) c = ses.conjured;
  }
  expect(c).not.toBeNull();
  const b = c!;
  for (let i = 0; i < 600 && (i < 5 || b.state !== 'loose'); i++) { ses.frame(DT, b.x, b.y, b.z); for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') ses.stepRock(r, DT); await Promise.resolve(); }
  expect(b.state).toBe('loose');
  let touched = false, sunk = 0;
  await thrown(ses, b.x, b.y + 0.4 + 0.3, b.z, 1, 0, 0, 0, (R) => {
    for (let j = 0; j < RAG_N; j++) {
      const p = P(R, j);
      if (Math.hypot(p[0] - b.x, p[2] - b.z) > 0.3) continue;
      if (p[1] < b.y + 0.65) touched = true;
      sunk = Math.max(sunk, b.y + 0.4 - p[1]);
    }
  });
  expect(touched).toBe(true);
  expect(sunk).toBeLessThan(0.03);
  ses.dispose();
});

test('thrown at a tree it stays before the trunk', async () => {
  // a stout trunk near the camp with open, gentle land 3 m before it
  const out: Trunk[] = [], rocks: RockBody[] = [];
  let t: Trunk | null = null, ux = 0, uz = 0;
  for (let dx = -400; dx <= 400 && !t; dx += 10) for (let dz = -400; dz <= 400 && !t; dz += 10) for (const q of trunksNear(camp.x + dx, camp.z + dz, SEED, out, false)) {
    if (q.r < 0.2 || q.top < 3 || slope(q.x, q.z, SEED) > 0.3) continue;
    for (let k = 0; k < 8 && !t; k++) {
      const a = k * Math.PI / 4, sx = Math.sin(a), sz = Math.cos(a);
      const lone = [1.5, 3, 4.5].every((d) => trunksNear(q.x - sx * d, q.z - sz * d, SEED, [], false).every((o) => (o.x === q.x && o.z === q.z) || Math.hypot(o.x - (q.x - sx * d), o.z - (q.z - sz * d)) > 2.5)
        && rockBodiesNear(q.x - sx * d, q.z - sz * d, SEED, 1, rocks).every((o) => Math.hypot(o.x - (q.x - sx * d), o.z - (q.z - sz * d)) > o.reach + 2));
      if (lone && Math.abs(E(q.x - sx * 3, q.z - sz * 3) - q.y) < 0.4) { t = q; ux = sx; uz = sz; }
    }
    if (t) break;
  }
  expect(t).not.toBeNull();
  const tr = t!, x0 = tr.x - ux * 3, z0 = tr.z - uz * 3, along = (p: number[]) => (p[0] - x0) * ux + (p[2] - z0) * uz;
  const ses = session(x0, E(x0, z0), z0);
  await ready(ses, x0, E(x0, z0), z0);
  let far = -Infinity;
  await thrown(ses, x0, E(x0, z0), z0, ux, uz, 9, 3, (R) => { far = Math.max(far, along(P(R, JOINT.pelvis)), along(P(R, JOINT.chest)), along(P(R, JOINT.head))); });
  // (the pelvis, the chest and the head, thrown square at it, never past its middle)
  expect(far).toBeLessThan(3);
  console.log(`thrown at a trunk of radius ${tr.r.toFixed(2)} m, 3 m off, at 9 m/s: pelvis, chest and head got ${far.toFixed(2)} m at most`);
  ses.dispose();
  const free = await thrown(null, x0, E(x0, z0), z0, ux, uz, 9, 3);
  expect(along(P(free, JOINT.pelvis))).toBeGreaterThan(3.6);
});

test('without the engine, on a slope: every point is held over the plane where it is, each tick', () => {
  const R = new Ragdoll(), g = { x: 0, z: 0, y: 0, gx: 0.4, gz: -0.3 }, plane = (p: number[]) => g.y + g.gx * p[0] + g.gz * p[2];
  R.start(pose, 0, PLAYER.groundBias, 0, 0.3, 5, 4, 6, DT);
  let under = 0;
  for (let k = 0; k < 400 && !R.settled; k++) {
    R.step(DT, g);
    // (0.04 m: the least radius of a point)
    for (let j = 0; j < RAG_N; j++) under = Math.max(under, plane(P(R, j)) + 0.04 - P(R, j)[1]);
  }
  expect(R.settled).toBe(true);
  expect(under).toBeLessThan(1e-9);
});

test('under an overhang the top is what is under the point, not the overhang’s', async () => {
  // a cart's deck: 0.2 m of board, 0.32 m over the land
  const ses = session(site.x, site.top, site.z);
  let made = false;
  for (let k = 0; k < 16 && !made; k++) {
    const yaw = k * Math.PI / 8, x = site.x + Math.sin(yaw) * (site.radius + 6), z = site.z + Math.cos(yaw) * (site.radius + 6);
    made = slope(x, z, SEED) < 0.2 && ses.cart({ x, y: E(x, z) + PLAYER.groundBias, z, yaw });
  }
  expect(made).toBe(true);
  const deck = ses.carted[0];
  for (let i = 0; i < 900 && (i < 5 || ses.carted.some((b) => b.state !== 'loose')); i++) { ses.frame(DT, deck.x, deck.y, deck.z); for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') ses.stepRock(r, DT); await Promise.resolve(); }
  const land = E(deck.x, deck.z);
  expect(deck.y - land).toBeGreaterThan(0.3);
  // (a point lying on the land under the deck: its floor is the land)
  expect(Math.abs(ses.solids.top(deck.x, land + 0.1, deck.z) - land)).toBeLessThan(0.08);
  // (and one on the deck: the deck)
  expect(ses.solids.top(deck.x, deck.y + 0.2, deck.z)).toBeGreaterThan(deck.y);
  ses.dispose();
});
