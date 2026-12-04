/**
 * The plain outfit's colours (docs/PHYSICS.md, "The plain outfit"), for the hero shader (the outfit drawn whole:
 * hero.wgsl.ts) and the rocks' (its cloth: rocks.wgsl.ts fsRock): the characters' dresses, the hair's colour, and the
 * tunic's woven band at its hem and its sleeves' ends: between two gold threads, on its dress darkened, a cream vine
 * along it putting out a leaf each 0.9 of the band's height, up and down in turn, each with its midrib.
 */
import { CHARACTERS } from '../hero/characters';

/**
 * WGSL, each name begun with p: `${p}Dress(k)` (the characters' dresses, by number: physics/capes.ts clothOf),
 * `${p}Hair`, `${p}Band`, `${p}BandMean`. Each shader holds its own copy under its own p: the hero's and the rocks'
 * share a module, and the hero's is also built without the rocks' (the cloud world).
 */
export function outfitWGSL(p: string): string {
  return /* wgsl */ `
const ${p}Gold: vec3f = vec3f(0.45, 0.30, 0.05);
const ${p}Cream: vec3f = vec3f(0.33, 0.30, 0.23);
// (the hero shader's HC_HAIR)
const ${p}Hair: vec3f = vec3f(0.40, 0.25, 0.055);
const ${p}Dresses = array<vec3f, ${CHARACTERS.length}>(${CHARACTERS.map((c) => `vec3f(${c.dress.map((v) => v.toFixed(4)).join(', ')})`).join(', ')});

// Dress number k (a character's).
fn ${p}Dress(k: f32) -> vec3f { return ${p}Dresses[min(u32(max(k, 0.0)), ${CHARACTERS.length - 1}u)]; }

// The band seen whole (far off, or too small for its leaves): its threads, vine, leaves and ground as they share it.
fn ${p}BandMean(dress: vec3f) -> vec3f {
  return 0.22 * ${p}Gold + 0.78 * mix(dress * 0.45, ${p}Cream, 0.3);
}

// The band at s along it and t down it (in its heights: t 0 at its top, 1 at its foot), faded to its mean by fade.
fn ${p}Band(dress: vec3f, s: f32, t: f32, fade: f32) -> vec3f {
  var c = dress * 0.45;
  if (t < 0.11 || t > 0.89) {
    c = ${p}Gold;
  } else {
    let y = t - 0.5;
    let k = floor(s / 0.9);
    let sd = select(1.0, -1.0, fract(k * 0.5) > 0.25);
    // (each leaf 0.62 of the band long and 0.24 wide, its foot on the vine, leaning 0.45 rad along it)
    let p = vec2f(s - (k + 0.5) * 0.9, y - sd * 0.145);
    let q = vec2f(0.9 * p.x + 0.44 * sd * p.y, 0.9 * p.y - 0.44 * sd * p.x);
    let lx = q.x / 0.31;
    if ((abs(lx) < 1.0 && abs(q.y) < 0.12 * (1.0 - lx * lx) && abs(q.y) > 0.016) || abs(y) < 0.022) { c = ${p}Cream; }
  }
  return mix(c, ${p}BandMean(dress), fade);
}
`;
}
