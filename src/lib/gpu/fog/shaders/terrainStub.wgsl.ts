/**
 * Standalone procedural FBM implementation of `getTerrainHeight(worldXZ: vec2f) -> f32`.
 * Swap this single function (via FogConfig.terrainWgsl) to bind your engine's exact heightfield.
 */
export const DEFAULT_TERRAIN_WGSL = /* wgsl */ `
fn fgStubHash(p: vec2f) -> f32 {
  let h = dot(p, vec2f(127.1, 311.7));
  return fract(sin(h) * 43758.5453123);
}

fn fgStubNoise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let a = fgStubHash(i);
  let b = fgStubHash(i + vec2f(1.0, 0.0));
  let c = fgStubHash(i + vec2f(0.0, 1.0));
  let d = fgStubHash(i + vec2f(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

fn getTerrainHeight(worldXZ: vec2f) -> f32 {
  var sum = 0.0;
  var amp = 2.8;
  var p = worldXZ * 0.032;
  for (var i = 0; i < 3; i = i + 1) {
    sum = sum + (fgStubNoise(p) - 0.5) * amp;
    p = p * 2.07 + vec2f(13.1, 7.7);
    amp = amp * 0.48;
  }
  return sum;
}
`;
