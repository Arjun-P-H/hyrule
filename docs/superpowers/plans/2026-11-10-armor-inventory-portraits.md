# Armor Inventory Portraits Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each costume shows its own portrait in the inventory grid. The screen takes a wardrobe layout, and the camera turns to show the live hero while it is open.

**Architecture:**
- The hero camera gets an eased `ward` blend that swings the orbit to face the hero while the menu is open.
- Costume portraits are PNGs in `public/armor/`, made once from the real shader by a headless-Chrome script in the repo.
- `InventoryScreen` gets a new tile and a new layout: portrait tiles, power badges, a gold selection, a clear middle for the hero, and the detail card at the bottom right.

**Tech Stack:**
- Next.js (read `node_modules/next/dist/docs` before any Next-specific API), React, Tailwind, TypeScript.
- bun test.
- Headless Chrome over CDP (`bench/lib/chrome.ts`).

**Spec:** `docs/superpowers/specs/2026-11-10-armor-inventory-portraits-design.md`

## Global Constraints

**Tree hygiene:**
- Never `git commit`, `git stash` or `git checkout --`. The tree holds the user's uncommitted WIP, in InventoryScreen.tsx and ItemIcon.tsx among others. The user commits.
- The shell is zsh: unquoted `$var` is not split.
- Never use `/usr/local/bin/timeout` (it runs node and Chrome under Rosetta).
- Any dev server started (`node scripts/dev-server.mjs`, port 3100) must be killed afterwards.

**Checks:** `npx tsc --noEmit` is clean, and `bun test` passes. One horse-grazing test is known flaky; rerun it once.

**Spec values:**
- Copy TotK's layout ideas only: no TotK frames, fonts or art. Keep the game's stone/amber look.
- The preview is the live in-game hero. Equipping shows at once.
- The wardrobe view applies on every inventory tab, and it eases back to the old orbit on close.
- No rotating or zooming of the preview, and no change to armor stats or powers.
- Portraits are pre-rendered from the real shader, one per costume, re-made by one command.

**File naming:**
- Portrait files are named by the **pouch armor kind** (the `ARMOR` index 0..10 in `src/lib/combat/weapons.ts`), as `public/armor/<kind>.png`.
- Ruling: the spec's "bare-hero fallback" is dropped. The grid never lists "no armor", so it has no tile.

## Review Focus

1. **The inventory opens in first person (`cam.mode === 'walk'`) or in fly mode.** `updateHeroCamera` only runs in hero mode, so those modes keep today's behaviour, with no swing and no error. Check it in Task 1's verification.
2. **The hero faces near yaw ±π while the orbit sits on the other side of the wrap.** The swing must take the short way round, never a 2π spin. Task 1 has a test.
3. **Inventory closed mid-swing, or opened and closed fast.** The view eases back from wherever it is, with no jump. Task 1 has a test.
4. **A costume added later has no portrait.** A test fails, naming the missing file (Task 2).
5. **A narrow window (below the `md` breakpoint).** The grid and the card stack, with no horizontal scroll, and the hero may be hidden behind them. Task 3 takes a 390 px shot.

---

### Task 1: Wardrobe camera

**Files:**
- Modify: `src/lib/hero/camera.ts` (the `HeroCamera` type, `createHeroCamera`, `updateHeroCamera`, and the docstring paragraph)
- Modify: `src/lib/constants.ts` (`HERO_CAMERA`, ~line 579)
- Modify: `src/lib/engine/engineCore.ts:1712` (the call site; pass `menu`)
- Test: `tests/hero.test.ts`, as a new `describe('Hero wardrobe camera')` after the third-person camera block (~line 1346)

**Interfaces:**
- Produces:
  - `updateHeroCamera(c, s, orbitYaw, orbitPitch, dt, seed, aiming = false, veilFloor = NaN, wardrobe = false): void`
  - `HeroCamera.ward: number`, eased 0..1, created as 0.
- New `HERO_CAMERA` keys, as starting values for the builder to tune by eye:
  - `wardDistance: 3.0`
  - `wardPitch: -0.06`
  - `wardTurn: 0.4`: rad off dead-front, for a three-quarter view of the hero's left side.
  - `wardShift: 0.55`: m. The look-at point moves this far toward the camera's left, so the hero stands right of screen centre.
  - `wardRate: 4.0`

**Behaviour:**
- With `w = c.ward`, the yaw used for the boom is `orbitYaw + shortestAngle(s.yaw + Math.PI + C.wardTurn - orbitYaw) * w`.
- Pitch blends toward `C.wardPitch` by `w`.
- The requested boom blends from `c.zoom` toward `C.wardDistance` by `w`.
- The look-at point moves by `-right * C.wardShift * w`, where right is `(cos yaw, 0, −sin yaw)` of the blended yaw.
- `c.ward` eases with `approach(C.wardRate, dt)`. It snaps to the target when `c.snap` is set, and settles to exactly 0 below 1e-4, as `aim` does.
- Obstruction and clearance logic is unchanged and applies to the blended boom.

- [ ] **Step 1: Write the failing tests**
  - `'faces the hero once settled in the wardrobe view'`:
    - Use a flat spot (`FLAT`), set `s.yaw = 0.7`, and an orbit yaw of `0.7` (behind the hero).
    - Run 4 s of `DT` steps with `wardrobe = true`.
    - Expect `c.ward` to be close to 1 (to 3 places).
    - With the eye-to-hero offset `(c.x - s.x, c.z - s.z)` and the hero forward `(sin 0.7, cos 0.7)`, expect their dot product to be greater than 0.
    - Expect the eye distance to the look-at point to be close to `HERO_CAMERA.wardDistance` (to 2 places).
  - `'eases back to the orbit after the wardrobe closes'`:
    - Settle as above, then make one `DT` step with `wardrobe = false`.
    - Expect `0 < c.ward < 1`, and expect the eye to have moved less than 0.5 m in that step.
    - After 4 s more, expect `c.ward === 0`, and expect `c.yaw` to be within 1e-3 of the plain camera's yaw. The plain camera is a fresh camera snapped with the same orbit.
  - `'takes the short way round the yaw wrap'`:
    - Use `s.yaw = Math.PI - 0.05` and an orbit yaw of `-Math.PI + 0.05`.
    - Step 4 s with `wardrobe = true`, recording `c.yaw` each step.
    - Expect no step to change the wrapped yaw by more than 0.3 rad.
  - `'a snap jumps straight into the wardrobe view'`: with `c.snap = true` and one update with `wardrobe = true`, expect `c.ward === 1`.
- [ ] **Step 2: Run the tests, and expect them to fail.** Run `bun test tests/hero.test.ts -t wardrobe`. Expected: FAIL, because `ward` is undefined or the assertions fail.
- [ ] **Step 3: Implement it.** Add the constants and the `ward` field, then blend in `updateHeroCamera` as described under Behaviour. Then pass `menu` as the new last argument at `engineCore.ts:1712`. `menu` is the local already defined at ~line 1522.
- [ ] **Step 4: Run the tests, and expect them to pass.** Run `bun test tests/hero.test.ts`. Expected: all pass, including the old camera tests (the default `wardrobe = false` must leave them untouched). Then run `npx tsc --noEmit`, which must be clean.
- [ ] **Step 5: Check it in the game.**
  - Start `node scripts/dev-server.mjs` in the background.
  - Open `/game?solo=1&foes=0&kit=1&time=11` headless (see the shot script in Task 2 for the CDP boilerplate).
  - Press the inventory key (`I`, or read `keybinds.ts`), wait 1.5 s, and take a screenshot. The hero should face the camera, standing right of centre.
  - Close the inventory, wait 1.5 s, and take a screenshot: the old orbit should be back.
  - Press `V` (toggleView, first person), open the inventory, and check the console shows no errors.
  - Kill the server. Save the shots in the plan workspace.

### Task 2: Costume portraits

**Files:**
- Create: `scripts/armor-portraits.ts`: a bun script that renders every costume to `public/armor/<kind>.png`.
- Create: `public/armor/0.png` … `public/armor/10.png`
- Test: `tests/inventory.test.ts`, as a new `it` in `describe('armor — worn on the body')` (~line 636)

**Interfaces:**
- Consumes: Task 1's wardrobe view. The script opens the inventory so the camera frames the hero, which makes the portraits and the live preview match.
- Produces: `public/armor/<kind>.png` for every `kind` in `0 .. ARMORS.length - 1`, as square 256×256 PNGs.

**Script contract:**
- Run: `bun scripts/armor-portraits.ts`, with the dev server on port 3100. Without the server, the script exits non-zero with a message saying so.
- Base it on the scratchpad script `/private/tmp/claude-501/-Users-arjunph-Downloads-Hyrule/956783bf-2df9-4517-b450-e538685558a3/scratchpad/armorshots.ts`. It uses `launchChrome`/`connectToPage`, waits for `data-engine-mode="hero"`, and sets `__hyrule.combat.armorOn` to `armors.findIndex(a => a.kind === kind)`.
- Use the WebGPU renderer, `time=11`, `foes=0`, `kit=1`.
- Hide the HUD and the inventory overlay while capturing, with an injected `style` tag at `opacity: 0` on the overlay root. That way the screenshot shows the hero alone in the wardrobe framing.
- Crop the hero, head to knees, with `Page.captureScreenshot`'s `clip`, then scale to 256×256 (`clip.scale`).
- Builder's call: the crop box and whether the backdrop (sky and land) stays. It must read clearly on the dark tile.
- Write one file per kind, then print the list of files written.

- [ ] **Step 1: Write the failing test.** Name it `'every costume has its inventory portrait'`. For each `kind` of `ARMORS.keys()`, expect `existsSync(\`public/armor/${kind}.png\`)` to be true, with the kind and path in the failure message.
- [ ] **Step 2: Run the test, and expect it to fail.** Run `bun test tests/inventory.test.ts -t portrait`. Expected: FAIL on `public/armor/0.png`.
- [ ] **Step 3: Write the script, start the dev server, and run it.** Open the 11 PNGs (Read tool) and check each one: the right costume, a centred hero, no HUD, not blank. Kill the server afterwards.
- [ ] **Step 4: Run the test, and expect it to pass.** Run `bun test tests/inventory.test.ts`. Expected: PASS.
- [ ] **Step 5: Document it.** Add one line to `docs/INVENTORY.md`: "Portraits: `bun scripts/armor-portraits.ts` (dev server on :3100) re-renders `public/armor/*.png`. Run it after a costume's look changes."

### Task 3: Wardrobe layout

**Files:**
- Modify: `src/app/game/InventoryScreen.tsx`: `Slot` (~line 74), the layout grid (~line 236), the detail card, and the docstring (it must stop naming "Breath of the Wild").
- Modify: `src/app/game/ItemIcon.tsx`: add `PowerBadge`, and make armor tiles use portraits.
- Modify: `docs/INVENTORY.md`: describe the new screen in a paragraph.

**Interfaces:**
- Consumes:
  - `public/armor/<kind>.png` from Task 2.
  - `PouchState.armor[i].kind`, the `ARMOR` index.
  - `ARMORS[kind].power` from `src/lib/combat/weapons.ts`.
- Produces:
  - `export function PowerBadge({ kind, size = 14 }: { kind: number; size?: number })` in ItemIcon.tsx: one inline-SVG glyph per armor kind 0..10, in the same stroke style as the existing icons, with `aria-hidden`.
  - `ItemIcon` with `cat === 'armor'` renders `<img src={\`/armor/${kind}.png\`} alt="" …>`, filling its box (`object-cover`, rounded). If the image fails to load (`onError`), it falls back to the current SVG `Armor` icon.

**Layout (md and up):**
- Columns are `[grid | clear middle | card]`. The middle stays empty with `aria-hidden`, and the world shows through, so the live hero (standing right of centre, from Task 1) sits in it.
- The overlay gradient is lighter across the middle, so the hero isn't dimmed. The edges stay dark enough for the text.
- The grid becomes denser: armor tiles are portrait-filled. Other tabs keep their SVG icons centred in the same tile frame.
- On every armor tile, `PowerBadge` sits at top-left, on a small dark disc. The equipped ✓ stays at top-right.
- **Selected tile:** gold. Replace the amber-300 ring with a 2px `amber-300` border, a soft gold glow (`shadow-[0_0_12px_rgba(252,211,77,0.45)]`), and a slightly warmer tile background. Unselected tiles keep the stone border.
- **The detail card moves to the bottom right:**
  - The name, with the power badge and power name beside it.
  - The stats `dl`, the info text, and the Equip/Drop buttons.
  - Everything that exists today, rearranged with no new fields.
- Below md: the grid, then the card, stacked. No horizontal scroll.
- Builder's call: the tile size per breakpoint, the glyph shapes, and the exact gradient stops.

- [ ] **Step 1: Write `PowerBadge` and the armor portrait in `ItemIcon`.** Run `npx tsc --noEmit`, which must be clean.
- [ ] **Step 2: Rework `Slot` and the layout in `InventoryScreen.tsx`** as described above. Keep every existing behaviour:
  - keyboard navigation and `data-slot`;
  - double-click to use;
  - the food count and the durability bar;
  - `keep` on mouse-down;
  - all buttons and key hints.

  Run `npx tsc --noEmit` and `bun test`. Both must be clean.
- [ ] **Step 3: Verify in the game, headless.**
  - Start the dev server.
  - At 1280×720 on `/game?solo=1&foes=0&kit=1&time=11`, open the inventory and switch to the armor tab. Take a screenshot: portrait tiles, badges and the gold selection, with the live hero in the clear middle.
  - Equip a different costume (click a tile, then Equip). After 0.5 s, take a screenshot: the hero now wears it.
  - Take a shot of the weapon tab.
  - Take a 390×844 shot of the armor tab: stacked, with no horizontal scroll (`document.documentElement.scrollWidth <= innerWidth`).
  - Check the console has no errors.
  - Kill the server. Save the shots in the plan workspace for the user.
- [ ] **Step 4: Update the paragraph in `docs/INVENTORY.md`.**
