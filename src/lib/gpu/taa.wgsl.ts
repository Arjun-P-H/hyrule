/**
 * Temporal anti-aliasing and upscaling (WGSL).
 * ---------------------------------------------------------------------------
 * The scene renders at the internal resolution with a sub-pixel jitter that
 * changes every frame (Halton 2, 3). `fsResolve` rebuilds each pixel centre's
 * camera-relative position from the depth buffer and the pixel's unjittered
 * ray, moves it into last frame's view (camera motion only: the world is
 * static apart from wind and the hero, which the colour clamp absorbs),
 * samples last frame's result there (Catmull-Rom), clips that history to the
 * spread of the current 3 × 3 neighbourhood in YCoCg, and blends 10 % of the
 * new sample in. `fsPresent` scales the resolved image to the output size
 * (Catmull-Rom), sharpens it adaptively (after AMD's CAS) and adds the bloom:
 * the resolved image's bright part (a soft knee over BLOOM_T) taken to half
 * size, downsampled four times more (13 taps) and spread back up (a tent,
 * added mip into mip), at a strength the time of day sets.
 *
 * With `f16` (the device has shader-f16) the colour arithmetic runs in half
 * precision — twice the rate, half the registers on this GPU — while the
 * positions, the reprojection and the filters' coordinates stay in f32. Its
 * error (2⁻¹¹ of a value) stays under a fifth of an 8-bit step after the
 * sharpening's gain.
 */

export const TAA_BYTES = 48 * 2 + 16 * 6;

export function taaWGSL(f16: boolean, linearHdr = false): string {
  return /* wgsl */ `${f16 ? 'enable f16;\nalias H = f16;\nalias H3 = vec3<f16>;' : 'alias H = f32;\nalias H3 = vec3f;'}\nconst TAA_LINEAR_HDR: bool = ${linearHdr};
struct TaaU {
  basis: mat3x3f,     // current view → world (unjittered)
  prevBasis: mat3x3f, // last frame's view → world
  camDelta: vec4f,    // camera position now − then (m), blend weight of the new sample
  proj: vec4f,        // tan(FOV/2), aspect, near, history valid (0 / 1)
  jitter: vec4f,      // this frame's jitter (NDC), sharpening, bloom strength
  res: vec4f,         // internal width, height, 1/width, 1/height
  outRes: vec4f,      // output width, height, 1/width, 1/height
  grade: vec4f,       // linearHdr (0/1), cycleSky (0/1), classicExposure (1.05), classicSat (1.07)
};
@group(0) @binding(0) var<uniform> t: TaaU;
@group(0) @binding(1) var sceneTex: texture_2d<f32>;
@group(0) @binding(2) var depthTex: texture_depth_2d;
@group(0) @binding(3) var histTex: texture_2d<f32>;
@group(0) @binding(4) var linSamp: sampler;
// bloom (taa.ts): its half-resolution result, read by the present; a pass's source mip
@group(0) @binding(5) var bloomTex: texture_2d<f32>;
@group(0) @binding(6) var bloomSrc: texture_2d<f32>;
// optional day-night sky grade + weather buffers (sky.ts: [9]=SkyLight.grade, [8].w=time, [10]=SkyU.grade, [23..27]=wx0..wx4)
@group(0) @binding(7) var<uniform> skyLightG: array<vec4f, 10>;
@group(0) @binding(8) var<uniform> skyG: array<vec4f, 28>;

const TAA_LUMA: vec3f = vec3f(0.2126, 0.7152, 0.0722);

fn karisCompress(c: H3) -> H3 {
  let cf = vec3f(c);
  let l = max(dot(cf, TAA_LUMA), 0.0);
  return H3(cf / (1.0 + l));
}

fn karisExpand(c: H3) -> H3 {
  let cf = vec3f(c);
  let l = clamp(dot(cf, TAA_LUMA), 0.0, 0.998);
  return H3(cf / (1.0 - l));
}

fn taaOutputTransform(col: vec3f) -> vec3f {
  let exposure = select(t.grade.z, skyLightG[9].x, t.grade.y > 0.5);
  let sat = select(t.grade.w, skyG[10].y, t.grade.y > 0.5);
  let nightShift = select(0.0, skyG[10].z, t.grade.y > 0.5);
  var c = max(col * exposure, vec3f(0.0));
  let l = dot(c, TAA_LUMA);
  c *= mix(vec3f(0.9, 0.97, 1.14), vec3f(1.04, 1.0, 0.94), smoothstep(0.015, 0.35, l));
  c += vec3f(0.004, 0.006, 0.011) * (1.0 - smoothstep(0.0, 0.08, l));
  if (nightShift > 0.001) {
    let ln = dot(c, TAA_LUMA);
    c = mix(c, ln * vec3f(0.62, 0.82, 1.18), nightShift * 0.4);
  }
  c = clamp((c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14), vec3f(0.0), vec3f(1.0));
  let l2 = dot(c, TAA_LUMA);
  return mix(vec3f(l2), c, sat);
}

fn toYCoCg(c: H3) -> H3 {
  return H3(0.25 * c.r + 0.5 * c.g + 0.25 * c.b, 0.5 * c.r - 0.5 * c.b, -0.25 * c.r + 0.5 * c.g - 0.25 * c.b);
}
fn fromYCoCg(c: H3) -> H3 {
  return H3(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z);
}
fn tap(tex: texture_2d<f32>, uv: vec2f) -> H3 { return H3(textureSampleLevel(tex, linSamp, uv, 0.0).rgb); }

// Catmull-Rom from 5 bilinear taps (the corner weights are dropped).
fn catmullRom(tex: texture_2d<f32>, uv: vec2f, size: vec2f) -> H3 {
  let p = uv * size;
  let c = floor(p - 0.5) + 0.5;
  let f = p - c;
  let w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  let w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  let w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  let w3 = f * f * (-0.5 + 0.5 * f);
  let w12 = w1 + w2;
  let o12 = w2 / w12;
  let inv = 1.0 / size;
  let t0 = (c - 1.0) * inv;
  let t3 = (c + 2.0) * inv;
  let t12 = (c + o12) * inv;
  let wsum = w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y;
  var s = tap(tex, vec2f(t12.x, t0.y)) * H(w12.x * w0.y / wsum);
  s += tap(tex, vec2f(t0.x, t12.y)) * H(w0.x * w12.y / wsum);
  s += tap(tex, t12) * H(w12.x * w12.y / wsum);
  s += tap(tex, vec2f(t3.x, t12.y)) * H(w3.x * w12.y / wsum);
  s += tap(tex, vec2f(t12.x, t3.y)) * H(w12.x * w3.y / wsum);
  return max(s, H3(0.0));
}

@vertex
fn vsFull(@builtin(vertex_index) vi: u32) -> @builtin(position) vec4f {
  let p = vec2f(f32((vi << 1u) & 2u), f32(vi & 2u));
  return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
}

@fragment
fn fsResolve(@builtin(position) fc: vec4f) -> @location(0) vec4f {
  let px = vec2i(fc.xy);
  let maxPx = vec2i(t.res.xy) - 1;
  let cur = H3(textureLoad(sceneTex, px, 0).rgb);
  let curW = select(cur, karisCompress(cur), TAA_LINEAR_HDR);
  let curY = toYCoCg(curW);
  var m1 = H3(0.0);
  var m2 = H3(0.0);
  var mn = curY;
  var mx = curY;
  for (var dy = -1; dy <= 1; dy++) {
    for (var dx = -1; dx <= 1; dx++) {
      let s = H3(textureLoad(sceneTex, clamp(px + vec2i(dx, dy), vec2i(0), maxPx), 0).rgb);
      let c = toYCoCg(select(s, karisCompress(s), TAA_LINEAR_HDR));
      m1 += c;
      m2 += c * c;
      mn = min(mn, c);
      mx = max(mx, c);
    }
  }
  let mean = m1 / 9.0;
  let sigma = sqrt(max(m2 / 9.0 - mean * mean, H3(0.0)));
  let lo = max(mn, mean - 1.25 * sigma);
  let hi = min(mx, mean + 1.25 * sigma);

  if (t.proj.w < 0.5) { return vec4f(vec3f(cur), 1.0); }

  // Where this pixel's centre was on screen last frame: the unjittered pixel
  // ray at the depth found here (reprojecting the jittered sample position
  // instead would re-read the history half a pixel off every frame).
  let ndc = vec2f(fc.x * t.res.z * 2.0 - 1.0, 1.0 - fc.y * t.res.w * 2.0);
  let dirView = vec3f(ndc.x * t.proj.x * t.proj.y, ndc.y * t.proj.x, 1.0);
  let d = textureLoad(depthTex, px, 0);
  var prev: vec3f;
  if (d > 0.0) {
    prev = (t.basis * (dirView * (t.proj.z / d)) + t.camDelta.xyz) * t.prevBasis;
  } else {
    prev = (t.basis * dirView) * t.prevBasis; // sky: a direction at infinity
  }
  if (prev.z <= 1e-4) { return vec4f(vec3f(cur), 1.0); }
  let pn = vec2f(prev.x / (prev.z * t.proj.x * t.proj.y), prev.y / (prev.z * t.proj.x));
  let uv = vec2f(pn.x * 0.5 + 0.5, 0.5 - pn.y * 0.5);
  if (any(uv < vec2f(0.0)) || any(uv > vec2f(1.0))) { return vec4f(vec3f(cur), 1.0); }
  let histRaw = catmullRom(histTex, uv, t.res.xy);
  let hist = clamp(toYCoCg(select(histRaw, karisCompress(histRaw), TAA_LINEAR_HDR)), lo, hi);
  let blended = fromYCoCg(mix(hist, curY, H(t.camDelta.w)));
  let outRgb = select(blended, karisExpand(max(blended, H3(0.0))), TAA_LINEAR_HDR);
  return vec4f(max(vec3f(outRgb), vec3f(0.0)), 1.0);
}

// ---- bloom: the bright light of lamps, windows, the Thread, glowing stone, spread round it -----------
const BLOOM_T: f32 = ${linearHdr ? '1.15' : '0.72'};
const BLOOM_K: f32 = ${linearHdr ? '0.35' : '0.18'};

fn bloomAt(uv: vec2f) -> vec3f { return textureSampleLevel(bloomSrc, linSamp, uv, 0.0).rgb; }

// 13 taps (two box rings and the middle): a downsample that does not flicker as things move.
fn bloomDown13(uv: vec2f, o: vec2f) -> vec3f {
  let a = bloomAt(uv + o * vec2f(-2.0, -2.0)) + bloomAt(uv + o * vec2f(2.0, -2.0)) + bloomAt(uv + o * vec2f(-2.0, 2.0)) + bloomAt(uv + o * vec2f(2.0, 2.0));
  let b = bloomAt(uv + o * vec2f(-2.0, 0.0)) + bloomAt(uv + o * vec2f(2.0, 0.0)) + bloomAt(uv + o * vec2f(0.0, -2.0)) + bloomAt(uv + o * vec2f(0.0, 2.0));
  let c = bloomAt(uv + o * vec2f(-1.0, -1.0)) + bloomAt(uv + o * vec2f(1.0, -1.0)) + bloomAt(uv + o * vec2f(-1.0, 1.0)) + bloomAt(uv + o * vec2f(1.0, 1.0));
  return a * 0.03125 + b * 0.0625 + c * 0.125 + bloomAt(uv) * 0.125;
}

// The resolved image's bright part, at half its size.
@fragment
fn fsBloomPrefilter(@builtin(position) fc: vec4f) -> @location(0) vec4f {
  let src = vec2f(textureDimensions(bloomSrc));
  let uv = fc.xy / max(floor(src * 0.5), vec2f(1.0));
  let c = min(bloomDown13(uv, 1.0 / src), vec3f(select(1.5, 16.0, TAA_LINEAR_HDR)));
  let l = dot(c, vec3f(0.2126, 0.7152, 0.0722));
  let k = clamp(l - BLOOM_T + BLOOM_K, 0.0, 2.0 * BLOOM_K);
  let w = max(l - BLOOM_T, k * k / (4.0 * BLOOM_K)) / max(l, 1e-4);
  return vec4f(c * w, 1.0);
}

// A mip at half the size of the last.
@fragment
fn fsBloomDown(@builtin(position) fc: vec4f) -> @location(0) vec4f {
  let src = vec2f(textureDimensions(bloomSrc));
  return vec4f(bloomDown13(fc.xy / max(floor(src * 0.5), vec2f(1.0)), 1.0 / src), 1.0);
}

// A mip spread (tent, 9 taps) into the mip twice its size (added there).
@fragment
fn fsBloomUp(@builtin(position) fc: vec4f) -> @location(0) vec4f {
  let src = vec2f(textureDimensions(bloomSrc));
  let uv = fc.xy / (src * 2.0);
  let o = 1.0 / src;
  let a = bloomAt(uv + o * vec2f(-1.0, -1.0)) + bloomAt(uv + o * vec2f(1.0, -1.0)) + bloomAt(uv + o * vec2f(-1.0, 1.0)) + bloomAt(uv + o * vec2f(1.0, 1.0));
  let b = bloomAt(uv + o * vec2f(-1.0, 0.0)) + bloomAt(uv + o * vec2f(1.0, 0.0)) + bloomAt(uv + o * vec2f(0.0, -1.0)) + bloomAt(uv + o * vec2f(0.0, 1.0));
  return vec4f((a + 2.0 * b + 4.0 * bloomAt(uv)) / 16.0, 1.0);
}

@fragment
fn fsPresent(@builtin(position) fc: vec4f) -> @location(0) vec4f {
  let uv = fc.xy * t.outRes.zw;
  let cycleOn = t.grade.y > 0.5;
  let cRaw = catmullRom(histTex, uv, t.res.xy);
  // Contrast-adaptive sharpening on the source texel neighbourhood (in compressed space for HDR).
  let o = t.res.zw;
  let c = select(cRaw, karisCompress(cRaw), TAA_LINEAR_HDR);
  let n0 = tap(histTex, uv + vec2f(0.0, -o.y));
  let s0 = tap(histTex, uv + vec2f(0.0, o.y));
  let e0 = tap(histTex, uv + vec2f(o.x, 0.0));
  let w0 = tap(histTex, uv + vec2f(-o.x, 0.0));
  let n = select(n0, karisCompress(n0), TAA_LINEAR_HDR);
  let s = select(s0, karisCompress(s0), TAA_LINEAR_HDR);
  let e = select(e0, karisCompress(e0), TAA_LINEAR_HDR);
  let w = select(w0, karisCompress(w0), TAA_LINEAR_HDR);
  let mn = min(min(min(n, s), min(e, w)), c);
  let mx = max(max(max(n, s), max(e, w)), c);
  let amp = sqrt(clamp(min(mn, H3(1.0) - mx) / max(mx, H3(1e-4)), H3(0.0), H3(1.0)));
  let k = -amp * H(mix(0.125, 0.2, t.jitter.z) * step(0.001, t.jitter.z));
  let sharp = max((c + (n + s + e + w) * k) / (H(1.0) + H(4.0) * k), H3(0.0));
  var outc = vec3f(select(sharp, karisExpand(sharp), TAA_LINEAR_HDR));
  // the bloom over it, its strength the hour's (t.jitter.w: faint by day, strong by night)
  let glow = textureSampleLevel(bloomTex, linSamp, uv, 0.0).rgb * t.jitter.w;
  var post = outc + glow;
  if (cycleOn) {
    let invEx = clamp(skyLightG[9].y, 0.02, 8.0);
    let flash = skyG[26].x;
    // Two-phase lightning flash linear HDR exposure surge (ACES rolls off cleanly).
    if (flash > 0.002) {
      post = post * (1.0 + flash * 0.55) + vec3f(0.24, 0.31, 0.48) * (flash * 0.42 * invEx);
    }
  }
  if (TAA_LINEAR_HDR) {
    let mapped = taaOutputTransform(post);
    return vec4f(pow(max(mapped, vec3f(0.0)), vec3f(1.0 / 2.2)), 1.0);
  }
  return vec4f(clamp(post, vec3f(0.0), vec3f(1.0)), 1.0);
}
`;
}
