# Sticking objects together (joints) — design

Date: 2026-11-14. Branch: `physics/jolt`. Follows `docs/PHYSICS.md`, the loose-objects slice and the hero-body slice.
Second half of "contraptions".

The owner said to go ahead without design questions. Every choice below is therefore **my call**, not something the
owner agreed to. Each can be changed before the plan is run.

## What it is for

Crates and barrels are separate things: a stack falls apart when knocked. This slice lets the player stick them
together into one rigid thing and take it apart again, and gives the physics layer joints that have names, survive the
player walking away, and reach the other players. Carts and anything with wheels build on exactly this, but need parts
this game does not have yet (see "What the prototype says about carts").

## Goals

1. While carrying a crate or barrel, the guard key (K / right mouse) arms it. When it next comes to rest it sticks to
   every crate or barrel it rests against (at most 3).
2. Stuck objects move as one: pushed, struck by a stone, toppled.
3. Lifting a stuck object unsticks it from everything; what it was stuck to stays where it is.
4. A stuck group is still stuck after the hero walks 130 m away and comes back.
5. Other players get the same joints (made and broken) for objects they have in play.
6. With `?physics=off` nothing changes: the guard key while carrying does nothing, as today.

## Not in this slice

- Wheels, hinges, carts, planks. No hinge code is added (nothing would use it).
- A HUD prompt or a glow for "armed" or "stuck". The only cue is a sound when the object is armed.
- Sticking to rocks, trees, the land, foes or the hero.
- Choosing which object to stick to, or where. It sticks where it comes to rest.
- A player who joins later learning of joints made before (objects' places are not sent to late joiners either).
- Breaking a joint by force or by striking it.

## Anti-goals

- Stacks that stick by themselves. An object that was not armed never sticks.
- A new kind of network message or a change to how messages are routed (the routing is in a file the owner is
  working on).
- A joint that outlives one of its bodies inside the engine (the engine requires the joint to go first).

## Approaches

**A. A fixed joint of the engine between the two bodies, kept in a registry by name (chosen).** The engine's
`FixedConstraint` holds the two bodies as they are. A small registry in the physics session remembers pairs of
objects (not engine handles) and makes the engine joint again whenever both have bodies. Measured: holds exactly,
sleeps, costs about 0.01 ms a joint while moving.

**B. Weld into one compound body.** One body for the group is cheaper and cannot stretch. But every object here is a
`RockBody` with its own place, its own name on the wire, its own draw instance and its own lift and throw; a compound
would need all of that split apart again. Much more code for no gain a player would see.

**C. Fake it: move the stuck object with its partner each frame.** No engine joint. It breaks stacking and collisions
(the follower is teleported through things), and two-way pushes are wrong.

A is chosen.

## How it works

**Joints in the physics world** (`physics/world.ts`). `joinFixed(a, b)` makes a fixed joint between two bodies as
they stand and returns a handle; `unjoin(j)` removes it; `joined(j)` says whether it still exists. `remove(h)` first
removes every joint on body `h`, and `dispose()` frees them.

**The registry** (`physics/joints.ts`, new). `Joints` holds pairs of `RockBody` and, per pair, the engine joint if
there is one. Once a frame it makes the joint of any pair whose two bodies both have engine bodies and no live joint
(an object gets a new engine body when it comes back into play, so its old joint is gone), and forgets every pair
with an object that is carried.

**Arming and sticking.** `session.stick(b)` arms `b`. When an armed object comes to rest, it is paired with each
crate or barrel whose middle is within `1.25 × (size_a + size_b) / 2` of its own (aligned faces up to about 0.2 m
apart), nearest first, at most 3; then it is no longer armed, whether or not anything was near. The measure is by
middles and sizes because the physics world has no "what touches this" question yet; it is loose for barrels (their
size is their height).

**Unsticking.** An object that is carried, sinks, or is said by another player to have sunk loses all its pairs.

**Other players.** The rock message `[30, tier, ix, iz, st, …]` gets two more values of `st`: 4, "stuck to"
(`d[5..7]` the other object's tier, ix, iz; the rest 0), and 5, "unstuck from everything". Sent once when it happens.
A receiver makes or forgets the pair; an object it has not met is made as for any other message.

**The key** (`combat/world.ts`). In the carry state, guard pressed calls `rockPhysics.stick(stone)` and plays the
existing `thud` sound. Three lines, left uncommitted beside the owner's work, as before.

## Measured while designing (throwaway script, not kept)

Flat ground, gravity 22, friction 0.5.

| Check | Result |
| --- | --- |
| Two 0.8 m crates side by side, stuck, 5 s | middles 0.800 m apart before and after; both asleep |
| The pair pushed at 9000 N (the hero's walking push) for 2 s | 0.00 m (it weighs as a stack does) |
| The pair struck by a stone at 17 m/s | still 0.800 m apart; moved 0.01 m; asleep again |
| A stuck tower of two pushed at the top for 2 s | topples as one piece (0.800 m apart, both on the ground) |
| 40 crates moving, 0 / 20 joints | step p50 0.246 / 0.448 ms |

### What the prototype says about carts

A crate on two barrels lying on their sides, each hinged to it about its own axis, pushed at 9000 N for 2 s: the
0.8 m crate moved 2.59 m and the 1.3 m crate (which cannot be moved by walking at all) moved 1.94 m; both coast
0.3–0.5 m and stay level. So wheels work in this engine with these shapes. They are not in this slice because a
player cannot build that here: a camp has one barrel, a barrel is put down upright, and the big crate cannot be
lifted onto anything. Carts need purpose-made parts (a wheel, a plank) and a way to place them; that is its own
slice, and it reuses this registry unchanged with one more kind of joint.

Not measured: sticking in the real game, two players, the feel of the key.

## Left to the builder

Names of private helpers, the layout of the tests, the wording of the docs.
