# Armor Wardrobe, Shadowveil Portal and Abyssal Rift Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Eight new armor costumes with easy powers, a restyled hero, the Shadowveil linked portals (with a
live view and a real void) and the Abyssal Vanguard illusion rift, shared in multiplayer.

**Architecture:**
- Armor data stays in `ARMORS` (`src/lib/combat/weapons.ts`). Movement powers reach locomotion through a
  new `HeroInput.perks` that the combat world fills from `power()`.
- Portals and voids are one pure module, `src/lib/combat/portals.ts`, owned by the combat world and synced
  as combat messages.
- Being in a void reuses the snapshot's existing "world" slot, so remote players are hidden and unfightable
  for free.
- Drawing goes through a frame-level void mode in the terrain-ring shader, a new portal pipeline, and a
  scissored quarter-res portal-view pass encoded before the main pass.

**Tech Stack:** TypeScript, WebGPU/WGSL (`src/lib/gpu/`), WebGL2/GLSL (`src/components/terrain/demoShader.ts`),
bun test.

**Spec:** `docs/superpowers/specs/2026-11-07-armor-wardrobe-and-shadowveil-portal-design.md`

## Global Constraints

- No feathers anywhere. No pointed ears or copied hairstyle on the hero.
- Hazards, damage reduction, Flame Warden, Frostborne and a Terra Titan power are out of scope. Terra Titan is cosmetic.
- The cloud world is out of scope. Don't add code for it or handle it.
- Powers don't apply in PvP: damage powers act on foes only (through `empower()`, as today). Movement, regen, the portal and the rift act on the hero and work the same with players around.
- WGSL (`hero.wgsl.ts`) and GLSL (`demoShader.ts`) hero code change together, every time.
- Timers:
  - First portal (or rift): 30 s.
  - Linked pair: 15 s from the moment of linking.
  - Shadowveil void fall-out: from 20 m above the surface.
- Surface rule: `max(elevation(x, z, seed, 0), waterLevel(x, z, seed))` (from `src/lib/terrainMath.ts`).
  Never inside terrain, never on a sky island.
- Perf:
  - No portal on screen: within ±0.2 ms of today.
  - One linked portal filling a third of the screen: at most +1.5 ms GPU on the M1.
  - Measured with `bench/play.ts` real-loop A/B, uncapped, in both run orders.
- **Do not commit.** The same files carry the user's uncommitted work in progress. A task ends with its tests
  green and `npx tsc --noEmit` clean. Never `git stash`.
- The shell is zsh (no word splitting of `$var`).
- Run tests with `bun test <file>`. The whole suite has one known flaky horse-grazing test, which passes on a re-run.

## Review Focus

1. **The hero dies or disconnects inside a void.** The void must end, and their snapshot world code must go
   back to the land, or they stay invisible to everyone. *Test in Task 6:* `leave()` clears the void.
   *Test in Task 7:* death sets world code 0.
2. **The pair fades while a player stands in the Shadowveil void.** They must fall out from 20 m at their
   x/z, not stay stuck in a void with no portals. *Test in Task 6.*
3. **Swapping armor or unequipping Shadowveil while portals are live.** The portals keep their timers and
   still work, but B does nothing until the armor is worn again. *Test in Task 7.*
4. **Crossing a portal from behind.** Walking through the back of a ring must not teleport you (one-sided
   crossing). *Test in Task 6.*
5. **A remote player's portal messages arrive out of order or after expiry** (link before plant, plant after
   fade). They are ignored without a crash. *Test in Task 7.*

---

### Task 1: Eight new armors in the data, all carried from the start

**Files:**
- Modify: `src/lib/combat/weapons.ts:67-106` (`ARMOR_MODEL`, `ARMOR`, `ARMORS`)
- Modify: `src/lib/constants.ts` (`COMBAT.armorSlots` 6 → 11)
- Modify: `src/lib/combat/world.ts` ~1294 (delete the raider armor drop) and `foes.ts:48-50` (the per-kind armor loot)
- Test: `tests/inventory.test.ts`

**Interfaces:**
- Produces:
  - `ARMOR_MODEL = { none: 0, emberhide: 1, frostscale: 2, duskplate: 3, aether: 4, storm: 5, terra: 6, tide: 7, sky: 8, shadowveil: 9, radiant: 10, abyssal: 11 }`
  - `ARMOR` indices 3–10, in the same order.
  - `ARMORS[i].power` names: 'Boundless', 'Stormcharge', '' (Terra), 'Tideborn', 'Windrider', 'Veilwalk', 'Dawnmend', 'Abyss Rift'.

- [ ] **Step 1: Write the failing tests** in `tests/inventory.test.ts`:
  - `the hero starts carrying all eleven armors, none worn`: `w.armors.length === 11`, `w.armorOn === -1`,
    `ARMORS.map(a => a.name)` includes 'Shadowveil' and 'Abyssal Vanguard' names.
  - `foes no longer drop armor`: run the existing drop helper over 10 000 kills; no pickup has `kind === 'armor'`.
  - `every armor has a distinct model 1..11`: the `new Set(ARMORS.map(a => a.model))` has size 11.
- [ ] **Step 2: Run** `bun test tests/inventory.test.ts`. Expected: the three new tests FAIL.
- [ ] **Step 3: Add the eight entries.**
  - Names: Aether Core Plate, Stormcaller Mail, Terra Titan Plate, Tide Strider Scale, Skysoarer Mantle,
    Shadowveil Garb, Radiant Saint Vestment, Abyssal Vanguard Plate.
  - `durability: Infinity`. Each `info` string states the power in one sentence, from the spec's §1 table.
  - Set `armorSlots: 11`.
  - Delete the armor drop and its loot-table entries. Delete the old drop test that asserted 1-in-64 armor drops.
- [ ] **Step 4: Run** `bun test tests/inventory.test.ts tests/combat.test.ts` and `npx tsc --noEmit`. Expected: PASS, 0 errors.

### Task 2: Movement perks (Aether Core, Skysoarer, Tide Strider)

**Files:**
- Modify: `src/lib/hero/locomotion.ts` (`HeroInput`, the spends at lines ~793, 849, 1254, 1305, glide steering ~1261, swim speed ~1302)
- Modify: `src/lib/combat/world.ts:719` (fill `hi.perks` from `power()`)
- Modify: `src/lib/constants.ts` (new `PERKS` block)
- Test: `tests/hero.test.ts`

**Interfaces:**
- Produces:
  - `export type MovePerks = { spend: number; climb: number; glideDrain: number; glideTurn: number; swimSpeed: number; swimCost: number }`
    in `locomotion.ts`. All values are multipliers; `NO_PERKS` has every field at 1.
  - `HeroInput.perks?: MovePerks`.
  - `PERKS` in constants:
    - aether: `spend 1/1.5`, `climb 0.6`
    - sky: `glideDrain 0.5`, `glideTurn 1.6`
    - tide: `swimSpeed 1.5`, `swimCost 0.5`

- [ ] **Step 1: Write failing tests** in `tests/hero.test.ts`. Each runs the same scripted 5 s with and
  without the perk, from the same start state:
  - `aether perk: a climb spends at most 0.6 / 1.5 of the stamina it does bare` (ratio ≤ 0.41).
  - `sky perk: a glide spends half the stamina` (ratio within 0.5 ± 0.02) and turns 90° in less time.
  - `tide perk: a swim covers 1.5× the distance` (± 5 %) and a swim dash spends half.
- [ ] **Step 2: Run** `bun test tests/hero.test.ts`. Expected: FAIL (`perks` is unknown).
- [ ] **Step 3: Implement.**
  - Multiply `spend` by `perks.spend` once, at line ~1332.
  - Climb spends also take `perks.climb`; glide spends take `glideDrain`; `HERO.glideTurn` takes `glideTurn`;
    swim speed and the swim-dash spend take `swimSpeed` and `swimCost`.
  - In `world.ts`, build `hi.perks` from `power()`. Movement perks act on the hero alone, so they always apply.
- [ ] **Step 4: Run** `bun test tests/hero.test.ts tests/combat.test.ts` and `npx tsc --noEmit`. Expected: PASS.

### Task 3: Combat perks (Stormcaller, Radiant Saint)

**Files:**
- Modify: `src/lib/combat/world.ts:512` (charge rate) and the spin's damage, `world.ts:714-716` (regen)
- Modify: `src/lib/constants.ts` (`PERKS.storm`, `PERKS.radiant`)
- Test: `tests/combat.test.ts`

**Interfaces:**
- Produces:
  - `PERKS.storm = { charge: 2, spin: 1.5 }`: half the charge time, and ×1.5 charged-spin damage.
  - `PERKS.radiant = { delay: 0.4, rate: 2 }`: ×0.4 `COMBAT.regenDelay` and ×2 `COMBAT.regenRate`,
    so a quarter heart about every few seconds out of combat.

- [ ] **Step 1: Write failing tests:**
  - `stormcaller: a full charge in half the time`: with the attack held, `charge` reaches 1 at
    `COMBAT.chargeAfter + COMBAT.chargeFull / 2` (± one frame).
  - `stormcaller: a charged spin deals 1.5×`: compare the damage to the same foe.
  - `radiant: hearts return sooner and faster out of combat`: after taking one heart of damage and waiting
    out of combat, health is full in ≤ 0.5× the bare time.
  - `stormcaller: a charged spin on a rival player deals the bare damage` (powers act on foes only, as `empower()` does).
- [ ] **Step 2: Run** `bun test tests/combat.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** with `this.power()` checks. Put the spin bonus inside `empower()`, which is called only for foes; that is how today's powers stay out of PvP.
- [ ] **Step 4: Run** `bun test tests/combat.test.ts tests/pvp.test.ts` and `npx tsc --noEmit`. Expected: PASS.

### Task 4: The eight costumes in both shaders

**Needs:** the user's reference sheet image. Ask for it before starting.

**Files:**
- Modify: `src/lib/gpu/hero.wgsl.ts`: `heroHelm` (327), `heroArm` (359), `heroLeg` (392), `heroMap` (426-), `armorAlbedo` (658-)
- Modify: `src/components/terrain/demoShader.ts`: the matching GLSL (634-, 664-, 692-, 734-) and the albedo
- Test: visual check with the scratchpad scripts `armorshots.ts` (contact sheet) and `armorperf.ts` (cost),
  both in headless Chrome over CDP against the dev server "hyrule" on port 3100

**Interfaces:**
- Consumes: `ARMOR_MODEL` 4–11 from Task 1, carried in `dress.w` / `u_hero_armor`.
- Uses the existing material ids: 20 main, 21 trim, 23 glow, 24 plate, 25 under-layer, 26 pauldrons.

- [ ] **Step 1: Add each costume's shapes and colours, per the spec's §1 table and the sheet.** Each is
  head to toe: headgear or circlet, body, pauldrons, belt, bracers, boots.
  - Skysoarer's mantle is a cloth SDF, with a plain circlet.
  - Shadowveil has a hood. Abyssal has teal glow seams (id 23).
- [ ] **Step 2: Run** `armorshots.ts` for models 0–11 on both renderers. Expected: 12 distinct costumes, and the
  WebGPU and WebGL2 sheets match. Send the user the contact sheet.
- [ ] **Step 3: Run** `armorperf.ts`. Expected: the hero pass costs no more than the costliest of today's three armors, +10 %.
- [ ] **Step 4: Run** `npx tsc --noEmit` and `bun test tests/hero.test.ts`. Expected: PASS.

### Task 5: The hero restyle

**Files:** the same two shader files as Task 4: the bare-body head, hair and clothes (no armor).

- [ ] **Step 1: Restyle the hero.**
  - A sharper jaw and brow.
  - Fuller swept-back hair, an original shape. Ears stay rounded.
  - A layered tunic with a belt and a shoulder strap, leather bracers, boots.
  - Keep every `CHARACTERS` colour slot working.
- [ ] **Step 2: Run** `armorshots.ts` for model 0 and every character, on both renderers. Expected: the new look
  on all of them, matching across renderers. Send the user the sheet.
- [ ] **Step 3: Run** `armorperf.ts` (within +10 % of today's bare hero) and `npx tsc --noEmit`.

### Task 6: The portal and void logic (pure)

**Files:**
- Create: `src/lib/combat/portals.ts`
- Modify: `src/lib/constants.ts` (new `PORTALS` block)
- Test: `tests/portals.test.ts`

**Interfaces:**
- Produces:

```ts
export type PortalKind = 'veil' | 'rift';
export type Portal = { x: number; y: number; z: number; yaw: number };
export type Pair = {
  id: number;            // unique on the network: (owner peer hash << 8) | counter
  kind: PortalKind;
  owner: string;         // peer id ('' = this player)
  a: Portal; b: Portal | null;  // b: linked (veil only)
  expires: number;       // world clock seconds
};
export type VoidState = { pair: number; kind: PortalKind; floorY: number; until: number } | null;

export class Portals {
  pairs: Pair[];                       // ≤ 1 own + any number of remote pairs
  void: VoidState;                     // where this hero is
  plant(kind: PortalKind, hero: { x: number; y: number; z: number; yaw: number }, now: number, seed: number): Pair | null;
  step(prev: { x: number; z: number }, hero: { x: number; y: number; z: number; yaw: number }, now: number, seed: number): PortalEvent | null;
  leave(): void;                       // death, disconnect, respawn
  apply(msg: readonly number[]): void; // a remote PORTAL_MSG
}
export type PortalEvent =
  | { t: 'teleport'; x: number; y: number; z: number; yaw: number }   // through a linked veil
  | { t: 'enter'; kind: PortalKind }                                  // into a void
  | { t: 'exit'; x: number; y: number; z: number; yaw: number; fall: boolean };
export const PORTAL_MSG = { plant: 20, link: 21, fade: 22 } as const;   // clear of pvp MSG 1-3 and COLOSSUS_MSG
export function surfaceY(x: number, z: number, seed: number): number;
```

- `PORTALS` in constants: `{ first: 30, linked: 15, fall: 20, ahead: 1.5, halfWidth: 0.9, height: 2.3, viewRange: 80 }`.

- [ ] **Step 1: Write failing tests** in `tests/portals.test.ts`:
  1. `a first veil lasts 30 s, then fades`.
  2. `the second veil links the pair and both fade 15 s later`.
  3. `one pair at a time: planting after the fade starts a new pair`.
  4. `walking through a linked veil teleports out of the other, facing kept relative to the portal`
     (enter at yaw a+0.3 → exit yaw b+0.3).
  5. `crossing from behind does nothing` (Review Focus 4).
  6. `walking into an unlinked veil enters its void with floorY = the hero's y`.
  7. `planting the second veil from inside the void opens it at surfaceY below the hero, links it, and exits through it`.
  8. `walking back out of the first veil from inside the void returns to its real position`.
  9. `when the pair fades with the hero in the veil void, exit at surfaceY + 20 with fall = true` (Review Focus 2).
  10. `surfaceY is the summit inside a mountain and the water surface over water`. Pick a seed and x/z where
      `elevation > hero y` and one where `waterLevel > elevation`.
  11. `a rift never links: a second press while inside exits where the hero stands, fall = false`.
  12. `a rift exits by itself at 30 s, fall = false`.
  13. `leave() clears the void and this player's pair` (Review Focus 1).
  14. `apply() ignores a link for an unknown pair and a plant whose expiry has passed` (Review Focus 5).
- [ ] **Step 2: Run** `bun test tests/portals.test.ts`. Expected: FAIL (the module is missing).
- [ ] **Step 3: Implement `portals.ts`.**
  - A crossing is the hero's segment `prev → now` passing the portal plane from its front side, within
    `halfWidth` sideways and `height` up.
  - A plant goes `ahead` metres in front of the hero, at `surfaceY` when outside a void.
  - Outgoing messages go into an `outbox: number[][]` the world drains.
- [ ] **Step 4: Run** `bun test tests/portals.test.ts`. Expected: PASS.

### Task 7: Wire portals into the game: key, world, foes, HUD, network, void movement

**Files:**
- Modify: `src/lib/engine/keybinds.ts` (new `{ id: 'power', group: 'Combat (third person)', label: 'Armor power', keys: ['KeyB'] }`)
- Modify: `src/lib/combat/world.ts`:
  - `CombatInput.power: boolean`;
  - own a `Portals`;
  - call `plant` on the press when `power()` is shadowveil or abyssal;
  - `step` after `updateHero`, and apply the events to the hero state;
  - set `heroStalk = 0` and drop roused foes while `void` is set;
  - receive `PORTAL_MSG` in `receive()`, and put `portals.outbox` in `outbox` (to: null).
- Modify: `src/lib/hero/locomotion.ts`, `HeroInput.voidFloor?: { y: number | null }`:
  - `y` set (Shadowveil): ground is that flat height, with no climbing, trees, water or terrain.
  - `y` null (rift): real terrain ground, but no trees, rocks or structures, and water is solid at its surface.
- Modify: `src/lib/net/remoteHeroes.ts:94,125,168` (the world code: `0` land, `2 + pairId` in a void) and the
  `engineCore.ts:1282` caller, which passes the code from `combat.portals.void`.
- Modify: `src/lib/combat/hud.ts` (`portalLeft: number`, the seconds left on own pair, or −1) and
  `src/app/game/CombatHud.tsx` (a light beside the armor slot that blinks at 1 Hz, rising to 6 Hz over the
  last 5 s).
- Test: `tests/multiplayer.test.ts`, `tests/combat.test.ts`, `tests/keybinds.test.ts`

**Interfaces:**
- Consumes: `Portals`, `PORTAL_MSG`, `surfaceY` (Task 6).
- Produces:
  - `CombatWorld.portals: Portals`.
  - `CombatHudState.portalLeft: number`.
  - `worldCode(voidPair: number | null): number` in `remoteHeroes.ts`.
  - `CombatWorld.drawPortals(): readonly Pair[]`, for the renderers.

- [ ] **Step 1: Write failing tests:**
  - `B plants a veil only while Shadowveil is worn, and a rift only while Abyssal is worn` (combat).
  - `taking Shadowveil off keeps live portals working, but B does nothing` (Review Focus 3).
  - `foes lose a roused hero who enters a void` (combat).
  - `two players in the same void see each other; one outside sees neither` (multiplayer, via the world code).
  - `a player who dies in a void sends world code 0 again` (Review Focus 1).
  - `a remote player can walk through my linked veil` (multiplayer, two worlds exchanging outboxes).
  - `out-of-order portal messages are ignored` (Review Focus 5).
  - `Shadowveil void movement ignores a mountain in the way; rift movement climbs it and walks on water` (hero).
  - `the power key is B and rebindable` (keybinds).
- [ ] **Step 2: Run** `bun test tests/combat.test.ts tests/multiplayer.test.ts tests/hero.test.ts tests/keybinds.test.ts`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement**, per the files list.
- [ ] **Step 4: Run** the same tests, `bun test` (the whole suite), and `npx tsc --noEmit`. Expected: PASS
  (re-run once if only the horse-grazing test fails).

### Task 8: Drawing the voids (both renderers)

**Files:**
- Modify: `src/lib/gpu/frame.ts`: `FrameParams.voidMode: 0 | 1 | 2` (0 none, 1 veil, flat; 2 rift, on the land) and `voidFloor: number`
- Modify: `src/lib/gpu/rasterRenderer.ts`:
  - The terrain-ring vertex shader: in mode 1 the ring is flat at `voidFloor`.
  - The fragment shader: in modes 1 and 2, a dark floor with faint dots and thin teal grid lines (1 m minor,
    8 m major, fading with distance), and teal haze for the sky.
  - In `setFrame`/encode, skip rocks, forest, grass, water, ruins, puffs, realm, structures, model isles,
    fauna, motes, foes and combat parts while `voidMode > 0`. The hero and remote heroes in the same void
    still draw.
- Modify: `src/components/terrain/demoShader.ts` (GLSL): the same grid and haze through `u_void_mode` / `u_void_floor`
- Modify: `src/lib/engine/engineCore.ts`: pass `voidMode` / `voidFloor` from `combat.portals.void`
- Test: headless screenshots in the scratchpad: a new `voidshots.ts`, modelled on `armorshots.ts`, with URL
  switches that force each mode.

- [ ] **Step 1: Implement**, per the files list.
- [ ] **Step 2: Run** `voidshots.ts` on both renderers in modes 0, 1 and 2. Expected:
  - mode 1: a flat grid to the teal horizon;
  - mode 2: the grid follows the hills;
  - nothing else is drawn except the hero.

  Send the user the shots.
- [ ] **Step 3: Run** `bench/play.ts` A/B, mode 0 against HEAD. Expected: within ±0.2 ms.

### Task 9: Drawing the portals (WebGPU), and the swirl on WebGL2

**Files:**
- Create: `src/lib/gpu/portals.ts`: a pipeline that draws one upright quad per portal
  (`PORTALS.halfWidth × height` plus a 40 % margin for the flames), alpha-blended in the effects stage after
  the structures effects.
  - The fragment shader draws a ragged asymmetric ring: noise on the radius, seeded by the pair id.
  - The rim's flames stream outward: violet, blue and pink for veil; navy and teal for rift. Add sparks.
  - Inside the ring: a dark swirl while unlinked, or a sample of the portal-view texture when linked (Task 10).
- Create: the WGSL as `src/lib/gpu/portals.wgsl.ts`, next to it (the house pattern).
- Modify: `src/lib/gpu/rasterRenderer.ts`: own a `PortalDraw`, add `setPortals(p: readonly PortalDraw[])`,
  and encode it in the effects stage. Also add a ground-glow disc under each portal.
- Modify: `src/components/terrain/demoShader.ts`: analytic ray–quad tests for up to 4 portals in the final
  composite, with the same ring and the swirl. Linked portals are tinted brighter; there's no live view on WebGL2.
- Modify: `src/lib/engine/engineCore.ts`: pass `combat.drawPortals()` to both renderers each frame.

**Interfaces:**
- Consumes: `Pair` (Task 6).
- Produces: `export type PortalDraw = { x: number; y: number; z: number; yaw: number; kind: 0 | 1; linked: boolean; fade: number; seed: number; view: number }`.
  `view` is the index into the portal-view slots, or −1.

- [ ] **Step 1: Implement**, per the files list.
- [ ] **Step 2: Run** headless shots (a `portalshots.ts`, with a URL switch that plants a pair in front of
  the camera), on both renderers. Expected: the ragged rim with flames, sparks and ground glow; the swirl
  inside. Send them to the user.
- [ ] **Step 3: Run** `bench/play.ts` A/B with one unlinked portal in view against none. Expected: ≤ +0.3 ms.

### Task 10: The live view through linked portals (WebGPU)

**Files:**
- Create: `src/lib/gpu/portalView.ts`: an offscreen colour + depth target at half the main render size in
  each axis, a second frame-uniform buffer, and `encode(enc, view, bind)` for one reduced pass.
- Modify: `src/lib/gpu/rasterRenderer.ts`:
  - In `setFrame`, pick at most one portal to look through: linked, within `PORTALS.viewRange`, facing the
    camera, and its bounding box in the frustum (the nearest, if there are several).
  - Write its camera to the second frame buffer:
    - `portalCam = far · inverse(near) · camera`;
    - an oblique near plane on the far portal's plane;
    - the main projection, without jitter.
  - Before the main pass, encode one render pass into the view target, scissored to the portal's projected
    screen rectangle (scaled by ½). It draws terrain rings, water, forest, rocks, structures, the hero and the
    sky, binding the second frame buffer. It skips grass, motes, puffs, fauna, combat parts, ground cover and TAA.
  - Caches are not re-centred.
- Modify: `src/lib/gpu/portals.wgsl.ts`: when `view ≥ 0`, sample the view target at the fragment's screen
  position × ½, with a 3-tap blur.

**Interfaces:**
- Consumes: `PortalDraw.view` (Task 9).
- Produces: `PortalView` with `setCamera(fp: FrameParams, near: Portal, far: Portal): boolean` (false: not
  drawn this frame) and `encode(...)`.

- [ ] **Step 1: Write a failing test** in `tests/portals.test.ts`, `portalCamera mirrors the camera through the
  pair`. Export the pure `portalCamera(cam, near, far)` from `portals.ts`.
  - A camera 3 m in front of `near`, facing it, maps to 3 m behind `far`, facing out of it.
  - Yaw offsets are preserved.
- [ ] **Step 2: Run** `bun test tests/portals.test.ts`. Expected: FAIL. Then implement `portalCamera`. Expected: PASS.
- [ ] **Step 3: Implement the pass**, per the files list.
- [ ] **Step 4: Run** `portalshots.ts` with a linked pair 300 m apart. Expected: the far side visible through the
  ring, moving with parallax as the camera moves, with nothing behind the far portal leaking in. Send the
  user the shots.
- [ ] **Step 5: Run** the `bench/play.ts` real-loop A/B (production builds, uncapped, both orders):
  - no portal in view vs HEAD: within ±0.2 ms;
  - one linked portal filling a third of the screen vs none: at most +1.5 ms.

  If over budget: drop the target to ⅓ scale, then drop the forest from the list, then re-measure.

### Task 11: Docs

**Files:**
- Modify: `docs/INVENTORY.md` (11 armors, all carried) and `docs/COMBAT.md` (each power and its numbers)
- Create: `docs/PORTALS.md`: veil, void, rift, timers, the surface rule, multiplayer, the live view and its budget

- [ ] **Step 1: Write the docs** from the shipped constants: `PERKS`, `PORTALS`.
- [ ] **Step 2: Run** `bun bench/quality-gate.ts`. Expected: no new failures beyond the known ones (the user's
  WIP dead exports, and the flaky horse test).
