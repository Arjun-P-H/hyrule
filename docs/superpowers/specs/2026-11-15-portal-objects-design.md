# Objects through portals — design

Date: 2026-11-15. Branch: `physics/jolt`. Follows `docs/PHYSICS.md`, `docs/PORTALS.md` and the conjured-crate slice.
Fifth and last in the agreed order (contraptions, rewind, gravity and wind, solids that appear, **objects through
portals**).

The owner said to go ahead without design questions. Every choice below is therefore **my call**, not something the
owner agreed to. Each can be changed before the plan is run.

## What it is for

A linked pair of Shadowveil portals carries the hero from one place to another (`docs/PORTALS.md`). A stone thrown at
one, or a crate pushed into one, flies or slides through the ring as if it were not there. This slice makes a linked
pair carry loose objects as it carries the hero: in at one portal, out of the other, with their speed and spin turned
as the pair is turned.

"Portals" here are the Shadowveil's linked pairs only. The land's portal to the clouds leads to another world, which
has no rocks; a lone veil portal leads to a void and a rift is an illusion: none of these takes objects.

## Goals

1. A moving stone, crate or barrel whose middle passes a linked portal's frame from its front comes out of the
   other portal: the same place in the other portal's frame, its velocity, spin and turn rotated by the difference
   of the two portals' facings. The same rule and the same frame as the hero's (`crossing` in `combat/portals.ts`):
   within 0.9 m of the portal's centre sideways, from 0.5 m under its base to 2.3 m over it, along its normal only.
2. Thrown, pushed, rolled, blown or floating: whatever moves it, it passes.
3. Other players see it pass (it is where its owner says it is). No new kind of message.
4. A rewind does not drag it back through the air between the two portals: its record begins anew at the far side.
5. A floating object that passes keeps floating, at the same height over the far portal's base as it had over the
   near one's.
6. With `?physics=off` nothing changes (objects fly through the ring, as today).

## Not in this slice

- The land ↔ clouds portal, lone portals, voids and rifts.
- Seeing the object in the portal's live view before it arrives, or half of it on each side: it passes when its
  middle does, whole.
- Objects carried by the hero (they go with the hero already), foes, arrows, horses.
- A stuck group. An object stuck to another does not pass: it goes through the ring as if it were not there.
- Keeping its speed when the far portal is beyond the physics window (see Known in advance).

## Anti-goals

- An object in two places, or passed twice by one crossing.
- An object torn from its joints, or left kinematic or weightless, by a passage.
- Committed code that imports the owner's uncommitted portal files (`combat/portals.ts` is not in the repository
  yet). The physics layer is given the pairs as plain data.

## Approaches

**A. Move the game's rock, let the session's own path move the body (chosen).** The session already steps each
moving rock once a frame (`stepRock`) and already carries a rock whose fields the game changed over to its engine
body (a teleport and a new velocity, in `RockBodies.step`). So: after a rock's step, test the segment from where it
was to where it is against each linked portal; if it passed one, write the mapped place, turn, velocity and spin into
the rock. The next frame the engine body is there. About 40 lines, no new engine code.

**B. Sensors in the engine.** A sensor body per portal and contact callbacks. Exact for big bodies, but it is new
engine plumbing (callbacks across the WebAssembly boundary), per-pair bodies to make and free with a 15 s life, and
it would not share the hero's rule.

**C. Two bodies per object while it straddles the plane** (a real portal). Seamless, and far beyond what a 15 s
portal in this game needs.

A is chosen.

## How it works

**The pairs.** `PhysicsSession.portals` is a list the game sets each frame: `{ a: {x, y, z, yaw}, b: {x, y, z, yaw}
| null }[]` (the shape of `Pair` in `combat/portals.ts`, by structure, not by import). `combat/world.ts` sets it to
`this.portals.pairs` before the session's frame: one line, left uncommitted beside the owner's work.

**The passage** (`physics/portalPass.ts`, a pure function, and `session.stepRock`). After `RockBodies.step` has
moved rock `b` from `p` to where it is now, and unless `b` is another player's, is the one rewinding, is stuck to
anything, or is no longer moving: for each pair with both portals, for `from`/`to` in both orders, the hero's
crossing test on the segment `p → b` with `b.y` for the height. On the first hit: with `d = to.yaw − from.yaw`,
`c = cos d`, `s = sin d`, a vector `(x, z)` about `from` becomes `(x·c + z·s, −x·s + z·c)` about `to` (the map of
`portalCamera`); the place is mapped so, the height keeps its offset from the portal's base, the velocity and spin are
turned the same way, the turn is multiplied by a rotation of `d` about the vertical. Then: its solid is made anew
(`movedRock`), its rewind record is forgotten (a new one begins at once, it is moving), a float of it is told the
height changed, and the rock is this game's own (`RockBodies.own`), so it is sent. At most one passage a rock a frame.

**Other players.** The owner's next message puts the puppet at the far side, as any correction does.

## Not measured while designing

No throwaway prototype this time: the two engine facts this rests on are already used and tested (a rock whose
fields the game rewrites is teleported and given its new velocity by `RockBodies.step`: the conjured crate and the
stuck-pair tests do exactly that), and the map is the hero's. The plan measures in tests (speed kept, direction
turned) and in the real game with two players.

## Known in advance

- **The far portal beyond the physics window.** The land the engine knows is a 63.5 m square about the hero. A
  portal further off than about 30 m has no land under it in the engine, and the existing rule for a moving object
  there applies: it stops where it is, at rest in the air, and drops when the hero comes near (through the portal
  or on foot). So a stone thrown through a distant portal arrives, hangs, and falls once the hero follows; its speed
  is lost. Within the window it flies on. (Changed since: it now keeps its velocity while it waits and moves on
  when the window comes, `docs/PHYSICS.md`, "Objects through portals".)
- One frame passes between the passage and the engine body being at the far side: for that step the body flies on
  behind the near portal (it can touch what is there).
- An object passes when its middle does: a 1.3 m crate's edges overhang a 1.8 m ring and pass with it.
- Two portals placed so that an object leaving one enters the other's front keep passing it (once a frame at most)
  until the pair fades after 15 s.

## Left to the builder

Names of private helpers, the layout of the tests, the wording of the docs.
