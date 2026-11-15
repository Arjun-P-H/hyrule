# Carts: wheels, hinges, a purpose-made part set and a way to place it — design and plan

Date: 2026-11-15. Branch: `physics/jolt`. Follows `docs/PHYSICS.md` ("Sticking objects together", "A conjured
crate").

The owner said to plan and implement without design questions. Every choice below is **my call**. Design and plan
are one document.

## What it is for

Sticking makes rigid lumps: two crates stuck together are a heavier crate. Nothing rolls. This slice adds the hinge
(the second joint kind) and the one thing that needs it: a hand cart the player makes appear, pushes, loads, rides
and sends rolling.

## Goals

1. Key `'` (Quote; the plan checks it is free in `tests/keybinds.test.ts`): a cart appears 2.4 m before the
   hero, facing the way the hero faces. One a player; a second press moves it (it vanishes where it was).
2. The cart is six loose objects of the kinds the game already draws, scaled: a **deck** (a crate 1.6 × 0.2 × 1.0 m),
   four **wheels** (barrels 0.6 m across, 0.15 m wide, on their sides) and a **push board** (a crate 0.08 × 0.9 ×
   1.0 m upright at the back). The wheels are hinged to the deck about their axles; the board is fixed to it.
3. It rolls: walked into at the board it goes with the hero (the walking push), and rolls on a little when the hero
   stops; on a slope steeper than about 4° it rolls away by itself; a gust sends it further than a crate.
4. It carries: a crate put on the deck rides along; an armed crate put on it sticks to the deck (never to a wheel).
   The hero stands on the deck and is carried.
5. Other players see it, and theirs has the joints too (so either can push it). One new message state: st 6,
   "hinged to" (as st 4, "stuck to").
6. Lifting a part takes it off the cart (as lifting a stuck crate unsticks it); conjuring the cart again makes it
   whole.
7. With `?physics=off` the key does nothing.

## Not in this slice

- Parts placed one by one, other vehicles, steering, brakes, a cart drawn by a horse.
- Models of its own (it is drawn with the crate's and the barrel's meshes, scaled).
- The hero's weight on it; a seat; the hero pulling it.
- A player who joins later learning of a cart that lies still (as for every object).

## Anti-goals

- A cart that explodes or creeps at rest; a wheel that an armed crate welds to the deck.
- A gust that fires it out of the world.
- Committed code that needs the owner's uncommitted files.

## Approaches

**A. A cart conjured whole, of scaled existing kinds (chosen).** Every loose object already carries its own scale
(`ax, ay, az`, drawn per instance and used for its hull), so a flat deck and a thin wheel need no new model. The
parts are named like the conjured crate (the player's `ix`, `iz` 1–6), so they are sent, received, lifted, rewound and
floated by the code that exists. The joints go in the `Joints` registry, which takes a second kind.

**B. Parts the player places and joins by hand** (a wheel sticks as a hinge where it touches). The freest, but
placing four wheels square by throwing objects about is not a thing a player can do with this game's hands.

**C. One rigid body with wheel physics faked** (a box with low friction). No hinges at all: does not prove the joint,
and it slides sideways.

## How it works

- `PhysicsWorld.joinHinge(a, b, friction)`: a hinge through b's middle along b's own y axis (a barrel's axle), with a
  friction torque (N·m). `Joints.add(a, b, 'hinge')`; `sweep()` makes each pair's joint of its kind.
- `physics/cart.ts`: the parts (kind, size, scale, place and turn in the cart's frame) and which are joined how. Pure.
- `PhysicsSession.cart(hero)`: refused off the land, on water, on a slope over 0.3, with a crate or barrel within
  1.8 m of the place, or while a part is carried. Else every part is released from where it was (as the conjured
  crate is), placed, and joined; the other players get each part's place first, then the joints (st 6 / st 4).
- Wheels: hinge friction 40 N·m each (the cart, about 420 kg, slows at about 1.3 m/s² on the flat and holds on
  slopes under about 3–4°).
- Cart parts do not break (they are made for knocks); wheels are never a partner of an armed crate; a gust presses
  on a part's real face (`size² × ay × min(ax, az)`; a whole crate's is unchanged).
- Names: `(PROP_TIER, ix ≥ 524288, iz)`, `iz` 0 the conjured crate, 1 the deck, 2–5 the wheels, 6 the board. A peer's
  parts are known by `(ix, iz)`; at most 16 × 7 such objects, oldest out first.

## Plan (tests first)

Files: `src/lib/physics/world.ts` (joinHinge), `joints.ts` (kind), `cart.ts` (new), `session.ts` (cart, named, st 6,
rest, break, gust face in `forces.ts`), `src/lib/rocks/field.ts` (`looseBody` takes the scale),
`tests/physicsCart.test.ts` (new), `bench/physicsSync.ts` (`--cart`), `docs/PHYSICS.md`; uncommitted wiring in
`engine/keybinds.ts`, `engine/engineCore.ts`, `combat/world.ts`, `tests/keybinds.test.ts`.

- [ ] Task 1, the hinge: world test (two bodies hinged: the wheel spins about its axle, keeps its place on the
  other; friction stops it). Joints of kind hinge.
- [ ] Task 2, the cart: tests through a session: appears as six objects, settles upright with all wheels on the
  land and does not creep (moves < 0.05 m in 5 s on gentle land); shoved at 3 m/s it rolls over 1.5 m further than a
  crate shoved the same and stops; walked into at the board it goes with the hero; a crate let go on the deck rides
  (stays within 0.3 m of its place on the deck over a 3 m roll); an armed crate sticks to the deck or board, not a
  wheel; a second press moves all six and leaves nothing behind; refused cases; a lifted wheel is off the cart; sent
  (six objects, then five joints) and received (a peer's cart is jointed: shoved here it moves as one); parts do
  not break; a gust moves it further than a crate and under 25 m.
- [ ] Task 3, the key and the real game: wiring, `--cart` bench with two players (appears on both, pushed by
  walking, the other player's within 0.5 m), docs, commit.

## Review focus

- The hinge's axis and pivot after a body is made anew (the window leaving and coming back).
- Joints of two kinds between the same objects; `group()` for rewind and break.
- A peer's st 6 for objects it does not have yet; malformed st 6.
- The cart at rest for minutes: energy, creep, sleep.
- Lifting the deck or the board (carried objects are unjoined): what the rest does.
