/**
 * Temporal anti-aliasing and upscaling (host side of taa.wgsl.ts).
 * ---------------------------------------------------------------------------
 *   taa.resize(internalW, internalH, outW, outH)   // targets for this size
 *   const j = taa.jitter()                          // NDC offset for this frame's projection
 *   …render the scene into taa.sceneView / taa.depthView with that jitter…
 *   taa.setCamera(yaw, pitch, x, y, z, tanHalf)     // world camera (fp64)
 *   taa.encode(encoder, outputView)                 // resolve, bloom, then present
 *
 * History resets on a resize, a new seed, or a camera jump of more than
 * 40 m between frames (teleport, respawn).
 */

import { CAMERA } from '../constants';
import { SKY_BYTES } from './sky.wgsl';
import { TAA_BYTES, taaWGSL } from './taa.wgsl';
import { stamped } from './profile';

/**
 * Linear HDR scene colour format: 32-bit rg11b10ufloat when renderable (same bandwidth as
 * rgb10a2unorm, real floating-point headroom for linear sparks/fire/bloom), else rgba16float.
 */
export function sceneFormat(device: GPUDevice): GPUTextureFormat {
  return device.features.has('rg11b10ufloat-renderable') ? 'rg11b10ufloat' : 'rgba16float';
}
const HISTORY_FORMAT: GPUTextureFormat = 'rgba16float';
/** The bloom's mips (the first at half the internal size) and their format. */
const BLOOM_MIPS = 5;
const BLOOM_FORMAT: GPUTextureFormat = 'rgba16float';

/** Halton low-discrepancy value of `i` in base `b`, in [0, 1). */
function halton(i: number, b: number): number {
  let f = 1, r = 0;
  for (let k = i; k > 0; k = Math.floor(k / b)) {
    f /= b;
    r += f * (k % b);
  }
  return r;
}

export class TemporalResolve {
  private device: GPUDevice;
  private outFormat: GPUTextureFormat;
  private layout!: GPUBindGroupLayout;
  private resolvePipe!: GPURenderPipeline;
  private presentPipe!: GPURenderPipeline;
  // bloom: a mip chain at half the internal size and down, its passes' pipelines and bind groups
  private bloomLayout!: GPUBindGroupLayout;
  private bloomPre!: GPURenderPipeline;
  private bloomDown!: GPURenderPipeline;
  private bloomUp!: GPURenderPipeline;
  private bloom: GPUTexture | null = null;
  private bloomViews: GPUTextureView[] = [];
  private bloomFrom: GPUBindGroup[] = [];
  private bloomFromHist: GPUBindGroup[] = [];
  private sampler!: GPUSampler;
  private ubuf!: GPUBuffer;
  private data = new ArrayBuffer(TAA_BYTES);
  private f = new Float32Array(this.data);
  private scene: GPUTexture | null = null;
  private depth: GPUTexture | null = null;
  private hist: GPUTexture[] = [];
  private histViews: GPUTextureView[] = [];
  private resolveBind: GPUBindGroup[][] = []; // [hist][skySet]
  private presentBind: GPUBindGroup[][] = [];
  private skyLightBufs: readonly [GPUBuffer, GPUBuffer] | null = null;
  private skyUniformBuf: GPUBuffer | null = null;
  private dummyGradeBuf: GPUBuffer | null = null;
  private skySet = 0;
  private isCycleSky = false;
  private format: GPUTextureFormat = 'rgba16float';
  private frame = 0;
  private cur = 0;
  private valid = false;
  private size = [0, 0, 0, 0];
  private prev: { x: number; y: number; z: number; basis: Float32Array } | null = null;
  private jit: [number, number] = [0, 0];
  sceneView: GPUTextureView | null = null;
  depthView: GPUTextureView | null = null;
  /** Weight of the new sample in the history blend. */
  alpha = 0.1;
  /** 0..1, contrast-adaptive sharpening of the presented image. */
  sharpen = 0.5;
  /** How much of the bloom is added (the renderer sets it by the hour: faint by day, strong by night). */
  bloomStrength = 0.06;
  /** Colour arithmetic in f16 when the device has shader-f16 (set before init). */
  halfPrecision = true;
  /** Scene renders in linear HDR and fsPresent applies ACES tone-map + gamma (set before init). */
  linearHdr = true;

  constructor(device: GPUDevice, outFormat: GPUTextureFormat) {
    this.device = device;
    this.outFormat = outFormat;
  }

  async init(): Promise<void> {
    const d = this.device;
    this.format = sceneFormat(d);
    const F = GPUShaderStage.FRAGMENT;
    this.layout = d.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: F, buffer: { type: 'uniform' } },
        { binding: 1, visibility: F, texture: { sampleType: 'unfilterable-float' } },
        { binding: 2, visibility: F, texture: { sampleType: 'depth' } },
        { binding: 3, visibility: F, texture: { sampleType: 'float' } },
        { binding: 4, visibility: F, sampler: { type: 'filtering' } },
        { binding: 5, visibility: F, texture: { sampleType: 'float' } },
        { binding: 7, visibility: F, buffer: { type: 'uniform' } },
        { binding: 8, visibility: F, buffer: { type: 'uniform' } },
      ],
    });
    this.bloomLayout = d.createBindGroupLayout({
      entries: [{ binding: 4, visibility: F, sampler: { type: 'filtering' } }, { binding: 6, visibility: F, texture: { sampleType: 'float' } }],
    });
    // Half-precision colour arithmetic where the device has it (bench: halfPrecision = false keeps f32).
    const shader = d.createShaderModule({ code: taaWGSL(this.halfPrecision && d.features.has('shader-f16'), this.linearHdr) });
    const pl = d.createPipelineLayout({ bindGroupLayouts: [this.layout] });
    const bl = d.createPipelineLayout({ bindGroupLayouts: [this.bloomLayout] });
    const bloomPipe = (fs: string, add: boolean) => d.createRenderPipelineAsync({
      layout: bl, vertex: { module: shader, entryPoint: 'vsFull' },
      fragment: {
        module: shader, entryPoint: fs,
        targets: [{ format: BLOOM_FORMAT, ...(add ? { blend: { color: { srcFactor: 'one', dstFactor: 'one', operation: 'add' }, alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'add' } } } : {}) }],
      },
      primitive: { topology: 'triangle-list' },
    });
    [this.resolvePipe, this.presentPipe, this.bloomPre, this.bloomDown, this.bloomUp] = await Promise.all([
      d.createRenderPipelineAsync({
        layout: pl, vertex: { module: shader, entryPoint: 'vsFull' },
        fragment: { module: shader, entryPoint: 'fsResolve', targets: [{ format: HISTORY_FORMAT }] },
        primitive: { topology: 'triangle-list' },
      }),
      d.createRenderPipelineAsync({
        layout: pl, vertex: { module: shader, entryPoint: 'vsFull' },
        fragment: { module: shader, entryPoint: 'fsPresent', targets: [{ format: this.outFormat }] },
        primitive: { topology: 'triangle-list' },
      }),
      bloomPipe('fsBloomPrefilter', false), bloomPipe('fsBloomDown', false), bloomPipe('fsBloomUp', true),
    ]);
    this.sampler = d.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });
    this.ubuf = d.createBuffer({ size: TAA_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    // Fallback grade uniform for classic sky (SKY_BYTES = 448 B covers skyLightG and full skyG including wx0..wx4)
    const fallback = new Float32Array(SKY_BYTES / 4);
    fallback[36] = 1.05; // skyLightG[9].x
    fallback[41] = 1.07; // skyG[10].y
    fallback[100] = 0.87; fallback[101] = 0.49; fallback[102] = 0.32; // wx2 default wind
    fallback[108] = 1.0; // wx4.x sunAtten = 1.0
    this.dummyGradeBuf = d.createBuffer({ size: SKY_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    d.queue.writeBuffer(this.dummyGradeBuf, 0, fallback);
  }

  /** Bind the day–night sky's live GPU-adapted exposure & grading buffers (called after sky.init()). */
  setSky(lightBufs: readonly [GPUBuffer, GPUBuffer], skyUniform: GPUBuffer): void {
    this.skyLightBufs = lightBufs;
    this.skyUniformBuf = skyUniform;
    this.isCycleSky = true;
    if (this.sceneView && this.histViews.length === 2) {
      this.rebuildBinds();
    }
  }

  /** Select which double-buffered SkyLight set matches the current main pass (0 or 1). */
  setSkySet(which: number): void {
    this.skySet = which & 1;
  }

  private rebuildBinds(): void {
    const d = this.device;
    const dummy = this.dummyGradeBuf!;
    const lights: readonly [GPUBuffer, GPUBuffer] = this.skyLightBufs ?? [dummy, dummy];
    const skyU = this.skyUniformBuf ?? dummy;
    const bind = (hist: GPUTextureView, skyIdx: number) => d.createBindGroup({
      layout: this.layout,
      entries: [
        { binding: 0, resource: { buffer: this.ubuf } },
        { binding: 1, resource: this.sceneView! },
        { binding: 2, resource: this.depthView! },
        { binding: 3, resource: hist },
        { binding: 4, resource: this.sampler },
        { binding: 5, resource: this.bloomViews[0] },
        { binding: 7, resource: { buffer: lights[skyIdx] } },
        { binding: 8, resource: { buffer: skyU } },
      ],
    });
    const from = (v: GPUTextureView) => d.createBindGroup({ layout: this.bloomLayout, entries: [{ binding: 4, resource: this.sampler }, { binding: 6, resource: v }] });
    this.bloomFrom = this.bloomViews.map((v) => from(v));
    this.bloomFromHist = this.histViews.map((v) => from(v));
    this.resolveBind = this.histViews.map((v) => [bind(v, 0), bind(v, 1)]);
    this.presentBind = this.histViews.map((v) => [bind(v, 0), bind(v, 1)]);
  }

  /** Allocate the targets for this internal and output size (no-op when unchanged). */
  resize(w: number, h: number, ow: number, oh: number): void {
    if (this.size[0] === w && this.size[1] === h && this.size[2] === ow && this.size[3] === oh) return;
    this.size = [w, h, ow, oh];
    const d = this.device;
    for (const t of [this.scene, this.depth, ...this.hist, this.bloom]) t?.destroy();
    const RT = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING;
    const bw = Math.max(1, w >> 1), bh = Math.max(1, h >> 1);
    this.bloom = d.createTexture({ size: [bw, bh], format: BLOOM_FORMAT, usage: RT, mipLevelCount: BLOOM_MIPS });
    this.bloomViews = Array.from({ length: BLOOM_MIPS }, (_, k) => this.bloom!.createView({ baseMipLevel: k, mipLevelCount: 1 }));
    this.scene = d.createTexture({ size: [w, h], format: this.format, usage: RT });
    this.depth = d.createTexture({ size: [w, h], format: 'depth32float', usage: RT });
    this.hist = [0, 1].map(() => d.createTexture({ size: [w, h], format: HISTORY_FORMAT, usage: RT }));
    this.sceneView = this.scene.createView();
    this.depthView = this.depth.createView();
    this.histViews = this.hist.map((t) => t.createView());
    this.rebuildBinds();
    this.valid = false;
  }

  /** This frame's projection jitter in NDC (Halton 2, 3 over 16 frames). */
  jitter(): [number, number] {
    const i = (this.frame % 16) + 1;
    const [w, h] = this.size;
    this.jit = [((halton(i, 2) - 0.5) * 2) / Math.max(w, 1), ((halton(i, 3) - 0.5) * 2) / Math.max(h, 1)];
    return this.jit;
  }

  /** Forget the history (the next frame shows only its own sample). */
  reset(): void {
    this.valid = false;
  }

  /** The camera of the frame just rendered (world metres, fp64). */
  setCamera(yaw: number, pitch: number, x: number, y: number, z: number, tanHalf: number): void {
    const f = this.f;
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    const fx = sy * cp, fy = sp, fz = cy * cp, rx = cy, rz = -sy;
    const basis = new Float32Array([rx, 0, rz, 0, fy * rz, fz * rx - fx * rz, -fy * rx, 0, fx, fy, fz, 0]);
    f.set(basis, 0);
    const p = this.prev;
    const jump = p ? Math.hypot(x - p.x, y - p.y, z - p.z) > 40 : true;
    f.set(p && !jump ? p.basis : basis, 12);
    f[24] = p && !jump ? x - p.x : 0;
    f[25] = p && !jump ? y - p.y : 0;
    f[26] = p && !jump ? z - p.z : 0;
    f[27] = this.alpha;
    const [w, h, ow, oh] = this.size;
    f[28] = tanHalf; f[29] = w / h; f[30] = CAMERA.near; f[31] = this.valid && !jump ? 1 : 0;
    f[32] = this.jit[0]; f[33] = this.jit[1]; f[34] = this.sharpen; f[35] = this.bloomStrength;
    f[36] = w; f[37] = h; f[38] = 1 / w; f[39] = 1 / h;
    f[40] = ow; f[41] = oh; f[42] = 1 / ow; f[43] = 1 / oh;
    f[44] = this.linearHdr ? 1 : 0; f[45] = this.isCycleSky ? 1 : 0; f[46] = 1.05; f[47] = 1.07;
    this.device.queue.writeBuffer(this.ubuf, 0, this.data);
    this.prev = { x, y, z, basis };
  }

  /** Resolve the scene into the history, then present it (scaled, sharpened) into `out`. */
  encode(enc: GPUCommandEncoder, out: GPUTextureView): void {
    const src = this.cur, dst = 1 - this.cur;
    const sky = this.skySet & 1;
    const rp = enc.beginRenderPass({ colorAttachments: [{ view: this.histViews[dst], loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 1 } }], ...stamped('taa.resolve') });
    rp.setPipeline(this.resolvePipe);
    rp.setBindGroup(0, this.resolveBind[src][sky]);
    rp.draw(3);
    rp.end();
    // the bloom: the resolved image's bright part at half size, down the chain, and back up it
    const pass = (view: GPUTextureView, pipe: GPURenderPipeline, from: GPUBindGroup, load: boolean) => {
      const bp = enc.beginRenderPass({ colorAttachments: [{ view, loadOp: load ? 'load' : 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 1 } }] });
      bp.setPipeline(pipe);
      bp.setBindGroup(0, from);
      bp.draw(3);
      bp.end();
    };
    if (this.bloomStrength > 0) {
      pass(this.bloomViews[0], this.bloomPre, this.bloomFromHist[dst], false);
      for (let k = 1; k < BLOOM_MIPS; k++) pass(this.bloomViews[k], this.bloomDown, this.bloomFrom[k - 1], false);
      for (let k = BLOOM_MIPS - 1; k > 0; k--) pass(this.bloomViews[k - 1], this.bloomUp, this.bloomFrom[k], true);
    }
    const pp = enc.beginRenderPass({ colorAttachments: [{ view: out, loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 1 } }], ...stamped('taa.present') });
    pp.setPipeline(this.presentPipe);
    pp.setBindGroup(0, this.presentBind[dst][sky]);
    pp.draw(3);
    pp.end();
    this.cur = dst;
    this.valid = true;
    this.frame++;
  }

  destroy(): void {
    for (const t of [this.scene, this.depth, ...this.hist, this.bloom]) t?.destroy();
    this.ubuf?.destroy();
    this.dummyGradeBuf?.destroy();
  }
}
