/**
 * The live view through a linked portal (WebGPU, with TAA): the far side seen from the camera carried through
 * the pair (combat/portals.ts portalCamera), drawn at half size into a target of its own before the main pass,
 * then sampled inside the ring (portals.wgsl.ts). A frame block and a mesh block of its own: the same chunk
 * origin and rings as the main frame (no cache is re-centred), the camera moved, no jitter, and the near
 * plane tilted onto the far portal's plane (terrain.wgsl.ts project: mesh.clip) so nothing between that
 * camera and the far portal shows. The renderer picks the portal and says what is drawn.
 */

import { PORTALS } from '../constants';
import { portalCamera, type Portal } from '../combat/portals';
import { cornersScissor } from './scissor';
import { packFrame, type FrameParams } from './frame';
import { FRAME_BYTES } from './terrain.wgsl';
import { stamped } from './profile';
import { HERO_BOX, HERO_GEAR, HERO_OTHERS, OTHERS } from './hero.wgsl';
import { GEAR } from '../hero/rig';

/** How far the oblique depth leans (terrain.wgsl.ts project): small enough that nothing in a 70° view is cut short. */
const CLIP_K = 0.5;
/** The ring's ragged rim reaches ~1.25 × the frame's ellipse (portals.wgsl.ts). */
const RIM = 1.3;

export class PortalView {
  readonly frameBuf: GPUBuffer;
  readonly meshBuf: GPUBuffer;
  /** No hero (the hero stands on the near side): only the other bodies' shadows (setOthers). */
  readonly heroBuf: GPUBuffer;
  /** Other players' and travellers' blocks moved to the view's camera (setRemote), and the half-size pixels each can cover. */
  readonly remoteBufs: GPUBuffer[] = [];
  readonly remoteScissor: Array<[number, number, number, number] | null>;
  private remoteData: Float32Array<ArrayBuffer>[] = [];
  private remoteRect: Array<[number, number, number, number]> = [];
  private heroData: Float32Array<ArrayBuffer>;
  /** The main camera less the view's (world m): what moves a main-camera-relative point to the view's. */
  private shift = new Float64Array(3);
  /** The view's camera (world m) and its basis (packFrame's F[0..11]), for culling the rings' blocks. */
  readonly cam = { x: 0, y: 0, z: 0 };
  readonly basis = new Float32Array(12);
  /** Half-size pixels the portal can cover ([x, y, w, h] in the view target). */
  readonly scissor: [number, number, number, number] = [0, 0, 0, 0];
  colorView: GPUTextureView | null = null;
  private device: GPUDevice;
  private format: GPUTextureFormat;
  private color: GPUTexture | null = null;
  private depth: GPUTexture | null = null;
  private depthView: GPUTextureView | null = null;
  private size = [0, 0];
  private frameData = new ArrayBuffer(FRAME_BYTES);
  private frameF = new Float32Array(this.frameData);
  private frameI = new Int32Array(this.frameData);
  private mesh: Float32Array<ArrayBuffer>;
  /** The view's camera as frame params (full-size width / height), for the CPU's culls. */
  readonly params = {} as FrameParams;
  private rect: [number, number, number, number] = [0, 0, 0, 0];

  constructor(device: GPUDevice, format: GPUTextureFormat, meshBytes: number, heroBytes: number, slots: number) {
    this.device = device;
    this.format = format;
    const B = GPUBufferUsage;
    this.frameBuf = device.createBuffer({ size: FRAME_BYTES, usage: B.UNIFORM | B.COPY_DST });
    this.meshBuf = device.createBuffer({ size: meshBytes, usage: B.UNIFORM | B.COPY_DST });
    this.heroBuf = device.createBuffer({ size: heroBytes, usage: B.UNIFORM | B.COPY_DST });
    this.mesh = new Float32Array(meshBytes / 4);
    this.heroData = new Float32Array(heroBytes / 4);
    for (let k = 0; k < slots; k++) {
      this.remoteBufs.push(device.createBuffer({ size: heroBytes, usage: B.UNIFORM | B.COPY_DST }));
      this.remoteData.push(new Float32Array(heroBytes / 4));
      this.remoteRect.push([0, 0, 0, 0]);
    }
    this.remoteScissor = new Array(slots).fill(null);
  }

  /** Slot k's hero block (packHeroWgsl, main-camera-relative; null: none) into the view, after setCamera. */
  setRemote(k: number, R: Float32Array | null): void {
    this.remoteScissor[k] = null;
    if (!R) return;
    const V = this.remoteData[k], [dx, dy, dz] = this.shift;
    V.set(R);
    // (the view draws no cloth: the shader's clothes, not physics/capes.ts')
    V[3] = 0;
    shiftHero(V, dx, dy, dz);
    const r = this.remoteRect[k];
    r[0] = this.scissor[0]; r[1] = this.scissor[1]; r[2] = this.scissor[2]; r[3] = this.scissor[3];
    const f0 = 1 / this.params.tanHalf, [w, h] = this.size;
    this.remoteScissor[k] = cornersScissor(this.basis, V[HERO_BOX], V[HERO_BOX + 1], V[HERO_BOX + 2], V[HERO_BOX + 4], V[HERO_BOX + 5], V[HERO_BOX + 6], f0 * h / w, f0, w, h, r);
    if (this.remoteScissor[k]) this.device.queue.writeBuffer(this.remoteBufs[k], 0, V);
  }

  /** The other bodies' shadows (H: the main hero block, packHeroOthers filled) into the view's hero block, after setCamera. */
  setOthers(H: Float32Array): void {
    const V = this.heroData, [dx, dy, dz] = this.shift;
    V.set(H.subarray(HERO_OTHERS, HERO_OTHERS + 12 * OTHERS), HERO_OTHERS);
    for (let n = 0; n < OTHERS; n++) {
      const o = HERO_OTHERS + 12 * n;
      if (!(V[o + 3] > 0)) break;
      for (let p = o; p < o + 12; p += 4) { V[p] += dx; V[p + 1] += dy; V[p + 2] += dz; }
    }
    this.device.queue.writeBuffer(this.heroBuf, 0, V);
  }

  /**
   * Through `near` (its partner `far`) from camera fp, the main frame's basis F, mesh block `mesh` and size W × H:
   * the view's blocks written and its scissor set; false (nothing written) when the portal covers no pixel.
   */
  setCamera(fp: FrameParams, near: Portal, far: Portal, F: Float32Array, mesh: Float32Array, W: number, H: number): boolean {
    // The pixels the frame (and its rim) can cover, halved.
    const hw = PORTALS.halfWidth * RIM, hh = PORTALS.height * 0.5 * RIM;
    const cx = near.x - fp.x, cy = near.y + PORTALS.height * 0.5 - fp.y, cz = near.z - fp.z;
    const ex = Math.abs(Math.cos(near.yaw)) * hw, ez = Math.abs(Math.sin(near.yaw)) * hw, f0 = 1 / fp.tanHalf;
    const r = this.rect; r[0] = 0; r[1] = 0; r[2] = W; r[3] = H;
    if (!cornersScissor(F, cx - ex, cy - hh, cz - ez, cx + ex, cy + hh, cz + ez, f0 * H / W, f0, W, H, r)) return false;
    const w = Math.ceil(W / 2), h = Math.ceil(H / 2);
    const x0 = Math.floor(r[0] / 2), y0 = Math.floor(r[1] / 2);
    const sc = this.scissor;
    sc[0] = x0; sc[1] = y0; sc[2] = Math.min(w, Math.ceil((r[0] + r[2]) / 2)) - x0; sc[3] = Math.min(h, Math.ceil((r[1] + r[3]) / 2)) - y0;
    if (sc[2] <= 0 || sc[3] <= 0) return false;
    this.resize(w, h);

    const pc = portalCamera(fp, near, far);
    const q = Object.assign(this.params, fp);
    q.x = pc.x; q.y = pc.y; q.z = pc.z; q.yaw = pc.yaw;
    const Fv = this.frameF;
    packFrame(q, Fv, this.frameI, w, h, 0, 0);
    // (the main frame's chunk origin: everything uploaded chunk-local stays put)
    const ox = F[16], oz = F[17];
    Fv[12] = pc.x - ox; Fv[14] = pc.z - oz; Fv[16] = ox; Fv[17] = oz;
    this.device.queue.writeBuffer(this.frameBuf, 0, this.frameData);
    for (let k = 0; k < 12; k++) this.basis[k] = Fv[k];
    this.cam.x = pc.x; this.cam.y = pc.y; this.cam.z = pc.z;
    this.shift[0] = fp.x - pc.x; this.shift[1] = fp.y - pc.y; this.shift[2] = fp.z - pc.z;

    // The rings as the main frame lays them, seen from the moved camera; the near plane on the far portal's.
    const m = this.mesh;
    m.set(mesh.subarray(0, m.length));
    m[0] += pc.x - fp.x; m[1] = pc.y; m[2] += pc.z - fp.z;
    clipPlane(far, pc.x, pc.z, m);
    this.device.queue.writeBuffer(this.meshBuf, 0, m);
    return true;
  }

  private resize(w: number, h: number): void {
    if (this.size[0] === w && this.size[1] === h) return;
    this.color?.destroy(); this.depth?.destroy();
    const U = GPUTextureUsage;
    this.color = this.device.createTexture({ size: [w, h], format: this.format, usage: U.RENDER_ATTACHMENT | U.TEXTURE_BINDING });
    this.depth = this.device.createTexture({ size: [w, h], format: 'depth32float', usage: U.RENDER_ATTACHMENT });
    this.colorView = this.color.createView();
    this.depthView = this.depth.createView();
    this.size = [w, h];
  }

  /** The view's pass (group 0 `bind`), scissored to the portal; `draw` encodes what it holds. */
  encode(enc: GPUCommandEncoder, bind: GPUBindGroup, draw: (pass: GPURenderPassEncoder) => void): void {
    if (!this.colorView || !this.depthView) return;
    const pass = enc.beginRenderPass({
      colorAttachments: [{ view: this.colorView, loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 1 } }],
      depthStencilAttachment: { view: this.depthView, depthClearValue: 0, depthLoadOp: 'clear', depthStoreOp: 'discard' },
      ...stamped('portal.view'),
    });
    pass.setBindGroup(0, bind);
    const [x, y, w, h] = this.scissor;
    pass.setScissorRect(x, y, w, h);
    draw(pass);
    pass.end();
  }

  destroy(): void {
    for (const b of [this.frameBuf, this.meshBuf, this.heroBuf, ...this.remoteBufs]) b.destroy();
    this.color?.destroy(); this.depth?.destroy();
  }
}

/** Where a packHeroWgsl block holds points: the joints, the bound's centre, the box's corners, the gear's points. */
const HERO_POINTS = [
  ...Array.from({ length: 18 }, (_, j) => 4 * j), 96, HERO_BOX, HERO_BOX + 4,
  HERO_GEAR + GEAR.grip, HERO_GEAR + GEAR.shield, HERO_GEAR + GEAR.bow,
];

/** A packHeroWgsl block's points (and the ground under it) moved by (dx, dy, dz). */
function shiftHero(V: Float32Array, dx: number, dy: number, dz: number): void {
  for (const o of HERO_POINTS) { V[o] += dx; V[o + 1] += dy; V[o + 2] += dz; }
  V[101] += dy;
}

/**
 * The oblique near plane (mesh.clip, m[16..19]) for a view camera at (x, z) looking out through `far`: terrain.wgsl.ts
 * project() pushes a point at camera-relative (rx, rz) past the near plane when m[16]·rx + m[17]·rz + m[18] < 0
 * (it lies on the camera's side of the far portal).
 */
export function clipPlane(far: Portal, x: number, z: number, m: Float32Array): void {
  const nx = Math.sin(far.yaw), nz = Math.cos(far.yaw);
  m[16] = nx; m[17] = nz; m[18] = nx * (x - far.x) + nz * (z - far.z); m[19] = CLIP_K;
}

/** Does the camera at (x, z) look into portal p's front (the side a walker enters from)? */
export const facesCamera = (p: Portal, x: number, z: number): boolean => Math.sin(p.yaw) * (x - p.x) + Math.cos(p.yaw) * (z - p.z) < 0;

