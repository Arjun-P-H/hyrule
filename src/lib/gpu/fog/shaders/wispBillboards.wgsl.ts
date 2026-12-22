/**
 * Pass 4 — Vorticity-Lifted 3D Compute Wisp Billboards (256 instances, 8 KB pool).
 *   Compute (@workgroup_size(64, 1, 1)): recycles dead wisps near active interactors when
 *     speed or .a disturbance crosses threshold; advects XZ along the toroidal velocity field;
 *     launches upward with vy proportional to disturbance, then settles heavily back to the ground.
 *   Render (draw(6, 256)): instanced camera-facing painterly quads using the baked noise texture,
 *     matching two-tone cel ramp, and soft depth fade against full-res depth32float.
 */

import { FOG_GRID_SIZE, FOG_MAX_LIGHTS, FOG_WISP_COUNT, FOG_WORLD_SIZE } from '../types';
import { DEFAULT_TERRAIN_WGSL } from './terrainStub.wgsl';

export interface WispShaderOpts {
  reverseZ?: boolean;
  terrainWgsl?: string;
  invExposureExpr?: string;
  extraWgsl?: string;
  fogGroup?: number;
}

export function buildWispComputeWGSL(terrainWgsl?: string, fogGroup = 0): string {
  const terrainCode = terrainWgsl ?? DEFAULT_TERRAIN_WGSL;
  return /* wgsl */ `
${terrainCode}

struct SimUniforms {
  win: vec4f,
  step: vec4f,
  shift: vec4i,
  world: vec4f,
  windAndDrift: vec4f,
  params: vec4f,
  rebase: vec4f,
};

struct Interactor {
  posAndRadius: vec4f,
  velAndParams: vec4f,
};

struct Wisp {
  posAndSize: vec4f, // x, y, z, size
  velAndLife: vec4f, // vx, vy, vz, life (0..1, <= 0 dead)
};

@group(${fogGroup}) @binding(0) var<uniform> sim: SimUniforms;
@group(${fogGroup}) @binding(1) var<storage, read> interactors: array<Interactor>;
@group(${fogGroup}) @binding(2) var stateTex: texture_2d<f32>;
@group(${fogGroup}) @binding(3) var repeatSamp: sampler;
@group(${fogGroup}) @binding(4) var<storage, read_write> wisps: array<Wisp>;

const WISP_COUNT: u32 = ${FOG_WISP_COUNT}u;
const GRID_N_F: f32 = ${FOG_GRID_SIZE}.0;
const WORLD_SIZE: f32 = ${FOG_WORLD_SIZE.toFixed(1)};
const INV_WORLD: f32 = ${1 / FOG_WORLD_SIZE};

fn wHash(u0: u32) -> f32 {
  var h = u0;
  h = h ^ (h >> 16u);
  h = h * 0x7feb352du;
  h = h ^ (h >> 15u);
  h = h * 0x846ca68bu;
  h = h ^ (h >> 16u);
  return f32(h & 0xffffu) / 65535.0;
}

fn sampleToroidal(worldXZ: vec2f) -> vec4f {
  let rel = worldXZ - sim.win.xy;
  if (rel.x < 0.0 || rel.x >= WORLD_SIZE || rel.y < 0.0 || rel.y >= WORLD_SIZE) {
    return vec4f(0.0, 0.0, sim.world.w, 0.0);
  }
  let uv = rel * INV_WORLD + sim.win.zw / GRID_N_F;
  return textureSampleLevel(stateTex, repeatSamp, uv, 0.0);
}

@compute @workgroup_size(64, 1, 1)
fn csWispUpdate(@builtin(global_invocation_id) gid: vec3u) {
  let id = gid.x;
  if (id >= WISP_COUNT) { return; }

  var w = wisps[id];
  let dt = clamp(sim.step.x, 0.0, 0.05);
  var px = w.posAndSize.x + sim.rebase.x;
  var py = w.posAndSize.y;
  var pz = w.posAndSize.z + sim.rebase.y;
  var sz = w.posAndSize.w;
  var vx = w.velAndLife.x;
  var vy = w.velAndLife.y;
  var vz = w.velAndLife.z;
  var life = w.velAndLife.w;

  // Active wisp update: advect XZ along fluid velocity, weighted gravity settling back to grass.
  if (life > 0.0 && sim.shift.z == 0 && sim.world.w > 0.03) {
    let st = sampleToroidal(vec2f(px, pz));
    let damp = exp(-dt * 1.15);
    vx = mix(vx, st.x, clamp(dt * 5.2, 0.0, 1.0)) * damp;
    vz = mix(vz, st.y, clamp(dt * 5.2, 0.0, 1.0)) * damp;
    vy = vy * exp(-dt * 1.85) - 1.95 * dt;

    px = px + vx * dt;
    pz = pz + vz * dt;
    py = py + vy * dt;

    let floorY = getTerrainHeight(vec2f(px, pz)) + 0.05;
    if (py < floorY) {
      py = floorY;
      vy = max(0.0, -vy * 0.08);
      vx = vx * 1.01;
      vz = vz * 1.01;
    }

    // Smooth 1.2–2.0 s lifetime.
    let lifeRate = mix(0.50, 0.83, wHash(id * 197u + 13u));
    life = life - lifeRate * dt;
  }

  // Recycle dead wisps near active interactors when speed or .a disturbance crosses threshold.
  if (life <= 0.0 && sim.world.w > 0.04) {
    let nI = sim.shift.w;
    if (nI > 0) {
      let tick = u32(max(sim.step.y, 0.0) * 60.0) + u32(max(sim.params.z, 0.0));
      let r0 = wHash(id * 747796405u + tick * 2891336453u);
      if (r0 <= 0.44) {
        let r1 = wHash(id * 277803737u + tick * 1597334677u + 17u);
        let r2 = wHash(id * 1664525u + tick * 1013904223u + 53u);
        let r3 = wHash(id * 2246822519u + tick * 3266489917u + 97u);

        let pick = min(i32(r3 * f32(nI)), nI - 1);
        let it = interactors[pick];
        let iSpd = length(it.velAndParams.xy);
        let kind = it.velAndParams.w;

        if (kind > 0.5 || iSpd > 1.0) {
          let ang = (r0 / 0.44) * 6.2831853;
          let rad = max(it.posAndRadius.w, 0.45) * (0.72 + 0.90 * r1);
          let sx = it.posAndRadius.x + cos(ang) * rad;
          let szNew = it.posAndRadius.z + sin(ang) * rad;
          let st = sampleToroidal(vec2f(sx, szNew));
          let disturb = st.w;
          let localSpd = length(st.xy);

          if ((kind > 0.5 || disturb > 0.08 || localSpd > 0.9) && st.z > 0.08) {
            let ground = getTerrainHeight(vec2f(sx, szNew));
            let boost = select(0.12, 0.58, kind > 0.5) + clamp(iSpd * 0.045, 0.0, 0.28);
            px = sx;
            py = ground + 0.07 + r2 * 0.16;
            pz = szNew;
            sz = 0.26 + r2 * 0.30;
            vx = st.x * 0.85 + cos(ang) * (0.65 + boost);
            vz = st.y * 0.85 + sin(ang) * (0.65 + boost);
            vy = clamp(0.22 + disturb * 0.55 + boost + r3 * 0.18, 0.22, 1.35);
            life = 1.0;
          }
        }
      }
    }
  }

  w.posAndSize = vec4f(px, py, pz, sz);
  w.velAndLife = vec4f(vx, vy, vz, life);
  wisps[id] = w;
}
`;
}

export function buildWispRenderWGSL(opts: WispShaderOpts = {}): string {
  const reverseZ = opts.reverseZ ?? false;
  const fg = opts.fogGroup ?? 0;
  const extra = opts.extraWgsl ?? '';
  const invExExpr = opts.invExposureExpr ?? 'fog.sunDirAndInvEx.w';
  return /* wgsl */ `
${extra}
const REVERSE_Z: bool = ${reverseZ};
const LUMA: vec3f = vec3f(0.2126, 0.7152, 0.0722);

struct FogUniforms {
  invViewProj: mat4x4f,
  camPosAndTime: vec4f,
  winAndMod: vec4f,
  sunDirAndInvEx: vec4f,
  sunColAndNear: vec4f,
  shadowColAndAlpha: vec4f,
  litColAndRim: vec4f,
  fogParams: vec4f,
  flowAndShade: vec4f,
  worldAndOrigin: vec4f,
  misc: vec4f,
  windAndMisc: vec4f,
  lightPos: array<vec4f, ${FOG_MAX_LIGHTS}>,
  lightCol: array<vec4f, ${FOG_MAX_LIGHTS}>,
};

struct Wisp {
  posAndSize: vec4f,
  velAndLife: vec4f,
};

@group(${fg}) @binding(0) var<uniform> fog: FogUniforms;
@group(${fg}) @binding(1) var repeatSamp: sampler;
@group(${fg}) @binding(2) var noiseTex: texture_2d<f32>;
@group(${fg}) @binding(3) var sceneDepth: texture_depth_2d;
@group(${fg}) @binding(4) var<storage, read> wisps: array<Wisp>;
@group(${fg}) @binding(5) var<uniform> viewProj: mat4x4f;

const CORNERS = array<vec2f, 6>(
  vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0),
  vec2f(-1.0, 1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0),
);

struct WispOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
  @location(1) worldPos: vec3f,
  @location(2) @interpolate(flat) info: vec4f, // life, seed, viewZ, size
};

fn linearizeDepth(d: f32) -> f32 {
  let nearP = fog.sunColAndNear.w;
  let farP = fog.misc.x;
  if (REVERSE_Z) {
    if (d <= 1e-6) { return farP; }
    return min(nearP / d, farP);
  }
  if (d >= 1.0 - 1e-6) { return farP; }
  return min((nearP * farP) / max(farP - d * (farP - nearP), 1e-4), farP);
}

@vertex
fn vsWisp(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> WispOut {
  var o: WispOut;
  o.pos = vec4f(2.0, 2.0, 0.5, 1.0);
  o.uv = vec2f(0.0);
  o.worldPos = vec3f(0.0);
  o.info = vec4f(0.0);
  if (fog.misc.z < 0.5) { return o; }

  let w = wisps[ii];
  let life = w.velAndLife.w;
  if (life <= 0.01) { return o; }

  let center = w.posAndSize.xyz;
  let size = w.posAndSize.w * mix(1.45, 0.78, life);
  let camPos = fog.camPosAndTime.xyz;
  let toCamVec = camPos - center;
  let dist = max(length(toCamVec), 1e-3);
  if (dist < max(1.15, size * 1.8)) { return o; }

  // Uniform per-quad frustum/near-plane cull (NEVER cull per-vertex after offsetting by corner!).
  let centerClip = viewProj * vec4f(center, 1.0);
  if (centerClip.w <= max(1.05, size * 1.65)) { return o; }

  let toCam = toCamVec / dist;
  let right = normalize(cross(vec3f(0.0, 1.0, 0.0), toCam) + vec3f(1e-4, 0.0, 1e-4));
  let upv = cross(toCam, right);

  let q = CORNERS[vi];
  let spinDir = select(-1.0, 1.0, (ii & 1u) == 0u);
  let ang = f32(ii) * 1.618 + (1.0 - life) * spinDir * 1.4;
  let ca = cos(ang);
  let sa = sin(ang);
  let qr = vec2f(q.x * ca - q.y * sa, q.x * sa + q.y * ca);

  // Gently flattened horizontal profile so wisps stay grounded and layered.
  let worldPos = center + (right * (qr.x * 1.35) + upv * (qr.y * 0.65)) * size;
  let clip = viewProj * vec4f(worldPos, 1.0);
  let safeW = max(clip.w, 0.25);

  o.pos = vec4f(clip.x, clip.y, clip.z, safeW);
  o.uv = q;
  o.worldPos = worldPos;
  o.info = vec4f(life, f32(ii) * 0.173, safeW, size);
  return o;
}

@fragment
fn fsWisp(i: WispOut) -> @location(0) vec4f {
  let life = i.info.x;
  let r = length(i.uv);
  if (r >= 1.0) { discard; }

  let fade = smoothstep(0.0, 0.28, life) * smoothstep(1.0, 0.72, life);
  let t = fog.camPosAndTime.w;
  let nUV = i.uv * 0.36 + vec2f(i.info.y, i.info.y * 0.61) + vec2f(t * 0.04, -t * 0.03);
  let n = textureSampleLevel(noiseTex, repeatSamp, nUV, 0.0);
  let mask = (1.0 - smoothstep(0.18, 0.98, r)) * (0.45 + 0.75 * n.g);

  let dims = vec2i(textureDimensions(sceneDepth));
  let px = clamp(vec2i(i.pos.xy), vec2i(0), dims - vec2i(1));
  let sceneZ = linearizeDepth(textureLoad(sceneDepth, px, 0));
  let soft = clamp((sceneZ - i.info.z) / max(i.info.w * 0.85, 0.30), 0.0, 1.0);

  let alpha = clamp(mask * fade * soft * fog.windAndMisc.z * 0.24, 0.0, 0.28);
  if (alpha < 0.004) { discard; }

  let sunDir = fog.sunDirAndInvEx.xyz;
  let invEx = ${invExExpr};
  let sunCol = fog.sunColAndNear.xyz;
  let nrm = normalize(vec3f(-i.uv.x * 0.55, 0.85, -i.uv.y * 0.35));
  let ramp = smoothstep(-0.24, 0.54, dot(nrm, sunDir));
  var col = mix(fog.shadowColAndAlpha.rgb, fog.litColAndRim.rgb * (0.62 + 0.38 * sunCol), ramp) * invEx;
  let maxLum = 0.82 * invEx;
  let lum = max(dot(col, LUMA), 1e-5);
  col = col * min(1.0, maxLum / lum);

  return vec4f(col * alpha, alpha);
}
`;
}
