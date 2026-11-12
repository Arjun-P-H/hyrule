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
| T1 | Branch and baselines | todo | | |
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

(T1 fills this in.)

## Edits left uncommitted

(Files that already had the owner's uncommitted changes, so the task's edit was left in the working tree.)

## Measurements

(T9's four runs and the difference. T10's three throws.)

## Open questions for the owner

(Anything a task told you to stop and ask about.)
