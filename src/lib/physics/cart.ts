/**
 * The hand cart (docs/PHYSICS.md, "Carts"): its parts, as loose objects of the kinds the game draws, scaled, and how
 * they are joined. The cart's frame: z the way it faces, x to its right, y up from the land under its wheels.
 */
import { ROCK_KINDS } from '../rocks/models';

const CRATE = ROCK_KINDS.indexOf('crate'), BARREL = ROCK_KINDS.indexOf('barrel');
const R = Math.SQRT1_2;

/**
 * How far before the hero it appears (m), how near a crate or barrel may be, the steepest land, each wheel's friction on
 * its axle (N·m), and the land steeper than which it is made with its hand brake on (`hold`: left facing down a slope of
 * 0.08 it crept 1.5 m and stopped; of 0.1 it ran 104 m in 30 s).
 */
export const CART = { ahead: 2.4, clear: 1.8, slope: 0.3, friction: 40, hold: 0.08 } as const;

/** A part: its name's iz, its kind and size with the scale of its axes, its middle in the cart's frame and its turn there. */
type CartPart = { iz: number; kind: number; size: number; ax: number; ay: number; az: number; x: number; y: number; z: number; q: readonly [number, number, number, number] };

/** A wheel: a barrel 0.6 m across and 0.15 m wide, its axle (its own y) along the cart's x. */
const wheel = (iz: number, x: number, z: number): CartPart => ({ iz, kind: BARREL, size: 0.75, ax: 1, ay: 0.2, az: 1, x, y: 0.3, z, q: [0, 0, -R, R] });

/** The deck (1.0 × 0.2 × 1.6 m), four wheels, and the push board (1.0 × 0.9 × 0.08 m) standing at its back. */
export const CART_PARTS: readonly CartPart[] = [
  { iz: 1, kind: CRATE, size: 0.8, ax: 1.25, ay: 0.25, az: 2, x: 0, y: 0.42, z: 0, q: [0, 0, 0, 1] },
  wheel(2, -0.61, 0.55), wheel(3, 0.61, 0.55), wheel(4, -0.61, -0.55), wheel(5, 0.61, -0.55),
  { iz: 6, kind: CRATE, size: 0.8, ax: 1.25, ay: 1.125, az: 0.1, x: 0, y: 0.97, z: -0.76, q: [0, 0, 0, 1] },
];

/** A cart part's name is its player's conjured name with iz 1–6; iz 2–5 are the wheels. */
export const isCartWheel = (iz: number): boolean => iz >= 2 && iz <= 5;

/** How far down its spring a wheel on the engine's wheels hangs, at rest under the cart (m). */
const SAG = 0.165;

/** Wheel iz on the engine's wheels of the deck: where its spring hangs from in the deck's frame (so at rest it is where CART_PARTS has it), its radius and width (as drawn). */
export function cartWheel(iz: number): { at: [number, number, number]; r: number; width: number } {
  const p = CART_PARTS[iz - 1], d = CART_PARTS[0];
  return { at: [p.x - d.x, p.y - d.y + SAG, p.z - d.z], r: 0.4 * p.size * p.ax, width: p.size * p.ay };
}
