# Project: W(x, y) Infinite Procedural Terrain WebGL2 Browser Engine

## Architecture
The engine renders an infinite, continuous procedural world $W(x, y)$ purely in the browser using a hardware-accelerated WebGL2 raymarching pipeline with a double-precision TypeScript CPU twin (`terrainMath.ts`) sharing a single constants contract (`constants.ts`).

```
                              [WebGL2 Browser Game /game]
                                           │
                  ┌────────────────────────┴────────────────────────┐
                  ▼                                                 ▼
    [GPU WebGL2 Raymarching Pipeline]                     [TypeScript Math Twin]
      (demoShader.ts / WebGL2 Canvas)                    (src/lib/terrainMath.ts)
                  │                                                 │
   - Chunk-Local fp32 Evaluation                     - Global Double Precision fp64
   - Lipschitz-Corrected Adaptive Stepping           - Strict MurmurHash3 uint32
   - Dyadic Frequencies (n / 2^20)                   - Zero Seam Parity Guarantee
   - OKLab 5-Biome PBR Shading                       - Ground Clamp + Jump Momentum
   - Soft Shadows with 4×Δp Penumbra                 - Slope Sliding Gate (||∇E|| > 1.5)
   - Dynamic Preset + Auto Resolution Scaling        - Player Controller Loop (§31)
                  │                                                 │
                  ▼                                                 ▼
         [High-FPS View]                                   [PlayerController]
     (WebGLSync Fence Pacing)                             (WASD, Sprint, Jump,
                                                          Flight Mode, Mouse Look,
                                                          Respawn, Dynamic Settings)
```

## Feature Inventory
| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 1 | Pure Browser WebGL2 Engine | Fullscreen procedural terrain raymarching at `/game` with zero desktop/engine dependencies | DONE |
| 2 | Strict Procedural Math Engine $E(x, z)$ | Exact $E(x, z)$ with dyadic frequencies ($n/2^{20}$), 9 macro + 5 ridged octaves, Voronoi valleys, crescent dunes, Zonai anomalies | DONE |
| 3 | TypeScript CPU Twin | Double-precision `terrainMath.ts` implementing MurmurHash3, C² quintic noise, Worley edge, and Lipschitz stepper | DONE |
| 4 | Single-Source GLSL Raymarching | `demoShader.ts` interpolates constants and biome anchors directly from `constants.ts` | DONE |
| 5 | OKLab Biome Shading & Atmosphere | 5 OKLab biome RBF anchors, sun directional lighting, soft shadows, sky atmosphere, and water plane | DONE |
| 6 | Toroidal Floating Origin | Double-precision chunk origin rebasing at $8192\text{ m}$ ($2^{13}$) with dyadic frequencies preventing vertex jitter | DONE |
| 7 | First-Person Locomotion & Flight Controller | Jump-preserving ground clamp, slope sliding ($>56.3^\circ$), WASD movement, sprint boost, fly mode toggle | DONE |
| 8 | In-Browser Engine Settings & Controls | Dynamic FOV (60°–90°), mouse look sensitivity, flight speed multiplier (1x–3x), seed randomizer, respawn hotkey (`R`) | DONE |
| 9 | Automated Test Suite | `tests/terrainMath.test.ts` validating MurmurHash3, dyadic frequencies, quintic interpolation, noise bounds, $E(x, z)$, physics, and shader parity | DONE |
| 10| Launcher Script | `play.command` ensures dependencies, starts local server if needed, and opens `http://localhost:3000/game` | DONE |

## Code Layout
- `src/app/page.tsx`: Static Server Component spec console with bundled source viewer
- `src/app/game/page.tsx`: Fullscreen browser game page, controls HUD, settings popover
- `src/components/terrain/TerrainConsole.tsx`: Interactive Hero & Live Demo client island
- `src/components/terrain/TerrainDemo.tsx`: Interactive WebGL2 canvas for the spec console
- `src/components/terrain/HillshadePanel.tsx`: 2D relief mapper driven by the CPU math engine
- `src/components/terrain/WorkedExample.tsx`: Worked numerical example table for §30 Lipschitz raymarching
- `src/components/terrain/SeedControl.tsx` & `PresetSelector.tsx`: Shared seed and quality preset controls
- `src/components/terrain/demoShader.ts`: WebGL2 / GLSL ES 3.00 procedural terrain raymarching shader
- `src/components/FileBrowser.tsx`: Client code browser receiving build-time source entries via `src/lib/sourceFiles.ts`
- `src/lib/engine/useTerrainEngine.ts`: Headless WebGL2 engine hook coordinating `webglProgram.ts` and `inputController.ts`
- `src/lib/engine/useSeedState.ts`: Unified seed parsing and randomization state hook
- `src/lib/terrainMath.ts`: TypeScript procedural mathematics, $E(x, z)$, climate, raymarcher, and player physics
- `src/lib/constants.ts`: Single source of truth for mathematical constants, dyadic frequencies, physics, and quality presets
- `play.command`: Double-clickable macOS launcher for opening the browser game
- `tests/terrainMath.test.ts`: Automated test suite runnable via `bun test`

## Verification Commands
```bash
bun test            # Run unit, invariance & shader parity test suite
bun run lint        # Run ESLint across Next.js and TypeScript sources
bunx tsc --noEmit   # Run strict TypeScript typecheck
bun run build       # Build standalone production bundle
bun run start       # Serve production standalone server on :3000
```
