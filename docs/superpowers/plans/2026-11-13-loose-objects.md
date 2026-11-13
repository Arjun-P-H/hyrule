# Loose Objects (Crates and Barrels) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** With `?physics=jolt`, every raider camp has crates and a barrel the hero can lift, carry, stack, stand on, push, roll and throw, and two players see them in the same place.

**Architecture:** A crate and a barrel are two new kinds of rock, so drawing, shadows, the hero's collision, carrying, throwing, pushing and the multiplayer message are the rock code as it stands. A registry owned by the physics session places them at camps and keeps their places; the physics adapter gives them an engine body while they lie still, so they stack.

**Tech Stack:** TypeScript, Bun test, WebGPU/WGSL, jolt-physics 1.1.1 (already installed), Next.js 16.1.3.

**Spec:** `docs/superpowers/specs/2026-11-13-loose-objects-design.md` (read it first; `docs/PHYSICS.md` explains the layer this builds on).

## Global Constraints

- Branch `physics/jolt`. Commit locally only. No push, merge, rebase, reset, stash or branch delete.
- The tree holds the owner's uncommitted work. **Do not edit** `src/lib/combat/world.ts`, `src/lib/combat/foes.ts`, `src/lib/engine/engineCore.ts`, `PROJECT.md` or any other file `git status` shows as modified before you start. This plan needs none of them. Stage only the files each task names (`git add <paths>`, never `-A`).
- With the switch off (the default) nothing may change: no objects, no engine code fetched, same frame cost.
- No new dependency, no new network message, no new exported name that nothing imports (`bun bench/quality-gate.ts` must list no dead export it did not list before).
- Sizes, verbatim from the spec: crate 0.8 m (lifted in both hands) and 1.3 m (pushed); barrel 0.72 m wide, 0.9 m tall. Four objects a camp, 8.5 m from its fire: crate, crate, barrel, big crate. In at 96 m, out at 128 m. Two players agree within 0.5 m.
- Never run commands through `timeout` (it forces Rosetta on this machine). The shell is zsh: quote globs.
- `next build` only through `bun bench/physics.ts` (it builds into `.next/verify-build` and restores `tsconfig.json`).
- Commit messages end with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.
- Baseline on 2026-11-13: `bun test` 670 pass, 0 fail; `bun bench/quality-gate.ts` lists 14 dead exports. Re-run both before Task 1 and use what you measure.

## Review Focus

Each line names the task whose tests pin it.

1. The crate under another is lifted away: the one above must fall, not hang in the air (measured: it hangs unless the engine is told to wake it). Task 5.
2. The hero walks 130 m away and comes back: a crate is where it was left, not back at its camp and not doubled. Task 4.
3. A crate thrown into deep water is gone for good; coming back to the camp does not bring it back. Task 4.
4. A second player who has never been near a camp gets a message about its crate: the crate appears where its owner has it, and that player's later visit to the camp does not make a second one. Task 5.
5. A crate still moving when the hero outruns the land's window: it stops where it is; it must never roll away as a ball. Task 5.

## File Structure

| File | Change | Responsibility |
| --- | --- | --- |
| `src/lib/rocks/models.ts` | modify | the two new meshes |
| `src/lib/rocks/tiers.ts` | modify | `PROP_TIER`, two `ROCK_EXTENT` rows |
| `src/lib/gpu/rocks.wgsl.ts` | modify | wood and iron in `fsRock` |
| `src/lib/rocks/field.ts` | modify | a named free body; the cap spares props |
| `src/lib/combat/stones.ts` | modify | a prop's class from its size |
| `src/lib/physics/props.ts` | create | which objects exist, where, and which are in play |
| `src/lib/physics/rocks.ts` | modify | bodies at rest, waking, freezing |
| `src/lib/physics/session.ts` | modify | runs the registry; messages about props |
| `tests/rocks.test.ts`, `tests/stones.test.ts`, `tests/physicsRocks.test.ts`, `tests/physicsSession.test.ts` | modify | |
| `tests/physicsProps.test.ts` | create | |
| `bench/physicsSync.ts` | modify | the two-player check, with a crate |
| `docs/PHYSICS.md` | modify | a section on objects |

---

### Task 1: The crate and barrel meshes

**Files:**
- Modify: `src/lib/rocks/models.ts`, `src/lib/rocks/tiers.ts`
- Test: `tests/rocks.test.ts`

**Interfaces:**
- Produces: `ROCK_KINDS[8] === 'crate'`, `ROCK_KINDS[9] === 'barrel'`; `ROCK_EXTENT[8]`, `ROCK_EXTENT[9]`; `PROP_TIER` (exported from `tiers.ts`, `= ROCK_TIERS.length`, i.e. 4). Vertex attribute byte 3: 255 stone (every existing vertex already has it), 0 wood, 128 iron.

- [ ] **Step 1: Write the failing tests** in `tests/rocks.test.ts`

```ts
it('a crate and a barrel are kinds 8 and 9, and no tier scatters them', () => {
  expect(ROCK_KINDS.indexOf('crate')).toBe(8);
  expect(ROCK_KINDS.indexOf('barrel')).toBe(9);
  for (const t of ROCK_TIERS) for (const k of t.kinds) expect(k).toBeLessThan(8);
  expect(PROP_TIER).toBe(ROCK_TIERS.length);
});

it('the crate is a unit cube and the barrel a drum of radius 0.4, both centred', () => {
  expect(models.extent[8].top).toBeCloseTo(0.5, 3);
  expect(models.extent[8].bottom).toBeCloseTo(-0.5, 3);
  expect(models.extent[8].rxz).toBeCloseTo(Math.SQRT1_2, 2);
  expect(models.extent[9].top).toBeCloseTo(0.5, 3);
  expect(models.extent[9].bottom).toBeCloseTo(-0.5, 3);
  expect(models.extent[9].rxz).toBeGreaterThan(0.39);
  expect(models.extent[9].rxz).toBeLessThan(0.42);
});

it('the material byte: stone 255 on every rock vertex, wood 0 or iron 128 on every prop vertex', () => {
  const a = new Uint8Array(models.vertices);
  models.meshes.forEach((m, i) => {
    const prop = Math.floor(i / ROCK_LODS) >= 8;
    for (let v = m.first; v < m.first + m.count; v++) {
      const mat = a[v * ROCK_VERTEX_BYTES + 19];
      if (prop) expect(mat === 0 || mat === 128).toBe(true); else expect(mat).toBe(255);
    }
  });
});

it("the barrel's coarsest mesh has at least 10 sides (a 6-sided hull does not roll)", () => {
  const m = models.meshes[9 * ROCK_LODS + ROCK_LODS - 1], dv = new DataView(models.vertices), seen = new Set<string>();
  for (let v = m.first; v < m.first + m.count; v++) {
    const o = v * ROCK_VERTEX_BYTES, x = dv.getFloat32(o, true), y = dv.getFloat32(o + 4, true), z = dv.getFloat32(o + 8, true);
    if (Math.abs(y + 0.5) < 1e-4 && Math.hypot(x, z) > 0.3) seen.add(`${x.toFixed(3)},${z.toFixed(3)}`);
  }
  expect(seen.size).toBeGreaterThanOrEqual(10);
});
```

- [ ] **Step 2: Run them, see them fail**

Run: `bun test tests/rocks.test.ts`
Expected: the four new tests FAIL (`indexOf('crate')` is −1); the existing ones pass.

- [ ] **Step 3: Add the kinds and meshes in `models.ts`**

Append `'crate', 'barrel'` to `ROCK_KINDS`. `SHAPES` and `buildMesh` stay typed to the stone kinds (`Exclude<RockKind, 'cluster' | 'crate' | 'barrel'>`). Add `function buildProp(kind: 'crate' | 'barrel', lod: number): Mesh` and call it from `buildRockModels` for those two kinds. Every face is three vertices of its own with the face's normal; attribute bytes are `[occlusion, 255, 0, material]`.

- Crate: a cube of half-extent 0.5. Level 0: each face is a frame 0.08 wide flush with the face and a panel set back 0.03, with the four walls between them (occlusion 170 on the walls and panel, 255 on the frame). Levels 1 and 2: the plain cube (12 triangles). Material 0 throughout.
- Barrel: a lathe about y. Level 0 profile (y, radius): (−0.5, 0.36), (−0.25, 0.39), (0, 0.40), (0.25, 0.39), (0.5, 0.36), 20 sides, flat caps, and two hoops (|y| from 0.28 to 0.36) standing 0.012 proud with material 128. Level 1: 14 sides, level 2: 10 sides, both with the three-point profile (−0.5, 0.36), (0, 0.40), (0.5, 0.36) and no hoops. Material 0 except the hoops.

- [ ] **Step 4: Add to `tiers.ts`**

`export const PROP_TIER = ROCK_TIERS.length;` with a one-line comment (a crate or a barrel: a body that never had a cell), and two rows of `ROCK_EXTENT`: `{ rxz: 0.707, top: 0.5, bottom: -0.5 }` and the barrel's `{ rxz: <what the mesh measures>, top: 0.5, bottom: -0.5 }` (the existing test `ROCK_EXTENT is what the meshes measure` checks it to 0.005).

- [ ] **Step 5: Run the tests**

Run: `bun test tests/rocks.test.ts tests/stones.test.ts tests/physicsRocks.test.ts`
Expected: all PASS (the physics test `every kind of rock makes a hull` now covers ten kinds).

- [ ] **Step 6: Commit**

```bash
git add src/lib/rocks/models.ts src/lib/rocks/tiers.ts tests/rocks.test.ts
git commit -m "feat(rocks): crate and barrel meshes"
```

---

### Task 2: Wood and iron in the rock shader

**Files:**
- Modify: `src/lib/gpu/rocks.wgsl.ts` (`RkOut`, `vsRock`, `fsRock`)

**Interfaces:**
- Consumes: the material byte from Task 1 (the vertex input `attr.w`: 1.0 stone, 0.0 wood, about 0.5 iron).

- [ ] **Step 1: Measure the frame cost before the change**

Run: `bun bench/physics.ts --cost`
Record the four numbers it prints (off / on / on / off). If a browser is drawing in the background, close it first (`ioreg -r -d 1 -c IOAccelerator | grep -i "Device Utilization"` should be near idle).

- [ ] **Step 2: Carry the material to the fragment shader**

`RkOut.attr` becomes `vec4f`: `(attr.x, attr.y, the size, attr.w)`. Update `vsRock`'s overflow branch to match. Uses of `i.attr.z` (the size) stay as they are.

- [ ] **Step 3: The wood branch in `fsRock`**

When `i.attr.w < 0.75` the fragment is a prop. It skips the stone texture (`rockMix`, `rockFine`), the weathering, the soil at the foot and the moss, and takes its colour so:
- wood (`attr.w < 0.25`): linear `vec3f(0.30, 0.19, 0.10) * (0.85 + 0.3 * tv)`, times a grain of `1.0 + 0.12 * vnoise(...)` stretched fourteen to one along the object's own y (`i.loc.y`);
- iron (otherwise): `vec3f(0.07, 0.07, 0.08)`.

Snow, the sun and its shadows, the occlusion byte, the ambient light and the fog apply as for rocks. Keep derivatives where they are (taken before any branch).

- [ ] **Step 4: Type-check and lint**

Run: `bunx tsc --noEmit -p . && bunx eslint src/lib/gpu/rocks.wgsl.ts`
Expected: no output.

- [ ] **Step 5: The shader compiles and the game draws, switch off and on**

Run: `bun bench/physics.ts`
Expected: `off: ok` and `on: ok` (it fails on any console error, which is where a WGSL error shows).

- [ ] **Step 6: Measure the frame cost after**

Run: `bun bench/physics.ts --cost --no-build`
Expected: each of the four numbers within 0.2 ms of Step 1's (the noise between runs). This also covers the 12 new draw buckets. If any is more than 0.2 ms worse on two runs, stop and report the numbers: do not tune.

- [ ] **Step 7: Commit**

```bash
git add src/lib/gpu/rocks.wgsl.ts
git commit -m "feat(rocks): wood and iron for crates and barrels"
```

---

### Task 3: A named free body, and what the hero can do with it

**Files:**
- Modify: `src/lib/rocks/field.ts`, `src/lib/combat/stones.ts`
- Test: `tests/stones.test.ts`

**Interfaces:**
- Consumes: `PROP_TIER` (Task 1).
- Produces, from `field.ts`:
  - `looseBody(tier: number, ix: number, iz: number, kind: number, size: number, rnd: number): RockBody` — a new body named by that cell key, axes 1, measured, `state: 'loose'`, `struck: 0xffffffff`, at the origin, **not** yet among the free ones.
  - `addFree(b: RockBody, seed: number): void` — follows `seed` first (the field empties its free list when the seed changes, so a body added before the field knows the seed would be lost), then `b` joins the free bodies; nothing happens if it is there.
  - `FREE_CAP` is 64, and the cap never evicts a body of `PROP_TIER`.
- Produces, from `stones.ts`: `stoneClass(b)` for `b.tier === PROP_TIER`: 1 if `reach <= handMax`, 2 if `<= liftMax`, 3 if `<= rollMax` and `height <= rollTall`, else 0 (and 0 when not `'ground'` or `'loose'`, as now).

- [ ] **Step 1: Write the failing tests** in `tests/stones.test.ts`

```ts
describe('crates and barrels are rocks that never had a cell', () => {
  const at = (b: RockBody, x: number, z: number) => { b.x = x; b.z = z; b.y = elevation(x, z, SEED, 0) + 0.5 * b.size; return b; };

  it('a 0.8 m crate and a barrel are lifted in both hands, a 1.3 m crate is pushed', () => {
    resetRocks();
    expect(stoneClass(looseBody(PROP_TIER, 0, 0, 8, 0.8, 1))).toBe(2);
    expect(stoneClass(looseBody(PROP_TIER, 0, 1, 9, 0.9, 1))).toBe(2);
    expect(stoneClass(looseBody(PROP_TIER, 0, 2, 8, 1.3, 1))).toBe(3);
  });

  it('a crate is solid by its shape: its top is 0.8 m over its foot, and there is none off it', () => {
    resetRocks();
    const b = at(looseBody(PROP_TIER, 0, 0, 8, 0.8, 1), SPAWN.x + 3, SPAWN.z);
    addFree(b, SEED);
    expect(rockTopAt(b, b.x, b.z)).toBeCloseTo(b.y + 0.4, 1);
    expect(rockTopAt(b, b.x + 0.3, b.z + 0.3)).toBeCloseTo(b.y + 0.4, 1);
    expect(rockTopAt(b, b.x + 0.6, b.z)).toBe(-Infinity);
    expect(rockBodiesNear(b.x, b.z, SEED, 1, [])).toContain(b);
  });

  it('it is drawn from the list as its kind, and found again by its name', () => {
    resetRocks();
    const b = at(looseBody(PROP_TIER, 5, 9, 9, 0.9, 77), SPAWN.x + 3, SPAWN.z);
    addFree(b, SEED); addFree(b, SEED);
    expect(freeRocks().filter((r) => r === b).length).toBe(1);
    expect(rockOfCell(PROP_TIER, 5, 9, SEED)).toBe(b);
    const f = packRocks(b.x, b.z, createRockFrame()), u = new Uint32Array(f.list);
    const rows = Array.from({ length: f.nList }, (_, i) => [u[i * 16 + 12], u[i * 16 + 13], u[i * 16 + 15]]);
    expect(rows).toContainEqual([PROP_TIER, 9, 0]);
  });

  it('seventy rocks taken up never push a crate out of the free list', () => {
    resetRocks();
    const b = at(looseBody(PROP_TIER, 0, 0, 8, 0.8, 1), SPAWN.x, SPAWN.z);
    addFree(b, SEED);
    let taken = 0;
    for (let d = 0; d < 20000 && taken < 70; d += 4) { // (widen the walk if this land has fewer stones)
      for (const r of rockBodiesNear(SPAWN.x + d, SPAWN.z, SEED, 1, [])) if (r.state === 'ground' && r.tier === 1 && taken < 70) { takeRock(r); taken++; }
    }
    expect(taken).toBe(70);
    expect(freeRocks()).toContain(b);
    expect(freeRocks().length).toBeLessThanOrEqual(65);
  });
});
```

(Use the file's own names for the seed and the spawn; import `looseBody`, `addFree`, `rockOfCell`, `takeRock`, `PROP_TIER`, `stoneClass` as needed.)

- [ ] **Step 2: Run them, see them fail**

Run: `bun test tests/stones.test.ts`
Expected: FAIL, `looseBody` is not exported.

- [ ] **Step 3: Implement in `field.ts` and `stones.ts`**

`looseBody` builds on the private `newBody`, `cellKey` and `measure`; `addFree` calls the private `follow(seed)` first. In `takeRock`, the oldest-lying search skips `tier === PROP_TIER`. `rockOfCell` needs no change: it finds a free body by its key before it looks at the tier. Update the header comment of `stones.ts` with one sentence on crates and barrels.

- [ ] **Step 4: Run the tests**

Run: `bun test tests/stones.test.ts tests/rocks.test.ts tests/physicsRocks.test.ts tests/physicsSession.test.ts`
Expected: all PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/rocks/field.ts src/lib/combat/stones.ts tests/stones.test.ts
git commit -m "feat(rocks): a named free body the hero lifts or pushes by its size"
```

---

### Task 4: The registry: which objects exist and which are in play

**Files:**
- Create: `src/lib/physics/props.ts`
- Test: `tests/physicsProps.test.ts` (create)

**Interfaces:**
- Consumes: `looseBody`, `addFree`, `dropRock`, `freeRocks` (`rocks/field.ts`); `PROP_TIER`; `campInCell(ix, iz, seed)`, `spawnCamp(seed)`, `campsNear(x, z, range, seed, out)` and the `Camp` type (`combat/foes.ts`, read-only); `FOE.campCell`; `elevation`, `slope`, `waterLevel` (`terrainMath`); `hash01` (`noise`); `worldOf` (`world`).
- Produces:

```ts
export const PROPS = { ring: 8.5, in: 96, out: 128 } as const;
export class Props {
  constructor(seed: number);
  /** Once a frame, (x, z) the hero: makes the objects of camps coming into range, brings in those within PROPS.in, takes out those lying still beyond PROPS.out. */
  near(x: number, z: number): void;
  /** The object named (ix, iz), made if this game has not met it, and in play; null if there is none. */
  ofCell(ix: number, iz: number): RockBody | null;
}
```

**Rules the tests do not spell out:**
- A name: `ix` is the camp's cell x (`Math.floor(camp.x / FOE.campCell)`), `iz` is the camp's cell z × 8 + n. A cell's own camp uses n 0–3, the spawn camp n 4–7 (it can share a cell with another). So `n = ((iz % 8) + 8) % 8` and the cell z is `Math.floor(iz / 8)`.
- What n is: 0 and 1 a crate (kind 8, size 0.8), 2 a barrel (kind 9, size 0.9), 3 a big crate (kind 8, size 1.3); the same for n − 4 at the spawn camp.
- Where: `a = 2π · hash01(cx, cz, seed + 23000)`; object n stands at angle `a + (n − 1.5) · 0.22` on a ring `PROPS.ring` from the fire, its origin half its height over the land, turned about y by `2π · hash01(ix, iz, seed + 23001)`. `rnd` is `Math.floor(hash01(ix, iz, seed + 23002) · 2³²)`.
- An object whose spot is under water (`elevation < waterLevel + 0.3`) or steep (`slope > 0.5`) does not exist: `ofCell` returns null.
- No objects where `worldOf(seed) === 'clouds'`.
- `near` re-adds only objects it took out itself. One that is known but neither among the free bodies nor taken out by `near` was dropped by the game (it sank): it stays gone.
- `near` looks at every object it knows each frame. `// shortcut: every known object is looked at each frame (four a camp visited), upgrade to a grid if a session ever knows thousands.`

- [ ] **Step 1: Write the failing tests** in `tests/physicsProps.test.ts`

```ts
import { beforeEach, expect, test } from 'bun:test';
import { DEFAULT_SEED as SEED, FOE, SPAWN } from '../src/lib/constants';
import { spawnCamp } from '../src/lib/combat/foes';
import { dropRock, freeRocks, resetRocks } from '../src/lib/rocks/field';
import { PROP_TIER } from '../src/lib/rocks/tiers';
import { elevation } from '../src/lib/terrainMath';
import { PROPS, Props } from '../src/lib/physics/props';

const camp = spawnCamp(SEED)!;
const props = () => freeRocks().filter((b) => b.tier === PROP_TIER);
beforeEach(() => resetRocks());

test('the spawn has a camp (the tests below stand on it)', () => { expect(camp).not.toBeNull(); });

test('a camp in range has its crates, barrel and big crate in a row 8.5 m from the fire, on the land', () => {
  const p = new Props(SEED);
  p.near(camp.x, camp.z);
  const got = props();
  expect(got.length).toBeGreaterThanOrEqual(1);
  expect(got.length).toBeLessThanOrEqual(4);
  for (const b of got) {
    expect(Math.hypot(b.x - camp.x, b.z - camp.z)).toBeCloseTo(PROPS.ring, 1);
    expect(b.y - elevation(b.x, b.z, SEED, 0)).toBeCloseTo(0.5 * b.size, 1);
    expect(b.state).toBe('loose');
    expect([8, 9]).toContain(b.kind);
  }
  p.near(camp.x, camp.z);
  expect(props().length).toBe(got.length);
});

test('two games make the same objects', () => {
  const a = new Props(SEED); a.near(camp.x, camp.z);
  const mine = props().map((b) => [b.ix, b.iz, b.kind, b.size, b.x, b.y, b.z, b.qy, b.qw, b.rnd]);
  resetRocks();
  const b = new Props(SEED); b.near(camp.x + 20, camp.z - 15);
  expect(props().map((r) => [r.ix, r.iz, r.kind, r.size, r.x, r.y, r.z, r.qy, r.qw, r.rnd])).toEqual(mine);
});

test('nothing beyond 96 m of the hero; a crate carried off is where it was left after a walk of 130 m and back', () => {
  const p = new Props(SEED);
  p.near(camp.x + PROPS.in + PROPS.ring + 5, camp.z);
  expect(props().length).toBe(0);
  p.near(camp.x, camp.z);
  const b = props()[0], n = props().length;
  b.x += 6; b.z += 2;
  p.near(b.x + 130, b.z);
  expect(freeRocks()).not.toContain(b);
  p.near(b.x, b.z);
  expect(freeRocks()).toContain(b);
  expect(props().length).toBe(n);
  expect(Math.hypot(b.x - camp.x, b.z - camp.z)).toBeGreaterThan(PROPS.ring - 7);
});

test('a moving object is not taken out, however far the hero is', () => {
  const p = new Props(SEED);
  p.near(camp.x, camp.z);
  const b = props()[0];
  b.state = 'flying';
  p.near(camp.x + 400, camp.z);
  expect(freeRocks()).toContain(b);
});

test('one the game dropped (sunk) stays gone', () => {
  const p = new Props(SEED);
  p.near(camp.x, camp.z);
  const b = props()[0], n = props().length;
  dropRock(b);
  p.near(camp.x, camp.z);
  p.near(camp.x + 300, camp.z);
  p.near(camp.x, camp.z);
  expect(props().length).toBe(n - 1);
  expect(p.ofCell(b.ix, b.iz)).toBe(b);
  expect(freeRocks()).toContain(b); // (asked for by name, as a message does: it is in play again)
});

test('ofCell makes an object this game has not met, the same one near() would; a name with no camp is null', () => {
  const p = new Props(SEED);
  const cx = Math.floor(camp.x / FOE.campCell), cz = Math.floor(camp.z / FOE.campCell);
  const made = [4, 5, 6, 7].map((n) => p.ofCell(cx, cz * 8 + n)).filter((b) => b);
  expect(made.length).toBeGreaterThanOrEqual(1);
  const before = props().length;
  p.near(camp.x, camp.z);
  expect(props().length).toBe(before);
  expect(p.ofCell(cx + 100000, 3)).toBeNull();
});

test('no objects in the cloud world', () => {
  const clouds = worldSeed(SEED, 'clouds');
  expect(worldOf(clouds)).toBe('clouds');
  const p = new Props(clouds);
  p.near(camp.x, camp.z);
  expect(props().length).toBe(0);
});
```

(`worldOf` and `worldSeed` come from `../src/lib/world`.)

- [ ] **Step 2: Run them, see them fail**

Run: `bun test tests/physicsProps.test.ts`
Expected: FAIL, cannot find `../src/lib/physics/props`.

- [ ] **Step 3: Implement `src/lib/physics/props.ts`** to the interface and rules above.

- [ ] **Step 4: Run the tests**

Run: `bun test tests/physicsProps.test.ts`
Expected: all PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/physics/props.ts tests/physicsProps.test.ts
git commit -m "feat(physics): crates and a barrel at every camp, kept where they are left"
```

---

### Task 5: Objects as bodies: stacking, waking, freezing, and other players

**Files:**
- Modify: `src/lib/physics/rocks.ts`, `src/lib/physics/session.ts`
- Test: `tests/physicsRocks.test.ts`, `tests/physicsSession.test.ts`

**Interfaces:**
- Consumes: `Props` (Task 4); `looseBody`, `addFree` (Task 3); `PhysicsWorld.wakeBox(x0, y0, z0, x1, y1, z1)`, `windowHolds`, `addHull` (existing).
- Produces:
  - `RockBodies.ensure(b: RockBody): void` — gives a body lying still its engine body, if it has none and the window holds it.
  - `RockBodies.release(b)` first wakes the bodies within `b.reach + 0.3` of it (all rocks, not only props).
  - `RockBodies.step(b, dt)`: for `b.tier === PROP_TIER` outside the window, it releases the body, sets `'loose'`, zeroes the velocity and turning, and returns `'rest'` (never `stepRock`).
  - `PhysicsSession.frame()`: `props.near(x, z)`, then `ensure` for every free body of `PROP_TIER` that is `'loose'`, both before `world.advance(dt)`.
  - `PhysicsSession.receive()`: a message whose tier is `PROP_TIER` is looked up with `props.ofCell(ix, iz)` instead of `rockOfCell`.

- [ ] **Step 1: Write the failing tests**

In `tests/physicsRocks.test.ts` (use the file's `onLand`-style helper and its flat spot; `crate(n, x, y, z)` below is `looseBody(PROP_TIER, 0, n, 8, 0.8, 1)` placed there and `addFree(b, SEED)`d):

```ts
describe('crates as bodies', () => {
  test('two crates put one on the other rest stacked; lifting the lower one away lets the upper one fall', () => {
    // a, b at the flat spot: a on the land (origin 0.4 over it), b 0.85 over a
    // each frame: rocks.ensure(a); rocks.ensure(b); w.advance(DT); rocks.sweep(freeRocks()); step every 'flying'/'rolling' one
    // after 4 s:
    expect(a.state).toBe('loose'); expect(b.state).toBe('loose');
    expect(b.y - a.y).toBeCloseTo(0.8, 1);
    expect(Math.hypot(b.x - a.x, b.z - a.z)).toBeLessThan(0.1);
    // the hero takes a: 
    a.state = 'carried';
    // 3 s more of the same loop:
    expect(b.y - land).toBeLessThan(0.55);
    expect(b.state).toBe('loose');
  });

  test('a stone thrown at a crate at rest sets it moving, and it comes to rest again', () => {
    // crate asleep after 2 s; a tier-1 stone taken from the land, 'flying' at it from 4 m at 17 m/s
    // within 1 s: expect(crate.state).toBe('rolling');  within 8 s: expect(crate.state).toBe('loose');
    // expect(Math.hypot(crate.x - x0, crate.z - z0)).toBeGreaterThan(0.002);
  });

  test('a crate the window does not hold stops where it is: it is never a rolling ball', () => {
    const b = crate(0, far.x, far.y + 3, far.z);            // far: 200 m from the window's middle
    b.state = 'flying'; b.vx = 6; b.vy = 2;
    expect(rocks.step(b, DT)).toBe('rest');
    expect(b.state).toBe('loose');
    expect([b.vx, b.vy, b.vz, b.wx, b.wy, b.wz]).toEqual([0, 0, 0, 0, 0, 0]);
    expect([b.x, b.y, b.z]).toEqual([far.x, far.y + 3, far.z]);
    expect(rocks.has(b)).toBe(false);
  });

  test('ensure() gives nothing to a carried crate or one off the window, and one body however often it is asked', () => {
    // expect(rocks.count) after each case: 0, 0, then 1 after three ensure(b) calls on a crate at the flat spot
  });
});
```

In `tests/physicsSession.test.ts` (the file's `lateSampler`, `step` and message helpers):

```ts
test('a session near a camp has its crates as bodies at rest on the land within 3 s', async () => {
  // session at the spawn camp; step 180 frames, each stepping every flying/rolling free rock through ses.stepRock
  // props = free bodies of PROP_TIER
  expect(props.length).toBeGreaterThanOrEqual(1);
  for (const b of props) {
    expect(b.state).toBe('loose');
    expect(b.y - E(b.x, b.z)).toBeGreaterThan(0.2);
    expect(b.y - E(b.x, b.z)).toBeLessThan(0.5 * b.size + 0.35);
  }
  expect(ses.bodies).toBeGreaterThanOrEqual(props.length + 1); // (and the land's window)
});

test('another player’s crate: a game that never met the camp gets it where its owner has it, and makes no second one there', async () => {
  // session A at the camp makes its props; take one, b0: remember [ix, iz, kind, size]
  // resetRocks(); session B 600 m from the camp: no props
  // B.receive([ROCK_MSG.state, PROP_TIER, ix, iz, 2, X, Y, Z, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0])  with (X, Z) 3 m from B's hero
  const got = freeRocks().filter((b) => b.tier === PROP_TIER);
  expect(got.length).toBe(1);
  expect([got[0].kind, got[0].size]).toEqual([kind, size]);
  expect([got[0].x, got[0].y, got[0].z]).toEqual([X, Y, Z]);
  // B walks to the camp (B.frame there):
  expect(freeRocks().filter((b) => b.ix === ix && b.iz === iz).length).toBe(1);
  // malformed: a non-integer iz, and a name with no camp, are dropped without a throw
});

test('a crate thrown by this game is sent by its name and, once at rest, once more', async () => {
  // throw a prop ('flying'), step until 'loose'; collect ses.outgoing(now) every frame with now advancing 16.7 ms
  // every message for it has [1] === PROP_TIER, [2] === b.ix, [3] === b.iz; the last has [4] === 2
});
```

Write each test body out in full in the style of its neighbours in the same file; the assertions above are the ones it must make.

- [ ] **Step 2: Run them, see them fail**

Run: `bun test tests/physicsRocks.test.ts tests/physicsSession.test.ts`
Expected: the new tests FAIL (`ensure` is not a function; a session makes no props); the old ones pass.

- [ ] **Step 3: Implement in `rocks.ts`**

`ensure` is the body-making half of `step` (the hull, `ROCK_TURN_DAMPING`, `remember`, the thud mark at −1) with zero velocity. `sweep` already turns a `'loose'` body that the engine has awake into `'rolling'`, which is how a new or knocked crate gets stepped; leave it. Update the file's header comment.

- [ ] **Step 4: Implement in `session.ts`**

One `Props` a session, made in the constructor from its seed. `frame` and `receive` as the Interfaces block says. Update the file's header comment (objects have bodies at rest; their names).

- [ ] **Step 5: Run the tests**

Run: `bun test tests/physicsRocks.test.ts tests/physicsSession.test.ts tests/physicsProps.test.ts tests/stones.test.ts`
Expected: all PASS.

- [ ] **Step 6: Commit**

```bash
git add src/lib/physics/rocks.ts src/lib/physics/session.ts tests/physicsRocks.test.ts tests/physicsSession.test.ts
git commit -m "feat(physics): crates and barrels are bodies at rest: they stack, wake and agree between players"
```

---

### Task 6: In the real game, two players, cost, docs

**Files:**
- Modify: `bench/physicsSync.ts`, `docs/PHYSICS.md`

**Interfaces:**
- Consumes: everything above; `window.__hyrule.freeRocks()` (development builds only).

- [ ] **Step 1: The whole suite and the gates**

Run: `bun test` — Expected: 0 fail, and at least 17 more passing than the baseline you measured.
Run: `bunx tsc --noEmit -p . && bunx eslint src/lib/physics src/lib/rocks src/lib/combat/stones.ts src/lib/gpu/rocks.wgsl.ts tests/physicsProps.test.ts bench/physicsSync.ts` — Expected: no output.
Run: `bun bench/quality-gate.ts` — Expected: the same 14 dead exports it lists today (it takes a few minutes), none of them in a file this plan touched.

- [ ] **Step 2: The switch, off and on, in a production build**

Run: `bun bench/physics.ts`
Expected: `off: ok`, `on: ok`.

- [ ] **Step 3: Frame cost with objects in play**

Run: `bun bench/physics.ts --cost --no-build`
Expected: on within 0.2 ms of off (the hero starts 40–75 m from the spawn camp, so its four objects are bodies during the run). Record the four numbers.

- [ ] **Step 4: Two players and a crate** — extend `bench/physicsSync.ts`

Add `--prop`: instead of a small stone, the first client is stood 1.2 m from the nearest free body of `PROP_TIER` with `stoneClass` 2 (found through `window.__hyrule.freeRocks()` after being stood at the spawn camp for 3 s), lifts it (E), throws it (J), and when it is at rest the second client's body of the same `(tier, ix, iz)` must lie within 0.5 m. Three throws, as the stones.

Run (two terminals): `node server.mjs`, then `bun bench/physicsSync.ts --base=http://localhost:3100 --prop`
Expected: `3/3 agree`. Also run it without `--prop`: stones still `3/3`.

- [ ] **Step 5: A picture for the owner**

In the same run, save one screenshot of the first client standing at the camp's objects (`Page.captureScreenshot`, to `bench/out/props.png`; make the folder if needed and do not commit the image). Look at it: the crates read as wooden crates and the barrel as a barrel with two dark hoops. If the wood reads wrong, adjust only the constants of Task 2 Step 3.

- [ ] **Step 6: Document** in `docs/PHYSICS.md`

A section "Crates and barrels": what they are (rocks of kinds 8 and 9, tier 4), where they come from (`physics/props.ts`), the three rules of bodies at rest, their names on the wire, the measured numbers from this task, and the known limits copied from the spec's "Not in this slice". Add to "Rules for new bodies": a body taken out of the engine must wake what rested on it.

- [ ] **Step 7: Commit**

```bash
git add bench/physicsSync.ts docs/PHYSICS.md
git commit -m "docs(physics): crates and barrels; bench: two players and a crate"
```

---

## After this plan

Not part of it, and the owner's to decide: play with `?physics=jolt` and, if it holds up, make it the default (one line in `engineCore.ts`, which carries the owner's uncommitted work). Next slices, in the order already proposed: contraptions (constraints, a hero body in the engine so walking pushes things), then rewind, wind, appearing solids and portals.
