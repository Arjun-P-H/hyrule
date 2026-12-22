/**
 * A gust and a float (docs/PHYSICS.md, "A gust and a float"): forces on the crates and barrels, added before each
 * engine step. A gust presses on what stands before the hero; a float takes one object's weight away for a while.
 */
import type { RockBody } from '../rocks/field';
import type { RockBodies } from './rocks';
import type { PhysicsWorld } from './world';

/**
 * The gust: seconds it blows, its reach (m), its cone about the facing (cosine), its pressure on a face (N/m²), seconds
 * between two, and the wind it makes at the hero (m/s) for cloth, which the wind pushes by its speed, not by a pressure.
 */
const GUST = { seconds: 0.3, reach: 8, cos: 0.8, pressure: 41000, every: 1, wind: 10 };
/** The float: seconds, how far it rises (m), the spring (1/s²) and damping (1/s) that hold it there, its level drag (1/s). */
const FLOAT = { seconds: 8, rise: 1, spring: 12, damp: 6, drag: 2 };
/**
 * The wind over the land: the way it blows (x, z, near enough a unit vector), its strength and its gusts' scale (1/m), as the
 * grass sways to it.
 * shortcut: copied from the grass's wind (rasterRenderer.ts, "wind: direction, strength, gust scale"), keep the two alike; share one constant if either changes.
 */
export const WIND = { x: 0.87, z: 0.49, strength: 0.32, gust: 0.055 } as const;
type WeatherWind = { x: number; z: number; strength: number; gust: number };
const ACTIVE_WIND: WeatherWind = { x: WIND.x, z: WIND.z, strength: WIND.strength, gust: WIND.gust };

/** Override the live wind over the land (used by weather; pass WIND defaults to reset). */
export function setWeatherWind(x: number, z: number, strength: number, gust: number = WIND.gust): void {
  const l = Math.hypot(x, z);
  ACTIVE_WIND.x = l > 1e-6 ? x / l : WIND.x;
  ACTIVE_WIND.z = l > 1e-6 ? z / l : WIND.z;
  ACTIVE_WIND.strength = Math.max(0, strength);
  ACTIVE_WIND.gust = Math.max(0, gust);
}

/** Reset the live wind back to the default static WIND vector. */
export function resetWeatherWind(): void {
  ACTIVE_WIND.x = WIND.x;
  ACTIVE_WIND.z = WIND.z;
  ACTIVE_WIND.strength = WIND.strength;
  ACTIVE_WIND.gust = WIND.gust;
}

/** The live wind vector (mutated in-place by setWeatherWind). */
export function activeWind(): Readonly<WeatherWind> {
  return ACTIVE_WIND;
}
const S = new Float64Array(13);

export class Forces {
  private gx = 0; private gz = 0; private gs = 0; private gc = 0;
  private gLeft = 0;
  private since = Infinity;
  private cur: RockBody | null = null;
  private y0 = 0;
  private left = 0;
  constructor(private world: PhysicsWorld, private rocks: RockBodies) {}

  /** The floating object, or null. */
  get now(): RockBody | null { return this.cur; }

  /** A gust from (x, z) along `yaw`, from now. False if one began less than a second ago. */
  gust(x: number, z: number, yaw: number): boolean {
    if (this.since < GUST.every) return false;
    this.gx = x; this.gz = z; this.gs = Math.sin(yaw); this.gc = Math.cos(yaw);
    this.gLeft = GUST.seconds; this.since = 0;
    return true;
  }

  /** Into `out` (x, z): the gust's wind at (x, z) now (m/s), or nothing. */
  gustAt(x: number, z: number, out: number[]): number[] {
    const k = this.gLeft > 0 ? this.falloff(x, z) * GUST.wind : 0;
    out[0] = k * this.gs; out[1] = k * this.gc;
    return out;
  }

  /** How strong the gust is at (x, z), wherever it blows: 1 at the hero, down to 0 at its reach and outside its cone. */
  private falloff(x: number, z: number): number {
    const rx = x - this.gx, rz = z - this.gz, d = Math.hypot(rx, rz);
    if (d >= GUST.reach || d < 1e-6 || (rx * this.gs + rz * this.gc) / d < GUST.cos) return 0;
    return 1 - d / GUST.reach;
  }

  /** b (which has an engine body) floats from now. */
  float(b: RockBody): void {
    const h = this.rocks.handle(b);
    if (h === undefined) return;
    this.drop();
    this.cur = b; this.left = FLOAT.seconds;
    this.y0 = this.world.read(h, S)[1];
    this.world.setGravityFactor(h, 0);
  }

  /** b was put elsewhere, `dy` higher (through a portal): a float of it hangs that much higher. */
  moved(b: RockBody, dy: number): void {
    if (this.cur === b) this.y0 += dy;
  }

  /** The floating object has its weight again. */
  drop(): void {
    const b = this.cur;
    if (!b) return;
    const h = this.rocks.handle(b);
    if (h !== undefined) this.world.setGravityFactor(h, 1);
    this.cur = null;
  }

  /** Before each engine step (`dt` s): the gust's and the float's forces on `props` (not the carried, not those `skip` says). */
  step(dt: number, props: readonly RockBody[], skip: (b: RockBody) => boolean): void {
    const w = this.world;
    this.since += dt;
    if (this.gLeft > 0) {
      this.gLeft -= dt;
      for (const b of props) {
        const h = this.rocks.handle(b);
        if (h === undefined || b.state === 'carried' || skip(b)) continue;
        const k = this.falloff(b.x, b.z);
        if (k === 0) continue;
        // (wind presses on a face: a big crate gets more force and still moves less)
        // (its face as it is scaled: a cart's deck and wheels are thin; a whole crate's is size²)
        const f = GUST.pressure * b.size * b.size * b.ay * Math.min(b.ax, b.az) * k;
        w.addForce(h, f * this.gs, 0, f * this.gc);
      }
    }
    const b = this.cur;
    if (!b) return;
    this.left -= dt;
    // (lifted, rewinding or another player's since the last frame: not one more step of force)
    if (this.left <= 0 || b.state === 'carried' || skip(b)) { this.drop(); return; }
    const h = this.rocks.handle(b);
    // (between two bodies, as when the window left it and came back: the next body floats again)
    if (h === undefined) return;
    // (every step: a new body can come back under the old handle)
    w.setGravityFactor(h, 0);
    w.read(h, S);
    const m = w.mass(h);
    // (the drag: without it one gust carries a weightless crate out of play)
    w.addForce(h, -m * FLOAT.drag * S[7], m * (FLOAT.spring * (this.y0 + FLOAT.rise - S[1]) - FLOAT.damp * S[8]), -m * FLOAT.drag * S[9]);
  }

  /** Once a frame: ends the float of an object that is carried or that `skip` says. */
  sweep(skip: (b: RockBody) => boolean): void {
    const b = this.cur;
    if (b && (b.state === 'carried' || skip(b))) this.drop();
  }
}
