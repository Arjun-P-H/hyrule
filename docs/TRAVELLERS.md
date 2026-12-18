# Travellers

Five kinds of walker move about the land. Each is the playable hero (one body, one rig, `src/lib/hero/rig.ts`) in one of five dresses (`src/lib/hero/characters.ts`), with one piece of carried gear. No new meshes, no dialogue, no quests, no factions.

## Names

Gear style: two real words joined. Checked by web search on `2026-11-05`. No exact hit is not proof of no use.

Rejected in the first round: Mossgrave (no exact hit; kept as a spare), Thornwick
(Thornwick Bay, a Yorkshire place), Duskward (a dictionary entry and a WoW
"Duskwarder Knife"), Hollowmere (a World Anvil article and D&D threads), Greywatch
(a World Anvil organisation and a PirateCraft wiki page).

| Name | Search result |
|---|---|
| Ashfen | Ashenfelter and Ashfild surnames; "Ash" as a given name; no exact hit |
| Tallowmere | Tallow wood and candle-making pages; no exact hit |
| Fernwhistle | "Fern" as a name, Wiktionary "fern"; no exact hit |
| Saltreach | Salter surname, Salt Breakers (Pathfinder wiki), "saltseers" (World Anvil); no exact hit |
| Rushcairn | Rush and Rushan as names; no exact hit |

## Decisions

- **Talk, attack, be attacked:** no. Travellers are outside the combat world: no file under `src/lib/combat/` mentions them, they take no damage, have no collision, and cannot be locked onto. The hero walks through them.
- **Reaction:** none, to the hero or to raiders. They keep their route.
- **Where they are:** the land is cut into 100 m cells, and a cell holds at most one traveller. Each cell is compiled from the seed and its own hashes: whether it has one (70 % of cells), which of the five, and its loop of stops. Each stop is drawn within 40 m of the cell's centre on each axis, then snapped to the nearest dry, gentle point within 60 m, so a stop can lie outside its cell. Cells whose centre is within 320 m of the hero are compiled, nearest first; cells beyond 400 m are dropped.
- **Sync:** a traveller's place is a pure function of `(seed, cell, real seconds since day 0)`. The real seconds come from the sky clock through `realSeconds`. Clients that share the seed and the clock compile the same cells and see the same walks. Nothing is sent per traveller.
- **Cost:** compiling a cell is the expensive part. Each step compiles at least one queued cell, then more while under 2 ms have passed, so a step that compiles costs about one cell (about 5 ms). That is more than the 2 ms the budget suggests. Figures are under Density.
- **Visibility:** a traveller is drawn when it is within 200 m of the hero (horizontal distance), whatever the view direction, and stays drawn until 240 m, so it does not pop out at the edge.
- **Slots:** at most 16 travellers are drawn at once (`MAX_TRAVELLER_SLOTS`). The nearest in range take the slots; a traveller that leaves range frees its slot.
- **Renderer:** travellers are packed only on the WebGPU path, on the land world, and not when `?travellers=0` is set (`engineCore.ts`, `packTravellers`; `page.tsx:182`). They take the renderer's remote-hero slots after the players: `REMOTE_SLOTS` (`frame.ts:86`) is `MAX_REMOTE_HEROES` (4) plus `MAX_TRAVELLER_SLOTS` (16), and the renderer loops over it (`rasterRenderer.ts:603`). The per-slot buffers are sized by `REMOTE_SLOTS` (`rasterRenderer.ts:85`). No new pipeline.
- **Carried gear:** one piece each. A shield on the back for Ashfen, Fernwhistle and Rushcairn; armour on the body for Tallowmere and Saltreach. No bow: the rig draws one only while aiming, so none is offered. `Kit` holds only shield and armour.
- **Shadows:** none. Combat shadows go to players only (`rasterRenderer.ts:599`).
- **State machine:** `travel` (walk the loop), `beat` (stop and crouch or stand for a fixed range of seconds), `rest` (stand 1.5 to 3 s after every stop), then `travel` again. Loops close back to the first stop. The longest stationary run is 8.5 s: Ashfen's 5.5 s crouch, then its 3 s rest.
- **Randomness:** seeded only. `hash01(cx, cz * 64 + k, seed)` gives every choice in a cell, one salt per choice (0 occupancy, 1 kind, 2–9 stop offsets, 10–13 beat holds, 30–33 rests, 60 phase). No `Math.random`.
- **Validity per seed:** each stop snaps to the nearest dry, gentle point within 60 m (gentle: slope under 0.4). Each leg is sampled every 2 m for dry ground and slope; a leg under 2 m counts as blocked. A blocked leg gets one detour, through a point 40, 80 or 120 m to either side of its middle. A cell whose stop or leg still fails stays empty for that seed. Its traveller is not moved or faked.
- **Time:** the sky clock drives everything. Fast time (hold T) moves travellers along their loops faster; a paused clock freezes them.
- **Not avoided:** trees and rocks. Validation looks at terrain only, so a route can pass through a tree.

## Terrain facts

- On dry land the water level sits `DRY_TABLE` = 3.0 m under the ground (`terrainMath.ts:353`), so a dry point reads water = ground − 3. Wet means ground ≤ water.
- Seed 42: SPAWN is in water (ground −30.4 m, water 5.0 m). No cell centre in the 1.6 km square round it is dry and gentle, so 0 of 256 cells hold a traveller (0 of the 33 within 320 m). Dry, gentle land farther out does hold travellers: on a 250 m grid, 26 of 289 points are dry and gentle, and each of the 24 sampled ones has a traveller within 200 m. So the default spawn shows none on seed 42.
- Seed 1337 (the old default, at its old spawn 2648, −4031): that spot is dry (ground 204.3 m, water 201.3 m). 140 of the 256 cells in the square hold a traveller, 25 of the 33 within 320 m, and all five kinds are among them.
- Seed 7: 19 of the 33 cells within 320 m hold a traveller.

## Roster

One row per kind in `KINDS` (`src/lib/hero/travellers.ts`). Each cell's traveller takes one of these by its hash. Shields ride on the back at peace; armour is not on the back.

| Name | Dress | Carried gear | Pace | Stops | Beats (0-based stop: hold) |
|---|---|---|---|---|---|
| Ashfen | 0 | Oakwarden Shield (back) | 1.3 m/s | 3 | crouch 4 to 5.5 s at stop 2 |
| Tallowmere | 4 | Emberhide Jerkin (worn) | 1.2 m/s | 3 | crouch 4 to 5 s at stop 1; stand 2.5 to 3.5 s at stop 2 |
| Fernwhistle | 2 | Bonehide Targe (back) | 1.2 m/s | 3 | crouch 4 to 5 s at stops 0 and 1 |
| Saltreach | 1 | Duskplate Cuirass (worn) | 1.5 m/s | 3 | stand 2.5 to 3.5 s at stop 1 |
| Rushcairn | 3 | Stewpot Lid (back) | 1.1 m/s | 4 | crouch 3.5 to 4.5 s at stop 1; stand 2.5 to 3.5 s at stop 2 |

Every stop is followed by a rest of 1.5 to 3 s.

## Density

The default is 0.7 of cells occupied, before placement. Measured 2026-11-05 on the current code; the scratch scripts are kept outside the repo.

**Where travellers are.** Cells that hold a traveller after placement:

| Seed | Square (16 × 16 cells, 1.6 km) | Within 320 m (33 cells) |
|---|---|---|
| 1337 (old default) | 140 / 256 | 25 / 33 |
| 7 | not counted | 19 / 33 |
| 42 | 0 / 256 | 0 / 33 |

**In view.** For each seed, 24 dry-and-gentle points are sampled from a 250 m grid within 2 km of spawn. Each counts the travellers within 200 m (`DRAW_IN`). "On screen" is the expected count in the view, averaged over 36 headings in a 70° vertical, 16:9 field (±51° horizontal). It ignores occlusion.

| Seed | Dry and gentle points (of 289) | In range: mean (max) | On screen (expected) | Points with any in range |
|---|---|---|---|---|
| 1337 (old default) | 207 | 7.9 (12) | 2.2 | 24 / 24 |
| 7 | 210 | 7.8 (11) | 2.2 | 24 / 24 |
| 2024 | 238 | 8.3 (13) | 2.4 | 24 / 24 |
| 99 | 278 | 9.3 (12) | 2.6 | 24 / 24 |
| 4 | 245 | 8.8 (13) | 2.5 | 24 / 24 |
| 42 | 26 | 6.6 (11) | 1.9 | 24 / 24 |

On the default seed, a dry-and-gentle point has about 8 travellers within 200 m and about 2 on screen (expected).

**Compile cost.** The latest run: one pass over the 33 cells within 320 m, per seed. Repeat runs vary. Seed 1337 gave a mean of 5.1 ms per cell (169 ms total) in an earlier run, and 5.4 ms in the latest.

| Seed | Cells placed | Total for the 33 cells | Per cell: mean / p95 / max |
|---|---|---|---|
| 1337 | 25 | 178 ms | 5.4 / 15.9 / 31.5 ms |
| 7 | 19 | 146 ms | 4.4 / 20.2 / 33.2 ms |
| 42 | 0 | 189 ms | 5.7 / 12.1 / 12.7 ms |

**Levers for more.** All are constants in `travellers.ts`:
- `OCCUPIED` 0.7 → 1.0: about 1.4× the travellers.
- `CELL` 100 → 60: about 2.8× the cells in the same area, so about 2.8× the travellers. Each cell costs about the same to compile, so the compile work rises with the cell count.
- `DRAW_IN` 200 → 300: about 2.25× the travellers in range. At 300 m a traveller covers about 4.6 px, so most are hard to see.
- Past about 16 in range, `MAX_TRAVELLER_SLOTS` caps what is drawn. Raising it also raises `REMOTE_SLOTS` (`frame.ts:86`), which the renderer loops over. The sampled maximum in range was 13 (seeds 2024 and 4), so the cap did not bind on these samples.

On-screen size is computed, not measured: a 1.8 m traveller at 200 m is about 7 px tall on a 1080 px frame with a 70° vertical field of view (the camera default), about 14 px at 100 m, and about 4.6 px at 300 m.

## Verification

1. **Bun tests (done):** `tests/travellers.test.ts` and `tests/travellerCast.test.ts`: 13 pass, 0 fail, 71 `expect` calls (re-run 2026-11-05). Covered: more than 40 % of the cells in the 16 × 16 square round spawn hold a traveller; a cell compiles the same every time; 20 travellers stay on dry ground for 120 s; none stands still for 10 s or more; the drawing rule (appears inside 200 m, stays until 240 m); real seconds match the sky clock within 0.5 s per hour for day lengths of 12, 24 and 48 minutes; a cast gives one output per render slot; the travellers within 200 m are drawn, up to the slot cap; a traveller beyond 260 m holds no slot; a drawn traveller is let go past 240 m; two casts on one seed hold the same travellers in the same cells; seed 42 at spawn draws none.
2. **Type check (done):** `node_modules/.bin/tsc --noEmit -p .` exits 0 (re-run 2026-11-05).
3. **Contact sheet (partly done):** `bun bench/travellers.ts frames` runs on the cell API and gives each kind a render slot (see Results). The WebGPU render and the sheet have not been re-run on cells; the look described under Results is from the fixed-route version.
4. **Two-client sync (not re-run on cells):** `bench/travellersSync.ts` now matches travellers by cell, since each client compiles the cells round its own hero. Its last full run was on the fixed-route version. It needs `node server.mjs` running in development; `--base` defaults to port 3100.
5. **Real-loop A/B (not re-run on cells):** the result below was measured on the fixed-route version, with five travellers, so the 16-slot cap never bound. With up to 16 drawn, the cost may differ. Not measured.
6. **Blind legibility (not scored):** no reviewer who did not write the spec has scored the packet.
7. **Gates:** `tsc` passes. `bun bench/quality-gate.ts` fails; see Results.

## Results

### Cell version, 2026-11-05

- **Frames bench (done).** `bun bench/travellers.ts frames` runs on the cell API. On seed 1337 it finds one traveller of each kind in the square round spawn, each holds a render slot, and the frames file is written to `bench/out/.cache/framed-travellers.json`. The WebGPU render of those frames has not been run on cells.
- **Gate (done; failed).** `bun bench/quality-gate.ts` exits 1 on the cell version. Logged: tsc 0 errors; madge 0 cycles; dead exports 32 (17 justified, 15 unjustified, in `foes.ts`, `moves.ts`, `projectiles.ts`, `scene.ts`, `weapons.ts`, `world.ts`, `hero.wgsl.ts`, `ragdoll.ts` and `skyworld/heights.ts`; none in traveller code); plain tests 579 of 579 pass; coverage run 576 pass, 3 fail: `tests/horse.test.ts:307` (grazing; flaky, since `src/lib/horse/horses.ts:92` uses `Math.random`), and two performance-threshold tests (elevation function under 0.014 ms, physics tick under 0.05 ms).
- **Not run on cells:** the two-client sync, the real-loop A/B, the WebGPU contact sheet, blind legibility and WebGL2 parity. The fixed-route results below predate the change.
- **Type check and traveller tests (done):** `tsc --noEmit -p .` exits 0; `bun test tests/travellers.test.ts tests/travellerCast.test.ts` gives 13 pass, 0 fail.

### Fixed-route version (superseded)

These came from the earlier version: five travellers on fixed routes within 250 m of SPAWN. They are kept for the record and do not describe the current code.

**Contact sheet.** The five dresses read as five colours on the same body from 3.5 m behind: green with a wooden shield (Ashfen), yellow and brown with emberhide (Tallowmere), blue with a bonehide shield (Fernwhistle), red and yellow (Saltreach), purple with a lid shield (Rushcairn). Not checked: WebGL2 parity (the reference renders are blank white), whether the cuirass or jerkin reads as separate from the body, and motion (one instant per traveller).

**Blind legibility.** Packet in `bench/out/travellers-legibility/` (A–E). No independent reviewer scored it.

**Real-loop A/B.** `bench/play.ts` `runPlaySession`, first-person scripted walk, `renderer=webgpu`, four rounds with the arm order alternated (off then on, on then off). Means over the four rounds. Off: CPU 1.53 ms, 56.9 raf/s, 105.8 draws/s. On: CPU 1.50 ms, 56.8 raf/s, 105.3 draws/s. Paired on − off CPU per round: +0.063, +0.024, −0.025, −0.177 ms (mean −0.03 ms). Four pairs cannot resolve a difference that small. Whether travellers were in view during the walk was not checked.

**Two-client sync.** `bun bench/travellersSync.ts --base=http://localhost:3100 --seconds=30` against `node server.mjs`. Two headless WebGPU clients entered one world through the lobby. Largest clock gap 0.034 s; largest place gap between the clients 0.050 m; each client's places equal `poseAt` at its own clock (formula gap 0.000 m). Not tested: a third client, and pause or fast-forward across clients.

## Open

- **Compile budget:** a step costs about 5 ms when it compiles, not the 2 ms the budget suggests. Accept that, or spread compilation so each step stays under 2 ms.
- **Density:** if about 2 travellers on screen is too few, choose one of the levers above.
- **Outside this feature:** the horse grazing test is flaky because `src/lib/horse/horses.ts:92` uses `Math.random`. Seed it, or leave it.
