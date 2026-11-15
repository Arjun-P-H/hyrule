# Objects Through Portals Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A moving stone, crate or barrel that passes a linked Shadowveil portal from its front comes out of the other, its velocity and spin turned with the pair.

**Architecture:** The physics session is given the portal pairs as plain data each frame. After it steps a moving rock, a pure function tests the rock's path against each linked portal with the hero's own rule and returns the mapped pose; the session writes it into the rock, and the existing path that carries a rewritten rock to its engine body does the rest.

**Tech Stack:** TypeScript, Bun test, jolt-physics 1.1.1 (already installed), Next.js 16.1.3.

**Spec:** `docs/superpowers/specs/2026-11-15-portal-objects-design.md` (read it first; read `docs/PORTALS.md` "The veil" and "Multiplayer", and in `docs/PHYSICS.md` "Other players", "Rewinding an object", "A gust and a float").

## Global Constraints

- Branch `physics/jolt`. Commit locally only. No push, merge, rebase, reset, stash or branch delete.
- The tree holds the owner's uncommitted work (among it `src/lib/combat/portals.ts`, untracked, and `src/lib/constants.ts` with `PORTALS`), and uncommitted lines of earlier slices. **Do not edit** any file `git status` shows as modified or untracked before you start, except: Task 2 adds lines to `src/lib/combat/world.ts` and **leaves that file uncommitted**. Stage only the files each task names (`git add <paths>`, never `-A`).
- **No committed file may import `combat/portals.ts` or `PORTALS` from `constants.ts`** (neither is in the repository). The frame's numbers are written in `physics/portalPass.ts` with a comment naming `PORTALS`. (`bench/` and `tests/` files this plan commits must not import them either; a test may read `combat.portals` of the running game through the page.)
- With `?physics=off` nothing may change. No new message type or `st` value, no new dependency.
- Numbers, verbatim from the spec: the frame is 0.9 m either side of the portal's centre, from 0.5 m under its base to 2.3 m over it; along the normal `(sin yaw, cos yaw)` only; the map is `(x, z) → (x·c + z·s, −x·s + z·c)` with `d = to.yaw − from.yaw`; the height keeps its offset from the base.
- After Task 2, `bun bench/quality-gate.ts` must list no dead export it did not list before Task 1 (2026-11-15: 31 dead exports, 17 justified; it prints FAILED at that baseline).
- Never run commands through `timeout` (it forces Rosetta on this machine). The shell is zsh: quote globs.
- `next build` only through `bun bench/physics.ts`.
- Commit messages end with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.
- Write each test before the code it tests and watch it fail.
- Before Task 1 run `bun test` and note the counts (2026-11-15: 772 pass, 0 fail; `tests/horse.test.ts` failed once in several runs, alone it passes).

## Review Focus

Each line names the task whose tests pin it.

1. One crossing, one passage: an object is never passed twice by one crossing, nor bounced back the next frame by the far portal. Task 1.
2. From behind, beside the frame, over it, a lone portal, a pair that faded this frame: no passage, nothing thrown. Task 1.
3. A stuck object, another player's, the one rewinding: no passage; and after a passage no joint, float or rewind is left in a wrong state (weightless for ever, kinematic, a record across the gap). Task 1.
4. The far portal beyond the physics window: the object ends at rest at the far side (in the air is allowed), is sent there, and nothing throws; it falls when the window comes. Task 1.
5. Two real clients: the other player's copy ends at the far side, within 0.5 m. Task 2.

## File Structure

| File | Change | Responsibility |
| --- | --- | --- |
| `src/lib/physics/portalPass.ts` | create | the frame test and the map (pure) |
| `src/lib/physics/forces.ts` | modify | `Forces.moved(b, dy)` |
| `src/lib/physics/session.ts` | modify | `portals`; the passage in `stepRock` |
| `tests/physicsPortal.test.ts` | create | the pure function, and through a real session |
| `src/lib/combat/world.ts` | modify, **not committed** | gives the session the pairs |
| `bench/physicsSync.ts` | modify | `--portal`: the real game, two players |
| `docs/PHYSICS.md` | modify | what was built, the hooks table, known limits |

---

### Task 1: The passage in the physics session

**Files:**
- Create: `src/lib/physics/portalPass.ts`
- Modify: `src/lib/physics/forces.ts`, `src/lib/physics/session.ts`
- Test: `tests/physicsPortal.test.ts` (create)

**Interfaces:**
- Consumes: `RockBodies.step`, `own(b)`; `Rewinds.forget(b)`, `now`; `Joints.group(b)`; `movedRock`; the session's `puppets`.
- Produces:

```ts
// src/lib/physics/portalPass.ts
export type PortalEnd = { x: number; y: number; z: number; yaw: number };
export type PortalPair = { a: PortalEnd; b: PortalEnd | null };
/** A body's place, turn, velocity and spin: [x, y, z, qx, qy, qz, qw, vx, vy, vz, wx, wy, wz]. */
/**
 * If the path from (px, pz) to pose's place passes the front of a linked portal of `pairs` within its frame (at the
 * pose's height), writes the pose as it comes out of the other portal into `pose` and returns true.
 */
export function portalPass(pairs: readonly PortalPair[], px: number, pz: number, pose: Float64Array): boolean;

// src/lib/physics/forces.ts, on Forces
/** b was put elsewhere, `dy` higher: a float of it hangs that much higher. */
moved(b: RockBody, dy: number): void;

// src/lib/physics/session.ts, on PhysicsSession
/** The linked portals objects pass through (the game sets it each frame; a pair with no `b` is skipped). */
portals: readonly PortalPair[];
```

- [ ] **Step 1: Write the failing tests** in `tests/physicsPortal.test.ts`.

  Pure, on `portalPass` (portal `a` at (0, 0, 0) facing +z, i.e. yaw 0; `b` at (20, 5, 0) with yaw π/2, facing +x; a pose moving at (0, 0, 3) with spin (0, 2, 0) and no turn):
  - `'through the front, it comes out of the other turned with the pair'`: from (0.3, −0.2) to place (0.3, 1.0, 0.1): true; the place is (20 + 0.1, 6.0, 0 − 0.3) within 1e-9 (depth 0.1 along `b`'s normal +x, 0.3 to the side mapped by the rule, 1.0 over the base kept); the velocity is (3, 0, 0); the spin (0, 2, 0); the turn is a rotation of π/2 about the vertical (qy = sin π/4, qw = cos π/4, within 1e-9).
  - `'and back the other way through b'`: a pose crossing `b` along +x comes out of `a` moving along +z.
  - `'not from behind, beside, under, over, a lone portal, or without crossing'`: against the normal (from z 0.2 to −0.1); 0.95 m to the side; height −0.6 and +2.4; `b: null`; both ends in front: each false and the pose unchanged.
  - `'what it left through does not take it back'`: the pose that came out of `b`, stepped 0.05 s on along its new velocity from its new place: false.

  Through a session (copy `scene()`, `step`, `rested`, `place`, `from`, `shove`, `view`, `restMsg`, `hero`, `aimFloat` from `tests/physicsForces.test.ts`). `pair(s, b, v, far)` returns a pair for `ses.portals`: `a` 1.2 m from object `b` along the unit way `v`, facing along `v`, its base on the land there; `b` at `far` m from the camp's fire on the side `open()` of `tests/physicsConjure.test.ts` finds (copy `open`), facing away from the fire, base on the land.
  - `'a shoved crate goes in one portal and out of the other, moving on'`: `ses.portals = [pair(s, A, −u, 14)]`; shove A at 5 m/s along `−u` (`u` = `(ux, uz)`); step until A is within 3 m of `b` (at most 120 frames; fail if never). At that frame its speed is over 2 m/s and its level velocity is within 0.35 rad of `b`'s facing. `rested`: A is on `b`'s front side (positive along its normal), within 8 m of it, more than 8 m from `a`. Over the whole run A was never in a frame further than 3 m from both `a`'s side path and `b` (no third place).
  - `'a flying crate keeps its height over the base'`: A set `flying` at 1.5 m over `a`'s base, 1 m before it, velocity 6 m/s along the normal: the frame after it is near `b`, its height over `b`'s base is within 0.4 m of its height over `a`'s base the frame before.
  - `'from behind, and through a lone portal, it flies on'`: the pair turned about (a's yaw + π): A ends within 1 m of where a pair-less run ends (run that first). `b: null`: the same.
  - `'a stuck crate, another player's, and the one rewinding do not pass'`: stick B to A (as `tests/physicsJoints.test.ts`), shove A through `a`: neither is ever within 5 m of `b`. Fresh scene: `receive` rolling messages for A that carry it through `a` (six messages 0.4 m apart): A is where the last message says. Fresh scene: shove A (no portals), rested, set `ses.portals` to a pair whose `a` stands across the middle of the path A took, facing the way back; `rewindAt` true; run to its end: A is within 0.1 m of where it began.
  - `'its record begins anew at the far side'`: shove A through, rested; `rewindAt` true; during the rewind A is never further than 9 m from `b`; at its end A is within 1.5 m of `b`'s plane.
  - `'a floating crate that passes hangs as high over the far base'`: float A, 120 frames; note its height over `a`'s base (portal `a` placed 2 m from A along `−u`, `b` 14 m off on land at least 0.5 m higher or lower: assert the bases differ by over 0.3 m, else move `b` 4 m further until so, at most 5 tries, else skip with a console note); gust it through (hero 2 m behind it facing `−u`); 180 frames after it is within 4 m of `b`: `floating` is true and its height over `b`'s base is within 0.3 m of the note.
  - `'beyond the land the engine knows it stops at the far side, and falls when the hero comes'`: `b` 200 m from the camp; shove A through; within 120 frames A is `'loose'` within 2 m of `b`, with no engine speed; one outgoing rest message (`st` 2) names A there. Then frames with the hero at `b` (pass `b`'s place to `ses.frame`), awaiting the sampler (at most 600): A comes to rest with its middle under 0.6 m over the land.
  - `'it is sent from the far side'`: drain `outgoing`; shove A through; over the next 60 frames a message naming A has a place within 4 m of `b`.

- [ ] **Step 2: Run** `bun test tests/physicsPortal.test.ts`. Expected: FAIL (cannot find module `portalPass`).

- [ ] **Step 3: Implement `portalPass`.** Constants `FRAME = { half: 0.9, under: 0.5, over: 2.3 }` with the comment "(PORTALS.halfWidth and PORTALS.height in constants.ts, and the 0.5 of crossing() in combat/portals.ts)". For each pair with `b`, for `[from, to]` in `[a, b]`, `[b, a]`: `n = (sin yaw, cos yaw)` of `from`; `d0`, `d1` the signed distances of the two ends; a passage needs `d0 < 0` and `d1 ≥ 0`; the crossing point's sideways offset `|cx·nz − cz·nx| ≤ half`; the pose's height in `[from.y − under, from.y + over]`. Then the map of the spec on place (about `from` → about `to`), velocity and spin; `y += to.y − from.y`; the turn `q ← (0, sin d/2, 0, cos d/2) ⊗ q`. Return true at the first hit.

- [ ] **Step 4: `Forces.moved(b, dy)`**: `if (this.cur === b) this.y0 += dy;`.

- [ ] **Step 5: The passage in `PhysicsSession.stepRock`.** Note `b.x`, `b.z` before `this.rocks.step(b, dt)`. After it, if the result is not `'water'`, `this.portals.length > 0`, `b.state` is `'flying'` or `'rolling'`, `b` is not a puppet, not `this.rewinds.now`, and `this.stuck.group(b).length === 0`: fill a module-level `Float64Array(13)` from `b`, call `portalPass`; on true write it back to `b`, `movedRock(b)`, `this.rewinds.forget(b)`, `this.forces.moved(b, newY − oldY)`, `this.rocks.own(b)`. The field `portals: readonly PortalPair[] = []`.

- [ ] **Step 6: Run** `bun test tests/physicsPortal.test.ts tests/physicsConjure.test.ts tests/physicsForces.test.ts tests/physicsRewind.test.ts tests/physicsJoints.test.ts tests/physicsSession.test.ts`. Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/lib/physics/portalPass.ts src/lib/physics/forces.ts src/lib/physics/session.ts tests/physicsPortal.test.ts
git commit -m "feat(physics): a moving object that passes a linked portal comes out of the other"
```

---

### Task 2: The wiring, the real run, docs

**Files:**
- Modify, do not commit: `src/lib/combat/world.ts`
- Modify: `bench/physicsSync.ts`, `docs/PHYSICS.md`

**Interfaces:**
- Consumes: `PhysicsSession.portals` from Task 1.

- [ ] **Step 1: The wiring** in `src/lib/combat/world.ts`: the `rockPhysics` hook type gains `portals?: readonly { a: { x: number; y: number; z: number; yaw: number }; b: { x: number; y: number; z: number; yaw: number } | null }[]`; before `ph.frame(…)`: `ph.portals = this.portals.pairs;`. (A veil pair in a void, a rift: `b` is null or the kind is not a veil; pass only veils: `this.portals.pairs.filter((p) => p.kind === 'veil')` if a rift can have a `b`; read `combat/portals.ts` and ledger which.)

- [ ] **Step 2: Run** `bunx tsc --noEmit` and `bun test`. Expected: 0 errors; 772 + Task 1's new tests pass, 0 fail.

- [ ] **Step 3: Add `--portal` to `bench/physicsSync.ts`** (implies the `--prop` setup; a header comment line as the other modes have). With the helpers `--conjure` uses (`stand`, the open way from the fire):
  - Lift the first 0.8 m crate (stand 0.6 m + its reach from it facing it, tap `KeyE`, wait for `combat.act === 'carry'`).
  - Stand at 12 m from the fire on the open way, facing outward; plant the first portal by calling the game's own code in the page: `const c = window.__hyrule.combat; c.portals.plant('veil', c.hero, c.time, window.__hyrule.seed)` (it stands 1.5 m ahead). Stand 20 m further round the fire (the open way turned by 90°, 16 m from the fire; assert the slope there under 0.3, else try ±30° steps), facing outward; plant again: the pair is linked (`c.portals.pairs[0].b` is set; fail if not). Note both portals from the page.
  - Stand 3 m behind the first portal facing it; tap `KeyJ` (the throw). Wait until the crate has been `flying` or `rolling` and is `loose` again (at most 12 s), and 1 s.
  - Pass: the crate is within 15 m of the second portal and further than 12 m from the first; the other client's is within 0.5 m of it. Print the distances and how long after the link the throw was made (the pair lasts 15 s: fail with a clear message if more than 12 s had passed).
  - Print `portal: ok` or `FAILED`.

- [ ] **Step 4: Run it three times** against `node server.mjs --port=3100` (start it in the background, stop it after with `kill $(lsof -ti :3100 -sTCP:LISTEN)`). Expected: `portal: ok` three times. If the thrown crate does not reach the first portal's frame (it is thrown too low, too high or too short from 3 m), change only the distance the hero stands behind the portal (try 2 m, 4 m), record what was measured, and ledger it. Then one run each of `--conjure`, `--forces`, `--rewind`, `--push`: all `ok`.

- [ ] **Step 5: Run** `bun bench/physics.ts` (Expected: `off: ok`, `on: ok`) and `bun bench/quality-gate.ts` (Expected: no dead export beyond the 31 of the baseline; unexport any new one that only its module uses).

- [ ] **Step 6: `docs/PHYSICS.md`**: a section "Objects through portals" after "A conjured crate" (which portals, the rule and the map, what does not pass, other players, what was measured in Step 4 with the real numbers, what was not checked); remove the `teleport` row from the hooks table only if this slice calls `teleport` directly (it does not: leave it, and say in the section that the passage goes through `RockBodies.step`); in Known limits, replace "No body spans a portal, and none follows the hero through one." with what is true now, and add the spec's "Known in advance". One line in `docs/PORTALS.md` is **not** added (the owner's file): say so in the final message instead.

- [ ] **Step 7: Commit** (`src/lib/combat/world.ts` stays uncommitted)

```bash
git add bench/physicsSync.ts docs/PHYSICS.md
git commit -m "feat(physics): bench: --portal in the real game; docs"
```
