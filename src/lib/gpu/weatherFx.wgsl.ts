/**
 * Weather FX in WGSL — standalone self-contained shader module (ZERO imports
 * from motes.ts, motes.wgsl.ts, or skyworld/*).
 * ---------------------------------------------------------------------------
 * Four camera-wrapping instanced layers rendered in the split `fxPass` with
 * read-only reversed-Z depth (`depthReadOnly: true`):
 *   1. Near rain streaks (RAIN_NEAR_N) + Mid rain sheets (RAIN_MID_N):
 *      wind-slanted velocity-aligned stretched quads, depth-softened via
 *      `fxSoftFade`, lit by sky ambient, key light, and lightning flash.
 *   2. Snow / Blizzard / Sand / Ash (FLURRY_N soft sprites):
 *      lit via `fxSampleSixWay` on the procedural 6-way lightmap atlas, with
 *      terrain-following swirl and slope lift (Ghost of Tsushima vorticle feel).
 *   3. Ground rain mist & splash spray (MIST_N low quads):
 *      hovering near terrain/water height via clipmap `hTex` lookup and
 *      soft-faded via `fxSoftFade`.
 *   4. Procedural branching lightning bolts (up to MAX_BOLT_SEGS ribbons):
 *      camera-facing additive HDR ribbons (`intensity > 6.0` so the existing
 *      5-mip bloom catches core + ionized halo).
 *
 * Uses `@group(0)` bindings 0 (Frame), 1 (Clip), 2 (hTex), 3 (hSamp),
 * 17 (SkyU), 18 (SkyLight); `@group(1)` bindings 45 (WeatherFxU uniform) and
 * 46 (read-only storage buffer of bolt segments); and `@group(2)` bindings
 * 0 (fxAtlas), 1 (fxAtlasSamp), 2 (fxDepthTex).
 *
 * NOTE: No WGSL compound assignments on swizzles (avoids Chrome 152 Tint crash).
 */

import { CAMERA, LIGHT } from '../constants';
import { KEY_ALTS, KEY_TOP } from '../sky/lightRig';
import { FLAME_FRAMES, SMOKE_FRAMES } from './particleAtlas.wgsl';

export const RAIN_NEAR_N = 4096;
export const RAIN_MID_N = 2048;
export const FLURRY_N = 4096;
export const MIST_N = 640; // Ground/water raindrop splash crowns only (ground mist moved to Hybrid 2.5D InteractiveFogGpu).
export const MAX_BOLT_SEGS = 256;

/** WeatherFxU uniform size: 6 vec4f = 96 bytes. */
export const WEATHER_FX_BYTES = 96;
/** Bolt storage buffer size: 2 vec4f (32 B) per segment. */
export const BOLT_SEG_BYTES = 32;

const f = (x: number): string => {
  const s = x.toString();
  return s.includes('.') || s.includes('e') || s.includes('E') ? s : `${s}.0`;
};

export type WeatherFxShaderOpts = {
  clipLevels: number;
  clipN: number;
  clipBlend: number;
  linearHdr: boolean;
};

export function weatherFxWGSL(opts: WeatherFxShaderOpts): string {
  const smokeFrames = SMOKE_FRAMES;
  const layerSmokeA = 0;
  const layerSmokeB = SMOKE_FRAMES;
  const layerSmokeFlow = SMOKE_FRAMES * 2;
  const layerSplash = SMOKE_FRAMES * 3 + FLAME_FRAMES + 3;

  return /* wgsl */ `
// ---- Group 0 subset (exact layout match with terrain.wgsl.ts & sky.wgsl.ts) ---------------------------
struct WxFrame {
  basis: mat3x3f,      // view -> world, columns right / up / forward
  camPos: vec3f,       // chunk-local
  time: f32,
  origin: vec2f,       // chunk origin, multiples of CHUNK_SIZE
  res: vec2f,
  tanHalf: f32,
  footprint: f32,      // 2 * tan(FOV/2) / res.y
  seed: i32,
  marchSteps: i32,
  shadowSteps: i32,
  camWater: f32,
  jitter: vec2f,
};
@group(0) @binding(0) var<uniform> u: WxFrame;

struct WxClip {
  lv: array<vec4f, ${opts.clipLevels}>, // lattice coord of cam mod n (+0.5), 1/spacing, spacing
  cam: vec4f,                           // cam x, z (chunk-local), 1/usableRadius(level 0), unused
};
@group(0) @binding(1) var<uniform> clip: WxClip;
@group(0) @binding(2) var hTex: texture_2d_array<f32>;
@group(0) @binding(3) var hSamp: sampler;

// Prefix matches SkyU byte-for-byte through keyCols (bindings may be larger: 448 B).
struct WxSkyU {
  sun: vec4f,
  moon: vec4f,
  key: vec4f,
  sunE: vec4f,
  moonE: vec4f,
  sunDisc: vec4f,
  moonDisc: vec4f,
  star0: vec4f,
  star1: vec4f,
  star2: vec4f,
  grade: vec4f,
  fog: vec4f,
  clouds: vec4f,
  keyAz: vec4f,
  camKey: vec4f,
  keyCols: array<vec4f, ${KEY_ALTS}>,
};
@group(0) @binding(17) var<uniform> sky: WxSkyU;

struct WxSkyLight {
  ambUp: vec4f,
  ambSun: vec4f,
  ambAnti: vec4f,
  ambDown: vec4f,
  bounce: vec4f,
  hor: vec4f,
  hor1: vec4f,
  hor2: vec4f,
  zenith: vec4f,
  grade: vec4f,
};
@group(0) @binding(18) var<uniform> skyLight: WxSkyLight;

// ---- Group 1 (WeatherFX private bindings: 45 uniform, 46 bolt segments) -------------------------------
struct WeatherFxU {
  precip: vec4f,   // rain, snow, sand, ash
  wind: vec4f,     // windX, windZ, windStrength, gust
  air: vec4f,      // mist, cloudDark, wetness, snowDrop
  flash: vec4f,    // flashIntensity, flashAzX, flashAzZ, boltSegCount
  tint: vec4f,     // skyTintR, skyTintG, skyTintB, lightningCharge
  bolt: vec4f,     // boltAge, boltFlash, rainNearAlpha, sunAtten
};
@group(1) @binding(45) var<uniform> wxFx: WeatherFxU;
// Each segment occupies 2 vec4f: [2*s] = (x0, y0, z0, radius), [2*s+1] = (x1, y1, z1, brightness)
@group(1) @binding(46) var<storage, read> boltSegs: array<vec4f>;

// ---- Group 2 (shared 6-way smoke/splash atlas & full-res reversed-Z depth) ----------------------------
@group(2) @binding(0) var fxAtlas: texture_2d_array<f32>;
@group(2) @binding(1) var fxAtlasSamp: sampler;
@group(2) @binding(2) var fxDepthTex: texture_depth_2d;

const WX_CAM_NEAR: f32 = ${f(CAMERA.near)};
const WX_LINEAR_HDR: bool = ${opts.linearHdr};
const WX_CLIP_INV_N: f32 = ${f(1 / opts.clipN)};
const WX_CLIP_LMAX: f32 = ${f(opts.clipLevels - 1)};
const WX_CLIP_BLEND: f32 = ${f(opts.clipBlend)};
const WX_SIGMA_FOG: f32 = ${f(LIGHT.sigmaFog)};
const WX_FOG_H: f32 = ${f(LIGHT.fogScaleHeight)};
const WX_KEY_TOP: f32 = ${f(KEY_TOP)};
const WX_PI: f32 = 3.14159265;
const WX_LUMA: vec3f = vec3f(0.2126, 0.7152, 0.0722);

const WX_RAIN_NEAR_N: u32 = ${RAIN_NEAR_N}u;
const WX_RAIN_MID_N: u32 = ${RAIN_MID_N}u;
const WX_FLURRY_N: u32 = ${FLURRY_N}u;
const WX_MIST_N: u32 = ${MIST_N}u;
const WX_MIST_SPLASH_N: u32 = 640u;

const WX_L_SMOKE_A: i32 = ${layerSmokeA};
const WX_L_SMOKE_B: i32 = ${layerSmokeB};
const WX_L_SMOKE_FLOW: i32 = ${layerSmokeFlow};
const WX_L_SPLASH: i32 = ${layerSplash};
const WX_SMOKE_N: f32 = ${smokeFrames}.0;

const WX_CORNERS = array<vec2f, 6>(
  vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0),
  vec2f(-1.0, 1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0),
);

// ---- Self-contained math, hashing, projection, clipmap & lighting helpers -----------------------------
fn wxHashU(x: u32) -> u32 {
  var v = x;
  v = v ^ (v >> 16u);
  v = v * 0x85ebca6bu;
  v = v ^ (v >> 13u);
  v = v * 0xc2b2ae35u;
  v = v ^ (v >> 16u);
  return v;
}

fn wxHash3(xi: i32, yi: i32, seed: i32) -> u32 {
  let h = bitcast<u32>(xi) ^ (bitcast<u32>(yi) * 0x27d4eb2fu) ^ (bitcast<u32>(seed) * 0x9e3779b9u);
  return wxHashU(h);
}

fn wxH(i: u32, salt: i32) -> f32 {
  return f32(wxHash3(i32(i), salt, 9137) & 0xffffu) / 65535.0;
}

// Self-contained toroidal wrap helpers (copied directly; zero motes/skyworld dependency).
fn wxWrap3(base: vec3f, corner: vec3f, boxSize: vec3f) -> vec3f {
  let d = base - corner;
  return corner + d - boxSize * floor(d / boxSize);
}

fn wxWrapXZ(bx: f32, bz: f32, cx: f32, cz: f32, side: f32) -> vec2f {
  let dx = bx - cx;
  let dz = bz - cz;
  return vec2f(cx + dx - side * floor(dx / side), cz + dz - side * floor(dz / side));
}

fn wxProject(rel: vec3f) -> vec4f {
  let v = rel * u.basis;
  let f0 = 1.0 / max(u.tanHalf, 1e-4);
  let aspect = u.res.x / max(u.res.y, 1.0);
  return vec4f(v.x * (f0 / aspect) + u.jitter.x * v.z, v.y * f0 + u.jitter.y * v.z, WX_CAM_NEAR, v.z);
}

fn wxClipGroundWater(xz: vec2f) -> vec2f {
  let rel = xz - clip.cam.xy;
  let lf = log2(max(max(abs(rel.x), abs(rel.y)) * clip.cam.z, 1e-6));
  let lc = clamp(ceil(lf), 0.0, WX_CLIP_LMAX);
  let l = i32(lc);
  let L = clip.lv[l];
  var v = textureSampleLevel(hTex, hSamp, (rel * L.z + L.xy) * WX_CLIP_INV_N, l, 0.0).rg;
  let b = clamp((lf - lc) / WX_CLIP_BLEND + 1.0, 0.0, 1.0);
  if (b > 0.0 && lc < WX_CLIP_LMAX) {
    let L1 = clip.lv[l + 1];
    v = mix(v, textureSampleLevel(hTex, hSamp, (rel * L1.z + L1.xy) * WX_CLIP_INV_N, l + 1, 0.0).rg, b);
  }
  return v;
}

fn wxKeyDir() -> vec3f { return sky.key.xyz; }

fn wxKeyCol(y: f32) -> vec3f {
  let kf = sqrt(clamp(y / WX_KEY_TOP, 0.0, 1.0)) * ${f(KEY_ALTS - 1)};
  let k = min(u32(kf), ${KEY_ALTS - 2}u);
  return mix(sky.keyCols[k].rgb, sky.keyCols[k + 1u].rgb, kf - f32(k)) * wxFx.bolt.w;
}

fn wxSkyAmb(n: vec3f, w: f32) -> vec3f {
  var c = mix(skyLight.ambAnti.rgb, skyLight.ambSun.rgb, 0.5 + 0.5 * dot(n.xz, sky.keyAz.xy));
  c = mix(c, skyLight.ambUp.rgb, max(n.y, 0.0));
  c = mix(c, skyLight.ambDown.rgb, max(-n.y, 0.0));
  return c * w;
}

fn wxFlashCol(rd: vec3f) -> vec3f {
  let fl = wxFx.flash.x;
  if (fl <= 0.001) { return vec3f(0.0); }
  let az = vec2f(wxFx.flash.y, wxFx.flash.z);
  let rLen = max(length(rd.xz), 1e-4);
  let dirAlign = 0.5 + 0.5 * dot(rd.xz / rLen, az);
  let inv = max(skyLight.grade.y, 0.05);
  return vec3f(0.62, 0.78, 1.05) * (fl * (0.45 + 0.95 * dirAlign) * clamp(inv * 0.45, 0.15, 1.6));
}

fn wxFogDepth(y0: f32, t: f32, rdy: f32, H: f32) -> f32 {
  let k = rdy * t / H;
  if (abs(k) < 1e-3) { return t * exp(-y0 / H); }
  return t * (exp(-y0 / H) - exp(-(y0 / H + k))) / k;
}

fn wxFog(col: vec3f, t: f32, rd: vec3f) -> vec3f {
  let y0 = max(u.camPos.y, 0.0);
  var od = WX_SIGMA_FOG * sky.fog.x * wxFogDepth(y0, t, rd.y, WX_FOG_H);
  if (sky.fog.y > 0.0) { od += sky.fog.y * wxFogDepth(max(y0 - u.camWater, 0.0), t, rd.y, sky.fog.z); }
  if (od < 0.0005) { return col; }
  let c1 = dot(rd.xz, sky.keyAz.xy) * inverseSqrt(max(dot(rd.xz, rd.xz), 1e-8));
  let ring = max(skyLight.hor.rgb + skyLight.hor1.rgb * c1 + skyLight.hor2.rgb * (2.0 * c1 * c1 - 1.0), vec3f(0.0));
  let air = mix(skyLight.hor.rgb, ring, exp(-abs(rd.y) * 7.0));
  let mu = dot(rd, wxKeyDir());
  let g = 0.72;
  let x = max(1.0 + g * g - 2.0 * g * mu, 1e-3);
  let hg = (1.0 - g * g) / (4.0 * WX_PI * x * sqrt(x));
  let tint = vec3f(sky.keyAz.z, sky.keyAz.w, sky.grade.w);
  let ins = air * sqrt(max(skyLight.grade.w, 0.0)) * tint + sky.camKey.rgb * (hg * 0.55);
  let T = exp(vec3f(-0.58, -0.72, -0.95) * od);
  return col * T + ins * (1.0 - T);
}

fn wxOutputTransform(col: vec3f) -> vec3f {
  var c = max(col * skyLight.grade.x, vec3f(0.0));
  let l = dot(c, WX_LUMA);
  c = c * mix(vec3f(0.9, 0.97, 1.14), vec3f(1.04, 1.0, 0.94), smoothstep(0.015, 0.35, l));
  c = c + vec3f(0.004, 0.006, 0.011) * (1.0 - smoothstep(0.0, 0.08, l));
  let ln = dot(c, WX_LUMA);
  c = mix(c, ln * vec3f(0.62, 0.82, 1.18), sky.grade.z * 0.4);
  c = clamp((c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14), vec3f(0.0), vec3f(1.0));
  let l2 = dot(c, WX_LUMA);
  return mix(vec3f(l2), c, sky.grade.y);
}

fn wxDisplay(col: vec3f) -> vec3f {
  if (WX_LINEAR_HDR) { return col; }
  return pow(max(wxOutputTransform(col), vec3f(0.0)), vec3f(1.0 / 2.2));
}

fn wxAdded(col: vec3f) -> vec3f {
  if (WX_LINEAR_HDR) { return max(col, vec3f(0.0)); }
  return max(wxDisplay(col) - wxDisplay(vec3f(0.0)), vec3f(0.0));
}

// Reversed-Z soft particle fade reading scene depth32float directly (zero copy).
fn fxSoftFade(fc: vec4f, viewZ: f32, fadeM: f32) -> f32 {
  let dims = vec2i(textureDimensions(fxDepthTex));
  let px = clamp(vec2i(fc.xy), vec2i(0), dims - vec2i(1));
  let d = textureLoad(fxDepthTex, px, 0);
  if (d <= 0.0) { return 1.0; }
  return clamp((WX_CAM_NEAR / d - viewZ) / max(fadeM, 0.12), 0.0, 1.0);
}

// Returns vec4f(lit6WayFactor, forwardSilver, coreThickness, opticalAlpha).
fn fxSampleSixWay(q: vec2f, phase: f32, rel: vec3f, right: vec3f, upv: vec3f) -> vec4f {
  let uv = clamp(q * 0.5 + 0.5, vec2f(0.0), vec2f(1.0));
  let fPos = fract(phase) * WX_SMOKE_N;
  let f0 = i32(floor(fPos)) % ${smokeFrames};
  let f1 = (f0 + 1) % ${smokeFrames};
  let t = fract(fPos);
  let flow = (textureSampleLevel(fxAtlas, fxAtlasSamp, uv, WX_L_SMOKE_FLOW + f0, 0.0).rg * 2.0 - 1.0) * (1.0 / 6.0);
  let uv0 = clamp(uv - flow * t, vec2f(0.01), vec2f(0.99));
  let uv1 = clamp(uv + flow * (1.0 - t), vec2f(0.01), vec2f(0.99));
  let rigA = mix(
    textureSampleLevel(fxAtlas, fxAtlasSamp, uv0, WX_L_SMOKE_A + f0, 0.0),
    textureSampleLevel(fxAtlas, fxAtlasSamp, uv1, WX_L_SMOKE_A + f1, 0.0),
    t,
  );
  let rigB = mix(
    textureSampleLevel(fxAtlas, fxAtlasSamp, uv0, WX_L_SMOKE_B + f0, 0.0),
    textureSampleLevel(fxAtlas, fxAtlasSamp, uv1, WX_L_SMOKE_B + f1, 0.0),
    t,
  );
  let dist = max(length(rel), 1e-3);
  let rd = rel / dist;
  let L = wxKeyDir();
  let lTan = vec3f(dot(L, right), dot(L, upv), dot(L, -rd));
  let wSun = vec3f(
    select(rigA.g, rigA.r, lTan.x >= 0.0),
    select(rigB.r, rigA.b, lTan.y >= 0.0),
    select(rigB.b, rigB.g, lTan.z >= 0.0),
  );
  let wSq = lTan * lTan;
  let sunTerm = dot(wSun, wSq) / max(wSq.x + wSq.y + wSq.z, 1e-4);
  let silver = pow(max(dot(rd, L), 0.0), 4.0) * (1.0 - rigB.a * 0.6);
  return vec4f(sunTerm, silver, rigB.a, rigA.a);
}

fn wxCullVert() -> vec4f {
  return vec4f(2.0, 2.0, 0.5, 1.0);
}

// ---- Layer 1: Near rain streaks & mid rain sheets -----------------------------------------------------
struct WxRainOut {
  @builtin(position) pos: vec4f,
  @location(0) rel: vec3f,
  @location(1) q: vec2f,
  @location(2) @interpolate(flat) kindInfo: vec4f, // x fade, y seed, z isMid (0/1), w viewZ
};

fn buildRainVert(vi: u32, ii: u32, isMid: bool) -> WxRainOut {
  var o: WxRainOut;
  o.pos = wxCullVert();
  o.rel = vec3f(0.0);
  o.q = vec2f(0.0);
  o.kindInfo = vec4f(0.0);

  let rain = clamp(wxFx.precip.x, 0.0, 1.0);
  let cap = select(WX_RAIN_NEAR_N, WX_RAIN_MID_N, isMid);
  let share = select(0.15 + 0.85 * rain, smoothstep(0.12, 1.0, rain), isMid);
  if (rain < 0.01 || f32(ii) >= share * f32(cap)) { return o; }

  let salt = select(101, 401, isMid);
  let h = vec3f(wxH(ii, salt), wxH(ii, salt + 1), wxH(ii, salt + 2));
  let h4 = wxH(ii, salt + 3);
  let t = u.time;
  let wSpd = wxFx.wind.z * 6.5;
  let gust = wxFx.wind.w;
  let windMul = select(1.2 + 0.9 * gust, 1.0 + 0.7 * gust, isMid);
  let wx = wxFx.wind.x * wSpd * windMul;
  let wz = wxFx.wind.y * wSpd * windMul;
  let fallSpd = select(15.5 + 5.0 * rain + 3.0 * h4, 11.5 + 4.0 * rain + 2.5 * h4, isMid);
  let vel = vec3f(wx, -fallSpd, wz);

  let boxSize = select(vec3f(32.0, 22.0, 32.0), vec3f(96.0, 48.0, 96.0), isMid);
  let corner = u.camPos - boxSize * 0.5;
  let base = h * boxSize + vel * t;
  let p = wxWrap3(base, corner, boxSize);

  // Skip near streaks buried under local terrain or water surface.
  if (!isMid) {
    let gw = wxClipGroundWater(p.xz);
    if (p.y < max(gw.x, gw.y) + 0.04) { return o; }
  }

  let relC = p - u.camPos;
  let dist = max(length(relC), 1e-3);
  let centerViewZ = dot(relC, u.basis[2]);
  let minViewZ = select(1.1, 10.0, isMid);
  if (centerViewZ < minViewZ) { return o; }
  let boxMax = max(max(abs(relC.x) / boxSize.x, abs(relC.y) / boxSize.y), abs(relC.z) / boxSize.z);
  let edgeFade = 1.0 - smoothstep(0.32, 0.49, boxMax);
  let eyeFade = select(smoothstep(1.2, 2.8, dist), smoothstep(12.0, 24.0, dist), isMid);
  let fade = edgeFade * eyeFade;
  if (fade <= 0.004) { return o; }

  let dir = normalize(vel);
  let toCam = -relC / dist;
  let side = normalize(cross(dir, toCam) + vec3f(1e-4, 0.0, 1e-4));
  let q = WX_CORNERS[vi];

  var halfW = max(0.009, 0.45 * u.footprint * dist);
  var halfLen = (0.38 + 0.42 * rain) * (0.7 + 0.55 * h4) * (1.0 + 0.14 * length(vel) / 16.0);
  if (isMid) {
    halfW = 0.55 + 0.75 * h.x;
    halfLen = 3.2 + 3.0 * h.y;
  }

  let rel = relC + side * (q.x * halfW) + dir * (q.y * halfLen);
  let viewZ = max(dot(rel, u.basis[2]), 0.25);

  o.pos = wxProject(rel);
  o.rel = rel;
  o.q = q;
  o.kindInfo = vec4f(fade, h4, select(0.0, 1.0, isMid), viewZ);
  return o;
}

@vertex
fn vsRainNear(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> WxRainOut {
  return buildRainVert(vi, ii, false);
}

@vertex
fn vsRainMid(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> WxRainOut {
  return buildRainVert(vi, ii, true);
}

@fragment
fn fsRain(i: WxRainOut) -> @location(0) vec4f {
  let isMid = i.kindInfo.z > 0.5;
  let dist = max(length(i.rel), 1e-3);
  let rd = i.rel / dist;
  let p = u.camPos + i.rel;
  let soft = fxSoftFade(i.pos, i.kindInfo.w, select(0.45, 2.8, isMid));

  var mask: f32;
  if (isMid) {
    // Multi-streak curtain sheet: soft diagonal rain shafts in parallax.
    let s1 = 1.0 - smoothstep(0.0, 0.24, abs(fract(i.q.x * 1.9 + i.kindInfo.y * 7.3) - 0.5));
    let s2 = 1.0 - smoothstep(0.0, 0.18, abs(fract(i.q.x * 3.1 - i.kindInfo.y * 4.1 + i.q.y * 0.08) - 0.5));
    let vEnv = (1.0 - smoothstep(0.15, 1.0, abs(i.q.y))) * (1.0 - smoothstep(0.45, 1.0, abs(i.q.x)));
    mask = (0.35 + 0.65 * max(s1, s2 * 0.75)) * vEnv;
  } else {
    // Tapered droplet streak: brighter leading tip (+q.y aligns along velocity downward).
    let across = 1.0 - smoothstep(0.0, 1.0, abs(i.q.x));
    let along = smoothstep(-1.0, 0.25, i.q.y) * (1.0 - smoothstep(0.7, 1.0, i.q.y));
    mask = across * across * along;
  }

  let baseAlpha = select(wxFx.bolt.z * (0.22 + 0.28 * wxFx.precip.x), 0.04 + 0.075 * wxFx.precip.x, isMid);
  let alpha = clamp(mask * baseAlpha * i.kindInfo.x * soft, 0.0, 0.75);
  if (alpha < 0.004) { discard; }

  let L = wxKeyDir();
  let sheen = pow(max(dot(rd, L), 0.0), 4.0) * 0.45;
  let light = wxKeyCol(p.y) * (0.22 + sheen) + wxSkyAmb(vec3f(0.0, 1.0, 0.0), 0.95) + wxFlashCol(rd) * 1.35;
  let tint = mix(vec3f(0.76, 0.84, 0.94), vec3f(0.88, 0.92, 0.98), clamp(i.kindInfo.y, 0.0, 1.0));
  let col = tint * light;
  let shown = wxDisplay(wxFog(col, dist, rd));
  return vec4f(shown * alpha, alpha);
}

// ---- Layer 2: Snow / Blizzard / Sand / Ash (6-way lit, terrain-following swirl) -----------------------
struct WxFlurryOut {
  @builtin(position) pos: vec4f,
  @location(0) rel: vec3f,
  @location(1) q: vec2f,
  @location(2) basisR: vec3f,
  @location(3) basisU: vec3f,
  @location(4) @interpolate(flat) kindInfo: vec4f, // x fade, y kind (0 snow, 1 sand, 2 ash), z seed, w viewZ
  @location(5) @interpolate(flat) extra: vec2f, // x size, y phase
};

@vertex
fn vsFlurry(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> WxFlurryOut {
  var o: WxFlurryOut;
  o.pos = wxCullVert();
  o.rel = vec3f(0.0);
  o.q = vec2f(0.0);
  o.basisR = vec3f(1.0, 0.0, 0.0);
  o.basisU = vec3f(0.0, 1.0, 0.0);
  o.kindInfo = vec4f(0.0);
  o.extra = vec2f(0.0);

  let snow = max(wxFx.precip.y, 0.0);
  let sand = select(0.0, max(wxFx.precip.z, 0.0), wxFx.precip.z >= 0.16); // No sandstorm puffs during light heat haze!
  let ash = max(wxFx.precip.w, 0.0);
  let total = snow + sand + ash;
  if (total < 0.01) { return o; }

  let dens = clamp(total, 0.0, 1.0);
  if (f32(ii) >= (0.10 + 0.90 * dens) * f32(WX_FLURRY_N)) { return o; }

  let h = vec3f(wxH(ii, 701), wxH(ii, 702), wxH(ii, 703));
  let h4 = wxH(ii, 704);
  let hKind = wxH(ii, 705);
  let pick = hKind * total;
  var kind = 0.0; // snow
  if (pick > snow + sand) {
    kind = 2.0; // ash
  } else if (pick > snow) {
    kind = 1.0; // sand
  }

  let t = u.time;
  let fi = f32(ii);
  // Cap lateral wind speed so particles drift gently downward/across instead of blasting straight into the lens.
  let rawWX = wxFx.wind.x * wxFx.wind.z;
  let rawWZ = wxFx.wind.y * wxFx.wind.z;
  let wLen = length(vec2f(rawWX, rawWZ));
  let wCap = min(wLen * 2.2, 2.2) / max(wLen, 1e-4);
  let wx = rawWX * wCap;
  let wz = rawWZ * wCap;
  let gust = wxFx.wind.w;

  var vel: vec3f;
  var boxSize: vec3f;
  var size: f32;
  var swirlAmp: f32;

  if (kind < 0.5) {
    // Snow / Blizzard: fine delicate drifting snow flecks kept well outside the camera lens.
    let bliz = smoothstep(0.55, 1.0, snow);
    vel = vec3f(wx * (0.75 + 0.35 * bliz + 0.20 * gust), -1.35 - 1.05 * bliz - 0.45 * h4, wz * (0.75 + 0.35 * bliz + 0.20 * gust));
    boxSize = vec3f(58.0, 30.0, 58.0);
    size = mix(0.024 + 0.022 * h4, 0.030 + 0.026 * h4, bliz);
    swirlAmp = 0.55 + 0.85 * bliz + 0.35 * gust;
  } else if (kind < 1.5) {
    // Sandstorm: low translucent wind-swept desert dust ribbons (no floating polka-dot clouds in sky).
    vel = vec3f(wx * (1.35 + 0.45 * gust), -0.35 + 0.20 * (h4 - 0.5), wz * (1.35 + 0.45 * gust));
    boxSize = vec3f(78.0, 12.0, 78.0);
    size = 0.42 + 0.58 * h4;
    swirlAmp = 0.85 + 0.35 * gust;
  } else {
    // Volcanic ash: tiny matte wind-tumbling soot flakes (NOT big glossy silver pearls!).
    vel = vec3f(wx * (0.55 + 0.25 * gust), -0.55 - 0.45 * h4, wz * (0.55 + 0.25 * gust));
    boxSize = vec3f(48.0, 24.0, 48.0);
    size = 0.016 + 0.026 * h4;
    swirlAmp = 0.65;
  }

  let corner = u.camPos - boxSize * 0.5;
  let swirl = vec3f(
    sin(t * (0.9 + 0.7 * h.x) + fi * 1.13) * swirlAmp,
    sin(t * (0.65 + 0.5 * h.y) + fi * 0.77) * (0.45 * swirlAmp),
    cos(t * (0.83 + 0.6 * h.z) + fi * 1.31) * swirlAmp,
  );
  var p = wxWrap3(h * boxSize + vel * t + swirl, corner, boxSize);

  // Terrain-following swirl & slope lift (Ghost of Tsushima vorticle feel):
  // lift particles smoothly above slopes and kick windward particles upward along ridge faces.
  let gw = wxClipGroundWater(p.xz);
  let surf = max(gw.x, gw.y);
  let windDir = normalize(vec2f(wxFx.wind.x, wxFx.wind.y) + vec2f(1e-4, 0.0));
  let gwAhead = wxClipGroundWater(p.xz + windDir * 2.5);
  let slopeLift = max((gwAhead.x - gw.x) * 0.4, 0.0);
  let minClear = surf + select(0.25 + size * 0.4, 0.4 + size * 0.25, kind > 0.5 && kind < 1.5);
  if (p.y < minClear + slopeLift * 3.0) {
    let liftAmt = max(minClear - p.y, 0.0) + slopeLift * (0.6 + 0.4 * wxFx.wind.z);
    p.y = p.y + liftAmt * select(0.85, 0.95, kind > 0.5 && kind < 1.5);
  }

  let relC = p - u.camPos;
  let dist = max(length(relC), 1e-3);
  let stretchX = select(1.0, 2.85, kind > 0.5 && kind < 1.5);
  // Cull entire quad uniformly well before approaching the camera lens (no screen-rushing orbs!).
  let centerViewZ = dot(relC, u.basis[2]);
  let minViewZ = select(select(5.5, 4.5, kind > 1.5), 10.0, kind > 0.5 && kind < 1.5);
  if (centerViewZ < max(minViewZ, size * 3.5 + 2.0)) { return o; }
  let boxMax = max(max(abs(relC.x) / boxSize.x, abs(relC.y) / boxSize.y), abs(relC.z) / boxSize.z);
  let eyeMin = select(select(5.5, 4.5, kind > 1.5), 10.0, kind > 0.5 && kind < 1.5);
  let eyeMax = select(select(13.0, 9.5, kind > 1.5), 20.0, kind > 0.5 && kind < 1.5);
  let fade = (1.0 - smoothstep(0.30, 0.48, boxMax)) * smoothstep(eyeMin, eyeMax, dist);
  if (fade <= 0.004) { return o; }

  let toCam = -relC / dist;
  let rightBase = normalize(cross(vec3f(0.0, 1.0, 0.0), toCam) + vec3f(1e-4, 0.0, 1e-4));
  let upBase = cross(toCam, rightBase);
  let spin = h.x * 6.2831853 + t * (0.35 + 1.2 * h4) * select(1.0, -1.0, h.y > 0.5);
  let cs = cos(spin);
  let sn = sin(spin);
  let right = rightBase * cs + upBase * sn;
  let upv = -rightBase * sn + upBase * cs;
  let q = WX_CORNERS[vi];

  // Elongate billowing sand puffs slightly along horizontal wind direction.
  let rel = relC + (right * (q.x * stretchX) + upv * q.y) * size;
  let viewZ = max(dot(rel, u.basis[2]), 0.25);

  o.pos = wxProject(rel);
  o.rel = rel;
  o.q = q;
  o.basisR = right;
  o.basisU = upv;
  o.kindInfo = vec4f(fade, kind, h4, viewZ);
  o.extra = vec2f(size, h.z + t * select(0.18, 0.32, kind > 0.5 && kind < 1.5));
  return o;
}

@fragment
fn fsFlurry(i: WxFlurryOut) -> @location(0) vec4f {
  let dist = max(length(i.rel), 1e-3);
  let rd = i.rel / dist;
  let p = u.camPos + i.rel;
  let kind = i.kindInfo.y;
  let s6 = fxSampleSixWay(i.q, i.extra.y, i.rel, normalize(i.basisR), normalize(i.basisU));
  let soft = fxSoftFade(i.pos, i.kindInfo.w, max(0.35, i.extra.x * 0.85));

  var baseCol: vec3f;
  var alpha: f32;
  let r = length(i.q);

  if (kind < 0.5) {
    // Snow / Blizzard: crisp delicate matte flakes (no sphere shading).
    let flake = 1.0 - smoothstep(0.18, 0.92, r);
    alpha = flake * (0.58 + 0.25 * wxFx.precip.y) * i.kindInfo.x * soft;
    baseCol = vec3f(0.92, 0.95, 1.0);
  } else if (kind < 1.5) {
    // Sandstorm: soft warm ochre haze ribbons (never opaque polka-dot clouds).
    let sandMask = s6.w * (1.0 - smoothstep(0.22, 0.95, r));
    alpha = sandMask * (0.032 + 0.055 * wxFx.precip.z) * i.kindInfo.x * soft;
    baseCol = mix(vec3f(0.76, 0.56, 0.30), vec3f(0.90, 0.72, 0.44), i.kindInfo.z);
  } else {
    // Volcanic ash: gentle matte wind-tumbling soot chips (no screen-stuck flickering embers).
    let chip = length(vec2f(i.q.x * 1.45, i.q.y * (0.78 + 0.35 * sin(i.q.x * 3.1 + i.kindInfo.z * 19.0))));
    let flake = 1.0 - smoothstep(0.32, 0.82, chip);
    alpha = flake * (0.65 + 0.25 * wxFx.precip.w) * i.kindInfo.x * soft;
    if (alpha < 0.004) { discard; }
    let ashAmb = wxSkyAmb(vec3f(0.0, 1.0, 0.0), 0.55) + wxKeyCol(p.y) * 0.18;
    let ashCol = mix(vec3f(0.09, 0.08, 0.09), vec3f(0.18, 0.16, 0.15), i.kindInfo.z) * ashAmb;
    let shownAsh = wxDisplay(wxFog(ashCol, dist, rd));
    return vec4f(shownAsh * alpha, alpha);
  }

  if (alpha < 0.004) { discard; }
  let L = wxKeyDir();
  let keyL = wxKeyCol(p.y) * (0.22 + 0.78 * s6.x);
  let silver = wxKeyCol(p.y) * (s6.y * select(0.45, 0.6, kind > 0.5 && kind < 1.5));
  let ambL = wxSkyAmb(vec3f(0.0, 1.0, 0.0), 0.45 + 0.55 * s6.x);
  let col = baseCol * (keyL + ambL + wxFlashCol(rd)) + silver * (0.25 + 0.75 * max(dot(rd, L), 0.0));
  let shown = wxDisplay(wxFog(col, dist, rd));
  return vec4f(shown * alpha, alpha);
}

// ---- Layer 3: Ground rain mist & splash spray (1024 low quads hugging terrain/water) ------------------
struct WxMistOut {
  @builtin(position) pos: vec4f,
  @location(0) rel: vec3f,
  @location(1) q: vec2f,
  @location(2) basisR: vec3f,
  @location(3) basisU: vec3f,
  @location(4) @interpolate(flat) kindInfo: vec4f, // x fade, y isSplash (0/1), z life, w viewZ
  @location(5) @interpolate(flat) extra: vec2f, // x size, y phase
};

@vertex
fn vsMist(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> WxMistOut {
  var o: WxMistOut;
  o.pos = wxCullVert();
  o.rel = vec3f(0.0);
  o.q = vec2f(0.0);
  o.basisR = vec3f(1.0, 0.0, 0.0);
  o.basisU = vec3f(0.0, 1.0, 0.0);
  o.kindInfo = vec4f(0.0);
  o.extra = vec2f(0.0);

  let rain = clamp(wxFx.precip.x, 0.0, 1.0);
  if (rain < 0.02 || f32(ii) >= (0.12 + 0.88 * rain) * f32(WX_MIST_SPLASH_N)) { return o; }

  let h = vec3f(wxH(ii, 901), wxH(ii, 902), wxH(ii, 903));
  let h4 = wxH(ii, 904);
  let t = u.time;
  let q = WX_CORNERS[vi];

  // Ground / water splash crowns hovering right on surf height in a 34 m XZ ring around the camera.
  let side = 34.0;
  let wxz = wxWrapXZ(h.x * side, h.y * side, u.camPos.x - side * 0.5, u.camPos.z - side * 0.5, side);
  let gw = wxClipGroundWater(wxz);
  let surf = max(gw.x, gw.y);
  let isWater = gw.y > gw.x + 0.03;
  let life = fract(t * (2.0 + 1.4 * h4) + h.z);
  let size = mix(0.14, 0.42 + 0.25 * rain, life) * (0.75 + 0.5 * h4);
  let pos = vec3f(wxz.x, surf + mix(0.05, 0.16, life), wxz.y);
  let relC = pos - u.camPos;
  let dist = max(length(relC), 1e-3);
  if (dot(relC, u.basis[2]) < size + 0.6) { return o; }
  let boxMax = max(abs(relC.x), abs(relC.z)) / side;
  let env = smoothstep(0.0, 0.18, life) * (1.0 - life) * (1.0 - life);
  let fade = env * (1.0 - smoothstep(0.32, 0.49, boxMax)) * smoothstep(0.8, 2.2, dist);
  if (fade <= 0.004) { return o; }
  let toCam = -relC / dist;
  let right = normalize(cross(vec3f(0.0, 1.0, 0.0), toCam) + vec3f(1e-4, 0.0, 1e-4));
  let upv = select(vec3f(0.0, 1.0, 0.0), normalize(cross(toCam, right) + vec3f(0.0, 0.4, 0.0)), isWater);

  let rel = relC + (right * q.x + upv * q.y) * size;
  let viewZ = max(dot(rel, u.basis[2]), 0.25);

  o.pos = wxProject(rel);
  o.rel = rel;
  o.q = q;
  o.basisR = right;
  o.basisU = upv;
  o.kindInfo = vec4f(fade, 1.0, life, viewZ);
  o.extra = vec2f(size, h.z);
  return o;
}

@fragment
fn fsMist(i: WxMistOut) -> @location(0) vec4f {
  let dist = max(length(i.rel), 1e-3);
  let rd = i.rel / dist;
  let p = u.camPos + i.rel;
  let soft = fxSoftFade(i.pos, i.kindInfo.w, 0.35);
  let light = wxKeyCol(p.y) * 0.32 + wxSkyAmb(vec3f(0.0, 1.0, 0.0), 0.9) + wxFlashCol(rd);
  let uv = clamp(i.q * 0.5 + 0.5, vec2f(0.0), vec2f(1.0));
  let mask = textureSampleLevel(fxAtlas, fxAtlasSamp, uv, WX_L_SPLASH, 0.0).r;
  let alpha = clamp(mask * (0.28 + 0.32 * wxFx.precip.x) * i.kindInfo.x * soft, 0.0, 0.65);
  if (alpha < 0.004) { discard; }
  let col = vec3f(0.84, 0.90, 0.96) * light;
  let shown = wxDisplay(wxFog(col, dist, rd));
  return vec4f(shown * alpha, alpha);
}

// ---- Layer 4: Procedural branching lightning bolt ribbons (additive HDR, > 6.0 bloom core) ------------
struct WxBoltOut {
  @builtin(position) pos: vec4f,
  @location(0) rel: vec3f,
  @location(1) side: f32,                       // -1 .. +1 across ribbon width
  @location(2) @interpolate(flat) bright: f32,  // per-segment brightness multiplier
  @location(3) @interpolate(flat) viewZ: f32,
};

@vertex
fn vsBolt(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> WxBoltOut {
  var o: WxBoltOut;
  o.pos = wxCullVert();
  o.rel = vec3f(0.0);
  o.side = 0.0;
  o.bright = 0.0;
  o.viewZ = 1.0;

  let segCount = u32(wxFx.flash.w + 0.5);
  if (ii >= segCount || wxFx.bolt.y <= 0.004) { return o; }

  let s0 = boltSegs[ii * 2u];
  let s1 = boltSegs[ii * 2u + 1u];
  let p0 = s0.xyz;
  let p1 = s1.xyz;
  let segVec = p1 - p0;
  let segLen = max(length(segVec), 1e-3);
  let dir = segVec / segLen;

  let q = WX_CORNERS[vi];
  let mid = (p0 + p1) * 0.5;
  let relMid = mid - u.camPos;
  let dist = max(length(relMid), 1e-3);
  let toCam = -relMid / dist;
  let right = normalize(cross(dir, toCam) + vec3f(1e-4, 0.0, 1e-4));

  // Minimum pixel width keeps distant strikes crisp; halo spans 3.2x core radius.
  let minCore = 1.35 * u.footprint * dist;
  let coreW = max(s0.w, minCore);
  let ribbonHalfW = coreW * 3.4;
  // Tiny overlap past segment ends closes cracks at sharp midpoint-displacement bends.
  let endPad = min(coreW * 0.65, segLen * 0.25);
  let alongPos = select(p0 - dir * endPad, p1 + dir * endPad, q.y > 0.0);
  let rel = (alongPos - u.camPos) + right * (q.x * ribbonHalfW);
  let viewZ = max(dot(rel, u.basis[2]), 0.15);

  o.pos = wxProject(rel);
  o.rel = rel;
  o.side = q.x;
  o.bright = s1.w * (s0.w / coreW);
  o.viewZ = viewZ;
  return o;
}

@fragment
fn fsBolt(i: WxBoltOut) -> @location(0) vec4f {
  let s = abs(i.side);
  let edgeCut = 1.0 - smoothstep(0.68, 1.0, s);
  if (edgeCut <= 0.001) { discard; }
  let soft = fxSoftFade(i.pos, i.viewZ, 0.6);
  let flash = wxFx.bolt.y;
  // HDR intensity > 6.0 drives the existing 5-mip bloom for core + wide atmospheric halo.
  let core = exp(-22.0 * s * s);
  let halo = exp(-3.4 * s * s);
  let intensity = (14.5 * core + 3.2 * halo) * edgeCut * flash * max(i.bright, 0.1) * soft;
  let rad = mix(vec3f(0.45, 0.68, 1.0), vec3f(1.0, 0.98, 1.0), core) * intensity;
  let dist = max(length(i.rel), 1e-3);
  let rd = i.rel / dist;
  let fogged = max(wxFog(rad, dist, rd) - wxFog(vec3f(0.0), dist, rd), vec3f(0.0));
  return vec4f(wxAdded(fogged), 0.0);
}
`;
}
