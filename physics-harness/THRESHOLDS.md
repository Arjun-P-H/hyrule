# Thresholds, fixed before any run

Written and committed before the first measurement, so the results cannot tilt them.
Engines under test: `jolt-physics` 1.1.1 and `@dimforge/rapier3d-compat` 0.21.0, single-threaded WASM, run in Node (V8, the engine Chrome uses) and Bun (JSC).
Ground truth for the land is the game's own `elevation(x, z, seed, 0)` (`src/lib/terrainMath.ts`), unmodified.

"Justified body count" is 100 moving bodies near the player (loose objects, one or two contraptions of about 20 parts, a few ragdolls of about 15 parts). The stress count is 1,000.

| # | Experiment | Pass | Ends the engine option if |
| :-- | :--- | :--- | :--- |
| G1 | Engine error at the sample points themselves (what the engine adds: storage precision) | p99 ≤ 2 mm, max ≤ 1 cm | p99 > 2 cm |
| G2 | Collider vs `elevation` at 10,000 random points per site, ground gentler than 45°, at the spacing the plan would use (0.25, 0.5 and 1 m tried) | p99 ≤ 2 cm, max ≤ 10 cm at some spacing ≤ 1 m | no spacing ≤ 1 m passes on any site |
| G3 | Engine-side cost to build and add one terrain tile, and to remove one (the part that cannot be spread over frames) | p99 ≤ 1 ms each | p99 > 4 ms |
| G4 | Sliding and rolling across the seam between two terrain tiles on level ground, 5 m/s | bump ≤ 1 cm, speed loss within 5 % of the same run on one tile | bump > 5 cm or the body stops |
| C1 | Free fall, 1 s at 22 m/s² | within g·dt·t/2 + 1 mm of ½gt² | outside twice that |
| C2 | Block on a slope, friction 0.5: holds at 20°, slides at 35° with a = g(sin θ − μ cos θ) | drift ≤ 1 cm in 5 s; acceleration within 5 % | slides at 20°, or acceleration off by > 20 % |
| C3 | Pendulum, 2 m, 5° swing | period within 1 % of 2π√(L/g) | off by > 5 % |
| C4 | Stack of 10 half-metre boxes, 10 s | top box within 2 cm of where it started, speed < 0.02 m/s | the stack falls |
| C5 | Sphere of 0.15 m at 80 m/s onto the terrain collider, continuous collision on | never below the ground | passes through |
| P1 | Step time, 100 bodies resting and tumbling on a terrain tile, 600 steps at 60 Hz | p99 ≤ 4 ms | p99 > 8 ms |
| P2 | Same with 1,000 bodies | reported; p99 ≤ 16.7 ms | p99 > 33 ms |
| P3 | Resting box 32 km from the origin: engine coordinates at 32 km vs coordinates relative to a nearby origin | origin-relative jitter ≤ 1 mm | origin-relative jitter > 1 cm |
| M1 | WASM memory after 2,000 terrain tile build/add/remove/destroy cycles | growth ≤ 1 MB | grows without bound |
| S1 | Save and restore the state of 100 bodies (rewind) | ≤ 1 ms each, restored state equal to saved | cannot restore |
| B1 | Download added (brotli), start-up time | reported; ≤ 1 MB, loaded after the first frame | > 3 MB |

Runs: each timing 5 times in separate processes; median and range reported. Seeds 193 (the game's default), 7 and 4242; the last two were not looked at while writing the harness.
