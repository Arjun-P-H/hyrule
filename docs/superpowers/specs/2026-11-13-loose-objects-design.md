# Loose objects: crates and barrels — design

Date: 2026-11-13. Branch: `physics/jolt`. Follows `docs/PHYSICS.md` (rocks on the physics engine).

The owner asked for this slice ("loose objects the hero can carry, push and stand on") and then said to go ahead
without design questions. Every choice below is therefore **my call**, not something the owner agreed to. Each can be
changed before the plan is run.

## What it is for

The physics engine is in the game but only rocks use it. This slice gives it the first objects that are not rocks, so
the hero can lift a crate, carry it, put it on another, climb the stack, push a big crate, roll a barrel down a hill
and throw either at a foe. It is also the base for the later slices (contraptions, rewind, wind, portals), which all
need "an object that is a body of the engine and has a name both players know".

## Goals

1. Two objects: a **crate** (0.8 m, lifted in both hands; 1.3 m, pushed) and a **barrel** (0.72 m wide, 0.9 m tall,
   lifted in both hands, rolls on its side).
2. Lift, carry, put down, throw and push work exactly as they do for rocks, with the same keys and prompts.
3. Objects are solid to each other at rest: they stack, and a thrown stone knocks a stack.
4. The hero stands on them and is stopped by them (as on rocks today).
5. Both players see an object in the same place once it has come to rest (within 0.5 m, as rocks).
6. An object left somewhere is still there when the hero comes back, for as long as the game is open.
7. With the physics switch off (the default) nothing changes: no objects, no new code fetched, no frame cost.

## Not in this slice

- Walking into a crate does not move it. The hero is not a body of the engine; pushing is the push act (as boulders).
- Riding a moving object, grabbing and dragging, breaking crates open, loot inside.
- Logs and planks. A rock's reach and height are measured without its turn, which is wrong for long thin things.
- Objects anywhere but raider camps. Objects lighter than rock of the same size.
- Another player seeing a crate while it is carried (rocks are the same today: it shows again when thrown or put down).
- Turning the switch on by default. Nobody has yet played with it on.
- Saving objects' places between visits to the page.

## Anti-goals

- A second renderer, a second carry system or a second network message for objects.
- Any cost with the switch off.
- A crate that rolls like a ball (the old rock stepping treats every body as a sphere).

## Approaches

**A. Objects are rocks of new kinds (chosen).** A crate and a barrel are two more entries in `ROCK_KINDS`. They get
meshes, levels of detail, shadows, the hero's exact-shape collision, lift/throw/push, foe strikes and the multiplayer
message from the rock code as it stands. New code: two meshes, a wood branch in the rock shader, a small registry that
places them at camps, and three changes to the physics adapter. Cost: the names say "rock" for things that are not,
and 12 more (mostly empty) draw buckets.

**B. A separate props module** with its own instance buffer, shader, shadow pass, hero collision and message. Clean
names, room for textured models later. Several times the code, and a second copy of everything the rocks already do.
Right when objects need what rocks cannot give (art from model files, hollow shapes). Not yet.

**C. Engine-only debug objects** (boxes drawn with a flat colour, no placement). Fast, but nothing a player meets, and
thrown away afterwards.

A is chosen because it is the least new code that gives a player all seven goals, and nothing in it blocks moving to B
later: the registry and the adapter changes carry over unchanged.

## How it works

**Kinds and meshes** (`rocks/models.ts`, `rocks/tiers.ts`). Kinds 8 `crate` and 9 `barrel`, appended, so every
existing index holds. No tier's `kinds` list names them, so the scatter never places one. The fourth vertex attribute
byte (unused by the shader today, and 255 on every rock vertex) marks the material: 255 stone, 0 wood, 128 iron.

**Look** (`gpu/rocks.wgsl.ts`). `fsRock` takes a wood branch when the material byte is set: brown with grain, dark
iron for the barrel's hoops, no stone texture, no moss, no soil at the foot; snow, light, shadow and fog as rocks.

**A named free body** (`rocks/field.ts`). An object is a `RockBody` that never had a cell, with
`tier = PROP_TIER` (4, one past the rock tiers). Its cell key is real, so the existing message names it. It is never
evicted by the free-rock cap. `stoneClass` reads a prop's class from its size alone.

**Placement** (`physics/props.ts`, new). Every raider camp has four objects in a row 8.5 m from its fire: crate,
crate, barrel, big crate. Place, turn and kind are a pure function of the camp's cell, the index and the seed, so two
players make the same objects without talking. The registry belongs to the physics session, so it does not exist
with the switch off. It adds an object to the free list when the hero is within 96 m of it and takes it out (keeping
its place) beyond 128 m. An object the game dropped (sunk in water) stays gone.

**Bodies** (`physics/rocks.ts`, `physics/session.ts`). Rocks get an engine body only while moving. Objects get one
while lying still as well, so they stack and can be knocked. Three rules follow:
- taking a body out of the engine wakes what rested on it (measured: without this the crate above hangs in the air);
- an object the land's window does not hold is frozen where it is, never handed to the sphere stepping;
- a message about an object this game has not met yet makes it, where its owner has it.

## Measured while designing (throwaway script, not kept)

| Check | Result |
| --- | --- |
| Three 0.8 m crates as hulls, stacked | rest at 0.40 / 1.20 / 2.00 m, no drift, all asleep within 5 s |
| A stone thrown at the stack at 17 m/s | wakes all three; they settle and sleep again |
| A push (`5.2 / √size` m/s) | 0.8 m crate slides 1.46 m; 1.3 m crate slides 0.90 m; neither tips |
| Barrel on its side on a 10° slope, hull of 6 / 10 / 16 sides | 0.05 m / 5.4 m / 5.7 m in 4 s (6 sides do not roll) |
| Barrel upright on the same slope | creeps 0.09 m, then sleeps |
| Engine step with 0 / 50 / 200 crates at rest | p50 0.000 / 0.011 / 0.043 ms |
| Bottom crate of two removed | top one stays at 1.20 m asleep; with `wakeBox` first it falls to the ground |

Not measured: the 12 extra draw buckets' frame cost, the look of the wood, two players at one camp. The plan measures
the first and third and leaves the second to the owner's eye.

## Left to the builder

The exact wood colours and grain, the crate's frame and the barrel's hoop geometry within the sizes given, and the
names of private helpers.
