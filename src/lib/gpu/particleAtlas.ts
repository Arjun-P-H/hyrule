/**
 * Host side of particleAtlas.wgsl.ts: procedural GPU-baked 6-way smoke flipbooks,
 * optical flow, flame tongue flipbook, and crisp SDF sprite layers packed into a
 * single 2D-array texture (132 layers <= WebGPU's guaranteed 256 minimum) so
 * shaders only consume 1 sampled texture binding instead of 5.
 * Painted once per GPUDevice and shared across sky/world renderer rebuilds.
 */

import {
  ATLAS_MIPS,
  ATLAS_SIZE,
  FLAME_FRAMES,
  FX_SPRITE_LAYERS,
  PARTICLE_ATLAS_MIP_WGSL,
  SMOKE_FRAMES,
  particleAtlasPaintWGSL,
} from './particleAtlas.wgsl';

const LAYER_SMOKE_A = 0;
const LAYER_SMOKE_B = LAYER_SMOKE_A + SMOKE_FRAMES;
const LAYER_SMOKE_FLOW = LAYER_SMOKE_B + SMOKE_FRAMES;
const LAYER_FLAME = LAYER_SMOKE_FLOW + SMOKE_FRAMES;
const LAYER_SPRITES = LAYER_FLAME + FLAME_FRAMES;
const TOTAL_LAYERS = LAYER_SPRITES + FX_SPRITE_LAYERS; // 132

export class ParticleAtlas {
  readonly texture: GPUTexture;
  readonly view: GPUTextureView;
  readonly sampler: GPUSampler;

  private ready: Promise<void> | null = null;
  paintMs = { compile: 0, run: 0 };

  constructor(private readonly device: GPUDevice) {
    this.texture = device.createTexture({
      size: [ATLAS_SIZE, ATLAS_SIZE, TOTAL_LAYERS],
      mipLevelCount: ATLAS_MIPS,
      format: 'rgba8unorm',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING,
    });
    this.view = this.texture.createView({ dimension: '2d-array' });
    this.sampler = device.createSampler({
      addressModeU: 'clamp-to-edge',
      addressModeV: 'clamp-to-edge',
      magFilter: 'linear',
      minFilter: 'linear',
      mipmapFilter: 'linear',
    });
  }

  /** Paint all procedural VFX layers and mip chains once per device. */
  init(): Promise<void> {
    return (this.ready ??= this.paint());
  }

  private async paint(): Promise<void> {
    const d = this.device;
    const C = GPUShaderStage.COMPUTE;
    const paintMod = d.createShaderModule({ code: particleAtlasPaintWGSL() });
    const mipMod = d.createShaderModule({ code: PARTICLE_ATLAS_MIP_WGSL });

    const smokeLayout = d.createBindGroupLayout({
      entries: [0, 1, 2].map((binding) => ({
        binding,
        visibility: C,
        storageTexture: { access: 'write-only', format: 'rgba8unorm', viewDimension: '2d-array' },
      })),
    });
    const flameLayout = d.createBindGroupLayout({
      entries: [{ binding: 3, visibility: C, storageTexture: { access: 'write-only', format: 'rgba8unorm', viewDimension: '2d-array' } }],
    });
    const spriteLayout = d.createBindGroupLayout({
      entries: [{ binding: 4, visibility: C, storageTexture: { access: 'write-only', format: 'rgba8unorm', viewDimension: '2d-array' } }],
    });
    const mipLayout = d.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: C, texture: { sampleType: 'float', viewDimension: '2d-array' } },
        { binding: 1, visibility: C, storageTexture: { access: 'write-only', format: 'rgba8unorm', viewDimension: '2d-array' } },
      ],
    });

    const t0 = performance.now();
    const [smokePipe, flamePipe, spritePipe, mipPipe] = await Promise.all([
      d.createComputePipelineAsync({
        layout: d.createPipelineLayout({ bindGroupLayouts: [smokeLayout] }),
        compute: { module: paintMod, entryPoint: 'paintSmoke' },
      }),
      d.createComputePipelineAsync({
        layout: d.createPipelineLayout({ bindGroupLayouts: [flameLayout] }),
        compute: { module: paintMod, entryPoint: 'paintFlame' },
      }),
      d.createComputePipelineAsync({
        layout: d.createPipelineLayout({ bindGroupLayouts: [spriteLayout] }),
        compute: { module: paintMod, entryPoint: 'paintSprites' },
      }),
      d.createComputePipelineAsync({
        layout: d.createPipelineLayout({ bindGroupLayouts: [mipLayout] }),
        compute: { module: mipMod, entryPoint: 'mip' },
      }),
    ]);
    const t1 = performance.now();

    const enc = d.createCommandEncoder();
    const sliceView = (base: number, count: number, mip = 0) =>
      this.texture.createView({ dimension: '2d-array', baseArrayLayer: base, arrayLayerCount: count, baseMipLevel: mip, mipLevelCount: 1 });

    // Smoke 6-way + flow
    {
      const pass = enc.beginComputePass();
      pass.setPipeline(smokePipe);
      pass.setBindGroup(0, d.createBindGroup({
        layout: smokeLayout,
        entries: [
          { binding: 0, resource: sliceView(LAYER_SMOKE_A, SMOKE_FRAMES) },
          { binding: 1, resource: sliceView(LAYER_SMOKE_B, SMOKE_FRAMES) },
          { binding: 2, resource: sliceView(LAYER_SMOKE_FLOW, SMOKE_FRAMES) },
        ],
      }));
      pass.dispatchWorkgroups(ATLAS_SIZE / 8, ATLAS_SIZE / 8, SMOKE_FRAMES);
      pass.end();
    }
    // Flame flipbook
    {
      const pass = enc.beginComputePass();
      pass.setPipeline(flamePipe);
      pass.setBindGroup(0, d.createBindGroup({
        layout: flameLayout,
        entries: [{ binding: 3, resource: sliceView(LAYER_FLAME, FLAME_FRAMES) }],
      }));
      pass.dispatchWorkgroups(ATLAS_SIZE / 8, ATLAS_SIZE / 8, FLAME_FRAMES);
      pass.end();
    }
    // Static SDF sprite layers
    {
      const pass = enc.beginComputePass();
      pass.setPipeline(spritePipe);
      pass.setBindGroup(0, d.createBindGroup({
        layout: spriteLayout,
        entries: [{ binding: 4, resource: sliceView(LAYER_SPRITES, FX_SPRITE_LAYERS) }],
      }));
      pass.dispatchWorkgroups(ATLAS_SIZE / 8, ATLAS_SIZE / 8, FX_SPRITE_LAYERS);
      pass.end();
    }
    // Generate mipmaps across all layers (zero bleed between flipbook frames)
    for (let m = 1; m < ATLAS_MIPS; m++) {
      const n = Math.max(ATLAS_SIZE >> m, 1);
      const pass = enc.beginComputePass();
      pass.setPipeline(mipPipe);
      pass.setBindGroup(0, d.createBindGroup({
        layout: mipLayout,
        entries: [
          { binding: 0, resource: sliceView(0, TOTAL_LAYERS, m - 1) },
          { binding: 1, resource: sliceView(0, TOTAL_LAYERS, m) },
        ],
      }));
      pass.dispatchWorkgroups(Math.ceil(n / 8), Math.ceil(n / 8), TOTAL_LAYERS);
      pass.end();
    }
    d.queue.submit([enc.finish()]);
    await d.queue.onSubmittedWorkDone();
    this.paintMs = { compile: t1 - t0, run: performance.now() - t1 };
  }

  destroy(): void {
    this.texture.destroy();
  }
}
