# Gravity and wind on loose objects: a gust and a float — design

Date: 2026-11-14. Branch: `physics/jolt`. Follows `docs/PHYSICS.md` and the rewind slice. Third in the agreed order
(contraptions, rewind, **gravity and wind**, solids that appear, objects through portals).

The owner said to go ahead without design questions. Every choice below is therefore **my call**, not something the
owner agreed to. Each can be changed before the plan is run.

## What it is for

The physics layer has two hooks nothing uses: a force on a body (`addForce`) and a body's own gravity
(`setGravityFactor`). This slice gives each one thing a player can do with the crates and barrels that exist, and so
proves the hooks in the real game with two players: a gust of wind that blows objects away, and a float that makes one
object weightless for a while.

## Goals

1. **Gust** (key P; first written as U, which `tests/keybinds.test.ts` uses as its free key). Crates and barrels in front of the hero are blown away along the hero's facing: a 0.8 m crate
   about 3 m, the 1.3 m crate under 1 m. Wind presses on a face, so a big object gets more force but moves less.
2. **Float** (key O). The crate or barrel the view points at loses its weight for 8 s: it rises 1 m and hangs there.
   Walking into it moves it (the 1.3 m crate too, which cannot be moved by walking on the ground); a gust sends it
   several metres. After 8 s, or on a second press, it falls.
3. The hero can stand on a floating object and is carried with it (the ride of the hero-body slice, unchanged).
4. Other players see both as they see any moving object (the same message, the same ownership rule).
5. A floated journey can be rewound (the record of the rewind slice runs as always).
6. With `?physics=off` nothing changes: both keys do nothing.

## Not in this slice

- Wind on the hero, the glider, foes, horses, grass or trees. No standing wind or weather, no updraft over a fire.
- Stones. A stone at rest has no engine body; only crates and barrels are blown or floated.
- Gravity for the whole world, or zones of other gravity. One object at a time floats.
- A picture of the wind, a glow on a floating object, a HUD prompt, a cost in stamina. The cue is a sound.
- Lifting a stuck group: only the picked object loses its weight (see Known in advance).

## Anti-goals

- An object that sails out of play: a floating object must not drift without end.
- A gust that stacks: mashing the key must not add force on force.
- A new kind of network message.
- Harm rules. A blown crate harms foes exactly as a knocked one does today, no more.

## Approaches

**A. Forces from the session's step callback (chosen).** A small `Forces` class in the physics layer holds the gust
under way and the floating object, and adds forces before each engine step, where the hero's push already does. The
float is `setGravityFactor(h, 0)` plus a spring to a height and a drag, both forces. The game's own rule for an object
that something set moving (it becomes `rolling`, is sent to other players, comes to rest) does the rest.

**B. Set velocities.** A gust that sets each object's speed is simpler to tune but ignores mass and what is in the
way, and it is not the hook this slice is meant to prove.

**C. A kinematic float** (move the body up by hand, as the rewind does). Unlimited force: it would lift a stack or
push through a crate above it. A weightless dynamic body is stopped by what it meets.

A is chosen.

## How it works

**Gust.** `session.gust(hero)` starts a gust: the hero's place and facing at that moment, lasting 0.3 s. Each engine
step, every crate and barrel with an engine body, not another player's, not carried, whose middle is within 8 m of
that place and within the cone (cosine ≥ 0.8 of the facing, level), gets a force along the facing, level:
`41000 N/m² × size² × (1 − distance / 8)`. A press within 1 s of the last starts nothing.

**Float.** `session.floatAt(eye, view)` picks as the rewind does (within 30 m, cosine ≥ 0.95 of the view line, the
smallest angle wins; any crate or barrel with a body, not another player's, not carried, not rewinding). If an object
is floating, the press ends that and starts nothing. A float: gravity factor 0, and each step a force on it of
`m × (12 × (y₀ + 1 − y) − 6 × v_y)` upward and `−m × 2 × v` level (`y₀` its height at the start, `m` its mass,
`1000 × size³` for a crate). It ends after 8 s, when the object is carried, loses its body or becomes another
player's: gravity factor 1 again. An object that gets a new engine body while floating is made weightless again.

**Other players.** Nothing new. The forces wake the body; a body that is awake is a moving rock to the game and is
sent. A floating body never sleeps (the spring is applied every step), so its owner sends it all the while, and the
other player's copy follows as a puppet with no forces of its own.

**The keys** (`engine/keybinds.ts`, `engine/engineCore.ts`, `combat/world.ts`). Two actions, `gust` on U and `float`
on O, wired as `rewind` is. Gust plays `swing`; float plays `thud` if it started or ended one, `empty` if not. These
lines are left uncommitted beside the owner's work, as before, with one line each in `tests/keybinds.test.ts`.

## Measured while designing (throwaway script, not kept)

Boxes on flat static ground, gravity 22, friction 0.5, full force (no falloff).

| Gust | 0.8 m crate | 1.3 m crate |
| --- | --- | --- |
| 20000 N/m², 0.3 s | 1.41 m, top 4.2 m/s | 0.27 m |
| **28000 N/m², 0.3 s** | **3.35 m, top 7.1 m/s** | **0.91 m, top 3.1 m/s** |
| 28000 N/m², 0.4 s | 5.90 m | 1.62 m |
| 36000 N/m², 0.3 s | 6.04 m | 1.85 m |

| Float (spring 12, damping 6, 1 m up) | 0.8 m crate | 1.3 m crate |
| --- | --- | --- |
| height after 1 s; most | 0.92 m; 1.00 m (no overshoot) | 0.92 m; 1.00 m |
| a gust at 3 s, level drag 1 /s: travelled by 8 s | 13.25 m | 8.15 m |
| the same, **level drag 2 /s** | **6.83 m** | **4.20 m** |
| let go at 8 s | back on the ground (0.02 m lower), asleep | the same |

Not measured: barrels, the falloff, slopes, the hero walking into a floating crate, standing on one, two players.

## Known in advance

- A floating object stuck to others does not lift them: its spring gives at most about 12 × its mass in newtons
  a metre, less than a partner's weight. It hangs on its joints.
- The hero's weight is not felt (hero-body slice), so the hero can ride a floating crate as far as it is blown.
- A floating object hangs at `y₀ + 1`, not 1 m over the land beneath it: blown downhill it ends higher above the land.
- When a float ends over another player's copy, their copy follows the owner's fall by messages, as a thrown rock's.

## Left to the builder

Names of private helpers, the layout of the tests, the wording of the docs.
