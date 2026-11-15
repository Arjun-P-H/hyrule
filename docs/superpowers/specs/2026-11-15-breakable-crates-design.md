# Breakable crates — design and plan

Date: 2026-11-15. Branch: `physics/jolt`. Follows `docs/PHYSICS.md`.

The owner said to plan and implement without design questions (and had earlier set breakable crates aside; they are
back in by "these as well"). Every choice below is **my call**. Design and plan are one short document (one task).

## What it is for

A crate thrown as hard as the hero can throw it, at a wall, a pillar or the land, lands as if it were stone. This
slice lets a crate break: a hard enough blow ends it.

## Goals

1. A 0.8 m crate (a camp's or a conjured one) breaks when it loses speed at a stroke: thrown by the hero (11 m/s,
   measured) into something upright (a ruin's pillar, a tree, the big crate), or after a fall of 2.3 m or more. It
   leaves the game, as a sunk one does. A throw that lands on the land, a push, a drop from the hands, a gust and a
   stack toppling do not break it (measured in the tests and in the game).
2. The game is told which rock broke that step (`session.broke`), so it can show it: `combat/world.ts` plays its
   `shatter` effect (the burst and sound of a frozen foe's ice) there. That line is the owner's file's, left
   uncommitted; without it the break sounds as a hard landing does.
3. Other players see the crate go (the message a sunk object sends; no new message), with no effect.
4. Its joints, float, rewind and record end with it. A camp's broken crate stays gone for the session; the conjured
   one can be conjured again.
5. With `?physics=off` nothing changes.

## Not in this slice (my rulings)

- The 1.3 m crate and the barrel (the big crate is the thing that cannot be moved; a barrel rolls). Stones.
- Breaking by the sword, an arrow, a foe's blow, fire, or on a foe it is thrown at (foes are not solid to objects;
  harm is the owner's combat code).
- Splinters as objects (every loose object in this game can be lifted, thrown, stuck and sent; pieces that are none
  of those would need a kind of their own), loot inside, a plank model, an effect of its own.
- A crate broken while another player's (a puppet does not break here; its owner's game decides).

## Approach

In `PhysicsSession.stepRock`, the place every moving rock's engine state is read once a frame. For each breakable
crate the session keeps the most speed, level speed and downward speed it had lately (each forgotten at 25 m/s², more
than gravity or friction take). It breaks when its speed is more than 10 m/s under that (a fall), or its level speed
more than 4.5 m/s under while its downward speed is less than 3 m/s under (stopped by what stands in its way, not by
landing) and it is stuck to nothing. Then: end what the session holds of it (as `conjure` does when it moves the
crate), release its body, mark a camp's as gone (`Props.sunk`), take it out of the free list (`dropRock`), name it in
`broke`, and return `'ground'`. `outgoing` already sends "gone" (st 3) for an owned rock that left the list.

**Changed while building** (rulings): the first rule, a change of velocity over 10 m/s in one engine step, broke a
crate let fall 6 m in the game only every other time (a landing on a corner spreads over steps) and a thrown one on a
pillar one time in four; so the speed is compared with a recent peak. A rule on level speed alone broke the crate
thrown through a portal where it landed (a thrown crate can dig in and stop dead); so it does not count while the
fall is being lost too.

Considered and dropped: a contact listener in the engine reporting impulses (exact, but new plumbing across the
WebAssembly boundary for one number the velocity difference gives); health per crate worn down by blows (state to
send and to explain).

## Plan (tests first)

Files: `src/lib/physics/session.ts`, `tests/physicsBreak.test.ts` (new), `bench/physicsSync.ts` (`--break`),
`docs/PHYSICS.md`.

- [ ] Tests: thrown at 16 m/s into the land it breaks (gone from the free list, `'ground'` returned,
  `broke` names it for that step only, a st 3 message sent); shoved at 4 m/s, dropped 0.5 m, a
  stack of two toppled: no break; the big crate and the barrel thrown the same way do not break; a stuck or floating
  one that breaks leaves no joint or float; another player's (a puppet) does not break; the conjured one breaks and
  is conjured again.
- [ ] See them fail; implement; pass; full suite; gate; real game with two players; docs; commit.

## Review focus

- The game's loop over the free list (`stepStones`, backwards) while the session removes the rock it is at.
- A velocity the game sets (a throw, a portal passage, a peer's message) must not read as a blow.
