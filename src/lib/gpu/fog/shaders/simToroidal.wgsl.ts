/**
 * Pass 1 — Single-Pass 128x128 Toroidal Trail & Velocity Map (@workgroup_size(8, 8, 1)).
 * Ping-pong rgba16float (256 KB total) over a 48 m x 48 m window (cellSize = 0.375 m):
 *   R, G: Signed world XZ velocity (vx, vz)
 *   B:    Fog density (0.0 cleared -> 1.0 resting -> 1.0..1.6 compressed wake ridge)
 *   A:    Local disturbance / vorticity energy (drives wisp spawns & swirl)
 */

import { FOG_CELL_SIZE, FOG_GRID_SIZE, FOG_WORLD_SIZE } from '../types';
import { DEFAULT_TERRAIN_WGSL } from './terrainStub.wgsl';

export function buildSimToroidalWGSL(terrainWgsl?: string, fogGroup = 0): string {
  const terrainCode = terrainWgsl ?? DEFAULT_TERRAIN_WGSL;
  return /* wgsl */ `
${terrainCode}

// SimUniforms: 7 vec4f = 112 bytes (strict 16-byte alignment).
struct SimUniforms {
  win: vec4f,          // winOriginX, winOriginZ, originModX, originModZ
  step: vec4f,         // dt, time, recoverRate, drag
  shift: vec4i,        // deltaX, deltaZ, fullReset (0/1), nInteractors
  world: vec4f,        // worldSize, cellSize, maxSpeed, restDensity
  windAndDrift: vec4f, // windX, windZ, slopeDrift, cliffSlope
  params: vec4f,       // ridgeBoost, curlStrength, seedF, unused
  rebase: vec4f,       // originDX, originDZ, focusX, focusZ
};

// Interactor: 2 vec4f = 32 bytes.
struct Interactor {
  posAndRadius: vec4f, // x, y, z, radius
  velAndParams: vec4f, // vx, vz, pushStrength, kind (0=move, 1=slash, 2=shockwave)
};

@group(${fogGroup}) @binding(0) var<uniform> sim: SimUniforms;
@group(${fogGroup}) @binding(1) var<storage, read> interactors: array<Interactor>;
@group(${fogGroup}) @binding(2) var stateIn: texture_2d<f32>;
@group(${fogGroup}) @binding(3) var repeatSamp: sampler;
@group(${fogGroup}) @binding(4) var stateOut: texture_storage_2d<rgba16float, write>;

const GRID_N: i32 = ${FOG_GRID_SIZE};
const INV_N: f32 = ${1 / FOG_GRID_SIZE};
const WORLD_SIZE: f32 = ${FOG_WORLD_SIZE.toFixed(1)};
const INV_WORLD: f32 = ${1 / FOG_WORLD_SIZE};
const CELL_SIZE: f32 = ${FOG_CELL_SIZE.toFixed(6)};

fn wrapCell(c: i32) -> i32 {
  let m = c % GRID_N;
  return select(m, m + GRID_N, m < 0);
}

fn texToLocalIdx(tc: vec2i) -> vec2i {
  let modO = vec2i(i32(sim.win.z), i32(sim.win.w));
  return vec2i(wrapCell(tc.x - modO.x), wrapCell(tc.y - modO.y));
}

@compute @workgroup_size(8, 8, 1)
fn csSimToroidal(@builtin(global_invocation_id) gid: vec3u) {
  let tc = vec2i(gid.xy);
  if (tc.x >= GRID_N || tc.y >= GRID_N) { return; }

  let li = texToLocalIdx(tc);
  let dx = sim.shift.x;
  let dz = sim.shift.y;
  let fullReset = sim.shift.z != 0;

  // Border-only toroidal invalidation for single-axis, diagonal, >1-cell/frame, and teleport resets.
  let enteredX = (dx > 0 && li.x >= GRID_N - dx) || (dx < 0 && li.x < -dx);
  let enteredZ = (dz > 0 && li.y >= GRID_N - dz) || (dz < 0 && li.y < -dz);
  let restD = sim.world.w;
  if (fullReset || enteredX || enteredZ) {
    textureStore(stateOut, tc, vec4f(0.0, 0.0, restD, 0.0));
    return;
  }

  let dt = clamp(sim.step.x, 0.0, 0.05);
  let maxSpd = max(sim.world.z, 0.1);
  let worldXZ = sim.win.xy + (vec2f(li) + vec2f(0.5)) * CELL_SIZE;

  // 1. Hardware-assisted toroidal bilinear semi-Lagrangian self-advection (repeat sampler).
  let curUV = (vec2f(tc) + vec2f(0.5)) * INV_N;
  let cur = textureSampleLevel(stateIn, repeatSamp, curUV, 0.0);
  let backUV = curUV - cur.xy * (dt * INV_WORLD);
  let adv = textureSampleLevel(stateIn, repeatSamp, backUV, 0.0);

  // 2. Persistent velocity drag + slow self-healing recovery (5–7 s curling wakes).
  let damp = exp(-dt * max(sim.step.w, 0.0));
  var vx = adv.x * damp;
  var vz = adv.y * damp;
  // Subtle single-pass anti-diffusion sharpens compressed ridges & cleared corridors against bilinear blur.
  let rawD = adv.z;
  let sharpPush = select((rawD - restD) * 0.045, 0.0, abs(rawD - restD) < 0.05);
  var dens = mix(clamp(rawD + sharpPush, 0.0, 1.6), restD, clamp(dt * sim.step.z, 0.0, 1.0));
  var dist = adv.w * exp(-dt * 1.35);

  // 3. GPU procedural terrain slope drift (downhill into basins) & steep-cliff damping.
  let epsH = CELL_SIZE * 2.0;
  let hL = getTerrainHeight(worldXZ + vec2f(-epsH, 0.0));
  let hR = getTerrainHeight(worldXZ + vec2f(epsH, 0.0));
  let hD = getTerrainHeight(worldXZ + vec2f(0.0, -epsH));
  let hU = getTerrainHeight(worldXZ + vec2f(0.0, epsH));
  let grad = vec2f(hR - hL, hU - hD) / (2.0 * epsH);
  let slope = length(grad);
  let cliffKeep = 1.0 - smoothstep(sim.windAndDrift.w * 0.55, sim.windAndDrift.w, slope);

  let windBias = sim.windAndDrift.xy * 0.25;
  let driftForce = -clamp(grad, vec2f(-1.2), vec2f(1.2)) * sim.windAndDrift.z;
  vx = vx + (driftForce.x + (windBias.x - vx) * 0.28) * dt;
  vz = vz + (driftForce.y + (windBias.y - vz) * 0.28) * dt;

  // 4. Batched interactor splatting: clear core, compress annular ridge (<=1.6), push + Karman curl.
  let nI = max(sim.shift.w, 0);
  let ridgeBase = sim.params.x;
  let curlBase = sim.params.y;
  for (var k = 0; k < nI; k = k + 1) {
    let it = interactors[k];
    let dXZ = worldXZ - vec2f(it.posAndRadius.x, it.posAndRadius.z);
    let r = max(it.posAndRadius.w, 0.35);
    let outerR = r * 2.85;
    let d2 = dot(dXZ, dXZ);
    if (d2 >= outerR * outerR) { continue; }

    let dLen = sqrt(max(d2, 1e-5));
    let nrm = dXZ / dLen;
    let tang = vec2f(-nrm.y, nrm.x);
    let velI = it.velAndParams.xy;
    let push = it.velAndParams.z;
    let kind = it.velAndParams.w;
    let iSpd = length(velI);

    let core = exp(-d2 / max(r * r * 0.58, 0.10));
    let ring = exp(-pow((dLen - r * 1.32) / max(r * 0.48, 0.18), 2.0));

    // Directional wake coordinates & counter-rotating Karman vortices when moving.
    var fwdI = vec2f(0.0, 1.0);
    var sideV = vec2f(1.0, 0.0);
    var along = 0.0;
    var across = dLen;
    var eddySign = 1.0;
    if (iSpd > 0.25) {
      fwdI = velI / iSpd;
      sideV = vec2f(-fwdI.y, fwdI.x);
      along = dot(dXZ, fwdI);
      across = dot(dXZ, sideV);
      let wave = sin(along * 1.75 - sim.step.y * 5.8 + f32(k) * 1.7);
      eddySign = select(-1.0, 1.0, across * wave >= 0.0);
    }

    if (kind > 1.5) {
      // Landing / jump shockwave: hollow crater + tall expanding compressed rim + high swirl energy.
      let kPush = clamp(push * 0.32, 0.45, 1.5);
      vx = vx + nrm.x * push * (core * 1.2 + ring * 1.45) * dt * 16.0;
      vz = vz + nrm.y * push * (core * 1.2 + ring * 1.45) * dt * 16.0;
      dens = dens - core * 0.85 * kPush + ring * ridgeBase * 1.65 * kPush;
      dist = dist + (core * 1.35 + ring * 1.1) * kPush * dt * 8.5;
    } else if (kind > 0.5) {
      // Weapon slash arc: forceful crescent parting + curling vortex ribbon.
      let sSide = select(-1.0, 1.0, across >= 0.0);
      let sideDir = select(tang, sideV * sSide, iSpd > 0.35);
      vx = vx + (velI.x * 1.05 + nrm.x * push * 0.85 + sideDir.x * push * 1.10 * eddySign) * max(core, ring * 0.65) * dt * 16.5;
      vz = vz + (velI.y * 1.05 + nrm.y * push * 0.85 + sideDir.y * push * 1.10 * eddySign) * max(core, ring * 0.65) * dt * 16.5;
      dens = dens - core * 0.82 + ring * ridgeBase * 1.35;
      dist = dist + (core * 1.45 + ring * 0.95) * dt * 9.0;
    } else {
      // TRUE directional V-wake: clear long teardrop corridor behind boots, pile tall twin ridges
      // along LEFT & RIGHT shoulders (never back into the cleared trail!), roll Karman eddies outward.
      let wakeMix = smoothstep(0.12, 1.2, iSpd);
      let tailAlong = clamp(along / max(r, 0.4), -3.0, 1.5);
      let trenchMask = select(core, exp(-pow((across) / max(r * 0.82, 0.25), 2.0)) * smoothstep(-2.4, -0.2, tailAlong) * (1.0 - smoothstep(0.35, 1.15, tailAlong)), wakeMix > 0.2);
      let shoulderMask = select(ring, exp(-pow((abs(across) - r * 1.25) / max(r * 0.52, 0.20), 2.0)) * smoothstep(-2.2, 0.1, tailAlong) * (1.0 - smoothstep(0.55, 1.25, tailAlong)), wakeMix > 0.2);
      let sideSign = select(-1.0, 1.0, across >= 0.0);
      let outDir = select(nrm, sideV * sideSign, wakeMix > 0.25);
      let curlAmt = curlBase * eddySign * wakeMix * (0.55 + 0.75 * shoulderMask);
      let impulseW = max(trenchMask, shoulderMask * 0.85);
      vx = vx + (velI.x * 0.62 + outDir.x * push * (0.28 + 1.15 * wakeMix) + tang.x * curlAmt) * impulseW * dt * 12.0;
      vz = vz + (velI.y * 0.62 + outDir.y * push * (0.28 + 1.15 * wakeMix) + tang.y * curlAmt) * impulseW * dt * 12.0;
      dens = dens - trenchMask * (0.14 + 0.72 * wakeMix) + shoulderMask * ridgeBase * (0.15 + 1.05 * wakeMix);
      dist = dist + (trenchMask * 0.55 + shoulderMask * 0.85) * wakeMix * clamp(iSpd * 0.30, 0.0, 1.6) * dt * 7.5;
    }
  }

  // Clamp velocity & apply cliff damping (prevents NaNs & keeps fog off sheer vertical rock).
  vx = vx * cliffKeep;
  vz = vz * cliffKeep;
  let spd = length(vec2f(vx, vz));
  if (spd > maxSpd) {
    let sc = maxSpd / spd;
    vx = vx * sc;
    vz = vz * sc;
  }
  dens = clamp(dens * mix(0.28, 1.0, cliffKeep), 0.0, 1.6);
  dist = clamp(dist, 0.0, 4.0);

  // Guard against any non-finite arithmetic slipping into the ping-pong grid.
  if (!(vx == vx) || !(vz == vz) || !(dens == dens) || !(dist == dist)) {
    textureStore(stateOut, tc, vec4f(0.0, 0.0, restD, 0.0));
    return;
  }

  textureStore(stateOut, tc, vec4f(vx, vz, dens, dist));
}
`;
}
