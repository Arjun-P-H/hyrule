# Physics plan: progress

**State on 2026-11-12:** the evaluation is finished (`docs/physics-evaluation.md`, verdict JOLT). The reference code is
finished and tested. **PLAN.md and TASKS.md are not written yet**, and the cold-read review has not been run. The
planning session stopped here at a usage limit.

## Done

- Evaluation with measurements, verdict and per-system decisions: `docs/physics-evaluation.md`.
- Harness with raw results: branch `physics/harness` (`f76f51b`, `4e386bd`, `f8cc8bf`).
- Reference code, 25 passing tests, in `reference/` here (`.ts.txt` so the repo's tooling ignores it). Its imports
  point at the harness layout (`../../src/lib/...`); they become `../rocks/field` and so on when ported.
  - `physicsWorld.ts.txt` → `src/lib/physics/world.ts` (engine wrapper, the land's window, hooks)
  - `rockBodies.ts.txt` → `src/lib/physics/rocks.ts` (rocks as bodies; trees and boulders as obstacles)
  - `session.ts.txt` → `src/lib/physics/session.ts` (one world kept round the player)

## Still to write (the plan)

Decisions already made, to be written up as tasks:

1. Add `jolt-physics@1.1.1` exact; load `jolt-physics/wasm-compat` by dynamic import; add a third-party licence file.
2. Port the three reference files and their tests into `src/lib/physics/` and `tests/`.
3. A worker that samples the window's heights (pattern: `src/lib/map/tileService.ts:101`), wrapped as the session's `Sampler`.
4. `CombatWorld.rockStep` hook: one line at `src/lib/combat/world.ts:1723` (`this.rockStep ? this.rockStep(b, dt) : stepRock(...)`).
5. Engine wiring behind `?physics=jolt`, off by default: load after the first frame, call `session.frame()` ahead of
   `combat.step` (`src/lib/engine/engineCore.ts:1651`), dispose with the engine. High risk.
6. Multiplayer: the client that throws or pushes a rock owns it and sends its state over the combat channel ten times
   a second, as the colossus does (`src/lib/colossus/colossi.ts`, `COLOSSUS_MSG`). High risk; not prototyped.
7. Real-loop check in headless Chrome (`bench/play.ts` with `query: 'physics=jolt'`) and a frame-time A/B, switch off against on.
8. Docs, review, final verification.

Not in this plan: ragdolls, loose objects, contraptions, a hero body in the engine, bodies spanning portals.
