# Ruins solid to loose objects — design and plan

Date: 2026-11-15. Branch: `physics/jolt`. Follows `docs/PHYSICS.md`. This is the other reading of "solids that
appear" named in the conjured-crate design: scenery the game already draws becoming solid to loose objects.

The owner said to plan and implement without design questions. Every choice below is **my call**. Design and plan
are one short document here (a ruling: the slice is one task).

## What it is for

A ruin's platform, pillars, lintels, steps and walls stop the hero (`collideRuins` in `hero/locomotion.ts`), but a
thrown stone or crate goes through them, and a crate let go on a platform sinks to the land under it. This slice
makes a ruin's boxes solid to every object the engine moves.

## Goals

1. A moving stone, crate or barrel is stopped by a ruin's boxes, and comes to rest on them (a platform's top, a step).
2. The ring of the land ↔ clouds portal is a ruin site (`portalSite`): its blocks are solid the same way.
3. A crate conjured where the hero stands on a ruin appears on the stone, not inside it.
4. With `?physics=off` nothing changes.

## Not in this slice (my rulings)

- **Foes, frozen or not.** `combat/world.ts` reads a thrown object's speed after its step to decide harm. A solid
  foe would stop the object in that step, before the harm is read: a thrown crate would no longer hurt (or shatter a
  frozen foe). Making foes solid means changing the owner's harm rule first.
- **The colossus.** Its collision is a 10 k-triangle mesh skinned on the CPU every frame; as an engine body it would
  be a mesh shape rebuilt each frame, or capsules fitted to its rig by hand. A slice of its own.
- Ruins on sky islands meeting objects (there are no loose objects in the clouds).
- A crate at rest on a ruin when the hero has walked 60 m away and back (it waits asleep, as on a boulder).

## Approach

`Obstacles` (`physics/rocks.ts`) already makes static bodies for the trunks and lying boulders near every moving
body, keeps them while asked for and frees them 2 s after. A ruin's boxes join it: `near(x, z)` asks
`ruinSiteAt(x, z, seed)` and adds a static box for each box of that site whose footprint is within 8 m, turned by the
site's yaw. No new class, no new engine code. (Considered and dropped: all boxes of every site in the window as
permanent bodies: simpler to reason about, but 17+ bodies a site made and freed with every window.)

Conjure: the place's ground is the higher of the land and the top of a ruin box under it.

## Plan (one task, tests first)

Files: `src/lib/physics/rocks.ts` (Obstacles.near), `src/lib/physics/session.ts` (conjure's ground),
`tests/physicsRuins.test.ts` (new), `docs/PHYSICS.md`.

- [ ] Tests (a session at the ruin 418 m from the spawn camp, seed 193; a conjured crate as the object):
  - a crate let go 2 m over the platform rests on it: its middle within 0.1 m of `top + 0.4`;
  - a crate thrown at 10 m/s at a pillar from 4 m does not pass it;
  - 3 s after it rests the ruin's bodies are freed (`ses.bodies` as before the throw);
  - a crate conjured by a hero standing on the platform rests on it.
- [ ] See them fail; implement; see them pass; full suite; quality gate; real game (`--ruin` in
  `bench/physicsSync.ts`: a crate carried to the ruin... see Review focus); docs; commit.

## Review focus

- A box's turn: `toBoxLocal` is the hero's map; the engine's box must be turned the same way (a mirrored yaw is
  invisible on a square pillar and wrong on a platform).
- Obstacles asked for only near moving bodies: a crate asleep on a platform keeps its place when the platform's body
  is freed, and is not dropped through when woken.
- The real game: the nearest ruin is 418 m from the camp; a bench run must bring a crate there (conjure it).
