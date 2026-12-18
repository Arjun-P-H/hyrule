/**
 * A hero in a portal's void (docs/PORTALS.md, "The void"; docs/PHYSICS.md, "A hero in a void"): out of the land's
 * engine. What flies there passes where they stand, and their strokes and arrows cut nothing of it.
 */
import { beforeAll, expect, test } from 'bun:test';
import { COMBAT, DEFAULT_SEED as SEED } from '../src/lib/constants';
import { elevation, slope, waterLevel } from '../src/lib/terrainMath';
import { spawnCamp } from '../src/lib/combat/foes';
import { CombatWorld, createCombatInput, type CombatInput } from '../src/lib/combat/world';
import { ARMOR } from '../src/lib/combat/weapons';
import { createHeroState, type HeroState } from '../src/lib/hero/locomotion';
import { PROP_TIER } from '../src/lib/rocks/tiers';
import { addFree, looseBody, resetRocks } from '../src/lib/rocks/field';
import { ROCK_KINDS } from '../src/lib/rocks/models';
import { PHYS, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';

const DT = PHYS.dt, E = (x: number, z: number) => elevation(x, z, SEED, 0), CRATE = ROCK_KINDS.indexOf('crate');
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

/** Level, dry land 40 m or more from the spawn camp, level 12 m round (the void's floor is the land's height there). */
const camp = spawnCamp(SEED)!;
const [X, Z] = ((): [number, number] => {
  for (let r = 40; r <= 2000; r += 4) for (let a = 0; a < 32; a++) {
    const x = camp.x + r * Math.cos(a * Math.PI / 16), z = camp.z + r * Math.sin(a * Math.PI / 16);
    if (E(x, z) < waterLevel(x, z, SEED) + 2 || slope(x, z, SEED) > 0.05) continue;
    if ([0, 1, 2, 3, 4, 5, 6, 7].every((k) => slope(x + 12 * Math.cos(k * Math.PI / 4), z + 12 * Math.sin(k * Math.PI / 4), SEED) < 0.06)) return [x, z];
  }
  throw new Error('no level land');
})();

/** The combat world at (X, Z), the hero facing +x, its loose objects in the engine; `frames` steps it as the game
 * does. */
async function arena() {
  resetRocks();
  const yaw = Math.PI / 2, hero = createHeroState(X, Z, yaw, SEED), w = new CombatWorld(hero, SEED), inp = createCombatInput();
  w.campsOn = false;
  const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), hero.x, hero.y, hero.z);
  w.rockPhysics = ses;
  look(inp, hero, yaw);
  const frames = async (n: number) => { for (let i = 0; i < n; i++) { look(inp, hero, hero.yaw); w.step(DT, inp); await Promise.resolve(); } };
  await frames(30);
  return { w, hero, inp, ses, frames };
}

/** The view from 4 m behind the hero along yaw, level. */
function look(inp: CombatInput, s: HeroState, yaw: number): void {
  inp.camYaw = yaw; inp.camPitch = -0.05;
  inp.eyeX = s.x - Math.sin(yaw) * 4; inp.eyeY = s.y + 1.8; inp.eyeZ = s.z - Math.cos(yaw) * 4;
  inp.dirX = Math.sin(yaw); inp.dirY = -0.05; inp.dirZ = Math.cos(yaw);
}

/** Into a veil's void: Shadowveil worn, B plants a portal ahead, the hero runs through it. */
async function intoVoid(a: Awaited<ReturnType<typeof arena>>): Promise<void> {
  const { w, inp, frames } = a;
  w.armorOn = w.armors.findIndex((c) => c.kind === ARMOR.shadowveil);
  inp.power = true; await frames(1); inp.power = false; await frames(1);
  inp.forward = 1;
  for (let t = 0; t < 3 && !w.portals.void; t += DT) await frames(1);
  inp.forward = 0;
  expect(w.portals.void?.kind).toBe('veil');
  await frames(10);
}

/** A crate hurled level at the hero's middle at 8 m/s from 2.5 m before them, as tests/physicsSession.test.ts throws
 * one at a standing hero (who is struck by nothing here: what stops it is their body in the engine). How far past the
 * hero's middle its own came (− short of it). */
async function hurlAt(a: Awaited<ReturnType<typeof arena>>): Promise<number> {
  const { w, hero, frames } = a, fx = Math.sin(hero.yaw), fz = Math.cos(hero.yaw), px = hero.x, pz = hero.z;
  w.invulnerable = 99;
  const k = looseBody(PROP_TIER, -9003, 78102, CRATE, 1, 0.5, 0.8, 0.8, 0.8);
  k.x = px + 2.5 * fx; k.z = pz + 2.5 * fz; k.y = E(k.x, k.z) + 0.9;
  k.state = 'flying'; k.vx = -8 * fx; k.vy = 1.5; k.vz = -8 * fz; k.still = 0;
  addFree(k, SEED);
  let beyond = -Infinity;
  for (let i = 0; i < 90; i++) { await frames(1); beyond = Math.max(beyond, -((k.x - px) * fx + (k.z - pz) * fz)); }
  return beyond;
}

test('a crate hurled at a hero in a veil\'s void flies on through where they stand; on the land, and once out, it stops against them', async () => {
  const beyond: number[] = [];
  for (const inVoid of [false, true]) {
    const a = await arena();
    if (inVoid) await intoVoid(a);
    beyond.push(await hurlAt(a));
    // (out of the void again, their body is back where they stand)
    if (inVoid) { a.w.portals.leave(); await a.frames(30); beyond.push(await hurlAt(a)); }
    a.ses.dispose();
  }
  console.log(`a crate hurled at the hero: its middle came ${beyond[0].toFixed(2)} m past theirs on the land, ${beyond[1].toFixed(2)} m in a veil's void, ${beyond[2].toFixed(2)} m once out (− short)`);
  expect(beyond[0]).toBeLessThan(-0.4);
  expect(beyond[1]).toBeGreaterThan(0.5);
  expect(beyond[2]).toBeLessThan(-0.4);
}, 60000);

test('a hero\'s strokes and arrows in a void reach nothing of the land: the session is told none; out of it, each', async () => {
  const told: [number, number][] = [];
  for (const inVoid of [false, true]) {
    const a = await arena();
    if (inVoid) await intoVoid(a);
    let n = 0;
    const cut = a.ses.cut.bind(a.ses);
    a.ses.cut = (...args: Parameters<typeof a.ses.cut>) => { n++; return cut(...args); };
    a.inp.attack = true; await a.frames(2); a.inp.attack = false;
    await a.frames(60);
    const strokes = n;
    n = 0;
    a.inp.aim = true;
    for (let t = 0; t < COMBAT.nockTime + COMBAT.drawTime + 0.1; t += DT) await a.frames(1);
    a.inp.attack = true; await a.frames(1); a.inp.attack = false; a.inp.aim = false;
    await a.frames(10);
    told.push([strokes, n]);
    a.ses.dispose();
  }
  console.log(`told the session: ${told[0][0]} steps of a stroke and ${told[0][1]} of an arrow on the land; ${told[1][0]} and ${told[1][1]} in a void`);
  expect(Math.min(...told[0])).toBeGreaterThan(0);
  expect(told[1]).toEqual([0, 0]);
}, 60000);
