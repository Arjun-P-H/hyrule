/**
 * The game's free rocks as bodies of the physics world, and the trees and lying boulders round them as its
 * obstacles.
 *
 * RockBodies.step() stands in for rocks/field.ts stepRock(): the same rock, the same answers ('water', 'ground', 'rest'),
 * so combat/world.ts stepStones() keeps its loop and its foe strikes. A rock the land's window does not hold is still
 * stepRock()'s.
 *
 * Crates and barrels (PROP_TIER) lie still too, but as bodies: ensure() gives each its body at rest, so they stack, and
 * a shove or a stone wakes them. The window not holding one freezes it where it is (never stepRock()'s rolling ball).
 */
import { bobAt, movedRock, rockBodiesNear, stepRock, type RockBody } from '../rocks/field';
import { buildRockModels, LOGAN_FOOT, ROCK_KINDS, ROCK_LODS, ROCK_VERTEX_BYTES } from '../rocks/models';
import { PROP_TIER } from '../rocks/tiers';
import { trunksNear, type Trunk } from '../forest/collision';
import { lastFlow, surfaceAt } from '../terrainMath';
import { ruinSiteAt, toBoxLocal } from '../ruins';
import { PHYS, groundSurface, type PhysicsWorld } from './world';
import { STONE, WOOD, kindMatter } from './ground';

let unit: Float32Array[] | null = null;
/** Kind k's coarsest mesh, its vertices' positions (unit scale), for the rock's hull. */
function unitHull(k: number): Float32Array {
  if (!unit) {
    const m = buildRockModels(), dv = new DataView(m.vertices);
    unit = ROCK_KINDS.map((_, kind) => {
      // (a rocking stone's from its middle level: the coarsest is twelve points, and its body is cut close to it)
      const { first, count } = m.meshes[kind * ROCK_LODS + (ROCK_KINDS[kind] === 'logan' ? 1 : ROCK_LODS - 1)];
      const p = new Float32Array(count * 3);
      for (let v = 0; v < count; v++) {
        const o = (first + v) * ROCK_VERTEX_BYTES;
        p[v * 3] = dv.getFloat32(o, true); p[v * 3 + 1] = dv.getFloat32(o + 4, true); p[v * 3 + 2] = dv.getFloat32(o + 8, true);
      }
      return p;
    });
  }
  return unit[k];
}

/** Rock b's hull points about its origin, scaled as drawn (rocks/field.ts buildShape: ax·size, ay·size, az·size). */
export function rockHull(b: RockBody): Float32Array {
  const u = unitHull(b.kind), p = new Float32Array(u.length), sx = b.ax * b.size, sy = b.ay * b.size, sz = b.az * b.size;
  for (let i = 0; i < u.length; i += 3) { p[i] = u[i] * sx; p[i + 1] = u[i + 1] * sy; p[i + 2] = u[i + 2] * sz; }
  return p;
}

/** Rock b's body's hull as PhysicsWorld.addScaledHull takes it: its kind's hull (one array a kind), scaled as drawn. */
export function rockShape(b: RockBody): [Float32Array, number, number, number] {
  return [unitHull(b.kind), b.ax * b.size, b.ay * b.size, b.az * b.size];
}

const S = new Float64Array(13), SURF: [number, number] = [0, 0], SLOPE: [number, number] = [0, 0];
const WATERWHEEL = ROCK_KINDS.indexOf('waterwheel'), MILLSTONE = ROCK_KINDS.indexOf('millstone');
const BARREL = ROCK_KINDS.indexOf('barrel'), ASHLAR = ROCK_KINDS.indexOf('ashlar'), LOG = ROCK_KINDS.indexOf('log'), CANVAS = ROCK_KINDS.indexOf('sail'), LOGAN = ROCK_KINDS.indexOf('logan'), SACK = ROCK_KINDS.indexOf('sack'), CAGE_KIND = ROCK_KINDS.indexOf('cage'), MINECART = ROCK_KINDS.indexOf('minecart');
/**
 * A rocking stone (docs/PHYSICS.md, "Rocking stones"): granite (kg/m³), hung at a pin `pin` (unit mesh) over its foot's
 * bottom with its centre of mass `give` under the pin (the engine's offset centre of mass: under the pin it swings back,
 * over it it would turn over), its turning eased at `damp` /s. Not rocked on its foot's ball: the engine has no rolling
 * resistance, and a stone rocking on a ball, soft enough for a walker's weight to tip it, keeps a swing of a degree or
 * two (measured: give 0.03 eased at 1 /s, 1.2° after 40 s). Low, so a push at a walker's chest rocks it as one about its
 * foot would (pinned at the ball's middle, chest high, a push hardly does). It may sleep only once it has turned slower
 * than `calm` rad/s for `hold` s: the engine puts a slow rocker to sleep at the end of a swing.
 */
const ROCKER = { density: 2600, pin: 0.15, give: 0.03, damp: 0.3, calm: 0.005, hold: 3 };
// (a sail's box is 2 cm thick to be solid; canvas is about 0.4 kg/m²: at the props' 1000 kg/m³ a raft's sail weighed 45 kg, 2.6 m up, and rocked it awake)
const CANVAS_DENSITY = 20;
/** A quintain's sack, sand and straw in canvas (kg/m³): 16 kg (docs/PHYSICS.md, "Quintains"). */
const SACK_DENSITY = 600;
/** A ruin's hanging cage, iron bars round an empty box (kg/m³ of the box): 50 kg (docs/PHYSICS.md, "Hanging cages"). */
const CAGE_DENSITY = 140;
/** A track's mine cart, an empty wooden tub on iron wheels (kg/m³ of its hull) (docs/PHYSICS.md, "Mine carts"). */
const MINECART_DENSITY = 500;
/** What is remembered of each rock's body: the place and velocity last written to the rock, its age at its last thud. */
const KEPT = 7;

/** How fast a rock's rolling dies away (1/s): the engine has no rolling resistance, and a hull on a slope rolls on and on. */
const ROCK_TURN_DAMPING = 0.05; // (measured: 20 throws go 0.85 × as far as stepRock's on average, and rest as soon)

/**
 * Wood in water (docs/PHYSICS.md, "Water"): the engine's buoyancy (over 1 floats), its drag and its turning drag, a
 * damping (1/s), and how slow (m/s) for how long (s) it lies calm and is put to sleep. (measured, a crate let fall 2 m:
 * under by 0.78 m, up, asleep 0.10 m under the line after 5.5 s; damping 3 takes 4.0 s)
 */
/** A floater meeting the water at over this downward speed (m/s) splashes. */
const SPLASH_FALL = 1.5;
// (glide: a log's level motion is eased toward the water's more slowly, so a raft poled glides on: docs/PHYSICS.md, "Rafts")
// (reuse: a floater's water, land and current are looked up again once it has gone that far, m)
const FLOAT = { buoyancy: 1.6, drag: 0.5, turnDrag: 0.05, damp: 2, glide: 0.5, calm: 0.03, calmFor: 0.5, reuse: 0.25 };

/** How far (m) a body woken by a neighbour must move before it is claimed: settling and touching are not a move (else two games wake each other for ever). */
const PASSIVE_MOVE = 0.25;

export class RockBodies {
  private of = new Map<RockBody, number>();
  /** Bodies sweep() woke, where each lay: not this game's own movers until they have really moved. */
  private woken = new Map<RockBody, [number, number, number]>();
  /** Per body handle (KEPT numbers): the game changing a rock's place or speed (a throw, a shove, a foe struck) is seen and passed on. */
  private wrote = new Float64Array(64 * KEPT);
  /** Crates and barrels the window left while they moved: where each stopped and the velocity it had. */
  private held = new Map<RockBody, number[]>();
  /** The land under each floater as buoy() found it this step, for step() to use (a river's surface is the dearest call a floater makes). */
  private landOf = new Map<RockBody, number>();
  /** When each rocking stone last turned faster than ROCKER.calm (s, the session's clock). */
  private rocked = new Map<RockBody, number>();
  /** Each floater's last look at the water: where (x, z), the land and water there, and the current (x, z m/s). */
  private surf = new Map<RockBody, Float64Array>();
  /** Rocks riding on another's engine wheels (a cart's wheels, put where those are by Joints), each to what it rides on: no bodies of their own. */
  private mounted = new Map<RockBody, RockBody>();
  /**
   * Where an object that is one of a group (a watchtower's part while it stands, a wall's block) is in the window from:
   * (x, z), and how far the group reaches from there (m: across x, and across z if not the same); null, its own place.
   * So a group's parts have bodies all together or none.
   */
  anchor: ((b: RockBody) => readonly number[] | null) | null = null;
  /** Rock b's body as a ball (radius r, its middle `at` over b's origin, its rolling resistance on land `roll`), not its hull, or null (a rockslide's stone: the boulder's hull has a flat foot, and stops rolling). */
  ball?: (b: RockBody) => { r: number; at: number; roll: number } | null;
  /** Rock b's rolling resistance on land about its own up axis (world.ts setRoll `own`: a log's length), where it is not a ball: 0 for none. */
  roll?: (b: RockBody) => number;
  constructor(private world: PhysicsWorld, private seed: number) {}

  /** Whether the window holds b (or its group: anchor). */
  private holds(b: RockBody): boolean {
    const a = this.anchor?.(b);
    return a ? this.world.windowHolds(a[0], a[1], PHYS.edge + a[2], PHYS.edge + (a[3] ?? a[2])) : this.world.windowHolds(b.x, b.z);
  }

  get count(): number { return this.of.size; }
  has(b: RockBody): boolean { return this.of.has(b); }
  /** Its engine body, if it has one. */
  handle(b: RockBody): number | undefined { return this.of.get(b); }
  /** Whether engine body h is a rocking stone's. */
  rocker(h: number): boolean { return this.at[h]?.kind === LOGAN; }
  /** Whether a rocking stone with a body reaches within r m (level) of (x, z). */
  rockerNear(x: number, z: number, r: number): boolean {
    for (const b of this.stones) if (Math.hypot(b.x - x, b.z - z) < b.reach + r) return true;
    return false;
  }
  /** Whether b is a rocking stone. */
  isRocker(b: RockBody): boolean { return b.kind === LOGAN; }
  /** Its engine body, made now if it has none and the window holds it (as its next step would make it). */
  body(b: RockBody): number | undefined {
    if (!this.of.has(b) && this.holds(b)) this.make(b);
    return this.of.get(b);
  }
  /** The rock an engine body is, if it is one. */
  rock(h: number): RockBody | undefined { return this.at[h]; }
  private at: (RockBody | undefined)[] = [];
  private stones = new Set<RockBody>();
  /** Floaters that fell into water since the last clear: four numbers each (x, the water line, z, downward speed). */
  readonly splashes: number[] = [];

  /** b rides on the wheels of `on` from now on (it lies 'loose', with no body), or (null) no longer (set moving, to get its own). */
  mount(b: RockBody, on: RockBody | null): void {
    if (on) { this.release(b); this.mounted.set(b, on); if (b.state !== 'carried') b.state = 'loose'; return; }
    if (this.mounted.delete(b) && b.state !== 'carried') { b.state = 'flying'; b.still = 0; }
  }

  /** The game itself moves b now: it is not a rock merely woken by a neighbour (so it is sent to the other players). */
  own(b: RockBody): void { this.woken.delete(b); }

  /** True while b was woken by a neighbour and has moved less than PASSIVE_MOVE from where it lay. */
  passive(b: RockBody): boolean {
    const p = this.woken.get(b);
    if (!p) return false;
    if (b.state !== 'rolling' || Math.hypot(b.x - p[0], b.y - p[1], b.z - p[2]) > PASSIVE_MOVE) { this.woken.delete(b); return false; }
    return true;
  }

  /** One flying or rolling rock, after world.advance() this frame: stepRock()'s stand-in. */
  step(b: RockBody, dt: number): 'water' | 'ground' | 'rest' | null {
    const w = this.world;
    // (one riding on wheels goes where they do: a stone that set it moving moved nothing)
    if (this.mounted.has(b)) { b.state = 'loose'; return 'rest'; }
    if (!this.holds(b)) {
      this.release(b);
      if (b.tier !== PROP_TIER) return stepRock(b, dt, this.seed);
      // (it waits there with what speed it had, as through a portal to far away: it moves on when the window comes)
      this.held.set(b, [b.x, b.y, b.z, b.vx, b.vy, b.vz, b.wx, b.wy, b.wz]);
      b.state = 'loose';
      b.vx = 0; b.vy = 0; b.vz = 0; b.wx = 0; b.wy = 0; b.wz = 0;
      return 'rest';
    }
    const h = this.of.get(b);
    if (h === undefined) { this.make(b); return null; }
    const o = h * KEPT, k = this.wrote;
    if (b.x !== k[o] || b.y !== k[o + 1] || b.z !== k[o + 2]) w.teleport(h, b.x, b.y, b.z, b.qx, b.qy, b.qz, b.qw);
    if (b.vx !== k[o + 3] || b.vy !== k[o + 4] || b.vz !== k[o + 5]) this.woken.delete(b);
    if (b.vx !== k[o + 3] || b.vy !== k[o + 4] || b.vz !== k[o + 5]) w.setVelocity(h, b.vx, b.vy, b.vz, b.wx, b.wy, b.wz);
    const vy0 = b.vy;
    w.read(h, S);
    b.age += dt;
    b.x = S[0]; b.y = S[1]; b.z = S[2];
    b.qx = S[3]; b.qy = S[4]; b.qz = S[5]; b.qw = S[6];
    b.vx = S[7]; b.vy = S[8]; b.vz = S[9];
    b.wx = S[10]; b.wy = S[11]; b.wz = S[12];
    this.remember(h, b);
    movedRock(b);
    // (a crate, barrel or log floats: buoy() holds it up and found the land under it this step; stone, a wall's block, sinks)
    const floats = b.tier === PROP_TIER && b.kind !== ASHLAR && b.kind !== LOGAN, kept = floats ? this.landOf.get(b) : undefined;
    this.landOf.delete(b);
    // (frozen water is land: what lies on the ice is on the land)
    const land = kept ?? groundSurface(b.x, b.z, this.seed, SURF)[0], water = SURF[1];
    if (!floats && b.y - b.roll < water && water > land + 0.3) { this.release(b); return 'water'; }
    // (pressed under the land by a pile, measured at 2 in 1,000: back on top of it)
    if (b.y + b.reach < land - 0.5) {
      b.y = land + b.roll; b.vx = 0; b.vy = 0; b.vz = 0;
      w.teleport(h, b.x, b.y, b.z, b.qx, b.qy, b.qz, b.qw);
      w.setVelocity(h, 0, 0, 0);
      this.remember(h, b);
      return null;
    }
    if (!w.isActive(h)) {
      b.state = 'loose';
      this.woken.delete(b);
      b.vx = 0; b.vy = 0; b.vz = 0; b.wx = 0; b.wy = 0; b.wz = 0;
      this.remember(h, b);
      return 'rest';
    }
    // a thud: it was coming down and was stopped this step (as stepRock: over 1.5 m/s; and not twice in 0.3 s)
    if (vy0 < -1.5 && b.vy - vy0 > 1.5) {
      b.state = 'rolling';
      if (b.age - k[o + 6] > 0.3) { k[o + 6] = b.age; return 'ground'; }
    }
    return null;
  }

  /** Before each engine step (`dt` s): water holds up each crate and barrel of `props` in it (awake, not carried, not those `skip` says). */
  buoy(dt: number, props: readonly RockBody[], skip: (b: RockBody) => boolean, t: number): void {
    const w = this.world;
    for (const b of props) {
      const h = this.of.get(b);
      // (not one asleep: the engine wakes what it buoys, and one floating still would never sleep)
      if (h === undefined || b.kind === ASHLAR || b.kind === LOGAN || b.state === 'carried' || skip(b) || !w.isActive(h)) continue;
      w.read(h, S);
      let c = this.surf.get(b);
      if (!c || Math.hypot(S[0] - c[0], S[2] - c[1]) > FLOAT.reuse) {
        const [l, wt] = groundSurface(S[0], S[2], this.seed, SURF), [fx, fz, sp] = lastFlow();
        if (!c) this.surf.set(b, c = new Float64Array(6));
        c[0] = S[0]; c[1] = S[2]; c[2] = l; c[3] = wt; c[4] = fx * sp; c[5] = fz * sp;
      }
      const land = c[2], water = c[3];
      this.landOf.set(b, land);
      // (a cart's deck carries its wheels' wood, which has no body: it floats as they all would, at the engine's 1000 kg/m³)
      let lift = FLOAT.buoyancy;
      for (const [m, on] of this.mounted) if (on === b) lift += FLOAT.buoyancy * 1000 * Math.PI * (0.4 * m.size * Math.max(m.ax, m.az)) ** 2 * m.size * m.ay / w.mass(h);
      const was = b.afloat;
      b.afloat = false;
      if (water <= land + 0.3 || S[1] - b.reach >= water) continue;
      b.afloat = true;
      // (falling in, not bobbing: a swell's dip is well under this)
      if (!was && S[8] < -SPLASH_FALL) this.splashes.push(S[0], water, S[2], -S[8]);
      // (a river's current, down its bed; none on a lake)
      const cx = c[4], cz = c[5], speed = Math.hypot(cx, cz);
      // (moving water swells under it, and it rides and rocks on the swell; still water lets it settle and sleep, and it
      // is drawn on the swell: awake for ever, every floater on a lake would be sent to the other players 10 times a second)
      const swell = speed > 0 ? bobAt(S[0], S[2], t, SLOPE) : (SLOPE[0] = SLOPE[1] = 0);
      // (the engine's drags go as the speed squared: a bob or a rock of a centimetre would go on for a minute; so it is
      // eased toward the water's own motion: still, or the current)
      const k = Math.exp(-FLOAT.damp * dt), g = b.kind === LOG ? Math.exp(-FLOAT.glide * dt) : k;
      w.setVelocity(h, cx + (S[7] - cx) * g, S[8] * k, cz + (S[9] - cz) * g, S[10] * k, S[11] * k, S[12] * k);
      w.buoy(h, S[0], water + swell, S[2], lift, FLOAT.drag, FLOAT.turnDrag, dt, cx, cz, SLOPE[0], SLOPE[1]);
      // (and the engine never puts a buoyed body to sleep itself: still for calmFor s, it is put to sleep, and lies 'loose')
      b.still = Math.hypot(S[7], S[8], S[9]) + Math.hypot(S[10], S[11], S[12]) * b.reach < FLOAT.calm ? b.still + dt : 0;
      if (b.still > FLOAT.calmFor) w.sleep(h);
    }
  }

  /** Before each engine step (`t` s, the session's clock): each rocking stone may sleep only once it has rocked slowly a while (see ROCKER). */
  rockers(t: number): void {
    for (const [b, h] of this.of) {
      if (b.kind !== LOGAN) continue;
      this.world.read(h, S);
      if (Math.hypot(S[10], S[11], S[12]) > ROCKER.calm) this.rocked.set(b, t);
      this.world.allowSleep(h, !(t - (this.rocked.get(b) ?? -Infinity) < ROCKER.hold));
    }
  }

  /**
   * Bodies joined together, floaters among them (a raft): all put to sleep at once when each afloat has lain still for
   * calmFor s. buoy() puts each to sleep alone, and what it is joined to wakes it again the next step.
   */
  rest(bs: readonly (RockBody | null)[]): void {
    let awake = false, floats = false;
    for (const b of bs) {
      if (!b) continue;
      const h = this.of.get(b);
      if (h === undefined || (b.afloat && !(b.still > FLOAT.calmFor))) return;
      awake ||= this.world.isActive(h);
      floats ||= b.afloat;
    }
    if (awake && floats) for (const b of bs) if (b) this.world.sleep(this.of.get(b)!);
  }

  /** A body lying still gets its engine body (awake: it settles on the land, then sleeps), if it has none and the window holds it. */
  ensure(b: RockBody): void {
    if (b.state === 'carried' || b.state === 'ground') { this.held.delete(b); return; }
    if (this.of.has(b) || this.mounted.has(b) || !this.holds(b)) return;
    const k = this.held.get(b);
    this.held.delete(b);
    // (only where it stopped: one the game or another player has put elsewhere since is a crate lying still)
    if (k && b.x === k[0] && b.y === k[1] && b.z === k[2]) { b.vx = k[3]; b.vy = k[4]; b.vz = k[5]; b.wx = k[6]; b.wy = k[7]; b.wz = k[8]; b.state = 'flying'; b.still = 0; }
    this.make(b);
  }

  private make(b: RockBody): void {
    const w = this.world;
    // (a wheel, a barrel scaled thin, is a true cylinder: the mesh's ten-sided hull thumps along and stops in a metre, measured; a log, a water wheel and a millstone are too)
    const ball = this.ball?.(b);
    const h = ball
      ? w.addCompound([{ ball: ball.r, at: [0, ball.at, 0] }], b.x, b.y, b.z, b.qx, b.qy, b.qz, b.qw, 'dynamic', ROCK_TURN_DAMPING)
      : (b.kind === BARREL && b.ay < 0.5) || b.kind === LOG || b.kind === WATERWHEEL || b.kind === MILLSTONE
      ? w.addCylinder(0.5 * b.size * b.ay, (b.kind === BARREL ? 0.4 : 0.5) * b.size * Math.max(b.ax, b.az), b.x, b.y, b.z, 'dynamic', b.qx, b.qy, b.qz, b.qw, ROCK_TURN_DAMPING)
      : b.kind === LOGAN
        ? w.addScaledHull(...rockShape(b), b.x, b.y, b.z, b.qx, b.qy, b.qz, b.qw, 'dynamic', ROCKER.damp, ROCKER.density, [0, (LOGAN_FOOT.y - LOGAN_FOOT.r + ROCKER.pin - ROCKER.give) * b.size, 0])
        : w.addScaledHull(...rockShape(b), b.x, b.y, b.z, b.qx, b.qy, b.qz, b.qw, 'dynamic', ROCK_TURN_DAMPING, b.kind === CANVAS ? CANVAS_DENSITY : b.kind === SACK ? SACK_DENSITY : b.kind === CAGE_KIND ? CAGE_DENSITY : b.kind === MINECART ? MINECART_DENSITY : 1000);
    if (ball) w.setRoll(h, ball.roll);
    else { const roll = this.roll?.(b) ?? 0; if (roll > 0) w.setRoll(h, roll, true); }
    if (b.kind === LOGAN) {
      // (hung at its pin (see ROCKER), free to turn every way about it: the engine's point joint, gone with its body; the pin is b's own (0, f, 0), turned as b is)
      const f = (LOGAN_FOOT.y - LOGAN_FOOT.r + ROCKER.pin) * b.size;
      w.joinPoint(-1, h, b.x + 2 * (b.qx * b.qy - b.qw * b.qz) * f, b.y + (1 - 2 * (b.qx * b.qx + b.qz * b.qz)) * f, b.z + 2 * (b.qy * b.qz + b.qw * b.qx) * f);
    }
    w.setVelocity(h, b.vx, b.vy, b.vz, b.wx, b.wy, b.wz);
    this.of.set(b, h);
    this.at[h] = b;
    if (b.kind === LOGAN) this.stones.add(b);
    this.remember(h, b);
    this.wrote[h * KEPT + 6] = -1;
  }

  /** Once a frame: a rock taken up, sunk or forgotten gives its body back; one lying still that was knocked rolls again. */
  sweep(free: readonly RockBody[]): void {
    for (const [b, h] of this.of) {
      // shortcut: a rock lying still that the window leaves loses its body for good (it is solid to other rocks again
      // only once it is thrown or pushed), upgrade when piles of rocks should survive the player walking away and back.
      if (b.state === 'carried' || b.state === 'ground' || !free.includes(b) || !this.holds(b)) this.release(b);
      else if (b.state === 'loose' && this.world.isActive(h)) { b.state = 'rolling'; b.still = 0; this.woken.set(b, [b.x, b.y, b.z]); }
    }
  }

  /** The game put b elsewhere with another velocity (through a portal): its engine body is there now, not at its next step. */
  put(b: RockBody): void {
    const h = this.of.get(b);
    if (h === undefined) return;
    this.world.teleport(h, b.x, b.y, b.z, b.qx, b.qy, b.qz, b.qw);
    this.world.setVelocity(h, b.vx, b.vy, b.vz, b.wx, b.wy, b.wz);
    this.remember(h, b);
  }

  release(b: RockBody): void {
    const h = this.of.get(b);
    if (h === undefined) return;
    this.woken.delete(b);
    // (what rests on it does not wake by itself)
    const r = b.reach + 0.3;
    this.world.wakeBox(b.x - r, b.y - r, b.z - r, b.x + r, b.y + r, b.z + r);
    this.world.remove(h);
    this.of.delete(b);
    this.surf.delete(b);
    this.rocked.delete(b);
    this.stones.delete(b);
    this.at[h] = undefined;
  }

  private remember(h: number, b: RockBody): void {
    if ((h + 1) * KEPT > this.wrote.length) { const g = new Float64Array(Math.max(this.wrote.length * 2, (h + 1) * KEPT)); g.set(this.wrote); this.wrote = g; }
    const o = h * KEPT, k = this.wrote;
    k[o] = b.x; k[o + 1] = b.y; k[o + 2] = b.z; k[o + 3] = b.vx; k[o + 4] = b.vy; k[o + 5] = b.vz;
  }
}

const TR: Trunk[] = [], RB: RockBody[] = [];
/** How near (m) a moving body must be to a ruin box's footprint for the box to have a body. */
const RUIN_NEAR = 8;

/**
 * The trunks (upright cylinders), the boulders on their cells (hulls) and the ruins' stone (boxes) round the moving bodies: asked for with near(),
 * kept while asked for, gone `keep` s after the last asking.
 * shortcut: a tree is one cylinder of its hip radius (no branches, no lean), upgrade when bodies should rest in trees.
 */
export class Obstacles {
  private of = new Map<string, { h: number; seen: number; rock?: RockBody }>();
  /** Each body's matter (ground.ts MATTER), by its handle: a trunk's wood, a boulder's kind's, a ruin's stone. */
  private matters = new Map<number, number>();
  private now = 0;
  constructor(private world: PhysicsWorld, private seed: number, private keep = 2) {}

  get count(): number { return this.of.size; }

  near(x: number, z: number): void {
    for (const t of trunksNear(x, z, this.seed, TR, false)) {
      const key = `t${t.x},${t.z}`, o = this.of.get(key);
      if (o) o.seen = this.now;
      else { const h = this.world.addCylinder(t.top / 2, t.r, t.x, t.y + t.top / 2, t.z); this.of.set(key, { h, seen: this.now }); this.matters.set(h, WOOD); }
    }
    for (const b of rockBodiesNear(x, z, this.seed, 8, RB)) {
      if (b.state !== 'ground' || b.tier < 2) continue;
      const key = `r${b.key}`, o = this.of.get(key);
      if (o) o.seen = this.now;
      else { const h = this.world.addScaledHull(...rockShape(b), b.x, b.y, b.z, b.qx, b.qy, b.qz, b.qw, 'static'); this.of.set(key, { h, seen: this.now, rock: b }); this.matters.set(h, kindMatter(b.kind)); }
    }
    // a ruin's stone (the boxes the hero's collideRuins() meets), those within RUIN_NEAR of (x, z)
    const site = ruinSiteAt(x, z, this.seed);
    if (site) for (let i = 0; i < site.boxes.length; i++) {
      const b = site.boxes[i], [u, v] = toBoxLocal(b, x, z);
      if (Math.abs(u) > b.hx + RUIN_NEAR || Math.abs(v) > b.hz + RUIN_NEAR) continue;
      const key = `u${site.x},${site.z},${i}`, o = this.of.get(key);
      if (o) o.seen = this.now;
      // (toBoxLocal's turn: local (u, v) is world (u cos + v sin, −u sin + v cos), a turn of `yaw` about the vertical)
      else { const h = this.world.addBox(b.hx, b.hy, b.hz, b.x, b.y, b.z, 'static', 0, Math.sin(b.yaw / 2), 0, Math.cos(b.yaw / 2)); this.of.set(key, { h, seen: this.now }); this.matters.set(h, STONE); }
    }
  }

  /** Trunk t's body goes now (its tree felled: forest/felled.ts; near() makes its stump's when asked). */
  drop(t: Trunk): void {
    const key = `t${t.x},${t.z}`, o = this.of.get(key);
    if (o) { this.world.remove(o.h); this.of.delete(key); this.matters.delete(o.h); }
  }

  /** The matter (ground.ts MATTER) of obstacle body h, or −1 if h is none of these. */
  matterOf(h: number): number {
    return this.matters.get(h) ?? -1;
  }

  /** Once a frame. A boulder that left its cell (pushed, lifted) goes at once: it is a moving body now. */
  sweep(dt: number): void {
    this.now += dt;
    for (const [key, o] of this.of) {
      if (this.now - o.seen > this.keep || (o.rock && o.rock.state !== 'ground')) { this.world.remove(o.h); this.of.delete(key); this.matters.delete(o.h); }
    }
  }
}
