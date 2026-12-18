/**
 * The one interface both engines are driven through, so every experiment runs the same scene on each.
 * World positions are fp64; an adapter subtracts the origin given to world() before the engine (fp32) sees them.
 */
export type BodyOpts = {
  dynamic: boolean;
  friction?: number;                         // default 0.5
  damping?: number;                          // linear and angular, default 0
  rot?: [number, number, number, number];    // quaternion x, y, z, w
  vel?: [number, number, number];
  ccd?: boolean;                             // continuous collision
  noSleep?: boolean;
};

export interface Sim {
  readonly name: string;
  /** A fresh world (the old one freed) with gravity g down, simulated relative to the origin. */
  world(g: number, ox?: number, oy?: number, oz?: number): void;
  /** A terrain tile: n × n samples s apart from (x0, z0), h[z * n + x] world heights. Returns its handle. */
  addTile(x0: number, z0: number, n: number, s: number, h: Float64Array): number;
  removeTile(handle: number): void;
  /** Several tiles as one body (Jolt: a StaticCompoundShape, which its docs name as the way to rid seams of ghost collisions). */
  addTilesJoined?(tiles: { x0: number; z0: number; h: Float64Array }[], n: number, s: number): number;
  /** The land as one window that follows the player: added once, then replaced in place by moveWindow. */
  addWindow(x0: number, z0: number, n: number, s: number, h: Float64Array): number;
  moveWindow(handle: number, x0: number, z0: number, n: number, s: number, h: Float64Array): void;
  addBox(hx: number, hy: number, hz: number, x: number, y: number, z: number, o: BodyOpts): number;
  addSphere(r: number, x: number, y: number, z: number, o: BodyOpts): number;
  /** Holds body b at distance from the fixed point (ax, ay, az): a pendulum. */
  pendulum(b: number, ax: number, ay: number, az: number): void;
  pos(b: number, out: Float64Array): Float64Array;
  vel(b: number, out: Float64Array): Float64Array;
  step(dt: number): void;
  /** The height of the first thing under (x, y, z) within max, or NaN. */
  rayDown(x: number, y: number, z: number, max: number): number;
  save(): unknown;
  restore(s: unknown): void;
  /** Bytes of WASM memory in use (Jolt: allocated; Rapier: the heap's size, which only grows). */
  memory(): number;
}
