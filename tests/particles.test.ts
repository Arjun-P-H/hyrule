import { describe, expect, it } from 'bun:test';
import { DEFAULT_SEED, PLAYER, SPAWN } from '../src/lib/constants';
import { createHeroState } from '../src/lib/hero/locomotion';
import { createHeroRig } from '../src/lib/hero/rig';
import { CombatWorld } from '../src/lib/combat/world';
import { CombatScene } from '../src/lib/combat/scene';
import {
  EMIT_CMD_BYTES,
  MAX_EMIT_CMDS,
  MAX_PARTICLES_DEFAULT,
  PARTICLE_BYTES,
  P_FLAG,
  P_KIND,
  packEmitFlags,
  particlesWGSL,
} from '../src/lib/gpu/particles.wgsl';
import { ATLAS_MIPS, ATLAS_SIZE, FLAME_FRAMES, FX_SPRITE_LAYERS, PARTICLE_ATLAS_MIP_WGSL, SMOKE_FRAMES, particleAtlasPaintWGSL } from '../src/lib/gpu/particleAtlas.wgsl';
import { RS_PASSES, RS_RADIX, RS_WG, radixSortWGSL } from '../src/lib/gpu/radixSort.wgsl';
import { floatingOrigin } from '../src/lib/gpu/frame';
import { rasterShader } from '../src/lib/gpu/terrain.wgsl';

describe('GPU compute particle architecture', () => {
  it('keeps struct strides 16-byte aligned and packEmitFlags reversible', () => {
    expect(PARTICLE_BYTES).toBe(64);
    expect(PARTICLE_BYTES % 16).toBe(0);
    expect(EMIT_CMD_BYTES).toBe(80);
    expect(EMIT_CMD_BYTES % 16).toBe(0);
    expect(MAX_PARTICLES_DEFAULT).toBe(65536);

    const packed = packEmitFlags(P_KIND.smoke, P_FLAG.lit | P_FLAG.curl | P_FLAG.fireGlow, 2.0);
    expect(packed & 0xf).toBe(P_KIND.smoke);
    expect(packed & P_FLAG.lit).toBe(P_FLAG.lit);
    expect(packed & P_FLAG.curl).toBe(P_FLAG.curl);
    expect(packed & P_FLAG.fireGlow).toBe(P_FLAG.fireGlow);
    const drag = ((packed >>> 16) / 65535) * 8;
    expect(drag).toBeCloseTo(2.0, 3);
  });

  it('clamps drag quantization inside [0, 8]', () => {
    expect(packEmitFlags(P_KIND.streak, 0, -5) >>> 16).toBe(0);
    expect(packEmitFlags(P_KIND.streak, 0, 99) >>> 16).toBe(65535);
  });

  it('emits valid atlas, radix-sort, and integrated WGSL modules with no duplicate bindings', () => {
    const atlasWgsl = particleAtlasPaintWGSL();
    expect(atlasWgsl).toContain('fn paintSmoke(');
    expect(atlasWgsl).toContain('fn paintFlame(');
    expect(atlasWgsl).toContain('fn paintSprites(');
    expect(PARTICLE_ATLAS_MIP_WGSL).toContain('fn mip(');
    expect(ATLAS_SIZE).toBe(128);
    expect(ATLAS_MIPS).toBe(6);
    expect(SMOKE_FRAMES).toBe(32);
    expect(FLAME_FRAMES).toBe(32);
    expect(FX_SPRITE_LAYERS).toBe(4);

    const sortWgsl = radixSortWGSL();
    expect(sortWgsl).toContain('fn rsHistogram(');
    expect(sortWgsl).toContain('fn rsPrefix(');
    expect(sortWgsl).toContain('fn rsScatter(');
    expect(RS_PASSES % 2).toBe(0); // even pass count returns result to buffer A
    expect(RS_RADIX).toBe(16);
    expect(RS_WG).toBe(256);

    const pWgsl = particlesWGSL();
    expect(pWgsl).toContain('fn csParticleReset(');
    expect(pWgsl).toContain('fn csParticleEmit(');
    expect(pWgsl).toContain('fn csParticleSim(');
    expect(pWgsl).toContain('fn csParticleFinalize(');
    expect(pWgsl).toContain('fn vsParticleAlpha(');
    expect(pWgsl).toContain('fn fsParticleAlpha(');
    expect(pWgsl).toContain('fn vsParticleAdd(');
    expect(pWgsl).toContain('fn fsParticleAdd(');
    expect(pWgsl).toContain('fn fxSampleSixWay(');
    expect(pWgsl).toContain('fn fxSoftFade(');

    const full = rasterShader({
      n: 512, levels: 12, blend: 0.25, k: 128, rings: 12,
      islands: true, combat: true, sky: 'cycle', particles: true, linearHdr: true,
    });
    expect(full).toContain('const LINEAR_HDR: bool = true;');
    expect(full).toContain('fxSampleSixWay');
    // Check @group(1) particle bindings 80..98 don't collide with any other @group(1) binding.
    const g1 = [...full.matchAll(/@group\(1\)\s*@binding\((\d+)\)/g)].map((m) => Number(m[1]));
    const dupes = g1.filter((b, i) => g1.indexOf(b) !== i);
    expect(dupes).toEqual([]);
    const g2 = [...full.matchAll(/@group\(2\)\s*@binding\((\d+)\)/g)].map((m) => Number(m[1]));
    expect(g2.sort((a, b) => a - b)).toEqual([0, 1, 2]);
  });

  it('keeps CombatScene GPU emits chunk-local across 8,192 m floating-origin rebases and clears per pack', () => {
    const wx = SPAWN.x + 17000.5;
    const wz = SPAWN.z - 9000.25;
    const hero = createHeroState(wx, wz, 0, DEFAULT_SEED);
    const world = new CombatWorld(hero, DEFAULT_SEED);
    world.campsOn = false;
    const rig = createHeroRig();
    const sc = new CombatScene();
    sc.useGpuEmits = true;

    world.effect('crit', wx, 42.5, wz, 1);
    world.effect('quake', wx + 3, 40, wz - 2, 6);
    world.effect('splash', wx - 1, 10, wz + 1, 5);
    sc.update(world, rig, 1 / 60);

    const { ox, oz } = floatingOrigin(wx, wz);
    const frame = sc.pack(world, wx, 43, wz, ox, oz);
    expect(frame.nEmits).toBeGreaterThanOrEqual(6);
    expect(frame.emits).toBeDefined();

    // First emit (crit sparks) position must match chunk-local (wx - ox, 42.5, wz - oz)
    expect(frame.emits![0]).toBeCloseTo(wx - ox, 3);
    expect(frame.emits![1]).toBeCloseTo(42.5, 3);
    expect(frame.emits![2]).toBeCloseTo(wz - oz, 3);

    // Calling pack again without a new update flushes zero duplicate emits
    const frame2 = sc.pack(world, wx, 43, wz, ox, oz);
    expect(frame2.nEmits).toBe(0);
  });

  it('caps queued GPU emits at MAX_EMIT_CMDS without throwing', () => {
    const hero = createHeroState(SPAWN.x, SPAWN.z, 0, DEFAULT_SEED);
    const world = new CombatWorld(hero, DEFAULT_SEED);
    world.campsOn = false;
    const rig = createHeroRig();
    const sc = new CombatScene();
    sc.useGpuEmits = true;
    for (let i = 0; i < 120; i++) world.effect('crit', SPAWN.x + i * 0.1, 20, SPAWN.z, 1);
    sc.update(world, rig, 1 / 60);
    const frame = sc.pack(world, SPAWN.x, 20, SPAWN.z, 0, 0);
    expect(frame.nEmits).toBeLessThanOrEqual(MAX_EMIT_CMDS);
    expect(frame.nEmits).toBeGreaterThan(0);
  });
});
