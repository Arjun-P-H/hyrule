/**
 * InteractiveGroundFogSystem — Ultra-efficient 4-Pass WebGPU Ground Fog System.
 *
 * Architecture:
 *   Pass 0 (once):  256x256 rgba8unorm seamless FBM + curl detail texture (GPU compute)
 *   Pass 1 (1x):    128x128 rgba16float toroidal trail & velocity map (single compute pass)
 *   Pass 2 (0.5x):  MRT heightfield fog (rgba16float) + linear depth (r32float), draw(3)
 *   Pass 3 (1x):    4-tap depth-aware bilateral upsample & premultiplied composite, draw(3)
 *   Pass 4 (256):   Vorticity-lifted 3D wisp compute update + instanced billboards, draw(6, 256)
 *
 * Zero React coupling, zero external assets, zero per-frame heap allocations,
 * zero Navier-Stokes pressure/Jacobi loops, WebGPU Core only.
 */

import {
  FOG_CELL_SIZE,
  FOG_COMP_UNIFORM_BYTES,
  FOG_GRID_SIZE,
  FOG_INTERACTOR_BYTES,
  FOG_MAX_INTERACTORS,
  FOG_MAX_LIGHTS,
  FOG_NOISE_SIZE,
  FOG_RENDER_UNIFORM_BYTES,
  FOG_SIM_UNIFORM_BYTES,
  FOG_WISP_BYTES,
  FOG_WISP_COUNT,
  FOG_WORLD_SIZE,
  FOREST_TEMPLE_PRESET,
  type FogConfig,
  type FogRenderInput,
} from './types';
import { buildNoiseInitWGSL } from './shaders/noiseInit.wgsl';
import { buildSimToroidalWGSL } from './shaders/simToroidal.wgsl';
import { buildFogHalfResWGSL } from './shaders/fogHalfRes.wgsl';
import { buildBilateralCompositeWGSL } from './shaders/bilateralComposite.wgsl';
import { buildWispComputeWGSL, buildWispRenderWGSL } from './shaders/wispBillboards.wgsl';

const posMod = (n: number, m: number): number => ((n % m) + m) % m;

/** Zero-alloc column-major 4x4 matrix inversion (returns false if singular). */
function invertMat4Into(m: Float32Array, out: Float32Array): boolean {
  const m00 = m[0], m01 = m[1], m02 = m[2], m03 = m[3];
  const m10 = m[4], m11 = m[5], m12 = m[6], m13 = m[7];
  const m20 = m[8], m21 = m[9], m22 = m[10], m23 = m[11];
  const m30 = m[12], m31 = m[13], m32 = m[14], m33 = m[15];

  const b00 = m00 * m11 - m01 * m10;
  const b01 = m00 * m12 - m02 * m10;
  const b02 = m00 * m13 - m03 * m10;
  const b03 = m01 * m12 - m02 * m11;
  const b04 = m01 * m13 - m03 * m11;
  const b05 = m02 * m13 - m03 * m12;
  const b06 = m20 * m31 - m21 * m30;
  const b07 = m20 * m32 - m22 * m30;
  const b08 = m20 * m33 - m23 * m30;
  const b09 = m21 * m32 - m22 * m31;
  const b10 = m21 * m33 - m23 * m31;
  const b11 = m22 * m33 - m23 * m32;

  const det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return false;
  const inv = 1.0 / det;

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
  return true;
}

export class InteractiveGroundFogSystem {
  private readonly device: GPUDevice;
  private readonly reverseZ: boolean;
  private readonly colorFormat: GPUTextureFormat;
  private readonly depthFormat: GPUTextureFormat;
  private readonly extraGroup0Layout: GPUBindGroupLayout | null;
  private readonly fogGroup: number;

  private readonly fixedDt: number;
  private readonly maxDt: number;
  private readonly maxSpeed: number;
  private readonly drag: number;
  private readonly recoverRate: number;
  private readonly restDensity: number;
  private readonly slopeDrift: number;
  private readonly cliffSlope: number;
  private readonly ridgeBoost: number;
  private readonly curlStrength: number;
  private readonly baseThickness: number;
  private readonly maxFogHeight: number;
  private readonly maxDist: number;
  private readonly flowSpeed: number;
  private readonly flowStrength: number;
  private readonly normalSoftness: number;
  private readonly depthFadeScale: number;
  private readonly ignStrength: number;
  private readonly stepCount: 3 | 4;
  private readonly bilateralSharpness: number;
  private readonly alphaScale: number;
  private readonly shadowColor: readonly [number, number, number];
  private readonly litColor: readonly [number, number, number];
  private readonly rimStrength: number;
  private readonly wispStrength: number;
  private readonly terrainWgsl?: string;
  private readonly invExposureExpr?: string;
  private readonly wispExtraWgsl?: string;

  // GPU textures (ping-pong sim = 256 KB, noise = 256 KB, wisps = 8 KB).
  private readonly stateTex: [GPUTexture, GPUTexture];
  private readonly stateView: [GPUTextureView, GPUTextureView];
  private readonly noiseTex: GPUTexture;
  private readonly noiseView: GPUTextureView;
  private readonly repeatSamp: GPUSampler;

  private fogHalfTex: GPUTexture | null = null;
  private fogHalfView: GPUTextureView | null = null;
  private depthHalfTex: GPUTexture | null = null;
  private depthHalfView: GPUTextureView | null = null;
  private halfWidth = 0;
  private halfHeight = 0;

  // Pre-allocated GPU buffers & matching CPU staging views (zero per-frame allocations).
  private readonly simBuf: GPUBuffer;
  private readonly fogBuf: GPUBuffer;
  private readonly compBuf: GPUBuffer;
  private readonly viewProjBuf: GPUBuffer;
  private readonly interactorBuf: GPUBuffer;
  private readonly wispBuf: GPUBuffer;

  private readonly simData = new Float32Array(FOG_SIM_UNIFORM_BYTES / 4);
  private readonly simInt = new Int32Array(this.simData.buffer);
  private readonly fogData = new Float32Array(FOG_RENDER_UNIFORM_BYTES / 4);
  private readonly compData = new Float32Array(FOG_COMP_UNIFORM_BYTES / 4);
  private readonly viewProjData = new Float32Array(16);
  private readonly interactorData = new Float32Array(FOG_MAX_INTERACTORS * (FOG_INTERACTOR_BYTES / 4));

  // Layouts, pipelines & cached bind groups.
  private readonly simLayout: GPUBindGroupLayout;
  private readonly wispSimLayout: GPUBindGroupLayout;
  private readonly fogLayout: GPUBindGroupLayout;
  private readonly compLayout: GPUBindGroupLayout;
  private readonly wispRenderLayout: GPUBindGroupLayout;

  private readonly simBinds: [GPUBindGroup, GPUBindGroup];
  private readonly wispSimBinds: [GPUBindGroup, GPUBindGroup];
  private fogBinds: [GPUBindGroup | null, GPUBindGroup | null] = [null, null];
  private compBind: GPUBindGroup | null = null;
  private wispRenderBind: GPUBindGroup | null = null;
  private cachedDepthRef: GPUTextureView | null = null;

  private simPipe: GPUComputePipeline | null = null;
  private wispSimPipe: GPUComputePipeline | null = null;
  private fogHalfPipe: GPURenderPipeline | null = null;
  private compPipe: GPURenderPipeline | null = null;
  private wispRenderPipe: GPURenderPipeline | null = null;

  private stateIdx = 0;
  private initialized = false;
  private active = false;
  private destroyed = false;

  private originCellX = 0;
  private originCellZ = 0;
  private prevOriginX = NaN;
  private prevOriginZ = NaN;
  private prevTime = NaN;
  private accumDt = 0;
  private stepPending = false;
  private deltaX = 0;
  private deltaZ = 0;
  private fullReset = true;
  private seedInt = 1;

  // Reusable encoder descriptor objects (avoid object literals inside render loop).
  private readonly halfColorAttach: GPURenderPassColorAttachment[] = [
    { view: null as unknown as GPUTextureView, loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 0 } },
    { view: null as unknown as GPUTextureView, loadOp: 'clear', storeOp: 'store', clearValue: { r: 4096, g: 0, b: 0, a: 0 } },
  ];
  private readonly halfPassDesc: GPURenderPassDescriptor;
  private readonly compColorAttach: GPURenderPassColorAttachment[] = [
    { view: null as unknown as GPUTextureView, loadOp: 'load', storeOp: 'store' },
  ];
  private readonly compDepthAttach: GPURenderPassDepthStencilAttachment = {
    view: null as unknown as GPUTextureView,
    depthReadOnly: true,
  };
  private readonly compPassDesc: GPURenderPassDescriptor;

  constructor(device: GPUDevice, config: FogConfig) {
    this.device = device;
    this.reverseZ = config.reverseZ ?? false;
    this.colorFormat = config.colorFormat;
    this.depthFormat = config.depthFormat ?? 'depth32float';
    this.extraGroup0Layout = config.extraGroup0Layout ?? null;
    this.fogGroup = this.extraGroup0Layout ? 1 : 0;
    this.terrainWgsl = config.terrainWgsl;
    this.invExposureExpr = config.invExposureExpr;
    this.wispExtraWgsl = config.wispExtraWgsl;

    this.fixedDt = 1 / Math.max(config.fixedHz ?? 60, 15);
    this.maxDt = config.maxDt ?? 0.05;
    this.maxSpeed = config.maxSpeed ?? 14.0;
    this.drag = config.drag ?? FOREST_TEMPLE_PRESET.drag;
    this.recoverRate = config.recoverRate ?? FOREST_TEMPLE_PRESET.recoverRate;
    this.restDensity = config.restDensity ?? FOREST_TEMPLE_PRESET.restDensity;
    this.slopeDrift = config.slopeDrift ?? FOREST_TEMPLE_PRESET.slopeDrift;
    this.cliffSlope = config.cliffSlope ?? FOREST_TEMPLE_PRESET.cliffSlope;
    this.ridgeBoost = config.ridgeBoost ?? FOREST_TEMPLE_PRESET.ridgeBoost;
    this.curlStrength = config.curlStrength ?? FOREST_TEMPLE_PRESET.curlStrength;
    this.baseThickness = config.baseThickness ?? FOREST_TEMPLE_PRESET.baseThickness;
    this.maxFogHeight = config.maxFogHeight ?? FOREST_TEMPLE_PRESET.maxFogHeight;
    this.maxDist = config.maxDist ?? FOREST_TEMPLE_PRESET.maxDist;
    this.flowSpeed = config.flowSpeed ?? FOREST_TEMPLE_PRESET.flowSpeed;
    this.flowStrength = config.flowStrength ?? FOREST_TEMPLE_PRESET.flowStrength;
    this.normalSoftness = config.normalSoftness ?? FOREST_TEMPLE_PRESET.normalSoftness;
    this.depthFadeScale = config.depthFadeScale ?? FOREST_TEMPLE_PRESET.depthFadeScale;
    this.ignStrength = config.ignStrength ?? FOREST_TEMPLE_PRESET.ignStrength;
    this.stepCount = config.stepCount ?? FOREST_TEMPLE_PRESET.stepCount;
    this.bilateralSharpness = config.bilateralSharpness ?? FOREST_TEMPLE_PRESET.bilateralSharpness;
    this.alphaScale = config.alphaScale ?? FOREST_TEMPLE_PRESET.alphaScale;
    this.shadowColor = config.shadowColor ?? FOREST_TEMPLE_PRESET.shadowColor;
    this.litColor = config.litColor ?? FOREST_TEMPLE_PRESET.litColor;
    this.rimStrength = config.rimStrength ?? FOREST_TEMPLE_PRESET.rimStrength;
    this.wispStrength = config.wispStrength ?? FOREST_TEMPLE_PRESET.wispStrength;

    // Ping-pong 128x128 rgba16float simulation textures (256 KB total).
    const simUsage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_DST;
    const mkSim = () => device.createTexture({ size: [FOG_GRID_SIZE, FOG_GRID_SIZE], format: 'rgba16float', usage: simUsage });
    this.stateTex = [mkSim(), mkSim()];
    this.stateView = [this.stateTex[0].createView(), this.stateTex[1].createView()];

    // One-time 256x256 rgba8unorm seamless FBM/curl texture (256 KB).
    this.noiseTex = device.createTexture({
      size: [FOG_NOISE_SIZE, FOG_NOISE_SIZE],
      format: 'rgba8unorm',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING,
    });
    this.noiseView = this.noiseTex.createView();

    // Hardware toroidal wrap linear sampler (used for Pass 1 advection + Pass 2/4 sampling).
    this.repeatSamp = device.createSampler({
      addressModeU: 'repeat',
      addressModeV: 'repeat',
      magFilter: 'linear',
      minFilter: 'linear',
    });

    this.simBuf = device.createBuffer({ size: FOG_SIM_UNIFORM_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.fogBuf = device.createBuffer({ size: FOG_RENDER_UNIFORM_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.compBuf = device.createBuffer({ size: FOG_COMP_UNIFORM_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.viewProjBuf = device.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.interactorBuf = device.createBuffer({ size: FOG_MAX_INTERACTORS * FOG_INTERACTOR_BYTES, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.wispBuf = device.createBuffer({ size: FOG_WISP_COUNT * FOG_WISP_BYTES, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });

    const C = GPUShaderStage.COMPUTE;
    const F = GPUShaderStage.FRAGMENT;
    const V = GPUShaderStage.VERTEX;

    this.simLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: C, buffer: { type: 'uniform' } },
        { binding: 1, visibility: C, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: C, texture: { sampleType: 'float' } },
        { binding: 3, visibility: C, sampler: { type: 'filtering' } },
        { binding: 4, visibility: C, storageTexture: { access: 'write-only', format: 'rgba16float' } },
      ],
    });
    this.wispSimLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: C, buffer: { type: 'uniform' } },
        { binding: 1, visibility: C, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: C, texture: { sampleType: 'float' } },
        { binding: 3, visibility: C, sampler: { type: 'filtering' } },
        { binding: 4, visibility: C, buffer: { type: 'storage' } },
      ],
    });
    this.fogLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: F, buffer: { type: 'uniform' } },
        { binding: 1, visibility: F, texture: { sampleType: 'float' } },
        { binding: 2, visibility: F, sampler: { type: 'filtering' } },
        { binding: 3, visibility: F, texture: { sampleType: 'float' } },
        { binding: 4, visibility: F, texture: { sampleType: 'depth' } },
      ],
    });
    this.compLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: F, buffer: { type: 'uniform' } },
        { binding: 1, visibility: F, texture: { sampleType: 'unfilterable-float' } },
        { binding: 2, visibility: F, texture: { sampleType: 'unfilterable-float' } },
        { binding: 3, visibility: F, texture: { sampleType: 'depth' } },
      ],
    });
    this.wispRenderLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: V | F, buffer: { type: 'uniform' } },
        { binding: 1, visibility: F, sampler: { type: 'filtering' } },
        { binding: 2, visibility: F, texture: { sampleType: 'float' } },
        { binding: 3, visibility: F, texture: { sampleType: 'depth' } },
        { binding: 4, visibility: V, buffer: { type: 'read-only-storage' } },
        { binding: 5, visibility: V, buffer: { type: 'uniform' } },
      ],
    });

    const mkSimBind = (idx: number) =>
      device.createBindGroup({
        layout: this.simLayout,
        entries: [
          { binding: 0, resource: { buffer: this.simBuf } },
          { binding: 1, resource: { buffer: this.interactorBuf } },
          { binding: 2, resource: this.stateView[idx] },
          { binding: 3, resource: this.repeatSamp },
          { binding: 4, resource: this.stateView[1 - idx] },
        ],
      });
    this.simBinds = [mkSimBind(0), mkSimBind(1)];

    const mkWispSimBind = (idx: number) =>
      device.createBindGroup({
        layout: this.wispSimLayout,
        entries: [
          { binding: 0, resource: { buffer: this.simBuf } },
          { binding: 1, resource: { buffer: this.interactorBuf } },
          { binding: 2, resource: this.stateView[idx] },
          { binding: 3, resource: this.repeatSamp },
          { binding: 4, resource: { buffer: this.wispBuf } },
        ],
      });
    this.wispSimBinds = [mkWispSimBind(0), mkWispSimBind(1)];

    this.halfPassDesc = { label: 'fog.halfRes', colorAttachments: this.halfColorAttach };
    this.compPassDesc = {
      label: 'fog.composite',
      colorAttachments: this.compColorAttach,
      depthStencilAttachment: this.compDepthAttach,
    };
  }

  private logShaderErrors(label: string, mod: GPUShaderModule): void {
    void mod.getCompilationInfo().then((info) => {
      for (const m of info.messages) {
        if (m.type === 'error') console.error(`${label} WGSL line ${m.lineNum}:${m.linePos} ${m.message}`);
      }
    });
  }

  /** Compile all 5 WGSL modules and run the one-time 256x256 seamless FBM/curl texture bake. */
  async init(): Promise<void> {
    const d = this.device;
    const noiseMod = d.createShaderModule({ code: buildNoiseInitWGSL() });
    const simMod = d.createShaderModule({ code: buildSimToroidalWGSL(this.terrainWgsl, this.fogGroup) });
    const fogMod = d.createShaderModule({ code: buildFogHalfResWGSL({ reverseZ: this.reverseZ, terrainWgsl: this.terrainWgsl, invExposureExpr: this.invExposureExpr, fogGroup: this.fogGroup }) });
    const compMod = d.createShaderModule({ code: buildBilateralCompositeWGSL(this.reverseZ) });
    const wispSimMod = d.createShaderModule({ code: buildWispComputeWGSL(this.terrainWgsl, this.fogGroup) });
    const wispRendMod = d.createShaderModule({ code: buildWispRenderWGSL({ reverseZ: this.reverseZ, invExposureExpr: this.invExposureExpr, extraWgsl: this.wispExtraWgsl, fogGroup: this.wispExtraWgsl ? this.fogGroup : 0 }) });

    this.logShaderErrors('fog.noiseInit', noiseMod);
    this.logShaderErrors('fog.simToroidal', simMod);
    this.logShaderErrors('fog.halfRes', fogMod);
    this.logShaderErrors('fog.bilateral', compMod);
    this.logShaderErrors('fog.wispSim', wispSimMod);
    this.logShaderErrors('fog.wispRender', wispRendMod);

    const noiseLayout = d.createBindGroupLayout({
      entries: [{ binding: 0, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba8unorm' } }],
    });
    const withG0 = (l: GPUBindGroupLayout): GPUBindGroupLayout[] =>
      this.extraGroup0Layout ? [this.extraGroup0Layout, l] : [l];

    const preMulBlend: GPUBlendState = {
      color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
      alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
    };

    const [noisePipe, simPipe, wispSimPipe, fogHalfPipe, compPipe, wispRenderPipe] = await Promise.all([
      d.createComputePipelineAsync({
        layout: d.createPipelineLayout({ bindGroupLayouts: [noiseLayout] }),
        compute: { module: noiseMod, entryPoint: 'csNoiseInit' },
      }),
      d.createComputePipelineAsync({
        layout: d.createPipelineLayout({ bindGroupLayouts: withG0(this.simLayout) }),
        compute: { module: simMod, entryPoint: 'csSimToroidal' },
      }),
      d.createComputePipelineAsync({
        layout: d.createPipelineLayout({ bindGroupLayouts: withG0(this.wispSimLayout) }),
        compute: { module: wispSimMod, entryPoint: 'csWispUpdate' },
      }),
      d.createRenderPipelineAsync({
        layout: d.createPipelineLayout({ bindGroupLayouts: withG0(this.fogLayout) }),
        vertex: { module: fogMod, entryPoint: 'vsFogHalf' },
        fragment: {
          module: fogMod,
          entryPoint: 'fsFogHalf',
          targets: [{ format: 'rgba16float' }, { format: 'r32float' }],
        },
        primitive: { topology: 'triangle-list' },
      }),
      d.createRenderPipelineAsync({
        layout: d.createPipelineLayout({ bindGroupLayouts: [this.compLayout] }),
        vertex: { module: compMod, entryPoint: 'vsBilateral' },
        fragment: { module: compMod, entryPoint: 'fsBilateral', targets: [{ format: this.colorFormat, blend: preMulBlend }] },
        primitive: { topology: 'triangle-list' },
        depthStencil: { format: this.depthFormat, depthWriteEnabled: false, depthCompare: 'always' },
      }),
      d.createRenderPipelineAsync({
        layout: d.createPipelineLayout({ bindGroupLayouts: this.wispExtraWgsl ? withG0(this.wispRenderLayout) : [this.wispRenderLayout] }),
        vertex: { module: wispRendMod, entryPoint: 'vsWisp' },
        fragment: { module: wispRendMod, entryPoint: 'fsWisp', targets: [{ format: this.colorFormat, blend: preMulBlend }] },
        primitive: { topology: 'triangle-list', cullMode: 'none' },
        depthStencil: { format: this.depthFormat, depthWriteEnabled: false, depthCompare: this.reverseZ ? 'greater' : 'less' },
      }),
    ]);

    if (this.destroyed) return;
    this.simPipe = simPipe;
    this.wispSimPipe = wispSimPipe;
    this.fogHalfPipe = fogHalfPipe;
    this.compPipe = compPipe;
    this.wispRenderPipe = wispRenderPipe;

    // One-time GPU bake of seamless 256x256 FBM + curl texture.
    const noiseBind = d.createBindGroup({ layout: noiseLayout, entries: [{ binding: 0, resource: this.noiseView }] });
    const enc = d.createCommandEncoder();
    const cp = enc.beginComputePass({ label: 'fog.noiseInit' });
    cp.setPipeline(noisePipe);
    cp.setBindGroup(0, noiseBind);
    cp.dispatchWorkgroups(FOG_NOISE_SIZE / 8, FOG_NOISE_SIZE / 8, 1);
    cp.end();
    d.queue.submit([enc.finish()]);
  }

  /** Resize half-resolution MRT targets safely (idempotent when unchanged). */
  resize(width: number, height: number): void {
    const hw = Math.max(1, width >> 1);
    const hh = Math.max(1, height >> 1);
    if (this.fogHalfTex && this.halfWidth === hw && this.halfHeight === hh) return;

    this.fogHalfTex?.destroy();
    this.depthHalfTex?.destroy();
    this.fogHalfTex = this.device.createTexture({
      size: [hw, hh],
      format: 'rgba16float',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.depthHalfTex = this.device.createTexture({
      size: [hw, hh],
      format: 'r32float',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.fogHalfView = this.fogHalfTex.createView();
    this.depthHalfView = this.depthHalfTex.createView();
    this.halfColorAttach[0].view = this.fogHalfView;
    this.halfColorAttach[1].view = this.depthHalfView;
    this.halfWidth = hw;
    this.halfHeight = hh;
    this.cachedDepthRef = null; // Force bind-group rebuild with new half-res views.
  }

  private ensureDepthBinds(depthView: GPUTextureView): void {
    if (!this.fogHalfView || !this.depthHalfView || this.cachedDepthRef === depthView) return;
    this.cachedDepthRef = depthView;
    const d = this.device;
    const mkFog = (s: number) =>
      d.createBindGroup({
        layout: this.fogLayout,
        entries: [
          { binding: 0, resource: { buffer: this.fogBuf } },
          { binding: 1, resource: this.stateView[s] },
          { binding: 2, resource: this.repeatSamp },
          { binding: 3, resource: this.noiseView },
          { binding: 4, resource: depthView },
        ],
      });
    this.fogBinds = [mkFog(0), mkFog(1)];
    this.compBind = d.createBindGroup({
      layout: this.compLayout,
      entries: [
        { binding: 0, resource: { buffer: this.compBuf } },
        { binding: 1, resource: this.fogHalfView },
        { binding: 2, resource: this.depthHalfView },
        { binding: 3, resource: depthView },
      ],
    });
    this.wispRenderBind = d.createBindGroup({
      layout: this.wispRenderLayout,
      entries: [
        { binding: 0, resource: { buffer: this.fogBuf } },
        { binding: 1, resource: this.repeatSamp },
        { binding: 2, resource: this.noiseView },
        { binding: 3, resource: depthView },
        { binding: 4, resource: { buffer: this.wispBuf } },
        { binding: 5, resource: { buffer: this.viewProjBuf } },
      ],
    });
  }

  /** Reset simulation state on world-seed change or teleport. */
  reset(seed = 1): void {
    this.seedInt = seed | 0;
    this.initialized = false;
    this.fullReset = true;
    this.accumDt = 0;
  }

  /**
   * Zero-allocation per-frame uniform & toroidal window update.
   * Call once before `encodeCompute()` and `encodeRender()` / `encodeHalfRes()`.
   */
  update(input: FogRenderInput, viewProjOverride?: Float32Array): void {
    if (this.destroyed) return;
    const strength = input.activeStrength ?? 1.0;
    if (strength <= 0.02) {
      this.active = false;
      this.stepPending = false;
      this.initialized = false;
      this.fullReset = true;
      return;
    }
    this.active = true;

    const ox = input.originX ?? 0;
    const oz = input.originZ ?? 0;
    const fxWorld = input.focusPos[0] + ox;
    const fzWorld = input.focusPos[2] + oz;
    const halfCells = FOG_GRID_SIZE >> 1;
    const nextCellX = Math.floor(fxWorld / FOG_CELL_SIZE) - halfCells;
    const nextCellZ = Math.floor(fzWorld / FOG_CELL_SIZE) - halfCells;

    if (!this.initialized) {
      this.initialized = true;
      this.originCellX = nextCellX;
      this.originCellZ = nextCellZ;
      this.deltaX = 0;
      this.deltaZ = 0;
      this.fullReset = true;
      this.prevOriginX = ox;
      this.prevOriginZ = oz;
      this.prevTime = input.time;
      this.accumDt = this.fixedDt;
    } else {
      const dx = nextCellX - this.originCellX;
      const dz = nextCellZ - this.originCellZ;
      if (Math.abs(dx) >= halfCells || Math.abs(dz) >= halfCells) {
        this.deltaX = 0;
        this.deltaZ = 0;
        this.fullReset = true;
      } else {
        this.deltaX = dx;
        this.deltaZ = dz;
        this.fullReset = false;
      }
      this.originCellX = nextCellX;
      this.originCellZ = nextCellZ;
    }

    const rawDt = Number.isFinite(this.prevTime) ? input.time - this.prevTime : this.fixedDt;
    this.prevTime = input.time;
    const clampedDt = Math.max(0, Math.min(rawDt, this.maxDt));
    this.accumDt = Math.min(this.accumDt + clampedDt, this.fixedDt * 2.5);
    this.stepPending = false;
    if (this.accumDt >= this.fixedDt || this.fullReset || this.deltaX !== 0 || this.deltaZ !== 0) {
      this.stepPending = true;
      if (this.accumDt >= this.fixedDt) this.accumDt -= this.fixedDt;
    }

    const originDX = Number.isFinite(this.prevOriginX) ? this.prevOriginX - ox : 0;
    const originDZ = Number.isFinite(this.prevOriginZ) ? this.prevOriginZ - oz : 0;
    this.prevOriginX = ox;
    this.prevOriginZ = oz;

    const winOriginX = this.originCellX * FOG_CELL_SIZE - ox;
    const winOriginZ = this.originCellZ * FOG_CELL_SIZE - oz;
    const modX = posMod(this.originCellX, FOG_GRID_SIZE);
    const modZ = posMod(this.originCellZ, FOG_GRID_SIZE);

    // Pack interactors zero-alloc into 32 B Interactor structs (posAndRadius, velAndParams).
    let nI = 0;
    if (input.packedInteractors && (input.nInteractors ?? 0) > 0) {
      nI = Math.min(FOG_MAX_INTERACTORS, input.nInteractors!);
      const src = input.packedInteractors;
      const dst = this.interactorData;
      for (let i = 0; i < nI; i++) {
        const sOff = i * 8;
        const dOff = i * 8;
        dst[dOff] = src[sOff];         // x
        dst[dOff + 1] = 0;             // y
        dst[dOff + 2] = src[sOff + 1]; // z
        dst[dOff + 3] = src[sOff + 4]; // radius
        dst[dOff + 4] = src[sOff + 2]; // vx
        dst[dOff + 5] = src[sOff + 3]; // vz
        dst[dOff + 6] = src[sOff + 5]; // pushStrength
        dst[dOff + 7] = src[sOff + 6]; // kind
      }
      this.device.queue.writeBuffer(this.interactorBuf, 0, dst, 0, nI * 8);
    } else if (input.interactors && input.interactors.length > 0) {
      nI = Math.min(FOG_MAX_INTERACTORS, input.interactors.length);
      const dst = this.interactorData;
      for (let i = 0; i < nI; i++) {
        const it = input.interactors[i];
        const dOff = i * 8;
        dst[dOff] = it.x;
        dst[dOff + 1] = it.y;
        dst[dOff + 2] = it.z;
        dst[dOff + 3] = it.radius;
        dst[dOff + 4] = it.vx;
        dst[dOff + 5] = it.vz;
        dst[dOff + 6] = it.pushStrength;
        dst[dOff + 7] = it.kind;
      }
      this.device.queue.writeBuffer(this.interactorBuf, 0, dst, 0, nI * 8);
    }

    const restD = this.restDensity * Math.min(1.2, Math.max(0.0, strength));
    const sd = this.simData;
    const si = this.simInt;
    sd[0] = winOriginX; sd[1] = winOriginZ; sd[2] = modX; sd[3] = modZ;
    sd[4] = this.fixedDt; sd[5] = input.time; sd[6] = this.recoverRate; sd[7] = this.drag;
    si[8] = this.deltaX; si[9] = this.deltaZ; si[10] = this.fullReset ? 1 : 0; si[11] = nI;
    sd[12] = FOG_WORLD_SIZE; sd[13] = FOG_CELL_SIZE; sd[14] = this.maxSpeed; sd[15] = restD;
    sd[16] = input.windX ?? 0; sd[17] = input.windZ ?? 0; sd[18] = this.slopeDrift; sd[19] = this.cliffSlope;
    sd[20] = this.ridgeBoost; sd[21] = this.curlStrength; sd[22] = this.seedInt & 0xffff; sd[23] = 0;
    sd[24] = originDX; sd[25] = originDZ; sd[26] = input.focusPos[0]; sd[27] = input.focusPos[2];
    this.device.queue.writeBuffer(this.simBuf, 0, sd);

    // Pack FogUniforms (92 floats = 368 B).
    const fd = this.fogData;
    const ivp = input.invViewProj;
    for (let i = 0; i < 16; i++) fd[i] = ivp[i];
    fd[16] = input.cameraPos[0]; fd[17] = input.cameraPos[1]; fd[18] = input.cameraPos[2]; fd[19] = input.time;
    fd[20] = winOriginX; fd[21] = winOriginZ; fd[22] = modX; fd[23] = modZ;
    fd[24] = input.sunDir[0]; fd[25] = input.sunDir[1]; fd[26] = input.sunDir[2]; fd[27] = input.invExposure ?? 1.0;
    const sunCol = input.sunColor;
    fd[28] = sunCol ? sunCol[0] : 1.0; fd[29] = sunCol ? sunCol[1] : 0.96; fd[30] = sunCol ? sunCol[2] : 0.86; fd[31] = input.near;
    const sh = input.shadowColor ?? this.shadowColor;
    const lt = input.litColor ?? this.litColor;
    fd[32] = sh[0]; fd[33] = sh[1]; fd[34] = sh[2]; fd[35] = input.alphaScale ?? this.alphaScale;
    fd[36] = lt[0]; fd[37] = lt[1]; fd[38] = lt[2]; fd[39] = input.rimStrength ?? this.rimStrength;
    const bThick = input.baseThickness ?? this.baseThickness;
    fd[40] = bThick; fd[41] = Math.max(this.maxFogHeight, bThick * 1.45); fd[42] = restD; fd[43] = input.flowSpeed ?? this.flowSpeed;
    fd[44] = this.flowStrength; fd[45] = this.normalSoftness; fd[46] = this.depthFadeScale; fd[47] = this.ignStrength;
    fd[48] = FOG_WORLD_SIZE; fd[49] = this.maxDist; fd[50] = ox; fd[51] = oz;
    let nL = 0;
    if (input.packedLights && (input.nLights ?? 0) > 0) nL = Math.min(FOG_MAX_LIGHTS, input.nLights!);
    else if (input.lights && input.lights.length > 0) nL = Math.min(FOG_MAX_LIGHTS, input.lights.length);
    fd[52] = input.far; fd[53] = nL; fd[54] = 1.0; fd[55] = input.windX ?? 0;
    fd[56] = input.windZ ?? 0; fd[57] = this.bilateralSharpness; fd[58] = this.wispStrength; fd[59] = this.stepCount;

    for (let k = 0; k < FOG_MAX_LIGHTS; k++) {
      const pOff = 60 + k * 4;
      const cOff = 76 + k * 4;
      if (input.packedLights && k < nL) {
        const s = k * 8;
        fd[pOff] = input.packedLights[s]; fd[pOff + 1] = input.packedLights[s + 1]; fd[pOff + 2] = input.packedLights[s + 2]; fd[pOff + 3] = input.packedLights[s + 3];
        fd[cOff] = input.packedLights[s + 4]; fd[cOff + 1] = input.packedLights[s + 5]; fd[cOff + 2] = input.packedLights[s + 6]; fd[cOff + 3] = input.packedLights[s + 7];
      } else if (input.lights && k < nL) {
        const l = input.lights[k];
        fd[pOff] = l.x; fd[pOff + 1] = l.y; fd[pOff + 2] = l.z; fd[pOff + 3] = l.radius;
        fd[cOff] = l.r; fd[cOff + 1] = l.g; fd[cOff + 2] = l.b; fd[cOff + 3] = l.intensity;
      } else {
        fd[pOff] = 0; fd[pOff + 1] = 0; fd[pOff + 2] = 0; fd[pOff + 3] = 0;
        fd[cOff] = 0; fd[cOff + 1] = 0; fd[cOff + 2] = 0; fd[cOff + 3] = 0;
      }
    }
    this.device.queue.writeBuffer(this.fogBuf, 0, fd);

    const cd = this.compData;
    cd[0] = input.near; cd[1] = input.far; cd[2] = this.bilateralSharpness; cd[3] = 0.15;
    this.device.queue.writeBuffer(this.compBuf, 0, cd);

    if (viewProjOverride) {
      this.device.queue.writeBuffer(this.viewProjBuf, 0, viewProjOverride.buffer, viewProjOverride.byteOffset, 64);
    } else if (invertMat4Into(ivp, this.viewProjData)) {
      this.device.queue.writeBuffer(this.viewProjBuf, 0, this.viewProjData);
    }
  }

  /**
   * Encode Pass 1 (single-pass toroidal sim) and Pass 4 compute (256 wisps).
   * Pass `extraGroup0Bind` only when `config.extraGroup0Layout` was provided.
   */
  encodeCompute(encoder: GPUCommandEncoder, extraGroup0Bind?: GPUBindGroup): void {
    if (!this.active || !this.stepPending || !this.simPipe || !this.wispSimPipe) return;
    const cp = encoder.beginComputePass({ label: 'fog.compute' });
    if (extraGroup0Bind) cp.setBindGroup(0, extraGroup0Bind);

    cp.setPipeline(this.simPipe);
    cp.setBindGroup(this.fogGroup, this.simBinds[this.stateIdx]);
    cp.dispatchWorkgroups(FOG_GRID_SIZE / 8, FOG_GRID_SIZE / 8, 1);
    this.stateIdx ^= 1;

    cp.setPipeline(this.wispSimPipe);
    cp.setBindGroup(this.fogGroup, this.wispSimBinds[this.stateIdx]);
    cp.dispatchWorkgroups(FOG_WISP_COUNT / 64, 1, 1);
    cp.end();
    this.stepPending = false;
  }

  /** Encode Pass 2 (half-res MRT fog + linear depth). Safe to combine with an existing fxPass. */
  encodeHalfRes(
    encoder: GPUCommandEncoder,
    width: number,
    height: number,
    depthView: GPUTextureView,
    extraGroup0Bind?: GPUBindGroup,
  ): void {
    if (!this.active || !this.fogHalfPipe) return;
    this.resize(width, height);
    this.ensureDepthBinds(depthView);
    const fogBind = this.fogBinds[this.stateIdx];
    if (!fogBind) return;

    const pass = encoder.beginRenderPass(this.halfPassDesc);
    if (extraGroup0Bind) pass.setBindGroup(0, extraGroup0Bind);
    pass.setPipeline(this.fogHalfPipe);
    pass.setBindGroup(this.fogGroup, fogBind);
    pass.draw(3);
    pass.end();
  }

  /** Encode Pass 3 (bilateral composite) + Pass 4 render (256 wisp quads) into an active depthReadOnly pass. */
  drawCompositeAndWisps(pass: GPURenderPassEncoder, extraGroup0Bind?: GPUBindGroup): void {
    if (!this.active || !this.compPipe || !this.wispRenderPipe || !this.compBind || !this.wispRenderBind) return;
    pass.setPipeline(this.compPipe);
    pass.setBindGroup(0, this.compBind);
    pass.draw(3);

    pass.setPipeline(this.wispRenderPipe);
    if (this.wispExtraWgsl && extraGroup0Bind) {
      pass.setBindGroup(0, extraGroup0Bind);
      pass.setBindGroup(1, this.wispRenderBind);
    } else {
      pass.setBindGroup(0, this.wispRenderBind);
    }
    pass.draw(6, FOG_WISP_COUNT);
  }

  /** Standalone single-call render helper (runs Pass 2 MRT, then Pass 3 + Pass 4 in a read-only depth pass). */
  encodeRender(
    encoder: GPUCommandEncoder,
    colorView: GPUTextureView,
    depthView: GPUTextureView,
    width: number,
    height: number,
    extraGroup0Bind?: GPUBindGroup,
  ): void {
    if (!this.active) return;
    this.encodeHalfRes(encoder, width, height, depthView, extraGroup0Bind);
    this.compColorAttach[0].view = colorView;
    this.compDepthAttach.view = depthView;
    const pass = encoder.beginRenderPass(this.compPassDesc);
    this.drawCompositeAndWisps(pass);
    pass.end();
  }

  /** Complete cleanup safe for Next.js Fast Refresh / React Strict Mode double-mounts. */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.stateTex[0].destroy();
    this.stateTex[1].destroy();
    this.noiseTex.destroy();
    this.fogHalfTex?.destroy();
    this.depthHalfTex?.destroy();
    this.simBuf.destroy();
    this.fogBuf.destroy();
    this.compBuf.destroy();
    this.viewProjBuf.destroy();
    this.interactorBuf.destroy();
    this.wispBuf.destroy();
  }
}
