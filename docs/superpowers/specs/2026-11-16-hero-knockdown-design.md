# Struck by what rolls and flies: the hero knocked down

## Intent

Loose objects strike foes and beasts today, but pass through the hero. A barrel rolling down a slope, a cart running away or a crate another player throws should hit the hero too: a light knock from small things, and a fall onto the limp body from heavy ones. This is the "effects only" part of Jolt's character controller. The hero's movement stays the game's own.

## Approaches

- **Extend the game's own hit test (picked).** `stepStones` (`src/lib/combat/world.ts`) already sweeps every flying or rolling object against the foes and beasts. The hero becomes one more target. The cost is one segment test per moving object per frame, and nothing new in the engine.
- **The engine reports contacts on a hero capsule.** This needs a new kinematic body that follows the hero. That body would shove crates with unlimited force, which the push rule deliberately avoids. It also adds a contact listener, and in the end it gives the same answer.
- **Jolt's character controller (full replacement).** Ruled out on 2026-11-16 (measured and reasoned in the conversation). The engine only holds 64 m of land and none of the Eyries, model isles, colossus or water. It would also take over only walking, so the hero would switch between Jolt and the game at every move change.

## What happens

1. **What counts as a hit.** A flying or rolling object whose swept path meets the hero's body. The body is a segment from hips (y + 0.55) to chest (y + 1.4), with radius 0.35 m plus the object's size, as for foes. The speed that matters is the object's speed **toward** the hero, `v · n`. It must be at least the existing harm floor: `STONE.flyHarm` (3 m/s) flying, `STONE.rollHarm` (1.4 m/s) rolling. So walking into a crate, or pushing the cart from its board, is not a hit.
2. **Light hit.** A stone of one hand (`isStone`), or anything below the heavy threshold. It does `hurt()`: 1 quarter heart, the stagger and the push back that a blow gives. *(My call: 1 quarter.)*
3. **Heavy hit.** A crate, barrel, boulder or cart part coming at **6 m/s or more** toward the hero. The hero takes 2 quarters and is thrown limp (`throwHero`) along the object's velocity, at 0.6× its speed with an upward pop of 3 m/s. The object loses half its speed into the hero. *(My calls: 6 m/s, 2 quarters, the 0.6 share.)*
4. **What answers it.**
   - The shield facing the object blocks a light hit (a `block` spark and sound, no harm).
   - A heavy hit still knocks the hero down through the shield, but deals no harm.
   - A dodge, the moments after a blow (`invulnerable`), being already thrown or dead, and holding on to a colossus all let it pass.
5. **The hero's own objects never hit the hero.** A throw or push marks the object with a hero bit in `b.struck` (bit 30; foes use bits 0–11). An object hits the hero once per throw, as it hits each foe once.
6. **In every move.** On the ground, in the air, gliding and climbing, the hit applies as above. On a horse, a heavy hit throws the hero off (as a horse's blow does). Swimming needs nothing, because objects leave the game in deep water.
7. **Multiplayer.** As with blows (`pvp.ts`), each browser settles what strikes its own hero. Another player's crate, which this game shows as a puppet, hits what it meets here. There is no new message: the fall is shown to the others as a horse's blow is today.

## Out of scope

Foes shoved by objects that are only sliding slowly. Being carried by a cart you stand on. A sound per collision, which belongs to the next feature, contact events.

## Checks

- **Unit tests:**
  - a barrel rolling at the hero at 7 m/s throws it
  - a stone of one hand at 10 m/s staggers it by 1 quarter
  - walking into a still crate does nothing
  - the hero's own throw and the cart it pushes never hit it
  - a facing shield blocks a light hit
  - a heavy hit through the shield throws the hero without harm
  - an invulnerable hero is untouched
- **Real game:** a `--knock` mode in `bench/physicsSync.ts` rolls a barrel down at the hero and reads `act === 'thrown'`.

## Left to the builder

The exact hit and stagger sounds (reuse `hit` / `block`), and the order of the hero test within the sweep.

## Where it lands

`src/lib/combat/world.ts` (`stepStones`, the throw and the push) and a constant or two in `src/lib/combat/stones.ts`. `world.ts` has uncommitted changes of the owner's, so the edit there is limited to these spots.
