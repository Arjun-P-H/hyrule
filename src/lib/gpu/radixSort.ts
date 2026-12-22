/**
 * Host controller for radixSort.wgsl.ts: sorts (depthKey, particleIndex) pairs
 * back-to-front on the GPU using indirect dispatches sized to the live alpha count.
 * Because RS_PASSES is even (4), sorted output lands back in keysA / valsA.
 */

import { RS_PASSES, RS_RADIX, RS_WG, radixSortWGSL } from './radixSort.wgsl';

export class GpuRadixSort {
  private readonly maxWg: number;
  private histBuf: GPUBuffer;
  private binBuf: GPUBuffer;
  private paramBufs: GPUBuffer[];
  private keysB: GPUBuffer;
  private valsB: GPUBuffer;
  private layout: GPUBindGroupLayout;
  private histPipe: GPUComputePipeline | null = null;
  private prefixPipe: GPUComputePipeline | null = null;
  private scatterPipe: GPUComputePipeline | null = null;
  private passBinds: GPUBindGroup[] = [];
  private boundSrc: { counts: GPUBuffer; keysA: GPUBuffer; valsA: GPUBuffer; valsOffset: number; valsSize: number } | null = null;

  constructor(private readonly device: GPUDevice, private readonly maxCount: number) {
    this.maxWg = Math.max(1, Math.ceil(maxCount / RS_WG));
    const S = GPUBufferUsage.STORAGE;
    const UC = GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST;
    this.histBuf = device.createBuffer({ size: RS_RADIX * this.maxWg * 4, usage: S });
    this.binBuf = device.createBuffer({ size: RS_RADIX * 4, usage: S });
    this.keysB = device.createBuffer({ size: maxCount * 4, usage: S });
    this.valsB = device.createBuffer({ size: maxCount * 4, usage: S });
    this.paramBufs = [];
    for (let p = 0; p < RS_PASSES; p++) {
      const b = device.createBuffer({ size: 16, usage: UC });
      device.queue.writeBuffer(b, 0, new Uint32Array([p * 4, this.maxWg, maxCount, 0]));
      this.paramBufs.push(b);
    }
    const C = GPUShaderStage.COMPUTE;
    this.layout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: C, buffer: { type: 'uniform' } },
        { binding: 1, visibility: C, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: C, buffer: { type: 'read-only-storage' } },
        { binding: 3, visibility: C, buffer: { type: 'storage' } },
        { binding: 4, visibility: C, buffer: { type: 'read-only-storage' } },
        { binding: 5, visibility: C, buffer: { type: 'storage' } },
        { binding: 6, visibility: C, buffer: { type: 'storage' } },
        { binding: 7, visibility: C, buffer: { type: 'storage' } },
      ],
    });
  }

  async init(): Promise<void> {
    const d = this.device;
    const mod = d.createShaderModule({ code: radixSortWGSL() });
    const pl = d.createPipelineLayout({ bindGroupLayouts: [this.layout] });
    [this.histPipe, this.prefixPipe, this.scatterPipe] = await Promise.all([
      d.createComputePipelineAsync({ layout: pl, compute: { module: mod, entryPoint: 'rsHistogram' } }),
      d.createComputePipelineAsync({ layout: pl, compute: { module: mod, entryPoint: 'rsPrefix' } }),
      d.createComputePipelineAsync({ layout: pl, compute: { module: mod, entryPoint: 'rsScatter' } }),
    ]);
  }

  private ensureBinds(counts: GPUBuffer, keysA: GPUBuffer, valsA: GPUBuffer, valsOffset: number, valsSize: number): void {
    if (
      this.boundSrc &&
      this.boundSrc.counts === counts &&
      this.boundSrc.keysA === keysA &&
      this.boundSrc.valsA === valsA &&
      this.boundSrc.valsOffset === valsOffset &&
      this.boundSrc.valsSize === valsSize
    ) {
      return;
    }
    this.boundSrc = { counts, keysA, valsA, valsOffset, valsSize };
    this.passBinds = [];
    for (let p = 0; p < RS_PASSES; p++) {
      const even = (p & 1) === 0;
      const valsARes = { buffer: valsA, offset: valsOffset, size: valsSize };
      this.passBinds.push(this.device.createBindGroup({
        layout: this.layout,
        entries: [
          { binding: 0, resource: { buffer: this.paramBufs[p] } },
          { binding: 1, resource: { buffer: counts, offset: 0, size: 16 } },
          { binding: 2, resource: { buffer: even ? keysA : this.keysB } },
          { binding: 3, resource: { buffer: even ? this.keysB : keysA } },
          { binding: 4, resource: even ? valsARes : { buffer: this.valsB } },
          { binding: 5, resource: even ? { buffer: this.valsB } : valsARes },
          { binding: 6, resource: { buffer: this.histBuf } },
          { binding: 7, resource: { buffer: this.binBuf } },
        ],
      }));
    }
  }

  /**
   * Append sort passes onto an open compute pass (sortArgs: indirect [activeWg, 1, 1] at byte offset `argsOffset`).
   * Caller guarantees counters.alphaCount <= maxCount and sortArgs[0] = ceil(alphaCount / 256).
   */
  encodeInPass(
    cp: GPUComputePassEncoder,
    counts: GPUBuffer,
    keysA: GPUBuffer,
    valsA: GPUBuffer,
    sortArgs: GPUBuffer,
    argsOffset = 0,
    valsOffset = 0,
    valsSize?: number,
  ): void {
    if (!this.histPipe || !this.prefixPipe || !this.scatterPipe) return;
    this.ensureBinds(counts, keysA, valsA, valsOffset, valsSize ?? this.maxCount * 4);
    for (let p = 0; p < RS_PASSES; p++) {
      cp.setBindGroup(0, this.passBinds[p]);
      cp.setPipeline(this.histPipe);
      cp.dispatchWorkgroupsIndirect(sortArgs, argsOffset);
      cp.setPipeline(this.prefixPipe);
      cp.dispatchWorkgroups(1);
      cp.setPipeline(this.scatterPipe);
      cp.dispatchWorkgroupsIndirect(sortArgs, argsOffset);
    }
  }

  destroy(): void {
    this.histBuf.destroy();
    this.binBuf.destroy();
    this.keysB.destroy();
    this.valsB.destroy();
    for (const b of this.paramBufs) b.destroy();
  }
}
