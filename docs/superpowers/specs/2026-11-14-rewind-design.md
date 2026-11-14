# Rewinding an object — design

Date: 2026-11-14. Branch: `physics/jolt`. Follows `docs/PHYSICS.md` and the loose-objects, hero-body and joints slices.

The owner said to go ahead without design questions. Every choice below is therefore **my call**, not something the
owner agreed to. Each can be changed before the plan is run.

## What it is for

A crate that was pushed, thrown or knocked goes back the way it came, and the hero can stand on it while it does. It
is the first ability that uses the objects as more than weights: a crate thrown down from a ledge carries the hero
back up; one that slid away comes back; a stuck group returns as one.

## Goals

1. A key (Y by default) rewinds the crate or barrel the view points at: it retraces its last movement backwards at
   the speed it happened, up to 8 s of movement, then is an ordinary object again where it stopped.
2. Time at rest is not part of the record: the rewind starts moving at once.
3. The hero standing on a rewinding object is carried with it. Objects in its way are pushed aside.
4. Pressing the key again, or lifting the object, ends the rewind where it is.
5. Other players see the rewinding object move (as they see any moving object). No new message.
6. With `?physics=off` the key does nothing.

## Not in this slice

- Rewinding stones, boulders, foes, arrows or the hero.
- A glow, a trail of the path, a sound of its own, a HUD prompt, a cooldown or a cost. The cue is the existing
  `thud` sound when a rewind starts and `empty` when there is nothing to rewind.
- Rewinding an object another player is moving, or one in the hands.
- A rewinding object harming foes (it harms no one).
- Keeping the record when the object leaves play (beyond 128 m) or is carried: the record starts again.

## Anti-goals

- Cost while nothing moves: an object at rest records nothing.
- A rewound object that ends inside the land or flies off when let go.

## Approaches

**A. Play the recorded poses back with the body made kinematic (chosen).** The physics layer already has
`RewindTrack`, `setKinematic` and `moveKinematic` for this. Each engine step the object is moved to the next older
pose. A kinematic body pushes what is in its way, has a velocity the hero's ride code can read, and drags an object
stuck to it. Measured: back to within 0.000 m of where it started.

**B. Reverse the velocities and let the engine simulate backwards.** Physics is not reversible (friction, impacts);
the object would not retrace its path.

**C. Move the game's rock directly, without the engine.** The object would pass through others and through the hero's
push and ride code, which read the engine body.

A is chosen.

**The key.** A new action `rewind` (Y) rather than a combination of existing keys: it is a named ability, and the
settings screen then lists and rebinds it like any other. The cost is one line each in `engine/keybinds.ts` and
`engine/engineCore.ts` and a few in `combat/world.ts`, all files with the owner's uncommitted work, so those lines stay
uncommitted. The alternative (guard held + action) needs lines only in `combat/world.ts` but is hidden from the
settings and collides with the shield.

## How it works

**Recording** (`physics/rewind.ts`, new; driven from `PhysicsSession.frame`). Before each engine step, every crate or
barrel that has an engine body, is awake, is not another player's and is not being rewound has its pose pushed onto
its own `RewindTrack` (8 s), unless it is within 1 mm and the same turn as the last pose pushed. A record is dropped
when its object loses its engine body, is carried, or becomes another player's.

**Choosing.** `session.rewindAt(eye, dir)`: among the objects whose record's first pose lies at least 0.3 m from where
the object is now, the one nearest the view's line within 30 m and 18° of it. If something is rewinding already, the
call ends that instead.

**Playing back.** The object's body is made kinematic and the game's rock is set `rolling` (so the rock code reads its
pose and sends it to other players as it does for any moving rock) with `struck` full (it harms no one). Before each
engine step the newest pose is popped and the body moved to it. When the record is empty, or the rewind is ended, the
body is made dynamic again with zero velocity in that same step (measured: without this it travels one more step).

**The hero.** Nothing new: the ride code reads the engine body's velocity, and a kinematic body has one.

## Measured while designing (throwaway script, not kept)

Flat ground with a 3 m ledge, gravity 22.

| Check | Result |
| --- | --- |
| A crate thrown off the ledge with a spin, at rest after 1.70 s | 77 poses recorded (1.28 s of movement) |
| Rewound | 0.000 m from where it started; greatest speed read from the body 11.4 m/s |
| Let go at the end | asleep on the ledge after 0.48 s, 0.000 m from the start |
| A crate lying in its path | pushed 0.11 m aside |
| A crate slid 1.56 m and rewound, a point carried by the body's velocity | 0.004 m off its spot on the crate |
| A stuck pair thrown up, one of them rewound | the other strays at most 0.001 m from its place beside it |
| Stopping the playback without zeroing the velocity | the body goes on one step (0.1 m at 6 m/s) |

Not measured: anything in the real game, the feel of the key, two players.

## Left to the builder

Names of private helpers, the layout of the tests, the wording of the docs.
