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
| T1 | Branch and baselines | done | (this commit) | `bun test` is 638 pass / 1 fail today, not 639 / 0: see baselines |
| T2 | Add the engine and prove it loads | todo | | |
| T3 | Port the physics world | todo | | |
| T4 | Port rocks and obstacles | todo | | |
| T5 | Port the session and the window worker | todo | | |
| T6 | Combat's hook | todo | | |
| T7 | Engine wiring behind the switch | todo | | |
| T8 | Smoke test in headless Chrome | todo | | |
| T9 | Frame cost, switch off against on | todo | | |
| T10 | Multiplayer: one owner per moving rock | todo | | |
| T11 | Docs and licence pointer | todo | | |
| T12 | Review and final verification | todo | | |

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

## Measurements

(T9's four runs and the difference. T10's three throws.)

## Open questions for the owner

(Anything a task told you to stop and ask about.)
