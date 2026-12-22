/**
 * The ground (docs/PHYSICS.md, "The ground"): what the land is made of where a body touches it, as it is drawn (snow
 * above the snow line and rock on the steep as terrain.wgsl.ts groundLook lays them; elsewhere the region's bare
 * ground: the desert's sand, the wetland's mud), and how each kind grips and drags what is on it; and what the things
 * that strike it and each other are made of, for their sounds (MATTER).
 */
import { BIOMES, LANDFORM, LOOK } from '../biomes';
import { lastIce, lastRegions, lastSnowLine, slope, surfaceAt, vnoise } from '../terrainMath';
import { ROCK_KINDS, type RockKind } from '../rocks/models';

/**
 * Each kind of ground: `friction`, its contact friction with a body (the engine's combined friction; 0.5 is every
 * body's own and the land's); `roll`, its rolling resistance on a body rolling on it (what it takes off the speed of
 * its rim a second, × g; earth's is the engine's alone); `axle`, the same on a cart's wheels (× their friction on
 * their axles).
 */
export const GROUND = [
  { name: 'earth', friction: 0.5, roll: 0, axle: 1 },
  { name: 'mud', friction: 0.5, roll: 0.3, axle: 4 },
  { name: 'sand', friction: 0.6, roll: 0.2, axle: 3 },
  { name: 'snow', friction: 0.2, roll: 0, axle: 1 },
  { name: 'ice', friction: 0.05, roll: 0, axle: 1 },
  // (bare rock grips and drags as earth does: it differs in its sound)
  { name: 'stone', friction: 0.5, roll: 0, axle: 1 },
] as const;
export const EARTH = 0, MUD = 1, SAND = 2, SNOW = 3, ICE = 4, STONE = 5;

/**
 * What a thing that strikes or is struck is made of, for its sound (docs/PHYSICS.md, "Sounds by matter";
 * combat/sfx.ts plays each): the ground's kinds first, as GROUND indexes them, then what objects are made of.
 */
export const MATTER = ['earth', 'mud', 'sand', 'snow', 'ice', 'stone', 'wood', 'iron', 'cloth'] as const;
export const WOOD = 6, IRON = 7, CLOTH = 8;
/**
 * Each kind of object's matter: what most of it is drawn in (rocks/models.ts; tests/physicsMatter.test.ts holds them
 * to it): a barrel's iron hoops (14 % of it), a wheel's hub (6 %), a mine cart's bands (25 %) are not most of it.
 * shortcut: one matter a kind (a mine cart knocks as wood, its iron unheard), mix in the rest if a cart should clank.
 */
const KIND_MATTER: Record<RockKind, number> = {
  boulder: STONE, crag: STONE, slab: STONE, tall: STONE, block: STONE, shard: STONE, stone: STONE, cluster: STONE, ashlar: STONE,
  logan: STONE, millstone: STONE, crate: WOOD, barrel: WOOD, log: WOOD, waterwheel: WOOD, minecart: WOOD, sail: CLOTH,
  sack: CLOTH, cage: IRON,
};
/** The matter of an object of kind `kind` (an index into ROCK_KINDS). */
export const kindMatter = (kind: number): number => KIND_MATTER[ROCK_KINDS[kind]] ?? STONE;

const COVER = BIOMES.map((b) => LOOK[b].cover), WET = BIOMES.map((b) => LOOK[b].wet);
/** The regions whose ground is sand: those that build dunes (the desert). */
const DUNE = BIOMES.map((b) => Math.min(1, LANDFORM[b].dune));
const out: [number, number] = [0, 0];
const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

let _snowDrop = 0;

/** Update live snowline lowering for ground classification queries. */
export function setWeatherGround(snowDrop: number): void {
  _snowDrop = Math.max(0, snowDrop);
}

/**
 * The kind of ground at (x, z), an index into GROUND; `sl` is the land's slope there (slope() when not given). Snow
 * where the terrain shader lays it over half the ground (over the snow line, shifted down by `snowDrop`, broken into
 * drifts, none on cliffs); rock on the steep (as the shader lays it) is stone; elsewhere the regions' bare ground: sand
 * where the regions that build dunes hold sway, mud where the ground is drawn wet (LOOK.wet 0.75 or more: the wetland),
 * earth the rest. Frozen water is ice; a lake's or a river's bed is earth.
 */
// shortcut: the shader's thin sand at the water's edge (beachAt: one 0.5 m texel near the camera) and the darker soil on banks are earth here, upgrade if a shore should drag
export function groundKind(x: number, z: number, seed: number, sl?: number, snowDrop: number = _snowDrop): number {
  const [land, water] = surfaceAt(x, z, seed, out);
  if (water > land) return lastIce() ? ICE : EARTH;
  // (the regions' weights and snow line are the module's scratch: read before slope() overwrites them)
  const w = lastRegions(), line = lastSnowLine() - Math.max(0, snowDrop);
  let cover = 0, wet = 0, dune = 0;
  for (let k = 0; k < w.length; k++) { cover += w[k] * COVER[k]; wet += w[k] * WET[k]; dune += w[k] * DUNE[k]; }
  sl ??= slope(x, z, seed);
  if (land > line - 40 && smooth(line - 15, line + 15, land + vnoise(x / 23, z / 23, 4451) * 18 + vnoise(x / 7, z / 7, 4452) * 5) * (1 - smooth(0.85, 1.35, sl)) >= 0.5) return SNOW;
  if (smooth(0.72, 1.15, sl + (1 - cover) * 0.22) >= 0.5) return STONE;
  return dune >= 0.5 ? SAND : wet >= 0.75 ? MUD : EARTH;
}
