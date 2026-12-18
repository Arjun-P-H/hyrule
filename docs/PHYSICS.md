# Physics

A rigid-body engine for the loose things of the world. It is always on: since 2026-11-30 nothing turns it off (from
2026-11-14 to then, `?physics=off` in the URL did). Rocks that are thrown, pushed or rolling are bodies of [Jolt](https://github.com/jrouwe/JoltPhysics.js)
(`jolt-physics` 1.1.1, MIT: [`THIRD_PARTY_LICENSES.md`](../THIRD_PARTY_LICENSES.md)). Its code is fetched once the
hero's world runs; an engine that fails to start is asked for again 10 s later. A failed download of its code is not
fetched again: the bundler (Turbopack) keeps a failed chunk as failed, so it comes with the next page load. Until the
engine is there, and past its window round the hero, the rocks are the game's own (`rocks/field.ts stepRock`).

The hero, the foes, the horses, the colossi and the arrows are not in the engine: they move by their own exact
code, as before. Why Jolt, why only loose bodies, and every number below: [`physics-evaluation.md`](physics-evaluation.md).

## What changes for rocks

| | Without the engine (`rocks/field.ts stepRock`: until it has loaded) | With the engine (always, once loaded) |
| :--- | :--- | :--- |
| Shape | a sphere of its rolling radius | the convex hull of its coarsest mesh, scaled as drawn: it tumbles and lies as a solid |
| Other rocks | pushed apart as circles | rest on and against each other |
| Trees, boulders on their cells | a bounce off a circle | stopped by an upright cylinder, a hull |
| How far a throw goes | 1 | about 0.85 × (20 throws measured), at rest about as soon |
| More than about 20 m from the hero | | the old rocks: the engine's land does not reach there |

Splashes, thuds and what a rock does to a foe are combat's, unchanged: it reads the rock as before.

## How it is built

```
engineCore.ts  ──(once the hero's world runs; again 10 s after a failed start)──►  import('@/lib/physics/session') ──► startPhysics()
combat/world.ts stepStones(dt):  rockPhysics.frame(dt, hero)  once, then  rockPhysics.stepRock(b, dt)  per moving rock
```

- `src/lib/physics/world.ts`, `PhysicsWorld`: the only file that touches Jolt. Bodies are numbered handles;
  positions outside are ordinary world numbers, inside they are relative to an origin kept within 2 km of the hero
  (`rebase`), because the engine is single precision. A joint to the world (a gate's hinge, a wheel's axle, a zipline's
  cable) holds to a static post of its own 1 km under its body, which a rebase moves with every body. Until 2026-12-02
  it held to the engine's own fixed body, which a rebase does not move: once woken, what it held was pulled back to
  where the origin had been (141 m in the test, `tests/physics.test.ts`; in the game by the 2 km the origin moves at a
  time, inferred). A fixed 60 Hz step from an accumulator (`advance`), at most three a frame. Combat passes its own
  `dt`, so pause and slow motion hold the bodies too.
- The land is one height field of 128 × 128 samples 0.5 m apart that follows the hero (`setWindow`), replaced in
  place when the hero is 6 m from its middle. Its heights are sampled by a worker (`windowWorker.ts`; 16,384 calls of
  `elevation()` are 150-210 ms).
- `src/lib/physics/rocks.ts`: `RockBodies.step()` stands in for `stepRock()` and gives the same answers (`'water'`,
  `'ground'`, `'rest'`); `Obstacles` keeps the trunks and lying boulders round moving rocks as static bodies, and
  lets them go 2 s after.
- `src/lib/physics/session.ts`, `PhysicsSession`: what `CombatWorld.rockPhysics` is. `null` there is the game
  without the engine.

## Rocks' hulls

A rock's body is the engine's scaled shape (Jolt's `ScaledShape`) over its kind's one hull
(`PhysicsWorld.addScaledHull`, `rocks.ts rockShape`): the hull of the kind's coarsest mesh at unit scale is built
the first time a body of that kind and density is made and kept till the world is disposed, and each body scales it
by ax·size, ay·size, az·size. Until 2026-12-18 each body built a hull of its own from the scaled points. Thrown rocks,
crates, barrels, sacks, the cart's deck and board, rocking stones and the boulders on their cells are made so; wheels,
logs, water wheels and millstones are still the engine's cylinders, and a conjured crate's sweep (`castHull`, once a
key press) still builds a hull of its own.

It is the same body. These hulls have no convex radius (made without one: 0), so nothing rounds differently at
another scale, and the engine scales mass and turning exactly. Only the hull builder's tolerance (a point 1 mm inside
the hull may be dropped) now scales with the rock.

Measured, the tests (`tests/physicsRocks.test.ts`; every kind at axes 0.83 × 1.12 × 1.05, four sizes):

- 0.37 m and up: its own hull's body. Mass within 0.12 %, turning within 0.19 %, centre of mass and bounds within
  7e-7 of its size; at 4.6 and 8.5 m all within 1e-6.
- A 7 cm pebble: its own hull dropped points to the 1 mm tolerance and was up to 1.4 % light, 2.3 % off in turning;
  the scaled one has the drawn hull's volume to 0.0000 % (a scratch check against a hull built 100 times as large).
- The cart's deck and board (crates scaled 1.25 × 0.25 × 2 and 1.25 × 1.125 × 0.1): the same mass, turning, centre
  and bounds to the last digit.
- A body made in 3 µs against 59–60 µs (static, the test, bun); 17–23 µs against 87–91 µs with 400 dynamic rocks of 8
  kinds (a scratch bench, both orders, 3 rounds), which then step the same (91–92 µs a step median, against 88–89).
- All 19 kinds' hulls kept: 28 KB. A world disposed gives them back (the test: 40 worlds, under 256 KB grown; without
  the release, 527 KB).
- In the game (Chrome, the dev server; the hero sent 700 m off and back to the spawn camp twice, whose 19 bodies are
  made in one frame; 3 runs each way, in both orders). The page's clock steps by 100 µs, so these are sums of 19 calls:
  - The second time back: no hull built, 0.0–0.1 ms making them, against 19 hulls and 0.9–1.0 ms. The frame they are
    made in took 4.7–5.0 ms against 6.3–11.5 ms; what the rest of that gap is was not found.
  - The first time back: 2 hulls built against 19, 1.8–2.4 ms against 2.3–4.3 ms. A page's first hulls took 0.8–1 ms
    each either way (inferred: Chrome compiling the hull builder the first time it runs). That frame took 25–46 ms
    either way, most of it not the rocks'.
  - 240 static bodies at a time, after a warm-up: 2.1–8.8 µs a body against 57–73 µs.

Rulings (2026-12-18):

- One hull per kind and density, not one per band of sizes — cost: none while these hulls have no convex radius. Give
  them one and it would scale with each rock, unlike a hull of its own: bands of size might then be needed.
- The kept hulls are the world's, found by the unit array itself and the density — cost: a caller passing a new array
  each time builds and keeps a hull each time, till the world is disposed. `rockShape` passes the kind's one array.
- `tests/physicsCart.test.ts`: a rider's body shown coming onto the seat may move the cart 1 cm, not 5 mm. It moved
  2.7–7.0 mm with the deck's size nudged by 1e-7 to 1e-5, the old way and the new alike (2.7 mm the old way's draw,
  7.0 mm the new one's): the solver's rounding — cost: a cart shoved up to 1 cm passes; 1 cm on a 1.6 m cart is not
  seen.
- The conjured crate's sweep keeps building its own hull — cost: one hull a key press (about 60 µs, the test's figure);
  a scaled cast would be a second path for that.
- `addHull` stays, for bodies of points of their own (the tests' walkers, foot stones and these comparisons) — cost:
  none in the game, where nothing calls it now.

## Jolt's own ways, weighed

Where the game does a thing its own way and the engine (Jolt) has a way of its own, each was tried against the other
on 2026-12-18 and the better kept, for the game's look and its speed. Only the rocks' hulls changed ("Rocks' hulls").

- Welds ("Sticking objects together"): Jolt's fixed joint took 2.07–2.11 ms a step against the six-axis weld's
  2.33–2.34 (100 welded pairs struck every second, a scratch bench: about 2.5 µs a weld) and held as well (1.3 against
  1.2 mm). But this build of the engine has no FixedConstraint to ask, so a fixed joint's force cannot be read, and a
  weld snaps by its force (`joints.ts`).
- The limp body ("The limp body"): Jolt's ragdoll stabilizing (`RagdollSettings.Stabilize`) and its joints' priorities
  (root last, by `CalculateConstraintPriorities`), each put on the limp body in a copy of `tests/physicsLimp.test.ts`.
  The priorities changed nothing (bones within 2.7 cm, the same rests, 5 of 5 passing). Stabilizing evened its parts to
  5.9–11.5 kg each (a foot 5.9 kg): limp, its bones stretched 4.2 cm against 2.7; thrown at a crate it shoved it 84 cm
  against 10.5; with tone the bones held to 1.1 cm against 2.6, but it no longer went over whole (3 of 5 failed). It
  already keeps joined parts from colliding as Jolt's ragdoll would (`partTable`).
- Cloth (banners, tents, capes, balls): Jolt's dihedral bend took 357–384 µs a step against the distance bend's 229–241
  for 16 banners (a scratch bench, both orders). The spawn camp's banner in the game in a breeze, 4 shots each way 1.5 s
  apart: alike by eye (hanging, its foot's curl, blown back).
- Not tried, the game's way kept: the hero's walker is Jolt's CharacterVirtual (not the rigid Character); its contacts
  are read in 2 places (`GetActiveContacts`), where callbacks would call into the page for each; bodies' sleep is asked
  of a few bodies a step, not watched by a listener; one engine character a game (other players' bodies are actors,
  which the walker meets since: "Players shove each other"); floating is already the engine's
  (`ApplyBuoyancyImpulse`). Vehicles: not used, by the user's word. The soft bodies' contact listener is used since
  2026-12-18: "What soft bodies touch".

Rulings (2026-12-18):

- Welds stay six-axis — cost: about 2.5 µs a step for each awake weld. Upgrade if the engine's build gains a
  FixedConstraint with its force.
- The limp body takes neither — cost: its bones stretch up to 2.7 cm limp and 2.6 cm with tone, as before.
- Cloth keeps the distance bend — cost: a fold of a crumpled cloth may flip to its mirror (the distance bend cannot
  tell them apart); the game's cloths hang flat or are held taut, and none was seen to.
- The sky islands' buildings get no engine shape (Jolt's mesh shape, weighed 2026-12-18): nothing the engine moves is
  ever up there. The clouds have no camps (`spawnCamp`, `campsNear`), no rocks (`bodyIn`, `rocks/field.ts`), no
  conjured crate or cart (`session.ts`); horses and colossi are the land's; the hero goes limp only when they or a
  heavy rock or crate throw them; and the engine has no ground under an island at all (its window is the land's), so
  what it moves is kept off them (an island's tree is not felled, an island's ruin is not in a drop). No ruin stood on
  an island within 6 km of the spawn in either world. Cost: none now; upgrade with the islands' ground and buildings
  if the engine's objects ever go up there (the procedural villain, flying beasts).

## Threads

Jolt can share its step among worker threads: its threads build (`jolt-physics/wasm-compat-multithread`, as many as
`JoltSettings.mMaxWorkerThreads`). Weighed on 2026-12-18 against the single-thread build the game loads, by
`bench/physicsThreads.ts`: headless Chrome on 8 cores, the page cross-origin isolated by the bench's own server, the
game's `PhysicsWorld` on three scenes, each build in both orders; µs an engine step, the median of 30 batches of 10.

| scene | single-thread build | threads build, no workers | threads build, listeners off |
|---|---|---|---|
| camp: 30 crates at rest, 2 slimes and a ball hopping | 176–190 | 199–205 | 122–128 (2 workers) |
| pile: 150 crates falling into a heap, 4 slimes hopping | 296–307 | 338–339 | 172 (3 workers) |
| jelly: 12 slimes and 4 balls hopping | 872–874 | 988–989 | 323–324 (4 workers) |

That is in the page, where the game steps; in a worker of the page alike (camp's best 107–131). Each scene's best is
shown: more workers were slower (camp 140–141 with 4, the pile 189–191 with 4). A second run agreed within 10 %
(camp's, the noisiest) and 3 % (the others). The listeners off the single-thread build changed nothing measurable.

So threads would take 31–33 % off the step at a camp, 42–44 % off a falling heap, 63 % off a crowd of jelly. But the
game's world cannot step on them:

- The engine calls the game's JS inside its step: the contact listener (impacts, their sounds and blows, what breaks),
  the soft bodies' contact listener ("What soft bodies touch"), a cart's tyre grip (`VehicleConstraintCallbacksJS`), a
  zipline's cable and a mine cart's track (`PathConstraintPathJS`). A worker thread has none of the page's JS: the
  first step with one worker thread failed every time, in the page and in a worker ("Cannot read properties of
  undefined (reading 'hasOwnProperty')", in Jolt.js's glue for a listener written in JS), the step thrown out
  (`unwind`) and the engine broken after. With the two listeners off, the scenes above stepped on threads every time.
- The threads build loads only in a cross-origin isolated page (its memory is a SharedArrayBuffer): COOP and COEP
  headers on the game's server, and COEP shuts out what the page loads from elsewhere without leave (not checked
  which).
- With no worker threads, the threads build is 8–14 % slower than the single-thread build.

Then weighed in the game itself (2026-12-18, the gate of docs/superpowers/plans/2026-12-18-engine-threads.md), before
building the engine anew: scratch production builds of the game, the stock threads build swapped in by URL, the
listeners, the paths and the tyre grip off in both builds so that both run the same physics; headless Chrome,
WebGPU, uncapped, the hero in play 20 s a run; each build three times in both orders. The engine's time in
`advance()`, ms a step, the median of the runs' medians, one order's and then the other's. The slime field is at
(1300.5, −5475.8), where the window holds 5 slimes, the most it holds anywhere within 2 km of spawn.

| scene | single-thread build | threads build, 2 workers | 3 workers |
|---|---|---|---|
| slime field: 5 slimes hopping by the hero | 0.605, 0.600 | 0.380, 0.370 | 0.360, 0.385 |
| camp: walking among foes, 55 bodies (50 awake) and a ball | 0.230, 0.260 | 0.270, 0.290 | 0.300, 0.310 |

The mean step at the camp was level (0.282 and 0.369 single, 0.276 and 0.355 with 2 workers). So threads take about
0.22 ms off a step where five slimes gather, and make the usual step at a camp 0.03–0.04 ms slower. Why was not
profiled; likely the camp's step is many small jobs over 50 awake rigid bodies, and handing them out costs what it
saves (the bench's camp, which threads sped up, had 2 slimes and a ball hopping and its 30 crates at rest).

Ruling (2026-12-18, the game's own loop): the game keeps the single-thread build, and the engine is not built anew —
the plan's gate wanted at least 0.15 ms off at the slime field and at most 0.02 ms on at the camp, in both orders, and
the camp failed it. Cost: about 0.22 ms a step (1.3 % of a 60 Hz frame) where five slimes gather. Upgrade: if a scene
the game makes often steps soft bodies for 0.5 ms or more, rerun the plan's gate (its Task 1) first; going on needs
the engine built anew with the contact listeners, the paths and the tyre grip in C++, and the COOP and COEP headers.

## Other players

The engine does not compute the same thing on two machines, so each moving rock has one owner: the player whose game
set it moving. The owner sends its place, turn and speed ten times a second on the combat channel (`ROCK_MSG.state`,
18 numbers, the rock named by its cell), and once more when it stops or sinks. The others move their rock of that
cell to it; between messages it is simulated like any rock. A rock not heard of for a second is the local game's
again. A rock another player owns harms no foe here. A player whose engine has not loaded yet ignores the messages
(both need it to see the same rocks). `bench/physicsSync.ts` throws three stones with two clients and compares where
they lie. What a player does to the world beyond moving a rock (a cut or a tear, a felled tree, a lever pulled, a
wagon hauled) is told too, and kept for a player who joins later: "Others see it".

## Crates and barrels

Rocks of two more kinds (8 a crate, 9 a barrel) in a tier of their own (`PROP_TIER`, 4), so they are lifted, thrown,
pushed, struck by foes and sent to other players by the rock code as it stands. Up to four stand every raider camp's fire (a spot over water or steeper than 0.5 has none),
8.5 m out in a row: crate (0.8 m), crate (0.8 m), barrel (0.72 m wide, 0.9 m tall), big crate (1.3 m). The small
crates are lifted in both hands, the big one is pushed. `physics/props.ts` (`Props`, `PROPS`) makes them from the seed
alone, so two games make the same ones. They come into play within 96 m of the hero and go out beyond 128 m, where
they are left as they lie. One that sinks here stays out until its owner's message names it; one another player says sank is gone for good. Until the engine has loaded none exist.

Three rules of bodies at rest (rocks have a body only while moving; these keep theirs lying still, so they stack and
a stone or a shove wakes them):

- taking a body out of the engine wakes what rested on it (without this the crate above hangs in the air);
- one the land's window does not hold is frozen where it is, never handed to the rolling-ball step;
- a message about one this game has not met makes it, where its owner has it.

A body woken by a neighbour (not by this game's own throw, shove or put-down) is not claimed or sent until it has
moved 0.25 m (`RockBodies.passive`), so a stack settling is not sent as if this game had thrown it.

On the wire an object is named like a rock: `(tier, ix, iz)` with tier 4, `ix` its camp's cell and `iz` = camp cell z
× 8 + its number (0-3 a camp of the land, 4-7 the spawn camp's). The same `ROCK_MSG.state` carries it.

Measured with this task (headless Chrome, development server; `bun bench/physicsSync.ts --prop`, three throws of the
camp's liftable objects): the other player's object lay 0.001, 0.000 and 0.000 m from the thrower's (limit 0.5 m);
without `--prop`, three stones 0.000 m each. Frame CPU time, `bun bench/physics.ts --cost` in a production build
(hero 40-75 m from the spawn camp, so its four objects are bodies), p50 off / on / on / off: 1.200 / 1.200 / 1.300 /
1.200 ms, on minus off +0.050 ms (the bench's own limit is 0.3 ms; the switch and `--cost` were taken out on 2026-11-30). The GPU was 87-97 % busy from something else
during that run, and the bench's numbers are coarse. The GPU cost of the shader's extra value for stones was not
measured (the cost bench measures CPU time only); the prop buckets are not drawn on frames without props.

A crate sits in the field's free list, which the rocks module clears when anything asks it about another seed. A
hero made with seed 0 does (`createHeroState`, called by `NetSession.drain` when another player appears): the objects
in play were gone from the list while `Props` thought them in play. `Props.near` now puts an object that is
missing back in whatever state it has, unless its place is under water (it sank here; only its owner's message brings it back). The cause is not fixed: it is in net and hero code.

Not done (the spec's "Not in this slice"):

- Walking into a crate does not move it: the hero is not a body of the engine, pushing is the push act.
- Riding a moving object, grabbing and dragging, breaking crates open, loot inside.
- Logs and planks: a rock's reach and height are measured without its turn, which is wrong for long thin things.
- Objects anywhere but raider camps. Objects lighter than rock of the same size.
- Another player seeing a crate while it is carried (rocks are the same: it shows again when thrown or put down).
- Saving objects' places between visits to the page.

## The hero and loose objects

Since 2026-11-14 the hero pushes crates and barrels by walking into them and is carried by one that moves under it;
since 2026-11-18 it has a body in the engine that stops what is thrown at it. Design: `docs/superpowers/specs/2026-11-14-hero-body-design.md`.

- **What the hero met.** `collideRocks(s, …)` keeps a record per body `s` (`rockMeet(s)` in `rocks/field.ts`): the rock
  it moved `s` out of and how fast `s` was moving into it, and the rock whose top `s` stands on. A crate or barrel is
  met by its shape even while it moves (a stone on the move is still a ball).
- **Push.** `PhysicsSession.frame(dt, x, y, z, hero)` reads the record once and clears it. While the hero walks into a
  rock that has an engine body and is not another player's, each engine step adds a level force on it along the way
  the hero faces: `9000 N × clamp((1.6 − v) / 0.4, 0, 1)`, `v` the rock's speed that way. The push holds for 0.1 s
  after the last touch, because the collision moves the hero out of the crate and it touches it only every other
  frame. Only a crate or barrel is pushed, and only one the hero faces (within 60°): a boulder brushed in a sprint, a
  rolling stone and a crate backed into are not. While `session.pushing` is true `combat/world.ts` walks the hero (`HERO.walkSpeed`, 1.6 m/s), so it stays
  behind the crate instead of sliding off its face.
- **Climb or push.** `grabWall` in `hero/locomotion.ts` no longer grabs a crate or barrel under 1 m from the ground;
  walking into one pushes it (only while a physics session is attached: `heroPushes.on`, set by `combat/world.ts`; until
  the engine has loaded it is climbed as before). A jump at it still grabs, and the 1.3 m crate is climbed as before.
- **Ride.** After the engine has stepped, a hero whose feet are within 0.2 m of the top of a moving rock is moved by
  `(v + ω × r) · dt` (level part).
- **Foes push too** (since 2026-11-18). `frame(…, hero, foes)` takes the bodies of the foes on their feet
  (`combat/world.ts` passes them; a foe dead or knocked flat is left out) and judges each foe's record as it does the
  hero's, with a push of its own per foe: the same force, the same 0.1 s hold, the same facing rule. A foe's push ends
  when it is no longer passed in. Foes are not slowed to a walk behind the crate.
- **Foes ride** (since 2026-12-04). A foe passed in whose feet are within 0.2 m of the top of the rock it stands on
  (its record from `collideRocks`, as `updateHero` walks it) goes with that rock after the engine's step, as the hero
  does (`PhysicsSession.carry`: `(v + ω × r) · dt`, level). Another player's standing body is placed by its own game and
  never walked here, so it has no record and is not carried (their own game carries them).
  - Measured (`tests/physicsSession.test.ts`, the spawn camp's 1.3 m crate): a stand-in foe on it, the crate shoved at
    3 m/s, ended 0.000 m from where it stood on it (before: 0.16 m behind); one 1 m over it and another player's body
    on it were not moved. In the combat world a foe set on it, idle, with the hero 30 m off: the crate driven at 1 m/s
    for 2 s went 1.05 m and the foe 0.000 m off its place on it (before: 1.09 m behind, the crate gone from under it),
    its feet within 0.007 m of where they were on the leaning top; shoved at 3 m/s, 0.000 m off and not harmed, still
    idle (before: the crate went from under it and then bowled it over, knocked down within 10 frames).
  - Measured, the real game (solo, headless Chrome, the dev server; the camps kept asleep, a foe put on the spawn camp's
    1.3 m crate 51 m from the hero's start, the hero 25 m off): the crate driven at 1 m/s 2 s went 1.05 m and the foe
    1.05 m, 0.000 m off its place on it all the while, idle and not roused; 2 s later still 0.000 m off. No page errors.
  - Cost: 147 µs a frame with a foe riding the moving crate against 131 µs with it on the land beside it (frame
    medians, the median of 6 runs alternating). The carry is one body read a riding foe; how much of the 16 µs is the
    engine's contact between the foe's capsule and the crate under it was not measured apart.
  - Limits: as the hero's ride, level only (up and down is the walk's floor) and the foe's facing does not turn with a
    spinning rock. A foe's weight does not press on what it stands on (the hero's does: one body, `weighed`). Foes do
    not choose to step onto moving things: their minds walk them as before.
- **The hero's body** (since 2026-11-18). `frame(…, hero)` keeps a kinematic capsule (`addActor`, 0.55 m half its
  straight part, radius 0.35 m, its middle 0.9 m over the feet) where the hero stands and moves it there each engine
  step (`moveKinematic`; more than 1 m in a frame, a portal or a respawn, it is put there). It is removed while the hero
  is thrown limp (the limp body's parts are the body then) and when no hero is passed. `PhysicsWorld.admit` is asked
  at each first touch of an actor and a moving body: the session lets through anything slower than 2.5 m/s (a crate
  walked into or pushed, at most about 1.5 m/s, is still pushed by force: the big crate and a stack must not move by
  walking), the rock the hero stands on, another player's object and a limp body. Walking foes, other players and
  horses have capsules too ("Impacts").

Measured, tests (flat ground, a throwaway script, 9000 N for 2 s): 0.8 m crate 2.57 m at a steady 1.35 m/s, coasts
0.07 m; barrel upright 2.80 m; barrel on its side 3.05 m, rolls on 0.93 m; 1.3 m crate 0.00 m; bottom crate of two
0.00 m; top crate of two slides off. A rider on a sliding, spinning crate stays within 0.001 m of its spot.

Measured, the real game (`bun bench/physicsSync.ts --push`, spawn camp, 3 runs, W held 2 s): the 0.8 m crate moved
1.48 / 1.46 / 1.45 m with the hero 0.8 m behind it, and the other player's copy lay 0.000 m from the pusher's. The
crate stands on a slope there (8° up the way pushed, 15° down to one side): it goes slower than on the flat and
drifts downhill as it is pushed. The hero climbed the 1.3 m crate, which did not move (0.00 m, 3 runs).

Measured, a foe (`tests/physicsSession.test.ts`, spawn camp, a foe set chasing the hero through the 0.8 m crate,
1 s): the crate moved 1.06 m (0.98 m the way the foe ran), at most 1.47 m/s; the foe did not climb it; the crate did
not reach the hero (20 quarters kept). Before the change it moved 0.00 m. The `combat/world.ts` lines that pass the
foes are in the game's wiring ("The game's wiring").

Checked later in the real game (`bun bench/physicsSync.ts --more`, two players, one run, rocks set moving in the
page): the barrel walked into for 2 s moved 0.89 m; the hero on the 1.3 m crate set sliding at 4 m/s went the 0.32 m
it went and stood 0.05 m over its top after; a 0.8 m crate let go over the other rests 0.75 m over it (on the camp's
slope), 0.28 m off its middle; the other player's copies 0.000 m off each time.

**Struck by what rolls and flies** (since 2026-11-16; design `docs/superpowers/specs/2026-11-16-hero-knockdown-design.md`).
`stepStones` in `combat/world.ts` sweeps each flying or rolling object against the hero as it does against foes
(`strikeHero`): the hero's body is the segment hips (y + 0.55) to chest (y + 1.4), met within
0.4 m + max(0.85 × the object's rolling radius, its reach). What counts is the object's speed toward the hero, at
least `STONE.flyHarm` (3 m/s) flying or `STONE.rollHarm` (1.4 m/s) rolling, so walking into a crate or pushing the
cart from its board is no hit.
- **Light:** a stone of one hand, or anything under `STONE.heroHeavy` (6 m/s) toward the hero: 1 quarter heart and a
  blow's stagger. A shield facing it blocks it (a `block` spark, no harm). The object bounces back at a quarter of its
  speed, or rolls on at three quarters.
- **Heavy:** a crate, barrel, boulder or cart part at 6 m/s or more: 2 quarters, a quarter more for each 3 m/s over 6
  (`STONE.heroPer`) up to a heart (`heroMost`, 4: 7 m/s takes 2, 11 takes 3, 15 and up 4), and the hero thrown limp along it
  (0.6 of its speed, 3 m/s up). Through a facing shield the hero is still thrown, without harm. On a horse it is
  thrown off. The object keeps half its speed.
- **What passes:** a dodge, a flurry, the moments after a blow (`invulnerable`), already thrown or dead, holding on to
  a colossus, being in a portal's void. One hit per flight (`rockHit`, cleared when the object comes to rest).
- **Whose objects:** a throw or push sets the hero bit (bit 30) in `b.struck`, so the hero's own objects never hit it.
  Another player's objects are puppets here (`struck` 0xffffffff, which harms no foe); `isPuppet` lets them hit the
  hero anyway, since each browser settles what strikes its own hero.

## The hero on the engine's character

Since 2026-12-04 the hero walks among the crates, barrels and the camps' other loose objects that have engine bodies as
the engine's own character (Jolt's `CharacterVirtual`: `PhysicsWorld.addWalker`, `walk`, `placeWalker`). The land, the
trees, the ruins, the rocks without bodies and everything else are met as before (`collideRocks`' own shapes), and the
hero's movement (`hero/locomotion.ts`) is not changed: it calls `collideRocks`, which hands those objects to the
session's walker.

**Who it walks.** `collideRocks(s, …)` leaves a loose object the session owns (`walker.on.owns`: one of the camps'
objects, `PROP_TIER`, with an engine body, slower than a blow) to the walker when `s` is the hero the session was given
last frame and the walker takes it (`takes`): not thrown limp, not clinging, not riding, and on foot, on its shield, in
the air or gliding (`WALKER.walks`, session.ts). Climbing and swimming, the hero's own movement holds it and the objects
are met as before. It walks only in a frame with such an object within reach (or another player within 1.6 m, or a
shove moving the hero: `crowded`), and runs last in `collideRocks`, after the land's and the other rocks' shapes have
moved the hero. An object whose fastest point goes at `BODY.min` (2.5 m/s) or
more is a blow: the hero's body in the engine (its actor) takes it and the combat world throws or hurts the hero, as
before; it is met the old way until it slows (`slow`, session.ts), on both sides of the walker's own filter, as the
engine's character is pushed by what moves into it and would go with it ahead of the blow (a barrel hurled at 8 m/s hurt
where it throws).

**The walker.** Made at the hero's first such walk (`walkHero`), the hero's size: 0.35 m round, 1.7 m tall, standing on
faces up to 45° (`HERO.walkSlope`). The engine keeps a character's shape its padding (2 cm) off what it meets and lifts
it by as much, so the capsule is thinner by that and shorter by twice it: as it meets things it is 0.35 m round and 1.7
m tall, its feet on what it stands on. What touches it lower than r(1 − cos 45°) (0.103 m) over its feet holds it up
(its supporting volume): on an edge, until its middle is r sin 45° (0.247 m) out past it (0.230 m on a box, whose edges
the engine rounds 5 cm; 0.240 on a hull). It meets the moving bodies and, since 2026-12-18, the actors (its queries'
layer, `LAYER.WALKER`), and of those only the session's loose objects and other players' bodies (a body filter: "Players
shove each other"): never the land, a foe, a horse or the hero's own actor. It pushes nothing and weighs on nothing (no
strength, no gravity): the hero's push (`judge`/`shove`), weight (`weigh`) and ride (`carry`) are the session's, as
before. At the end of each frame it is put where the hero then stands (`placeWalker`), so whatever else moved the hero
(the ride, a climb, a vault) it starts from there; the origin moving moves it too.

**A frame's walk** (`PhysicsWorld.walk`): from where it stands to where the hero moved, over the last frame's time
(Update, the velocity that gets it there). Sent farther (level) than the hero's own speed takes it in the longest frame
(3 steps) and 0.1 m (`walkHero`; 1 m when not told), it is put there instead, what it stood on left behind: the page
moved the hero after the frame's end (a respawn, a portal, a teleport), and swept there it would stop at whatever stands
between. Then, on the ground (not in the air or gliding):

- short of where it was going on the level, a step up of at most 0.2 m (`WALKER.up`: the vault's least height,
  VAULT_MIN, so what is lower is walked up and what is higher vaulted, as before): Jolt's `WalkStairs` at a face too
  steep to stand on, its step not taken when its test of the step ends on what is more than 0.2 m over its feet (the
  engine rounds off a box's edges 5 cm, and its round bottom raised by the step rides up an edge as much as 0.1 m
  higher, as up a slope it can walk). `WalkStairs` takes only a face too steep to stand on, and a hull gives each edge
  the normal of one or the other face that meets there, down to rounding (a contact on the edge is as near both): given
  the top's, the engine takes the edge for a slope it can walk and slides the walker up it over several frames, which
  its being put back at the hero's feet each frame undoes. So an edge it is pressed against, under its round bottom's
  middle and steep as it meets it, the engine taking it for a face to stand on, within 0.2 m of its feet: it goes up to
  the edge's height at once and on until what holds it up there reaches it (0.237 m from its middle);
- having stood on something last frame, it keeps to a floor that falls away by up to 0.5 m (`StickToFloor`: a deck going
  down, a slope, a step down).

**Its feet and where it rests.** The game puts the hero's feet on the top it is told of under its middle (a ground step
sets `y` to it), and the walker is a capsule: on a slope its round bottom rests r(1/cos − 1) over that top (2.3 cm at
20°, 5.4 at 30°), on an edge lower. So it keeps how high over the top it rested and where it found it, and feet given on
that top (within 1 mm) are put and walked where it rests, along the slope from what holds it up to its middle (the
engine's contact normal there: a face's, or from an edge; `restAt`, world.ts). Put where the feet are, it was pushed out
of the face each frame, partly down it: a hero standing still on a 20° top slid 0.43 m in a second.

**Held up by nothing**, it looks straight down from its middle through the session's loose objects (a ray, 100 m) and
gives the top it would come down on as its floor, with its slope and the rest a ball has on that face, as `collideRocks`
always gave a body in the air the highest top under it: the hero's movement lands on it, and decides from it when it is
in the air. A face too steep to stand on is no floor.

**What it found** goes back to `collideRocks` (`WalkerMet`): where the hero is now (x, z); what it stands on, that
face's height under its middle and its slope (`rockFloorSlope`, which the hero's movement reads), the face as the body
has it there, not as the engine gives it (on an edge the engine gives the slope from the edge to the walker's middle,
which is no face): held up by an edge whose face there is steep, its top 6 cm in from the edge (a ray down); the faces
it walked into or stands against that do not hold it up (walls: met as the old way met them, `hitWall`, so the push and
its record are as before, and the hero's speed into them is taken off); and anything over its head (a ceiling: the
hero's rise stops there). The hero's height is the higher of the land's and the floor's, as before.

**What changes**, measured (a throwaway script: the session's own crates as boards and a slab on level land by the spawn
camp, the hero stood in as `tests/physicsHeroWalk.test.ts` does, the walker on and off; and the game, below):

- under a slab laid across two pillars a jump or a glide stops with the head at its underside (0.000 m off it, 0.002 m
  from where it rose); before, the head went 0.291 m into it and the hero was shoved 0.722 m out from under it;
- against a face the hero stands its radius off: 0.352 and 0.354 m from a 0.3 and a 0.4 m board's (before 0.337 and
  0.335), and in the game 0.743 to 0.755 m middle to middle from the 0.8 m crate (before 0.757 to 0.769);
- dropped onto the game's 0.8 m crate, which leans on the camp's slope of 0.31, its feet come to the top's height under
  its middle, 0.416 to 0.417 m over the crate's middle (before 0.443 to 0.449);
- as before: a 0.15 m board stepped onto at a run (its feet 0.002 m under its top; before 0.000), the 0.3 and 0.4 m
  boards pushed as far (0.339 and 0.314 m both ways: the push is the session's), the rocking stones stood on and tipped
  as much (the game, below).

Measured, the tests (`tests/physicsWalker.test.ts`, a world with nothing else; `tests/physicsHeroWalk.test.ts`, the
session by the spawn camp, a stand-in hero calling `collideRocks` as its movement does):

- walked into a crate at 4 m/s it stops with its middle 0.3500 m off the face, the crate not moved; at a 0.4 m board
  0.3500 m, on the land; at a 0.3 m box 0.3415 m and hull 0.3450 m (an edge lower than its middle: a box's rounded, a
  hull's sliding it up 9.7 mm, put back each frame);
- up boards 0.1 to 0.2 m high (boxes, and hulls 0.8 and 1 m across) at 1.5 and 4 m/s from each side: on each in all 96
  cases, its floor's top at most 5.7 mm off the board's;
- on a 0.8 m crate walked off its edge at 0.6 m/s it stood till its middle was 0.230 m past it, its tops 0.787 to 0.800
  m;
- on 20° and 30° ramps, its feet put each frame on its floor's top under its middle as the hero's are: stood 1 s 0.00 mm
  from where it landed; walked 1 m up and down at 4 m/s it went 1.0000 m each way; its floor's top 0.0 mm off the ramp's
  under its middle;
- on a dome of many faces (a hull: a 0.5 m cap of a 2.5 m ball) it walked up toward its top 0.3000 m in 0.5 s at 0.6
  m/s, stood 1 s 0.00 mm, its floor's top at most 11.2 mm off the dome's (the face it touches, under its middle; the
  ball bends away from it);
- held up by nothing 1.9 or 30 m over a crate its floor is the crate's top and slope, beside it or over a 50° face none;
  on a deck going up and down at 1 m/s its floor is the deck every frame, 0.0 mm off; rising under a slab its head stops
  at it;
- a crate sliding into it at 3 m/s shoves it 0.748 m in 1 s and goes on at its speed (2.997 m), its middle 0.350 m
  behind the crate's face (in the game a crate that fast is the actor's blow, met the old way);
- moved 3 m in a frame, a crate between: put 3.0000 m on, no wall; told not to meet the crate it walks through it; the
  origin 5 km off it stops 0.3500 m off the face, and the origin moved it is 0.000 mm from where it was;
- the session: into a 0.15 m board at 4 m/s the hero's feet 0.0021 m under its top, the board not moved; at a 0.4 m one
  stopped on the land; jumping or gliding under a slab its head at most 0.0004 m into its underside, 0.0015 m from where
  it rose; climbing, the rocks met as before; put over a crate from against its side (0.75 m across, 1.8 m up) it stays
  where it was put (0.0000 m), its floor 0.0002 m off the crate's top.

Measured, a throwaway harness of the real movement (`updateHero` through the combat world, the walker on and off)
running into a camp crate 1.2 s: in frames of 0.5 to 3 steps the crates went 1.141 and 1.194 m with the walker, 0.995
and 1.194 m without; in frames of one step 1.128 and 1.501 m, 1.134 and 1.189 m.

Measured, the game (solo, headless Chrome, the dev server, the camps kept asleep; the spawn camp's two 0.8 m crates 48
and 49 m from the hero's start on a slope of 0.31; each run 3 s by the camp first, then the walker on for one crate and
off (its `takes` answering no) for the other, each crate each way and in each order, four runs): run into 1.2 s, crate 0
went 1.28 and 1.39 m with the walker and 1.12 and 0.82 m without, crate 1 1.13 and 1.12 m and 1.13 and 1.09 m; the hero
never stepped back in a frame; dropped from 1 m over its top it came to stand still (0.0 cm over the last 60 frames),
the crate not moved; walked off onto the land, on the ground. On the rocking stones 1301 and 1613 m from the camp,
dropped 0.8 m from the middle and stood 3.4 s, it slid 0.2 to 0.3 and 4.0 to 4.2 cm and leant them 0.0016 to 0.0025 and
0.034 to 0.035 toward it, the same with the walker or without; its feet 1.209 to 1.241 m over a stone's middle (1.316 to
1.366 without: the old shape is higher than the engine's hull). No page errors. Without the 3 s by the camp, the first
run pushed its crate 0.12 to 0.99 m whether the walker was on or off (the camp's objects still coming into the engine
after the 48 m move: inferred, not looked into).

Cost, measured (`bun bench/physicsWalker.ts`: `collideRocks` a frame, the median frame of 90, the median of 9 runs
alternating, twice): the hero running into a 0.8 m crate 57.2 and 47.3 µs with the walker, 20.0 and 24.9 µs without;
standing on it 6.6 and 6.7 µs, 1.1 and 1.0 µs; passing 0.3 m off it 0.8 and 0.7 µs, 0.7 and 0.6 µs.

Rulings (each with what it costs if wrong):

- only the session's loose objects, not the land: the hero walks the land, trees, ruins and bodiless rocks with its own
  code, as before, which has its own steps, slopes and ledges; given the land too, the hero's movement would be
  rewritten round the engine's character (if wrong: the land keeps the game's own rules, not Jolt's);
- it pushes nothing and weighs nothing: the session's push, weight and ride stay as they were tuned (if wrong: Jolt's
  own push and weight unused);
- held up to r sin 45° (0.247 m) out past an edge, the engine's supporting volume at its steepest slope; the old way
  held it till its middle passed the edge (if wrong: the hero stands a quarter metre out over a crate's edge before it
  falls);
- steps up 0.2 m, the vault's least height (VAULT_MIN), so what is lower is walked up and what is higher vaulted as
  before; the engine's test of a step taken only when it ends within 0.2 m over its feet (else the rounding of a box's
  edges let it ride 0.1 m higher) (if wrong: 0.2 to 0.3 m steps vaulted, not walked);
- the edge step for a hull's edge the engine takes for a slope it can walk, and the floor from the body's own face there
  (a ray at a steep edge), not the engine's ground normal (if wrong: hull boards climbed over several frames, their tops
  read 4 to 13 cm low);
- walls are whatever it touches that does not hold it up or press on its head (if wrong: a low ledge's face pushes the
  hero as a wall where the old way stepped it);
- the hero's feet stay on the top under its middle and the walker rests where the engine puts it, the offset carried
  between frames (if wrong: feet 2 to 15 cm over a slope or under an edge's height, or the hero sliding down tilted
  tops);
- held up by nothing it gives the walkable top under its middle, as `collideRocks` did (if wrong: a ray each frame the
  hero is in the air by an object);
- an object at 2.5 m/s or more is the actor's blow, met the old way (if wrong: the hero is not shoved aside by a fast
  crate's push the engine's character would give, only struck by it);
- sent farther than its own speed takes it in the longest frame and 0.1 m, it is put there, not walked (if wrong: a hero
  moved that far in a frame by something that is not its speed passes through what stands between);
- walked over the last frame's time, at the end of `collideRocks`, and put back each frame where the hero stands (if
  wrong: a frame of a different length walks it at the wrong speed for a frame).

Not built: the land, trees, ruins and bodiless rocks on the engine's character; foes and other players on it; the walker
pushing or weighing on what it meets (the session's); climbing and swimming on it; the walker in other players' games
(each walks its own hero).

## Players shove each other

Since 2026-12-18 the hero's walker meets other players' bodies, and pressing into one pushes them. Each game moves only
its own hero, so the push is told: the shover's game tells the other's a shove, and that game moves its hero.

**In the way.** Another player standing (not lying, limp or dead: the combat world passes them as `frame`'s `players`,
among its walkers) has a body here already, an actor: their capsule (`BODY`: 0.35 m round, 1.8 m tall) where their own
game shows them a moment behind. The walker's queries are on a layer of their own (`LAYER.WALKER`, no body's), which
meets moving bodies and actors, and its body filter takes another player's actor as it takes a slow loose object. So
the hero stops against another player (their middles 0.700 m apart, walking into them at 4 m/s) and goes round one met
off its middle (0.3 m off: never nearer than 0.701 m, and past them), as round a crate; a foe or a horse is passed as
before (the combat world keeps foes apart). The walker now walks whenever another player stands within 1.6 m
(`SHOVE.near`, `crowded`), not only by a loose object.

**The shove** (`press`, `SAY.shove` 22). Pressing into another player (their middles within the two radii and 6 cm,
going into them faster than they go away by 0.3 m/s: the hero's speed toward them less theirs, theirs from where they
were seen, eased over 0.1 s) tells their game, twenty times a second while pressed (`SHOVE.every`), where they stand as
seen here, the push and where the hero stands. The push is the press (`share` 1), at most 3 m/s, their way. Their game
takes it if its hero stands within 1.5 m of where it was told and no other player but the shover (the one nearest where
the shover said it stood) stands nearer there, the shover within 2 m of that, and not while riding, hung, sat, limp,
climbing or swimming (`walking`). It moves the hero that way, easing to nothing 0.25 s after the last word: after the
frame's end, so the next walk sweeps the way (a crate behind them stops them). Shoved at 2 m/s by words every 50 ms the
hero went 0.867 m in 0.5 s and 0.147 m more as it eased, then stood; with a crate 1.3 m ahead it stopped 0.552 m on,
against it. A shove told for elsewhere, for another nearer, to a rider, too fast, from a shover 2.5 m off, or with a
name or a tail is not taken (`tests/physicsShove.test.ts`).

So walking into another player at 4 m/s pushes them at 3 m/s at first, then less as they go: once both go, the press is
the walk less the pushed one's going, so they go at half the walk. Two pressing into each other stand off.

**In the game** (`bench/physicsSync.ts --shove`, two headless Chromes through the relay, 2026-12-18): the first player
ran 2.5 s at the second, who stood 3 m off. In the first's game they never came nearer than 0.700 m (middle to middle);
in the second's own game the second was pushed 5.01 m (0.05 m aside), at about 2.5 m/s, the first slowed to the same
behind them, and stood still from 0.5 s after the first stopped. There the first was seen up to 1.36 m behind the
second's middle as both went (0.66 m short of touching): the round trip. The walker costs 7.2–8.5 µs a frame while
another player stands within 1.6 m (`collideRocks`, a bun bench, both orders; 0.7–1.3 µs alone).

Rulings (2026-12-18):

- The shove is told, not simulated here — cost: the one pushed moves a round trip after the shover meets them (their
  place comes back after that), and in their game the shover is seen that far behind (the push times the delay). Each
  game owns its hero, as each owns its moving rocks. Upgrade if players feel the lag: show other players ahead of time
  (net/remoteHeroes.ts).
- The walker meets the actors the session already has, not Jolt's character-vs-character collision — cost: none seen;
  the actors are the same capsules that collision would add, one a player, already there for what is thrown at them.
- A shove is for whoever stands where it was told, not for a name — cost: a third player standing nearer that place
  than the one meant is shoved instead (the physics channel names no player). Upgrade if crowds shove the wrong one:
  carry the player's id from the net layer.
- Foes are left as they were — cost: the engine's walker still passes through a foe; the combat world keeps them apart.
- A shove moves the hero, not their speed — cost: shoved, they slide without stepping (their legs at rest). Upgrade
  with a stagger pose (hero/rig.ts).

## What soft bodies touch

Since 2026-12-18 the engine's soft-body contact listener (`SetSoftBodyContactListener`, `PhysicsWorld.softTouched`)
tells what the balls and banners touch, in its step. It is called once a step for each soft body touching anything;
each vertex's touch is read from the engine's heap (byte 68 of its 80: matched the binding's `HasContact` on every
vertex of a ball), and the body touched is asked once a body a call, of the body interface that takes no locks (the
locking one, asked in the step, waits for the step for ever: a probe hung so).

**Balls heard.** A ball's meeting with a body it was not touching the step before (`ballHits`) is told with where and
how fast they closed: the body's velocity less the ball's mean before the step, along the normal out of the body.
Dropped from 0.9 m it was told at 5.42 m/s (its damped fall: 5.65 by a sum), then 2.86 and 1.27 as it bounced, and no
more as it rested; walked into at 4 m/s, at 3.32 (the capsule met it below its middle). The session hears each at
`IMPACT.min` (1.5 m/s) or more, once each `IMPACT.every` (0.2 s) a ball, as leather (`cloth`) on what it met (a body,
a player or a foe: leather too), and tells the others; a ball another player's game moves (`Balls.isTheirs`) is theirs
to tell, so none is heard twice. Thrown up at 6 m/s by the camp it was heard landing at 4.61 m/s on earth, then 2.28.

**Banners on fire** (`Banners.burn`, `CLOTH_FIRE`). A banner catches where a fire reaches it (`ignite`: a camp's fire,
0.45 m; a foe alight, 0.5 m round its chest), where something burning touches it (a crate alight: the listener tells a
banner's touch on the bodies the session marks hot, `hot`, `clothTouches`) or where a Kindling stroke tears it (its
point nearest the stroke, within 0.3 m). The fire goes out over the cloth from there at 0.25 m/s (as the cloth was
hung); each point chars for 1.5 s once it comes (drawn darkening, embers in the char's cracks as a burning crate's,
`rocks.wgsl.ts`; its char in the normal's fourth byte), then is burnt through; a face goes once its three points
are, and what no longer hangs falls (`PhysicsWorld.burnCloth`), burning on. A few small flames ride the burning points
(`clothFlames`, 6 a banner at most, with embers: `combat/scene.ts`). Lit at its foot, the camp's banner was burnt
through in about 8 s; no banner or tent hangs within 2.66 m of a camp's fire (28 camps), so none catches from its own.
The game that lights it tells the others (`SAY.burn`, 23: where its top row starts and the point); they light it there
(a stroke replayed from their word only tears). The relay keeps each banner's first word, as told long ago: a later
joiner sees it burnt through. Kept as left: one burning or burnt comes back so (`burns`, by name).

**In the game** (`bench/physicsSync.ts --fire`, two headless Chromes, 2026-12-18): lit in the first game, flames in
both 0.11 s on, burning in both 3 s on (62 of 64 faces left, 6 flames, `bench/out/banner-fire.png`), burnt through in
both 8.8 s on; the first walking through the camp's ball was heard as leather on cloth at 5.02 m/s, and in the other's
game once; no page errors, none from WebGPU. Cost: none seen at the spawn camp walking circles (94–102 µs a frame either
way, both orders; about 2 validate calls and 0.08 contact calls a frame); a rolling ball's calls cost about 0.8 µs a
step on average (about 4 µs a call, noisy).

Rulings (2026-12-18):

- A ball's meeting is told once, as it begins — cost: one sliding along a wall it keeps touching is heard only as it
  met it. Upgrade with a scrape (the rubs) if balls are seen sliding.
- The vertex's touch is read from the heap, not asked of the binding — cost: an engine whose vertex moves the field
  tells nothing (the tests of a ball landing and a banner's touch fail first).
- A banner burns by a set rule (0.25 m/s over the cloth, as fast down as up, 1.5 s of char a point), not by heat — cost:
  a fire lit at its top burns down as fast as one lit at its foot burns up. Upgrade with a faster way up.
- Burning cloth sets nothing alight (a crate it falls on, the grass) — upgrade: mark a banner's burning points hot for
  the crates (`ignite` at each flame).
- Only crates alight are hot for the touch; a foe alight reaches a banner by the combat world's `ignite` round it
  (0.5 m), not by its capsule's touch — cost: a burning foe's legs brushing a banner below its chest light it only
  within 0.5 m.
- The fire is told, not replayed — cost: the others see it catch a round trip later, and where the first game said.

## Sticking objects together

Since 2026-11-14. Design: `docs/superpowers/specs/2026-11-14-joints-design.md`.

- **The key.** While carrying a crate or barrel, the guard key (K / right mouse) arms it (`combat/world.ts` calls
  `session.stick(stone)` and plays `thud`). There is no other cue.
- **Sticking.** When the armed object next lies still it is paired with each crate or barrel that has an engine body
  and touches it: whose shape comes within 2 cm of its own, as the engine has them, nearest first, at most 3. While one
  it touches still moves, it waits, armed. Then it is armed no more, whether or not anything touched it. 2 cm is the
  engine's own reach for a contact (its speculative contact distance; resting crates lie 0.015–0.020 m into each other).
  Not a cart's wheel (stuck fast it would not turn). Since 2026-12-04; before, it was by middles within
  `1.25 × (size_a + size_b) / 2`, which stuck a crate put down 15 cm from another and a barrel 10 cm off a crate.
- **What touches a body.** `PhysicsWorld.against(h, gap)`: the engine's shape query (`NarrowPhaseQuery.CollideShape`)
  with h's own shape where it lies now (not as of the last step), every other body within `gap` m of it with the least
  gap (negative: into it); not sensors nor actors.
- **Unsticking.** An object that is carried, sinks, or that another player says sank loses all its pairs. What it was
  stuck to stays where it is.
- **The joint.** `PhysicsWorld.joinFixed(a, b)` / `unjoin(j)` / `joined(j)`: the engine's six-axis joint, all six axes fixed,
  between two bodies as they stand (its fixed constraint reports no force: see "Snapping and cutting"). A joint's handle is never given out twice. `remove(h)` takes a body's joints out first (the engine wants that order).
- **The registry.** `physics/joints.ts` (`Joints`) holds pairs of `RockBody`, not engine handles: an object gets a new
  engine body every time it comes back into play (beyond 128 m and back, a puppet at rest), and once a frame any pair
  whose two objects both have bodies and no live joint gets its joint again.
- **Other players.** The rock message's `st` has two more values, sent once: 4, stuck to (`d[5..7]` the other object's
  tier, ix, iz, the rest 0), and 5, unstuck from everything (the rest 0). They do not move the object or make it a
  puppet. A "stuck to" for two objects that do not lie together here (middles more than
  `1.25 × (size_a + size_b) / 2 + 0.5` m apart) is dropped: a bound on a peer's word, not the rule (a ruling: the
  other's copy may lie a little off, and the bound needs no engine bodies). No new message type, so the routing is
  untouched.

Measured, a throwaway script (flat ground): two stuck 0.8 m crates stay 0.800 m apart over 5 s and sleep; the hero's
walking push (9000 N) does not move the pair (it weighs as a stack); a stuck tower pushed at the top topples as one;
40 moving crates step in 0.246 ms with no joints and 0.448 ms with 20.

Measured, the real game (`bun bench/physicsSync.ts --stick`, spawn camp, two players, 3 runs): a crate armed and put
down 0.95 m from the other, then walked into for 2 s, moved 0.00 m and was still 0.95 m from it; lifted off, put down
alone 3.2 m away and walked into, it moved 0.88 / 0.90 / 0.88 m. The other player's crates lay within 0.153 m of the
first's. That run does not show whether the other player has the joint (nothing there pushed the pair); the tests
cover the message. Put down 0.98 m apart instead, the stuck pair pivoted about its far end when pushed at one end
(both by middles). Rerun 2026-12-04 by real contact: put down 0.94 m from it (between middles) and walked into, 0.00 m,
so it touched (the run does not print the gap); alone, 0.90 m; the other player's crates within 0.153 m.

By real contact (2026-12-04): `tests/physicsAgainst.test.ts`, static 0.8 m boxes: one 3 cm off is against it at
0.030 m; one 15 cm off is not within 5 cm, and is at 0.150 m within 20 cm; one pressed 2 cm into it at -0.020 m;
itself, a sensor and an actor in it are not; the same with the origin moved 5 km. `tests/physicsJoints.test.ts`, the
spawn camp: an armed crate let go lying as the other does, 0.95 m from its middle (0.147 m apart at rest, as the
engine has them) or 0.84 m (0.036 m), does not stick (by middles both stuck); the camp's 0.9 m barrel stood 0.105 m
off a crate does not (by middles it did); stood 2 cm into it, pushed back out to touching (-0.015 m), it does. In the
game (solo, headless Chrome, the camps kept asleep, the spawn camp's crates 48 m from the hero's start): armed, let go
beside the other by the page and brought to rest by the game's own frames, 0.144, 0.037 and 0.034 m apart (0.944,
0.845 and 0.834 m between middles, all stuck by middles before): no pair, and walked into 2 s it went 1.50, 1.27 and
1.44 m; 0.262 m apart (1.086 m), no pair, 1.03 m. Lifted (E), armed (K) and put down (E) by the keys, it slid against
the other on the slope three times and lay on top of it once, 0.003 to 0.020 m into it: stuck each time, and walked
into, 0.00 m. No page errors.

Cost: the engine's query is 19 µs a call against 0.3 µs for the old loop over the 23 loose objects (median of 9 runs of
2000 calls each, alternating, the spawn camp). It runs once when the armed object comes to rest, and again each frame
only while something it touches still moves; nothing at all while nothing is armed.

Limits: an object armed and put down 3 cm from another does not stick (the hero has to put it down against the other,
or into it: the engine pushes it back out to touching). A peer's "stuck to" is still bounded by middles, so a pair
stuck at the end of something long (more than about 1.5 m between middles) is dropped by the other players (not seen:
the long props are pinned posts and planks). Not changed: what it sticks to (crates and barrels with bodies, not
carried, not another player's moving one, not a cart's wheel), at most 3, the joint and its strength.

Carts: in the same script, a crate on two barrels lying on their sides, each hinged to it about its own axis, pushed at
9000 N for 2 s: the 0.8 m crate moved 2.59 m and the 1.3 m crate 1.94 m; both coast 0.3–0.5 m and stay level. Not
built: a camp has one barrel, a barrel is put down upright, and the big crate cannot be lifted. Carts need their own
parts and a way to place them.

## Rewinding an object

Since 2026-11-14. Design: `docs/superpowers/specs/2026-11-14-rewind-design.md`. Code: `physics/rewind.ts` (`Rewinds`).

- **The key.** Y (`rewind` in the key bindings). `combat/world.ts` calls `session.rewindAt(eye, view direction)` and
  plays `thud` if a rewind started, `empty` if not. A press while one is under way ends it there and starts nothing.
- **The record.** Before every engine step the pose of each crate and barrel that has an engine body and is not
  another player's is written to its own `RewindTrack`, 8 s of movement. A pose within 1 mm and the same turn as the
  last is not written, so time at rest is not in the record. A body made for an object lying still drops a little
  as it settles: its record begins once that body has slept.
- **Which object.** Of those lying 0.3 m or more from their record's first place, within 30 m of the eye and within
  about 18° of the view line (cosine 0.95), the one nearest the line. One object at a time.
- **Playing back.** The body is made kinematic and each step is moved to the record's last pose (`moveKinematic`).
  It shoves what is in its way and is stopped by nothing. In the step the record runs out it is made dynamic again
  with no speed, and the record is thrown away (a rewound object cannot be rewound again until it moves anew).
- **Stuck objects.** What is stuck to the rewound object is dragged along by its joints. When the rewind ends they
  are stopped with it, and their records are thrown away too (being dragged is not their own movement).
- **To the game** it is a rolling rock that harms no one: drawn, stood on (the hero rides it) and sent to the other
  players as any moving rock is, and once more at rest. No new message.
- **Ends early** when the object is lifted, loses its body (the window leaves it) or becomes another player's.

Measured, the real game (`bun bench/physicsSync.ts --rewind`, spawn camp, two players, 3 runs): a 0.8 m crate walked
1.47 / 1.44 / 1.44 m away, then Y from 5 m behind it: it came to rest 0.000 m from where it began, and the other
player's lay 0.000 m from it.

Checked later in the real game (`--more`, one run): a crate thrown 2.47 m (in the page) and rewound with Y rests
0.077 m from where it was thrown from, the other player's 0.000 m from it. Not checked in the real game: a barrel, a
stuck pair, the hero riding a rewinding crate, ending it early (the tests cover the last three).

## A gust and a float

Since 2026-11-14. Design: `docs/superpowers/specs/2026-11-14-forces-design.md`. Code: `physics/forces.ts` (`Forces`),
driven from the session's step callback after the rewind.

- **Gust, key P** (`gust` in the key bindings; the design said U, which `tests/keybinds.test.ts` uses as its free
  key). `session.gust(hero)`: for 0.3 s every crate and barrel with an engine body, not carried, not another player's
  and not rewinding, whose middle is within 8 m of where the hero stood and within the cone about its facing (cosine
  ≥ 0.8, level), gets a level force along the facing of `41000 N/m² × size² × (1 − distance / 8)`. A press within
  1 s of the last starts nothing. Plays `swing`.
- **Float, key O** (`float`). `session.floatAt(eye, view direction)` picks as the rewind does (30 m, cosine ≥ 0.95,
  `viewPick` in `physics/rewind.ts`) among crates and barrels with a body. For 8 s the body's gravity factor is 0 and
  each step it gets `m × (12 × (y₀ + 1 − y) − 6 × v_y)` upward and `−m × 2 × v` level (`PhysicsWorld.mass(h)`): it
  rises 1 m over where it lay and hangs; the drag keeps a blown one in play. One at a time; a press while one floats
  drops it and starts nothing. Plays `thud` (began or ended) or `empty`.
- **Ends** after 8 s, on the second press, when the object is lifted, becomes another player's or leaves the game (sinks). A floating object
  that loses its body keeps floating when it has one again (the factor is set every step), until the 8 s are over.
- **Other players.** Nothing new: a blown or floating body is awake, so it is a moving rock and is sent. A floating
  one never sleeps, so its owner sends it all the while; the other player's copy is a puppet with no forces.
  A copy would sag under its own weight between two messages (9 cm, measured), so a crate another player sends as
  rolling with no rise or fall in two messages running is weightless here until a message says it falls, it rests,
  or it is this game's own again. Only a crate clear of the land (its middle more than half its size + 0.3 m over it) is made weightless: one sliding on
  the land keeps its weight.
- **With the rest.** The walking push moves a floating object (the 1.3 m crate too). The hero rides one. Its journey
  is recorded and can be rewound.

Measured, a throwaway script (boxes, flat ground, full force, at the first pressure of 28000): a gust moves a 0.8 m
crate 3.35 m and a 1.3 m crate 0.91 m; a floating one rises 0.92 m in 1 s with no overshoot, and a gust carries it
6.83 m / 4.20 m. In the real game from 2 m (falloff 0.75, the camp's land) that pressure gave 1.12 m, so it was
raised to 41000.

Measured, the real game (`bun bench/physicsSync.ts --forces`, spawn camp, two players, 4 runs): a gust from 2 m moved
the 0.8 m crate 3.11 m and the 1.3 m crate 0.30 m (every run, at 41000); the floated 1.3 m crate hung 1.00 m up on both players' screens, went 1.73–1.77 m
when walked into for 2 s, and after 8 s lay 0.01 m from its resting height over the land. The other player's crates
lay 0.000 m from the first's.

On sloping land a gust carries much further: in `tests/physicsForces.test.ts` (the camp, across the slope from the
fire) the 0.8 m crate went 5.3 m and the 1.3 m crate 2.9 m, dropping 0.95 m.

Not checked in the real game: barrels, a gust on a floating crate, the hero standing on one, the second press, the
look and sound of either.

## A conjured crate

Since 2026-11-15. Design: `docs/superpowers/specs/2026-11-15-conjure-design.md`. Code: `PhysicsSession.conjure`.

- **The key, `;`** (`conjure` in the key bindings; the design said L, which `tests/keybinds.test.ts` uses as a key
  that presses nothing). `combat/world.ts` calls `session.conjure(hero)` (not while carrying) and plays `poof` if the
  crate appeared, `empty` if not.
- **The object.** Each player has one: a 0.8 m crate, a `RockBody` of the props' tier in the free list like a camp's,
  so it is drawn, met by the hero, lifted, thrown, pushed, stuck, rewound, blown and floated as they are. Its name
  is outside the camps': `ix` = 524288 + a random whole number under 524288, `iz` = 0. The name is picked once a
  page, not once a session: a session made anew (the seed changed, back from the clouds) conjures the same crate.
  On the land only: in the clouds the key does nothing and other players' conjured crates are not made.
- **The press** puts it 1.6 m along the hero's facing, turned as the hero faces, its lowest point 0.3 m over the
  first thing under it (on open level land its middle is 0.7 m over the land), as a `flying` rock of this game's own.
  Its place is swept down with the engine's shape cast (below) from 2 m over the land (its bottom) to just under it,
  so it appears over a boulder, the cart or a stone, not inside one. Refused where the land is under 0.3 m over the
  water or steeper than 0.5, where a crate or barrel's middle is within 0.9 m of where it would sit on the land, where
  its place starts in something (a trunk, a boulder taller than 2 m, stone), or while it is in the hero's hands.
- **Moving it** (a later press): where it lay, its engine body is let go (`RockBodies.release`, which wakes what
  rested on it), its joints are forgotten ("unstuck" goes to the other players), a rewind or float of it ends and
  its record is thrown away. Its new record begins once it has come to rest (appearing is not movement).
- **Other players.** No new message. `receive` takes a props' name with `ix ≥ 524288` as a conjured crate and makes
  it on the first flying, rolling or at-rest message it hears of it; at most 16 such names a session: a seventeenth takes the place of
  the one heard of longest ago (not one in this hero's hands or still moving under this game), whose crate leaves this game. For 1 s after a player conjures theirs, others' word
  of it is not heard (a peer who was pushing it where it lay would take it back). A moved crate is, to the receiver, a rock whose next message puts it elsewhere. One that sank leaves
  play, and its owner's next message brings the same object back.

Measured, a throwaway script (boxes, flat ground): a crate appearing 0.6 m inside another is parted from it at
0.05 m/s but shoves it 0.29 m (hence the 0.9 m rule); the bottom of a sleeping stack removed with nothing woken
leaves the top in the air, and with the box about it woken the top falls.

**Shape casts.** `PhysicsWorld.castHull(points, x, y, z, q, dx, dy, dz, skip)`: the engine's `CastShape`, a convex
hull swept along a way, nearest hit kept; it gives the share of the way gone before the hull meets a solid, 1 if it
meets none, 0 if it starts in one. It meets what a moving body meets (static and moving bodies, the land), not
sensors, the heroes' bodies, banners or body `skip` (the conjure skips the crate's own body where it lay, which goes).
Tests: `tests/physicsCast.test.ts`.

Rulings:
- A start inside a solid is met whichever way its nearest way out lies (`CollideWithBackFaces`). The engine's
  default leaves it unmet when that way is across the sweep: swept down a trunk from inside it, it went 0.91 of the
  way, to the land. Cost: a sweep starting against something and leaving it (upward off the land) gives 0.
- The sweep begins 2 m over the land: a boulder taller than that refuses the press rather than taking the crate on
  top. Cost: no crate on a tall boulder; a stone shelf under 2 m takes it on top.
- The 0.9 m rule is kept as the design has it, measured from where it would sit on the land, so a crate is still
  refused onto a crate though the sweep would stack it cleanly. Cost: no stacking by conjuring.
- The 0.3 m drop is under its lowest point, not the middle of its bottom: on a slope of 0.225 it appeared 0.82 m
  over the land (0.7 before) and settled 0.31–0.32 m off; four tests' bound of 0.3 m (three conjure tests, one in
  `tests/physicsEdges.test.ts`) is now 0.4 m, as the first conjure test's.

Measured, `tests/physicsConjure.test.ts`: conjured over a boulder 0.87 m tall (96 m from the spawn camp) it appeared
1.54 m over the land and came to rest on it 0.01 m (level) from where it was conjured, its middle 1.21 m over the
land. At a boulder 3.78 m tall and at a trunk 11.8 m tall it was refused. (Before the sweep, conjured into a boulder
of reach 1.11 m it was shoved out at 2.19 m/s and lay 1.47 m from its middle.) A throwaway script: a crate's
`castHull` 2.1 m down to the land by the camp took 18 µs median, 29 µs p95; a whole press 153 µs median, 472 µs p95
(200 presses round the camp, the test suite running alongside).

Measured, the real game, before the sweep (not run again since) (`bun bench/physicsSync.ts --conjure`, spawn camp, two players, 3 runs, the same each run):
the crate came to rest 0.17 m from the place, on both players' screens (0.000 m apart), one more object for each;
conjured again 6 m on, it lay 0.25 m from the new place, still one more object for each, and nothing lay within
6.15 m of the old place; E lifted it.

Not checked: the refusal on water (there is none within 300 m of the spawn camp), a foe or another hero in the
place (heroes' bodies are not met by the sweep: it drops onto them), the camp ball under it, a stack falling or a stuck crate left behind in the real game (the tests cover both), the look and sound.

## Objects through portals

Since 2026-11-15. Design: `docs/superpowers/specs/2026-11-15-portal-objects-design.md`. Code: `physics/portalPass.ts`
(the rule, pure) and `PhysicsSession.stepRock`.

- **Which portals.** A linked pair of Shadowveil portals (`docs/PORTALS.md`). Not the land's portal to the clouds, a
  lone portal, a void or a rift.
- **The pairs** are given to the session as plain data: `combat/world.ts` sets `session.portals` to its portal
  pairs before each frame (a pair with no second portal is skipped). The physics layer does not import the portal
  code; the frame's numbers are written again in `portalPass.ts`.
- **The rule** is the hero's (`crossing` in `combat/portals.ts`): after a moving stone, crate or barrel has been
  stepped, its path that frame is tested against each linked portal. It passes if its middle went through the
  portal's plane along the portal's normal (from the front only), within 0.9 m of the centre sideways and from
  0.5 m under the base to 2.3 m over it.
- **The map** is the hero's too (`portalCamera`): with `d` the difference of the two facings, a level vector
  `(x, z)` about the near portal becomes `(x cos d + z sin d, −x sin d + z cos d)` about the far one. Its place is
  mapped so, its height keeps its offset from the base, its velocity and spin are turned the same way, and its turn
  by `d` about the vertical. The rock and its engine body are put there in the same frame.
- **Then:** its rewind record is thrown away (a new one begins at the far side: no rewind across the gap), a float
  of it hangs as high over the far base as it did over the near one, and it is this game's own, so it is sent.
- **Does not pass:** another player's object (it goes where its owner says), the one rewinding, one stuck to
  another, one carried (it goes with the hero). At most one passage a rock a frame.
- **Other players.** Nothing new: the owner's next message puts the copy at the far side.
- **Beyond the window.** The engine knows the land in a 63.5 m square about the hero. An object that comes out
  where the window does not hold follows the rule every moving object does there: a crate or barrel waits at rest
  (in the air if it was), and when the window comes it moves on with the velocity and spin it had (`RockBodies` keeps
  them with the place it stopped at; one put elsewhere since is a crate lying still); a stone flies on as the old,
  engine-less rock.
- **Harm.** On the frame a rock passes, `session.passed` names it and `combat/world.ts` tests no hit for it: the
  line from where it was to where it is crosses the land between the portals, not a path it took.

Measured, the real game (`bun bench/physicsSync.ts --portal`, spawn camp, two players, 4 runs): two linked portals
30.0 m apart; a 0.8 m crate thrown from 3 m behind the first came to rest 1.84–1.95 m before the front of the
second, 31.7–31.8 m from the first, its middle 0.40 m over the land (checked in the fourth run); the other player's
lay 0.000 m from it. With `--far` (3 runs) the second portal is 63.0 m from the first, beyond the window: the
thrown crate waited 0.17 m from it, its middle 1.50 m over the land; when the hero came (3 m behind that portal) it
went on 2.66–2.71 m along the portal's facing and lay 0.40 m over the land, the other player's 0.000 m from it.

Not checked in the real game: a stone, a pushed or blown crate, a floating one, a
rewind after a passage (the tests cover the last three for a crate), how it looks as it passes.

## Ruins

A ruin's stone (its platform, pillars, lintels, steps and walls: the boxes of `ruins.ts`, the ones the hero's
`collideRuins` meets, and the blocks of the land ↔ clouds portal's ring) is solid to every object the engine moves.
`Obstacles.near()` (`physics/rocks.ts`), which already gives the trunks and lying boulders round each moving body
their static bodies, gives each box of the site whose footprint is within 8 m a static box turned by the site's yaw;
they are freed 2 s after nothing moves near, as the trunks are. A crate asleep on a platform keeps its place while the
stone has no body, and the stone is back before a woken crate has sunk (tested).

A crate conjured where the hero stands on a ruin appears over the stone: the place's ground is the higher of the
land and the top of a box under it that is no more than 0.6 m over the hero's feet (the slope rule is the land's
only). Refused where stone stands in the place: a box within 0.4 m of it whose top is over that height and
whose bottom is under the crate's top (a pillar, a wall, a shrine, the edge of a step).

Measured, the hero's body (`tests/physicsSession.test.ts`, spawn camp): the 0.8 m crate hurled at a standing hero
at 8 m/s stops with its middle 0.75 m short of theirs and rests there; without the capsule it slid 0.64 m past them.
Harm is unchanged: 18 barrel throws at the hero (4 to 10 m/s, from three heights) hurt them in the same 7 with the
capsule and without it, and the hero's own throws (9 in the 500 m sprint test, the combat stone) never touched it. With
a capsule each, foes lost hits: of 36 crate and barrel throws at the three kinds (6 to 10 m/s), 2 at the Emberling
(0.92 of the hero's size) no longer hurt it, since `combat/world.ts` judges a foe's harm by the object's speed after
its step and a smaller hit radius than the capsule stops it at. So foes have none.

Measured, the real game (`bun bench/physicsSync.ts --ruin`, the ruin 418 m from the spawn camp, two players, 1
run): a crate conjured on the platform (1.72 m over the land at its middle) lay 0.02 m from its resting height on the
stone; lifted and thrown at a 7.9 m pillar from 3.5 m it lay 2.50 m along the throw; the other player's 0.000 m from
it both times. (Since crates break, that throw breaks it on the pillar: see "Breakable crates".)

Not solid to loose objects, by choice: foes (frozen or not: `combat/world.ts` reads a thrown object's speed after
its step to decide harm, and a solid foe would stop it first; measured under "The hero and loose objects") and the colossus (its collision is a skinned mesh
rebuilt every frame). Design: `docs/superpowers/specs/2026-11-15-ruins-solid-design.md`.

## Breakable crates

A crate (a camp's or the conjured one; since leftover D the 1.3 m crate and the barrels too, "The big crate and
barrels") breaks when it loses speed at a stroke, and leaves the game as a sunk one does (`session.shatter`; the
other players get the "gone" message, st 3).
`PhysicsSession.stepRock` keeps, for each such crate of this game's own, the most speed, level speed and downward
speed it had lately (`BREAK.fade`: forgotten at 25 m/s², more than gravity or the land's friction take), and breaks it
when:

- its speed is more than 10 m/s under that (a fall of 2.3 m or more), or
- its level speed is more than 4.5 m/s under while its downward speed is less than 3 m/s under, and it is stuck to
  nothing: stopped by what stands in its way (a pillar, a tree, the big crate), not by landing.

`session.broke` names the crate for that one step, so the game can show it: `combat/world.ts` emits `shatter`
there (its dust and sound, the frozen foe's ice, are the owner's work) and tests no harm for it. A camp's
broken crate stays gone for the session; the conjured one is conjured again. Not another player's (its owner's game
decides), nor the one rewinding. A crate conjured away, rewound or just made starts with no speed to lose.

Measured, the tests (a crate at the 11 m/s the hero throws one at): into the 1.3 m crate it loses 6.2 m/s of level
speed and breaks; landing on open land 3.1 level and 8.5 in all, and does not; a shove, a 0.5 m drop, a gust and a
toppled stack lose 0.1 and 3.5.

Measured, the real game (`bun bench/physicsSync.ts`, two players): `--break`, a crate let fall 6 m was gone from
both games (5 runs of 5 with the final rule); `--ruin`, thrown at a 7.9 m pillar from 3.5 m it broke, gone from both
games (4 of 4); `--portal` (3 of 3) and `--prop` (three throws onto the land), the thrown crate did not break.

Thrown at 16 m/s across onto the spawn camp's slope (tests/physicsBreak.test.ts), a crate thrown down at 2 × or
1.3 × that broke every time; at 1 × or 0.6 × it could glance off on its corner and slide on unbroken (4.5 m/s lost
where it dug in on another run and lost 13.2), depending on how it had settled.

No blow: a crate whose velocity the game itself rewrote since the last step (turned back off a foe), and one
stuck to the crate that is rewinding (dragged at the record's speed, stopped at its end).

### Broken by a blade, an arrow, a foe or fire

Each of these marks the crate (`doom`), and it breaks at the game's next `stepRock` of it as one that lost its speed
does, so the game's own `broke` line shows it whatever broke it; one lying still is set rolling, so the game steps it
that frame. Which crates: those that break as above, and not one in the hands.

- A blade: `cut`, which the game calls each frame of a swing's hit window (a level stroke knee high, from 0.5 m out
  to the weapon's reach), breaks a crate whose box, in its own turn, the stroke passes within 0.4 m of (`CUT.rad`, as
  it cuts a banner).
- An arrow: `cut` with a stroke that is not level (a friendly arrow's step) breaks one within 0.05 m of its box
  (`BREAK.arrow`).
- A foe: a blow on a foe's or another player's body at 3 m/s or more (`BREAK.foe`: the game's harm from a flying
  stone, `STONE.flyHarm`), not on the hero's own.
- Fire: `ignite(x, y, z, r)` sets alight the crates whose boxes are within r of a point (none afloat or burnt
  through). One alight chars over 6 s (`BURN.time`; its `burn`, 0 to 1, drawn by rocks.wgsl.ts: black spreading
  through a noise, glowing cracks that flicker and die out at the end), sets alight a crate within 0.3 m of it once
  it has burnt 2 s (`BURN.spread`, `BURN.reach`), is put out in water, and burnt through breaks. `alight` lists the
  crates burning, for their flames.

### Splinters

A crate broken leaves 8 boards (`physics/splinters.ts`): the engine's dynamic boxes in the crate's own turn, its four
sides' boards, two of its lid and one of its bottom (`SPLINTER.boards`, shares of its size: 6.4 cm thick at 0.8 m),
each lifted clear of the land under it, thrown out from its middle at 2 m/s and up at 1 m/s with half the crate's
velocity and a spin of up to 6 rad/s. Drawn as wooden pieces (`piecesDrawn` kind 0; from a crate burnt half through or
more, kind 3: charred, drawn burnt through); they lie 20 s, then shrink away over 1 s; at most 48 (the oldest go
first), gone past 80 m from the hero. An awake board whose middle is more than 0.1 m under the land is put back on it
at rest, as a rock is (`rocks.ts`). They are not rocks: they are not kept or told to the others. Their landings are
heard since leftover D ("The big crate and barrels"); since leftover M they strike bodies, and the game harms a foe
with them ("Kindling, round heads, boards that hurt").

`spoils(b)`: a broken crate held something, the game's loot, if it is a camp's, not the conjured one (conjured again
and again).

Measured, the tests (`tests/physicsBreak.test.ts`, `tests/physicsWater.test.ts`, `tests/rocksBurn.test.ts`):

- a level stroke through a crate lying still breaks it at the game's next step; 0.5 m clear of it, or through the
  1.3 m crate or a barrel, nothing; an arrow's step through it breaks it, one 0.09 m over its top does not;
- thrown at a foe at 10.5 m/s (the hero's two-handed throw) it broke in the frame it struck the foe; pushed into one
  at 2.5 m/s (its middle came 0.490 m from the foe's, no blow) or let fall onto the hero (struck at 7.12 m/s) it did
  not;
- its 8 boards start within 0.7 m of where it broke; thrown at 16 m/s, 3 s on all lay within −0.05 to 0.15 m of the
  land, the farthest 5.42 m off; the origin moved, they kept their places within 1 mm; halfway through their fade
  drawn at half size, then gone;
- alight, burnt through in 6.00 s (0.503 burnt at 3 s), a crate 2.8 m off not lit; one 0.1 m from it caught at
  2.00 s and both broke; its boards charred; let fall into a lake, put out at 6 % burnt, and it floats on unbroken;
- packed for the shader: a crate's `burn` in its record, a charred board as burnt through.

Measured, the real game (solo, headless Chrome, by the spawn camp): one swing (the J key, 1.15 m from the nearer
crate, facing it from the side away from the other) broke both of the camp's 0.8 m crates, 16 boards, the farthest
2.56 m from the first; a crate set alight (through the session, `ignite`) was half burnt 3 s on, broke 6.2 s after it
was lit and left 8 charred boards; one thrown at a foe from 4 m at 10.5 m/s broke on it (the foe 26 to 8.0 hp, down);
no page errors.

Cost (`bun bench/physicsCrates.ts`, by the spawn camp, the median of 9 runs, twice): a frame 71.3 and 68.1 µs with
no splinters, 207.0 and 204.1 with 8 flying (their first second), 75.8 and 70.2 with 8 lying, 95.4 and 92.8 with 48
lying; a stroke's `cut` meeting nothing 2.9 and 3.0 µs; an `ignite` catching nothing 0.6 and 0.5; a frame's burning
with a crate alight past the time it spreads 1.0 and 1.0.

Rulings (2026-12-15):
- One way out: whatever breaks a crate marks it, and it breaks at the game's next step of it, where the game already
  shows a crate breaking. Cost: a frame late; one lying still is set rolling for that frame.
- A blade breaks what its stroke passes within 0.4 m of, as it cuts a banner. Cost: a stroke that grazes a corner
  breaks it, and one through two crates in a line breaks both (as in the game).
- A blow on a foe or another player at 3 m/s breaks it; on the hero's own body none does. Cost: a crate let fall on
  the hero's head stays whole (it struck at 7.12 m/s in the test).
- Boards as the engine's bodies, 6.4 cm thick, keeping half the crate's velocity, and put back on the land when one
  goes under it: thinner boards, or all its velocity, went under the land (3.2 cm: 1 to 6 of 8 in a throw down; 4.8 cm
  at half: 1 of 80; 6.4 cm at all: 3 of 80, one flying 17 m; this layout without the putting back: 2 of 80, with
  it: 0, in 10 throws, blows and strokes). Cost: thick boards, and a board under the land jumps onto it.
- Boards silent, harmless and not kept (heard since leftover D, harming foes since leftover M). The others are told the
  crate broke and break their own where it broke, its boards flying as these did ("Others see it", 19).
- Fire through `ignite`, which the game calls where something burns. Cost: nothing in the game sets a crate alight
  until the game's lines are in.
- Loot is the game's (`spoils` says which crate held some). Cost: a broken crate leaves nothing until the game's
  lines are in.

### The game's lines

Made at the owner's word (2026-12-16) and left in the owner's files, not committed:

- `combat/world.ts`, at its `broke` line: a broken crate that held something (`spoils`) drops it, by its own hash
  (the same crate, the same): 5 arrows 4 times in 10, an apple 3, a heart 1, nothing 2. It lies in the game whose
  crate broke, as a foe's loot does.
- `combat/world.ts`, each frame before the engine's step: `ignite` for each camp whose fire is lit (awake, or cleared
  under 60 s, as the scene draws it) at its middle 0.3 m up, reaching 0.45 m, and for each foe alight at 0.9 m up,
  reaching 0.5 m. By those numbers, a crate against the fire's ring of stones (0.62 m out) does not catch; one on
  the fire does.
- `combat/scene.ts`: over each crate `alight`, two flames (lower as it burns through), a glow, and embers now and
  then, as over a camp's fire.

Measured, the real game (solo, headless Chrome, the spawn camp awake, its foes frozen): a crate 0.8 m from a foe,
unlit till the foe was set alight, caught 0.02 s after it and broke 6.1 s after that, holding nothing by its hash and
dropping nothing; one let fall onto the camp's fire caught 0.04 s after and broke 6.5 s after, dropping its 5 arrows;
the conjured crate, broken, dropped nothing; the flames and glow seen in screenshots; no page errors. The apple and
the heart were not seen dropped (the camp's two crates hold arrows and nothing); they are dropped as a foe's are.

Rulings (2026-12-16):
- Loot by the crate's own hash, as a foe's is rolled. Cost: the same crate always holds the same thing.
- A foe alight sets alight a crate within 0.5 m of its chest. Cost: a burning foe brushing past a crate lights it.

### The big crate and barrels

Leftover D (2026-12-17). The 1.3 m crate and the barrels break and burn as the 0.8 m crate does, by the same rules:
a fall, what stands in the way, a blade, an arrow, a foe, fire. Which: `breaks(b)`, a crate or a barrel as made, a cube
of its size (the camps' and the conjured crate), not one stretched into a structure's part (a bridge's plank, a gate's
leaf, a lift's deck or drum), nor a conjured cart's part. It is used where the size limit was: the blows, `breakable`,
and a broken crate heard from another player. (First written as any crate of any size, it broke the rope bridges'
planks at the stroke meant for their ropes, and a told break of a plank broke it: 5 tests in the gate.)

- The big crate breaks into the same 8 boards, as shares of its size: 10.4 cm thick.
- A barrel breaks into its staves (`SPLINTER.staves`): 8 round it at 0.37 of its size out, two broken short, each
  turned about the barrel's own axis so its thickness is across the way out (7.2 cm at its 0.9 m, as a crate's
  board); and its two heads, 0.44 of its size across (round since leftover M), small enough that none starts inside
  another. Across their width and thickness by its widest. Drawn as wooden beams, charred if it burnt half through.
- The boards and staves are heard landing: each is fresh for an impact, as a rock is (`IMPACT.every` apart; the
  splinter keeps when it was last heard, `Splinters.heard`), made of wood. Their impacts go with this game's others
  to the game (sound, dust), not to the other players (who break their own where it broke, and hear their own boards).
- The game's lines (owner's file, uncommitted): the flames over a burning crate or barrel are as big as it, a 0.8 m
  crate's the measure (`combat/scene.ts`). Loot from a broken camp crate is the same for the big crate and the
  barrels (`spoils`, by its own hash).

Rulings (2026-12-17):

- The big crate breaks at one stroke of a blade, as the small one does — cost: the camp's 2197 kg crate, climbed on
  and used as a wall, is gone at a swing. Upgrade by a toughness (strokes to break) if it should stand more.
- A barrel's heads are square boxes — cost: square lids lie among the staves. Upgrade with a short cylinder. (Done in
  leftover M: round.)
- What breaks is told by its shape as made (a cube of its size), not by where it stands — cost: a structure built of
  crate-kind cubes would break as crates do; none is (the nearest, the ferry's ring, is 0.2 m on a 0.9 m size).
- Boards heard as wood at their closing speed, like any object (no size in the voice) — cost: eight boards landing
  knock as loud as eight crates at the same speed would, a clatter at 1.6 to 6 m/s.

Measured, the tests (`tests/physicsBreak.test.ts`):

- Thrown at 16 m/s, twice as steep: the big crate (1.30 m) broke into 8 boards, the thinnest 0.104 m, the longest
  1.144 m. A barrel (0.90 m) broke into 10, the thinnest 0.072 m, the longest 0.810 m. Before: neither broke.
- A short stroke through the middle of each broke both; one 0.5 m clear of a crate broke nothing.
- A barrel set alight broke 6.00 s on, into 10 charred pieces.
- A crate's boards in the 2 s after it broke: heard 11 times, wood on earth 1.58 to 6.00 m/s and wood on wood 3.21 and
  4.52 (before: none).

Cost (`bun bench/physicsCrates.ts`, HEAD before it and after, the median of 9 runs, both orders): a stroke's `cut`
meeting nothing 3.3 and 3.3 µs (HEAD 3.2 and 3.6), an `ignite` catching nothing 0.7 and 0.6 (0.6 and 0.4), a frame by
the camp 70.7 and 70.1 (73.0 and 70.1), a frame's burning with a crate alight past the time it spreads 1.5 and 1.5 (1.0
and 1.0: barrels to light too). The barrels and the big crate let more through to the box test (`meetsBox`), and with
them `cut` took 6.7 and 9.6 µs, `ignite` 3.0 and 4.0; a test of its bounds first, grown by its half-diagonal,
turns away those far off before it makes its arrays.

The real game (`bun bench/physicsSync.ts --big`, two players at the spawn camp, 7 runs): the camp's barrel (0.90 m)
set alight (`ignite`) broke 6.0 to 6.2 s on into 10 pieces, all charred, gone from the other game; the 1.3 m crate,
struck by the hero's swing (J) from 0.6 m off its side, broke into 8 boards, gone from the other game, and 11 or 12
impacts were heard after it, wood on earth 1.79 to 7.32 m/s and once wood on wood (2.82); no page errors. The other
game's copy went 0.01 to 0.26 s after the breaker's in the 4 runs that timed it; in 1 of the first 3 runs (which looked
once, 1 s after) the other player's barrel was still there (cause not found; not seen in the 4 since). Five more runs
were lost to the dev server (stopped by the app; recompiling mid-run).

### Kindling, round heads, boards that hurt

Leftover M (2026-12-17): the rest of breakable crates.

- Kindling: a stroke the game marks as fire (`cut(…, fire)`: the blade's and the friendly arrow's while the hero wears
  the Emberhide, `combat/world.ts`) sets each crate it meets alight (as `ignite`: not one afloat or burnt through)
  instead of breaking it. One alight `BURN.again` (0.5 s) or more breaks; the later frames of the swing that lit it,
  its blade still passing through it, leave it burning. It is told with the stroke, `d[11]` 1 (13 or 10, "Others see
  it"), and the other games light their own. A crate this game cannot break (another player is moving it, a puppet
  here, or it has no engine body here) is lit as the stroke lights it, and burnt through it lies whole until it can
  break or its owner tells it broke.
- A stroke's break is told (19), as a throw's is: a game that played the stroke has broken it already (the word finds
  it gone), and one that could not (the crate was the striker's to move, or bodiless there) breaks it from the word,
  boards and all. Before, such a crate went quietly (the "gone" word), with no boards.
- Round heads: a barrel's two heads are the engine's cylinders (`addCylinder`, the axis their thin way, as wide as
  before), drawn as sawn wood (`piecesDrawn` kind 4, a felled tree's stump; kind 5 charred, packed as 4 burnt through).
- Boards that hurt: a board or stave meets an actor's body (a foe's, the hero's, another player's) at 2.5 m/s or more
  (`BODY.min`, as a rock that strikes; slower ones pass, as before), and those meetings are `boardBlows` (as `blows`,
  `b` the crate it came from). The game (`combat/world.ts`, the owner's file, uncommitted) harms a foe with one as a
  one-hand stone does: `STONE.damage[0] × min(1.3, v / STONE.speed[0] + 0.2)`, knock `STONE.knock[0]`, at
  `STONE.flyHarm` (3 m/s) or more; once per foe by all of a crate's boards, and not the foe the crate struck
  (`struck`); a hit (its sound and spark) where it met. Not the hero or beasts. A crate another player broke (their
  stroke or word played here) is struck by all (0xffffffff), as their rocks are: its boards harm no one here.

Measured, the tests (`tests/physicsBreak.test.ts`):

- A fire stroke through a crate: alight and whole; the same stroke again 0.08 s on: as it was; again at 0.5 s: broken.
  Told with the flag 1: alight in the other game; with 2: dropped. Before: the stroke broke it; the flag was 0.
- A crate their hero is pushing (a puppet here), lit by their told fire stroke: 7 s on burnt 1.00 and whole; their
  word that it broke: broken. A stroke's break told (19): where the crate was theirs to move, broken once from the
  word, 8 boards; where the stroke was played, broken once, 8 boards. Before: no word.
- A barrel thrown at 16 m/s: 2 of its 10 pieces round, as wide as deep, drawn kind 4. 10 s on, one lay 19.6° off
  level: a ray down through its middle met its face (0.000 m), one through where its box's corner would be went on
  0.059 m below it to the land. The other rolled 28.27 m on its rim down the camp's slope and was still going (0.51
  m/s, on edge). Before: no piece round.
- A crate thrown at a foe at 10.5 m/s: its boards met that foe's body 7 times (1.23 to 6.35 m/s by the engine's speed
  along the meeting, each first touched at 2.5 m/s or more), and a foe 0.9 m beside it twice (5.55 and 3.10). Before:
  none (boards passed through bodies).
- Broken by another player's stroke or word: struck by all.

Measured, the real game (`bun bench/physicsSync.ts --kindle`, two players at the spawn camp; 4 runs of all three
passed, after 2 more of the first two): a barrel struck by a swing (J) broke into 10 pieces, 2 round (a head seen
lying as a disc, `bench/out/lids.png`); in the Emberhide a swing at the 0.8 m crate left it whole and alight, and
alight in the other game 1.00 to 1.11 s after the swing; a second swing broke it 1.16 to 1.28 s after the first, gone
from the other game; the camp's other crate sent at 10.5 m/s at three foes held dazed broke on the middle one (14.7
hp), a board struck the one on its left (3.6 hp), none the right: two hits in all, none in the other game; no page
errors. `--big` after it: as before (the barrel broke 6.0 s on into 10 charred; the big crate into 8 boards, gone
from the other game 0.03 s after, 13 impacts heard).

Found by the game run: at first the other game did not light the crate. Its copy had no engine body there
(`rocks.has` false: cause not looked into; `ensure` makes none where the land's window does not hold it), and
`breakable` turned it away. A crate the striker is moving (a puppet there: the swing's lunge pushes it) is turned
away the same; that is a test's, not seen in the game.

Cost (`bun bench/physicsCrates.ts`, HEAD and this, the median of 9 runs, both orders): a frame by the camp 70.8 and
70.7 µs (HEAD 70.2 and 69.8), with 8 splinters flying 208.9 and 221.6 (213.0 and 210.7), with 48 lying 96.4 and 101.6
(96.5 and 95.7); a stroke's `cut` meeting nothing 3.0 and 3.5 (3.0 and 3.1). Within the runs' spread. Not measured: a
barrel's two cylinders against boxes, and a frame of boards striking bodies.

Rulings (2026-12-17, leftover M):

- A fire stroke lights a crate rather than breaking it, and one alight 0.5 s breaks — cost: in the Emberhide a crate
  takes two swings (or 6 s of burning) to break; a long blow (a spin) still crossing a crate 0.5 s after it lit it
  breaks it in the one blow.
- A crate this game cannot break is lit by a fire stroke all the same, and burnt through waits for its owner's word —
  cost: a charred crate lies whole here until that word (0.01 to 0.26 s after, as measured for breaks), or for good if
  none comes.
- A stroke's break is told as any break is — cost: one word more for each crate a blade breaks, dropped by a game that
  played the stroke.
- A barrel's heads as the engine's cylinder — cost: a head on its rim rolls on as a coin does (28 m down the camp's
  slope in one test); its cost against a box not measured.
- Boards harm foes only, as a one-hand stone, each foe once by a crate's boards, never the foe the crate struck —
  cost: a crate broken on a crowd harms each foe at most twice (the crate, then its boards); boards never hurt the hero,
  a beast or another player.
- Boards meet bodies only at 2.5 m/s or more, the speed at which a rock does — cost: a slower board passes through a
  body, as all did before.
- A crate another player broke harms no one here with its boards — cost: their crate's boards never harm a foe of this
  game (each game's foes are its own); in theirs they do.

Not built: boards kept or told one by one to the others (each game breaks its own where it broke); a plank model.
Design: `docs/superpowers/specs/2026-11-15-breakable-crates-design.md`.

## Carts

The key `'` makes this player's cart appear 2.4 m before the hero, facing as the hero does (`session.cart`,
`physics/cart.ts`). It is six loose objects named by the player's conjured name with `iz` 1–6: a deck (1.0 × 0.2 ×
1.6 m), four wheels (barrels 0.6 m across and 0.15 m wide) and a board at its back to push on. The deck is set on the
engine's wheels (as a wagon is, "Wagons": sprung, gripping the ground as tyres do), one where each wheel stands, and
the four wheel objects have no bodies of their own: each is drawn where its engine wheel is, turning as it rolls
(`Joints`' pairs of kind `wheel`, `cartWheel` in `physics/cart.ts`, `RockBodies.mount`). Each wheel's friction on its
axle, 40 N·m, is the engine's brake. The board is stuck to the deck as crates are stuck. One cart a player: a second press moves it. Refused where the land is
steeper than 0.3, on lava (on water it is made afloat, "Water"), a crate or barrel is within 1.8 m or a ruin's stone is (the cart stands on the
land, not on a platform), and while a part is in the hero's hands. A session made anew finds its crate and its cart
still in play and takes them up again.

It is made of ordinary objects, so the rest applies: walked into at the board it is pushed, a gust blows it, a crate
rides its deck and an armed one sticks to the deck or the board (never to a wheel, which has no body). A part lifted
by the hero comes off: a wheel leaves the deck's wheels (it rides on the other three) and is a barrel of its own again. The deck the hero stands on is no blow (`rides`: the rolling-rock strike
would hurt its rider over 1.4 m/s). Its parts do not break. Other players are told of the parts as of any conjured
object, the board's joint as st 4 and each wheel on the deck's wheels as st 6 (a wheel to its own deck only; a peer
sets its copy's deck on wheels too); a peer may name 16
players' crates and carts at most (112 objects), the ones heard of longest ago making way.

The hand brake: the action key within 1.3 m of the board (level, from the hands, and 1.5 m up or down) puts it on or
lets it off, after everything else the key works there (`session.pull`, `Joints.brake`, `session.braked`): the
engine's hand brake on its four wheels (`WHEEL.hand`, 4000 N·m). The cart is made with it on where the land is dry and
steeper than 0.08 (`CART.hold`), and taking it in hand lets it off. With no brake, left facing down a slope it crept
1.5 m and stopped on 0.08, ran 104 m in 30 s (15.4 m/s and on) on 0.1 and 78 m in 18.8 s on 0.15; facing across one it
held on 0.2 (0.35 m) and went 2.66 m in 30 s on 0.25 (measured). The tests: made on a slope of 0.15 facing down it,
braked, it settled 0.036 m in 1 s, then went 0.0003 m in 10 s; the key 2.5 m off does nothing; let off, 21.02 m in 5 s
(8.44 m/s); braked again rolling, 0.0000 m in 5 s from 4 s on. In the game (headless Chrome, a steady slope of 0.15 210
m from the hero's start): made facing down it, braked, 0.0000 m in 3 s; the action key by its board let it off and it
rolled 7.94 m in 3 s (4.49 m/s); no page errors. On a slope of 0.225 (the seat's bench, 12 m from the spawn camp; three
runs, 2026-12-16): braked and awake, it crept 0.045 m/s, steady for 3 s and more; it slept in one run at 0.9 s, and
asleep it held. Mended since: parked.

Parked: held by the hand brake and going under 0.2 m/s (`WHEEL.rest`), the cart is joined to the world, free every way,
its going along the level held back by friction of 0.7 of its weight (`WHEEL.park`, `joinPark` in `world.ts`), times
the ground's friction under it over earth's, as its tyres grip. Up and down it is free, on its springs; pushed harder
it slides, and over 0.2 m/s it skids on its tyres alone. The engine's brake holds a wheel only while it moves: at rest
it pushes against the way the cart slides on each pass of the solver, each wheel taking back what it held when that
way turns, and its tyres' grip across is nothing under 1 mm/s or going along them (read from the slip angle).
Measured (the tests, on the seat bench's ground, a slope of 0.229, woken each frame as the game kept it awake): it
crept 206.2 mm in 3 s after 1 s, then 0.0 mm parked; at six headings on that slope, at most 0.2 mm in 4 s in steps of
1/60 s or of the game's 0.5 to 2 steps, turning at most 4.8 mrad in 8 s after settling (up to 41 mrad as it settled
on its wheels); made on a slope of 0.15, 0.0000 m in 10 s (0.0003 before). The frame of a braked cart kept awake:
180 to 182 µs parked, 185 to 192 unparked (medians of 480, three runs each, the tests running alongside). In the game
(`bun bench/physicsSync.ts --seat`, two players on that slope, runs 11 to 13): braked, the deck moved 0 mm in the second
it was weighed under a rider and 0 mm as they stood up, in every run.

Rulings (2026-11-30, the cart moved onto the engine's wheels):
- The four wheel objects stay (named, drawn, sent, lifted) and ride on the deck's engine wheels with no bodies. Cost: a
  wheel is not solid in the engine (a crate or stone passes through it; the deck and board still meet them, and the
  hero, whose own collision meets every object, stops against a wheel without pushing the cart by it); a wheel alone
  cannot be rewound or moved by a force.
- The brake is let off while the cart goes over 0.3 m/s with its wheels locked. The engine's brake locks a wheel turning
  too slowly to stop in a step (here under 0.22 m/s), and a locked wheel never turns again: the cart would skid on,
  braked as before, its wheels drawn still. Cost: under 0.22 m/s its wheels are locked (it holds on a gentle slope).
- The deck floats as with its wheels' wood: each wheel on its wheels adds its volume to the deck's buoyancy
  (`RockBodies.buoy`). Without it the deck alone, 512 kg of lift against 462 kg with the hero (the board stands above the water), tipped to 53° on the
  river and threw them in. Cost: the lift is at the deck's middle, not at its corners as four floating wheels' was.
- It is lighter, 392 kg (deck 320, board 72) against 562: the engine's wheels have no mass. Cost: a gust sends it less
  far than before (fewer bodies to blow), and a yank flung it at 23 m/s, hence the 20 m/s rule in "Hauling".
- A deck with no body (beyond this game's play, as another player's cart far off is) carries its wheels as they last
  lay on it (`Joints.ride`): only the deck is sent while it moves, and the wheels were put only from its engine wheels,
  so on the far player's screen they stayed where the cart was made (4.28 m behind in the check below). Cost: there they
  do not turn as it goes; at rest they sit about 0.06 m from where the owner's engine has them (the owner's sag on its
  springs, not sent).

Measured, the tests: shoved at 3 m/s it rolls 2.49 m, wheel 0 turning 8.07 rad (8.31 for the distance at 0.3 m); walked
into for 3 s it goes 4.30 m and 0.84 m more after the hero stops; a gust from 2 m behind sends it 6.46 m. (With hinged
wheels: 3.21 m; 4.23 m and 1.19 m; 16.41 m.)

Measured, the cost (`frame()` and the game's step of its rocks, the median of 300 frames, the 2nd and 3rd of three runs,
a script against the same tree with `HEAD`'s five physics files, two A/Bs): a cart at rest +11–13 µs a frame (hinged:
+8); hauled at 2.5 m/s +98–103 µs (hinged: +225); 7 engine bodies in all against 11.

Measured, the real game (`bun bench/physicsSync.ts --cart`, two players, land of slope 0.05 at most, 99 m from the
camp, the other player at the spawn, 3 runs): 6 parts on both screens, the deck 0.03–0.04 m from its place, the other
player's parts 0.057 m at most from this one's; walked into for 3 s the deck went 4.23–4.34 m, its parts 0.000 m against
it, the other player's parts 0.060–0.061 m from this one's. (Hinged, one run: 4.54 m, 0.000 m and 0.000 m.)

Not built: a harness (a horse draws it by a rope, "Hauling"), parts to build one's own from, the hand brake's lever
drawn. (Its seat: "The seat".) Design: `docs/superpowers/specs/2026-11-15-carts-design.md`.

### Hauling

Carts are drawn by people and beasts, never driven by themselves. Within 1.3 m of the board (from the hands, the
capsule's middle), the cart key takes it in hand, and pressed again lets go (`session.haul(hero)`, `session.hauling`,
`HAUL` in `physics/session.ts`); farther off it brings the cart as before. From the saddle (`hero.riding`) 3 m is
near enough, a horse's length, so the rider hitches it to the horse. Taken, its hand brake is let off.

On foot it is held by its shafts (`PhysicsWorld.joinHold`): the engine's six-axis joint at the hands' place, the board
its first body so its axes turn with the cart. Along the cart the hands' distance is held, so the hauler pulls it,
pushes it back, holds it back down a slope and stops it dead; up and down it is free; across it the hauler's body may
stand 0.3 m to either side of the shafts as the arms give (`SHAFT.aside`); and the cart is free to turn every way about
the hands but about the upright, where the engine's motor on the joint (`steerHold`: a spring of 2 MN·m/rad and 50
kN·m·s/rad, at most 1800 N·m, `SHAFT.grip`) turns it each frame toward the way the hauler faces, either end first, aimed
to come back under the hands 2 m ahead of them (`SHAFT.look`). Two shafts are drawn from the board's back to either
side of the hands (`drawShafts`), and no rope. From the saddle it is a rope: the engine's distance joint (`joinRope`, 0
to its length) from the hauler's capsule to the board's middle, as long as it was when taken (at least 0.6 m): walked
away from, the cart follows behind and turns after the hauler; walked into, it is pushed as before. The hauler walks at half the run's pace and does not sprint (`HAUL_PACE` in `combat/world.ts`,
with the key's few lines: "The game's wiring").

It lets go by itself when the hauler or the board is gone (the limp body, a remade cart), a part is in the hands, the
hands are 1.5 m past the rope's length from the board (put elsewhere), they go from it (by the shafts, to or from it)
faster than 20 m/s (how far they went in the frame from the board as the steps since left it; before the engine's
step: the rope holds its length, and would pass a yank on whole), the hauler mounts with the shafts in hand, or the
pull passes 6000 N on foot, 40000 N hitched to a horse, judged over about 0.3 s, each frame's pull counted at most twice
that (`session.haulForce`). The judging is why: setting off jerks the cart to
walking pace in one step, 35790 N for that step (measured), and the game's horse setting off into a canter pulls 15–16
kN for a second; past the limit it is wedged, or yanked faster than anyone walks.

Measured, the tests (`tests/physicsCart.test.ts`), on the engine's wheels, by the shafts: hauled 2.5 s at 2.5 m/s,
6.24 m, 2.50 m/s, the hands at most 0.77 m from the board, heading 0.001 rad off, upright 0.998, the pull 535 N; let go,
it rolls to a stop and stays. Round a quarter circle at 2 m/s it turned 74.9°, upright 0.998 (by the rope, 79.3°). Down
a slope of 0.15 at 1.25 m/s, the cart at 1.25 m/s; 2 s after the hauler stops 0.000 m/s, the hands 0.887 to 0.917 m from
the board (0.900 taken). Walked back toward it 2 s on level land, it went 2.48 m back before them, heading 0.001 rad off,
the hands 0.700 to 0.705 m from the board (0.703); then jostled 0.3 m aside in 0.25 s and pushed on 5 s, at most 0.113
rad off as it turned back under the hands, 0.004 at the end, the board 0.008 m across the hauler's way. Pushed round a
bend of 4 m at 1.25 m/s it turned 94.2°, upright at least 0.998. Hitched from the saddle, the horse
easing into a canter for 1.5 s: the cart at 8.43 m/s with it, upright 0.999, the pull at most 6195 N. Yanked at 40 m/s:
let go before the step, the deck at 0.01 m/s (hinged, let go after it: 11.95 m/s). In the game (the key, then forward
with sprint held for 2 s): the hero at 2.58 m/s, the cart 5.15 m along. By the shafts (headless Chrome, the slope of
0.15 above): made facing up it, braked; the cart key by its board took it in hand with the brake off, the hands 0.901 m
from the board; W 2 s down the slope, the cart 5.19 m (4.31 m/s at most); stood 2 s, 0.000 m/s and 0.250 m on; S 2 s
back up it, the cart 4.77 m and the hero 4.78 m, its heading -0.01 to 0.02 rad off with the hero 0.39 m off its line
after turning to push (free to turn about the hands, before the steering: 0.74 rad in those 2 s); the hands 0.896 to
0.955 m from the board; no page errors. Through a frame of 40, 50, 60, 80 or 100 ms (the 17th, the next 7 ms), empty
and with another player on its seat, it held: 6.28 to 6.43 m in 2.5 s at 2.5 m/s (before 2026-12-16 all but 50 ms let
go). Wedged fast (its deck made immovable), it let go after 0.25 s, the hands 0.70 m from the board (0.20 s before).

Measured, the cost (`frame()` and the game's step of its rocks, medians of frames, the median of 6 runs alternating): at
rest 26 µs, braked 26, hauled at 1.25 m/s by the rope 96, by the shafts 97.

Rulings (2026-12-04, the hand brake and the shafts):
- On foot by shafts, from the saddle by a rope. A rope only pulls: walked back toward the cart down a slope, it rolled
  on into the hauler. Cost: a rider's cart still runs into the horse down a slope; by the shafts a rush toward the cart
  lets go as a yank from it does (20 m/s).
- The hold is free across the cart by 0.3 m, and its turn about the upright is steered by the joint's motor toward the
  hauler's facing and back under the hands, at most 1800 N·m. Free to turn about the hands, a pushed cart turns away, as
  a trailer backed does: jostled 0.3 m aside it ended 0.61 rad off and turning, and in the game 0.74 rad in 2 s of S.
  Holding its heading with the hands pinned across needed more than 5 kN·m (9 held) and rolled the cart pushed round a
  bend of 4 m: a step aside pushes the board sideways at the hands' height, and the cart tips (about 1.7 kN there) before
  its tyres slide (about 3 kN; both estimated from its mass, track and tyres). Not held across at all, the twist alone
  could not swing four fixed wheels round that bend (14°, then let go). 300 N·m held every test on level land, not the
  game's push up a slope of 0.15 from 0.38 m aside (the engine puts the hold's push where the body stands, not on the
  shafts: 0.11 rad in 1.2 s and on); without aiming it back under the hands, 1800 N·m still let it go 0.06 rad in 0.9 s.
  Cost: the hauler may stand 0.3 m off the shafts' line; jostled aside it swings up to 0.11 rad to come back under the
  hands; pulled round a bend it turns 74.9° where the rope's cart turned 79.3°; the cart turns to the hauler's facing
  even as they stand and turn, dragged round on its tyres (inferred from the rule, not measured), and as they turn
  round past square to it its nearer end swaps: in the game S turns the hero round to push, and the cart twitches 0.03
  rad on earth and 0.18 rad on ice for 0.3 s, then settles under the hands (measured, "The ground").
- Made braked on dry land steeper than 0.08: there it ran off before the hero reached its board (above). Cost: a cart
  made across a slope of 0.08 to 0.2, where it would hold, is braked too.
- The brake is the action key by the board, after every other thing the key works there. Cost: by a lever, a millstone
  or a raft, the key works those first.

Rulings (2026-12-16, a long frame and the haul):
- A frame's pull counts at most twice the most (12 kN on foot, 80 kN hitched), and the rush is how far the hands went
  in the frame from the board as the steps since left it, not the change in their distance from frame to frame. Found
  with the seat in the game ("The seat", run 4): the shafts let go two frames after one of 45.6 ms. In the tests a
  frame of 40, 60, 80 or 100 ms let them go of an empty cart and a ridden one alike: the step after a long frame, or
  after one of no step, carries more than a step's walk and yanks the cart (7.8 to 44 kN for the step after one of
  50 ms, measured; 40 ms let go so), and the long frame's walk, which its own steps take up, was read the next frame as
  the hands rushing at the cart (0.15 to 0.25 m in a frame of 7 ms; 60 to 100 ms let go so). Cost: wedged fast, a cart
  lets go of its hauler after 0.25 s, not 0.20; a pull over 12 kN for a moment is not let go for (a yank faster than
  20 m/s still is, before the step).

Rulings (2026-12-16, parked):
- Held by a joint to the world with friction, not by the engine's brake. Tried first: the tyres' grip at full slip
  while braked cut the creep from 206.2 to 17.4 mm in 3 s, not out; more passes of the solver for the cart (40, 60 of
  the world's 20) moved it 0.4 to 70 mm in 4 s by its heading, no better than 20. Cost: parked, a cart is held by 0.7
  of its weight along the level whatever its wheels stand on (one lifted off the land still holds), and a rider's
  weight adds nothing to it; the joint's friction is the same along the world's x and z, a square not a circle.
- Parked only under 0.2 m/s, about where the engine's brake locks a wheel (0.22 m/s). Cost: braked while rolling, the
  last 0.2 m/s stops twice as hard as on its tyres alone (a few mm sooner).
- A cart parked asleep (a camp's wagon as it is made) sleeps on: the joint made would wake it. Found as a crate test
  of the sticky charge ("an armed crate sticks to three at most") failed: its four crates had lain 4 to 30 mm off, and
  whether three ended within 2 cm turned on the order the engine took its bodies in (one more body 2 km under, parked
  or not, failed it). They are laid 2 cm into it now, and all four touch. Cost: none known.

A steady slow frame (2026-12-17). Over 30 logged runs of the seat's bench (`--seat`), the hauler's median step was
88.7 to 90.2 mm in 5 and 44.8 to 45.1 mm in 25: the brake after the haul failed in all 4 of the 5 that tried it, and
took in all 25. With every frame held to 33 ms (`--frame=33`), the shafts let go in both runs: the judged pull 6077 and
6425 N, past the most, the hands 0.97 m from the board (0.9 held). The cart, its brake let off as it was taken, rolled
down the bench's slope with its rider, and the hero, hauling no more, ran on at the run's pace: 19.8 and 16.1 m from
the board when the bench pressed the action key, past its 1.3 m. (That the 4 failed so is inferred: a median step of
90 mm is a walk hauled at 30 frames a second, or the run's at 60.) Each frame moved the hero's capsule (and a horse's)
its whole way in the first of the frame's steps: in a frame of two it walked at twice its pace, then stood still, and a
cart held at the hands was yanked, then ran into them. Each capsule now goes an even part of the way left each step.
In the tests, hauled 3 s at 2.7 m/s with every frame 33.3 or 50 ms, empty or ridden: before, let go after 0.54 to
1.04 m (the judged pull up to 5341 N the frame before); now held, 8.09 m, at most 2089 N (2119 N at 60 frames a
second). In the game at 33 ms (3 runs) every check passed: hauled 10.43 to 11.83 m, the rider 0.0000 m off the seat in
both games; braked after it, the deck moved 0 mm when they stood up. At 60 frames a second (3 runs) the same, hauled
8.21 to 8.26 m. No page errors.

Rulings (2026-12-17, a steady slow frame):
- A capsule (the hero's, a walking foe's, a horse's) went its frame's way in even parts over the frame's steps, where
  the frame put it at its last (until 2026-12-18, below).

Uneven frames (2026-12-18). In 1 of 6 runs of the seat's bench since, at 60 frames a second, the shafts let go as the
hauler stopped: the judged pull 6189 N, the hands 0.987 m from the board, in a frame of 16.6 ms. The game's frames are
uneven, 0.5 to 3 of the engine's steps, and an even part of a frame's way in each of its steps is not the walker's pace:
a frame of 1.4 steps' time taken in one step walks it at 1.4 times its pace there. In the tests, walked at 2.8 m/s
over frames of 0.5 to 3 steps, its capsule's pace in a step was up to 2.78 m/s off; the seat bench's cart, ridden,
hauled at 2.8 m/s over such frames, was let go within 0.6 s (the judged pull 5304 to 5992 N, the engine's up to 82 kN
in a step); at a steady 60 or 30 frames a second it held. Each capsule now goes where its body was at each step's own
time: the steps run behind the frames by what is left over (under a step), so each of a frame's steps ends between the
last frame and this one, and the capsule is put on the way between their places, that far along (`advance` tells each
step's time, `along` places it). Measured (`tests/physicsHaulFrames.test.ts`): over frames of 0.5 to 2 steps its pace
in every step is the walker's (0.000 m/s off); hauled over frames of 0.5 to 3 steps the ridden cart is held, the judged
pull at most 2508 N (2075 at a steady 60, 1839 at 30). In the game (`--seat`, 2 runs as it ran, 1 with each frame held
to 33 ms): hauled 8.16, 8.18 and 10.60 m in 3 s, never let go, the board 0.88 to 0.89 m from the hero; every check
passed; no page errors.

Rulings (2026-12-18, uneven frames):
- A capsule goes where its body was at each step's own time, on its way from the last frame's place to this one's.
  Cost: it is behind where the game has the walker by what the engine has left over, under a step's walk (4.7 cm at
  2.8 m/s), so a push or a blow lands up to that much later; a horse's capsule still turns whole at the frame's first
  step.
- A frame longer than the engine takes (3 steps with what was left over) is still caught up in its steps, the capsule
  hurried: up to 27% over its pace, measured at 3.55 steps' time. Cost: a long frame still yanks what is held, that
  much; spread the catch-up over the frames after if it is seen to.

Not built: the horse's pace slowed by the load. (The others are told of the rope and the shafts, and of the hand brake:
"Others see it".)

### The seat

One player hauls, another rides (leftover B). A cart has one seat (`SEAT` in `session.ts`). The action key within 1.4 m
(level) of a deck's middle and nearer its middle than its board, the feet at most 1.2 m under the deck's top or 0.5 m
over it, sits the hero on the nearest free one in reach, on their own cart or another player's (`session.pull`, before
the hand brake; `session.seated`): their feet on the deck's top 0.3 m from its middle away from the board, facing the
board, the way a hauled cart goes. They are held there each frame (`driveSeats`, and again as the deck is stepped, where
it is drawn), `clinging` as a zipline's rider is: their own steps stand aside. Their engine capsule rides with the cart
and passes every part of it. The jump or the action key stands them up where they sat, falling on as the deck moved
(`letGo`), not again for 0.5 s. The deck gone, tipped till its up is under 0.5, or put 2 m off in a frame lets them go
where they were (another player's deck may go further, as far as it went since its word before: "A late word"); so does
the game putting them elsewhere (a respawn, a portal: `placeHero` lets go of what they held), a horse mounted, or the
hero thrown limp. Sat, the cart key and the haul do nothing.

The owner's game bears each rider's 70 kg on the deck where they sit (`HERO_MASS`, as the hero's on a rocking stone),
waking it only as a rider comes or goes: it may sleep under them, as a crate under the hero. Another player's cart
follows its owner's word, which carries its sag; nothing is pressed on it there.

The others are told (`SAY.seat`, 20, "Others see it"). A game told finds the rider's body among its walkers within
0.5 m of where they sat, waiting up to 3 s, and holds it on its own copy of the seat each frame till told they stood up
or the body is gone (they left, or lie limp). A seat told of is taken.

Measured, the tests (`tests/physicsCart.test.ts`; the shoves in frames of 0.5 to 3 engine steps, as the game's):
- sat on and shoved at 3 m/s, the cart went 2.48 m, the rider 0.0000 m off the seat; another player told sat on it,
  2.46 m and 0.0000 m;
- the deck 12.7 mm lower sat on, 0.2 mm from where it was after they stood up and went 3 m off;
- braked on a slope of 0.15 with a rider: 0.0 mm in 3 s after 1 s, asleep, 13.7 mm lower; stood up, 12.6 mm up and
  1.2 mm on, asleep again. Pressed awake each step, as first built, it crept 18.6 mm in those 3 s;
- their word first, as in the game, then their body shown coming onto the seat in 4 frames: the cart moved 2.7 mm.

In the game (`bun bench/physicsSync.ts --seat`, two players; runs 1 to 4, before the deck was let sleep under its rider;
from run 3 the cart made 12 m from the spawn camp facing it, and braked while weighed): the rider sat with the action
key in every run, 0.0000 m off the seat in their own game, facing the board 0.000 rad off, and the owner's game found
their body and held it 0.0000 m off its seat; the jump key stood them up, and the owner's game let them be. Hauled 3 s,
the cart went 8.20 m (run 3) and 5.09 m (run 4), the rider 0.0000 m off the seat in both games, read in one go (read one
after the other, frames apart, it showed 0.05 m). In run 4 the shafts let go 0.3 s in, two frames after one of 45.6 ms,
and the cart rolled to a stop as the hauler walked on: the haul's judging of a long frame, mended since ("Hauling", the
rulings of 2026-12-16), not run in the game since. In the owner's game they went with the deck frame for frame (a median
of 44.9 mm a frame, at most 46.3, in run 3); in their own game their copy of the cart snapped to its owner's word as it
came, by up to 0.25 m (run 3) and 0.31 m (run 4) in a frame, and they with it. Braked (runs 3 and 4), the cart crept
under the rider, 180 and 181 mm while it was weighed (run 2's 113 mm was unbraked, on a slope): the rider's game taking
it over and the hand brake's creep, both below. No page errors.

Runs 6 and 7 (the deck let sleep, the haul's long frames mended): the owner's braked cart jumped up to 238 mm in a
frame, and the shafts let go 0.6 s into the haul. The rider's game had taken the cart over: its copy there had slept out
of its owner's word (so was no puppet), woke as they sat, and was told to the others as moving, as a game's own rock is;
the owner's game put its own cart back to that word ten times a second. Mended (`sends`: a game never tells of another
player's cart its hero sits on). Runs 8 to 10: the owner's game heard nothing of its cart from the rider but their two
seat words. The rider sat, 0.0000 m off in both games (run 8: 0.0125 m in their own, read between a word that moved
their copy and the frame that holds them on it); hauled 3 s, the cart went 9.02, 10.93 and 9.71 m, the rider 0.0000 m
off the seat in both games; stood up, the owner's game let them be. Weighed braked, the deck sat 16.2 mm lower and moved
15 mm in run 9, where it had slept before they sat. In runs 8 and 10 it never slept: on the bench's ground, a slope of
0.225, the hand brake held only asleep (mended since: parked, "Carts"), and awake the cart crept 0.045 m/s, as much
before they sat as after (run 10), 408 and 331 mm in the second it was weighed. In run 9 the bench's brake after the
haul did not take (found since: "Hauling", a steady slow frame). No page errors.

Runs 11 to 13 (the cart parked): every check passed. Braked, the deck sat 12.8, 12.9 and 12.9 mm lower under the rider
and moved 0 mm while weighed; stood up, it rose 11.5, 12.1 and 12.4 mm and moved 0 mm, braked again; hauled 3 s it went
8.61, 9.16 and 9.26 m, the rider 0.0000 m off the seat in both games. No page errors.

Measured, the cost (`frame()` and the game's step of its rocks, a cart at rest on level ground, the median of 300
frames, three runs in turn, the first of all warming up): no rider 47.5, 33.1, 31.9 µs; the hero sat 41.6, 34.9, 32.2;
another player told 37.6, 35.6, 31.9: within the noise.

Rulings (2026-12-16, the seat):
- The rider faces the board, in the deck's back half: a hauled cart goes board first, the hauler ahead of them. Cost:
  pushed, they ride backward; the board as a backrest (the first design) is one constant and a sign away.
- Held as a zipline's rider (`clinging`), which the game's pieces already stand aside for. Cost: no rolling rock strikes
  a seated rider (combat/world.ts lets none strike a clinging hero; since H, below, they are struck), and standing up
  sounds as letting go of a trolley does; both are the game's lines.
- The key beside the deck, nearer its middle than its board, sits; by the board it is the brake. Cost: beside the deck's
  middle the key no longer sets the brake, as it did within 1.3 m of the board.
- A capsule passes every part of the cart it stands or sits on, not its deck alone: put once a frame and still for the
  frame's other steps, the rider's was struck by its own board in frames of 2 or 3 steps (shoved at 3 m/s, 0.36 m in
  place of 2.48). Cost: a walker on a deck is not struck by its board or wheels, however fast.
- The deck may sleep under its rider: woken as one comes or goes, not each step (braked on a slope a cart held only
  asleep, till it was parked: "Carts"). Cost: asleep, a rider who leans or turns does not stir it; it bears their weight
  again as anything wakes it.
- A told rider is found by where they sat (the word has no sender): the nearest walker within 0.5 m, within 3 s. Cost:
  two players who sit on one seat within a word's way of each other both sit there. (One who joins later was not told,
  the relay keeping no seats; since leftover J they are, and found by the seat as it is here too: "Rides others see".)
- A game never tells of another player's cart its hero sits on, though its copy moves there (`sends`). Cost: a copy
  knocked by what only the rider's game has (a stone they threw) goes where the owner's does not, till the next word.
- The rider is drawn standing on the seat: the rig has no sitting pose (`hero/rig.ts`, the owner's to change). Cost:
  until it has one, a rider stands. (Since G, below, they sit.)

The hint (leftover O): beside a free seat the HUD's prompt says `E Sit`, and sat, `E Stand up` (the engine's prompt,
`engineCore.ts`, shown with the whole HUD as every prompt is). The session says whether the key would sit the hero now
(`canSit`: sit's own tests, split out as `freeSeat`, so the two cannot differ); the prompt asks it while the hero is
idle on the ground and not surfing, as the key's own branch does (`combat/world.ts`), after a pickup's prompt and
before a rock's, in the order the key takes them.

Measured (`tests/physicsCart.test.ts`): on a grid round the cart (0.4 m apart, 2.4 m out each way, 117 spots) the key
sat the hero at 22 and not at 95, and `canSit` said otherwise at none; sat, false; just stood up, false, and true once
`SEAT.again` (0.5 s) had passed. `canSit` 0.136 µs a call beside the seat, 0.115 µs 3 m off (medians of 9 × 10,000).
In the game (`bun bench/physicsSync.ts --seat`, the whole HUD on, 2 runs): the owner behind the board, where the key
is the brake, no prompt (since 2026-12-18 it names the brake, below); the rider beside the deck `E|Sit`, sat `E|Stand up`, stood up `E|Sit` (the seat free again);
every other seat check as before; no page errors.

Rulings (2026-12-17, the hint):
- `canSit` asks the seat alone, not what the key tries before it (`pull`: a bridge's lever, a sluice, a lift's clutch,
  a hoist, a trolley, a swing, a ferry, a raft's pole, a trebuchet). Cost: beside one of those and a seat at once the
  hint says Sit and the key works the other; they are seldom by a cart.
- The prompt goes in the key's order: carried, Stand up, a pickup, Sit, Lift or Push. Cost: with a pickup in reach the
  prompt names the pickup, though the key takes it and, by the code's order, sits them too (not tried).
- The key is named E, as the game's other prompts name it. Cost: rebound, the hint still says E (as theirs do).
- Stand up names the action key; the jump key stands them up too, unnamed. Cost: none seen; the prompt has room for one.

The brake and the haul (2026-12-18): by its board the prompt names the action key's brake, `E|Set the brake` or
`E|Let off the brake`, with `'  Haul` beside it when the cart key would take the cart (`'`, Quote, its own key); the
cart in hand, `'|Let go`; by a camp wagon's pole or a mine cart's end, `'|Haul`, last, when no other key is named. The
session says so as for the seat: `canBrake` is the brake's own test of reach, which `pull` now asks, and `canHaul` the
haul's own search (`haulTarget`, which returns the taking, done only by `haul`), so a hint and its key cannot differ.
Measured (`tests/physicsHints.test.ts`): by the board both true, the key setting and letting off the brake; 2.5 m
behind it, neither; in hand, `canHaul` true and the key lets go; by a camp wagon's pole, false until the hero's body is
made there, then true, `canBrake` false. `canHaul` 0.177 µs a call by the board, 0.154 µs out of reach; `canBrake`
0.025 µs (medians of 9 × 10,000). In the game (`--seat`, 1 run): by the board, its brake set,
`E|Let off the brake  ·  '  Haul`; the cart in hand, `'|Let go`; every other check as before; no page errors. The
prompt's lines are in `engineCore.ts`, left uncommitted with the owner's work there.

Rulings (2026-12-18, the brake's and the haul's hints):
- The brake's hint comes after Sit and before a rock's, where `pull` reaches it, the haul named beside it; the lone
  haul last, after the shield's. Cost: guarding by a wagon's pole, the prompt says Shield surf, not Haul.
- Hauling, the prompt is Let go before all but a carried thing and the horse's, a colossus's and a flurry's. Cost: a
  pickup in reach while hauling is not named (the action key still takes it).
- The cart key is named `'`, its default. Cost: rebound, the hint still says `'` (as E for the action key).

Not built: a puppet's corrections eased in (a rider on another's cart is snapped with
it). (The seat kept for a player who joins later is built: leftover J, "Rides others see".)

#### Sitting

Leftover G (2026-12-17). The seat sets `HeroState.seated` (`hero/locomotion.ts`; `placeHero` clears it, as it clears
`clinging`), and the rig sits them (`poseSit`, `hero/rig.ts`, a ninth pose cross-faded as the others are). The hips are
0.14 m over the deck and 0.05 m back, the spine leaning 0.12 rad back, the feet flat 0.55 m ahead and 0.16 m apart, the
knees up and the hands on the knees. Their snapshot carries it (a flag bit, `SEATED`, `net/remoteHeroes.ts`), so the
others draw them sitting too.

Measured, the tests (`tests/physicsCart.test.ts`): sat, the hips 0.14 m over the deck, the chest 0.51 m, the knee 0.38
m up; the foot 0.55 m ahead and 0.07 m up, the hand 0.07 m from the knee. Stood up, the hips 0.93 m over their feet.
Drawn for the others from their snapshots: 0.14 m sat, 0.90 m stood up.

In the game (`--seat`, 6 runs): seated in the rider's game and drawn so in the owner's, the hips 0.14 m over the deck in
both; stood up, 0.90 m in both, every run. The rider's camera (`bench/out/seat-sit-rider.png`) shows them on the deck,
knees up. Older checks failed in two runs. In the first the rider was let go during the haul (and so the stood-up check
failed too): their game's copy of the cart moved 3.13 m in one frame, past `SEAT.jump` (2 m), which lets a rider go
(inferred: its owner's word came late; the GPU was 92 % busy with another program; mended since: "A late word"). In the
third the bench's brake after the haul did not take, as in run 9 of the seat's own (found since: "Hauling", a
steady slow frame).

#### Struck while sat

Leftover H (2026-12-17). What flies or rolls at a seated rider strikes them as it would one standing: combat/world.ts
lets off a clinging hero on a rope, not on a seat. The cart they sit on still never does (`rides`). A knock leaves them
on the seat: it holds them, and the knock's push is undone the next frame. A heavy blow throws them limp, which lets
them go. Sat, their engine capsule is 0.8 m lower (`SEAT.low`): its top 1.1 m over the deck, 0.25 m over the seated
head as the standing one is over a standing head; its foot under the deck, which it passes. The game's path check for
other players' objects (which pass through the capsule) judges the seated body's height the same way.

Measured, the tests (`tests/physicsCart.test.ts`; a 0.8 m crate thrown at a seated rider from their left, level at its
highest as it meets them):
- its middle 0.5 m over their feet: at 8 m/s thrown limp off the seat, 2 quarters lost; at 4 m/s a knock, 1 quarter,
  still on the seat 0.0000 m off it;
- its middle 1.7 m over their feet, 8 m/s: it passed, nothing lost. With the capsule standing: thrown off, 2 lost;
- another player's crate streamed at 8 m/s: at their middle, thrown off, 2 lost; its middle 2 m over their feet, it
  passed. Judged as one standing: a knock, 1 lost;
- before H, in every case: nothing, nothing lost.

In the game (`--seat`, 3 runs; sat again, this player's crate thrown at them in their own game as the tests throw it):
at 4 m/s a knock, 1 quarter lost, still seated; at 8 m/s thrown off, 2, 2 and 3 quarters lost, and the owner's game let
their body go. No page errors.

Rulings (2026-12-17, sitting and struck):
- They sit on the deck's boards, knees up and feet flat before them: the seat is the deck's top, with no bench. Cost:
  their legs take 0.6 m of the deck toward the board; a crate there would be in them (not tried).
- The others are told by a flag in the hero's snapshot, as surfing is, not by the seat's word. Cost: one more flag bit.
- Struck as one standing, by the same rules; a knock leaves them sat. Cost: only a heavy blow unseats them.
- The capsule sat is the standing one moved 0.8 m down, not a shorter one (one capsule a body, moved, never remade).
  Cost: its foot goes 0.7 m under the deck's top; the cart is passed, but a crate under the deck would be pushed.
- The path check's seated body (0.25 m under to 0.6 m over the hero's root) is the engine capsule's axis, as the
  standing one's is. Cost: it reaches as far over the head as standing (0.4 m and the object's corner), so a crate's
  middle up to about 2 m over a seated rider's feet still strikes.

Cost: not measured. The rig poses the ninth pose only while its weight is over 0.001 (sat, or sitting down or standing
up); else one comparison. The capsule is moved as before, 0.8 m lower while sat.

#### A late word

Found by the sitting's game check (2026-12-17). A rider on another player's cart is held on their own game's copy of
it, which their game steps between its owner's words. A word come late puts the copy where the cart went meanwhile, at
once: in one run 3.13 m in a frame, past `SEAT.jump` (2 m), and the rider was let go. Now such a deck may go further at
the next hold, as far as the cart could have gone since its word before, at the faster of its speed in this game and as
told (`slack` and `told` on the seat, set as the word comes). A cart at rest told it is far off, or one put far a frame
after a word, still lets the rider go.

Measured, the tests (`tests/physicsCart.test.ts`; hauled at 3.5 m/s and told each frame, then no word for 0.9 s, and the
next word put its copy 3 m on): before, the rider was let go 3.00 m off the seat; now held, 0.0000 m off. Told a frame
later that it was 3 m further and still: let go where they were (0.000 m). Put 20 m off at rest 4 s after a word: let
go, as before.

In the game (`--seat`, 3 runs, the GPU 16 % busy beforehand): every check passed; hauled 8.91, 8.35 and 8.27 m in 3 s,
the rider 0.0000 m off the seat in both games. No word came late enough to need it: the rider's copy of the deck went
at most 0.26, 0.42 and 0.48 m in a step. Not seen in the game, then: only the test makes a late word.

Ruling (2026-12-17): the jump allowed grows with the time since the deck's word before, at the cart's own speed (here or
as told), not a runner's. Cost: a cart hauled off and stopped again within one late word (both speeds near 0) still
lets its rider go; and a word 1 s late lets a cart hauled at 3.5 m/s go 5.5 m at once with its rider, so one put
elsewhere within that reach of it carries them.

## Wagons

A four-wheeled wagon stands by each camp (`physics/wagons.ts`): a bed with sides, end boards and a pole, 207 kg of
oak, on the engine's wheels. Like the cart, it is drawn by people and beasts only: it has no engine.

**Wheels.** `PhysicsWorld.addWheels(h, wheels)` sets a body on wheels: the engine's wheeled vehicle
(`VehicleConstraint`, `WheeledVehicleController`) with its engine's torque at 0 and no differential, so nothing drives
it. Each wheel is sprung down from its place by 0.05–0.2 m (4 Hz, damped 0.7 of critical) and meets the ground by a
cylinder cast; its tyre grips (it rolls on, it does not slide sideways), as the ground under it does ("The ground").
`drive(h, steer, brake, hand)` turns the wheels that steer (+1 turns the front toward the body's +x), brakes (up to 1500
N·m a wheel) and holds by the hand brake (up to 4000 N·m). `wheel(h, i, out)` gives a wheel's middle and turn for
drawing. The wheels go with the body.
Tests: `tests/physicsVehicle.test.ts`.

**Where.** 11 m from the fire (outside the camp's ring of crates), square across the way to it, on land gentler than
0.35, dry, and 3.2 m clear of trunks, boulders and ruins' stone (8 ways round from a hashed one; none fits, no wagon).
It is in play while the land's window holds its place, within 40 m of the hero, and appears leaning on the land under
its wheels; the window leaving it takes it out.

**Hauling.** The cart key within 1.3 m of its pole's end (3 m from the saddle) takes it in hand or hitches it to the
horse, as "Hauling" does the cart (the cart's board is asked first): the same rope, limits and pace. While hauled its
brakes are off and its front wheels turn toward the hauler from the front axle, up to 0.6 rad; otherwise its hand
brake is on. The hero's body shoves it (`admit`), as it does a pot. While it moves, the trunks, boulders and stone
round it are made bodies (`Obstacles.near`), as round a moving crate.

Rulings:
- A new wagon, not the hand cart moved onto wheels: the cart's parts are each sent to the other players, lifted, stuck,
  rewound and floated as one body each, and the engine's wheels are not bodies; moving it means rebuilding each of
  those, the other players' copies with them. Cost: two carts; the hand cart still rolls off a slope. (The hand cart
  was moved onto the engine's wheels after all, 2026-11-30: "Carts".)
- Its front wheels steer themselves toward whoever hauls it (no one steers a wagon but by its pole). Cost: hauled
  from behind it goes full lock.
- The hand brake is on whenever no one hauls it. Cost: walked into, a braked wagon is shoved skidding (the hero's body
  cannot be stopped), as no real one would be.
- Asleep, its wheels are not cast for the ground (`SetNumStepsBetweenCollisionTestInactive(0)`; the engine casts them
  every step): parked, it cost 40 µs a frame more than none before that, about 17 µs after.

Measured, `tests/physicsVehicle.test.ts` (a 480 kg bed on four 0.4 m wheels, gravity 9.81): at rest on its springs,
its wheels' middles 0.400 m up; pushed at 3 m/s it rolled 5.42 m in 2 s, braked 0.60 m; pushed sideways at 3 m/s it
stopped in 0.60 m; on a slope of 0.25 rad the hand brake held it to 0.001 m in 2 s, let off it rolled 4.37 m; steered
full from 3 m/s for 2 s it turned 68.5°, its front axles 34.4° off the bed's, its back ones 0°; a wheel turned 4.48 rad
for 1.86 m (4.64 rolling true); 200 made and removed left the heap as it was.

Measured, `tests/physicsWagons.test.ts` (the spawn camp's wagon, on land of slope 0.331): it stood 3 s still to
0.0000 m, leaning with the land (when it appeared level it lurched 0.075 m onto the slope); hauled 3 s at 2 m/s it went
5.85 m, heading 0.035 rad off, the rope's pull 857 N; round a quarter circle of 4 m it turned 64.3° (the cart 79.1°);
let go, it moved 0.011 m in 2 s; hitched, the horse easing into a canter of 8 m/s, it went 8.95 m/s with it (it runs
up on the slack rope and is caught: the pull reads 0 at times, about 2 kN while gathering speed); walked into from
behind at 1.5 m/s for 2 s it went 2.15 m. A throwaway script, the spawn camp, 4 runs alternating with the wagon left
out: a session frame took 116–138 µs hauling it at 2 m/s against 49–63, and 68–84 µs with it parked against 51–81.

Not built: a wagon walked into, told to the others (a hauled one is: "Others see it"); the hero riding in it;
a load (crates on its bed are not checked); shafts and a horse between them (the horse draws it by the rope); the
pole dropping to the ground unhitched; its wheels drawn as wheels (barrels); the horse slowed by it; water (it rolls
along the bottom); foes pushing it. Not checked: its wheels meeting a hero's body or a sensor (the cast meets what a
moving body meets).

## Motors

A hinge can be driven (`PhysicsWorld`): `motor(j, speed, torque)` turns it at `speed` rad/s with at most `torque` N·m,
`motorTo(j, angle, torque)` turns it to an angle and holds it there (a spring of 2 Hz, critically damped), `angle(j)` is
where it stands (NaN for a joint that is gone, on which the others do nothing). A torque of 0 turns the motor off and
the hinge's friction holds it again. A driven hinge keeps its two bodies awake; turned off, they may sleep (the sleep
flag is set only when it changes: setting it resets the engine's sleep timer). `addTorque(h, x, y, z)` turns a body
for the next step. `Joints.joint(a, b)` is the engine's joint between two objects, or -1. Gates, drawbridges, lifts
and water wheels turn on them; the cart no longer does (it is hauled, "Hauling").

Measured, the tests (`tests/physicsMotors.test.ts`): a wheel on a hinge, 6 rad/s at 20 N·m: 6.00 rad/s after 1 s and
after 2; off, 0.000 rad/s 4 s later; half a second at 0.5 N·m against 5 N·m: 0.10 rad/s against 0.98; to 90°: at
90.0°, 0.000 rad/s.

## Springs

`PhysicsWorld.joinSpring(a, b, p1, p2, len, stiffness, damping)` is the engine's distance joint with soft limits, both
at `len`, in its stiffness-and-damping mode. It is a spring between a world point on a and one on b (a = −1: the
world) that pulls when longer than `len` and pushes when shorter, with `stiffness` N/m, slowed by `damping` N·s/m.
`unjoin` and `joined` work on it as on any joint.

Measured (tests/physicsSpring.test.ts), an 8 kg box hung on 1000 N/m:

- it hung 0.0782 m below the spring's length (mg/k 0.0785);
- undamped, it bounced with a period of 0.5667 s (2π√(m/k) 0.5620);
- squeezed 0.3 m short, it was pushed back out at 0.60 m/s after one step;
- damped critically (2√(km)), it stopped without passing its rest by more than 0.3 mm.

A pin (`Joints.pin`) can carry springs (`Pin.springs`): each is joined again with its pin whenever the object gets a
new engine body, at its length when the object is where it was pinned, and drawn as a rope (`Joints.strands`).

## Gates

A ruin whose front row of pillars (its 0.6 m-square boxes at −v in the site's frame) has two standing side by side
(over 5 m tall) has a gate between them, the pair nearest its middle: two wooden leaves, each 2.8 m tall, 0.15 m thick
and half the gap between the pillars' faces less 0.1 m at its post and 0.02 m at the middle, standing 0.05 m over the
platform. Each hangs on its pillar side and swings ±1.5 rad either way (in or out), with a cart wheel's friction (40
N·m); walking into one swings it open, as the hero pushes a crate (`session.ts`'s shove, nothing new).

- Made by `Props` (`physics/props.ts`, `GATE`), as the camps' crates are: loaded with the ruins within 16 m of the
  props' reach, named ix = `GATE.from` (262144) + the ruin's cell x, iz = its cell z · 2 + the leaf (0 or 1), so
  another player names the same leaf from the seed (`ofCell`). Not liftable (`stoneClass` 0), not breakable (0.9 m, over
  the crate's 0.8).
- **Closers.** Each leaf has two springs (`GATE.springs`, see "Springs"). Each runs from 0.3 m behind the leaf's post
  and 0.4 m out from the gate's line, one each side, to 1 m along the leaf at half its height: 20 kN/m and 25 kN·s/m,
  1.36 m at rest (the leaf shut). Swung either way, one spring stretches and the other squeezes, so the leaf is pushed
  back shut. Both are drawn as ropes.
- The hinge is to the world: `joinHingeAt(-1, b, …)` joins b to the engine's fixed body (`PhysicsWorld.constrain`), and
  `Joints.pin(b, p)` keeps it, as it keeps pairs: a leaf that gets a new engine body (back in play) is pinned again, with
  its limits taken from how far it has already swung (its twist about the axis since it was made). Pins are not pairs:
  not in `count`, `group` or `forget`.
- A body is made before the frame's engine steps and pinned after them (`Joints.sweep`), so it falls through that
  frame's steps unpinned: a pin keeps its point in the body's own frame as the body was when pinned, and the body is
  hung back on it, as it is turned, each time the hinge is joined. Joined where it had fallen, a water wheel under the
  game's frames (0.5 to 3 steps each) hung 18.4 mm off its axle and swung faster and slower each turn; geared to a
  millstone it turned 2.4 to 3.3 rad/s on a river that eases it toward 1.47, and its sluice shut did not stop it.
  Now within 1.2 mm. A slider's body is not hung back (it may slide along its axis; across it, it falls too little).

Measured, the tests (`tests/physicsGates.test.ts`, the ruin 416 m from the spawn, front pillars at u = −10.1 (broken),
−3.4, 3.4, 10.1): two leaves 2.68 m wide; after 4 s untouched they rest 0.006 m under where they were made, upright
(tilt 0.0000); walked into at 4 m/s for 1.5 s, a leaf swung 1.504 rad (to its limit) and its hinged edge moved 0.008
m. A ruin 3 km off with no two standing front pillars side by side has none. Not run in the real game (no bench).
That was before the closers: now walked into the same way, a leaf swings 1.15 rad and the hero gets 1.59 m past its
line (1.84 m with no springs). Left alone, it is back within 0.05 rad of shut after 3.3 s, passes shut by 0.012 rad at
most, and rests 0.012 rad open (the hinge's friction). Pushed from inside the ruin it shuts the same way. Stiffer
closers, 60 kN/m, kept the hero out (0.69 m past, stuck pushing); 60 kN/m at 20 kN·s/m swung 0.26 rad past shut. A
session frame while a leaf swings shut took 87–88 µs at the median, against 47 µs with the same leaf left open and
still (two runs each, one machine): most of that is the leaf moving at all, not the springs' own share, which was not
measured apart.

Not built: a closer's spring drawn as a spring (it is a straight rope, hung in the air beside the pillar); a lock or a bar; foes and gates untested (foes shove props, so they would likely swing a leaf); the gate drawn as planks
(it is a stretched crate, kind 8); gates on the portal's ring or the sky ruins.

## Drawbridges

A ruin whose platform's −u end stands 0.8–1.9 m over the land 2.6 m out (and that land over the water) has a
drawbridge there: a deck 0.2 m thick, 3 m long and 2.4 m wide standing on the end at v = 0, hinged to the world along
its outer foot (the site's v axis), and a lever post (0.12 × 1 × 0.12 m) on the platform 0.8 m in and 1.8 m to −v,
hinged at its foot about the same axis. Up, each leans 0.02 rad inward onto its lower limit (friction 40 N·m and the
limit hold it; upright on the hinge it would fall either way). The action key within 1.6 m of the lever (and 1.5 m of
its height) pulls it: `PhysicsSession.pull`, called from combat's idle action key before a lift. The deck is then
lowered by its hinge's motor (`motorTo`) to π/2 + asin(drop / 3), its outer face on the land; the lever to +0.45. Again,
and both go back up. A part is let go (motor off) once within 0.03 rad of where it is driven, or 3 s after the pull,
so friction and the limit, or the land, hold it and it sleeps; a motor left on keeps its body awake.

- Made by `Props` (`DRAW`), as the gates are: named ix = `DRAW.from` (393216) + the ruin's cell x, iz = its cell z · 2
  + 0 (deck) or 1 (lever), pinned by `Joints.pin` (its upper limit the lowered angle + 0.3, so the land, not the hinge,
  stops it). `Joints.pinned(b)` gives the live joint and its twist when joined, so the session drives the motor to the
  angle from the pin's own zero. A sky island's ruin stands far over the land below it, so never in the drop: none there.
- Not liftable: `stoneClass` is 0 for DRAW names (the lever is small enough to take otherwise).
- Torque: the body's mass · g · its length (twice what lifting it from flat takes).

Measured, the tests (`tests/physicsBridges.test.ts`, the ruin 3.1 km from the spawn, drop 1.02 m): pulled, the deck
was down (tilt 1.92 rad) by 0.5 s, its far end's middle 0.14 m over the land (half its thickness is 0.1), the lever at
0.45, both asleep by 1 s; its middle is a floor `collideRocks` stands the hero on. Pulled again it was up (tilt 0.020,
its middle 0.13 m in from the end) by 1 s and asleep by 2 s. The ruin 418 m from the spawn (drop 0.29 m) has none. Not
run in the real game (no bench).

Not built: a slower, heavier lowering (the motor brings it down in under 0.5 s); the deck drawn as
planks and the lever as a lever (stretched crates, kind 8); drawbridges on the sky ruins; foes using a lowered deck.

## Pressure plates

The engine's sensors: `PhysicsWorld.addSensor(hx, hy, hz, x, y, z, q…)`, a box that holds nothing up and feels what is
in it; `touching(h)` is the set of handles in it as of the last step. Its own object layer (`LAYER.SENSOR`) meets the
moving bodies and the actors' capsules, not the land or static boxes. It is kinematic, never asleep, with
`mCollideKinematicVsNonDynamic`: a static or sleeping sensor feels only bodies awake, and this one must feel a crate at
rest and a kinematic capsule. The listener keeps the sets: a contact begun adds, a contact removed takes out (it names
only engine ids, so the world keeps a handle per id), `remove()` takes the body out of every set. A sensor's contacts
are not in `contacts` nor `blows`, and `admit` is not asked of them.

A drawbridge's plate: a slab 0.9 × 0.08 × 0.9 m (a flat crate, kind 8; about 65 kg) on the land 1.5 m past the
platform's −u end and 2.3 m to +v, beside where the deck comes down and clear of it (the lever is at −v), level on the
highest land under its corners; only where that land is 0.3 m over the water and its slope ≤ 0.5. Pinned where it lies
(a y hinge of ±0.001 rad), so weight does not shove it. Named ix = `PLATE.from` (`DRAW.from` + 32768) + the ruin's cell
x, iz = its cell z; `stoneClass` is 0 for it (a DRAW name). Each frame the session keeps a sensor over each plate in
play (0.9 × 0.3 × 0.9 m, from 0.05 m under its top to 0.25 over), remade when the plate's handle changes. Weight coming
onto it (an actor's capsule, or an object of 40 kg or more that is not the plate) lowers the deck as a pull does. It
only lowers: the lever raises it again, weight or not, and weight held on it does nothing more.

Measured (`tests/physicsPlates.test.ts`, the drawbridge ruin of physicsBridges): a 0.4 m box dropped through a sensor
onto a floor is felt there at rest and asleep, and not once removed; a capsule walked in is felt at 0.4 m off the
middle, not at 1 m, going in and coming out. At the ruin, the hero standing on the plate, and a 0.8 m crate dropped on it, each lowered the
deck within 240 frames (its upright −0.339: past flat, down the slope); a 0.2 m crate (about 8 kg) and the hero standing
2.5 m off did not; the lever raised the deck again with the crate still on the plate. Not run in the real game (no bench).

Not built: a held drawbridge plate (the deck raised again as the weight leaves: a deck rising under the hero would
fling them; a portcullis's plate is held, below); the plate sinking under weight (a slider joint with a spring); other
players told (as a pull); the plate drawn as a stone slab (a flat crate).

## Portcullises

The engine's slider joint: `PhysicsWorld.joinSliderAt(a, b, ax, ay, az, lo, hi, friction)` lets b move along the axis
through its centre of mass and nothing else (no sideways, no turning), from `lo` to `hi` m of where it is (a = -1: to
the world). The motor helpers drive it as they drive a hinge, in m and N: `motor(j, m/s, N)`, `motorTo(j, m, N)`,
`angle(j)` its place in m. Its motor's spring is 15 Hz, not the engine's 2: at 2 a 200 kg slab held up sags 0.14 m
under its weight (Jolt clamps the target to the limits, so aiming past it does not help). `Pin.slide` makes
`Joints.pin` join a slider, its limits taken from how far the body already slid along the axis (as a hinge's from its
twist).

Half the ruins that would have a gate (`hash01` of the cell < `PORT.share`, 0.5) have a portcullis there instead of
leaves: a slab as wide as the gap between the pillars' faces less 0.1 m, 2.8 m tall and 0.15 m thick, standing 0.05 m
over the platform, on a slider to the world straight up from 0 to `PORT.lift` (2.4 m); and a plate (the drawbridge
plate's slab) on the platform 1.5 m behind it, in line, pinned where it lies. Weight on the plate (the drawbridge
plate's rule: an actor's capsule, or an object of 40 kg or more) raises the portcullis by its motor (`motorTo` the
top, with 2 · its mass · g, `PhysicsSession.liftPorts`); weight gone, the motor is turned off and it drops back onto
its low limit. Held, not latched: it is down unless something stands on the plate.

- Made by `Props` (`PORT`), named ix = `PORT.from` (327680) + the ruin's cell x, iz = its cell z · 2 + 0 (the
  portcullis) or 1 (the plate). `stoneClass` is 0 for both (it is for every name from `PORT.from` to `DRAW.to`).

Measured, the tests (`tests/physicsPortcullis.test.ts`, the ruin at (22930, 23156); the gated ruin of physicsGates
keeps its leaves): a 200 kg slab on a slider shoved 4000 × 3000 N sideways for 1 s stays within 0.01 m of its line,
upright (≥ 0.9999), at its low limit; driven to 1.5 m with 10000 N it holds at 1.50 m, and off it drops back. At the
ruin: no leaves, the portcullis 0.05 m up, upright; the hero on the plate raised it to 2.44 m and it stayed up 2 s more,
and 2.5 m off the plate it was back down (0.05); a 0.8 m crate on the plate held it at 2.44 m, a 0.2 m crate at 0.04.
Not run in the real game (no bench).

Not built: a lever or a wheel to wind it (another player on its plate holds it up here too: "Others see it"); it
dropping onto someone under it untested (it falls under gravity, and the engine's contacts strike the hero as a
lowered deck does); the portcullis drawn as bars (a stretched crate).

## Water wheels

A cell of 256 m whose river flows 0.4 m/s or more somewhere has a water wheel there: the first point of an 8 × 8 look
over the cell where the water is 0.6 m deep (not ice, not lava) and as deep 1.2 m up and down the river. A wheel 1.2 m
in radius and 0.4 m wide (kind `waterwheel`: drawn with two rims, spokes, 12 paddles and an iron hub; the engine's
body a true cylinder; it turns between two posts, see "Mills"), hinged to the world at its
axle, level and across the flow, with no limits (`Joints.pin` with a full turn or more joins it with none); its foot
0.45 m under the water. Each engine step its turning is eased (0.5 /s) toward the river's speed at the middle of its
foot (`PhysicsSession.turnWheels`): it spins up as a floater is carried, and a hero or a crate in its way is pushed by it.

- Made by `Props` (`WHEEL`), named ix = `WHEEL.from` (458752) + the cell x, iz = the cell z; looked for over the
  cells within `PROPS.in` + its radius of the hero. Not liftable (`stoneClass` is 0 there, as for DRAW names).
- Not the engine's buoyancy and drag: on the cylinder they rock it about a rest angle like a pendulum (about 5 s a
  swing, at any drag from 0.5 to 50) and never turn it round; nor floated (`RockBodies.buoy` skips it).
- Not sent: each game turns its own wheel by the same river, as it would be turned there.

Measured, the tests (`tests/physicsWheels.test.ts`, the wheel 717 m from the spawn camp, river 1.79 m deep at 1.44 m/s):
it turned 11.00 rad in 10 s, 1.301 rad/s at the end (rim 1.56 m/s; it is still short of the 1.48 rad/s it is eased
to: the hinge's 40 N·m friction holds it back), its axle moved 0.000 m, never sent in 120 frames (before pins were hung
back on their point, see "Gates": 9.82 rad, 1.175 rad/s, its axle 0.012 m off). Under frames of 0.5 to 3 engine steps
each (the game's), its middle stayed within 1.2 mm of its axle (18.4 mm before). A cell is looked over in 0.8 ms
(once, when first met). Run in the real game with its mill (see "Mills").

Not built: other players seeing the same turn (each turns its own, so the angle differs between games).

## Rope bridges

The engine's distance joint as a rope: `PhysicsWorld.joinRope(a, b, ax, ay, az, bx, by, bz, len)` ties the world point
(ax, ay, az) on a (a = −1: the world) to (bx, by, bz) on b, never more than `len` m apart and free when nearer (min 0).
`Rope` makes `Joints` join one as it does a pin.

A cell of 256 m whose river flows 0.1 m/s or more has a rope bridge across the first point of an 8 × 8 look where the
banks (land 0.3 m over the water, within 1 m of each other in height) are 4–24 m apart across the flow, and the line
between them passes the cell's water wheel no nearer than its rim, half a plank and 0.15 m. Planks 0.4 × 0.06 × 1.4 m
(along × thick × across), one every ~0.5 m, on a parabola 0.1 m over the banks sagging 3 % of the span (less where the
water is near: 0.15 m under the planks at least, 0.1 m of sag at least, or no bridge), each pitched to the curve's
slope so its ends lie on it. Each plank is tied to the next by two ropes, 0.1 m in from its edges, as long as the gap
they were made across.

- A chain of ropes alone stretches under the solver whatever its steps: a bare 10 m chain sat 1.5–1.8 m under where it
  was made, a 24 m one 6.7–7 m. So each plank is also tied to both banks, at each edge, by a rope as long as the chain's
  length from that bank to it (long-range attachments, as cloth solvers do): slack while the chain is not stretched, so
  it swings and gives as before, but it cannot sag past its length. With them the bare chains sat 0.065–0.153 m (10 m)
  and 0.14–0.285 m (24 m) off where they were made.
- The hero's weight (70 kg · g at the foot) is put on the plank stood on (`PhysicsSession` `weighed`, as on a floater).
- Not floated: hung within a plank's reach of the water, `RockBodies.buoy` would ease it toward the current; it skips
  planks (as it does wheels), so one fallen in sinks.
- Made by `Props` (`ROPE`), named ix = `ROPE.from` (491520) + the cell x, iz = the cell z · 64 + the plank; each plank
  made with the one before it. `stoneClass` is 0 (size 0.9: too big to break or take).

Measured, the tests (`tests/physicsRopes.test.ts`, the bridge at (1552, −3183): 21 planks over ~10.5 m): a 125 kg box
on a 3 m rope hangs at its length (4.75), shoved aside it stays on it (≤ 3.02 m), thrown up it rises past it. At the
bridge, after 300 frames every plank was 0.048–0.116 m from where it was made, the lowest 0.083 m over the water, and
the whole bridge asleep; the hero on its middle plank dipped it 0.015 m (0.000 without the weight put on it), and off
the bridge it rose back. The session's frame there: 0.92 ms while it settles, 0.04 ms once asleep (not split by part).
The bridge first found in that cell's neighbour ran through its water wheel, which knocked a plank 0.23 m aside: now
skipped. Not run in the real game (no bench).

Not built: the ropes holding the planks' shape drawn (only the ones from plank to plank and to the banks are: see
"Ropes drawn"; the planks are stretched crates, kind 8); other players told (each game hangs its own, the
same, and the hero's weight dips only their own); a plank breaking (its ropes
snap or are cut instead: see "Snapping and cutting"); a crate left on a bridge falls through when the bridge goes out
of play (its planks are taken out with it).

## Lifts

The engine's gear and rack and pinion, and a joint switched off and on (`PhysicsWorld`):

- `joinGear(j1, j2, ratio)`: the body of hinge j2 turns `ratio` times as far as that of hinge j1, the other way (a
  negative ratio, the same way). The engine takes the gear's error mod 2π (gear 1's turn = −mRatio × gear 2's), so
  the faster hinge is made its gear 1 and mRatio a whole number: the other way round, measured, a ratio of 3 locked
  up as the slow hinge passed ±π.
- `joinRack(jh, js, pitch)`: the body of slider js slides `pitch` m for each rad the body of hinge jh turns.
- `enable(j, on)`: a joint holds nothing while off (a clutch let out), and its bodies are woken either way.
- Unjoining a hinge or slider takes the gears and racks made through it.

`Joints.link(a, b, k, rack, on)` links two pinned objects' joints to the world, made again with them; `engage(l, on)`
throws it in or lets it out. Thrown in, the joints to the world of everything it reaches through links are made anew
first, so each hinge and slider starts at 0 where its object is and the links are made with no error: thrown in again
after the wheel had turned on its own, the engine's mod-2π gear would otherwise snap the drum up to half a turn,
through the rack up to ~1 m of platform.

Each water wheel whose axle reaches a bank within 16 m (land 0.3 m over the river, slope under 0.5, on the nearer
side) has a lift there: a drum (radius 0.3 m, 0.5 m long, its rim 0.25 m over the land) on the wheel's axle line,
hinged to the world about it, and a platform 1.4 × 0.15 × 1.4 m 0.3 m beyond it, on a slider straight up 3 m. The
wheel's hinge is geared to the drum's (twice as fast, the same way) through the clutch; the drum's to the platform's
slider by a rack of 0.3 m a rad (its rope wound on it), always in. The action key beside the drum (1.6 m) or on the
platform throws the clutch (`PhysicsSession.pull`):

- In: the wheel is the motor's, not the river's (`turnWheels` skips it): turned at the river's speed (as the river
  turns it), with 1.5 × the torque to wind up the platform and 150 kg; stopped by its motor 0.02 m short of the
  slider's top, which holds the platform there. Driven onto the slider's limit instead, the geared chain fought it
  and was thrown through it: measured, the platform went 8.8 m up at 6.8 m/s.
- Out: the wheel is the river's again; the platform's slider motor lets it down at 0.5 m/s (1.5 × its weight and
  150 kg), off at the bottom.
- Made by `Props` (`LIFT`), named ix = `LIFT.from` (475136) + the wheel's cell x, iz = its cell z · 2 + 0 (drum) or 1
  (platform); the drum made with the wheel, the platform with the drum, and `Props` tells the session of each link.
  `WHEEL` names now end at 475136 (16384 cells of x, as before only the first 256 m cells east of 0 have wheels).
  `stoneClass` is 0.

Measured, the tests (`tests/physicsGears.test.ts`): geared 3 to 1 the second hinge turned −3 × the first; 4 to 1 over
300 steps (each hinge past ±π again and again) the turns summed within 0.05 of −4 to 1; −2 turned it the same way; a rack lifted a
50 kg box 0.25 m a rad; off it dropped, on it drove again. The lift of wheel cell (5, −13), its drum 2.4 m from the
wheel: the clutch thrown with the hero on the platform, it rose at 0.33 m/s (0.33 wanted: the river's speed through
the gear and drum; the drum turned past ±π twice on the way and the rack held) to 3.01 m in 12.2 s, the hero on it;
held there 60 frames; thrown back, it came down to within 0.05 m of the bottom, the hero with it. The session's frame
not timed; not run in the real game (no bench).

Not built: the drum and shafts drawn as such (the drum is a barrel, the platform a crate; the rope is drawn, straight
from the drum's top to the platform's near edge, with no sheave over it: see "Ropes drawn"); a link made again while
only one of its joints was (an object coming back into play) snaps up to half a turn.

## Mills

- Where: every water wheel turns between two timber posts standing in the river either side of it along its axle
  (0.3 m thick, 0.05 m off its faces, from 0.3 m in the bed to 0.15 m over the axle). A wheel with a lift ("Lifts")
  also drives a millstone and has a sluice gate (`millAt`, `MILL`, props.ts): 4 of the 17 wheels in the 25 × 25 cells
  east of x = 0 about z = 0. The millstone (0.6 m in radius, 0.3 m thick, kind `millstone`: stone, its top furrowed,
  an eye in its middle) stands upright on the bank 3.5 m from the lift's drum along the flow (downstream, else
  upstream), on land 0.3 m over the water and no steeper than 0.5, clear by 0.5 m of trees, the seed's boulders and
  ruins, its foot 0.02 m over the highest land under its rim. The gate (a plank 0.08 m thick along the flow, 0.7 m
  wide) stands across the flow 0.15 m upstream of the wheel's rim, on a slider straight up: shut, its foot 0.1 m
  below the wheel's (or just over the bed), its top 0.3 m over the water; it starts raised (open) by its height.
- What: the millstone is hinged to the world about its upright, rubbing at 2 N·m (`Pin.friction`), and geared to the
  wheel (`Joints.link`, always in) to turn 3 times as fast, the same way. How far the gate is open (0 shut, 1 raised)
  scales the river's push on the wheel (`turnWheels`) and, with a lift's clutch in, the wheel's motor
  (`driveLifts`). The action key within 1.6 m of the millstone (`PhysicsSession.pull`, before the lifts') shuts the
  gate or opens it, its slider's motor driving it at 0.5 m/s (3 × its weight). Neither posts, gate nor millstone is
  floated (`unbuoyed`). Named (`PROP_TIER`, `cellName(MILL, the wheel's cell x)`, cell z × 4 + k): k 0 the post on
  the axle's − side, 1 on its + side, 2 the gate, 3 the millstone; size 0.9. `stoneClass` is 0.
- Measured, the tests (`tests/physicsMills.test.ts`, the mill of wheel cell (7, −13), a 0.53 m/s river, its
  millstone 3.50 m from the drum, 4.6 m from the wheel): left 10 s the wheel turned 4.11 rad (0.449 rad/s at the end,
  eased toward 0.547) and the millstone 12.33 rad (3.00 times); the posts and the millstone moved 0.0000 m. Shut,
  the gate went 0.85 m down and 10 s on the wheel turned −0.000 rad/s, the millstone −0.000; opened, it went 0.85 m up
  and 10 s on the wheel turned 0.449 rad/s. Under frames of 0.5 to 3 engine steps each (the game's): at most 0.448
  rad/s open, 0.000 10 s after shutting. With the clutch in and the gate shut the platform rose 0.01 m in 5 s;
  opened, 1.99 m 7 s on. From 2.5 m beyond the millstone the key does nothing. In the game (headless Chrome, solo,
  the mill of wheel cell (72, 84), 674 m from the hero's start, a 1.44 m/s river): 5 parts in play; open, the wheel
  turned 1.255 rad/s and the millstone 3.00 times as fast; the key beside the millstone shut the gate (0.85 m down)
  and 8 s on (8.08 s of the session's clock) the wheel turned −0.000 rad/s; again, the gate went 0.85 m up and 8 s on
  the wheel turned 1.296 rad/s; drawn: the paddle wheel between its posts, the gate, the millstone; no page errors.
- Rulings:
  - Ruling: the posts are timber (kind `log`), not stone: `RockBodies.step` lets go of any stone body whose middle
    is under water, and stone posts sank through the bed. Cost: they are drawn as wood.
  - Ruling: the millstone rubs at 2 N·m on its spindle, not a hinge's usual 40. Measured from 10 to 20 s at the
    tests' mill: with no mill the wheel turned 0.440 rad/s, with the millstone at 2 N·m 0.449, at 40 N·m 0.503: faster
    than with none, which no load should make it (the engine's gear and the two hinges' friction solved together).
    Cost: the millstone puts no load on the wheel that shows (a real one would slow it).
  - Ruling: how far the gate is open scales the river's push and a lift's motor (0 to 1), rather than the gate
    meeting the water: the wheel is turned by `turnWheels`'s easing, not by the engine's water (see "Water wheels"),
    so nothing in the water could be blocked. Cost: the gate holds back nothing else (a floater passes under or
    through it as the river runs).
  - Ruling: the gate starts open. Cost: a mill met for the first time turns, as every wheel did before it.
  - Ruling: pinned bodies are hung back on their pin when joined (see "Gates"). Found here: in the game the wheel
    turned 2.3 to 2.6 rad/s on a river that eases it toward 1.47 and shut kept turning 0.6 to 1.3 rad/s; the game's
    frames, 0.5 to 3 engine steps each, let the wheel and the millstone fall a frame's steps before they were
    pinned, so each hung off its axle, and the millstone, sunk to the land under its rim, was turned by it.
- Cost: +21 µs a frame with the millstone and gate in play, the wheel turning (1150 vs 1129 µs, the same session at
  the tests' mill with and without them, the posts in both; warm medians of 6 runs each, both orders). A wheel's
  mill is looked for in 1.56 ms on average, 5.90 ms at worst of the 17 wheels (its lift's place worked out again).

Not built: the millstone grinding anything; the gate holding back floaters; a drawn axle between the posts and the
wheel (the wheel's iron hub reaches its faces, the posts stand 0.05 m off them).

## Mine carts

The engine's path joint on a curve (`PhysicsWorld`):

- `joinRail(b, pts, friction = 0)`: body b held to the curve through `pts` (x, y, z, flat), a Catmull-Rom spline
  through every point (rails.ts: `railAt(pts, t, out)` its point and unit way at t, 0 at the first point to n − 1 at
  the last; `railNear(pts, x, y, z, hint)` the nearest t, about the hint's pieces, every piece if that is over a metre
  off). Its own x along the curve, its z level across it, its y up from it (`EPathRotationConstraintType_ConstrainToPath`;
  `railTurn` that turn); its point on the curve the curve's where its middle is nearest it; rubbing along it at
  `friction` N; it stops at either end (the path is not looped).

- Where: in 15 % of 256 m cells (`RAIL.share`), one at most, a track where a walk climbs from a place of a 4 × 4 look
  (dry, no steeper than 0.35, no gentler than 0.03), the first that goes far enough (`trackAt`, `RAIL`, props.ts):
  2 m (level) at a time, each step's way within 10° of the last's (the first: as far off the land's way up as makes it
  0.05 steep, either side), of five ways (straight on, ±5°, ±10°) the one whose middle rises nearest 0.05 whose rails'
  tops rise 0.03 to 0.08; on land dry by 0.3 m across it (±0.6 m), rising across it no more than 0.15 m over its
  middle, clear by 1 m of trees, the seed's boulders and ruins' stones, 8 m inside its cell; 12 to 20 steps (24 to 40
  m), rising 1 m or more; its every point 6 m outside a ruin's footprint, 25 m from a camp's fire and 15 m from the
  cell's water wheel, rocking stone, rope swing, zipline, counterweight lift, ferry cable, rope bridge and raft stake.
  41 tracks in the 25 × 25 cells east of x = 0 about z = 0. Its rails' tops 0.15 m over the land across it at its
  highest, 0.61 m apart (the cart's wheels').
- What: its cart (kind `minecart`: an open wooden tub 1.1 × 0.77 m in its own measure banded in iron at its rim, on
  two iron axle blocks and four iron wheels; size 0.95, so 1.05 × 0.73 m; 247 kg at 500 kg/m³ of its hull) runs its
  middle 0.42 m over the rails' tops (its wheels' foot) along the curve through them (`joinRail`, rubbing at 20 N),
  starting at its low end. Walked into it is pushed (as a crate: "The hero and loose objects"), let go it rolls down
  to its low end and stops against it. The cart key within 1.3 m of either of its ends takes a rope to that end, half way up
  (`PhysicsSession.haul`, before a wagon's pole), never shorter than 2 m (`HAUL.mine`). Drawn within 80 m of the
  track's middle (and half its length): two iron rails (a piece a step, `chainLines`, the end pieces run on 0.6 m past
  the ends), a sleeper (0.15 × 0.12 × 0.9 m) every 1.2 m and a stop across each end 0.55 m past it (wooden beams,
  `piecesDrawn`). `Props` tells the session of each cart (its 9th callback); `Joints.rail(b, r)` keeps it joined while
  it is in play, made again with it (set back on the track where it is nearest, turned along it). Named (`PROP_TIER`,
  `cellName(RAIL, cell x)`, cell z). Too big to lift (its reach 0.64 m, past `STONE.liftMax`): pushed with the action
  key as a camp's big crate is (`stoneClass` 3), and walked into it is pushed, not climbed (under size 1).
- Sleep: the engine may put the cart to sleep only within 0.05 m of its low end (`PhysicsWorld.allowSleep`, each frame).
- Measured, the tests (`tests/physicsRails.test.ts`, the track of cell (2, −2): 26 m, rising 1.60 m): left 5 s it
  moved 0.0000 m; walked into 2.5 s at 1.5 m/s, 3.45 m up the track, and let go back to 0.000 m (3.24 m/s at most, at
  most 0.0022 m off its curve); the walk's top at its middle 0.334 m over it (its rim 0.366; −0.168, its floor, before
  `fillTub`); the game's hero (the combat world, frames of 0.5 to 3 engine steps) walked into it 2.5 s: 3.49 m up, its
  feet never over the land; hauled 7.7 s from 0.9 m beside the track, 9.70 m along it, let go back to 0.000 m; a
  hauler drifting off its line at 0.6 m/s let the rope go as it came taut (0.92 s; the cart flung to 5.30 m/s before
  `HAUL.across`, 2.58 at 60°); put 25 m up, down to 0.000 m at 7.18 m/s at most, 0.0202 m off its curve at most; sent
  up 1.5 m/s from every metre of the track of cell (73, 82), rolling back down 3 s on from each (before: left asleep
  where it turned, 11.96 m up); near, 26 rail pieces and 24 sleepers drawn, far none. 41 tracks in the 25 × 25 cells.
- Measured, the game (dev server, headless Chrome, solo; the track of cell (73, 82), 265 m from the hero's start, 40 m
  long, rising 2.65 m): the cart in play at its low end; W held 2.5 s into it from 1.6 m below it, 3.42 m up the
  track, the hero on the land 1.0 m from its middle; let go, back at its low end; the cart key beside its up end took
  the rope and W held up the track: the cart followed to 7.75 m in 3.5 s, the rope slipping as the hero walked 1.70 m
  off the track's line (the cart 3.57 m/s at most), and it coasted on to 12.71 m, turned and rolled back down; the
  cart drawn (the rails in the tall grass); no page errors. Before the rulings below: the hero stepped down into its
  tub, then (the tub filled) climbed onto it and over it, the cart unmoved; hauled, the cart flung to 8.7 m/s; left
  asleep 12.9 m up the track.
- Rulings:
  - Ruling: a mine cart's haul rope is judged by its pull along the rails only (`keepHaul`); the rails take the part
    across them, as a wall would. Hauled from beside the cart, the engine's rope met it going taut as ~20 times its
    mass (the cart can only go along), 100 kN for a step, and let go at once (`HAUL.most`, 6 kN eased). Cost: a cart
    pulled straight across its rails holds the rope however hard.
  - Ruling: the rope slips from the hand once taut and pulling over 45° off the rails (`HAUL.across`: under 0.7 of it
    along them). Held its length by a hauler who walks on regardless (the hero is moved by the game, not by the rope),
    it takes the cart along the rails at the hauler's pace along the rope over the part of the rope along them, which
    grows without end as the rope comes square to them: a hauler walking straight on beside a bend flung the cart to
    8.7 m/s in the game, a test's drifting off at 0.6 m/s to 5.3 m/s (2.58 slipping at 60°). Cost: a hauler must keep
    within about 1.4 m of the track's line ahead of the cart (its 2 m rope).
  - Ruling: to the walk (rocks/field.ts, the hero's and foes' collision with rocks) its tub is solid to its rim
    (`fillTub`: each node of its height field raised to the least of the highest either side along its row and
    column): drawn open, its floor 0.4 m over the land was a step (under the walk's 0.5), its thin walls fell between
    the field's nodes, and in the game the hero walked into the tub and stood in it. Cost: nothing stands in it
    (nor would a dropped stone rest in it to the walk).
  - Ruling: its rope is never shorter than 2 m (`HAUL.mine`; others' 0.6). Taken from beside the rails (0.9 m off,
    0.4 m over its end), a rope the length of the reach pulls almost straight across them and the cart barely
    follows (stuck at 7.9 m, 200 kN across). Cost: the cart trails 2 m behind.
  - Ruling: the cart is built 1.1 times its own measure and drawn at size 0.95 (1.05 m long). At the props' 0.9 and
    a 1 m model its reach (0.55 m) is under `STONE.liftMax` (0.62) and the hero would lift it in both hands; at 1.05
    the hero's walk climbs it (hero/locomotion.ts pushes only props under size 1 on the ground): in the game the hero
    walked into it, climbed onto it and over it, and the session never pushed it (the tests' hero, the same code,
    pushed it 3.5 m: why the game's did not start to push is not known). Cost: its model's measure is not a metre, as
    every other prop's is; a cart a little bigger than a crate.
  - Ruling: the cart may sleep only at its low end. Turning on a gentle grade (a coast up the track spent), it stays so
    near one place for half a second that the engine put it to sleep there, and asleep on the slope it stayed (in the
    game 12.9 m up the track of cell (73, 82)). Cost: a cart anywhere else on its track is stepped every frame while
    in play.
  - Ruling: a cart joined to its track is set back on it where it is nearest, turned along it, first (`Joints.bind`),
    as a pin is hung back on its hinge ("Gates"): made before a frame's steps it falls through them first, and the
    engine's path joint keeps the offset it is made with.
- Cost: +12 µs a frame with the cart at rest at its low end (57 vs 45 µs), +40 µs while it rolls the track down (74
  vs 34), the same session at the tests' track with and without tracks (`RAIL.share` 0; warm medians of 6 runs each,
  both orders). A cell's track is looked for once (`Props.track`, kept): 0.77 ms on average, 20.6 ms at worst, 5.2 at
  the 95th of the 625 cells with the cell's other things found first (the other kinds' own looks, made all the same
  by the game, `trackAt`'s `keep` asks first); from nothing 4.55 ms on average, 90 ms at worst. Its steps' dear
  questions (dry, trees, boulders, ruins) are asked only of a way whose grade will do, and a walk is given up at its
  first point too near the cell's other things rather than at its end: before, 7.2 ms on average and 235 ms at worst
  from nothing, the same 41 tracks. shortcut: a cell finding none still walks every look's way (20 ms worst on top of
  its other things); spread it over frames if a hitch shows.

Not built: other players told it moved (sent as any moving prop: positions only, so theirs follow it but each
player's own joint holds its own copy); riding it (the walk finds its tub solid: one standing on its rim was not
checked); points or junctions; a cart's load; the cart's wheels turning (drawn fixed);
a thud at the end stop (the engine's limit is not a contact); tracks crossing cells or meeting the next cell's things
(each looks at its own cell's only).

## Springy things

What gives under the hero and throws them back up: a slider or hinge pushed back to where it was pinned by a spring,
and the hero's weight a body joined at their feet.

- The spring (`Pin.sprung` [k, c], joints.ts): `Joints.spring()`, each engine step (`PhysicsSession.push`), pushes a
  sprung pin's body back toward where it was pinned, −k·x − c·v along its slider (a torque −k·θ − c·ω about its
  hinge; x and θ from the engine's own reading of the joint, `PhysicsWorld.angle`, and where it was when joined), and
  carries its own weight there (m·g along the slider; about a hinge its weight's turn, (r × (0, −m·g, 0))·a, r from
  the hinge to its middle): it rests where it was put and only what bears on it moves it. Its `lo` to `hi` are end
  stops (the engine's limits). The force does not wake it (`addForceAt` / `addTorque` with `wake` false): at rest it
  sleeps; what bears on it wakes it. A body pinned with no play (`hi − lo` ≤ 0.002 and not sprung: a post, a
  springboard's block) is a wall to the walker, not a thing to push (`Joints.fixed`; before, walking into a post
  started a push that moved nothing and left it 'rolling', and a rolling rock has no top to climb).
- The hero's weight (`PhysicsWorld.addWeight`: a sphere of their 70 kg at 1000 kg/m³ on the `GHOST` layer, which meets
  nothing, never asleep, its speed not eased): standing on a springy thing (`Props.springy`) they bear on it as a
  body, not as a force (`PhysicsSession.bounceOn`): the weight joined at their feet (the engine's point joint), moving
  as that point of it (falling onto it: at their fall speed, if faster); joined again where they are once they move
  0.05 m (`SPRUNG.move`). A step in which it is pulled down faster than it falls (its speed down more than 1.05 g·dt on
  the last: `SPRUNG.pull`) lets the weight go; after the steps the hero is thrown up with the weight's speed. While
  joined the hero's height is the weight's (`PhysicsSession.bounce`). A jump from it adds its upward speed there to the
  jump. `PhysicsSession.bouncing`: what they stand on, or null.
- A camp's trampoline (`trampOf`, `TRAMP`, props.ts): a hide (2 × 0.06 × 2 m, canvas), its top 0.7 m over the land at
  its highest corner, on the engine's slider straight up, sprung at 25 kN/m and 150 N·s/m, stops 0.55 m down and 0.3 m
  up; four posts (0.12 m square, pinned) at its corners, 0.03 m off its edges, from the land to 0.15 m over its top.
  Where: as a camp's tent is placed (`campSpot`), 11 m from its fire, clear of its crates by 3 m, wagon by 5, standard
  by 3, watchtower by 5.5, tent by 5 and quintain by 4.5. 13 at the 25 camps within 1.5 km of the spawn camp. Size 1:
  the walk climbs onto it (props under size 1 are pushed).
- A springboard (`boardAt`, `BOARD`, props.ts; `Props.board`): a plank (2.8 × 0.1 × 0.8 m, 224 kg) hinged across its
  root end on a bank, level out over deep water, sprung at 69 kN·m/rad and 640 N·m·s/rad, stops ±0.5 rad; behind its
  root end, 0.03 m off it, a block 0.6 m along it and as wide, from the land to its top, pinned (the step up onto it).
  Where: in a 256 m cell, the first place of an 8 × 8 look on water 1.5 m deep whose shore, along the first of 8 ways
  from a hashed start, is within 32 m (looked for in 4 m strides, then the last stride in 0.5 m steps; a place whose
  8 neighbours in the look are all deep is passed over: no shore near it); its root 0.6 m inland, the land there 0.15 to 4 m over the water, dry, no steeper
  than 0.5; its top 0.4 m over the land at its root and 0.5 to 0.8 m over the land 0.8 m behind it (where the hero
  climbs onto the block); under the board all the way out lower than its underside, clear by 1 m of trees, the seed's
  boulders and ruins' stones (and where the hero stands behind it); 1.5 m deep water under its end and 1 m past it;
  15 m from the cell's other things. 20 in the 25 × 25 cells east of x = 0 about z = 0 (16 of them 15 m from their
  cell's other things, kept by `Props.board`). Built level, its own weight carried by its spring (below).
- The walk on a level top's edge (rocks/field.ts, `collideRocks`): a look for the floor's slope past a rock's edge is
  no slope (before: 0.6 m down, so every level prop's edge was a 1.2 slope, steeper than walkable, and the hero slid
  off a 0.45 m board; at 0.15 m in from a crate's edge, −1.200, 1.200 before, 0.000 after).
- Measured, the tests (`tests/physicsSpringy.test.ts`, `tests/rockMeet.test.ts`): the nearest trampoline (the camp
  326 m from the spawn camp's) stood 5 s, its parts moved 0.0000 m, its bed's top 0.0000 m off where it was put (in
  frames of 3 engine steps as well: 0.0000; 0.0366 before sliders were measured from the body, below); the game's hero (the combat world, frames of 0.5 to 3 engine
  steps) walked onto it: it sank 0.0583 m (70 kg over its stiffness: 0.0616), their feet 0.000 m over its top, 0.03 m
  from its middle; dropped onto it from 2 m, thrown back up 0.85 m, then 0.25, then standing on it; 10 s jumping each
  time it rose, tops 1.7, 1.8, 1.9, 0.3, 7.2, 2.6 m over its top (a jump from the ground: 1.18). The first springboard
  (cell (3, −2), a bank 0.27 m over the water): at rest its end 0.000 m off its root's top; walked out 2.58 m along it,
  its end 0.166 m lower, their feet 0.009 m over its top; dropped onto its end from 1.2 m, jumping twice as it came
  back up through where it rests: tops 1.89 and 2.41 m over its top (before the jump's timing: pressed as it began to
  rise, at the bottom, 0.77 m: the board had given nothing yet). The weight let go over a box falls through it as
  anything falls (2.842 m in 30 steps, the steps' sum).
- In the game (headless Chrome, the dev server): the trampoline of the camp 327 m from the hero's start, its bed's top
  0.0000 m off where it was put; W held onto it 2.5 s: on it, 0.17 m from its middle, their feet 0.000 m over its top,
  it sank 0.0608 m; dropped onto it from 2 m: thrown back up 1.05, 0.48, 0.16 m, then standing on it; 8 s jumping each
  time it rose (3 jumps): tops 0.2, 5.6, 1.2 m over its top. The springboard of cell (73, 81), 466 m from the hero's
  start: its end 0.0000 m off its root's top; W held out along it 2.5 s: 2.73 m out, their feet 0.014 m over its top,
  its end 0.184 m lower; dropped onto its end from 1.2 m, jumping twice as it came back up: tops 2.22, 2.45 m over its
  root's top, then on the ground. Both drawn; no page errors. (The first run, before sliders were measured from the
  body: the bed 0.0366 m under where it was put.)
- Cost (frame medians, 6 runs each, alternating): by the trampoline 220 µs, standing on it 209, bouncing 189 (the
  camp's other things dominate; no cost that shows); by the springboard 26 µs, standing on it 47 (+21: the weight and
  its joint). A cell's springboard looked for once: 1.20 ms on average, 15.69 ms at worst over 625 cells (1.21 and
  14.20 with the cell's other things found first); a camp's trampoline (`trampOf`) 6.19 ms on average, 18.64 ms at worst
  of 100 camps.
- Rulings:
  - Ruling: the springs are forces each step (`Joints.spring`), not the engine's soft limits (a joint's limit springs,
    `mLimitsSpringSettings`). Jolt's are Catto's soft constraints, implicit, and lose what they hold: a 400 kg box on
    40 kN/m let go 0.24 m off its rest swung back 0.180, 0.139, 0.107 m with no damping at all; as a force, 0.239,
    0.238, 0.237. With the hero on it (86 kg, ω·dt 0.36) half went each swing: dropped from 2 m onto the trampoline
    they came back up 0.02 m over its top. Cost: one force or torque a step for each sprung body in play and awake;
    stiff springs on light bodies near ω·dt = 2 would blow up (the bed alone: 0.66).
  - Ruling: a spring carries its own body's weight where it was pinned (a preload): the board, made raised by its own
    sag, swung 0.1 rad about level for seconds on its light damping (the soft limits had damped it), and the bed rested
    under where it was put. Cost: nothing sags under its own weight; only what bears on it does.
  - Ruling: the hero's weight is a body joined to what they stand on, not a force (as on a raft): a force at their
    feet makes no jump from it and no throwing up. Cost: a body and a joint while they stand on it; joined again each
    0.05 m they move.
  - Ruling: a jump from it is no blow on it (no reaction: the jump only adds its upward speed there). Cost: jumping at
    the bottom of a bounce gains nothing; the timing that pays is as it rises fastest.
  - Ruling: both are size 1, so the hero's walk climbs onto them (the walk pushes props under size 1); the
    springboard's block is a pinned step 0.5 to 0.8 m over the land behind it (the walk vaults a face 0.4 m high or
    more and walls a lower one), 0.6 m deep (its vault looks for a level top 0.35 m in, ±0.2 m: in a 0.3 m block that
    fell in the gap to the board) and the board 0.8 m wide (the walk's floor slope looks 0.25 m either side). Cost: a
    wider plank than a diving board's, and a block behind it.
  - Ruling: a level top's edge is no slope to the walk (above). Cost: the hero stands on any prop's edge until their
    middle is off it (as the walk's own note says it should), where before they slid off.
  - Ruling: a slider is joined from where its engine body is, not where it was put (`Joints.bind`): a body made before
    a frame's engine steps falls through them before it is pinned (37 mm in 3 steps), and the slider's stops and a
    spring's rest were measured from where it fell to. Cost: none seen; every slider (a portcullis, a lift, a hoist, a
    mill's gate, a trampoline's bed) now rests at the height it was put, where before it could rest up to 37 mm low.
  - Ruling: the springboard's shore is looked for in 4 m strides and a place whose 8 neighbours are all deep is passed
    over: in 0.5 m steps a cell of open water took 245 ms; now 15.69 ms at worst, the same 20 sites. Cost: a shore
    narrower than a stride between two deep places could be missed (none of the 20 was); shortcut: a cell still looks
    once on the frame it is first met (16 ms worst), spread it over frames if a hitch shows.
  - Ruling: a pinned body with no play is a wall to the walker (`Joints.fixed`). Cost: a post or block is climbed or
    walked round, never pushed (it never moved anyway).
  - Ruling: only the hero bounces; foes and other players stand on them as on any prop. The others are not told of a
    bounce (each player's own springs move it).

Not built: other players told of a bounce or a board's give (each player's own springs move it); foes bouncing; a
springboard's splash or a dive.

## Snapping and cutting

`PhysicsWorld.force(j)`: the force a joint held over the last step, in N (the engine's position lambda of the step ÷
`PHYS.dt`, of each kind of constraint: a distance joint's is a number, a slider's two numbers, the rest three); NaN once
it is gone. Gears and racks read 0. Torque is not counted. Fixed joints (`joinFixed`) are now the engine's six-axis
joint with all six axes fixed, at the midpoint of the two bodies in world space: its fixed joint reads no lambda.

`Joints` eases each joint's force from frame to frame (a quarter of the way each sweep, ~4 frames: an impact's spike
is many times the load) and breaks it past a strength:

- A rope (`Rope.strength`, N): unjoined and taken out, put in `snapped`.
- A stuck pair (`new Joints(…, strength)`, N for every pair): the object with fewer ties (on a tie, `b`) is torn
  off: forgotten, its joints gone, and returned by `sweep()` with the objects that were carried (the session sends
  it as such). shortcut in the code: a whole object tears off, not the one pair. A pair with an object the game
  moves, not the engine (the one rewinding, another player's), never tears: its joint holds whatever it takes
  (195 kN eased, a partner dragged through a rewind).
- `cut(pred)` unjoins every rope that `pred` picks; `ropeAt(…segment, rad)` is the nearest rope tied plank to plank
  (one gap) within `rad` m of a segment.

Strengths, from the eased peaks measured (raw in brackets):

| Joint | Eased peak | Strength |
| :--- | :--- | :--- |
| Rope bridge ropes, the hero walking across (10.5 m / 24 m) | 2.5 kN / 7.6 kN (4.9 / 10.7) | `ROPE.strength` 25 kN |
| Stuck pairs: stacked (`tests/physicsJoints.test.ts`) / a thrown pair landing (`tests/physicsBreak.test.ts`) | 18 kN (49) / 147 kN (158) | `STICK.strength` 300 kN |
| Fixed pairs of a cart | 14 kN (56) | (carts' own `Joints`: none) |

Each bridge rope knows the gaps it spans (gap k between planks k − 1 and k, 0 and n at the banks): plank to plank
[k, k]; to bank A [0, k]; to bank B [k + 1, n]. Cut at gap g, every rope of that bridge spanning g goes, so each half
hangs from its bank (the long-range ropes through g would otherwise hold it up). A rope that snaps cuts the bridge at
its plank's gap the same way.

- `PhysicsSession.cut(x0, y0, z0, x1, y1, z1)`: a stroke within 0.4 m of a plank-to-plank rope cuts there (one walked
  along mid-plank is ~0.7 m off its ropes). `CombatWorld` strokes it with a blade's swing in its hit window (knee
  high, 0.5 m ahead to the move's reach) and each step of a friendly shot (arrows and thrown weapons) through the air.
- Others are told: `ROCK_MSG.state` with state 7, (tier, ix, iz) a plank of the bridge, d[5] the gap, the rest 0.
  Checked on receipt (the rest 0, a whole gap ≥ 0, a bridge's name), not echoed; a bridge they do not have in play
  is left alone.
- A cut stays cut for the session: a bridge's planks are made once a session and their ropes tied then, so a rope
  cut is gone till a new session ("Kept as left").

Measured, the tests (`tests/physicsSnap.test.ts`): a rope, a fixed and a hinge joint each read within 5 % of the
weight they hold; a box's rope over strength snaps, under it holds; a stuck pair weaker than half its box's weight tears
it off. The bridge at (1552, −3183) cut at plank 10 of 21: the planks either side dropped 2.99 and 3.20 m, the end ones
0.04 and 0.02 m, with one state 7 note sent (the drop's jerk snapped no other rope). 44 kN (2 t) pushed on its middle
plank snapped it apart. A swing's stroke lies ahead of the hero, under 0.6 m up; an arrow's strokes follow its flight
step to step. Not run in the real game (no bench); the hero's kinematic body on a plank may jerk ropes harder than the
weight the tests put on.

Not built: a plank breaking; a stroke at a bank's rope (only plank-to-plank ropes are found); a cut seen or heard (no
spark, sound or frayed end); a rope that snaps while the bridge is out of play (no ropes then); torque breaking a joint;
carts', lifts' and other props' joints breaking (only the stuck pairs and bridges have a strength).

## Ziplines

The engine's path joint (`PhysicsWorld`):

- `joinCable(b, x1, y1, z1, x2, y2, z2, sag, friction = 0)`: body b slides along a cable in world space from end 1 to
  end 2, a parabola sagging `sag` m at its middle (P(t) = A + (B − A)t − 4·sag·t(1 − t) up), free to turn. The engine's
  own `PathConstraintPathJS`, its point and tangent given from that curve; the path is not looped, so the body stops
  at either end. `friction` is the joint's, in N.
- `angle(j)` reads a cable joint's fraction along it (0 to 1); `motor(j, speed, force)` drives it along at `speed`
  m/s with up to `force` N (0: the motor off).

In 30 % of 256 m cells (`ZIP.share`), one at most, `Props` puts a zipline at the first high place of a 4 × 4 look over
the cell (highest first) whose land falls away: a cable 40, 55 or 70 m between its posts (tried in 8 ways; 30 to 80 m
along the land), falling 8 to 25 % of its length, sagging 1 % of it, and 2.6 m over the land all along (a hero hangs
2.1 m under it). Each post (0.3 × 3.2 × 0.3 m) is pinned on dry, gentle land 0.5 m beyond its cable's end; the
trolley (0.4 × 0.3 × 0.3 m) starts at the top. Named ix = `ZIP.from` (507904) + the cell x, iz = its cell z · 4 + 0 (top
post), 1 (foot post) or 2 (trolley), up to 516096. Size 0.9: too big to break or take. `Props` tells the session of
each cable (its 5th callback); `Joints.cable(b, c)` keeps it joined while the trolley is in play, made again with it.

Riding (`PhysicsSession`):

- The action key within 1.6 m of the trolley (level) and up to 3.6 m under it (`pull`) hangs the hero from it: the
  session places the hero clinging, 2.1 m under the trolley, facing down the cable, with its velocity, each frame.
- Ridden, the trolley runs free down the cable; past 10 m/s its motor brakes it there (2 g of its mass). At 97 % of
  the way the hero is let go, flying on (move 'air', the velocity kept).
- A jump or the action key lets go (`letGo`, called by `CombatWorld` on a clinging hero), the same way. Empty, the
  trolley winds back up to the top at 3 m/s.
- `cut(…)`: a stroke within 0.4 m of a cable (16 straight pieces of it) unjoins it (`Joints.uncable`); the trolley
  falls, and its rider with it. Tried after the rope bridges'.

Measured, the tests (`tests/physicsZip.test.ts`): a box on a 40 m cable falling 10 m and sagging 2 m slid past 0.4 of
it in 4 s within 0.1 m of the curve, stopped at its end (x under 40.3 m), held where it was by friction, wound back by
its motor; 500 joins and unjoins leaked under 4 KB. Placed, about a third of cells have a zipline (47 of 144); the
search is ~4.7 ms a cell, on the main thread, once per cell a session. The first zipline of the seed: the hero hung
within 0.05 m of 2.1 m under the trolley and went over 3 m along in 1.5 s; rode down no faster than 10.5 m/s and was let
go within 3 m of the foot, still moving; let go mid-way, the trolley wound back to within 1 m of the top in 20 s; the
cable cut at 0.6 of the way dropped the trolley over 2 m in 1 s (a stroke 2 m off did nothing); cut at 0.3, its two
halves hang from the posts and lie on the land ("Cut ropes left hanging").

Not built:

- the posts and trolley drawn as such (they are crates; the cable is drawn: see "Ropes drawn");
- the hero's weight on the trolley (it rides as its own 0.4 m box, braked by its motor);
- other players told of a ride (a cut is told: "Others see it");
- a cut cable seen or heard.

shortcuts in the code: a clinging hero can't be hurt (as on a colossus), so a rider is safe until let go; a cut cable
is whole again in a new session. A cable is anchored to a post 1 km under its trolley, as the pins are, so a rebase
of the world's origin moves it with everything else.

## Counterweight lifts

The engine's pulley joint (`PhysicsWorld`):

- `joinPulley(a, b, x1, y1, z1, x2, y2, z2, fx1, fy1, fz1, fx2, fy2, fz2, ratio, min, max)`: a rope from body a's
  point (x1, y1, z1) up over a fixed wheel at (fx1, fy1, fz1), across to one at (fx2, fy2, fz2) and down to b's point
  (x2, y2, z2), all in world space when joined. Its length |P1 − F1| + ratio·|P2 − F2| is kept between `min` and
  `max`: min 0 is a rope (slack when the two are pushed together, never longer). The engine's own
  `PulleyConstraintSettings`.
- `ropeLength(j)` reads how much of it is out now.

In 256 m cells (`HOIST`; about one in five near the origin, 20 of 91), `Props` puts a lift at the first
foot of a 6 × 6 look over the cell that is dry and flat (a 0.7 m half-square within 0.3 m) with land 3 to 12 m higher,
4 to 12 m away in one of 8 ways, that the hero can walk on (slope under `HERO.walkSlope`), the land between low
enough for a level gangway. Its parts, all crates (size 0.9: too big to break or take):

- the deck (1.4 × 0.15 × 1.4 m, ~294 kg at the engine's 1000 kg/m³) on an upright slider from its foot up its rise;
- the counterweight (0.6 × 1 × 0.6 m, ~360 kg: the deck and a 70 kg hero) 1.6 m to one side of it, on flat dry land,
  on an upright slider from its rise up there down to its foot;
- the gangway (1 m wide, 0.15 m thick) from beside the deck at the top of its rise to the high land, pinned level;
- one rope from the deck's top over a wheel 2.6 m above the high land, across to one over the weight, down to its
  top: as long as it is when placed.

Named ix = `HOIST.from` (516096) + the cell x, iz = the cell z · 8 + 0 (deck), 1 (weight) or 2 (gangway), up to
524288. `Props` tells the session of each rope (its 6th callback); `Joints.pulley(p)` keeps it joined while both have
bodies, made again with them.

Riding (`PhysicsSession`):

- The action key within 1.9 m of the deck's column (`pull`), anywhere from its foot to 2 m over the top of its rise
  (on it, beside it below, at the gangway's end above), its rope whole, sends it to the other end: its slider's motor
  runs it at 1.5 m/s, stops it 2 cm short and brakes it there.
- The hero's weight is on the deck while they stand on it (as on a rope bridge's plank), so the counterweight carries
  both: the motor's force is only half again the hero's weight (about 2.3 kN).
- `cut(…)`: a stroke within 0.4 m of the rope (its three straight runs) unjoins it (`Joints.unpulley`); the motor
  can't hold the deck, which sinks to its foot with whoever is on it, and the weight drops to its own; the rope's two
  halves are left hanging from the deck and the weight ("Cut ropes left hanging"). Tried after the ziplines'.

Measured, the tests (`tests/physicsHoist.test.ts`): a 1000 kg box and a 216 kg one on a pulley moved as far as each
other (within 0.05 m) with the rope held at its 9.2 m; at ratio 2 the first moved twice as far; joined and unjoined
again and again it leaked nothing. Placed, 20 of 91 cells near the origin have a lift; the search is ~20.5 ms a cell,
on the main thread, once per cell a session (four times a zipline's). The first, at cell 0,0: a 3.76 m rise. The hero
on its deck went up 3.76 m at no more than 1.50 m/s while the weight went down 3.76 m, was held there a second, and
came back down to the foot; the rope cut at the top dropped the deck to its foot and the weight to its own within
4 s, and the action key did nothing after (a stroke 3 m off did nothing). Not run in the real game (no bench).

Not built:

- the wheels drawn, or the posts they would hang from (the deck, weight and gangway are crates; the rope's three runs
  are drawn: see "Ropes drawn");
- the gangway's column checked against trees and ruins (only against the land).

shortcuts in the code: a cut rope is whole again in a new session.

## Ropes drawn

Every rope the physics holds is drawn, each frame, from where the engine has its ends:

- **rope bridges:** each rope from plank to plank and from the end planks to the banks (the ropes that hold the planks'
  shape, spanning more than one gap, are not drawn);
- **ziplines:** the cable from post top to post top, sagging its sag at the middle;
- **counterweight lifts:** the rope's three straight runs, deck to wheel, wheel to wheel, wheel to weight;
- **gear lifts:** a straight piece from the drum's top to the platform's near edge;
- **hauling:** the rope from the hauler's middle to the cart's board, the engine's own rope ("The rope in hand",
  below);
- **cut ropes:** each half of a cut zipline cable or lift rope, the engine's rope with its cut end loose ("Cut ropes
  left hanging", below).

`PhysicsSession.drawRopes` (session.ts) gathers them at the end of `frame()` into `ropeLines` (rocks/field.ts) as
straight pieces, 6 numbers each; `Joints.strands` gives the joints' own. A rope longer than the distance between its
ends hangs as a parabola sagging `sqrt(3·d·(len − d)/8)` (at most half its length), in 2 to 12 pieces of about 0.6 m
(`hang` and `pieces`, joints.ts); a taut one is one piece. `packRocks` puts each piece into the rocks' GPU list after the rocks (so
rocks are never pushed out of the 512 there), within 160 m of the camera: a barrel stretched to the piece's length,
turned along it, 3.5 cm thick, marked a rope (`m.w` 2). The rock shader leaves a rope where it is (as a free rock), never
draws its nearest mesh (whose iron hoops would show), and colours it hemp, with its strands' twist up close. So ropes
have the rocks' lighting, shadows and smoothing for free.

Measured (tests/physicsRopesDrawn.test.ts): a 2 m rope between ends 1.5 m apart is 4 pieces, its middle 0.53 m down,
1.89 m along it. Seen in the game (headless Chrome, seed 193, no shader errors): the zipline at (224, 96) and the gear
lift at (1520, −3188) show their rope. The haul rope is checked in the game by its numbers ("The rope in hand"), not
on screen; the bridges' ropes by the tests only. Not measured: the GPU cost.

Not built:

- other players see none of the ropes of objects in their own game that another player is hauling (each game draws
  its own hauler's rope only);
- a rope bending round a wheel or a drum (the runs meet at the wheels' tops, the lift's rope runs straight);
- rope pieces casting shadows the same way: a piece 0.7 m and longer is in the shadow-casting set, a shorter one not.

### The rope in hand

While a cart or a wagon is in hand, its rope is the engine's soft body as a rope (`world.addRope`, `holdRope`,
`readRope`, `removeRope`; `ROPE` in world.ts): a line of points, as many as the pieces it is drawn as plus one, each
piece `len / pieces` long and not stretching, its two end points massless and held where the hands and the board are.
So it hangs as a hung rope does, swings when the hands move and stop, and lies on the land and ruins where it is long
enough to reach them. It is made when the rope is first drawn and taken out when it is let go (`session.heldRope`); it
meets the land and ruins only (its own layer, `LAYER.ROPE`: in the simulation's pairs with the static layer, in none of
the queries'), and sleeps once still.

Rulings:

- **Only the rope in hand** (and a cut rope's halves, below). It is the one whole rope in the game that goes slack in play: a bridge's drawn ropes run plank to
  plank, centimetres long; a zipline's cable is taut with its sag set; the lifts' ropes carry their decks and weights,
  and the gates' closers are springs (pushing as well as pulling), so a soft rope there would be the straight line
  drawn now; a pot's chain is a rigid body on a cone joint and swings already. Cost if wrong: a counterweight lift's
  rope with both its ends resting (slack) is still drawn as three straight runs.
- **It meets the land and ruins, nothing else.** It is there to be seen, and the engine's soft bodies push the moving
  bodies they meet. Cost: it passes through crates, the cart and the horse.
- **Damping 2 /s.** Swept 0.4 to 3 on a 3 m rope across 2 m: at 0.4 it still swung at 10 s and slept after 645 steps;
  at 2 it hangs at rest by 3 s, sleeps after 208 steps (3.5 s), and still swings 0.43 m past where it then hangs when
  its ends are carried 1 m aside in 0.25 s; at 3, 0.29 m. Cost if wrong: its swings die sooner than hemp's.
- **Held after the step, where its ends are drawn, and carried on.** `holdRope` puts the end points where the hands and
  the board are drawn and gives them the speed they came there at; the engine moves massless soft-body points by their
  speed (measured: held at z 0.05 going 3 m/s, after one step 0.10), so the rope does not trail its ends by a frame,
  and its drawn ends are always at the hands and the board. Cost: the board is drawn up to one step behind where the
  engine has it, so at a canter (8.4 m/s) the rope's end at the board is up to 0.14 m behind it (worked out, not
  measured).
- **Laid hanging.** It is made along the parabola `hang` draws, so it does not drop and bounce when taken in hand.

Measured (tests/physicsSlackRope.test.ts): a 3 m rope across 2 m is 3.000 m along its points and sags 0.955 m (five
pieces of 0.6 m rest 0.956 m low, worked by hand; a smooth rope, a catenary, would hang 1.006 m low). A 4 m rope from
0.8 m and 0.5 m up, 1 m apart, lies with 4 of its 8 points on the ground, its lowest 0.020 m up (its points' radius),
where the parabola went more than 0.3 m into the ground. Its ends carried 1 m aside in 0.25 s, its middle swings 0.429 m
past and is 0.006 m off 6 s later. The origin moved 50 m, it hangs where it hung (within 0.01 m). The engine's first
step with a soft body grows its pools once (96 kB); 20 ropes made and taken out after that leave less than 1 kB (50 left
0 bytes in a separate run). In the session (tests/physicsCart.test.ts): the walker steps 0.4 m across the slack rope in
hand and stands, and its middle swings 0.125 m across in the half second after (the parabola: 0.001 m); let go, the
engine has no rope left. In the game (headless Chrome, seed 193, the cart 99 m from the spawn camp, read from the page):
the rope taken at 0.8 m is the engine's rope of 3 points; walked away 2 s and stood, the cart rolled on to 0.43 m from
the hands, and the rope's middle hung 0.32 m under the line between its ends (two pieces of 0.4 m across 0.43 m: 0.337 m,
worked by hand); its ends were within 0.005–0.08 m of the hands and the board (one step behind them; it is drawn at
them); let go, it was gone; no page errors. Not seen on screen: at 0.43 m from the board the hero's body hides it.

Cost: one rope held moving over the land's window, 16–19 µs a step (an empty world, about 1 µs), the same with 3 points
as with 6 (the engine's own cost of a soft body), and only while a rope is in hand. Measured with `bun` on the M1, the
median of 1200 steps, both orders.

### Cut ropes left hanging

A cut zipline cable or counterweight lift rope (`PhysicsSession.cut`) is not gone: each half is the engine's rope (as
the rope in hand) tied where the rope was tied and loose at the cut (`addRope(…, loose)`: its last point has mass, and
`holdRope` holds only the first). `Joints.uncable` and `unpulley` say where the stroke met the rope; `Hanging`
(hanging.ts) makes the halves, holds their tied ends each frame and draws them into `ropeLines`. They hang, swing, fall
onto the land and lie along it, and sleep once still, there for the rest of the session.

Rulings:

- **Tied where the rope was.** A cable's halves hang from its two post tops, a lift rope's from the deck's top and the
  weight's (the wheels are not bodies, so the rope comes off them). Cost if wrong: a cut lift rope's longer half does
  not drape over its wheel; both fall at the deck and the weight.
- **Each half as long as its part of the rope,** laid where that part was: a cable's from post top to the cut, a lift
  rope's along its runs (`left` and `right`, each from its tie to the cut). Pieces of 1 m, at most 32 (an 80 m cable's
  half: 2.5 m pieces); a half under 0.3 m is not hung.
- **Past the window, the bare land.** The engine has land only in the window (64 m round the player) but a cable is up
  to 80 m long, so its far half hangs from a post the engine has no land under. A rope's points past the window stop
  where they sink into the land there (`world.beyond`, the session's `elevation`, looked up again only once a point is
  0.25 m from where it last was), and a rope stopped there sleeps once it has been still 15 steps (the engine's own
  sleep test sees the step of fall it gives those points first, and it never slept). Cost: past the window a rope stops
  dead on the land, sliding down no slope and meeting no ruins; when the window comes to it, it lies on the land as it
  is there, within a few centimetres of the window's.
- **There for the session,** like the cut. Cost: a soft body asleep for each half (no cost measured asleep, below).
- **It meets the land and ruins only,** as the rope in hand: it falls through the deck, the weight and crates.

Measured (tests/physicsSlackRope.test.ts): a 2 m rope loose at one end, let go from 3 m up, hangs straight down to
1.000 m, its loose end 0.007 m off the line under its tie, 2.000 m along it; 3 m from 1 m up, it lies with 4 of its 7
points on the ground, 3.000 m along it; held, only its tied end goes where it is put. With no window (all of it
past one) and a sloping land told of by `beyond`, a 4 m rope from 3 m up lies with 4 of its 8 points on that land,
3.995 m along it, and sleeps. In the session: the first zipline of the seed (39.0 m) cut at 0.3 of the way hangs in two
from its posts, 12.03 m and 27.84 m long for 12.03 m and 27.84 m of cable, their free ends 0.021 and 0.023 m over the
land after 5 s, nothing lower than 0.025 m under it (the window's land, sampled every 0.5 m, against `elevation`; the
far half past the window: 0.019 m over it) (tests/physicsZip.test.ts). The first lift's rope cut between its wheels
hangs 7.16 m from the deck and 2.58 m from the weight, 9.73 m in all as it was, its lowest point 0.020 m over the land
(tests/physicsHoist.test.ts).

In the game (headless Chrome, seed 193, read from the page): the 39.0 m zipline at (224, 96) cut 0.4 of the way down,
4.0 m over the land, hangs as two halves from its post tops, 16.03 m and 23.84 m long (18 and 25 points), both lying on
the land within 0.4 s of being seen (the frame taken in between), nothing lower than 0.020 m over it (their points'
radius), both asleep by 6.4 s; the window held all of the top half and 12 of the foot half's 25 points. Seen on
screen: the cable across the sky before the cut, after it the top half lying across the slope; at 15 m it is hard to
make out in the grass. No page errors. The lift's halves are checked by the tests only.

Cost: a half falling and swinging, 32–47 µs a step (12, 42 and 62 m halves; an empty world, about 1 µs), until it
sleeps after 3.2–5.3 s; asleep, 1.0–1.3 µs against 0.9–1.1 µs with none. Points past the window looked up the land 20
times in all for the 42 m half, 40 for the 62 m one (about 9 µs each). A cut cable makes two. Measured with `bun` on
the M1, the median of 900 steps.

## Banners

Cloth hangs at camps and gated ruins. A camp has a standard 3 m from its fire: a pole 2.65 m tall and a 1 m bar across
it 2.5 m over the land, square to the wind give or take 30°, the pole 0.11 m upwind of the bar (`standardOf`, props.ts;
none where the land there is wet or steeper than 0.5). Pole and bar are props (too big to
break or take), each pinned where it stands by a hinge with no play: moving bodies, so the cloth meets them. A banner
hangs from under the bar's middle. A gated ruin hangs one from each gate pillar, 0.3 m under its top and 0.05 m off the
face the wind blows away from (`bannerSites`, banners.ts).

A banner is one of the engine's soft bodies (`PhysicsWorld.addCloth`): 5 × 9 points 0.2 m apart (0.8 by 1.6 m, 64
faces), its top row held where it was hung, each point 12 g and 3 cm in radius, 3 solver passes. `Banners`
(banners.ts) hangs each banner whose top row starts within 96 m of the hero and takes it down beyond 128 m. It looks
the land over again only once the hero is 8 m from where it last looked (a look costs up to 190 µs), so a banner is up
by 88 m at the latest. The 4 nearest within 48 m are awake; the rest hang still, asleep.

**The wind.** Before each engine step each awake banner takes the grass's wind × 14 at the middle of its top row: 1.9
m/s on average, 4.2 m/s one moment in ten. `clothWind` pushes each face along its normal, `0.6 · area · (n̂·v) · |v|`,
a third to each corner. The hero's gust (P) adds its own wind for its 0.3 s: 10 m/s at the hero, down to nothing at
8 m and outside 37° of the way the hero faces (`Forces.gustAt`).

**What it meets.** The hanging part lies on its own layer, `CLOTH`: actors (the hero, foes, beasts) push it aside and
moving bodies (crates, the standard's pole and bar) hold it back; the land, trees, ruins and other banners do not, and
rays and `wakeBox` pass through it (queries use a layer table without the `CLOTH`–`MOVING` pair). A part torn off is a
moving body: it meets the land and crates and sleeps once still.

**Cutting.** Combat hands each blade stroke and each arrow step to `PhysicsSession.cut`, which hands it on to
`Banners.cut`. A level stroke is a blade's: `sliceCloth` cuts across each banner it sweeps, 0.9 m over the stroke (the
fight swings 0.3 m over the feet, so it cuts chest high), within 50° of the way it swings. Any other stroke is an
arrow's step: `tearCloth` tears the faces it crosses and those within 0.2 m of where it crossed. The torn faces'
points are given 1 m/s along the stroke, and what no longer hangs from the top row falls as a soft body of its own.
Only banners whose middle is within the stroke's length + 2 m of its start, where the land's window holds them, are
tried (off it, a torn part would have no land under it).

**Drawing.** After the engine's steps `Banners.draw` puts each banner's points and faces into `clothDrawn`
(rocks/field.ts). `packRocks` packs each whole, chunk-local, with a normal at each point (the sum of its faces'), up to
2048 points and 8192 face corners (42 banners): past that the last are left out whole. `gpu/rocks.ts` draws them with
one indexed draw after the rocks (`vsCloth`, rocks.wgsl.ts) and into the trees' shadow map (`vsClothShadow`). The
shader dyes them red wool, with a gold band along the foot and a weave up close. Anything else put into `clothDrawn`
(a tent, a sail) is drawn the same way; one marked `canvas` (a tent's) is drawn as undyed linen. Capes are packed
after them (Capes, below).

Measured (tests/physicsCloth.test.ts, tests/physicsBanners.test.ts, tests/rocksCloth.test.ts), the spawn camp's
banner: awake, its foot hung 0.30 m downwind on average and swayed over 1.21 m in 4 s. The hero's gust from 3 m
downwind blew its foot back 0.15–0.40 m and laid it on its pole: its middle stopped 0.029 m short of the pole's face.
A blade stroke from 1.5 m off cut it across: within 3 s the part below lay on the land, and the top row had not moved.
An arrow through its middle tore a hole; one 0.6 m past its edge tore nothing. Asleep (the hero 60 m off), no point
moved in 2 s. Keeping banners in play while walking by the camp: 1.2–1.3 µs a frame. Cut and left at once (the hero
60 m off 10 frames after), what was cut off slept 0.313 m over the land ("Kept as left": it fell through before).

On the CPU (throwaway scripts, one machine, two runs each), a banner's engine step costs:

- 11.4–11.8 µs in still air, 14.0 µs in a 4 m/s wind;
- 12.5–12.7 µs and 15.3 µs by its pole and bar;
- 33 µs while a held 10 m/s gust presses it on the pole.

A whole session frame at the spawn camp, its one banner awake, took 39–52 µs against 12–18 µs with banners left out:
26–35 µs more. Of that, the wind took 3.6–5.0 µs, `near` 0.2–0.4 µs and `draw` 0.2–0.7 µs; the rest is the engine's
soft-body step. `packRocks` took 2.2–2.8 µs with the banner and 0.6–1.0 µs without. One look over the land for banners
took 140–190 µs at the spawn camp. Over 60 places it took 0.5 µs at the median, 85 µs at the 90th percentile and
183 µs at most. Not measured: the GPU cost.

Seen in the game (headless Chrome, seed 193, no shader errors): a camp's banner hangs from its standard's bar, red with
its gold hem, leaning and rippling in the wind, and the hero's gust swings it. That was before the cloth met moving
bodies and before the 8 m look; it has not been run in the game since.

Not built:

- tears kept across sessions: met in a new session, a banner is whole (taken down and back, it is kept: "Kept as
  left");
- other players told of a tear;
- the banners' wind on the grass's clock: theirs is the session's own, so a banner and the grass by it sway apart;
- banners meeting the land, trees, ruins or each other: meeting the land would cost ≈55 µs a banner (measured), and a
  ruin's banner goes into its pillar under the gust;
- a sleeping banner meeting moving bodies (inferred from how the engine steps soft bodies, not tested);
- faces meeting bodies: only the points do, so a face can pass a pole's corner;
- a torn-off part blown by the wind or pressing a plate; a new part may miss a body in its first step, and one
  falling as the land's window moves can drop through the land;
- a blade reaching a ruin's banner that hangs above it, or a camp banner's foot that a strong wind has lifted above it;
- combat hearing that a cut tore (an arrow flies on, no sound), and telling a dead-level arrow step from a blade;
- banners moving beyond 48 m or past the 4 nearest; banners fading in and out at 96 and 128 m; more than 42 drawn;
- a banner hanging from its bar: it hangs from where the bar was put;
- another dye; sails and capes (tents are built: see Tents);
- banners moving in fly mode (no physics runs there).

shortcuts in the code: the wind's clock; a
dead-level arrow step is taken for a blade; meeting the land; a torn part is not blown; the rim's points weigh as much
as the middle's; a new part may miss a body in its first step.

## Trebuchets

**Compound bodies.** `PhysicsWorld.addCompound(parts, x, y, z, q…, kind)` makes one rigid body out of several
boxes, balls and drums. Each part has its own place (`at`), turn and density (1000 kg/m³ if left out), so the body's
mass and centre of mass come from its parts. `read()` gives the body's origin, not its centre. Measured
(tests/physicsCompound.test.ts):

- an arm of a 3 m oak beam and a 0.5 m stone box weighs 560 kg;
- hung by its origin, it swings its heavy end down to 1.50 m under the pivot;
- rays meet each part where it was put and pass between the parts;
- a dropped sledge rests level on its runners;
- 500 compounds made and freed leave the engine's heap as it was.

**Mutable compounds.** `PhysicsWorld.addMutable(parts, …)` is the engine's mutable compound shape: made as
`addCompound`, its parts numbered 0, 1, … in the order given. `addPart(h, part)` puts one on (`at` in the body's
frame) and returns its number; `dropPart(h, id)` takes one off; `partsOf(h)` lists them. After each change the
shape's centre of mass is found again (`AdjustCenterOfMass`) and the engine told (`NotifyShapeChanged`), so the body
and its other parts stay where they were while its mass and turning weight follow. Measured
(tests/physicsMutable.test.ts):

- two 64 kg boxes weigh 128 kg; one taken off, 64 kg, and rays meet only the other, where it was;
- a beam balanced on a hinge stays level (0.000 rad after 1 s); one end taken off, it turns 2.779 rad in 1 s and
  its axle stays put (within 0.02 m);
- a 262 kg granite ball put on 1.5 m out is met by a ray there, and taken off by its number;
- a body moving at (3, 0, −2) m/s that loses a part goes on at that speed (within 1e-5);
- 200 made, changed and freed leave the engine's heap within 960 bytes.

Ruling: a body changes its parts only while no joint holds it (`addPart` and `dropPart` throw otherwise). The
engine's joints hold to a body's centre of mass, and this build of it has no `Constraint::NotifyShapeChanged`, nor a
way to read a joint's settings back: a joint left as it was would hold the body by the wrong point (measured: the
beam above, hinged throughout, did not tip at all). So the caller unjoins, changes the parts and joins again. Cost:
each kind of joint on a changing body is the caller's to make again (the trebuchet makes its hinge again).

**Where one stands.** A counterweight trebuchet stands near each camp, facing it (`trebuchetOf`, trebuchets.ts).
It tries 8 directions round the camp (from a hashed start) at 30 m, then 26 m, then 34 m. It takes the first place
where its whole base is on dry land: none of the 4 points along it steeper than 0.5, and all within 0.4 m of each
other in height. It is built on the highest of those points, so the base floats up to 0.4 m over the land. All of
the 100 camps about the spawn have a place (measured). With one distance and a 0.15 slope limit, 86 had one, and
the spawn camp did not.

**The trebuchet.** The frame is one static compound: a base beam from 3.6 m behind the foot to 1.6 m before it, a
foot across it, and two posts 0.7 m either side, up to the axle 3 m over the land.

The long end is 4 m from the axle. The arm is one dynamic mutable compound: a 5 m oak beam, 0.24 m thick, 500 kg/m³ (144 kg),
a stone box at its short end, 1 m from the axle, 1.2 m along the arm, 1.6 m through its swing and 1.1 m across, 4000
kg/m³ (8448 kg), and, while loaded, the stone in its cup, a 0.5 m ball of granite (2600 kg/m³: 170 kg; the slung
stone's own body weighs 165 kg). It is hinged on the frame about the axle with no limits and 400 N·m of friction. It comes into play cocked: the long end 150° round from level forward (behind and low, its tip 1.0 m over
the land), held there by a rope from the top of the base, its stone in the cup 0.35 m past the long end.
`Trebuchets` builds each one within 96 m of the hero (looking again each 8 m it moves) and takes it down beyond 128 m.
Each camp's place is found once and kept (up to 512 camps), since finding one can look at the land about 500 times.

**Letting it go.** The action key within 3.5 m of its foot unties the hold rope (`PhysicsSession.pull`, after
bridges, lifts and ziplines). So does a blade stroke or an arrow step within 0.4 m of the rope (`PhysicsSession.cut`,
after banners). The counterweight drops and the arm swings the long end up and over. Each frame after the engine's
steps, once the long end has come over to 135° (its tip then moving forward 45° up), the stone leaves the cup at
the speed the arm gives it there (ω × r): its part is taken off the arm (the hinge made again about the axle, since
the arm's centre of mass moves) and the arm swings on without its weight. It is a free tier-1 stone named (1 000 000, a count). It harms whoever it
comes down on (`struck` 0). It has no cell, so it is never sent to the others. The last 6 stay; an older one goes.

**Winding back.** The action key again, once it has thrown, drives the hinge's motor at 0.8 rad/s with up to
279 kN·m. That is 1.5 × the counterweight's most pull at the game's gravity of 22 m/s² (8448 kg × 22 × 1 m ≈
186 kN·m). The motor always turns the long end up and over, never down through the base. Once the long end is back
within 0.03 rad of cocked (read from the arm's turn, not the hinge's, which is made anew at each throw), the motor
stops, a stone is put in the cup as a part of the arm (the hinge made again), and the rope is tied again.

**Its weight.** Rulings: the cup stone is granite, 2600 kg/m³, so it weighs about what the slung stone's own body
does (170 against 165 kg; that body is a hull at the engine's 1000 kg/m³ over a larger shape); with it on the arm, the
old counterweight (a 0.8 m box, 2 t, on a 1.2 m short arm) let go at 14.3 m/s and came down 10.3 m on, a third of
the way to the camp. Measured with the stone on, for counterweights of 4000 kg/m³ (m along, through, across; short
arm): 1.0 m cube, 1.2 → 18.7 m; 1.1 m cube → 20.4 m; 1.2 m cube → 23.2 m; 1.3 m and up did not throw (wider than the
posts' 1.2 m gap, it jams); 1.2 × 1.2 × 1.1, 1 m → 21.7 m; 1.2 × 1.6 × 1.1, 1.2 m → 22.7 m; 1.2 × 2 × 1.1 (10.6 t),
1.2 m → 23.1 m; **1.2 × 1.6 × 1.1 (8.4 t), 1 m → 23.6 m**, taken. Past about 7 t more weight barely helps: the arm's
lengths set how fast its tip can go. Cost: the shot lands 23.6 m on, short of the camp's middle (30 m) though within
its ring, where it used to land 26.2 m on; the counterweight is 50 × its stone (historic ones were nearer 100 ×).

**Drawing.** `Trebuchets.draw` puts each piece into `piecesDrawn` (rocks/field.ts), 11 numbers a piece: its middle,
its turn, its full size and its kind. That is 4 frame beams, the arm's 2 and the stone in the cup. `packRocks` packs
them after the ropes: a beam as a crate stretched to its size (wood, so it counts toward the props), a stone as a
field stone. The hold rope goes into `ropeLines`.

Measured (tests/physicsTrebuchet.test.ts), the spawn camp's trebuchet:
- cocked, its stone 3.77 m behind the foot and 0.83 m up, solid (a ray from above meets its top);
- the arm weighs 8762.2 kg loaded and 8592.0 kg once it has thrown (the stone's 170.2 kg), and is loaded again once
  wound back;
- the action key let it go 31 frames later at 22.0 m/s, 42° up;
- the stone came down 23.6 m on, 0.00 m aside (the camp is 30 m off);
- a knee-high blade stroke through the rope let it go too;
- winding back took 2.68 s from where the arm had swung to; it held cocked and threw a second stone.
The throw is short of what 22.0 m/s would carry on Earth: the game's gravity is 22 m/s².

On the CPU (throwaway script, one machine, with the test suite running alongside, so loose): an engine step with
the arm swinging took 12.9–19.3 µs at the median as a mutable compound and 13.2–23.5 µs as the static compound it
was (three runs alternating); taking the stone off, making the hinge again and putting the stone on took 11.1 µs.
Measured before, with the old arm (a static compound, 2 t), and not measured again: the session frame's median at
the spawn camp's trebuchet against the same place with it left out, four runs alternating:

- cocked: 6.7–18.6 µs more. The arm sleeps (checked: no body awake over 10 s), so this is the game's side (reading
  the arm and drawing it each frame); which part costs it is not known;
- throwing (the second after the key): 25–32 µs more;
- winding back: 27–30 µs more.

Finding a camp's place the first time took 354–382 µs at the median over 97 camps, 596–609 µs at the 90th
percentile and 0.9–1.0 ms at most. A look about the hero once the camps near it are known took 6 µs at most. Not
measured: the GPU cost.

Not seen in the game: it has been tested and measured, not looked at in headless Chrome.

Not built:

- a sling (real trebuchets throw from one, further);
- the others seeing the same stone: each game throws its own (the shot and the winding are told: "Others see it");
- shots kept across sessions: met in a new session, one is cocked and loaded (taken down and back, it is kept: "Kept
  as left");
- the hero meeting the frame (its capsule does not meet static bodies) or the arm (it passes the hero);
- keeping trees, ruins and other camps' rings clear of where one stands;
- foes working it, or aiming it: it throws where it faces, at its camp;
- a mesh of its own (it is drawn as stretched crates), and a prompt for the action key;
- a slower stop: with 400 N·m of friction the arm swings on for several seconds after a throw.

shortcuts in the code: trees, ruins and rings not kept clear.

## Watchtowers

- Where: a camp whose trebuchet's stone comes down on gentle, dry land clear of the fire, its crates and wagon, trunks,
  ruins and the seed's boulders gets a lashed timber tower (`towerOf`, `TOWER`). Its middle is 23 m along the
  trebuchet's line, and a corner faces the trebuchet. 55 of the 100 camps about the spawn have one (74 before walls:
  a camp in every other camp cell where a wall fits has the wall instead, "Walls").
- What: 13 of the game's own objects (four posts, a floor 3.4 m up, four rails, four braces). They are held by 20
  lashings, each a ball joint (the engine's point joint) where two timbers meet, giving alone past 15 kN. It stands by
  its braces, as a real one does; knock out a post and it folds. Its parts are in play together while it stands
  (`RockBodies.anchor`).
- Measured: standing 5 s, its parts move under 1 mm. The spawn trebuchet's stone brings it down (all 13 parts move over
  1 m, the floor falls 4.0 m). At other camps the stone mostly glances off the near post and the tower stands (0 to 1
  of 13 parts moved at four camps): the shot is the same everywhere and comes down about 52° steep. A 512 kg crate at 12 m/s knocks 4 lashings loose. A lashing that gives is sent to the
  other players (state 8).
- Rulings:
  - Ruling: lashings are ball joints, not fixed ones. Fixed joints made it one rigid body: struck, only the floor fell.
    Cost if wrong: a tower racks more freely than real lashings would let it.
  - Ruling: 15 kN a lashing. The worst load while it settles is 8.9 kN (the solver hangs the floor from one diagonal),
    and the stone still brings it down up to about 20 kN. Cost if wrong: a heavier blow elsewhere than measured may
    not bring it down.
  - Ruling: posts stand on the land, not pinned. Pinned feet held the frame up while lashings gave. Cost if wrong: a
    tower slides as a whole when shoved hard at its foot.
  - Ruling: a standing tower is a wall to the hero and foes (their 9 kN push broke lashings). Cost if wrong: a loose
    part can be pushed only once it is free.
  - Ruling: camp keys below 0 (every camp west of x = 0) were taken for the spawn camp's, so those camps had no crates,
    banner or tower. Now only key −1 is the spawn camp. Cost: their trebuchets face a new way; their crates appear.
  - Ruling: towers and wagons are placed clear of the seed's boulders as laid (`laidRocksNear`), not of the session's
    rocks, which move in play and are absent in a view without rocks. Cost: none measured (the same towers on fresh
    fields, 300 camps × 3 seeds).
- Cost: +14 µs a frame standing, +83 µs while it falls (spawn trebuchet, warm medians of 3 runs; 62 vs 48 and 160 vs 77).
- Limits: a horse's capsule pushes without limit, so a horse walked into a post at 1.5 m/s knocks 5 to 7 lashings
  loose. Camps' banners still stop at cell x 0 (their names' range).

## Walls

- Where: a camp whose trebuchet's stone comes down on dry land, level enough to lay stone on, clear of the fire, its
  crates and wagon, trunks, ruins and the seed's boulders, gets a dry-stone wall across the line (`wallOf`, `WALL`). It
  stands where the stone, coming down, is 1 m over the land: the shot is the same at every camp (`WALL.shot`, the
  stone's release as measured, stepped as the engine does to within 1 cm), so the stone strikes its face. In every other
  camp cell it takes the place of the tower where both fit, and it stands wherever a tower can't. 26 of the 100 camps
  about the spawn have one, none with a tower.
- What: 42 dressed stone blocks (`ashlar`, a new rock kind: a chamfered cube, scaled to 0.6 × 0.3 × 0.4 m) in 5 courses,
  8 long, laid in running bond (every other course starts and ends with a half block). The bottom course sits on the
  land at each block's foot, the rest level over it. Nothing holds them but their weight and friction. A block's name is
  (`PROP_TIER`, `cellName(WALL, cell x)`, cell z × 128 + 64 at the spawn camp + its number). While its blocks lie where
  they were laid (within 0.1 m), they are in play together and are a wall to the hero and foes, as a standing tower is.
  A block in deep water sinks (stone): it doesn't float as crates do.
- Measured: standing 5 s, its blocks move at most 5 mm. Walked into, it stops the walker and no block moves. The first shot
  knocks 2 to 3 blocks over 0.5 m, the second (wound back, let go again) 9 to 10 of 42: a breach (the three walled camps
  nearest the spawn). A 512 kg crate at 12 m/s knocks 17 blocks over 0.2 m. In the game (the walled camp nearest the
  spawn), all 42 in play, 3 blocks out after the first shot and 9 after the second, the breach seen, no page errors.
- Rulings:
  - Ruling: walls take every other camp cell's towers (by its cell x + z), not a hash: a hash gave 8 walls in 50, as it
    went with the trebuchet's own. Cost: towers 74 to 55 of 100 camps; most towers stood the stone anyway.
  - Ruling: dry stone, not mortar (fixed joints between blocks). Mortar weak enough for the stone to crack (5 kN) broke
    while the wall settled; strong enough to settle (15 kN and up), the stone never cracked it. Cost if wrong: a wall
    comes apart more freely than a mortared one would.
  - Ruling: the wall is placed from the measured shot, not at a set distance as the tower is: there the stone came
    down short of its face, or glanced off the tower's post when the wall stood behind one. Cost if wrong: if the trebuchet changes, `WALL.shot` must be measured again
    (tests/physicsWalls.test.ts fails: the stone no longer strikes it).
  - Ruling: blocks at the engine's 1000 kg/m³ (72 kg each), not stone's 2500, so that two shots breach it. Cost:
    blocks are lighter than real stone when pushed or thrown.
  - Ruling: no more than 0.3 m between the highest and lowest block feet. Cost: the spawn camp has no wall (1.44 m
    there), and about 30 % of camps fail on it.
  - Ruling: the land window must hold a wall's length along it but only its thickness across (`windowHolds`' edge
    on each axis, `RockBodies.anchor`'s reach on each): with one reach both ways, a wall wasn't in play from the
    trebuchet's foot. Cost: none measured.
- Cost: +36 µs a frame standing, +106 µs after the stone comes down (the walled camp nearest the spawn, the hero by its
  trebuchet, the same session with and without the wall, warm medians of 6 runs each, both orders; 71 vs 35 and 168 vs
  62).
- Limits: a third shot adds little: the stone passes through the breach. A wall is not rebuilt, and a block knocked out
  is a loose stone like any other.

## Log traps

- Where: under a ruin's lintel that is not the gate's (the front row's first, nearest the middle), wherever a catch rope
  staked on the platform can hold the log back and the rope and the log's swing clear the ruin's stones (`trapOf`,
  `TRAP`). 172 of the 300 ruins about the spawn have one (166 and 165 of 300 for seeds 7 and 4242).
- What: a timber 0.36 m square and 0.3 m short of each pillar (560 kg for a 4.32 m log), hung by two ropes from the
  lintel's underside so it hangs 1.1 m over the platform (chest height), and held back 35 to 60° into the ruin by a
  catch rope to a stake on the platform. All three are the engine's rope joints (`Joints.rope`), drawn as a bridge's
  are. An engine sensor fills the gap under the lintel (1.2 m high, 0.6 m deep): anyone in it (the hero, a foe, a
  horse) or any object lets the log go (its catch rope cut), and so does cutting the catch rope. It swings out through
  the gap and back, striking what stands in it (the impacts' blows); its swing dies at 0.2 /s.
- Measured (the spawn's nearest: a 4.32 m log on 5.74 m ropes, held back 47°): held, it lies 0.045 m from where it was
  placed, still. Walked into, it goes once the hero is half a metre into the gap, swings at most 8.04 m/s (a free fall
  gives 8.97) and 3.61 m out past the gap. It strikes a hero standing in the gap at 7.25 m/s. A crate thrown through
  the gap lets it go. Cutting one of its hanging ropes drops that end 1.35 m. It is at rest 35 s after it is let go,
  plumb in the gap. A horse walking into the gap lets it go too. Its letting go is sent to the other players (state
  9), and their word lets it go here. In the game (seed 193, the trap at (18819.6, 20892.3): a 4.94 m log held back
  58°), the hero stepping into the gap lets it go; it swings 3.57 m out past the gap and back, no page errors.
- Rulings:
  - Ruling: the catch rope really holds the log (the engine's rope), not a hidden latch. A rope holds only where it
    pulls flat enough (across over down more than 1.25 × the tilt's tangent), so the stake goes by the far row's
    pillars and the tilt is the steepest that holds: 37 to 60° (median 56°) over 900 ruins, 7.9 to 12.6 m/s at the
    bottom. Cost if wrong: about 44% of ruins have no trap.
  - Ruling: the log's damping is 0.2 /s (its ropes rubbing on the stone). The engine's 0.05 left it swinging 113 to
    117 s, at 41 to 54 µs a frame. 0.2 brings it to rest in 32 to 35 s and keeps 0.90 of the first swing's speed (0.1:
    60 s and 0.93; 0.3: 21 to 23 s and 0.86). Cost if wrong: a real one may swing longer.
  - Ruling: one trap a ruin, let go once a session. Cost: walked through again, it hangs harmless; a new session hangs
    it held back again.
  - Ruling: the sensor lets it go for any object in the gap, one at rest too (as the plates' sensor feels a crate at
    rest), so something lying in the gap lets it go as soon as the log comes into play. Cost if wrong: a trap that a
    crate rolled into goes off unseen.
- Cost: +4 to 11 µs a frame held (its sensor), +41 to 54 µs while it swings (about 35 s), at the spawn's nearest trap
  (medians of 3 paired runs: held 20 vs 9, 16 vs 7, 8 vs 4; swinging 62 vs 8, 54 vs 6, 44 vs 4).
- Limits: a cut hanging rope is gone whole (not left hanging). No stake is drawn
  where the catch rope meets the platform. None past cell x −32768 to 32767 (its names' range).

## Felled trees

A blade's level stroke (`cut`, which the game calls each frame of a swing's hit window, knee high) cuts into each tree
of the land it passes within 0.1 m of the bark of, at the stroke's height (`FELL.edge`; `physics/felling.ts`). A tree
adds up the frames a blade was in it, and falls once they come to 0.8 s a metre of its radius where struck
(`FELL.per`): a birch in 2 strokes, an oak in 5. What a tree has taken stays in it for the session.

- Its stump stays: the tree's circle, 0.4 m tall (`STUMP`), kept by `forest/felled.ts` by cell for the seed (another
  seed forgets them, as it does the free rocks). `trunksNear` gives the stump in the tree's place, so all that meets
  trunks (the hero, arrows, horses, the engine's obstacles, rocks on the move) meets the stump; the tree's engine body
  goes (`Obstacles.drop`). Placement still sees the tree's circle, so nothing new grows there. The stump is drawn as a
  sawn log within 160 m of the hero (`piecesDrawn` kind 4: the rafts' log mesh, as wide as the trunk at the stump's
  top, sunk 0.15 m under its foot for a slope; `FELL.drawn`, `FELL.sunk`).
- The forest draws the tree no more: the tile it grew in is made again with its cell marked (`felledTiles`,
  `felledMask`: a bit a cell, the land's and the islands' apart), and `forestGen` leaves a marked cell empty. These
  lines are in `gpu/forest.ts` and `gpu/forest.wgsl.ts` and are not committed (see "The game's lines" below).
- Its trunk falls as the engine's body: a log (the rafts' log kind, the engine's cylinder, which rolls and floats),
  from the stump's top to the top of the trunk (where the crown begins), as thick as the trunk is on average there. It
  is a free rock (`addFree`) with no name the others know (key NaN). The crown goes with the felling.
- It tips the way the stroke drove into it (from where the stroke started to the trunk's middle). It is held at the
  stump by a hinge on the stump's top at the bark on that side (`joinHingeAt` to the world): its axis is level and
  square to the way it falls, and it is free from 0.1 rad back to 2 rad on. It starts turning just fast enough to bring
  its middle over the hinge with 0.4 rad/s to spare (`FELL.tip`). The hinge lets go once the log has turned slower than
  0.3 rad/s for 0.15 s, or after 4 s (`FELL.still`, `rest`, `hold`).
- On land, its rolling resistance is 0.15 (`FELL.roll`, as a rockslide's stone has: bark and stubs), taken off its
  turning about its own length (`setRoll(h, c, true)`, `dragAxle` in `world.ts`), not about the level line square to
  its way as for a ball, a barrel or a wheel.
- While it moves, the trunks round both its ends are made bodies, not only those round its middle (`reach`).
- Drawn as the rocks are. The rocks' shader culled a body by its size (a log's width), so a log 13.6 m long and 0.3 m
  across went undrawn while it stood and fell. It now culls by the body's longest side, never less than its size
  (`rockList`, `rocks.wgsl.ts`).

Measured, the tests (`tests/physicsFelled.test.ts`, by the spawn camp):

- a birch 0.22 m round where struck fell in 2 strokes: a log 11.42 m long and 0.132 m round; an oak 0.69 m round, in
  5: 3.70 m long and 0.380 m round;
- on level ground the birch lay still 2.28 s after it was felled: its length 3.5° off level and 3.5° off the stroke's
  way, its middle 5.81 m on and 0.08 m aside, its butt 0.11 m from the stump;
- the stump stands where the tree did, 0.4 m tall, drawn with its top 0.4 m over the foot and as wide as the trunk
  there; struck again, no second trunk falls; nothing of the log is sent to the others;
- an arrow's steps (a stroke that is not level) through a trunk for 2 s fell nothing;
- felled along a steep slope's level line, it rolled 7.00 m down the slope (2.33 m lower), turning 6.55 times;
- set down on a lake, it floats: afloat, its middle 0.037 m under the water line, 0.149 m round;
- the forest: the felled tree's tile is made again once, with its cell's bit set; another seed forgets the felling;
- falling free off its stump onto level ground (no hinge), the log came down with 137 J/kg. With its rolling
  resistance about its own length it never had more after that and lay still at 8.6 s; with none, 14.4 s; about the
  level line it rose to 318 J/kg and lay still at 9.2 s.

Measured, the real game (solo, no foes, headless Chrome; a birch on a hillside, the hero 1 m from it facing the way it
was to fall): two strokes of the J key felled it, a log 13.64 m long and 0.157 m round. It was 85.7° from level 0.05 s
after it was felled, 74.9° at 0.47 s, 58.5° at 0.88, 30.3° at 1.30 and 0.6° at 1.72. It lay still 2.28 s after it was
felled, 0.6° off level, its middle 6.28 m on and 3.21 m to one side of the stroke's way, its butt 0.24 m from the stump.
In the pictures the tree was no longer drawn, the stump was, and so was the log, all the way down. No page errors.

Cost (`bun bench/physicsFelled.ts`, by the birch on level ground, the median of 9 runs, twice): a frame 16.9 and 16.6 µs
with no tree felled, 43.7 and 44.7 with its log falling (its first second, on its hinge), 18.8 and 18.8 with it lying
still; a stroke's `cut` into a tree 2.7 and 2.8 µs; `trunksNear` 0.069 and 0.068 µs with no tree felled, 0.082 and 0.080
with 64 felled round it; a tile's felled cells for the forest (`felledMask`, 64 felled) 0.075 and 0.072 µs.

Rulings (2026-12-16):
- A tree falls after 0.8 s of blade a metre of its radius, the frames a stroke was in it added up. Cost: a birch
  falls in 2 strokes and an oak in 5, whatever the weapon.
- Any level stroke fells, a club's as a blade's: the game's stroke carries no weapon, as for ropes and crates. Cost:
  a club fells a tree.
- Trees of the land only, not an island's (the engine has no land under one) nor a cactus. Cost: those stand.
- The stump is the tree's circle, 0.4 m tall, given by `trunksNear`, so whatever meets trunks meets it, and placement
  still sees the tree. Cost: the stump is as wide as the tree's circle at its foot, wider than the drawn stump.
- The crown goes with the felling, and the trunk falls bare. Cost: no canopy falls or lies; a felled tree looks like
  a pole going down.
- Held at the stump by a hinge till it lies still. Free, a bare cylinder's foot skidded off the stump on the way down
  and struck the land on its rim, which spun it on its length at up to 47 rad/s for 6 s; it lay still at 8.6 s (14.4
  with no rolling resistance), held at 2.3 s. Cost: for up to 4 s the log turns only about the stump's rim; one that
  lands across something is held to its stump till then.
- Set turning so that its middle passes over the hinge with 0.4 rad/s to spare. A thick oak (4 m long, 0.43 m round)
  given 0.4 rad/s alone rocked back and stood. Cost: a thick tree starts down faster than a thin one.
- Its rolling resistance about its own length. About the level line (the rule for balls, barrels and wheels) a long
  body's turning gained energy (137 to 318 J/kg, measured). Cost: a log that skids along its length is slowed only by
  its friction.
- The stump drawn as a sawn piece of a raft's log. Cost: no rings and no roots.
- Fellings kept for the page, not saved. Cost: a reload regrows them.
- The rocks' shader culls a body by its longest side. Cost: long rocks and rope pieces are drawn a little farther out
  and nearer the view's edges (GPU cost not measured).

Not built: the crown, falling or lying; an island's trees and cacti; trees felled by anything but a stroke (fire, a
rock, a foe); a log that leaves the engine's window while on its
hinge loses its hinge; the log cut into pieces. Other long bodies (a raft's log on mud or sand) are still slowed about
the level line.

### The game's lines

Made at the owner's word (2026-12-16), not committed:

- `gpu/forest.ts` (the owner's): the jobs buffer holds two vec4i a tile, its place and slot and then its felled
  cells; each frame `felledTiles` adds the tiles where a tree was felled since the last frame, and `felledMask` fills
  each job's cells.
- `gpu/forest.wgsl.ts`: `forestGen` reads the two and puts no plant in a marked cell. It goes in with `forest.ts`:
  either alone breaks the forest's jobs.

## Soft balls

**Pressure soft bodies.** `PhysicsWorld.addBall(r, x, y, z, mass, pressure, roll)` is the engine's soft body closed
round a gas: an icosphere of 42 points and 80 faces on a sphere of radius r, its edges and bends kept by the
engine's distance constraints, filled at `pressure`. `readBall` gives its points (between steps, as bodies are),
`ballFaces` its faces, `pushBall` adds to every point's velocity (and wakes it), `removeBall` takes it out. Its points
are kept relative to where it was made, so the origin moving (`rebase`) moves the body, not the points.

Rulings (each with what it costs):
- skin stretch compliance 0, bend compliance 0.1: with the first bend tried the gas barely changed its shape; with
  this one it stands 0.571 m tall with its gas and 0.481 m with none. Cost: it squashes 5 % at rest, softer than
  leather;
- pressure 60: pressures from 20 to 400 all rested about as round (measured, lowest point 0.02 m each time);
- damping 1 /s (grass); with 0.3 and 0.1 it rolled 14–17 % further on the flat;
- rolling resistance `roll` (0.3 for a camp's ball): the engine's soft bodies have none, and on the spawn camp's
  0.28 slope the ball rolled 2.89 m off its place. Before each step, a ball touching something (a point within its
  0.02 m radius + 0.01 of its collision plane; the engine's own contact index reads −1 between steps) loses
  min(speed, roll × g × dt) of its mean velocity. Once touching and that slow for 15 steps it is put to sleep, or it
  creeps (0.10 m over 2 s, measured, without). Cost: it stops short. Pushed at 4 m/s on the flat it rolls 0.42 m with
  0.3, against 0.69 m with none: most of the speed goes in the first slide either way;
- drawn as the banners' cloth (red wool), since a closed skin of faces is what the cloth pass draws.

Measured (tests/physicsBall.test.ts), a 0.3 m ball of 0.45 kg:
- dropped 0.7 m onto the ground, it rests with its lowest point 0.020 m up (its point radius), 0.571 m tall and
  0.606 m wide;
- a 0.4 m box slid into it at 6 m/s knocks it 1.15 m on;
- on a 0.25 slope over 2 s it moves 0.017 m with 0.3 rolling resistance and 1.54 m with none;
- the origin moved 64 m under it, it stays where it was (within 0.01 m);
- 200 made and freed leave the engine's heap as it was (to the byte).

**A camp's ball.** Each camp has a leather ball by its fire (`ballSite`, balls.ts): 2.2 m out, opposite the
standard's pole (or at a hashed angle where there is no standard), not on wet land. `Balls` puts each in the world
within 64 m of the hero (looking again each 8 m it moves) where the land's window holds its place, and takes it out
when the window leaves it. Walked into, the hero's capsule knocks it on: it is an ordinary engine body.

Fixed 2026-11-30: it was put in the world 64 m out but the window holds about 31 m round the hero, so from farther it
fell through where the engine had no land (31.27 m under it after 3 s, the hero 45 m off) and never came back, still
counted in play. Now from 45 m there is none, and the hero come 4 m off finds it 0.02 m over the land, 0.05 m from its
place. The camp pots' walk tests now take more than bun's 5 s on a loaded machine (5.74 s seen in a full run, the ball
and the wagon both in play by the fire): they are given 30 s.

Measured (tests/physicsBalls.test.ts), the spawn camp's:
- it comes to rest 0.046 m from its place, its lowest point 0.019 m over the land, and stays still;
- the hero walking through it at 4 m/s knocks it 1.36 m on (0.79 m aside);
- with the hero 1000 m off it is not in the world, and is again when they come back.

On the CPU (throwaway script, one machine, an engine step with balls on a floor against none, two runs): asleep
1.0–1.2 µs (none: 0.9–1.0); one awake 28.6–32.7 µs at the median, 106–123 µs at the 99th percentile; 8 awake
213–221 µs. Not measured: the GPU cost.

Adding any body at the spawn camp (the ball, or a plain box there instead) tipped two tests that sat on a margin:
the break test's shallow throw (see "Breakable crates") and the rewind test's "moves 1 mm in 3 steps" (a slow rock
at the end of a slide moves 0.4 mm and turns 5e-4 a step, which the record counts as movement). Both now test what
the rules say.

Not seen in the game: it has been tested and measured, not looked at in headless Chrome.

Not built:
- kicking or throwing it: it is only walked into (and hit by what the engine moves);
- arrows or blades popping it, or the gas leaking;
- a leather look: it is drawn as the banners' red wool, its gold band at one pole;
- keeping where it was knocked across sessions: met in a new session, it lies by its fire (taken out and back, it is
  kept: "Kept as left");
- a bounce tuned: how high it bounces has not been measured.

Hay bales as the engine's volume soft bodies (tried 2026-11-30, dropped): the engine meets a rigid body with a soft body
only at its points' spheres, so a small box fell between the points; a stiff bale threw a 512 kg crate back at 0.66–0.79
of the speed it landed at (point damping and the contact's mass scale did not stop it), and one without its diagonals
had no stiffness against shear.

shortcuts in the code: drawn as cloth.

## Slimes

**Volume soft bodies.** `PhysicsWorld.addSlime(r, x, y, z, mass, give, roll)` is a ball's skin (42 points, 80 faces)
round a 43rd point at its middle, with no gas: each face and that point make a tetrahedron the engine keeps at its rest
volume (its volume constraints, `give` their compliance, 0 hard), and an edge (a spoke) ties the middle point to each
skin point. Its skin is soft (JELLY in world.ts: stretch and shear compliance 1e-3, bend 1), so its volume is what holds
it up: pressed flat, it bulges. A ball in all else (readBall, pushBall, setBall, removeBall; its middle point is in no
face, so the cloth pass draws its skin only).

Rulings (each with what it costs):
- skin compliance 1e-3, bend 1: with 1e-4 a plate did not squash it at all. Cost: it sags at rest, 0.64 m tall and
  0.71 m wide for its 0.70 m;
- spokes, compliance 3e-4: with none, a capsule walked through it pushed its skin through its middle point, the
  tetrahedra turned inside out and the solver blew up (points 1e9 m off). Of 18 settings measured with spokes (1e-4,
  3e-4, 1e-3; volume compliance 0 or 1e-6; 8, 10, 12 passes), one blew up (1e-3 with 1e-6 and 8 passes; 1e-3 blew up
  at 20 passes too): 3e-4 is the middle of what held. Cost: the spokes stiffen it, 0.64 m tall where 1e-4 gave 0.65;
- 10 solver passes a step (the ball's 5 blew up as often);
- volume compliance 0 (hard) in the game: 1e-6 kept 0.86–0.91 of its volume pressed, 0 kept 0.94–0.98.

Measured (tests/physicsSlime.test.ts), r 0.35 m, 12 kg:
- at rest 0.639 m tall, 0.708 m wide; pressed by a plate to 60 % of its height, 0.343 m tall and 0.835 m wide, 0.963
  of its volume kept; let go, 0.640 m tall again;
- with its volume let go (compliance 1e3) the same press leaves it 0.711 m wide, 0.702 of its volume;
- a capsule walked through it at 3 and 6 m/s, through its middle and 0.2 and 0.4 m off, then landed on it at 4 m/s:
  its points at most 0.463 m from their middle, its volume at least 0.957 of its own; 2 s on, 0.656 m tall and 0.999
  of its volume.

**The creatures.** slimes.ts: `slimeSites(cx, cz, seed)` gives a spot in about half the 96 m cells (hashed), on land 0.3
m over the water and no steeper than 0.35, with 1–3 slimes 1.4 m about it. `Slimes` puts each in the world within 48 m
of the hero where the land's window holds its place (about 31 m round the hero), and takes it out once the window leaves
it. Each hops every 1–2.2 s (hashed per hop), 4.5 m/s up and up to 2.2 m/s along: at the hero within 10 m, else to a
hashed point within 5 m of its spot; from the land only. One against the hero (its middle within 0.85 m of the hero's
middle line, between their feet and head) bites them: a quarter heart, knocked 3 m/s, once each 2 s at most. The session
gives these as `bites`; combat hurts the hero by them (combat/world.ts, its `hurt`). A stroke (the session's `cut`)
strikes it: a blade's (level) as a swing, its middle within 0.7 m of the stroke's line on the level and from 0.7 m under
the line to 1.2 m over it; an arrow's step within 0.35 m of its middle. Struck, it is knocked 3 m/s along the stroke and
2.5 up, and loses one of its 3 health, at most once each 0.3 s; with none left it bursts, gone for the session. Drawn as
cloth, kind 4 (the cape's teal).

**Others see them.** The game of the hero nearest a slime moves it. Each game tells the slimes it moves (`SAY.slime`,
24) every 100 ms while they move and once more at rest: the middle, the points' mean velocity, its hero's distance, at
rest or not, its health left. A burst is told too. The other games put it where it is told, moving as told; hurt there,
it is hurt here (the least health told is kept); burst there, it bursts here. The relay keeps a burst
(src/lib/net/relayKept.mjs), so a player who joins later finds it gone.

Rulings:
- a blade strikes a slime as a swing, not on the stroke's line (knee high, along the facing): combat strikes foes in
  the move's arc and reach, and on the line 3 of 6 swings taken while the hero stood free missed one hopping before
  them in the game (a slime mid-hop is over the line). Cost: a swing strikes one up to 0.7 m beside where the blade's
  line passes;
- a bite once each 2 s a slime: at once a second, against 0.85 s of the hero being unhurt after a blow and 0.42 s of
  stagger, the hero stood hurt at 6 of 8 presses of the attack key in the game. Cost: a slime stuck to the hero hurts
  them a quarter heart each 2 s, no faster;
- a game leaves a slime alone while another player it knows of is nearer it, even when their game tells nothing (the
  slime resting there). Deciding only by the words, as balls do, the other game's copy hopped away on its own once the
  mover's game had been silent 1 s. Measured: with another player by the spot and nothing told, the slimes went
  0.00 m in 6 s; without the rule, 3.62 m. Cost: two players about as near can both move it for a moment, each game's
  view of the other a tenth of a second late;
- its health and its burst told: a stroke played in the other game strikes the copy there, where that game has it, and
  can miss it; the slime would be left whole there. Cost: one more word a burst;
- only bursts kept by the relay, not where each slime is: a later joiner meets them at their spots, and the mover's
  game puts them right as they move. Cost: one resting where it was knocked is at its spot for the joiner till it moves;
- not heard landing: heard as a ball (leather, the wrong sound), the two slimes by the spawn camp made 2 impacts a
  second (landing at 3.7 m/s, 24–25 m from a crate test's crate, in the second it was to hear none), each told to the
  others. Cost: they hop without a sound.

Measured (tests/physicsSlimes.test.ts; the spot nearest the spawn camp, 37.5 m off, 2 slimes):
- 709 spots in 1600 cells about the origin;
- with the hero 25 m off they hopped up to 3.62 m in 6 s, at most 3.06 m from their spot, each at least 0.995 of its
  volume;
- the hero standing 6 m from their spot: the first bite came 5.28 s on (one in 6 s; they came to 0.67 m);
- two strokes knocked one 0.48 and 0.66 m along the stroke in 0.2 s; the third burst it, and it stayed gone;
- a blade's stroke struck one 0.6 m beside its middle and 0.9 m under it, not 1.1 m beside, 1.6 m under or 1 m over;
  an arrow's step 0.6 m beside it missed;
- the other game, told 113 words (the mover's slimes moving, then one burst by three strokes), ended with the same
  slime left, 0.00 m from the mover's; nonsense words (a slime past the eighth, 60 m/s, more health than a slime has, a
  burst of a cell with no spot) moved or burst none.

On the CPU (throwaway script, one machine, an engine step's mean time over an empty world's, two runs): asleep 0 µs;
one hopping every 0.5 s 71–84 µs (a ball of its size and mass 29–31), four 275–283 (balls 109–110); one pressed under
a capsule 76–93 (a ball 34–35). The 10 passes and its 80 volume constraints and 42 spokes make it about 2.4 balls. Not
measured: the GPU cost.

In the game (bench/physicsSync.ts --slime, 3 runs; two players, the first 4 m from the spot nearest the spawn camp,
the second 12 m): the first bitten 3–4 quarters in 8 s; the second player's slimes a middle 0.006–0.010 m from the
first's (worst 0.15–0.21 m; none of 64 reads over 0.5 m); the nearest struck burst in 4 presses each run (each swing
taken while not hurt struck: 9 of 9), gone in the second player's game by the next read; no page errors. Drawn
(bench/out/slimes.png): two round turquoise blobs, squashed as they land.

shortcuts in the code: not heard; one taken out comes back at its spot; one not in play is not put where it is told;
drawn as cloth.

Not built:
- slimes splitting, merging, or carrying anything inside;
- a jelly look or sound: drawn as cloth (teal), not heard landing;
- slimes kept where they went across sessions: a new session finds them at their spots, and those burst whole again;
- hopping off a crate or a rock: they hop from the land only;
- biting anything but the hero: foes, horses and other players' heroes in this game are not bitten here (another
  player is bitten in their own game).

## Camp pots

**Point and cone joints.** `PhysicsWorld.joinPoint(a, b, x, y, z)` is the engine's point joint: the world point, as
it is now on a and on b, held together, b free to turn every way about it. `joinCone(a, b, x, y, z, ax, ay, az,
half)` is its cone joint: the same, but b's axis (the world direction (ax, ay, az) as it is now in b) is kept within
`half` rad of that direction in a, and b twists freely about it. `force`, `unjoin` and `joined` work on both as on any
joint. `setDamping(h, linear, angular)` sets how fast (1/s) a body's speed and turning die away by themselves.
Measured (tests/physicsPointCone.test.ts):

- a small ball hung 1 m under a point joint swings at 2.0083 s (2π√(L/g) 2.0071);
- hung still, the joint's force is the body's weight (35.32 N of 35.32 N);
- a hung rod knocked at 8 rad/s about its top swings up to 117.7° on a point joint, and to 34.8° on a cone joint of
  30°: the engine meets the limit once the rod is past it (8 rad/s is 7.6° a step), stops it there and eases it back
  within 1° of the cone in 7 steps. Ruling: left as the engine does it; 5, 10 and 20 position steps on the joint took
  the most to 34.5°, 33.8° and 33.0°, no better worth having;
- spun at 3 rad/s about its own axis on a cone joint, it still turns at 3.000 rad/s after 1 s;
- unjoined, it falls; the origin moved 64 m under it (hung from a static body), it hangs where it did;
- a hung ball let go 0.3 rad off plumb swings 0.0382 rad in its 8th second slowed by 1/s, 0.291 rad as made.

**The pot.** An iron pot hangs over each camp's fire (`potOf`, pots.ts) from a tripod of three poles: their top 1.6 m
over the fire, their feet 1.1 m out on the land a third of a turn apart (from a hashed start), one static compound.
From a hook 0.3 m under the top hangs a 0.3 m chain (iron, 2.1 kg) on a cone joint of 20° about plumb at the top: the
poles lean out 34.5°, so the chain swings clear of them. Under its end, on a point joint, a pot 0.44 m across and
0.3 m tall, 12 kg, hangs by a 0.1 m bail, its bottom 0.6 m over the fire. `Pots` hangs each one within 64 m of the
hero (looking again each 8 m it moves) and takes it down beyond 96 m.

Rulings (each with what it costs):
- the hero's body knocks the pot: `PhysicsWorld.admit` turned down every body that is not a rock, so the session lets
  a pot through (`Pots.knocks`) at any speed. The chain, the tripod, the trebuchet's arm and a limp body still pass
  the hero. Cost: the pot is the only such body; the next one needs its own word in `admit`;
- chain and pot slowed at 1.5/s (speed) and 2/s (turning), as the hook's rub would: as made (0.05/s) a pot set
  swinging still swung 5–10° after 15 s, and never slept. Cost: a pot cut down falls a little slower (unmeasurable
  over 0.6 m);
- the cone at 20°, under the poles' 34.5° lean, with the hook 0.3 m under the top: nearer the top the chain would
  meet the poles where they come together;
- drawn as built pieces: the poles as stretched crates, the pot as a barrel stretched to its size (piece kind 2), the
  chain as a rope (`ropeLines`).

Measured (tests/physicsPots.test.ts), the spawn camp's:
- it hangs 0.000 m off the fire, its bottom 0.60 m over it, the chain 0.00° off plumb, and still;
- brushed in passing (the hero's body 0.12 m into it at 2 m/s), the chain swings 16.2° and it hangs plumb again 3.07 s
  after the hero has gone by;
- walked straight through, it is shoved 87.3° off plumb: the hero's body is kinematic, so nothing stops it, and the pot
  can get only about 0.45 m out of its way (the chain's 20° and the bail) where the hero's body needs 0.47 m (worked
  out from their sizes, not measured). It stays hooked and hangs plumb again 4.30 s after;
- a blade stroke through the chain unhooks it (`PhysicsSession.cut`, after the trebuchets): it falls into the fire and
  lies 0.20 m from its middle; a stroke 0.5 m beside the chain does nothing;
- with the hero 1000 m off it is not in the world (the engine's body count as with none), and is hung again when they
  come back.

On the CPU (throwaway script, one machine, an engine step at the spawn camp against none, three runs): hanging still
it sleeps, 1.3–1.8 µs a step (none: 0.9–1.0); swinging, 18.3–25.5 µs; drawing it 1.0–2.0 µs a frame. Not measured:
the GPU cost.

Not seen in the game: it has been tested and measured, not looked at in headless Chrome.

Not built:
- the hero meeting the tripod (its body does not meet static bodies), or being stopped by the pot;
- the others seeing a swing (a cut is told: "Others see it");
- keeping a cut across sessions: met in a new session, it hangs (taken down and back, it is kept: "Kept as left");
- the fire doing anything to it, or anything in the pot (stew, a cooking sound), or foes tending it;
- an iron look: the chain is drawn as hemp rope, the pot as a barrel.

## Water

Crates and barrels (and so a cart's parts) float; stones still sink and leave play as before. Before each engine step
`RockBodies.buoy()` gives every awake `PROP_TIER` body that is partly under water (over land more than 0.3 m under
it) the engine's own buoyancy (`ApplyBuoyancyImpulse`, buoyancy 1.6) and its drags, at the water's height from
`surfaceAt()`. The engine's drags go as the speed squared, so a small bob or rocking would go on for a minute: the
body's velocity and spin are also damped (2 / s). A floater moving under 0.03 m/s for 0.5 s is put to sleep
(`PhysicsWorld.sleep`): the engine never does it for a buoyed body. Then it lies `'loose'` like a crate on the land. A
knock wakes it and it floats on. `RockBodies.step()` no longer answers `'water'` for a crate or barrel. Another player's
crate is buoyed too, as it is simulated between messages. The one being rewound is not.

A river carries what floats on it. `buoy()` reads the flow at the body from `lastFlow()` (after the same
`surfaceAt()` call; zero on a lake, a pond or lava) and gives it to the engine as the fluid's velocity, so the drags pull
the body toward the current, not toward rest. The 2 / s damping works relative to the current too.

Floaters bob on a swell (`bobAt()` in `rocks/field.ts`: 0.04 m, every 2.6 s, a long wave across the land). On a river
the swell is physical: the water's height given to the engine is the water plus the swell, and the surface's normal
leans with the swell's slope. On still water the floater still sleeps, so it costs nothing and sends nothing over the
network. `packRocks()` draws a floater that lies asleep (`'loose'` and `afloat`, the flag `buoy()` sets) bobbing at
the engine's clock. Another player sees that drawn bob only on their own floaters: a puppet is drawn where its messages
put it.

The hero's weight. When the hero stands on a floater, the session pushes it down each step with 70 kg × g at the
hero's feet (`PhysicsWorld.addForceAt`, the engine's `AddForce` at a point), so it sinks lower and tips toward where
they stand. The floater they stand on is kept awake. Since 2026-11-30 every other loose object stood on bears it
too ("The hero's weight").

From the water. Swimming into a floater pushes it, as walking into it does on the land. A jump while swimming within
arm's reach of a floater whose top rides between 0.2 m under and 1 m over the water puts the hero standing on top of
it (`climbFloater()` in `hero/locomotion.ts`). From there the ride on a loose object that moves carries them as it
drifts.

A raft. A cart's deck and board are crates, and the deck carries its wheels' wood (each wheel riding on it adds its
volume to the deck's buoyancy), so a cart on the water floats whole. The hero stands on its
deck and rides it, and a river carries both downstream. The cart can be made on the water too: a swimmer's
`cart()` puts it in the water before them with its axles at the water line (a wheel over water 0.3 m deep or more
stands it there, not on the bed; the slope rule is for dry land only), and it floats. Never on lava.

Measured (`tests/physicsWater.test.ts`):
- A lake 6.56 m deep, things let fall from 2 m over it: a crate went under by 0.78 m, came up and slept 0.10 m below
  the water line after 5.5 s; a barrel 0.71 m and 5.1 s.
- Shoved at 2 m/s when asleep, a crate drifted off (over 0.3 m, the test's bound) and slept again, floating.
- A river 2.18 m deep flowing 1.44 m/s carried a crate 6.13 m downstream in 5 s.
- The bob: 0.080 m up and down drawn on the lake, and 0.096 m physical on the river.
- A crate of 512 kg rested 0.10 m below the water line alone and 0.17 m below with the hero on it, the hero's feet
  0.29 m over the water.
- Swimming into a crate for 5 s pushed it 4.13 m. A jump beside one put the hero on its middle, 0.29 m over the water.
- A cart on the lake: its deck rested at the water line (0.00 m), upright, and 0.02 m below it with the hero on it,
  their feet 0.17 m over the water. On the river the hero rode it 5.39 m downstream in 4 s, 0.23 m from the deck's
  middle, and never touched the water. Made by a swimmer on the lake, it appeared with its deck 0.15 m over the water
  line and after 10 s rested at it (0.00 m), upright.

Not built: a splash when a floater lands; waves that differ from place to place. Without
the engine (until it has loaded) crates and barrels still sink. `props.ts` still counts a camp prop missing from play whose
place is under water as sunk. Not checked: a cart walked or gusted in from a real bank, or made half on a bank and half on the water.

## Rafts

- Where: a 256 m cell a river runs through (0.1 to 2.5 m/s, 0.8 m deep where it is looked for, the first fit of an
  8 × 8 look) has a raft moored at the nearer bank within 40 m across the flow (`raftAt`, `RAFT`, props.ts): 1.2 to 6 m
  out from the shore where the water is 0.6 m deep under all of it, 12 m from the cell's water wheel and rope bridge
  (it swings on its rope about that far), its stake 1 m up the bank on land 0.3 m over the water and no steeper than
  0.5. 36 of the 625 cells about the spawn camp have one, the nearest 487 m from it.
- What: five logs (`log`, a new rock kind: a cylinder with ridged bark and ringed ends, the engine's true cylinder
  for its body) 3 m long and 0.3 m thick, side by side along the flow 1 cm apart, each lashed to the next by a fixed
  joint that gives past 20 kN; a stake (a post pinned where it stands, as a zipline's) and a rope from its top to the
  top of the bank log's upstream end, 0.3 m slack. Named (`PROP_TIER`, `cellName(RAFT, cell x)`, cell z × 8 + k):
  logs 0 to 4 from the river's side to the bank's, 5 the stake. Its logs are in play together while lashed, within
  2 m of the middle log wherever the raft has gone (`RockBodies.anchor`). Logs float as crates do.
- Aboard (over its logs, on them), the action key (`PhysicsSession.pull`) casts it off: the rope goes and the raft is
  pushed 1.2 m/s off the bank; the river carries it, and the hero rides it (the ride on a moving rock). Pressed again
  where the bed is within 3 m under the hero, it is poled 1.2 m/s the way the hero faces, up to 2.5 m/s through the
  water (the current not counted). A blade's stroke or an arrow through its rope cuts it, as a log trap's.
- Measured, the tests (`tests/physicsRafts.test.ts`, the raft nearest the spawn, on a 1.44 m/s river): moored 10 s,
  its bank log 4.93 m from the stake and moving 0.015 m/s, its logs still lashed; cast off with the hero aboard, carried
  13.34 m in 10 s, the hero still on its middle; out from the bank in 4 s, 0.88 m cast off alone and 3.00 m poled
  four times; a stroke through its rope set it adrift; a 512 kg crate at 12 m/s tore one log off, which floated on.
  In the game (the same raft): all 6 parts in play, cast off it went 9.88 m down the river in 8 s with the hero
  0.75 m from its middle, all four presses poled it, no page errors.
- Rulings:
  - Ruling: logs lashed by fixed joints, log to log, not ball joints. Two ball joints along a seam are a hinge, and a
    grid of them under crossbeams is a parallelogram that folds. Cost if wrong: a raft is stiffer than lashed logs.
  - Ruling: 20 kN a lashing. The worst load measured in use is 5.8 kN (eased), when the moored raft swings onto its
    rope; a 512 kg crate at 12 m/s breaks one. Cost if wrong: a heavier blow than measured may not break it.
  - Ruling: a blade cuts the raft's rope, not its lashings. A stroke near a seam would cut it, and a fight aboard
    would take the raft apart; the lashings are not drawn, so there is nothing to aim at. Cost: offered as "a blade
    cuts it apart"; heavy blows still break lashings.
  - Ruling: a log glides: the water eases its level motion toward the current at 0.5 /s, not 2 /s (bobbing and
    rocking still 2 /s). At 2 /s four pushes moved it 1.46 m more than none; at 0.5 /s, 2.11 m. Cost: a raft takes
    about 2 s to come up to the current's speed.
  - Ruling: every floater (crates and barrels too) looks the water, the land under it and the current up again once it
    has gone 0.25 m, not every step, and its step uses the land its float found (`RockBodies.buoy`, `step`). The river's
    surface is the dearest call a floater makes (about 16 µs). Cost: the water and current are up to 0.25 m stale; the
    raft's frame cost went from +258 to +154 µs.
  - Ruling: a rope bridge's place is found by a function of the cell (`spanAt`), which `Props` caches, so a raft can
    keep clear of it. Cost: none (the same bridges; their tests pass).
- Cost: +154 µs a frame while a raft is in the window, moored or adrift (163 vs 9 and 162 vs 11; the raft nearest the
  spawn, the hero by its stake, the same session with and without it, warm medians of 6 runs each, both orders). Most
  is the engine carrying five floating bodies that never sleep on a river (logs as hulls cost the same). A cell is
  looked over in 1.6 ms on average, 15 ms at worst, once, when first met.
- Limits: since leftover E the others are told of a cast-off and see it go ("Rides others see"). A raft cast off is
  not moored again (a new session finds it at its bank). No paddling: over water deeper than 3 m it goes where the
  river takes it. Nothing steers it but the pole and the current; it does not
  turn to the flow. The lashings are not drawn. A raft that leaves the window waits there until the hero comes (as a
  crate does). A moored raft never sleeps on a river (its swell keeps it awake). A cart floated on the water ("Water",
  "A raft") is a raft too, but has no pole.

## Rope swings

- Where: a 256 m cell with a tall tree (8 m or more, of the first 12 looked at) at the edge of a drop has a rope swing
  from it (`swingAt`, `SWING`, props.ts). The cell is looked at from 4 × 4 places; only those with water, or a 1.5 m
  fall, within 6 m have their trees looked at (at most 6 places). Of the 8 ways from the tree, those with water or a
  1.5 m fall 7 m off are tried. The bough reaches 2 m out of the trunk (its middle at that height) at 5 m up, or 0.7
  of the tree's height, at least a metre under its top. It points square to the way the rope swings, over dry ground
  no steeper than 0.5. The land 0.8 of the rope's length out must be 2 m lower (or water), and no other trunk may be
  within 1.2 m of the swing. A tree on an island is passed over. 71 of the 625 cells about the spawn camp have one,
  the nearest 454 m from it. Their ropes are 5.7 to 12.1 m.
- What: the bough, a log (`log`) 2.15 m long and 0.2 m thick, pinned where it is (as a zipline's post), its end
  0.15 m past the knot. A rope runs from the knot to the middle of a bar's top. The bar is a log 0.6 m long and
  0.1 m thick (4.7 kg), lying along the bough and hanging 2.3 m over the ground. Named (`PROP_TIER`,
  `cellName(SWING, cell x)`, cell z × 2 + k): 0 the bough, 1 the bar.
- Hung: the action key (`PhysicsSession.pull`) with the bar within 1.2 m level, and 1.2 to 2.8 m over the hero's feet,
  hangs the hero 2.1 m under it (the zipline's hang). The run goes into the swing as the two meet (momentum: the hero's
  70 kg with the bar's 4.7). The hero swings with the bar and faces as before. A jump or the action key lets go
  (`letGo`), and the hero flies on as it moved. Where the feet would go under the land (or the water), the hero lets
  go a frame early, as it moved. A blade's stroke or an arrow through the rope cuts it, as a log trap's: the bar falls,
  and the hero hung from it lets go.
- Measured, the tests (`tests/physicsSwings.test.ts`, the swing nearest the spawn, a 6.6 m rope): at rest 5 s the bar
  is 0.006 m from where it hung; grabbed at 5 m/s it swung 2.47 m out over the drop and back 2.36 m the other way,
  the hero exactly under the bar throughout; let go on the way out, the hero kept its speed (over 1.5 m/s outward)
  and the bar swung on; of 6 rides on 3 swings (6 m/s each way) 4 let go at the land, and the feet never went under
  it; a stroke through the rope let the hero go and dropped the bar. In the game (the nearest swing, then one
  1256 m out to keep clear of the colossus): both parts in play, the bar 2.26 m over the ground. Grabbed at run speed
  (5.4 m/s), it swung 2.66 m out, the feet at least 0.04 m over the land. Grabbed at sprint speed (8.6 m/s) and let
  go 2.37 m out moving out at 3.34 m/s, the hero landed 8.64 m on, over the drop. Hung still for 3 s, the hero was
  0.00 m level from the bar and 2.10 m under it. No page errors.
- Rulings:
  - Ruling: a drop-first look. Trees by rivers alone gave 1 to 4 swings in 625 cells; tall trees at any drop gave 85
    to 259, but looking at every tree took 24 ms a cell (a place's trees cost 0.34 ms to find). Looking first for a
    fall or water near each place and capping the looks gives 18 to 74 at 1.6 to 2.1 ms a cell. Cost if wrong:
    fewer swings than there are fitting trees.
  - Ruling: the hero's weight does not load the rope. The bar's own weight swings it, and a pendulum swings the same
    whatever it carries; the session's weight on what the hero stands on (`weighed`) would make a 4.7 kg bar swing as
    if gravity were 16 times stronger. Cost if wrong: the rope never breaks under a rider.
  - Ruling: the world's gravity is the game's (22 m/s²), so a swing rises v² / 44 m: 0.47 m at 4.7 m/s, not the
    1.1 m it would at 9.81. Cost: swings are short and quick (a 6.6 m rope swings out and back in 3.3 s).
  - Ruling: the hero hangs straight under the bar, not along the rope (as on a zipline). The game draws the hero upright
    in its own pose, not a hanging one. Cost: at the far end of a swing the hero hangs plumb, not in line with the rope.
- Cost: +3 µs a frame while a swing hangs still in the window, +31 µs while it swings with the hero hung (11 vs 8 and
  39 vs 8; the swing nearest the spawn, the hero 1 m behind its bar, the same session with and without it, warm
  medians of 6 runs each, both orders). A cell is looked over in 1.6 ms on average and 17 ms at the second worst of
  100 (5 to 6 ms at the 99th percentile of 625), once, when first met.
- Limits: the others are not told of a ride (each player's own swing). No pumping: a swing only gets the speed of the
  run that met it. The bough is often inside the canopy, so the rope can look as if it hangs from the leaves. Trunks
  more than about 9 m along the swing from the bar are not checked. Grabbing a bar that is still swinging gives the
  hero its speed.

## Sail rafts

- Where: a 256 m cell with a lake (water still under 0.1 m/s, 0.8 m deep where it is looked for) has a raft moored at
  a shore as a river's is (`sailAt`, `SAIL`, props.ts). It takes the first fit of the raft's 8 × 8 look, of the cell's
  first 4 places on still water, its logs along x or z. The water must be open (0.6 m deep) 10, 20 and 30 m downwind of
  it, and 45° either side. 5 of the 625 cells about the spawn camp have one, the nearest 1063 m from it.
- What: the river raft's five logs and stake ("Rafts"); a mast, a log 0.12 m thick and 3.6 m tall (40.7 kg), standing
  on the middle log's middle 3 cm over it, lashed to it as the logs are (a fixed joint that gives past 20 kN); and a
  sail (`sail`, a new rock kind: a box of canvas, drawn as undyed linen sewn of four bolts), 1.6 m wide, 1.4 m high
  and 2 cm thick (0.9 kg). The sail hangs 3 cm before the mast, its foot 1.9 m over the deck, lashed to the mast.
  Named as a raft's (`cellName(SAIL, cell x)`, cell z × 8 + k): 6 the mast, 7 the sail. Moored, its sail is square to
  the wind and furled: the wind does not push it.
- Aboard, the action key (`PhysicsSession.pull`) casts it off as a river raft's, and sets the sail square to the way
  the hero faces: turned about the mast and lashed to it again there. Pressed again over deep water (the bed more than
  3 m down) it sets the sail again; where the bed is within 3 m it poles the raft too. Cast off, the wind pushes it by
  its sail (`sailWind`): 265 N for each (m/s)² of the wind across the sail's face, the wind meeting the moving raft,
  put on the middle log. The wind blows the grass's way (`WIND`), 6 m/s at its strongest and 1.8 m/s at its calmest,
  its gusts as a banner's. A raft lying still sleeps whole (`RockBodies.rest`).
- Measured, the tests (`tests/physicsSails.test.ts`, the sail raft nearest the spawn): moored 10 s with the hero
  aboard, its bank log 4.58 m from the stake and moving 0.001 m/s; moored with no one aboard, every part asleep after
  1 s; cast off facing downwind, the sail square to the facing, it went 15.22 m in 15 s (1.07 m/s at the end), the hero
  0.52 m from its middle; pressed again facing 0.9 rad off, the sail turned square to it; set 60° off the wind for 7 s
  it went 2.82 and 3.84 m across it; set 60°, −60°, 120° and 180° off, it moved downwind at 0.19, 0.27, 0.27 and
  1.09 m/s (never into the wind); asleep at its mooring with its rope cut, the wind alone carried it 5.03 m in 5 s. In
  the game (the same raft): all 8 parts in play; cast off facing downwind, 15.93 m along the wind in 15 s, the hero
  0.47 m from its middle; turned 0.9 rad off, the sail square to the new facing, and in 10 s more 5.09 m across the
  wind toward it and 4.17 m along; no page errors.
- Rulings:
  - Ruling: no keel. A raft sails downwind or across, never into the wind: nothing in the water resists its sliding
    sideways, and a square sail edge-on to the wind gets no push. Cost: no tacking upwind.
  - Ruling: the sail is set square to the hero's facing by the action key, turned at once by lashing it again about the
    mast, not on a hinge with a motor. Cost: it turns in a frame, without swinging round.
  - Ruling: the wind's push goes on the middle log, not up on the sail. At the sail's height the heeling (about
    11 kN·m in the strongest wind) beats the raft's righting (about 3.5 kN·m), and it would capsize. Cost: the raft
    never heels in a gust.
  - Ruling: 265 N per (m/s)², a calibration for play. A real sail this size is about 1.6: the raft's water drag is
    linear (about 530 N per m/s) and the game's breeze is light, so it would crawl at 0.1 m/s. Cost: the sail is about
    165 times stronger than real canvas.
  - Ruling: the sail weighs what canvas does (20 kg/m³ over its 2 cm box, 0.4 kg/m²; `addHull` takes a density). At
    the props' 1000 kg/m³ it weighed 45 kg, 2.6 m up, and the raft rocked (0.05 rad/s) for 30 s and never slept.
    Cost: none seen (the push does not depend on it).
  - Ruling: a raft lying still sleeps whole: once each of its logs afloat has been still 0.5 s, all its parts and its
    stake are put to sleep at once, right after the water's step and before the wind or the hero's weight can wake it.
    The water put each still log to sleep alone, and its lashings woke it the next step, so a raft never slept
    (+360 µs a frame moored). Done after the wind, it put a raft the wind had just woken back to sleep. Cost: none on a
    river, where the swell keeps a raft moving.
  - Ruling: a cell tries at most 4 places on still water. A cell of open lake took up to 91 ms, every place's shore
    looked for 40 m both ways along both axes. 4 gives 22 ms at worst over 725 cells, and the same 5 rafts in 625.
    Cost if wrong: a lake whose shore lies past a cell's first 4 still places gets no sail raft there.
- Cost: +11 µs a frame while a sail raft lies moored in the window (18 vs 7), +132 µs while it sails (140 vs 8, its
  rope cut, carried downwind). Measured on the raft nearest the spawn, the hero by its stake, the same session with and
  without it, warm medians of 6 runs each, both orders. Sailing, it is eight bodies awake. A cell is looked over in
  1.4 ms on average and 19 ms at the worst of 100, once, when first met.
- Limits: since leftover E the others are told of a cast-off and a sail set ("Rides others see"). The sail is a
  flat box: it does not belly or flap, and a blade does not tear it (its lashing breaks past 20 kN). The wind's way is
  the same everywhere and always. Cast off, a sail raft never sleeps (the wind never drops below 1.8 m/s). The wind's
  clock is the session's own, out of phase with the grass and the banners.

## Rocking stones

- Where: a 256 m cell's highest point of a 4 × 4 look, climbed to its summit on the land's 0.5 m lattice in strides of
  4 m, then 1 m, then 0.5 m (at most 120), has a rocking stone (`loganAt`, `LOGAN`, props.ts) where the summit stands
  1.5 m over the land 15 m about it every eighth of the way round, the land 2 m about it within 0.3 m of it (no
  needle), dry (0.3 m over any water), clear by 3 m of trees, the seed's boulders and ruins, and 40 m from a camp. 9 of
  the 625 cells about the spawn camp have one, the nearest 1301 m from it.
- What: `logan`, a new rock kind: a squat boulder (1.2 × 0.85 × 1.1 of its size about its middle) on a rounded foot
  (`LOGAN_FOOT`: the cap of a ball 0.7 of its size round, to 25°), drawn as the boulders are. Its size is 1.5 to 1.8
  (hashed), granite (2600 kg/m³): 57.3 t at 1.8, 4.3 m across and 3.1 m tall. Named `cellName(LOGAN, cell x)`, cell z.
  Its foot hangs 2 cm over the summit.
- Its body: its hull, its centre of mass put 0.03 of its size under a pin 0.15 of its size over its foot's bottom (the
  engine's offset centre of mass: `addHull` takes `com`), the pin held to the world by a point joint, the stone free to
  turn every way about it. Its turning is eased at 0.3 /s. Hung under the pin, its own weight swings it back upright; a
  weight on it or a blow tips it. It may sleep only once it has turned slower than 0.005 rad/s for 3 s
  (`RockBodies.rockers`, `PhysicsWorld.allowSleep`).
- In play the hero climbs it, as every prop of size 1 or more (locomotion.ts), so weight and blows rock it: standing on
  its top off its middle tips it toward the hero, walking across tips it the other way, a trebuchet's stone rocks it.
- Measured, the tests (`tests/physicsLogan.test.ts`): the engine puts a hull's centre of mass where asked (5.250 m, its
  origin staying at 5.000 m). A stone hung by a point 0.05 m over its centre of mass and tipped 0.15 rad swings back
  through upright (within 0.000 rad) and is 0.001 rad off after 20 s; hung 0.05 m under it, it turns over (3.01 rad).
  The finest mesh has 6 vertices on the foot's cap. The stone nearest the spawn: at rest 6 s, 0.00° from upright, where
  it was put, asleep. Pushed at a walker's chest (1.2 m over the summit) with 9 kN for 1 s, it rocked to 3.1°, back
  through upright, and after 40 s was 0.23° off and asleep. The hero standing on it 0.8 m from its middle, in frames as
  long as the game's (0.5 to 3 steps), tipped it 1.45° toward them, and another player there as much. Struck by a
  trebuchet's stone (170 kg at 22 m/s), it rocked to 2.0°, and after 30 s was 0.18° off, asleep, on its summit. In the
  game (the same stone): in play, upright, asleep. The hero dropped onto its top 1.2 m off its middle: it rocked to
  2.28° and stood 2.13° toward them. Walked across to 0.33 m the other side: 1.15° toward them, 0.025 m from its summit.
  No page errors.
- Rulings:
  - Ruling: hung from a pin, not rocked on its foot. The engine has no rolling resistance, and a stone rocking on a ball
    (its hull and a ball in one body, its centre of mass under the ball's middle) never settled. Soft enough for the
    hero's weight to tip it a degree (its centre of mass 0.03 of its size under the ball's middle) and eased at 1 /s, it
    was 1.2° off upright after 40 s. Stiffer (0.1) and eased at 0.3 /s, it kept a swing of 1 to 2° for good. A lone
    ball on a flat box, its centre of mass low, did the same (1.2° after 40 s). None of the solver's settings changed it
    (warm starting, Baumgarte, penetration slop, speculative distance, 30 velocity steps). Cost: its foot slides over the
    summit as it rocks instead of rolling (2 cm over it, unseen), and it cannot be knocked off its hill.
  - Ruling: the pin is low, 0.15 of its size over its foot's bottom (27 cm at 1.8), its centre of mass 0.03 under it. A
    weight tips it as one rocking on its foot would (by how far its centre of mass is under the pin), and a push at a
    walker's chest has about the lever it would have about its foot. Pinned at the ball's middle (chest high), a 9 kN
    push for 1 s rocked it 0.27°. Cost: its centre of mass is low in it, not at its middle, so it swings faster than a
    real one would (inferred, not measured against one).
  - Ruling: it may sleep only once it has turned slower than 0.005 rad/s for 3 s. The engine put it to sleep at the end
    of a slow swing, 0.7° off upright; at 0.02 rad/s a slow return counted as still and it slept 1° off. Cost: awake 3 s
    after it stops.
  - Ruling (2026-12-16): kept awake while someone stands on it (the hero, another player, a foe), as a floater is. A
    weight tips it from rest slower than 0.005 rad/s at first, so woken only as they came onto it and moved 0.25 m, it
    slept under them: in frames as long as the game's at 0.16° (the hero) and 0.11° (another player), where it tips
    1.45°; in the game another player's weight tipped it 0.11° where theirs tipped it 1.65°. The tests stepped one
    engine step a frame, and the stone happened to pass 0.005 rad/s before it slept (1.29°). Cost: +26 µs a frame (as
    rocking, above) for as long as someone stands on it.
  - Ruling: its turning is eased at 0.3 /s, a calibration. Pushed, it swings back through upright 3 times and sleeps in
    about 18 s; at 0.6 /s it went through once. Cost: none seen.
  - Ruling: the climb to the summit in strides (4 m, 1 m, 0.5 m). A cell is looked over in 1.79 ms on average and 11 ms
    at the worst of 100 (5.35 ms in 0.5 m steps), with the same 9 stones in 625 cells. Cost if wrong: a summit a 4 m
    stride steps past is missed.
- Cost: +3 µs a frame while a rocking stone at rest is in the window (10 vs 7), +26 µs while it rocks (33 vs 7, pushed).
  Measured on the stone nearest the spawn, the hero 6 m from it, the same session with and without it, warm medians of
  6 runs each, both orders.
- Limits: the hero cannot push it (they climb it), and hanging on its side while climbing puts no weight on it. Each
  game tips its own under the others' heroes' and the foes' weight too ("Others see it"); its rocking is not sent. It
  cannot topple or be knocked off its hill: its pin holds.

## Tents

- Where: most camps have a tent 5.5 m from their fire (`tentOf`, `TENT`, props.ts): its ridge 2.4 m long, its foot
  2.4 m wide, its ridge 1.72 m over its highest corner (sides 2.1 m from ridge to peg). Its yaw and the first of the
  8 ways round the fire it tries are hashed. A way is taken where its four corners are dry (0.3 m over any water) and
  within 0.3 m of each other in height, and it is clear of the camp's ring crates, standard (2.5 m), wagon (4.5 m),
  watchtower and wall (5 m), and by 1 m of trees, the seed's boulders and ruins. 14 of the 25 camps within 1.5 km of
  the spawn camp have one.
- What: two poles at the ridge's ends and a ridge pole across their tops (kind 8, props: too big to break or take),
  each pinned where it stands by a hinge with no play, as the standard's. Named `cellName(TENT, cell x)`, iz = the
  cell's z × 8 (+ 4 for the spawn camp) + 0 and 1 for the poles, 2 for the ridge pole.
- Its cloth: one of the engine's soft bodies, as a banner's, 9 × 15 points 0.3 m apart (224 faces, 27 g a point),
  laid over the ridge and down both sides to pegs 3 cm over the land (`tentCloth`, banners.ts). Its ridge row and both
  bottom rows are held (`addCloth` takes a shape and which points are held). `Banners` hangs it, blows it, cuts it and
  draws it as a banner, and it counts among the 4 nearest that are awake. It is drawn as undyed canvas (`clothDrawn`'s
  `canvas`, rocks.wgsl.ts).
- Measured, the tests (`tests/physicsTents.test.ts`): a sheet of 5 × 9 points laid flat and held along two edges kept
  them 0.0000 m from where they were held, its middle sagging 0.10 m in 3 s. The tent nearest the spawn camp, 5 s in
  play: its poles moved 0.0000 m, its ridge 1.72 m over its highest corner, each side's middle 0.01 and 0.09 m off the
  line from ridge to peg. A tent whose side faces the wind: a side's middle moved through 0.058 m in 3 s. A blade's
  stroke along a side, chest high, cut 39 of its 224 faces, and 2 s on its ridge was still 1.72 m up. In the game
  (headless Chrome, the tent nearest the spawn camp, 326 m from it): 3 of 3 poles in play, its cloth hung and awake,
  224 faces, its ridge 1.72 m over its highest corner. Three blade strokes at its side cut 32 and 39 faces (two runs);
  it still stood, ridge 1.72 m, 3 poles in play. No page errors.
- Rulings:
  - Ruling: its yaw is hashed, not along the wind. Laid along the wind its sides were edge-on to it and the wind test's
    side moved under its 0.01 m bar. Cost: a tent whose hashed yaw falls along the wind barely stirs (how many do: not counted).
  - Ruling: its ridge and pegged rows are held where they were hung; it is not laid loose over the ridge pole. The cloth
    does not stretch (the test's sheet sagged 0.10 m), so laid taut from ridge to peg it keeps its pitch. Cost: knocking
    the poles cannot drop it (they are pinned anyway), and a slit side hangs from the ridge rather than sliding off it.
  - Ruling: it shares the banners' wake budget (the 4 nearest within 48 m). Cost: at a camp its banner and its tent
    are 2 of the 4.
  - Ruling: 135 points, 0.3 m apart. Cost: +54 µs a frame awake (138 vs 84) and +89 µs slit (172 vs 83). Fewer points
    were not tried.
  - Ruling: a way round the fire is checked against the camp's other features last, and they are worked out once (its
    tower and wall take milliseconds): a tent is found in 7.70 ms on average and 16.4 ms at the worst of 60 camps, once
    a camp (9.83 and 21.0 ms checked first on each try).
- Cost: +54 µs a frame while a tent is awake, +89 µs once slit (the tent nearest the spawn camp, the hero 5 m from it,
  the same session with and without tents, warm medians of 6 runs each, both orders).
- Limits: met in a new session, a tent is whole (taken down and back, it is kept:
  "Kept as left"); its cloth meets no land
  between its held rows and no ridge pole (it is held over it); the hero walking under its ridge pole (1.68 m up) was
  not tried; no way in, and nothing inside.

## Quintains

- Where: most camps have a quintain 8 m from their fire (`quintainOf`, `QUINTAIN`, props.ts), found as a tent's spot
  is (`campSpot`, shared with the tents: the first of 8 ways round the fire from a hashed start): ±1.6 m about its post
  dry and within 0.3 m of level, clear by 1 m of trees, boulders and ruins, by 3 m of the ring crates, 5 m of the wagon,
  3 m of the standard, 5.5 m of a watchtower or wall and 4.5 m of the tent. Its arm's way at rest is hashed. 13 of the
  25 camps within 1.5 km of the spawn camp have one.
- What: a post 0.14 m square and 1.75 m tall, pinned where it stands (a hinge with no play); on its top, 1 cm over it,
  an arm 2.2 m long (0.08 m square) on a hinge about the post, free to turn, its pivot rubbing at 2 N·m; under the
  arm's one end a shield (0.5 m along the arm, 0.6 m high, 0.04 m thick, its face square to the arm's turning) stuck
  to the arm; from 5 cm in from its other end a sack hung by a rope 0.5 m long, its foot 0.78 m over the land. The
  sack is a new rock kind, `sack`: a box of canvas drawn as a sail is, 0.26 × 0.4 × 0.26 m, sand and straw at 600
  kg/m³ (16 kg). All four are props (size 0.9: too big to break or take), named `cellName(QUINTAIN, cell x)`, iz = the
  cell's z × 8 (+ 4 for the spawn camp) + 0 the post, 1 the arm, 2 the shield, 3 the sack.
- A blow: combat hands each blade stroke and arrow step to `PhysicsSession.cut`, which hands it to `strike`. A stroke
  within 0.4 m of the shield's middle line (a level one, a blade's, taken 0.9 m over where it runs: chest high, as the
  banners take it) turns the arm 3 rad/s more (an arrow's step 1 rad/s), times how square the stroke is to the arm
  (the sine of the angle between them, signed), the shield with it, up to 8 rad/s. Each shield takes one blow in
  0.4 s: combat hands a blow on to `cut` on each frame of it. The sack lags on its rope and swings out; it and the arm
  trade their turning back and forth as it swings.
- Measured, the tests (`tests/physicsQuintains.test.ts`): the quintain nearest the spawn camp, 5 s in play: its parts
  moved 0.0000 m, the sack 0.000 m off plumb under the arm's end. Struck once by a blade from 1.5 m, square to its
  shield: the arm turned 167° in 2.5 s and the sack swung out to 1.25 m from the post (1.05 m hanging). A stroke handed
  on over 20 frames turned it 32.6° in 0.5 s, as one handed on once did. With one standing a quarter turn on, where the
  sack comes round: struck once, no blow; struck twice 0.5 s apart, a blow at 2.45 m/s. A stroke through its rope
  dropped the sack to the land. In the game (headless Chrome, the quintain 326 m from the spawn camp): all 4 parts in
  play; the attack key once from 1.5 m, square to the shield: the arm turned 202° in 3 s and the sack swung out to
  1.24 m from the post. No page errors.
- Rulings:
  - Ruling: a blow sets the arm turning 3 rad/s more; it is not an impulse from the blade's weight and speed (combat
    hands on only the stroke's line). Cost: every blade stroke turns it alike, a thrust as a slash.
  - Ruling: its pivot rubs at 2 N·m, its own (`Pin.friction`); every other hinge rubs at the carts' 40 N·m. At 40 the
    arm stopped within 0.33 s of a blow and turned 60° in 2.5 s; at 0.5, 2 and 5 N·m it turned alike (the sack's swing
    governs it). Cost if wrong: a real pivot may stop sooner.
  - Ruling: one blow a shield in 0.4 s (the shortest move takes 0.4 s). Cost: two blows within 0.4 s are one.
  - Ruling: struck once, its sack comes round at about 2 m/s, under the 2.5 m/s below which objects pass walkers
    (`BODY.min`), so it strikes no one; struck twice it does, at 2.45 m/s, under the 3 m/s that harms. A blow of 5
    rad/s struck a body in its way at 1.74 m/s, 6 rad/s at 2.44. Cost: the sack never knocks the striker down.
  - Ruling: a camp's standard, wagon, watchtower and wall are worked out once a camp for both its spots (`campHeld`):
    its tower and wall take 2.8 and 4.8 ms. With the tent's worked out, a quintain's spot takes 0.76 ms on average and
    6.9 ms at the worst of 60 camps; worked out again for it, 8.25 and 15.4 ms.
- Cost: +9 µs a frame while a quintain at rest is in play (144 vs 135), +65 µs while it turns (200 vs 135, struck
  once). Measured on the quintain nearest the spawn camp, the hero 1.5 m from its shield, the same session with and
  without it, warm medians of 6 runs each, both orders.
- Limits: heavier moves turn it
  no faster. Not tried: an arrow's turn (1 rad/s), the hero walking into it (props under size 1 are pushed, not
  climbed, so it should turn). A cut rope stays cut once the quintain leaves play and comes back ("Kept as left").

## Hanging cages

- Where: a ruin hangs an iron cage from the middle of a lintel's underside that is neither the gate's nor the log
  trap's, the back row's nearest the middle first (`cageOf`, `CAGE`, props.ts), its foot 1 m over the platform, where
  its chain is 0.5 m or more and the cage, swung 0.15 rad along the lintel and 0.5 rad across it (the way through its
  gap), keeps 0.2 m off the ruin's other stones. 96 of the 300 ruins about the spawn have one, on chains of 4.00 to
  6.82 m. Of the 288 lintels left free, 253 had their pillars in the way of a 0.5 rad swing along them, and many
  have a low wall under them.
- What: `cage`, a new rock kind: iron bars round a box 0.6 × 1 × 0.6 m (its 12 edges, two uprights between each
  side's corners, one at the middle level of detail and none at the coarsest, and two bars across its top), 50 kg (140
  kg/m³ of its box). A prop (size 0.9: too big to break or take), named `cellName(CAGE, the ruin's cell x)`, its cell
  z. Its chain is a rope tie (`Joints.rope`, as the log trap's), marked `chain`: drawn as a rope is, thicker (5 cm)
  and iron (`chainLines`, field.ts; mark 3 in the shader).
- A blow: a stroke handed to `PhysicsSession.cut` within 0.4 m of the cage's upright middle line (a level one, a
  blade's, taken 0.9 m over where it runs) pushes it 2 m/s along the stroke (an arrow's step 1 m/s), each cage once in
  0.4 s (`strike`). A stroke through its chain cuts it as any rope (`ropeAt`): a blade's runs knee high, under the
  chain, so in play an arrow cuts it; the cage drops.
- A lantern (leftover F): each cage in play on its chain has one alight in it (`session.lanterns`: the cages whose
  chain is still tied, `Joints.chained`). The game draws it (`combat/scene.ts`): a small flame in the cage's middle,
  flickering, and a dim warm glow round it, both where the cage is that frame, so they swing with it. By day the flame
  shows; at night the eye's exposure brings the glow out. Its chain cut, it is out. The others see theirs go out as the
  stroke that cut the chain is told ("Others see it").
- Its light (leftover N): by night it lights the ruin's stones and the land round it, warm, out to 6.3 m. The session
  gives the lanterns alight as lights (`session.lanternLights()`: each one's place and `CAGE.light` 0.8, as strong as
  an Eyrie's hanging lantern), anew when one comes, goes out or has moved `LAMP.moved` 0.25 m. The engine hands them
  to the renderer (`FrameParams.lamps`, `packLamps`, the land world with WebGPU), which joins them to the Eyries'
  lanterns (`LightJoin`) in the one light map the sky islands already had (`gpu/lanterns.ts`: 256 m round the camera,
  a metre a texel, each light's weight and height). The land's shader (`shadeGround`) and the ruins' (`fsRuin`) add
  their colour × `lanternLight(p)`, as the Eyries' buildings do; by day (`lampLevel` 0) it reads nothing.
- Measured, the tests (`tests/physicsCages.test.ts`), the cage of the first ruin about the spawn with one (a 4.32 m
  chain): at rest 5 s it moved 0.0000 m, 0.000 m off plumb, its foot 0.99 m over the platform. A blade's stroke from
  1.2 m swung it 0.91 m away along the stroke and 0.88 m back past plumb in 4 s. A stroke handed on over 20 frames
  swung it as one handed on once (0.914 m). An arrow's step through its chain dropped it onto the platform (its foot
  0.02 m into it), the hardest blow 6.91 m/s. In the game (headless Chrome, the cage nearest the hero's start with
  one, 3722 m off, on a 4.28 m chain): in play, its foot 0.96 m over the platform, plumb; the attack key once from
  1.2 m swung it 0.87 m away across the lintel and 0.20 m back in 3 s (inferred: the hero stood where it swung back).
  No page errors.
- Rulings:
  - Ruling: a cage is a prop hung by a rope tie, not a body of its own on a chain of links. It is one of the rocks, so
    it makes impacts, strikes walkers past 2.5 m/s, and a cut drops it, as the log trap's log. Cost: its chain is
    straight and never folds (drawn hanging); pushed up, it goes slack as a rope would.
  - Ruling: a blow pushes it 2 m/s along the stroke, a calibration: on the chains it hangs on (4 to 7 m) a metre's
    swing. Cost: every blade stroke pushes it alike.
  - Ruling: it needs 0.15 rad of room along its lintel, not the 0.5 across it. Asking 0.5 both ways put a cage in 15
    of 300 ruins: its pillars stood in the way. Pushed along the lintel it meets them (they are in the engine).
  - Ruling: an iron chain drawn as a rope is, its mark telling the shader iron. Cost: no links seen.
  - Ruling: the lantern is the scene's flame and glow sprites (as a camp fire's), not a light. A light on the land
    needs the terrain and ruin shaders to read a light map, which only the sky realm's do; that is the renderer's work,
    for its owner. Cost: at night the ruin's stones under a lantern stay dark. Done in leftover N: a light in that map,
    read by the land's and the ruins' shaders (the rulings below).
  - Ruling: alight while the chain holds, out once it is cut; nothing to light it again. Cost: a dropped cage's
    lantern is gone for good.
  - Ruling: its glow dim, about a twentieth of a camp fire's (0.045, 0.022, 0.006, 0.6 m; a camp fire's is 0.9, 0.35,
    0.08, 1.3 m). Drawn 0.9, 0.45, 0.12 and 1.1 m, it was a hard white disc at midnight, the bars lost in it (the eye's
    exposure); at 0.22, 0.11, 0.03 still one. Cost: by day the glow does not show at all, only the flame.
- Cost: +1 µs a frame while a cage hangs in play (103 vs 102), +19 µs while it swings (117 vs 98, struck once). Measured
  on the tests' cage, the hero 1.2 m from it, the same session with and without it, warm medians of 6 runs each, both
  orders. `cageOf` takes 25 µs on average and 236 µs at the worst of 300 ruins. The lanterns: `session.lanterns` 0.08
  µs a call with one cage in play (a scratch script, not kept: 10,000 calls, the median of 9 runs, 0.031 to 0.278 µs,
  another bench's headless Chromes running meanwhile); two sprites a lantern drawn.
- Measured, the lantern (`tests/physicsCages.test.ts`): alight in the hanging cage (one), none 0.5 s after an arrow's
  step through its chain. Drawn: one flame and one glow within 0.3 m of the cage's middle; struck (a blade's stroke from
  1.2 m), the glow went 0.91 m from under the hook with it. In the game (`bun bench/physicsSync.ts --lantern`, two
  players on the platform of the nearest ruin with a cage, 3678 m from the spawn, 3 runs): alight in both games; the
  first player's arrow-like stroke through its chain put it out in both within 2 s, every run; no page errors. Three
  more runs as the glow was dimmed, with screenshots by day and at midnight (`bench/out/lantern*.png`): the same; at
  midnight the dimmest glow a soft warm halo with the cage's bars seen through it, by day the flame alone in the cage.
- Measured, its light (leftover N; `tests/physicsCages.test.ts`, `tests/lanternLights.test.ts`): given once, where
  the lantern is, 0.8 strong; hanging still, not given anew in 1 s; struck, given anew 12 times in 3 s, at most 0.247
  m behind the lantern; its chain cut, none, given anew. In the map, a cage's lantern: 0.80 under it, lit 7 texels out,
  at its own height (4.25 m given, 4.25 read). The game's shader (with the sky islands, as the game's land world is
  built) has `lanternLight(p)` in `shadeGround` and `fsRuin`, its texture read after the early `lampLevel` return; a
  shader built without the islands has the stub and no map. In the game (`bun bench/physicsSync.ts --lantern`, the
  same ruin, the clock held at midnight, a screenshot with the session's `lanternLights` and one with it giving none):
  the cage's light brightened 44 to 47 % of the frame by 20 levels on average, 36.5 % of the frame clearly warmer (red
  up 5 levels more than blue; `bench/out/lantern-night.png` against `lantern-night-off.png`): the platform and the
  pillars' faces round it. A light laid on the open land 9 m past the cage, beyond the platform: 1.07 % of the frame
  clearly warmer, a pool between the grass blades (`lantern-land.png`); two shots with no light: 0.12 %. No page
  errors; the chain still cut and the lantern out in both games.
- Cost of its light: none resolved. In the game by night at the cage (dev build, WebGPU, 1280×720, rAF uncapped,
  `GPUQueue.submit` counted over 6 s after 6 s; the 6 files N changed swapped in and out of the tree, 3 rounds, both
  orders): 9.85, 9.91, 9.90 ms a frame with it, 10.07, 9.99, 9.81 without, pair differences −0.22, −0.08, +0.09 ms
  (median −0.08: under the ±0.2 ms these show). By day not measured (inferred less: the map is not read). CPU:
  `lanternLights` 0.041 µs a call hanging still (median of 9 × 10,000), 0.17 µs swinging (worst 12 µs of 180 frames);
  the map made again 107 µs with no Eyrie lanterns about, 150 µs with 50, 253 µs with 200 (medians of 300), about
  4 times a second while a cage swings, then a 256 KB upload.
- Rulings, its light (leftover N, 2026-12-17):
  - Ruling: the cages' lights go into the light map the sky islands already have (`gpu/lanterns.ts`), after the
    Eyries' lanterns, and the land's and the ruins' shaders read it as the Eyries' buildings do: their colour ×
    `lanternLight(p)`. No new light system. Cost: its limits are the map's: a face turned away is lit as one turned to
    it, no shadows (it lights the far side of a pillar), 256 m round the camera and lit within 96 m of it.
  - Ruling: as strong as an Eyrie's hanging lantern (`CAGE.light` 0.8: out to 6.3 m). Cost: the measure is the
    Eyries' look, not a lantern's; at midnight it lights the platform and the pillars brightly (the eye's exposure).
  - Ruling: given anew only when a lantern has moved 0.25 m (`LAMP.moved`), or one comes or goes out. Cost: a swinging
    cage's light lags it by up to 0.25 m; the map is made again about 4 times a second while it swings (up to 253 µs).
  - Ruling: by day the map is not read (`lampLevel` 0: back before the texture read). This changes the Eyries'
    buildings' shader too: the same look (their light was × `lampLevel`, 0), a texture read less by day. Cost: none
    seen; at dusk the light comes up with the Eyries' (`lampLevel`).
  - Ruling: only the land's surface and the ruins' stones read it, not the grass blades, rocks, trees, the hero, foes,
    sprites or the cage. Cost: on grassy land the pool shows between the blades only (1.07 % of the frame against
    36.5 % on a platform); the cage's own bars are lit by its glow alone.
  - Ruling: handed on through `FrameParams.lamps` (the engine's `packLamps`, as rocks and horses are), only in the land
    world with WebGPU, and lit only by renderers built with the islands (the game's land world is; the cloud world's
    ground does not add it). Cost: a renderer without the islands (the stills benches' land-only variants, the demo)
    draws no lantern light.
- Limits: one cage a ruin; nothing in the cage, and its door does not open. Not tried: the hero walking into it. Its
  flame and glow are drawn the same by day and by night (the scene has no time of day): only the eye's exposure tells
  them apart. It does not fall out of a cage that drops, nor set anything alight. Its light (leftover N) falls on the
  land's surface and the ruins' stones only: not the grass blades, rocks, trees, the hero, foes or the cage itself; it
  lights a face turned from it as one turned to it, and goes through walls (no shadows), as the Eyries' lanterns do.

## Rockslides

- Where: a camp has a rockslide on a slope over it (`slideOf`, `SLIDE`, props.ts), looked for on 5 rings from 20 to
  60 m from its fire, 16 ways round each from a hashed start, the first spot where the land falls toward the fire (its
  way down within 35° of the way to the fire), as steep as 0.3 to 0.8, 3 m or more over the fire's land and 0.3 m over
  any water; level along the log where its stones lie (the land falls 0.05 m or less over a metre along the log at
  each stone's spot); clear by 1 m of trees, the seed's boulders and ruins, and by 8 m of the camp's standard, wagon,
  watchtower, wall and trebuchet. 9 of the 25 camps within 1.5 km of the spawn camp have one (the spawn camp among
  them, 50 m up a slope of 0.51), 18 of 60 within 3 km of it.
- What: a wedge log (kind log, 4 m long, 0.5 m thick) laid level across the fall line on the land, pinned there (a
  hinge with no play), and three stones resting on the slope above it, 1.3 m apart along it: kind boulder, size 1.1,
  scaled 0.5 × 0.8 × 0.5 (1.16 m across, 1.11 m tall). A stone's body is a ball (`RockBodies.ball`; radius 0.57 m, its
  mesh's half width and half height averaged, its middle 0.15 m over its origin; 768 kg), rolling with a resistance of
  0.15 on any land (`PhysicsWorld.setRoll`, as sand's 0.2 slows a wheel). Each is set at rest: its ball's middle
  r·√(1 + s²) over the land, a plane falling s, and 2 cm farther from the log's middle than the two touching. All four
  are props (size 0.9 and 1.1: too big to break or take), named `cellName(SLIDE, the camp's cell x)`, iz = its cell z
  × 8 (+ 4 for the spawn camp) + 0 the log, 1 to 3 the stones.
- Let go: a stroke handed to `PhysicsSession.cut` within 0.4 m of the log's line (taken as it runs: a blade's knee
  high, the log on the land), or a body striking the log at 4 m/s or more (the engine's contacts), unpins the log
  (`Joints.unpin`) and wakes what is about it; the stones roll down onto the camp, striking whoever is in their way as
  any rock does.
- Measured, the tests (`tests/physicsSlides.test.ts`): all 9 held 5 s: their logs moved 0.0000 m, their stones 0.009 m
  at most, the fastest 0.000 m/s at the end. The spawn camp's, a blade's stroke from 1.2 m past its log's end: 6 s on
  the log was 16.4 m nearer the camp and the stones 31.6, 28.9 and 25.8 m, 11.4 to 13.2 m lower. A crate falling onto
  the log at 8 m/s let it go (the stones 21.4, 20.9 and 20.1 m nearer the camp in 6 s); one set down on it at 1 m/s
  did not (0.002 m, still pinned); a stroke 1 m past its end did not (0.000 m). One standing 8 m below on the fall
  line was struck at 9.10 m/s. A sweep (not kept as a test), all 9 let go by a stroke: each stone went 5.0 to 31.5 m
  toward its camp in 6 s. In the game (headless Chrome, the spawn camp's, 44 m from the hero's start): 4 parts in
  play, held 3 s they moved 0.000 m; the attack key once from 1.2 m past the log's end: all four moving 0.25 s on, 12
  to 14 m down at 2 s, drawn tumbling down, and 16.3, 32.6, 28.7 and 26.8 m nearer the camp at 6 s (two more runs
  alike). Moved off 80 ms after the key, the hero let nothing go: the swing strikes later. No page errors.
- Rulings:
  - Ruling: a stone's body is a ball, not its hull. The boulder's hull has a flat foot: let go, hull stones stopped
    0.5 to 4 m on at most of the sites, pushed off at 2 to 3 m/s or with the finer meshes' hulls alike. Cost: a stone
    rolls as a ball does and does not tumble over its corners; its body and its drawn mesh differ by a few cm.
  - Ruling: the stones roll with a resistance of 0.15 on any land (the engine has none). With none, a stone against a
    level log on a cross slope of 0.01 rolled along it (0.23 m/s after 2 s) and off its end; with it, all 9 held. Cost:
    they roll down slower than a ball would, and stop on level ground.
  - Ruling: the land is level along the log where the stones lie. At two of the first 9 spots the land fell 0.09 and
    0.63 m in a metre along it, and their stones rolled off its end within 4 s. Cost: none in number (still 9 of 25: the
    search goes on to the next spot).
  - Ruling: a stone is set at rest against the log, not level with its foot on the land: set so (its ball in the land
    on a slope), the 0.75 slope's stones were gone within 4 s (inferred: pushed out of the land).
  - Ruling: a body striking the log lets it go at 4 m/s, not at any touch: the crate set down at 1 m/s did not. Cost:
    a walker does not (their touches are blows, not contacts): the hero cannot kick it free.
- Cost: +5 µs a frame while a rockslide is held in play (20 vs 15), +122 µs while it rolls (138 vs 16, struck once).
  Measured on the tests' rockslide, the hero 1.2 m past its log's end, the same session with and without it, warm
  medians of 6 runs each, both orders. `slideOf` takes 4.88 ms on average and 22.1 ms at the worst of those 60 camps (their
  tents', quintains' and trebuchets' spots worked out first), once a camp: up to 80 spots, a dozen land heights each.
- Limits: one let go is not set again when its camp
  leaves play and comes back ("Kept as left"). One a camp; its stones do not break; nothing marks the log as the
  thing to strike.

## Cable ferries

- Where: a 256 m cell a river runs through (0.1 to 2.5 m/s) has a cable ferry where the river is too deep to pole a
  raft (deeper than `RAFT.pole`, 3 m) and 20 to 80 m from bank to bank across its flow, at the first place of an 8 × 8
  look 15 m from the cell's raft, water wheel and rope bridge (`ferryAt`, `FERRY`, props.ts). Its two posts stand
  1.5 m up each bank on land 0.3 m over the water, no steeper than 0.6, clear by 1 m of trees, the seed's boulders and
  ruins, and no taller than 4 m. 17 of the 625 cells about the spawn camp have one, the nearest 434 m from it; their
  cables 26 to 77 m.
- What: a cable across the flow from shore to shore, 2.2 m over the water at its ends and sagging 0.005 of its length
  (0.38 m on a 76.5 m cable): the engine's path constraint, as a zipline's (`Joints.cable`), its ring rubbing on it at
  300 N (`Cable.friction`, the path's friction; a zipline's trolley keeps none). Two posts (0.25 m wide, 0.3 m in the
  land, their tops 0.25 m over the cable's ends) pinned where they stand; a ring (a 0.2 m box) running on the cable;
  a raft (`RAFT`'s five logs, lashed as a raft's) tied by a 3 m rope (0.1 m slack) from the ring to its middle log's
  upstream end, so the current holds it downstream of the ring. It starts by the cable's first bank, at the first
  place 1 m or more out where the water is 0.6 m deep under all of it. Named (`PROP_TIER`, `cellName(FERRY, cell x)`,
  cell z × 8 + k): logs 0 to 4, 5 the post at the cable's first end, 6 at its second, 7 the ring; size 0.9. The ring
  is not driven back as a zipline's trolley is.
- Aboard (over its logs, on them), the action key (`PhysicsSession.pull`, before a raft's) pulls it hand over hand
  2.5 m/s along the cable the way the hero faces (whichever end the hero faces more), up to 3 m/s along it, the ring
  and every log alike; not within 0.5 m of the cable's end, nor where the water just ahead of the raft is shallower
  than a log is thick (0.3 m). The river carries it as it goes, the rope holding it to the ring. An arrow through the
  cable cuts it (`Joints.uncable`, its halves left hanging) and the raft goes down the river with its ring; a blade
  cannot reach the cable.
- Measured, the tests (`tests/physicsFerries.test.ts`, the ferry nearest the spawn, a 76.5 m cable over a 1.44 m/s
  river): left 10 s, the ring 0.000 m off the cable, the raft's middle 3.78 m downstream of it and 0.02 m along it from
  where it was. Pulled 20 times in 10 s facing the far bank: 13.65 m along the cable, the hero aboard, the raft 3.99 m
  downstream of it; then 5 s facing back: 6.56 m back. Pulled on to the far bank: stopped in 53 s, the ring 73.57 m
  along the cable and still 73.57 m 5 s on, the raft's middle on water 0.57 m deep, the hero aboard. Off the raft the
  key does not pull it. Its cable cut: 10 s on the raft was 11.61 m farther downstream. In the game (headless Chrome,
  the ferry of cell (73, 84), 392 m from the hero's start, the same 76.5 m cable): 8 parts in play, the ring 4.00 m
  along the cable; the hero aboard, 20 presses of the action key in 10 s pulled it 14.03 m toward the far bank, the
  hero 0.01 m from its middle; drawn: the cable, the ring on it, the rope and the raft; no page errors.
- Rulings:
  - Ruling: the ring rubs on the cable at 300 N. With none the current walked the raft back along the sagging cable
    (0.57 m in 5 s); with it, 0.02 m in 10 s. Cost: each pull spends some of its push on it.
  - Ruling: a press adds 2.5 m/s along the cable, up to 3 m/s. The logs float with the engine's quadratic drag, which
    took a push away within 0.5 s: 1.2, 2 and 2.5 m/s a press went 10.2, 12.3 and 14.3 m in 10 s pressed twice a
    second. Cost: a crossing is slow, 53 s for the tests' 76.5 m pressed twice a second.
  - Ruling: it stops at the cable's end or where the water ahead is shallow. Pushed on, the raft was driven up the
    bank (its middle 3.00 m over the water). Cost: it stops short of the bank (2.9 m short of the cable's end at the
    tests' ferry, on water 0.57 m deep): the hero steps off into the shallows.
  - Ruling: ferries only where a raft cannot be poled (deeper than 3 m). The rivers about the spawn are mostly 5 to
    6 m deep (median 5.6 m), so most are; where shallower, the river's raft does the job.
  - Ruling: each shore is found in 4 m strides, then to 0.5 m back over the last stride, and the far shore looked for
    no farther than 80 m less the near one's. Walked in 0.5 m steps, a cell on a river too wide to cross took 66 ms
    (its 33 deep look points each walked up to 80 m of shore: 7088 land heights) and its first coming near hitched;
    now 7.8 ms at worst. Cost: a bar narrower than 4 m in the river is passed over (the cable spans it); the 17
    ferries and their cables are the same as found in 0.5 m steps.
- Cost: +158 µs a frame while a ferry is in the window (170 vs 12), the same while pulled (170 vs 11). Measured on the
  tests' ferry, the hero by its first post, then aboard pressing twice a second, the same session with and without it,
  warm medians of 6 runs each, both orders. As a moored raft's (+154 µs), most is the engine carrying five floating
  logs that never sleep on a river. A cell is looked over in 1.36 ms on average and 7.7 ms at worst of the 625 about the
  spawn (the faster of two calls; up to 22 ms on the first calls in a fresh process), once, when first met.
- Limits: the others see it move (its logs their puppets, "Rides others see"), but where it was left is not kept: one
  who joins later finds it at its first bank. A cut ferry is not tied again when
  its cell leaves play and comes back ("Kept as left"). A blade's stroke at the raft's upstream end could cut its rope
  (inferred from the rope's height, not tested). One a cell; a foe aboard would ride it as on any moving object (not
  tested).

## Ice

Frozen water is land to the engine, and its top (the ice) is the ground. `groundSurface` and `groundAt` (world.ts)
apply this rule: where `surfaceAt` gives water over the land and `lastIce()` holds, the land is the water's top. The
window worker samples the land through `groundAt`, so the engine's height field over a frozen lake is its ice, not
the bed (7.00 m under it at the test lake). `RockBodies.step`, `RockBodies.buoy` and a cart's wheels read the ground
the same way, so nothing floats or sinks on ice: it lies on it.

Each contact with the land on ice slips. `PhysicsWorld.slip` is called from the contact listener's `OnContactAdded`
and `OnContactPersisted`. When the window sample nearest the contact point is ice, it sets the contact's
`mCombinedFriction` to ice's friction (0.05, `GROUND` in ground.ts). Ice is one kind of ground ("The ground"): the
session says what each sample is (`PhysicsWorld.groundOf`), asked once per sample per window and the answer kept.

- Where: frozen water is 352 of the 3218 wet points (0.3 m deep or more) on a 250 m grid 40 km square about the spawn
  camp (seed 193), about 11 %. The nearest is 6 to 9 km from the spawn camp for seeds 193, 7 and 4242.
- Measured (`tests/physicsIce.test.ts`, a frozen lake whose ice is 49.29 m over a bed at 42.29 m):
  - A crate let fall on the ice rests with its foot 0.020 m into it (the height field's rounding), not afloat, in
    play. A stone rests 0.079 m over it, in play. Before this change the crate floated and the stone sank.
  - Thrown at 5 m/s, a crate slid 9.85 m on the ice and 1.09 m on dry land (0.62 m on the bed before).
  - A cart made on the ice stands its deck 0.384 m over it, as on dry land (0.384 m), not afloat.
  - In the real game (seed 193, headless Chrome, the dev server), a cart made on that lake's ice stood its deck
    0.384 m over it, not afloat. Walked into, it moved 2.44 m and came to rest. No page errors.
- Rulings:
  - Ruling: ice friction is 0.05 (wood on ice), set on each contact, not on the land body. The land is one body, and
    only its ice slips. Cost if wrong: things slide farther or less far than they should.
  - Ruling: a contact is on ice when its nearest window sample is (0.5 m apart). Cost: within 0.25 m of a frozen
    shore, a contact may get the wrong friction.
  - Ruling: frozen water is land for the engine and the rocks' step only. `elevation()`, which the rest of the game
    reads, still gives the bed. Cost: see the limits.
- Cost: sampling a window takes the same time (142.1 against 141.7 ms by the camp, 142.0 against 141.6 ms by the lake,
  `elevation` against `groundAt`). A falling watchtower's step measured no difference with the friction hook on or off
  (on: 191, 170, 128, 130, 130 µs; off: 159, 173, 226, 128, 153, 139 µs).
- Limits:
  - Without the engine (until it has loaded, and stones beyond the window), things still sink on ice.
  - Soft bodies (the camp ball, ropes, banners) do not slip.
  - A conjured crate is still refused on ice (`conjure` reads `elevation`).
  - `props.ts` still counts a camp prop missing over frozen water as sunk.
  - Nothing breaks the ice.

## The ground

What the land is made of where a body touches it changes how it grips and drags. The kinds follow the land as it is
drawn, by the terrain shader's own rules (`groundKind`, ground.ts): snow where the shader lays it over half the ground
(over the snow line, broken into drifts, none on cliffs); ice on frozen water ("Ice"); elsewhere the regions' bare
ground: sand where the regions that build dunes hold sway (the desert), mud where the ground is drawn wet (`LOOK.wet`
0.75 or more: the wetland), stone on the steep where the shader lays rock (it grips and drags as earth: it differs in
its sound, "Sounds by matter"), and earth the rest, the beds of lakes and rivers included.

| Kind | Friction | Rolling resistance | A cart's axles | A cart's tyres | Where |
| :--- | :--- | :--- | :--- | :--- | :--- |
| earth | 0.5 | the engine's alone | × 1 | × 1 | the rest |
| mud | 0.5 | 0.3 × g | × 4 | × 1 | the wetland |
| sand | 0.6 | 0.2 × g | × 3 | × 1.2 | the desert |
| snow | 0.2 | the engine's alone | × 1 | × 0.4 | over the snow line |
| ice | 0.05 | the engine's alone | × 1 | × 0.1 | frozen water |
| stone | 0.5 | the engine's alone | × 1 | × 1 | rock on the steep |

The session gives the world its hook (`PhysicsWorld.groundOf`: `groundKind` with the seed). The world asks it once per
window sample (0.5 m apart), the first time that sample is needed, with the land's slope there from the window's own
heights, and keeps the answer until the window moves (`PhysicsWorld.ground`). Four things read it:

- Grip: `PhysicsWorld.slip`, from the contact listener (`OnContactAdded`, `OnContactPersisted`), sets each contact with
  the land to its kind's friction (`mCombinedFriction`). This is the engine's own way: its materials only label
  triangles, and friction per material goes through the listener (its FrictionPerTriangleTest).
- Drag: the engine has no rolling resistance. A loose object that touched mud or sand in a step has its rolling slowed
  before the next (`PhysicsWorld.drag`): enough to slow its rim by the kind's `roll` × g a second. Only the part of its
  spin that rolls it along the way it moves is slowed, so it still topples and turns as before.
- A cart's wheels: `Joints.ride` brakes them with their friction on their axles (`CART.friction`, 40) times the kind's
  `axle`, read under the deck's middle.
- A cart's tyres, and a camp wagon's: `PhysicsWorld.tyreGrip`, through the engine's own hook for a tyre's grip (its
  vehicle's combine-friction callback, `VehicleConstraintCallbacksJS.GetCombinedFriction`, set by `addWheels` on every
  body set on wheels). The engine asks it each step for each wheel on the ground, along and across the tyre: the
  engine's own answer (the square root of the tyre's friction, read from its slip curve, times the body's), and on the
  land that times the kind's friction over earth's, the kind read under that wheel's contact. Earth grips as before,
  snow 0.4 as much, ice 0.1, sand 1.2, mud as earth.

- Measured (`tests/physicsGround.test.ts`, seed 193; the tests' level fields lie 400 m (earth), 540 m (mud), 6.7 km
  (snow) and 18.6 km (sand) from the spawn camp):
  - The kinds where they are drawn: a frozen lake is ice, the gentle dry land at its edge snow (water freezes 80 m over
    the snow line), the desert sand, a wetland mud, level ground by the spawn camp earth.
  - Thrown at 5 m/s, a crate slid 2.93 m on snow and 1.10 m on earth.
  - Rolled at 5 m/s, a cart's wheel (a barrel 0.6 m across and 0.15 m wide, on its rim) went 5.85 m on mud, 6.97 m on
    sand and 29.97 m on earth, and lay at rest after.
  - Shoved at 3 m/s, a cart rolled 0.95 m on sand and 2.63 m on earth.
  - Ice is unchanged: a crate thrown at 5 m/s slides 9.85 m on it and 1.09 m on land (`tests/physicsIce.test.ts`).
- Measured, a cart's tyres (`tests/physicsTyres.test.ts`, seed 193; a frozen lake, ice 20 m round; level snow 6.7 km
  and level earth 400 m from the spawn camp; slopes of 0.284 on snow 8.4 km away and 0.282 on earth 40 m away). Before
  each tyre's grip took the kind, all three slid alike (sideways 0.09, 0.09 and 0.08 m; braked 0.21, 0.24 and 0.21 m),
  and braked on the snowy slope it held (0.0003 m in 10 s):
  - Shoved sideways at 2 m/s: 1.21 m on ice, 0.30 m on snow, 0.08 m on earth, upright all the way.
  - Braked and shoved along at 3 m/s: 2.69 m on ice, 0.78 m on snow, 0.21 m on earth; it slows at about 0.17 g on ice,
    0.56 g on snow and 1.7 g on earth (from its speed each frame).
  - Made facing down a slope, braked: 2.52 m in 10 s on snow at 0.284 (then stopped where the land eased), 0.0002 m on
    earth at 0.282; on snow at 0.229 0.004 m.
  - By its shafts (as "Hauling" tests it on earth): walked back toward it 2 s it went back 2.48 m on ice, 2.47 on snow,
    2.48 on earth, heading 0.005, 0.003 and 0.018 rad off; jostled 0.3 m aside and pushed on 5 s, at most 0.113, 0.110
    and 0.120 rad off, 0.002, 0.002 and 0.020 at the end; pulled round a bend of 4 m it turned 82.3°, 81.4° and
    86.0°, upright at least 0.998. The pushed cart does not swing out on ice: the hold steers it at the hands.
  - The other wheel tests (carts, the ground, ice, wagons: 42) pass as before.
- Measured, a cart's tyres in the real game (seed 193, solo, headless Chrome, the dev server; the page's ground under
  the deck as the tests': snow, earth, ice, earth):
  - Conjured facing down the snowy slope of 0.284, 8.4 km from the hero's start: braked, and 6 s after it settled it
    had slid 2.23 m. Down the earthen one of 0.282, 78 m away: 0.000 m.
  - Braked (E by its board) on level ice 9.3 km away and on level earth 364 m away, then walked into from its far end
    2 s (W): it went 3.38 m on ice and 1.42 m on earth, braked still.
  - Taken by its shafts on that ice: W 2 s 5.23 m, stood 1 s 0.013 m/s, S 2 s 5.51 m back with the hero 5.48 m,
    heading -0.041 to 0.191 rad off where it was taken: 0.18 rad for 0.3 s as S turned the hero round past square to
    it, then within 0.024, 0.004 at the end. On level earth: -0.038 to 0.038 rad (0.03 at the turn). No page errors.
- Measured, the real game (seed 193, solo, headless Chrome, the dev server, at the tests' mud and earth): the page's
  ground was mud and earth there. A cart made at each and walked into for 1.5 s went 1.40 m on mud and 1.65 m on earth
  while pushed, then rolled on 0.23 m on mud and 0.67 m on earth after the hero let go. No page errors. The wetland is
  drawn under tall grass, so on screen its mud is a meadow.
- Rulings:
  - Ruling: the kinds come from the terrain shader's rules (the snow line and its drifts, rock on the steep, the
    regions' looks), asked of a window sample when it is first needed, not set as the engine's height field material
    indices. Those are set as the window is built, so every sample would be classified (about 10 µs each), where only
    the samples touched are now. Cost if wrong: the engine's own casts (a ray, a cart's wheels) do not see the kind and
    must ask `ground()`.
  - Ruling: rock on the steep is earth (the pitch had bare wet rock slippery). The shader lays rock only on slopes past
    about 0.72, where a crate slides off under any friction below 0.72 anyway. Cost if wrong: a rock face grips as
    earth.
  - Ruling: mud grips as earth (0.5) and drags by rolling resistance and on axles; sand grips a little more (0.6) and
    drags less; snow is 0.2 (wood on snow); ice 0.05. Cost if wrong: things slide or roll farther or less far than they
    would.
  - Ruling: rolling resistance takes a constant `roll` × g a second off the rim's speed, not a share of the spin (the
    engine's angular damping). Damping left a wheel creeping at 0.06 m/s on mud after 20 s, never at rest. Cost if
    wrong: a big wheel and a small one slow alike in mud, where a big one should roll on farther.
  - Ruling: the slope the snow and rock rules need comes from the window's heights (0.5 m apart), not `slope()`
    (`elevation` 0.25 m about the point, 39 µs a call: 18.5–19.4 µs a frame of lookups in the cost run below). Cost:
    where the slope changes within 0.5 m, a sample at a drift's steep edge may be snow where the shader draws none, or
    the other way round.
  - Ruling: the shore's thin sand (the shader's one 0.5 m texel by the camera) and the darker banks are earth. Cost: a
    beach does not drag a cart.
  - Ruling (2026-12-04): a tyre's grip on the land is the engine's own times the kind's friction over earth's, not the
    engine's own way of combining (a square root) with the kind's friction in the land's place. That would leave ice
    gripping 0.32 of earth and snow 0.63, where a crate slides at 0.1 and 0.4 of earth's. Cost if wrong: a wheel slips
    on each kind as much, against earth, as a crate does.
  - Ruling: sand's tyres grip 1.2 times earth's and mud's as earth's: they follow the same table. Cost if wrong: a cart
    in the desert holds a turn a little better (not measured).
  - Ruling: each wheel's grip takes the kind under its own contact, the axles' drag still the deck's middle's. Cost: a
    cart half on ice has two wheels gripping and two slipping, as it should, but drags on its axles by one kind.
  - Ruling: turning round past square to the cart to push it (S) twitches it on ice (0.18 rad for 0.3 s; 0.03 on
    earth): the shafts' steering aims at the nearer end, which swaps as the hauler passes square. Left so; holding the
    heading while the hauler faces more than 45° off both ends would hide it, but would also stop steering in a sharp
    turn on the spot. Cost if wrong: a visible twitch on ice.
- Cost of the tyres' grip: +5 µs a frame for a cart at rest (25 against 30 µs) and +3 µs hauled by its shafts (96
  against 99), frame medians, the median of 6 runs alternating, the engine's hook set against not handed to the
  vehicle. At rest the cost is the hook's three other callbacks (each step's, empty): the engine calls them every step
  even while the vehicle sleeps, and the bindings want all four.
- Cost: a sample's first lookup takes about 10 µs (`surfaceAt` 10.8 µs; 48–59 µs with `slope()`). With a crate and a
  wheel thrown every second for 600 frames, the lookups took 3.9–4.2 µs a frame on earth (241 lookups) and 1.0–1.1 µs
  on mud, and the drag 1.3–2.1 µs a frame on mud. The frame's median did not move beyond the noise against a hook that
  answers one kind at once (earth 233 and 232 µs against 233 and 199 µs; mud 161, 156 and 163 µs against 160, 157 and
  156 µs).
- Limits:
  - Soft bodies (the camp ball, ropes, banners) take no kind: they grip as earth everywhere (the ball keeps its own
    rolling resistance).
  - A cart's axles brake by the kind under the deck's middle, not each wheel's.
  - Braked on earth a shoved cart stops at about 1.7 g, as before: the engine's tyre grips up to its friction times the
    suspension's push, and that push rises as the braked cart's nose dips (inferred). Snow and ice scale it.
  - A braked cart is still pushed along by a walker (1.42 m on earth, 3.38 m on ice, from 2 s of W): the walk shoves
    as a wall does, harder than its brake holds.
  - Stones (lumpy hulls) barely roll on any ground (under 2 m from 5 m/s on earth), so mud's drag hardly shows on them.
    Wheels and barrels show it.
  - The hero's and the foes' feet are walked by the game, not the engine: they keep their grip and pace on every kind.
  - Without the engine (until it has loaded, and stones beyond the window), the ground is all one.
  - Roads and bare patches drawn on the land are earth.

## The hero's weight

The engine's own character presses down with its mass on what it stands on and pushes what it meets. The hero is not
the engine's character (the game walks them), so the session does the first part. Whatever loose object of this game's
the hero stands on bears their weight where their feet are: each engine step, 70 kg under the world's 22 m/s²
(`HERO_MASS`, `PLAYER.gravity`), a force at that point (`PhysicsWorld.addForceAt`), so the object sinks or tips toward
them as it would. If they came onto it faster than 1 m/s (`LAND`; their speed the frame before), their landing is a
blow there: their 70 kg's speed coming down, given in one step. It is not done for another player's object (its owner's
game decides).

Before, only a floating object, a rope bridge's plank or a counterweight lift's deck felt the hero. Now a cart dips
on its springs toward the end they stand on, a floated crate sags under them, and anything they land on takes the blow.

- Measured (`tests/physicsWeight.test.ts`):
  - On a cart's deck, 0.42 m from its middle toward one end: that end went 2.5 cm lower, the other 0.0 cm.
  - A crate on level land, stood on for 5 s, moved 0.1 mm and slept again once they stepped off.
  - A floating crate rests 0.164 m under the water line with the hero standing on it. Landed on from 2 m, it went
    down to 0.339 m.
  - A crate floated 1 m up ("A gust and a float", 512 kg) sags to 0.75 m under them, and can still be ridden as it
    is blown (a scratch script, not a test).
- Measured, the real game (seed 193, solo, headless Chrome, the dev server, a cart made at the spawn, 4 runs):
  - Standing 0.42 m toward one end of its deck: that end 5.5–5.6 cm lower, the other 1.7–1.8 cm.
  - The land there slopes 8.6 %. Woken by their weight, the cart crept 0.38–0.39 m in 2 s.
  - Landed on from 2 m (put straight over its end as it then lay), its up tipped to 0.996 at worst. It rolled off
    downhill with the hero aboard: 14.6 m in 3 s, 34 m by 6 s, where they fell off and it came to rest. Carts on a
    slope roll ("Carts"); their weight woke this one from its locked wheels. No page errors.
- Rulings:
  - Ruling: the landing's blow is the hero's whole momentum coming down, given in one step, with no cap. A 20 m fall
    gives 2.1 kN·s, and a lashed tower's lashing gives at 15 kN. Cost if wrong: a hard landing knocks things more than
    a real one would (legs spread it over their bend).
  - Ruling: the hero only. Foes and horses press on nothing here. Cost: a foe on a cart's deck does not dip it.
  - Ruling: what sleeps under them stays asleep (the engine adds no force to a sleeping body: `addForceAt`'s `wake`
    false) until they come onto it or move 0.25 m on it (`WAKE`). A floater, a plank or a lift's deck is kept awake.
    Woken every frame, a crate stood on never slept (+35–65 µs a frame). Cost: a crate stood on at rest near a ledge
    does not tip later under them unless they move.
- Cost: +2–3 µs a frame once what they stand on sleeps (a crate on level land; `frame()` and the game's step of its
  rocks, the median of 300 frames, the 2nd and 3rd of three runs: 17 and 17 µs stood on, 15 and 14 µs beside it).
- Limits:
  - The weight is one point at the hero's feet, not spread over two.
  - Other players' heroes press on nothing here (their own games press for them).
  - The blow is not sent: each game's hero lands on its own copy.

## Impacts

The engine's contact listener (`PhysicsWorld.contacts`, filled in each `advance`) records every new contact between
two bodies that close at over `PHYS.contactMin` (1 m/s): the two handles, where they met, and the closing speed, (v +
ω × r) of each along the contact normal, before the solver stops them. Contacts with a kinematic capsule (`addActor`)
are left out; at most `contactMax` (32) a frame. Every body carries its handle as user data, so the listener knows what
met what.

`PhysicsSession.impacts`, each frame: those contacts where one side is a rock, crate or barrel of this game (not
another player's puppet), at over `IMPACT.min` (1.5 m/s), each object once in `IMPACT.every` (0.2 s, so a crate
rattling to rest is one sound), at most `IMPACT.max` (8) a frame. A crate or barrel that falls into water at over 1.5
m/s downward (`SPLASH_FALL`, from `RockBodies.buoy`) is one more, `water: true`, at the water line.

The game emits each as an `impact` event (a = the speed; m and n what met, "Sounds by matter"), or a `splash` with its
speed. The sound gets louder up to 12 m/s and sounds as what met is made of (`sfx.ts`), the dust thicker up to 16 m/s
(2 puffs at 1.5 m/s, 9 at 16), a splash higher up to 12.8 m/s. With the engine on, its impact replaces the step's
old landing `thud`. Stones falling into water, arrows and everything without the engine keep their old fixed sounds.

Measured (`tests/physicsImpacts.test.ts`; game gravity 22 m/s²): a box dropped 3 m in a bare engine world closed at
7.69 m/s (√(2gh) = 7.67 at 9.81 m/s²) and made no more contacts asleep. The big crate dropped from 1 m over flat land
struck at 4.01 m/s, from 2 m at 7.99, each once, and made none in the second after it came to rest (from 6 m, 15.48,
before it broke too: since leftover D it does, "The big crate and barrels"). Dropped 3 m into
still water it splashed once, at 9.43 m/s, at the water line. In the game, from 4 m: an `impact` at 12.29 m/s on land,
a `splash` at 11.57 into water, no `thud`. The dust: 2 sprites at 2 m/s, 8 at 14.


### Blows on the hero

Contacts with the hero's capsule (`addActor`, see "The hero and loose objects") go to `PhysicsWorld.blows` instead:
the actor and the body, where they met, and how fast the body's touching point came at the hero (v + ω × r there, not
the middle's speed). The session admits a contact with the capsule only over `BODY.min` (2.5 m/s at that point), so a
slow push is no blow. `PhysicsSession.blows` keeps those on the hero from this game's own objects (not puppets).

With a session, `CombatWorld.stepStones` judges the hero's harm by these: a blow over `STONE.flyHarm` (3 m/s; 1.4
rolling) hurts as a thrown crate's path hit did (a heavy body over `heroHeavy`, 6 m/s, throws them; a light one takes a
quarter), and a heavy hit halves the body's speed after the step has read the engine's bounce. strikeHero's path check
then stands aside for this game's objects; it still judges puppets and everything without the engine.

`collideRocks` (rocks/field.ts) now keeps each node's underside too (`Shape.lo`), so a raised body (a deck swung up, a
tilted board's high end) is no wall where all of it is over the head; before, the hero was swept out from under a
raised deck across its whole footprint and never met it in the engine.

Measured (`tests/physicsBlows.test.ts`): the camp's crate hurled at a standing hero at 8 m/s, one blow at 6.40 m/s.
A drawbridge deck lowered onto a hero on the land 2 m out: the hardest blow 12.21 m/s while the deck's middle moved at
9.09 m/s. A crate pushed into them at 1.5 m/s: no blow. In the game (a CombatWorld with a session), the lowered deck
took 4 quarters (a heart).

### Blows on foes

Each foe walking (passed to `frame`, not down or dead) has the hero's capsule too (`BODY`; foes are 0.92-1.04 the hero's
size), standing on what it stands on, and `PhysicsSession.blows` names whom each blow was on (`on`). So what is thrown
at a foe stops against them, as at the hero. With a session, `stepStones` harms a foe by a blow over `STONE.flyHarm`
(1.4 rolling) with the path check's own damage at the blow's speed (`rockHitsFoe`), halves the body's speed after the
step, and marks the foe struck; the path check then runs as before and takes a foe already struck as done, so a hit it
finds (its sphere is wider than the capsule) still counts.

Measured: a crate hurled at a foe at 8 m/s, one blow at 6.40 m/s, at rest 0.75 m short of the foe's middle. With
capsules but the path check alone, 16 of 78 crates hurled at a foe (two kinds, 5 to 12 m/s, across 1.8 m) struck its
body at 3.8 to 11.5 m/s and harmed it not: the capsule stopped them short of where the path check looks. With the
blows judging, of 13 crates at 12 m/s across the smallest foe 6 struck its body and all 6 harmed it.

### Horses and other players

`frame(…, foes, horses)`: `combat/world.ts` passes other players standing among the foes (`rivals`, not dead, lying
or limp: pose `down`, or the limp body's weight on) and the horses alive among its beasts (not the colossi). Another
player has the foe's capsule. A horse in the land's window has a kinematic capsule along its heading where the game
strikes it (`STEED`: 0.85 m either way of its middle, radius 0.575 m, its middle 1.175 m over its hooves), made,
moved each step and taken out as the hero's is.

Rulings (2026-11-30):
- A horse meets whatever it walks into, at any speed (`admit` lets nothing through it but another player's object):
  it shoves a crate aside as an animal of 500 kg does, where the hero pushes by a limited force. Cost: it moves the
  1.3 m crate and the cart too, and at a gallop it sends a crate off at its own speed, which harms whom it then
  reaches as a rolling object does.
- Its body is the shape the game already strikes, legs not solid. Cost: a stone under 0.6 m passes under its belly.
- What is thrown at a horse harms it by the game's path check, as before (a horse makes no `blows`); the engine only
  stops it. Cost: the path check's glance (× −0.25) then turns the crate the engine bounced back toward the flank,
  where it drops.
- Another player's body stops what is thrown at it but takes no harm from it here, and pushes nothing (their own
  game pushes, and says so). Cost: a crate thrown at another player stops without harming them (no message for it).
- The hero's own horse has its body too. Cost: a hauled cart rolls on into its rump when it is reined in, and rests
  there.

Measured, the tests: a horse walking at 1.9 m/s into the 0.8 m crate for 3 s sent it 3.44 m along its way (0.26 m
aside); one passing 1.8 m off left it within 0.02 m; a crate hurled at a horse's flank at 8 m/s came to rest 0.81 m
short of its middle (before: 0.58 m past it). Hitched from the saddle with the horse's body under the rider, the
cart kept to the horse at a canter (8.43 m/s, the rope's pull at most 6195 N, as without it); reined in, it rested
against the rump, its board 1.47 m behind the horse's middle.

Measured, the cost (`frame()` and the rocks' steps, the median of 300 frames, 3 runs, the order not swapped): 8
horses walking 12–22 m about the spawn camp +7–13 µs a frame. Only horses within the land's window (64 m across)
have bodies, so a herd grazing by the hero is the most there usually is.

Measured, the real game (a throwaway script in headless Chrome, the herd 683 m from the spawn, 3 runs): 3 horses
within 25 m of the hero and 4 horse bodies (one more within the window), each 0.000 m from its horse; a conjured crate
flung from 3 m at a horse's flank at 8 m/s came no nearer its axis than 1.10, 1.18 and 1.27 m (its body begins about
1 m off for this crate), resting 0.82 and 1.44 m short of its middle in two runs; in the third the horse had moved and
the crate passed by its body, the path check's wider reach still striking it. Each time the horse took the blow
(health 64 to 38–47).

Not checked with two players: each game's horses shove its own copies of the objects; a crate shoved is sent once it
has moved (as any object woken by a neighbour), and another player's object passes this game's horses. A horse
walking into a crate was not seen in the real game. The `combat/world.ts` lines that pass horses and other players
are in the game's wiring.

Built since: impacts from other players' objects ("Others see it"); sounds by matter (the next section). Changed with
a session: a body rolling into the hero at 1.4 to 2.5 m/s no longer hurts (under `BODY.min`).

## Sounds by matter

An object's impact sounds as what met is made of (backlog item 14). Each impact names two matters, from `MATTER`
(ground.ts): the ground's kinds first, as `GROUND` indexes them (earth, mud, sand, snow, ice, stone), then wood, iron
and cloth. `Impact.m` is what struck (this game's object that made the impact); `Impact.n` is what it met.

- An object: its kind's matter, which is what most of its finest mesh is drawn in (`kindMatter`; the rocks' shader's
  material byte). Stone for the rocks, the ashlar, the rocking stones and the millstone. Wood for crates (and every
  stretched crate: planks, boards, posts, decks, gates, the portcullis), barrels, logs, the water wheel and the mine
  cart (75 % wood). Cloth for sails (a tent's bed) and sacks. Iron for cages.
- The land: the ground's kind there (`PhysicsWorld.ground`, the same the grip reads); rock on the steep is stone.
- A tree's trunk or stump: wood; a boulder on its cell or a ruin's stone: stone (`Obstacles.matterOf`).
- Any other body (a wagon, a trebuchet, a mill's frame, a cart's parts, a crate's splinters, a pot): wood.

The game's `impact` event carries them (`CombatEvent.m`, `n`, combat/world.ts). The other players are told them with
the impact (`d[9..10]`, "Others see it"). `combat/sfx.ts` plays a voice for each of the two, as hard as they closed
(a thing on its like: one voice). The voices: earth a dull thud (the old impact sound), mud a wet slap, sand a soft
hiss, snow a muffled crunch, ice a glassy clack, stone a hard click over a low knock, wood a hollow knock (lower the
harder), iron a clang that rings, cloth a soft flump. What gives (mud, sand, snow, cloth) deadens what strikes it: half
as loud, and iron's ring 0.4 as long. They are made as the game's other sounds are (noise bursts, tones, partials; no
sound files).

Rulings:

- One matter a kind, what most of it is drawn in — cost: a barrel's hoops (14 % of it) and a mine cart's bands (25 %)
  are unheard: the cart knocks as wood.
- A body of no kind is wood — cost: a pot knocks as wood, not clay.
- Rock on the steep is a ground kind of its own, gripping and dragging as earth — cost: none in grip (its friction,
  rolling and axles are earth's; the ground and tyre tests pass). The kind is read from the window's samples, 0.5 m
  apart, so near a cliff's edge a crate may thud as earth or click as stone a little either side of where rock is drawn.
- The voices are made by hand, not recorded nor worked out from the bodies' vibration — cost: they are only as true as
  their recipes; size does not change them (a pebble and a boulder differ only in how hard they close).

Measured:

- `tests/physicsMatter.test.ts` (6): each of the 19 kinds' matter is what most of it is drawn in; the ground's kinds are
  the first matters, by name; stone ground 60 m from the spawn camp (slope 1.34) grips as earth. A crate let fall 3 m:
  wood on earth (10.12 m/s); a cage iron on earth (10.48); a sack cloth on earth (10.84); a stone on snow, stone on snow
  (11.21); a crate on the steep rock, wood on stone (2.89 and 4.29 m/s, then wood on earth, 9.65, at its foot); a crate
  on a crate, wood on wood (10.49); a stone thrown at a tree 0.23 m round, stone on wood (8.89). In the game, the
  `impact` event: wood on earth (12.29).
- `tests/physicsSync.test.ts`: the crate's landing told with wood and earth, and heard so in the other game; an impact
  told with a matter not in `MATTER` (−1, 2.5, 9) changes nothing.
- `bench/impactSounds.ts` (`sfx.ts` rendered offline in headless Chrome, as the game plays it at its volume; three runs):
  at 10 m/s, alone, the peak, how long it rings (to 40 dB under its peak) and its brightness (spectral centroid, first
  85 ms):

  | Matter | Peak | Rings (s) | Brightness (Hz) |
  | :--- | :--- | :--- | :--- |
  | earth | 0.028–0.029 | 0.110 | 525–542 |
  | mud | 0.028 | 0.110 | 2673–2706 |
  | sand | 0.017–0.020 | 0.115–0.125 | 3239–3345 |
  | snow | 0.014 | 0.120 | 3026–3144 |
  | ice | 0.036–0.049 | 0.130 | 3266–3322 |
  | stone | 0.044–0.045 | 0.100 | 5343–5498 |
  | wood | 0.038–0.039 | 0.105 | 599–601 |
  | iron | 0.070 | 0.365 | 1642–1647 |
  | cloth | 0.011–0.013 | 0.125 | 223–230 |

  Iron on snow 0.029–0.030 peak and 0.150 s; on stone 0.068–0.074 and 0.330–0.335 s. Each of 15 pairs at 10 m/s
  1.7 to 3.1 times as loud as at 3 m/s. It writes the voices and pairs one after another to
  `bench/out/impact-sounds.wav` (not committed) to listen to.
- In the game (`bench/physicsSync.ts --sound`: the dev server, headless Chrome, a press on the canvas to wake the
  sound, the hero by the spawn camp; three runs): a barrel let fall 4 m fell freely and was heard as wood on earth at
  12.72 m/s, the audio running and 17 to 20 sound nodes made; a crate lifted 4 m was back to 0.29 m over where it lay
  0.1 s later (pulled back, not falling: 0.11 m in 0.1 s free; held to its stack by a joint, inferred) and was heard as
  wood on earth at 1.88 to 2.00 m/s; no page errors.

Not built: a body's size or weight in its voice; mixed matters (a barrel's iron); a pot's clay. The dust by matter and
the sounds of things sliding or rolling: built since, "Sliding and rolling".

## Sliding and rolling

What goes along the land is heard for as long as it goes, and throws up the ground's own dust (leftover C, from item
14); so is what goes along another thing, a crate shoved over a crate or a cart's load shifting on its deck (leftover
K). Each frame the session names the things going along the land or another thing (`PhysicsSession.rubs`, at most
`RUBS.max` 6, nearest the player first): where, how fast, rolling or sliding, what each is made of (its kind's matter)
and what it goes along: the ground's kind where it touched, or the other thing's matter (`MATTER`, as an impact names
them).

- `PhysicsWorld.rubs`: each body that touched the land in the last advance (noted in `slip()`, which every contact with
  the land already passes through: the point it last touched), going over `RUB.min` 0.4 m/s. It rolls while its point
  on the land slips under `RUB.roll` 0.35 of its going (`vAt` there: a ball rolling true slips none, a crate pushed
  along all of it). A body on wheels goes by its wheels (they meet the land by casts, not contacts): rolling while they
  turn; sliding while the hand brake holds them still (the brake input is also the axle's own friction, always on).
- Along another body: each two bodies touching in a step, neither the land, either of them moving and neither an actor
  or a sensor, noted by the pair in `slip()` too (`touched`: the point, and which is on top by the contact's normal).
  The one on top goes along the other (the one that moves, if the other is fixed: a ruin's stone, a trunk, a boulder),
  as fast as its middle goes over the other's surface there; it rolls as on the land, its point there slipping under
  `RUB.roll` of that. Bodies going together are not heard on each other (a load riding its deck, a cart's own parts).
- Rocks, props and carts are named, and the camps' wagons (bodies on wheels of no kind: wood). No other body is (a limp
  body, a splinter). Along another body a rock is named on what it goes along (the session's `matter`, as an impact's:
  a rock's kind's, a tree's, a ruin's, the camps' woodwork as wood): the one on top, or a rock under what is no rock of
  its own (a splinter); on a limp body none.
- Each game hears what its own engine moves: another player's crate slides here as its puppet does. None is told.

The game's events are `slide` and `roll` (combat/world.ts), sent each tick a thing goes (a: m/s; m, n: what it is
made of, the ground). `combat/sfx.ts` keeps 4 voices (`RUB_VOICES`): each a looped noise through a filter and a
lowpass, panned and placed as the other sounds. Each tick keeps a voice up: the one already on that thing (the nearest
heard within 1.5 m lately), or the one longest quiet. With no tick it is held 50 ms (a slow frame's gap is no pause),
then falls quiet. Sliding is a scrape about the ground's pitch (`RUB`): mud low, then earth, snow, stone, sand, ice
highest. Iron grates higher and narrower, stone higher, cloth is hushed. Rolling is a rumble under the ground's
`roll` Hz. Faster is louder and higher. `combat/scene.ts` throws up the ground's dust (`DUST`), more the faster
(rolling half as much): earth brown, mud dark and little, sand tan and plenty, snow a thick white powder, ice a few
pale wisps, the steep rock's grit grey. An impact's dust is now the ground's too (the ground among what met; one wooden
thing on another a pale sawdust); iron striking stone over 4 m/s sparks.

Rulings (2026-12-17):

- Along another body by its contact in the step, as the land's (2026-12-17, leftover K; it was the land only) — cost:
  side by side, which of two is "on top" is the normal's sign: either may be named (one sound when both are wood).
- How fast is its middle's going over the other's surface at the point; under `RUB.min` 0.4 m/s it is not heard —
  cost: a load creeping on its deck slower is silent, as a crate on the land is.
- The game's voices are by ground (`RUB` in combat/sfx.ts, the game's file), wood, iron and cloth among them since
  2026-12-18 (before, one thing going along another played earth's scrape): wood scrapes lower and narrower than earth
  and rumbles low, iron high and narrowest and rattles, cloth wide and hushed, a third as loud as earth. Pitched by
  what is on top as on the land (`RUB_BY`). Measured, a crate at 4 m/s (scrape's Q and Hz, rumble's Hz): on earth
  0.8, 494, 239; on wood 1.6, 380, 175; on iron 4, 2470, 589; on cloth 0.5, 903, 221. Set by reason, not by ear —
  cost: a crate over a crate may sound off until heard and tuned. Its dust is already wood's (sawdust). The test
  (`tests/physicsRubSound.test.ts`) is left uncommitted with the game's sound lines it tests.
- Each game hears its own engine; no rub is told — cost: a puppet at rest gives its body back (Others see it), so a
  crate another player shoves slides here as its puppet does, a frame behind their word; heard here a little later.
- Rolling or sliding is read from the touching point's slip, once a frame — cost: a tumbling stone flips between the
  two as its corners come round; the voice changes from scrape to rumble and back within a tick.
- Four voices for the nearest — cost: a rockslide of twelve stones sounds as its nearest four (the six named are
  nearest first; the rest wait for a voice). Each voice is made once and never stopped (looping, at zero while idle).
- Made by hand, as the impact voices are, not recorded — cost: as true as their recipes; a stone's size does not
  change its rumble.

Measured:

- `tests/physicsRubs.test.ts` (5):
  - A 0.8 m crate shoved at 4 m/s along level earth: heard 20 frames, wood on earth sliding (4.01, 3.95, 3.70 m/s, …),
    then still and heard no more.
  - A stone set rolling at 5 m/s: 21 of 33 rubs rolling. Shoved without spin: 0 of 21 (it slides, stone on earth).
  - A cart shoved at 3 m/s: 29 of 29 rolling, wood on earth, 2.97 m/s. Braked and shoved: 8 of 8 sliding.
  - In the game: 20 ticks of `slide`, wood on earth, from 4.01 m/s (before the game's lines: none).
- `tests/physicsWagons.test.ts`: a camp's wagon hauled 2 s at 2 m/s: heard 119 ticks, all rolling, wood on earth, up to
  2.69 m/s (before wagons were let in: none).
  - The dust in 0.5 s of eight sliding at 4 m/s: snow 34 puffs (red 0.92), earth 22 (0.36), mud 5 (0.20); an impact on
    snow 6 white puffs (before: none sliding, and the impact's brown 0.36).
- `bench/impactSounds.ts` (each sent each tick for 0.5 s, then no more; its level the RMS at 0.1–0.5 s):

  | Going along the land, 4 m/s | Level | Brightness (Hz) | Quiet after (s) |
  | :--- | :--- | :--- | :--- |
  | wood sliding on mud | 0.0037 | 384 | 0.170 |
  | wood sliding on earth | 0.0069 | 806 | 0.195 |
  | wood sliding on snow | 0.0078 | 1631 | 0.195 |
  | wood sliding on stone | 0.0109 | 1982 | 0.185 |
  | wood sliding on sand | 0.0106 | 2941 | 0.190 |
  | wood sliding on ice | 0.0060 | 4099 | 0.190 |
  | stone rolling on earth | 0.0082 | 193 | 0.170 |
  | stone rolling on stone | 0.0104 | 307 | 0.170 |
  | stone rolling on snow | 0.0075 | 235 | 0.170 |
  | iron sliding on stone | 0.0097 | 2894 | 0.190 |
  | cloth sliding on earth | 0.0022 | 513 | 0.180 |

  Wood on earth at 1.5 m/s: 0.0024 (0.35 as loud). A first try, one bandpass, hissed: mud's centred at 3154 Hz, earth's
  4096 (noise has as much in each octave up as down); a lowpass after it brought them to 384 and 806.
- Cost: by the spawn camp with 8 crates sliding, a frame 591.6 µs with the rubs and 622.4 without (medians of 9 runs,
  alternating; the runs spread 552 to 753): none measurable.
- In the game (`bench/physicsSync.ts --sound`, three runs): a camp crate tied in none of its stacks, set down 2.5 m
  past the hero and shoved at 4 m/s away from the camp, went 0.34 m. It was heard 12 ticks over 0.18 s, all sliding,
  wood on earth, up to 3.07 m/s; its voice was kept up 72 times, its loudest gain 0.0689; no page errors. The first try
  shoved the nearest crate: it lies tied in its stack (two joints) and stopped dead. The dust was not looked at in the
  game (the scene is not reachable from the page); only the test above counts it.
- Along another body (2026-12-17, leftover K): `tests/physicsRubs.test.ts` (3 more): a 0.6 m crate shoved at 2 m/s
  over a 1.3 m crate: 9 frames wood on wood, sliding, from 1.93 m/s, then still on it (0.18 m on) and heard no more; a
  cart shoved at 3 m/s from under a 0.5 m crate on its deck: 10 rubs wood on wood, sliding from 2.97 m/s, all at the
  load (none at the cart's own parts), till it went with the deck at 1.61 m/s; the engine alone, a box shoved at 4 m/s
  over a fixed slab: 19 rubs in 30 steps, the box on the slab, sliding from 3.81 m/s. Before: none in each.
- Cost (`bench/physicsRubs.ts`, by the spawn camp, medians of 9 runs, both orders against a copy with the three files
  as before): at rest 80.5 and 79.1 µs a frame (79.5, 79.2 before); 12 crates shoved over each other, their first
  second, 239.9 and 251.8 µs (234.0, 234.6), naming 5.3 rubs a frame (2.0).
- In the game (`bench/physicsSync.ts --sound`, three runs): a camp crate set on the crate shoved along the land and
  shoved across it at 2 m/s went 0.07 m (the one shoved along the land at 4 m/s went 0.34 m: as short as the game's
  gravity has them, below) and was heard 4 ticks, all sliding wood on wood, up to 1.39 m/s; its voice kept up 24
  times, its loudest gain 0.0317; no page errors.

Why shoved things stop short (2026-12-18). The world's gravity is the game's, 22 m/s² (2.24 times the Earth's), so
friction 0.5 slows a thing sliding on level ground at 11 m/s²: shoved at 4 m/s, a crate goes 0.73 m, not the 1.63 m it
would under 9.81 (on a level crate at 2 m/s, 0.18 m: the test above). The bench shoves its crate level, away from the
camp, where the land rises 0.28 m a metre: up that slope it is slowed at 16.5 m/s². In a scratch test (not kept), the
same crate at the same place, shoved at 4 m/s: level into the slope as the bench does, 0.33 m (the game's 0.34 m, in
each of 8 runs since leftover C; in the 2 before, a crate tied into its stack did not move); up along the land 0.46 m
(0.47 by friction and gravity alone); down it 1.52 m (1.51); across it 1.82 m. On the flattest ground near the camp it
slowed at 11.8 m/s², not turning (0.00 to 0.06 rad/s), and went 0.61 m. So nothing but friction stops it.

Ruling (2026-12-18): things keep the engine's friction 0.5 under the game's gravity. Cost: a blow sends a crate
skidding about half as far as the same speed would on Earth (0.73 m from 4 m/s on level ground); lower the props'
friction (0.25: 1.45 m) if blows are seen to send them too short.

## The limp body

A hero thrown by a horse or a colossus goes limp (`hero/ragdoll.ts`: 17 points held by their bones, the game's own
solver, on a ground plane sampled under the pelvis). With the engine running it also meets what the engine holds
solid: `Ragdoll.step(dt, plane, solids)` takes `PhysicsSession.solids`, two questions answered with rays in the
engine's world.

- `top(x, y, z)`: the top of the first solid under a point (from 5 cm over it, 1.2 m down: what hangs over a point,
  a cart's deck or a lintel, is not its floor). A point's floor each
  substep is the higher of the plane and that: the body lies on a ruin's platform, a boulder, a crate.
- `reach(x0, y0, z0, x1, y1, z1)`: the share of a segment free of solids (`PhysicsWorld.rayTo`). A point whose way in
  a substep (its flight and its bones' pull) meets a solid is put 2 cm before it: the body does not pass a pillar, a
  wall, a trunk, a boulder or a crate.

A ray that starts inside a solid sees nothing of it (no top, no wall), so a body thrown from inside one comes out.
While the session is asked, `frame()` keeps the bodies of the trees, boulders and ruins about the hero made (as it
does about a moving rock). `combat/world.ts` passes the solids and stands the risen hero on the top under it (two
lines, in the game's wiring). Without the engine the limp body is as it was.

Measured, the tests (`tests/physicsRagdoll.test.ts`), thrown at 9 m/s from 3 m: at a ruin's pillar no point was
in the stone, the pelvis got 2.36 m at most and came to rest 0.16 m over the platform (3.6 m and more without the
solids); at a trunk of radius 0.46 m the pelvis, chest and head got 2.54 m at most; let fall on a crate no point sank
more than 0.03 m into it.

Measured, the real game (`bun bench/physicsSync.ts --limp`, one run, before the engine's body below; not re-run): thrown at a pillar 3 m off at 9 m/s, the
hero's middle got 2.36 m at most and the hero got up with its feet 0.00 m over the stone.

Known: a blocked point stops 2 cm before a solid whatever its own thickness (a limb can sink up to 0.14 m into a
wall); only the 17 points are tested, so a bone can straddle a thin board; on the first tick of a throw the trees and
ruins have no bodies yet unless something was moving by them. Without the engine the body is the same to the bit
(the plane is read where each point is, every pass, as before).

### As the engine's bodies

Where the engine's ground window holds the hero, the limp body is the engine's after its first tick
(`physics/limp.ts`, `LimpBody`): twelve capsules along the bones (torso, head, upper arms, forearms, thighs, shins,
feet; each one's round ends reach past its joints), 99 kg in all. The joints have the limits of a body:

- knees and elbows are hinges that fold one way only (knee 2.5 rad back about the hips' line, elbow 2.6 rad forward
  about the shoulders'), their limits counted from how far each is bent when the throw begins;
- ankles are hinges of ±0.5 rad;
- hips (1.1 rad cone, 0.4 twist), shoulders (1.4, 0.8) and neck (0.6, 0.6) are swing-twist cones;
- every joint has 1.5 N·m of friction and every limb's turning dies away at 0.8/s, so a body flops and lies still.

Limbs that touch where they lie when it begins (a joint's two parts, an arm along the side) never collide with each
other (`PhysicsWorld.partTable`, one Jolt group filter per body); all the others do, and all collide with the
ground, the crates, carts, boulders, trunks and ruins. `Ragdoll.step` builds it from the 17 points and their
velocities after its first Verlet tick (`Solids.limp.begin`), then each tick reads the points back from the bodies
(`Solids.limp.read`: each point rides one part) and ends the throw on their velocities as before. The session
removes the bodies 0.1 s after the last read (the hero has got up, or the session is gone); outside the window, or
with no engine, the Verlet body above runs as it did.

Measured, the tests (`tests/physicsLimp.test.ts`):

- thrown on a floor at 8 m/s: the knees stayed within −4.0°..58.8° (a flipped hinge axis reads −58.7° and fails),
  no bone stretched more than 2.7 cm, the lowest point stayed 0.020 m over the floor, and the body was at rest after
  1.27 s, 4.55 m on;
- thrown into the game's 512 kg crate from 1.2 m at 8 m/s, the crate slid 10.5 cm at most (5.5 before its tone,
  below). With the Verlet body it stays at 0.0, and from 2.4 m the body's tumble lifts its legs over the crate;
- in `CombatWorld`, all 121 of 121 thrown frames were the engine's body (150 of 150 before its tone), the hero got
  up (rising, then idle), and the bodies were gone after.

The ragdoll tests (`tests/physicsRagdoll.test.ts`) now run on the engine's body: at the pillar no point was deeper
than 0.000 m in the stone, and the pelvis got 2.70 m at most (0.010 and 2.77 before its tone).

Cost, measured (bun, one engine step, the first second of 18 throws, both orders): 171–191 µs a step with the body,
2.7–3.6 µs without. Not measured in the browser.

Known: a crate is 512 kg, so a thrown hero shoves it centimetres, not metres. The bones can stretch up to 2.7 cm on
a hard landing (the joints are solved, not exact). A throw outside the window is Verlet for all of it. The capsules
are not drawn: the rig reads the 17 points as before.

### Its muscles' tone

Limp from its first tick, a thrown body folds at the hips in the air (its legs trail its middle) and a body struck
down throws its arms and head about at once. So for a moment its muscles hold the pose it began in, then let go
(`LimpBody.tense`, each engine step from the session's step hook, for the hero's body and each foe's alike): each
joint's own motors (Jolt's hinge and swing-twist position motors, `PhysicsWorld.holdPose`) hold its two parts as they
were joined, with at most 10 N·m at the neck, 20 at the shoulders, 15 at the elbows and 50 at the hips, springing at
6 Hz, critically damped, fading by e each 0.3 s and let go below 2 % of it, after 1.17 s (`TONE`, limp.ts). The knees
and ankles have none: a body struck down buckles at the knees at once. It lands as loose as before and lies still
and sleeps.

Measured, the tests (`tests/physicsLimp.test.ts`; on a floor, the same throw with and without):

- thrown at 7 m/s along, the upper body 1.4 times as hard as the legs (so it goes head over heels), 4 m/s up: folded
  at the hips at most 25° in its first 0.3 s (69° limp), its shape (each point from the pelvis, in the torso's frame)
  at most 17.7 cm off its start (52.9 limp); bones within 2.6 cm, at rest after 1.22 s (1.32 limp), asleep;
- knocked flat: its shape 18.7 cm off its start in the first 0.3 s (24.7 limp), at rest after 0.77 s (0.98);
- struck down from the side: 27.2 cm (32.5 limp), at rest after 1.20 s (1.23).

Measured, the game (solo, headless Chrome, the dev server, the camps kept asleep, level open ground near the hero's
start; each run with the tone as built and with it switched off in the page, both orders): the hero thrown
sideways at 9 m/s and 2 up (`throwHero`), its shape 46.3 and 49.0 cm off its start in its first 0.3 s limp (50.6
and 53.9 without), folded at the hips at most 59° and 76° (74° and 68°: no difference that shows); a foe 1.6 m
before the hero at 1 health struck (J), its shape 3.9 and 4.0 cm off its start (17.5 and 20.1), its pelvis over its
lowest point at 0, 0.1, 0.2, 0.3 and 0.45 s 0.78, 0.78, 0.76, 0.73, 0.33 m (0.77, 0.77, 0.77, 0.76, 0.41; one run
each): it falls as soon; 189 limp frames (190, 188); no page errors.

Cost, measured (`bun bench/physicsTone.ts`, a thrown body's engine steps over its first 1.2 s, the median of 9 runs
alternating, twice): 188 µs a step with its tone, 201 and 202 without. The motors cost less than the difference the
tone makes to what the body does (a body that does not fold makes fewer contacts: inferred, not measured).

Ruling: the motors of the joints the body already has, not Jolt's `Ragdoll` (`RagdollSettings`, `Skeleton`,
`DriveToPoseUsingMotors`) — what that class adds the body has or does not need (a group filter per body; `Stabilize`
evens out mass ratios for stretch and jitter, and the bones stretch 2.7 cm at most and rest in about 1.3 s), and
driving to a pose takes a swing-twist at every joint where the knees, elbows and ankles are hinges that fold one way
— cost if wrong: driving the body to an animated pose (getting up from it) would mean rebuilding it on that class.

Ruling: 6 Hz critically damped, not the engine's 2 Hz — at 2 Hz a thrown body's legs still folded back and a leg
ended standing — cost if wrong: a stiffer first moment than a person's.

Ruling: no tone at the knees and ankles — with it there (40 and 20 N·m) a thrown body kept its shape no better (16.0
against 17.1 cm, on the floor) and in one game run a slain foe held its crouch about 0.15 s longer than limp (its
pelvis 0.74 m up at 0.3 s); the limp foe of another run also stood to 0.3 s, so that delay is not a firm measure —
cost if wrong: a little less shape in a throw.

Ruling: a person's strength, not enough to hold the game's throws whole — the game counts a throw's velocity twice
and throws the head and hands 45 % harder and the legs 25 % softer (`KICK`, `hero/ragdoll.ts`, the owner's work), so
`throwHero` at 9 m/s whirls the body about 12.6 m/s faster at the head than at the feet (worked out from the code,
not measured), which folds it at the hips whatever its tone; the tone takes 8 % off its fold in the game (above), and
tone strong enough to hold that would move it as a mannequin — cost if wrong: thrown heroes still fold in the air;
a gentler throw is in `hero/ragdoll.ts`.

Known: the others do not run it (they play back the thrower's points, below). A body begun with a joint at its limit
is held there.

### Seen by the others

While the hero is thrown (and while it gets up, as the body is handed back), the hero's message also carries how far
the body is the limp body's and the 17 points, each from the hero's root, in centimetres: 52 numbers more, about
15 times a second, only then (`net/remoteHeroes.ts`). The others play them back like the rest of the hero: 120 ms
late, between the two messages around that time when both are limp, the root added back. Their rig draws the hero
from them as the thrower's own does. A message from an older build has none, so that hero is not limp. The relay
(`server.mjs`) passes on up to 96 numbers in a message (48 before); an older relay drops a thrown hero's messages,
so the others see it stop until it is up again.

Measured (`tests/netLimp.test.ts`): played back between two messages, the points were within 0.49 cm of where they
were (the rounding to centimetres), and the drawn pelvis was where the limp body's was. Not tried between two
browsers.

### Limp foes

A foe slain or knocked flat by a heavy blow goes limp the same way (`combat/foeLimp.ts`, ahead of `stepFoe`): the
hero's `Ragdoll`, started from the foe's rig and its body's velocity (the blow's knock), its root following the
pelvis and its rig drawn from the body. Where the engine's world is, each limp foe is an engine body of its own: the
session keeps up to four (`LIMP_MAX`, the hero's included, `PhysicsSession.limpSolids`), each owned by whoever asked
for it and removed 0.1 s after its last read; a fifth limp body, or one outside the window, stays Verlet. A corpse
lies limp till it goes up in smoke. A foe knocked flat is handed back to its rig once the body is at rest, or 0.8 s
before it gets up at the latest: facing from the head toward the feet, the root where the knockdown pose (on its
back) has its feet, and the rig takes the body back over 0.3 s. A foe that falls into deep water is left as it was.
`combat/world.ts` calls it for each live foe and passes the session's `limpSolids` (four lines, in the game's
wiring).

`Ragdoll.start` counts a velocity twice (its last point a tick back, its steps half ticks), and the hero's throws are
tuned with that, so a foe's is started with half the tick (a `shortcut:` in `foeLimp.ts`).

Measured, the tests (`tests/physicsLimp.test.ts`, `CombatWorld`):

- two foes slain while the hero was thrown: at most 3 engine bodies at once, the foes drawn limp 106 of 106 frames,
  knocked on 2.83 and 2.91 m (3.63 and 3.55 before its tone; at twice the velocity, before the halving, about 15 m);
- a foe knocked flat: limp 43 frames on 1 engine body, knocked on 1.99 m (2.92 before its tone), the drawn pelvis
  moved at most 14.0 cm in a frame, it lay 0.7 cm from where the body lay once handed back (159.3 cm with the root
  put on the wrong side),
  it got up, and its body was gone after.

Cost: not measured for foes; one limp body cost the hero 171–191 µs an engine step (above), so four would be about
0.7 ms (inferred). Known: obstacles load around the hero, not the foe, so a foe limp far off lies on the ground
alone. Foes are each player's own, so the others do not see them limp.

Not built: limp horses (a 44-bone skinned quadruped; it would need its own body of parts and joints).
Design of the solids: `docs/superpowers/specs/2026-11-15-ragdoll-solids-design.md`.

## Capes

The capes of Aether Core Plate, Stormcaller Mail, Tide Strider Scale and Shadowveil Garb are the engine's skinned
cloth, made for clothes on a body (`capes.ts`). Each is 5 × 8 points in the shape the hero shader drew it
(`heroCostume`, hero.wgsl.ts): from 0.37 m over the pelvis down to its hem, as wide, as far back, and Shadowveil's
0.05 m wider each side and further back. Its top row is held at the shoulders: the engine skins it to the wearer's
torso through each step. Each other point strays at most 1.5 × its hang below the top row from where it hangs, and a
back stop keeps it 2 cm off the torso and the skirt (a ball of 0.4 m radius behind it along the cloth's normal, its near
side 2 cm short of what the cape hangs over). 0.75 kg/m², 8 solver passes, damping 0.1/s, on the ghost layer (it
meets nothing), never asleep. The banners' wind (`breeze`, banners.ts) pushes each face as a banner's, less the face's
own speed, so a cape streams out behind a runner.

**Who wears one.** The renderer notes each hero it draws in a caped armor (`wearCape`): the hero, other players and
the travellers. The session (`Capes`) gives a cape in its own world to the 8 such wearers nearest the hero within 40 m
drawn in the last 3 frames, and takes it back when its wearer is gone, changes armor or is no longer among the 8. A
wearer not drawn for 60 frames is forgotten. Others' capes are run here as the hero's is: nothing is sent.

**How it follows.** The engine steps before the hero is posed and drawn, so a cape hangs from where its wearer was
when drawn, played back on the engine's own clock 50 ms behind (3 steps, the most a frame takes): each step's skin is
where the wearer was at that moment, between the two draws around it. A wearer moved more than 1.5 m between draws is
hung there at once. Drawn, the cape is carried rigidly from the pose it last hung from to the wearer as drawn
(`drawCape`), so its top row is on the shoulders exactly.

**Drawing.** `gpu/rocks.ts` packs each cape after the banners (`packCloth`, rocks/field.ts), its points marked with
its armor (the fourth byte of where on the cloth they lie), into the banners' one draw and their shadow.
`rocks.wgsl.ts` colours it as the hero shader did (`capeColor`: Aether Core's teal, Stormcaller's navy, Tide
Strider's aqua with its pale wave at the hem, Shadowveil's violet). The renderer sets the hero block's pelvis w for a
cape that is cloth, and the hero shader then leaves out its own (`hero.j[0].w`). The portal's view draws no cloth, so
it clears that and draws the shader's cape; so do WebGL2, a portal void, a frame without the rocks and a hero without
the session. Those few lines (`rasterRenderer.ts`, `hero.wgsl.ts`, `portalView.ts`) are uncommitted with the owner's
work.

Measured, the tests (`tests/physicsCapes.test.ts`, a world with nothing else; `tests/rocksCloth.test.ts`):

- stood 3 s: its top row 0.00 mm off the shoulders, its hem 0.350 m down and 0.289 m behind the pelvis (the shader's
  0.354), 9.5° out in the breeze, 0.060 m off the back, stretched 2.0 %;
- run straight at a frame a step: 10.9° out walking (1.6 m/s), 30.7° running (5.4), 81.1° sprinting (8.6), the
  median over its second second; its top row 0.00 mm off, at least 0.065 m off the back, stretched at most 4.1 %;
- frames of 0.5 to 3 steps, the torso bobbing 5 cm, twisting 0.15 rad and leaned 0.2 rad: running 12° to 36° out
  (median 25°), sprinting 42° to 75° (56°), at least 0.070 m off the back, stretched at most 6.5 %;
- turned about in 0.4 s: at least 0.061 m off the back; its top row 0.00 mm off throughout;
- a frame too short for a step: drawn moved with its wearer within 0.00 mm; carried 30 m at once: 0.45 cm off its
  shape there;
- 8 capes for the nearest 8 of 11 caped wearers, none for another armor or one 45 m off; Shadowveil's put on in
  Aether Core's place, its own cape; none once it is Terra Titan's;
- the origin moved and a step taken: its points 6.8 mm off (887 mm with its body left where it was);
- packed after a banner: chunk-local, its faces after the banner's, every point marked 9 (Shadowveil); the next
  frame's packing holds the banner alone.

Measured, the game (solo, headless Chrome, the dev server, the camps kept asleep, level open ground 310 m from the
hero's start, one run): in Stormcaller Mail, stood 10.5° out; run away from the view at 5.47 m/s 15.0° (10.4° to
22.2°), sprinted at 8.60 m/s 41.1° (27.7° to 54.0°); across the view 25.2° at 5.40 m/s, 47.6° at 8.60; turned about
sprinting 21.3° to 67.2°; at least 0.051 m off the back throughout. Out less than in the tests: the game's hero leans
into its run, which the tests' upright wearer does not (not measured apart). Aether Core 9.5°, Tide Strider 7.2°,
Shadowveil 6.7° stood; in Terra Titan's armor, no cape; no page errors. Screenshots: the cloth hangs where the shader's
cape did, hangs down the back running, streams out behind sprinting and swings round on the turn.

Cost, measured (`bun bench/physicsCapes.ts`, a frame of one step: the capes chosen, hung, blown, stepped, read and
drawn, their wearers running round a circle, the median of 9 runs, twice): 1.2 µs with no cape, 30.1 and 30.4 µs with
one, 222 and 228 µs with eight. Not measured: the GPU's (40 points and 168 face corners a cape, in the banners' draw).

Ruling: the engine's skinned constraints, not a banner's held top row moved by hand — they are its tool for clothes on
a body: the top row follows the skin through each step, the most a point may stray keeps it hanging from the body, and
the back stops keep it off the body without shapes for the body — cost if wrong: none known.

Ruling: in the session's world on the ghost layer, not a world of its own — a second engine takes 20.2 MB of the
134 MB heap (measured), and on the actors' layer the hero's capsule (0.35 m round; the cape's top hangs 0.23 m behind
the pelvis, inside it) would push its own cape off (worked out, not tried) — cost if wrong: a cape passes through what
its wearer backs into (a wall, a crate), and through what is slung on the back (a shield, a bow).

Ruling: played back 50 ms behind on the engine's clock, not hung over each frame's steps between the last two draws —
the first build did that, and under frames of 0.5 to 3 steps the shoulders moved from not at all to over 3 times their
speed in a step (worked out from the code): running it swung from −147° to 118° out and sprinting from −171° to 163°,
went 0.224 m into the back and stretched 65 % (the same kind of frames, not the test's own); in the game sprinting from
−15.8° to 129.2°, the turn −127° to 175°, 0.104 m into the back. 50 ms is the most a frame steps, so a step never runs
past the last draw — cost if wrong: the cape's own swing answers its wearer 50 ms late (its top row never lags: it is
drawn on the wearer).

Ruling: 0.75 kg/m² and 8 passes, not a light cape's 0.45 and 4 — with those, sprinting it streamed 82° out and
stretched 6.3 %; 8 passes alone took it to 88°; 0.75 kg/m² with 8 passes runs at 31° and sprints at 81°, stretched at
most 4.2 % (a sweep, fixed steps) — cost if wrong: a heavy wool cloak's swing rather than a silk cape's.

Ruling: manes and tails not built — the horses are being replaced by procedural ones and their physics waits for
them, and no foe has a tail.

Not built:

- a cape meeting anything: walls, crates, the land, water (a swimming hero's cape does not float), or what is slung on
  the back;
- a cape torn or cut; the hero's gust on its own or another's cape;
- more than 8 capes or capes beyond 40 m: theirs are the shader's, and a wearer crossing 40 m changes from one to the
  other at once;
- the others told of a cape: each player's own folds.

## The plain outfit

A hero with no armor on (the hero, another player or a traveller) wears the plain outfit: a knee-length tunic in its
own dress colour (each character's; green the default) with a split front flap, a wide leather belt, short sleeves over
a cream undershirt, the game's woven leaf band at the hem and the sleeves' ends (a cream vine and leaves between two
gold threads), leather bracers, dark leggings, tall boots with folded cuffs, and shoulder-length hair in its old
colour. The hero shader draws all of it (`hero.wgsl.ts`; `demoShader.ts` the same for WebGL2). Near the hero the tunic
below the belt, its flaps and sleeves and the hair are the engine's skinned cloth instead (`outfit.ts`, stepped and
drawn with the capes by `capes.ts`). The armors are as they were.

**The cloth.** The tunic is 123 points on 63 joints: the skirt, 9 columns round the back from one side to the other
(from 1.35 rad round from the front, clear of the thighs' swing) and 5 rows from under the belt to its hem 0.41 m below
the pelvis, out over the hips; two front flaps of 3 × 5, each round the front over its thigh to 0.43 m below the
pelvis, split down the middle; and a sleeve of 8 round × 3 on each upper arm. The belt rows and the sleeves' top rings
are held; each point below strays at most 1.2 × how far below the belt it is from where it hangs. 0.3 kg/m², 12
passes, damping 0.15/s. The hair is 20 locks of 2 × 4 points below a held root on the shader's hair shell: 7 low at the
back to the shoulders, 5 high over the crown, 4 at the sides behind the ears and 4 short fringe locks off the brow; each
point strays as far as it is along its lock, the fringe's a quarter of that. 0.5 kg/m², 14 passes, damping 0.4/s.
Both are in the session's world on the ghost layer (they meet nothing), never asleep, blown by the banners' wind as a
cape is.

**Over the legs.** The engine's back stops hold the tunic off the legs, draped over them (`drape`): before each step
each column hangs link by link from the belt as cut, and a link that would come within 2 cm of a leg (the hero shader's
legs) is turned out from the body the least that keeps it off; a flap's three columns turn together, as a stiff panel
does. Each point's joint is put where its drape puts it, so a thigh swung forward lifts its flap ahead of it, and the
skirt lies over a lifted thigh, round the knee and down the shin, and hangs as cut past them.

**How it follows.** As a cape: played back 50 ms behind on the engine's clock, each step skinned to where its wearer
was then. The legs it is draped over run on from the wearer's last draw to the draw after the steps (the game steps the
engine before it poses the hero), so it lies over the legs the draw will show. Drawn, each point is carried rigidly
with its own joint (the torso, an arm, the head) from the pose it hung from to the wearer as drawn; the links that then
come into a leg as drawn are draped out of it, and every point is kept 1 cm off the legs (its thickness).

**Who wears it.** The 2 plain wearers nearest the hero within 30 m drawn in the last 3 frames; the others wear the
shader's whole. A caped wearer's cape is as before.

**Drawing.** `gpu/rocks.ts` packs each piece (the skirt, each flap, each sleeve closed round, each lock) as a grid of
its own after the banners and capes (`clothOf`, `packCloth`), marked with its kind (`OUTFIT_KIND`: the hair 12, the
skirt 13, a flap 14, a sleeve 15) and its wearer's dress (a character's number), and `rocks.wgsl.ts` colours it: the
dress, the woven band at the hem and the sleeves' ends (`outfit.wgsl.ts`, the hero shader's own), the hair in strands,
darker at the root. Clothes (capes too) are lit as the hero shader lights their wearer (its light wrapped round, the
sky's light as on the body, the ground's bounce), not as a rock. The renderer sets the hero block's pelvis w to what is
cloth (`GARB`: the cape 1, the tunic 2, the hair 4), and the hero shader then leaves those out (the tunic below the
belt, the sleeves past their top, the hair below its shell). WebGL2, the portal's view, a portal void, a frame without
the rocks and a hero without the session draw the shader's outfit whole. The rocks' shader holds its own copy of the
outfit's colours (`outfitWGSL('cloth')`, the hero's `outfitWGSL('garb')`): the two share a module, and the hero's is
also built without the rocks' (the cloud world). The shader's outfit (`hero.wgsl.ts`, `demoShader.ts`) and the
renderer's lines (`rasterRenderer.ts`, `portalView.ts`) are uncommitted with the owner's work.

Measured, the tests (`tests/physicsOutfit.test.ts`, a world with nothing else; `tests/physicsSkinned.test.ts`;
`tests/rocksCloth.test.ts`):

- draped over thighs lifted 74° and swung back 14°: at most 0.411 m off the cut, each link its cut length (0.0000 mm
  off), none nearer a leg than it may be, the belt 0.000000 m moved; the same with a thigh at 40° and a shin at 40°
  (0.151 m) and thighs at 57° and 17° (0.324 m);
- stood 3 s: its held points 0.000 mm off, the hem 0.409 m below the pelvis, the hair's tips 0.190 m below the head; at
  least 10.8 mm off the legs and arms, 17.2 mm off the skull, none over the eyes; stretched 1.5 % along its threads and
  0.4 % on its diagonals (the hair 0.6 % and 0.1 %);
- run at 5.40 m/s in frames of 0.5 to 3 steps: the back hem 10° to 17° behind, the back locks' tips 0.202 m behind the
  head (median), at least 10.0 mm off the legs and arms and 16.8 mm off the skull; stretched at most 6.2 % along its
  threads (the hair 6.3 %); sprinting at 8.60 m/s: 10° to 22°, 0.242 m, 6.8 % (the hair 6.7 %); its held points
  0.002 mm off. On its diagonals 22.5 % running and 29.4 % sprinting (the hair 4.0 % and 4.5 %), not bounded: columns
  turned out apart over the legs open the diagonals between them, as cloth gives on the bias;
- a thigh swung 40° between steps: drawn, its flap's hem 0.263 m further forward, the belt rows and the hair 0.000 mm
  moved, at least 10.2 mm off the legs;
- the plain wearers: the hero and the nearer of three others in theirs, the other two and one 35 m off not; one that
  puts on a caped armor has its cape instead;
- drawn: 25 pieces (the skirt, 2 flaps, 2 sleeves, 20 locks), 289 points, 280 faces; the tunic in its wearer's dress;
- the origin moved and a step taken: its points 7.585 mm off;
- skinned cloth on two joints: hung, 0.0002 mm off its skin; swung 1.5 s, its top row 0.0001 mm off it and the rest
  within their reach (by 2.42 mm at the least);
- packed: a tunic's piece marked with its kind and its dress.

Measured, the game (solo, headless Chrome, the dev server, the camps kept asleep, no armor, level open ground 310 m from
the hero's start, one run): stood, the back hem 11.0° to 12.3° behind and the back locks' tips 0.121 to 0.132 m behind
the head; run away from the view at 5.30 m/s 12.5° (11.2° to 13.7°), its tips 0.208 m; sprinted at 8.55 m/s 13.4° (11.0°
to 15.0°), 0.255 m; across the view 12.6° at 5.34 m/s and 13.6° at 8.60 m/s; turned about sprinting 9.4° to 16.4°, 0.266
m; the hero's own clothes at most 0.567 m behind it (played back 50 ms behind); a traveller 30.0 m off in its outfit as
cloth too while the hero ran across; no page errors. It swings less than in the tests, as the cape did (the game's hero
leans into its run; not measured apart). Screenshots: the skirt hangs from the belt to above the knees in its dress with
the band at its hem and the split at the front; it trails behind running; the hair falls in locks to the shoulders and
streams back. From the front the cloth skirt is as green as the shader's (57 against 57 of 255) but 24 % and 23 % less
red and blue: it hangs straighter than the shader's flared cone, so less of the sky's light from above reaches it. Lit
as a rock, it was near black at noon (the darkening the hero casts round its feet halves the sky's light within 0.18 m
of its legs). WebGL2: its shader compiles and links with the outfit (57 to 92 ms; HEAD's 50 to 59 once warm), but
headless Chrome lost its context in both runs and drew nothing, so its picture is not checked. The raster shader
compiles in Chrome as built here and as HEAD with these files laid over it (the land with the rocks under both skies and
in f16, the land and the clouds without them); with the rocks' copy left out, every build with the rocks fails.

Cost, measured (`bun bench/physicsOutfit.ts`, a frame of one step: the clothes chosen, skinned, stepped, played back,
read and drawn, its wearers running side by side, the median of 9 runs, twice): 1.5 and 1.6 µs with no wearer, 259 and
270 µs with one, 512 and 521 µs with two. In a scratch test, once: the engine's step with a tunic 93 µs at 12 passes (63
at 8), with the hair 87 µs at 14 passes (63 at 10); the drape 13.7 µs; skinning the tunic 13.6 µs. Not measured: the
GPU's (289 points and 840 face corners a wearer, in the banners' draw).

Ruling: the engine's skinned constraints, their back stops held off the legs by the drape, not the legs as engine bodies
the cloth meets — as capsules they snagged it: its worst edge stretched 79 % running and 188 % sprinting, against 6 %
to 9 % without them; a push of my own out of the legs between steps changed no stretch and went with them — cost if
wrong: between two steps a leg swings into the cloth unmet (drawn, what comes into a leg is draped out of it and kept
1 cm off).

Ruling: drawn, each point carried rigidly with its own joint, and only the links that come into a leg as drawn draped
out of it — moved by its joint's move alone, the drawn cloth's worst edge stretched 15.8 % running and 24.8 % sprinting;
with the turn between the steps besides, 107.6 % sprinting; with every link draped again at the draw, those the breeze
held nearer the legs than cut were turned out, and it stretched 6 % standing — cost if wrong: between steps the cloth
moves only with its joints, and the legs' swing shows only where a link would enter a leg.

Ruling: the legs it is draped over run on to the draw — the game steps the engine before it poses the hero, so the last
pose is 0.9 to 4 steps behind the draw, and a drape over it lags the legs' swing (worked out, not measured apart) —
cost if wrong: a leg that stops or turns between draws is draped over where it was going.

Ruling: the threads' stretch bounded, the diagonals' apart — the worst edges were diagonals, opened where columns turn
out apart over the legs — cost if wrong: a skirt that shears 29 % sprinting looks woven loose on the bias.

Ruling: 12 passes for the tunic, not the capes' 8 — at 8 it stretched 3.5 % standing, at 12 1.5 % (93 µs a step
against 63) — cost if wrong: 30 µs a wearer a step.

Ruling: 14 passes for the hair and the fringe a quarter of a lock's reach — at 10 passes it stretched 9.2 %; let stray
as far as the rest, the fringe streamed up and stretched 17 % running; 87 µs a step against 63 at 10 passes — cost if
wrong: 24 µs a wearer a step.

Ruling: the swing test asks for 5° of the back hem's swing, not 8° — held as it hangs (its reach 0) it swings 0°, so 5°
tells cloth from none (the game's runs swing over 2.5° to 7°, less than the tests', as above) — cost if wrong: a skirt
that barely swings passes.

Ruling: 2 plain wearers within 30 m, not the capes' 8 within 40 — one costs 259 to 270 µs a frame of one step, nine
times a cape's — cost if wrong: a third plain wearer near the hero wears the shader's outfit, and one crossing 30 m
changes from one to the other at once.

Ruling: the joints' matrices written into the engine's memory, not through its calls — skinning the tunic 13.6 µs, not
21.6 — cost if wrong: it leans on the engine's layout of a skinned body's joints (`Skinned.at`), which a new engine may
change.

Ruling: the front flap as two flaps of three columns, each draped as one panel, so a flap lifts whole over its thigh as
a stiff one does (not measured against its columns draped apart) — cost if wrong: a flap does not fold over a thigh's
side.

Ruling: the cloth's points and corners a frame holds doubled (4096 and 16384): the clothes are packed after the
banners, and 42 whole banners filled the old room — cost if wrong: 72 KB more of the GPU's memory and 120 KB of the
CPU's, unused but by a crowd of cloth.

Ruling: a wearer's dress carried as a character's number (one byte), its colour looked up in the shader — cost if
wrong: a dress not one of the characters' is drawn as the nearest character's (`shortcut:` in `capes.ts`).

Ruling: clothes lit as the hero is, not as a rock — the capes too, which now look as the body they hang from does (not
measured against their old look) — cost if wrong: none known.

Not built:

- the cloth meeting anything but the wearer's legs: walls, crates, the land, water, what is slung on the back, the
  arms;
- the tunic above the belt as cloth (it is the shader's, under the belt and the strap), and the hair above its shell;
- more than 2 plain wearers or beyond 30 m; the others told of it (each player's own folds);
- the outfit torn or cut; the hero's gust on it;
- past the points or corners a frame holds (85 banners' worth near the hero), the clothes are not drawn, and their
  wearers lack those parts.

## A hero in a void

A portal's void (`docs/PORTALS.md`) is a floor at the height the hero went in, at the land's own x and z, with nothing
else: the game draws only the land, the sky, the hero and the portals there, and the land's foes, shots and blows do
not reach the hero. The engine went on stepping the land's things round the hero, with the hero's body stood among
them unseen: a crate hurled at 8 m/s at a hero in a veil's void stopped 0.78 m short of their middle, against nothing
drawn, and their strokes and arrows cut and set alight whatever of the land's they passed through.

A hero in a void is out of the land's engine (`combat/world.ts`): the session is passed no hero, so their body is
taken out at once, as a foe's not passed is, and a stroke or an arrow cuts nothing. Out again, the body is made anew
where they stand. Measured in `tests/physicsVoid.test.ts`: the hurled crate flies on 1.00 m past a hero in the void,
and stops 0.49 m short of one on the land or out of the void again; the session is told none of a stroke's 8 steps or
an arrow's 11 in the void. The test and the change in `combat/world.ts` are left uncommitted with the portals, the
owner's work in progress they stand on (a clean checkout has no portals: committed, the test would not build).

- Ruling: the void gets no floor in the engine (Jolt's plane shape, as first offered): nothing of the land's is drawn
  there to stand on it, the hero's own walk holds them on the void's floor without the engine, and a plane in the one
  engine all the land's things share would hold up every one of them below it. Costs if wrong: a void with things of
  its own (none yet) needs a world of its own, not a plane in this one.
- Ruling: an arrow is judged by where the hero is, not where it was loosed: one loosed on the land a moment before the
  hero went in cuts nothing more. Costs if wrong: an arrow's last second of flight; tag each shot with its world.
- Not checked, by the code only: a cart hauled into a void lets go of its rope as the hero's body leaves the engine; a
  crate carried in and thrown there flies in the land's engine, at the land's x and z, unseen in the void.

## The game's wiring

The game reaches the engine through a few lines in the owner's files, committed apart from the owner's work in
progress around them (backlog item 25), so a clean checkout builds and plays with the engine:

- `engine/engineCore.ts`: fetches the engine's chunk once the hero's world runs and starts the session
  (`startPhysics`), hands it to the combat world (`rockPhysics`) with the rig's pose (`heroLocal`), passes other
  players' object messages in (`ROCK_MSG.state`) and the session's out, drops the session with its world, unseats a
  rider a blow threw, and reads the keys below.
- `engine/keybinds.ts`: rewind an object (Y), a gust (P), float an object (O), conjure a crate (;) and a cart (').
- `combat/world.ts`: the session's field and its calls (each frame's step with the foes, other players and horses
  as walkers, a loose object's step, its blows and impacts, cutting, sticking, pulling, hauling, pushing), the foes'
  limp bodies, the hero struck and thrown limp, the inputs above and the `impact` and `shatter` events.
- `hero/locomotion.ts`: walking into a small crate pushes it (`heroPushes`), a swimmer climbs on to a floater, and
  the walk's pace that pushing holds the hero to (`HeroInput.walk`, `HERO.walkSpeed` in `constants.ts`).

The walk is the owner's work: its key (Ctrl) stays with it, so a clean checkout walks only while pushing. Left with
the owner's work, as they lean on it: loose objects through linked portals (`combat/world.ts`, the portals' pairs),
the cloth's drawing (`rasterRenderer.ts`, `hero.wgsl.ts`, `demoShader.ts`, `portalView.ts`: the shader's outfit
shares its lines with the armors'), and the `shatter` event's dust, sound and shake (`scene.ts`, `sfx.ts`,
`engineCore.ts`). So a clean checkout draws the capes and the outfit as the shader did, not as cloth, and a crate
that breaks goes without a sound.

The same commit mends two earlier commits of hunks of the owner's files that left HEAD unbuildable: a `case`'s
brace in `combat/scene.ts` (47495d4) and the floater climb in `hero/locomotion.ts`, its call out of its `case` and
its function inside another (eece9fc). Checked as a copy of the commit: `tsc` with no errors (44 before). Its tests
pass 1093 of 1186: the physics tests look for what lies round the spawn of seed 193, the owner's world (`constants.ts`
`DEFAULT_SEED`, `SPAWN`, uncommitted), not seed 1337's. With that seed and spawn laid over the copy, 341 of the 343
tests in the 32 files that failed pass: the outfit's run needs the owner's run (`hero/rig.ts`), and a shield's surf
test is the owner's, changed with their spawn.

## Kept as left

What leaves play comes back as it was left, for the rest of the session (backlog item 26). When a camp's ball, wagon,
pot or trebuchet, or a torn banner or tent, is taken out of the engine, the engine's own saved state of each of its
parts is kept by its name; when it comes back it is made as it was first made and each part is put back as kept.
The saved state is Jolt's (`StateRecorder`), written through a recorder over bytes kept in JS (`Tape`, `world.ts`):

- `PhysicsWorld.saveBody(h)` / `restoreBody(h, k)`: a body as the engine holds it (place, turn, speed and turning,
  the force on it this step, its sleep timer, asleep or not; 129 bytes), its wheels' if it has the engine's wheels
  (337 bytes a wagon's), and a dynamic one's pose the step before, which it is drawn from.
- `saveJoint(j)` / `restoreJoint(j, k)`: what a joint last pushed with, its motor's state (not how hard the motor may
  push: set that again first; 41 bytes a hinge).
- `saveBall(b)` / `restoreBall(b, k)`: every point's place and speed (1185 bytes for 42 points), where it was made,
  its steps held still, its points the step before.
- `saveCloth(c)` / `restoreCloth(c, k)`: which faces hold, its points at its last two steps, what hangs and what fell
  (their parts made again from the faces that hold, in the order they were, each then put as it was).
- A record holds the origin it was saved under: put back after the origin has moved, it is moved by as much (the
  first three numbers of a body's bytes, its place).

What the game keeps (each module's `kept`, by name, emptied with the session):

- a camp's ball: where it lies or flies when the land's window leaves it, back when the window holds that place and
  the hero is within 64 m of it (not of its fire);
- a camp's wagon: where it was hauled or let go, braked as it was, its wheels as they were;
- a camp's pot: swinging, still, or cut down where it fell (its hook not made again once cut);
- a trebuchet: loaded or thrown, tied or untied, winding back or not, its arm where it was and swinging on;
- a banner or a tent once torn: torn as it was, what hangs and what fell where they were (a whole one comes back as
  made).

What the props already kept, checked now: a cut rope bridge stays cut, a quintain's cut rope stays cut, a rockslide
let go is not set again, a cut cable ferry is not tied again (their objects are made once a session and their ropes
tied then; an object coming back into play is made again where it lay and settles there again).

Measured, `tests/physicsKept.test.ts` (6, the engine alone): a box in flight made anew of its shape 0 off as kept,
drawn as it was, 40 steps on 0 off the first; asleep put back asleep, awake awake; across a move of the origin by
(512, 30, −256) m 0 off; a ball in flight drawn as it was and 30 steps on 0 off, at rest 0 off where it lay; a
torn banner (48 of 64 faces) the same faces, drawn as it was, 30 steps on 0 off; a swinging arm and its hinge 60 steps
on 0 off. In a session (the camp tests), each left till it was taken out and come back:

- the spawn camp's ball, knocked 1.58 m from its place: 0.000 mm from where it lay (it came back by its fire before);
- its wagon, hauled 5.83 m and let go: 0.000 mm and 0 rad from where it stood (it came back where it was made before);
- its pot, cut down 0.20 m from the fire: 0.000 mm from where it lay, its chain still cut (hung again before);
- its trebuchet, thrown and its arm swinging at 1.42 rad/s when left: 0.0000 mm and 0 deg off one that stayed, 5
  frames on each (cocked and loaded again before, 80.9 deg off);
- its banner, cut across (56 of 64 faces left): 56, every point 0.000 mm from where it was; a tent slit (211 of 224
  faces left): 211;
- the rope bridge at (1552, −3183), cut at plank 10 of 21, out of play 2 frames after the hero left: the planks
  either side 2.98 and 3.19 m under where they were made, at most 0.009 m from where they hung;
- a quintain's sack, its rope cut: 0.0 mm from where it lay; a rockslide let go: its stones 16.3 to 31.6 m nearer
  the camp still, at most 0.105 m from where they lay; a cable ferry cut: 11.61 m downstream when left, 16.88 m
  5 s after the hero came back.

Found on the way and mended: what was cut off a banner, still falling when the land's window left it, fell through
the land (46.4 m under it 2 s after the hero went 60 m off): now it sleeps where it is while
the window does not hold all of it, and wakes when it does (`PhysicsWorld.holdLoose`, each frame): it slept 0.313 m
over the land, and lay 0.031 m over it 4 s after the hero came back. And a banner's hanging part is put awake or
asleep each frame as it should be, not only when that changes: its pole and bar, awake for the two frames before they
left the engine, woke it, and it swung on while `Banners` had it asleep. Keeping banners in play: 1.2 µs a frame, as
before.

In the game (solo, headless Chrome, the dev server, the spawn camp of seed 193): its ball kicked lay 0.61 m from its
place, its banner cut across kept 56 of 64 faces; the hero 60 m off for 3 s (what was cut off had come down before the
window left it: put to sleep 0.031 m over the land), then 400 m off (both taken out and kept 0.2 s later), then back:
the ball 0.0 mm from where it lay, the banner 56 faces, torn, what fell 0.031 m over the land (the land read from the
window's own heights, which rays down at 8 spots met within 0.3 mm); no page errors. Not tried in the game: the
wagon, pot, trebuchet, tent and the props.

Cost (`bench/physicsKept.ts`, the median of 9 runs of 200, twice): a crate saved in 2.0 and 2.0 µs and put back in
3.7 and 3.6; a wagon and its wheels 12.7 and 12.9, 14.3 and 14.5; a hinge 1.5 and 1.5 each way; a soft ball 17.0 and
17.5, 18.6 and 19.1; a torn banner 20.1 and 22.2, 84.1 and 80.3 (its parts made again from the faces that hold). Each
is paid once, as the object leaves play or comes back, not each frame; the making is not counted.

Rulings:

- Jolt's own saved state, not a copy of place and speed made here: it holds what a copy would miss (a ball's and a
  banner's every point, the force on a body this step, its sleep timer, a joint's last push, a wheel's spin), and it
  puts a body back exactly — cost: a record is this build's bytes, so it lives only for the session (never stored or
  sent), and moving it with the origin leans on a body's place being its first three numbers (measured on
  jolt-physics 1.1.1; the origin test fails if that changes).
- Made as at first, then put as kept: a joint's frames are where its bodies are as it is made, so a kept object's
  joints are made with its parts where they were made, and its parts are put back after. A trebuchet's hinge is made
  again at each throw and load, where the arm is then: its arm is made where it was at its hinge's last making (made
  cocked, it came back 2 mm off one that stayed); a hinge joined after its arm was put back mid-swing went 9.5 mm off
  in 60 steps — cost: a kind whose joints are made again in play must keep where its parts were then.
- Kept by name for the session; a new session makes all as new, as it does crates — cost: a reload or a new seed
  forgets every cut, tear and shot.
- A banner is kept only once torn: a whole one comes back as made (a kept banner is 3.6 kB: its points twice and
  its parts' bytes, measured on one cut across) — cost: a whole banner comes back hanging still where one was left
  swaying (beyond 48 m it sleeps anyway).
- Rewinding is not built on it: a rewind plays an object's path back (as built), and a saved state is one moment of
  that path, not the path — cost: none known.
- Not sent: the others are told what was done to an object (a stroke, a lever's state: "Others see it") and play it
  in their own engines; a record is never sent — cost: a banner torn here and there may hang a little differently.
- No whole-world save: nothing in the game could use one (each player's world is their own window of the land, and
  what the game keeps of objects, their names, ropes and records, is not in it). A whole-world save and restore ran
  30 steps on 0 off (measured while designing, a throwaway) — cost: none known.
- What was cut off a banner is put to sleep, not held up, where the window leaves it — cost: one put to sleep in the
  air waits there till the window holds it again, then falls.

Not built: rocks and props kept by the
engine's state (they come back at their pose, asleep, and settle again: up to 0.105 m, the rockslide's stones); a
crate's or barrel's speed kept (one taken out moving waits, then moves on as it was: "Known limits"); anything kept
across sessions.

## Others see it

What one player does to the world reaches the other players' games (backlog item 12) as the object messages the games
already trade (`ROCK_MSG.state`, 18 numbers, `d[4]` the kind; `SAY` in `session.ts`). Each says what was done, not
what came of it: each game plays it in its own engine. Where a kind does not use a number, it is 0, and a message
with any other there is dropped.

- 10, a stroke that cut or tore something that stays that way (a banner or tent, a hanging rope, a cable or lift rope,
  a pot's chain): `d[5..10]` its two ends. 13, a stroke that only struck or broke something (a quintain, a cage, a
  crate, a trebuchet let go): the same. `d[11]` 1 for a fire stroke (Kindling: crates it meets are lit, not broken).
  The game told plays the stroke through its own world (`cut`), telling no one and chopping no tree. A rope bridge's
  cut is still told by its plank (7), and a log trap let go by its log (9).
- 11, a tree felled: `d[2..3]` its forest cell, `d[5..6]` where the blade came from. The game told fells the same tree
  (`Felling.fellNamed`: the cell's trunk, and only if the blade came from within 10 m of it). Its log falls on its own.
- 12, a lever's thing set: `d[2..3]` its name, `d[5]` which (`LEVER`: 1 a drawbridge, also by its plate; 2 a sluice; 3 a
  lift's clutch; 4 a counterweight lift; 5 a trebuchet; 6 a rockslide; 7 a player's cart's hand brake, by its deck),
  `d[6]` its state. It is kept to each frame (`keepTold`): a drawbridge down or up, a gate open or shut, a clutch in or
  out, a lift sent up or down, a trebuchet let go or wound back, a rockslide let go, a brake on or off. A cart's brake
  is told as the cart is made (on where it would run off), let off, set and taken in hand. A thing not in play is set
  when it comes into play; a trebuchet let go then has its stone taken off first, so it throws nothing as it comes into
  play.
- 14, an impact the others would not make themselves: one of this game's moving objects (a puppet in their games) met
  the land or another of them. `d[5..8]` where it was and how hard, `d[9..10]` what met ("Sounds by matter"). The
  others hear it with their own (`impacts`).
- 15, the haul rope in hand, 20 times a second: `d[1..3]` what it is tied to (a camp's wagon by its camp, the mine
  cart, the board of this player's cart), `d[5..7]` the hauler's middle, `d[8..10]` where it is tied, `d[11]` its
  length, `d[12]` 1 for a cart's shafts. The others draw it for 0.5 s after each message, at most 8 at once, from the
  body of whoever stands within 1 m of where the hauler is said to be.
- 16, a camp's wagon this game's hero hauls, ten times a second, and on after it is let go till it stops: `d[2..3]` its
  camp's x and z (rounded), `d[5..17]` its place, turn, speed and turning. The others put theirs there and let it roll
  unbraked while it is told moving; told it is at rest, it is braked where it was told. One not in play is put where
  it was told as it comes into play.
- 17, a game asking the relay for what lasts, `d[5]` its seed: sent with the first messages a game sends, and with the
  first after a second without any. No game takes it.
- 18, a camp's ball moving, ten times a second, and once at rest: `d[2..3]` its camp's x and z (rounded), `d[5..7]` its
  points' middle, `d[8..10]` their mean velocity, `d[11]` how far the sender's hero is from it, `d[12]` 1 at rest. It
  goes to whichever player is nearest: a game whose hero is nearer than the sender's takes no word and tells its own.
  The game told shifts its ball's points there (`setBall`), keeping its shape. A ball not in play is put where it was
  told as it comes into play.
- 19, a crate broken by a throw, a fall, a blow, fire or a stroke (one that played the stroke finds it gone):
  `d[1..3]` its name, `d[5..14]` where it was, its turn and its velocity as it broke, `d[15]` how burnt, `d[16]` 1 when
  it broke long ago (the relay's), `d[17]` its own number that spins its boards. The game told puts its crate there and
  breaks it at its next step, its boards as the breaker's; told it broke long ago, or while it is not in play, it is
  gone quietly. The breaker's "gone" (3) after it is no more news.
- 20, a player sat on a cart's seat or stood up from it ("The seat"): `d[2..3]` its deck's name (a player's, `iz` 1),
  `d[5]` 1 sat or 0 stood up, `d[6..8]` where they sit as their game has their body (0 standing up). The game told holds
  that player's body on its own copy of the seat. Not kept by the relay.

A portcullis needs no message: the others' heroes are walkers in each game (`combat/world.ts`), so each game's plates
feel them (another player on the plate held the portcullis 2.45 m up, measured below). Nor does a rocking stone: each
game presses the weight of each walker on it, another player or a foe, where they stand (`bodyDown`, a ray down from
their middle), as it does its own hero's; the ray only for a walker within 0.5 m of a rocking stone's reach. A rocking
stone is never sent as a moving object.

What lasts is kept for a player who joins later. The relay (`server.mjs`, `src/lib/net/relayKept.mjs`) keeps each bridge
cut (7), trap let go (9), lasting stroke (10), felled tree (11) and broken crate (19, marked as long ago) as it came,
and the latest of each lever's thing (12), wagon (16) and ball (18) by name: at most 384, the oldest going first (a
joiner's game holds 512 combat messages a frame). It tells them to a game that asks with the world's seed, and forgets
them when the world empties or its seed changes. A lasting change told that finds nothing here (a stroke whose banner
does not hang here, a bridge or trap not made here yet) is owed: tried again every 0.5 s, at most 256 kept (the oldest
go). A stroke is tried only within 100 m of the hero (a banner hangs within 96 m) and at most 16 a time, and does only
what lasts.

Rulings:

- Told what was done (a stroke, a felling, a lever's state), not what came of it; each game plays it — cost: a
  fluttering banner may tear a little differently in each game; a crate broken by a stroke drops its spoils in each
  game, so each player can pick them up; a trebuchet's stone flies in each game and may land apart (it has no name).
- A felling is told as a fact, not as its chops: chop time adds up a frame at a time, and another player's strokes
  come in bunches — cost: a joiner near a tree felled before they came sees it fall again as they arrive.
- A lever's state: the last message heard wins (there is no shared clock) — cost: two players pulling one lever at
  the same moment may see it set apart until the next pull.
- Impacts only of this game's moving objects against the land or each other; each game makes the rest itself (a
  puppet that hits a local object makes the local object's impact) — cost: splashes are not sent (each game makes its
  own puppet's splash).
- Wagons only when hauled, and on until they stop; a wagon settling as it is made or pushed by a hero is each game's
  own (the others' heroes push it in their games too) — cost: a wagon walked into goes a little differently in each
  game, and only a haul puts it right. (The first build sent every wagon that moved: each game sent its own wagon
  settling as it was made, caught by an old session test that counted the messages.)
- A game asks the relay when it starts sending, rather than the relay telling it on joining: on joining, the game
  makes its world again for the world's seed, and messages that came before that would land in the old world — cost:
  a game that never sends (one in the clouds) is told nothing until it does.
- A change told for something not in play is owed, not made: making a plank of a bridge far off made it and those
  before it there, outside the land's window, and they fell (the bridge then came into play with 14 of its 21 planks;
  that was so before this item for a cut told by another player) — cost: an owed stroke that tore a fluttering corner
  may miss the same banner hanging still here, and stays owed until it hits or newer ones push it out.
- A relay from before this item passes the ask on to the other players: their games drop it — cost: none known.
- A lever's thing is set in each game, and its moving parts are still sent as moving objects by the game that moves
  them, so another game's deck can be driven by its own motor and by the puller's messages at once — cost: none seen
  (the deck, read every 0.1 s in the other game, never turned back); it would show as a deck stopping and going on.

Rulings (2026-12-16, the rest: a camp's ball, a crate broken, a rocking stone, a cart's brake):

- A ball goes to whichever player is nearest it: each game sends its ball while it moves, with its hero's distance,
  and a game whose hero is nearer takes no word — cost: two players as near as each other each keep their own ball
  until one is nearer; a game reading its hero's distance wrongly would take the ball from the nearer one.
- The others' games push their own ball too (the kicker is a walker there), and send that until the kicker's first
  word comes (7 states in 0.40 s, measured below); the kicker's game, nearer, takes none of it — cost: none seen; on
  a slow link the follower's ball moves on its own a little longer.
- A ball's points are shifted as one to the told middle and velocity, keeping the follower's own shape and turn —
  cost: its gold band may face another way in each game.
- A crate's break is told as the breaker had it (its place, turn, velocity, how burnt, and the number that spins its
  boards), and the game told breaks its own at its next step — cost: none seen in the engine (the boards 0.000 m
  apart); a game a frame behind breaks it a frame later.
- A crate told broken drops its spoils in each game, as one broken by a stroke does — cost: each player can take its
  loot.
- A player who joins later is told a break as long ago: the crate is gone, no boards — cost: one who joins as it
  breaks sees it vanish rather than burst.
- A rocking stone is never sent: each game presses each walker's weight (another player's or a foe's, the hero's weight
  for each) on the stone under them (a ray down from their middle, cast only by a stone in play), keeping it awake under
  them as under the hero (see "Rocking stones") — cost: their landing's blow is not felt (only their weight); a stone
  struck by something one game alone moves (a foe on it, a thing thrown there) rocks only there. (The first build left
  out every walker this game walks, meaning the foes; but another player's body is walked once as the game makes it, so
  it was left out too: in the game their stone stayed at 0.00° while it tipped 1.68° in their own. The test's walker,
  made without that, tipped it; it is now made as the game makes one.)
- A cart's hand brake is a lever's thing by its deck's name: told as the cart is made, let off, set and taken in
  hand, and kept each frame — cost: a player who joins later is told the brake but not the cart (its joints are not
  kept), so the brake waits for a deck that never comes. (Since leftover J the cart is kept as it was left, whole, and
  the brake is set on it: "Rides others see".)

Not told (each player's own, as before): what a player changed before joining a world. (A player's cart, since
leftover J, is told a player who joins later as it was left.) (Rides are, since leftover E: "Rides others see".)

Measured, `tests/physicsSync.test.ts` (26; the acting game and then another game at the same place, a new session
with the shared state cleared, as on another machine):

- a stroke through the spawn camp's banner: sent once as 10 with its ends; the other game's banner tore to 56 of 64
  faces, and that game sent nothing; told 4 times, still 56; told to the game that made it, no change; told while the
  banner was 1000 m off, it tore to 56 as the banner came into play; a stroke meeting nothing is not sent;
- a birch felled with two slashes: sent once as 11 (no stroke messages); the other game felled the same tree, its log
  falling the same way (cos 0.91 between where the two logs' middles went); told twice, or of a cell with no tree
  there, one log;
- the drawbridge lever: sent as 12 (1, down) and then (1, up); the other game lowered its deck (upright −0.34) and
  raised it; told down while 1000 m off, it was lowered as it came into play; malformed sets changed nothing;
- the spawn camp's trebuchet: let go (12: 5, 0), then wound back (5, 1); the other game threw and wound back; told let
  go while 1000 m off, it came into play untied and threw nothing (before that was mended it threw a stone there);
- a portcullis: another player standing on its plate held it 2.45 m up;
- a big crate landing on the land: each impact sent as 14 as it was heard; the other game heard it (10.50 m/s) once;
- the camp's wagon hauled 3 s and let go: the other game's wagon came to rest 0.015 m from where it was hauled to; one
  settling as it is made, or walked past, sent nothing; its haul rope drawn in the other game between the told ends
  (as many pieces as the rope has), and gone 40 frames after the last message;
- a rope bridge cut while 1000 m off: cut when it came into play, all 21 planks there;
- the relay asked with the seed on the first message and after a gap of over a second, not within one;
- the spawn camp's ball kicked (the hero run through it): 64 states sent while it rolled and one at rest, 1.57 m on;
  the other game's ball, its player farther off, at most 0.088 m from it 100 ms behind, and at rest 0.012 m from it;
  that game sent 7 states of its own, all in the 0.40 s before the first word, and none after; a game whose player was
  nearer took no word and sent its own; told while 1000 m off, it was put there (0.011 m) as it came into play;
  malformed balls changed nothing;
- a 0.8 m crate thrown down hard: sent as 19 and then as gone (3), both in one frame's messages; the other game broke
  its own 1 frame later, its 8 boards 1 s on 0.000 m from these on average and at most, heard there (the game's
  shatter), and sent nothing of it; told while not in play, it was gone as it came into play; told by the relay as
  long ago while in play, it went quietly; malformed breaks changed nothing.

`tests/physicsCart.test.ts`: a cart's brake told at its making (on, on a slope of 0.15), let off, set and taken in
hand; the other game's deck held 0.0000 m in 3 s while told on, and went 7.43 m in 3 s once told off.
`tests/physicsLogan.test.ts`: another player walked onto a rocking stone 0.8 m from its middle, their body made as the
game makes one and frames as long as the game's, tipped it 1.45° toward them (lean 0.025), as the hero does; nothing of
it was sent; gone off it, it rocked back upright.

In the game (`bench/physicsSync.ts --world`: the dev server and a headless Chrome for each player, three runs): the
banner torn to 56 of 64 faces in both games; one log by the birch in each; the haul rope drawn in the other game in 15
of 15 looks (every 0.2 s) while it was hauled; the wagon hauled 8.2 to 8.9 m and at rest 0.008 to 0.010 m from the
hauler's in the other game; a third player joining after all that found the wagon 0.008 to 0.010 m from the hauler's,
the log by the birch and the banner at 56 of 64 faces; the ruin's drawbridge (the third run) pulled down, its deck's
upright −0.338 here and −0.339 there, lowered within 0.5 s there and never turning back, and pulled up, 1.000 in both.
In the first run the third player's physics session did not start within 60 s (its page's errors were not captured
then; the bench prints them now); it did in the next two.

In the game (`bench/physicsSync.ts --rest`: the dev server and a headless Chrome for each player, three runs): the spawn
camp's ball, kicked 1.40 to 1.56 m, lay 0.011 to 0.016 m from the kicker's in the other game (at most 0.01 to 0.02 m as
it rolled, the two read 150 ms apart); a crate let fall 6 m was gone in both games and heard breaking once in the other,
its 8 boards there 0.004 m from the breaker's on average (0.013 at most); a cart's brake, on in both as made, was let
off in both and set again in both; the first player, on a rocking stone 0.76 m from its middle, tipped it 0.72 to 0.75°
toward them in their game and 0.73 to 0.76° in the other (each the mean of 2 s, 6 s on); a third player who joined after
found the ball 0.037 to 0.041 m from where the kicker's lies and the crate gone. In three runs before, the first player
was put 1.7 m over the stone and fell onto it, a blow only their own game feels (the ruling's cost, above), and the
stone was read at one moment: 1.40 to 1.69° there, 0.81 to 1.60° in the other game, the third run 0.59° apart.

`tests/relayKept.test.ts` (8): what the relay keeps, by name, its bound, and the ask. Cost, `bench/physicsSyncCost.ts`
(the engine alone, M1): levers kept to 0.47 µs a frame with 16 told and 2.89 µs with 256 (`SAY.most`); owed changes
tried again 20.0 µs with 16 owed strokes by the hero that meet nothing and 43.8 µs with 256 (twice a second); a stroke
told played here 4.0 to 5.8 µs. Before the lever's key was kept with it, 256 told cost 14.1 µs a frame and 1024 cost
59.8. A walker by a rocking stone (a scratch script, not kept, warm medians, both orders): a ray down of 0.7 m 0.92 to
1.00 µs; 20 walkers 3 m from a stone's middle, cast for each, a frame 59 to 66 µs against 18 to 28 without the loop
(about 2 µs a walker), so only those within 0.5 m of a stone's reach (2.16 m for this one) are cast for: the same 20,
then 0.34 m past that, cost 22 to 30 µs against 18 to 25, and 20 m off 22 to 24 against 18 to 22 (within the noise).

## Rides others see

Leftover E (2026-12-17): a ride one player takes moves in the other games with them. Most of it was so already: a
ride's parts are objects (named props), and moving, each is sent as any moving object is ("Others see it"), the other
games' copies its puppets — a rope swing's bar, a zipline's trolley, a raft's logs and a sail raft's sail, a cable
ferry's logs and ring. What was not told was what a ride's own joints do there: the other game's raft stayed moored,
its rope pulling its logs back between the rider's words (0.72 m off at worst), and a sail raft's sail stayed furled.
Once the rider's words stopped (they went, or left it), that raft went back toward its stake (15.36 m to 11.14 in 3 s).

- A raft (or sail raft) cast off is told once as a lever's thing (`LEVER.cast`), named by its middle log; each game
  casts its own off, at once or when it comes into play, as the rider's was (its rope cut, no push: the logs' words
  carry it). A blade's stroke through the rope was already told (a stroke).
- A sail raft's sail set (`LEVER.sail`, its yaw in the message's 3rd number, |yaw| ≤ 2π) is told at each press that
  sets it; each game sets its own sail so (`trim`), once for each yaw told (`trims`).
- The relay keeps both, by name and kind, as it keeps a lever's (`relayKept.mjs`, unchanged): a player who joins later
  is told them, and finds that raft cast off at its bank, its sail set as told.

Rulings (2026-12-17):

- A ride's moving parts stay the rider's puppets, its joints each game's own — cost: between the rider's words a
  part goes as its own game's joints take it (0.03 to 0.34 m off at worst, below); a joint one game alone has made or
  broken fights the words. Upgrade by telling each such joint, as the cast-off now is. (Leftover L, below.)

Leftover L (2026-12-17): each joint a ride's game makes or breaks was found told already (a lashing that gave, a
stack torn, the cast-off, a sail set, a clutch, a brake, a hoist, a stroke's cut), all but one: a zipline's trolley's
cable motor. In the other game no one rode it, so it pulled the trolley back up between the rider's words (0.34 m).
- A trolley taken is told as a lever's thing by its own name (`LEVER.zip`, 1 on the grab, 0 at let go). Each game
  then drives its motor as the rider's does (free, braked over `ZIP.top`) while the trolley is the rider's puppet; the
  word itself makes it one (its first word as it goes comes once it rolls there, ~0.3 s on), lasting 1 s untold.
- Ruling: told ridden but moved by no word of theirs (a rider who dropped mid-ride, kept by the relay for one who
  joins later) it is pulled back again after that 1 s — cost: it slides down its cable first (2.88 m at most, back
  at its post 4 s on). Upgrade by stamping the word with when it was said.
- Measured (`tests/physicsRides.test.ts`): the zipline's worst during the ride 0.34 → 0.17 m, which is one frame of
  its going (0.057 m at 3.4 m/s, 0.097 at 5.8, 0.163 at 10; 0.000 on each frame a word lands): the frame a puppet
  loses at each word, as its end was before (0.168 m). The sail raft's 0.25 m and the ferry's 0.30 were not a joint's:
  they came from the press's push, untold (since "A ride's own push", below).
- In the game (`bun bench/physicsSync.ts --zip`, 3 runs, the zipline 250 m from the spawn): ridden 32.7 to 33.0 m,
  the other player's motor free or braked in all 40 reads of each (never back), their trolley from the rider's (both
  stamped by the one clock, carried on to the rider's stamp) a middle read of 0.039 to 0.167 m, at worst 0.167 to
  0.273 m; no page errors.
- A later joiner's raft is cast off where it was moored, not where the rider left it — cost: a raft the rider poled
  across a lake is, for the later player, adrift from its stake. Upgrade with "Kept as left" for rafts. (Upgraded by
  leftover J, below: it is found where it was left.)
- The ferry's place and a swing's or trolley's are not kept — cost: a player who joins later finds each where it
  starts (the ferry at its first bank, the trolley at its cable's top). (The ferry's is since leftover J, below; a
  swing's and a trolley's are still not, ruled there.)

Measured (`tests/physicsRides.test.ts`, 7; the rider's game kept what it sent each 100 ms, then another game at the same
place, a new session with the shared state cleared, its hero on the bank, given it at the same frames):

| Ride | Went | Words | End off | Worst | 3 s after the last word |
|------|------|-------|---------|-------|--------------------------|
| Zipline, 3 s | 20.17 m | 27 | 0.168 m | 0.34 m | went on 6.98 m, down its cable |
| Rope swing, 2 s | 1.10 m | 20 | 0.066 m | 0.08 m | swung on 1.98 m |
| Raft cast off, 10 s | 13.38 m | 501 | 0.02 m | 0.03 m (was 0.72) | 16.15 → 20.02 m off its stake (was → 11.14) |
| Sail raft, 10 s | 10.55 m | 712 | 0.02 m | 0.12 m (was 0.25, 0.45) | 15.36 → 18.01 m; sail 4.5° off (was 28.0°) |
| Ferry pulled, 10 s | 13.65 m | 610 | 0.01 m | 0.21 m (was 0.30) | 0.58 m |

A ride's own push (2026-12-18). The sail raft's worst (0.25 m) and the ferry's (0.30) came at the ride's start: for 12
frames after the press the rider's game told nothing of its parts. Woken by the water, they were taken for a
neighbour's waking, told only once they had gone 0.25 m (`PASSIVE_MOVE`), and the others' copy stayed where it was
till then. A press that pushes a ride (cast off, poled, pulled) now makes its parts the rider's own (`rocks.own`) and
has them told in the next frame's word (`sayNow`), not up to 100 ms on. Measured (`tests/physicsRides.test.ts`): the
word 17 ms after the press tells the sail raft's middle log going 1.17 m/s and the ferry's 2.34 (before, nothing); at
worst, a word each 100 ms as the test says them, 0.12 m and 0.21 m off (0.25, 0.30 before). In a scratch copy saying a
word each frame after its step, as the game does: 0.03 and 0.11 m (the ferry's ring, between words).

Ruling (2026-12-18): a ride's push is told at once. Cost: one word more at each press (the next follows 100 ms after
it), at most one a frame.

A later joiner told the cast-off and a sail set 60° off the wind (as the relay keeps them): 10 s on its sail raft was
9.09 m from its stake (moored: 5.20), its sail 0.7° off the yaw told (moored: 60.0°); before, 5.20 m and 60.0°. Told
nonsense (a sail with no yaw or one of 100, a cast-off with a yaw, a lever past the last, a 2 for on): nothing changed.

Cost: nothing more is sent while riding (the words were sent before); the cast-off once, a sail at each press that
sets it. Keeping to them, `keepTold` (a scratch script, not kept, the sail raft nearest the spawn, 10,000 calls, the
median of 9 runs, both orders): 0.073 µs a frame with a raft's cast-off and sail told, 0.013 with nothing told.

In the game (`bun bench/physicsSync.ts --ride`, two players at the stake of the raft nearest the spawn, 487 m off; the
rider presses the action key on its middle log, then both games' middle logs are read every 250 ms for 8 s). Of 9 runs:
- cast off in 8, and the river took it 11.12 to 13.21 m in the 8 s. In run 3 the hero was off the raft when the key was
  pressed and nothing was cast off; the bench presses again since, up to 3 times (one press was enough in runs 4 to 9);
- the other player's middle log at the end 0.00 to 0.08 m from the rider's; at worst of 32 reads 0.04, 0.20, 0.13,
  1.95, 0.12, 0.10, 0.11 and 0.59 m (runs 1, 2, 4 to 9). Logged read by read (runs 7 to 9), the far ones are single
  reads, the next back: run 9's were 0.21, 0.57, 0.59 and 0.23 m, its middle read 0.03 m. Inferred, not measured: a
  page's frame now and then late reads as such a gap. The bench judges the middle read (under 0.2 m), at most 2 reads
  over 0.5 m and the end (under 0.5 m) since run 7. Run 5's single 1.95 m read was not looked into further;
- no page errors.

### Kept as left, for a player who joins later

Leftover J (2026-12-17): a ride is found by a player who joins later where it was left, as it was found already by one
who was there. A ride's anchor (a raft's or sail raft's middle log, a ferry's ring, a player's cart's deck) is told as
left (`SAY.left`, 21, as a moving object's word) by the game that moves it: once a second as it goes (after its word as
it goes, which moves it in a game that has both) and once as it comes to rest. The relay keeps each ride's latest by its
name (`21,tier,ix,iz`) and each player's latest seat word (`20,ix`: sat or got up), as it keeps a lever's thing
(`relayKept.mjs`). A game told one puts the whole ride there at once, at rest (`leave`): a raft's parts turned and moved
with its middle log (`Props.ride`, each made if this game had not met it), a ferry's logs moved with its ring, a cart's
parts set on its deck as they sit at rest (`CART_PARTS`) and joined if they are new here; then its cast-off, sail and
brake are kept to as before (`keepTold`). A told rider is found by the seat where it is here too (`driveSeats`).

Found by the game checks with a third player joining, and fixed:

- A player coming into the world took every object moved there out of play, in each game already in it and in their
  own: the body made for them (`RemoteHeroes.update`) was set on seed 0's land, and the rocks' field, following that
  seed, emptied its list of free objects. Camp props came back once near (`Props.near`); a player's cart did not, so the
  owner's game lost its own. The body is now set on the world's land (its seed passed in by `engineCore.ts`; both are
  the game's files, left uncommitted).
- An object taken out of play as its mover's hero went off was told sunk (3), and so gone for good in the others'
  games; a raft left drifting was told sunk log by log, its last word as left a second's drift upstream. It is now
  told at rest where it stays (2, and as left if it is a ride's anchor; `Props.away`).

Rulings (2026-12-17, kept as left):

- One word a ride, by its anchor; its other parts put with it — cost: put as this game's copy lies about its anchor (a
  raft as lashed at home), not as the mover's: a log a raft lost there is on it here. All at once, as lashed or joined
  parts put apart would yank each other together in the next step.
- Put at rest — cost: a raft told as it drifted starts again from still; the river takes it on (2.7 m in 3 s below).
- Told once a second as it goes — cost: none for a player who joins while it moves: its mover's words move it then.
- Not put while a word here moves any of it (a puppet), nor while this game tells of it, its hero rides it or sits on
  it, nor while it is in hand — cost: a joiner's game that has taken it over keeps its own; the words agree once it
  rests.
- A ferry's logs are moved with its ring, not turned — cost: they hang from the ring as at home (0.28 m off below).
- A cart told left is made whole on its deck as at rest — cost: a wheel it lost there is on it here (a shortcut in
  `leave`); a cart told as it rolled stands still till the next word.
- A swing's and a trolley's are not kept: a swing at rest hangs where it starts, and an empty trolley's motor winds it
  back to its cable's top in every game (`ZIP.back`, 3 m/s) — cost: one told nothing finds a trolley left at a cable's
  foot at its top, where the others' is once their own motor has wound it back.
- A told rider is found within 0.5 m of where they sat, or of the seat where it is here — cost: within 3 s of a seat
  word, a walker standing on that seat is taken for its rider.
- The relay keeps one more word a ride and one a player — cost: they share its bound (384); the oldest go first, and a
  ride told each second as it goes stays.
- Out of play as its mover's hero went off, an object is told at rest where it stays — cost: a player near it has it
  put at rest there and their own game moves it on from there (not measured).

Measured (`tests/physicsRides.test.ts`, `tests/physicsCart.test.ts`, `tests/relayKept.test.ts`; the rider's game sent
its words each 100 ms; a game made anew, a new session with the shared state cleared, given what the relay kept):

- a raft cast off and carried 10 s down its river: one word kept; its logs 0.008 m from where the rider's were when it
  was last told, 15.52 m from its stake; 3 s on 18.20 m from its stake. Come to from 400 m (out of play, no engine
  body, as the words came): 0.003 m as it came into play, and on to 18.19 m;
- a sail raft sailed 10 s: its logs, mast and sail at most 0.027 m off, its sail 0.1° off the rider's facing;
- a ferry pulled across: its ring 0.006 m from the rider's (13.29 m along from its first bank), its logs at most 0.28 m;
  3 s on, its ring still 13.29 m from its first bank;
- another player's cart, sat on, hauled 3 s at 2.7 m/s with the rider on it and braked: its six parts 0.002 to 0.012 m
  from where they were left, its 5 joints made, its deck on its 4 wheels, braked; its rider, whose word was from where
  they sat 9.46 m back, held 0.0000 m off its seat (6.0006 m without finding them by the seat here); 3 s on it crept
  0.0 mm;
- told nonsense (a log not the middle one, a stake, another tier, a quaternion not of unit length, a cart's wheel, a
  name past twice the first): nothing made, nothing moved beyond the raft's own bobbing (0.038 m in 2 frames).
- a raft whose rider went 400 m off 2 s after casting it off: out of play there at once, 6.57 m from its stake; told
  sunk 0 times (5 before, a log each), kept as left 0.000 m from where it stays (1.268 m before);
- a player coming into the world (a body made for them; its test in `tests/physicsCart.test.ts` is left uncommitted
  with the game's files it needs): 6 of 6 objects in play after (0 of 6 before, the cart's parts all out).

In the game (headless Chrome, `bench/physicsSync.ts --late`: a third player joins once the two others have left the
ride):

- a raft (487 m from the spawn) ridden 8 s, then both players 400 m off: before the out-of-play fix, 2 runs found it
  0.000 m from where the rider's game left it and 1 run 0.822 m (it went out of play there as it drifted, and was told
  sunk); after it, 3 of 3 runs 0.000 m, 14.59 to 15.17 m from its stake, 3 s on 0.000 to 0.119 m from the rider's
  game's; no page errors;
- a cart sat on, hauled 3 s and braked: before the seed fix, 2 of 2 runs lost the owner's own deck from play as the
  third player came. After it, 5 of 6 runs found it 0.000 to 0.022 m from the owner's, on 4 wheels, braked, the rider
  (sat 8.17 to 8.58 m back) 0.0000 to 0.0160 m off its seat, no page errors. The sixth failed by the bench: the rope
  had slipped from the hauler's hand before the brake (0.987 m from its end, over its 0.9 m; cause not looked into),
  and the bench's letting go took the cart up again, which lets its brake off, as the joiner then saw. The bench now
  lets go only while hauling.

## Names

What the game and the other players share of an object is its name (tier, ix, iz). A feature built one to a cell (a
ruin's gate, portcullis, drawbridge and plate, a camp's standard, wall, tent, quintain, rockslide or trampoline, a ruin's hanging cage, a river's raft or cable ferry, a lake's sail raft, a tree's rope swing, a hilltop's rocking stone, a hillside's mine cart, a water wheel, lift, mill, rope bridge, zipline, hoist or springboard in
its 256 m cell) takes ix = its range's start + `CELL0` + the cell's x (`cellName`, props.ts; `CELL0` = 4096), so a cell
west of x = 0 is named inside its range as one east of it is. Until 2026-11-30 it was the range's start + the cell's x:
a cell west of 0 fell into the range before it, and none of these were put there. Watchtowers and log traps had their
own bias already, and a camp's crates go by the camp's own cell x: those stood west of 0 before.

Ruling: one bias for every range, not one each, so the offsets between ranges the code leans on (a gate's portcullis is
its name − `GATE.from` + `PORT.from`, a plate names its drawbridge the same way) hold as they were — cost: every such
name moved by 4096, so a game on this build and one on an older build name them apart (players run the same build);
past ±4096 cells (±917 km for camps, ±1049 km for 256 m cells, ±4194 km for ruins) none of these stand.

Measured: `tests/physicsWest.test.ts`, about the spawn camp mirrored across x = 0: a water wheel at (−20304, 19504), a
lift (−20300, 19502), a rope bridge (−20280, 19573), a zipline (−19616, 22240), a hoist (−20715, 19563), a gate
(−19855, 22875), a portcullis (−22006, 22216), a drawbridge (−22003, 22222), a plate (−22002, 22225) and a camp
standard (−19582, 21875), each named in its own range, standing in its own cell and brought into play by the hero
coming near (before the change the test failed: west parts were read back as far as x = 33 480 163 m). In the game
(dev server, headless Chrome, solo): by the west wheel, the wheel and 2 lift parts in play and the wheel turned 0.90
rad in 2 s; by the west gate its 2 leaves; by the west camp its standard's pole and bar; no page errors. Frame cost
not measured (a name is one add more than before).

## Hooks for what comes next

None now: `wakeBox(x0, y0, z0, x1, y1, z1)` (tested in `tests/physics.test.ts`), which wakes what rested on a body
that was removed, is used by the rocks, the session and the felling of trees.

## Rules for a new kind of body

- Free every engine object made with `new` (`J.destroy`), as `world.ts` does: the engine's heap is a fixed 128 MB
  and nothing is collected.
- A body the land's window does not hold has nothing under it: remove it or freeze it (`windowHolds`), as the rocks do.
- A sphere rolls for ever (the engine has no rolling resistance): give round things angular damping.
- Moving bodies keep `LinearCast` and the enhanced internal-edge removal that `world.ts` sets: without the first a
  fast ball passes through the land, without the second a rolling one is thrown sideways by the land's triangles.
- A body taken out of the engine must wake what rested on it (`wakeBox`).
- One that leaves play and comes back keeps how it was left: save its parts (`saveBody`, `saveJoint`, `saveBall`,
  `saveCloth`) as it goes, make it as it was made and put them back as it comes ("Kept as left").
- Nothing outside `world.ts` imports `jolt-physics`.

## Known limits

- On cliffs the height field can sit tens of centimetres off `elevation()` (0.5 m samples).
- Through portals: an object passes whole when its middle does (nothing is drawn half through, and a 1.3 m
  crate's edges overhang the ring); a stuck object does not pass; beyond the window it waits in the air until the hero comes, then moves on; two
  portals set so that what leaves one enters the other keep passing it until the pair fades. Nothing follows the hero
  through the land's portal to the clouds.
- Not the same on two machines; see "Other players". Corrections snap, with no smoothing.
- A rock lying still loses its body when the window leaves it (and a puppet's when it comes to rest): it is solid
  to other rocks again once it moves (a prop gets a body again the next frame).
- A crate that leaves the land's window while moving waits where it is, in the air if it was in the air, until the
  player comes near; then it moves on as it was moving (time stood still for it).
- The window lags a worker's reply behind the hero: a rock thrown in the first moments of a session, before the
  first window arrives, is the old rock.
- The hero and loose objects: the hero's capsule is
  upright and full height whatever they do (crouched, climbing, swimming, on horseback); no pushing pose; foes push
  but are not slowed behind the crate; other players push nothing here (their own games do) and
  nobody rides a horse's back by the engine; a foe-pushed crate goes about 1.45 m/s, over `STONE.rollHarm` (1.4), so one that reaches the
  hero can harm; a crate another player is moving is not pushed; the
  hero's facing does not turn with a spinning crate underfoot; a small crate is climbed only by jumping at it.
- A crate or barrel at rest has harmed no one yet (`struck` is cleared): once rewound, conjured or another
  player's, its next knock harms foes as a camp crate's does. A step of over 2 m in a rewind's record (the object
  was put elsewhere at a stroke) begins the record anew there. The walking push ends when the hero stands still (a
  pushed 0.8 m crate stops within 0.13 m, measured in a test; the design's 0.1 m is under what friction 0.5 allows
  from 1.6 m/s, 0.12 m). An armed crate sticks only to objects lying still that are not another player's, and its
  rest is sent before its joint, so the other player joins the two as they lie.
- Sticking: no wheels, hinges or carts; no prompt or glow for armed or stuck; nothing sticks to rocks, trees, the
  land, foes or the hero; the partner is whatever is near at rest, not chosen; a player who joins later does not learn
  of joints made before; a stuck object tears off whole past 300 kN (eased), not at the one joint: a thrown pair's
  landing reads up to 147 kN, so only a crush tears one, not a load piled on.
- Conjured crate: its name is kept for the browser tab (`sessionStorage`), so a reload conjures the same crate; a
  new tab is a new name, and the old crate stays in the other players' games until 16 newer ones are heard of;
  one a player, one shape; drawn as a camp's crate; no cost, cooldown or limit on where it is left;
  a player who joins later does not learn of it until it next moves; the place is swept for what is there (boulders,
  trunks, stone, the cart) but not for foes or heroes, onto whom it drops; with stacking and sticking it is a stair
  anywhere.
- Gust and float: crates and barrels only (no stones, hero, glider, foes, grass); no standing wind or updraft; one
  floating object; no picture of the wind, no glow, no prompt, no cost; a floating object stuck to others does not
  lift them; it hangs 1 m over where it lay, not over the land beneath it; the hero's weight sags it only 0.25 m, so a
  floating crate can be ridden as far as it is blown; a gust is far stronger downhill.
- Rewinding: crates and barrels only (no stones, foes or the hero); one object at a time; no glow, trail or prompt;
  a rewinding object is stopped by nothing in its way; of a stuck group only the picked object is played back (the
  others are dragged by their joints); a record is lost when the object's body is (the window leaves it).

## Checking it

```
bun test physics rocksCloth     # every tests/physics*.test.ts, and the cloth's drawing
bun bench/physics.ts            # headless Chrome, a production build: the session starts, with ?physics=off and after a failed start
bun bench/physicsSync.ts        # two players, three throws (needs `node server.mjs` running)
bun bench/physicsSync.ts --prop # the same with the spawn camp's crates and barrel; saves bench/out/props.png
bun bench/physicsSync.ts --knock  # a camp barrel hurled at the hero 3 m off at 9 m/s throws it limp (2 quarters)
bun bench/physicsSync.ts --world  # others see it: a banner, a felled tree, a hauled wagon, a drawbridge; a late joiner
bun bench/physicsSync.ts --rest   # others see the rest: a camp's ball, a crate broken, a cart's brake, a rocking stone
bun bench/physicsSync.ts --seat   # a cart's seat: one sits, both games hold them; hauled with them on it; stood up
bun bench/physicsSync.ts --sound  # objects let fall by the camp: heard as what met, the game's sound nodes made
bun bench/impactSounds.ts        # each matter's impact sound measured (peak, ring, brightness); writes a WAV to hear
bun bench/physicsSyncCost.ts     # what keeping to the others' word costs a frame (the engine alone)
```

Measured, the real game (`--knock`, one run): the barrel, hurled from 3 m up the camp's slope at 9 m/s, threw the hero
limp and took 2 quarters (measured before a heavy hit took more the faster it struck; not run since, and a barrel
meeting the hero at 9 m/s or more would now take 3). Hurled up the slope instead, it slid on the rising land to 4.6 m/s and only staggered the
hero (1 quarter).
