/**
 * Horses and other players in the engine (docs/PHYSICS.md, "The hero and loose objects"): a horse is a kinematic
 * capsule along its heading that shoves aside what it walks into and stops what is thrown at it; another player's body
 * stops what is thrown at it as a foe's does.
 */
import { beforeAll, expect, test } from 'bun:test';
import { elevation } from '../src/lib/terrainMath';
import { DEFAULT_SEED as SEED, PLAYER } from '../src/lib/constants';
import { spawnCamp } from '../src/lib/combat/foes';
import { CombatWorld, createCombatInput } from '../src/lib/combat/world';
import type { Rival } from '../src/lib/combat/pvp';
import { createHeroState } from '../src/lib/hero/locomotion';
import { createHeroRig } from '../src/lib/hero/rig';
import { PROP_TIER } from '../src/lib/rocks/tiers';
import { freeRocks, resetRocks, type RockBody } from '../src/lib/rocks/field';
import { PHYS, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';

const DT = PHYS.dt, E = (x: number, z: number) => elevation(x, z, SEED, 0);
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

type Body = { x: number; y: number; z: number; yaw: number };
/** The camp's 0.8 m crate at rest in a session about it, and the way from the fire to it. */
async function atCrate(): Promise<{ ses: PhysicsSession; b: RockBody; dx: number; dz: number; cx: number; cz: number }> {
  resetRocks();
  const camp = spawnCamp(SEED)!, y = E(camp.x, camp.z);
  const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), camp.x, y, camp.z);
  for (let i = 0; i < 180; i++) {
    ses.frame(DT, camp.x, y, camp.z);
    for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') ses.stepRock(r, DT);
    await Promise.resolve();
  }
  const b = freeRocks().find((r) => r.tier === PROP_TIER && Math.abs(r.size - 0.8) < 0.01)!;
  expect(b).toBeDefined();
  const d = Math.hypot(b.x - camp.x, b.z - camp.z);
  return { ses, b, dx: (b.x - camp.x) / d, dz: (b.z - camp.z) / d, cx: b.x, cz: b.z };
}
/** n frames of the session about (cx, cz), the hero far off, the horse h going v m/s along its heading on the land. */
async function trot(ses: PhysicsSession, cx: number, cz: number, h: Body, n: number, v: number): Promise<void> {
  for (let i = 0; i < n; i++) {
    h.x += Math.sin(h.yaw) * v * DT; h.z += Math.cos(h.yaw) * v * DT; h.y = E(h.x, h.z);
    ses.frame(DT, cx, E(cx, cz), cz, undefined, undefined, [h]);
    for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') ses.stepRock(r, DT);
    await Promise.resolve();
  }
}

test('a horse walking into a crate shoves it on along its way; one passed 1.8 m off it leaves be', async () => {
  const { ses, b, dx, dz, cx, cz } = await atCrate();
  // (across the way from the fire, clear of it: the horse walks straight through where the crate stands)
  const ux = dz, uz = -dx, along = (p: { x: number; z: number }) => (p.x - cx) * ux + (p.z - cz) * uz;
  const h = { x: cx - ux * 3.5, y: 0, z: cz - uz * 3.5, yaw: Math.atan2(ux, uz) };
  await trot(ses, cx, cz, h, 180, 1.9);
  console.log(`a horse walking at 1.9 m/s into the 0.8 m crate: it went ${along(b).toFixed(2)} m along, ${((b.x - cx) * dx + (b.z - cz) * dz).toFixed(2)} m aside`);
  expect(along(b)).toBeGreaterThan(1);
  // (back where it was, a horse passing beside it)
  ses.dispose();
  const again = await atCrate(), c = again.b, x0 = c.x, z0 = c.z;
  const g = { x: again.cx - ux * 3.5 + dx * 1.8, y: 0, z: again.cz - uz * 3.5 + dz * 1.8, yaw: Math.atan2(ux, uz) };
  await trot(again.ses, again.cx, again.cz, g, 180, 1.9);
  expect(Math.hypot(c.x - x0, c.z - z0)).toBeLessThan(0.02);
  again.ses.dispose();
});

test('a crate hurled at a horse stops against its flank', async () => {
  const { ses, b, dx, dz, cx, cz } = await atCrate();
  // (2.5 m on from the crate, side on to it)
  const h = { x: cx + dx * 2.5, y: 0, z: cz + dz * 2.5, yaw: Math.atan2(dz, -dx) };
  h.y = E(h.x, h.z);
  b.y += 0.5; b.state = 'flying'; b.vx = 8 * dx; b.vy = 1.5; b.vz = 8 * dz; b.still = 0;
  await trot(ses, cx, cz, h, 60, 0);
  const past = (b.x - h.x) * dx + (b.z - h.z) * dz;
  console.log(`a crate hurled at a horse's flank at 8 m/s: it rests ${past.toFixed(2)} m past the horse's middle (− short)`);
  expect(past).toBeLessThan(-0.6);
  ses.dispose();
});

test('in the game the horses and the other players standing have bodies in the engine; a slain horse and a player thrown limp do not', async () => {
  const { ses, cx, cz } = await atCrate();
  const w = new CombatWorld(createHeroState(cx + 30, cz, 0, SEED), SEED), inp = createCombatInput();
  w.campsOn = false;
  w.rockPhysics = ses;
  /** Another player at (cx + x, cz + 4), its pose `act`, or 'limp': thrown limp (act 'none', the ragdoll's whole weight on). */
  const rival = (x: number, act: string) => ({ id: 'r' + x, body: createHeroState(cx + x, cz + 4, 0, SEED), pose: { act: act === 'limp' ? 'none' : act, ragW: act === 'limp' ? 1 : 0 }, rig: createHeroRig(), health: 20, hearts: 5, clock: 0, hitSwing: -1, hitShot: -1 }) as unknown as Rival;
  const up = rival(2, 'none'), limp = rival(-2, 'limp');
  const horse = (x: number, hp: number) => ({ x: cx + x, y: E(cx + x, cz - 4), z: cz - 4, yaw: 0, hp, hitSwing: -1, rockHit: null });
  const live = horse(2, 100), slain = horse(-2, 0);
  w.rivals = [up, limp];
  w.beasts = [live, slain];
  for (let i = 0; i < 3; i++) { w.step(DT, inp); await Promise.resolve(); }
  const s = ses as unknown as { actors: Map<object, unknown>; steeds: Map<object, unknown> };
  expect(s.actors.has(up.body)).toBe(true);
  expect(s.actors.has(limp.body)).toBe(false);
  expect(s.steeds.has(live)).toBe(true);
  expect(s.steeds.has(slain)).toBe(false);
  // (gone from the game, gone from the engine)
  w.rivals = []; w.beasts = [];
  w.step(DT, inp);
  expect(s.actors.has(up.body)).toBe(false);
  expect(s.steeds.size).toBe(0);
  ses.dispose();
});
