/**
 * Host controller for particles.wgsl.ts: GPU compute particle pool with
 * dead/alive stacks, indirect radix sort on alpha plumes, soft depth fading,
 * half-res offscreen smoke target, and depth-aware bilateral upsampling.
 */

import { CAMERA } from '../constants';
import { ParticleAtlas } from './particleAtlas';
import {
  EMIT_CMD_BYTES,
  FX_COMPOSITE_WGSL,
  MAX_EMIT_CMDS,
  MAX_PARTICLES_DEFAULT,
  PARTICLE_BYTES,
} from './particles.wgsl';
import { stamped } from './profile';
import { GpuRadixSort } from './radixSort';

const PARTICLE_U_BYTES = 64;
const STATE_BYTES = 64; // counters (16 B) + addArgs (16 B) + alphaArgs (16 B) + sortArgs (16 B)
const WIND_XZ: readonly [number, number] = [0.87 * 1.4, 0.49 * 1.4];

export class ParticlesGpu {
  readonly atlas: ParticleAtlas;
  readonly maxParticles: number;
  readonly maxAdd: number;
  readonly maxAlpha: number;
  private readonly offAlphaBytes: number;

  private readonly sort: GpuRadixSort;
  private uBuf: GPUBuffer;
  private poolBuf: GPUBuffer;
  private listsBuf: GPUBuffer; // dead | aliveAdd | aliveAlpha
  private stateBuf: GPUBuffer; // counters | addArgs | alphaArgs | sortArgs
  private emitBuf: GPUBuffer;
  private alphaKeysBuf: GPUBuffer;
  private uData = new Float32Array(PARTICLE_U_BYTES / 4);
  private uUint = new Uint32Array(this.uData.buffer);

  private computeLayout: GPUBindGroupLayout;
  private renderLayout: GPUBindGroupLayout;
  private compLayout: GPUBindGroupLayout;
  readonly fxGroup2Layout: GPUBindGroupLayout;
  private computeBind: GPUBindGroup;
  private renderBind: GPUBindGroup | null = null;
  private renderDepthRef: GPUTextureView | null = null;
  private fxGroup2Bind: GPUBindGroup | null = null;
  private fxGroup2DepthRef: GPUTextureView | null = null;
  private compBind: GPUBindGroup | null = null;

  private resetPipe: GPUComputePipeline | null = null;
  private emitPipe: GPUComputePipeline | null = null;
  private simPipe: GPUComputePipeline | null = null;
  private finalizePipe: GPUComputePipeline | null = null;

  private alphaFullPipe: GPURenderPipeline | null = null;
  private alphaHalfPipe: GPURenderPipeline | null = null;
  private addPipe: GPURenderPipeline | null = null;
  private compPipe: GPURenderPipeline | null = null;

  private halfTex: GPUTexture | null = null;
  private halfView: GPUTextureView | null = null;
  private halfSize: [number, number] = [0, 0];
  private format: GPUTextureFormat = 'rgba16float';
  // Half-res smoke buffer MUST carry a real alpha channel (rg11b10ufloat always reads a=1.0).
  private readonly halfFormat: GPUTextureFormat = 'rgba16float';

  private needsReset = true;
  private prevOx = NaN;
  private prevOz = NaN;
  private prevTime = NaN;
  private nEmits = 0;

  constructor(private readonly device: GPUDevice, maxParticles = MAX_PARTICLES_DEFAULT) {
    // Round to 64 u32 (256 B) so sub-buffer offset for aliveAlpha satisfies WebGPU minStorageBufferOffsetAlignment.
    this.maxParticles = Math.max(1024, Math.ceil(maxParticles / 64) * 64);
    this.maxAlpha = Math.max(512, Math.floor((this.maxParticles >> 2) / 64) * 64);
    this.maxAdd = this.maxParticles - this.maxAlpha;
    this.offAlphaBytes = (this.maxParticles + this.maxAdd) * 4;

    this.atlas = new ParticleAtlas(device);
    this.sort = new GpuRadixSort(device, this.maxAlpha);

    const S = GPUBufferUsage.STORAGE;
    const SC = S | GPUBufferUsage.COPY_DST;
    const SI = S | GPUBufferUsage.INDIRECT | GPUBufferUsage.COPY_DST;
    const UC = GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST;

    this.uBuf = device.createBuffer({ size: PARTICLE_U_BYTES, usage: UC });
    this.poolBuf = device.createBuffer({ size: this.maxParticles * PARTICLE_BYTES, usage: S });
    this.listsBuf = device.createBuffer({ size: (this.maxParticles + this.maxAdd + this.maxAlpha) * 4, usage: S });
    this.stateBuf = device.createBuffer({ size: STATE_BYTES, usage: SI });
    this.emitBuf = device.createBuffer({ size: MAX_EMIT_CMDS * EMIT_CMD_BYTES, usage: SC });
    this.alphaKeysBuf = device.createBuffer({ size: this.maxAlpha * 4, usage: S });

    const C = GPUShaderStage.COMPUTE;
    const VF = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
    const F = GPUShaderStage.FRAGMENT;

    // 5 storage buffers total (+ 3 max in group 0 = 8 <= WebGPU guaranteed limit of 8)
    this.computeLayout = device.createBindGroupLayout({
      entries: [
        { binding: 80, visibility: C, buffer: { type: 'uniform' } },
        { binding: 81, visibility: C, buffer: { type: 'storage' } },
        { binding: 82, visibility: C, buffer: { type: 'storage' } },
        { binding: 83, visibility: C, buffer: { type: 'storage' } },
        { binding: 84, visibility: C, buffer: { type: 'read-only-storage' } },
        { binding: 85, visibility: C, buffer: { type: 'storage' } },
      ],
    });
    this.renderLayout = device.createBindGroupLayout({
      entries: [
        { binding: 80, visibility: VF, buffer: { type: 'uniform' } },
        { binding: 89, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
        { binding: 90, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
        { binding: 92, visibility: F, texture: { sampleType: 'float', viewDimension: '2d-array' } },
        { binding: 93, visibility: F, sampler: { type: 'filtering' } },
        { binding: 94, visibility: F, texture: { sampleType: 'depth' } },
      ],
    });
    this.compLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: F, texture: { sampleType: 'unfilterable-float' } },
        { binding: 1, visibility: F, texture: { sampleType: 'depth' } },
      ],
    });
    this.fxGroup2Layout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: F, texture: { sampleType: 'float', viewDimension: '2d-array' } },
        { binding: 1, visibility: F, sampler: { type: 'filtering' } },
        { binding: 2, visibility: F, texture: { sampleType: 'depth' } },
      ],
    });

    this.computeBind = device.createBindGroup({
      layout: this.computeLayout,
      entries: [
        { binding: 80, resource: { buffer: this.uBuf } },
        { binding: 81, resource: { buffer: this.poolBuf } },
        { binding: 82, resource: { buffer: this.listsBuf } },
        { binding: 83, resource: { buffer: this.stateBuf } },
        { binding: 84, resource: { buffer: this.emitBuf } },
        { binding: 85, resource: { buffer: this.alphaKeysBuf } },
      ],
    });
  }

  async init(
    module: GPUShaderModule,
    computeGroup0: GPUBindGroupLayout,
    renderGroup0: GPUBindGroupLayout,
    target: GPUColorTargetState[],
    depth: GPUDepthStencilState,
  ): Promise<void> {
    const d = this.device;
    this.format = target[0].format;
    const compMod = d.createShaderModule({ code: FX_COMPOSITE_WGSL });

    const cpl = d.createPipelineLayout({ bindGroupLayouts: [computeGroup0, this.computeLayout] });
    const rpl = d.createPipelineLayout({ bindGroupLayouts: [renderGroup0, this.renderLayout] });
    const alphaBlend: GPUBlendState = {
      color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
      alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
    };
    const addBlend: GPUBlendState = {
      color: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
      alpha: { srcFactor: 'zero', dstFactor: 'one', operation: 'add' },
    };
    const depthReadOnly: GPUDepthStencilState = { format: depth.format, depthWriteEnabled: false, depthCompare: 'greater' };

    const [
      resetPipe, emitPipe, simPipe, finalizePipe,
      alphaFullPipe, alphaHalfPipe, addPipe, compPipe,
    ] = await Promise.all([
      d.createComputePipelineAsync({ layout: cpl, compute: { module, entryPoint: 'csParticleReset' } }),
      d.createComputePipelineAsync({ layout: cpl, compute: { module, entryPoint: 'csParticleEmit' } }),
      d.createComputePipelineAsync({ layout: cpl, compute: { module, entryPoint: 'csParticleSim' } }),
      d.createComputePipelineAsync({ layout: cpl, compute: { module, entryPoint: 'csParticleFinalize' } }),
      d.createRenderPipelineAsync({
        layout: rpl,
        vertex: { module, entryPoint: 'vsParticleAlpha', constants: { IS_HALF_PASS: 0 } },
        fragment: { module, entryPoint: 'fsParticleAlpha', targets: [{ format: this.format, blend: alphaBlend }], constants: { IS_HALF_PASS: 0 } },
        primitive: { topology: 'triangle-list', cullMode: 'none' },
        depthStencil: depthReadOnly,
      }),
      d.createRenderPipelineAsync({
        layout: rpl,
        vertex: { module, entryPoint: 'vsParticleAlpha', constants: { IS_HALF_PASS: 1 } },
        fragment: { module, entryPoint: 'fsParticleAlpha', targets: [{ format: this.halfFormat, blend: alphaBlend }], constants: { IS_HALF_PASS: 1 } },
        primitive: { topology: 'triangle-list', cullMode: 'none' },
      }),
      d.createRenderPipelineAsync({
        layout: rpl,
        vertex: { module, entryPoint: 'vsParticleAdd', constants: { IS_HALF_PASS: 0 } },
        fragment: { module, entryPoint: 'fsParticleAdd', targets: [{ format: this.format, blend: addBlend }], constants: { IS_HALF_PASS: 0 } },
        primitive: { topology: 'triangle-list', cullMode: 'none' },
        depthStencil: depthReadOnly,
      }),
      d.createRenderPipelineAsync({
        layout: d.createPipelineLayout({ bindGroupLayouts: [this.compLayout] }),
        vertex: { module: compMod, entryPoint: 'vsFxComp' },
        fragment: { module: compMod, entryPoint: 'fsFxComp', targets: [{ format: this.format, blend: alphaBlend }] },
        primitive: { topology: 'triangle-list' },
        depthStencil: { format: depth.format, depthWriteEnabled: false, depthCompare: 'always' },
      }),
      this.atlas.init(),
      this.sort.init(),
    ]);

    this.resetPipe = resetPipe;
    this.emitPipe = emitPipe;
    this.simPipe = simPipe;
    this.finalizePipe = finalizePipe;
    this.alphaFullPipe = alphaFullPipe;
    this.alphaHalfPipe = alphaHalfPipe;
    this.addPipe = addPipe;
    this.compPipe = compPipe;
  }

  /** Reset the GPU pool (e.g. when changing world or seed). */
  reset(): void {
    this.needsReset = true;
    this.prevOx = NaN;
    this.prevOz = NaN;
    this.prevTime = NaN;
  }

  /** Update uniform parameters, floating-origin shift, dynamic wind, and upload emit queue for this frame. */
  setFrame(time: number, ox: number, oz: number, emits: Float32Array | null | undefined, nEmits: number, seed: number, windX?: number, windZ?: number): void {
    const dtRaw = Number.isFinite(this.prevTime) ? time - this.prevTime : 1 / 60;
    const dt = Math.max(0, Math.min(0.05, dtRaw));
    const shiftX = Number.isFinite(this.prevOx) ? this.prevOx - ox : 0;
    const shiftZ = Number.isFinite(this.prevOz) ? this.prevOz - oz : 0;
    this.prevTime = time;
    this.prevOx = ox;
    this.prevOz = oz;

    this.nEmits = emits && nEmits > 0 ? Math.min(nEmits, MAX_EMIT_CMDS) : 0;
    const f = this.uData;
    const u = this.uUint;
    f[0] = dt; f[1] = time; f[2] = shiftX; f[3] = shiftZ;
    f[4] = windX ?? WIND_XZ[0]; f[5] = windZ ?? WIND_XZ[1]; f[6] = this.nEmits; f[7] = this.maxParticles;
    u[8] = this.maxAdd; u[9] = this.maxAlpha; u[10] = (seed ^ Math.imul(Math.floor(time * 60), 2654435761)) >>> 0; u[11] = 0;
    f[12] = CAMERA.near; f[13] = 280.0; f[14] = 0.5; f[15] = 1.0;
    this.device.queue.writeBuffer(this.uBuf, 0, f);

    if (emits && this.nEmits > 0) {
      this.device.queue.writeBuffer(this.emitBuf, 0, emits.buffer, emits.byteOffset, this.nEmits * EMIT_CMD_BYTES);
    }
  }

  /** Run reset (if needed), emit, simulation, indirect arg finalize, and alpha depth radix sort. */
  encodeCompute(enc: GPUCommandEncoder, computeGroup0: GPUBindGroup): void {
    if (!this.resetPipe || !this.emitPipe || !this.simPipe || !this.finalizePipe) return;
    if (!this.needsReset) {
      // Zero per-frame alive counters (bytes 4..12), keeping deadCount at offset 0 intact.
      enc.clearBuffer(this.stateBuf, 4, 8);
    }
    const cp = enc.beginComputePass(stamped('particles.sim'));
    cp.setBindGroup(0, computeGroup0);
    cp.setBindGroup(1, this.computeBind);
    if (this.needsReset) {
      cp.setPipeline(this.resetPipe);
      cp.dispatchWorkgroups(Math.ceil(this.maxParticles / 64));
      this.needsReset = false;
    }
    if (this.nEmits > 0) {
      cp.setPipeline(this.emitPipe);
      cp.dispatchWorkgroups(this.nEmits);
    }
    cp.setPipeline(this.simPipe);
    cp.dispatchWorkgroups(Math.ceil(this.maxParticles / 64));
    cp.setPipeline(this.finalizePipe);
    cp.dispatchWorkgroups(1);
    cp.end();

    const sp = enc.beginComputePass(stamped('particles.sort'));
    this.sort.encodeInPass(sp, this.stateBuf, this.alphaKeysBuf, this.listsBuf, this.stateBuf, 48, this.offAlphaBytes, this.maxAlpha * 4);
    sp.end();
  }

  /** Shared @group(2) bind group (6-way smoke atlas + full-res depthTex) for forge smoke, mist, and motes. */
  getFxGroup2Bind(depthView: GPUTextureView): GPUBindGroup {
    if (this.fxGroup2DepthRef !== depthView || !this.fxGroup2Bind) {
      this.fxGroup2DepthRef = depthView;
      this.fxGroup2Bind = this.device.createBindGroup({
        layout: this.fxGroup2Layout,
        entries: [
          { binding: 0, resource: this.atlas.view },
          { binding: 1, resource: this.atlas.sampler },
          { binding: 2, resource: depthView },
        ],
      });
    }
    return this.fxGroup2Bind;
  }

  /** Ensure half-res offscreen smoke target and cached depth-bound groups match current size/depthView. */
  private ensureRenderBinds(w: number, h: number, depthView: GPUTextureView): void {
    const hw = Math.max(1, w >> 1);
    const hh = Math.max(1, h >> 1);
    let rebuiltHalf = false;
    if (this.halfSize[0] !== hw || this.halfSize[1] !== hh || !this.halfTex) {
      this.halfTex?.destroy();
      this.halfSize = [hw, hh];
      this.halfTex = this.device.createTexture({
        size: [hw, hh],
        format: this.halfFormat,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      });
      this.halfView = this.halfTex.createView();
      rebuiltHalf = true;
    }
    if (this.renderDepthRef !== depthView || !this.renderBind) {
      this.renderDepthRef = depthView;
      this.renderBind = this.device.createBindGroup({
        layout: this.renderLayout,
        entries: [
          { binding: 80, resource: { buffer: this.uBuf } },
          { binding: 89, resource: { buffer: this.poolBuf } },
          { binding: 90, resource: { buffer: this.listsBuf } },
          { binding: 92, resource: this.atlas.view },
          { binding: 93, resource: this.atlas.sampler },
          { binding: 94, resource: depthView },
        ],
      });
      rebuiltHalf = true;
    }
    if (rebuiltHalf && this.halfView) {
      this.compBind = this.device.createBindGroup({
        layout: this.compLayout,
        entries: [
          { binding: 0, resource: this.halfView },
          { binding: 1, resource: depthView },
        ],
      });
    }
  }

  /** Render large soft alpha plumes at half resolution into the offscreen target (soft depth-faded). */
  encodeHalfRes(enc: GPUCommandEncoder, renderGroup0: GPUBindGroup, w: number, h: number, depthView: GPUTextureView): void {
    this.ensureRenderBinds(w, h, depthView);
    if (!this.alphaHalfPipe || !this.halfView || !this.renderBind) return;
    const hp = enc.beginRenderPass({
      colorAttachments: [{ view: this.halfView, loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 0 } }],
      ...stamped('render.fxHalf'),
    });
    hp.setBindGroup(0, renderGroup0);
    hp.setBindGroup(1, this.renderBind);
    hp.setPipeline(this.alphaHalfPipe);
    hp.drawIndirect(this.stateBuf, 32);
    hp.end();
  }

  /** Composite half-res smoke onto the main target with depth-aware bilateral upsampling. */
  drawComposite(pass: GPURenderPassEncoder): void {
    if (!this.compPipe || !this.compBind) return;
    pass.setPipeline(this.compPipe);
    pass.setBindGroup(0, this.compBind);
    pass.draw(3);
  }

  /** Draw full-res crisp alpha particles (back-to-front sorted) then additive sparks/flames/glints. */
  drawFullRes(pass: GPURenderPassEncoder, renderGroup0: GPUBindGroup): void {
    if (!this.alphaFullPipe || !this.addPipe || !this.renderBind) return;
    pass.setBindGroup(0, renderGroup0);
    pass.setBindGroup(1, this.renderBind);
    pass.setPipeline(this.alphaFullPipe);
    pass.drawIndirect(this.stateBuf, 32);
    pass.setPipeline(this.addPipe);
    pass.drawIndirect(this.stateBuf, 16);
  }

  destroy(): void {
    this.atlas.destroy();
    this.sort.destroy();
    this.uBuf.destroy();
    this.poolBuf.destroy();
    this.listsBuf.destroy();
    this.stateBuf.destroy();
    this.emitBuf.destroy();
    this.alphaKeysBuf.destroy();
    this.halfTex?.destroy();
  }
}
