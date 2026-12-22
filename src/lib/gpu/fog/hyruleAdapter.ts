/**
 * Thin Hyrule Terrain Engine adapter wrapping the framework-agnostic InteractiveGroundFogSystem.
 * Connects the clipmap height texture (`hTex`), live auto-exposure (`skyLight.grade.y`),
 * reversed-Z `invViewProj`, and region-dependent weather palettes with zero per-frame allocations.
 */

import { CAMERA } from '../../constants';
import type { WeatherFrame } from '../../weather';
import type { FrameParams } from '../frame';
import { InteractiveGroundFogSystem } from './InteractiveGroundFogSystem';
import { FOREST_TEMPLE_PRESET, type FogRenderInput } from './types';

function buildHyruleTerrainWgsl(clipLevels: number, clipN: number, clipBlend: number): string {
  return /* wgsl */ `
struct HyClip {
  lv: array<vec4f, ${clipLevels}>,
  cam: vec4f,
};
struct HySkyLight {
  ambUp: vec4f,
  ambSun: vec4f,
  ambAnti: vec4f,
  ambDown: vec4f,
  bounce: vec4f,
  hor: vec4f,
  hor1: vec4f,
  hor2: vec4f,
  zenith: vec4f,
  grade: vec4f, // x = exposure, y = 1 / exposure
};
@group(0) @binding(0) var<uniform> hyClip: HyClip;
@group(0) @binding(1) var hyHTex: texture_2d_array<f32>;
@group(0) @binding(2) var hyHSamp: sampler;
@group(0) @binding(3) var<uniform> hySkyLight: HySkyLight;

const HY_CLIP_INV_N: f32 = ${1 / clipN};
const HY_CLIP_LMAX: f32 = ${(clipLevels - 1).toFixed(1)};
const HY_CLIP_BLEND: f32 = ${clipBlend};

fn getTerrainHeight(worldXZ: vec2f) -> f32 {
  let rel = worldXZ - hyClip.cam.xy;
  let lf = log2(max(max(abs(rel.x), abs(rel.y)) * hyClip.cam.z, 1e-6));
  let lc = clamp(ceil(lf), 0.0, HY_CLIP_LMAX);
  let l = i32(lc);
  let L = hyClip.lv[l];
  var v = textureSampleLevel(hyHTex, hyHSamp, (rel * L.z + L.xy) * HY_CLIP_INV_N, l, 0.0).rg;
  let b = clamp((lf - lc) / HY_CLIP_BLEND + 1.0, 0.0, 1.0);
  if (b > 0.0 && lc < HY_CLIP_LMAX) {
    let L1 = hyClip.lv[l + 1];
    v = mix(v, textureSampleLevel(hyHTex, hyHSamp, (rel * L1.z + L1.xy) * HY_CLIP_INV_N, l + 1, 0.0).rg, b);
  }
  return max(v.x, v.y);
}
`;
}

const HYRULE_WISP_EXTRA_WGSL = /* wgsl */ `
struct HySkyLightW {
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
@group(0) @binding(3) var<uniform> hySkyLight: HySkyLightW;
`;

function invertMat4(m: Float32Array, out: Float32Array): void {
  const m00 = m[0], m01 = m[1], m02 = m[2], m03 = m[3];
  const m10 = m[4], m11 = m[5], m12 = m[6], m13 = m[7];
  const m20 = m[8], m21 = m[9], m22 = m[10], m23 = m[11];
  const m30 = m[12], m31 = m[13], m32 = m[14], m33 = m[15];
  const b00 = m00 * m11 - m01 * m10, b01 = m00 * m12 - m02 * m10, b02 = m00 * m13 - m03 * m10;
  const b03 = m01 * m12 - m02 * m11, b04 = m01 * m13 - m03 * m11, b05 = m02 * m13 - m03 * m12;
  const b06 = m20 * m31 - m21 * m30, b07 = m20 * m32 - m22 * m30, b08 = m20 * m33 - m23 * m30;
  const b09 = m21 * m32 - m22 * m31, b10 = m21 * m33 - m23 * m31, b11 = m22 * m33 - m23 * m32;
  const det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return;
  const inv = 1 / det;
  out[0] = (m11 * b11 - m12 * b10 + m13 * b09) * inv;
  out[1] = (m02 * b10 - m01 * b11 - m03 * b09) * inv;
  out[2] = (m31 * b05 - m32 * b04 + m33 * b03) * inv;
  out[3] = (m22 * b04 - m21 * b05 - m23 * b03) * inv;
  out[4] = (m12 * b08 - m10 * b11 - m13 * b07) * inv;
  out[5] = (m00 * b11 - m02 * b08 + m03 * b07) * inv;
  out[6] = (m32 * b02 - m30 * b05 - m33 * b01) * inv;
  out[7] = (m20 * b05 - m22 * b02 + m23 * b01) * inv;
  out[8] = (m10 * b10 - m11 * b08 + m13 * b06) * inv;
  out[9] = (m01 * b08 - m00 * b10 - m03 * b06) * inv;
  out[10] = (m30 * b04 - m31 * b02 + m33 * b00) * inv;
  out[11] = (m21 * b02 - m20 * b04 - m23 * b00) * inv;
  out[12] = (m11 * b07 - m10 * b09 - m12 * b06) * inv;
  out[13] = (m00 * b09 - m01 * b07 + m02 * b06) * inv;
  out[14] = (m31 * b01 - m30 * b03 - m32 * b00) * inv;
  out[15] = (m20 * b03 - m21 * b01 + m22 * b00) * inv;
}

export class HyruleFogAdapter {
  private readonly device: GPUDevice;
  private system: InteractiveGroundFogSystem | null = null;
  private group0Binds: [GPUBindGroup, GPUBindGroup] | null = null;
  private skyIdx = 0;

  private readonly viewProj = new Float32Array(16);
  private readonly invViewProj = new Float32Array(16);
  private readonly camPos: [number, number, number] = [0, 0, 0];
  private readonly focusPos: [number, number, number] = [0, 0, 0];
  private readonly sunDir: [number, number, number] = [0.4, 0.7, 0.5];
  private readonly shadowCol: [number, number, number] = [...FOREST_TEMPLE_PRESET.shadowColor];
  private readonly litCol: [number, number, number] = [...FOREST_TEMPLE_PRESET.litColor];
  private readonly input: FogRenderInput;
  private prevSeed = NaN;

  constructor(device: GPUDevice) {
    this.device = device;
    this.input = {
      time: 0,
      cameraPos: this.camPos,
      invViewProj: this.invViewProj,
      near: CAMERA.near,
      far: 4096.0,
      focusPos: this.focusPos,
      sunDir: this.sunDir,
      shadowColor: this.shadowCol,
      litColor: this.litCol,
      activeStrength: 0,
    };
  }

  async init(
    resources: {
      clipBuf: GPUBuffer;
      hView: GPUTextureView;
      hSampler: GPUSampler;
      skyLights: readonly [GPUBuffer, GPUBuffer];
    },
    colorFormat: GPUTextureFormat,
    depthFormat: GPUTextureFormat,
    opts: { clipLevels: number; clipN: number; clipBlend: number },
  ): Promise<void> {
    const d = this.device;
    const VFC = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT | GPUShaderStage.COMPUTE;
    const g0Layout = d.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: VFC, buffer: { type: 'uniform' } },
        { binding: 1, visibility: VFC, texture: { sampleType: 'float', viewDimension: '2d-array' } },
        { binding: 2, visibility: VFC, sampler: { type: 'filtering' } },
        { binding: 3, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
      ],
    });
    const mkG0 = (li: number) =>
      d.createBindGroup({
        layout: g0Layout,
        entries: [
          { binding: 0, resource: { buffer: resources.clipBuf } },
          { binding: 1, resource: resources.hView },
          { binding: 2, resource: resources.hSampler },
          { binding: 3, resource: { buffer: resources.skyLights[li] } },
        ],
      });
    this.group0Binds = [mkG0(0), mkG0(1)];

    this.system = new InteractiveGroundFogSystem(d, {
      ...FOREST_TEMPLE_PRESET,
      reverseZ: true,
      colorFormat,
      depthFormat,
      terrainWgsl: buildHyruleTerrainWgsl(opts.clipLevels, opts.clipN, opts.clipBlend),
      invExposureExpr: 'clamp(hySkyLight.grade.y, 0.0005, 2.0)',
      wispExtraWgsl: HYRULE_WISP_EXTRA_WGSL,
      extraGroup0Layout: g0Layout,
    });
    await this.system.init();
  }

  private evalWeather(w: WeatherFrame | null | undefined, night: number, twilight: number): number {
    if (!w) return 0;
    const mist = w.mist;
    const sand = w.sand;
    const ash = w.ash;
    const snow = Math.max(0, w.snow - 0.15) * 0.75;
    const rainFog = Math.max(0, w.rain - 0.2) * 0.42;
    const strength = Math.max(mist, sand * 0.72, ash * 0.68, snow, rainFog);
    if (strength < 0.10) return 0;

    // Real hySkyLight.grade.y (1/ex) is un-floored now; gently dim dusk/night fog to match moody ground.
    const lumScale = Math.min(1, (1 - 0.78 * night) * (1 - 0.62 * twilight));
    const darkK = Math.max(night, twilight * 0.75);
    const tintR = 1 - 0.22 * darkK;
    const tintG = 1 - 0.14 * darkK;
    const tintB = 1 + 0.14 * darkK;
    const alphaDim = 0.78 + 0.22 * (1 - darkK);
    const rimDim = 1 - 0.72 * darkK;

    if (sand >= Math.max(mist, ash, snow)) {
      this.shadowCol[0] = 0.44 * lumScale * tintR; this.shadowCol[1] = 0.30 * lumScale * tintG; this.shadowCol[2] = 0.18 * lumScale * tintB;
      this.litCol[0] = 0.82 * lumScale * tintR; this.litCol[1] = 0.64 * lumScale * tintG; this.litCol[2] = 0.42 * lumScale * tintB;
      this.input.baseThickness = 0.44 + 0.28 * sand;
      this.input.alphaScale = 0.68 * alphaDim;
      this.input.rimStrength = 0.75 * rimDim;
      return Math.min(1, 0.35 + 0.65 * sand);
    }
    if (ash >= Math.max(mist, snow)) {
      this.shadowCol[0] = 0.16 * lumScale * tintR; this.shadowCol[1] = 0.15 * lumScale * tintG; this.shadowCol[2] = 0.17 * lumScale * tintB;
      this.litCol[0] = 0.42 * lumScale * tintR; this.litCol[1] = 0.39 * lumScale * tintG; this.litCol[2] = 0.37 * lumScale * tintB;
      this.input.baseThickness = 0.36 + 0.22 * ash;
      this.input.alphaScale = 0.62 * alphaDim;
      this.input.rimStrength = 0.32 * rimDim;
      return Math.min(1, 0.30 + 0.65 * ash);
    }
    if (snow >= mist * 0.92 && w.snow > 0.25) {
      this.shadowCol[0] = 0.28 * lumScale * tintR; this.shadowCol[1] = 0.38 * lumScale * tintG; this.shadowCol[2] = 0.50 * lumScale * tintB;
      this.litCol[0] = 0.74 * lumScale * tintR; this.litCol[1] = 0.80 * lumScale * tintG; this.litCol[2] = 0.88 * lumScale * tintB;
      this.input.baseThickness = 0.38 + 0.26 * w.snow;
      this.input.alphaScale = 0.66 * alphaDim;
      this.input.rimStrength = 0.68 * rimDim;
      return Math.min(1, 0.28 + 0.68 * w.snow);
    }
    // Forest Temple / Kokiri Forest grounded stylized mist (warmer at twilight, deep slate-teal at night).
    this.shadowCol[0] = (0.18 + 0.04 * twilight) * lumScale * tintR;
    this.shadowCol[1] = (0.29 - 0.02 * twilight) * lumScale * tintG;
    this.shadowCol[2] = (0.27 - 0.04 * twilight) * lumScale * tintB;
    this.litCol[0] = (0.82 + 0.08 * twilight) * lumScale * tintR;
    this.litCol[1] = (0.79 - 0.04 * twilight) * lumScale * tintG;
    this.litCol[2] = (0.66 - 0.14 * twilight) * lumScale * tintB;
    this.input.baseThickness = 0.48 + 0.28 * strength;
    this.input.alphaScale = 0.86 * alphaDim;
    this.input.rimStrength = 1.15 * rimDim;
    return Math.min(1, 0.42 + 0.58 * strength);
  }

  private packViewProj(fp: FrameParams, lx: number, lz: number): void {
    const cy = Math.cos(fp.yaw), sy = Math.sin(fp.yaw);
    const cp = Math.cos(fp.pitch), sp = Math.sin(fp.pitch);
    const rx = cy, ry = 0, rz = -sy;
    const fx = sy * cp, fy = sp, fz = cy * cp;
    const ux = fy * rz, uy = fz * rx - fx * rz, uz = -fy * rx;
    const camY = fp.y;
    const f0 = 1 / Math.max(fp.tanHalf, 1e-4);
    const aspect = fp.width / Math.max(fp.height, 1);
    const sx = f0 / aspect;

    // Exact reversed-Z infinite-far projection * view (matching frame.ts packFrame!).
    const rDot = -(rx * lx + ry * camY + rz * lz);
    const uDot = -(ux * lx + uy * camY + uz * lz);
    const fDot = -(fx * lx + fy * camY + fz * lz);
    const vp = this.viewProj;
    vp[0] = sx * rx; vp[1] = f0 * ux; vp[2] = 0;           vp[3] = fx;
    vp[4] = sx * ry; vp[5] = f0 * uy; vp[6] = 0;           vp[7] = fy;
    vp[8] = sx * rz; vp[9] = f0 * uz; vp[10] = 0;          vp[11] = fz;
    vp[12] = sx * rDot; vp[13] = f0 * uDot; vp[14] = CAMERA.near; vp[15] = fDot;
    invertMat4(vp, this.invViewProj);
  }

  setFrame(fp: FrameParams, ox: number, oz: number, skySampled: number, sunKey: readonly number[], night = 0, twilight = 0): void {
    if (!this.system) return;
    if (this.prevSeed !== fp.seed) {
      this.prevSeed = fp.seed;
      this.system.reset(fp.seed);
    }
    this.skyIdx = skySampled & 1;
    const lx = fp.x - ox;
    const lz = fp.z - oz;
    this.packViewProj(fp, lx, lz);
    this.camPos[0] = lx; this.camPos[1] = fp.y; this.camPos[2] = lz;
    this.focusPos[0] = fp.fog ? fp.fog.focusX - ox : lx;
    this.focusPos[1] = fp.fog ? fp.fog.focusY : fp.y;
    this.focusPos[2] = fp.fog ? fp.fog.focusZ - oz : lz;
    this.sunDir[0] = sunKey[0]; this.sunDir[1] = sunKey[1]; this.sunDir[2] = sunKey[2];

    const wx = fp.weather ?? null;
    const active = this.evalWeather(wx, night, twilight);
    const inp = this.input;
    inp.time = fp.time;
    inp.originX = ox;
    inp.originZ = oz;
    inp.activeStrength = active;
    inp.windX = wx ? wx.windX * wx.windStrength : 0;
    inp.windZ = wx ? wx.windZ * wx.windStrength : 0;
    inp.flowSpeed = 0.026 + (wx ? 0.014 * wx.windStrength : 0);
    inp.packedInteractors = fp.fog ? fp.fog.interactors : null;
    inp.nInteractors = fp.fog ? fp.fog.nInteractors : 0;
    inp.packedLights = fp.fog ? fp.fog.lights : null;
    inp.nLights = fp.fog ? fp.fog.nLights : 0;
    this.system.update(inp, this.viewProj);
  }

  encodeCompute(enc: GPUCommandEncoder): void {
    if (!this.system || !this.group0Binds) return;
    this.system.encodeCompute(enc, this.group0Binds[this.skyIdx]);
  }

  encodeHalfRes(enc: GPUCommandEncoder, width: number, height: number, depthView: GPUTextureView): void {
    if (!this.system || !this.group0Binds) return;
    this.system.encodeHalfRes(enc, width, height, depthView, this.group0Binds[this.skyIdx]);
  }

  draw(pass: GPURenderPassEncoder): void {
    if (!this.system || !this.group0Binds) return;
    this.system.drawCompositeAndWisps(pass, this.group0Binds[this.skyIdx]);
  }

  destroy(): void {
    this.system?.destroy();
    this.system = null;
  }
}
