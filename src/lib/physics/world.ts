/**
 * The physics layer: a thin wrapper over Jolt (jolt-physics
 * 1.1.1, the single-threaded wasm-compat flavor) holding every decision docs/physics-evaluation.md measured.
 * ---------------------------------------------------------------------------
 * - Positions outside are world fp64; Jolt's are fp32, so the world is simulated relative to an origin near the
 *   player (rebase() moves it). 32 km out, absolute fp32 positions make a slow body creep 17 % wrong.
 * - The land is ONE height field that follows the player (setWindow): heights 16 bits a sample (8, the default, is
 *   up to 17 cm off on steep ground), replaced in place with SetShape so nothing at rest on it is disturbed, and no
 *   seam between tiles for a sliding box to catch on (10 cm bumps on separate tiles).
 * - Moving bodies: continuous collision (LinearCast: without it a fast small ball goes through the land) and the
 *   enhanced internal-edge removal (without it a rolling ball is thrown 0.4 m off its line by the land's triangles).
 * - The solver runs 20 velocity and 4 position passes: at the game's gravity (22 m/s²) the defaults (10, 2) let a
 *   stack of ten boxes fall over.
 * - A fixed 60 Hz step from an accumulator, at most three steps a frame; readInterpolated() blends the last two
 *   steps for drawing.
 * - Banners (cloth): soft bodies hung by their top row, stirred by the wind, torn by cuts; what is torn off falls as
 *   a soft body of its own.
 * Everything created with `new` on the Jolt module is destroyed here: the module's heap is a fixed 128 MB.
 */
import type Jolt from 'jolt-physics/wasm-compat';
import { lastIce, surfaceAt } from '../terrainMath';
import { EARTH, GROUND } from './ground';
import { railAt, railNear } from './rails';

/** railAt()'s out for a track's path joint. */
const RAIL_AT = new Float64Array(6);

export type JoltModule = typeof Jolt;

export const PHYS = {
  dt: 1 / 60,
  maxSteps: 3,
  velSteps: 20,
  posSteps: 4,
  /** The land's window: samples a side, m between them (the renderer's finest clipmap spacing), */
  windowN: 128,
  spacing: 0.5,
  /** … re-centred once the player is this far (m) from its middle, on a lattice of `snap` m: with a sampler 150 ms
   *  late and a hero at a sprint (8.6 m/s), everything within 20 m of the hero is on the window; */
  recenter: 6,
  snap: 4,
  /** … and a body within `edge` m of its rim is no longer the window's to hold. */
  edge: 2,
  /** The origin moves once the player is this far from it (m, across and up). */
  rebaseXZ: 2048,
  rebaseY: 512,
  /** A contact is a blow (world.contacts) at over this closing speed (m/s); at most `contactMax` of them a frame. */
  contactMin: 1,
  contactMax: 32,
} as const;

/**
 * What goes along the land is heard (rubs): going over `min` m/s; rolling while its point on the land slips under
 * `roll` of its going (a ball rolling true slips none, a crate pushed along all of it).
 */
export const RUB = { min: 0.4, roll: 0.35 };

/** Object layers. STATIC: the land, trunks, rocks that never moved. MOVING: dynamic bodies. ACTOR: the kinematic
 *  stand-ins of the hero, foes and beasts, which push MOVING bodies and banners and touch nothing else. CLOTH:
 *  hanging banners, which actors and MOVING bodies hold back (a gust lays one against its pole, a crate): the land
 *  and rays go through them. GHOST: what meets nothing (the hero's weight, PhysicsWorld.addWeight). WALKER: no body's:
 *  the walkers' queries, which meet MOVING bodies and the actors (other players' bodies: the walker's filter picks). */
export const LAYER = { STATIC: 0, MOVING: 1, ACTOR: 2, SENSOR: 3, CLOTH: 4, ROPE: 5, GHOST: 6, WALKER: 7 } as const;
const LAYERS = Object.keys(LAYER).length;
/**
 * Wheels (addWheels): each sprung down from its place by `low` to `high` m (a spring of `hz` Hz, damped `damp` of
 * critical), braked by up to `brake` N·m and held by the hand brake by up to `hand` N·m; met by a cylinder cast, its
 * edges rounded by `round` of its width. Held by the hand brake and going under `rest` m/s, its body is parked: held
 * where it stands till pushed along the land by more than `park` of its weight (joinPark).
 */
export const WHEEL = { low: 0.05, high: 0.2, hz: 4, damp: 0.7, brake: 1500, hand: 4000, round: 0.1, park: 0.7, rest: 0.2 };

type BodyKind = 'dynamic' | 'static' | 'actor' | 'sensor';
type Vec3T = readonly [number, number, number];
/** A compound's part (addCompound()). */
type Part = ({ box: Vec3T } | { ball: number } | { drum: readonly [number, number] }) & { at: Vec3T; turn?: readonly [number, number, number, number]; density?: number };

/** Loads the engine (its own chunk: nothing of it is fetched until this is called). */
export async function loadJolt(): Promise<JoltModule> {
  const init = (await import('jolt-physics/wasm-compat')).default;
  return init();
}

/** Where a window of n samples s apart should start so that (x, z) is at its middle, on the `snap` lattice. */
export function windowOrigin(x: number, z: number, n: number, s: number, snap: number, out: [number, number]): [number, number] {
  const half = (n - 1) * s / 2;
  out[0] = Math.round((x - half) / snap) * snap;
  out[1] = Math.round((z - half) / snap) * snap;
  return out;
}

const POSE = 7; // x, y, z, qx, qy, qz, qw

/** Banners: the cloth's weight (kg/m²), constraint passes a step, its points' radius (m: at 0 they fall through the
 *  land), velocity damping (1/s), the wind's drag on a face (kg/m³), how near a cut (m) faces tear with it, and how
 *  fast (m/s) a cut drags the cloth it tears through along its way. */
const CLOTH = { density: 0.3, passes: 3, radius: 0.03, damping: 0.1, drag: 0.6, tear: 0.2, tug: 1 } as const;
/** Where a banner vertex's position and velocity are in the engine's heap: 20 floats a vertex, position at 4,
 *  velocity at 8 (both in the body's frame, which sits at the banner's anchor); the plane it last met at 12 (its normal
 *  out of what it met, then its offset), the index of the shape it met at 16 (an int) and whether it touched anything in
 *  the last step at byte 68 (VTOUCH: 1 if it did, measured against the engine's SoftBodyManifold.HasContact). */
const VTX = 20, VPOS = 4, VVEL = 8, VPLANE = 12, VSHAPE = 16, VTOUCH = 68;
/** A soft body of a banner: which of the banner's faces it holds, those faces by its own vertices, the banner's point
 *  at each vertex, and where its vertices start in the engine's heap (in floats). */
type ClothPart = { body: Jolt.Body; faces: number[]; tri: Int32Array; pts: Int32Array; base: number };
/** A soft body the contact listener tells of (softs), by its body: a ball's handle, or a banner's and the part. */
type Soft = { ball: number; cloth?: undefined; part?: undefined } | { ball?: undefined; cloth: number; part: ClothPart };
/** A banner: nx × ny points s apart, its top row from its anchor (ax, ay, az) along (ux, uz); its faces (3 points
 *  each) and which of them still hold; the part that hangs and the part torn off; its points at the last two steps. */
type Cloth = {
  /** Its handle. */
  id: number;
  nx: number; ny: number; s: number; ax: number; ay: number; az: number; ux: number; uz: number;
  tri: Int32Array; live: Uint8Array; faces: number[]; hang: ClothPart | null; loose: ClothPart | null;
  prev: Float64Array; cur: Float64Array;
  /** Each point's place about the anchor as hung (x, y, z), and whether it is held there (1). */
  rest: Float32Array; pin: Uint8Array;
  /** What was torn off was put to sleep where the land's window left it (holdLoose). */
  parked: boolean;
};
/** Skinned cloth (addSkinned): its soft body, its faces (3 points each), which points are held on their skin, where its
 *  points start in the engine's heap (floats), its joints' matrices, where they start in the heap (floats) and their
 *  count, and a point's weight (kg). */
type Skinned = { body: Jolt.Body; mp: Jolt.SoftBodyMotionProperties; tri: Int32Array; held: Uint8Array; base: number; joint: Jolt.ArrayMat44; at: number; nj: number; mass: number };
/**
 * Cloth on a body (PhysicsWorld.addSkinned): each point's place at rest (3 numbers a point, in the frame the joints'
 * places at rest are given in), its faces (3 points each, wound to look away from what it hangs on: its back stops are
 * behind them), which points are held where their skin puts them (1), each joint's place at rest (3 numbers a joint: its
 * frame the shape's moved there), each point's joints and their weights (4 each, summing to 1, zeros last), how far each
 * point may stray from its skin (m) and come in behind it (a back stop: a ball of `round` m behind it along the cloth's
 * normal there, each its own), its weight (kg/m²), its bending's compliance, constraint passes a step and damping (1/s).
 */
export type SkinCut = {
  shape: Float32Array; faces: Int32Array; held: Uint8Array; rest: Float32Array; bone: Uint8Array; weight: Float32Array;
  reach: Float32Array; stop: Float32Array; round: Float32Array; density: number; bend: number; passes: number; damping: number;
};
/** The area of the triangle of points a, b, c of `p` (3 numbers a point). */
function triArea(p: ArrayLike<number>, a: number, b: number, c: number): number {
  const ex = p[3 * b] - p[3 * a], ey = p[3 * b + 1] - p[3 * a + 1], ez = p[3 * b + 2] - p[3 * a + 2];
  const fx = p[3 * c] - p[3 * a], fy = p[3 * c + 1] - p[3 * a + 1], fz = p[3 * c + 2] - p[3 * a + 2];
  return 0.5 * Math.hypot(ey * fz - ez * fy, ez * fx - ex * fz, ex * fy - ey * fx);
}
/** A soft ball (addBall): its body, its points' base in the engine's heap and how many, where it was made (its body's
 *  frame), its faces, its points at the last two steps (world m). */
type Ball = {
  body: Jolt.Body; base: number; n: number; ax: number; ay: number; az: number; faces: readonly number[]; prev: Float64Array; cur: Float64Array; roll: number; still: number;
  /** Its points' mean velocity after its last step (m/s), the bodies it touched in that step, and the step it last touched any (steps). */
  v: number[]; touch: number[]; at: number;
};
/**
 * A body's state as the engine held it (PhysicsWorld.saveBody): the origin then, Jolt's bytes, awake or not, its
 * wheels', and a dynamic one's pose at the step before (world m: drawn between the two).
 */
export type KeptBody = { readonly o: readonly [number, number, number]; readonly b: Uint8Array; readonly awake: boolean; readonly wheels?: Uint8Array; readonly prev?: Float64Array };
/** A ball's (saveBall): its body's, where it was made (its points' frame, world m), its count of steps held still, its points at the step before (world m). */
export type KeptBall = KeptBody & { readonly a: readonly [number, number, number]; readonly still: number; readonly was: Float64Array };
/** A banner's (saveCloth): where it hangs from (world m), which faces hold, its points at the last two steps (world m), its two parts', what was torn off put to sleep by the window or not. */
export type KeptCloth = { readonly a: readonly [number, number, number]; readonly live: Uint8Array; readonly prev: Float64Array; readonly cur: Float64Array; readonly hang: KeptBody | null; readonly loose: KeptBody | null; readonly parked: boolean };

/**
 * Jolt's state recorder over bytes kept here (docs/PHYSICS.md, "Kept as left"): what a body or joint writes of its
 * state (SaveState) and, read back, puts into one (RestoreState). A read past the bytes there are fails and reads zeros.
 */
class Tape {
  private r: Jolt.StateRecorderJS;
  private buf = new Uint8Array(4096);
  private n = 0;
  private at = 0;
  private failed = false;
  constructor(private J: JoltModule) {
    const r = this.r = new J.StateRecorderJS();
    r.WriteBytes = (p: number, k: number) => {
      if (this.n + k > this.buf.length) { const b = new Uint8Array(2 * (this.n + k)); b.set(this.buf.subarray(0, this.n)); this.buf = b; }
      this.buf.set(J.HEAPU8.subarray(p, p + k), this.n);
      this.n += k;
    };
    r.ReadBytes = (p: number, k: number) => {
      if (this.at + k > this.n) { this.failed = true; J.HEAPU8.fill(0, p, p + k); return; }
      J.HEAPU8.set(this.buf.subarray(this.at, this.at + k), p);
      this.at += k;
    };
    r.IsEOF = () => this.at >= this.n;
    r.IsFailed = () => this.failed;
  }

  /** What `save` writes. */
  write(save: (r: Jolt.StateRecorder) => void): Uint8Array {
    this.n = 0;
    save(this.r);
    return this.buf.slice(0, this.n);
  }

  /** `bytes` read back by `load`, the first three numbers (a body's place) moved by (dx, dy, dz) first. False: it read more or less than there was. */
  read(bytes: Uint8Array, load: (r: Jolt.StateRecorder) => void, dx = 0, dy = 0, dz = 0): boolean {
    if (bytes.length > this.buf.length) this.buf = new Uint8Array(2 * bytes.length);
    this.buf.set(bytes);
    this.n = bytes.length; this.at = 0; this.failed = false;
    if (dx || dy || dz) {
      const d = new DataView(this.buf.buffer);
      d.setFloat32(0, d.getFloat32(0, true) + dx, true); d.setFloat32(4, d.getFloat32(4, true) + dy, true); d.setFloat32(8, d.getFloat32(8, true) + dz, true);
    }
    load(this.r);
    return !this.failed && this.at === this.n;
  }

  dispose(): void { this.J.destroy(this.r); }
}
/**
 * A soft ball's skin: each of its points `radius` m round; its edges `stiff` (compliance, m/N: 0, leather does not
 * stretch), bending `bend` (floppy, so its gas holds it round); `passes` solver passes; `damping` /s, for the grass's
 * drag (the engine has no rolling resistance); put to sleep once its rolling resistance has held it still `rest` steps
 * running (gravity still moves it a little within each step: unslept, it would creep down a slope).
 */
const BALL = { radius: 0.02, stiff: 0, bend: 0.1, passes: 5, damping: 1, friction: 0.6, rest: 15 } as const;
/**
 * A slime's jelly (addSlime): its skin's edges' compliance (stretch and shear) and its bends', soft, so its volume holds
 * it up; `spoke`, the compliance of an edge from its middle point to each of its skin's (with none, a capsule walked
 * through it pushed its skin past its middle, the tetrahedra turned inside out and the solver blew up; with these, in
 * 12 settings measured, it never did); `passes`, the solver's per step (at 5 it blew up as often).
 */
const JELLY = { stiff: 1e-3, bend: 1, passes: 10, spoke: 3e-4 } as const;
/** A rope (addRope): its body, its points' base in the engine's heap and how many, where it was made (its body's
 *  frame), where its ends are held, whether its far end is loose, its points at the last two steps (world m). */
type Strand = { body: Jolt.Body; base: number; n: number; ax: number; ay: number; az: number; ends: Float64Array; loose: boolean; prev: Float64Array; cur: Float64Array; ground: Float64Array; still: number };
/** What a walker found where it walked (PhysicsWorld.walk). */
export type Walked = {
  /** Where its feet are now (world m). */
  x: number; y: number; z: number;
  /** What it stands on (a body's handle, or -1), its face's height under the walker's middle, and that face's slope
   *  (rise over run along x and along z). */
  floor: number; top: number; gx: number; gz: number;
  /** A face over it held it down. */
  ceiling: boolean;
  /** The faces too steep to stand on that it walked into or stands against, 3 numbers each: the body's handle and
   *  (nx, nz), level and unit, from the face to the walker. */
  walls: number[];
};
/** A walker (addWalker): the engine's character, the bodies it meets, how high it steps up and how far down it keeps
 *  to a floor, the cosine of its steepest slope, how high on it what touches it holds it up (on an edge, while its
 *  middle is within `reach` of it), its radius, whether it stood on something when it last walked, and the top it
 *  found then (its height, NaN for none, and where: under its middle), how high over it its feet rest there (on a
 *  slope, higher; on an edge, lower) and how that rest rises as it goes (the slope from what holds it up to its middle). */
type Walker = { ch: Jolt.CharacterVirtual; only: Jolt.BodyFilterJS; up: number; down: number; cos: number; rise: number; reach: number; r: number; on: boolean; top: number; x: number; z: number; rest: number; gx: number; gz: number };
/** How far under a walker held up by nothing it looks for the top it would come down on (m). */
const WALK_UNDER = 100;
/** How far a walker walks in a frame at most (m, level) unless told (walk's `reach`): the hero sprints 0.43 m in the
 *  longest frame (3 steps). */
const WALK_JUMP = 1;
/**
 * A rope: each point `radius` m round, `kg` a metre (hemp, 3 cm thick); `passes` solver passes, so its pieces hardly
 * stretch; `damping` /s, so a swing dies in a few seconds. It meets the land and ruins only.
 */
const ROPE = { radius: 0.02, kg: 0.6, passes: 10, damping: 2, friction: 0.8 } as const;

/** A sphere of unit radius as an icosahedron split `n` times (n = 1: 42 points, 80 faces), its faces wound outward. */
function icosphere(n: number): { pts: number[]; faces: number[] } {
  const t = (1 + Math.sqrt(5)) / 2, pts: number[] = [];
  const put = (x: number, y: number, z: number) => { const l = Math.hypot(x, y, z); pts.push(x / l, y / l, z / l); return pts.length / 3 - 1; };
  for (const [x, y, z] of [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]]) put(x, y, z);
  let faces = [0, 11, 5, 0, 5, 1, 0, 1, 7, 0, 7, 10, 0, 10, 11, 1, 5, 9, 5, 11, 4, 11, 10, 2, 10, 7, 6, 7, 1, 8, 3, 9, 4, 3, 4, 2, 3, 2, 6, 3, 6, 8, 3, 8, 9, 4, 9, 5, 2, 4, 11, 6, 2, 10, 8, 6, 7, 9, 8, 1];
  for (let k = 0; k < n; k++) {
    const mid = new Map<number, number>(), next: number[] = [];
    const m = (a: number, b: number) => {
      const key = a < b ? a * 65536 + b : b * 65536 + a;
      let i = mid.get(key);
      if (i === undefined) mid.set(key, i = put(pts[3 * a] + pts[3 * b], pts[3 * a + 1] + pts[3 * b + 1], pts[3 * a + 2] + pts[3 * b + 2]));
      return i;
    };
    for (let f = 0; f < faces.length; f += 3) {
      const a = faces[f], b = faces[f + 1], c = faces[f + 2], ab = m(a, b), bc = m(b, c), ca = m(c, a);
      next.push(a, ab, ca, b, bc, ab, c, ca, bc, ab, bc, ca);
    }
    faces = next;
  }
  return { pts, faces };
}

export class PhysicsWorld {
  private J: JoltModule;
  private jolt: Jolt.JoltInterface;
  private sys: Jolt.PhysicsSystem;
  private bi: Jolt.BodyInterface;
  private bodies: (Jolt.Body | null)[] = [];
  private kinds: BodyKind[] = [];
  /** A body's handle by its engine id (index and sequence), for the listener's removed contacts, which name only ids. */
  private byId = new Map<number, number>();
  /** What each sensor holds now (handles), kept by the listener. */
  private sensed = new Map<number, Set<number>>();
  private spare: number[] = [];
  // (a joint's handle is never given out twice: a body's removal takes its joints, and whoever still holds such a
  // handle must not find a later joint under it)
  /** `axis`: a hinge's or slider's world axis as joined (a gear's needs it); `on`: the joints a gear works through (it goes with them). */
  private joints = new Map<number, { c: Jolt.Constraint; a: number; b: number; axis?: [number, number, number]; on?: [number, number]; post?: number }>();
  private nextJoint = 0;
  private tables = new Map<number, Jolt.GroupFilterTable>();
  private nextTable = 1;
  private dyn: number[] = [];
  private prev = new Float64Array(64 * POSE);
  private cur = new Float64Array(64 * POSE);
  private acc = 0;
  /** How far between the last two steps the present is (0–1), for readInterpolated(). */
  alpha = 1;
  ox: number; oy: number; oz: number;
  // the land's window
  private win = -1;
  private winX = 0; private winZ = 0; private winN = 0; private winS = 0;
  private winH: Float32Array | null = null;
  /** The land's window's body (−1: none yet): what a contact with it met is the ground there (ground()). */
  get land(): number { return this.win; }
  /** The kind of ground at (x, z), where the window's land has slope `slope`, an index into GROUND (the session's; null: all earth), and its answer for each of the window's samples (−1: not asked yet). */
  groundOf: ((x: number, z: number, slope: number) => number) | null = null;
  private grounds = new Int8Array(0);
  /** The dynamic bodies that touched sand or mud in the last step, and its rolling resistance: noted in the engine's step (slip), put in before the next (drag). */
  private dragged = new Map<number, number>();
  /** Bodies with a rolling resistance of their own on any land (setRoll): the more of it and the ground's is taken. */
  private rolls = new Map<number, number>();
  /** Bodies that roll about their own y axis (a log along its length), not about the level line across their way. */
  private axled = new Set<number>();
  // scratch (made once)
  /** Each mutable compound's part numbers in the engine's order, and the number its next part gets. */
  private mutable = new Map<number, { ids: number[]; next: number }>();
  /** Bodies set on wheels (addWheels): the engine's vehicle on each, its step listener, its tyres' grip, its controller, the last input, its parking joint (−1: none). */
  private vehicles = new Map<number, { c: Jolt.VehicleConstraint; l: Jolt.VehicleConstraintStepListener; grip: Jolt.VehicleConstraintCallbacksJS; ctl: Jolt.WheeledVehicleController; last: [number, number, number]; park: number }>();
  private v: Jolt.Vec3; private w: Jolt.Vec3; private rv: Jolt.RVec3; private q: Jolt.Quat;
  /** The world's gravity, as a vector. */
  private g: Jolt.Vec3;
  private ray: Jolt.RRayCast; private raySet: Jolt.RayCastSettings; private rayHit: Jolt.CastRayClosestHitCollisionCollector;
  private bpMoving: Jolt.DefaultBroadPhaseLayerFilter; private olMoving: Jolt.DefaultObjectLayerFilter; private seen: Jolt.ObjectLayerPairFilterTable;
  private anyBody: Jolt.BodyFilter; private anyShape: Jolt.ShapeFilter;
  private listener: Jolt.ContactListenerJS;
  private softListener: Jolt.SoftBodyContactListenerJS;
  /** The body interface that takes no locks: the one to ask in the engine's step (the other waits for it, for ever). */
  private nl: Jolt.BodyInterface;
  /** The soft bodies the contact listener tells of, by their body's place in the heap. */
  private softs = new Map<number, Soft>();
  /** The bodies met in one listener call, by the index of their shape there (a handle each). */
  private softSeen: number[] = [];
  /** The steps taken (a ball's touches are a step's). */
  private steps = 0;
  /**
   * What the balls met in the last advance(), six numbers each: the ball's handle, the body's, where (world m) and how
   * fast they closed (m/s: the body's velocity less the ball's before the step, along the normal out of the body), each
   * a body the ball was not touching the step before, closing at PHYS.contactMin m/s or more.
   */
  readonly ballHits: number[] = [];
  /** The bodies a banner's touch on is told (clothTouches): the session's, what burns. */
  readonly hot = new Set<number>();
  /** What the banners touched of `hot` in the last advance(), three numbers each: the banner's handle, its point and the
   *  body's handle; each body once a step a banner. */
  readonly clothTouches: number[] = [];
  private tape: Tape;
  /**
   * The blows of the last advance(): per contact begun at a closing speed over PHYS.contactMin m/s, six numbers: the
   * two bodies' handles (−1: one not made here), where they met (x, y, z), and the speed at which they closed (m/s).
   * An actor's contacts are its own walk, and are not in it.
   */
  readonly contacts: number[] = [];
  /**
   * The blows on actors in the last advance(): per contact begun, six numbers: the actor's handle, the other body's,
   * where they met (x, y, z), and how fast the other's point there was coming at the actor (m/s, over PHYS.contactMin).
   */
  readonly blows: number[] = [];
  /** Each body touching the land in the last advance(): where it last touched (engine space) and the advance it did in. */
  private onLand = new Map<number, [number, number, number, number]>();
  /** Bodies touching each other, by pair (touched): where, the advance it was in, the one on top, the other. */
  private met = new Map<number, number[]>();
  private advances = 0;
  /** A body's velocity at a point (vAt's). */
  private pv = [0, 0, 0];
  /**
   * Whether actor `actor` meets moving body `other` (its handle, its speed in m/s), asked as the two first touch in a
   * step; null: an actor meets everything. (Called inside the step: it must not call back into the engine.)
   */
  admit: ((other: number, actor: number, speed: number) => boolean) | null = null;

  constructor(J: JoltModule, gravity: number, ox = 0, oy = 0, oz = 0) {
    this.J = J;
    this.ox = ox; this.oy = oy; this.oz = oz;
    const s = new J.JoltSettings();
    const table = () => {
      const t = new J.ObjectLayerPairFilterTable(LAYERS);
      t.EnableCollision(LAYER.STATIC, LAYER.MOVING);
      t.EnableCollision(LAYER.MOVING, LAYER.MOVING);
      t.EnableCollision(LAYER.ACTOR, LAYER.MOVING);
      t.EnableCollision(LAYER.SENSOR, LAYER.MOVING);
      t.EnableCollision(LAYER.SENSOR, LAYER.ACTOR);
      t.EnableCollision(LAYER.CLOTH, LAYER.ACTOR);
      t.EnableCollision(LAYER.WALKER, LAYER.MOVING);
      t.EnableCollision(LAYER.WALKER, LAYER.ACTOR);
      return t;
    };
    // (the queries' pairs leave banners out: a ray goes through one, and waking a box leaves one asleep)
    this.seen = table();
    const pair = table();
    pair.EnableCollision(LAYER.CLOTH, LAYER.MOVING);
    // (and ropes: they lie on the land and ruins, and push nothing)
    pair.EnableCollision(LAYER.ROPE, LAYER.STATIC);
    const bpStill = new J.BroadPhaseLayer(0), bpMove = new J.BroadPhaseLayer(1);
    const bp = new J.BroadPhaseLayerInterfaceTable(LAYERS, 2);
    bp.MapObjectToBroadPhaseLayer(LAYER.STATIC, bpStill);
    bp.MapObjectToBroadPhaseLayer(LAYER.MOVING, bpMove);
    bp.MapObjectToBroadPhaseLayer(LAYER.ACTOR, bpMove);
    bp.MapObjectToBroadPhaseLayer(LAYER.SENSOR, bpMove);
    bp.MapObjectToBroadPhaseLayer(LAYER.CLOTH, bpMove);
    bp.MapObjectToBroadPhaseLayer(LAYER.ROPE, bpMove);
    bp.MapObjectToBroadPhaseLayer(LAYER.GHOST, bpMove);
    bp.MapObjectToBroadPhaseLayer(LAYER.WALKER, bpMove);
    J.destroy(bpStill); J.destroy(bpMove);
    s.mObjectLayerPairFilter = pair;
    s.mBroadPhaseLayerInterface = bp;
    s.mObjectVsBroadPhaseLayerFilter = new J.ObjectVsBroadPhaseLayerFilterTable(s.mBroadPhaseLayerInterface, 2, s.mObjectLayerPairFilter, LAYERS);
    this.jolt = new J.JoltInterface(s);
    J.destroy(s);
    this.sys = this.jolt.GetPhysicsSystem();
    this.bi = this.sys.GetBodyInterface();
    const ps = this.sys.GetPhysicsSettings();
    ps.mNumVelocitySteps = PHYS.velSteps;
    ps.mNumPositionSteps = PHYS.posSteps;
    this.sys.SetPhysicsSettings(ps);
    this.v = new J.Vec3(0, 0, 0); this.w = new J.Vec3(0, 0, 0); this.rv = new J.RVec3(0, 0, 0); this.q = new J.Quat(0, 0, 0, 1);
    this.g = new J.Vec3(0, 0, 0);
    this.ray = new J.RRayCast();
    this.raySet = new J.RayCastSettings();
    this.rayHit = new J.CastRayClosestHitCollisionCollector();
    this.bpMoving = new J.DefaultBroadPhaseLayerFilter(this.jolt.GetObjectVsBroadPhaseLayerFilter(), LAYER.MOVING);
    this.olMoving = new J.DefaultObjectLayerFilter(this.seen, LAYER.MOVING);
    this.anyBody = new J.BodyFilter();
    this.anyShape = new J.ShapeFilter();
    this.setGravity(gravity);
    this.tape = new Tape(J);
    // (called inside the engine's step: it only notes numbers, and never calls back into the engine)
    const L = this.listener = new J.ContactListenerJS();
    L.OnContactValidate = (p1: number, p2: number, off: number, cr: number) => {
      const yes = J.ValidateResult_AcceptAllContactsForThisBodyPair;
      if (!this.admit) return yes;
      const b1 = J.wrapPointer(p1, J.Body), b2 = J.wrapPointer(p2, J.Body), h1 = b1.GetUserData() - 1, h2 = b2.GetUserData() - 1;
      if (this.kinds[h1] === 'sensor' || this.kinds[h2] === 'sensor') return yes;
      const a1 = this.kinds[h1] === 'actor';
      if (!a1 && this.kinds[h2] !== 'actor') return yes;
      // (the speed of the other's point that touches: a crate turning in place strikes with its corner)
      const r = J.wrapPointer(cr, J.CollideShapeResult), o = J.wrapPointer(off, J.RVec3), p = a1 ? r.mContactPointOn2 : r.mContactPointOn1;
      const v = this.vAt(a1 ? b2 : b1, o.GetX() + p.GetX(), o.GetY() + p.GetY(), o.GetZ() + p.GetZ());
      return this.admit(a1 ? h2 : h1, a1 ? h1 : h2, Math.hypot(v[0], v[1], v[2])) ? yes : J.ValidateResult_RejectAllContactsForThisBodyPair;
    };
    L.OnContactPersisted = (p1: number, p2: number, pm: number, ps: number) => this.slip(p1, p2, pm, ps);
    L.OnContactRemoved = (pp: number) => {
      const p = J.wrapPointer(pp, J.SubShapeIDPair);
      const h1 = this.byId.get(p.GetBody1ID().GetIndexAndSequenceNumber()), h2 = this.byId.get(p.GetBody2ID().GetIndexAndSequenceNumber());
      if (h1 === undefined || h2 === undefined) return;
      this.sensed.get(h1)?.delete(h2);
      this.sensed.get(h2)?.delete(h1);
    };
    L.OnContactAdded = (p1: number, p2: number, pm: number, ps: number) => {
      this.slip(p1, p2, pm, ps);
      const b1 = J.wrapPointer(p1, J.Body), b2 = J.wrapPointer(p2, J.Body), m = J.wrapPointer(pm, J.ContactManifold);
      const h1 = b1.GetUserData() - 1, h2 = b2.GetUserData() - 1, a1 = this.kinds[h1] === 'actor', a2 = this.kinds[h2] === 'actor';
      const s1 = this.sensed.get(h1), s2 = this.sensed.get(h2);
      if (s1 || s2) { s1?.add(h2); s2?.add(h1); return; }
      const out = a1 || a2 ? this.blows : this.contacts;
      if ((a1 && a2) || out.length >= PHYS.contactMax * 6) return;
      const p = m.GetWorldSpaceContactPointOn1(0), px = p.GetX(), py = p.GetY(), pz = p.GetZ(), n = m.mWorldSpaceNormal;
      // (each body's velocity at the point along the normal, which points from body 1 to body 2)
      const along = (b: Jolt.Body) => { const v = this.vAt(b, px, py, pz); return v[0] * n.GetX() + v[1] * n.GetY() + v[2] * n.GetZ(); };
      // (on an actor: the other's coming at it alone; the actor's own walk into it is no blow)
      const speed = a1 ? -along(b2) : a2 ? along(b1) : along(b1) - along(b2);
      if (speed <= PHYS.contactMin) return;
      if (a2) out.push(h2, h1); else out.push(h1, h2);
      out.push(px + this.ox, py + this.oy, pz + this.oz, speed);
    };
    this.sys.SetContactListener(L);
    // (the soft bodies' contacts, as the engine finds them in its step: a ball's meetings, a banner's touch on what burns)
    this.nl = this.sys.GetBodyInterfaceNoLock();
    const S = this.softListener = new J.SoftBodyContactListenerJS();
    S.OnSoftBodyContactValidate = () => J.SoftBodyValidateResult_AcceptContact;
    S.OnSoftBodyContactAdded = (pb: number, pm: number) => this.softTouched(pb, pm);
    this.sys.SetSoftBodyContactListener(S);
  }

  /**
   * The engine's word, in its step, that soft body `pb` touches something (`pm` its manifold): a ball's meeting with a
   * body it was not touching the step before into ballHits, closing at PHYS.contactMin m/s or more; a banner's point on
   * a hot body into clothTouches. Each vertex's touch is read from the heap (VTOUCH); the body it touched is asked of the
   * engine once a body a call, of the body interface that takes no locks.
   * shortcut: the engine's wrapper of each vertex asked about is kept by the binding (one per vertex place in the heap,
   * the first touching a body); clear J.getCache(J.SoftBodyVertex) if a long game's heap shows them.
   */
  private softTouched(pb: number, pm: number): void {
    const o = this.softs.get(pb);
    if (!o || (o.cloth !== undefined && !this.hot.size)) return;
    const J = this.J, U8 = J.HEAPU8, I32 = J.HEAP32, F = J.HEAPF32, man = J.wrapPointer(pm, J.SoftBodyManifold), seen = this.softSeen;
    seen.length = 0;
    const bodyAt = (q: number) => {
      const k = I32[(q >> 2) + VSHAPE];
      return seen[k] ??= this.nl.GetUserData(man.GetContactBodyID(J.wrapPointer(q, J.SoftBodyVertex))) - 1;
    };
    if (o.cloth !== undefined) {
      const { part } = o, told = new Set<number>();
      for (let m = 0; m < part.pts.length; m++) {
        const q = 4 * (part.base + VTX * m);
        if (!U8[q + VTOUCH]) continue;
        const h = bodyAt(q);
        if (this.hot.has(h) && !told.has(h)) { told.add(h); this.clothTouches.push(o.cloth, part.pts[m], h); }
      }
      return;
    }
    const ball = this.balls[o.ball]!, now: number[] = [];
    for (let m = 0; m < ball.n; m++) {
      const q = 4 * (ball.base + VTX * m);
      if (!U8[q + VTOUCH]) continue;
      const k = I32[(q >> 2) + VSHAPE], fresh = seen[k] === undefined, h = bodyAt(q);
      if (!fresh || h < 0) continue;
      now.push(h);
      if (ball.touch.includes(h)) continue;
      // (closing: the body's velocity less the ball's before the step, along the plane's normal, out of the body)
      const v = this.nl.GetLinearVelocity(man.GetContactBodyID(J.wrapPointer(q, J.SoftBodyVertex))), f = (q >> 2) + VPLANE;
      const close = (v.GetX() - ball.v[0]) * F[f] + (v.GetY() - ball.v[1]) * F[f + 1] + (v.GetZ() - ball.v[2]) * F[f + 2];
      if (close < PHYS.contactMin) continue;
      const p = (q >> 2) + VPOS;
      this.ballHits.push(o.ball, h, F[p] + ball.ax, F[p + 1] + ball.ay, F[p + 2] + ball.az, close);
    }
    ball.touch = now;
    ball.at = this.steps;
  }

  /**
   * A contact (in the engine's step) with the land grips as the ground there does: its friction the ground's (ice
   * slips, snow nearly so); on sand or mud the other body's rolling is slowed before the next step (drag).
   */
  private slip(p1: number, p2: number, pm: number, ps: number): void {
    const J = this.J, win = this.win + 1, u1 = J.wrapPointer(p1, J.Body).GetUserData(), u2 = J.wrapPointer(p2, J.Body).GetUserData();
    if (this.win < 0 || (u1 !== win && u2 !== win)) { this.touched(u1 - 1, u2 - 1, pm); return; }
    if (!this.groundOf) return;
    const p = J.wrapPointer(pm, J.ContactManifold).GetWorldSpaceContactPointOn1(0), g = GROUND[this.ground(p.GetX() + this.ox, p.GetZ() + this.oz)];
    if (g.friction !== GROUND[EARTH].friction) J.wrapPointer(ps, J.ContactSettings).mCombinedFriction = g.friction;
    const h = (u1 === win ? u2 : u1) - 1, roll = Math.max(g.roll, this.rolls.get(h) ?? 0);
    let at = this.onLand.get(h);
    if (!at) this.onLand.set(h, at = [0, 0, 0, 0]);
    at[0] = p.GetX(); at[1] = p.GetY(); at[2] = p.GetZ(); at[3] = this.advances;
    if (roll > 0 && this.kinds[h] === 'dynamic') this.dragged.set(h, roll);
  }

  /**
   * Two bodies touching in a step, neither the land: kept for rubs when either moves (a dynamic body), neither being an
   * actor or a sensor; the one on top first (the normal points from body 1 to body 2).
   */
  private touched(h1: number, h2: number, pm: number): void {
    const k1 = this.kinds[h1], k2 = this.kinds[h2];
    if ((k1 !== 'dynamic' && k2 !== 'dynamic') || k1 === 'actor' || k2 === 'actor' || k1 === 'sensor' || k2 === 'sensor') return;
    const m = this.J.wrapPointer(pm, this.J.ContactManifold), p = m.GetWorldSpaceContactPointOn1(0), key = Math.min(h1, h2) * 2 ** 20 + Math.max(h1, h2);
    let at = this.met.get(key);
    if (!at) this.met.set(key, at = [0, 0, 0, 0, 0, 0]);
    const up = m.mWorldSpaceNormal.GetY() > 0;
    at[0] = p.GetX(); at[1] = p.GetY(); at[2] = p.GetZ(); at[3] = this.advances; at[4] = up ? h2 : h1; at[5] = up ? h1 : h2;
  }

  /**
   * Body h rolls on any land with rolling resistance c at least (as GROUND's roll: a stone is not round); `own`: about
   * its own y axis (a log along its length) rather than the level line across its way.
   */
  setRoll(h: number, c: number, own = false): void {
    this.rolls.set(h, c);
    if (own) this.axled.add(h);
  }

  /** The kind of ground at (x, z), an index into GROUND: the window's nearest sample's (asked of groundOf once a window); earth outside the window or with no groundOf. */
  ground(x: number, z: number): number {
    if (!this.groundOf || this.win < 0) return EARTH;
    const n = this.winN, s = this.winS, i = Math.round((x - this.winX) / s), k = Math.round((z - this.winZ) / s);
    if (i < 0 || k < 0 || i >= n || k >= n) return EARTH;
    let g = this.grounds[k * n + i];
    if (g >= 0) return g;
    // (the slope from the window's own heights about the sample: what bodies meet, and four elevations fewer)
    const h = this.winH!, i0 = Math.max(i - 1, 0), i1 = Math.min(i + 1, n - 1), k0 = Math.max(k - 1, 0), k1 = Math.min(k + 1, n - 1);
    const slope = Math.hypot((h[k * n + i1] - h[k * n + i0]) / ((i1 - i0) * s), (h[k1 * n + i] - h[k0 * n + i]) / ((k1 - k0) * s));
    return this.grounds[k * n + i] = this.groundOf(this.winX + i * s, this.winZ + k * s, slope);
  }

  /**
   * Each body that touched sand or mud in the last step rolls slower: its rolling (its turning about the level axis
   * across the way it goes) loses what rolling resistance takes, enough to slow its rim by the ground's `roll` × g a
   * second when it rolls true (the engine has no rolling friction). A wheel still topples and a top still spins; one
   * barely moving stops rolling. One that rolls about its own axis (setRoll's `own`: a log) loses its turning about that
   * axis alone, as much: taken off the level line, a long body's turning can gain energy, not lose it (a felled birch's
   * log, 13.6 m long and 0.16 m round, falling free off its stump onto level ground: 137 J/kg as it came down, then up to
   * 318; off its own axis never more, and still at 8.6 s, at 14.4 with none: tests/physicsFelled.test.ts).
   */
  private drag(): void {
    const g = -this.g.GetY();
    for (const [h, c] of this.dragged) {
      const b = this.bodies[h];
      if (!b || !b.IsActive()) continue;
      if (this.axled.has(h)) { this.dragAxle(b, c * g); continue; }
      const v = b.GetLinearVelocity(), vx = v.GetX(), vz = v.GetZ(), s = Math.hypot(vx, vz);
      if (s < 1e-3) continue;
      const w = b.GetAngularVelocity(), k = Math.min(1, c * g * PHYS.dt / s) * (w.GetX() * vz - w.GetZ() * vx) / (s * s);
      this.v.Set(w.GetX() - k * vz, w.GetY(), w.GetZ() + k * vx);
      this.bi.SetAngularVelocity(b.GetID(), this.v);
    }
    this.dragged.clear();
  }

  /** Body b, rolling about its own y axis, slowed by rolling resistance `a` (m/s² at its rim when it rolls true). */
  private dragAxle(b: Jolt.Body, a: number): void {
    const q = b.GetRotation(), qx = q.GetX(), qy = q.GetY(), qz = q.GetZ(), qw = q.GetW();
    const ux = 2 * (qx * qy - qw * qz), uy = 1 - 2 * (qx * qx + qz * qz), uz = 2 * (qy * qz + qw * qx);
    const v = b.GetLinearVelocity(), w = b.GetAngularVelocity();
    // (its speed across its axis: rolling true, its turning about the axis times its radius)
    const va = v.GetX() * ux + v.GetY() * uy + v.GetZ() * uz;
    const s = Math.hypot(v.GetX() - va * ux, v.GetY() - va * uy, v.GetZ() - va * uz);
    const wa = w.GetX() * ux + w.GetY() * uy + w.GetZ() * uz, k = wa * Math.min(1, (a * PHYS.dt) / Math.max(s, 1e-3));
    this.v.Set(w.GetX() - k * ux, w.GetY() - k * uy, w.GetZ() - k * uz);
    this.bi.SetAngularVelocity(b.GetID(), this.v);
  }

  /** b's velocity at the engine-space point (x, y, z), v + ω × r, in pv. */
  private vAt(b: Jolt.Body, x: number, y: number, z: number): number[] {
    const v = b.GetLinearVelocity(), w = b.GetAngularVelocity(), c = b.GetCenterOfMassPosition(), o = this.pv;
    const rx = x - c.GetX(), ry = y - c.GetY(), rz = z - c.GetZ();
    o[0] = v.GetX() + w.GetY() * rz - w.GetZ() * ry; o[1] = v.GetY() + w.GetZ() * rx - w.GetX() * rz; o[2] = v.GetZ() + w.GetX() * ry - w.GetY() * rx;
    return o;
  }

  /** Frees the bodies, the scratch objects and the engine's world. The instance is dead after this. */
  dispose(): void {
    const J = this.J;
    for (let h = 0; h < this.bodies.length; h++) if (this.bodies[h]) this.remove(h);
    for (let c = 0; c < this.cloths.length; c++) this.removeCloth(c);
    for (let b = 0; b < this.balls.length; b++) this.removeBall(b);
    for (let r = 0; r < this.strands.length; r++) this.removeRope(r);
    for (let c = 0; c < this.skins.length; c++) this.removeSkinned(c);
    if (this.c4) J.destroy(this.c4);
    if (this.solid) J.destroy(this.solid);
    for (const k of this.walkers) { J.destroy(k.ch); J.destroy(k.only); }
    if (this.walkBp) for (const o of [this.walkBp, this.walkOl!, ...this.walkV]) J.destroy(o);
    for (const k of [...this.tables.keys()]) this.dropTable(k);
    for (const by of this.hulls.values()) for (const s of by.values()) s.Release();
    this.hulls.clear();
    for (const o of [this.v, this.w, this.rv, this.q, this.g, this.ray, this.raySet, this.rayHit, this.bpMoving, this.olMoving, this.seen, this.anyBody, this.anyShape]) J.destroy(o);
    J.destroy(this.jolt);
    J.destroy(this.listener);
    J.destroy(this.softListener);
    this.softs.clear();
    this.tape.dispose();
  }

  // ---- bodies -----------------------------------------------------------------------------------------------
  private add(shape: Jolt.Shape, x: number, y: number, z: number, qx: number, qy: number, qz: number, qw: number, kind: BodyKind, turnDamping = 0.05, group?: Jolt.CollisionGroup, ghost = false): number {
    const J = this.J;
    this.rv.Set(x - this.ox, y - this.oy, z - this.oz);
    this.q.Set(qx, qy, qz, qw);
    const type = kind === 'dynamic' ? J.EMotionType_Dynamic : kind === 'actor' || kind === 'sensor' ? J.EMotionType_Kinematic : J.EMotionType_Static;
    const layer = ghost ? LAYER.GHOST : kind === 'dynamic' ? LAYER.MOVING : kind === 'actor' ? LAYER.ACTOR : kind === 'sensor' ? LAYER.SENSOR : LAYER.STATIC;
    const cs = new J.BodyCreationSettings(shape, this.rv, this.q, type, layer);
    if (kind === 'sensor') {
      // (kinematic and never asleep: a sensor that sleeps, or is static, feels only bodies awake; this one feels a crate at rest, and the actors)
      cs.mIsSensor = true;
      cs.mCollideKinematicVsNonDynamic = true;
      cs.mAllowSleeping = false;
    }
    cs.mFriction = 0.5;
    cs.mRestitution = 0;
    if (kind === 'dynamic') {
      cs.mLinearDamping = 0.05;
      cs.mAngularDamping = turnDamping;
      cs.mMotionQuality = J.EMotionQuality_LinearCast;
      cs.mEnhancedInternalEdgeRemoval = true;
    }
    if (group) cs.mCollisionGroup = group;
    const body = this.bi.CreateBody(cs);
    J.destroy(cs);
    const h = this.spare.length ? this.spare.pop()! : this.bodies.length;
    body.SetUserData(h + 1);
    this.bi.AddBody(body.GetID(), kind === 'static' ? J.EActivation_DontActivate : J.EActivation_Activate);
    this.bodies[h] = body;
    this.kinds[h] = kind;
    this.byId.set(body.GetID().GetIndexAndSequenceNumber(), h);
    if (kind === 'sensor') this.sensed.set(h, new Set());
    if (kind === 'dynamic') {
      this.dyn.push(h);
      if ((h + 1) * POSE > this.cur.length) {
        const grow = (a: Float64Array) => { const b = new Float64Array(a.length * 2); b.set(a); return b; };
        this.prev = grow(this.prev); this.cur = grow(this.cur);
      }
      const o = h * POSE;
      this.cur[o] = x; this.cur[o + 1] = y; this.cur[o + 2] = z; this.cur[o + 3] = qx; this.cur[o + 4] = qy; this.cur[o + 5] = qz; this.cur[o + 6] = qw;
      this.prev.set(this.cur.subarray(o, o + POSE), o);
    }
    return h;
  }

  addBox(hx: number, hy: number, hz: number, x: number, y: number, z: number, kind: BodyKind = 'dynamic', qx = 0, qy = 0, qz = 0, qw = 1): number {
    this.v.Set(hx, hy, hz);
    return this.add(new this.J.BoxShape(this.v, Math.min(0.05, 0.2 * Math.min(hx, hy, hz)), undefined), x, y, z, qx, qy, qz, qw, kind);
  }

  /**
   * A box that holds nothing up and feels what is in it (touching()): moving bodies, awake or at rest, and actors.
   * Its contacts are not in `contacts` nor `blows`.
   */
  addSensor(hx: number, hy: number, hz: number, x: number, y: number, z: number, qx = 0, qy = 0, qz = 0, qw = 1): number {
    this.v.Set(hx, hy, hz);
    return this.add(new this.J.BoxShape(this.v, 0, undefined), x, y, z, qx, qy, qz, qw, 'sensor');
  }

  /** The handles of what sensor h holds now (as of the last step). */
  touching(h: number): ReadonlySet<number> { return this.sensed.get(h)!; }

  /**
   * The bodies lying against h where it is now (not as of the last step): every other one whose shape comes within
   * `gap` m of its shape, with the least gap (negative: into it). Not sensors nor actors, which hold nothing up.
   */
  against(h: number, gap: number): Map<number, number> {
    const J = this.J, b = this.bodies[h]!, out = new Map<number, number>();
    const set = new J.CollideShapeSettings(), hits = new J.CollideShapeAllHitCollisionCollector(), only = new J.BodyFilterJS();
    set.mMaxSeparationDistance = gap;
    only.ShouldCollide = () => true;
    only.ShouldCollideLocked = (p: number) => {
      const o = J.wrapPointer(p, J.Body).GetUserData() - 1;
      return o !== h && this.kinds[o] !== 'sensor' && this.kinds[o] !== 'actor';
    };
    this.v.Set(1, 1, 1); this.rv.Set(0, 0, 0);
    this.sys.GetNarrowPhaseQuery().CollideShape(b.GetShape(), this.v, b.GetCenterOfMassTransform(), set, this.rv, hits, this.bpMoving, this.olMoving, only, this.anyShape);
    for (let i = 0, n = hits.mHits.size(); i < n; i++) {
      const r = hits.mHits.at(i), o = this.byId.get(r.mBodyID2.GetIndexAndSequenceNumber());
      if (o !== undefined) out.set(o, Math.min(out.get(o) ?? Infinity, -r.mPenetrationDepth));
    }
    for (const o of [set, hits, only]) J.destroy(o);
    return out;
  }

  addSphere(r: number, x: number, y: number, z: number, kind: BodyKind = 'dynamic'): number {
    return this.add(new this.J.SphereShape(r, undefined), x, y, z, 0, 0, 0, 1, kind);
  }

  /**
   * A weight of `kg` at (x, y, z) that meets nothing (a ball of 1000 kg/m³ on the GHOST layer): it falls, and pulls on
   * what it is joined to (the hero's weight on what gives under them). Never asleep, its speed not eased.
   */
  addWeight(kg: number, x: number, y: number, z: number): number {
    const h = this.add(new this.J.SphereShape(Math.cbrt((3 * kg) / (4 * Math.PI * 1000)), undefined), x, y, z, 0, 0, 0, 1, 'dynamic', 0, undefined, true);
    this.setDamping(h, 0, 0);
    this.allowSleep(h, false);
    return h;
  }

  /** A cylinder about its own y axis (upright: a trunk; turned: a wheel): (x, y, z) its middle. */
  addCylinder(halfHeight: number, radius: number, x: number, y: number, z: number, kind: BodyKind = 'static', qx = 0, qy = 0, qz = 0, qw = 1, turnDamping = 0.05): number {
    return this.add(new this.J.CylinderShape(halfHeight, radius, Math.min(0.05, 0.5 * radius, 0.5 * halfHeight), undefined), x, y, z, qx, qy, qz, qw, kind, turnDamping);
  }

  /**
   * The convex hull of `points` (x, y, z triples about the body's origin): a rock. `turnDamping` (1/s) slows its rolling;
   * `density` kg/m³; `com`, its centre of mass about its origin where not the hull's own (the engine's offset centre of
   * mass: its mass and its turning as before, but about that point).
   */
  addHull(points: Float32Array, x: number, y: number, z: number, qx: number, qy: number, qz: number, qw: number, kind: BodyKind = 'dynamic', turnDamping = 0.05, density = 1000, com?: readonly [number, number, number]): number {
    const s = this.makeHull(points, density), h = this.add(this.centred(s, com), x, y, z, qx, qy, qz, qw, kind, turnDamping);
    s.Release(); // (the body holds its own reference)
    return h;
  }

  /** The hulls bodies are scaled from (addScaledHull), by their points (the same array each time), then density. */
  private hulls = new Map<Float32Array, Map<number, Jolt.Shape>>();

  /**
   * As addHull, of the hull of `unit` scaled by (sx, sy, sz) along its own axes: the engine's scaled shape over one
   * hull of `unit` and `density`, built the first time and kept till dispose (a rock's kind's: rocks.ts rockShape), so
   * a body costs no hull building. The same body as addHull's of the scaled points: these hulls have no convex radius
   * to scale; only the hull builder's 1 mm tolerance is scaled with it (docs/PHYSICS.md "Rocks' hulls").
   */
  addScaledHull(unit: Float32Array, sx: number, sy: number, sz: number, x: number, y: number, z: number, qx: number, qy: number, qz: number, qw: number, kind: BodyKind = 'dynamic', turnDamping = 0.05, density = 1000, com?: readonly [number, number, number]): number {
    let by = this.hulls.get(unit), s = by?.get(density);
    if (!s) {
      s = this.makeHull(unit, density);
      if (!by) this.hulls.set(unit, (by = new Map()));
      by.set(density, s);
    }
    this.v.Set(sx, sy, sz);
    return this.add(this.centred(new this.J.ScaledShape(s, this.v), com), x, y, z, qx, qy, qz, qw, kind, turnDamping);
  }

  /** The convex hull of `points` (about its origin), `density` kg/m³, holding a reference: Release() it after. */
  private makeHull(points: Float32Array, density = 1000): Jolt.Shape {
    const J = this.J, st = new J.ConvexHullShapeSettings();
    st.mDensity = density;
    for (let i = 0; i < points.length; i += 3) { this.v.Set(points[i], points[i + 1], points[i + 2]); st.mPoints.push_back(this.v); }
    const res = st.Create();
    if (res.HasError()) { const msg = res.GetError().c_str(); J.destroy(st); throw new Error(`hull: ${msg}`); }
    const s = res.Get();
    s.AddRef();
    J.destroy(st); // (it held a reference to the shape it made)
    return s;
  }

  /** `shape` with its centre of mass at `com` (about its origin; the engine's offset centre of mass), or as it is. */
  private centred(shape: Jolt.Shape, com?: Vec3T): Jolt.Shape {
    if (!com) return shape;
    const c = shape.GetCenterOfMass();
    this.w.Set(com[0] - c.GetX(), com[1] - c.GetY(), com[2] - c.GetZ());
    return new this.J.OffsetCenterOfMassShape(shape, this.w);
  }

  /** Whether the engine may put body h to sleep (set only when it changes: allowing it restarts the sleep timer). */
  allowSleep(h: number, on: boolean): void {
    const b = this.bodies[h]!;
    if (b.GetAllowSleeping() !== on) b.SetAllowSleeping(on);
  }

  /** Body h's centre of mass (world). */
  centre(h: number): [number, number, number] {
    const p = this.bodies[h]!.GetCenterOfMassPosition();
    return [p.GetX() + this.ox, p.GetY() + this.oy, p.GetZ() + this.oz];
  }

  /**
   * One rigid body of several parts (a trebuchet's arm, a sledge): each a box (half extents), a ball (radius) or a drum
   * (a cylinder about its own y: half height, radius), placed at `at` about the body's origin and turned by `turn`, of
   * `density` kg/m³ (1000 if left out). Its mass and centre of mass are the parts'; read() gives its origin, not the
   * centre.
   */
  addCompound(parts: readonly Part[], x: number, y: number, z: number, qx = 0, qy = 0, qz = 0, qw = 1, kind: BodyKind = 'dynamic', turnDamping = 0.05): number {
    if (!parts.length) throw new Error('compound: no parts');
    const J = this.J, st = new J.StaticCompoundShapeSettings();
    return this.addParts(st, parts, x, y, z, qx, qy, qz, qw, kind, turnDamping);
  }

  /**
   * A compound (as addCompound) whose parts can be put on (addPart) and taken off (dropPart) while it is in play.
   * Its parts are numbered 0, 1, … in the order given; one put on later gets the next number.
   */
  addMutable(parts: readonly Part[], x: number, y: number, z: number, qx = 0, qy = 0, qz = 0, qw = 1, kind: BodyKind = 'dynamic', turnDamping = 0.05): number {
    if (!parts.length) throw new Error('compound: no parts');
    const h = this.addParts(new this.J.MutableCompoundShapeSettings(), parts, x, y, z, qx, qy, qz, qw, kind, turnDamping);
    this.mutable.set(h, { ids: parts.map((_, i) => i), next: parts.length });
    return h;
  }

  /** The numbers of the parts mutable compound h holds, in the engine's order. */
  partsOf(h: number): number[] { return [...this.mutable.get(h)!.ids]; }

  /** Puts part p on mutable compound h (`at` in its body's frame, as addMutable's): its mass and centre of mass follow, the body stays where it is. Not while a joint holds it. Returns the part's number. */
  addPart(h: number, p: Part): number {
    this.unheld(h);
    const J = this.J, m = this.mutable.get(h)!, sh = J.castObject(this.bodies[h]!.GetShape(), J.MutableCompoundShape);
    const c = sh.GetCenterOfMass(), cx = c.GetX(), cy = c.GetY(), cz = c.GetZ();
    const st = this.partSettings(p), res = st.Create();
    if (res.HasError()) { const msg = res.GetError().c_str(); J.destroy(st); throw new Error(`part: ${msg}`); }
    const t = p.turn ?? [0, 0, 0, 1];
    this.v.Set(p.at[0], p.at[1], p.at[2]); this.q.Set(t[0], t[1], t[2], t[3]);
    sh.AddShape(this.v, this.q, res.Get(), 0);
    J.destroy(st);
    this.reshaped(h, sh, cx, cy, cz);
    m.ids.push(m.next);
    return m.next++;
  }

  /** Takes part `id` off mutable compound h: its mass and centre of mass follow, the body and its other parts stay where they are. Not its last part, nor while a joint holds it. */
  dropPart(h: number, id: number): void {
    const J = this.J, m = this.mutable.get(h)!, i = m.ids.indexOf(id);
    if (i < 0) throw new Error(`no part ${id}`);
    if (m.ids.length === 1) throw new Error('a compound keeps one part at least');
    this.unheld(h);
    const sh = J.castObject(this.bodies[h]!.GetShape(), J.MutableCompoundShape);
    const c = sh.GetCenterOfMass(), cx = c.GetX(), cy = c.GetY(), cz = c.GetZ();
    sh.RemoveShape(i);
    m.ids.splice(i, 1);
    this.reshaped(h, sh, cx, cy, cz);
  }

  /**
   * The engine's joints hold to a body's centre of mass, and this build of it cannot tell a joint that the centre has
   * moved: so a body changes its parts only while no joint holds it (unjoin, change it, join again).
   */
  private unheld(h: number): void {
    for (const o of this.joints.values()) if (o.a === h || o.b === h) throw new Error('a body held by a joint keeps its parts: unjoin it first');
  }

  /** After a mutable compound's parts changed: its centre of mass found again, and the engine told (keeping the body where it was, its mass and turning weight anew). */
  private reshaped(h: number, sh: Jolt.MutableCompoundShape, cx: number, cy: number, cz: number): void {
    sh.AdjustCenterOfMass();
    this.v.Set(cx, cy, cz);
    this.bi.NotifyShapeChanged(this.bodies[h]!.GetID(), this.v, true, this.kinds[h] === 'dynamic' ? this.J.EActivation_Activate : this.J.EActivation_DontActivate);
  }

  /** The engine's settings for a compound's part (a box with rounded edges, a drum, a ball), at its density. */
  private partSettings(p: Part): Jolt.ConvexShapeSettings {
    const J = this.J, r = 'box' in p ? Math.min(0.05, 0.2 * Math.min(...p.box)) : 'drum' in p ? Math.min(0.05, 0.5 * p.drum[1], 0.5 * p.drum[0]) : 0;
    if ('box' in p) this.v.Set(p.box[0], p.box[1], p.box[2]);
    const s: Jolt.ConvexShapeSettings = 'box' in p ? new J.BoxShapeSettings(this.v, r, undefined) : 'drum' in p ? new J.CylinderShapeSettings(p.drum[0], p.drum[1], r, undefined) : new J.SphereShapeSettings(p.ball, undefined);
    s.mDensity = p.density ?? 1000;
    return s;
  }

  private addParts(st: Jolt.CompoundShapeSettings, parts: readonly Part[], x: number, y: number, z: number, qx: number, qy: number, qz: number, qw: number, kind: BodyKind, turnDamping: number): number {
    const J = this.J;
    for (const p of parts) {
      const s = this.partSettings(p), t = p.turn ?? [0, 0, 0, 1];
      this.v.Set(p.at[0], p.at[1], p.at[2]); this.q.Set(t[0], t[1], t[2], t[3]);
      st.AddShape(this.v, this.q, s, 0); // (the compound's settings hold s now, and free it with themselves)
    }
    const res = st.Create();
    if (res.HasError()) { const msg = res.GetError().c_str(); J.destroy(st); throw new Error(`compound: ${msg}`); }
    const h = this.add(res.Get(), x, y, z, qx, qy, qz, qw, kind, turnDamping);
    J.destroy(st);
    return h;
  }

  /** A kinematic capsule (the hero, a foe: upright; a horse: turned along it by q): drive it with moveKinematic() from advance()'s step callback. */
  addActor(halfHeight: number, radius: number, x: number, y: number, z: number, qx = 0, qy = 0, qz = 0, qw = 1): number {
    return this.add(new this.J.CapsuleShape(halfHeight, radius, undefined), x, y, z, qx, qy, qz, qw, 'actor');
  }

  /**
   * A dynamic capsule along its own y axis ((x, y, z) its middle): a limb. With a part table (partTable()) it is
   * part `part` of that table's body, and leaves alone the parts the table keeps apart.
   */
  addCapsule(halfHeight: number, radius: number, x: number, y: number, z: number, qx: number, qy: number, qz: number, qw: number, table = -1, part = 0, turnDamping = 0.05): number {
    const J = this.J, t = this.tables.get(table);
    const g = t ? new J.CollisionGroup(t, table, part) : undefined;
    const h = this.add(new J.CapsuleShape(halfHeight, radius, undefined), x, y, z, qx, qy, qz, qw, 'dynamic', turnDamping, g);
    if (g) J.destroy(g);
    return h;
  }

  /** A table of `n` parts of one body (a limp hero) where each pair in `apart` never collides. Returns its handle; dropTable() it with the body. */
  partTable(n: number, apart: [number, number][]): number {
    const t = new this.J.GroupFilterTable(n);
    t.AddRef();
    for (const [a, b] of apart) t.DisableCollision(a, b);
    const k = this.nextTable++;
    this.tables.set(k, t);
    return k;
  }

  /** Lets go of a part table (its bodies keep it alive until they are removed). */
  dropTable(k: number): void {
    const t = this.tables.get(k);
    if (!t) return;
    t.Release();
    this.tables.delete(k);
  }

  remove(h: number): void {
    const b = this.bodies[h];
    if (!b) return;
    // (the engine wants a joint gone before either of its bodies, and its wheels)
    for (const [j, o] of this.joints) if (o.a === h || o.b === h) this.unjoin(j);
    this.unwheel(h);
    this.byId.delete(b.GetID().GetIndexAndSequenceNumber());
    this.sensed.delete(h);
    this.onLand.delete(h);
    for (const s of this.sensed.values()) s.delete(h);
    this.bi.RemoveBody(b.GetID());
    this.bi.DestroyBody(b.GetID());
    this.bodies[h] = null;
    this.mutable.delete(h);
    this.rolls.delete(h);
    this.axled.delete(h);
    if (this.kinds[h] === 'dynamic') this.dyn.splice(this.dyn.indexOf(h), 1);
    if (h === this.win) { this.win = -1; this.winH = null; }
    this.spare.push(h);
  }

  get count(): number { return this.bodies.length - this.spare.length; }

  /** Body h's state now into out: position (3, world), rotation (4), velocity (3), turning (3, rad/s). */
  read(h: number, out: Float64Array): Float64Array {
    const b = this.bodies[h]!;
    const p = b.GetPosition();
    out[0] = p.GetX() + this.ox; out[1] = p.GetY() + this.oy; out[2] = p.GetZ() + this.oz;
    const r = b.GetRotation();
    out[3] = r.GetX(); out[4] = r.GetY(); out[5] = r.GetZ(); out[6] = r.GetW();
    const v = b.GetLinearVelocity();
    out[7] = v.GetX(); out[8] = v.GetY(); out[9] = v.GetZ();
    const a = b.GetAngularVelocity();
    out[10] = a.GetX(); out[11] = a.GetY(); out[12] = a.GetZ();
    return out;
  }

  /** A dynamic body's pose for drawing (7 numbers): the last two steps blended by alpha. */
  readInterpolated(h: number, out: Float64Array): Float64Array {
    const o = h * POSE, a = this.alpha, p = this.prev, c = this.cur;
    for (let i = 0; i < 3; i++) out[i] = p[o + i] + (c[o + i] - p[o + i]) * a;
    const sign = p[o + 3] * c[o + 3] + p[o + 4] * c[o + 4] + p[o + 5] * c[o + 5] + p[o + 6] * c[o + 6] < 0 ? -1 : 1;
    let n = 0;
    for (let i = 3; i < 7; i++) { out[i] = p[o + i] + (sign * c[o + i] - p[o + i]) * a; n += out[i] * out[i]; }
    n = 1 / Math.sqrt(n);
    for (let i = 3; i < 7; i++) out[i] *= n;
    return out;
  }

  setVelocity(h: number, vx: number, vy: number, vz: number, wx = 0, wy = 0, wz = 0): void {
    this.v.Set(vx, vy, vz); this.w.Set(wx, wy, wz);
    this.bi.SetLinearAndAngularVelocity(this.bodies[h]!.GetID(), this.v, this.w);
  }

  /**
   * Water whose surface is at height y over (x, z), sloping by (sx, sz) there, flowing at (fx, fz) m/s, on body h for one
   * step of dt s: the engine's own buoyancy (`buoyancy` 1: it neither floats nor sinks; over 1 it floats; a sloping
   * surface rocks it) and its drags, which pull it toward the flow. False if no part of h is under it.
   */
  buoy(h: number, x: number, y: number, z: number, buoyancy: number, drag: number, turnDrag: number, dt: number, fx = 0, fz = 0, sx = 0, sz = 0): boolean {
    this.rv.Set(x - this.ox, y - this.oy, z - this.oz);
    const n = 1 / Math.hypot(sx, 1, sz);
    this.v.Set(-sx * n, n, -sz * n); this.w.Set(fx, 0, fz);
    return this.bi.ApplyBuoyancyImpulse(this.bodies[h]!.GetID(), this.rv, this.v, buoyancy, drag, turnDrag, this.w, this.g, dt);
  }

  /** Puts body h to sleep now (a touch wakes it). */
  sleep(h: number): void { this.bi.DeactivateBody(this.bodies[h]!.GetID()); }

  /** False once the engine has put the body to sleep (at rest). */
  isActive(h: number): boolean { return this.bodies[h]!.IsActive(); }
  /** Wakes a body: it moves again under what acts on it, till it lies still long enough to sleep. */
  wake(h: number): void { this.bi.ActivateBody(this.bodies[h]!.GetID()); }

  // ---- stepping ---------------------------------------------------------------------------------------------
  /**
   * Advances by the frame's dt in fixed 60 Hz steps (at most PHYS.maxSteps: a long frame is not caught up).
   * `beforeStep` runs ahead of each step, told which (k, from 0) of the frame's n, and how far through the frame's time
   * the step ends (u, over 0 to 1: the steps run behind the frames by what is left over): the place to move kinematic
   * bodies, to where they were at that time. Returns the steps taken.
   */
  advance(dt: number, beforeStep?: (k: number, n: number, u: number) => void): number {
    const was = this.acc;
    this.acc = Math.min(this.acc + dt, PHYS.maxSteps * PHYS.dt);
    const span = this.acc - was;
    this.contacts.length = 0; this.blows.length = 0; this.ballHits.length = 0; this.clothTouches.length = 0;
    this.advances++;
    let steps = 0, n = 0;
    for (let a = this.acc; a >= PHYS.dt; a -= PHYS.dt) n++;
    while (this.acc >= PHYS.dt) {
      if (beforeStep) beforeStep(steps, n, ((steps + 1) * PHYS.dt - was) / span);
      for (const o of this.balls) if (o && o.roll > 0) this.ballRoll(o);
      if (this.dragged.size) this.drag();
      this.prev.set(this.cur);
      this.steps++;
      this.jolt.Step(PHYS.dt, 1);
      for (const h of this.dyn) {
        const b = this.bodies[h]!, o = h * POSE, p = b.GetPosition();
        this.cur[o] = p.GetX() + this.ox; this.cur[o + 1] = p.GetY() + this.oy; this.cur[o + 2] = p.GetZ() + this.oz;
        const r = b.GetRotation();
        this.cur[o + 3] = r.GetX(); this.cur[o + 4] = r.GetY(); this.cur[o + 5] = r.GetZ(); this.cur[o + 6] = r.GetW();
      }
      for (const cl of this.cloths) if (cl) { cl.prev.set(cl.cur); this.clothSync(cl, cl.hang); this.clothSync(cl, cl.loose); }
      for (const o of this.balls) if (o) { o.prev.set(o.cur); this.ballSync(o); }
      for (const o of this.strands) if (o) { o.prev.set(o.cur); this.ropeSync(o); if (this.beyond && o.body.IsActive()) this.ropeBeyond(o, this.beyond); }
      this.acc -= PHYS.dt;
      steps++;
    }
    this.alpha = this.acc / PHYS.dt;
    return steps;
  }

  /** How far (s) the engine is behind the frames it has been given: what it has not stepped yet. */
  get behind(): number {
    return this.acc;
  }

  /**
   * What went along the land or another body in the last advance(), into `out`, seven numbers each: the body's handle,
   * what it went along (the land's, or the other body's: the one under it, else the one fixed), where they touched (x,
   * y, z), how fast it went over that (m/s, over RUB.min) and 1 if it rolled there (its point there slipping under
   * RUB.roll of its going), else 0. A body on wheels goes by its wheels: rolling while they turn, sliding locked; bodies
   * going together (a load on a deck, joined parts) are not heard on each other.
   */
  rubs(out: number[]): void {
    out.length = 0;
    for (const [h, at] of this.onLand) {
      const b = this.bodies[h];
      if (at[3] !== this.advances || !b || this.kinds[h] !== 'dynamic' || this.vehicles.has(h)) continue;
      const v = b.GetLinearVelocity(), s = v.Length();
      if (s < RUB.min) continue;
      const p = this.vAt(b, at[0], at[1], at[2]);
      out.push(h, this.win, at[0] + this.ox, at[1] + this.oy, at[2] + this.oz, s, Math.hypot(p[0], p[1], p[2]) < RUB.roll * s ? 1 : 0);
    }
    for (const [key, at] of this.met) {
      if (at[3] !== this.advances) { this.met.delete(key); continue; }
      // (the one that moves goes along the other: the one on top, unless only the other moves)
      const top = this.kinds[at[4]] === 'dynamic' ? at[4] : at[5], under = top === at[4] ? at[5] : at[4];
      const a = this.bodies[top], o = this.bodies[under];
      if (!a || !o) continue;
      // (vAt's array is reused: the other's velocity there taken out first)
      const w = this.vAt(o, at[0], at[1], at[2]), wx = w[0], wy = w[1], wz = w[2], v = a.GetLinearVelocity();
      const s = Math.hypot(v.GetX() - wx, v.GetY() - wy, v.GetZ() - wz);
      if (s < RUB.min) continue;
      const p = this.vAt(a, at[0], at[1], at[2]);
      out.push(top, under, at[0] + this.ox, at[1] + this.oy, at[2] + this.oz, s, Math.hypot(p[0] - wx, p[1] - wy, p[2] - wz) < RUB.roll * s ? 1 : 0);
    }
    for (const [h, o] of this.vehicles) {
      const b = this.bodies[h]!, s = b.GetLinearVelocity().Length();
      if (s < RUB.min || !b.IsActive()) continue;
      for (let i = 0; i < 4; i++) {
        const w = o.c.GetWheel(i);
        if (!w.HasContact()) continue;
        const p = w.GetContactPosition();
        // (sliding only on wheels the hand brake holds still: a wheel not yet turned is not locked, and the brake's
        // input is also the axle's own friction, always on)
        const locked = o.last[2] > 0 && Math.abs(w.GetAngularVelocity()) < 0.1;
        out.push(h, this.win, p.GetX() + this.ox, p.GetY() + this.oy, p.GetZ() + this.oz, s, locked ? 0 : 1);
        break;
      }
    }
  }

  /** Whether body h is an actor (addActor: the hero's, a foe's, a beast's stand-in). */
  isActor(h: number): boolean { return this.kinds[h] === 'actor'; }

  /** Moves a kinematic body so that the next step lands it on the pose (it pushes what is in the way). */
  moveKinematic(h: number, x: number, y: number, z: number, qx = 0, qy = 0, qz = 0, qw = 1): void {
    this.rv.Set(x - this.ox, y - this.oy, z - this.oz);
    this.q.Set(qx, qy, qz, qw);
    this.bi.MoveKinematic(this.bodies[h]!.GetID(), this.rv, this.q, PHYS.dt);
  }

  // ---- the land ---------------------------------------------------------------------------------------------
  /**
   * The land under the player: n × n heights s apart from (x0, z0), heights[z * n + x] = the land's height − this.oy
   * (sampleWindow() makes them). The first call adds the window; later ones replace its shape in place.
   */
  setWindow(x0: number, z0: number, n: number, s: number, heights: Float32Array): void {
    const J = this.J, st = new J.HeightFieldShapeSettings();
    st.mSampleCount = n;
    st.mBlockSize = 2;
    st.mBitsPerSample = 16;
    st.mScale.Set(s, 1, s);
    st.mOffset.Set(x0 - this.ox, 0, z0 - this.oz);
    st.mHeightSamples.resize(n * n);
    new Float32Array(J.HEAPF32.buffer, J.getPointer(st.mHeightSamples.data()), n * n).set(heights);
    const res = st.Create();
    if (res.HasError()) { const msg = res.GetError().c_str(); J.destroy(st); throw new Error(`window: ${msg}`); }
    if (this.win < 0) this.win = this.add(res.Get(), this.ox, this.oy, this.oz, 0, 0, 0, 1, 'static');
    else this.bi.SetShape(this.bodies[this.win]!.GetID(), res.Get(), false, J.EActivation_DontActivate);
    J.destroy(st);
    this.winX = x0; this.winZ = z0; this.winN = n; this.winS = s;
    this.winH = heights;
    if (this.grounds.length !== n * n) this.grounds = new Int8Array(n * n);
    this.grounds.fill(-1);
  }

  /** Whether the window holds (x, z) at least `edge` m in from its rim (`edgeZ` across z, if not the same). */
  windowHolds(x: number, z: number, edge: number = PHYS.edge, edgeZ: number = edge): boolean {
    if (this.win < 0) return false;
    const span = (this.winN - 1) * this.winS;
    return x >= this.winX + edge && x <= this.winX + span - edge && z >= this.winZ + edgeZ && z <= this.winZ + span - edgeZ;
  }

  /** Whether the window should be re-centred on (x, z): there is none, or (x, z) is PHYS.recenter from its middle. */
  windowStale(x: number, z: number): boolean {
    if (this.win < 0) return true;
    const half = (this.winN - 1) * this.winS / 2;
    return Math.max(Math.abs(x - this.winX - half), Math.abs(z - this.winZ - half)) > PHYS.recenter;
  }

  /** Whether the origin should move to stay near (x, y, z). */
  originStale(x: number, y: number, z: number): boolean {
    return Math.max(Math.abs(x - this.ox), Math.abs(z - this.oz)) > PHYS.rebaseXZ || Math.abs(y - this.oy) > PHYS.rebaseY;
  }

  /** Moves the origin: every body keeps its world pose and its velocity, and the window is made again about it. */
  rebase(ox: number, oy: number, oz: number): void {
    const J = this.J, dx = this.ox - ox, dy = this.oy - oy, dz = this.oz - oz;
    for (let h = 0; h < this.bodies.length; h++) {
      const b = this.bodies[h];
      if (!b || h === this.win) continue;
      const p = b.GetPosition(), r = b.GetRotation();
      this.rv.Set(p.GetX() + dx, p.GetY() + dy, p.GetZ() + dz);
      this.q.Set(r.GetX(), r.GetY(), r.GetZ(), r.GetW());
      this.bi.SetPositionAndRotation(b.GetID(), this.rv, this.q, J.EActivation_DontActivate);
    }
    this.ox = ox; this.oy = oy; this.oz = oz;
    // (a banner's points are in its bodies' frame: moving the bodies to the anchor moves them all)
    for (const cl of this.cloths) if (cl) for (const part of [cl.hang, cl.loose]) if (part) {
      this.rv.Set(cl.ax - ox, cl.ay - oy, cl.az - oz);
      this.q.Set(0, 0, 0, 1);
      this.bi.SetPositionAndRotation(part.body.GetID(), this.rv, this.q, J.EActivation_DontActivate);
    }
    // (and a ball's and a rope's, in the frame it was made in)
    for (const o of [...this.balls, ...this.strands]) if (o) {
      this.rv.Set(o.ax - ox, o.ay - oy, o.az - oz);
      this.q.Set(0, 0, 0, 1);
      this.bi.SetPositionAndRotation(o.body.GetID(), this.rv, this.q, J.EActivation_DontActivate);
    }
    // (and skinned cloth's, whose frame follows it: moved by the shift)
    for (const cp of this.skins) if (cp) {
      const p = cp.body.GetPosition();
      this.rv.Set(p.GetX() + dx, p.GetY() + dy, p.GetZ() + dz);
      this.q.Set(0, 0, 0, 1);
      this.bi.SetPositionAndRotation(cp.body.GetID(), this.rv, this.q, J.EActivation_DontActivate);
    }
    // (and a walker's feet)
    for (const k of this.walkers) {
      const p = k.ch.GetPosition();
      this.rv.Set(p.GetX() + dx, p.GetY() + dy, p.GetZ() + dz);
      k.ch.SetPosition(this.rv);
    }
    if (this.win >= 0 && this.winH) {
      const h = this.winH;
      for (let i = 0; i < h.length; i++) h[i] += dy;
      this.setWindow(this.winX, this.winZ, this.winN, this.winS, h);
    }
  }

  /** The height of the first thing under (x, y, z) within `max` m, or NaN. */
  rayDown(x: number, y: number, z: number, max: number): number {
    this.ray.mOrigin.Set(x - this.ox, y - this.oy, z - this.oz);
    this.ray.mDirection.Set(0, -max, 0);
    this.rayHit.Reset();
    this.sys.GetNarrowPhaseQuery().CastRay(this.ray, this.raySet, this.rayHit, this.bpMoving, this.olMoving, this.anyBody, this.anyShape);
    return this.rayHit.HadHit() ? y - max * this.rayHit.mHit.mFraction : NaN;
  }

  /** Bodies that hold things up: not sensors nor actors (bodyDown). */
  private solid: Jolt.BodyFilterJS | null = null;
  /**
   * The body under (x, y, z) within `max` m that could hold something up (not a sensor nor an actor), and the height
   * met on it into out[0]; −1 if the first such thing is the land, or there is none.
   */
  bodyDown(x: number, y: number, z: number, max: number, out: Float64Array): number {
    const J = this.J;
    if (!this.solid) {
      const f = this.solid = new J.BodyFilterJS();
      f.ShouldCollide = () => true;
      f.ShouldCollideLocked = (p: number) => { const o = J.wrapPointer(p, J.Body).GetUserData() - 1; return this.kinds[o] !== 'sensor' && this.kinds[o] !== 'actor'; };
    }
    this.ray.mOrigin.Set(x - this.ox, y - this.oy, z - this.oz);
    this.ray.mDirection.Set(0, -max, 0);
    this.rayHit.Reset();
    this.sys.GetNarrowPhaseQuery().CastRay(this.ray, this.raySet, this.rayHit, this.bpMoving, this.olMoving, this.solid, this.anyShape);
    if (!this.rayHit.HadHit()) return -1;
    out[0] = y - max * this.rayHit.mHit.mFraction;
    return this.byId.get(this.rayHit.mHit.mBodyID.GetIndexAndSequenceNumber()) ?? -1;
  }

  /** How much of the segment from (x0, y0, z0) to (x1, y1, z1) is free of solids: 1 all of it, else the share up to the first met. (A solid the segment starts in is not seen.) */
  rayTo(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number {
    this.ray.mOrigin.Set(x0 - this.ox, y0 - this.oy, z0 - this.oz);
    this.ray.mDirection.Set(x1 - x0, y1 - y0, z1 - z0);
    this.rayHit.Reset();
    this.sys.GetNarrowPhaseQuery().CastRay(this.ray, this.raySet, this.rayHit, this.bpMoving, this.olMoving, this.anyBody, this.anyShape);
    return this.rayHit.HadHit() ? this.rayHit.mHit.mFraction : 1;
  }

  /**
   * How far the convex hull `points` (about its origin), at (x, y, z) turned by (qx, qy, qz, qw), goes along (dx, dy, dz)
   * before it meets a solid: the share of the way, 1 if it meets none, 0 if it starts in one. Sensors, actors (the
   * heroes' bodies), banners and body `skip` are not met.
   */
  castHull(points: Float32Array, x: number, y: number, z: number, qx: number, qy: number, qz: number, qw: number, dx: number, dy: number, dz: number, skip = -1): number {
    const J = this.J, shape = this.makeHull(points);
    // (the cast starts from the hull's centre of mass, not its origin: the origin moved by the turned offset to it)
    const c = shape.GetCenterOfMass(), cx = c.GetX(), cy = c.GetY(), cz = c.GetZ();
    const tx = 2 * (qy * cz - qz * cy), ty = 2 * (qz * cx - qx * cz), tz = 2 * (qx * cy - qy * cx);
    this.q.Set(qx, qy, qz, qw);
    this.rv.Set(x - this.ox + cx + qw * tx + qy * tz - qz * ty, y - this.oy + cy + qw * ty + qz * tx - qx * tz, z - this.oz + cz + qw * tz + qx * ty - qy * tx);
    this.v.Set(1, 1, 1); this.w.Set(dx, dy, dz);
    const cast = new J.RShapeCast(shape, this.v, J.RMat44.prototype.sRotationTranslation(this.q, this.rv), this.w);
    const set = new J.ShapeCastSettings(), hit = new J.CastShapeClosestHitCollisionCollector(), only = new J.BodyFilterJS();
    // (a start inside a solid is met whichever way its nearest way out lies: the engine's default leaves it unmet when that is across the sweep, as in a trunk)
    set.mBackFaceModeConvex = J.EBackFaceMode_CollideWithBackFaces;
    only.ShouldCollide = () => true;
    only.ShouldCollideLocked = (p: number) => {
      const h = J.wrapPointer(p, J.Body).GetUserData() - 1;
      return (skip < 0 || h !== skip) && this.kinds[h] !== 'sensor' && this.kinds[h] !== 'actor';
    };
    this.rv.Set(0, 0, 0);
    this.sys.GetNarrowPhaseQuery().CastShape(cast, set, this.rv, hit, this.bpMoving, this.olMoving, only, this.anyShape);
    const f = hit.HadHit() ? hit.mHit.mFraction : 1;
    for (const o of [cast, set, hit, only]) J.destroy(o);
    shape.Release();
    return f;
  }

  /**
   * Sets body h on wheels: the engine's wheeled vehicle, with no engine (nothing drives it: it rolls when pushed or
   * pulled). Each wheel `r` m round and `width` m wide, sprung down from `at` (about h's origin, in its frame: y up,
   * z its front) by WHEEL.low to WHEEL.high m; its tyre grips the ground (it rolls on, it does not slide sideways),
   * the land as the ground under that wheel does (tyreGrip); braked by `drive`; turned up to `steer` rad by it. In
   * place of any it had; it wakes. Removed with h.
   */
  addWheels(h: number, wheels: readonly { at: readonly [number, number, number]; r: number; width: number; steer?: number }[]): void {
    this.unwheel(h);
    const J = this.J, W = WHEEL, st = new J.VehicleConstraintSettings();
    for (const p of wheels) {
      // (the settings are counted references: the vehicle's wheels keep theirs once the settings go)
      const s = new J.WheelSettingsWV();
      this.v.Set(p.at[0], p.at[1], p.at[2]); s.mPosition = this.v;
      s.mRadius = p.r; s.mWidth = p.width;
      s.mSuspensionMinLength = W.low; s.mSuspensionMaxLength = W.high;
      s.mSuspensionSpring.mFrequency = W.hz; s.mSuspensionSpring.mDamping = W.damp;
      s.mMaxSteerAngle = p.steer ?? 0; s.mMaxBrakeTorque = W.brake; s.mMaxHandBrakeTorque = W.hand;
      st.mWheels.push_back(s);
    }
    const ctl = new J.WheeledVehicleControllerSettings();
    ctl.mEngine.mMaxTorque = 0;
    st.mController = ctl;
    const c = new J.VehicleConstraint(this.bodies[h]!, st);
    J.destroy(st);
    c.SetVehicleCollisionTester(new J.VehicleCollisionTesterCastCylinder(LAYER.MOVING, W.round));
    // (asleep, its wheels are not cast for the ground: the engine's default casts them every step; drive() and a knock wake it)
    c.SetNumStepsBetweenCollisionTestInactive(0);
    this.sys.AddConstraint(c);
    const l = new J.VehicleConstraintStepListener(c);
    this.sys.AddStepListener(l);
    // (the engine's hook for a tyre's grip; the other three are its step's, unused)
    const grip = new J.VehicleConstraintCallbacksJS();
    grip.GetCombinedFriction = (i, _dir, tyre, p2) => this.tyreGrip(c, i, tyre, p2);
    grip.OnPreStepCallback = grip.OnPostCollideCallback = grip.OnPostStepCallback = () => {};
    grip.SetVehicleConstraint(c);
    this.vehicles.set(h, { c, l, grip, ctl: J.castObject(c.GetController(), J.WheeledVehicleController), last: [0, 0, 0], park: -1 });
    this.bi.ActivateBody(this.bodies[h]!.GetID());
  }

  /**
   * Body h parked: joined to the world free every way, its going along the level held back by friction of WHEEL.park of
   * its weight, times the ground's friction under it over earth's (as its tyres grip). Up and down it is free (it sits
   * on its springs), and it slides on once pushed harder. Returns the joint's handle.
   * shortcut: the friction is the same along the world's x and z (a square, not a circle), and its turning is held by its
   * tyres alone (kept awake on a slope of 0.225 it turned up to 4.8 mrad in 8 s); upgrade if a parked cart is seen
   * sliding one way sooner than another, or slewing round.
   */
  private joinPark(h: number): number {
    const J = this.J, st = new J.SixDOFConstraintSettings(), b = this.bodies[h]!, p = b.GetPosition();
    st.mSpace = J.EConstraintSpace_WorldSpace;
    st.mPosition1 = p; st.mPosition2 = p;
    const A = J.SixDOFConstraintSettings_EAxis_TranslationX, C = J.SixDOFConstraintSettings_EAxis_TranslationZ;
    for (const e of [A, J.SixDOFConstraintSettings_EAxis_TranslationY, C, J.SixDOFConstraintSettings_EAxis_RotationX,
      J.SixDOFConstraintSettings_EAxis_RotationY, J.SixDOFConstraintSettings_EAxis_RotationZ]) st.MakeFreeAxis(e);
    const f = WHEEL.park * this.mass(h) * this.g.Length() * GROUND[this.ground(p.GetX() + this.ox, p.GetZ() + this.oz)].friction / GROUND[EARTH].friction;
    st.set_mMaxFriction(A, f); st.set_mMaxFriction(C, f);
    // (parked asleep, as a camp's wagon is made, it sleeps on: a joint made wakes its bodies)
    const asleep = !b.IsActive(), j = this.constrain(st, -1, h);
    if (asleep) this.bi.DeactivateBody(b.GetID());
    return j;
  }

  /** Body h off its wheels (nothing if it has none). */
  unwheel(h: number): void {
    const car = this.vehicles.get(h);
    if (car) { this.unjoin(car.park); this.sys.RemoveStepListener(car.l); this.J.destroy(car.l); this.sys.RemoveConstraint(car.c); this.J.destroy(car.grip); this.vehicles.delete(h); }
  }

  /**
   * Wheel i of vehicle c's grip on what it stands on: the engine's own (the square root of the tyre's friction, read
   * from its slip curve, times the body's), on the land times the ground's friction under the wheel over earth's, so
   * earth grips as before, snow 0.4 as much and ice 0.1 (as a crate slides on each: GROUND).
   */
  private tyreGrip(c: Jolt.VehicleConstraint, i: number, tyre: number, p2: number): number {
    const b = this.J.wrapPointer(p2, this.J.Body), f = Math.sqrt(tyre * b.GetFriction());
    if (b.GetUserData() !== this.win + 1) return f;
    const p = c.GetWheel(i).GetContactPosition();
    return f * GROUND[this.ground(p.GetX() + this.ox, p.GetZ() + this.oz)].friction / GROUND[EARTH].friction;
  }

  /** Body h is set on wheels. */
  wheeled(h: number): boolean { return this.vehicles.has(h); }

  /** How fast wheel i of body h turns (rad/s; 0 while its brake locks it). */
  spin(h: number, i: number): number { return this.vehicles.get(h)!.c.GetWheel(i).GetAngularVelocity(); }

  /** Body h's wheels this step: steered (−1 to 1 of each wheel's `steer`; +1 turns its front toward its +x), braked (0 to 1 of WHEEL.brake) and held by the hand brake (0 to 1 of WHEEL.hand). */
  drive(h: number, steer: number, brake: number, hand: number): void {
    const o = this.vehicles.get(h)!, L = o.last;
    // (the engine's right is the vehicle's −x)
    o.ctl.SetDriverInput(0, -steer, brake, hand);
    // (parked while the hand brake holds it all but still: the engine's brake holds a wheel only while it moves; at rest
    // it pushes one way or the other on each pass, each wheel taking back what it held, and on a slope of 0.225 a braked
    // cart crept 0.05 to 0.08 m/s while awake. Going faster it skids on its tyres alone, as before)
    const parked = hand > 0 && this.bodies[h]!.GetLinearVelocity().Length() < WHEEL.rest;
    if (parked !== (o.park >= 0)) { if (o.park >= 0) { this.unjoin(o.park); o.park = -1; } else o.park = this.joinPark(h); }
    // (an input changed wakes it: asleep, it would not feel a brake let off)
    if (L[0] !== steer || L[1] !== brake || L[2] !== hand) { this.bi.ActivateBody(this.bodies[h]!.GetID()); L[0] = steer; L[1] = brake; L[2] = hand; }
  }

  /** Wheel i of body h where it is now, into out: its middle (3, world) and turn (4), which carries a model's y onto its axle and turns with it. */
  wheel(h: number, i: number, out: Float64Array): Float64Array {
    this.v.Set(0, 1, 0); this.w.Set(1, 0, 0);
    const m = this.vehicles.get(h)!.c.GetWheelWorldTransform(i, this.v, this.w), p = m.GetTranslation(), r = m.GetQuaternion();
    out[0] = p.GetX() + this.ox; out[1] = p.GetY() + this.oy; out[2] = p.GetZ() + this.oz;
    out[3] = r.GetX(); out[4] = r.GetY(); out[5] = r.GetZ(); out[6] = r.GetW();
    return out;
  }

  // ---- hooks for the mechanics to come ----------------------------------------------------------------------
  setGravity(g: number): void {
    this.gravity = g;
    this.g.Set(0, -g, 0);
    this.sys.SetGravity(this.g);
  }

  /** × the world's gravity on one body (0: it floats; −1: it falls up). */
  setGravityFactor(h: number, f: number): void {
    this.bi.SetGravityFactor(this.bodies[h]!.GetID(), f);
    this.bi.ActivateBody(this.bodies[h]!.GetID());
  }

  /** A body's mass (kg). */
  mass(h: number): number {
    return 1 / this.bodies[h]!.GetMotionProperties().GetInverseMass();
  }

  /** How fast (1/s) body h's speed and its turning die away by themselves (as made: 0.05 and its turn damping). */
  setDamping(h: number, linear: number, angular: number): void {
    const m = this.bodies[h]!.GetMotionProperties();
    m.SetLinearDamping(linear);
    m.SetAngularDamping(angular);
  }

  /** A force (N) on a body for the next step: the wind. Call it every step it blows. */
  addForce(h: number, fx: number, fy: number, fz: number): void {
    this.v.Set(fx, fy, fz);
    this.bi.AddForce(this.bodies[h]!.GetID(), this.v, this.J.EActivation_Activate);
  }

  /** A force (N) on body h at the world point (px, py, pz) for the next step: it turns it as well as moving it (a weight stood on its edge). Not `wake`: only if it is awake (the engine adds no force to a sleeping body). */
  addForceAt(h: number, fx: number, fy: number, fz: number, px: number, py: number, pz: number, wake = true): void {
    this.v.Set(fx, fy, fz); this.rv.Set(px - this.ox, py - this.oy, pz - this.oz);
    this.bi.AddForce(this.bodies[h]!.GetID(), this.v, this.rv, wake ? this.J.EActivation_Activate : this.J.EActivation_DontActivate);
  }

  /** A torque (N·m) on a body for the next step: it turns it without moving it. Call it every step it acts. Not `wake`: only if it is awake. */
  addTorque(h: number, tx: number, ty: number, tz: number, wake = true): void {
    this.v.Set(tx, ty, tz);
    this.bi.AddTorque(this.bodies[h]!.GetID(), this.v, wake ? this.J.EActivation_Activate : this.J.EActivation_DontActivate);
  }

  /** Puts a body elsewhere at once, its velocity and turning kept (through a portal). */
  teleport(h: number, x: number, y: number, z: number, qx: number, qy: number, qz: number, qw: number): void {
    this.rv.Set(x - this.ox, y - this.oy, z - this.oz);
    this.q.Set(qx, qy, qz, qw);
    this.bi.SetPositionAndRotation(this.bodies[h]!.GetID(), this.rv, this.q, this.J.EActivation_Activate);
    if (this.kinds[h] === 'dynamic') {
      const o = h * POSE;
      this.cur[o] = x; this.cur[o + 1] = y; this.cur[o + 2] = z; this.cur[o + 3] = qx; this.cur[o + 4] = qy; this.cur[o + 5] = qz; this.cur[o + 6] = qw;
      this.prev.set(this.cur.subarray(o, o + POSE), o);
    }
  }

  // ---- kept as left (docs/PHYSICS.md, "Kept as left") ---------------------------------------------------------
  /** Body h's state as the engine holds it, and its wheels' (Jolt's StateRecorder): restoreBody puts it into a body of its shape. */
  saveBody(h: number): KeptBody {
    const v = this.vehicles.get(h), o = h * POSE;
    return { ...this.keep(this.bodies[h]!), wheels: v && this.tape.write((r) => v.c.SaveState(r)), prev: this.kinds[h] === 'dynamic' ? this.prev.slice(o, o + POSE) : undefined };
  }

  /** Body h (of the shape `k` was saved from, with the same wheels) as `k` was: where, how fast, awake or asleep. False: `k` did not fit it. */
  restoreBody(h: number, k: KeptBody): boolean {
    const b = this.bodies[h]!, v = this.vehicles.get(h);
    let ok = this.unkeep(b, k);
    if (v && k.wheels) ok = this.tape.read(k.wheels, (r) => v.c.RestoreState(r)) && ok;
    if (this.kinds[h] === 'dynamic') {
      const o = h * POSE, p = b.GetPosition(), r = b.GetRotation();
      this.cur[o] = p.GetX() + this.ox; this.cur[o + 1] = p.GetY() + this.oy; this.cur[o + 2] = p.GetZ() + this.oz;
      this.cur[o + 3] = r.GetX(); this.cur[o + 4] = r.GetY(); this.cur[o + 5] = r.GetZ(); this.cur[o + 6] = r.GetW();
      this.prev.set(k.prev ?? this.cur.subarray(o, o + POSE), o);
    }
    return ok;
  }

  /** Joint j's state as the engine holds it (what it last pushed with, its motor's): restoreJoint puts it into a joint made alike. */
  saveJoint(j: number): Uint8Array {
    const c = this.joints.get(j)!.c;
    return this.tape.write((r) => c.SaveState(r));
  }

  /** Joint j as `k` was. Make it as the first was, its bodies where they were made, before they are put back: its frames are where they are as it is made. False: `k` did not fit it. */
  restoreJoint(j: number, k: Uint8Array): boolean {
    const c = this.joints.get(j)!.c;
    return this.tape.read(k, (r) => c.RestoreState(r));
  }

  /** Ball b's state as the engine holds it (every point's place and speed): restoreBall puts it into any ball made alike. */
  saveBall(b: number): KeptBall {
    const o = this.balls[b]!;
    return { ...this.keep(o.body), a: [o.ax, o.ay, o.az], still: o.still, was: o.prev.slice() };
  }

  /** Ball b (made as `k`'s was) as `k` was, wherever b was made. False: `k` did not fit it. */
  restoreBall(b: number, k: KeptBall): boolean {
    const o = this.balls[b]!, F = this.J.HEAPF32;
    // (its points are about where the kept one was made: that is its frame from now on)
    [o.ax, o.ay, o.az] = k.a; o.still = k.still;
    const ok = this.unkeep(o.body, k);
    for (let i = 0; i < o.n; i++) {
      const v = o.base + VTX * i + VPOS;
      o.cur[3 * i] = F[v] + o.ax; o.cur[3 * i + 1] = F[v + 1] + o.ay; o.cur[3 * i + 2] = F[v + 2] + o.az;
    }
    o.prev.set(k.was);
    return ok;
  }

  /** Banner c's state as the engine holds it: which faces hold, and its parts' (what hangs, what was torn off). */
  saveCloth(c: number): KeptCloth {
    const cl = this.cloths[c]!;
    return { a: [cl.ax, cl.ay, cl.az], live: cl.live.slice(), prev: cl.prev.slice(), cur: cl.cur.slice(), hang: cl.hang && this.keep(cl.hang.body), loose: cl.loose && this.keep(cl.loose.body), parked: cl.parked };
  }

  /** Banner c (made as `k`'s was) as `k` was: torn where it was torn, what hangs and what fell where they were. False: `k` did not fit it. */
  restoreCloth(c: number, k: KeptCloth): boolean {
    const cl = this.cloths[c]!;
    if (k.live.length !== cl.live.length) return false;
    [cl.ax, cl.ay, cl.az] = k.a;
    cl.live.set(k.live);
    // (its parts made again from the faces that hold, in the order they were, then each put as it was)
    this.regroup(cl, new Uint8Array(cl.nx * cl.ny), 0, 0, 0);
    let ok = !cl.hang === !k.hang && !cl.loose === !k.loose;
    if (cl.hang && k.hang) ok = this.unkeep(cl.hang.body, k.hang) && ok;
    if (cl.loose && k.loose) ok = this.unkeep(cl.loose.body, k.loose) && ok;
    cl.cur.set(k.cur);
    cl.prev.set(k.prev);
    cl.parked = k.parked;
    return ok;
  }

  /** Body b's state now: the origin, Jolt's bytes, awake or not. */
  private keep(b: Jolt.Body): KeptBody {
    return { o: [this.ox, this.oy, this.oz], b: this.tape.write((r) => b.SaveState(r)), awake: b.IsActive() };
  }

  /** Body b as `k` was (moved as far as the origin has since), the broad phase told where it is, awake or asleep as it was. */
  private unkeep(b: Jolt.Body, k: KeptBody): boolean {
    const J = this.J, ok = this.tape.read(k.b, (r) => b.RestoreState(r), k.o[0] - this.ox, k.o[1] - this.oy, k.o[2] - this.oz);
    const p = b.GetPosition(), q = b.GetRotation();
    this.rv.Set(p.GetX(), p.GetY(), p.GetZ());
    this.q.Set(q.GetX(), q.GetY(), q.GetZ(), q.GetW());
    this.bi.SetPositionAndRotation(b.GetID(), this.rv, this.q, J.EActivation_DontActivate);
    if (k.awake) this.bi.ActivateBody(b.GetID()); else this.bi.DeactivateBody(b.GetID());
    return ok;
  }

  /** Turns a dynamic body kinematic (to play a recorded path back: rewind) and back. */
  setKinematic(h: number, on: boolean): void {
    const J = this.J;
    this.bi.SetMotionType(this.bodies[h]!.GetID(), on ? J.EMotionType_Kinematic : J.EMotionType_Dynamic, J.EActivation_Activate);
  }

  /** Wakes the bodies in a box (world): removing a body does not wake what rested on it. */
  wakeBox(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): void {
    const J = this.J;
    this.v.Set(x0 - this.ox, y0 - this.oy, z0 - this.oz); this.w.Set(x1 - this.ox, y1 - this.oy, z1 - this.oz);
    const box = new J.AABox(this.v, this.w);
    this.bi.ActivateBodiesInAABox(box, this.bpMoving, this.olMoving);
    J.destroy(box);
  }

  // ---- joints ----------------------------------------------------------------------------------------------
  /** A fixed joint: bodies a and b keep the pose they have to each other now. Returns its handle. */
  joinFixed(a: number, b: number): number {
    // (a six-axis joint with every axis fixed: the engine's fixed joint reports no force, this one does)
    // (a's numbers out before b's read: the binding hands back every GetPosition() in one shared temporary)
    const J = this.J, A = this.bodies[a]!.GetPosition(), ax = A.GetX(), ay = A.GetY(), az = A.GetZ();
    const B = this.bodies[b]!.GetPosition(), st = new J.SixDOFConstraintSettings();
    st.mSpace = J.EConstraintSpace_WorldSpace;
    this.rv.Set((ax + B.GetX()) / 2, (ay + B.GetY()) / 2, (az + B.GetZ()) / 2);
    st.mPosition1 = this.rv; st.mPosition2 = this.rv;
    for (const ax of [J.SixDOFConstraintSettings_EAxis_TranslationX, J.SixDOFConstraintSettings_EAxis_TranslationY, J.SixDOFConstraintSettings_EAxis_TranslationZ,
      J.SixDOFConstraintSettings_EAxis_RotationX, J.SixDOFConstraintSettings_EAxis_RotationY, J.SixDOFConstraintSettings_EAxis_RotationZ]) st.MakeFixedAxis(ax);
    return this.constrain(st, a, b);
  }

  /**
   * A hinge: b turns on a about b's own y axis (a barrel's axle), through b's middle, as the two lie now.
   * `friction` (N·m) is the most torque the hinge takes from the turning. Returns its handle.
   */
  joinHinge(a: number, b: number, friction = 0): number {
    const J = this.J, A = this.bodies[a]!, B = this.bodies[b]!;
    const p = B.GetPosition(), r = B.GetRotation(), x = r.GetX(), y = r.GetY(), z = r.GetZ(), q = r.GetW();
    const ax = 2 * (x * y - q * z), ay = 1 - 2 * (x * x + z * z), az = 2 * (y * z + q * x);
    // (a normal to the axle: across it and the world's x, or its z where the axle lies along x)
    let nx = 0, ny = az, nz = -ay;
    if (Math.hypot(ny, nz) < 0.1) { nx = ay; ny = -ax; nz = 0; }
    const l = Math.hypot(nx, ny, nz);
    const st = new J.HingeConstraintSettings();
    st.mSpace = J.EConstraintSpace_WorldSpace;
    this.rv.Set(p.GetX(), p.GetY(), p.GetZ());
    st.mPoint1 = this.rv; st.mPoint2 = this.rv;
    this.v.Set(ax, ay, az);
    st.mHingeAxis1 = this.v; st.mHingeAxis2 = this.v;
    this.w.Set(nx / l, ny / l, nz / l);
    st.mNormalAxis1 = this.w; st.mNormalAxis2 = this.w;
    st.mMaxFrictionTorque = friction;
    const c = st.Create(A, B);
    J.destroy(st);
    this.sys.AddConstraint(c);
    this.bi.ActivateBody(A.GetID()); this.bi.ActivateBody(B.GetID());
    const j = this.nextJoint++;
    this.joints.set(j, { c, a, b });
    return j;
  }

  /**
   * A shoulder or hip: b swings on a about the world point (x, y, z) within a cone of `cone` rad about the
   * direction (tx, ty, tz) it lies along now, and twists about it by at most `twist` rad either way. `friction` (N·m)
   * slows its swinging. Returns its handle.
   */
  joinSwing(a: number, b: number, x: number, y: number, z: number, tx: number, ty: number, tz: number, cone: number, twist: number, friction = 0): number {
    const J = this.J, st = new J.SwingTwistConstraintSettings();
    st.mSpace = J.EConstraintSpace_WorldSpace;
    this.rv.Set(x - this.ox, y - this.oy, z - this.oz);
    st.mPosition1 = this.rv; st.mPosition2 = this.rv;
    this.v.Set(tx, ty, tz);
    st.mTwistAxis1 = this.v; st.mTwistAxis2 = this.v;
    const [px, py, pz] = across(tx, ty, tz);
    this.w.Set(px, py, pz);
    st.mPlaneAxis1 = this.w; st.mPlaneAxis2 = this.w;
    st.mNormalHalfConeAngle = cone; st.mPlaneHalfConeAngle = cone;
    st.mTwistMinAngle = -twist; st.mTwistMaxAngle = twist;
    st.mMaxFrictionTorque = friction;
    return this.constrain(st, a, b);
  }

  /**
   * A knee or elbow: b turns on a about the world axis (ax, ay, az) through (x, y, z), from `lo` to `hi` rad of
   * where it is now (positive: the right-hand way about the axis). `friction` (N·m) slows it. Returns its handle.
   */
  joinHingeAt(a: number, b: number, x: number, y: number, z: number, ax: number, ay: number, az: number, lo: number, hi: number, friction = 0): number {
    const J = this.J, st = new J.HingeConstraintSettings();
    st.mSpace = J.EConstraintSpace_WorldSpace;
    this.rv.Set(x - this.ox, y - this.oy, z - this.oz);
    st.mPoint1 = this.rv; st.mPoint2 = this.rv;
    this.v.Set(ax, ay, az);
    st.mHingeAxis1 = this.v; st.mHingeAxis2 = this.v;
    const [px, py, pz] = across(ax, ay, az);
    this.w.Set(px, py, pz);
    st.mNormalAxis1 = this.w; st.mNormalAxis2 = this.w;
    st.mLimitsMin = lo; st.mLimitsMax = hi;
    st.mMaxFrictionTorque = friction;
    return this.constrain(st, a, b, [ax, ay, az]);
  }

  /**
   * A portcullis in its groove: b slides on a along the world axis (ax, ay, az) and nothing else (no turning), from
   * `lo` to `hi` m of where it is now. `friction` (N) slows it. Returns its handle.
   */
  joinSliderAt(a: number, b: number, ax: number, ay: number, az: number, lo: number, hi: number, friction = 0): number {
    const J = this.J, st = new J.SliderConstraintSettings();
    st.mSpace = J.EConstraintSpace_WorldSpace;
    const p = this.bodies[b]!.GetCenterOfMassPosition();
    st.mPoint1 = p; st.mPoint2 = p;
    this.v.Set(ax, ay, az);
    st.mSliderAxis1 = this.v; st.mSliderAxis2 = this.v;
    const [px, py, pz] = across(ax, ay, az);
    this.w.Set(px, py, pz);
    st.mNormalAxis1 = this.w; st.mNormalAxis2 = this.w;
    st.mLimitsMin = lo; st.mLimitsMax = hi;
    st.mMaxFrictionForce = friction;
    // (its motor's spring 15 Hz, not 2: at 2 a 200 kg portcullis held up sags 0.14 m under its weight; under half the 60 Hz step, stable)
    st.mMotorSettings.mSpringSettings.mFrequency = 15;
    return this.constrain(st, a, b, [ax, ay, az]);
  }


  /**
   * A rope from the world point (x1, y1, z1) on a to (x2, y2, z2) on b, both moving with their bodies: never longer
   * than `len` m, slack when shorter. Returns its handle.
   */
  joinRope(a: number, b: number, x1: number, y1: number, z1: number, x2: number, y2: number, z2: number, len: number): number {
    const J = this.J, st = new J.DistanceConstraintSettings();
    st.mSpace = J.EConstraintSpace_WorldSpace;
    // (the settings copy each point as it is set)
    this.rv.Set(x1 - this.ox, y1 - this.oy, z1 - this.oz); st.mPoint1 = this.rv;
    this.rv.Set(x2 - this.ox, y2 - this.oy, z2 - this.oz); st.mPoint2 = this.rv;
    st.mMinDistance = 0; st.mMaxDistance = len;
    return this.constrain(st, a, b);
  }

  /**
   * A hold: the world point (x, y, z), as it is now on a and on b, kept together along b's length (its own z, level),
   * free up and down and up to `aside` m either way across it, b free to turn every way about it but steered about the
   * upright by steerHold (the engine's six-axis joint, b its first body, so its axes turn with b): a cart's shafts in the
   * hands, the hauler's body free to stand to either side of them as the arms give.
   */
  joinHold(a: number, b: number, x: number, y: number, z: number, aside: number): number {
    const J = this.J, st = new J.SixDOFConstraintSettings(), r = this.bodies[b]!.GetRotation();
    st.mSpace = J.EConstraintSpace_WorldSpace;
    this.rv.Set(x - this.ox, y - this.oy, z - this.oz); st.mPosition1 = this.rv; st.mPosition2 = this.rv;
    // (b's right, level: b's x turned by its rotation, its upright part dropped)
    const qx = r.GetX(), qy = r.GetY(), qz = r.GetZ(), qw = r.GetW(), rx = 1 - 2 * (qy * qy + qz * qz), rz = 2 * (qx * qz - qw * qy), n = Math.hypot(rx, rz) || 1;
    this.v.Set(rx / n, 0, rz / n); st.mAxisX1 = this.v; st.mAxisX2 = this.v;
    this.v.Set(0, 1, 0); st.mAxisY1 = this.v; st.mAxisY2 = this.v;
    st.SetLimitedAxis(J.SixDOFConstraintSettings_EAxis_TranslationX, -aside, aside);
    st.MakeFreeAxis(J.SixDOFConstraintSettings_EAxis_TranslationY);
    st.MakeFixedAxis(J.SixDOFConstraintSettings_EAxis_TranslationZ);
    for (const e of [J.SixDOFConstraintSettings_EAxis_RotationX, J.SixDOFConstraintSettings_EAxis_RotationY, J.SixDOFConstraintSettings_EAxis_RotationZ]) st.MakeFreeAxis(e);
    return this.constrain(st, b, a);
  }

  /**
   * Hold j's (joinHold's) turn about the upright: its b turned `by` rad more about it than it is now (+ as a heading
   * grows) and held there by the engine's motor on the hold's yaw, with at most `torque` N·m: the arms on the shafts.
   * Nothing if j is gone or not a hold.
   */
  steerHold(j: number, by: number, torque: number): void {
    const o = this.joints.get(j), J = this.J;
    if (!o || o.c.GetSubType() !== J.EConstraintSubType_SixDOF) return;
    const c = J.castObject(o.c, J.SixDOFConstraint), ax = J.SixDOFConstraintSettings_EAxis_RotationY, m = c.GetMotorSettings(ax);
    m.mMaxTorqueLimit = torque; m.mMinTorqueLimit = -torque;
    // (a spring of 2 MN·m/rad and 50 kN·m·s/rad, stiff to its cap: set as a frequency it is the held body's own, a light
    // board's, and at 10 Hz gave 7 kN·m at 0.3 rad, measured)
    m.mSpringSettings.mMode = J.ESpringMode_StiffnessAndDamping; m.mSpringSettings.mStiffness = 2e6; m.mSpringSettings.mDamping = 5e4;
    // (the target is the turn about the world's upright by `by` after the hold's turn now: never more than half a turn
    // from it, however far the cart has turned since it was taken)
    // (the hold's turn is the hand's in its b's frame, its first body's: that turned +by turns it -by)
    const q = c.GetRotationInConstraintSpace(), s = Math.sin(-by / 2), w = Math.cos(by / 2), qx = q.GetX(), qy = q.GetY(), qz = q.GetZ(), qw = q.GetW();
    this.q.Set(w * qx + s * qz, w * qy + s * qw, w * qz - s * qx, w * qw - s * qy);
    c.SetTargetOrientationCS(this.q);
    if (c.GetMotorState(ax) !== J.EMotorState_Position) c.SetMotorState(ax, J.EMotorState_Position);
    // (turned standing, the hauler wakes it)
    const body = this.bodies[o.a];
    if (body && Math.abs(by) > 0.05) this.bi.ActivateBody(body.GetID());
  }


  /**
   * A ball and socket: the world point (x, y, z), as it is now on a and on b, held together, b free to turn every way
   * about it (the engine's point joint). Returns its handle.
   */
  joinPoint(a: number, b: number, x: number, y: number, z: number): number {
    const J = this.J, st = new J.PointConstraintSettings();
    st.mSpace = J.EConstraintSpace_WorldSpace;
    this.rv.Set(x - this.ox, y - this.oy, z - this.oz); st.mPoint1 = this.rv; st.mPoint2 = this.rv;
    return this.constrain(st, a, b);
  }

  /**
   * A ball and socket in a cone: as joinPoint, but b's axis (the world direction (ax, ay, az) as it is now in b) kept
   * within `half` rad of that direction in a; b twists freely about it (the engine's cone joint). Returns its handle.
   */
  joinCone(a: number, b: number, x: number, y: number, z: number, ax: number, ay: number, az: number, half: number): number {
    const J = this.J, st = new J.ConeConstraintSettings(), n = Math.hypot(ax, ay, az);
    st.mSpace = J.EConstraintSpace_WorldSpace;
    this.rv.Set(x - this.ox, y - this.oy, z - this.oz); st.mPoint1 = this.rv; st.mPoint2 = this.rv;
    this.v.Set(ax / n, ay / n, az / n); st.mTwistAxis1 = this.v; st.mTwistAxis2 = this.v;
    st.mHalfConeAngle = half;
    return this.constrain(st, a, b);
  }

  /**
   * A spring from the world point (x1, y1, z1) on a to (x2, y2, z2) on b, both moving with their bodies: `len` m long
   * at rest, pulling when longer and pushing when shorter with `stiffness` N/m, slowed by `damping` N·s/m (the
   * engine's soft distance joint). Returns its handle.
   */
  joinSpring(a: number, b: number, x1: number, y1: number, z1: number, x2: number, y2: number, z2: number, len: number, stiffness: number, damping: number): number {
    const J = this.J, st = new J.DistanceConstraintSettings();
    st.mSpace = J.EConstraintSpace_WorldSpace;
    this.rv.Set(x1 - this.ox, y1 - this.oy, z1 - this.oz); st.mPoint1 = this.rv;
    this.rv.Set(x2 - this.ox, y2 - this.oy, z2 - this.oz); st.mPoint2 = this.rv;
    st.mMinDistance = len; st.mMaxDistance = len;
    const sp = st.mLimitsSpringSettings;
    sp.mMode = J.ESpringMode_StiffnessAndDamping; sp.mStiffness = stiffness; sp.mDamping = damping;
    return this.constrain(st, a, b);
  }

  /**
   * A zipline's trolley on its cable: b slides along a cable from the world point (x1, y1, z1) to (x2, y2, z2) that sags
   * `sag` m at its middle (a parabola: P(t) = A + (B − A)t − 4·sag·t(1 − t) up), turning with it, from where it is
   * now. `friction` (N) slows it. angle() is how far along it is (0 at A, 1 at B). Returns its handle.
   */
  joinCable(b: number, x1: number, y1: number, z1: number, x2: number, y2: number, z2: number, sag: number, friction = 0): number {
    const J = this.J, dx = x2 - x1, dy = y2 - y1, dz = z2 - z1, h = Math.hypot(dx, dz), ux = -dz / h, uz = dx / h;
    // (the nearest t to the point (px, py, pz) from A: from its place along the ground, then Newton on (P − p)·P')
    const near = (px: number, py: number, pz: number, t = (px * dx + pz * dz) / (h * h)) => {
      for (let i = 0; i < 4; i++) {
        t = Math.min(1, Math.max(0, t));
        const ex = dx * t - px, ey = dy * t - 4 * sag * t * (1 - t) - py, ez = dz * t - pz, sy = dy - 4 * sag * (1 - 2 * t);
        t -= (ex * dx + ey * sy + ez * dz) / (h * h + sy * sy + ey * 8 * sag);
      }
      return Math.min(1, Math.max(0, t));
    };
    const path = new J.PathConstraintPathJS(), at = (p: number) => J.wrapPointer(p, J.Vec3);
    path.GetPathMaxFraction = () => 1;
    path.GetClosestPoint = (p: number, hint: number) => { const v = at(p); return near(v.GetX(), v.GetY(), v.GetZ(), hint); };
    path.GetPointOnPath = (t: number, pos: number, tan: number, nrm: number, bin: number) => {
      // (tangent along it; binormal level across it; normal = binormal × tangent, up-ish)
      const sy = dy - 4 * sag * (1 - 2 * t), l = Math.hypot(h, sy), tx = dx / l, ty = sy / l, tz = dz / l;
      at(pos).Set(dx * t, dy * t - 4 * sag * t * (1 - t), dz * t);
      at(tan).Set(tx, ty, tz);
      at(nrm).Set(-uz * ty, uz * tx - ux * tz, ux * ty);
      at(bin).Set(ux, 0, uz);
    };
    // (where the body is, read before post(), as joinRail does)
    const p = this.bodies[b]!.GetCenterOfMassPosition(), t0 = near(p.GetX() - (x1 - this.ox), p.GetY() - (y1 - this.oy), p.GetZ() - (z1 - this.oz));
    const st = new J.PathConstraintSettings(), post = this.post(b), q = this.bodies[post]!.GetPosition();
    st.mPath = path;
    st.mPathFraction = t0;
    // (where it starts on its post: the path is in the post's frame)
    this.v.Set(x1 - this.ox - q.GetX(), y1 - this.oy - q.GetY(), z1 - this.oz - q.GetZ()); st.mPathPosition = this.v;
    st.mRotationConstraintType = J.EPathRotationConstraintType_ConstrainToPath;
    st.mMaxFrictionForce = friction;
    return this.constrain(st, -1, b, undefined, post);
  }

  /**
   * A body held to a track (docs/PHYSICS.md, "Mine carts"): the engine's path joint on the curve through `pts`
   * (rails.ts), the body's own x along it, its z level across it, its y up from it, its point there the curve's where
   * the body's middle is nearest it; rubbing along it at `friction` N; it stops at the curve's ends. Returns its handle.
   */
  joinRail(b: number, pts: ArrayLike<number>, friction = 0): number {
    const J = this.J, n = pts.length / 3, x1 = pts[0], y1 = pts[1], z1 = pts[2], R = RAIL_AT;
    const path = new J.PathConstraintPathJS(), at = (p: number) => J.wrapPointer(p, J.Vec3);
    path.GetPathMaxFraction = () => n - 1;
    // (the path is from its first point, in the post's frame: the post is moved with the origin)
    path.GetClosestPoint = (p: number, hint: number) => { const v = at(p); return railNear(pts, v.GetX() + x1, v.GetY() + y1, v.GetZ() + z1, hint); };
    path.GetPointOnPath = (t: number, pos: number, tan: number, nrm: number, bin: number) => {
      railAt(pts, t, R);
      const tx = R[3], ty = R[4], tz = R[5], h = Math.hypot(tx, tz), ux = -tz / h, uz = tx / h;
      at(pos).Set(R[0] - x1, R[1] - y1, R[2] - z1);
      at(tan).Set(tx, ty, tz);
      at(nrm).Set(-uz * ty, uz * tx - ux * tz, ux * ty);
      at(bin).Set(ux, 0, uz);
    };
    // (where the body is, read before post(): the binding hands back every GetPosition() in one shared temporary)
    const p = this.bodies[b]!.GetPosition(), t0 = railNear(pts, p.GetX() + this.ox, p.GetY() + this.oy, p.GetZ() + this.oz);
    const st = new J.PathConstraintSettings(), post = this.post(b), q = this.bodies[post]!.GetPosition();
    st.mPath = path;
    st.mPathFraction = t0;
    this.v.Set(x1 - this.ox - q.GetX(), y1 - this.oy - q.GetY(), z1 - this.oz - q.GetZ()); st.mPathPosition = this.v;
    st.mRotationConstraintType = J.EPathRotationConstraintType_ConstrainToPath;
    st.mMaxFrictionForce = friction;
    return this.constrain(st, -1, b, undefined, post);
  }

  /**
   * A pulley: a rope from the world point (x1, y1, z1) on a up over a wheel at (fx1, fy1, fz1), across to one at
   * (fx2, fy2, fz2) and down to (x2, y2, z2) on b, the points moving with their bodies; its length
   * |P1 − F1| + ratio·|P2 − F2| kept between min and max (min = max: taut, one side up as the other goes down; a
   * ratio of 2, block and tackle: a moves twice as far as b). Returns its handle.
   */
  joinPulley(a: number, b: number, x1: number, y1: number, z1: number, x2: number, y2: number, z2: number,
    fx1: number, fy1: number, fz1: number, fx2: number, fy2: number, fz2: number, ratio: number, min: number, max: number): number {
    const J = this.J, st = new J.PulleyConstraintSettings(), r = (x: number, y: number, z: number) => this.rv.Set(x - this.ox, y - this.oy, z - this.oz);
    st.mSpace = J.EConstraintSpace_WorldSpace;
    // (the settings copy each point as it is set)
    r(x1, y1, z1); st.mBodyPoint1 = this.rv;
    r(fx1, fy1, fz1); st.mFixedPoint1 = this.rv;
    r(x2, y2, z2); st.mBodyPoint2 = this.rv;
    r(fx2, fy2, fz2); st.mFixedPoint2 = this.rv;
    st.mRatio = ratio; st.mMinLength = min; st.mMaxLength = max;
    return this.constrain(st, a, b);
  }

  /** Pulley j's rope length now (m), or NaN if it is gone. */
  ropeLength(j: number): number {
    const o = this.joints.get(j);
    return o ? this.J.castObject(o.c, this.J.PulleyConstraint).GetCurrentLength() : NaN;
  }

  /**
   * Gears: the body of hinge j2 turns `ratio` times as far as that of hinge j1, the other way (meshed teeth; a
   * negative ratio, the same way: a chain); best a whole number or one over one. Hinges made by joinHingeAt; unjoining
   * either takes the gear. Returns its handle.
   */
  joinGear(j1: number, j2: number, ratio: number): number {
    // (the engine's: gear 1's turn = −mRatio × gear 2's, its error taken mod 2π: so the faster is its gear 1 and mRatio
    // a whole number, or a hinge passing ±π would jump the other by a part of a turn; measured, at 1/3 it locks up)
    const fast = Math.abs(ratio) >= 1, [g1, g2] = fast ? [j2, j1] : [j1, j2];
    const J = this.J, o1 = this.joints.get(g1)!, o2 = this.joints.get(g2)!, st = new J.GearConstraintSettings();
    st.mSpace = J.EConstraintSpace_WorldSpace;
    this.v.Set(...o1.axis!); st.mHingeAxis1 = this.v;
    this.v.Set(...o2.axis!); st.mHingeAxis2 = this.v;
    st.mRatio = fast ? ratio : 1 / ratio;
    const j = this.constrain(st, o1.b, o2.b);
    J.castObject(this.joints.get(j)!.c, J.GearConstraint).SetConstraints(o1.c, o2.c);
    this.joints.get(j)!.on = [j1, j2];
    return j;
  }

  /**
   * A rack and pinion: the body of slider js slides `pitch` m along its axis for each rad the body of hinge jh turns
   * (positive with positive). Joints made by joinHingeAt and joinSliderAt; unjoining either takes it. Returns its handle.
   */
  joinRack(jh: number, js: number, pitch: number): number {
    const J = this.J, oh = this.joints.get(jh)!, os = this.joints.get(js)!, st = new J.RackAndPinionConstraintSettings();
    st.mSpace = J.EConstraintSpace_WorldSpace;
    this.v.Set(...oh.axis!); st.mHingeAxis = this.v;
    this.v.Set(...os.axis!); st.mSliderAxis = this.v;
    // (the engine's: the pinion's turn = mRatio × the rack's slide)
    st.mRatio = 1 / pitch;
    const j = this.constrain(st, oh.b, os.b);
    J.castObject(this.joints.get(j)!.c, J.RackAndPinionConstraint).SetConstraints(oh.c, os.c);
    this.joints.get(j)!.on = [jh, js];
    return j;
  }

  /** Joint j switched off (it holds nothing, a clutch let out) or on again; its bodies woken. Nothing if it is gone. */
  enable(j: number, on: boolean): void {
    const o = this.joints.get(j);
    if (!o || o.c.GetEnabled() === on) return;
    o.c.SetEnabled(on);
    for (const h of [o.a, o.b]) { const body = this.bodies[h]; if (body) this.bi.ActivateBody(body.GetID()); }
  }

  /** (a = −1: b is joined to the world itself, a gate on its post) */
  private constrain(st: Jolt.TwoBodyConstraintSettings, a: number, b: number, axis?: [number, number, number], post = a < 0 ? this.post(b) : undefined): number {
    const A = this.bodies[post ?? a]!, B = this.bodies[b]!;
    const c = st.Create(A, B);
    this.J.destroy(st);
    this.sys.AddConstraint(c);
    if (a >= 0) this.bi.ActivateBody(A.GetID());
    this.bi.ActivateBody(B.GetID());
    const j = this.nextJoint++;
    this.joints.set(j, { c, a, b, axis, post });
    return j;
  }

  /**
   * What a joint to the world (a = −1) holds to: a static post of its own 1 km under b, which rebase() moves as it moves
   * every body. Held to the engine's own fixed body, it was pulled back to where the origin had been once woken.
   */
  private post(b: number): number {
    const p = this.bodies[b]!.GetPosition();
    return this.add(new this.J.SphereShape(0.05), p.GetX() + this.ox, p.GetY() + this.oy - 1000, p.GetZ() + this.oz, 0, 0, 0, 1, 'static');
  }

  /** Removes a joint (nothing if it is gone already), and the gears that work through it. */
  unjoin(j: number): void {
    const o = this.joints.get(j);
    if (!o) return;
    for (const [k, g] of this.joints) if (g.on?.includes(j)) this.unjoin(k);
    this.sys.RemoveConstraint(o.c);
    for (const h of [o.a, o.b]) { const body = this.bodies[h]; if (body) this.bi.ActivateBody(body.GetID()); }
    this.joints.delete(j);
    if (o.post !== undefined) this.remove(o.post);
  }

  /** Whether joint j still exists (remove() of either body removes it). */
  joined(j: number): boolean {
    return this.joints.has(j);
  }

  /** Hinge (or slider, or cable) j's motor: b turned on a at `speed` rad/s about the hinge (slid m/s along it), with at most `torque` N·m (N) (0: off, its friction holds it again). Nothing if j is gone or none of those. */
  motor(j: number, speed: number, torque: number): void {
    const h = this.driven(j, torque);
    if (!h) return;
    const on = torque > 0 ? this.J.EMotorState_Velocity : this.J.EMotorState_Off;
    if (h instanceof this.J.PathConstraint) { h.SetTargetVelocity(speed); h.SetPositionMotorState(on); return; }
    if (h instanceof this.J.SliderConstraint) h.SetTargetVelocity(speed); else h.SetTargetAngularVelocity(speed);
    h.SetMotorState(on);
  }

  /** Hinge (or slider) j's motor: b turned on a to `angle` (rad from where it was joined; a slider's m) and held there, with at most `torque` N·m (N). */
  motorTo(j: number, angle: number, torque: number): void {
    const h = this.driven(j, torque);
    if (!h) return;
    const on = torque > 0 ? this.J.EMotorState_Position : this.J.EMotorState_Off;
    if (h instanceof this.J.PathConstraint) { h.SetTargetPathFraction(angle); h.SetPositionMotorState(on); return; }
    if (h instanceof this.J.SliderConstraint) h.SetTargetPosition(angle); else h.SetTargetAngle(angle);
    h.SetMotorState(on);
  }

  /**
   * Joint j's motors hold b as it was when joined to a (a hinge at its angle then, a swing-twist at its turn then), with
   * at most `torque` N·m, springing at 6 Hz, critically damped (a limp body's muscles: at the engine's 2 Hz a thrown
   * body's legs still fold back); 0 lets it go. Nothing if j is gone or neither.
   */
  holdPose(j: number, torque: number): void {
    const J = this.J, o = this.joints.get(j), t = o?.c.GetSubType(), on = torque > 0 ? J.EMotorState_Position : J.EMotorState_Off;
    const set = (m: Jolt.MotorSettings) => { m.mMaxTorqueLimit = torque; m.mMinTorqueLimit = -torque; m.mSpringSettings.mFrequency = 6; m.mSpringSettings.mDamping = 1; };
    if (t === J.EConstraintSubType_Hinge) {
      const h = J.castObject(o!.c, J.HingeConstraint);
      set(h.GetMotorSettings()); h.SetTargetAngle(0); h.SetMotorState(on);
    } else if (t === J.EConstraintSubType_SwingTwist) {
      const s = J.castObject(o!.c, J.SwingTwistConstraint);
      set(s.GetSwingMotorSettings()); set(s.GetTwistMotorSettings());
      this.q.Set(0, 0, 0, 1); s.SetTargetOrientationCS(this.q);
      s.SetSwingMotorState(on); s.SetTwistMotorState(on);
    }
  }

  /**
   * The force (N) a joint held its bodies together with over the last step: the engine's summed impulse along the
   * joint's held directions, over the step. NaN once it is gone. (Torque a joint takes is not counted.)
   */
  force(j: number): number {
    const o = this.joints.get(j), J = this.J;
    if (!o) return NaN;
    const t = o.c.GetSubType(), v3 = (v: { Length(): number }) => v.Length();
    let l: number;
    if (t === J.EConstraintSubType_Distance) l = Math.abs(J.castObject(o.c, J.DistanceConstraint).GetTotalLambdaPosition());
    else if (t === J.EConstraintSubType_Slider) { const v = J.castObject(o.c, J.SliderConstraint).GetTotalLambdaPosition(); l = Math.hypot(v.GetComponent(0), v.GetComponent(1)); }
    else if (t === J.EConstraintSubType_Hinge) l = v3(J.castObject(o.c, J.HingeConstraint).GetTotalLambdaPosition());
    else if (t === J.EConstraintSubType_Point) l = v3(J.castObject(o.c, J.PointConstraint).GetTotalLambdaPosition());
    else if (t === J.EConstraintSubType_Cone) l = v3(J.castObject(o.c, J.ConeConstraint).GetTotalLambdaPosition());
    else if (t === J.EConstraintSubType_SwingTwist) l = v3(J.castObject(o.c, J.SwingTwistConstraint).GetTotalLambdaPosition());
    else if (t === J.EConstraintSubType_SixDOF) l = v3(J.castObject(o.c, J.SixDOFConstraint).GetTotalLambdaPosition());
    else return 0; // shortcut: gears and racks report no force, read their hinges' instead if one must break
    return l / PHYS.dt;
  }

  /** Hinge j's angle (rad from where it was joined; a slider's m along it; a cable's fraction along it), or NaN if it is gone. */
  angle(j: number): number {
    const o = this.joints.get(j);
    if (!o) return NaN;
    const t = o.c.GetSubType();
    if (t === this.J.EConstraintSubType_Path) return this.J.castObject(o.c, this.J.PathConstraint).GetPathFraction();
    return t === this.J.EConstraintSubType_Slider ? this.J.castObject(o.c, this.J.SliderConstraint).GetCurrentPosition() : this.J.castObject(o.c, this.J.HingeConstraint).GetCurrentAngle();
  }

  private driven(j: number, limit: number): Jolt.HingeConstraint | Jolt.SliderConstraint | Jolt.PathConstraint | null {
    const J = this.J, o = this.joints.get(j), t = o?.c.GetSubType();
    if (!o || (t !== J.EConstraintSubType_Hinge && t !== J.EConstraintSubType_Slider && t !== J.EConstraintSubType_Path)) return null;
    const h = t === J.EConstraintSubType_Path ? J.castObject(o.c, J.PathConstraint) : t === J.EConstraintSubType_Slider ? J.castObject(o.c, J.SliderConstraint) : J.castObject(o.c, J.HingeConstraint);
    const m = h instanceof J.PathConstraint ? h.GetPositionMotorSettings() : h.GetMotorSettings();
    if (t !== J.EConstraintSubType_Hinge) { m.mMaxForceLimit = limit; m.mMinForceLimit = -limit; } else { m.mMaxTorqueLimit = limit; m.mMinTorqueLimit = -limit; }
    // (a motor on wakes what it turns and keeps it awake: asleep at the top of an overshoot, it would stay there; off, it may sleep)
    if (limit > 0) for (const b of [o.a, o.b]) { const body = this.bodies[b]; if (body) this.bi.ActivateBody(body.GetID()); }
    // (set only when it changes: allowing sleep restarts the body's sleep timer)
    const body = this.bodies[o.b];
    if (body && body.GetAllowSleeping() !== limit <= 0) body.SetAllowSleeping(limit <= 0);
    return h;
  }

  // ---- banners (cloth) ----
  private cloths: (Cloth | null)[] = [];
  private clothSpare: number[] = [];

  /**
   * Hangs a banner of nx × ny points s apart (m) by its top row, which runs from (x, y, z) along the unit vector
   * (ux, 0, uz) and is held there; the rest hangs straight down from it. Or in a shape of its own: `shape` each point's
   * place about (x, y, z) (3 numbers a point, row by row), `held` 1 for each point held there (a tent's ridge and
   * pegs). Returns its handle.
   * shortcut: a hanging banner goes through the land, a ruin's pillar and other banners (actors and moving bodies hold
   * it back); meeting the land costs about four times the step (≈55 µs a banner, measured), add a CLOTH–STATIC pair if
   * banners must drape on it.
   */
  addCloth(nx: number, ny: number, s: number, x: number, y: number, z: number, ux: number, uz: number, shape?: Float32Array, held?: Uint8Array): number {
    const tri = new Int32Array((nx - 1) * (ny - 1) * 6), cur = new Float64Array(nx * ny * 3);
    const rest = shape ?? new Float32Array(nx * ny * 3), pin = held ?? new Uint8Array(nx * ny);
    for (let j = 0, t = 0; j + 1 < ny; j++) for (let k = 0; k + 1 < nx; k++, t += 6) {
      const a = j * nx + k, b = a + 1, c = a + nx, d = c + 1;
      tri[t] = a; tri[t + 1] = c; tri[t + 2] = b; tri[t + 3] = b; tri[t + 4] = c; tri[t + 5] = d;
    }
    for (let j = 0; j < ny; j++) for (let k = 0; k < nx; k++) {
      const o = 3 * (j * nx + k);
      if (!shape) { rest[o] = k * s * ux; rest[o + 1] = -j * s; rest[o + 2] = k * s * uz; }
      if (!held) pin[j * nx + k] = j === 0 ? 1 : 0;
      cur[o] = x + rest[o]; cur[o + 1] = y + rest[o + 1]; cur[o + 2] = z + rest[o + 2];
    }
    const n = tri.length / 3, c = this.clothSpare.pop() ?? this.cloths.length, cl: Cloth = {
      id: c, nx, ny, s, ax: x, ay: y, az: z, ux, uz, tri, live: new Uint8Array(n).fill(1), faces: Array.from(tri),
      hang: null, loose: null, prev: cur.slice(), cur, rest, pin, parked: false,
    };
    cl.hang = this.clothPart(cl, Array.from({ length: n }, (_, f) => f), false, null, true);
    this.cloths[c] = cl;
    return c;
  }

  /** Banner `c`'s points (3 numbers each, row by row from the top), between the last two steps as readInterpolated(). */
  readCloth(c: number, out: Float64Array): Float64Array {
    const cl = this.cloths[c];
    if (!cl) return out;
    const { prev, cur } = cl, a = this.alpha;
    for (let i = 0; i < cur.length; i++) out[i] = prev[i] + (cur[i] - prev[i]) * a;
    return out;
  }

  /** Banner `c`'s faces that still hold: three of its points each (readCloth's order). A new array after each tear. */
  clothFaces(c: number): readonly number[] { return this.cloths[c]?.faces ?? []; }

  /**
   * The wind (m/s) on banner `c` for the next step: call it before each step (advance()'s callback). Each face of the
   * part that hangs is pushed along its normal by the wind across it, less the face's own speed.
   * shortcut: the part torn off is not blown, give it the same push if rags must tumble in a gale.
   */
  clothWind(c: number, wx: number, wy: number, wz: number): void {
    const cl = this.cloths[c], part = cl?.hang;
    if (!cl || !part || !part.body.IsActive()) return;
    const { pts } = part, pin = cl.pin;
    // (each point of weight density · s²; shortcut: the rim's points weigh as much as the middle's, and are blown a
    // little harder for it)
    this.faceDrag(part.tri, part.base, (m) => pin[pts[m]] === 1, CLOTH.drag * PHYS.dt / (6 * CLOTH.density * cl.s * cl.s), wx, wy, wz);
  }

  /**
   * Each face of `tri` (3 vertices each, theirs from `base` in the engine's heap) pushed along its normal by the wind
   * (wx, wy, wz) across it, less the face's own speed: drag · area · (n̂·rel) · |rel|, a third to each of its vertices
   * not `held` (k = drag · dt over 6 times a vertex's weight).
   */
  private faceDrag(tri: Int32Array, base: number, held: (m: number) => boolean, k: number, wx: number, wy: number, wz: number): void {
    const F = this.J.HEAPF32;
    for (let f = 0; f < tri.length; f += 3) {
      const a = base + VTX * tri[f] + VPOS, b = base + VTX * tri[f + 1] + VPOS, d = base + VTX * tri[f + 2] + VPOS;
      const ex = F[b] - F[a], ey = F[b + 1] - F[a + 1], ez = F[b + 2] - F[a + 2];
      const fx = F[d] - F[a], fy = F[d + 1] - F[a + 1], fz = F[d + 2] - F[a + 2];
      const nx = ey * fz - ez * fy, ny = ez * fx - ex * fz, nz = ex * fy - ey * fx, n = Math.hypot(nx, ny, nz);
      if (n < 1e-9) continue;
      const V = VVEL - VPOS;
      const rx = wx - (F[a + V] + F[b + V] + F[d + V]) / 3, ry = wy - (F[a + V + 1] + F[b + V + 1] + F[d + V + 1]) / 3;
      const rz = wz - (F[a + V + 2] + F[b + V + 2] + F[d + V + 2]) / 3;
      const g = k * (nx * rx + ny * ry + nz * rz) * Math.hypot(rx, ry, rz) / n;
      // (never a held point's: a held point moves by its velocity)
      if (!held(tri[f])) { F[a + V] += g * nx; F[a + V + 1] += g * ny; F[a + V + 2] += g * nz; }
      if (!held(tri[f + 1])) { F[b + V] += g * nx; F[b + V + 1] += g * ny; F[b + V + 2] += g * nz; }
      if (!held(tri[f + 2])) { F[d + V] += g * nx; F[d + V + 1] += g * ny; F[d + V + 2] += g * nz; }
    }
  }

  /**
   * Cuts through banner `c`, six numbers each in `cuts` (from x0, y0, z0 to x1, y1, z1): the faces they cross tear,
   * and those within CLOTH.tear m of where they crossed; what no longer hangs from the top row falls as a soft body of
   * its own, which meets the land and crates and sleeps once still. False: none crossed it.
   */
  tearCloth(c: number, cuts: readonly number[]): boolean {
    const cl = this.cloths[c];
    if (!cl) return false;
    const { tri, live, cur } = cl, nf = live.length, np = cl.nx * cl.ny, torn = new Uint8Array(np);
    const tear = (f: number) => { live[f] = 0; torn[tri[3 * f]] = torn[tri[3 * f + 1]] = torn[tri[3 * f + 2]] = 1; };
    // (each hit: the face crossed and where)
    const hits: number[] = [];
    let first = -1;
    for (let q = 0; q < cuts.length; q += 6) {
      const x0 = cuts[q], y0 = cuts[q + 1], z0 = cuts[q + 2], x1 = cuts[q + 3], y1 = cuts[q + 4], z1 = cuts[q + 5];
      for (let f = 0; f < nf; f++) {
        if (!live[f]) continue;
        const t = crossing(cur, tri[3 * f], tri[3 * f + 1], tri[3 * f + 2], x0, y0, z0, x1, y1, z1);
        if (t < 0) continue;
        if (first < 0) first = q;
        hits.push(f, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, z0 + (z1 - z0) * t);
      }
    }
    if (!hits.length) return false;
    for (let h = 0; h < hits.length; h += 4) tear(hits[h]);
    for (let f = 0; f < nf; f++) {
      if (!live[f]) continue;
      let cx = 0, cy = 0, cz = 0;
      for (let e = 0; e < 3; e++) { const p = 3 * tri[3 * f + e]; cx += cur[p] / 3; cy += cur[p + 1] / 3; cz += cur[p + 2] / 3; }
      for (let h = 0; h < hits.length; h += 4) {
        if ((cx - hits[h + 1]) ** 2 + (cy - hits[h + 2]) ** 2 + (cz - hits[h + 3]) ** 2 < CLOTH.tear ** 2) { tear(f); break; }
      }
    }
    // the torn edges are dragged along the first cut that crossed: without it a piece cut off a flat banner in still air
    // lands standing on its edge, balanced
    const dx = cuts[first + 3] - cuts[first], dy = cuts[first + 4] - cuts[first + 1], dz = cuts[first + 5] - cuts[first + 2];
    const l = Math.hypot(dx, dy, dz);
    this.regroup(cl, torn, CLOTH.tug * dx / l, CLOTH.tug * dy / l, CLOTH.tug * dz / l);
    return true;
  }

  /**
   * Burns away each face of banner `c` whose three points `burnt` marks (1); what no longer hangs from the top row falls
   * as with tearCloth (not dragged). False: none went.
   */
  burnCloth(c: number, burnt: Uint8Array): boolean {
    const cl = this.cloths[c];
    if (!cl) return false;
    const { tri, live } = cl;
    let any = false;
    for (let f = 0; f < live.length; f++) if (live[f] && burnt[tri[3 * f]] && burnt[tri[3 * f + 1]] && burnt[tri[3 * f + 2]]) { live[f] = 0; any = true; }
    if (any) this.regroup(cl, new Uint8Array(cl.nx * cl.ny), 0, 0, 0);
    return any;
  }

  /**
   * A level slice through banner `c` at height `y`, as a blade sweeps out from (x, z) along (fx, fz) (a unit vector):
   * the faces it passes through within `reach` m and within `cos` of that way tear, and what no longer hangs falls as
   * with tearCloth. False: it passed through none.
   */
  sliceCloth(c: number, x: number, y: number, z: number, fx: number, fz: number, reach: number, cos: number): boolean {
    const cl = this.cloths[c];
    if (!cl) return false;
    const { tri, live, cur } = cl, torn = new Uint8Array(cl.nx * cl.ny);
    let any = false;
    for (let f = 0; f < live.length; f++) {
      if (!live[f]) continue;
      let up = 0, cx = 0, cz = 0;
      for (let e = 0; e < 3; e++) { const p = 3 * tri[3 * f + e]; if (cur[p + 1] >= y) up++; cx += cur[p] / 3; cz += cur[p + 2] / 3; }
      // (only the faces across the plane: those left are wholly above it or below, share no point, so all below comes away)
      if (up === 0 || up === 3) continue;
      const rx = cx - x, rz = cz - z, d = Math.hypot(rx, rz);
      if (d > reach || (d > 1e-6 && (rx * fx + rz * fz) / d < cos)) continue;
      live[f] = 0; torn[tri[3 * f]] = torn[tri[3 * f + 1]] = torn[tri[3 * f + 2]] = 1; any = true;
    }
    if (!any) return false;
    this.regroup(cl, torn, CLOTH.tug * fx, 0, CLOTH.tug * fz);
    return true;
  }

  /** After faces of `cl` tore (`torn`: their points): its parts made anew, the torn points but the top row given (tx, ty, tz) m/s. */
  private regroup(cl: Cloth, torn: Uint8Array, tx: number, ty: number, tz: number): void {
    const { tri, live } = cl, nf = live.length, np = cl.nx * cl.ny;
    // what still hangs: the faces joined (through faces) to the top row
    const root = Int32Array.from({ length: np }, (_, i) => i);
    const find = (i: number): number => { while (root[i] !== i) i = root[i] = root[root[i]]; return i; };
    for (let f = 0; f < nf; f++) if (live[f]) {
      const a = find(tri[3 * f]);
      for (let e = 1; e < 3; e++) { const b = find(tri[3 * f + e]); if (b !== a) root[b] = a; }
    }
    const held = new Uint8Array(np);
    for (let p = 0; p < np; p++) if (cl.pin[p]) held[find(p)] = 1;
    const hang: number[] = [], loose: number[] = [];
    cl.faces = [];
    for (let f = 0; f < nf; f++) if (live[f]) {
      (held[find(tri[3 * f])] ? hang : loose).push(f);
      cl.faces.push(tri[3 * f], tri[3 * f + 1], tri[3 * f + 2]);
    }
    const same = (part: ClothPart | null, ids: number[]) => (part ? part.faces : []).join() === ids.join();
    const oldHang = cl.hang, oldLoose = cl.loose;
    if (same(oldHang, hang) && same(oldLoose, loose)) return;
    // the parts are made anew from where their points are and how fast they go
    // shortcut: a new part's bounds are its points at rest until its first step, so it may miss a body for that step
    const state = new Float64Array(np * 6);
    this.clothSave(oldHang, state); this.clothSave(oldLoose, state);
    for (let p = 0; p < np; p++) if (torn[p] && !cl.pin[p]) { state[6 * p + 3] += tx; state[6 * p + 4] += ty; state[6 * p + 5] += tz; }
    if (!same(oldHang, hang)) { cl.hang = this.clothPart(cl, hang, false, state, oldHang ? oldHang.body.IsActive() : true); this.dropClothPart(oldHang); }
    if (!same(oldLoose, loose)) { cl.loose = this.clothPart(cl, loose, true, state, true); cl.parked = false; this.dropClothPart(oldLoose); }
  }

  /** Wakes banner `c` (on) or puts it to sleep, if it is not so already: asleep, it is not stepped and the wind does not
   *  stir it. It never sleeps on its own, and what wakes it (its pole, as it leaves the engine) is not told: call it each
   *  frame. What was torn off it is left alone: it sleeps on its own once still, and wakes when something meets it
   *  (holdLoose keeps it asleep where the land's window does not hold it). */
  wakeCloth(c: number, on: boolean): void {
    const part = this.cloths[c]?.hang;
    if (!part || part.body.IsActive() === on) return;
    if (on) this.bi.ActivateBody(part.body.GetID()); else this.bi.DeactivateBody(part.body.GetID());
  }

  /**
   * Once a frame: what was torn off banner `c`, while it is awake where the land's window does not hold every point of
   * it, put to sleep where it is (awake there it falls through the land: 46 m in 2 s, measured), and woken once the
   * window holds it all again if it was put so. Put to sleep again each frame something wakes it (the banner's pole and
   * bar, awake for the frames before they leave the engine, did: it fell a frame's way).
   */
  holdLoose(c: number): void {
    const cl = this.cloths[c], part = cl?.loose;
    if (!cl || !part) return;
    let held = true;
    for (let i = 0; held && i < part.pts.length; i++) { const p = 3 * part.pts[i]; held = this.windowHolds(cl.cur[p], cl.cur[p + 2], 0); }
    const id = part.body.GetID();
    if (!held && part.body.IsActive()) { this.bi.DeactivateBody(id); cl.parked = true; }
    else if (held && cl.parked) { this.bi.ActivateBody(id); cl.parked = false; }
  }

  /** Takes banner `c`, and what was torn off it, out of the world; its handle is given out again. */
  removeCloth(c: number): void {
    const cl = this.cloths[c];
    if (!cl) return;
    this.dropClothPart(cl.hang); this.dropClothPart(cl.loose);
    this.cloths[c] = null;
    this.clothSpare.push(c);
  }

  // ---- skinned cloth (clothes on a body) ----
  private skins: (Skinned | null)[] = [];
  private skinSpare: number[] = [];
  private c4: Jolt.Vec4 | null = null;

  /**
   * Cloth `k` (SkinCut) on a body's joints as the engine's skinned cloth (its skinned constraints, made for clothes on a
   * body), its body made at (x, y, z) world m. It meets nothing (the ghost layer) and never sleeps. Hang it (skinSkinned,
   * hard) before its first step. Returns its handle.
   */
  addSkinned(k: SkinCut, x: number, y: number, z: number): number {
    const J = this.J, n = k.held.length, tri = k.faces, nj = k.rest.length / 3;
    let area = 0;
    for (let t = 0; t < tri.length; t += 3) area += triArea(k.shape, tri[t], tri[t + 1], tri[t + 2]);
    // (each point's weight its share of the cloth: shortcut, the rim's weigh as much as the middle's, as a banner's)
    const mass = k.density * area / n;
    // (the shared settings are counted references, freed with the body: never destroyed here)
    const ss = new J.SoftBodySharedSettings(), v = new J.SoftBodySharedSettingsVertex();
    for (let i = 0; i < n; i++) {
      v.mPosition.x = k.shape[3 * i]; v.mPosition.y = k.shape[3 * i + 1]; v.mPosition.z = k.shape[3 * i + 2];
      v.mInvMass = k.held[i] ? 0 : 1 / mass;
      ss.mVertices.push_back(v);
    }
    J.destroy(v);
    for (let t = 0; t < tri.length; t += 3) {
      const f = new J.SoftBodySharedSettingsFace(tri[t], tri[t + 1], tri[t + 2], 0);
      ss.AddFace(f);
      J.destroy(f);
    }
    // (joint j's inverse bind takes the shape's frame to its own: moved to its place at rest, its axes the shape's)
    const c4 = this.c4 ??= new J.Vec4();
    ss.mInvBindMatrices.resize(nj);
    for (let j = 0; j < nj; j++) {
      const ib = ss.mInvBindMatrices.at(j);
      ib.mJointIndex = j;
      c4.Set(-k.rest[3 * j], -k.rest[3 * j + 1], -k.rest[3 * j + 2], 1);
      ib.mInvBind.SetColumn4(3, c4);
    }
    ss.mSkinnedConstraints.resize(n);
    for (let i = 0; i < n; i++) {
      const s = ss.mSkinnedConstraints.at(i);
      s.mVertex = i;
      for (let q = 0; q < 4; q++) { const wt = s.get_mWeights(q); wt.mInvBindIndex = k.bone[4 * i + q]; wt.mWeight = k.weight[4 * i + q]; }
      s.mMaxDistance = k.held[i] ? 0 : k.reach[i]; s.mBackStopDistance = k.stop[i]; s.mBackStopRadius = k.round[i];
    }
    const at = new J.SoftBodySharedSettingsVertexAttributes();
    at.mCompliance = 0; at.mShearCompliance = 0; at.mBendCompliance = k.bend;
    at.mLRAType = J.SoftBodySharedSettings_ELRAType_GeodesicDistance; at.mLRAMaxDistanceMultiplier = 1;
    ss.CreateConstraints(at, 1, J.SoftBodySharedSettings_EBendType_Distance, 0.1);
    J.destroy(at);
    ss.CalculateSkinnedConstraintNormals();
    ss.Optimize();
    this.rv.Set(x - this.ox, y - this.oy, z - this.oz);
    this.q.Set(0, 0, 0, 1);
    const cs = new J.SoftBodyCreationSettings(ss, this.rv, this.q, LAYER.GHOST);
    cs.mUpdatePosition = true; cs.mNumIterations = k.passes; cs.mAllowSleeping = false;
    cs.mVertexRadius = 0; cs.mLinearDamping = k.damping; cs.mUserData = 0;
    const body = this.bi.CreateSoftBody(cs);
    J.destroy(cs);
    this.bi.AddBody(body.GetID(), J.EActivation_Activate);
    const mp = J.castObject(body.GetMotionProperties(), J.SoftBodyMotionProperties);
    const joint = new J.ArrayMat44();
    joint.resize(nj);
    const c = this.skinSpare.pop() ?? this.skins.length;
    this.skins[c] = { body, mp, tri, held: k.held, base: J.getPointer(mp.GetVertex(0)) >> 2, joint, at: J.getPointer(joint.data()) >> 2, nj, mass };
    return c;
  }

  /**
   * Hangs skinned cloth `c` for its next step from its joints as they are now: M holds 12 numbers a joint, its frame's
   * axes as columns (9) then its place (world m). `hard` puts every point where its skin puts it at once, still (cloth
   * just made, or its wearer carried off).
   */
  skinSkinned(c: number, M: ArrayLike<number>, hard: boolean): void {
    const sk = this.skins[c];
    if (!sk) return;
    const J = this.J, p = sk.body.GetCenterOfMassPosition(), F = J.HEAPF32;
    // (each joint's matrix from the body's middle, as the engine takes it: 4 columns of 4 floats in its heap)
    const ox = this.ox + p.GetX(), oy = this.oy + p.GetY(), oz = this.oz + p.GetZ();
    for (let j = 0; j < sk.nj; j++) {
      const o = 12 * j, f = sk.at + 16 * j;
      for (let a = 0; a < 3; a++) { F[f + 4 * a] = M[o + 3 * a]; F[f + 4 * a + 1] = M[o + 3 * a + 1]; F[f + 4 * a + 2] = M[o + 3 * a + 2]; F[f + 4 * a + 3] = 0; }
      F[f + 12] = M[o + 9] - ox; F[f + 13] = M[o + 10] - oy; F[f + 14] = M[o + 11] - oz; F[f + 15] = 1;
    }
    sk.mp.SkinVertices(sk.body.GetCenterOfMassTransform(), sk.joint.data(), sk.nj, hard, this.jolt.GetTempAllocator());
  }

  /** The wind (m/s) on skinned cloth `c` for the next step (before it): each face pushed as a banner's is (faceDrag). */
  skinnedWind(c: number, wx: number, wy: number, wz: number): void {
    const sk = this.skins[c];
    if (sk) this.faceDrag(sk.tri, sk.base, (m) => sk.held[m] === 1, CLOTH.drag * PHYS.dt / (6 * sk.mass), wx, wy, wz);
  }

  /** Skinned cloth `c`'s points as it last stepped (world m, 3 numbers a point, as its cut) into `out`. */
  readSkinned(c: number, out: Float64Array): Float64Array {
    const sk = this.skins[c];
    if (!sk) return out;
    const F = this.J.HEAPF32, p = sk.body.GetCenterOfMassPosition();
    const x = p.GetX() + this.ox, y = p.GetY() + this.oy, z = p.GetZ() + this.oz;
    for (let i = 0; i < sk.held.length; i++) {
      const o = sk.base + VTX * i + VPOS;
      out[3 * i] = F[o] + x; out[3 * i + 1] = F[o + 1] + y; out[3 * i + 2] = F[o + 2] + z;
    }
    return out;
  }

  /** Takes skinned cloth `c` out of the engine. */
  removeSkinned(c: number): void {
    const sk = this.skins[c];
    if (!sk) return;
    this.bi.RemoveBody(sk.body.GetID());
    this.bi.DestroyBody(sk.body.GetID());
    this.J.destroy(sk.joint);
    this.skins[c] = null;
    this.skinSpare.push(c);
  }

  private balls: (Ball | null)[] = [];
  /** The world's gravity (m/s², down): setGravity. */
  gravity = 0;
  private ballSpare: number[] = [];

  /**
   * A soft ball of radius `r` m about (x, y, z): the engine's soft body of 42 points (80 faces) closed round a gas at
   * `pressure` (the engine's n·R·T, in Pa·m³: the gas pushes each face out by pressure / volume × its area), `mass`
   * kg in all. It meets the land, ruins, moving bodies and actors, and sleeps once still. `roll`: its rolling
   * resistance, the share of gravity that slows it while it touches anything (it holds on slopes up to that).
   * Returns its handle.
   */
  addBall(r: number, x: number, y: number, z: number, mass: number, pressure: number, roll = 0): number {
    return this.addRound(r, x, y, z, mass, pressure, roll, -1, BALL);
  }

  /**
   * A slime of radius `r` m about (x, y, z) (docs/PHYSICS.md, "Slimes"): a ball's skin, soft (JELLY), round a 43rd point
   * at its middle tied to each of its skin's, each face's tetrahedron with that point kept to its rest volume (the
   * engine's volume constraints, `give` their compliance, 0 hard) and no gas: squashed, it bulges. `mass` kg in all;
   * `roll` as a ball's. A ball in all else (readBall and the rest; its middle point is in no face). Returns its handle.
   */
  addSlime(r: number, x: number, y: number, z: number, mass: number, give: number, roll = 0): number {
    return this.addRound(r, x, y, z, mass, 0, roll, give, JELLY);
  }

  /** A ball (give < 0) or a slime (give ≥ 0, a middle point held to each face's volume), as addBall and addSlime. */
  private addRound(r: number, x: number, y: number, z: number, mass: number, pressure: number, roll: number, give: number, skin: { stiff: number; bend: number; passes: number; spoke?: number }): number {
    const J = this.J, { pts, faces } = icosphere(1), core = give >= 0;
    if (core) pts.push(0, 0, 0);
    const n = pts.length / 3, ss = new J.SoftBodySharedSettings(), v = new J.SoftBodySharedSettingsVertex();
    for (let i = 0; i < n; i++) {
      v.mPosition.x = pts[3 * i] * r; v.mPosition.y = pts[3 * i + 1] * r; v.mPosition.z = pts[3 * i + 2] * r;
      v.mInvMass = n / mass;
      ss.mVertices.push_back(v);
    }
    J.destroy(v);
    for (let f = 0; f < faces.length; f += 3) {
      const face = new J.SoftBodySharedSettingsFace(faces[f], faces[f + 1], faces[f + 2], 0);
      ss.AddFace(face);
      J.destroy(face);
    }
    const at = new J.SoftBodySharedSettingsVertexAttributes();
    at.mCompliance = skin.stiff; at.mShearCompliance = skin.stiff; at.mBendCompliance = skin.bend;
    ss.CreateConstraints(at, 1, J.SoftBodySharedSettings_EBendType_Distance, 0.1);
    J.destroy(at);
    if (core) {
      for (let f = 0; f < faces.length; f += 3) {
        const t = new J.SoftBodySharedSettingsVolume(n - 1, faces[f], faces[f + 1], faces[f + 2], give);
        ss.mVolumeConstraints.push_back(t);
        J.destroy(t);
      }
      ss.CalculateVolumeConstraintVolumes();
      for (let i = 0; i < n - 1; i++) { const e = new J.SoftBodySharedSettingsEdge(n - 1, i, skin.spoke ?? 0); ss.mEdgeConstraints.push_back(e); J.destroy(e); }
      ss.CalculateEdgeLengths();
    }
    ss.Optimize();
    this.rv.Set(x - this.ox, y - this.oy, z - this.oz);
    this.q.Set(0, 0, 0, 1);
    const cs = new J.SoftBodyCreationSettings(ss, this.rv, this.q, LAYER.MOVING);
    cs.mUpdatePosition = false; cs.mNumIterations = skin.passes; cs.mAllowSleeping = true; cs.mPressure = pressure;
    cs.mVertexRadius = BALL.radius; cs.mLinearDamping = BALL.damping; cs.mFriction = BALL.friction; cs.mUserData = 0;
    const body = this.bi.CreateSoftBody(cs);
    J.destroy(cs);
    const mp = J.castObject(body.GetMotionProperties(), J.SoftBodyMotionProperties);
    const base = J.getPointer(mp.GetVertex(0)) >> 2;
    this.bi.AddBody(body.GetID(), J.EActivation_Activate);
    const cur = new Float64Array(3 * n);
    for (let i = 0; i < n; i++) { cur[3 * i] = x + pts[3 * i] * r; cur[3 * i + 1] = y + pts[3 * i + 1] * r; cur[3 * i + 2] = z + pts[3 * i + 2] * r; }
    const b = this.ballSpare.pop() ?? this.balls.length;
    this.balls[b] = { body, base, n, ax: x, ay: y, az: z, faces, prev: cur.slice(), cur, roll, still: 0, v: [0, 0, 0], touch: [], at: -1 };
    this.softs.set(J.getPointer(body), { ball: b });
    return b;
  }

  /** How many points ball `b` has (readBall writes 3 numbers each). */
  ballPoints(b: number): number { return this.balls[b]?.n ?? 0; }

  /** Ball `b`'s faces: three of its points each (readBall's order), wound outward. */
  ballFaces(b: number): readonly number[] { return this.balls[b]?.faces ?? []; }

  /** Ball `b`'s points (world m), between the last two steps as readInterpolated(). */
  readBall(b: number, out: Float64Array): Float64Array {
    const o = this.balls[b];
    if (!o) return out;
    const { prev, cur } = o, a = this.alpha;
    for (let i = 0; i < cur.length; i++) out[i] = prev[i] + (cur[i] - prev[i]) * a;
    return out;
  }

  /** Whether ball `b` is awake (moving, or not long still). */
  ballAwake(b: number): boolean { return !!this.balls[b]?.body.IsActive(); }

  /** Takes ball `b` out of the world; its handle is given out again. */
  removeBall(b: number): void {
    const o = this.balls[b];
    if (!o) return;
    this.softs.delete(this.J.getPointer(o.body));
    this.bi.RemoveBody(o.body.GetID());
    this.bi.DestroyBody(o.body.GetID());
    this.balls[b] = null;
    this.ballSpare.push(b);
  }

  /** Ball `b`'s middle (its points' mean, world m) into out[0..2] and their mean velocity (m/s) into out[3..5], as the engine holds them. */
  ballState(b: number, out: Float64Array): Float64Array {
    const o = this.balls[b];
    if (!o) return out;
    const F = this.J.HEAPF32;
    out.fill(0, 0, 6);
    for (let m = 0; m < o.n; m++) for (let e = 0; e < 3; e++) { out[e] += F[o.base + VTX * m + VPOS + e]; out[3 + e] += F[o.base + VTX * m + VVEL + e]; }
    for (let e = 0; e < 6; e++) out[e] /= o.n;
    out[0] += o.ax; out[1] += o.ay; out[2] += o.az;
    return out;
  }

  /**
   * Ball `b` moved whole, its shape and turning kept, so that its middle is (x, y, z) (world m) and its points' mean
   * velocity (vx, vy, vz) m/s; `rest`: still there instead (it sleeps once its own steps find it so). Woken either way.
   * Drawn from where it was to there over the next step.
   */
  setBall(b: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, rest: boolean): void {
    const o = this.balls[b];
    if (!o) return;
    const F = this.J.HEAPF32, s = this.ballState(b, new Float64Array(6)), d = [x - s[0], y - s[1], z - s[2], vx - s[3], vy - s[4], vz - s[5]];
    for (let m = 0; m < o.n; m++) {
      const q = o.base + VTX * m;
      for (let e = 0; e < 3; e++) {
        F[q + VPOS + e] += d[e];
        F[q + VVEL + e] = rest ? 0 : F[q + VVEL + e] + d[3 + e];
      }
      o.cur[3 * m] = F[q + VPOS] + o.ax; o.cur[3 * m + 1] = F[q + VPOS + 1] + o.ay; o.cur[3 * m + 2] = F[q + VPOS + 2] + o.az;
    }
    o.still = 0;
    this.bi.ActivateBody(o.body.GetID());
  }

  /** Adds (vx, vy, vz) m/s to every point of ball `b` (a kick), waking it. */
  pushBall(b: number, vx: number, vy: number, vz: number): void {
    const o = this.balls[b];
    if (!o) return;
    this.bi.ActivateBody(o.body.GetID());
    o.still = 0;
    const F = this.J.HEAPF32;
    for (let m = 0; m < o.n; m++) { const q = o.base + VTX * m + VVEL; F[q] += vx; F[q + 1] += vy; F[q + 2] += vz; }
  }

  /**
   * Before a step: awake ball `o` touching anything (a point of it within its radius + 1 cm of its collision plane, the
   * vertex's words 12–15, n·p + d, in its body's frame) has its mean velocity slowed by roll · g · dt, every point alike
   * (its shape untouched), never past still. (The vertex's colliding shape index reads −1 between steps: not used.)
   * shortcut: a point that has left all shapes keeps the last plane it had; were a ball to hang just over a ledge's
   * plane it would still be slowed, track contacts if that shows.
   */
  private ballRoll(o: Ball): void {
    if (!o.body.IsActive()) return;
    const F = this.J.HEAPF32;
    let touch = false, vx = 0, vy = 0, vz = 0;
    for (let m = 0; m < o.n; m++) {
      const q = o.base + VTX * m, p = q + VPOS;
      if (F[q + 12] * F[p] + F[q + 13] * F[p + 1] + F[q + 14] * F[p + 2] + F[q + 15] <= BALL.radius + 0.01) touch = true;
      vx += F[q + VVEL]; vy += F[q + VVEL + 1]; vz += F[q + VVEL + 2];
    }
    const sp = Math.hypot(vx, vy, vz) / o.n, stop = o.roll * this.gravity * PHYS.dt;
    o.still = touch && sp <= stop ? o.still + 1 : 0;
    if (o.still >= BALL.rest) { o.still = 0; this.bi.DeactivateBody(o.body.GetID()); return; }
    if (!touch || sp < 1e-6) return;
    const k = Math.min(sp, stop) / (sp * o.n);
    vx *= k; vy *= k; vz *= k;
    for (let m = 0; m < o.n; m++) { const q = o.base + VTX * m + VVEL; F[q] -= vx; F[q + 1] -= vy; F[q + 2] -= vz; }
  }

  /** Ball `o`'s points as it last stepped (if it did, awake). */
  private ballSync(o: Ball): void {
    // (touching nothing this step: the listener was not told of it)
    if (o.at !== this.steps) o.touch.length = 0;
    o.v[0] = o.v[1] = o.v[2] = 0;
    if (!o.body.IsActive()) return;
    const F = this.J.HEAPF32, { base, cur, v } = o;
    for (let m = 0; m < o.n; m++) {
      const q = base + VTX * m + VPOS, u = base + VTX * m + VVEL;
      cur[3 * m] = F[q] + o.ax; cur[3 * m + 1] = F[q + 1] + o.ay; cur[3 * m + 2] = F[q + 2] + o.az;
      v[0] += F[u] / o.n; v[1] += F[u + 1] / o.n; v[2] += F[u + 2] / o.n;
    }
  }

  private strands: (Strand | null)[] = [];
  /** The land's height at (x, z) (world m) where the window does not reach, for ropes there (a cut zipline's far half). */
  beyond: ((x: number, z: number) => number) | null = null;
  private strandSpare: number[] = [];

  /**
   * A rope `len` m long from (x1, y1, z1) to (x2, y2, z2): the engine's soft body of n + 1 points, n pieces of len / n
   * that do not stretch, laid hanging (the curve joints.hang draws). Its two ends stay where they are held (holdRope),
   * or, `loose`, only the first, the far one going where the rope takes it (a cut rope); the rest hangs, swings and
   * lies on the land and ruins, and sleeps once still. Returns its handle.
   */
  addRope(len: number, n: number, x1: number, y1: number, z1: number, x2: number, y2: number, z2: number, loose = false): number {
    const J = this.J, ss = new J.SoftBodySharedSettings(), v = new J.SoftBodySharedSettingsVertex();
    const d = Math.hypot(x2 - x1, y2 - y1, z2 - z1), s = len > d ? Math.min(len / 2, Math.sqrt(3 * d * (len - d) / 8)) : 0;
    const cur = new Float64Array(3 * (n + 1));
    for (let i = 0; i <= n; i++) {
      const t = i / n, x = (x2 - x1) * t, y = (y2 - y1) * t - 4 * s * t * (1 - t), z = (z2 - z1) * t;
      cur[3 * i] = x1 + x; cur[3 * i + 1] = y1 + y; cur[3 * i + 2] = z1 + z;
      v.mPosition.x = x; v.mPosition.y = y; v.mPosition.z = z;
      v.mInvMass = i === 0 || (i === n && !loose) ? 0 : n / (ROPE.kg * len);
      ss.mVertices.push_back(v);
    }
    J.destroy(v);
    for (let i = 0; i < n; i++) {
      const e = new J.SoftBodySharedSettingsEdge(i, i + 1, 0);
      e.mRestLength = len / n;
      ss.mEdgeConstraints.push_back(e);
      J.destroy(e);
    }
    ss.Optimize();
    this.rv.Set(x1 - this.ox, y1 - this.oy, z1 - this.oz);
    this.q.Set(0, 0, 0, 1);
    const cs = new J.SoftBodyCreationSettings(ss, this.rv, this.q, LAYER.ROPE);
    cs.mUpdatePosition = false; cs.mNumIterations = ROPE.passes; cs.mAllowSleeping = true;
    cs.mVertexRadius = ROPE.radius; cs.mLinearDamping = ROPE.damping; cs.mFriction = ROPE.friction; cs.mUserData = 0;
    const body = this.bi.CreateSoftBody(cs);
    J.destroy(cs);
    const mp = J.castObject(body.GetMotionProperties(), J.SoftBodyMotionProperties);
    const base = J.getPointer(mp.GetVertex(0)) >> 2;
    this.bi.AddBody(body.GetID(), J.EActivation_Activate);
    const r = this.strandSpare.pop() ?? this.strands.length;
    this.strands[r] = { body, base, n: n + 1, ax: x1, ay: y1, az: z1, ends: Float64Array.of(x1, y1, z1, x2, y2, z2), loose, prev: cur.slice(), cur, ground: new Float64Array(3 * (n + 1)).fill(NaN), still: 0 };
    return r;
  }

  /** How many points rope `r` has (readRope writes 3 numbers each). */
  ropePoints(r: number): number { return this.strands[r]?.n ?? 0; }

  /**
   * Rope r's ends held at (x1, y1, z1) and (x2, y2, z2) from now on, going on at the speed they came there at over the
   * last `dt` s until held again (so it does not trail its ends by a frame). It wakes if they moved. A rope with a loose
   * end has only its first held (the second is not read).
   */
  holdRope(r: number, x1: number, y1: number, z1: number, x2: number, y2: number, z2: number, dt: number): void {
    const o = this.strands[r];
    if (!o) return;
    if (o.loose) { x2 = o.ends[3]; y2 = o.ends[4]; z2 = o.ends[5]; }
    const e = o.ends, moved = Math.max(Math.abs(x1 - e[0]), Math.abs(y1 - e[1]), Math.abs(z1 - e[2]), Math.abs(x2 - e[3]), Math.abs(y2 - e[4]), Math.abs(z2 - e[5]));
    if (moved < 1e-4 && !o.body.IsActive()) return;
    if (moved >= 1e-4) this.bi.ActivateBody(o.body.GetID());
    const F = this.J.HEAPF32, k = dt > 0 ? 1 / dt : 0, a = o.base + VTX * 0, b = o.base + VTX * (o.n - 1);
    F[a + VPOS] = x1 - o.ax; F[a + VPOS + 1] = y1 - o.ay; F[a + VPOS + 2] = z1 - o.az;
    F[a + VVEL] = (x1 - e[0]) * k; F[a + VVEL + 1] = (y1 - e[1]) * k; F[a + VVEL + 2] = (z1 - e[2]) * k;
    if (!o.loose) {
      F[b + VPOS] = x2 - o.ax; F[b + VPOS + 1] = y2 - o.ay; F[b + VPOS + 2] = z2 - o.az;
      F[b + VVEL] = (x2 - e[3]) * k; F[b + VVEL + 1] = (y2 - e[4]) * k; F[b + VVEL + 2] = (z2 - e[5]) * k;
    }
    e[0] = x1; e[1] = y1; e[2] = z1; e[3] = x2; e[4] = y2; e[5] = z2;
  }

  /** Rope r's points (world m), from one end to the other, between the last two steps as readInterpolated(). */
  readRope(r: number, out: Float64Array): Float64Array {
    const o = this.strands[r];
    if (!o) return out;
    const { prev, cur } = o, a = this.alpha;
    for (let i = 0; i < cur.length; i++) out[i] = prev[i] + (cur[i] - prev[i]) * a;
    return out;
  }

  /** Whether rope r is awake (moving, or not long still). */
  ropeAwake(r: number): boolean { return !!this.strands[r]?.body.IsActive(); }

  /** Takes rope r out of the world; its handle is given out again. */
  removeRope(r: number): void {
    const o = this.strands[r];
    if (!o) return;
    this.bi.RemoveBody(o.body.GetID());
    this.bi.DestroyBody(o.body.GetID());
    this.strands[r] = null;
    this.strandSpare.push(r);
  }

  /**
   * Rope `o`'s points past the window stopped where they sink into the `land` there (its height looked up again only
   * once a point is 0.25 m from where it last was); put to sleep once it has stopped some and been still BALL.rest steps
   * running (the engine's own test sees the step of fall it gives those points first).
   * shortcut: past the window a rope stops dead on the bare land (no ruins, no sliding down it), give it the land's slope if ropes should slide there.
   */
  private ropeBeyond(o: Strand, land: (x: number, z: number) => number): void {
    const F = this.J.HEAPF32, { cur, prev, ground: g } = o;
    let stopped = false, most = 0;
    for (let m = 1; m < (o.loose ? o.n : o.n - 1); m++) {
      const k = 3 * m, x = cur[k], z = cur[k + 2];
      if (this.windowHolds(x, z, 0)) continue;
      if (!(Math.abs(x - g[k]) < 0.25 && Math.abs(z - g[k + 2]) < 0.25)) { g[k] = x; g[k + 1] = land(x, z) + ROPE.radius; g[k + 2] = z; }
      if (cur[k + 1] >= g[k + 1]) continue;
      const q = o.base + VTX * m;
      cur[k + 1] = g[k + 1];
      F[q + VPOS + 1] = g[k + 1] - o.ay;
      F[q + VVEL] = 0; F[q + VVEL + 1] = 0; F[q + VVEL + 2] = 0;
      stopped = true;
    }
    for (let k = 0; k < cur.length; k++) most = Math.max(most, Math.abs(cur[k] - prev[k]));
    o.still = stopped && most < 5e-4 ? o.still + 1 : 0;
    if (o.still >= BALL.rest) { o.still = 0; this.bi.DeactivateBody(o.body.GetID()); }
  }

  /** Rope `o`'s points as it last stepped (if it did, awake). */
  private ropeSync(o: Strand): void {
    if (!o.body.IsActive()) return;
    const F = this.J.HEAPF32, { base, cur } = o;
    for (let m = 0; m < o.n; m++) {
      const q = base + VTX * m + VPOS;
      cur[3 * m] = F[q] + o.ax; cur[3 * m + 1] = F[q + 1] + o.ay; cur[3 * m + 2] = F[q + 2] + o.az;
    }
  }

  /** A soft body of banner `cl`'s faces `ids` (none: null). Its points start where `state` has them (clothSave's), else
   *  hanging at rest; a loose part meets the land and crates and sleeps once still, a hanging one meets actors and
   *  moving bodies only. */
  private clothPart(cl: Cloth, ids: number[], loose: boolean, state: Float64Array | null, wake: boolean): ClothPart | null {
    if (!ids.length) return null;
    const J = this.J, { nx, s, tri } = cl, vert = new Int32Array(nx * cl.ny).fill(-1), pts: number[] = [];
    for (const f of ids) for (let e = 0; e < 3; e++) vert[tri[3 * f + e]] = 0;
    for (let p = 0; p < vert.length; p++) if (vert[p] === 0) { vert[p] = pts.length; pts.push(p); }
    // (the shared settings are counted references, freed with the body: never destroyed here)
    const ss = new J.SoftBodySharedSettings(), v = new J.SoftBodySharedSettingsVertex();
    for (const p of pts) {
      v.mPosition.x = cl.rest[3 * p]; v.mPosition.y = cl.rest[3 * p + 1]; v.mPosition.z = cl.rest[3 * p + 2];
      v.mInvMass = cl.pin[p] ? 0 : 1 / (CLOTH.density * s * s);
      ss.mVertices.push_back(v);
    }
    J.destroy(v);
    const own = new Int32Array(ids.length * 3);
    ids.forEach((f, i) => {
      for (let e = 0; e < 3; e++) own[3 * i + e] = vert[tri[3 * f + e]];
      const face = new J.SoftBodySharedSettingsFace(own[3 * i], own[3 * i + 1], own[3 * i + 2], 0);
      ss.AddFace(face);
      J.destroy(face);
    });
    const at = new J.SoftBodySharedSettingsVertexAttributes();
    at.mCompliance = 0; at.mShearCompliance = 0; at.mBendCompliance = 0.002;
    at.mLRAType = J.SoftBodySharedSettings_ELRAType_GeodesicDistance; at.mLRAMaxDistanceMultiplier = 1;
    ss.CreateConstraints(at, 1, J.SoftBodySharedSettings_EBendType_Distance, 0.1);
    J.destroy(at);
    ss.Optimize();
    this.rv.Set(cl.ax - this.ox, cl.ay - this.oy, cl.az - this.oz);
    this.q.Set(0, 0, 0, 1);
    const cs = new J.SoftBodyCreationSettings(ss, this.rv, this.q, loose ? LAYER.MOVING : LAYER.CLOTH);
    cs.mUpdatePosition = false; cs.mNumIterations = CLOTH.passes; cs.mAllowSleeping = loose;
    cs.mVertexRadius = CLOTH.radius; cs.mLinearDamping = CLOTH.damping; cs.mUserData = 0;
    const body = this.bi.CreateSoftBody(cs);
    J.destroy(cs);
    const mp = J.castObject(body.GetMotionProperties(), J.SoftBodyMotionProperties);
    const base = J.getPointer(mp.GetVertex(0)) >> 2, F = J.HEAPF32;
    if (state) for (let m = 0; m < pts.length; m++) {
      const o = base + VTX * m, p = 6 * pts[m];
      for (let e = 0; e < 3; e++) { F[o + VPOS + e] = state[p + e]; F[o + VVEL + e] = state[p + 3 + e]; }
    }
    this.bi.AddBody(body.GetID(), wake ? J.EActivation_Activate : J.EActivation_DontActivate);
    const part = { body, faces: ids, tri: own, pts: Int32Array.from(pts), base };
    this.softs.set(J.getPointer(body), { cloth: cl.id, part });
    return part;
  }

  /** Part `part`'s points as it last stepped (if it did) into its banner's present. */
  private clothSync(cl: Cloth, part: ClothPart | null): void {
    if (!part || !part.body.IsActive()) return;
    const F = this.J.HEAPF32, { pts, base } = part, cur = cl.cur;
    for (let m = 0; m < pts.length; m++) {
      const o = base + VTX * m + VPOS, p = 3 * pts[m];
      cur[p] = F[o] + cl.ax; cur[p + 1] = F[o + 1] + cl.ay; cur[p + 2] = F[o + 2] + cl.az;
    }
  }

  /** Where part `part`'s points are (in its frame) and how fast they go, 6 numbers a banner point, into `out`. */
  private clothSave(part: ClothPart | null, out: Float64Array): void {
    if (!part) return;
    const F = this.J.HEAPF32;
    for (let m = 0; m < part.pts.length; m++) {
      const o = part.base + VTX * m, p = 6 * part.pts[m];
      for (let e = 0; e < 3; e++) { out[p + e] = F[o + VPOS + e]; out[p + 3 + e] = F[o + VVEL + e]; }
    }
  }

  private dropClothPart(part: ClothPart | null): void {
    if (!part) return;
    this.softs.delete(this.J.getPointer(part.body));
    this.bi.RemoveBody(part.body.GetID());
    this.bi.DestroyBody(part.body.GetID());
  }

  // ---- walkers (the engine's character) ----
  private walkers: Walker[] = [];
  /** Its filters (only the moving bodies' broad phase and layer) and four vectors for its steps, made with the first. */
  private walkBp: Jolt.SpecifiedBroadPhaseLayerFilter | null = null;
  private walkOl: Jolt.DefaultObjectLayerFilter | null = null;
  private walkV: Jolt.Vec3[] = [];

  /**
   * A walker: the engine's own character (Jolt's CharacterVirtual), a capsule `r` m round and `height` m tall with its feet
   * at (x, y, z), that meets the moving bodies and actors `meets` takes (by handle) and nothing else: not the land, nor
   * anything static. It stands on a face up to `slope` (rise over run), and on an edge till its middle is out past it by
   * its radius at that slope; it steps up `up` m, and keeps to a floor that falls away by up to `down` m (walk()). It
   * pushes nothing and weighs on nothing (no strength, no weight): what owns it does that. Returns its handle.
   */
  addWalker(r: number, height: number, slope: number, up: number, down: number, x: number, y: number, z: number, meets: (h: number) => boolean): number {
    const J = this.J, a = Math.atan(slope), cs = new J.CharacterVirtualSettings();
    // (the engine keeps the shape its padding off what it meets and lifts it by as much, so its feet stand on a floor:
    // a capsule thinner by that and shorter by twice it is r round and `height` tall as it meets things)
    const pad = cs.mCharacterPadding, rr = r - pad, half = Math.max(0, height / 2 - r);
    if (!this.walkBp) {
      const bp = new J.BroadPhaseLayer(1);
      this.walkBp = new J.SpecifiedBroadPhaseLayerFilter(bp);
      J.destroy(bp);
      // (moving bodies and actors: which of them it meets, its body filter says)
      this.walkOl = new J.DefaultObjectLayerFilter(this.seen, LAYER.WALKER);
      this.walkV = [new J.Vec3(0, 0, 0), new J.Vec3(0, 0, 0), new J.Vec3(0, 0, 0), new J.Vec3(0, 0, 0)];
    }
    this.v.Set(0, half + rr, 0); this.q.Set(0, 0, 0, 1);
    const shape = new J.RotatedTranslatedShapeSettings(this.v, this.q, new J.CapsuleShapeSettings(half, rr, undefined));
    cs.mShape = shape.Create().Get();
    cs.mMaxSlopeAngle = a;
    cs.mMaxStrength = 0;
    // (what touches it lower than where a face at its steepest slope would holds it up: on an edge, till its middle is
    // r sin a out past it)
    this.v.Set(0, 1, 0);
    const plane = new J.Plane(this.v, -r * (1 - Math.cos(a)));
    cs.mSupportingVolume = plane;
    this.rv.Set(x - this.ox, y - this.oy, z - this.oz);
    const ch = new J.CharacterVirtual(cs, this.rv, this.q, this.sys);
    // (the settings held the shape; the character holds its own now)
    for (const o of [cs, plane, shape]) J.destroy(o);
    const only = new J.BodyFilterJS();
    only.ShouldCollide = () => true;
    only.ShouldCollideLocked = (p: number) => meets(J.wrapPointer(p, J.Body).GetUserData() - 1);
    return this.walkers.push({ ch, only, up, down, cos: Math.cos(a), rise: r * (1 - Math.cos(a)), reach: r * Math.sin(a) - 0.01, r, on: false, top: NaN, x: 0, z: 0, rest: 0, gx: 0, gz: 0 }) - 1;
  }

  /** Puts walker c's feet at (x, y, z), as it is (no sweep, nothing met); at the top it found (y), where it rests on it. */
  placeWalker(c: number, x: number, y: number, z: number): void {
    const k = this.walkers[c];
    this.rv.Set(x - this.ox, this.restAt(k, x, y, z) - this.oy, z - this.oz);
    k.ch.SetPosition(this.rv);
  }

  /**
   * Where walker k's feet go for feet at (x, y, z): feet on the top it found when it last walked (y that top: the game
   * keeps them there) are where it rests on it, higher on a slope and lower on an edge than that top under its middle,
   * and that rest goes on along the slope it touched; put where the feet are, it would be pushed out of the face, partly
   * down it, each frame (a hero standing still on a 20° top slid 0.43 m in a second).
   */
  private restAt(k: Walker, x: number, y: number, z: number): number {
    return Math.abs(y - k.top) < 1e-3 ? y + k.rest + k.gx * (x - k.x) + k.gz * (z - k.z) : y;
  }

  /**
   * Walks walker c from where it stands toward (x, y, z) over dt s, among the bodies it meets: stopped by what it walks
   * into (sliding along it), lifted by what rises under it, pushed by what moves into it, held down by what is over it.
   * `ground`: it walks on the ground, so it steps up onto what is no more than its `up` m over its feet (Jolt's
   * WalkStairs, as its ExtendedUpdate does, though here with no floor of its own under it: the land is not its) and,
   * having stood on something, keeps to what lies within `down` m under it (a deck going down, a slope, a step down:
   * StickToFloor). In the air it goes where it is moved. Sent farther than `reach` m (level), more than it could walk
   * in the frame, it is put there instead (a respawn, a portal: walked, it would be stopped by whatever lies between).
   * What it found goes into `out`, which is returned.
   */
  walk(c: number, x: number, y: number, z: number, dt: number, ground: boolean, out: Walked, reach = WALK_JUMP): Walked {
    const J = this.J, k = this.walkers[c], ch = k.ch, al = this.jolt.GetTempAllocator(), bp = this.walkBp!, ol = this.walkOl!;
    const p0 = ch.GetPosition(), lx = x - this.ox - p0.GetX(), lz = z - this.oz - p0.GetZ();
    if (lx * lx + lz * lz > reach * reach) {
      // (what it stood on is behind it)
      k.on = false; k.top = NaN;
      this.unwalk(k, x - this.ox, y - this.oy, z - this.oz);
    }
    const p = ch.GetPosition(), px = p.GetX(), py = p.GetY(), pz = p.GetZ();
    const dx = x - this.ox - px, dy = this.restAt(k, x, y, z) - this.oy - py, dz = z - this.oz - pz;
    this.v.Set(dx / dt, dy / dt, dz / dt);
    ch.SetLinearVelocity(this.v);
    // (no weight: its owner weighs on what it stands on)
    this.w.Set(0, 0, 0);
    ch.Update(dt, this.w, bp, ol, k.only, this.anyShape, al);
    let edge = -1, ey = 0;
    if (ground) {
      const [u, f, t, d] = this.walkV, want = Math.hypot(dx, dz);
      if (want > 1e-4) {
        const q = ch.GetPosition(), qx = q.GetX(), qy = q.GetY(), qz = q.GetZ(), fx = dx / want, fz = dz / want;
        const got = (qx - px) * fx + (qz - pz) * fz;
        // (short of where it went on the level: up a step, if there is one, on, and down onto it)
        if (got + 1e-4 < want) {
          const on = Math.max(0.02, want - got);
          u.Set(0, k.up, 0); f.Set(fx * on, 0, fz * on); t.Set(fx * 0.15, 0, fz * 0.15); d.Set(0, 0, 0);
          if (ch.WalkStairs(dt, u, f, t, d, bp, ol, k.only, this.anyShape, al)) {
            // (its test of the step meets an edge the engine rounds off as a slope it can walk, so its round bottom,
            // raised by its step, rides up an edge as much as 0.1 m higher: not taken, back where it stopped)
            if (ch.GetGroundPosition().GetY() - py > k.up + 0.01) this.unwalk(k, qx, qy, qz);
          } else {
            // (its stairs take only a face too steep to stand on, and a hull gives an edge one or the other of the faces
            // that meet there: given the top's, the engine has it slide up the edge over frames, which its being put back
            // each frame undoes. An edge it is pressed against, under its round bottom's middle and steep as it meets
            // it, within its step: up onto the edge's height at once, and on till what holds it up there reaches it)
            let ex = 0, ez = 0, nx = 0, nz = 0;
            const all = ch.GetActiveContacts();
            for (let i = 0, n = all.size(); i < n; i++) {
              const a = all.at(i), cn = a.mContactNormal, cy = cn.GetY(), at = a.mPosition;
              if (!a.mHadCollision || a.mWasDiscarded || a.mIsSensorB || cy <= 0 || cy >= k.cos || a.mSurfaceNormal.GetY() < k.cos) continue;
              if (cn.GetX() * fx + cn.GetZ() * fz >= 0 || (edge >= 0 && at.GetY() <= ey)) continue;
              const h = this.byId.get(a.mBodyB.GetIndexAndSequenceNumber());
              if (h === undefined) continue;
              edge = h; ey = at.GetY(); ex = at.GetX(); ez = at.GetZ(); nx = cn.GetX(); nz = cn.GetZ();
            }
            if (edge >= 0 && ey - py <= k.up + 0.01) {
              const l = Math.hypot(nx, nz), on2 = Math.max(0, Math.hypot(ex - qx, ez - qz) - k.reach) / dt;
              this.v.Set(-nx / l * on2, (ey - qy) / dt, -nz / l * on2);
              ch.SetLinearVelocity(this.v);
              ch.Update(dt, this.w, bp, ol, k.only, this.anyShape, al);
              // (something over it in the way: not taken)
              if (ch.GetPosition().GetY() < ey - 0.005) { this.unwalk(k, qx, qy, qz); edge = -1; }
            } else edge = -1;
          }
        }
      }
      if (edge < 0 && k.on && ch.GetGroundState() !== J.EGroundState_OnGround) { d.Set(0, -k.down, 0); ch.StickToFloor(d, bp, ol, k.only, this.anyShape, al); }
    }
    const q = ch.GetPosition();
    out.x = q.GetX() + this.ox; out.y = q.GetY() + this.oy; out.z = q.GetZ() + this.oz;
    out.floor = -1; out.top = 0; out.gx = 0; out.gz = 0; out.ceiling = false; out.walls.length = 0;
    // (the engine's ground, where it is one of its bodies, and how its rest there rises as it goes)
    let gb = -1, gx = 0, gy = 0, gz = 0, rgx = 0, rgz = 0;
    if (ch.GetGroundState() === J.EGroundState_OnGround) {
      const h = this.byId.get(ch.GetGroundBodyID().GetIndexAndSequenceNumber());
      if (h !== undefined) { const g = ch.GetGroundPosition(); gb = h; gx = g.GetX(); gy = g.GetY(); gz = g.GetZ(); }
    }
    const all = ch.GetActiveContacts(), fy = out.y - this.oy;
    for (let i = 0, n = all.size(); i < n; i++) {
      const a = all.at(i);
      if (!a.mHadCollision || a.mWasDiscarded || a.mIsSensorB) continue;
      const h = this.byId.get(a.mBodyB.GetIndexAndSequenceNumber());
      if (h === undefined) continue;
      const at = a.mPosition, ax = at.GetX(), ay = at.GetY(), az = at.GetZ();
      if (h === gb && out.floor < 0 && ax === gx && ay === gy && az === gz) {
        // (the face it stands on as the body has it there, not as the engine gives it: on an edge, the slope from the
        // edge to its middle, which is no face)
        const sn = this.bodies[h]!.GetWorldSpaceSurfaceNormal(a.mSubShapeIDB, at), sx = sn.GetX(), sy = sn.GetY(), sz = sn.GetZ();
        out.floor = h;
        const cn = a.mContactNormal, cy = Math.max(0.05, cn.GetY());
        rgx = -cn.GetX() / cy; rgz = -cn.GetZ() / cy;
        if (sy >= k.cos) {
          out.gx = -sx / sy; out.gz = -sz / sy;
          // (its face's plane under the middle: on an edge, the top's height)
          out.top = gy + this.oy + out.gx * (out.x - gx - this.ox) + out.gz * (out.z - gz - this.oz);
        } else {
          // (held up by an edge whose face there is steep, a hull's, or a step's its stairs stood it on: the top 6 cm in
          // from it, past a rounding)
          const l = Math.hypot(sx, sz) || 1;
          this.ray.mOrigin.Set(gx - sx / l * 0.06, gy + k.up, gz - sz / l * 0.06);
          this.ray.mDirection.Set(0, -2 * k.up, 0);
          this.rayHit.Reset();
          this.sys.GetNarrowPhaseQuery().CastRay(this.ray, this.raySet, this.rayHit, bp, ol, k.only, this.anyShape);
          out.top = this.oy + gy + (this.rayHit.HadHit() ? k.up * (1 - 2 * this.rayHit.mHit.mFraction) : 0);
        }
        continue;
      }
      const cn = a.mContactNormal, nx = cn.GetX(), nz = cn.GetZ();
      if (cn.GetY() < -0.5) { out.ceiling = true; continue; }
      // (what holds it up: low on it, on a face it can stand on; anything else it meets is a wall, though a hull gives
      // an edge its top's normal)
      if (ay - fy <= k.rise && a.mSurfaceNormal.GetY() >= k.cos) continue;
      const l = Math.hypot(nx, nz);
      if (l > 1e-3) out.walls.push(h, nx / l, nz / l);
    }
    // (stepped up to an edge's height: on it, till it walks on)
    if (out.floor < 0 && edge >= 0) { out.floor = edge; out.top = ey + this.oy; }
    k.on = out.floor >= 0;
    k.top = k.on ? out.top : NaN; k.x = out.x; k.z = out.z; k.rest = out.y - out.top; k.gx = rgx; k.gz = rgz;
    if (!k.on) {
      // (held up by nothing: the top it would come down on under its middle, as collideRocks gives a body in the air;
      // a face too steep to stand on is none)
      this.ray.mOrigin.Set(q.GetX(), fy + 0.01, q.GetZ());
      this.ray.mDirection.Set(0, -WALK_UNDER, 0);
      this.rayHit.Reset();
      this.sys.GetNarrowPhaseQuery().CastRay(this.ray, this.raySet, this.rayHit, bp, ol, k.only, this.anyShape);
      const r = this.rayHit.mHit, h = this.rayHit.HadHit() ? this.byId.get(r.mBodyID.GetIndexAndSequenceNumber()) : undefined;
      if (h !== undefined) {
        const y = fy + 0.01 - WALK_UNDER * r.mFraction;
        this.rv.Set(q.GetX(), y, q.GetZ());
        const sn = this.bodies[h]!.GetWorldSpaceSurfaceNormal(r.mSubShapeID2, this.rv), sy = sn.GetY();
        if (sy >= k.cos) {
          out.floor = h; out.top = y + this.oy; out.gx = -sn.GetX() / sy; out.gz = -sn.GetZ() / sy;
          // (come down on it, it would rest on that face: its round bottom r (1 / cos − 1) over it under its middle)
          k.top = out.top; k.rest = k.r * (1 / sy - 1); k.gx = out.gx; k.gz = out.gz;
        }
      }
    }
    return out;
  }

  /** Puts walker k back at (x, y, z) (the engine's frame), with what it touches there. */
  private unwalk(k: Walker, x: number, y: number, z: number): void {
    this.rv.Set(x, y, z);
    k.ch.SetPosition(this.rv);
    k.ch.RefreshContacts(this.walkBp!, this.walkOl!, k.only, this.anyShape, this.jolt.GetTempAllocator());
  }

  /** Bytes of the engine's heap in use (of a fixed 128 MB): for leak tests. */
  memoryUsed(): number { return this.jolt.sGetTotalMemory() - this.jolt.sGetFreeMemory(); }
}

/** A unit vector square to the unit vector (x, y, z). */
function across(x: number, y: number, z: number): [number, number, number] {
  // (across it and the world's axis it lies least along)
  const ax = Math.abs(x), ay = Math.abs(y), az = Math.abs(z);
  const [ux, uy, uz] = ax <= ay && ax <= az ? [1, 0, 0] : ay <= az ? [0, 1, 0] : [0, 0, 1];
  const cx = y * uz - z * uy, cy = z * ux - x * uz, cz = x * uy - y * ux, l = Math.hypot(cx, cy, cz);
  return [cx / l, cy / l, cz / l];
}

/** Where the segment (x0, y0, z0)→(x1, y1, z1) crosses the triangle of points a, b, c of `p` (3 numbers each): how far
 *  along it (0–1), or −1 if it misses. */
function crossing(p: Float64Array, a: number, b: number, c: number, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number {
  const ax = p[3 * a], ay = p[3 * a + 1], az = p[3 * a + 2];
  const ex = p[3 * b] - ax, ey = p[3 * b + 1] - ay, ez = p[3 * b + 2] - az;
  const fx = p[3 * c] - ax, fy = p[3 * c + 1] - ay, fz = p[3 * c + 2] - az;
  const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0;
  // (Möller–Trumbore)
  const hx = dy * fz - dz * fy, hy = dz * fx - dx * fz, hz = dx * fy - dy * fx, det = ex * hx + ey * hy + ez * hz;
  if (Math.abs(det) < 1e-12) return -1;
  const sx = x0 - ax, sy = y0 - ay, sz = z0 - az, u = (sx * hx + sy * hy + sz * hz) / det;
  if (u < -1e-6 || u > 1 + 1e-6) return -1;
  const qx = sy * ez - sz * ey, qy = sz * ex - sx * ez, qz = sx * ey - sy * ex, v = (dx * qx + dy * qy + dz * qz) / det;
  if (v < -1e-6 || u + v > 1 + 1e-6) return -1;
  const t = (fx * qx + fy * qy + fz * qz) / det;
  return t < -1e-6 || t > 1 + 1e-6 ? -1 : Math.min(1, Math.max(0, t));
}


/** surfaceAt() for the engine, into `out`: frozen water is land, its top the ice (so nothing floats or sinks there). */
export function groundSurface(x: number, z: number, seed: number, out: [number, number]): [number, number] {
  surfaceAt(x, z, seed, out);
  if (out[1] > out[0] && lastIce()) out[0] = out[1];
  return out;
}
const GROUND_OUT: [number, number] = [0, 0];
/** The engine's ground at (x, z): the land, or the ice over frozen water. */
export function groundAt(x: number, z: number, seed: number): number { return groundSurface(x, z, seed, GROUND_OUT)[0]; }

/** The land's heights for setWindow(): n × n samples s apart from (x0, z0), less oy, by the world's own function. */
export function sampleWindow(elevation: (x: number, z: number) => number, x0: number, z0: number, n: number, s: number, oy: number): Float32Array {
  const h = new Float32Array(n * n);
  for (let zi = 0; zi < n; zi++) for (let xi = 0; xi < n; xi++) h[zi * n + xi] = elevation(x0 + xi * s, z0 + zi * s) - oy;
  return h;
}

/** A body's poses kept for `seconds` at 60 Hz, to be played back newest first (a rewind). */
export class RewindTrack {
  private buf: Float64Array;
  private head = 0;
  private len = 0;
  private cap: number;
  constructor(seconds: number) {
    this.cap = Math.round(seconds / PHYS.dt);
    this.buf = new Float64Array(this.cap * POSE);
  }
  get length(): number { return this.len; }
  /** Records the pose (the first 7 numbers of a read()). */
  push(pose: Float64Array): void {
    this.buf.set(pose.subarray(0, POSE), this.head * POSE);
    this.head = (this.head + 1) % this.cap;
    if (this.len < this.cap) this.len++;
  }
  /** Takes the newest pose back into out; false when none is left. */
  pop(out: Float64Array): boolean {
    if (!this.len) return false;
    this.head = (this.head + this.cap - 1) % this.cap;
    this.len--;
    out.set(this.buf.subarray(this.head * POSE, this.head * POSE + POSE));
    return true;
  }
}
