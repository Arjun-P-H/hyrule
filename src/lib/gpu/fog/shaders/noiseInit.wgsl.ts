/**
 * One-time GPU compute shader baking a tileable 256x256 rgba8unorm FBM + curl detail texture.
 *   R: Seamless 4-octave periodic Perlin FBM
 *   G: Carved billow/ridge FBM (crisp painterly wisps)
 *   B, A: Seamless periodic curl warp vector encoded to [0, 1]
 * Zero external image assets.
 */

import { FOG_NOISE_SIZE } from '../types';

export function buildNoiseInitWGSL(): string {
  return /* wgsl */ `
@group(0) @binding(0) var outNoise: texture_storage_2d<rgba8unorm, write>;

const N_SIZE: u32 = ${FOG_NOISE_SIZE}u;
const INV_N: f32 = ${1 / FOG_NOISE_SIZE};

fn hash2Periodic(x: i32, y: i32, p: i32, seed: u32) -> vec2f {
  let wx = ((x % p) + p) % p;
  let wy = ((y % p) + p) % p;
  var h = (bitcast<u32>(wx) * 0x27d4eb2fu) ^ (bitcast<u32>(wy) * 0x165667b1u) ^ (seed * 0x9e3779b9u);
  h = h ^ (h >> 15u);
  h = h * 0x85ebca6bu;
  h = h ^ (h >> 13u);
  let h2 = h * 0xc2b2ae35u;
  return vec2f(f32(h & 0xffffu) / 65535.0, f32((h2 >> 12u) & 0xffffu) / 65535.0);
}

fn periodicGrad(uv: vec2f, period: i32, seed: u32) -> f32 {
  let pf = uv * f32(period);
  let ip = vec2i(floor(pf));
  let fr = fract(pf);
  let s = fr * fr * fr * (fr * (fr * 6.0 - 15.0) + 10.0);
  let g00 = normalize(hash2Periodic(ip.x, ip.y, period, seed) * 2.0 - vec2f(1.0) + vec2f(1e-4, 0.0));
  let g10 = normalize(hash2Periodic(ip.x + 1, ip.y, period, seed) * 2.0 - vec2f(1.0) + vec2f(1e-4, 0.0));
  let g01 = normalize(hash2Periodic(ip.x, ip.y + 1, period, seed) * 2.0 - vec2f(1.0) + vec2f(1e-4, 0.0));
  let g11 = normalize(hash2Periodic(ip.x + 1, ip.y + 1, period, seed) * 2.0 - vec2f(1.0) + vec2f(1e-4, 0.0));
  let d00 = dot(g00, fr);
  let d10 = dot(g10, fr - vec2f(1.0, 0.0));
  let d01 = dot(g01, fr - vec2f(0.0, 1.0));
  let d11 = dot(g11, fr - vec2f(1.0, 1.0));
  return clamp(mix(mix(d00, d10, s.x), mix(d01, d11, s.x), s.y) * 0.72 + 0.5, 0.0, 1.0);
}

fn periodicFbm(uv: vec2f, basePeriod: i32, seed: u32) -> f32 {
  var sum = 0.0;
  var amp = 0.54;
  var norm = 0.0;
  var p = basePeriod;
  for (var o = 0; o < 4; o = o + 1) {
    sum = sum + periodicGrad(uv, p, seed + u32(o) * 41u) * amp;
    norm = norm + amp;
    amp = amp * 0.5;
    p = p * 2;
  }
  return sum / max(norm, 1e-4);
}

@compute @workgroup_size(8, 8, 1)
fn csNoiseInit(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= N_SIZE || gid.y >= N_SIZE) { return; }
  let uv = (vec2f(gid.xy) + vec2f(0.5)) * INV_N;
  let eps = INV_N * 3.0;

  let pL = periodicFbm(uv + vec2f(-eps, 0.0), 4, 307u);
  let pR = periodicFbm(uv + vec2f(eps, 0.0), 4, 307u);
  let pD = periodicFbm(uv + vec2f(0.0, -eps), 4, 307u);
  let pU = periodicFbm(uv + vec2f(0.0, eps), 4, 307u);
  let curl = vec2f(pU - pD, pL - pR);
  let warp = curl * 0.22;

  let fbm = periodicFbm(uv + warp * 0.55, 4, 103u);
  let fbmHi = periodicFbm(uv - warp * 0.75 + vec2f(0.21, 0.37), 8, 509u);
  let ridge = 1.0 - abs(fbmHi * 2.0 - 1.0);
  let billow = smoothstep(0.18, 0.88, fbm * 0.58 + ridge * 0.42);
  let cx = clamp(0.5 + curl.x * 4.0, 0.0, 1.0);
  let cz = clamp(0.5 + curl.y * 4.0, 0.0, 1.0);
  textureStore(outNoise, vec2i(gid.xy), vec4f(fbm, billow, cx, cz));
}
`;
}
