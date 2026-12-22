/**
 * Pass 2 — Half-Resolution (0.5x) Screen-Space Height Fog + Half-Res Linear Depth (MRT, draw(3)).
 *   @location(0) fogHalfTex   (rgba16float): premultiplied stylized fog RGBA
 *   @location(1) depthHalfTex (r32float):    linearized view-space depth for bilateral upsample
 * Zero vertex buffers. Aggressive sky/slab early-out. Dual-phase flow-mapped noise.
 */

import { FOG_GRID_SIZE, FOG_MAX_LIGHTS, FOG_WORLD_SIZE } from '../types';
import { DEFAULT_TERRAIN_WGSL } from './terrainStub.wgsl';

export interface FogHalfResOpts {
  reverseZ?: boolean;
  terrainWgsl?: string;
  invExposureExpr?: string;
  fogGroup?: number;
}

export function buildFogHalfResWGSL(opts: FogHalfResOpts = {}): string {
  const reverseZ = opts.reverseZ ?? false;
  const terrainCode = opts.terrainWgsl ?? DEFAULT_TERRAIN_WGSL;
  const invExExpr = opts.invExposureExpr ?? 'fog.sunDirAndInvEx.w';
  const fg = opts.fogGroup ?? 0;
  return /* wgsl */ `
${terrainCode}

// Toggle for standard WebGPU [0, 1] NDC depth vs reversed-Z infinite far plane.
const REVERSE_Z: bool = ${reverseZ};
const GRID_N_F: f32 = ${FOG_GRID_SIZE}.0;
const WORLD_SIZE: f32 = ${FOG_WORLD_SIZE.toFixed(1)};
const INV_WORLD: f32 = ${1 / FOG_WORLD_SIZE};
const LUMA: vec3f = vec3f(0.2126, 0.7152, 0.0722);

// FogUniforms: mat4x4f + 19 vec4f = 368 bytes (23 * 16 B, exact 1:1 with TS Float32Array).
struct FogUniforms {
  invViewProj: mat4x4f,    // floats  0..15
  camPosAndTime: vec4f,    // floats 16..19: camX, camY, camZ, time
  winAndMod: vec4f,        // floats 20..23: winOriginX, winOriginZ, originModX, originModZ
  sunDirAndInvEx: vec4f,   // floats 24..27: sunX, sunY, sunZ, invExposure
  sunColAndNear: vec4f,    // floats 28..31: sunR, sunG, sunB, cameraNear
  shadowColAndAlpha: vec4f,// floats 32..35: shR, shG, shB, alphaScale
  litColAndRim: vec4f,     // floats 36..39: litR, litG, litB, rimStrength
  fogParams: vec4f,        // floats 40..43: baseThickness, maxFogHeight, restDensity, flowSpeed
  flowAndShade: vec4f,     // floats 44..47: flowStrength, normalSoftness, depthFadeScale, ignStrength
  worldAndOrigin: vec4f,   // floats 48..51: worldSize, maxDist, originX, originZ
  misc: vec4f,             // floats 52..55: cameraFar, nLights, activeFlag, windX
  windAndMisc: vec4f,      // floats 56..59: windZ, sharpness, wispStrength, stepCount
  lightPos: array<vec4f, ${FOG_MAX_LIGHTS}>, // floats 60..75
  lightCol: array<vec4f, ${FOG_MAX_LIGHTS}>, // floats 76..91
};

@group(${fg}) @binding(0) var<uniform> fog: FogUniforms;
@group(${fg}) @binding(1) var stateTex: texture_2d<f32>;
@group(${fg}) @binding(2) var repeatSamp: sampler;
@group(${fg}) @binding(3) var noiseTex: texture_2d<f32>;
@group(${fg}) @binding(4) var sceneDepth: texture_depth_2d;

struct FogHalfOut {
  @location(0) color: vec4f,
  @location(1) linDepth: f32,
};

@vertex
fn vsFogHalf(@builtin(vertex_index) vi: u32) -> @builtin(position) vec4f {
  let x = f32(i32(vi & 1u) * 4 - 1);
  let y = f32(i32(vi & 2u) * 2 - 1);
  return vec4f(x, y, 0.0, 1.0);
}

fn linearizeDepth(d: f32, nearP: f32, farP: f32) -> f32 {
  if (REVERSE_Z) {
    if (d <= 1e-6) { return farP; }
    return min(nearP / d, farP);
  }
  if (d >= 1.0 - 1e-6) { return farP; }
  return min((nearP * farP) / max(farP - d * (farP - nearP), 1e-4), farP);
}

// Static spatial Interleaved Gradient Noise (breaks 3–4 step slicing with zero frame-strobing shimmer).
fn ign2(p: vec2f) -> f32 {
  return fract(52.9829189 * fract(dot(p, vec2f(0.06711056, 0.00583715))));
}

fn sampleFluid(worldXZ: vec2f) -> vec4f {
  let rel = worldXZ - fog.winAndMod.xy;
  let edge = min(min(rel.x, WORLD_SIZE - rel.x), min(rel.y, WORLD_SIZE - rel.y));
  let rest = vec4f(0.0, 0.0, fog.fogParams.z, 0.0);
  if (edge <= 0.0) { return rest; }
  let uv = rel * INV_WORLD + fog.winAndMod.zw / GRID_N_F;
  let st = textureSampleLevel(stateTex, repeatSamp, uv, 0.0);
  let w = smoothstep(0.0, 4.5, edge);
  return mix(rest, st, w);
}

fn sampleFlowNoise(worldXZ: vec2f, vel: vec2f, t: f32, dist: f32) -> f32 {
  let fs = fog.fogParams.w;
  let str = fog.flowAndShade.x;
  let scale = 0.048;
  let phase0 = fract(t * fs);
  let phase1 = fract(t * fs + 0.5);
  let blend = abs(2.0 * phase0 - 1.0);
  let drift = clamp(vec2f(fog.misc.w, fog.windAndMisc.x), vec2f(-2.0), vec2f(2.0)) * (t * 0.0045);

  let uv0 = worldXZ * scale - vel * (phase0 * str) - drift;
  let uv1 = worldXZ * scale - vel * (phase1 * str) - drift + vec2f(0.29, 0.17);
  let n0 = textureSampleLevel(noiseTex, repeatSamp, uv0, 0.0);
  let n1 = textureSampleLevel(noiseTex, repeatSamp, uv1, 0.0);
  let base = mix(mix(n0.r, n1.r, blend), mix(n0.g, n1.g, blend), 0.55);

  // Fade fine detail cleanly with distance to eliminate horizon shimmer.
  let fineW = 0.36 * (1.0 - smoothstep(16.0, 48.0, dist));
  var combined = base;
  if (fineW > 0.005) {
    let warp = (mix(n0.ba, n1.ba, blend) - vec2f(0.5)) * 0.07;
    let fine = textureSampleLevel(noiseTex, repeatSamp, worldXZ * 0.098 + warp - drift * 1.25, 0.0).g;
    combined = mix(base, fine, fineW);
  }
  return clamp(combined, 0.0, 1.15);
}

fn shadeStylizedFog(pos: vec3f, viewDir: vec3f, nrm: vec3f, dens: f32) -> vec3f {
  let sunDir = fog.sunDirAndInvEx.xyz;
  let invEx = ${invExExpr};
  let sunCol = fog.sunColAndNear.xyz;

  // Painterly two-tone cel ramp: deep chromatic shadow vs warm sunlit crest highlight.
  let ndl = dot(nrm, sunDir);
  let ramp = smoothstep(-0.24, 0.54, ndl);
  let shCol = fog.shadowColAndAlpha.rgb;
  let litCol = fog.litColAndRim.rgb * (0.62 + 0.38 * sunCol);
  var col = mix(shCol, litCol, ramp) * invEx;

  // Backlit wake rim glow on BOTH hollowed trench walls (0.14..0.68) AND piled-up crests (1.0..1.55).
  let fwd = pow(clamp(dot(viewDir, -sunDir), 0.0, 1.0), 4.0);
  let trenchWall = smoothstep(0.08, 0.32, dens) * (1.0 - smoothstep(0.58, 1.08, dens));
  let crestRim = smoothstep(0.98, 1.45, dens) * 0.65;
  let edgePeak = clamp(trenchWall + crestRim, 0.0, 1.15);
  let rimTint = mix(fog.litColAndRim.rgb, vec3f(1.0, 0.94, 0.78), 0.48) * sunCol * invEx;
  col = col + rimTint * (fwd * edgePeak * fog.litColAndRim.w * 0.68 + crestRim * 0.10);

  // Up to 4 dynamic point lights (torches, magic, campfires) evaluated cheaply at half-res.
  let nL = i32(fog.misc.y + 0.5);
  for (var k = 0; k < nL; k = k + 1) {
    let lp = fog.lightPos[k];
    let lc = fog.lightCol[k];
    let dVec = lp.xyz - pos;
    let d2 = dot(dVec, dVec);
    let r = max(lp.w, 1.0);
    if (d2 >= r * r) { continue; }
    let att = pow(1.0 - sqrt(d2) / r, 2.2);
    col = col + lc.rgb * (min(lc.w, 2.5) * att * invEx * 0.18 * (0.55 + 0.45 * edgePeak));
  }

  // Clamp peak luminance against HDR bloom whiteout while keeping sunlit crests crisp.
  let maxLum = 0.82 * invEx;
  let lum = max(dot(col, LUMA), 1e-5);
  return col * min(1.0, maxLum / lum);
}

@fragment
fn fsFogHalf(@builtin(position) fc: vec4f) -> FogHalfOut {
  var out: FogHalfOut;
  let fullDims = vec2i(textureDimensions(sceneDepth));
  let halfDims = max(vec2f(fullDims) * 0.5, vec2f(1.0));
  let uv = clamp(fc.xy / halfDims, vec2f(0.0), vec2f(1.0));
  let fpx = clamp(vec2i(uv * vec2f(fullDims)), vec2i(0), fullDims - vec2i(1));

  let d = textureLoad(sceneDepth, fpx, 0);
  let nearP = fog.sunColAndNear.w;
  let farP = fog.misc.x;
  let linZ = linearizeDepth(d, nearP, farP);
  out.linDepth = linZ;
  out.color = vec4f(0.0);

  if (fog.misc.z < 0.5) { return out; }

  // Aggressive sky early-out.
  let isSky = select(d >= 1.0 - 1e-6, d <= 1e-6, REVERSE_Z);
  if (isSky) { return out; }

  // Reconstruct pixel world position (or chunk-local position) from depth using invViewProj.
  let ndc = vec2f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
  let clipPos = vec4f(ndc.x, ndc.y, d, 1.0);
  let wp4 = fog.invViewProj * clipPos;
  if (abs(wp4.w) < 1e-6) { return out; }
  let worldPos = wp4.xyz / wp4.w;

  let camPos = fog.camPosAndTime.xyz;
  let rayVec = worldPos - camPos;
  let sceneT = length(rayVec);
  if (sceneT < 0.35) { return out; }
  let maxDist = fog.worldAndOrigin.y;
  let rayDir = rayVec / sceneT;
  let tMax = min(sceneT, maxDist);

  // Aggressive ground-slab early-out (skip rays looking high above the terrain fog ceiling).
  let maxFogH = fog.fogParams.y;
  let camGround = getTerrainHeight(camPos.xz);
  let hitGround = getTerrainHeight(worldPos.xz);
  if (camPos.y > camGround + maxFogH + 0.35 && worldPos.y > hitGround + maxFogH + 0.35 && rayDir.y > 0.08) {
    return out;
  }

  let steps = i32(clamp(fog.windAndMisc.w, 3.0, 4.0));
  let baseThick = fog.fogParams.x;
  let normSoft = fog.flowAndShade.y;
  let depthFadeK = fog.flowAndShade.z;
  let ignAmt = fog.flowAndShade.w;
  let alphaScale = fog.shadowColAndAlpha.w;
  let tNow = fog.camPosAndTime.w;
  let originXZ = fog.worldAndOrigin.zw;

  // Concentrate micro-steps near the foreground slab; add calm spatial IGN jitter to remove banding.
  let tStart = 0.65;
  if (tMax <= tStart) { return out; }
  let span = tMax - tStart;
  let jitter = (ign2(fc.xy) - 0.5) * ignAmt;

  // Focus 3 of 4 steps tightly inside the interactive wake window (1..24 m), 4th step covers valley tail.
  let estEntry = select(tStart, max(tStart, tMax - maxFogH / max(-rayDir.y, 0.14) - 2.5), camPos.y > hitGround + maxFogH * 2.2 && rayDir.y < -0.15);
  let nearEnd = min(tMax, 38.0);
  let mSpan = max(nearEnd - estEntry, 0.25);

  var accCol = vec3f(0.0);
  var accA = 0.0;

  for (var i = 0; i < steps; i = i + 1) {
    let uMid = clamp((f32(i) + 0.5 + jitter) / f32(steps), 0.02, 0.99);
    let uPrev = f32(i) / f32(steps);
    let uNext = f32(i + 1) / f32(steps);
    let isTail = i == steps - 1 && tMax > nearEnd;
    let t = select(estEntry + mSpan * mix(uMid, uMid * uMid, 0.52), mix(nearEnd, tMax, 0.45), isTail);
    let t0 = select(estEntry + mSpan * mix(uPrev, uPrev * uPrev, 0.52), nearEnd, isTail);
    let t1 = select(estEntry + mSpan * mix(uNext, uNext * uNext, 0.52), tMax, isTail);
    let stepLen = max(t1 - t0, 0.35);
    if (t >= sceneT || accA >= 0.80) { break; }

    let pos = camPos + rayDir * t;
    let ground = getTerrainHeight(pos.xz);
    let hAbove = pos.y - ground;
    if (hAbove < -0.22 || hAbove > maxFogH + 0.22) { continue; }

    let st = sampleFluid(pos.xz);
    let fluidDens = st.z;
    let parted = smoothstep(0.10, 0.42, fluidDens);
    if (parted < 0.01) { continue; }

    let noiseXZ = pos.xz + originXZ;
    let vel = st.xy;
    let detail = sampleFlowNoise(noiseXZ, vel, tNow, t);

    // Low resting blanket that physically piles up taller along compressed wake ridges (>1.0)!
    let ridgeLift = smoothstep(0.95, 1.55, fluidDens) * 0.46;
    let fogTop = ground + min(baseThick * (0.28 + 0.68 * fluidDens) * (0.76 + 0.34 * detail) + ridgeLift, maxFogH);
    let distBelow = fogTop - pos.y;
    if (distBelow <= 0.0) { continue; }

    let vFrac = clamp(distBelow / max(fogTop - ground, 0.14), 0.0, 1.0);
    let heightMask = smoothstep(0.0, 0.52, vFrac) * mix(0.46, 1.0, vFrac * vFrac);
    let camClear = smoothstep(1.1, 2.8, t);
    let groundSoft = smoothstep(-0.18, 0.15, hAbove);
    let distFade = 1.0 - smoothstep(maxDist * 0.34, maxDist * 0.85, t);
    let sceneSoft = clamp((sceneT - t) * depthFadeK, 0.0, 1.0);
    let ridgeBoost = 1.0 + smoothstep(0.92, 1.52, fluidDens) * 0.78;

    let localDens = clamp(heightMask * parted * fluidDens * (0.52 + 0.85 * detail) * ridgeBoost, 0.0, 1.6);
    let stepA = clamp(1.0 - exp(-localDens * alphaScale * stepLen * 0.24), 0.0, 0.54) * camClear * groundSoft * distFade * sceneSoft;
    if (stepA < 0.004) { continue; }

    // Flow-advected 3D crest normal so sunlit billows physically twist & roll along wakes.
    let epsN = 0.75;
    let flowOff = vel * (fract(tNow * fog.fogParams.w) * fog.flowAndShade.x * 0.85);
    let nL = sampleFluid(pos.xz + vec2f(-epsN, 0.0)).z * 0.92 + textureSampleLevel(noiseTex, repeatSamp, (noiseXZ + vec2f(-epsN, 0.0)) * 0.048 - flowOff, 0.0).g * 0.44;
    let nR = sampleFluid(pos.xz + vec2f(epsN, 0.0)).z * 0.92 + textureSampleLevel(noiseTex, repeatSamp, (noiseXZ + vec2f(epsN, 0.0)) * 0.048 - flowOff, 0.0).g * 0.44;
    let nD = sampleFluid(pos.xz + vec2f(0.0, -epsN)).z * 0.92 + textureSampleLevel(noiseTex, repeatSamp, (noiseXZ + vec2f(0.0, -epsN)) * 0.048 - flowOff, 0.0).g * 0.44;
    let nU = sampleFluid(pos.xz + vec2f(0.0, epsN)).z * 0.92 + textureSampleLevel(noiseTex, repeatSamp, (noiseXZ + vec2f(0.0, epsN)) * 0.048 - flowOff, 0.0).g * 0.44;
    let nrm = normalize(vec3f(nL - nR, normSoft, nD - nU));

    let lit = shadeStylizedFog(pos, rayDir, nrm, localDens);
    accCol = accCol + lit * (stepA * (1.0 - accA));
    accA = accA + stepA * (1.0 - accA);
  }

  out.color = vec4f(accCol, clamp(accA, 0.0, 0.78));
  return out;
}
`;
}
