# A solid that appears: conjuring a crate — design

Date: 2026-11-15. Branch: `physics/jolt`. Follows `docs/PHYSICS.md` and the gust-and-float slice. Fourth in the agreed
order (contraptions, rewind, gravity and wind, **solids that appear**, objects through portals).

The owner said to go ahead without design questions. Every choice below is therefore **my call**, not something the
owner agreed to. The biggest call is what "a solid that appears" is: here it is a crate the player makes appear, not a
fixed block or pillar. "The other reading" below says what that would be instead.

## What it is for

Every crate and barrel in the game stands at a camp, and is named by its camp. Nothing solid can come into the world
where and when a player wants it, and nothing can go out of it except by sinking. This slice adds the one thing that
does both: a crate of the player's own that appears before the hero and, when called again, vanishes from where it
was and appears anew. It is an ordinary crate in every other way, so everything built so far (lift, throw, push, ride,
stick, rewind, gust, float) works on it from the first frame, and a player can now build wherever they stand.

## Goals

1. Key `;` (first written as L, which `tests/keybinds.test.ts` uses as a key that presses nothing): a 0.8 m crate appears 1.6 m before the hero, 0.3 m over the land, and settles (0.67 s on the flat).
2. Each player has one. A second press moves it: it vanishes where it was, and what rested on it falls.
3. It is a crate: lifted, thrown, pushed, ridden, stuck, rewound, blown, floated as the camp's are.
4. The press does nothing (and says so with a sound) where a crate could not stand: under water, on a slope over
   0.5, on top of another crate or barrel, or while the hero is carrying it.
5. Other players see it appear, move and vanish. No new kind of message.
6. With `?physics=off` the key does nothing.

## Not in this slice

- More than one conjured crate a player, other shapes or sizes, a choice of where beyond "before the hero".
- A look of its own (it is drawn as a camp crate), an effect for appearing or vanishing beyond a sound.
- A cost, a cooldown, a limit on how far from the hero it may be left.
- A player who joins later learning of crates conjured before (as for every object's place).
- Vanishing by itself after a time.

## Anti-goals

- A crate that appears inside another and throws it. (Measured: the engine parts overlapping crates gently, but the
  old one is shoved up to 0.29 m; so the press is refused there.)
- A stack left hanging in the air when the crate under it vanishes.
- A rewind, a float or a joint that follows the crate to its new place.
- A peer who can fill another player's world with crates.

## Approaches

**A. One more loose object, with a name of its own (chosen).** The conjured crate is a `RockBody` of the props' tier
in the game's free list, as a camp's crate is: drawn, met by the hero, given an engine body, recorded, sent. It is
named outside the camps' names (`ix` from 524288 up; camps' `ix` are in the hundreds), one name a session, picked at
random. Moving it is letting its engine body go (which wakes what rests on it), dropping its joints, record and
float, and putting the same object down elsewhere as a moving rock; the message that it moves is the message any
moving rock sends.

**B. A fixed block (a static body) raised from the land.** The classic "pillar". It needs its own drawing, its own
collision with the hero, its own message, and none of the mechanics built so far apply to it. Much more code for a
thing that does less.

**C. A new object each press, the old ones staying.** Needs a list, a cap, names per object and a "this one is gone"
message. One movable crate gives the same play for a fraction of that.

A is chosen.

### The other reading

If "solids that appear" was meant as scenery that becomes solid to loose objects (a ruin's walls, a frozen foe, a
colossus), that is a different slice: static or kinematic bodies made from things the game already draws. Nothing
here blocks it; say so and I will plan that instead or next.

## How it works

**The object** (`physics/session.ts`). Made on the first press: `looseBody(PROP_TIER, ix, 0, crate, 0.8, …)` with
`ix = 524288 + a random whole number under 524288`.

**The press.** `session.conjure(hero)`: the place is 1.6 m along the hero's facing. Refused (false) if the land there
is less than 0.3 m over the water or steeper than 0.5 (the rule the camps' objects are placed by), if any crate or
barrel in play has its middle within 0.9 m of the place (0.4 m over the land), or if the conjured crate is in the
hero's hands. Otherwise: if it is in play, its engine body is let go (`RockBodies.release`, which wakes what lay on
it), its joints are forgotten (and "unstuck" is noted for the other players, as for a lifted crate), its record and
any rewind or float of it end; it is put at the place, 0.7 m over the land, upright, turned as the hero faces, with no
speed, as a `flying` rock that is this game's own; if it was not in play it is added to the free list.

**Other players.** `receive` knows a name with `tier` = props and `ix ≥ 524288` as a conjured crate: it makes the
object the first time it hears of that name (at most 16 such names a session; more are dropped), and thereafter
treats it as any object. A crate that moved is, to the receiver, a rock whose next message puts it elsewhere.

**The key** (`engine/keybinds.ts`, `engine/engineCore.ts`, `combat/world.ts`, `tests/keybinds.test.ts`). Action
`conjure` on L, wired as `gust` is. Plays `poof` if it appeared, `empty` if refused. Left uncommitted, as before.

## Measured while designing (throwaway script, not kept)

Boxes on flat static ground, gravity 22.

| Check | Result |
| --- | --- |
| A 0.8 m crate appears overlapping another by 0.6 / 0.3 / 0.1 m | top speed 0.05 / 0.04 / 0.00 m/s; the old one is shoved 0.29 / 0.14 / 0.04 m |
| It appears 0.6 / 0.3 m inside a fixed block | top speed 0.19 / 0.17 m/s; it ends beside the block, asleep |
| Dropped from 0.3 m | asleep after 0.67 s |
| The bottom crate of a sleeping stack of two removed, with no wake | the top stays in the air (y 1.20) |
| The same, the box about it woken first | the top falls to the ground (y 0.38) |

Not measured: the real game, two players, the crate appearing inside a boulder or a tree's trunk on real land.

## Known in advance

- The place is not tested against boulders, trees or foes: a crate conjured into one is pushed out by the engine
  (gently, by the measure above) or, for a foe, stands in it.
- A crate conjured on a slope under 0.5 slides or tumbles as any crate does.
- The hero can conjure it under their own feet's reach and climb it: with stacking and sticking, a stair anywhere.

## Left to the builder

Names of private helpers, the layout of the tests, the wording of the docs.
