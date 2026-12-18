# Portals

Two armors of the wardrobe bend space ([`INVENTORY.md`](INVENTORY.md)). The **Shadowveil Garb** (*Veilwalk*)
plants portals that link two places, or lead into a dark *void* when left lone. The **Abyssal Vanguard Plate**
(*Abyss Rift*) plants a *rift*: an illusion void on the real land. Both are on **B** (`power` in
`engine/keybinds.ts`, rebindable under Engine Settings → Controls; `KeyB`), free to use, only while that armor is
worn, in third person. A linked portal shows the far side live (WebGPU).

Every number below is in `PORTALS` (`src/lib/constants.ts`): `first` 30 s, `linked` 15 s, `fall` 20 m, `ahead` 1.5 m,
`halfWidth` 0.9 m, `height` 2.3 m, `viewRange` 80 m.

## The veil

| | |
| :--- | :--- |
| First B | plants a portal 1.5 m ahead of the hero, upright, facing the way the hero faces, standing on the surface there; starts a **30 s** timer |
| Second B | plants the second at the same spot rule, **links** the pair and sets the timer to **15 s** for both; then both fade |
| One pair at a time | planting again once the pair has faded starts over; while a pair stands (a rift too), B does nothing outside your own void (inside it, B links the veil or ends the rift: below) |
| Walking in | through a **linked** portal (within 0.9 m of its centre sideways, from 0.5 m under its base to 2.3 m over it) comes out of the other, 0.6 m past it, the facing and the run turned with the pair |
| A lone portal | walked into from its front, it leads into the **void** |
| Fade | a portal fades in over 0.4 s and out over its last second; the first of a linked pair stays whole until its last second |
| The timer | a light beside the HUD armor slot, blinking at 1 Hz, quickening over the last 5 s (2 Hz at 5 s left, 6 Hz at 1 s) |

A fallen hero leaves any void at once and its pair fades.

## The void

Walking into an unlinked veil portal drops the hero into the void: a dark floor of faint glowing dots and thin
teal lines (1 m minor, 8 m major) under teal haze, nothing else. The hero walks in real x/z on a flat floor at the
height it entered at (less `PLAYER.groundBias`), ignoring the land, trees, rocks and water, and cannot climb.
The first portal stands in the void at its real x/z. Ways out:

- walk back out through the first portal from behind: back to its real place (0.6 m past it);
- **B** inside the void: the second portal opens at the real point below the hero, on the surface, links the pair
  (the 15 s timer) and the hero steps out through it, no fall;
- the pair's timer ends: the real world returns and the hero falls from **20 m** above the surface at its real x/z
  (gliding works, normal fall damage applies).

**The surface rule.** An exit always stands on `surfaceY` (`combat/portals.ts`): the higher of the land and the
water surface at x/z. Inside a mountain that is the summit, over water the water, and below a sky island the land.
Planted portals use it too, so the hero is never dropped into terrain.

**Foes lose track of anyone in a void**: every tick the hero is in one, each roused foe forgets it (awareness 0,
idle) and sneaking sense is cleared.

## The rift

The rift is the same ragged ring in navy and teal, never linked, and an illusion: the hero stays on the **real
terrain** with normal movement (slopes, sliding, fall damage), while the world is hidden.

- **B** plants it (30 s, the same blinking light); walking into it enters.
- **Drawn:** the terrain as a dark grid of teal lines that follows the land's shape, under teal haze; the hero
  and the portals. Trees, grass, rocks, structures, water, foes, travellers and fauna are not drawn.
- **Collision:** trees, rocks and structures do not block, water is solid ground at its surface, nothing invisible is in the
  way (`voidSurface`, `hero/locomotion.ts`).
- **Ways out:** walk back out through the rift; **B** again (the world fades back where the hero stands); the
  30 s timer ends (no fall: the hero is on the ground).
- A veil portal cannot be planted while a rift stands, nor the reverse.

## Multiplayer

Portals and voids are shared (`PORTAL_MSG` plant 20, link 21, fade 22 over the existing relay, `combat/portals.ts`).

- **Portals are shared.** A plant carries the pair id (peer hash << 8 | counter), kind, position, yaw and expiry;
  a link carries the second portal and expiry; a fade the id. Other players see them and can walk through, linked
  or lone, under the same rules; only the owner plants, and the timers are the owner's. One pair per owner: a new
  plant from the same owner replaces its old pair, and a late plant that arrives after its fade stays dead (the
  last 64 faded ids are remembered). Remote links apply only to veils; malformed (non-finite or short) messages
  are dropped.
- **Expiries go out as time left**, not a clock reading (`world.ts` subtracts its clock; the other player's clock
  differs). The receiver clamps to at most `first` (plant) or `linked` (link) from its own now.
- **Voids are shared.** A snapshot carries `S.world` (41): 0 on the land, 2 + the pair id inside a pair's void
  (`worldCode`, `net/remoteHeroes.ts`). Everyone who walks into the same lone portal is in the same void and sees
  the others at their real x/z; a remote hero is drawn and can be fought only when its world code matches the
  viewer's, so players outside never see those inside, nor the reverse. When the owner's timer ends everyone
  still inside falls out (veil) or is back (rift). When the owner links the pair from inside (B in the void), the
  owner steps out but guests stay in the void: it lasts as long as the pair, now on the 15 s timer, and they can
  still walk back out through the first portal.
- **Planting inside another player's void is refused.**
- Foes are each player's own and lose track of a hero in a void as above. Powers other than the portals do not
  touch other players' hearts; in a fight between players the portal works as an escape.

## The live view

A **linked** veil portal shows the far side live. **WebGPU only** (`gpu/portalView.ts`, `gpu/portals.ts`,
`gpu/rasterRenderer.ts` `pickPortal`).

- **Which:** at most **one portal a frame**: the nearest linked one within `PORTALS.viewRange` (80 m) whose front
  faces the camera and whose rim is on screen (its partner is found by the pair's seed). None picked: the view
  does not run, and it never runs while the viewer is in a void.
- **How:** the camera is carried through the pair (`portalCamera`: far · inverse(near) · camera, the same map a
  teleport makes) and the far side is drawn into a **half-size offscreen** target (a quarter of the pixels)
  before the main pass, scissored to the portal's screen rectangle, with an **oblique near plane** on the far
  portal's plane so nothing between that camera and the far portal shows. The main pass samples it inside the
  ring with a **3-tap blur**. The view exists only with TAA on (`rasterRenderer.ts` creates `PortalView` inside
  `if (v.taa)`); with TAA off a linked portal shows only the swirl. No TAA on the view itself; the clipmap, forest and caches stay centred on the main camera.
- **Drawn:** terrain, water, forest, sky, structures and other players' heroes. **Left out:** grass, ground
  cover, rocks, motes, puffs, fauna, ruins, horses, combat and the local hero (it stands on the near side).
- **Cost** (M1, WebGPU, `bench/play.ts` real-loop A/B, both orders): about **+0.5 ms median** with one portal
  filling a third of the screen (budget +1.5 ms); within **±0.2 ms** (noise) with no portal in view.

**WebGL2** has no live view. A linked portal shows the swirl brighter instead, and up to **4** portals within
80 m are drawn analytically (`packGlPortals`). WebGL2 has no combat in this build, so the armors' powers
(including B) are WebGPU-only anyway.

### Known limits

- **Rocks and travellers near a distant far portal are missing** from the view and pop in on stepping through:
  rocks are culled to the main camera, travellers are drawn only within about 200–240 m.
- The far side is drawn at the **near camera's terrain detail**, and **trees appear only within about 1.1 km** of
  the camera (the forest's range).
- The portal's **ground glow is a flat quad**, so it clips into or floats over slopes.
- **Void colours skip exposure**: the void and its haze are fixed display colours, with no time of day.

## Where the spec and the code differ

The docs follow the code. The spec said otherwise in these places:

- **Radiant Saint:** the spec has a quarter heart back every few seconds; as built the regeneration is the fight
  rule sped up: it starts after 3.6 s out of a fight (9 s × 0.4) and runs at 1.2 quarters a second (0.6 × 2).
- **Stormcaller:** the spec has charged attacks "hit harder"; as built only the charged **spin** hits harder (× 1.5,
  on foes), and every charge fills twice as fast.
- **Armor drops:** raiders and cleared camps leave no armor at all (the spoils are shields and bows).
- **Aether Core:** the spec raises max stamina; as built the maximum is unchanged and stamina is spent at 1/1.5 the
  rate (`PERKS.aether.spend`), climbing at × 0.6 on top, so a full bar lasts half as long again.
- **A rift and a veil exclude each other:** while either pair stands, planting the other kind does nothing.
- **World code:** a snapshot's `S.world` is 2 + the pair id in a void (the spec said a separate void id).

## Dev only

Development builds only (`NODE_ENV=development`): `?void=1` draws the veil's look and `?void=2` the rift's with no
portal, for screenshots (the floor follows the hero); `?portal=1` a veil, `2` a rift, `3` a linked veil pair
(each drawn 7 m ahead of the camera), `4` a linked pair standing still, the first 7 m ahead of where the camera
first was, the second 300 m to its right turned 1 rad (the live view's test; drawn only, never in the combat
world, so walking in does nothing).

## Tests

`tests/portals.test.ts` (24 tests): planting and the timers, linking, walking through, the void's entry and exits,
the exit height over land, water and mountains, owner-only planting, the shared messages (plant, link, fade, late
and malformed ones), a void shared by two players.
