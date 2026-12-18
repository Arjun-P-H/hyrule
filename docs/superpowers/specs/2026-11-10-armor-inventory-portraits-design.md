# Armor inventory: costume portraits and a live hero preview

A short design. Status: awaiting approval.

## Intent

Every costume should show what it looks like in the inventory, and the armor screen should read like a wardrobe.
The user gave a TotK screenshot as the model. We copy its **layout ideas only**, not its frames, fonts or art:
- a dense grid of portrait tiles;
- a big hero preview;
- a detail card.

## Decided by the user

- **The big hero preview is the live in-game hero, not a picture.** While the inventory is open, the game camera
  turns to face the real hero. Equipping a costume shows on the hero at once, in the world's own light.

## My calls (correct any of them)

1. **Tile portraits are pre-rendered PNGs.** There is one per costume (kinds 1–11), with a bare-hero fallback.
   They live in `public/armor/<kind>.png` and are rendered once from the real shader, using the headless shot
   script already used for the armor reference shots.
   - Cost: nothing at runtime.
   - Catch: a portrait must be re-rendered when a costume's look changes. A script makes that one command.
2. **Live camera ("wardrobe view").** While the menu is open, the hero camera eases to a point in front of the
   hero, slightly off to the side, so the hero stands in the free space to the right of the grid. When the menu
   closes, it eases back to the old orbit. The world is already frozen behind the menu, so only the camera moves.
   - This applies on every inventory tab, so weapons and shields also show on the hero.
3. **Layout:**
   - The grid is on the left: denser tiles, a portrait filling each.
   - Each tile has a **power badge** (a small glyph per perk) at top-left, and the ✓ for "equipped".
   - The selected tile gets a **gold** ring.
   - The middle stays clear for the live hero.
   - The detail card moves to the bottom right: name, stats, power text and the Equip/Drop buttons.
   - Other tabs keep their SVG icons inside the same new tile frame.
4. **Style:** the game's own stone/amber look, kept and tightened. No TotK art.

## Approaches considered

- **Pre-rendered PNG portraits + live hero (chosen):** cheap, and the portraits match the shader exactly.
- **A second live render per tile:** 11 extra hero renders per frame. Too costly for a grid.
- **Hand-drawn SVG per costume:** cheap, but it drifts from the real models and takes eight new drawings.

## Non-goals

- No new costumes. No changes to the armor stats or powers.
- No rotating or zooming of the preview. It is the camera's fixed wardrobe framing.

## Left to the builder

- The exact camera offsets.
- The badge glyphs.
- The tile size per breakpoint.
- The portrait crop (head to knees, transparent background).
