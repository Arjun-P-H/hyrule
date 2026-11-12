# Physics plan: rocks on Jolt, behind a switch

Read this file, then `TASKS.md`, then work the tasks in order and keep `PROGRESS.md` current. The reasons and the
measurements behind every decision here are in `docs/physics-evaluation.md`; you do not need to re-derive them.

## What this plan delivers

With `?physics=jolt` in the URL, rocks that are thrown, pushed or rolling are rigid bodies of the Jolt physics engine:
they tumble as solids, rest on each other, and are stopped by tree trunks and boulders. Without the switch the game
is byte-for-byte the game it is today, and no engine code is downloaded.

The same layer carries tested hooks for what comes later (gravity and forces per body, rewind, solids that appear,
teleport that keeps speed), but nothing in this plan uses them.

**Not in this plan.** Ragdolls. Loose objects other than rocks. Contraptions and joints. A hero or foe body in the
engine. Bodies that span a portal. Changing how the hero, foes, horses, the colossus or arrows move. Turning the
switch on by default. If a task seems to need one of these, stop and say so in `PROGRESS.md`.

## Decisions (fixed; do not reopen)

| # | Decision | Reason, in one line |
|---|---|---|
| D1 | Package `jolt-physics`, version **exactly** `1.1.1`, import path `jolt-physics/wasm-compat`, loaded by dynamic `import()` | Single-threaded, WebAssembly inlined, bundles under this Next with no config (verified in a production build) |
| D2 | All engine calls go through `src/lib/physics/world.ts` (`PhysicsWorld`). No other file imports `jolt-physics` | The heap is freed by hand; one owner |
| D3 | World positions outside the layer are ordinary numbers (fp64). Inside, the engine works about an origin within 2,048 m of the player; `rebase()` moves it | The engine is single precision; 32 km out a slow body crept 17 % wrong without this |
| D4 | The land is **one** height field of 128 × 128 samples 0.5 m apart, following the player, replaced in place with `SetShape`. Never several tiles side by side | Separate tiles trip sliding boxes at the seam (10 cm) |
| D5 | Height samples use 16 bits (`mBitsPerSample = 16`, `mBlockSize = 2`) | 8 bits was up to 17 cm off |
| D6 | The window re-centres when the player is 6 m from its middle, on a 4 m lattice | Keeps everything within 20 m of a sprinting player on the window |
| D7 | Window heights are sampled in a Web Worker | One window is 16,384 `elevation()` calls: 150-210 ms |
| D8 | Every moving body: `EMotionQuality_LinearCast`, `mEnhancedInternalEdgeRemoval = true`, friction 0.5, restitution 0, damping 0.05 | Without the first a fast ball passes through the land; without the second a rolling ball is thrown sideways |
| D9 | Solver: 20 velocity passes, 4 position passes. Gravity `PLAYER.gravity` (22 m/s²) | At the defaults a stack of ten falls at this gravity |
| D10 | Fixed step 1/60 s from an accumulator, at most 3 steps a frame | The game's frame time varies |
| D11 | A rock is a convex hull of its coarsest mesh (60 points), scaled as drawn | 0.09 ms to build; rests and tumbles as its shape |
| D12 | A moving rock the window does not hold is stepped by today's `stepRock()`. A rock lying still that the window leaves loses its engine body | No collider under it; the old code is exact there |
| D13 | A rock found more than 0.5 m under the land is put back on it | Measured: 2 of 1,000 bodies in a dense pile were pressed through |
| D14 | Trees are static upright cylinders from `trunksNear(x, z, seed, out, false)`; boulders still on their cells (tier ≥ 2) are static hulls. Both exist only near moving rocks and go 2 s after | Bounded cost; reuses the game's own colliders |
| D15 | Combat calls the layer through one optional field, `CombatWorld.rockPhysics`. `null` means today's code | One call site; pause and slow motion keep working because combat passes its own scaled `dt` |
| D16 | The switch is the URL parameter `physics=jolt`, read once in `engineCore.ts`. Default off | Precedent: `?void=`, `?portal=` in the same file |
| D17 | Multiplayer: the client that threw or pushed a rock owns it and sends its state ten times a second on the existing combat channel; others apply it. No server change | Neither engine is deterministic across machines; the colossus already works this way |
| D18 | The hero, foes, horses, colossus and arrows are not touched | See the evaluation's per-system table |

## How the pieces fit

```
engineCore.ts  ──(switch on, after first frame)──►  import('@/lib/physics/session')  ──►  startPhysics(seed, x, y, z)
      │                                                         │
      │  combat.rockPhysics = session                           ├─ world.ts     PhysicsWorld   (the only file that touches Jolt)
      ▼                                                         ├─ rocks.ts     RockBodies, Obstacles
combat/world.ts  stepStones(dt)                                 ├─ session.ts   PhysicsSession, startPhysics, the worker's Sampler
      ├─ rockPhysics.frame(dt, hero.x, hero.y, hero.z)   once   └─ windowWorker.ts  samples elevation() off the main thread
      └─ for each flying or rolling rock:
            rockPhysics ? rockPhysics.stepRock(b, dt) : stepRock(b, dt, seed)
```

The renderer needs no change: a `RockBody` already carries a position and a quaternion, and the layer writes them.

## New files

| File | From | Purpose |
|---|---|---|
| `src/lib/physics/world.ts` | `reference/physicsWorld.ts.txt` | `PhysicsWorld`, `PHYS`, `LAYER`, `loadJolt`, `windowOrigin`, `sampleWindow`, `RewindTrack` |
| `src/lib/physics/rocks.ts` | `reference/rockBodies.ts.txt` | `RockBodies`, `Obstacles`, `rockHull` |
| `src/lib/physics/session.ts` | `reference/session.ts.txt` | `PhysicsSession`, `Sampler`, `startPhysics` (loads the engine, starts the worker) |
| `src/lib/physics/windowWorker.ts` | `reference/windowWorker.ts.txt` (same shape as `src/lib/map/tilesWorker.ts`) | Samples one window |
| `tests/physics.test.ts` | `reference/physicsWorld.test.ts.txt` | 17 tests |
| `tests/physicsRocks.test.ts` | `reference/rockBodies.test.ts.txt` | 6 tests |
| `tests/physicsSession.test.ts` | `reference/session.test.ts.txt` and `reference/windowWorker.test.ts.txt` | 4 tests, plus those T6 and T10 add |
| `bench/physics.ts` | new | Headless-Chrome smoke test and frame-cost A/B |
| `THIRD_PARTY_LICENSES.md` | new | Jolt's MIT licence text |
| `docs/PHYSICS.md` | new | What the layer is and how to use it |

The reference files were run against this repository's real land, rocks and trees (27 tests, all passing under bun 1.3.14). **Port
them; do not rewrite them.** The only edits a port needs are the import paths (the references sit two folders away
from `src/`) and the header comment (reword it so it no longer mentions the harness or the plan).

## Existing files that change

| File | Change | Task |
|---|---|---|
| `package.json`, `bun.lock` | add `jolt-physics` `1.1.1` exact | T2 |
| `src/lib/combat/world.ts` | the `rockPhysics` field and two lines in `stepStones` | T6 |
| `src/lib/engine/engineCore.ts` | read the switch, start the session, hand it to combat, dispose it | T7 |
| `src/lib/rocks/field.ts` | `ROCK_MSG` and `rockOfCell()` for multiplayer | T10 |
| `PROJECT.md` | one pointer line to `docs/PHYSICS.md` | T11 |

Nothing else. In particular: no change to `next.config.ts`, `server.mjs`, `terrainMath.ts`, the hero, or any shader.

## Working rules

- **Where to work.** In the owner's checkout (it holds uncommitted work that the game needs), on a new branch
  `physics/jolt` made from `physics/plan`: `git switch -c physics/jolt physics/plan`. The uncommitted work comes along
  in the working tree.
- **Never** `git stash`. **Never** `git add -A` or `git add .`: stage only the files a task names. The owner's
  uncommitted files stay uncommitted. Where a task edits a file that already has uncommitted changes
  (`src/lib/combat/world.ts`, `src/lib/engine/engineCore.ts`, `src/lib/rocks/field.ts` are likely), do not commit that
  file: leave the edit in the working tree and list it in `PROGRESS.md` under "Edits left uncommitted". Check with
  `git status --short <file>` before each such task. On the planning day `src/lib/combat/world.ts`,
  `src/lib/engine/engineCore.ts` and `PROJECT.md` were modified; `src/lib/rocks/field.ts`, `package.json`, `bun.lock`
  and `tsconfig.json` were clean.
- **A consequence, accepted:** with those edits uncommitted, the commits on `physics/jolt` do not build or pass tests
  in a clean checkout (a committed test will use `rockPhysics`, which lives in an uncommitted edit). The branch is
  only whole together with the owner's working tree. Say so in the final report; do not try to work round it.
- **Ask first, then wait:** push or any remote operation; merging; `reset --hard`, `clean -fd`, `branch -D`, force
  push, rebasing; deleting existing files; changing assets or data files; global installs.
- **This is not the Next.js you may know** (`AGENTS.md`). The docs folder that file points at does not exist in this
  install (Next 16.1.3), so follow the patterns already in the code: dynamic import as in
  `src/lib/engine/useTerrainEngine.ts:41`, a worker as in `src/lib/map/tileService.ts:101`.
- **Building.** `next build` rewrites `tsconfig.json` and its default output folder holds the owner's previews. Always
  build with `NEXT_DIST_DIR=.next/verify-build`, then `git checkout -- tsconfig.json` and remove
  `.next/verify-build`.
- **Do not run anything through `timeout`** on this machine (it forces Rosetta). The shell is zsh: quote globs.
- **Style.** Match the surrounding code: comments say why, in plain prose; no new abstractions; no options nobody
  uses. Free every Jolt object you create with `new` (`J.destroy`), as `world.ts` does.
- **Dead exports.** The quality gate fails on any export nothing else imports. Tests count as importers. If the gate
  names a new export from `src/lib/physics/`, remove the `export` keyword or use it; do not add to its `JUSTIFIED`
  list.

## Baselines (measured 2026-11-12, before any change)

| Check | Command | Result today | Must hold after |
|---|---|---|---|
| Tests | `bun test` | 639 pass, 0 fail | 639 + 27 ported + those T6 and T10 add, 0 fail |
| Quality gate | `bun bench/quality-gate.ts` | **fails**: 0 type errors, 0 cycles, 14 dead exports outside its list (all in `combat/`, `hero/ragdoll.ts`, `skyworld/heights.ts`) | still 0 type errors, 0 cycles, and the same 14, none from `src/lib/physics/` |
| Lint | `./node_modules/.bin/eslint src tests bench server.mjs` | 1 error (`src/lib/gpu/terrainRenderer.ts:59`), 3 warnings | no new error or warning |

`bun run lint` (`eslint .`) reports 19,924 problems because it also lints build output; do not use it as a check.
T1 re-takes these on the day, because the owner's working tree may have moved.

## Risks

| Risk | Level | Where it is handled |
|---|---|---|
| Engine wiring breaks the frame loop or leaks on seed change | High | T7: switch off is the default and is checked identical; T8 smoke test |
| Two players disagree about a rock | High | T10: not prototyped. May be deferred with the owner's agreement |
| Rocks feel different (they travel 0.85× as far, tumble as solids, rest about as soon) | Medium | The switch; `docs/PHYSICS.md` lists the differences for the owner to judge |
| Worker heights differ from the main thread's | Medium | T5 compares them sample for sample |
| Frame cost | Medium | T9 measures it; limit in the task |
| Window swap now and then takes 2 ms | Low | Measured; inside a 16.7 ms frame |

## Done means

All of T1-T12 ticked in `PROGRESS.md` (or T10 marked deferred with the owner's written agreement), the three baseline
checks holding, the smoke test passing with the switch on and off, and the final report written as T12 describes.
