# Physics plan: tasks

Work them in order. Each task ends with its **Done when** command passing and one commit (message given). After each,
tick it in `PROGRESS.md` with the commit hash and anything that differed from this file.

Conventions used below:

- `REF/` means `docs/physics-plan/reference/`. Files there end in `.ts.txt` so the repo's tools ignore them.
- "Port" means: copy the file to the target path, fix the import paths as the task lists, reword the header comment
  so it no longer mentions the harness or the plan ("REFERENCE (throwaway harness)", "The plan ports this as …",
  "the reference layer"), change nothing else. All eight reference files pass this repo's eslint as they are.
- The Jolt names a task mentions can be checked in `node_modules/jolt-physics/dist/types.d.ts` (for example
  `grep -n "class HeightFieldShapeSettings" -A30 node_modules/jolt-physics/dist/types.d.ts`).
- Staging: `git add <the files the task lists>` only. A listed file that already had uncommitted changes before the
  task is **not** staged: see "Working rules" in `PLAN.md`.

| ID | Task | Depends on | Risk |
|---|---|---|---|
| T1 | Branch and baselines | none | Low |
| T2 | Add the engine and prove it loads | T1 | Medium |
| T3 | Port the physics world | T2 | Low |
| T4 | Port rocks and obstacles | T3 | Low |
| T5 | Port the session and the window worker | T4 | Medium |
| T6 | Combat's hook | T5 | Medium |
| T7 | Engine wiring behind the switch | T6 | **High** |
| T8 | Smoke test in headless Chrome | T7 | Medium |
| T9 | Frame cost, switch off against on | T8 | Medium |
| T10 | Multiplayer: one owner per moving rock | T8 | **High** |
| T11 | Docs and licence pointer | T9 (and T10 unless deferred) | Low |
| T12 | Review and final verification | all | Low |

---

## T1. Branch and baselines

**Goal.** A branch to work on and today's numbers to compare against.

**Steps.**
1. `git status --short | head -50` and note it in `PROGRESS.md`: the owner's uncommitted files are expected.
2. `git switch -c physics/jolt physics/plan`. (If git says `physics/plan` is checked out in another worktree, that is
   fine: you are making a new branch from it, not checking it out.)
3. Run and record in `PROGRESS.md` under "Baselines on the day":
   - `bun test 2>&1 | tail -5` (expect about 639 pass, 0 fail)
   - `bun bench/quality-gate.ts 2>&1 | tail -20` (expect: fails on 14 dead exports, 0 type errors, 0 cycles). Save the
     list of dead exports it prints.
   - `./node_modules/.bin/eslint src tests bench server.mjs 2>&1 | tail -3` (expect 1 error, 3 warnings)
4. If a number differs from `PLAN.md`'s table, the day's number is the baseline. Do not fix anything.

**Files.** `docs/physics-plan/PROGRESS.md`.

**Done when.** `git branch --show-current` prints `physics/jolt` and the three results are in `PROGRESS.md`.

**Commit.** `docs(physics): baselines on the implementation branch`

---

## T2. Add the engine and prove it loads

**Goal.** `jolt-physics` 1.1.1 is a dependency, its licence is recorded, and a production build still succeeds.

**Steps.**
1. `git status --short package.json bun.lock`. If either is already modified, stop and ask the owner.
2. `bun add --exact jolt-physics@1.1.1`. Check `package.json` shows `"jolt-physics": "1.1.1"` (no `^`).
3. Create `THIRD_PARTY_LICENSES.md` at the repo root: a heading `jolt-physics 1.1.1 (MIT)`, the line
   `https://github.com/jrouwe/JoltPhysics.js`, then the full text of `node_modules/jolt-physics/LICENSE`.
4. Prove it loads outside a browser:
   `bun -e "const J = await (await import('jolt-physics/wasm-compat')).default(); console.log(typeof J.PhysicsSystem)"`
   must print `function`.
5. Prove the build still works: `NEXT_DIST_DIR=.next/verify-build NODE_ENV=production ./node_modules/.bin/next build 2>&1 | tail -15`,
   then `git checkout -- tsconfig.json` and `rm -rf .next/verify-build`. (Nothing imports the package yet, so this
   only shows the dependency did not disturb the build. T8 proves it loads in Chrome. In the evaluation's harness the
   package bundled under this Next version with no config change.)

**Files.** `package.json`, `bun.lock`, `THIRD_PARTY_LICENSES.md`.

**Done when.** Step 4 prints `function`, step 5 ends with the route table and no error, `bun test` still passes.

**If it fails.** If the build fails because of the package once T7 imports it: do not edit `next.config.ts`. Record the
error in `PROGRESS.md` and stop; the fallback (serving the package file from `public/` and importing it by URL) needs
the owner's agreement.

**Commit.** `build(physics): add jolt-physics 1.1.1 and its licence`

---

## T3. Port the physics world

**Goal.** `src/lib/physics/world.ts` exists and its 17 tests pass in this repo.

**Steps.**
1. Port `REF/physicsWorld.ts.txt` to `src/lib/physics/world.ts`. It has no relative imports to fix.
2. Port `REF/physicsWorld.test.ts.txt` to `tests/physics.test.ts`. Imports become:
   `'../src/lib/terrainMath'`, `'../src/lib/constants'`, `'../src/lib/physics/world'`.
3. `bun test tests/physics.test.ts`.
4. `./node_modules/.bin/tsc --noEmit -p . 2>&1 | head` and `./node_modules/.bin/eslint src/lib/physics tests/physics.test.ts`.

**What the file is** (so you can review the port, not rewrite it): class `PhysicsWorld` wraps one Jolt
`PhysicsSystem`. Bodies are numbered handles. `addBox`, `addSphere`, `addCylinder`, `addHull`, `addActor`, `remove`;
`read` and `readInterpolated` return world-space poses; `advance(dt)` takes fixed 1/60 s steps; `setWindow` adds or
replaces the land's height field; `windowHolds`, `windowStale`, `originStale`, `rebase`; hooks `setGravity`,
`setGravityFactor`, `addForce`, `teleport`, `setKinematic`, `moveKinematic`, `wakeBox`; `RewindTrack` records poses.
Jolt classes it uses: `JoltSettings`, `JoltInterface`, `PhysicsSystem`, `BodyInterface`, `BodyCreationSettings`,
`HeightFieldShapeSettings`, `ConvexHullShapeSettings`, `BoxShape`, `SphereShape`, `CylinderShape`, `CapsuleShape`,
`ObjectLayerPairFilterTable`, `BroadPhaseLayerInterfaceTable`, `ObjectVsBroadPhaseLayerFilterTable`, `RayCastSettings`
family for `rayDown`.

**Files.** `src/lib/physics/world.ts`, `tests/physics.test.ts`.

**Done when.** `bun test tests/physics.test.ts` prints `17 pass, 0 fail`; tsc prints nothing; eslint prints nothing.

**If a timing test fails** (two tests here assert milliseconds: the window swap and the 100-body step): run it again
alone on an idle machine. If it still fails, record the numbers and stop. Do not raise the limit.

**Commit.** `feat(physics): the physics world over Jolt, with the land's window`

---

## T4. Port rocks and obstacles

**Goal.** `src/lib/physics/rocks.ts` exists and its 6 tests pass against the game's real rocks and trees.

**Steps.**
1. Port `REF/rockBodies.ts.txt` to `src/lib/physics/rocks.ts`. Imports become: `'../rocks/field'`, `'../rocks/models'`,
   `'../forest/collision'`, `'../terrainMath'`, `'./world'`.
2. Port `REF/rockBodies.test.ts.txt` to `tests/physicsRocks.test.ts`. Imports become `'../src/lib/…'` for the game's
   modules, `'../src/lib/physics/world'` and `'../src/lib/physics/rocks'`.
3. `bun test tests/physicsRocks.test.ts`, then tsc and eslint as in T3.

**What the file is.** `rockHull(b)` gives a rock's hull points. `RockBodies.step(b, dt)` stands in for
`stepRock(b, dt, seed)` from `src/lib/rocks/field.ts:563` and returns the same values (`'water'`, `'ground'`, `'rest'`,
`null`). `RockBodies.sweep(free)` frees bodies of rocks that were taken up, sunk, dropped from the free list or left
by the window, and sets a lying rock rolling again when something knocked it awake. `Obstacles.near(x, z)` and
`Obstacles.sweep(dt)` keep trunks and cell boulders as static bodies round moving rocks.

**Files.** `src/lib/physics/rocks.ts`, `tests/physicsRocks.test.ts`.

**Done when.** `bun test tests/physicsRocks.test.ts` prints `6 pass, 0 fail`; tsc and eslint print nothing.

**If a test cannot find its rock, tree or water:** the owner's working tree may have changed where things are. The
tests search outward from `SPAWN`; widen the search range in the test (not the assertions) and note it.

**If the timing test fails** ("every kind of rock makes a hull, in under 1 ms each"): as in T3, run it again alone;
if it still fails, record the numbers and stop.

**Commit.** `feat(physics): rocks as bodies; trunks and boulders as obstacles`

---

## T5. Port the session and the window worker

**Goal.** `src/lib/physics/session.ts` and `src/lib/physics/windowWorker.ts` exist; their tests pass.

**Steps.**
1. Port `REF/windowWorker.ts.txt` to `src/lib/physics/windowWorker.ts`. Imports become `'../terrainMath'`, `'./world'`.
   Compare it with `src/lib/map/tilesWorker.ts`: same shape.
2. Port `REF/session.ts.txt` to `src/lib/physics/session.ts`. Imports become `'../constants'`, `'../terrainMath'`,
   `'../rocks/field'`, `'./world'`, `'./rocks'`, `'./windowWorker'`.
3. Port `REF/session.test.ts.txt` and `REF/windowWorker.test.ts.txt` into **one** file `tests/physicsSession.test.ts`
   (session tests first; merge the import lines). The worker's URL in the test becomes
   `new URL('../src/lib/physics/windowWorker.ts', import.meta.url).href`.
4. `bun test tests/physicsSession.test.ts`, tsc, eslint.
5. `bun bench/quality-gate.ts 2>&1 | tail -20`. The dead-export list must be the one saved in T1. If it names anything
   under `src/lib/physics/`, remove that `export` keyword (or, for a type only used in that file's own signatures,
   leave the type unexported) and run again.

**What the files are.** `PhysicsSession.frame(dt, x, y, z)`: keeps the origin and the window round the hero (asks the
`Sampler` for heights; applies them when they arrive), advances the world, sweeps rocks and obstacles.
`PhysicsSession.stepRock(b, dt)`: one rock. `startPhysics(seed, x, y, z)`: loads Jolt, starts the worker, returns a
session. `dispose()` stops the worker and frees the world.

**Files.** `src/lib/physics/session.ts`, `src/lib/physics/windowWorker.ts`, `tests/physicsSession.test.ts`.

**Done when.** `bun test tests/physicsSession.test.ts` prints `4 pass, 0 fail`; `bun test` as a whole passes (639 or the
day's baseline, plus 27); the gate shows no new dead export.

**Commit.** `feat(physics): a session kept round the player; window heights from a worker`

---

## T6. Combat's hook

**Goal.** `CombatWorld` can be handed a physics session; without one it behaves exactly as today.

**Steps.**
1. `git status --short src/lib/combat/world.ts` (probably modified by the owner: then this file stays uncommitted).
2. In `src/lib/combat/world.ts`, among the public fields near `paused` (about line 194), add:
   ```ts
   /** Rocks on the move as bodies of a physics engine (physics/session.ts), when one runs; else rocks/field.ts stepRock(). */
   rockPhysics: { frame(dt: number, x: number, y: number, z: number): void; stepRock(b: RockBody, dt: number): 'water' | 'ground' | 'rest' | null } | null = null;
   ```
3. In `stepStones(dt)` (search `private stepStones`), after `if (dt <= 0) return;` add:
   ```ts
   const ph = this.rockPhysics;
   if (ph) ph.frame(dt, this.hero.x, this.hero.y, this.hero.z);
   ```
   and change the line `const what = stepRock(b, dt, this.seed);` to
   `const what = ph ? ph.stepRock(b, dt) : stepRock(b, dt, this.seed);`
   Change nothing else in the function: the splash, the thud, and the foe strikes read the rock as before.
4. In `reset(seed)` (search `  reset(seed`) do **not** touch `rockPhysics`: the engine owns it (T7).
5. Add to `tests/physicsSession.test.ts` one test that drives a real throw through combat with a session attached.
   Use the harness already in `tests/stones.test.ts` as the pattern (its helpers `rocksOfClass`, `before`, `press`,
   `run`, and the test "throws a stone at a foe ahead" at about line 173). Copy the few helpers you need into the new
   test rather than exporting them (`tests/stones.test.ts` uses `describe`/`it`, the ported file uses `test`; both
   work in bun, keep `test`). The test: after `before(...)` has given you `t`, build the session round the hero with
   a sampler that answers at once:
   `const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), t.hero.x, t.hero.y, t.hero.z);`
   (`J` comes from `loadJolt()` in the file's `beforeAll`). Call `ses.frame(DT, t.hero.x, t.hero.y, t.hero.z)` a few
   times with `await Promise.resolve()` between so the first window lands, set `t.w.rockPhysics = ses`, lift and throw as that test
   does, run 8 s, and assert: the rock was `'flying'` at some point; it ends `'loose'` or `'rolling'`; its origin is
   not under the land (`b.y - elevation(b.x, b.z, SEED, 0) > -0.05`); `ses.bodies` is at least 2 while it flew (the
   window and the rock). `run` in that harness is synchronous, which is fine once the window is there.

**Files.** `src/lib/combat/world.ts`, `tests/physicsSession.test.ts`.

**Done when.** `bun test` passes in full, including every existing test in `tests/stones.test.ts` and
`tests/combat.test.ts` unchanged (they run with `rockPhysics` null), plus the new one.

**Commit.** `feat(combat): rocks may be stepped by a physics session` (stage `tests/physicsSession.test.ts`; stage
`src/lib/combat/world.ts` only if it was clean in step 1).

---

## T7. Engine wiring behind the switch (high risk)

**Goal.** `/game?physics=jolt` starts a session after the game is running and hands it to combat. Without the
parameter nothing changes and nothing is fetched.

**Why high risk.** `src/lib/engine/engineCore.ts` is 1,900 lines, has the owner's uncommitted work in it, and runs
every frame. Keep the change to the four places below.

**Steps.**
1. `git status --short src/lib/engine/engineCore.ts`.
2. Type-only import at the top with the other imports: `import type { PhysicsSession } from '@/lib/physics/session';`
   (a type import adds nothing to the bundle).
3. Right after `const combat = new CombatWorld(cam.hero, seedNow());` (about line 713; the `?void=` and `?portal=`
   switches are read just below it in the same style) add:
   ```ts
   // ?physics=jolt: rocks on the move are bodies of the physics engine (docs/PHYSICS.md). Off unless asked for: its
   // chunk is fetched once the hero's world is running, and until it is there the rocks are stepRock()'s as ever.
   const physicsAsked = new URLSearchParams(window.location.search).get('physics') === 'jolt';
   let physics: PhysicsSession | null = null;
   let physicsWanted = physicsAsked, physicsGone = false;
   ```
4. In the frame, in the hero branch, directly **before** the line `if (combat.seed !== s) combat.reset(s);` that sits
   a few lines above `combat.paused = blocked;` (about line 1570; `s` is the world's seed in that scope) add:
   ```ts
   if (physicsAsked) {
     // (a new world: the old one's bodies and land go)
     if (physics && physics.seed !== s) { combat.rockPhysics = null; physics.dispose(); physics = null; physicsWanted = true; }
     if (physicsWanted) {
       physicsWanted = false;
       const h = cam.hero;
       void import('@/lib/physics/session').then((m) => m.startPhysics(s, h.x, h.y, h.z)).then((p) => {
         // (the world changed while it loaded: this one goes, and the next frame asks again for the new one)
         if (physicsGone || physics || seedNow() !== p.seed) { p.dispose(); if (!physicsGone && !physics) physicsWanted = true; return; }
         physics = p;
         combat.rockPhysics = p;
         canvas.dataset.physics = 'jolt';
       }, (e) => console.warn('physics: staying on the built-in rocks', e));
     }
   }
   ```
   There are two lines `if (combat.seed !== s) combat.reset(s);` in the file (about 1014 and 1570). Use the one in the
   per-frame hero branch. If you cannot tell which is per-frame, read 30 lines round each.
   Note what a failed load does: it logs once and never retries, and the game carries on with today's rocks.
5. In `dispose` (search `const dispose = () => {`, about line 1842), before `sfx.dispose();` add:
   ```ts
   physicsGone = true;
   combat.rockPhysics = null;
   if (physics) { physics.dispose(); physics = null; }
   ```
6. Nothing calls `physics.frame`: combat does, from `stepStones` (T6), so pause and slow motion apply to it.
7. `./node_modules/.bin/tsc --noEmit -p .`, eslint on the file, `bun test`.
8. Build as in T2 step 5 (it must succeed). Before removing `.next/verify-build`, check the engine is its own chunk:
   `grep -l "HeightFieldShapeSettings" .next/verify-build/static/chunks/*.js | wc -l` prints 1 or more, and
   `grep -L "HeightFieldShapeSettings" .next/verify-build/static/chunks/*.js | wc -l` is larger (most chunks do not
   contain it). Then restore `tsconfig.json` and remove the folder.

**Files.** `src/lib/engine/engineCore.ts`.

**Done when.** tsc clean; `bun test` passes; the build succeeds. Behaviour is checked in T8.

**Commit.** `feat(engine): ?physics=jolt starts the physics session` (only if the file was clean in step 1; otherwise
no commit, and note it in `PROGRESS.md`).

---

## T8. Smoke test in headless Chrome

**Goal.** A script that proves, in the real game, that the switch works and that off is off.

**Steps.**
1. Create `bench/physics.ts`. Model it on `bench/play.ts` (how it builds the URL `/game?solo=1&…`, launches Chrome
   with `launchChrome` and `connectToPage` from `bench/lib/chrome.ts`, and waits for `[data-engine-mode]`).
   **Do not use `buildProduction` or the server helper in `bench/lib/server.ts`:** they build into `.next` and serve
   `.next/standalone`, which would empty the owner's previews or serve a stale build. The script builds and serves
   itself, with `Bun.spawn`, both with the environment `NEXT_DIST_DIR=.next/verify-build NODE_ENV=production`:
   - build: `./node_modules/.bin/next build` (wait for exit code 0);
   - serve: `./node_modules/.bin/next start -p 3491`. It prints a warning that `next start` does not work with
     `output: standalone`; on this Next version it serves the pages and their chunks correctly all the same (this is
     how the evaluation's probe page was served). Wait until `http://localhost:3491/game` answers 200.
   `base` is `http://localhost:3491`. At the end, in a `finally`: kill the server, run `git checkout -- tsconfig.json`,
   remove `.next/verify-build`. A `--no-build` flag that reuses an existing `.next/verify-build` saves time when
   iterating.
2. The script opens the game in hero mode twice, 20 s each, with WebGPU if the machine has it and WebGL2 otherwise:
   - **Off:** `/game?solo=1&foes=0`. Assert: no request URL's response body contains `HeightFieldShapeSettings`
     (list script URLs through the DevTools `Network` domain and fetch each; or simpler, assert
     `document.querySelector('canvas').dataset.physics` is undefined and that no script whose text contains
     `HeightFieldShapeSettings` is in `performance.getEntriesByType('resource')` after fetching each `.js` entry).
     Assert no console error.
   - **On:** `/game?solo=1&foes=0&physics=jolt`. Assert: within 15 s `canvas.dataset.physics === 'jolt'`; no console
     error or warning containing `physics`; the page is still drawing (the rAF counter `bench/play.ts` injects keeps
     rising).
3. Print one line per run: `off: ok` / `on: ok, engine ready after N ms`.
4. Throwing a rock by script is **optional** here: the combat-level test in T6 covers the behaviour. If you add it,
   the keys are in `src/lib/engine/keybinds.ts`; development builds expose `window.__hyrule` (`engineCore.ts:715`),
   production builds do not.

**Files.** `bench/physics.ts`.

**Done when.** `bun bench/physics.ts` prints `off: ok` and `on: ok, …` and exits 0. Afterwards
`git checkout -- tsconfig.json` and remove `.next/verify-build`.

**If headless Chrome loses its graphics context** (it does now and then on this machine, with or without this work):
run again. Three failures in a row with the same error is a real failure.

**Commit.** `test(physics): headless smoke test of the switch`

---

## T9. Frame cost, switch off against on

**Goal.** A measured answer to "what does the switch cost a frame", in `PROGRESS.md`.

**Steps.**
1. Extend `bench/physics.ts` with a `--cost` mode that, against the same server as T8, calls
   `runPlaySession(base, { seconds: 30, mode: 'hero', uncapped: true, renderer: 'auto', query: … })` from
   `bench/play.ts` four times in the order off, on, on, off (`query` is left out for off and is `'physics=jolt'` for
   on; `runPlaySession` already adds `solo=1` and `foes=0`), with a 20 s pause between runs so the machine cools. It
   reads `result.cpuMs` (`p50`, `p95`), which is only filled in when `uncapped` is true.
2. Before running: close other GPU users (the owner's browser windows, dev servers). If you cannot, say so next to
   the numbers.
3. Record the four results. The cost is mean(on p50) − mean(off p50).

**Limits.** No rocks are moving in this session, so the engine is idle: the cost should be noise. Pass: the p50
difference is at most 0.3 ms (the repo's own run-to-run noise is about ±0.2 ms). Over 0.3 ms: run the four again; if
it repeats, record it and stop, do not optimise.

**Files.** `bench/physics.ts`, `docs/physics-plan/PROGRESS.md`.

**Done when.** `bun bench/physics.ts --cost` prints the four results and the difference, and they are in `PROGRESS.md`.

**Commit.** `test(physics): frame cost of the switch, measured`

---

## T10. Multiplayer: one owner per moving rock (high risk)

**Goal.** With the switch on in every client, a rock one player throws or pushes is seen by the others where the
thrower sees it.

**Why high risk.** This was designed but not prototyped. Rocks are not sent at all today, so anything here is new
behaviour. **If two-client verification (step 7) cannot be made to pass in a reasonable effort, stop, write what was
found in `PROGRESS.md`, and ask the owner whether to defer.** The rest of the plan does not depend on it.

**Design.**
- Message on the existing combat channel (`net.sendCombat(msg, null)`; the server allows 32 finite numbers):
  `[ROCK_MSG.state, tier, ix, iz, st, x, y, z, qx, qy, qz, qw, vx, vy, vz, wx, wy, wz]` (18 numbers). `st`: 0 flying,
  1 rolling, 2 at rest, 3 sunk. `ROCK_MSG = { state: 30 }` (numbers in use: 1-3 in `combat/pvp.ts`, 4-5 in
  `colossus/colossi.ts`, 20-22 in `combat/portals.ts`).
- A rock is identified by its cell `(tier, ix, iz)`, which every client derives from the seed. A rock without a cell
  (`key` is NaN) is not sent.
- **Owner:** the client on which the rock started moving by its own hero's throw or shove. It sends the state every
  100 ms while the rock is flying or rolling, and once more with `st` 2 or 3 when it stops or sinks.
- **Others:** find the rock; if it is still on its cell, `takeRock(b)`; if their own hero is carrying it, ignore the
  message. Otherwise write the pose, velocity and state into the `RockBody`, set `b.struck = 0xffffffff` (a rock
  another player owns harms no foe here), and remember it as a puppet. Between messages the puppet is simulated
  locally like any rock; each message corrects it. `RockBodies.step` already passes a changed place or speed on to
  the engine (that is what its `wrote` array is for; tested as "moved by the game").
- A puppet not heard of for 1 s becomes an ordinary local rock. The session keeps its own clock for this: add the
  `dt` of each `frame()` call to a running total and stamp each puppet with it on `receive`.
- `st` to `RockBody.state`: 0 is `'flying'`, 1 is `'rolling'`, 2 is `'loose'` (with zero velocity), 3 means call
  `dropRock(b)` and forget the puppet.
- shortcut: corrections snap (no smoothing), upgrade if rocks visibly jump at 100 ms steps.

**Steps.**
1. Read `src/lib/colossus/colossi.ts` (`encode`, `receive`, `COLOSSUS_MSG`) and the three places in
   `src/lib/engine/engineCore.ts` that use them (`takeCombat` about line 1341; the send block about line 1686). The
   rock code follows the same shape.
2. `src/lib/rocks/field.ts`: add `export const ROCK_MSG = { state: 30 } as const;` and
   ```ts
   /** The rock of cell (tier, ix, iz): free if it was taken from it, else on it; null if the cell has none. */
   export function rockOfCell(tier: number, ix: number, iz: number, seed: number): RockBody | null
   ```
   built from the file's own `cellKey`, `free` list (match on `key`) and `bodyInCell`. Call `follow(seed)` first, as
   `rockBodiesNear` does. Order: a free rock with that key wins; else if `takenKeys` has the key return `null` (the
   rock was taken and later dropped from the free list: `bodyInCell` would hand back a stale cached body); else
   `bodyInCell(...)`.
3. `src/lib/physics/session.ts`: add to `PhysicsSession`
   - `outgoing(now: number): readonly number[][]`: at most every 100 ms, one message per owned moving rock, plus the
     final message for each owned rock that stopped since the last call. A rock is owned if it is flying or rolling,
     has a finite `key`, and is not a puppet.
   - `receive(d: readonly number[]): void`: as "Others" above. Validate first: `d.length === 18`, `tier`, `ix`, `iz`
     integers, `st` in 0-3, the quaternion's length within 0.01 of 1. Drop anything else silently.
4. `src/lib/engine/engineCore.ts`:
   - add `ROCK_MSG` to the existing import from `'@/lib/rocks/field'` (about line 54);
   - in `takeCombat`, before the final `else`: `else if (d[0] === ROCK_MSG.state) { if (physics) physics.receive(d); }`
     (this also keeps rock messages out of `combat.receive`, switch on or off);
   - in the send block, after the colossi's lines:
     `if (physics && net && net.inWorld() && world === 'land') for (const m of physics.outgoing(now)) net.sendCombat(m, null);`
5. Tests in `tests/physicsSession.test.ts`: `receive` applied to a rock on its cell takes it and places it;
   `outgoing` then `receive` of its own message on the same rock is the identity (pose within 1e-6); a malformed
   message changes nothing; a puppet silent for 1 s is owned again. (Two clients cannot be simulated in one test
   process: `rocks/field.ts` keeps its rocks in module state.)
6. `bun test`, tsc, eslint, the gate's dead-export list.
7. Two real clients: `node server.mjs` and two Chrome instances joined through the lobby, both with `physics=jolt`.
   `bench/travellersSync.ts` in the owner's working tree drives two clients for another feature; use it as the
   pattern. Player A throws a rock; assert on player B that the same cell's rock ends within 0.5 m of where A's ended.

**Files.** `src/lib/rocks/field.ts`, `src/lib/physics/session.ts`, `src/lib/engine/engineCore.ts`,
`tests/physicsSession.test.ts`, and a two-client script if you write one (`bench/physicsSync.ts`).

**Done when.** The tests in step 5 pass, and step 7's end positions agree within 0.5 m in three throws out of three.

**Commit.** `feat(physics): a moving rock's owner sends its state to the other players`

---

## T11. Docs and licence pointer

**Goal.** The owner can read what exists and how to try it.

**Steps.**
1. Write `docs/PHYSICS.md`, in the style of `docs/COMBAT.md`: what the layer is; how to turn it on (`?physics=jolt`);
   what changes for rocks (tumble as solids, rest on each other, stopped by trunks; travel about 0.85 times as far;
   beyond 20 m from the hero they are the old rocks); the hooks and their one-line use (`setGravityFactor`,
   `addForce`, `teleport`, `setKinematic` with `RewindTrack`, `wakeBox`); the rules for whoever adds a new kind of
   body (free every engine object; a body the window does not hold must be removed or frozen; spheres roll forever,
   so give round things angular damping); known limits (cliffs: the collider can sit tens of centimetres off the
   function; no body spans a portal; not deterministic across machines); where the measurements are
   (`docs/physics-evaluation.md`).
2. `PROJECT.md`: one line pointing at `docs/PHYSICS.md`, placed with the other doc pointers. If `PROJECT.md` has
   uncommitted changes, leave the edit uncommitted.

**Files.** `docs/PHYSICS.md`, `PROJECT.md`.

**Done when.** Both files exist and every command and file path in `docs/PHYSICS.md` is real (check each with `ls` or
by running it).

**Commit.** `docs(physics): what the layer is and how to use it`

---

## T12. Review and final verification

**Steps.**
1. Review **your own** changes only. `git diff physics/plan` on its own would also show the owner's uncommitted work
   in some 45 files: do not review or touch that. Use
   `git diff physics/plan -- src/lib/physics tests/physics.test.ts tests/physicsRocks.test.ts tests/physicsSession.test.ts bench/physics.ts docs/PHYSICS.md THIRD_PARTY_LICENSES.md package.json bun.lock src/lib/rocks/field.ts`
   and, in `src/lib/combat/world.ts`, `src/lib/engine/engineCore.ts` and `PROJECT.md`, read only the hunks you added.
   Look for: an engine object created with `new` and not destroyed; an export nothing imports; a comment that says
   what instead of why; a change of yours in a file `PLAN.md` does not list. Fix what you find.
2. Run, and paste the last lines of each into `PROGRESS.md`:
   - `bun test`
   - `bun bench/quality-gate.ts` (same dead-export list as T1)
   - `./node_modules/.bin/eslint src tests bench server.mjs`
   - `bun bench/physics.ts`
3. `git status --short`: the only uncommitted files are the owner's, plus the edits `PROGRESS.md` lists under "Edits
   left uncommitted". `tsconfig.json` is unmodified. `.next/verify-build` is gone.
4. Final report, about 300 words, for a reader who has seen none of this: what now works and how to try it; each
   check and its result; what was not verified; the frame cost measured; whether T10 was done or deferred; the files
   left uncommitted and why (and that, because of them, the branch's commits do not build without the owner's
   working tree); what to decide next (turn the switch on by default or not; ragdolls or loose objects
   first).

**Done when.** The four commands' results are in `PROGRESS.md` and the report is written.

**Commit.** `docs(physics): final verification`
