/**
 * Procedural GPU-baked VFX flipbook & 6-way smoke lightmap shaders (zero image files).
 * ---------------------------------------------------------------------------
 * Generates four crisp, mipmapped 2D-array textures once per GPUDevice:
 *   smokeRigA  (128^2 x 32): RGB = Beer-Lambert directional light (+X, -X, +Y), A = density
 *   smokeRigB  (128^2 x 32): RGB = directional light (-Y, +Z, -Z), A = core thickness
 *   smokeFlow  (128^2 x 32): RG = cyclic optical-flow displacement (frame i -> i+1), B = wispy detail, A = soft mask
 *   flameSheet (128^2 x 32): R = core intensity, G = body heat, B = ember edge mask, A = alpha
 *   fxSprites  (128^2 x 4):  0 soft glow, 1 four-point glint, 2 crisp ring, 3 splash crown/droplet
 *
 * Uses periodic 3D value noise built from a pure integer hash (no external shader code).
 * Because every frame is its own array layer with clamp-to-edge filtering, mipmaps never
 * bleed across flipbook tiles.
 */

export const ATLAS_SIZE = 128;
export const ATLAS_MIPS = 6; // 128 -> 64 -> 32 -> 16 -> 8 -> 4
export const SMOKE_FRAMES = 32;
export const FLAME_FRAMES = 32;
export const FX_SPRITE_LAYERS = 4;

const ATLAS_NOISE_WGSL = /* wgsl */ `
const PI_AT: f32 = 3.14159265;
const TAU_AT: f32 = 6.28318531;

fn atHash(p: vec3i, seed: i32) -> f32 {
  var h = u32(p.x) * 374761393u + u32(p.y) * 668265263u + u32(p.z) * 2147483647u + u32(seed) * 1274126177u;
  h = (h ^ (h >> 13u)) * 1274126177u;
  h = h ^ (h >> 16u);
  return f32(h & 0xffffu) / 65535.0;
}

fn atSmooth(t: vec3f) -> vec3f {
  return t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
}

// Smooth 3D value noise wrapped periodically along z every 'periodZ' cells (seamless loops).
fn atNoise3P(p: vec3f, periodZ: i32, seed: i32) -> f32 {
  let i = vec3i(floor(p));
  let f = atSmooth(fract(p));
  let z0 = ((i.z % periodZ) + periodZ) % periodZ;
  let z1 = (z0 + 1) % periodZ;
  let c000 = atHash(vec3i(i.x, i.y, z0), seed);
  let c100 = atHash(vec3i(i.x + 1, i.y, z0), seed);
  let c010 = atHash(vec3i(i.x, i.y + 1, z0), seed);
  let c110 = atHash(vec3i(i.x + 1, i.y + 1, z0), seed);
  let c001 = atHash(vec3i(i.x, i.y, z1), seed);
  let c101 = atHash(vec3i(i.x + 1, i.y, z1), seed);
  let c011 = atHash(vec3i(i.x, i.y + 1, z1), seed);
  let c111 = atHash(vec3i(i.x + 1, i.y + 1, z1), seed);
  let x00 = mix(c000, c100, f.x);
  let x10 = mix(c010, c110, f.x);
  let x01 = mix(c001, c101, f.x);
  let x11 = mix(c011, c111, f.x);
  return mix(mix(x00, x10, f.y), mix(x01, x11, f.y), f.z);
}

fn atFbm3P(p: vec3f, periodZ: i32, seed: i32) -> f32 {
  var v = 0.0;
  var a = 0.5;
  var q = p;
  var per = periodZ;
  for (var o = 0; o < 4; o++) {
    v += a * atNoise3P(q, per, seed + o * 31);
    q = q * 2.0 + vec3f(11.3, 7.1, 0.0);
    per *= 2;
    a *= 0.5;
  }
  return v;
}

// Divergence-free-inspired 2D cyclic swirl used identically to warp density and bake flow vectors.
fn smokeWarp(q: vec2f, phi: f32) -> vec2f {
  let ang = TAU_AT * phi;
  let ca = cos(ang);
  let sa = sin(ang);
  let s1 = sin(q.y * 3.1 + ang) * 0.085 + sin((q.x + q.y) * 2.4 - ang) * 0.045;
  let s2 = cos(q.x * 2.9 - ang) * 0.085 + cos((q.x - q.y) * 2.2 + ang) * 0.045;
  return vec2f(s1 * 0.8 + ca * 0.03, s2 * 0.8 + sa * 0.03 + 0.06 * sin(ang));
}

// 3D billowing cumulus density at local p in [-1, 1]^3 and cyclic phase phi in [0, 1).
fn smokeDensity(p: vec3f, phi: f32) -> f32 {
  let w2 = smokeWarp(p.xy, phi);
  let q = vec3f(p.xy - w2, p.z);
  let r = length(q);
  if (r >= 0.96) { return 0.0; }
  // Slight rising dome shape: fuller base, billowed lobes around perimeter
  let tz = phi * 4.0;
  let nBase = atFbm3P(vec3f(q.xy * 1.9 + vec2f(0.0, -0.35 * sin(TAU_AT * phi)), q.z * 1.9 + tz), 4, 911);
  let nBillow = 1.0 - abs(2.0 * atFbm3P(vec3f(q.xy * 3.4 + vec2f(3.7, -1.9), q.z * 3.4 + tz * 2.0), 8, 977) - 1.0);
  // Multi-lobe interior profile so puffs read as sculpted clouds rather than smooth spheres
  let lobe = smoothstep(0.95, 0.25, r + (0.48 - nBase) * 0.56 - (nBillow - 0.5) * 0.16);
  let edgeFade = 1.0 - smoothstep(0.76, 0.96, length(p.xy));
  return clamp(lobe * edgeFade, 0.0, 1.0);
}

// Short Beer-Lambert march from point p along unit axis dir (soft multi-scatter wrap).
fn smokeLightAlong(p: vec3f, dir: vec3f, phi: f32) -> f32 {
  var od = 0.0;
  let stepLen = 0.24;
  for (var i = 1; i <= 4; i++) {
    let sp = p + dir * (stepLen * f32(i));
    od += smokeDensity(sp, phi) * stepLen * 4.8;
  }
  return clamp(exp(-od * 1.75) * 0.72 + exp(-od * 0.45) * 0.28, 0.0, 1.0);
}
`;

export function particleAtlasPaintWGSL(): string {
  return /* wgsl */ `
${ATLAS_NOISE_WGSL}

@group(0) @binding(0) var smokeRigA: texture_storage_2d_array<rgba8unorm, write>;
@group(0) @binding(1) var smokeRigB: texture_storage_2d_array<rgba8unorm, write>;
@group(0) @binding(2) var smokeFlow: texture_storage_2d_array<rgba8unorm, write>;

@compute @workgroup_size(8, 8, 1)
fn paintSmoke(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(smokeRigA);
  if (id.x >= size.x || id.y >= size.y || id.z >= ${SMOKE_FRAMES}u) { return; }
  let uv = (vec2f(id.xy) + 0.5) / vec2f(size);
  let q = uv * 2.0 - 1.0;
  let phi = f32(id.z) / f32(${SMOKE_FRAMES}u);
  let phiNext = f32((id.z + 1u) % ${SMOKE_FRAMES}u) / f32(${SMOKE_FRAMES}u);

  // March along view Z from front (+Z) toward back (-Z) to accumulate optical density & 6-way irradiance.
  var trans = 1.0;
  var accA = vec3f(0.0);
  var accB = vec3f(0.0);
  var thick = 0.0;
  let dz = 0.21;
  for (var s = 0; s < 9; s++) {
    let z = 0.84 - f32(s) * dz;
    let p = vec3f(q, z);
    let d = smokeDensity(p, phi);
    if (d > 0.01) {
      let aStep = 1.0 - exp(-d * dz * 5.2);
      let w = trans * aStep;
      accA.x += w * smokeLightAlong(p, vec3f(1.0, 0.0, 0.0), phi);
      accA.y += w * smokeLightAlong(p, vec3f(-1.0, 0.0, 0.0), phi);
      accA.z += w * smokeLightAlong(p, vec3f(0.0, 1.0, 0.0), phi);
      accB.x += w * smokeLightAlong(p, vec3f(0.0, -1.0, 0.0), phi);
      accB.y += w * smokeLightAlong(p, vec3f(0.0, 0.0, 1.0), phi);
      accB.z += w * smokeLightAlong(p, vec3f(0.0, 0.0, -1.0), phi);
      thick += d * dz;
      trans *= 1.0 - aStep;
      if (trans < 0.02) { break; }
    }
  }
  let alpha = clamp(1.0 - trans, 0.0, 1.0);
  let invA = select(0.0, 1.0 / alpha, alpha > 1e-3);
  let lA = clamp(accA * invA, vec3f(0.0), vec3f(1.0));
  let lB = clamp(accB * invA, vec3f(0.0), vec3f(1.0));
  let core = clamp(thick * 0.9, 0.0, 1.0);

  // Exact UV displacement from frame phi to phiNext for optical-flow frame blending.
  let dv = (smokeWarp(q, phiNext) - smokeWarp(q, phi)) * 0.5;
  let flowRG = clamp(dv * 6.0 + 0.5, vec2f(0.0), vec2f(1.0));
  let wisp = atFbm3P(vec3f(q * 4.5, phi * 4.0), 4, 1301);
  let soft = 1.0 - smoothstep(0.15, 0.96, length(q));

  textureStore(smokeRigA, id.xy, id.z, vec4f(lA, alpha));
  textureStore(smokeRigB, id.xy, id.z, vec4f(lB, core));
  textureStore(smokeFlow, id.xy, id.z, vec4f(flowRG, wisp, soft));
}

@group(0) @binding(3) var flameSheet: texture_storage_2d_array<rgba8unorm, write>;

@compute @workgroup_size(8, 8, 1)
fn paintFlame(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(flameSheet);
  if (id.x >= size.x || id.y >= size.y || id.z >= ${FLAME_FRAMES}u) { return; }
  let uv = (vec2f(id.xy) + 0.5) / vec2f(size);
  // y: 0 at base, 1 at licking tip (WebGPU image y=0 is top, so invert)
  let x = uv.x * 2.0 - 1.0;
  let y = 1.0 - uv.y;
  let phi = f32(id.z) / f32(${FLAME_FRAMES}u);
  let ang = TAU_AT * phi;

  // Upward-advected periodic turbulence (scrolls cleanly with 3D looped Z)
  let n1 = atFbm3P(vec3f(x * 2.6 + 0.35 * sin(ang), y * 2.8 - phi * 4.0, phi * 4.0), 4, 1511);
  let n2 = atFbm3P(vec3f(x * 5.2 - 0.25 * cos(ang), y * 5.0 - phi * 8.0, phi * 8.0), 8, 1543);
  let sway = (n1 - 0.5) * 0.42 * y + sin(y * 5.5 - ang) * 0.10 * y;
  let width = max(0.02, (1.0 - pow(y, 0.85)) * (0.68 + 0.26 * n1));
  let dx = abs(x - sway);
  let shape = (1.0 - smoothstep(width * 0.28, width, dx)) * smoothstep(0.0, 0.14, y) * (1.0 - smoothstep(0.84, 1.0, y));
  let turb = clamp(shape * (0.55 + 0.85 * n2), 0.0, 1.0);
  // Hot white-yellow inner core, orange body, red-crimson ragged tips
  let core = smoothstep(0.58, 0.92, turb) * (1.0 - smoothstep(0.25, 0.72, y));
  let body = smoothstep(0.18, 0.65, turb);
  let alpha = smoothstep(0.08, 0.55, turb);
  let edge = smoothstep(0.04, 0.32, turb) * (1.0 - core);
  textureStore(flameSheet, id.xy, id.z, vec4f(core, body, edge, alpha));
}

@group(0) @binding(4) var fxSprites: texture_storage_2d_array<rgba8unorm, write>;

@compute @workgroup_size(8, 8, 1)
fn paintSprites(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(fxSprites);
  if (id.x >= size.x || id.y >= size.y || id.z >= ${FX_SPRITE_LAYERS}u) { return; }
  let uv = (vec2f(id.xy) + 0.5) / vec2f(size);
  let q = uv * 2.0 - 1.0;
  let r = length(q);
  var out = vec4f(0.0);

  if (id.z == 0u) {
    // Layer 0: soft Gaussian radial glow fading strictly to 0 before the quad border
    let g = max(exp(-4.6 * r * r) - 0.01, 0.0) * (1.0 - smoothstep(0.75, 0.98, r));
    out = vec4f(g, g, g, g);
  } else if (id.z == 1u) {
    // Layer 1: crisp four-point star glint with warm halo core
    let a = abs(q);
    let rays = max(exp(-16.0 * a.x) * (1.0 - smoothstep(0.0, 0.95, a.y)),
                   exp(-16.0 * a.y) * (1.0 - smoothstep(0.0, 0.95, a.x)));
    let diag = max(exp(-28.0 * abs(q.x - q.y)) * (1.0 - smoothstep(0.0, 0.65, r)),
                   exp(-28.0 * abs(q.x + q.y)) * (1.0 - smoothstep(0.0, 0.65, r))) * 0.45;
    let core = exp(-10.0 * r * r) * 0.85;
    let m = clamp((rays + diag + core) * (1.0 - smoothstep(0.84, 0.98, max(a.x, a.y))), 0.0, 1.0);
    out = vec4f(m, m, m, m);
  } else if (id.z == 2u) {
    // Layer 2: anti-aliased shockwave / water ripple ring
    let n = atFbm3P(vec3f(q * 3.0, 0.2), 4, 1721);
    let rr = r + (n - 0.5) * 0.035;
    let ring = exp(-68.0 * (rr - 0.78) * (rr - 0.78)) * (1.0 - smoothstep(0.92, 0.98, r));
    let inner = exp(-14.0 * max(0.78 - rr, 0.0)) * step(rr, 0.78) * 0.22;
    let m = clamp(ring + inner, 0.0, 1.0);
    out = vec4f(m, ring, inner, m);
  } else {
    // Layer 3: water droplet / splash spray cluster (soft broken droplets)
    let n = atFbm3P(vec3f(q * 3.8, 0.7), 4, 1877);
    let d1 = 1.0 - smoothstep(0.18, 0.82, r + (0.48 - n) * 0.55);
    let drops = smoothstep(0.56, 0.84, atFbm3P(vec3f(q * 7.5 + 1.4, 1.2), 4, 1907)) * (1.0 - smoothstep(0.25, 0.95, r));
    let m = clamp(max(d1 * 0.85, drops), 0.0, 1.0) * (1.0 - smoothstep(0.80, 0.98, r));
    out = vec4f(m, drops, d1, m);
  }
  textureStore(fxSprites, id.xy, id.z, out);
}
`;
}

export const PARTICLE_ATLAS_MIP_WGSL = /* wgsl */ `
@group(0) @binding(0) var src: texture_2d_array<f32>;
@group(0) @binding(1) var dst: texture_storage_2d_array<rgba8unorm, write>;

@compute @workgroup_size(8, 8, 1)
fn mip(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(dst);
  if (id.x >= size.x || id.y >= size.y) { return; }
  let o = vec2i(id.xy) * 2;
  let l = i32(id.z);
  let s = textureLoad(src, o, l, 0) + textureLoad(src, o + vec2i(1, 0), l, 0)
        + textureLoad(src, o + vec2i(0, 1), l, 0) + textureLoad(src, o + vec2i(1, 1), l, 0);
  textureStore(dst, id.xy, id.z, s * 0.25);
}
`;
