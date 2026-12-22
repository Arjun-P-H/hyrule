/**
 * Shared types, constants, byte layouts, and presets for InteractiveGroundFogSystem.
 * Framework-agnostic: zero React, Next.js, or scene-engine imports.
 */

export const FOG_GRID_SIZE = 128;
export const FOG_WORLD_SIZE = 48.0;
export const FOG_CELL_SIZE = FOG_WORLD_SIZE / FOG_GRID_SIZE; // 0.375 m
export const FOG_NOISE_SIZE = 256;
export const FOG_MAX_INTERACTORS = 32;
export const FOG_MAX_LIGHTS = 4;
export const FOG_WISP_COUNT = 256;

// Exact 16-byte-aligned GPU struct sizes (verified 1:1 against Float32Array/Int32Array writes).
export const FOG_INTERACTOR_BYTES = 32; // 2 vec4f: posAndRadius, velAndParams
export const FOG_WISP_BYTES = 32;       // 2 vec4f: posAndSize, velAndLife
export const FOG_SIM_UNIFORM_BYTES = 112; // 7 vec4f
export const FOG_RENDER_UNIFORM_BYTES = 368; // mat4x4f + 19 vec4f (23 vec4f)
export const FOG_COMP_UNIFORM_BYTES = 16; // 1 vec4f

export type Vec3 = readonly [number, number, number];

export interface FogInteractor {
  /** World (or chunk-local) XZ position. */
  x: number;
  y: number;
  z: number;
  /** Inner clearing radius in metres. */
  radius: number;
  /** Horizontal velocity in m/s. */
  vx: number;
  vz: number;
  /** Outward displacement / swirl strength (roughly 0..8). */
  pushStrength: number;
  /** 0 = moving body/footstep, 1 = weapon slash arc, 2 = jump/landing shockwave. */
  kind: 0 | 1 | 2;
}

export interface FogPointLight {
  x: number;
  y: number;
  z: number;
  radius: number;
  r: number;
  g: number;
  b: number;
  intensity: number;
}

export interface FogConfig {
  /** Use WebGPU reversed-Z infinite-far depth (default false = standard [0, 1] NDC). */
  reverseZ?: boolean;
  /** Target scene color format (e.g. 'bgra8unorm', 'rgba16float', 'rg11b10ufloat'). */
  colorFormat: GPUTextureFormat;
  /** Full-res scene depth format (typically 'depth32float'). */
  depthFormat?: GPUTextureFormat;
  /** Fixed simulation step rate in Hz (default 60). */
  fixedHz?: number;
  /** Maximum simulated dt clamp per frame in seconds (default 0.05). */
  maxDt?: number;
  /** Maximum clamped fluid speed in m/s (default 14). */
  maxSpeed?: number;
  /** Velocity exponential damping coefficient (1/s). */
  drag?: number;
  /** Self-healing density recovery rate (1/s; ~0.20–0.32 closes wakes in 3–5 s). */
  recoverRate?: number;
  /** Resting ambient fog density (0..1.2). */
  restDensity?: number;
  /** Downhill terrain-gradient drift force multiplier. */
  slopeDrift?: number;
  /** Terrain slope threshold above which mist velocities damp to zero. */
  cliffSlope?: number;
  /** Density compression boost inside the annular wake ridge (clamped at 1.6). */
  ridgeBoost?: number;
  /** Alternating tangential Karman-like curl impulse strength. */
  curlStrength?: number;
  /** Base height of the resting fog layer above terrain (m). */
  baseThickness?: number;
  /** Upper ceiling bound above terrain for aggressive ray early-out (m). */
  maxFogHeight?: number;
  /** Maximum raymarch distance from camera (m). */
  maxDist?: number;
  /** Dual-phase flow-map cycle speed (Hz). */
  flowSpeed?: number;
  /** Velocity-to-UV flow-map distortion multiplier. */
  flowStrength?: number;
  /** Normal softness (Y component of central-difference gradient normal). */
  normalSoftness?: number;
  /** Soft depth intersection fade scale (1/m). */
  depthFadeScale?: number;
  /** Static spatial IGN jitter strength (0..1; 0 = clean, ~0.25–0.45 breaks banding without strobing). */
  ignStrength?: number;
  /** Number of heightfield micro-steps (clamped 3..4). */
  stepCount?: 3 | 4;
  /** Bilateral upsample depth sharpness. */
  bilateralSharpness?: number;
  /** Premultiplied fog opacity multiplier. */
  alphaScale?: number;
  /** Cool chromatic trough/shadow color (linear RGB). */
  shadowColor?: Vec3;
  /** Warm sunlit crest color (linear RGB). */
  litColor?: Vec3;
  /** Forward-scattering backlit wake rim glow intensity. */
  rimStrength?: number;
  /** Vorticity-lifted 3D wisp billboard intensity. */
  wispStrength?: number;
  /**
   * Optional custom WGSL `getTerrainHeight(worldXZ: vec2f) -> f32` implementation
   * (plus any extra `@group(0)` bindings it requires). Defaults to a standalone FBM stub.
   */
  terrainWgsl?: string;
  /** Optional WGSL expression returning inverse exposure (defaults to `fog.sunDirAndInvEx.w`). */
  invExposureExpr?: string;
  /** Optional extra WGSL snippet (e.g. `hySkyLight` binding) emitted in `wispRender` when reading GPU exposure. */
  wispExtraWgsl?: string;
  /** Optional extra bind group layout at @group(0) when `terrainWgsl` reads engine textures/buffers. */
  extraGroup0Layout?: GPUBindGroupLayout;
}

export interface FogRenderInput {
  /** Elapsed time in seconds. */
  time: number;
  /** Camera position in the same space as `invViewProj` and interactors. */
  cameraPos: Vec3;
  /** Column-major 4x4 inverse view-projection matrix (length 16). */
  invViewProj: Float32Array;
  /** Camera near plane (m). */
  near: number;
  /** Camera far plane (m). */
  far: number;
  /** Player/focus position around which the 48 m x 48 m toroidal window snaps. */
  focusPos: Vec3;
  /** Optional floating-origin chunk offset (0, 0 in non-chunked worlds). */
  originX?: number;
  originZ?: number;
  /** Normalized direction toward the key sun/moon light. */
  sunDir: Vec3;
  /** Linear RGB key light color multiplier. */
  sunColor?: Vec3;
  /** Inverse exposure scale (1.0 for LDR/standard; pass 1/exposure for auto-exposed HDR engines). */
  invExposure?: number;
  /** Horizontal ambient wind velocity in m/s. */
  windX?: number;
  windZ?: number;
  /** Active weather / density multiplier (0 disables passes cheaply, 1 = full preset). */
  activeStrength?: number;
  /** Optional per-frame overrides (zero-alloc mutation of internal uniform arrays). */
  baseThickness?: number;
  shadowColor?: Vec3;
  litColor?: Vec3;
  alphaScale?: number;
  rimStrength?: number;
  flowSpeed?: number;
  /** Optional raw packed interactors (32 * 8 floats: x, z, vx, vz, radius, push, kind, unused). */
  packedInteractors?: Float32Array | null;
  nInteractors?: number;
  /** Optional raw packed point lights (4 * 8 floats: x, y, z, radius, r, g, b, intensity). */
  packedLights?: Float32Array | null;
  nLights?: number;
  /** Typed array alternatives (optional; ignored when packed arrays are provided). */
  interactors?: readonly FogInteractor[] | null;
  lights?: readonly FogPointLight[] | null;
}

export const FOREST_TEMPLE_PRESET = {
  restDensity: 1.0,
  drag: 0.72,
  recoverRate: 0.13,
  slopeDrift: 2.2,
  cliffSlope: 0.95,
  ridgeBoost: 0.68,
  curlStrength: 3.6,
  baseThickness: 0.60,
  maxFogHeight: 1.32,
  maxDist: 120.0,
  flowSpeed: 0.036,
  flowStrength: 0.85,
  normalSoftness: 0.85,
  depthFadeScale: 1.35,
  ignStrength: 0.0,
  stepCount: 4 as const,
  bilateralSharpness: 0.22,
  alphaScale: 0.84,
  shadowColor: [0.16, 0.28, 0.26] as Vec3, // Deep forest-teal / slate trough
  litColor: [0.84, 0.81, 0.68] as Vec3,    // Warm sunlit parchment-cream crest
  rimStrength: 1.15,
  wispStrength: 1.0,
} as const;
