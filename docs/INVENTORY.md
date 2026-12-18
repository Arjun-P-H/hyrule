# Inventory

The hero's pouch, after *Breath of the Wild*'s pause menu: weapons, bows, shields, armor and food are carried,
and a screen lists each in a grid to equip, put away, drop or eat. The shield and the bow are things
the hero carries now, not fixtures: an Oakwarden Shield, a Stewpot Lid or an Ironridge Warbow can be found, worn out
and broken, and the hero draws each as it carries it. Armor is a costume worn from head to toe: there are eleven, all carried from the start, and each (bar one) gives the hero a power of its own while it is on.

![The inventory screen's tabs, and each shield on the hero](inventory-contact-sheet.jpg)

Press **I** (or the backpack button in the top-right bar) in third person. The mouse is freed, the keys
leave the hero alone, and behind the screen the hero shows what it wears. **I** or **Esc** closes it.

## The screen

| Input | Action |
| :--- | :--- |
| I (rebindable, Engine Settings → Controls) · the backpack button | Open / close the inventory |
| Arrows / WASD, or the mouse | Select an item |
| Q / E (or Tab / Shift+Tab), or a tab | Weapons · Bows · Shields · Armor · Food |
| Enter / Space / F, double click, or the button | Equip (or put away what is in hand) · eat |
| X / Delete, or the Drop button | Drop the item in front of the hero |
| I / Esc / the Close button | Close |

The screen is laid out as a wardrobe: the grid on the left, the live hero in the clear middle (while the screen is open
the camera swings round to face the hero, `wardrobe` in `hero/camera.ts`, `wardDistance` … `wardRate` in `HERO_CAMERA`), and the
selected item's card at the bottom right; below `md` the grid and the card stack. The selected place is ringed in gold.
Each tab is a grid of 20 places (5 × 4) with a ✓ on what is in hand and a wear bar under what wears out
(it blinks red when little is left); the panel on the right names the selected item, tells its stats, how
much durability it has left and what it is for. The Bows tab also shows the arrows in the quiver; the hearts
sit at the top. Food can be eaten only when the hearts are not full (the button goes dim, and says so).

**Portraits.** Each Armor tile shows the costume worn by the hero, with its power's badge at the top left (`PowerBadge`, `ItemIcon.tsx`), a picture in `public/armor/<kind>.png` (kind: the
`ARMOR` index) rendered from the real shader: `bun scripts/armor-portraits.ts` (dev server on :3100) re-renders them all. Run it
after a costume's look changes; `tests/inventory.test.ts` fails if one is missing.

**What stands still.** Alone in the world, everything does — the foes, what flies, the sky clock, the shaders'
clock (the wind in the grass), the hero itself — except the pose, which follows what is carried. In a shared world the world goes on, as behind the
lobby: the foes (each player's own) and arrows in flight stand still, the hero keeps its place and can be
hit by another player, the clock keeps running. Opening the screen lets go of a raised shield, a drawn bow
and a charging spin.

## What is carried

| | In the pouch | Start | Notes |
| :--- | :--- | :--- | :--- |
| Weapons | 8 | Hades | the sword among them; swapping, throwing and wear as before ([`COMBAT.md`](COMBAT.md)) |
| Shields | 6 | Sunward Bulwark | with none in hand the right button does nothing (a dud, "No shield") — no guard, no lock-on, no surfing |
| Bows | 5 | Larkwood Bow | with none in hand Q does nothing ("No bow") |
| Armor | 11 (`armorSlots`) | all eleven carried, none on: the body starts bare | one costume on the body at a time; it never wears out, and no blow is cut by it; raiders and camps no longer drop armor, since the hero has all of it |
| Food | 999 of each kind | 3 Apples | kept as counts |

The hero's own gear — the Hades, the Sunward Bulwark, the Larkwood Bow — never wears out and cannot be
dropped (it can be put away). When what is in hand breaks, that goes back into the hands (the sword, the Sunward Bulwark, the Larkwood Bow), else the first one carried, else nothing.

| Shield | Lasts (blows guarded) | Hold | |
| :--- | :--- | :--- | :--- |
| Sunward Bulwark | never wears out | firm (push × 0.7) | the hero's own |
| Oakwarden Shield | 16 | steady (× 1) | planks and iron straps |
| Wayfarer's Rondel | 24 | firm (× 0.85) | leather in a steel rim, a boss |
| Stewpot Lid | 10 | shaky (× 1.4) | dull steel, a knob |
| Bonehide Targe | 14 | shaky (× 1.15) | hide on a bone frame |

*Hold* is how far a guarded blow pushes the hero back (× 3.2 m/s). A shield wears one a blow it guards (not a
Perfect Guard: that costs nothing) and one every 4 s the hero surfs on it; it breaks at none.

| Bow | Arrow damage | Lasts (arrows loosed) | |
| :--- | :--- | :--- | :--- |
| Larkwood Bow | × 1 | never wears out | the hero's own |
| Crookwood Bow | × 0.7 | 18 | pale wood, bone tips |
| Ironridge Warbow | × 1.4 | 30 | dark lacquer, a gold grip, steel tips (in a fight with another player too: the damage rides the shot) |

| Armor | Power | What it does | The costume |
| :--- | :--- | :--- | :--- |
| Emberhide Jerkin | **Kindling** | a sword or arrow hit sets a foe burning: a third of the hit again over 3 s, and the fire leaps to a foe within 1.5 m | a horned hide hood with a glowing ember, a fur mantle, a laced jerkin with a tongued hem, bone-banded bracers, shin wraps and fur-topped boots |
| Frostscale Hauberk | **Frostbite** | a foe whose blow reaches the hero (or its shield) freezes for 2.5 s; the next hit on it shatters the ice for × 3 damage | a mail coif under a rounded nose-guard helm with an ice crest, layered pauldrons, a knee-length hauberk under a blue tabard with a white cross, vambraces, greaves, sabatons and knee cops |
| Duskplate Cuirass | **Nightstalker** | foes see and hear the hero at a third of the distance, a sprint makes no more noise than a run, and a sneakstrike fells any raider | a closed helm with a glowing visor slit and gold horns, gold-edged pauldrons, a breastplate with a gold diamond, a fauld and tassets, plate arms with gold rings, greaves with gold knee cops |
| Aether Core Plate | **Boundless** | every stamina spend costs 1 ⁄ 1.5 of what it did (the wheel runs half as deep again), and a climb costs × 0.6 on top | white plate banded in gold round a glowing teal chest core, a gold circlet with a glowing gem, a teal cape |
| Stormcaller Mail | **Stormcharge** | a charged attack charges twice as fast, and the charged spin hits × 1.5 (on foes only; any spin counts, partial ones too: a spin is let go from a 35 % charge up) | slate plate in navy chevrons with crackling electric-blue trim, a gold circlet with a glowing gem, a cape |
| Terra Titan Plate | none | looks only | heavy stone-brown plate patched with moss, a plain gold circlet |
| Tide Strider Scale | **Tideborn** | swimming is × 1.5 as fast and costs × 0.5 of the stamina | sea-green scale with aqua glow, a gold circlet with a glowing gem, an aqua cape with a wave at its hem |
| Skysoarer Mantle | **Windrider** | gliding drains × 0.5 of the stamina, and the glide steers × 1.6 as tightly | cream cloth under a sky-blue mantle and capelet hemmed in cream, small pauldrons, a plain gold circlet (no cape) |
| Shadowveil Garb | **Veilwalk** | **B** plants a portal; a second links the pair and the hero steps between them; walking into a lone one enters the void ([`PORTALS.md`](PORTALS.md)) | violet-black hooded leather open at the face, a pink-violet glow, a wide cloak |
| Radiant Saint Vestment | **Dawnmend** | out of a fight the hearts come back after 3.6 s (× 0.4 of 9 s), at 1.2 quarters a second (× 2 of 0.6) | ivory robe-plate banded in gold over a long skirt, gold plate, a glowing gold circlet and gem, a warm gold glow (no cape, no halo) |
| Abyssal Vanguard Plate | **Abyss Rift** | **B** opens a rift: the illusion void on the real land ([`PORTALS.md`](PORTALS.md)) | deep navy plate in steel lames with teal glowing V seams, a gold circlet with a glowing gem and two short horns |

Kindling, Frostbite and Nightstalker work only on the hero's own foes (not on other players), and every power only while that armor is on, and the
armor never wears out: a blow lands whole whatever is worn. The pouch's details panel and the combat HUD
name the power. Dropping the one worn puts the first one carried on, as for a shield. A burning foe glows
and smokes, a frozen one stands still under rime and the ice bursts on the shattering hit (`ignite`,
`freeze`, `shatter` events, each with its own sound). The costume replaces the cap, the sleeves, the
trousers and the boots, and the other players see it too.

| Food | Restores |
| :--- | :--- |
| Apple | ½ heart |
| Hylian Shroom | ½ heart |
| Raw Meat | 1 heart |
| Raw Prime Meat | 2 hearts |

All of them sit in `SHIELDS`, `BOWS`, `ARMORS` and `FOODS` (`combat/weapons.ts`), the slots and the start in `COMBAT`
(`src/lib/constants.ts`: `weaponSlots`, `shieldSlots`, `bowSlots`, `armorSlots`, `maxFood`, `startApples`, `surfWear`).

## Where things come from

- **Pick up** a shield or a bow lying near with the action key (E): it joins the pouch, and goes into hand only
  if none was. With every slot of its kind full it is left lying ("No room for…"). Weapons keep their rule: the
  one in hand makes way. Gear lies 4 minutes, food 90 s.
- **Food** is taken just by walking over it (within 1.3 m), unless 999 of the kind are kept.
- **Raiders** drop, besides their club, arrows and hearts as before (armor drops are gone: all eleven are carried from the start): a meal one time in three (red: an Apple or a
  Hylian Shroom, blue: a Shroom or Raw Meat, black: Raw Meat or Raw Prime Meat); a shield one time in five (red:
  a Bonehide Targe, blue: an Oakwarden Shield, black: a Wayfarer's Rondel); an archer a bow one time in two (a Crookwood Bow;
  a black archer's, an Ironridge Warbow).
- **A cleared camp** leaves its spoils by the fire, picked by the camp's hash: an Oakwarden Shield, a Wayfarer's Rondel,
  a Stewpot Lid, a Bonehide Targe, a Crookwood Bow or an Ironridge Warbow (no armor).
- `?kit=1` in the URL puts one of every weapon, shield and bow in the pouch (`CombatWorld.stock()`) and starts the
  hero at three hearts, to try the screen. The armor is carried anyway.

## How it is built

- **Tables** — `combat/weapons.ts`: `SHIELDS`, `BOWS`, `FOODS` with their index constants (`SHIELD`, `BOW`,
  `FOOD`), the model ids the shaders draw (`SHIELD_MODEL`, `BOW_MODEL`) and `ITEM_CODE` / `itemName`, which name an
  item in an event (`pickup`, `break`, `equip`, `eat`: a weapon's index, or a category's base + the index).
  Foes' loot is in `FOE_KINDS` (`combat/foes.ts`: `food`, `shield`, `bow`, `armor`).
- **The world** — `combat/world.ts`: `shields` / `shieldOn`, `bows` / `bowOn`, `armors` / `armorOn`, `food`; the calls the screen
  makes, applied at once: `equip`, `unequip`, `discard`, `eat`, `cancelActs`, `refreshPose`; `wearShield`, `wearBow` and
  `wearArmor` (and the powers: the movement perks `PERKS` in `constants.ts` (aether, sky, tide: `perksOf` in `world.ts`, applied by `updateHero`), the charge and the spin (storm), the heart regeneration (radiant), the portals (`combat/portals.ts`, [`PORTALS.md`](PORTALS.md)); `hurt` freezes the striker in a Frostscale Hauberk, a hit sets a foe burning in an Emberhide Jerkin or shatters a frozen one, the foes' senses shrink in a Duskplate Cuirass); the loot (`vanish`, `spoils`) and pickups (`nearestPickup`, `canTake`). Deterministic and
  allocation-free per tick like the rest.
- **On the body** — the costume is built in `heroMap()` (`gpu/hero.wgsl.ts`, mirrored in `demoShader.ts`):
  the torso and pauldrons by model, and `heroHelm`, `heroArm` and `heroLeg`, which replace the cap, the
  sleeves and the legs. Material ids 20 (main), 21 (trim), 23 (glow: the ember, the visor slit), 24 (fur or
  plate), 25 (the layer beneath) and 26 (pauldrons) are coloured by `armorAlbedo`. Its model rides in the
  hero block's dress w (`rig.ts` `packHeroUniforms`, from the pose's `armorModel`; `ARMOR_MODEL` in
  `combat/weapons.ts`: 1–3 the first three, then aether 4, storm 5, terra 6, tide 7, sky 8, shadowveil 9, radiant 10, abyssal 11), and the WebGL2 view reads it as `u_hero_armor`.
- **The channel** — `combat/pouch.ts`: `readPouch` reads the lists out of the world for the screen, a store
  publishes it on change, and `PouchCommand` is what the screen sends back through the engine's handle.
- **The pause** — `engine/engineCore.ts`: the page passes `menuOpen`; the keys and buttons are dropped, the
  pointer freed, and alone in the world the frame loop skips the step, the clock and the effects (re-posing the
  rig so new gear shows). `onKey` catches the inventory key above the lobby's block, so the same key closes the
  screen. The page asks the engine nothing else: every action is a handle call.
- **The screen** — `app/game/InventoryScreen.tsx` (loaded when first opened), icons in `ItemIcon.tsx` (shared
  with the combat HUD, which shows the weapon, shield and bow in hand with their wear, and the food kept).
- **On the hero** — the rig's gear frames carry the models: `GEAR.shield.w` and `GEAR.bow.w` hold the model id
  (0: none) instead of a flag, so the uniform layout is unchanged. The hero shaders (`gpu/hero.wgsl.ts`,
  `demoShader.ts` for WebGL2) pick the outline by model in the distance code (heater, longer kite, three discs) and
  keep the rest — planks, straps, rim, boss, lashings, the bows' wood, bone, gold and steel — in the albedo,
  which runs once a pixel. Lying shields, bows, armor and food are lit boxes (`combat/scene.ts`).
- **Multiplayer** — a snapshot carries the three models (`net/remoteHeroes.ts`: `shield` 27, `bow` 28, `armor` 42, and `world` 41: 0 on the land, 2 + the pair id inside a portal void), so the
  other players see each other's gear; older snapshots show the Sunward Bulwark and the Larkwood Bow. The
  weapon's damage and the bow's already ride a blow and a shot.

## Tests

`tests/inventory.test.ts` (48 tests): the tables (the start, unique models, index names, whole-quarter food, what
wears); armor (put on when the body is bare, the powers' table, no blow cut and no wear, Kindling's burn and its spread and only in the Emberhide, Frostbite's freeze guarded or not and its shatter, Nightstalker's sight, quiet sprint and one-hit sneakstrike, equip / put away /
drop, the first carried put on, the pouch's listing, all eleven carried); eating (the hearts back, capped, refused at full hearts, with none, or down); equipping and putting away
each category, picking up a shield and a bow, a full slot, dropping and picking up again, the hero's own kept, the
list indices kept straight; no guard without a shield and no bow without one (a blow lands), a bow put away
mid-draw; wear (a shield per guarded blow and its break, a Perfect Guard free, a firmer shield steadier, surfing,
a bow per arrow, its damage and its break); food collected and a full stack left; what lies stays a while; foes'
drops and a cleared camp's spoils; the pause (hands let go, a pose without a step); the kit; determinism.
`tests/portals.test.ts` covers the portals ([`PORTALS.md`](PORTALS.md)); `tests/multiplayer.test.ts` covers the models in snapshots (and older ones); `tests/keybinds.test.ts` the new
action.

Driven in headless Chrome (WebGPU, and WebGL2 in software) on `/game?solo=1&foes=0&kit=1`: I opens the screen;
the tabs by mouse and by Q / E; a club, each shield and a bow equipped; an Apple eaten (3 → 3½ hearts, one fewer
kept) and eating on by Enter to full hearts, where the button dims; the sky clock stopped behind the screen and
running again after, and the grass standing still (frames 6× steadier than in play: only the anti-aliasing's
jitter is left); I and Esc closing it; the HUD's rows; no shader errors. The WebGL2 view's shaders compile and link
with the new gear and draw each shield's outline (headless Chrome loses its WebGL2 context now and then, so its
frames were taken early in short sessions). Two players through the relay (`server.mjs`, two headless Chromes
joined from the lobby): one equips each shield and a bow, the other sees the Oakwarden Shield's planks, the Stewpot Lid,
the Bonehide Targe's lashings, and the Larkwood Bow and the Ironridge Warbow drawn, along with the guard. Rebinding the key
in Engine Settings → Controls (to B): saved, the old key does nothing, the new one opens and closes the screen, and
the Close button names it.

## Measured cost

Apple M1, headless Chrome (WebGPU, Metal), Medium preset, 1280×720, the dev build, an idle hero at the spawn,
uncapped frames (frames submitted per second after 6 s of warm-up, 8 s measured), the hero shader's new gear code
(the shield and bow models) against the old code folded away at compile time, in one build, alternated
new-old-old-new-new-old-old-new with 12 s between sessions:

| | frames per second |
| :--- | :--- |
| Old gear code | 211.5, 203.8, 225.8, 226.6 (mean 216.9) |
| New gear code | 221.1, 226.3, 219.6, 197.3 (mean 216.0) |
| New / old | 0.996 |

Run to run the sessions vary ±10 % (the machine was not quite idle); the ratio is within that. The screen itself
costs nothing while it is closed (it is not mounted), and the pose, gear and loot code is a few comparisons a tick.
