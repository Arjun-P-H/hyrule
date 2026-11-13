# The hero among loose objects: pushing by walking, and riding — design

Date: 2026-11-14. Branch: `physics/jolt`. Follows `docs/PHYSICS.md` and the loose-objects slice
(`2026-11-13-loose-objects-design.md`). First half of "contraptions"; joints are the second half and get their own plan.

The owner said to go ahead without design questions. Every choice below is therefore **my call**, not something the
owner agreed to. Each can be changed before the plan is run.

## What it is for

Today a crate is a wall to the hero: it moves only by the push act, a lift or a throw, and a crate that is moving has
no top to stand on (the hero meets it as a ball). Contraptions need the opposite: a thing the hero leans on moves, and
a thing that moves under the hero takes the hero with it. This slice gives both, for the crates and barrels that
exist, so the joints plan can build carts and platforms on it.

## Goals

1. Walking into a 0.8 m crate or a barrel moves it ahead of the hero at about 1.4 m/s. Letting go stops it within 0.1 m
   (a barrel on its side rolls on about 1 m).
2. The 1.3 m crate, and the bottom crate of a stack, do not move by walking (the push act still moves the big crate).
   Walking into the top crate of a stack slides it off.
3. A crate in motion is met by its real shape: the hero is stopped by its faces and can stand on its top.
4. The hero standing on an object that moves is carried with it, and turns about with it when it spins.
5. Other players see a pushed object as they see a thrown one (the same message, the same ownership rule).
6. With `?physics=off` nothing changes. With physics on and no object touched, the frame costs nothing more.

## Not in this slice

- The hero as a body of the engine. Objects do not feel the hero's weight, a flying crate is not stopped by the hero,
  and the hero cannot be crushed or shoved by more than being moved out of the way (as today).
- A pushing pose or animation, a grab-and-drag, pulling.
- Foes, rivals and horses pushing or riding objects. Only the player's own hero.
- Pushing an object another player is moving at that moment (it is theirs until it rests).
- The hero's facing turning with a spinning object underfoot (only the place is carried).
- Joints, carts, platforms: the next plan.

## Anti-goals

- A second collision system for the hero. The hero keeps `collideRocks`.
- A push with no limit (a hero that can shove a stack, or a 2-tonne crate, by walking).
- Jitter: an object that stutters ahead of the hero, or a hero that shakes on a crate.

## Approaches

**A. A limited force, and a carry (chosen).** The hero stays outside the engine. `collideRocks` already finds the rock
the hero walks into and the rock under the feet; it now writes both down. Each physics step the session pushes the
rock the hero is walking into with a force of at most 9000 N, eased to nothing as the rock nears 1.6 m/s. After the
step, the hero is moved by the motion of the rock under the feet. New code: a record in `rocks/field.ts`, two short
functions in the physics session, two lines in `combat/world.ts`.

**B. The hero as a kinematic capsule** (`addActor`, already in the physics layer). The engine then pushes whatever the
capsule meets. A kinematic body pushes with unlimited force: the hero would shove the big crate and whole stacks, and
squeeze crates into the land. Standing on a crate with a capsule also fights `collideRocks`, which would still be
moving the hero out of the same crate.

**C. The engine's character controller** (`CharacterVirtual`). The right tool if the hero were rebuilt on the engine:
it has a push strength, steps and slopes. But it would replace the hero's ground, wall, climb and vault code, which is
tuned, tested and being worked on by the owner right now. Far too much for what this slice needs.

A is chosen: it is the least code, it limits the push by construction, and it leaves the hero's movement code alone.
Nothing in it blocks C later.

## How it works

**What the hero met** (`rocks/field.ts`). `collideRocks(s, …)` keeps, for each body `s` it is called with, a record:
the rock it pushed `s` out of (and the direction, and how fast `s` was moving into it), and the rock whose top it
stood `s` on (and that top's height). `rockMeet(s)` returns it. It is kept per body because foes and rivals call
`collideRocks` too.

**A moving object's shape** (`rocks/field.ts`). A flying or rolling rock is a ball to `collideRocks`. A crate or
barrel (`tier === PROP_TIER`) is now met by its shape whatever its state. The shape already follows the object's turn
and is rebuilt after it moves. Stones stay balls.

**Push** (`physics/session.ts`). Before each engine step: if the hero's record names a rock that has an engine body,
is not another player's, and the hero was moving into it, add a force on it along the direction from the hero to the
rock, level: `9000 N × clamp((1.6 − v) / 0.4, 0, 1)`, with `v` the rock's speed along that direction. The force acts
at the rock's middle, so a crate slides and does not tip. The hero follows because `collideRocks` keeps moving the
hero out of the crate each frame. Waking, the `rolling` state, and telling other players are what the loose-objects
slice already does for a crate that something knocked.

**Ride** (`physics/session.ts`). After the engine has stepped: if the hero's record names a rock under the feet and
the hero's feet are within 0.2 m of its top, the hero's place moves by `(v + ω × r) · dt`, `v` and `ω` the rock's
velocity and turning, `r` from the rock's middle to the hero (level part only; the height follows from the ground
code as it does today).

**Wiring** (`combat/world.ts`). The session's `frame` is given the hero as well as the hero's place. Two lines. This
file carries the owner's uncommitted work, so those two lines are left uncommitted next to it, as the physics
default switch was.

## Measured while designing (throwaway script, not kept)

Flat static ground, gravity 22, friction 0.5, hulls as the game makes them. Push for 2 s, then let go.

| Body | 9000 N, eased over the last 0.4 m/s | Notes |
| --- | --- | --- |
| 0.8 m crate | 2.57 m in 2 s, steady 1.35 m/s, coasts 0.07 m | no turn |
| 1.3 m crate | 0.00 m | needs about 24,000 N |
| Barrel upright | 2.80 m, steady 1.43 m/s, coasts 0.08 m | no turn |
| Barrel on its side | 3.05 m, 1.40–1.63 m/s, rolls on 0.93 m | |
| Bottom crate of two | 0.00 m; top stays at 1.20 m | at 12,000 N the stack moves, so 9000 it is |
| Top crate of two | 2.41 m, falls to the ground; bottom does not move | |

- Without the easing (full force under 1.6 m/s, none over) the 0.8 m crate's speed swings 1.42–1.71 m/s every step.
  With it the speed is steady to two decimals.
- 7000 N also moves the crate (2.63 m unsmoothed); 9000 N is the middle of the band between "moves a crate" (about
  5,600 N) and "moves a stack" (about 11,300 N).
- Ride: a 1.3 m crate set off at 3 m/s with a spin slid 0.38 m; a point carried by `(v + ω × r) · dt` stayed within
  0.001 m of its spot on the crate. Without the carry it would be 0.38 m off.

Not measured: the feel in the game (the hero's run animation against a slow crate), pushing on a slope, a rolling
barrel underfoot, two players at one crate. The plan measures the first-order facts in the real game and leaves the
feel to the owner's eye.

## Left to the builder

Names of private helpers, the layout of the tests, and the wording of the `docs/PHYSICS.md` section.
