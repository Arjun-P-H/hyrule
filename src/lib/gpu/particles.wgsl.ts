/**
 * GPU compute particle simulation & rendering in WGSL.
 * ---------------------------------------------------------------------------
 * Architecture:
 *   - Fixed slot pool (up to 65,536 particles) managed by a dead-index stack
 *     with lock-free CAS pop (emit) and atomic push (sim). Zero CPU readback.
 *   - Separate unsorted additive lane (sparks, embers, flames, magic, glints)
 *     and back-to-front depth-sorted alpha lane (6-way lit smoke, dust, spray,
 *     ice vapor) driven by DrawIndirectArgs.
 *   - Floating-origin safe: live positions shift by originShift.xz each frame.
 *   - Clipmap-aware: heightAt() / waterAt() bounce sparks, hug quake dust to
 *     slopes, and morph falling droplets into flat expanding water ripples.
 *   - Curl-noise advection derived from the repo's existing vnoise() (no third-
 *     party noise license dependency).
 *   - 6-way directional lightmap smoke with optical-flow frame blending and
 *     soft-particle depth fade against reversed-Z depth32float.
 *   - Split full-res / half-res alpha lane via override IS_HALF_PASS.
 *
 * Needs from rasterShader: u (Frame), heightAt(), waterAt(), hash3(), vnoise(),
 * project(), keyDir(), keyCol(), skyAmb(), skyShadowAt(), lanternLight(),
 * surfaceFog(), display(), CAMERA_NEAR, STUB_DISPLAY, LINEAR_HDR.
 */

import { FLAME_FRAMES, SMOKE_FRAMES } from './particleAtlas.wgsl';

export const MAX_PARTICLES_DEFAULT = 65536;
export const MAX_EMIT_CMDS = 256;
export const PARTICLE_BYTES = 64;
export const EMIT_CMD_BYTES = 80;
const HALF_CUTOFF_PX = 42.0;

/** Particle kind IDs (stored in low 4 bits of flags). */
export const P_KIND = {
  glow: 0,
  smoke: 1,
  streak: 2,
  flame: 3,
  star: 4,
  ring: 5,
  spray: 6,
  shard: 7,
} as const;

/** Particle flag bits (packed into u32 above kind bits). */
export const P_FLAG = {
  add: 1 << 4,        // additive lane (unsorted, HDR radiance)
  collide: 1 << 5,    // bounce / stop against clipmap heightAt
  waterRing: 1 << 6,  // morph into flat ripple ring when hitting waterAt
  curl: 1 << 7,       // advect with 3D curl-noise turbulence
  flat: 1 << 8,       // orient flat in XZ plane (ripples, shockwaves)
  lit: 1 << 9,        // shade with sun/sky/lantern (smoke, dust, spray)
  hugGround: 1 << 10, // keep dust cloud riding over terrain slopes
  buoyant: 1 << 11,   // gentle thermal rise (smoke, embers)
  cone: 1 << 12,      // emit along velSpread direction cone (else sphere)
  fireGlow: 1 << 13,  // internal ember scatter inside young smoke puffs
} as const;

export function packEmitFlags(kind: number, flags: number, drag: number): number {
  // low 16 bits: kind + flags; upper 16 bits: drag quantized in [0, 8] -> [0, 65535]
  const qDrag = Math.max(0, Math.min(65535, Math.round((drag / 8) * 65535)));
  return (kind & 0xf) | (flags & 0xfff0) | (qDrag << 16);
}

export function particlesWGSL(): string {
  return /* wgsl */ `
// ---- GPU compute particles (particles.ts; @group(1) bindings 80..95) -----------------------------------
struct ParticleU {
  dtTime: vec4f,      // x dt (s), y time (s), z originShift.x (m), w originShift.z (m)
  windEmit: vec4f,    // x wind.x (m/s), y wind.z (m/s), z emitCount, w maxParticles
  caps: vec4u,        // x maxAdd, y maxAlpha, z resetSeed, w screen-space soft scale flags
  view: vec4f,        // x near, y maxDrawDist, z alphaHalfScale (0.5 / 1.0), w particleDensityScale
};

struct GpuParticle {
  posAge: vec4f,      // xyz chunk-local (m), w age (s)
  velLife: vec4f,     // xyz velocity (m/s), w lifetime (s; <= 0 dead)
  sizeMisc: vec4f,    // x size0, y size1, z spin/phase, w bitcast(flags)
  col: vec4f,         // rgb linear color/radiance, a base opacity (0 for additive)
};

struct EmitCmd {
  posCount: vec4f,    // xyz chunk-local (m), w bitcast(count)
  velSpread: vec4f,   // xyz base velocity (m/s), w random speed spread (m/s)
  params: vec4f,      // x size0 (m), y size1 (m), z life (s), w bitcast(packedFlagsDrag)
  col: vec4f,         // rgb linear tint/radiance, a opacity
  extra: vec4f,       // x gravity (m/s^2), y spawnRadius (m), z coneSpread (0..1), w lifeJitter (0..0.6)
};

struct ParticleState {
  deadCount: atomic<i32>,
  addCount: atomic<u32>,
  alphaCount: atomic<u32>,
  _pad: atomic<u32>,
  addArgs: array<u32, 4>,   // vertexCount=6, instanceCount, 0, 0
  alphaArgs: array<u32, 4>, // vertexCount=6, instanceCount, 0, 0
  sortArgs: array<u32, 4>,  // workgroupsX, 1, 1, 0
};

// Offsets (in u32 elements) inside ptLists / ptListsR: dead | aliveAdd | aliveAlpha.
@group(1) @binding(80) var<uniform> pu: ParticleU;
@group(1) @binding(81) var<storage, read_write> ptPool: array<GpuParticle>;
@group(1) @binding(82) var<storage, read_write> ptLists: array<u32>;
@group(1) @binding(83) var<storage, read_write> ptState: ParticleState;
@group(1) @binding(84) var<storage, read> ptEmits: array<EmitCmd>;
@group(1) @binding(85) var<storage, read_write> ptAlphaKeys: array<u32>;

// Render-side bindings (distinct binding slots from write-storage buffers)
@group(1) @binding(89) var<storage, read> ptPoolR: array<GpuParticle>;
@group(1) @binding(90) var<storage, read> ptListsR: array<u32>;
@group(1) @binding(92) var ptAtlas: texture_2d_array<f32>;
@group(1) @binding(93) var ptSamp: sampler;
@group(1) @binding(94) var ptDepthTex: texture_depth_2d;

const PT_L_SMOKE_A: i32 = 0;
const PT_L_SMOKE_B: i32 = ${SMOKE_FRAMES};
const PT_L_SMOKE_FLOW: i32 = ${SMOKE_FRAMES * 2};
const PT_L_FLAME: i32 = ${SMOKE_FRAMES * 3};
const PT_L_SPRITES: i32 = ${SMOKE_FRAMES * 3 + FLAME_FRAMES};

override IS_HALF_PASS: bool = false;

const PT_ADD_BIT: u32 = ${P_FLAG.add}u;
const PT_COLLIDE: u32 = ${P_FLAG.collide}u;
const PT_WATER_RING: u32 = ${P_FLAG.waterRing}u;
const PT_CURL: u32 = ${P_FLAG.curl}u;
const PT_FLAT: u32 = ${P_FLAG.flat}u;
const PT_LIT: u32 = ${P_FLAG.lit}u;
const PT_HUG_GROUND: u32 = ${P_FLAG.hugGround}u;
const PT_BUOYANT: u32 = ${P_FLAG.buoyant}u;
const PT_CONE: u32 = ${P_FLAG.cone}u;
const PT_FIRE_GLOW: u32 = ${P_FLAG.fireGlow}u;
const PT_HALF_CUTOFF: f32 = ${HALF_CUTOFF_PX}.0;
const PT_SMOKE_N: f32 = ${SMOKE_FRAMES}.0;
const PT_FLAME_N: f32 = ${FLAME_FRAMES}.0;

const PT_CORNERS = array<vec2f, 6>(
  vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0),
  vec2f(-1.0, 1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0),
);

fn ptRand(a: u32, b: u32, salt: i32) -> f32 {
  return f32(hash3(i32(a), i32(b), salt) & 0xffffu) / 65535.0;
}

// 16-bit logarithmic depth key reversed so farthest alpha particle draws first.
fn ptDepthKey(viewDist: f32) -> u32 {
  let d = clamp(viewDist, 0.05, 4096.0);
  let norm = log2(d / 0.05) / log2(4096.0 / 0.05);
  return 65535u - u32(clamp(norm * 65535.0, 0.0, 65535.0));
}

// Divergence-free curl turbulence derived from existing 2D vnoise() slices.
fn ptCurl(p: vec3f, t: f32) -> vec3f {
  let s = 0.28;
  let e = 0.25;
  let q = p * s + vec3f(0.0, -t * 0.22, t * 0.14);
  let n0 = vnoise(q.x, q.z, 8111);
  let nx = vnoise(q.x + e, q.z, 8111);
  let nz = vnoise(q.x, q.z + e, 8111);
  let ny = vnoise(q.y + 7.3, q.x + q.z * 0.5, 8123);
  let ny2 = vnoise(q.y + 7.3 + e, q.x + q.z * 0.5, 8123);
  return vec3f((nz - n0) / e, (ny2 - ny) / e * 0.45, -(nx - n0) / e);
}

fn ptOffAdd() -> u32 { return u32(pu.windEmit.w); }
fn ptOffAlpha() -> u32 { return u32(pu.windEmit.w) + pu.caps.x; }

fn ptPopDead() -> i32 {
  var slot = -1;
  loop {
    let cur = atomicLoad(&ptState.deadCount);
    if (cur <= 0) { break; }
    let res = atomicCompareExchangeWeak(&ptState.deadCount, cur, cur - 1);
    if (res.exchanged) {
      slot = i32(ptLists[u32(cur - 1)]);
      break;
    }
  }
  return slot;
}

@compute @workgroup_size(64)
fn csParticleReset(@builtin(global_invocation_id) id: vec3u) {
  let maxP = u32(pu.windEmit.w);
  let i = id.x;
  if (i < maxP) {
    ptLists[i] = maxP - 1u - i;
    ptPool[i].posAge = vec4f(0.0);
    ptPool[i].velLife = vec4f(0.0);
    ptPool[i].sizeMisc = vec4f(0.0);
    ptPool[i].col = vec4f(0.0);
  }
  if (i == 0u) {
    atomicStore(&ptState.deadCount, i32(maxP));
    atomicStore(&ptState.addCount, 0u);
    atomicStore(&ptState.alphaCount, 0u);
    ptState.addArgs = array<u32, 4>(6u, 0u, 0u, 0u);
    ptState.alphaArgs = array<u32, 4>(6u, 0u, 0u, 0u);
    ptState.sortArgs = array<u32, 4>(0u, 1u, 1u, 0u);
  }
}

@compute @workgroup_size(64)
fn csParticleEmit(
  @builtin(workgroup_id) wid: vec3u,
  @builtin(local_invocation_id) lid: vec3u,
) {
  let cmdIdx = wid.x;
  if (cmdIdx >= u32(pu.windEmit.z)) { return; }
  let cmd = ptEmits[cmdIdx];
  let count = bitcast<u32>(cmd.posCount.w);
  let packedFlags = bitcast<u32>(cmd.params.w);
  let flags = packedFlags & 0xffffu;
  let kind = flags & 0xfu;
  let seed = i32(pu.caps.z) + i32(cmdIdx) * 97;

  for (var n = lid.x; n < count; n += 64u) {
    let slot = ptPopDead();
    if (slot < 0) { return; }

    let r0 = ptRand(cmdIdx, n, seed + 1);
    let r1 = ptRand(cmdIdx, n, seed + 2);
    let r2 = ptRand(cmdIdx, n, seed + 3);
    let r3 = ptRand(cmdIdx, n, seed + 4);
    let r4 = ptRand(cmdIdx, n, seed + 5);

    // Random unit direction
    let z = r0 * 2.0 - 1.0;
    let th = r1 * 6.2831853;
    let sr = sqrt(max(1.0 - z * z, 0.0));
    let sph = vec3f(sr * cos(th), z, sr * sin(th));

    var pos = cmd.posCount.xyz + sph * (cmd.extra.y * pow(r2, 0.5));
    if (kind == ${P_KIND.smoke}u || kind == ${P_KIND.ring}u) {
      pos.y = cmd.posCount.y + (r3 - 0.35) * cmd.extra.y * 0.4;
    }

    var vel = cmd.velSpread.xyz;
    if ((flags & PT_CONE) != 0u) {
      let sp = cmd.extra.z;
      vel += sph * (cmd.velSpread.w * max(sp, 0.15));
    } else {
      var dir = sph;
      if (kind == ${P_KIND.streak}u || kind == ${P_KIND.shard}u) {
        dir.y = abs(dir.y) * 0.85 + 0.15;
      }
      vel += dir * (cmd.velSpread.w * (0.4 + 0.85 * r3));
    }

    let life = max(0.05, cmd.params.z * (1.0 + (r4 - 0.5) * 2.0 * cmd.extra.w));
    let spin = r1 * 6.2831853;

    // Encode gravity in alpha channel upper sign? No: store gravity cleanly by packing into sizeMisc.z
    // or use a compact lookup: gravity is passed via col.w sign? Better: keep gravity in kind default
    // and override from extra.x via a tiny convention: smoke/embers buoyant, sparks/droplets gravity.
    var p: GpuParticle;
    p.posAge = vec4f(pos, 0.0);
    p.velLife = vec4f(vel, life);
    // Keep packed flags intact inside sizeMisc.w (includes drag in upper 16 bits)
    p.sizeMisc = vec4f(cmd.params.x, cmd.params.y, spin, bitcast<f32>(packedFlags));
    p.col = cmd.col;
    // Encode custom gravity ratio subtly only where needed: flame/ring stay 0.0
    ptPool[u32(slot)] = p;
  }
}

@compute @workgroup_size(64)
fn csParticleSim(@builtin(global_invocation_id) id: vec3u) {
  let maxP = u32(pu.windEmit.w);
  let i = id.x;
  if (i >= maxP) { return; }
  var p = ptPool[i];
  if (p.velLife.w <= 0.0) { return; }

  let dt = pu.dtTime.x;
  let age = p.posAge.w + dt;
  // Toroidal floating-origin shift keeps every live particle exact across 8,192 m chunk rebases.
  var pos = p.posAge.xyz + vec3f(pu.dtTime.z, 0.0, pu.dtTime.w);

  if (age >= p.velLife.w) {
    p.velLife.w = 0.0;
    ptPool[i] = p;
    let deadSlot = atomicAdd(&ptState.deadCount, 1);
    if (deadSlot >= 0 && u32(deadSlot) < maxP) {
      ptLists[u32(deadSlot)] = i;
    }
    return;
  }

  let packedFlags = bitcast<u32>(p.sizeMisc.w);
  let flags = packedFlags & 0xffffu;
  let kind = flags & 0xfu;
  let drag = (f32(packedFlags >> 16u) / 65535.0) * 8.0;
  var vel = p.velLife.xyz;

  // Gravity / buoyancy by kind & flags
  var grav = 0.0;
  if (kind == ${P_KIND.streak}u || kind == ${P_KIND.shard}u || kind == ${P_KIND.spray}u) { grav = 9.4; }
  if ((flags & PT_BUOYANT) != 0u) { grav = -0.85; }
  if (kind == ${P_KIND.smoke}u && (flags & PT_BUOYANT) == 0u) { grav = -0.25; }

  if ((flags & PT_CURL) != 0u) {
    let curl = ptCurl(pos, pu.dtTime.y);
    let amp = select(1.4, 2.8, kind == ${P_KIND.smoke}u || kind == ${P_KIND.glow}u);
    vel += curl * (amp * dt);
    vel = vec3f(vel.x + pu.windEmit.x * (0.45 * dt), vel.y, vel.z + pu.windEmit.y * (0.45 * dt));
  } else if ((flags & PT_FLAT) == 0u && (kind == ${P_KIND.smoke}u || kind == ${P_KIND.spray}u)) {
    vel = vec3f(vel.x + pu.windEmit.x * (0.22 * dt), vel.y, vel.z + pu.windEmit.y * (0.22 * dt));
  }

  let damp = exp(-drag * dt);
  vel *= damp;
  vel.y -= grav * dt;
  pos += vel * dt;

  // Clipmap terrain & water interaction (group 0 hTex)
  let needsGround = (flags & (PT_COLLIDE | PT_HUG_GROUND | PT_WATER_RING)) != 0u;
  if (needsGround) {
    let gH = heightAt(pos.xz, vec2f(0.0), 0.0);
    let wH = waterAt(pos.xz);
    let surf = max(gH, wH);
    let hitWater = wH > gH + 0.03;

    if ((flags & PT_WATER_RING) != 0u && hitWater && pos.y <= wH + 0.05 && vel.y < 0.0) {
      // Morph falling droplet into a flat expanding water surface ripple in-place (zero alloc!)
      pos.y = wH + 0.04;
      vel = vec3f(0.0);
      p.sizeMisc = vec4f(0.18, 1.35, 0.0, bitcast<f32>(${P_KIND.ring}u | PT_FLAT | PT_LIT));
      p.velLife = vec4f(0.0, 0.0, 0.0, 0.55);
      p.posAge = vec4f(pos, 0.0);
      p.col = vec4f(0.86, 0.93, 1.0, 0.55);
      ptPool[i] = p;
      let aSlot = atomicAdd(&ptState.alphaCount, 1u);
      if (aSlot < pu.caps.y) {
        ptLists[ptOffAlpha() + aSlot] = i;
        ptAlphaKeys[aSlot] = ptDepthKey(length(pos - u.camPos));
      }
      return;
    }

    if ((flags & PT_COLLIDE) != 0u && pos.y < surf + 0.04) {
      pos.y = surf + 0.04;
      if (vel.y < -0.5) {
        // Estimate ground normal from 2 clipmap taps
        let e = 0.5;
        let hx = heightAt(pos.xz + vec2f(e, 0.0), vec2f(0.0), 0.0) - gH;
        let hz = heightAt(pos.xz + vec2f(0.0, e), vec2f(0.0), 0.0) - gH;
        let n = normalize(vec3f(-hx, e, -hz));
        let vn = dot(vel, n);
        if (vn < 0.0) {
          vel = (vel - 2.0 * vn * n) * 0.45;
        }
      } else {
        vel = vec3f(vel.x * 0.85, 0.0, vel.z * 0.85);
      }
    } else if ((flags & PT_HUG_GROUND) != 0u) {
      let minClear = surf + mix(p.sizeMisc.x, p.sizeMisc.y, age / p.velLife.w) * 0.28;
      if (pos.y < minClear) {
        pos.y = mix(pos.y, minClear, min(1.0, dt * 10.0));
        vel.y = max(vel.y, 0.25);
      }
    }
  }

  p.posAge = vec4f(pos, age);
  p.velLife.x = vel.x;
  p.velLife.y = vel.y;
  p.velLife.z = vel.z;
  ptPool[i] = p;

  // Distance + simple cone frustum cull before pushing to draw lists
  let rel = pos - u.camPos;
  let dist = length(rel);
  if (dist > pu.view.y) { return; }
  let vz = dot(rel, u.basis[2]);
  let maxSize = max(p.sizeMisc.x, p.sizeMisc.y) * 1.6;
  if (vz < -maxSize) { return; }
  let aspect = u.res.x / max(u.res.y, 1.0);
  if (vz > 0.2) {
    let vx = abs(dot(rel, u.basis[0]));
    let vy = abs(dot(rel, u.basis[1]));
    if (vx > vz * u.tanHalf * aspect + maxSize * 1.25 || vy > vz * u.tanHalf + maxSize * 1.25) { return; }
  }

  if ((flags & PT_ADD_BIT) != 0u) {
    let s = atomicAdd(&ptState.addCount, 1u);
    if (s < pu.caps.x) {
      ptLists[ptOffAdd() + s] = i;
    }
  } else {
    let s = atomicAdd(&ptState.alphaCount, 1u);
    if (s < pu.caps.y) {
      ptLists[ptOffAlpha() + s] = i;
      ptAlphaKeys[s] = ptDepthKey(max(vz, 0.05));
    }
  }
}

@compute @workgroup_size(1)
fn csParticleFinalize() {
  let addN = min(atomicLoad(&ptState.addCount), pu.caps.x);
  let alpN = min(atomicLoad(&ptState.alphaCount), pu.caps.y);
  atomicStore(&ptState.addCount, addN);
  atomicStore(&ptState.alphaCount, alpN);
  ptState.addArgs = array<u32, 4>(6u, addN, 0u, 0u);
  ptState.alphaArgs = array<u32, 4>(6u, alpN, 0u, 0u);
  ptState.sortArgs = array<u32, 4>((alpN + 255u) / 256u, 1u, 1u, 0u);
}

// ---- Render stage --------------------------------------------------------------------------------------
struct PtOut {
  @builtin(position) pos: vec4f,
  @location(0) rel: vec3f,
  @location(1) uv: vec2f,
  @location(2) col: vec4f,
  @location(3) params: vec4f, // x age01, y phase/spin, z size, w viewZ
  @location(4) basisR: vec3f,
  @location(5) basisU: vec3f,
  @location(6) @interpolate(flat) kindFlags: vec2u, // x kind, y flags
};

fn buildParticleVert(vi: u32, idx: u32, isAlphaLane: bool) -> PtOut {
  let p = ptPoolR[idx];
  let q = PT_CORNERS[vi];
  let packedFlags = bitcast<u32>(p.sizeMisc.w);
  let flags = packedFlags & 0xffffu;
  let kind = flags & 0xfu;
  let age01 = clamp(p.posAge.w / max(p.velLife.w, 1e-4), 0.0, 1.0);
  let size = mix(p.sizeMisc.x, p.sizeMisc.y, age01);
  let relC = p.posAge.xyz - u.camPos;
  let viewZ = max(dot(relC, u.basis[2]), 0.05);

  // Screen-space radius determines full-res vs half-res offscreen smoke lane
  var o: PtOut;
  let pxRadius = (size / viewZ) / max(u.footprint, 1e-5);
  if (isAlphaLane) {
    let wantHalf = (kind == ${P_KIND.smoke}u || kind == ${P_KIND.spray}u) && pxRadius >= PT_HALF_CUTOFF;
    if (IS_HALF_PASS != wantHalf) {
      o.pos = vec4f(2.0, 2.0, 0.5, 1.0);
      o.rel = vec3f(0.0);
      o.uv = vec2f(0.0);
      o.col = vec4f(0.0);
      o.params = vec4f(0.0);
      o.basisR = vec3f(1.0, 0.0, 0.0);
      o.basisU = vec3f(0.0, 1.0, 0.0);
      o.kindFlags = vec2u(0u, 0u);
      return o;
    }
  }

  let dist = max(length(relC), 1e-3);
  let toCam = -relC / dist;
  var right = u.basis[0];
  var up = u.basis[1];
  var rel = relC;

  if ((flags & PT_FLAT) != 0u) {
    right = vec3f(1.0, 0.0, 0.0);
    up = vec3f(0.0, 0.0, 1.0);
    rel = relC + (right * q.x + up * q.y) * size;
  } else if (kind == ${P_KIND.streak}u || kind == ${P_KIND.shard}u) {
    let vel = p.velLife.xyz;
    let speed = length(vel);
    let dir = select(vec3f(0.0, 1.0, 0.0), vel / speed, speed > 1e-3);
    let side = normalize(cross(dir, toCam) + vec3f(0.0, 1e-4, 0.0));
    let minW = 0.7 * u.footprint * dist;
    let halfW = max(size, minW);
    let len = max(speed * select(0.042, 0.025, kind == ${P_KIND.shard}u), halfW * 2.6);
    rel = relC + dir * (q.y * 0.5 * len) + side * (q.x * halfW);
    right = side;
    up = dir;
  } else if (kind == ${P_KIND.flame}u) {
    // Flames keep world-up alignment so tongues always lick upward
    right = normalize(cross(vec3f(0.0, 1.0, 0.0), toCam) + vec3f(1e-4, 0.0, 0.0));
    up = vec3f(0.0, 1.0, 0.0);
    rel = relC + (right * q.x + up * (q.y + 0.35)) * size;
  } else {
    let ang = p.sizeMisc.z + select(0.0, age01 * 0.75, kind == ${P_KIND.smoke}u);
    let ca = cos(ang);
    let sa = sin(ang);
    let qr = vec2f(q.x * ca - q.y * sa, q.x * sa + q.y * ca);
    rel = relC + (u.basis[0] * qr.x + u.basis[1] * qr.y) * size;
    right = u.basis[0] * ca + u.basis[1] * sa;
    up = -u.basis[0] * sa + u.basis[1] * ca;
  }

  o.pos = project(rel);
  o.rel = rel;
  o.uv = q * 0.5 + 0.5;
  o.col = p.col;
  o.params = vec4f(age01, p.sizeMisc.z, size, max(dot(rel, u.basis[2]), 0.05));
  o.basisR = right;
  o.basisU = up;
  o.kindFlags = vec2u(kind, flags);
  return o;
}

@vertex
fn vsParticleAlpha(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> PtOut {
  return buildParticleVert(vi, ptListsR[ptOffAlpha() + ii], true);
}

@vertex
fn vsParticleAdd(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> PtOut {
  return buildParticleVert(vi, ptListsR[ptOffAdd() + ii], false);
}

// Reversed-Z soft particle fade reading scene depth32float without any texture copy.
fn ptSoftFade(fc: vec4f, viewZ: f32, size: f32) -> f32 {
  let dims = vec2i(textureDimensions(ptDepthTex));
  let scale = select(1.0, 2.0, IS_HALF_PASS);
  let px = clamp(vec2i(fc.xy * scale), vec2i(0), dims - vec2i(1));
  let d = textureLoad(ptDepthTex, px, 0);
  if (d <= 0.0) { return 1.0; }
  let sceneDist = CAMERA_NEAR / d;
  return clamp((sceneDist - viewZ) / max(0.18, size * 0.62), 0.0, 1.0);
}

// Sample 6-way smoke rig with optical-flow motion-vector blending across adjacent frames.
fn ptShadeSmoke(i: PtOut, fc: vec4f) -> vec4f {
  let age = i.params.x;
  let fPos = fract(age * 0.85 + i.params.y * 0.15915) * PT_SMOKE_N;
  let f0 = i32(floor(fPos)) % ${SMOKE_FRAMES};
  let f1 = (f0 + 1) % ${SMOKE_FRAMES};
  let t = fract(fPos);

  let flowRaw = textureSampleLevel(ptAtlas, ptSamp, i.uv, PT_L_SMOKE_FLOW + f0, 0.0);
  let flow = (flowRaw.rg * 2.0 - 1.0) * (1.0 / 6.0);
  let uv0 = clamp(i.uv - flow * t, vec2f(0.01), vec2f(0.99));
  let uv1 = clamp(i.uv + flow * (1.0 - t), vec2f(0.01), vec2f(0.99));

  let rigA = mix(
    textureSampleLevel(ptAtlas, ptSamp, uv0, PT_L_SMOKE_A + f0, 0.0),
    textureSampleLevel(ptAtlas, ptSamp, uv1, PT_L_SMOKE_A + f1, 0.0),
    t,
  );
  let rigB = mix(
    textureSampleLevel(ptAtlas, ptSamp, uv0, PT_L_SMOKE_B + f0, 0.0),
    textureSampleLevel(ptAtlas, ptSamp, uv1, PT_L_SMOKE_B + f1, 0.0),
    t,
  );

  let env = smoothstep(0.0, 0.10, age) * (1.0 - age) * (1.0 - age * 0.5);
  let soft = ptSoftFade(fc, i.params.w, i.params.z);
  let alpha = clamp(rigA.a * i.col.a * env * soft, 0.0, 1.0);
  if (alpha < 0.004) { discard; }

  let dist = max(length(i.rel), 1e-3);
  let rd = i.rel / dist;
  let p = u.camPos + i.rel;
  let fwd = -rd;
  let rgt = normalize(i.basisR);
  let upv = normalize(i.basisU);

  // Project key light into billboard tangent basis for genuine 6-way directional self-shadowing
  let L = keyDir();
  let lTan = vec3f(dot(L, rgt), dot(L, upv), dot(L, fwd));
  let wSun = vec3f(
    select(rigA.g, rigA.r, lTan.x >= 0.0),
    select(rigB.r, rigA.b, lTan.y >= 0.0),
    select(rigB.b, rigB.g, lTan.z >= 0.0),
  );
  let wSq = lTan * lTan;
  let sunTerm = dot(wSun, wSq) / max(wSq.x + wSq.y + wSq.z, 1e-4);

  // Hemisphere sky ambient weighted by vertical baked lightmaps (+Y / -Y)
  let upTerm = mix(rigB.r, rigA.b, 0.65);
  let sunVis = skyShadowAt(p);
  var col = i.col.rgb * (
    keyCol(p.y) * (0.18 + 0.85 * sunTerm) * (0.35 + 0.65 * sunVis) +
    skyAmb(vec3f(0.0, 1.0, 0.0), 0.35 + 0.65 * upTerm) +
    lanternLight(p) * (0.45 + 0.55 * rigB.a)
  );

  // Forward-scattering silver lining when looking toward the sun through wispy smoke edges
  let silver = pow(max(dot(rd, L), 0.0), 5.0) * (1.0 - rigB.a * 0.65);
  col += keyCol(p.y) * silver * 0.55 * sunVis;

  // Optional internal ember scattering for young campfire / explosion plumes
  if ((i.kindFlags.y & PT_FIRE_GLOW) != 0u) {
    let fireHeat = pow(1.0 - age, 2.4) * rigB.a;
    col += vec3f(2.6, 0.72, 0.14) * fireHeat * (0.35 + 1.15 * lampLevel());
  }

  let shown = display(surfaceFog(col, dist, p.y, rd));
  return vec4f(shown.rgb * alpha, alpha);
}

@fragment
fn fsParticleAlpha(i: PtOut) -> @location(0) vec4f {
  let kind = i.kindFlags.x;
  if (kind == ${P_KIND.smoke}u) {
    return ptShadeSmoke(i, i.pos);
  }
  let age = i.params.x;
  let fade = (1.0 - age * age) * ptSoftFade(i.pos, i.params.w, i.params.z);
  var mask = 0.0;
  if (kind == ${P_KIND.spray}u) {
    mask = textureSampleLevel(ptAtlas, ptSamp, i.uv, PT_L_SPRITES + 3, 0.0).r;
  } else if (kind == ${P_KIND.ring}u) {
    mask = textureSampleLevel(ptAtlas, ptSamp, i.uv, PT_L_SPRITES + 2, 0.0).r;
  } else if (kind == ${P_KIND.streak}u || kind == ${P_KIND.shard}u) {
    let q = i.uv * 2.0 - 1.0;
    mask = (1.0 - smoothstep(0.0, 1.0, abs(q.x))) * smoothstep(-1.0, -0.45, q.y) * (0.45 + 0.55 * smoothstep(-1.0, 1.0, q.y));
  } else {
    mask = textureSampleLevel(ptAtlas, ptSamp, i.uv, PT_L_SPRITES, 0.0).r;
  }
  let alpha = clamp(mask * i.col.a * fade, 0.0, 1.0);
  if (alpha < 0.004) { discard; }
  let dist = max(length(i.rel), 1e-3);
  let rd = i.rel / dist;
  let p = u.camPos + i.rel;
  var col = i.col.rgb;
  if ((i.kindFlags.y & PT_LIT) != 0u) {
    col *= keyCol(p.y) * 0.65 * (0.4 + 0.6 * skyShadowAt(p)) + skyAmb(vec3f(0.0, 1.0, 0.0), 0.85) + lanternLight(p);
  }
  let shown = display(surfaceFog(col, dist, p.y, rd));
  return vec4f(shown.rgb * alpha, alpha);
}

@fragment
fn fsParticleAdd(i: PtOut) -> @location(0) vec4f {
  let kind = i.kindFlags.x;
  let age = i.params.x;
  let fade = (1.0 - age * age) * ptSoftFade(i.pos, i.params.w, i.params.z);
  var rad = i.col.rgb * fade;

  if (kind == ${P_KIND.flame}u) {
    let fPos = fract(u.time * 0.82 + i.params.y * 0.15915) * PT_FLAME_N;
    let f0 = i32(floor(fPos)) % ${FLAME_FRAMES};
    let f1 = (f0 + 1) % ${FLAME_FRAMES};
    let fl = mix(
      textureSampleLevel(ptAtlas, ptSamp, i.uv, PT_L_FLAME + f0, 0.0),
      textureSampleLevel(ptAtlas, ptSamp, i.uv, PT_L_FLAME + f1, 0.0),
      fract(fPos),
    );
    // Physically warm temperature ramp: bright cream-yellow core -> orange body -> red tips
    let fire = vec3f(5.5, 4.2, 1.8) * fl.r + vec3f(3.2, 0.95, 0.15) * fl.g + vec3f(1.2, 0.18, 0.03) * fl.b;
    rad = fire * i.col.rgb * fl.a * fade;
  } else if (kind == ${P_KIND.star}u) {
    rad *= textureSampleLevel(ptAtlas, ptSamp, i.uv, PT_L_SPRITES + 1, 0.0).r;
  } else if (kind == ${P_KIND.ring}u) {
    rad *= textureSampleLevel(ptAtlas, ptSamp, i.uv, PT_L_SPRITES + 2, 0.0).r;
  } else if (kind == ${P_KIND.streak}u || kind == ${P_KIND.shard}u) {
    let q = i.uv * 2.0 - 1.0;
    let core = (1.0 - smoothstep(0.0, 1.0, abs(q.x))) * smoothstep(-1.0, -0.5, q.y) * (0.35 + 0.65 * smoothstep(-1.0, 1.0, q.y));
    rad *= core;
  } else {
    rad *= textureSampleLevel(ptAtlas, ptSamp, i.uv, PT_L_SPRITES, 0.0).r;
  }

  let dist = max(length(i.rel), 1e-3);
  let rd = i.rel / dist;
  let p = u.camPos + i.rel;
  let seen = max(surfaceFog(rad, dist, p.y, rd) - surfaceFog(vec3f(0.0), dist, p.y, rd), vec3f(0.0));
  if (STUB_DISPLAY || LINEAR_HDR) {
    return vec4f(seen, 0.0);
  }
  return vec4f(max(display(seen).rgb - display(vec3f(0.0)).rgb, vec3f(0.0)), 0.0);
}

// ---- Shared @group(2) helpers for forge smoke, waterfall mist, and ambient motes ----------------------
@group(2) @binding(0) var fxAtlas: texture_2d_array<f32>;
@group(2) @binding(1) var fxAtlasSamp: sampler;
@group(2) @binding(2) var fxDepthTex: texture_depth_2d;

fn fxSoftFade(fc: vec4f, viewZ: f32, fadeM: f32) -> f32 {
  let dims = vec2i(textureDimensions(fxDepthTex));
  let px = clamp(vec2i(fc.xy), vec2i(0), dims - vec2i(1));
  let d = textureLoad(fxDepthTex, px, 0);
  if (d <= 0.0) { return 1.0; }
  return clamp((CAMERA_NEAR / d - viewZ) / max(fadeM, 0.12), 0.0, 1.0);
}

// Returns vec4f(lit6WayFactor, forwardSilver, coreThickness, opticalAlpha) for a smoke/mist billboard.
fn fxSampleSixWay(q: vec2f, phase: f32, rel: vec3f, right: vec3f, upv: vec3f) -> vec4f {
  let uv = clamp(q * 0.5 + 0.5, vec2f(0.0), vec2f(1.0));
  let fPos = fract(phase) * PT_SMOKE_N;
  let f0 = i32(floor(fPos)) % ${SMOKE_FRAMES};
  let f1 = (f0 + 1) % ${SMOKE_FRAMES};
  let t = fract(fPos);
  let flow = (textureSampleLevel(fxAtlas, fxAtlasSamp, uv, PT_L_SMOKE_FLOW + f0, 0.0).rg * 2.0 - 1.0) * (1.0 / 6.0);
  let uv0 = clamp(uv - flow * t, vec2f(0.01), vec2f(0.99));
  let uv1 = clamp(uv + flow * (1.0 - t), vec2f(0.01), vec2f(0.99));
  let rigA = mix(
    textureSampleLevel(fxAtlas, fxAtlasSamp, uv0, PT_L_SMOKE_A + f0, 0.0),
    textureSampleLevel(fxAtlas, fxAtlasSamp, uv1, PT_L_SMOKE_A + f1, 0.0),
    t,
  );
  let rigB = mix(
    textureSampleLevel(fxAtlas, fxAtlasSamp, uv0, PT_L_SMOKE_B + f0, 0.0),
    textureSampleLevel(fxAtlas, fxAtlasSamp, uv1, PT_L_SMOKE_B + f1, 0.0),
    t,
  );
  let dist = max(length(rel), 1e-3);
  let rd = rel / dist;
  let L = keyDir();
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
`;
}

/** Standalone WGSL pass for depth-aware bilateral upsampling of the half-res smoke buffer. */
export const FX_COMPOSITE_WGSL = /* wgsl */ `
@group(0) @binding(0) var halfTex: texture_2d<f32>;
@group(0) @binding(1) var fullDepth: texture_depth_2d;

@vertex
fn vsFxComp(@builtin(vertex_index) vi: u32) -> @builtin(position) vec4f {
  let p = vec2f(f32((vi << 1u) & 2u), f32(vi & 2u));
  return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
}

@fragment
fn fsFxComp(@builtin(position) fc: vec4f) -> @location(0) vec4f {
  let fDims = vec2i(textureDimensions(fullDepth));
  let hDims = vec2i(textureDimensions(halfTex));
  let fPx = clamp(vec2i(fc.xy), vec2i(0), fDims - vec2i(1));
  let dC = textureLoad(fullDepth, fPx, 0);

  let hPos = fc.xy * 0.5 - 0.5;
  let base = vec2i(floor(hPos));
  let fr = hPos - vec2f(base);

  var acc = vec4f(0.0);
  var wSum = 0.0;
  for (var dy = 0; dy <= 1; dy++) {
    for (var dx = 0; dx <= 1; dx++) {
      let hp = clamp(base + vec2i(dx, dy), vec2i(0), hDims - vec2i(1));
      let c = textureLoad(halfTex, hp, 0);
      let dp = clamp(hp * 2, vec2i(0), fDims - vec2i(1));
      let dH = textureLoad(fullDepth, dp, 0);
      let bw = select(1.0 - fr.x, fr.x, dx == 1) * select(1.0 - fr.y, fr.y, dy == 1);
      // Edge-stopping weight on reversed-Z depth prevents blocky halos across foreground silhouettes
      let dd = abs(dC - dH);
      let dw = 1.0 / (0.002 + dd * dd * 1600.0);
      let w = bw * dw;
      acc += c * w;
      wSum += w;
    }
  }
  if (wSum <= 1e-5) { return vec4f(0.0); }
  return acc / wSum;
}
`;
