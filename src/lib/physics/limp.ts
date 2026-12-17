/**
 * The limp hero as engine bodies (docs/PHYSICS.md, "The limp body"): twelve capsules along the rig's bones on joints
 * with a body's limits — knees, elbows and ankles hinges that fold one way only, hips, shoulders and neck
 * swing-twist cones — so a thrown hero bends as a body does and shoves the crates it lands among. Its muscles hold the
 * pose it began in for a moment and let go (tense()). It takes over the Verlet limp body's 17 points (hero/ragdoll.ts)
 * and gives them back each step, so the rig reads it the same way.
 */
import { J } from '../hero/rig';
import type { PhysicsWorld } from './world';

const N = 17;
/** Each part: the joint it starts at, the one it ends at, its radius (m). */
const PARTS: [number, number, number][] = [
  [J.pelvis, J.chest, 0.15], [J.chest, J.head, 0.1],
  [J.shoulderL, J.elbowL, 0.06], [J.elbowL, J.handL, 0.05], [J.shoulderR, J.elbowR, 0.06], [J.elbowR, J.handR, 0.05],
  [J.hipL, J.kneeL, 0.08], [J.kneeL, J.ankleL, 0.06], [J.ankleL, J.toeL, 0.045],
  [J.hipR, J.kneeR, 0.08], [J.kneeR, J.ankleR, 0.06], [J.ankleR, J.toeR, 0.045],
];
/** The part each joint rides on. */
const RIDES = [0, 0, 1, 0, 2, 3, 0, 4, 5, 0, 6, 7, 8, 0, 9, 10, 11];
/** Each part's joint to its parent (the torso has none): the kind, and its limits (rad). */
type Link = { parent: number; kind: 'swing'; cone: number; twist: number } | { parent: number; kind: 'hinge'; side: 'arm' | 'leg'; fold: number } | { parent: number; kind: 'ankle' };
const LINKS: (Link | null)[] = [
  null, { parent: 0, kind: 'swing', cone: 0.6, twist: 0.6 },
  { parent: 0, kind: 'swing', cone: 1.4, twist: 0.8 }, { parent: 2, kind: 'hinge', side: 'arm', fold: 2.6 },
  { parent: 0, kind: 'swing', cone: 1.4, twist: 0.8 }, { parent: 4, kind: 'hinge', side: 'arm', fold: 2.6 },
  { parent: 0, kind: 'swing', cone: 1.1, twist: 0.4 }, { parent: 6, kind: 'hinge', side: 'leg', fold: 2.5 }, { parent: 7, kind: 'ankle' },
  { parent: 0, kind: 'swing', cone: 1.1, twist: 0.4 }, { parent: 9, kind: 'hinge', side: 'leg', fold: 2.5 }, { parent: 10, kind: 'ankle' },
];
/** How fast a limb's turning dies away (1/s): enough that a body flops and lies still rather than flails. */
const TURN_DAMPING = 0.8;
/** The torque (N·m) a joint's own stiffness takes from its turning. */
const JOINT_FRICTION = 1.5;
/**
 * Its muscles' tone: as it begins, each part's joint to its parent (index as PARTS) holds the pose it began in by its
 * motors with at most `torque` N·m (neck 10, shoulders 20, elbows 15, hips 50; knees and ankles none, so a body struck
 * down buckles at once), fading by e each `fade` s, let go below `off` of it (after 1.17 s). Limp from the first, a
 * thrown body folds at the hips in the air; held so, it goes head over heels whole and still lands loose (measured:
 * docs/PHYSICS.md "The limp body").
 */
const TONE = { torque: [0, 10, 20, 15, 20, 15, 50, 0, 0, 50, 0, 0], fade: 0.3, off: 0.02 };

type V = [number, number, number];
const at = (p: Float64Array, j: number): V => [p[3 * j], p[3 * j + 1], p[3 * j + 2]];
const minus = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V): V => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
/** a with its part along the unit u taken out, made unit. */
const square = (a: V, u: V): V => { const k = dot(a, u); return unit([a[0] - u[0] * k, a[1] - u[1] * k, a[2] - u[2] * k]); };
/** Turns v by the unit quaternion (x, y, z, w) (or its inverse, `back`). */
function turn(q: Float64Array, o: number, v: V, back = false): V {
  const x = back ? -q[o] : q[o], y = back ? -q[o + 1] : q[o + 1], z = back ? -q[o + 2] : q[o + 2], w = q[o + 3];
  const t = cross([x, y, z], v), tx = 2 * t[0], ty = 2 * t[1], tz = 2 * t[2];
  const u = cross([x, y, z], [tx, ty, tz]);
  return [v[0] + w * tx + u[0], v[1] + w * ty + u[1], v[2] + w * tz + u[2]];
}
/** The closest the segments a0–a1 and b0–b1 come (sampled: near enough to tell which limbs lie together). */
function gap(a0: V, a1: V, b0: V, b1: V): number {
  let m = Infinity;
  for (let i = 0; i <= 4; i++) for (let k = 0; k <= 4; k++) {
    const s = i / 4, t = k / 4;
    m = Math.min(m, Math.hypot(a0[0] + (a1[0] - a0[0]) * s - b0[0] - (b1[0] - b0[0]) * t, a0[1] + (a1[1] - a0[1]) * s - b0[1] - (b1[1] - b0[1]) * t, a0[2] + (a1[2] - a0[2]) * s - b0[2] - (b1[2] - b0[2]) * t));
  }
  return m;
}

export class LimpBody {
  private parts: number[] = [];
  /** Each part's joint to its parent (-1: the torso's, none). */
  private joints: number[] = [];
  /** How long its muscles have held (s); -1 once they let go. */
  private age = -1;
  private table = -1;
  /** Each joint's place on the part it rides (that part's frame). */
  private local = new Float64Array(N * 3);
  private state = new Float64Array(13 * PARTS.length);

  constructor(private readonly w: PhysicsWorld) {}

  get live(): boolean { return this.parts.length > 0; }
  /** Whether engine body h is one of its parts. */
  has(h: number): boolean { return this.parts.includes(h); }

  /** Builds the body from the 17 points `p` moving at `v` (world). False (and nothing built) if they are not numbers. */
  begin(p: Float64Array, v: Float64Array): boolean {
    this.dispose();
    for (let i = 0; i < N * 3; i++) if (!Number.isFinite(p[i]) || !Number.isFinite(v[i])) return false;
    const w = this.w;
    // (limbs that touch where they lie now never collide: a joint's two parts, an arm along the side)
    const apart: [number, number][] = [];
    for (let a = 0; a < PARTS.length; a++) for (let b = a + 1; b < PARTS.length; b++) {
      const [a0, a1, ra] = PARTS[a], [b0, b1, rb] = PARTS[b];
      if (LINKS[b]?.parent === a || gap(at(p, a0), at(p, a1), at(p, b0), at(p, b1)) < ra + rb + 0.05) apart.push([a, b]);
    }
    this.table = w.partTable(PARTS.length, apart);
    PARTS.forEach(([a, b, r], i) => {
      const A = at(p, a), B = at(p, b), d = minus(B, A), l = Math.hypot(d[0], d[1], d[2]), u = unit(d);
      // (the capsule's own y onto the bone, its ends round past both joints; straight down, half a turn about x)
      let qx = u[2], qz = -u[0], qw = 1 + u[1];
      if (qw < 1e-6) { qx = 1; qz = 0; qw = 0; }
      const ql = Math.hypot(qx, qz, qw);
      const h = w.addCapsule(Math.max(0.01, l / 2), r, (A[0] + B[0]) / 2, (A[1] + B[1]) / 2, (A[2] + B[2]) / 2, qx / ql, 0, qz / ql, qw / ql, this.table, i, TURN_DAMPING);
      // (it moves as its two ends did: their mean, turning as their difference does about the bone)
      const va = at(v, a), vb = at(v, b), dv = minus(vb, va), spin = cross(d, dv), l2 = l * l || 1;
      w.setVelocity(h, (va[0] + vb[0]) / 2, (va[1] + vb[1]) / 2, (va[2] + vb[2]) / 2, spin[0] / l2, spin[1] / l2, spin[2] / l2);
      this.parts.push(h);
    });
    // (a leg's knee and ankle fold about the hips' line, an arm's elbow about the shoulders')
    const legAxis = unit(minus(at(p, J.hipR), at(p, J.hipL))), armAxis = unit(minus(at(p, J.shoulderL), at(p, J.shoulderR)));
    this.joints = LINKS.map((k, i) => {
      if (!k) return -1;
      const [a, b] = PARTS[i], A = at(p, a), bone = unit(minus(at(p, b), A)), P = this.parts[k.parent], C = this.parts[i];
      if (k.kind === 'swing') return w.joinSwing(P, C, A[0], A[1], A[2], bone[0], bone[1], bone[2], k.cone, k.twist, JOINT_FRICTION);
      const [pa] = PARTS[k.parent], up = unit(minus(A, at(p, pa))), ax = square(k.kind === 'hinge' && k.side === 'arm' ? armAxis : legAxis, up);
      if (k.kind === 'ankle') return w.joinHingeAt(P, C, A[0], A[1], A[2], ax[0], ax[1], ax[2], -0.5, 0.5, JOINT_FRICTION);
      // (how far it is folded now, the right-hand way about the axis: the limits are counted from here)
      const now = Math.atan2(dot(cross(up, bone), ax), dot(up, bone));
      return w.joinHingeAt(P, C, A[0], A[1], A[2], ax[0], ax[1], ax[2], Math.min(0, -now), Math.max(0, k.fold - now), JOINT_FRICTION);
    });
    this.age = 0;
    this.read(p, v, true);
    return true;
  }

  /** The 17 points and their velocities as the bodies have them now. False if the body is not built. */
  read(p: Float64Array, v: Float64Array, learn = false): boolean {
    if (!this.parts.length) return false;
    const s = this.state;
    this.parts.forEach((h, i) => this.w.read(h, s.subarray(13 * i, 13 * i + 13)));
    for (let j = 0; j < N; j++) {
      const o = 13 * RIDES[j], c: V = [s[o], s[o + 1], s[o + 2]];
      if (learn) { const r = turn(s, o + 3, minus(at(p, j), c), true); this.local[3 * j] = r[0]; this.local[3 * j + 1] = r[1]; this.local[3 * j + 2] = r[2]; continue; }
      const r = turn(s, o + 3, [this.local[3 * j], this.local[3 * j + 1], this.local[3 * j + 2]]), sp = cross([s[o + 10], s[o + 11], s[o + 12]], r);
      for (let k = 0; k < 3; k++) { p[3 * j + k] = c[k] + r[k]; v[3 * j + k] = s[o + 7 + k] + sp[k]; }
    }
    return true;
  }

  /** Before each engine step: its muscles' tone for the step (TONE), then dt (s) more of it gone. */
  tense(dt: number): void {
    if (!this.parts.length || this.age < 0) return;
    const k = Math.exp(-this.age / TONE.fade), on = k >= TONE.off;
    this.joints.forEach((j, i) => { if (j >= 0) this.w.holdPose(j, on ? k * TONE.torque[i] : 0); });
    this.age = on ? this.age + dt : -1;
  }

  /** Removes the bodies and their joints (nothing if none). */
  dispose(): void {
    for (const h of this.parts) this.w.remove(h);
    this.parts.length = 0;
    this.joints.length = 0;
    this.age = -1;
    if (this.table >= 0) this.w.dropTable(this.table);
    this.table = -1;
  }
}
