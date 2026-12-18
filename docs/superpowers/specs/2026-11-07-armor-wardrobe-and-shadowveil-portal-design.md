# Armor wardrobe, hero restyle, and the Shadowveil portal

Date: 2026-11-07 · Status: draft for approval

## Why

The hero has three armor costumes (Emberhide, Frostscale, Duskplate), each with one always-on power.
The user wants a wider wardrobe modelled on their reference sheet, a better-looking default hero in the
same style, and one standout power: a Shadowveil portal that links two places and shows the far side live.
Success is a wardrobe that looks like impressive head-to-toe costumes, powers that are easy to feel in
play, and a portal that reads as magic without costing frame rate.

## Goals

1. Eight new costumes: Aether Core, Stormcaller, Terra Titan, Tide Strider, Skysoarer, Shadowveil,
   Radiant Saint, Abyssal Vanguard. With the three existing ones, 11 in all (keeping the three is my call).
2. Easy powers only (the user's list: stamina, glide, swim, stealth, healing, charged attacks), plus the portal.
3. A restyled default hero, in the sheet's style.
4. The Shadowveil portal and void (§3–4), and the Abyssal Vanguard rift (§4b).
5. A live view through linked portals that stays within the perf budget (§6).

## Non-goals (deferred by the user: "we'll decide on the abilities later")

- Hazards that hurt the hero: lightning, corruption, darkness, fire, cold.
- Armors with damage reduction.
- Flame Warden and Frostborne costumes.
- A power for Terra Titan: cosmetic for now.

## Anti-goals

- No feathers anywhere, on any costume or the hero.
- No copying of an existing game's hero: no pointed ears, no copied hairstyle.
- No frame-rate regression when no portal is on screen (0 cost, not "small cost").
- The portal must never drop the hero inside terrain.

## Constraints (from the codebase)

- The hero and armor are a ray-marched SDF: WGSL in `src/lib/gpu/hero.wgsl.ts`, mirrored in GLSL in
  `src/components/terrain/demoShader.ts`. Both must change together. The armor model id goes in `dress.w`.
- Armor data is `ARMORS` in `src/lib/combat/weapons.ts`. Powers are applied in `src/lib/combat/world.ts`
  (`power()`, `empower()` …) and the hero's movement in `src/lib/hero/locomotion.ts`. Tunables go in
  `COMBAT` in `src/lib/constants.ts`. `armorSlots` is 6 today and must become at least 11.
- Combat (and so foes) runs only on WebGPU (`engineCore.ts:1474`). The WebGL2 path draws the hero only.
- Raster renderer (`src/lib/gpu/rasterRenderer.ts`): one render pass per frame, TAA after. Terrain is a
  clipmap centred on the camera: 12 levels, 512 texels, level 0 at 0.5 m, so level 0 reaches about
  ±120 m, level 1 ±250 m, level 2 ±500 m, level 3 ±1 km. Grass, motes and the forest shadow map are
  also camera-centred.
- M1 GPU hazards (project memory): a read of a texture written earlier in the same pass stalls; rAF caps
  at 60 Hz, so perf is measured uncapped; the `bench/play.ts` real-loop A/B is the arbiter; ±0.2 ms is noise.

## 1. The costumes

Each costume covers the hero top to bottom (helm or circlet, body, pauldrons, belt, bracers, boots),
built from the existing armor material ids (20 main, 21 trim, 23 glow, 24 plate, 25 under-layer,
26 pauldrons). Models 4–11 extend `dress.w`.

| # | Costume | Look (from the sheet) | Power |
|---|---|---|---|
| 4 | Aether Core | white and gold plate, a glowing chest core | +50 % max stamina, climbing costs less |
| 5 | Stormcaller | slate and electric blue, angular, crackling trim | charged attacks charge faster and hit harder |
| 6 | Terra Titan | heavy stone-brown plate, moss trim | cosmetic for now |
| 7 | Tide Strider | sea-green scale, wave trim | swim faster, swimming costs less stamina |
| 8 | Skysoarer | pale sky cloth mantle, plain circlet (no feathers) | gliding drains less, tighter glide steering |
| 9 | Shadowveil | violet-black hooded leather, pink-violet glow | the portal (§3) |
| 10 | Radiant Saint | ivory and gold robe-plate, halo-like circlet | regenerate ¼ heart every few seconds out of combat |
| 11 | Abyssal Vanguard | deep navy plate, teal glow seams | the abyss rift (§4b) |

Powers don't apply in PvP, as with the existing three. Exact numbers are tuning, left to the builder,
with Radiant Saint's interval and "out of combat" defined by the existing foe-awareness state.

## 2. The default hero restyle

Toward the sheet: a sharper face (defined jaw and brow), fuller swept-back hair, a layered tunic with a
belt and a shoulder strap, leather bracers and boots. Ears stay rounded and human; the hairstyle is our
own. Both shaders change together, and the existing characters (`CHARACTERS` in `src/lib/hero/`) keep
their colour choices.

## 3. The Shadowveil portal (behaviour, as the user specified)

- **Key:** B plants a portal (free today; rebindable in `keybinds.ts`). Only works while Shadowveil is worn.
- **First portal:** planted upright in front of the hero, about doorway size. Starts a 30 s timer, shown as
  a blinking light beside the HUD armor slot; it blinks faster near the end. At 0 the portal fades.
- **Second portal:** links the pair and resets the timer to 15 s for both; then both fade.
- **One pair at a time.** Planting again after the pair has faded starts over.
- **Walking in** a linked portal exits the other one, keeping the hero's facing relative to the portal.
- **Shared in multiplayer (user):** other players see the portals and can walk through them, linked or
  unlinked, under the same rules as the owner. Only the owner plants them, and the timers are the
  owner's. Foes ignore portals. Portals are synced over the existing multiplayer server
  (`src/lib/net/`): plant, link and fade events carry each portal's position, yaw and expiry time.
  Each client renders its own live view from its own camera. In PvP the portal works the same; it is
  allowed as an escape (my call, following the user's "this should work").
- **Look:** a ragged, uneven, asymmetric ring; violet, blue and pink flame rim streaming outward, sparks,
  glow pooling on the ground. Unlinked: a dark swirling void inside. Linked: the live far side (§5).

## 4. The void world

- Walking into an **unlinked** portal enters the void: a dark floor of faint glowing dots and thin lines,
  teal haze at the horizon, nothing else. The hero walks in real-world x/z, ignoring terrain.
- The first portal also stands in the void, at its real x/z. Ways out:
  - walk back out of the first portal (you return to its real position);
  - plant the second portal from inside the void: it opens at the real ground point below the hero and
    the hero steps out through it (my proposal);
  - the 30 s timer ends: the real world appears and the hero falls from 20 m above the ground at their
    real x/z. Gliding works and normal fall damage applies.
- **Exit point is always on the surface:** the terrain height at x/z (a mountain's top when the x/z is
  inside a mountain), the water surface over water, the land below rather than a sky island.
- **One shared void per portal (user):** every player who walks into the same unlinked portal is in the
  same void. They see each other there at their real x/z, so each can see which way the others are heading.
  Players outside the void don't see the ones inside, and the reverse is true too.
  - Each hero's network state carries the id of the void it's in (none when outside).
  - A remote hero is drawn and can be hit only when its void id matches the viewer's. Normal PvP rules
    apply between players in the same void (my call).
  - Foes lose track of anyone in a void.
  - Everyone still inside falls out when the owner's 30 s timer ends.
- **Rendering:** the void replaces the terrain draw with a flat procedural grid and haze sky; the hero is
  drawn as usual. Everything else in the scene is skipped.

## 4b. The Abyssal Vanguard rift: the illusion void

The user's idea, given to Abyssal Vanguard. Shadowveil keeps the real void above. The rift is an illusion:
the hero never leaves the real terrain, it only looks and acts as if they had.

- **Key:** the same power key B, while Abyssal Vanguard is worn (my call). It plants one rift: the same
  ragged-ring portal in Abyssal colours (deep navy and teal) with the swirling dark inside. It never links.
- **Inside:** walking in hides the real world. The hero walks on the **real terrain** with normal movement:
  climbing, sliding, slopes and fall damage all as usual.
- **Drawing:** the terrain is drawn as a dark grid of glowing teal lines that follows the land's real shape,
  so a slope reads as a slope and not an invisible wall. Teal haze replaces the sky. Trees, grass, rocks,
  structures, water, foes and NPCs aren't drawn.
- **Collision:** trees, rocks and structures don't block the hero while inside, and water is treated as
  solid ground at its surface. Nothing invisible gets in the way.
- **Unseen:** the hero vanishes for players outside and for NPCs and foes, who lose track of them.
  Players who walk into the same rift share it and see each other, using the same "which void" id as §4.
- **Ways out** (my proposals):
  - walk back out through the rift;
  - press B again, and the world fades back in where the hero stands;
  - after 30 s (the same blinking HUD light) the world fades back in by itself.

  Since the hero is always on the ground, the exit needs no height search and no fall.
- **Cost:** it reuses the void's grid shader, applied to the terrain rings instead of a flat plane, and the
  scene draws less than usual. No live view is needed.

## 5. The live view through linked portals

### Approaches considered

| Approach | Cost | Look |
|---|---|---|
| **A. Live, reduced (picked by the user)** | a second, cheap render of the far side every frame the portal is on screen | moves and parallaxes like a real window |
| B. Refreshed snapshot | one render every ~0.5 s, or on link | cheaper but lags; looks like a photo when you move |
| C. Full second view | the whole frame twice | best match, roughly doubles GPU time; rejected |

The user chose live. A keeps its cost bounded by these rules:

### How it works (WebGPU)

1. **Portal camera.** The standard portal transform: `portalCam = farPortal · inverse(nearPortal) · camera`.
   An oblique near plane on the far portal's plane clips everything behind the far portal.
2. **Only when it can be seen.** Skip the extra render entirely unless a linked portal is within 80 m,
   faces the camera, and its rim's bounding box intersects the view frustum. Zero cost otherwise.
3. **Only the pixels it covers.** Render with the main camera's projection, scissored to the portal's
   projected screen rectangle, into an offscreen colour + depth target at **half the main render
   resolution in each axis** (a quarter of the pixels). The portal shader samples it by screen position,
   so no reprojection is needed. A portal filling a third of the screen costs about a twelfth of a frame.
4. **A reduced draw list.** Terrain rings, water, forest, rocks, structures, hero, sky. Skipped: grass,
   motes, puffs, fauna, combat sprites, ground cover, and TAA (the portal edge hides the aliasing; a small
   blur in the portal shader is enough).
5. **Reuse every cache, never re-centre.** The clipmap, forest and rocks stay centred on the main camera.
   Portals are at most about 1 km apart (30 s of travel), which the clipmap's coarser levels cover;
   the far side is simply drawn at that coarser detail, which a quarter-res view can't distinguish.
   Shadows reuse the main forest shadow map; outside its range the far side is unshadowed.
6. **Its own pass, before the main pass.** The portal view is a separate render pass encoded before the
   main one, so the main pass samples a finished texture (no same-pass read stall).
7. **Uniforms.** A second copy of the frame uniform buffer with the portal camera, written once per frame
   in `setFrame`; the shared pipelines bind it instead of the main one. No new pipelines except the portal
   surface itself and the void grid.

### WebGL2 path

My call: no live view on WebGL2. Linked portals there show the swirling void with a brighter tint. The
WebGL2 path already lacks foes and combat, and a second ray-march would halve its frame rate.

### Perf budget

- No portal on screen: within ±0.2 ms of today (noise).
- One linked portal filling a third of the screen: at most +1.5 ms GPU on the M1, measured with
  `bench/play.ts` real-loop A/B on production builds, uncapped, both run orders.
- If over budget, the first knob is the target scale (half → third), then dropping forest from the list.

## Settled after the builder check

- **The reference sheet** is the image the user shared in chat (10 armors on one sheet). It isn't in the repo.
  The table in §1 describes what each costume takes from it; ask the user for the image before costume work.
- **How costumes are obtained:** all 11 are carried from the start, as the user asked for the first three
  ("Let the hero have all the armors with him already"). The raider armor drop (`world.ts` ~1294) and its
  test go, and `armorSlots` becomes 11.
- **The cloud world is out of scope (user):** it's inactive and won't be used soon. Nothing in this feature
  uses or handles it. The void is a flag inside the renderer, not a world on the swap path. "The land
  rather than a sky island" means the land's terrain or water height at the x/z.
- **Travellers** (the uncommitted NPCs in `src/lib/hero/travellers.ts`) share the hero rig, so the restyle
  changes them too. This is intended. They don't get the new costumes in this pass, and the plan doesn't
  edit traveller files.

## What's left to the builder

- Power numbers, the Radiant Saint interval, and the portal timers' blink curve.
- The exact SDF shapes per costume, checked against the sheet with the headless screenshot scripts.
- Where portal state lives (a small module beside `world.ts` is expected), and its tests:
  timers, linking, the void exit height, the surface rule over water and mountains, owner-only use.
- The portal rim shader (ragged noise ring, flame streaks, sparks, ground glow).
