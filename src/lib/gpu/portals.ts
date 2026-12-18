/**
 * The portals on the GPU (host side of portals.wgsl.ts): the portals in view, camera-relative, in a storage
 * buffer refilled each frame and drawn in one instanced draw (the ring's quad and its ground glow). With
 * none in view nothing is written or drawn.
 */

import { PORTALS } from '../constants';
import { PORTAL_BYTES } from './portals.wgsl';

/** A portal to draw (engine side: combat/portals.ts Pair, one per standing portal). World metres. */
export type PortalDraw = { x: number; y: number; z: number; yaw: number; kind: 0 | 1; linked: boolean; fade: number; seed: number; view: number };

const MAX_PORTALS = 16;

/**
 * A portal's opacity: fading in over 0.4 s from when it was placed, out over its last second. `left` the pair's
 * seconds to expiry; `second` whether this is the linked pair's second portal. Linking restarts the pair's clock,
 * so the first portal of a linked pair (already standing) only fades out.
 */
export function portalFade(left: number, linked: boolean, second: boolean): number {
  const fadeIn = linked && !second ? 1 : ((linked ? PORTALS.linked : PORTALS.first) - left) / 0.4;
  return Math.max(0, Math.min(1, fadeIn, left));
}
/** Round the frame's centre: the ground glow's corners (portals.wgsl.ts PT_GLOW 2.4 m, the centre 1.15 m up). */
const RADIUS = 3.6;

export class PortalGpu {
  private device: GPUDevice;
  private buf: GPUBuffer;
  private layout: GPUBindGroupLayout;
  private bind: GPUBindGroup;
  private pipe: GPURenderPipeline | null = null;
  private f32 = new Float32Array((MAX_PORTALS * PORTAL_BYTES) / 4);
  private u32 = new Uint32Array(this.f32.buffer);
  private n = 0;
  // the live view's target (portalView.ts), sampled inside the ring of the portal whose view is 0; a texel when none
  private sampler: GPUSampler;
  private blank: GPUTexture;
  private viewTex: GPUTextureView | null = null;

  constructor(device: GPUDevice) {
    this.device = device;
    this.buf = device.createBuffer({ size: MAX_PORTALS * PORTAL_BYTES, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.layout = device.createBindGroupLayout({
      entries: [
        { binding: 53, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
        { binding: 54, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 55, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
      ],
    });
    this.sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
    this.blank = device.createTexture({ size: [1, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING });
    this.bind = this.makeBind(this.blank.createView());
  }

  private makeBind(view: GPUTextureView): GPUBindGroup {
    return this.device.createBindGroup({ layout: this.layout, entries: [
      { binding: 53, resource: { buffer: this.buf } }, { binding: 54, resource: view }, { binding: 55, resource: this.sampler },
    ] });
  }

  /** The live view's target (it changes with the render size). */
  setView(view: GPUTextureView | null): void {
    if (!view || view === this.viewTex) return;
    this.viewTex = view;
    this.bind = this.makeBind(view);
  }

  /** The pipeline (group 0 the renderer's `layout`): premultiplied alpha, depth tested, not written. */
  async init(module: GPUShaderModule, layout: GPUBindGroupLayout, target: GPUColorTargetState[], depth: GPUDepthStencilState, multisample: GPUMultisampleState): Promise<void> {
    const over = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' } as const;
    this.pipe = await this.device.createRenderPipelineAsync({
      layout: this.device.createPipelineLayout({ bindGroupLayouts: [layout, this.layout] }),
      vertex: { module, entryPoint: 'vsPortal' },
      fragment: { module, entryPoint: 'fsPortal', targets: [{ format: target[0].format, blend: { color: over, alpha: over } }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: depth.format, depthWriteEnabled: false, depthCompare: 'greater' }, multisample,
    });
  }

  /**
   * This frame's portals: those within PORTALS.viewRange whose bounding sphere meets the view frustum,
   * camera-relative. F: the frame block's basis (frame.ts packFrame), tanHalf and aspect the projection's.
   */
  setFrame(list: readonly PortalDraw[] | undefined, cx: number, cy: number, cz: number, F: Float32Array, tanHalf: number, aspect: number): void {
    this.n = 0;
    if (!list || !list.length) return;
    const tx = tanHalf * aspect, kx = Math.sqrt(1 + tx * tx), ky = Math.sqrt(1 + tanHalf * tanHalf);
    for (const p of list) {
      if (this.n >= MAX_PORTALS) break;
      const rx = p.x - cx, ry = p.y - cy, rz = p.z - cz;
      const sy = ry + PORTALS.height * 0.5;
      if (rx * rx + sy * sy + rz * rz > (PORTALS.viewRange + RADIUS) ** 2) continue;
      const vx = rx * F[0] + sy * F[1] + rz * F[2];
      const vy = rx * F[4] + sy * F[5] + rz * F[6];
      const vz = rx * F[8] + sy * F[9] + rz * F[10];
      if (vz < -RADIUS || (Math.abs(vx) - vz * tx) / kx > RADIUS || (Math.abs(vy) - vz * tanHalf) / ky > RADIUS) continue;
      const o = this.n * 8;
      this.f32[o] = rx; this.f32[o + 1] = ry; this.f32[o + 2] = rz; this.f32[o + 3] = p.yaw;
      this.f32[o + 4] = p.kind; this.f32[o + 5] = p.view >= 0 ? 2 : p.linked ? 1 : 0; // (2: linked, its live view in the target)
      this.f32[o + 6] = p.fade; this.u32[o + 7] = p.seed >>> 0;
      this.n++;
    }
    if (this.n) this.device.queue.writeBuffer(this.buf, 0, this.f32.buffer, 0, this.n * PORTAL_BYTES);
  }

  /** The portals in view (group 0 already set); none: nothing encoded. */
  draw(pass: GPURenderPassEncoder): void {
    if (!this.pipe || !this.n) return;
    pass.setPipeline(this.pipe);
    pass.setBindGroup(1, this.bind);
    pass.draw(12, this.n);
  }

  destroy(): void {
    this.buf.destroy();
    this.blank.destroy();
  }
}
