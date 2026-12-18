# Hero Knockdown Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Flying and rolling objects strike the hero: a light knock from small or slow things, a fall onto the limp body from heavy, fast ones.

**Architecture:** The hero becomes one more target in `CombatWorld.stepStones` (`src/lib/combat/world.ts`), which already sweeps every moving object against foes and beasts. A heavy hit calls the existing `smashHero` / `throwHero`. The hero's own throws and pushes carry a hero bit in `b.struck`. A peer's object (a puppet of the physics session) hits the local hero even though its `struck` is `0xffffffff`. Nothing new runs in the engine.

**Tech Stack:** TypeScript, bun:test, jolt-physics (only through the existing `PhysicsSession`).

**Spec:** `docs/superpowers/specs/2026-11-16-hero-knockdown-design.md`

## Global Constraints

- The hero's body is a segment from y + 0.55 to y + 1.4, with radius 0.35 + the object's `roll × 0.85`, swept as for foes.
- The speed that counts is the speed toward the hero, `v · n`. It must be at least `STONE.flyHarm` (3) when flying and `STONE.rollHarm` (1.4) when rolling.
- Light hit: 1 quarter through `hurt()`. Heavy hit: something that is not `isStone`, with `v · n ≥ 6`. It takes 2 quarters and throws the hero at 0.6 × the object's velocity plus a 3 m/s pop. The object loses half its speed.
- A shield facing the object blocks a light hit (`block`, no harm). A heavy hit through the shield throws the hero with no harm.
- A dodge, `invulnerable > 0`, thrown, dead, or clinging to a colossus: the object passes.
- Hero bit is bit 30 of `b.struck`; foes use bits 0–11. The hero is hit once per flight.
- On a horse, a heavy hit throws the hero off.
- `world.ts` and `engineCore.ts` have the owner's uncommitted changes. Edit only the spots named here.
- Never `git stash`, never `git add` a whole owner file, never use `timeout`.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Owner-file commits:** the user is asked at handoff how to commit hunks in `world.ts` / `engineCore.ts`. If the user picks "only mine", stage them with a patch:
  - `cp` the file to the scratchpad before the task's first edit
  - after the edits: `diff -u --label a/<path> --label b/<path> <copy> <path> > mine.patch && git apply --cached --recount mine.patch`
  - check that `git diff --cached -- <path>` shows only this task's lines
  - With no answer, leave those hunks unstaged and say so.

## Review Focus

1. **Two objects reach the hero in the same frame.** The second finds the hero invulnerable, so the hero takes one hurt, not two. Test in Task 1.
2. **A barrel that has thrown the hero is still rolling.** It does not strike again while it moves; a different object can, once `invulnerable` has run out. Test in Task 1.
3. **A crate falling onto the hero from above** (off a ledge, out of a float). `v · n` points down along the fall, so 7 m/s throws the hero. Test in Task 1.
4. **Shield up, object from behind.** That is no guard: the hero is harmed. Test in Task 1.
5. **Hit on horseback.** A heavy hit must leave the hero thrown, not snapped back into the saddle by `horses.seat`. Task 2 has a one-line wiring change; `engineCore` has no unit harness, so the final review checks it by reading.

---

### Task 1: The hero as a target in `stepStones`

**Files:**
- Modify: `src/lib/combat/stones.ts:18-52` (STONE)
- Modify: `src/lib/combat/world.ts:201` (rockPhysics type), `:238` area (fields), `:1697` and `:1723` (throw and push marks), `:1741-1803` (stepStones)
- Modify: `src/lib/physics/session.ts:122`: `private isPuppet` becomes public. It must land with the type change, or `tsc` fails at every `rockPhysics = session` assignment.
- Test: `tests/heroKnock.test.ts` (new); `tests/physicsSession.test.ts` (two tests, using `campSession`, `msg`, `propsNow`); `tests/physicsCart.test.ts` (one test, using `carted`, `hero`, `YAW`)

**Interfaces:**
- Produces:
  - `STONE.heroHeavy = 6`: m/s toward the hero from which a non-stone throws the hero.
  - `STONE.heroQuarters = [1, 2]`: quarters for a light and a heavy hit.
  - `STONE.heroThrow = 0.6`: share of the object's velocity given to the thrown hero.
  - `STONE.heroPop = 3`: upward m/s.
  - `CombatWorld.heroLocal: ArrayLike<number> | null = null`: the rig's hero-local joints, used to throw the hero. When it is null, a heavy hit does not throw (see Step 3).
  - `CombatWorld.rockPhysics` type gains `isPuppet?(b: RockBody): boolean`.
  - Module-level `const HERO_BIT = 1 << 30` in world.ts. Do not export it (dead-export rule).
  - `PhysicsSession.isPuppet: (b: RockBody) => boolean`: public; keep it an arrow so `this` stays bound.

- [ ] **Step 1: Write the failing tests** in `tests/heroKnock.test.ts`.

Setup:
- A flat spot near `spawnCamp(SEED)`, found as `tests/rockMeet.test.ts:14-21` finds `CX, CZ` (copy that block).
- `arena()` returns `{ w, hero, inp, rig }`:
  - `createHeroState(CX, CZ, 0, SEED)` (the hero faces +z)
  - `w.campsOn = false`; `inp.camYaw = 0`
  - `rig = createHeroRig()`, then `updateHeroRig(rig, hero, 1/60, w.pose)`, then `w.heroLocal = rig.local`
- `run(t, frames, each?)`: each frame calls `w.step(1/60, inp)`, then `updateHeroRig(rig, w.hero, w.heroDt, w.pose)`.
- `events(w)`: as in `tests/combat.test.ts:99`.
- `thing(kind, size, dz, dy, v, state)`: `looseBody(tier, 9000, 72000 + n++, kind, size, 0.5)`.
  - Place it at `(CX, groundY + dy, CZ + dz)` and give it velocity `v` toward the hero along −z.
  - Set `state`, `still = 0`, `struck = 0`, then `addFree(b, SEED)`.
  - Barrel: `PROP_TIER`, `ROCK_KINDS.indexOf('barrel')`, size 0.9. Crate: `ROCK_PROP_KIND`, 0.8. Stone: tier 1, `ROCK_KINDS.indexOf('stone')`, 0.3. Assert `stone.reach <= STONE.handMax` as a precondition.
- `beforeEach(resetRocks)`.
- `full = COMBAT.hearts * 4`.

Tests (names and assertions):

```ts
test('a barrel rolling at the hero at 7 m/s throws it limp: 2 quarters, and the barrel slows')
  // barrel rolling, dz 2, dy 0.45, v 7. Run until act === 'thrown' (≤ 30 frames).
  expect(w.act).toBe('thrown'); expect(w.health).toBe(full - 2);
  expect(Math.hypot(b.vx, b.vz)).toBeLessThan(4);          // half of ~7, less friction
test('a stone of one hand at 10 m/s staggers it by 1 quarter')
  // stone flying, dz 2, dy 1, v 10
  expect(w.health).toBe(full - 1); expect(w.act).not.toBe('thrown');
test('walking into a still crate does nothing')
  // crate loose, dz 1.5; inp.forward = 1 for 60 frames
  expect(w.health).toBe(full); expect(['hurt', 'thrown']).not.toContain(w.act);
test('the hero’s own throw never hits it, even coming back')
  // lift a stone and throw it through the real input path (as tests/stones.test.ts press() does).
  // Once released, point its velocity back at the hero at 10 m/s, as a bounce off a wall would. Run 30 frames.
  expect(w.health).toBe(full);
test('an object that harms no one (dropped, conjured, rewound: struck 0xffffffff) never hits')
  // stone flying v 10, struck = 0xffffffff
  expect(w.health).toBe(full);
test('a facing shield blocks a light hit')
  // inp.guard = true; run until act === 'guard'; then stone flying from +z at v 10
  expect(w.health).toBe(full); expect(seen).toContain('block');
test('from behind, the shield is no guard')
  // guard as above; stone from −z (dz −2) flying toward +z at v 10
  expect(w.health).toBe(full - 1);
test('a heavy hit through the shield throws the hero without harm')
  // guard; barrel flying from +z, dy 1, v 8
  expect(w.act).toBe('thrown'); expect(w.health).toBe(full);
test('an invulnerable hero is untouched')
  // w.invulnerable = 1; barrel flying v 8
  expect(w.health).toBe(full); expect(w.act).not.toBe('thrown');
test('one hit per flight, and two objects in one frame harm once')
  // (a) barrel rolling v 7 throws the hero; run 120 more frames, the barrel still moving at first
  expect(w.health).toBe(full - 2);
  // (b) new arena: two stones side by side (x ± 0.2), flying v 10, in the same frame
  expect(w.health).toBe(full - 1);
test('a crate falling on the hero from above at 7 m/s throws it')
  // crate flying at dz 0, dy 3.2, velocity (0, −7, 0)
  expect(w.act).toBe('thrown');
```

Engine-path tests. Shared shape in the `physicsSession` pair:
- `campSession(4)`, then a hero `createHeroState` 3 m from the camp barrel on the far side from the fire.
- `w = new CombatWorld(hero, SEED)`, `w.campsOn = false`, `w.rockPhysics = ses`, rig and `heroLocal` as above.
- Each frame is `w.step(DT, inp)` + `updateHeroRig`, then `await Promise.resolve()`.

```ts
// tests/physicsSession.test.ts
test('another player’s barrel, flying at the hero, throws it')
  // Each frame, ses.receive(msg(barrel, 0, …)): its middle starts 1 m over the land, 2.5 m off,
  // advancing 8·DT toward the hero, with velocity [8·ux, 0, 8·uz, 0, 0, 0] (a peer streams its object).
  // Run ≤ 40 frames.
  expect(barrel.struck).toBe(0xffffffff); expect(w.act).toBe('thrown');
test('this game’s barrel hurled at the hero in the engine throws it, and the engine keeps its lost speed')
  // barrel.state = 'flying', velocity 8 m/s toward the hero, vy 1, still 0, struck 0. Run until thrown.
  // Two frames later its speed is below 5 (the halving kept by the engine, session.ts:231).
  expect(w.act).toBe('thrown');

// tests/physicsCart.test.ts
test('the hero who walks the cart from its board is never struck by it')
  // carted(); hero at hero(0.2) facing YAW; heroPushes.on = true (restore after);
  // inp.camYaw = YAW, inp.forward = 1 for 180 frames, then 0 until the parts rest.
  expect(w.health).toBe(COMBAT.hearts * 4); expect(seenActs).not.toContain('thrown'); expect(seenActs).not.toContain('hurt');
```

- [ ] **Step 2: Run them to see them fail**

Run: `bun test tests/heroKnock.test.ts tests/physicsSession.test.ts tests/physicsCart.test.ts`
Expected:
- PASS before the feature exists, because nothing hits the hero yet: "walking into", "own throw", "harms no one", "invulnerable", and the cart test. They guard against wrong hits and must still pass after Step 3.
- FAIL, every other new test: health stays `full`, act never becomes 'thrown', and no 'block' is seen.

- [ ] **Step 3: Implement**
  - In `stones.ts`, add the four STONE entries above, each with a one-line doc comment in the file's style.
  - In `world.ts`:
    - Add `HERO_BIT`, the `heroLocal` field, `private rockHit: RockBody | null = null`, and `isPuppet?` in the rockPhysics type.
    - Throw (1697) and push (1723) set `b.struck = HERO_BIT` instead of `0`.
    - At the top of `stepStones`: if `rockHit` is set and its state is neither flying nor rolling, set `rockHit = null`.
    - In the loop, after `v` / `harm` (1759-1760) and before the `0xffffffff` skip, call `this.strikeHero(b, px, py, pz, v, harm)`.
  - `private strikeHero(b: RockBody, px: number, py: number, pz: number, v: number, harm: number): void`, with `s = this.hero`, which decides in this order:
    - Return if any of these holds:
      - `v < harm` or `b === this.rockHit`
      - `(b.struck & HERO_BIT)` and not `this.rockPhysics?.isPuppet?.(b)`
      - act is `dead`, `thrown`, `dodge` or `flurry` (flurry: plan's call, as a foe's blow passes it)
      - `invulnerable > 0`, `s.clinging`, or `this.portals.void !== null` (the void: plan's call, as a foe's shot never reaches it)
    - `n` = unit vector from `(px, py, pz)` to `(s.x, s.y + 0.975, s.z)`. Let `vn = b.v · n`; return if `vn < harm`.
    - Return if `segmentsMeet(px, py + b.roll*0.3, pz, b.x, b.y + b.roll*0.3, b.z, s.x, s.y + 0.55, s.z, s.x, s.y + 1.4, s.z, 0.35 + b.roll*0.85) < 0`.
    - Set `rockHit = b`, and set `hitStop` as the foe hit does (`COMBAT.hitStop * 0.6`).
    - Heavy (`!this.isStone(b) && vn >= STONE.heroHeavy`). Let `(tx, tz) = heroThrow × (b.vx, b.vz)` and `ty = heroPop`.
      - If `guards(px, pz)`: `throwHero(tx, ty, tz, heroLocal)`.
      - Else: `smashHero(heroQuarters[1], tx, ty, tz, heroLocal)`.
      - If `heroLocal` is null (tests that never set it), there is no throw: guarding emits `block`, otherwise `hurt(heroQuarters[1], px, pz, STONE.knock[1])`.
      - Then halve `b.vx`, `b.vy`, `b.vz`.
    - Light:
      - If `guards(px, pz)`: `emit('block', b.x, b.y + b.roll, b.z)`.
      - Else: `hurt(heroQuarters[0], px, pz, STONE.knock[0])`.
      - Then the object reacts as it does off a foe: rolling `×0.75` on x/z; flying `vx, vz × −0.25` and `vy = min(vy, 1)`.

- [ ] **Step 4: Run the tests and the files that share this code**

Run: `bun test tests/heroKnock.test.ts tests/physicsSession.test.ts tests/physicsCart.test.ts tests/stones.test.ts tests/combat.test.ts tests/rockMeet.test.ts`
Expected: all PASS.

- [ ] **Step 5: Commit**

```bash
git add tests/heroKnock.test.ts tests/physicsSession.test.ts tests/physicsCart.test.ts src/lib/combat/stones.ts src/lib/physics/session.ts
# world.ts: only this task's hunks, per Global Constraints
git commit -m "feat(combat): what flies and rolls strikes the hero: a knock, or a fall onto the limp body"
```

### Task 2: Wiring in the game, the real-game check, the docs

**Files:**
- Modify: `src/lib/engine/engineCore.ts:714` (after `new CombatWorld`), `:~1684` (horseback condition)
- Modify: `bench/physicsSync.ts:44-59` (flag), `:323-327` (hoist helpers), new `--knock` block after `--limp`, usage line in the header comment
- Modify: `docs/PHYSICS.md` (section "The hero and loose objects" ~97, "Checking it" ~500)

**Interfaces:**
- Consumes: `CombatWorld.heroLocal`, `combat.act === 'thrown'`.

- [ ] **Step 1: Wire it**
  - After `const combat = new CombatWorld(cam.hero, seedNow());` add `combat.heroLocal = rig.local;`.
  - Horseback: the dismount condition becomes `combat.act === 'hurt' || combat.act === 'dead' || combat.act === 'thrown'`. `throwHero` returns early when the hero is already thrown, so the only effect is the dismount.

- [ ] **Step 2: Add `--knock` to the bench**
  - Add `const KNOCK = process.argv.includes('--knock');` and add `KNOCK` to `PROP`.
  - Hoist `find`, `stand`, `land`, `barrel` and `out` out of the `MORE` block so both modes use them.
  - The `--knock` block:
    - Stand the hero 3 m from the barrel along `out(barrel)`, facing it. Wait 500 ms.
    - In the page, set the barrel: middle 1 m over the land, `state = 'flying'`, 9 m/s toward the hero, `vy = 2`, `still = 0`, `struck = 0`.
    - Poll `[combat.act, combat.health]` every 30 ms for 4 s.
    - Print `knock: a barrel at 9 m/s <threw|did not throw> the hero; health −<n> quarters` and `knock: ok|FAILED`. ok means act was 'thrown' and the health drop was 2. Set `ok = false` on failure.
  - Header usage line: `--knock   a camp barrel hurled at the hero 3 m off at 9 m/s throws it limp (2 quarters)`.
  - Ruling against the spec's "rolls a barrel down": the camp is flat, so the barrel is hurled. The check reads the same `act === 'thrown'`.

- [ ] **Step 3: Type-check and run the real game**

Run: `bunx tsc --noEmit -p .`
Expected: no errors in files this plan touched.

Run (with `node server.mjs` up, as the bench header says): `bun bench/physicsSync.ts --base=http://localhost:3100 --knock`
Expected: `knock: ok`. Record the printed line as measured.

- [ ] **Step 4: Docs.** Edit `docs/PHYSICS.md`:
  - Under "The hero and loose objects": one paragraph covering the rules (light and heavy, the shield, what passes, the hero bit, puppets).
  - Under "Checking it": the `--knock` line and the measured result from Step 3.

- [ ] **Step 5: Full suite and commit**

Run: `bun test 2>&1 | tail -5`
Expected: no new failures. The horse-tree test flakes about 1 in 5 full runs; re-run once if it alone fails.

```bash
git add bench/physicsSync.ts docs/PHYSICS.md
# engineCore.ts: only this task's two lines, per Global Constraints
git commit -m "feat(game): the hero struck in the real game, thrown off a horse; --knock checks it"
```
