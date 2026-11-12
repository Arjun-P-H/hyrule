# Physics

A rigid-body engine for the loose things of the world, behind a switch. With `?physics=jolt` in the URL
(`/game?physics=jolt`), rocks that are thrown, pushed or rolling are bodies of [Jolt](https://github.com/jrouwe/JoltPhysics.js)
(`jolt-physics` 1.1.1, MIT: [`THIRD_PARTY_LICENSES.md`](../THIRD_PARTY_LICENSES.md)). Without the switch the game is
what it was, and none of the engine is downloaded.

The hero, the foes, the horses, the colossi and the arrows are not in the engine: they move by their own exact
code, as before. Why Jolt, why only loose bodies, and every number below: [`physics-evaluation.md`](physics-evaluation.md).

## What changes for rocks

| | Without the switch (`rocks/field.ts stepRock`) | With `?physics=jolt` |
| :--- | :--- | :--- |
| Shape | a sphere of its rolling radius | the convex hull of its coarsest mesh, scaled as drawn: it tumbles and lies as a solid |
| Other rocks | pushed apart as circles | rest on and against each other |
| Trees, boulders on their cells | a bounce off a circle | stopped by an upright cylinder, a hull |
| How far a throw goes | 1 | about 0.85 × (20 throws measured), at rest about as soon |
| More than about 20 m from the hero | | the old rocks: the engine's land does not reach there |

Splashes, thuds and what a rock does to a foe are combat's, unchanged: it reads the rock as before.

## How it is built

```
engineCore.ts  ──(?physics=jolt, once the hero's world runs)──►  import('@/lib/physics/session') ──► startPhysics()
combat/world.ts stepStones(dt):  rockPhysics.frame(dt, hero)  once, then  rockPhysics.stepRock(b, dt)  per moving rock
```

- `src/lib/physics/world.ts`, `PhysicsWorld`: the only file that touches Jolt. Bodies are numbered handles;
  positions outside are ordinary world numbers, inside they are relative to an origin kept within 2 km of the hero
  (`rebase`), because the engine is single precision. A fixed 60 Hz step from an accumulator (`advance`), at most
  three a frame. Combat passes its own `dt`, so pause and slow motion hold the bodies too.
- The land is one height field of 128 × 128 samples 0.5 m apart that follows the hero (`setWindow`), replaced in
  place when the hero is 6 m from its middle. Its heights are sampled by a worker (`windowWorker.ts`; 16,384 calls of
  `elevation()` are 150-210 ms).
- `src/lib/physics/rocks.ts`: `RockBodies.step()` stands in for `stepRock()` and gives the same answers (`'water'`,
  `'ground'`, `'rest'`); `Obstacles` keeps the trunks and lying boulders round moving rocks as static bodies, and
  lets them go 2 s after.
- `src/lib/physics/session.ts`, `PhysicsSession`: what `CombatWorld.rockPhysics` is. `null` there is the game
  without the engine.

## Other players

The engine does not compute the same thing on two machines, so each moving rock has one owner: the player whose game
set it moving. The owner sends its place, turn and speed ten times a second on the combat channel (`ROCK_MSG.state`,
18 numbers, the rock named by its cell), and once more when it stops or sinks. The others move their rock of that
cell to it; between messages it is simulated like any rock. A rock not heard of for a second is the local game's
again. A rock another player owns harms no foe here. A player without the switch ignores the messages: both players
need `?physics=jolt` to see the same rocks. `bench/physicsSync.ts` throws three stones with two clients and compares
where they lie.

## Hooks for what comes next

Tested in `tests/physics.test.ts`, used by nothing yet.

| `PhysicsWorld` | Use |
| :--- | :--- |
| `setGravityFactor(h, f)` | one body's gravity: 0 floats, −1 falls up |
| `addForce(h, fx, fy, fz)` | a force for the next step (wind): call it every step it blows |
| `teleport(h, x, y, z, q…)` | elsewhere at once, speed and turning kept (through a portal) |
| `setKinematic(h, on)` with `RewindTrack` | `push()` a body's pose each step; to rewind, make it kinematic and `moveKinematic()` it along `pop()` |
| `wakeBox(x0, y0, z0, x1, y1, z1)` | wake what rested on a body that was removed |
| `addActor`, `moveKinematic` | a kinematic capsule that pushes bodies (a hero or foe, should one ever be wanted in there) |

## Rules for a new kind of body

- Free every engine object made with `new` (`J.destroy`), as `world.ts` does: the engine's heap is a fixed 128 MB
  and nothing is collected.
- A body the land's window does not hold has nothing under it: remove it or freeze it (`windowHolds`), as the rocks do.
- A sphere rolls for ever (the engine has no rolling resistance): give round things angular damping.
- Moving bodies keep `LinearCast` and the enhanced internal-edge removal that `world.ts` sets: without the first a
  fast ball passes through the land, without the second a rolling one is thrown sideways by the land's triangles.
- Nothing outside `world.ts` imports `jolt-physics`.

## Known limits

- On cliffs the height field can sit tens of centimetres off `elevation()` (0.5 m samples).
- No body spans a portal, and none follows the hero through one.
- Not the same on two machines; see "Other players". Corrections snap, with no smoothing.
- A rock lying still loses its body when the window leaves it (and a puppet's when it comes to rest): it is solid
  to other rocks again once it moves.
- The window lags a worker's reply behind the hero: a rock thrown in the first moments of a session, before the
  first window arrives, is the old rock.

## Checking it

```
bun test tests/physics.test.ts tests/physicsRocks.test.ts tests/physicsSession.test.ts
bun bench/physics.ts            # headless Chrome: off fetches no engine code, on starts the session
bun bench/physics.ts --cost     # the frame's CPU time, off / on / on / off
bun bench/physicsSync.ts        # two players, three throws (needs `node server.mjs` running)
```
