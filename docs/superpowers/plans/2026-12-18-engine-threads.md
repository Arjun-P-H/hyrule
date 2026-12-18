# Engine Threads Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task (this
> project runs plans inline: no subagents). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Jolt steps on worker threads in the browser, and every physics behaviour the game has today stays.

**Architecture:** Some game logic runs as JS inside the engine's step today:
- contact validate, added, persisted and removed;
- the soft bodies' touches;
- the wheels' grip;
- the ziplines' and rails' paths.

All of it becomes C++ compiled into a self-built Jolt.js. JS fills its tables before a step and reads its records after.
One self-built engine ships in two flavours:
- single-threaded, bundled as now;
- threaded, served as is from `public/jolt/`, and loaded only on a cross-origin isolated page with the cores for it.

**Tech Stack:** Jolt Physics via JoltPhysics.js (Emscripten and its WebIDL binder), at the tag of npm `jolt-physics`
1.1.1. Tests are bun tests; the app is Next 16.1.3 (Turbopack). Threaded runs use headless Chrome over CDP.

**Spec:** `docs/PHYSICS.md`, "## Threads" (the measurements, and the ruling this plan would overturn); "Approaches"
below.

## Where it stands (measured 2026-12-18, this M1)

Bench `threads8`: the game's `PhysicsWorld` in a page, µs per step, median, forward/backward order.

| Scene | stock 1-thread | threaded, 0 workers | threaded without listeners, 1 / 2 / 3 / 4 workers |
|---|---|---|---|
| camp: 30 crates at rest, 2 slimes, a ball | 176/190 | 199/205 | 147/144, 122/128, 132/141, 141/140 |
| pile: 150 crates falling, 4 slimes | 307/296 | 339/338 | 219/220, 211/211, 172/172, 191/189 |
| jelly: 12 slimes, 4 balls | 874/872 | 989/988 | 545/544, 417/418, 345/343, 323/324 |

- **Why the stock threaded build can't run the game.** Its glue calls the game's JS callbacks from the worker running
  the job. That worker's JS has none of the main thread's wrapper caches, so the call throws. The step then ends in
  `unwind` and the module is dead. This happened on every listener-ful run, in a page and in a worker.
- **The stock binding cannot construct `PathConstraintPathHermite`** ("no constructor in IDL", spike 2026-12-18).
  The ziplines' and rails' paths, now `PathConstraintPathJS`, need the self-built engine too.
- **The ground grid has to stay lazy.** A ground kind costs 13.6–14.3 µs a cell (`groundKind`, bun, two runs), so a
  whole 128² window costs 222–234 ms.
- **Disk:** 3.7 GiB free of 228 GiB (99% used). The toolchain and two builds need about 4 GB (estimate, not measured).
- **Next 16.1.3:**
  - `headers()` is in its config types (`config-shared.d.ts`).
  - Its own server code uses `turbopackIgnore` comments.
  - The `node_modules/next/dist/docs/` folder that AGENTS.md points to is absent from this install. Check Next code
    against those types, and test it in dev and in production.
- **Expected gain:** 55–60 µs a step at a camp, 125–135 in a falling heap, about 550 with a dozen slimes hopping. A
  frame takes 0.5–3 steps. Task 1 checks whether the real loop agrees before anything is installed.

## Approaches

- **A. Self-built engine with the game's in-step rules in C++. Chosen.** It keeps every behaviour. It costs:
  - a toolchain;
  - a pinned patch and header to carry across engine upgrades;
  - C++ that mirrors JS rules;
  - two engine files to ship;
  - COOP/COEP headers.
- **B. Stock threaded build, with the rules moved after the step.** No toolchain, but it loses:
  - the ground's grip per contact (the engine combines frictions inside the step, so ice would grip like earth);
  - the actors' validate (slow pebbles and other players' objects would strike the hero);
  - first-touch impact speeds (after the solver they are already damped);
  - ziplines and rails (Hermite paths can't be constructed).

  Rejected: the user's rule puts game quality first.
- **C. The whole engine in a Web Worker** (single-threaded, off the main thread). This would free the main thread of all
  of the step, not just part of it. But every body read and write in the session, combat and the hero becomes a message
  a frame late: a rewrite of the physics interface. Not in this plan. It is the bigger lever if threads disappoint.

## Asks (the user's, each before the task that needs it)

1. Before Task 2: free the disk to at least 10 GB free.
2. Before Task 2: clone JoltPhysics.js and emsdk from GitHub, and let their installs download (about 4 GB under
   `~/.cache/hyrule-jolt`, a local install, not on the PATH).
3. Before Task 2:
   - `package.json` and lockfile: `jolt-physics` → `file:vendor/jolt-physics`;
   - new built files in `vendor/jolt-physics/` and `public/jolt/`.
4. Before Task 7: COOP/COEP headers in `next.config.ts`.

Task 1 needs none of them.

## Global Constraints

- "Ask first, then wait: git push or any remote operation; merging; reset --hard, clean -fd, branch -D, force-push,
  rebasing a shared branch; deleting existing files; modifying asset or data files; global installs; CI secrets,
  deployment or release configuration."
- "Never git stash, and stage only your own files."
- Commits are local only: no push, no PR.
- Each call that costs something if wrong is a ruling in `docs/PHYSICS.md`, with that cost.
- On hold, never built here: vehicles ("Let Vehicles be, don't implement"), colossus physics, horse physics. The carts'
  wheels that exist keep working.
- Never stage the user's files:
  - `src/lib/combat/*`, `hero/*`, `engine/*`, `gpu/*`, `constants.ts`;
  - `bench/play.ts`, `PROJECT.md`, `src/app/*`;
  - every doc but `PHYSICS.md`;
  - `tests/combat.test.ts`, and the user's hunk in `tests/physicsCart.test.ts`.

  Copies of them in a scratch tree may be edited.
- Comment and doc lines ≤ 120 chars; a known limit gets `shortcut: <limit>, <when to upgrade>`.
- Report measured numbers only; keep verified, inferred and unknown apart.
- Parity: the whole suite (`bun test`, 1483 tests at ea0a4fa) passes after every task. Any expectation changed needs a
  ruling.

## Review Focus

1. **A browser that can't isolate the page** (no COOP/COEP support, an embedded webview), **or a machine under 4
   cores.** Expected: the single-threaded engine and a working game, never a dead page. Tests: Task 6 `pickEngine`
   cases, and the Task 7 run with the headers off.
2. **A teleport or window move with many awake bodies.** The ground pre-fill (14 µs a cell) may hitch, and a cell it
   misses grips like earth for one step. Tests: Task 4, "dropped on an untouched ice cell" and misses 0. Task 7 times
   the fill at a teleport.
3. **Another player's rock (a puppet) going and coming back.** The meet table has to follow every `puppets` set and
   delete. Test: Task 4, "a puppet rock passes the hero; handed back, it strikes".
4. **A big heap (150 crates and slimes falling).** Records past the buffer would drop blows and sounds. Test: Task 4,
   lost 0.
5. **The threaded engine's heap growing on a worker.** Heap views on the main thread go stale, and cloth or slime
   vertices read as garbage. Test: Task 6, the growth case.

## File Structure

Create:
- `scripts/jolt/build.sh`: clones, patches, builds and copies. Pins the tag and the emsdk version.
- `scripts/jolt/game.patch`: the binding's edits (the Hermite constructor, the include of `GameJolt.h`, the pool size).
- `scripts/jolt/GameJolt.h`: the game's in-step rules in C++.
- `scripts/jolt/GameJolt.idl`: their binding, appended to `JoltJS.idl`.
- `vendor/jolt-physics/`: the built single-threaded flavour and its types, as a local package.
- `public/jolt/`: the built threaded flavour (`.js` + `.wasm`), served as is.
- `src/lib/physics/rules.ts`: the JS side of `GameRules`. Table setters, the ground grid in the heap, records → calls.
- Tests: `physicsHermite.test.ts`, `physicsMeet.test.ts`, `physicsRules.test.ts`, `physicsLoader.test.ts`.

Modify:
- `src/lib/physics/world.ts`: listeners, paths, wheel grip, the loader.
- `src/lib/physics/session.ts`: the `admit` closure (709–720) becomes table writes at its change sites:
  - actors and steeds: 606–615;
  - `puppets`: 836, 1511, 1723, 2746, 2782, 2903, 2944.
- More table-write sites:
  - `rocks.ts`: 324–325 and 358–362;
  - `pots.ts`: 72 and 102;
  - `wagons.ts`: 108, 117, 128 and 144;
  - `splinters.ts`: its `list.push` (~82).
- `src/lib/physics/rails.ts`: Hermite points from a rail's points and from a cable.
- `bench/physicsThreads.ts`, `bench/physicsThreadsPage.ts`: the game-mode parity run.
- `docs/PHYSICS.md`; `package.json` + lockfile (ask 3); `next.config.ts` (ask 4).

---

### Task 1: Gate: the stock threaded engine in the real loop

Scratch trees only. This task decides whether Tasks 2–7 happen.

**Files:** scratch trees `$G` and `$G-slimes` (`git archive HEAD` copies outside the repo); `docs/PHYSICS.md` on a
no-go.

**Interfaces:**
- Consumes: `runPlaySession(baseUrl, opts)` (bench/play.ts:165); `buildProduction` (bench/lib).
- Produces: the worker count `GATE_W` (2 or 3) used in Task 6.

- [ ] **Step 1: Make the scratch tree.**
  `mkdir -p $G && git archive HEAD | tar -x -C $G && ln -s "$PWD/node_modules" $G/node_modules`.
  Expected: `$G/src/lib/physics/world.ts` exists.
- [ ] **Step 2: Edit the scratch tree only.**
  - In `world.ts` `loadJolt()`, `?jolt=mt` imports `jolt-physics/wasm-compat-multithread`. The constructor sets
    `s.mMaxWorkerThreads` from `?w=` (default 2).
  - Any `?jolt=` turns off both `SetContactListener` and `SetSoftBodyContactListener`. `joinCable` and `joinRail` make
    no constraint, and `addWheels` sets no grip callbacks. Both flavours then run the same physics.
  - `advance()` pushes its wall time (ms) to `globalThis.__phys`.
  - `next.config.ts` gets `headers()` with COOP `same-origin` and COEP `require-corp` on `/:path*`.
  - `bench/play.ts`: `runPlaySession` adds `phys: await evalJson(cdp, 'globalThis.__phys')` to its result. A
    `stand: true` option holds no keys.
  - `$G-slimes`: a copy of `$G` with `constants.ts` `SPAWN` at the 64 m cell holding the most `slimeSites` within 2 km
    of the spawn (found by a scratch script).
- [ ] **Step 3: Build production.** `buildProduction` on both trees.
  Expected: both build, and `curl -sI <base>/game` shows both headers.
- [ ] **Step 4: Measure.** Configs: `jolt=st`, `jolt=mt&w=2`, `jolt=mt&w=3`, run in that order and then reversed, 3 runs
  each, 20 s windows.
  - `$G`: `foes: true`, walking.
  - `$G-slimes`: `stand: true`.

  Expected: a table of `phys` median and p90 (ms per frame) per tree and config, in the ledger.
- [ ] **Step 5: Decide.** Go if, in both orders:
  - the slime field's best threaded median ≤ single − 0.15 ms;
  - the camp's threaded median ≤ single + 0.02 ms.

  `GATE_W` is the count that wins the slime field without losing at the camp.

  Ruling: 0.15 ms is about 1% of a 60 Hz frame. Below it, the rebuild, the C++ rules and the headers cost more than they
  give. Cost if wrong: a smaller gain is left unused.

  On a no-go: put the table and the ruling in PHYSICS.md "Threads", commit
  `docs(physics): the engine's threads in the real loop: not worth a rebuilt engine`, and stop.

### Task 2: The stock engine, rebuilt here

**Files:**
- Create: `scripts/jolt/build.sh`, `vendor/jolt-physics/**`, `public/jolt/**`.
- Modify: `package.json` and the lockfile; `bench/physicsThreads.ts` and `bench/physicsThreadsPage.ts`. They serve the
  single-threaded flavour from `vendor/jolt-physics/dist/` and the threaded one (`.js` + `.wasm`) from `public/jolt/`.

**Interfaces:**
- Produces: `scripts/jolt/build.sh` (env `JOLT_HOME`, default `~/.cache/hyrule-jolt`), which writes:
  - `vendor/jolt-physics/{package.json, dist/jolt-physics.wasm-compat.js, dist/types.d.ts}`;
  - `public/jolt/jolt-physics.multithread.wasm.{js,wasm}`.
- `import('jolt-physics/wasm-compat')` resolves to the vendored build. Every other task rebuilds with this script.

- [ ] **Step 1: STOP.** Ask the user for asks 1–3. Wait for a yes.
- [ ] **Step 2: Write `build.sh`** (`set -euo pipefail`).
  - Refuse to start with less than 6 GB free.
  - Pin `TAG`: the JoltPhysics.js tag whose `package.json` says 1.1.1
    (`git log -S'"version": "1.1.1"' -- package.json`).
  - Pin `EMSDK`: the version that tag's CI workflow installs.
  - Shallow-clone both under `$JOLT_HOME`.
  - Run `npm ci` in the clone (its types generator).
  - Build the two flavours with the tag's own entry point and flags. Read its build script and CMakeLists; don't guess.
  - Copy the outputs, and print `TAG`, `EMSDK` and the sizes.
- [ ] **Step 3: Run it.** `scripts/jolt/build.sh`.
  Expected: the four files are written, and `jolt-physics.wasm-compat.js` is within a few % of npm's 3,231,626 bytes.
- [ ] **Step 4: Make it the game's package.**
  - `vendor/jolt-physics/package.json` is npm's, with `exports` cut to `./wasm-compat` and its types.
  - `package.json`: `"jolt-physics": "file:vendor/jolt-physics"`; reinstall with the project's package manager.

  Expected: `bun -e "console.log(require.resolve('jolt-physics/wasm-compat'))"` prints a `vendor/` path.
- [ ] **Step 5: Run the suite.** `bun test 2>&1 | tail -3`. Expected: 1483 pass, 0 fail.
  If results drift, the emsdk differs from the one that built npm's files: rule on it.
- [ ] **Step 6: Run the threads bench** on the self-built threaded flavour (`bench/physicsThreads.ts` serving
  `public/jolt/`). Expected: the rows without listeners within ±10% of `threads8`.
- [ ] **Step 7: Commit.** `git add scripts/jolt/build.sh vendor/jolt-physics public/jolt package.json <lockfile>`,
  message `build(physics): the engine built here, at jolt-physics 1.1.1, as the game's own package`.

### Task 3: Ziplines and rails on Jolt's own path

**Files:**
- Modify: `scripts/jolt/game.patch`, `src/lib/physics/rails.ts`, `src/lib/physics/world.ts` (`joinCable` ~1750–1786,
  `joinRail` ~1793–1815), the rebuilt `vendor/` and `public/jolt/`.
- Test: `tests/physicsHermite.test.ts`.

**Interfaces:**
- Consumes: `railAt(pts, t, out)` from `rails.ts`.
- Produces: `new J.PathConstraintPathHermite()`. Two builders in `rails.ts`, each returning 9 numbers a point (position
  from the given origin, tangent, normal), in order:
  - `hermiteRail(pts: ArrayLike<number>, x0: number, y0: number, z0: number): Float64Array`;
  - `hermiteCable(a: ArrayLike<number>, b: ArrayLike<number>, sag: number, x0: number, y0: number, z0: number):
    Float64Array` (2 points; `a` and `b` are the cable's ends, x y z).

- [ ] **Step 1: Patch and rebuild.** `game.patch` adds `void PathConstraintPathHermite();` to that interface in
  `JoltJS.idl`. Rebuild with `scripts/jolt/build.sh`.
  Expected: `bun -e` constructing one prints an object.
- [ ] **Step 2: Write the tests.** In `tests/physicsHermite.test.ts`, each runs 300 steps of 1/60 s:

```ts
test("a cart on a curved, falling rail stays on the game's curve", () => {
  // each step: distance(body position, railAt(pts, c.GetPathFraction())) < 0.01
});
test('its roll stays level', () => {
  // the body's local axis nearest the start's binormal (level, across the way): each step |its world y| < sin(1°)
});
test('a trolley on a cable stays on its sag', () => {
  // each step: distance(body, A + (B − A)t − 4·sag·t(1 − t)·up) < 0.01, t = c.GetPathFraction()
});
test('no path in the engine step is JS', () => {
  // Object.keys(J.getCache(J.PathConstraintPathJS)).length is the same before and after joinRail + joinCable
});
```

- [ ] **Step 3: Run them.** `bun test tests/physicsHermite.test.ts`.
  Expected: the last FAILS (two JS paths are made). The first three pass on the JS paths: they guard the switch. Put
  their worst errors in the ledger.
- [ ] **Step 4: Build the paths in the engine.** In `joinCable` and `joinRail`, use `PathConstraintPathHermite` with
  `AddPoint` per point from the builders. Every other setting stays as now.
  - Rail tangents are Catmull-Rom: the chord at each end, half the neighbours' difference inside. That equals
    `rails.ts` `curve()`.
  - The cable is one segment, with T0 = (B − A) − 4·sag·up and T1 = (B − A) + 4·sag·up. That is the parabola exactly.
  - Normals are the JS frame's at each point: binormal level across the way, normal = binormal × tangent.
- [ ] **Step 5: Run the path tests.**

```bash
bun test tests/physicsHermite.test.ts tests/physicsZip.test.ts tests/physicsRails.test.ts tests/physicsRides.test.ts
bun test tests/physicsHoist.test.ts tests/physicsRopesDrawn.test.ts tests/physicsWest.test.ts tests/physicsProps.test.ts
bun test tests/physics.test.ts
```

  Expected: 0 fail.
- [ ] **Step 6: Measure.** One rider on a cable and one cart on a rail: µs per step, JS paths (HEAD) against Hermite.
  Median of 30 batches of 10 steps, timed as `threads8` was. Put it in the ledger, and one sentence in PHYSICS.md.
- [ ] **Step 7: Commit** the patch, the rebuilt files, `rails.ts`, `world.ts`, the test file and `PHYSICS.md`, with
  message `feat(physics): ziplines and rails ride Jolt's own curves`.

### Task 4: The contact rules in C++ (single-threaded engine)

**Files:**
- Create: `scripts/jolt/GameJolt.h`, `scripts/jolt/GameJolt.idl`, `src/lib/physics/rules.ts`.
- Modify: `world.ts`, `session.ts`, `rocks.ts`, `pots.ts`, `wagons.ts`, `splinters.ts` (the File Structure sites),
  `game.patch` (include `GameJolt.h`), the rebuilt engine.
- Test: `tests/physicsMeet.test.ts`, `tests/physicsRules.test.ts`.

**Interfaces.**
Tables keyed by handle hold `user data − 1`. Addresses are wasm32 heap offsets.

```webidl
interface GameRules {
  void GameRules(unsigned long inBodies, unsigned long inRecords);
  unsigned long GetKinds();   // uint8[inBodies]: 0 other, 1 dynamic, 2 actor, 3 sensor
  unsigned long GetMeets();   // uint8[inBodies]: 0 never (the default), 1 always, 2 fast, 3 rock
  unsigned long GetGroups();  // uint16[inBodies]: a conjured cart's parts share one (0: none)
  unsigned long GetRides();   // int32[inBodies], by actor: the handle it rides (−1: none)
  unsigned long GetSteeds();  // uint8[inBodies], by actor: 1 a steed's
  void SetRule(boolean inOn, float inFast);                     // off: every pair accepted (no session's rule)
  void SetLand(unsigned long inLandUser, boolean inGrounds, float inX0, float inZ0, unsigned long inN, float inS,
               unsigned long inEarth);                          // the window's corner in the engine's space; 0: no land
  unsigned long GetGrounds();     // int8[inN * inN]: ground kind, −1 not asked yet
  unsigned long GetFrictions();   // float[16]: friction by ground kind
  unsigned long Want([Const, Ref] PhysicsSystem inSystem, float inSeconds); // cells under awake bodies, unasked
  unsigned long GetWants();       // int32[Want()]
  unsigned long GetRecords(); unsigned long GetCount(); unsigned long GetMisses(); unsigned long GetLost();
  void Sort(); void Clear();
};
interface GameContactListener { void GameContactListener(GameRules inRules); };
GameContactListener implements ContactListener;
```

A record is 10 words of 4 bytes, at `GetRecords() + 40·i`, sorted by `Sort()` on (what, a, b):

| word | field | meaning |
|---|---|---|
| 0 | what | 1 added, 2 persisted, 3 removed |
| 1, 2 | a, b | the bodies' user data. Removed: their `BodyID` index-and-sequence |
| 3–5 | p | `GetWorldSpaceContactPointOn1(0)`, in the engine's space |
| 6, 7 | along1, along2 | each body's velocity at p along the normal (body 1 → body 2) |
| 8 | ny | the normal's y |
| 9 | land | the ground kind at p (−1: not a land contact) |

`rules.ts`:

```ts
export const enum Kind { Other, Dynamic, Actor, Sensor }
export const enum Meet { Never, Always, Fast, Rock }
export class Rules {
  constructor(J: JoltModule, sys: Jolt.PhysicsSystem, bodies: number, records: number);
  readonly listener: Jolt.ContactListener;
  kind(h: number, k: Kind): void;
  meet(h: number, m: Meet, group?: number): void;
  actor(h: number, steed: boolean, ride: number, group: number): void;
  rule(on: boolean, fast: number): void;
  land(user: number, grounds: boolean, x0: number, z0: number, n: number, s: number, earth: number): void;
  ground(i: number): number; setGround(i: number, k: number): void;
  want(seconds: number): Int32Array;
  each(f: (what: number, a: number, b: number, px: number, py: number, pz: number,
           along1: number, along2: number, ny: number, land: number) => void): void;  // sorts, calls, clears
  readonly misses: number; readonly lost: number;
  dispose(): void;
}
```

World and session:
- `PhysicsWorld.meet(h, m, group?)`, `PhysicsWorld.actor(h, steed, ride, group)` and `PhysicsWorld.rule(on, fast)`
  pass through to `Rules`.
- `PhysicsWorld.rules` is readable by tests.
- The `admit` property goes. The session calls `world.rule(true, BODY.min)` instead.
- The world makes `Rules` in its constructor (its most bodies, 8192 records: 320 KB) and disposes it in `dispose()`.

- [ ] **Step 1: Write the tests.** `tests/physicsMeet.test.ts`, world level: an actor capsule, and a 0.5 m box thrown at
  it at 1 m/s (under `BODY.min`) and at 12 m/s (over). "Strikes" means a blow in `world.blows`; "passes" means no blow,
  and the box ends beyond the actor.

```ts
test('rule off: both strike');
test('never: both pass');
test('rock: the slow passes, the fast strikes');
test("rock, the actor a steed's: the slow strikes too");
test("rock, the actor's ride or a part of its conjured cart: neither strikes");
test('fast: the slow passes, the fast strikes');
test('always: the slow strikes');
test('a puppet rock passes the hero; handed back, it strikes');
// (session level, through the path session.ts:2903 is on)
```

  `tests/physicsRules.test.ts`:

```ts
test('a crate dropped on an ice cell no body touched before slides as far as on a cell filled long before');
// within 2 %; world.rules.misses === 0
test('no cell is missed in the ground scenes');  // physicsGround's ice and snow runs: misses === 0
test('150 crates falling on the land lose no record');  // world.rules.lost === 0
```

- [ ] **Step 2: Run them.** `bun test tests/physicsMeet.test.ts tests/physicsRules.test.ts`.
  Expected: FAIL, with `world.meet is not a function` and `world.rules` undefined.
- [ ] **Step 3: Write the C++** (`GameRules` and `GameContactListener`, as the IDL says). Patch `JoltJS.h` to include
  it, then rebuild.

  **Validate:**
  - Accept when the rule is off, when either body is a sensor, or when neither is an actor.
  - Otherwise, speed = the length of the other body's `GetPointVelocity` at its own contact point
    (`inBaseOffset + mContactPointOn1/2`).
  - never → reject; always → accept; fast → accept iff speed ≥ `inFast`.
  - rock → accept a steed's actor. Otherwise, reject if speed < `inFast`. Also reject if `other == ride[actor]`, or if
    `group[other] ≠ 0` and equals the group of `ride[actor]`. Else accept.

  **Added and persisted:**
  - A land contact (one body is `inLandUser`, grounds on) sets `mCombinedFriction` to the cell's friction if it isn't
    earth's. A cell at −1 means earth, and `misses++`. Then record the contact.
  - Otherwise, record every added contact. Record a persisted contact only when `touched()` would keep it: a dynamic
    body on either side, and neither an actor nor a sensor.
  - Reproduce `slip()`'s and `touched()`'s own conditions (world.ts 529–563), including no land handling without
    grounds.

  **Removed:** record the two `BodyID`s.

  **Appending:** records append through an atomic index; past capacity, `lost++`.

  **`Want`:**
  - Walk the active rigid bodies. Each body's bounds grow by 0.5 m plus |v| · `inSeconds`.
  - List the window's cells under those bounds that are still −1.
- [ ] **Step 4: Wire `rules.ts` and the world.**
  - At world.ts:672–675, where a body gets its handle, `rules.kind(h, …)` follows `kinds[h] = kind`. The handle's meet
    resets to never, and its actor entry to none: a reused handle must not keep the last body's.
  - `ground()` reads and writes the heap grid.
  - In `advance()`, before the step loop: fill each cell of `rules.want(span)` as `ground()` does now (its slope from
    `winH`).
  - After each `Step`: `rules.each(...)` reproduces what `slip`, `touched`, `OnContactAdded` and `OnContactRemoved` did,
    in the same order of effects.
  - `ContactListenerJS` goes.
  - `land()` is called again after every rebase and window change.
- [ ] **Step 5: Wire the session.** The closure's facts become writes:
  - `rocks.ts` 324–325: `meet(h, Rock, group)`. The group is `b.ix + 1` when `b.iz > 0 && b.ix >= CONJURE.from`, else 0.
  - A `puppet(b, on)` helper replaces the seven `puppets` set/delete sites: on → Never; off → Rock with its group, if
    the rock still has a handle.
  - `pots.ts` 102 → Always; 72 → Never.
  - `wagons.ts` 117/128/144 → Always; 108 → Never.
  - The splinter push → Fast.
  - Each frame at 606–615: `actor(a.h, isSteed, ride handle or −1, ride's group)`.
- [ ] **Step 6: Run the suite.** The two new files, then `bun test 2>&1 | tail -3`. Expected: all pass, 0 fail.
- [ ] **Step 7: Measure.** Using Task 1's harness, single-threaded, compare `phys` at the camp, HEAD~ against this, both
  orders. Ledger it, plus a sentence in PHYSICS.md.
- [ ] **Step 8: Commit** the C++ files, the patch, the rebuild, `rules.ts`, the physics files above, the two tests and
  `PHYSICS.md`, with message `feat(physics): the contact rules run inside the engine, in C++`.

### Task 5: The soft bodies' touches and the wheels' grip in C++

**Files:**
- Modify: `GameJolt.h`, `GameJolt.idl`, `rules.ts`, `world.ts` (`softTouched` 487–528; `tyreGrip` ~1348; `addWheels`
  ~1306; `hot` 347; the two soft-body creation sites 2425 and 2711).
- Test: `tests/physicsRules.test.ts`.

**Interfaces.** Soft tables are keyed by the soft body's `BodyID` index (soft bodies keep user data 0).

```webidl
// added to GameRules:
unsigned long GetHots();       // uint8[inBodies] by handle: 1 burns
unsigned long GetSoftKinds();  // uint8[inBodies] by BodyID index: 1 cloth, 2 ball
unsigned long GetBallV();      // float[3 * inBodies] by BodyID index: each ball's velocity before the step
unsigned long GetSoftRecords(); unsigned long GetSoftCount();
interface GameSoftBodyContactListener { void GameSoftBodyContactListener(GameRules inRules); };
GameSoftBodyContactListener implements SoftBodyContactListener;
interface GameWheelGrip { void GameWheelGrip(GameRules inRules); };
GameWheelGrip implements VehicleConstraintCallbacksEm;
```

A soft record is 8 words:

| word | field | meaning |
|---|---|---|
| 0 | soft | the soft body's `BodyID` index |
| 1 | vertex | cloth: the vertex; ball: −1 |
| 2 | body | the touched body's user data |
| 3 | close | ball: the closing speed |
| 4–6 | p | ball: the vertex's local position |
| 7 | — | unused |

- [ ] **Step 1: Write the test.** In `tests/physicsRules.test.ts`:

```ts
test('nothing in the engine step is JS', () => {
  // a session with a cart, a zipline, a banner by a fire and a slime: the caches of J.ContactListenerJS,
  // J.SoftBodyContactListenerJS, J.VehicleConstraintCallbacksJS and J.PathConstraintPathJS gain no key
});
```

- [ ] **Step 2: Run it.** Expected: FAIL (the soft listener and the grip callbacks are still JS).
- [ ] **Step 3: Write the C++.**
  - **Cloth:** skipped while no body is hot. Otherwise, record the first vertex on each hot body per callback.
  - **Balls:** record each distinct touched body, with the closing speed from `GetBallV` and the plane's normal, and its
    first vertex's position.
  - **Grip:** the same arithmetic as `tyreGrip`. The cell at the wheel's contact position gives the ground; −1 means
    earth, and `misses++`.
- [ ] **Step 4: Wire it in JS.**
  - `softTouched` becomes the decoding of soft records after each step: `ballHits`, `ball.touch`, `clothTouches` as
    now.
  - After each `ballSync`, JS writes `GetBallV`.
  - `hot` syncs into `GetHots` at the start of `advance()`. The session keeps its `w.hot` set.
  - `addWheels` makes a `GameWheelGrip`.
  - The JS listener and callback classes go.
- [ ] **Step 5: Run the tests.**

```bash
bun test tests/physicsRules.test.ts tests/physicsSoftTouch.test.ts tests/physicsClothFire.test.ts
bun test tests/physicsTyres.test.ts tests/physicsCart.test.ts tests/physicsWagons.test.ts tests/physicsVehicle.test.ts
bun test tests/physicsGround.test.ts tests/physicsMatter.test.ts
bun test 2>&1 | tail -3
```

  Expected: 0 fail.
- [ ] **Step 6: Commit** the C++, the rebuild, `rules.ts`, `world.ts` and the test, with message
  `feat(physics): soft touches and wheel grip run inside the engine`. Stage `tests/physicsCart.test.ts` only by hunk,
  if at all.

### Task 6: The threaded engine and its loader

**Files:**
- Modify: `src/lib/physics/world.ts` (`loadJolt` ~79, the constructor ~376), `bench/physicsThreads.ts`,
  `bench/physicsThreadsPage.ts`, `scripts/jolt/game.patch` (pool size).
- Test: `tests/physicsLoader.test.ts`.

**Interfaces:**
- Produces `export function pickEngine(isolated: boolean, cores: number): number` in `world.ts`. It returns the worker
  count; 0 means the single-threaded engine.
- `loadJolt()` keeps its signature. The worker count reaches `JoltSettings.mMaxWorkerThreads` through a module variable.

- [ ] **Step 1: Write the tests.** In `tests/physicsLoader.test.ts`:

```ts
expect(pickEngine(false, 8)).toBe(0);
expect(pickEngine(true, 3)).toBe(0);
expect(pickEngine(true, 4)).toBe(1);
expect(pickEngine(true, 8)).toBe(2); // GATE_W from Task 1, if it picked 3: 3
```

- [ ] **Step 2: Run them.** Expected: FAIL (`pickEngine` is not exported).
- [ ] **Step 3: Write the loader.**
  - `pickEngine` = `isolated && cores >= 4 ? Math.min(WORKERS, cores - 3) : 0`. `WORKERS` is a private const set to
    Task 1's `GATE_W`.
  - With a count above 0, `loadJolt` imports `'/jolt/jolt-physics.multithread.wasm.js'` with
    `/* turbopackIgnore: true */ /* webpackIgnore: true */`.
  - If that fails, it warns and loads the single-threaded engine.
  - The pool size in `game.patch` is 2 × `GATE_W`, so a world can be made while the last world's threads go back.
  - Rebuild.
- [ ] **Step 4: Run them.** `bun test tests/physicsLoader.test.ts`. Expected: PASS.
- [ ] **Step 5: Add a parity mode to the threads bench.** In `bench/physicsThreadsPage.ts`, `?mode=game` runs one scene
  with:
  - a land window with ice and snow cells;
  - the rule on, with every meet;
  - an actor, a banner by a hot body, a ball, a cart on a rail with wheels, and a zipline rider.

  It runs 300 steps on each flavour: single-threaded, and threaded with `GATE_W` workers. Each step compares the
  dynamic bodies' positions (≤ 1e-4 m) and the decoded events as sorted lists (equal).
  Run: `bun bench/physicsThreads.ts --game`. Expected: `parity: ok` and no `unwind`.
- [ ] **Step 6: Run the growth and second-world cases** (`--game` too):
  - If the build grows its heap: 40 banners made past the first heap, 10 steps, every vertex finite and within 50 m of
    its post.
  - If it does not grow: the memory size it was given, in the ledger.
  - A world made, stepped and disposed three times with one event-loop turn between: each one steps.

  Expected: `growth: ok`, `worlds: ok`.
- [ ] **Step 7: Measure the start-up.** Time from import to first step, for each flavour. Ledger it.
- [ ] **Step 8: Commit** `world.ts`, the test, both bench files, the patch and the rebuild, with message
  `feat(physics): the threaded engine where the page can have it`.

### Task 7: Headers, the real-loop verdict, the docs

**Files:**
- Modify: `next.config.ts` (ask 4), `docs/PHYSICS.md`.

- [ ] **Step 1: STOP.** Ask the user for ask 4. Wait for a yes.
- [ ] **Step 2: Add the headers.** `async headers()` returns, for `source: '/:path*'`, `Cross-Origin-Opener-Policy:
  same-origin` and `Cross-Origin-Embedder-Policy: require-corp`.
- [ ] **Step 3: Verify serving.**
  - `curl -sI http://localhost:3000/game | grep -i cross-origin` under `next dev`, `node server.mjs`, and the production
    standalone server. Expected: both lines each time.
  - In headless Chrome, `/game` shows `crossOriginIsolated === true`, and its network log shows
    `/jolt/jolt-physics.multithread.wasm.js` loaded. There is no blocked-resource error over 20 s of play.
  - Two players still meet through `server.mjs`.
  - A scratch build with the headers off loads the single-threaded engine and plays.
  - Not checkable here: the tunnel, a remote operation. Say so.
- [ ] **Step 4: Get the real-loop verdict.** Use Task 1's harness on scratch production builds of the commit before
  Task 6 and of HEAD, with the headers in both. Run the camp and the slime field, both orders, 3 runs: `phys` median and
  p90. Also time the ground fill on the frame after a teleport. If it is over 1 ms, keep the old window's overlapping
  cells on a window change, with a test.
- [ ] **Step 5: Update PHYSICS.md.**
  - Rewrite the "Threads" ruling with these numbers.
  - Add "Rebuilding the engine": what `build.sh` pins, what `game.patch` and `GameJolt.h` add, and when to rebuild.
- [ ] **Step 6: Run the quality gate.** `bun bench/quality.ts`.
  Expected: tsc 0, madge 0, the plain run passing, and only the user's 11 dead exports.
- [ ] **Step 7: Commit** `next.config.ts` and `docs/PHYSICS.md`, with message
  `feat(physics): the engine steps on worker threads where the page can have them`. Update the project memory notes.
