/**
 * What flies and rolls strikes the hero (combat/world.ts stepStones → strikeHero): a light knock from a stone or a
 * slow thing, a fall onto the limp body from a heavy fast one; the shield, a dodge and the moments after a blow answer
 * it; the hero's own throw never comes back on it.
 */
import { beforeEach, expect, test } from 'bun:test';
import { COMBAT, DEFAULT_SEED as SEED } from '../src/lib/constants';
import { spawnCamp } from '../src/lib/combat/foes';
import { STONE } from '../src/lib/combat/stones';
import { CombatWorld, createCombatInput } from '../src/lib/combat/world';
import { createHeroState } from '../src/lib/hero/locomotion';
import { createHeroRig, heroLocalToWorld, updateHeroRig } from '../src/lib/hero/rig';
import { addFree, looseBody, resetRocks, type RockBody } from '../src/lib/rocks/field';
import { ROCK_KINDS } from '../src/lib/rocks/models';
import { PROP_TIER, ROCK_PROP_KIND } from '../src/lib/rocks/tiers';
import { elevation } from '../src/lib/terrainMath';

const DT = 1 / 60;
const E = (x: number, z: number) => elevation(x, z, SEED, 0);
const camp = spawnCamp(SEED)!;
/** The flattest spot within 10 m of the camp (as tests/rockMeet.test.ts finds it). */
const [CX, CZ] = (() => {
  let best = Infinity, bx = camp.x, bz = camp.z;
  for (let i = -10; i <= 10; i++) for (let j = -10; j <= 10; j++) {
    const px = camp.x + i, pz = camp.z + j, sl = Math.hypot(E(px + 0.25, pz) - E(px - 0.25, pz), E(px, pz + 0.25) - E(px, pz - 0.25)) / 0.5;
    if (sl < best) { best = sl; bx = px; bz = pz; }
  }
  return [bx, bz];
})();
const full = COMBAT.hearts * 4;
beforeEach(() => resetRocks());

/** The hero on the flat spot, facing +z. */
function arena() {
  const hero = createHeroState(CX, CZ, 0, SEED);
  hero.yaw = 0;
  const w = new CombatWorld(hero, SEED);
  w.campsOn = false;
  const inp = createCombatInput();
  inp.camYaw = 0;
  const rig = createHeroRig();
  updateHeroRig(rig, hero, DT, w.pose);
  w.heroLocal = rig.local;
  return { w, hero, inp, rig };
}
type Arena = ReturnType<typeof arena>;
const RK = new Float64Array(3);
/** The game's loop: the world's step, the rig, a rock in the hands put where the rig holds it. */
function run(t: Arena, frames: number, each?: () => boolean | void): void {
  for (let i = 0; i < frames; i++) {
    if (each?.()) return;
    t.w.step(DT, t.inp);
    updateHeroRig(t.rig, t.w.hero, t.w.heroDt, t.w.pose);
    if (t.w.stone && t.rig.rockAt[0] === t.rig.rockAt[0]) {
      heroLocalToWorld(t.rig, t.w.hero, t.rig.rockAt[0], t.rig.rockAt[1], t.rig.rockAt[2], RK);
      t.w.holdStone(RK[0], RK[1], RK[2]);
    }
  }
}
const events = (w: CombatWorld) => w.events.slice(0, w.eventCount).map((e) => e.type);

let n = 0;
const KIND = { barrel: [PROP_TIER, ROCK_KINDS.indexOf('barrel'), 0.9], crate: [PROP_TIER, ROCK_PROP_KIND, 0.8], stone: [1, ROCK_KINDS.indexOf('stone'), 0.3] } as const;
/** A thing at (CX + dx, land + dy, CZ + dz) moving at (vx, vy, vz), harming anyone it meets. */
function thing(kind: keyof typeof KIND, state: RockBody['state'], dx: number, dy: number, dz: number, vx: number, vy: number, vz: number): RockBody {
  const [tier, k, size] = KIND[kind];
  const b = looseBody(tier, 9000, 72000 + n++, k, size, 0.5);
  b.x = CX + dx; b.z = CZ + dz; b.y = E(b.x, b.z) + dy;
  b.vx = vx; b.vy = vy; b.vz = vz;
  b.state = state; b.still = 0; b.struck = 0;
  addFree(b, SEED);
  return b;
}
/** Hold the shield up until the hero stands guarding. */
function guard(t: Arena): void {
  t.inp.guard = true;
  run(t, 30, () => t.w.act === 'guard');
  expect(t.w.act).toBe('guard');
}

test('a barrel rolling at the hero at 7 m/s throws it limp: 2 quarters, and the barrel slows', () => {
  const t = arena();
  const b = thing('barrel', 'rolling', 0, 0, 1.2, 0, 0, -7);
  run(t, 30, () => t.w.act === 'thrown');
  expect(t.w.act).toBe('thrown');
  expect(t.w.health).toBe(full - 2);
  expect(Math.hypot(b.vx, b.vz)).toBeLessThan(4);
});

test('the harder a heavy object strikes, the more it takes: a quarter more each 3 m/s over 6, at most a heart', () => {
  for (const [speed, quarters] of [[7, 2], [11, 3], [15, 4], [25, 4]]) {
    const t = arena();
    thing('barrel', 'rolling', 0, 0, 1.2, 0, 0, -speed);
    run(t, 30, () => t.w.act === 'thrown');
    expect(`${speed} m/s: ${full - t.w.health}`).toBe(`${speed} m/s: ${quarters}`);
  }
});

test('a stone of one hand at 10 m/s staggers it by 1 quarter', () => {
  const t = arena();
  const b = thing('stone', 'flying', 0, 1, 2, 0, 0, -10);
  expect(b.reach).toBeLessThanOrEqual(STONE.handMax);
  run(t, 30);
  expect(t.w.health).toBe(full - 1);
  expect(t.w.act).not.toBe('thrown');
});

// (walking into a crate, and the cart walked from its board, never strike: tests/physicsSession.test.ts, physicsCart.test.ts)

test('the hero’s own throw never hits it, even coming back', () => {
  const t = arena();
  const b = thing('stone', 'loose', 0, 0, 0.6, 0, 0, 0);
  t.inp.action = true; run(t, 2); t.inp.action = false;
  run(t, Math.ceil((STONE.liftTime[0] + 0.2) / DT));
  expect(t.w.stone).toBe(b);
  t.inp.attack = true; run(t, 2); t.inp.attack = false;
  run(t, 60, () => b.state === 'flying');
  expect(b.state).toBe('flying');
  // as off a wall: straight back at the hero
  const dx = t.hero.x - b.x, dy = t.hero.y + 1 - b.y, dz = t.hero.z - b.z, d = Math.hypot(dx, dy, dz);
  b.vx = (dx / d) * 10; b.vy = (dy / d) * 10; b.vz = (dz / d) * 10;
  run(t, 30);
  expect(t.w.health).toBe(full);
});

test('an object that harms no one (dropped, conjured, rewound: struck 0xffffffff) never hits', () => {
  const t = arena();
  const b = thing('stone', 'flying', 0, 1, 2, 0, 0, -10);
  b.struck = 0xffffffff;
  run(t, 30);
  expect(t.w.health).toBe(full);
});

test('a facing shield blocks a light hit', () => {
  const t = arena();
  guard(t);
  t.w.eventCount = 0;
  const seen: string[] = [];
  thing('stone', 'flying', 0, 1, 2, 0, 0, -10);
  run(t, 30, () => { seen.push(...events(t.w)); });
  expect(t.w.health).toBe(full);
  expect(seen).toContain('block');
});

test('from behind, the shield is no guard', () => {
  const t = arena();
  guard(t);
  thing('stone', 'flying', 0, 1, -2, 0, 0, 10);
  run(t, 30);
  expect(t.w.health).toBe(full - 1);
});

test('a heavy hit through the shield throws the hero without harm', () => {
  const t = arena();
  guard(t);
  thing('barrel', 'flying', 0, 1, 2, 0, 0, -8);
  run(t, 30, () => t.w.act === 'thrown');
  expect(t.w.act).toBe('thrown');
  expect(t.w.health).toBe(full);
});

test('an invulnerable hero is untouched', () => {
  const t = arena();
  t.w.invulnerable = 1;
  thing('barrel', 'flying', 0, 1, 2, 0, 0, -8);
  run(t, 30);
  expect(t.w.health).toBe(full);
  expect(t.w.act).not.toBe('thrown');
});

test('one hit per flight, and two objects in one frame harm once', () => {
  const t = arena();
  const b = thing('barrel', 'rolling', 0, 0, 1.2, 0, 0, -7);
  run(t, 30, () => t.w.act === 'thrown');
  expect(t.w.act).toBe('thrown');
  let moving = 0;
  run(t, 120, () => { if (b.state === 'rolling' || b.state === 'flying') moving++; });
  expect(moving).toBeGreaterThan(0);
  expect(t.w.health).toBe(full - 2);
  // up again and open to harm, the same barrel (kept rolling) comes back at it: nothing; a fresh stone still knocks
  run(t, 900, () => {
    b.state = 'rolling'; b.still = 0; b.vx = 0; b.vz = 0;
    b.x = t.hero.x + 5; b.z = t.hero.z; b.y = E(b.x, b.z) + b.roll;
    return t.w.act === 'idle' && t.w.invulnerable <= 0;
  });
  expect(t.w.act).toBe('idle');
  b.x = t.hero.x; b.z = t.hero.z + 1.2; b.y = E(b.x, b.z) + b.roll; b.vz = -7;
  run(t, 30);
  expect(t.w.health).toBe(full - 2);
  const st = thing('stone', 'flying', 0, 1, 2, 0, 0, -10);
  st.x = t.hero.x; st.z = t.hero.z + 2; st.y = t.hero.y + 1;
  run(t, 30);
  expect(t.w.health).toBe(full - 3);

  resetRocks();
  const u = arena();
  thing('stone', 'flying', -0.2, 1, 2, 0, 0, -10);
  thing('stone', 'flying', 0.2, 1, 2, 0, 0, -10);
  run(u, 30);
  expect(u.w.health).toBe(full - 1);
});

test('a crate falling on the hero from above at 7 m/s throws it', () => {
  const t = arena();
  thing('crate', 'flying', 0, 3.2, 0, 0, -7, 0);
  run(t, 30, () => t.w.act === 'thrown');
  expect(t.w.act).toBe('thrown');
});
