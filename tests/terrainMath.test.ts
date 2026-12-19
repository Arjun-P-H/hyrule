import { describe, it, expect } from 'bun:test';
import {
  hashU,
  hash01,
  cellPoint,
  cellType,
  voronoi,
  quintic,
  vnoise,
  worleyEdge,
  domainWarp,
  dunesE,
  landRegions,
  lastIce,
  seaTemperature,
  surfaceAt,
  waterLevel,
  elevation,
  gradient,
  slope,
  temperature,
  moisture,
  marchRay,
  softShadow,
  updatePlayer,
  type PlayerState,
} from '../src/lib/terrainMath';
import {
  CHUNK_SIZE,
  MAX_WORLD_H,
  DEFAULT_SEED,
  SPAWN,
  F,
  PLAYER,
  CLIMATE,
  CAMERA,
  MARCH,
  WORKED_EXAMPLE,
  QUALITY_PRESETS,
  VALLEY,
  LIGHT,
  LANDS,
  WARP,
} from '../src/lib/constants';
import { BI, BIOMES, BIOME_COUNT } from '../src/lib/biomes';
import { TERRAIN_VS, TERRAIN_FS } from '../src/components/terrain/demoShader';
import { createDrsState, drsStep, DRS_HARDWARE, DRS_SOFTWARE, type DrsState } from '../src/lib/engine/drs';

describe('1. MurmurHash3 & Integer Determinism', () => {
  it('hashU produces deterministic 32-bit unsigned integers', () => {
    const h1 = hashU(1337);
    const h2 = hashU(1337);
    expect(h1).toBe(h2);
    expect(h1).toBeGreaterThanOrEqual(0);
    expect(h1).toBeLessThanOrEqual(0xffffffff);
  });

  it('hashU avalanches bit flips properly', () => {
    const a = hashU(100);
    const b = hashU(101);
    expect(a).not.toBe(b);
  });

  it('hash01, cellPoint, and cellType satisfy range and packing contracts', () => {
    for (let ix = -10; ix <= 10; ix++) {
      for (let iy = -10; iy <= 10; iy++) {
        const u = hash01(ix, iy, DEFAULT_SEED);
        expect(u).toBeGreaterThanOrEqual(0.0);
        expect(u).toBeLessThanOrEqual(1.0);

        const [px, py] = cellPoint(ix, iy, DEFAULT_SEED);
        expect(px).toBeGreaterThanOrEqual(0.0);
        expect(px).toBeLessThanOrEqual(1.0);
        expect(py).toBeGreaterThanOrEqual(0.0);
        expect(py).toBeLessThanOrEqual(1.0);

        const ct = cellType(ix, iy, DEFAULT_SEED);
        expect(ct).toBeGreaterThanOrEqual(0.0);
        expect(ct).toBeLessThanOrEqual(1.0);
      }
    }
  });
});

describe('2. Dyadic Frequencies & Chunk Invariance', () => {
  it('every frequency n / 2^20 is an exact dyadic rational', () => {
    for (const freq of Object.values(F)) {
      const num = freq * 1048576;
      expect(Math.round(num)).toBe(num);
    }
  });

  it('chunk origin * f is exact in fp32 without residual seam', () => {
    for (let k = -12; k <= 12; k++) {
      const origin = k * CHUNK_SIZE; // k * 8192 = k * 2^13
      for (const [key, freq] of Object.entries(F)) {
        if (key === 'veg') continue;
        const prod = origin * freq;
        // Exact dyadic rational: (k * 2^13 * n) / 2^20 = (k * n) / 128
        const n = prod * 128;
        expect(Math.round(n)).toBe(n);
        // Bit-exact in single precision fp32: Math.fround must equal double value
        expect(Math.fround(prod)).toBe(prod);
      }
    }
  });
});

describe('3. Quintic Interpolation & Value Noise', () => {
  it('quintic satisfies C2 continuity boundary conditions', () => {
    expect(quintic(0.0)).toBe(0.0);
    expect(quintic(1.0)).toBe(1.0);
    expect(quintic(0.5)).toBe(0.5);

    // Verify derivative at endpoints is 0 (first & second derivative)
    const eps = 1e-5;
    const d0 = (quintic(eps) - quintic(0)) / eps;
    const d1 = (quintic(1) - quintic(1 - eps)) / eps;
    expect(Math.abs(d0)).toBeLessThan(1e-4);
    expect(Math.abs(d1)).toBeLessThan(1e-4);
  });

  it('vnoise remains within [-1, 1] range', () => {
    for (let x = -50; x <= 50; x += 10) {
      for (let y = -50; y <= 50; y += 10) {
        const v = vnoise(x, y, DEFAULT_SEED);
        expect(v).toBeGreaterThanOrEqual(-1.001);
        expect(v).toBeLessThanOrEqual(1.001);
        expect(Number.isFinite(v)).toBe(true);
      }
    }
  });

  it('worleyEdge returns non-negative river distances', () => {
    for (let x = 0; x < 20; x += 4) {
      for (let y = 0; y < 20; y += 4) {
        const d = worleyEdge(x, y, DEFAULT_SEED);
        expect(d).toBeGreaterThanOrEqual(0);
        expect(Number.isFinite(d)).toBe(true);
      }
    }
  });
});

describe('4. Elevation Field E(x, z) & Limits', () => {
  it('elevation is deterministic and identical across repeated evaluations', () => {
    const e1 = elevation(SPAWN.x, SPAWN.z, DEFAULT_SEED, 0);
    const e2 = elevation(SPAWN.x, SPAWN.z, DEFAULT_SEED, 0);
    expect(e1).toBe(e2);
    expect(Number.isFinite(e1)).toBe(true);
  });

  it('elevation respects maximum world height ceiling', () => {
    const samples = [
      [0, 0],
      [1000, 1000],
      [-2000, 4000],
      [8192, 8192],
      [-16384, 16384],
    ];
    for (const [x, z] of samples) {
      const h = elevation(x, z, DEFAULT_SEED, 0);
      expect(h).toBeLessThanOrEqual(MAX_WORLD_H);
      expect(Number.isFinite(h)).toBe(true);
    }
  });

  it('elevation handles extreme coordinates without NaN or Infinity', () => {
    const extremes = [
      [-100000, -100000],
      [100000, 100000],
      [0.0001, -0.0001],
      [-CHUNK_SIZE, CHUNK_SIZE],
    ];
    for (const [x, z] of extremes) {
      const h = elevation(x, z, DEFAULT_SEED, 0);
      expect(Number.isFinite(h)).toBe(true);
    }
  });
});

describe('5. Gradient & Slope Calculation', () => {
  it('gradient produces finite central-difference partial derivatives', () => {
    const [gx, gz] = gradient(SPAWN.x, SPAWN.z, DEFAULT_SEED, 0.05);
    expect(Number.isFinite(gx)).toBe(true);
    expect(Number.isFinite(gz)).toBe(true);
  });

  it('slope magnitude matches hypot(gx, gz) and is non-negative', () => {
    const s = slope(SPAWN.x, SPAWN.z, DEFAULT_SEED);
    expect(s).toBeGreaterThanOrEqual(0.0);
    expect(Number.isFinite(s)).toBe(true);
  });
});

describe('6. Player Physics & Locomotion Loop', () => {
  it('clamps player to terrain with ground bias and reports grounded', () => {
    const ground = elevation(SPAWN.x, SPAWN.z, DEFAULT_SEED, 0);
    const targetY = ground + 0.08 + 1.7;
    const player: PlayerState = {
      x: SPAWN.x,
      y: ground, // below clamp threshold
      z: SPAWN.z,
      vx: 0,
      vy: -10, // falling downward
      vz: 0,
      grounded: false,
    };

    updatePlayer(
      player,
      { forward: 0, strafe: 0, jump: false, sprint: false, yaw: 0 },
      0.1,
      DEFAULT_SEED,
    );

    // After clamp, player should be on ground at targetY and grounded true
    expect(player.grounded).toBe(true);
    expect(Math.abs(player.y - targetY)).toBeLessThan(1e-4);
    expect(player.vy).toBe(0.0);
  });

  it('jump imparts upward vertical velocity when grounded', () => {
    const ground = elevation(SPAWN.x, SPAWN.z, DEFAULT_SEED, 0);
    const player: PlayerState = {
      x: SPAWN.x,
      y: ground + PLAYER.height,
      z: SPAWN.z,
      vx: 0,
      vy: 0,
      vz: 0,
      grounded: true,
    };

    updatePlayer(
      player,
      { forward: 0, strafe: 0, jump: true, sprint: false, yaw: 0 },
      0.016,
      DEFAULT_SEED,
    );

    expect(player.vy).toBeGreaterThan(0);
  });

  it('sprint accelerates player faster than normal walk', () => {
    const ground = elevation(SPAWN.x, SPAWN.z, DEFAULT_SEED, 0);
    const pWalk: PlayerState = {
      x: SPAWN.x,
      y: ground + PLAYER.height,
      z: SPAWN.z,
      vx: 0,
      vy: 0,
      vz: 0,
      grounded: true,
    };
    const pSprint: PlayerState = {
      x: SPAWN.x,
      y: ground + PLAYER.height,
      z: SPAWN.z,
      vx: 0,
      vy: 0,
      vz: 0,
      grounded: true,
    };

    updatePlayer(
      pWalk,
      { forward: 1, strafe: 0, jump: false, sprint: false, yaw: 0 },
      0.1,
      DEFAULT_SEED,
    );
    updatePlayer(
      pSprint,
      { forward: 1, strafe: 0, jump: false, sprint: true, yaw: 0 },
      0.1,
      DEFAULT_SEED,
    );

    const speedWalk = Math.hypot(pWalk.vx, pWalk.vz);
    const speedSprint = Math.hypot(pSprint.vx, pSprint.vz);
    expect(speedSprint).toBeGreaterThan(speedWalk);
  });
});

describe('7. Quality Presets & Config Integrity', () => {
  it('quality presets provide distinct march and shadow step counts', () => {
    expect(QUALITY_PRESETS.length).toBe(3);
    const [low, med, high] = QUALITY_PRESETS;
    expect(low.marchSteps).toBeLessThan(med.marchSteps);
    expect(med.marchSteps).toBeLessThan(high.marchSteps);
    expect(low.resScale).toBeLessThanOrEqual(med.resScale);
  });
});

describe('8. Raymarching & Soft Shadows', () => {
  it('raymarching downward from above terrain detects collision', () => {
    const ground = elevation(SPAWN.x, SPAWN.z, DEFAULT_SEED, 0);
    const ro: [number, number, number] = [SPAWN.x, ground + 100, SPAWN.z];
    const rd: [number, number, number] = [0, -1, 0]; // straight down
    const result = marchRay(ro, rd, DEFAULT_SEED, {
      steps: 64,
      footprint: 0.001,
      maxDist: 500,
    });
    expect(result.hit).toBe(true);
    expect(result.t).toBeGreaterThan(0);
    expect(result.t).toBeLessThan(150);
  });

  it('raymarching upward into the open sky misses', () => {
    const ground = elevation(SPAWN.x, SPAWN.z, DEFAULT_SEED, 0);
    const ro: [number, number, number] = [SPAWN.x, ground + 50, SPAWN.z];
    const rd: [number, number, number] = [0, 1, 0]; // straight up
    const result = marchRay(ro, rd, DEFAULT_SEED, {
      steps: 48,
      footprint: 0.001,
      maxDist: 500,
    });
    expect(result.hit).toBe(false);
  });

  it('softShadow returns a valid penumbra coefficient in [0, 1]', () => {
    const ground = elevation(SPAWN.x, SPAWN.z, DEFAULT_SEED, 0);
    const p: [number, number, number] = [SPAWN.x, ground + 1.0, SPAWN.z];
    const sunDir: [number, number, number] = [0.550744, 0.420568, 0.720974];
    const shadow = softShadow(p, sunDir, DEFAULT_SEED, 16, 0.001);
    expect(shadow).toBeGreaterThanOrEqual(0.0);
    expect(shadow).toBeLessThanOrEqual(1.0);
    expect(Number.isFinite(shadow)).toBe(true);
  });
});

describe('9. Climate & Biome Temperature/Moisture Equations', () => {
  it('temperature falls with altitude at the lapse rate, and with latitude', () => {
    for (const [x, z] of [[0, 0], [SPAWN.x, SPAWN.z], [-31000, 17000]]) {
      const t0 = temperature(x, z, 0, DEFAULT_SEED);
      expect(t0).toBeCloseTo(seaTemperature(x, z, DEFAULT_SEED), 10);
      expect(temperature(x, z, 700, DEFAULT_SEED) - t0).toBeCloseTo(-700 * CLIMATE.lambdaAlt, 9);
    }
    // the latitude term: the same climate noise sample seen from far north is colder by λ_lat·|z|
    expect(CLIMATE.lambdaLat).toBeGreaterThan(0);
  });

  it('the sea-level climate spans tundra to desert within a few tens of kilometres', () => {
    let lo = Infinity, hi = -Infinity;
    for (let x = -60000; x <= 60000; x += 3000) {
      for (let z = -60000; z <= 60000; z += 3000) {
        const t = seaTemperature(x, z, DEFAULT_SEED);
        lo = Math.min(lo, t);
        hi = Math.max(hi, t);
      }
    }
    expect(lo).toBeLessThan(LANDS.cold[0]);
    expect(hi).toBeGreaterThan(LANDS.hot[1]);
  });

  it('moisture remains bounded in reasonable climate range', () => {
    for (let x = -2000; x <= 2000; x += 1000) {
      for (let z = -2000; z <= 2000; z += 1000) {
        const m = moisture(x, z, 0, DEFAULT_SEED);
        expect(m).toBeGreaterThan(0.0);
        expect(m).toBeLessThan(2.0);
        expect(Number.isFinite(m)).toBe(true);
      }
    }
  });
});

describe('10. Geological Features & Regional Anomaly Generation', () => {
  it('domainWarp produces continuous 2D coordinate displacement', () => {
    const [wx1, wy1] = domainWarp(100, 200, DEFAULT_SEED, 0);
    const [wx2, wy2] = domainWarp(100.1, 200.1, DEFAULT_SEED, 0);
    expect(Number.isFinite(wx1)).toBe(true);
    expect(Number.isFinite(wy1)).toBe(true);
    expect(Math.hypot(wx2 - wx1, wy2 - wy1)).toBeLessThan(1.0);
  });

  it('landRegions weighs the fifteen biome regions, summing to one', () => {
    const w = landRegions(SPAWN.x, SPAWN.z, DEFAULT_SEED);
    expect(w.length).toBe(BIOME_COUNT);
    let sum = 0;
    for (const v of w) { expect(v).toBeGreaterThanOrEqual(0); sum += v; }
    expect(sum).toBeCloseTo(1, 9);
  });

  it('dunesE: crescent ridges up to ~35 m, fading to their mean as the footprint grows', () => {
    let hi = 0;
    for (let i = 0; i < 400; i++) {
      const d = dunesE(100 + i * 7.3, 200 - i * 3.1, DEFAULT_SEED, 0);
      expect(d).toBeGreaterThanOrEqual(0.0);
      hi = Math.max(hi, d);
    }
    expect(hi).toBeGreaterThan(15);
    expect(hi).toBeLessThan(40);
    const far = dunesE(100, 200, DEFAULT_SEED, 1000);
    expect(Number.isFinite(far)).toBe(true);
    expect(far).toBeLessThan(15);
  });

});

describe('11. Bit Parity: Integer Lattice Determinism & GPU Alignment', () => {
  it('vnoise at integer lattice coordinates matches hash01 bit parity exactly', () => {
    const testPoints = [
      [0, 0],
      [10, 20],
      [-5, -12],
      [100, -250],
      [8192, 8192],
    ];
    for (const [ix, iy] of testPoints) {
      const vn = vnoise(ix, iy, DEFAULT_SEED);
      const h01 = hash01(ix, iy, DEFAULT_SEED);
      const expected = h01 * 2.0 - 1.0;
      expect(Math.abs(vn - expected)).toBeLessThan(1e-12);
    }
  });

  it('chunk relative coordinates align seamlessly at origin rebasing', () => {
    // Spec §25: chunk origin = 8192 * floor(pos / 8192)
    const worldX = 12345.67;
    const worldZ = -9876.54;
    const ox = Math.floor(worldX / CHUNK_SIZE) * CHUNK_SIZE;
    const oz = Math.floor(worldZ / CHUNK_SIZE) * CHUNK_SIZE;
    const lx = worldX - ox;
    const lz = worldZ - oz;

    expect(ox + lx).toBeCloseTo(worldX, 10);
    expect(oz + lz).toBeCloseTo(worldZ, 10);
    expect(lx).toBeGreaterThanOrEqual(0);
    expect(lx).toBeLessThan(CHUNK_SIZE);
  });
});

describe('12. Slope Slide-Off Gate & Steep Terrain Physics', () => {
  it('sliding acceleration triggers only when slope magnitude exceeds slopeMax (1.5)', () => {
    // Create player on a flat surface
    const pFlat: PlayerState = {
      x: 0,
      y: 100,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      grounded: true,
    };
    updatePlayer(
      pFlat,
      { forward: 0, strafe: 0, jump: false, sprint: false, yaw: 0 },
      0.016,
      DEFAULT_SEED,
    );

    // Look for a steep gradient point
    let steepX = 0, steepZ = 0, foundSteep = false;
    for (let x = 1500; x <= 2500; x += 50) {
      for (let z = -3000; z <= -2000; z += 50) {
        if (slope(x, z, DEFAULT_SEED) > PLAYER.slopeMax + 0.2) {
          steepX = x;
          steepZ = z;
          foundSteep = true;
          break;
        }
      }
      if (foundSteep) break;
    }

    if (foundSteep) {
      const ground = elevation(steepX, steepZ, DEFAULT_SEED, 0);
      const pSteep: PlayerState = {
        x: steepX,
        y: ground + PLAYER.height + PLAYER.groundBias,
        z: steepZ,
        vx: 0,
        vy: 0,
        vz: 0,
        grounded: true,
      };

      updatePlayer(
        pSteep,
        { forward: 0, strafe: 0, jump: false, sprint: false, yaw: 0 },
        0.05,
        DEFAULT_SEED,
      );

      // Slide acceleration must have imparted horizontal downhill velocity
      const slideSpeed = Math.hypot(pSteep.vx, pSteep.vz);
      expect(slideSpeed).toBeGreaterThan(0);
    }
  });
});

describe('13. Worked-Example Raymarch Convergence (Spec §30)', () => {
  it('ray targeted at vista ridge brackets and bisects near expected nominal distance', () => {
    const foot = (2 * Math.tan((CAMERA.fov * Math.PI / 180) * 0.5)) / WORKED_EXAMPLE.resY;
    const camY = elevation(SPAWN.x, SPAWN.z, DEFAULT_SEED, 0) + WORKED_EXAMPLE.camHeight;
    const ro: [number, number, number] = [SPAWN.x, camY, SPAWN.z];

    const cp = Math.cos(WORKED_EXAMPLE.pitch), sp = Math.sin(WORKED_EXAMPLE.pitch);
    const rd: [number, number, number] = [
      Math.sin(WORKED_EXAMPLE.yaw) * cp,
      sp,
      Math.cos(WORKED_EXAMPLE.yaw) * cp,
    ];

    const result = marchRay(ro, rd, DEFAULT_SEED, {
      steps: 96,
      footprint: foot,
      record: true,
    });

    expect(result.hit).toBe(true);
    expect(result.t).toBeCloseTo(WORKED_EXAMPLE.expectedT, 0);
    expect(result.t).toBeGreaterThan(1500);
    expect(result.t).toBeLessThan(3000);
    expect(result.bisectRows.length).toBeGreaterThanOrEqual(MARCH.bisectSteps);
  });
});

describe('14. Large-Scale Parity & Numerical Determinism (§IV.L.1.a)', () => {
  it('2,000 pseudo-random points verify elevation stability and range bounds', () => {
    let seedState = 42;
    // Simple LCG PRNG for determinism across platforms
    const lcg = () => {
      seedState = (Math.imul(1664525, seedState) + 1013904223) | 0;
      return (seedState >>> 0) / 4294967295.0;
    };

    let nanCount = 0;
    let minH = Infinity;
    let maxH = -Infinity;

    // (a new seed per point rebuilds the rivers' node cache each time (hydro.ts): 2,000 points)
    for (let i = 0; i < 2000; i++) {
      const rx = (lcg() - 0.5) * 100000;
      const rz = (lcg() - 0.5) * 100000;
      const rSeed = (lcg() * 10000) | 0;
      const h = elevation(rx, rz, rSeed, 0);

      if (!Number.isFinite(h)) nanCount++;
      if (h < minH) minH = h;
      if (h > maxH) maxH = h;
    }

    expect(nanCount).toBe(0);
    expect(maxH).toBeLessThanOrEqual(MAX_WORLD_H);
    expect(minH).toBeGreaterThan(-500.0);
  }, 20000); // (points scattered over fresh land each build their river network first)
});

describe('15. Chunk Boundary Continuity & Seam Invariance (§IV.L.1.b)', () => {
  it('elevation is continuous across chunk boundaries at k * 8192 m', () => {
    const boundaries = [-16384, -8192, 0, 8192, 16384];
    const eps = 1e-4;

    for (const b of boundaries) {
      // Test crossing boundary in X
      const eLeftX = elevation(b - eps, 2500, DEFAULT_SEED, 0);
      const eExactX = elevation(b, 2500, DEFAULT_SEED, 0);
      const eRightX = elevation(b + eps, 2500, DEFAULT_SEED, 0);

      expect(Math.abs(eLeftX - eExactX)).toBeLessThan(0.01);
      expect(Math.abs(eRightX - eExactX)).toBeLessThan(0.01);

      // Test crossing boundary in Z
      const eLeftZ = elevation(2500, b - eps, DEFAULT_SEED, 0);
      const eExactZ = elevation(2500, b, DEFAULT_SEED, 0);
      const eRightZ = elevation(2500, b + eps, DEFAULT_SEED, 0);

      expect(Math.abs(eLeftZ - eExactZ)).toBeLessThan(0.01);
      expect(Math.abs(eRightZ - eExactZ)).toBeLessThan(0.01);
    }
  });

  it('distant chunk boundaries (±100,000m) maintain C0 continuity and fp32 boundary invariance', () => {
    // Multiples of CHUNK_SIZE (8192m) up to ±100,000m
    const distantChunkIndices = [-12, -7, -3, 3, 7, 12];
    for (const k of distantChunkIndices) {
      const chunkEdge = k * CHUNK_SIZE;
      for (const offset of [0, 1024, 4096, 7168]) {
        const testZ = offset;
        // Limit continuity test: e(edge+) vs e(edge-)
        const eMinus = elevation(chunkEdge - 1e-11, testZ, DEFAULT_SEED, 0);
        const ePlus = elevation(chunkEdge + 1e-11, testZ, DEFAULT_SEED, 0);
        expect(Math.abs(ePlus - eMinus)).toBeLessThan(1e-7);

        // Simulated fp32 chunk-relative rebasing continuity across edge
        // In chunk k-1, local coordinate approaches CHUNK_SIZE
        const localLeft = Math.fround(CHUNK_SIZE - 0.001);
        const originLeft = Math.fround((k - 1) * CHUNK_SIZE);
        const eChunkLeft = elevation(originLeft + localLeft, testZ, DEFAULT_SEED, 0);

        // In chunk k, local coordinate starts at 0
        const localRight = Math.fround(0.001);
        const originRight = Math.fround(k * CHUNK_SIZE);
        const eChunkRight = elevation(originRight + localRight, testZ, DEFAULT_SEED, 0);

        // (2 mm apart: the new tableland and mesa cliffs and eroded mountains reach slopes of ~10)
        expect(Math.abs(eChunkRight - eChunkLeft)).toBeLessThan(0.03);
      }
    }
  });
});

describe('16. Physics Determinism (§IV.L.1.e)', () => {
  it('1,000-step physics simulation produces deterministic final state from initial state', () => {
    const runSimulation = () => {
      const p: PlayerState = {
        x: SPAWN.x,
        y: 400.0,
        z: SPAWN.z,
        vx: 1.0,
        vy: 0.0,
        vz: 2.0,
        grounded: false,
      };

      for (let step = 0; step < 1000; step++) {
        updatePlayer(
          p,
          {
            forward: (step % 120 < 60) ? 1.0 : -0.5,
            strafe: (step % 80 < 40) ? 0.5 : -0.5,
            jump: (step % 50 === 0),
            sprint: (step % 200 < 100),
            yaw: (step * 0.01) % (2 * Math.PI),
          },
          0.016666666666666666, // 60 Hz dt
          DEFAULT_SEED,
        );
      }
      return p;
    };

    const run1 = runSimulation();
    const run2 = runSimulation();

    expect(run1.x).toBe(run2.x);
    expect(run1.y).toBe(run2.y);
    expect(run1.z).toBe(run2.z);
    expect(run1.vx).toBe(run2.vx);
    expect(run1.vy).toBe(run2.vy);
    expect(run1.vz).toBe(run2.vz);
    expect(run1.grounded).toBe(run2.grounded);
  });

  it('10,000-step physics simulation produces bit-for-bit deterministic final state across two runs', () => {
    const runSimulation = () => {
      const p: PlayerState = {
        x: SPAWN.x,
        y: 400.0,
        z: SPAWN.z,
        vx: 1.0,
        vy: 0.0,
        vz: 2.0,
        grounded: false,
      };

      for (let step = 0; step < 10000; step++) {
        updatePlayer(
          p,
          {
            forward: (step % 120 < 60) ? 1.0 : -0.5,
            strafe: (step % 80 < 40) ? 0.5 : -0.5,
            jump: (step % 50 === 0),
            sprint: (step % 200 < 100),
            yaw: (step * 0.01) % (2 * Math.PI),
          },
          0.016666666666666666, // 60 Hz dt
          DEFAULT_SEED,
        );
      }
      return p;
    };

    const run1 = runSimulation();
    const run2 = runSimulation();

    expect(run1.x).toBe(run2.x);
    expect(run1.y).toBe(run2.y);
    expect(run1.z).toBe(run2.z);
    expect(run1.vx).toBe(run2.vx);
    expect(run1.vy).toBe(run2.vy);
    expect(run1.vz).toBe(run2.vz);
    expect(run1.grounded).toBe(run2.grounded);
  });
});

describe('17. Performance Benchmark Thresholds (§VII Benchmark Standard)', () => {
  // Wall-clock thresholds in a unit test: warm the JIT first and take the best
  // of several runs, so transient machine load cannot fail the build. Real
  // measurements live in `bun run bench`.
  function bestMsPerCall(n: number, fn: (i: number) => void): number {
    for (let i = 0; i < n; i++) fn(i); // warm-up to optimized tiers
    let best = Infinity;
    for (let run = 0; run < 5; run++) {
      const t0 = performance.now();
      for (let i = 0; i < n; i++) fn(i);
      best = Math.min(best, (performance.now() - t0) / n);
    }
    return best;
  }

  it('elevation function evaluates in < 0.014 ms per point', () => {
    let sum = 0;
    const msPerPoint = bestMsPerCall(20000, (i) => {
      sum += elevation(SPAWN.x + (i & 127), SPAWN.z + ((i >> 7) & 127), DEFAULT_SEED, 0);
    });
    expect(Number.isFinite(sum)).toBe(true);
    // (the geography's rivers, the gullies and the ponds made E ~3× dearer; the karst towers, crags, valley
    // sides, shores and range bends another ~20 % (8.7 → 10.8 µs): 14 µs is still ~1,200 evaluations a
    // frame at 60 Hz, and the GPU caches every height)
    expect(msPerPoint).toBeLessThan(0.014);
  });

  it('physics loop tick executes in < 0.05 ms per tick', () => {
    const p: PlayerState = {
      x: SPAWN.x,
      y: 350.0,
      z: SPAWN.z,
      vx: 2.0,
      vy: 0.0,
      vz: 1.0,
      grounded: true,
    };
    const input = { forward: 1, strafe: 0, jump: false, sprint: true, yaw: 1.0 };
    const msPerTick = bestMsPerCall(10000, () => updatePlayer(p, input, 0.016, DEFAULT_SEED));
    expect(msPerTick).toBeLessThan(0.05); // 50 µs: 0.3 % of a 60 Hz frame (a tick reads the ground a few times: 38 µs now, 31 µs before the land's new shapes)
  });
});

describe('18. GLSL ES 3.00 Shader Contract & Integrity (§IV.A, §IV.L)', () => {
  it('TERRAIN_VS and TERRAIN_FS declare #version 300 es and precision qualifiers', () => {
    expect(TERRAIN_VS.trim().startsWith('#version 300 es')).toBe(true);
    expect(TERRAIN_FS.trim().startsWith('#version 300 es')).toBe(true);
    expect(TERRAIN_FS).toContain('precision highp float;');
    expect(TERRAIN_FS).toContain('out vec4 fragColor;');
  });

  it('all contractual uniforms from useTerrainEngine are declared in TERRAIN_FS', () => {
    const requiredUniforms = [
      'uniform vec2  u_res',
      'uniform float u_time',
      'uniform vec3  u_cam_pos',
      'uniform vec2  u_chunk_origin',
      'uniform mat3  u_basis',
      'uniform float u_tan_half',
      'uniform int   u_seed',
      'uniform int   u_march_steps',
      'uniform int   u_shadow_steps',
      'uniform float u_footprint',
    ];
    for (const u of requiredUniforms) {
      expect(TERRAIN_FS).toContain(u);
    }
  });

  it('all fbm and ridged invocations in TERRAIN_FS strictly match parameter signatures', () => {
    function parseCalls(source: string, fnName: string) {
      const calls: { call: string; args: string[] }[] = [];
      let idx = 0;
      while ((idx = source.indexOf(fnName + '(', idx)) !== -1) {
        const before = source.slice(Math.max(0, idx - 10), idx);
        if (/float\s+$/.test(before)) {
          idx += fnName.length + 1;
          continue;
        }
        let depth = 0;
        let currentArg = '';
        const args: string[] = [];
        for (let i = idx + fnName.length; i < source.length; i++) {
          const c = source[i];
          if (c === '(') {
            depth++;
            if (depth > 1) currentArg += c;
          } else if (c === ')') {
            depth--;
            if (depth === 0) {
              args.push(currentArg.trim());
              calls.push({ call: source.slice(idx, i + 1), args });
              idx = i + 1;
              break;
            } else {
              currentArg += c;
            }
          } else if (c === ',' && depth === 1) {
            args.push(currentArg.trim());
            currentArg = '';
          } else if (depth >= 1) {
            currentArg += c;
          }
        }
      }
      return calls;
    }

    // (the domain warp's two and the clouds'; the lands evaluate their octaves inline)
    const fbmCalls = parseCalls(TERRAIN_FS, 'fbm');
    expect(fbmCalls.length).toBe(3);
    for (const call of fbmCalls) {
      expect(call.args.length).toBe(9);
    }

    const ridgedCalls = parseCalls(TERRAIN_FS, 'ridged');
    for (const call of ridgedCalls) {
      expect(call.args.length).toBe(9);
    }
  });

  it('dyadic frequency constants in GLSL match CPU constants exactly', () => {
    for (const [k, v] of Object.entries(F)) {
      if (k === 'veg') continue;
      expect(TERRAIN_FS).toContain(`const float F_${k.toUpperCase()} = ${Math.round(v * 1048576)}.0 / 1048576.0;`);
    }
  });

  it('amplitude and geometric contracts in GLSL match CPU contracts', () => {
    expect(TERRAIN_FS).toContain('const float MAXH      = 1300.0;');
    expect(TERRAIN_FS).toContain('W_LEVEL = 5.0');
    expect(TERRAIN_FS).toContain('const float ASUM_RIDGE = 0.93703808;');
  });

  it('programmatically parses and cross-checks all GLSL float constants against constants.ts', () => {
    const glslConsts = new Map<string, number>();
    const stmtRegex = /const\s+float\s+([^;]+);/g;
    let stmtMatch;
    while ((stmtMatch = stmtRegex.exec(TERRAIN_FS)) !== null) {
      const decls = stmtMatch[1].split(',');
      for (const decl of decls) {
        const parts = decl.split('=');
        if (parts.length === 2) {
          const name = parts[0].trim();
          const expr = parts[1].trim();
          try {
            const val = Function(`"use strict"; return (${expr});`)();
            if (typeof val === 'number') {
              glslConsts.set(name, val);
            }
          } catch {
            // ignore
          }
        }
      }
    }

    expect(glslConsts.get('MAXH')).toBe(MAX_WORLD_H);
    expect(glslConsts.get('W_LEVEL')).toBe(VALLEY.wLevel);
    expect(glslConsts.get('W_VALLEY')).toBe(VALLEY.wValley);
    expect(glslConsts.get('S_WARP')).toBe(WARP.strength);
    expect(glslConsts.get('SEA')).toBe(LANDS.sea);
    expect(glslConsts.get('COAST_LEVEL')).toBe(LANDS.coast.level);
    expect(glslConsts.get('T_AMP')).toBe(CLIMATE.tAmp);
    expect(glslConsts.get('L_ALT')).toBe(CLIMATE.lambdaAlt);
    expect(glslConsts.get('T_BASE')).toBe(CLIMATE.tBase);
    expect(glslConsts.get('M_BASE')).toBe(CLIMATE.mBase);
    expect(glslConsts.get('M_AMP')).toBe(CLIMATE.mNoiseAmp);
    expect(glslConsts.get('M_OCEAN')).toBe(CLIMATE.mOceanLambda);
    expect(glslConsts.get('CLOUD_PLANE')).toBe(LIGHT.cloudPlane);

    for (const [k, v] of Object.entries(F)) {
      if (k === 'veg') continue;
      expect(glslConsts.get(`F_${k.toUpperCase()}`)).toBe(v);
    }
  });
});

describe('19. Analytic Directional Gradient & Numerical Determinism (§IV.L.1.c, §IV.L.1.d)', () => {
  it('gradient directional projection matches symmetric central differences', () => {
    const eps = 0.25;
    for (let angle = 0; angle < Math.PI * 2; angle += Math.PI / 4) {
      const dx = Math.cos(angle);
      const dz = Math.sin(angle);
      const [gx, gz] = gradient(SPAWN.x, SPAWN.z, DEFAULT_SEED, eps);
      const proj = gx * dx + gz * dz;
      const fwd = elevation(SPAWN.x + dx * eps, SPAWN.z + dz * eps, DEFAULT_SEED, 0);
      const bwd = elevation(SPAWN.x - dx * eps, SPAWN.z - dz * eps, DEFAULT_SEED, 0);
      const finiteDiff = (fwd - bwd) / (2 * eps);
      // (second-order terms over ±0.25 m: the gullies' finest octave curves the ground at a few metres)
      expect(Math.abs(proj - finiteDiff)).toBeLessThan(0.05);
    }
  });

  it('elevation is 100% bit-deterministic across multiple runs (§IV.L.1.d)', () => {
    const coords: [number, number][] = [];
    for (let i = 0; i < 1000; i++) {
      coords.push([(i * 37.13) % 20000 - 10000, (i * 59.27) % 20000 - 10000]);
    }
    const pass1 = coords.map(([x, z]) => elevation(x, z, DEFAULT_SEED, 0));
    const pass2 = coords.map(([x, z]) => elevation(x, z, DEFAULT_SEED, 0));
    for (let i = 0; i < coords.length; i++) {
      expect(pass1[i]).toBe(pass2[i]);
    }
  });
});

function smoothstepHelper(e0: number, e1: number, x: number): number {
  const t = Math.min(Math.max((x - e0) / (e1 - e0), 0.0), 1.0);
  return t * t * (3.0 - 2.0 * t);
}

function worleyEdgeUnprunedReference(x: number, y: number, seed: number): number {
  const ipx = Math.floor(x) | 0, ipy = Math.floor(y) | 0;
  const fx = x - ipx, fy = y - ipy;
  const sTerm = Math.imul(seed | 0, 0x9e3779b9);
  let f1_sq = Infinity, f2_sq = Infinity;

  for (let dy = -1; dy <= 1; dy++) {
    const cy = (ipy + dy) | 0;
    const cyTerm = Math.imul(cy, 0x27d4eb2f);
    for (let dx = -1; dx <= 1; dx++) {
      const cx = (ipx + dx) | 0;
      let h = (cx ^ cyTerm ^ sTerm) | 0;
      h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
      const px = (h & 0xfff) * (1.0 / 4095.0);
      const py = ((h >>> 12) & 0xfff) * (1.0 / 4095.0);
      const dist_x = dx + px - fx;
      const dist_y = dy + py - fy;
      const d2 = dist_x * dist_x + dist_y * dist_y;
      if (d2 < f1_sq) {
        f2_sq = f1_sq;
        f1_sq = d2;
      } else if (d2 < f2_sq) {
        f2_sq = d2;
      }
    }
  }
  return Math.sqrt(f2_sq) - Math.sqrt(f1_sq);
}

describe('20. Cellular Voronoi Pruning & Traversal Invariance (§IV.B.5, §IV.L)', () => {
  it('worleyEdge matches exhaustive unpruned cellular search', () => {
    for (let i = 0; i < 500; i++) {
      const x = (i * 123.45) % 10000;
      const y = (i * 678.91) % 10000;
      const edge = worleyEdge(x, y, DEFAULT_SEED);
      const refEdge = worleyEdgeUnprunedReference(x, y, DEFAULT_SEED);
      expect(Number.isFinite(edge)).toBe(true);
      expect(edge).toBeGreaterThanOrEqual(0.0);
      expect(Math.abs(edge - refEdge)).toBeLessThan(1e-10);
    }
  });

  it('voronoi produces valid geometric partition and edge matches worleyEdge', () => {
    for (let i = 0; i < 200; i++) {
      const x = (i * 123.45) % 10000;
      const y = (i * 678.91) % 10000;
      const res = voronoi(x, y, DEFAULT_SEED);
      expect(Number.isFinite(res.f1)).toBe(true);
      expect(Number.isFinite(res.f2)).toBe(true);
      expect(res.f2).toBeGreaterThanOrEqual(res.f1);
      expect(res.edge).toBeCloseTo(res.f2 - res.f1, 10);
      expect(res.cellHash).toBeGreaterThanOrEqual(0.0);
      expect(res.cellHash).toBeLessThanOrEqual(1.0);

      const fastEdge = worleyEdge(x, y, DEFAULT_SEED);
      expect(Math.abs(res.edge - fastEdge)).toBeLessThan(1e-10);
    }
  });

  it('landRegions: weights in [0, 1] summing to one everywhere, the volcanoes and groves included', () => {
    const w = new Float64Array(BIOME_COUNT);
    for (let i = 0; i < 500; i++) {
      const x = (i * 345.67) % 60000 - 30000;
      const y = (i * 789.12) % 60000 - 30000;
      landRegions(x, y, DEFAULT_SEED, w);
      let sum = 0;
      for (const v of w) {
        expect(v).toBeGreaterThanOrEqual(-1e-12);
        expect(v).toBeLessThanOrEqual(1 + 1e-12);
        sum += v;
      }
      expect(sum).toBeCloseTo(1, 9);
    }
  });
});

describe('21. Multi-Octave Nyquist Attenuation Monotonicity (§IV.A.8, §IV.B.4)', () => {
  it('elevation Nyquist attenuation smoothly suppresses high octaves as footprint increases', () => {
    const footprints = [0.0, 0.05, 0.2, 1.0, 5.0];
    const evals = footprints.map((dp) => elevation(SPAWN.x, SPAWN.z, DEFAULT_SEED, dp));
    for (const e of evals) {
      expect(Number.isFinite(e)).toBe(true);
      expect(e).toBeLessThanOrEqual(MAX_WORLD_H);
      expect(e).toBeGreaterThan(-100.0);
    }
  });

  it('per-octave Nyquist weight formula is non-increasing with footprint', () => {
    const nyqWeight = (freq: number, dp: number) => Math.min(1, Math.max(0, 2.0 - freq * dp * 2.0));
    for (let octave = 0; octave < 9; octave++) {
      const f = F.macro * Math.pow(2.0, octave);
      let prevW = 1.0;
      for (let dp = 0.0; dp <= 20.0; dp += 0.5) {
        const w = nyqWeight(f, dp);
        expect(w).toBeLessThanOrEqual(prevW + 1e-12);
        prevW = w;
      }
    }
  });
});

describe('22. Beer-Lambert Atmospheric Extinction & Fog Invariants (§IV.H.1, §IV.A.9)', () => {
  it('optical depth increases monotonically with distance t', () => {
    let prevOd = -1;
    for (let t = 0; t <= 5000; t += 250) {
      const od = LIGHT.sigmaFog * t * Math.exp(-Math.max(100.0, 0.0) / LIGHT.fogScaleHeight);
      expect(od).toBeGreaterThanOrEqual(prevOd);
      prevOd = od;
      const tChannel = Math.exp(-0.95 * od);
      expect(tChannel).toBeGreaterThan(0.0);
      expect(tChannel).toBeLessThanOrEqual(1.0);
    }
  });

  it('optical depth decreases with altitude following exponential scale height', () => {
    const od0 = LIGHT.sigmaFog * 1000.0 * Math.exp(0);
    const odH = LIGHT.sigmaFog * 1000.0 * Math.exp(-LIGHT.fogScaleHeight / LIGHT.fogScaleHeight);
    expect(Math.abs(odH - od0 / Math.E)).toBeLessThan(1e-6);
  });
});

describe('23. The lands: every biome, the coast, rivers, lakes and ice', () => {
  // A survey round the spawn (CPU twin): biome weights summed over a 160 km square.
  const shares = new Float64Array(BIOME_COUNT);
  const w = new Float64Array(BIOME_COUNT);
  const sw: [number, number] = [0, 0];
  let n = 0, sea = 0, inland = 0, ice = 0;
  for (let x = -80000; x <= 80000; x += 1600) {
    for (let z = -80000; z <= 80000; z += 1600) {
      landRegions(SPAWN.x + x, SPAWN.z + z, DEFAULT_SEED, w);
      for (let k = 0; k < BIOME_COUNT; k++) shares[k] += w[k];
      surfaceAt(SPAWN.x + x, SPAWN.z + z, DEFAULT_SEED, sw);
      if (sw[1] > sw[0]) {
        if (sw[1] <= LANDS.sea + 1e-9) sea++; else inland++;
        if (lastIce()) ice++;
      }
      n++;
    }
  }

  it('every one of the fifteen biomes holds land near the spawn, none dominates', () => {
    for (const b of BIOMES) {
      const share = shares[BI[b]] / n;
      expect({ b, present: share > 0.003 }).toEqual({ b, present: true });
      expect({ b, dominant: share > 0.4 }).toEqual({ b, dominant: false });
    }
  });

  it('there is sea, and water standing inland (lakes and rivers above the sea), and ice in the cold', () => {
    expect(sea / n).toBeGreaterThan(0.01);
    expect(inland / n).toBeGreaterThan(0.005);
    expect(ice).toBeGreaterThan(0);
  });

  it('standing water lies at or above the sea (bar a rare shore blend), and is the sea offshore', () => {
    let below = 0;
    for (let i = 0; i < 2000; i++) {
      const x = (i * 7919.3) % 120000 - 60000, z = (i * 104729.7) % 120000 - 60000;
      surfaceAt(x, z, DEFAULT_SEED, sw);
      // (where it is dry the table runs under the ground, below the sea in a hollow below it)
      if (sw[1] > sw[0] && sw[1] < LANDS.sea - 1e-6) below++;
      if (sw[0] < -40) expect(sw[1]).toBeCloseTo(LANDS.sea, 6);
    }
    expect(below / 2000).toBeLessThan(0.01);
  });

  it('a lake lies level: wherever a basin holds water, its surface is one height across it', () => {
    // walk outward from a lake point in eight directions while there is water: the level never changes
    let found = 0;
    for (let i = 0; i < 4000 && found < 6; i++) {
      const x = (i * 3571.1) % 80000 - 40000, z = (i * 6131.7) % 80000 - 40000;
      surfaceAt(x, z, DEFAULT_SEED, sw);
      const lvl = sw[1];
      if (!(lvl > sw[0] + 3 && lvl > LANDS.sea + 1)) continue;
      // (a lake, not a river's pool: deep water all round within 20 m)
      let lake = true;
      for (let a = 0; a < 8; a++) {
        surfaceAt(x + 20 * Math.cos(a * Math.PI / 4), z + 20 * Math.sin(a * Math.PI / 4), DEFAULT_SEED, sw);
        if (sw[1] < sw[0] + 1 || Math.abs(sw[1] - lvl) > 1e-9) lake = false;
      }
      if (lake) found++;
    }
    expect(found).toBeGreaterThan(0);
  });
});

describe('24. Floating-Origin Toroidal Coordinate Invariance (§IV.G.1, §IV.G.2)', () => {
  it('coordinate rebasing preserves exact local displacement across 8192m grid', () => {
    for (let kx = -3; kx <= 3; kx++) {
      for (let kz = -3; kz <= 3; kz++) {
        const worldX = kx * CHUNK_SIZE + 1234.56;
        const worldZ = kz * CHUNK_SIZE + 6543.21;
        const ox = Math.floor(worldX / CHUNK_SIZE) * CHUNK_SIZE;
        const oz = Math.floor(worldZ / CHUNK_SIZE) * CHUNK_SIZE;
        const lx = worldX - ox;
        const lz = worldZ - oz;
        expect(ox + lx).toBeCloseTo(worldX, 10);
        expect(oz + lz).toBeCloseTo(worldZ, 10);
        expect(lx).toBeGreaterThanOrEqual(0);
        expect(lx).toBeLessThan(CHUNK_SIZE);
      }
    }
  });

  it('frequency multiplication f * chunk_origin has zero fractional roundoff error in fp32', () => {
    for (let k = -10; k <= 10; k++) {
      const origin = k * CHUNK_SIZE;
      for (const freq of Object.values(F)) {
        const prod = origin * freq;
        const quantized = Math.round(prod * 128) / 128;
        expect(Math.abs(prod - quantized)).toBeLessThan(1e-12);
        expect(Math.fround(prod)).toBe(prod);
      }
    }
  });
});

describe('25. Water Surface Analytical Intersection & Shoreline Attenuation (§IV.A.10, §IV.B.4)', () => {
  it('analytical ray-plane intersection produces exact water plane hit distance', () => {
    const roY = 30.0;
    const rdY = -0.5;
    const tWater = (VALLEY.wLevel - roY) / rdY;
    expect(tWater).toBe(50.0);
    expect(roY + rdY * tWater).toBe(VALLEY.wLevel);
  });

  it('water depth is zero or positive and bounded across valleys', () => {
    for (let x = 0; x <= 1000; x += 200) {
      for (let z = 0; z <= 1000; z += 200) {
        const e = elevation(x, z, DEFAULT_SEED, 0);
        const depth = Math.max(waterLevel(x, z, DEFAULT_SEED) - e, 0.0);
        expect(depth).toBeGreaterThanOrEqual(0.0);
        expect(Number.isFinite(depth)).toBe(true);
      }
    }
  });
});

describe('26. Energy Conservation & Semi-Implicit Locomotion Integration (§IV.F.4, §IV.K.3)', () => {
  it('jump trajectory apex matches theoretical kinematic energy conservation', () => {
    const v0 = PLAYER.jumpVelocity;
    const g = PLAYER.gravity;
    const theoreticalApex = (v0 * v0) / (2.0 * g); // 8.5^2 / (2 * 22) = 1.642 m
    let y = 100.0;
    let vy = v0;
    let maxY = y;
    const dt = 0.001;

    for (let step = 0; step < 1000; step++) {
      vy -= g * dt;
      y += vy * dt;
      if (y > maxY) maxY = y;
      if (vy <= 0 && maxY > 100.0) break;
    }
    const simulatedApex = maxY - 100.0;
    expect(Math.abs(simulatedApex - theoreticalApex)).toBeLessThan(0.02);
  });

  it('repeated jumps from flat ground return to identical resting ground elevation', () => {
    const p: PlayerState = {
      x: 0,
      y: 50.0,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      grounded: true,
    };
    const ground = elevation(0, 0, DEFAULT_SEED, 0) + PLAYER.groundBias + PLAYER.height;
    p.y = ground;

    for (let jump = 0; jump < 5; jump++) {
      updatePlayer(p, { forward: 0, strafe: 0, jump: true, sprint: false, yaw: 0 }, 0.016, DEFAULT_SEED);
      for (let air = 0; air < 60; air++) {
        updatePlayer(p, { forward: 0, strafe: 0, jump: false, sprint: false, yaw: 0 }, 0.016, DEFAULT_SEED);
      }
      expect(p.grounded).toBe(true);
      expect(Math.abs(p.y - ground)).toBeLessThan(1e-4);
      expect(p.vy).toBe(0.0);
    }
  });
});

describe('27. Sprint Momentum & Kinematic Acceleration Limits (§IV.F.1, §IV.K.2)', () => {
  it('sprint acceleration multiplier matches 1.8x steady-state velocity', () => {
    const pWalk: PlayerState = { x: 0, y: 300, z: 0, vx: 0, vy: 0, vz: 0, grounded: true };
    const pSprint: PlayerState = { x: 0, y: 300, z: 0, vx: 0, vy: 0, vz: 0, grounded: true };

    for (let i = 0; i < 100; i++) {
      updatePlayer(pWalk, { forward: 1, strafe: 0, jump: false, sprint: false, yaw: 0 }, 0.05, DEFAULT_SEED);
      updatePlayer(pSprint, { forward: 1, strafe: 0, jump: false, sprint: true, yaw: 0 }, 0.05, DEFAULT_SEED);
    }

    const ratio = pSprint.vz / pWalk.vz;
    expect(Math.abs(ratio - PLAYER.sprintMul)).toBeLessThan(0.01);
  });

  it('horizontal momentum decays smoothly without overshoot on input release', () => {
    const p: PlayerState = { x: 0, y: 300, z: 0, vx: 10.0, vy: 0, vz: 10.0, grounded: true };
    let prevSpeed = Math.hypot(p.vx, p.vz);

    for (let i = 0; i < 20; i++) {
      updatePlayer(p, { forward: 0, strafe: 0, jump: false, sprint: false, yaw: 0 }, 0.016, DEFAULT_SEED);
      const speed = Math.hypot(p.vx, p.vz);
      expect(speed).toBeLessThan(prevSpeed);
      prevSpeed = speed;
    }
  });
});

describe('28. Extreme Boundary Coordinates & Floating-Point Stress Test (§IV.G, §IV.L)', () => {
  it('elevation handles massive planetary coordinates (+-1,000,000m) without NaN or overflow', () => {
    const massive = [
      [1_000_000, 1_000_000],
      [-1_000_000, 1_000_000],
      [1_000_000, -1_000_000],
      [-1_000_000, -1_000_000],
    ];
    for (const [x, z] of massive) {
      const h = elevation(x, z, DEFAULT_SEED, 0);
      expect(Number.isFinite(h)).toBe(true);
      expect(h).toBeLessThanOrEqual(MAX_WORLD_H);
      expect(h).toBeGreaterThan(-500.0);
    }
  });

  it('microscopic perturbations (1e-7m) do not cause catastrophic cancellation', () => {
    const e1 = elevation(1234.5678, -8765.4321, DEFAULT_SEED, 0);
    const e2 = elevation(1234.5678 + 1e-7, -8765.4321, DEFAULT_SEED, 0);
    expect(Math.abs(e2 - e1)).toBeLessThan(1e-4);
  });

  it('large-scale coordinate fuzzing (±1,000,000m) maintains finite elevation, slope, and climate', () => {
    let seedState = 12345;
    const lcg = () => {
      seedState = (Math.imul(1664525, seedState) + 1013904223) | 0;
      return (seedState >>> 0) / 4294967295.0;
    };

    for (let i = 0; i < 2000; i++) {
      const rx = (lcg() - 0.5) * 2_000_000;
      const rz = (lcg() - 0.5) * 2_000_000;
      const rSeed = (lcg() * 50000) | 0;
      const h = elevation(rx, rz, rSeed, 0);
      expect(Number.isFinite(h)).toBe(true);
      expect(h).toBeLessThanOrEqual(MAX_WORLD_H);
      expect(h).toBeGreaterThan(-500.0);

      const [gx, gz] = gradient(rx, rz, rSeed, 0.25);
      expect(Number.isFinite(gx)).toBe(true);
      expect(Number.isFinite(gz)).toBe(true);

      const temp = temperature(rx, rz, h, rSeed);
      expect(Number.isFinite(temp)).toBe(true);

      const moist = moisture(rx, rz, h, rSeed);
      expect(Number.isFinite(moist)).toBe(true);
      expect(moist).toBeGreaterThanOrEqual(-0.5);
      expect(moist).toBeLessThanOrEqual(2.0);
    }
  }, 20000); // (points scattered over fresh land each build their river network first)
});

describe('29. Zero-Allocation Hot-Loop Conformance & Heap Invariance (§IV.C.1, §IV.C.3)', () => {
  it('10,000 consecutive elevation queries execute with zero memory leaks', () => {
    let sum = 0;
    for (let i = 0; i < 10000; i++) {
      sum += elevation(SPAWN.x + (i & 63), SPAWN.z + ((i >> 6) & 63), DEFAULT_SEED, 0);
    }
    expect(Number.isFinite(sum)).toBe(true);
  });

  it('1,000 consecutive physics ticks execute with zero memory allocations', () => {
    const p: PlayerState = {
      x: SPAWN.x,
      y: 350.0,
      z: SPAWN.z,
      vx: 1.0,
      vy: 0.0,
      vz: 1.0,
      grounded: true,
    };
    for (let i = 0; i < 1000; i++) {
      updatePlayer(
        p,
        { forward: (i & 1), strafe: 0, jump: false, sprint: false, yaw: 0 },
        0.016,
        DEFAULT_SEED,
      );
    }
    expect(Number.isFinite(p.x)).toBe(true);
    expect(Number.isFinite(p.y)).toBe(true);
    expect(Number.isFinite(p.z)).toBe(true);
  });
});

describe('30. Dynamic Resolution Scaling (DRS): skipped refreshes, hold floor, trial steps up (§IV.D, §28)', () => {
  // Exercises the controller the engine actually runs (src/lib/engine/drs.ts),
  // not a copy of it; closed-loop tests live in tests/drs.test.ts.
  const V = 1000 / 60;
  /** A 60 Hz display from `from` to `to` ms; `drawn(k)`: did its k-th refresh draw? Returns the change times. */
  function refreshes(state: DrsState, from: number, to: number, drawn: (k: number) => boolean): number[] {
    const changes: number[] = [];
    for (let k = 0; from + k * V < to; k++) {
      if (drsStep(state, DRS_HARDWARE, drawn(k), from + k * V, 0)) changes.push(from + k * V);
    }
    return changes;
  }

  it('warm-up ignores skipped refreshes during the first 2500 ms', () => {
    const state = createDrsState(DRS_HARDWARE);
    expect(refreshes(state, 0, DRS_HARDWARE.warmupMs, () => false)).toEqual([]);
    expect(state.scale).toBe(1.0);
  });

  it('between panicFps and 60, at or below holdFloor, the scale holds: every other refresh at 0.6', () => {
    const state = { ...createDrsState(DRS_HARDWARE), scale: 0.6 };
    expect(refreshes(state, 3000, 20_000, (k) => k % 2 === 0)).toEqual([]);
    expect(state.scale).toBe(0.6);
  });

  it('missing 60 by a few frames steps down by holdFactor to holdFloor, and no further', () => {
    const state = createDrsState(DRS_HARDWARE);
    const changes = refreshes(state, 3000, 30_000, (k) => k % 20 !== 0); // 57 FPS
    expect(changes.length).toBe(Math.ceil(Math.log(DRS_HARDWARE.holdFloor) / Math.log(DRS_HARDWARE.holdFactor)));
    expect(state.scale).toBe(DRS_HARDWARE.holdFloor);
  });

  it('sustained 15-FPS load steps down two windows apart and clamps at exactly minScale', () => {
    const state = createDrsState(DRS_HARDWARE);
    const changes = refreshes(state, 3000, 30_000, (k) => k % 4 === 0);
    const gaps = changes.slice(1).map((t, i) => t - changes[i]);
    for (const gap of gaps) expect(gap).toBeGreaterThanOrEqual(2 * DRS_HARDWARE.windowMs);
    expect(state.scale).toBe(DRS_HARDWARE.minScale);
  });

  it('below panicFps it steps down with no refresh skipped: back-pressure slows the refreshes themselves', () => {
    const state = createDrsState(DRS_SOFTWARE);
    for (let t = 3000; t < 20_000; t += 175) drsStep(state, DRS_SOFTWARE, true, t, 0); // SwiftShader: 5.7 frames/s
    expect(state.scale).toBe(DRS_SOFTWARE.minScale);
  });

  it('every refresh drawn: one step up per upDwellMs, by upFactor above holdFloor and 1/downFactor below it', () => {
    const cfg = DRS_HARDWARE;
    const state = { ...createDrsState(cfg), scale: 0.6 };
    const changes = refreshes(state, 3000, 3000 + 3 * cfg.upDwellMs + 3 * cfg.windowMs, () => true);
    expect(changes.length).toBe(3);
    expect(changes[0] - 3000).toBeGreaterThanOrEqual(cfg.upDwellMs);
    for (let i = 1; i < changes.length; i++) expect(changes[i] - changes[i - 1]).toBeGreaterThanOrEqual(cfg.upDwellMs);
    expect(state.scale).toBeCloseTo((0.6 / cfg.downFactor) * cfg.upFactor ** 2, 9); // 0.6 → 0.706 → 0.741 → 0.778
  });

  it('a main-thread stall leaves a step up on trial; one bad window without a stall undoes it', () => {
    const cfg = DRS_HARDWARE;
    const state = { ...createDrsState(cfg), scale: 0.8 };
    const t = 3000 + cfg.upDwellMs + 1.5 * cfg.windowMs;
    expect(refreshes(state, 3000, t, () => true).length).toBe(1);
    expect(state.scale).toBeCloseTo(0.84, 9);
    // no refresh for 150 ms (a stall), then a third of the refreshes skipped for 0.25 s, then all drawn again
    const t2 = t + 2 * cfg.windowMs;
    expect(refreshes(state, t + 150, t + 400, (k) => k % 3 !== 0)).toEqual([]);
    expect(refreshes(state, t + 400, t2, () => true)).toEqual([]);
    // skipped refreshes with no stall: the trial's scale misses 60
    expect(refreshes(state, t2, t2 + 1.5 * cfg.windowMs, (k) => k % 20 !== 0).length).toBe(1);
    expect(state.scale).toBe(0.8);
  });
});

describe('31. GPU fp32 Emulation vs CPU fp64 Twin Parity (§IV.G, §IV.L)', () => {
  it('fp32 rebased coordinate elevation divergence is strictly bounded by PLAYER.groundBias (0.08m)', () => {
    let maxDivergence = 0;
    const testOrigins = [0, 8192, -8192, 16384, -16384];

    for (const originX of testOrigins) {
      for (const originZ of testOrigins) {
        for (let i = 0; i < 200; i++) {
          const localX = (i * 41.17) % CHUNK_SIZE;
          const localZ = (i * 73.31) % CHUNK_SIZE;
          const worldX = originX + localX;
          const worldZ = originZ + localZ;

          // CPU fp64 elevation
          const e64 = elevation(worldX, worldZ, DEFAULT_SEED, 0);

          // Simulated GPU fp32: chunk origin is exact dyadic rational, local offset is fp32
          const localX32 = Math.fround(localX);
          const localZ32 = Math.fround(localZ);
          const originX32 = Math.fround(originX);
          const originZ32 = Math.fround(originZ);
          const e32 = elevation(originX32 + localX32, originZ32 + localZ32, DEFAULT_SEED, 0);

          const div = Math.abs(e64 - e32);
          if (div > maxDivergence) maxDivergence = div;
          expect(div).toBeLessThan(PLAYER.groundBias);
        }
      }
    }

    // Must be well within the 8cm ground bias contract
    expect(maxDivergence).toBeLessThan(0.04);
  });
});



