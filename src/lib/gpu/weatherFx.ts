/**
 * Host controller for weatherFx.wgsl.ts — completely self-contained with ZERO
 * imports from motes.ts, motes.wgsl.ts, or skyworld/*.
 * ---------------------------------------------------------------------------
 * Renders 4 weather FX layers inside the split `fxPass` (`depthReadOnly: true`):
 *   - Near rain streaks (4096 quads) + Mid rain sheets (2048 quads)
 *   - Snow / Blizzard / Sand / Ash 6-way lit sprites (4096 quads)
 *   - Ground rain mist & splash spray (1024 quads)
 *   - Procedural branching lightning bolts (reusable Float32Array uploaded to
 *     @group(1) @binding(46); zero allocations per frame)
 */

import type { LightningBolt, WeatherFrame } from '../weather';
import {
  BOLT_SEG_BYTES,
  FLURRY_N,
  MAX_BOLT_SEGS,
  MIST_N,
  RAIN_MID_N,
  RAIN_NEAR_N,
  WEATHER_FX_BYTES,
  weatherFxWGSL,
  type WeatherFxShaderOpts,
} from './weatherFx.wgsl';

// Reusable flat typed-array scratch stacks for zero-alloc midpoint displacement.
const BOLT_STACK_CAP = 512;
const sX0 = new Float32Array(BOLT_STACK_CAP);
const sY0 = new Float32Array(BOLT_STACK_CAP);
const sZ0 = new Float32Array(BOLT_STACK_CAP);
const sX1 = new Float32Array(BOLT_STACK_CAP);
const sY1 = new Float32Array(BOLT_STACK_CAP);
const sZ1 = new Float32Array(BOLT_STACK_CAP);
const sDepth = new Uint8Array(BOLT_STACK_CAP);
const sWidth = new Float32Array(BOLT_STACK_CAP);
const sBright = new Float32Array(BOLT_STACK_CAP);

function nextRand(state: number): number {
  let x = (state + 0x6d2b79f5) | 0;
  x = Math.imul(x ^ (x >>> 15), x | 1);
  x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
  return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
}

/**
 * Deterministically build a branching midpoint-displacement lightning bolt
 * (main leader + ~20% recursive child branches) in chunk-local coordinates
 * into `out` (`MAX_BOLT_SEGS * 8` floats). Zero heap allocations!
 * Returns the number of written segments.
 */
function buildLightningBolt(
  bolt: LightningBolt,
  ox: number,
  oz: number,
  out: Float32Array,
): number {
  if (!bolt.active) return 0;
  const maxSegs = Math.min(MAX_BOLT_SEGS, out.length >> 3);
  if (maxSegs <= 0) return 0;

  let rng = (bolt.seed | 0) ^ Math.imul(bolt.id | 0, 0x9e3779b9);
  const rand = () => {
    rng = (rng + 0x6d2b79f5) | 0;
    return nextRand(rng) - 0.5;
  };
  const rand01 = () => {
    rng = (rng + 0x6d2b79f5) | 0;
    return nextRand(rng);
  };

  let top = 0;
  const push = (
    x0: number, y0: number, z0: number,
    x1: number, y1: number, z1: number,
    depth: number, width: number, bright: number,
  ) => {
    if (top >= BOLT_STACK_CAP) return;
    sX0[top] = x0; sY0[top] = y0; sZ0[top] = z0;
    sX1[top] = x1; sY1[top] = y1; sZ1[top] = z1;
    sDepth[top] = depth;
    sWidth[top] = width;
    sBright[top] = bright;
    top++;
  };

  const bx = bolt.x - ox;
  const bz = bolt.z - oz;
  const topY = Math.max(bolt.topY, bolt.y + 80);
  // Subtle horizontal offset at the cloud base so bolts slant naturally.
  const topOx = rand() * (topY - bolt.y) * 0.22;
  const topOz = rand() * (topY - bolt.y) * 0.22;
  push(bx + topOx, topY, bz + topOz, bx, bolt.y, bz, 5, 0.42, 1.0);

  let segCount = 0;
  while (top > 0 && segCount < maxSegs) {
    top--;
    const x0 = sX0[top], y0 = sY0[top], z0 = sZ0[top];
    const x1 = sX1[top], y1 = sY1[top], z1 = sZ1[top];
    const depth = sDepth[top];
    const width = sWidth[top];
    const bright = sBright[top];

    if (depth === 0) {
      const o = segCount * 8;
      out[o + 0] = x0; out[o + 1] = y0; out[o + 2] = z0; out[o + 3] = width;
      out[o + 4] = x1; out[o + 5] = y1; out[o + 6] = z1; out[o + 7] = bright;
      segCount++;
      continue;
    }

    const dx = x1 - x0;
    const dy = y1 - y0;
    const dz = z1 - z0;
    const len = Math.hypot(dx, dy, dz);
    const jitter = len * 0.22;
    const mx = (x0 + x1) * 0.5 + rand() * jitter;
    const my = (y0 + y1) * 0.5 + rand() * jitter * 0.2;
    const mz = (z0 + z1) * 0.5 + rand() * jitter;

    // Push lower half first so upper-to-lower order stays clean if truncated.
    push(mx, my, mz, x1, y1, z1, depth - 1, width * 0.96, bright);
    // ~20% chance to spawn a tapered downward child branch from the midpoint.
    if (depth >= 2 && depth <= 4 && rand01() < 0.22) {
      const bLen = len * (0.45 + 0.4 * rand01());
      const ang = rand01() * Math.PI * 2;
      const spread = bLen * (0.38 + 0.45 * rand01());
      const ex = mx + Math.cos(ang) * spread;
      const ez = mz + Math.sin(ang) * spread;
      const ey = my - bLen * (0.65 + 0.4 * rand01());
      const bDepth = Math.max(1, depth - 1);
      push(mx, my, mz, ex, ey, ez, bDepth, width * 0.56, bright * 0.62);
    }
    push(x0, y0, z0, mx, my, mz, depth - 1, width, bright);
  }

  return segCount;
}

export class WeatherFxGpu {
  private readonly device: GPUDevice;
  private readonly uBuf: GPUBuffer;
  private readonly boltBuf: GPUBuffer;
  private readonly uData = new Float32Array(WEATHER_FX_BYTES / 4);
  private readonly boltData = new Float32Array((MAX_BOLT_SEGS * BOLT_SEG_BYTES) / 4);
  private readonly layout1: GPUBindGroupLayout;
  private readonly bind1: GPUBindGroup;

  private rainNearPipe: GPURenderPipeline | null = null;
  private rainMidPipe: GPURenderPipeline | null = null;
  private flurryPipe: GPURenderPipeline | null = null;
  private mistPipe: GPURenderPipeline | null = null;
  private boltPipe: GPURenderPipeline | null = null;

  private drawRain = false;
  private drawFlurry = false;
  private drawMist = false;
  private boltSegCount = 0;

  private lastBoltId = NaN;
  private lastBoltSeed = NaN;
  private lastBoltOx = NaN;
  private lastBoltOz = NaN;
  private wroteZero = false;

  constructor(device: GPUDevice) {
    this.device = device;
    this.uBuf = device.createBuffer({
      size: WEATHER_FX_BYTES,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.boltBuf = device.createBuffer({
      size: MAX_BOLT_SEGS * BOLT_SEG_BYTES,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this.layout1 = device.createBindGroupLayout({
      entries: [
        { binding: 45, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
        { binding: 46, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
      ],
    });
    this.bind1 = device.createBindGroup({
      layout: this.layout1,
      entries: [
        { binding: 45, resource: { buffer: this.uBuf } },
        { binding: 46, resource: { buffer: this.boltBuf } },
      ],
    });
  }

  async init(
    renderGroup0Layout: GPUBindGroupLayout,
    fxGroup2Layout: GPUBindGroupLayout,
    target: GPUColorTargetState[],
    depth: GPUDepthStencilState,
    shaderOpts: WeatherFxShaderOpts,
  ): Promise<void> {
    const d = this.device;
    const mod = d.createShaderModule({ code: weatherFxWGSL(shaderOpts) });
    void mod.getCompilationInfo().then((comp) => {
      for (const m of comp.messages) {
        if (m.type === 'error') console.error(`weatherFx WGSL error line ${m.lineNum}:${m.linePos} ${m.message}`);
      }
    });

    const pl = d.createPipelineLayout({ bindGroupLayouts: [renderGroup0Layout, this.layout1, fxGroup2Layout] });
    const alphaBlend: GPUBlendState = {
      color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
      alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
    };
    const addBlend: GPUBlendState = {
      color: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
      alpha: { srcFactor: 'zero', dstFactor: 'one', operation: 'add' },
    };
    const depthReadOnly: GPUDepthStencilState = {
      format: depth.format,
      depthWriteEnabled: false,
      depthCompare: 'greater',
    };
    const fmt = target[0].format;
    const mk = (vs: string, fs: string, blend: GPUBlendState) =>
      d.createRenderPipelineAsync({
        layout: pl,
        vertex: { module: mod, entryPoint: vs },
        fragment: { module: mod, entryPoint: fs, targets: [{ format: fmt, blend }] },
        primitive: { topology: 'triangle-list', cullMode: 'none' },
        depthStencil: depthReadOnly,
      });

    const [rainNearPipe, rainMidPipe, flurryPipe, mistPipe, boltPipe] = await Promise.all([
      mk('vsRainNear', 'fsRain', alphaBlend),
      mk('vsRainMid', 'fsRain', alphaBlend),
      mk('vsFlurry', 'fsFlurry', alphaBlend),
      mk('vsMist', 'fsMist', alphaBlend),
      mk('vsBolt', 'fsBolt', addBlend),
    ]);

    this.rainNearPipe = rainNearPipe;
    this.rainMidPipe = rainMidPipe;
    this.flurryPipe = flurryPipe;
    this.mistPipe = mistPipe;
    this.boltPipe = boltPipe;
  }

  /** Upload per-frame weather uniforms and (only when changed) rebuild lightning bolt segments. */
  setFrame(weather: WeatherFrame | null | undefined, ox: number, oz: number): void {
    if (!weather) {
      this.drawRain = false;
      this.drawFlurry = false;
      this.drawMist = false;
      this.boltSegCount = 0;
      if (!this.wroteZero) {
        this.uData.fill(0);
        this.device.queue.writeBuffer(this.uBuf, 0, this.uData);
        this.wroteZero = true;
      }
      return;
    }
    this.wroteZero = false;

    const rain = weather.rain;
    const snow = weather.snow;
    const sand = weather.sand;
    const ash = weather.ash;
    const mist = weather.mist;

    this.drawRain = rain >= 0.01;
    this.drawFlurry = snow + sand + ash >= 0.01;
    this.drawMist = rain >= 0.02; // Ground/water raindrop splash crowns only; mist moved to InteractiveFogGpu.

    const bolt = weather.bolt;
    if (bolt && bolt.active && bolt.flash > 0.004) {
      if (
        bolt.id !== this.lastBoltId ||
        bolt.seed !== this.lastBoltSeed ||
        ox !== this.lastBoltOx ||
        oz !== this.lastBoltOz
      ) {
        this.lastBoltId = bolt.id;
        this.lastBoltSeed = bolt.seed;
        this.lastBoltOx = ox;
        this.lastBoltOz = oz;
        this.boltSegCount = buildLightningBolt(bolt, ox, oz, this.boltData);
        if (this.boltSegCount > 0) {
          this.device.queue.writeBuffer(
            this.boltBuf,
            0,
            this.boltData.buffer,
            this.boltData.byteOffset,
            this.boltSegCount * BOLT_SEG_BYTES,
          );
        }
      }
    } else {
      this.boltSegCount = 0;
      this.lastBoltId = NaN;
    }

    const f = this.uData;
    f[0] = rain; f[1] = snow; f[2] = sand; f[3] = ash;
    f[4] = weather.windX; f[5] = weather.windZ; f[6] = weather.windStrength; f[7] = weather.gust;
    f[8] = mist; f[9] = weather.cloudDark; f[10] = weather.wetness; f[11] = weather.snowDrop;
    f[12] = weather.flashIntensity; f[13] = weather.flashAzX; f[14] = weather.flashAzZ; f[15] = this.boltSegCount;
    f[16] = weather.skyTintR; f[17] = weather.skyTintG; f[18] = weather.skyTintB; f[19] = weather.lightningCharge;
    f[20] = bolt ? bolt.age : 0; f[21] = bolt ? bolt.flash : 0; f[22] = 0.62; f[23] = weather.sunAtten;
    this.device.queue.writeBuffer(this.uBuf, 0, f);
  }

  /** Draw active weather layers inside the split `fxPass` (expects @group(0) already bound). */
  draw(pass: GPURenderPassEncoder, fxGroup2: GPUBindGroup): void {
    if (!this.drawRain && !this.drawFlurry && !this.drawMist && this.boltSegCount === 0) return;
    pass.setBindGroup(1, this.bind1);
    pass.setBindGroup(2, fxGroup2);

    if (this.drawMist && this.mistPipe) {
      pass.setPipeline(this.mistPipe);
      pass.draw(6, MIST_N);
    }
    if (this.drawFlurry && this.flurryPipe) {
      pass.setPipeline(this.flurryPipe);
      pass.draw(6, FLURRY_N);
    }
    if (this.drawRain && this.rainMidPipe && this.rainNearPipe) {
      pass.setPipeline(this.rainMidPipe);
      pass.draw(6, RAIN_MID_N);
      pass.setPipeline(this.rainNearPipe);
      pass.draw(6, RAIN_NEAR_N);
    }
    if (this.boltSegCount > 0 && this.boltPipe) {
      pass.setPipeline(this.boltPipe);
      pass.draw(6, this.boltSegCount);
    }
  }

  destroy(): void {
    this.uBuf.destroy();
    this.boltBuf.destroy();
  }
}
