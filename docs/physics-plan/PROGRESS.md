# Physics plan: progress

Keep this file current: tick a task when its "Done when" passes, with the commit hash and one line on anything that
differed from `TASKS.md`.

## Before implementation (planning session, 2026-11-12)

- Evaluation: `docs/physics-evaluation.md`. Verdict: Jolt (`jolt-physics` 1.1.1), rocks first, behind `?physics=jolt`.
- Harness and raw results: branch `physics/harness` (`f76f51b`, `4e386bd`, `b7362eb`).
- Reference code: `docs/physics-plan/reference/`, 27 tests passing in the harness against the game at `36c9bca` plus
  the owner's working tree of that day.
- Baselines of that day: `bun test` 639 pass / 0 fail; quality gate fails on 14 existing dead exports (0 type errors,
  0 cycles); `eslint src tests bench server.mjs` 1 error, 3 warnings.

## Tasks

| ID | Task | Status | Commit | Notes |
|---|---|---|---|---|
| T1 | Branch and baselines | done | 02244e7 | `bun test` was 638 pass / 1 fail on the day, not 639 / 0: see baselines |
| T2 | Add the engine and prove it loads | done | 181599c | as planned |
| T3 | Port the physics world | done | d1deca1 | 17 pass. Header reworded to point at `docs/physics-evaluation.md` |
| T4 | Port rocks and obstacles | done | 987c36d | 6 pass, no search widened |
| T5 | Port the session and the window worker | done | cdd07c2 | 4 pass; full run 666 pass / 0 fail; gate's dead exports the same 14 |
| T6 | Combat's hook | done | aebfe43 | test committed; `src/lib/combat/world.ts` had the owner's changes, so its edit is uncommitted. 667 pass |
| T7 | Engine wiring behind the switch | done | none | `src/lib/engine/engineCore.ts` had the owner's changes: edit uncommitted. Lines were where the task said. Build ok; 3 chunks of 38 hold `HeightFieldShapeSettings` (the engine 5.4 MB, the session, the worker), none fetched with the switch off |
| T8 | Smoke test in headless Chrome | done | 7f274df | `off: ok`, `on: ok, engine ready after 3804 ms`. The commit already holds `--cost` (T9). Also asserts that on fetches an engine script, so the off check is known to have teeth |
| T9 | Frame cost, switch off against on | done | (this commit) | +0.05 ms: pass. No separate commit for the script (it went in with T8); the numbers are below |
| T10 | Multiplayer: one owner per moving rock | done | 88d930f | done, not deferred: 3 throws of 3 agree. `engineCore.ts` edit uncommitted. `rockOfCell` also refuses tiers that are not solid. A puppet at rest gives up its engine body (marked `shortcut:`), so the two players' end places are identical. Added `bench/physicsSync.ts` |
| T11 | Docs and licence pointer | done | b375e2a | `PROJECT.md` had the owner's changes: its pointer line is uncommitted |
| T12 | Review and final verification | done | (this commit) | review: one fix (the tier guard above); results below |

## Baselines on the day

Taken 2026-11-13 on `physics/jolt`, before any change. `git status --short` showed the owner's 45 modified and 20
untracked files, as expected.

- `bun test`: **638 pass, 1 fail**, 639 tests in 37 files. The failure is the owner's working tree, not this work:
  `tests/horse.test.ts:353` "a horse walking into a tree turns away and takes another way" (`far` 7.66, wants > 8).
  That is the day's baseline. Under the gate's coverage run that test passed and the timing test "elevation function
  evaluates in < 0.014 ms per point" failed instead (a known perf-under-coverage failure).
- `bun bench/quality-gate.ts`: fails, `tsc 0 errors · madge 0 cycles · dead exports 31 (17 justified)`. The 14:
  `combat/foes.ts` `unaware`, `FoeKind`, `FoeMind`; `combat/moves.ts` `Move`; `combat/projectiles.ts` `Landed`;
  `combat/scene.ts` `packedGrip`; `combat/weapons.ts` `modelLength`, `WeaponKind`; `combat/world.ts` `HeroAct`,
  `Outgoing`, `wrapAngle`; `hero/ragdoll.ts` `RAG_N`, `GroundPlane`; `skyworld/heights.ts` `IslandHeights`.
- `./node_modules/.bin/eslint src tests bench server.mjs`: 4 problems (1 error, 3 warnings).

## Edits left uncommitted

(Files that already had the owner's uncommitted changes, so the task's edit was left in the working tree.)

- `src/lib/combat/world.ts` (T6): the `rockPhysics` field after `paused`; in `stepStones`, `const ph = this.rockPhysics;`,
  the `ph.frame(...)` line, and `ph ? ph.stepRock(b, dt) : stepRock(b, dt, this.seed)`.
- `src/lib/engine/engineCore.ts` (T7, T10): the type import of `PhysicsSession`; `ROCK_MSG` added to the import from
  `@/lib/rocks/field`; the three `physics…` variables after `new CombatWorld(...)`; the `if (physicsAsked) { … }` block
  before the per-frame `combat.reset(s)`; the `ROCK_MSG.state` branch in `takeCombat`; the `physics.outgoing(now)` line
  before `colossi.sent.length = 0`; three lines in `dispose` before `sfx.dispose()`.
- `PROJECT.md` (T11): one line under the colossi's, pointing at `docs/PHYSICS.md`.

Because of these, the commits on `physics/jolt` do not build or pass their tests without the owner's working tree
(accepted in `PLAN.md`). Everything else of this work is committed.

## Measurements

**T9, frame cost** (`bun bench/physics.ts --cost`, 30 s each as the hero, no rock moving; 2026-11-13). The owner's
Chrome was open and the GPU was at 33 % before the run: not closed. The page's timer steps in 0.1 ms.

| Run | CPU p50 | CPU p95 |
|---|---|---|
| off | 1.200 ms | 1.700 ms |
| on | 1.200 ms | 1.900 ms |
| on | 1.300 ms | 2.700 ms |
| off | 1.200 ms | 2.200 ms |

Cost: mean p50 on − off = **+0.050 ms** a frame (limit 0.3): noise. All four ran at 59-60 frames a second.

**T10, two clients** (`node server.mjs` in development on port 3190 with `NEXT_DIST_DIR=.next-physics-sync`, removed
after; `bun bench/physicsSync.ts --base=http://localhost:3190`):

```
throw 1: ok: thrower's loose, 14.84 m from its cell; the other player's loose, 0.000 m from the thrower's
throw 2: ok: thrower's loose, 10.72 m from its cell; the other player's loose, 0.000 m from the thrower's
throw 3: ok: thrower's loose, 14.12 m from its cell; the other player's loose, 0.000 m from the thrower's
```

## Final verification (T12, 2026-11-13)

- `bun test`: `670 pass, 0 fail`, 670 tests in 40 files (639 of the day + 27 ported + 1 of T6 + 3 of T10). The day's
  one failure, `tests/horse.test.ts:353`, comes and goes: it failed in the baseline and once after T10, and passed in
  the three other full runs. It does not touch this work.
- `bun bench/quality-gate.ts`: `quality: tsc 0 errors · madge 0 cycles · dead exports 31 (17 justified) · tests 670/670`;
  fails on the same 14 dead exports as T1, none under `src/lib/physics/` (and, under coverage, the known timing test).
- `./node_modules/.bin/eslint src tests bench server.mjs`: `4 problems (1 error, 3 warnings)`, as T1.
- `bun bench/physics.ts` (fresh build): `off: ok` / `on: ok, engine ready after 3378 ms`, exit 0.
- `git status --short`: the owner's files, the three edits above, nothing else. `tsconfig.json` unmodified,
  `.next/verify-build` gone.

Not verified: a rock thrown by hand in a visible browser (how it looks and feels); the cloud world and the portal
voids with the switch on; a seed change in the running game (the code path exists, no check drives it); more than two
players; a player with the switch and one without in one world (the one without ignores rock messages by design).

## Open questions for the owner

None were needed. To decide next: whether the switch goes on by default; ragdolls or loose objects first.
