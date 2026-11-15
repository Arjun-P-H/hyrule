# The limp body among solids — design and plan

Date: 2026-11-15. Branch: `physics/jolt`. Follows `docs/PHYSICS.md`. The owner said to go ahead without design
questions: every choice below is **my call**.

## What it is for

A hero thrown by a horse or a colossus goes limp (`hero/ragdoll.ts`: 17 points held together by their bones, on one
ground plane sampled under the pelvis). It flies through trees, boulders, ruins and crates, and lies inside them.
This slice makes the limp body stop at what the physics engine holds solid.

## Goals

1. The limp body does not pass a ruin's pillar or wall, a tree's trunk, a boulder or a crate.
2. It comes to rest on top of what is under it: a ruin's platform, a boulder, a crate.
3. Without the engine (`?physics=off`) it is as it was, to the number.

## Not in this slice

- The body rebuilt as engine bodies with joint angle limits (see Approaches, B).
- The body pushing crates (it meets them; they do not feel it).
- Other players seeing the limp body: the hero's pose is sent by `net/remoteHeroes.ts`, the owner's file with
  uncommitted work; the 17 points are not in that message.
- Foes or horses going limp.

## Approaches

**A. The game's solver, the engine's solids (chosen).** `Ragdoll.step` takes an optional `solids`: `top(x, y, z)`,
the height of the first solid under a point, and `reach(x0, y0, z0, x1, y1, z1)`, how far (0..1) a point gets along a
segment. Each substep a point's floor is the higher of the plane and `top`; after the bones are satisfied, a point
whose move in that substep is blocked is put 2 cm before the hit. The session answers both with rays in the engine,
and keeps trees', boulders' and ruins' bodies made about the hero while it is asked. About 40 lines; the tuned
tumble, the rest rule and the hand-back to the rig stay.

**B. Seventeen engine bodies and joints.** The "full ragdoll" of the evaluation. It needs self-collision filtering,
mass ratios of 64:1 between head and toe tamed, angle limits tuned, and the rig's hand-back rebuilt on engine
poses; weeks of tuning for a body seen for two seconds.

**C. Per-point collision in game code** (trunks, rock shapes, ruin boxes by hand). Three more collision rules to
keep in step with the engine's.

## How it works

- `PhysicsWorld.rayTo(x0, y0, z0, x1, y1, z1)`: the share of the segment free of solids (1: all of it).
- `PhysicsSession.solids`: `top` = `rayDown` from 5 cm over the point, 1.2 m down (−∞ if nothing; first written as 0.5 m, which took a
  cart's deck over a point for its floor); `reach` =
  `rayTo`. Asking marks the hero limp for 0.5 s, during which `frame()` keeps the obstacles about the hero made.
- `Ragdoll.step(dt, g, solids?)`.
- `combat/world.ts` (the owner's file, lines left uncommitted): passes `rockPhysics.solids`, and stands the risen
  hero on the solid top under it.

## Known in advance

- A ray that starts inside a solid does not see it: a point dragged into one by its bones in a single substep is
  put back (the segment starts outside), but a body thrown from inside a solid passes out of it freely.
- The first tick has no tree or boulder bodies yet if nothing was moving nearby.
- 68 rays a tick while limp (about 2 s a throw).

## Plan

1. Tests first (`tests/physicsRagdoll.test.ts`): `rayTo` on a box; thrown at a ruin's pillar it stays before it
   (and passes it without solids); let fall over the platform it lies on the stone; over a crate, no point in the
   crate; thrown at a trunk it stays before it; without solids, the same numbers as before.
2. `rayTo`, `Ragdoll.step`, `session.solids`.
3. The owner-file line; the real game (`--limp` in `bench/physicsSync.ts`); docs; commit.
