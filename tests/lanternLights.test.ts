/**
 * The ruin cages' lanterns lighting the land and the ruins' stones by night (docs/PHYSICS.md, "Hanging cages": leftover
 * N): their lights joined to the Eyries' in the one light map (gpu/lanterns.ts), and the land's and the ruins' shaders
 * reading it.
 */
import { describe, expect, test } from 'bun:test';
import { LanternMap, LightJoin } from '../src/lib/gpu/lanterns';
import { rasterShader } from '../src/lib/gpu/terrain.wgsl';
import { CAGE } from '../src/lib/physics/props';

/** The body of WGSL function `name` in `code`, up to the next function. */
function body(code: string, name: string): string {
  const a = code.indexOf(`fn ${name}(`);
  expect(a).toBeGreaterThanOrEqual(0);
  const b = code.indexOf('\nfn ', a + 4);
  return code.slice(a, b < 0 ? undefined : b);
}

describe('the cages’ lights joined to the Eyries’', () => {
  test('one list, the Eyries’ first; its version changes when either’s does, not otherwise', () => {
    const j = new LightJoin();
    const eyries = { pts: new Float64Array([1, 2, 3, 1, 4, 5, 6, 0.8]), n: 2, version: 7 };
    const cages = { pts: new Float64Array([10, 20, 30, CAGE.light]), n: 1, version: 3 };
    let o = j.join(eyries, cages);
    expect(o.n).toBe(3);
    expect([...o.pts.subarray(0, 12)]).toEqual([1, 2, 3, 1, 4, 5, 6, 0.8, 10, 20, 30, CAGE.light]);
    const v = o.version;
    expect(j.join(eyries, cages).version).toBe(v);
    cages.pts[0] = 11; cages.version = 4;
    o = j.join(eyries, cages);
    expect(o.version).not.toBe(v);
    expect(o.pts[8]).toBe(11);
    o = j.join(null, cages);
    expect(o.n).toBe(1);
    expect(o.pts[0]).toBe(11);
    o = j.join(eyries, null);
    expect(o.n).toBe(2);
  });

  test('a cage’s lantern lights the map round it: its pool as wide as CAGE.light makes it, at its height', () => {
    // (a stand-in device: the map's texels as they are written)
    const g = globalThis as Record<string, unknown>;
    g.GPUTextureUsage ??= { TEXTURE_BINDING: 4, COPY_DST: 2 };
    let texels = new Uint16Array(0);
    const device = { createTexture: () => ({ createView: () => ({}), destroy() {} }), createSampler: () => ({}), queue: { writeTexture: (_t: unknown, d: Uint16Array) => { texels = d.slice(); } } };
    const map = new LanternMap(device as never);
    // (the lantern 100.5 m east, 4.25 m up, 64.5 m south of a chunk's corner; the camera on it)
    map.update(new Float64Array([100.5, 4.25, 64.5, CAGE.light]), 1, 1, 100, 5, 64, 0, 0);
    const N = 256, f16 = (h: number) => { const e = (h >> 10) & 31, m = h & 1023; return e === 0 ? m / 1024 / 16384 : (1 + m / 1024) * 2 ** (e - 15); };
    const at = (i: number, j: number) => { const t = ((j % N) * N + (i % N)) * 2; return [f16(texels[t]), f16(texels[t + 1])]; };
    let reach = 0;
    for (let d = 0; d < 12; d++) if (at(100 + d, 64)[0] > 0) reach = d + 1;
    console.log(`a cage's lantern (${CAGE.light}): ${at(100, 64)[0].toFixed(3)} under it, lit ${reach} m out, its height ${at(100, 64)[1].toFixed(2)} m`);
    expect(at(100, 64)[0]).toBeGreaterThan(0.5);
    expect(reach).toBeGreaterThanOrEqual(5);
    expect(reach).toBeLessThanOrEqual(7);
    expect(at(100, 64)[1]).toBeCloseTo(4.25, 2);
  });
});

describe('the land and the ruins read the map', () => {
  const opts = { n: 512, levels: 12, blend: 0.25, k: 128, rings: 12, world: 'land' as const, ruins: true };

  test('with the sky islands (the game’s): the ground and the ruins’ stones add the lanterns’ light; the clouds do not', () => {
    const code = rasterShader({ ...opts, islands: true });
    expect(body(code, 'shadeGround')).toMatch(/lanternLight\(p\)/);
    expect(body(code, 'fsRuin')).toMatch(/lanternLight\(p\)/);
    expect(body(code, 'shadeGround')).toMatch(/CLOUD_WORLD/);
  });

  test('by day no texel is read (lampLevel 0: back at once)', () => {
    const lantern = body(rasterShader({ ...opts, islands: true }), 'lanternLight');
    expect(lantern.indexOf('lampLevel()')).toBeLessThan(lantern.indexOf('textureSampleLevel'));
    expect(lantern).toMatch(/if \(lamps <= 0\.0\) \{ return vec3f\(0\.0\); \}/);
  });

  test('without the sky islands (no map): no light, and it still has the function', () => {
    const code = rasterShader(opts);
    expect(body(code, 'lanternLight')).toMatch(/return vec3f\(0\.0\);/);
    expect(code).not.toMatch(/lanternTex/);
  });
});
