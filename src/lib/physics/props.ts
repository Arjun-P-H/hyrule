/**
 * The crates and barrels of the game's camps: which exist, where, and which are in play (free bodies).
 *
 * Four stand a camp's fire at a time (crate, crate, barrel, big crate), 8.5 m out in a row, made from the seed alone so
 * two games make the same ones. They come into play within PROPS.in of the hero, and go out of it when they lie still
 * beyond PROPS.out, where they are left. One missing from play that lies under water sank here: near() never brings it
 * back, but a message from its owner (ofCell) does. One another player says sank (sunk) is gone for good.
 */
import { FOE, HERO, PLAYER, RUINS } from '../constants';
import { campInCell, campsNear, spawnCamp, type Camp } from '../combat/foes';
import { hash01 } from '../noise';
import { addFree, dropRock, freeRocks, laidRocksNear, looseBody, movedRock, type RockBody, type RockCircle } from '../rocks/field';
import { PROP_TIER, ROCK_EXTENT } from '../rocks/tiers';
import { LOGAN_FOOT, ROCK_KINDS } from '../rocks/models';
import { ruinSitesNear, siteInCell, type RuinSite } from '../ruins';
import { turned, type Cable, type Pin, type Pulley, type Rail, type Rope } from './joints';
import { railAt, railTurn } from './rails';
import { WIND } from './forces';
import { elevation, lastFlow, lastIce, lastLava, slope, surfaceAt, waterLevel } from '../terrainMath';
import { trunkSection, trunksNear, type Trunk } from '../forest/collision';
import { ruinSiteAt, toBoxLocal } from '../ruins';
import { trebuchetOf } from './trebuchets';
import { wagonOf } from './wagons';
import { PHYS } from './world';

export const PROPS = { ring: 8.5, in: 96, out: 128 } as const;
/**
 * A ruin's gate: two leaves between the standing front pillars side by side nearest its middle, each hinged to the
 * world at its pillar (`gap` m off its face), swinging `swing` rad either way. Named (from + the ruin's cell x, its
 * cell z·2 + 0 or 1). Size 0.9: too big to break, too tall to take, pushed not climbed. Shut by `springs`: two each,
 * from `back` m behind its post and `off` m out either side of the gate's line to `at` m along the leaf, of `stiffness`
 * N/m and `damping` N·s/m (walked open it swings 1.15 rad and lets the hero by; let go it shuts in 3.3 s, measured).
 */
/**
 * A cell's name in a range of names (a gate's, a wheel's…): the range's start + CELL0 + the cell's x, so cells west of
 * x = 0 are named inside their range as those east of it are, and one cell's names in two ranges are as far apart as
 * the ranges' starts. Every such range holds 2 × CELL0 cells or more. ("Named (from + its cell x…)" below is this
 * name: CELL0 is added.)
 */
// shortcut: cells past ±CELL0 (±917 km for camps, ±1049 km for 256 m cells) have none of these, widen CELL0 with the ranges if the world goes there
export const CELL0 = 4096;
export const cellName = (r: { readonly from: number }, cx: number): number => r.from + CELL0 + cx;
const cellOf = (r: { readonly from: number }, ix: number): number => ix - r.from - CELL0;
export const GATE = {
  from: 262144, size: 0.9, tall: 2.8, thick: 0.15, gap: 0.1, swing: 1.5,
  springs: { stiffness: 20000, damping: 25000, at: 1.0, back: 0.3, off: [0.4, -0.4] },
} as const;
/**
 * A ruin's drawbridge: a `deck` (thick × long × wide, m) standing at the platform's −u end, hinged to the world at
 * its outer foot, with a `lever` post `at` (u from the end, v) on the platform; only where the land `out` m off the
 * end lies `drop` m below the top. Named (from + the ruin's cell x, its cell z·2 + 0 deck or 1 lever), up to `to`
 * (the conjured). Each leans `lean` rad inward when up, onto its limit; the lever swings to ±`swing`; a pull drives
 * them `drive` s at most.
 */
/**
 * A ruin's portcullis, in place of its gate where hash (its cell, salt 23004) < `share`: a slab `tall` × `thick` m
 * filling the gate's pillar gap (`gap` m clear of each), sliding up `lift` m in its groove, held up while its pressure
 * plate (PLATE's slab) `back` m behind it on the platform is weighed. Named (from + the ruin's cell x, its cell z·2 +
 * 0 portcullis or 1 plate), up to STANDARD.from. Size 0.9: too big to break or take.
 */
export const PORT = { from: GATE.from + 65536, size: 0.9, tall: 2.8, thick: 0.15, gap: 0.05, lift: 2.4, back: 1.5, share: 0.5 } as const;
/**
 * A camp's standard (docs/PHYSICS.md, "Banners"): a `pole` (wide × tall × wide, m) by the fire and the `bar` (long ×
 * thick × thick) across it, `far` m from the fire, the bar `high` m over the land at the pole's foot, its banner
 * hanging from it. The bar lies square to the wind give or take `twist`/2 rad, the pole `off` m upwind of it, both
 * pinned where they stand. Named (from + the camp's cell x, its cell z·4 + 0 pole or 1 bar; 2 and 3 the spawn camp's),
 * up to DRAW.from. Size 0.9: too big to break or take.
 */
export const STANDARD = { from: PORT.from + 32768, far: 3, high: 2.5, off: 0.11, pole: [0.14, 2.65, 0.14], bar: [1, 0.06, 0.06], twist: Math.PI / 3, size: 0.9 } as const;
/** A camp's standard: its bar's middle (x, y, z) and way (ux, uz, a unit vector), its pole's middle (px, pz) and the land there. */
type Standard = { x: number; y: number; z: number; ux: number; uz: number; px: number; pz: number; land: number };

/** Camp c's standard, or null: none where the land by the fire is wet or steep (nor past ±CELL0 cells). */
export function standardOf(c: Camp, seed: number): Standard | null {
  const S = STANDARD, cx = Math.floor(c.x / FOE.campCell), cz = Math.floor(c.z / FOE.campCell);
  if (cx < -CELL0 || cx >= CELL0) return null;
  const iz = cz * 4 + (c.key === -1 ? 2 : 0), a = 2 * Math.PI * hash01(cx, iz, seed + 23010);
  const x = c.x + Math.cos(a) * S.far, z = c.z + Math.sin(a) * S.far;
  // (square to the wind, twisted a little; n its normal, upwind)
  const wl = Math.hypot(WIND.x, WIND.z), t = (hash01(cx, iz, seed + 23011) - 0.5) * S.twist, cs = Math.cos(t), sn = Math.sin(t);
  const px0 = -WIND.z / wl, pz0 = WIND.x / wl, ux = cs * px0 - sn * pz0, uz = sn * px0 + cs * pz0;
  const k = WIND.x * uz - WIND.z * ux > 0 ? -1 : 1, nx = k * uz, nz = -k * ux;
  const px = x + nx * S.off, pz = z + nz * S.off, land = elevation(px, pz, seed, 0);
  if (land < waterLevel(px, pz, seed) + 0.3 || slope(px, pz, seed) > 0.5) return null;
  return { x, y: land + S.high, z, ux, uz, px, pz, land };
}
export const DRAW = { from: 393216, to: 524288, size: 0.9, deck: [0.2, 3, 2.4], lever: [0.12, 1, 0.12], at: [0.8, -1.8], out: 2.6, drop: [0.8, 1.9], lean: 0.02, past: 0.3, swing: 0.45, drive: 3 } as const;
/**
 * A water wheel: one to a `cell` (m) at most, where a river flows `flow` m/s or more, found on a `grid` × `grid` look
 * over the cell; radius `r`, `wide` across, its foot `dip` under the water and `bed` over the bed (and as clear at
 * its rims, up and down the river). Hinged to the world at its axle, across the flow; its turning eased toward the
 * river's at the middle of its foot at `ease` /s. Named (from + its cell x, its
 * cell z), up to `to` (ROPE's).
 */
/**
 * A drawbridge's pressure plate: a slab `wide` × `thick` × `wide` m on the land `at` (u past the platform's −u end, v
 * off the middle) beside where the deck comes down, pinned where it lies; `weight` kg or an actor on it lowers the
 * deck. Only where the land there is dry and gentle. Named (from + the ruin's cell x, its cell z), up to WHEEL.from.
 */
export const PLATE = { from: DRAW.from + 32768, size: 0.9, wide: 0.9, thick: 0.08, at: [1.5, 2.3], weight: 40 } as const;
export const WHEEL = { from: 458752, to: 458752 + 16384, cell: 256, grid: 8, r: 1.2, wide: 0.4, dip: 0.45, bed: 0.15, flow: 0.4, ease: 0.5 } as const;
/**
 * A water wheel's lift, where its axle reaches a bank within `reach` m (land `bank` m over the river, slope under
 * 0.5): a drum (radius `r`, `wide` along it, its rim `clear` m over the land) on the axle at the bank, hinged to the
 * world about it and geared to the wheel through a clutch (turning `ratio` times as fast, the same way); and a
 * platform (`deck`: along × thick × across, m) `gap` m beyond it, on a slider straight up `rise` m, its rope wound on
 * the drum. Its clutch in, the wheel turns at the river's speed and winds it up (lifting `load` kg besides itself);
 * out, it is let down at `down` m/s. Named (from + the wheel's cell x, its cell z·2 + 0 drum or 1 platform), up to `to`.
 */
export const LIFT = { from: WHEEL.to, to: WHEEL.to + 16384, reach: 16, bank: 0.3, r: 0.3, wide: 0.5, clear: 0.25, ratio: 2, deck: [1.4, 0.15, 1.4], gap: 0.3, rise: 3, down: 0.5, load: 150, size: 0.9 } as const;
/**
 * A rope bridge: one to a `cell` (m) at most, across the first place of a `grid` × `grid` look over it where a river
 * flowing `flow` m/s or more is `span` m from bank to bank (land `bank` m over its water, the two within `even` m of
 * each other; rivers here are 20 m and more across at the 5th percentile). Planks (`plank`: along × thick × across,
 * m) every ~`pitch` m on a line `lift` m over the banks, sagging `sag` of the span at the middle, less where the water
 * is nearer (`clear` m under them at least, `taut` m of sag at least); each tied to the next by two ropes at its
 * edges, `inset` m in from its ends, and the end ones to the banks. Named (from + its cell x, its cell z·64 + plank),
 * up to `to` (ZIP's). Size 0.9: too big to break or take.
 */
export const ROPE = { from: LIFT.to, to: LIFT.to + 16384, cell: 256, grid: 8, flow: 0.1, span: [4, 24], bank: 0.3, even: 1, pitch: 0.5, plank: [0.4, 0.06, 1.4], lift: 0.1, sag: 0.03, clear: 0.15, taut: 0.1, inset: 0.1, size: 0.9, strength: 25000 } as const;
/**
 * A zipline: in a `share` of the `cell`s (m), one at most, from the first high place of a `grid` × `grid` look over it (highest first)
 * whose land falls away: a cable `span` m long (tried at `lens` m between its posts, in 8 ways) falling `grade` of its
 * length from a post top to the other, sagging `sag` of it at the middle, `clear` m over the land all along (a hero
 * hangs `hang` m under it, feet to cable). Each post (`post`: m) stands on dry, gentle land `out` m beyond its cable's end; the trolley
 * (`trolley`: along × thick × across, m) runs on the engine's path joint along it, starting at its top. Named (from +
 * its cell x, its cell z·4 + 0 top post, 1 foot post or 2 trolley), up to `to` (HOIST's). Size 0.9.
 * Riding (session.ts): the action key within `reach` m of the trolley (level, then up from the feet) hangs the hero from
 * it; it runs down braked to `top` m/s, the hero let go at `end` of the way; empty, it winds back up at `back` m/s.
 */
export const ZIP = { from: ROPE.to, to: ROPE.to + 8192, cell: 256, share: 0.3, grid: 4, lens: [40, 55, 70], span: [30, 80], grade: [0.08, 0.25], sag: 0.01, clear: 2.6, post: [0.3, 3.2, 0.3], out: 0.5, trolley: [0.4, 0.3, 0.3], size: 0.9, hang: 2.1, reach: [1.6, 3.6], top: 10, end: 0.97, back: 3 } as const;
/**
 * Counterweight lifts: one a `cell` m cell where the land rises `rise` m within `reach` m of dry, flat land (the first
 * place of its `grid`² look, each of 8 ways from one the seed picks). A deck (`deck`: m) on an upright slider stands at
 * the foot; a level gangway (`gang`: thick × wide, m) from `near` m out of the deck's middle runs to the land at the
 * top (walkable there), clear of the land under its first 85 %; the counterweight (`weight`: m, as heavy as the deck and the hero) on
 * its own slider stands `side` m beside the deck, made at its high. Each hangs from a rope over a wheel `wheel` m above
 * the gangway: the engine's pulley joint, as long as the rope is, the deck down, the weight up. Footprints are flat to
 * `flat` m. Named (from + its cell x, its cell z·8 + 0 deck, 1 weight or 2 gangway), up to `to` (the conjured). Size 0.9.
 * Riding (session.ts): the action key on the deck or by either end sends it to the other at `speed` m/s.
 */
export const HOIST = { from: ZIP.to, to: 524288, cell: 256, grid: 6, reach: [4, 12], rise: [3, 12], deck: [1.4, 0.15, 1.4], weight: [0.6, 1, 0.6], side: 1.6, near: 0.75, gang: [0.15, 1], wheel: 2.6, flat: 0.3, size: 0.9, speed: 1.5 } as const;
/** A counterweight lift's place: its deck's foot (fx, fz) and middle y0 at rest, its rise, the way (ux, uz) and d m to the land at the top, its weight's foot (gx, gz) and middle c0 at its low, its wheels' height w. */
type Site = { fx: number; fz: number; y0: number; rise: number; ux: number; uz: number; d: number; gx: number; gz: number; c0: number; w: number };
/** A rope bridge's banks, A (ax, ay, az) and B: where it is tied, on the land; n planks. */
type Span = { ax: number; ay: number; az: number; bx: number; by: number; bz: number; n: number; sag: number };

/** What object n of a camp is: [kind, size] (crate, crate, barrel, big crate). */
const KIND: ReadonlyArray<readonly [number, number]> = [[8, 0.8], [8, 0.8], [9, 0.9], [8, 1.3]];

/** Where camp c's ring object m (0 to 3) stands, by its fire (x, z). */
function ringAt(c: Camp, m: number, seed: number): [number, number] {
  const a = 2 * Math.PI * hash01(Math.floor(c.x / FOE.campCell), Math.floor(c.z / FOE.campCell), seed + 23000) + (m - 1.5) * 0.22;
  return [c.x + Math.cos(a) * PROPS.ring, c.z + Math.sin(a) * PROPS.ring];
}

/**
 * A camp's watchtower (docs/PHYSICS.md, "Watchtowers"): where its trebuchet's stone comes down (its middle `hit` m on from
 * the trebuchet's foot), turned a corner to it; four posts `post` m square `half` m out from its middle along its sides,
 * each standing on the land under it; a floor `floor` m thick `deck` m over the highest foot between them, a rail `bar` m square `rail` m over it on each side, a brace `brace` m square across the outside of
 * each side from `low` m up one post to under the floor at the next; parts `gap` m apart, each lashing to the next
 * giving past `lash` N. Named (from + 32768 + the camp's cell x, up to `to`, its cell z · 32, + 16 for the spawn camp's, + its part: posts
 * 0 to 3, the floor 4, rails 5 to 8, braces 9 to 12). None where a foot is wet, its feet are `uneven` m apart in height,
 * within `clear` m of a trunk or a ruin, within `fire` m of the fire, `crate` m of a ring object or `wagon` m of its
 * wagon. Size 0.9: too big to break or take. Its parts are in the window together while they stand (`reach` m of its
 * middle).
 */
export const TOWER = {
  from: -1048575, to: -1048575 + 65536, hit: 23, half: 1, post: 0.2, floor: 0.12, deck: 3.4, bar: 0.08, rail: 0.9, brace: 0.1, low: 0.4, gap: 0.01,
  lash: 15000, uneven: 1.2, clear: 2.5, fire: 5, crate: 2.2, wagon: 4.5, size: 0.9, reach: 2,
} as const;
/** A watchtower's place: its middle (x, z), the way its floor's sides run (yaw: post 0 to post 1), its posts' feet (x, land, z) and its floor's middle height. */
export type TowerSite = { x: number; z: number; yaw: number; posts: Array<[number, number, number]>; deck: number };
/** Its lashings, part to part: the floor to each post, each rail and brace to the posts at its ends. */
const LASHINGS = [[0, 4], [1, 4], [2, 4], [3, 4], ...[0, 1, 2, 3].flatMap((k) => [[k, 5 + k], [(k + 1) % 4, 5 + k], [k, 9 + k], [(k + 1) % 4, 9 + k]])];
const TRUNKS: Trunk[] = [], LAID: RockCircle[] = [];

/** Camp c's watchtower, or null (none where its wall stands: wallOf). */
export function towerOf(c: Camp, seed: number): TowerSite | null {
  const s = towerSite(c, seed);
  return s && !(wallFirst(c) && wallSite(c, seed)) ? s : null;
}

/** Where camp c's watchtower would stand, or null. */
function towerSite(c: Camp, seed: number): TowerSite | null {
  const T = TOWER, t = trebuchetOf(c, seed);
  if (!t) return null;
  const x = t.x + t.fx * T.hit, z = t.z + t.fz * T.hit;
  if (Math.hypot(x - c.x, z - c.z) < T.fire) return null;
  for (let m = 0; m < 4; m++) { const [rx, rz] = ringAt(c, m, seed); if (Math.hypot(rx - x, rz - z) < T.crate) return null; }
  const w = wagonOf(c, seed);
  if (w && Math.hypot(w.x - x, w.z - z) < T.wagon) return null;
  // (post 0 the nearest the trebuchet, the rest a quarter turn on each; each foot on the highest land under it)
  const posts: Array<[number, number, number]> = [], R = T.half * Math.SQRT2, a0 = Math.atan2(-t.fz, -t.fx), e = T.post / 2;
  for (let k = 0; k < 4; k++) {
    const px = x + Math.cos(a0 + k * Math.PI / 2) * R, pz = z + Math.sin(a0 + k * Math.PI / 2) * R;
    if (elevation(px, pz, seed, 0) < waterLevel(px, pz, seed) + 0.3) return null;
    posts.push([px, Math.max(...[[0, 0], [-e, -e], [e, -e], [-e, e], [e, e]].map(([u, v]) => elevation(px + u, pz + v, seed, 0))), pz]);
  }
  const feet = posts.map((p) => p[1]), high = Math.max(...feet);
  if (high - Math.min(...feet) > T.uneven) return null;
  // (the seed's boulders, not the session's rocks: those move in play and are none in a view without them)
  const blocks = (r: { x: number; z: number; r: number }) => Math.hypot(r.x - x, r.z - z) < r.r + T.clear;
  if (trunksNear(x, z, seed, TRUNKS, false).some(blocks) || laidRocksNear(x, z, seed, LAID).some(blocks)) return null;
  if ((ruinSiteAt(x, z, seed)?.boxes ?? []).some((r) => { const [u, v] = toBoxLocal(r, x, z); return Math.abs(u) < r.hx + T.clear && Math.abs(v) < r.hz + T.clear; })) return null;
  return { x, z, yaw: Math.atan2(-(posts[1][2] - posts[0][2]), posts[1][0] - posts[0][0]), posts, deck: high + T.deck };
}

/** Part k of tower s: its size (m, its own x, y, z), middle and turn. */
function towerPart(s: TowerSite, k: number): { w: number; h: number; t: number; x: number; y: number; z: number; q: [number, number, number, number] } {
  const T = TOWER, yawed = (yaw: number, roll = 0): [number, number, number, number] => {
    const sy = Math.sin(yaw / 2), cy = Math.cos(yaw / 2), sr = Math.sin(roll / 2), cr = Math.cos(roll / 2);
    return [sy * sr, sy * cr, cy * sr, cy * cr];
  };
  const inner = 2 * (T.half - T.post / 2 - T.gap);
  if (k < 4) {
    const [x, land, z] = s.posts[k], foot = land + T.gap, top = s.deck + T.rail + T.bar;
    return { w: T.post, h: top - foot, t: T.post, x, y: (foot + top) / 2, z, q: yawed(s.yaw) };
  }
  if (k === 4) return { w: inner, h: T.floor, t: inner, x: s.x, y: s.deck, z: s.z, q: yawed(s.yaw) };
  // (a side's rail or brace: from post i to post j along it, n out from the middle)
  const i = (k - 5) % 4, j = (i + 1) % 4, [ax, , az] = s.posts[i], [bx, , bz] = s.posts[j], mx = (ax + bx) / 2, mz = (az + bz) / 2;
  const yaw = Math.atan2(-(bz - az), bx - ax), nl = Math.hypot(mx - s.x, mz - s.z), nx = (mx - s.x) / nl, nz = (mz - s.z) / nl;
  if (k < 9) return { w: inner, h: T.bar, t: T.bar, x: mx, y: s.deck + T.rail, z: mz, q: yawed(yaw) };
  const lo = s.posts[i][1] + T.low, hi = s.deck - T.floor / 2 - T.brace, run = 2 * T.half, out = T.post / 2 + T.brace / 2 + T.gap;
  return { w: Math.hypot(run, hi - lo), h: T.brace, t: T.brace, x: mx + nx * out, y: (lo + hi) / 2, z: mz + nz * out, q: yawed(yaw, Math.atan2(hi - lo, run)) };
}

/**
 * A ruin's log trap: a timber `thick` m square, `clear` m short of each pillar of the gap under a lintel (not the gate's;
 * the front row's first, nearest the middle), hung by two ropes from the lintel's underside over its ends (`inset` m
 * in) so it hangs `rest` m over the platform, and held back into the ruin by a catch rope from its inner face to a
 * stake `stake` m over the platform, `short` m short of the far row's pillars: at the steepest tilt from `tilt[0]` to
 * `tilt[1]` degrees at which that rope pulls flat enough to hold it (`hold` times as flat as holding needs), and where
 * the rope and the log's swing are clear of the ruin's stones. Let go (its catch rope cut) when anyone or any object
 * is in the gap under the lintel (a sensor `zone` m deep and high either way of the gap's line and the platform's
 * top + `zone[1]`), or when that rope is cut. Its swing dies away at `damp` /s (the ropes rubbing on the stone). Named (from + 32768 + the ruin's cell x, its cell z), up to `to`. Size
 * 0.9: too big to break or take.
 */
export const TRAP = { from: TOWER.to, to: TOWER.to + 65536, thick: 0.36, rest: 1.1, clear: 0.3, inset: 0.1, tilt: [35, 60], hold: 1.25, short: 0.5, stake: 0.1, zone: [0.3, 0.6], damp: 0.2, size: 0.9 } as const;
/**
 * A log trap's place: the gap's middle (x, z) on its row's line, the platform's top, the way into the ruin (nx, nz),
 * the ruin's yaw, the gap between the pillars' faces, the log's length, the lintel's underside, each hanging rope's
 * length, how far the log is held back (rad from hanging straight down) and where its catch rope is staked.
 */
export type TrapSite = { x: number; z: number; top: number; nx: number; nz: number; yaw: number; wide: number; long: number; under: number; len: number; tilt: number; stake: [number, number, number] };

/** Ruin s's log trap, or null. */
export function trapOf(s: RuinSite): TrapSite | null {
  const T = TRAP, yaw = s.boxes[0].yaw, cs = Math.cos(yaw), sn = Math.sin(yaw), g = gateGap(s), h = T.thick / 2;
  // (from a row's line to the stake: the far row's line, less its pillars' half and `short`)
  const reach = 2 * s.boxes[0].hz - 2.2 - 0.6 - T.short;
  const at = (u: number, v: number): [number, number] => [s.x + cs * u + sn * v, s.z - sn * u + cs * v];
  const clear = (u: number, v: number, y: number) => {
    const [x, z] = at(u, v);
    return !s.boxes.some((b, i) => { if (i === 0) return false; const [bu, bv] = toBoxLocal(b, x, z); return Math.abs(bu) < b.hx + 0.2 && Math.abs(bv) < b.hz + 0.2 && Math.abs(y - b.y) < b.hy + 0.2; });
  };
  // (its lintels are its only boxes 0.45 m high and 0.7 m deep)
  const lintels = s.boxes.filter((b) => b.hy === 0.45 && b.hz === 0.7).map((b) => {
    const dx = b.x - s.x, dz = b.z - s.z;
    return { u: cs * dx - sn * dz, v: sn * dx + cs * dz, wide: 2 * (b.hx - 0.7) - 1.2, under: b.y - b.hy };
  }).filter((l) => !g || Math.abs(l.v - g.v) > 0.01 || Math.abs(l.u - (g.ua + g.ub) / 2) > 0.01);
  lintels.sort((a, b) => (a.v < 0 ? 0 : 1) - (b.v < 0 ? 0 : 1) || Math.abs(a.u) - Math.abs(b.u));
  for (const l of lintels) {
    const k = l.v < 0 ? 1 : -1, len = l.under - s.top - T.rest - h, long = l.wide - 2 * T.clear;
    for (let deg = T.tilt[1]; deg >= T.tilt[0]; deg--) {
      const t = deg * Math.PI / 180, lv = len * Math.sin(t), ly = l.under - len * Math.cos(t) - h;
      const a = reach - lv - h, b = ly - (s.top + T.stake);
      if (a <= 0 || a < T.hold * Math.tan(t) * b) continue;
      // (the catch rope, then the log's ends and middle through its swing, clear of the ruin's stones)
      let ok = true;
      for (let i = 1; i < 24 && ok; i++) ok = clear(l.u, l.v + k * (lv + h + a * i / 24), ly - b * i / 24);
      for (let i = 0; i <= 16 && ok; i++) {
        const th = t * (1 - 2 * i / 16);
        for (const du of [-long / 2, 0, long / 2]) ok &&= clear(l.u + du, l.v + k * len * Math.sin(th), l.under - len * Math.cos(th) - h);
      }
      if (!ok) break;
      const [x, z] = at(l.u, l.v), [sx, sz] = at(l.u, l.v + k * (lv + h + a));
      return { x, z, top: s.top, nx: k * sn, nz: k * cs, yaw, wide: l.wide, long, under: l.under, len, tilt: t, stake: [sx, s.top + T.stake, sz] };
    }
  }
  return null;
}

/**
 * A camp's wall (docs/PHYSICS.md, "Walls"): dry stone across its trebuchet's line where the stone comes down, its near
 * face where the stone, coming down, is `strike` m over the land (`shot`: the stone as every trebuchet lets it go,
 * measured from the engine: how far along the line from the foot, how high over the land there, its speed along and
 * up; stepped as the engine steps it, at the game's gravity and the engine's damping `damp`). In place of the tower
 * at every other camp where both could stand, and wherever a tower cannot. In `courses` courses of blocks `block` m (along the wall, up, through it),
 * `gap` m apart: `long` blocks in the bottom course and every other one, and between them `long` − 1 and a half block
 * at each end (a running bond: no joint over a joint). The bottom course stands on the land, each of its blocks on the
 * highest land under it and as tall as brings its top to the bed's (`block[1]` over the highest land under the wall);
 * each course lies on the one under it, held by nothing but its weight (dry stone). Named (from + CELL0 + the camp's cell x, its
 * cell z · 128, + 64 for the spawn camp's, + its block: course by course from the bottom, along the wall), up to `to`.
 * None where a block's footprint is wet or within `fire` m of the fire, its bed is over `uneven` m above its lowest
 * land, or the wall comes within `clear` m of a trunk, a boulder or a ruin's stone, `crate` m of a ring object or
 * `wagon` m of the wagon's middle. Its blocks are dressed stone ('ashlar'), size 0.9: too big to break or take. A block
 * stands with the rest while it lies within `laid` m of where it was laid: in the window together (`reach` m along the
 * wall and `block[2]` / 2 through it of its middle), and a wall to whoever walks into it.
 */
export const WALL = {
  from: TRAP.to, to: TRAP.to + 2 * CELL0, shot: [-2.915, 6.226, 16.289, 14.721], damp: 0.05, strike: 1.0, block: [0.6, 0.3, 0.4], long: 8, courses: 5, blocks: 42, gap: 0.005,
  uneven: 0.3, fire: 2.5, clear: 1, crate: 1.5, wagon: 3, size: 0.9, laid: 0.1, reach: 2.6,
} as const;
/** A wall's place: its middle (x, z), the way it runs (ux, uz: square across its trebuchet's line), the land under each bottom block (its highest) and the bed's height. */
export type WallSite = { x: number; z: number; ux: number; uz: number; feet: number[]; bed: number };
const ASHLAR = ROCK_KINDS.indexOf('ashlar');
/** A footprint's middle and corners, in half-lengths along and through. */
const FOOT = [[0, 0], [-1, -1], [1, -1], [-1, 1], [1, 1]] as const;
/** Each block of a wall, by its number: its course, where its middle is along the wall, its length. */
const LAYOUT: Array<[number, number, number]> = [];
/** Course c's blocks: where each one's middle is along the wall, and its length. */
function courseOf(c: number): Array<[number, number]> {
  const W = WALL, L = W.block[0], step = L + W.gap, out: Array<[number, number]> = [];
  if (c % 2 === 0) { for (let j = 0; j < W.long; j++) out.push([(j - (W.long - 1) / 2) * step, L]); return out; }
  const half = (W.long * L + (W.long - 1) * W.gap) / 2, hl = (L - W.gap) / 2;
  out.push([-(half - hl / 2), hl]);
  for (let j = 1; j < W.long; j++) out.push([(j - W.long / 2) * step, L]);
  out.push([half - hl / 2, hl]);
  return out;
}

/**
 * Whether camp c's trebuchet's mark is its wall, where its tower could stand too: every other camp cell (a hash of the
 * cell picked 8 of 50, following the trebuchet's own).
 */
const wallFirst = (c: Camp): boolean => ((Math.floor(c.x / FOE.campCell) + Math.floor(c.z / FOE.campCell)) & 1) === 1;

/** Camp c's wall, or null (none where its tower stands: towerOf). */
export function wallOf(c: Camp, seed: number): WallSite | null {
  const s = wallSite(c, seed);
  return s && (wallFirst(c) || !towerSite(c, seed)) ? s : null;
}

/** How far along trebuchet t's line (m from its foot) its stone, coming down, is WALL.strike m over the land; null if never. */
function strikeAt(t: { x: number; z: number; land: number; fx: number; fz: number }, seed: number): number | null {
  const W = WALL, dt = PHYS.dt, k = 1 - W.damp * dt;
  let [s, y, vs, vy] = W.shot;
  for (let i = 0; i < 300; i++) {
    vy -= PLAYER.gravity * dt; vs *= k; vy *= k; s += vs * dt; y += vy * dt;
    if (vy < 0 && y - (elevation(t.x + t.fx * s, t.z + t.fz * s, seed, 0) - t.land) < W.strike) return s;
  }
  return null;
}

/** Where camp c's wall would stand, or null. */
function wallSite(c: Camp, seed: number): WallSite | null {
  const W = WALL, t = trebuchetOf(c, seed), at = t && strikeAt(t, seed);
  if (!t || at === null) return null;
  const d = at + W.block[2] / 2, x = t.x + t.fx * d, z = t.z + t.fz * d, ux = -t.fz, uz = t.fx, D = W.block[2];
  const half = (W.long * W.block[0] + (W.long - 1) * W.gap) / 2;
  /** How far (x', z') is from the wall's footprint. */
  const off = (px: number, pz: number) => Math.hypot(Math.max(0, Math.abs((px - x) * ux + (pz - z) * uz) - half), Math.max(0, Math.abs((px - x) * t.fx + (pz - z) * t.fz) - D / 2));
  const feet: number[] = [];
  for (let k = 0; k < W.courses; k++) for (const [u, l] of courseOf(k)) {
    let high = -Infinity;
    for (const [a, b] of FOOT) {
      const px = x + ux * (u + a * l / 2) + t.fx * b * D / 2, pz = z + uz * (u + a * l / 2) + t.fz * b * D / 2, land = elevation(px, pz, seed, 0);
      if (land < waterLevel(px, pz, seed) + 0.3 || Math.hypot(px - c.x, pz - c.z) < W.fire) return null;
      high = Math.max(high, land);
    }
    if (k === 0) feet.push(high);
  }
  const top = Math.max(...feet);
  if (top - Math.min(...feet) > W.uneven) return null;
  for (let m = 0; m < 4; m++) { const [rx, rz] = ringAt(c, m, seed); if (off(rx, rz) < W.crate) return null; }
  const w = wagonOf(c, seed);
  if (w && off(w.x, w.z) < W.wagon) return null;
  // (the seed's boulders as laid, as a tower's)
  const blocks = (r: { x: number; z: number; r: number }) => off(r.x, r.z) < r.r + W.clear;
  if (trunksNear(x, z, seed, TRUNKS, false).some(blocks) || laidRocksNear(x, z, seed, LAID).some(blocks)) return null;
  const boxes = ruinSiteAt(x, z, seed)?.boxes ?? [];
  for (let u = -half; u <= half; u += D) {
    const px = x + ux * u, pz = z + uz * u;
    if (boxes.some((r) => { const [bu, bv] = toBoxLocal(r, px, pz); return Math.abs(bu) < r.hx + W.clear + D / 2 && Math.abs(bv) < r.hz + W.clear + D / 2; })) return null;
  }
  return { x, z, ux, uz, feet, bed: top + W.block[1] };
}

for (let c = 0; c < WALL.courses; c++) for (const [u, l] of courseOf(c)) LAYOUT.push([c, u, l]);

/**
 * A raft (docs/PHYSICS.md, "Rafts"): a 256 m cell a river runs through (`flow` m/s, `deep` m deep where it is looked
 * for: the first place of a `grid` × `grid` look) has one moored at the nearer
 * bank within `shore` m across the flow: `logs` logs (`log`: length, thickness; `gap` apart) side by side along the
 * flow, `off` m out from the shore where the water is `under` m deep under all of it and `clear` m from the cell's
 * water wheel and rope bridge (it swings on its rope about that far), lashed log to log (a fixed
 * joint, giving past `lash` N), and tied by a rope (`slack` m slack) from its bank log's upstream end to a stake
 * (`stake`, `sunk` m in the land) `up` m up the bank, on land `bank` m over the water and no steeper than `steep`.
 * Aboard, the action key casts it off (pushed `push` m/s off the bank), then poles it `push` m/s the way the hero faces
 * (up to `top` m/s through the water) where the bed is within `pole` m. Named (from + CELL0 + its cell x, its cell
 * z × 8 + k): logs 0 to 4 from the river's side to the bank's, 5 its stake. Size 0.9. Its logs are in play together
 * while lashed, within `reach` m of the middle log.
 */
export const RAFT = {
  from: WALL.to, to: WALL.to + 2 * CELL0, cell: 256, grid: 8, deep: 0.8, flow: [0.1, 2.5], clear: 12, shore: 40, off: [1.2, 6], under: 0.6,
  bank: 0.3, steep: 0.5, up: 1, logs: 5, log: [3, 0.3], gap: 0.01, stake: [0.15, 0.9, 0.15], sunk: 0.3, moor: 8, slack: 0.3, lash: 20000,
  pole: 3, push: 1.2, top: 2.5, reach: 2, size: 0.9,
} as const;
/** Where a raft lies: its middle on the water (`water` high), the flow's way (fx, fz), toward its bank (sx, sz), its stake's middle. */
export type RaftSite = { x: number; z: number; water: number; fx: number; fz: number; sx: number; sz: number; stake: readonly [number, number, number] };
/** A raft in a game: its logs (log 2 the middle), and its rope to the stake while moored; (sx, sz) toward its bank; a sail raft's mast and sail. */
export type Raft = { logs: RockBody[]; mooring: Rope | null; sx: number; sz: number; mast: RockBody | null; sail: RockBody | null };
const LOG = ROCK_KINDS.indexOf('log'), CANVAS = ROCK_KINDS.indexOf('sail'), LOGAN_KIND = ROCK_KINDS.indexOf('logan');
const WATERWHEEL = ROCK_KINDS.indexOf('waterwheel'), MILLSTONE = ROCK_KINDS.indexOf('millstone');
/** b lying level along (fx, fz) (a unit way): its own y turned to x, then x to that way; its own −x is up. */
function lying(b: RockBody, fx: number, fz: number): void {
  const yaw = Math.atan2(-fz, fx), ya = Math.sin(yaw / 2), yc = Math.cos(yaw / 2), r = Math.SQRT1_2;
  b.qx = -ya * r; b.qy = ya * r; b.qz = -yc * r; b.qw = yc * r;
}
const RAFT_FOOT = [[0, 0], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const;

/**
 * Rope swings: one a `cell` m cell, from a bough of its first tall tree (`tall` m or more, of `talls` looked at) at the
 * edge of a drop: from `grid`² places in it, those with water or a fall of `fall` m within `near` m (at most `looks` of
 * them), the trees about each. The bough, `thick` m thick, reaches `bough` m (and `past` m on) out of the trunk at
 * `high` (5 m, or 0.7 of the tree's height, a metre under its top), square to the way it swings: over dry ground no
 * steeper than `flat`, the land `out` of the rope's length out that way `drop` m lower (or water), no other trunk
 * within `clear` m of the swing. A rope from the bough's end to a bar (`bar`: m long, thick) hanging `rest` m over the
 * ground (the rope at least `rope` m). Named (SWING.from + CELL0 + cell x, cell z × 2 + k): 0 the bough, 1 the bar.
 * Size 0.9. Hung from the bar the hero is `hang` m under it; it is grabbed within `reach` m (level, then its height
 * over the hero's feet, least and most).
 */
export const SWING = {
  from: RAFT.to, to: RAFT.to + 2 * CELL0, cell: 256, grid: 4, fall: 1.5, near: 6, looks: 6, tall: 8, talls: 12, ways: 7,
  drop: 2, dry: 0.3, flat: 0.5, bough: 2, past: 0.15, thick: 0.2, high: [5, 0.7], island: 2, rope: 3, rest: 2.3, out: 0.8,
  clear: 1.2, bar: [0.6, 0.1], size: 0.9, hang: ZIP.hang, reach: [1.2, 1.2, 2.8],
} as const;
/** Where a rope swing hangs: its bar's rest over (x, z) on land `land` high, under the bough's end `py` high, swinging out (dx, dz); its rope `len` m; the bough from (bx, bz) in its tree's trunk (the tree's (tx, tz)). */
export type SwingSite = { x: number; z: number; land: number; py: number; dx: number; dz: number; len: number; bx: number; bz: number; tx: number; tz: number };
/**
 * Sail rafts: a raft (see RAFT) on still water (under its `flow`[0] m/s: a lake) moored at a shore as a river's is (the
 * first fit of its 8 × 8 look, of the first `looks` places on still water, its logs along x or z), where the water is open (`under` deep) `room` m downwind of it
 * and 45° either side. On its middle log a mast (`mast`: m thick, tall), its foot `gap` m over the log, lashed as the
 * logs are; before the mast (`gap` m off it) a square sail (`cloth`: m wide, high, thick), its foot `foot` m over the
 * deck, lashed to the mast, square to the wind and furled while moored. Named (SAIL.from + CELL0 + cell x, cell z × 8
 * + k): logs 0 to 4, 5 the stake, 6 the mast, 7 the sail. Cast off, the wind (`wind` m/s at its strongest, `calm` of
 * that at its weakest, as the grass's gusts go) drives it by its sail: `pull` N for each (m/s)² of the wind across it.
 */
export const SAIL = { from: SWING.to, to: SWING.to + 2 * CELL0, looks: 4, room: 30, mast: [0.12, 3.6], cloth: [1.6, 1.4, 0.02], foot: 1.9, gap: 0.03, wind: 6, calm: 0.3, pull: 265 } as const;
const SAIL_SPREAD = [-Math.PI / 4, 0, Math.PI / 4] as const;
/**
 * Rocking stones: a 256 m cell's highest point of a `grid` × `grid` look, climbed (at most `climb` steps, 4 m long, then
 * 1 m, then 0.5 m) to its summit on the land's 0.5 m lattice (the height field's points, so the stone stands upright on one), has a logan stone where
 * the summit stands `rise` m over the land `ring` m about it, the land 2 m about it within `top` m of it (no needle),
 * dry (`dry` m over any water), clear by `clear` m of trees, the seed's boulders and ruins, and 40 m of a camp. Its size
 * (the unit mesh's scale) in `size`, too big to roll (combat/stones.ts). Named (LOGAN.from + CELL0 + cell x, cell z).
 * Its foot hangs `lift` m over the summit, held by its pin (RockBodies), clear of the height field's point there.
 */
export const LOGAN = { from: SAIL.to, to: SAIL.to + 2 * CELL0, cell: 256, grid: 4, climb: 120, ring: 15, rise: 1.5, top: 0.3, dry: 0.3, clear: 3, camp: 40, size: [1.5, 1.8], lift: 0.02 } as const;
/**
 * A camp's tent (docs/PHYSICS.md, "Tents"): an A-frame `ridge` m long over ground `wide` m across, its cloth `nx`
 * points along the ridge by `ny` across it, `side` rows `s` m apart down each slope (so `high` m tall), its ridge a
 * hashed way, its middle `far` m from the fire: the first of `tries` ways round (from a hashed one)
 * where its four corners are dry and within `uneven` m of each other in height, and its middle is clear by `clear` m
 * (past its corners) of trees, the seed's boulders and ruins, `crate` m of its ring objects, `wagon` m of its wagon,
 * `standard` m of its standard's pole and `tower` m of its watchtower or wall. A pole `pole` m thick at each end and a
 * ridge pole across their tops, each pinned where it stands; its cloth (Banners) laid over the ridge pole and pegged
 * along its two bottom edges. Named (cellName(TENT, the camp's cell x), its cell z · 8, + 4 for the spawn camp's, + 0
 * and 1 its poles, 2 its ridge pole). Size 0.9: too big to break or take.
 */
export const TENT = {
  from: LOGAN.to, to: LOGAN.to + 2 * CELL0, far: 5.5, tries: 8, nx: 9, ny: 15, side: 7, s: 0.3, ridge: 2.4, wide: 2.4, high: Math.sqrt(2.1 ** 2 - 1.2 ** 2),
  pole: 0.08, uneven: 0.3, clear: 1, crate: 3, wagon: 4.5, standard: 2.5, tower: 5, size: 0.9,
} as const;
/** Where a tent stands: its middle (x, z) on the land, its highest corner's land, the way its ridge runs (ux, uz, a unit vector). */
export type TentSite = { x: number; z: number; land: number; ux: number; uz: number };
const TENTS_SEEN = new Map<string, TentSite | null>(), QUINTAINS_SEEN = new Map<string, TentSite | null>();
/** Where each camp's standard, wagon, watchtower and wall stand, and which `SpotNeeds` distance keeps clear of each. */
const HELD_SEEN = new Map<string, Array<[number, number, 'standard' | 'wagon' | 'tower']>>();

/** What camp c is known by in the maps above. */
const campKey = (c: Camp, seed: number) => `${seed},${Math.floor(c.x / FOE.campCell)},${Math.floor(c.z / FOE.campCell)},${c.key === -1}`;

/** Camp c's in `seen` (made by `make` once a camp). */
function once<T>(seen: Map<string, T>, c: Camp, seed: number, make: () => T): T {
  const key = campKey(c, seed);
  let t = seen.get(key);
  if (t === undefined) seen.set(key, t = make());
  return t;
}

/** Camp c's standard, wagon, watchtower and wall, worked out once a camp for every feature's spot: its tower and wall take milliseconds. */
const campHeld = (c: Camp, seed: number) => once(HELD_SEEN, c, seed, () => {
  const st = standardOf(c, seed), wg = wagonOf(c, seed), tw = towerOf(c, seed), wa = wallOf(c, seed), h: Array<[number, number, 'standard' | 'wagon' | 'tower']> = [];
  if (st) h.push([st.px, st.pz, 'standard']);
  if (wg) h.push([wg.x, wg.z, 'wagon']);
  if (tw) h.push([tw.x, tw.z, 'tower']);
  if (wa) h.push([wa.x, wa.z, 'tower']);
  return h;
});

/** Camp c's tent (see TENT), or null; worked out once a camp. */
export const tentOf = (c: Camp, seed: number): TentSite | null => once(TENTS_SEEN, c, seed, () => campSpot(c, seed, TENT, [TENT.ridge / 2, TENT.wide / 2], 23110));
/** Camp c's quintain (see QUINTAIN): where its post stands, the way its arm lies at rest; or null. Worked out once a camp. */
export const quintainOf = (c: Camp, seed: number): TentSite | null => once(QUINTAINS_SEEN, c, seed, () => campSpot(c, seed, QUINTAIN, [QUINTAIN.reach, QUINTAIN.reach], 23120));

/** What a feature by a camp's fire needs of its spot (see campSpot). */
type SpotNeeds = { far: number; tries: number; uneven: number; clear: number; crate: number; wagon: number; standard: number; tower: number; tent?: number; quintain?: number };

/**
 * A spot `far` m from camp c's fire for a feature ±half[0] along its long way and ±half[1] across it: the first of
 * `tries` ways round the fire from a hashed start (salt) where its four corners are dry and within `uneven` m of each
 * other, and it is clear by `clear` m (past its corners) of trees, the seed's boulders and ruins, by `crate` m of the
 * camp's ring objects and by `standard`, `wagon`, `tower` (and `tent`, `quintain`) m of those. Its long way is hashed (salt + 1);
 * its land is its highest corner's.
 */
function campSpot(c: Camp, seed: number, T: SpotNeeds, half: readonly [number, number], salt: number): TentSite | null {
  const cx = Math.floor(c.x / FOE.campCell), cz = Math.floor(c.z / FOE.campCell) * 2 + (c.key === -1 ? 1 : 0), reach = Math.hypot(half[0], half[1]);
  const a0 = 2 * Math.PI * hash01(cx, cz, seed + salt), yaw = 2 * Math.PI * hash01(cx, cz, seed + salt + 1), ux = Math.cos(yaw), uz = Math.sin(yaw);
  ways: for (let k = 0; k < T.tries; k++) {
    const a = a0 + (k * 2 * Math.PI) / T.tries, x = c.x + Math.cos(a) * T.far, z = c.z + Math.sin(a) * T.far;
    let land = -Infinity, low = Infinity;
    for (const [p, q] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const px = x + ux * p * half[0] - uz * q * half[1], pz = z + uz * p * half[0] + ux * q * half[1], e = elevation(px, pz, seed, 0);
      if (e < waterLevel(px, pz, seed) + 0.3) continue ways;
      land = Math.max(land, e); low = Math.min(low, e);
    }
    if (land - low > T.uneven) continue;
    const off = (px: number, pz: number) => Math.hypot(px - x, pz - z);
    for (let m = 0; m < 4; m++) { const [rx, rz] = ringAt(c, m, seed); if (off(rx, rz) < T.crate) continue ways; }
    const blocks = (r: { x: number; z: number; r: number }) => off(r.x, r.z) < r.r + reach + T.clear;
    if (trunksNear(x, z, seed, TRUNKS, false).some(blocks) || laidRocksNear(x, z, seed, LAID).some(blocks)) continue;
    if ((ruinSiteAt(x, z, seed)?.boxes ?? []).some((r) => { const [u, v] = toBoxLocal(r, x, z); return Math.abs(u) < r.hx + reach + T.clear && Math.abs(v) < r.hz + reach + T.clear; })) continue;
    // (what else the camp holds last: only for a way clear of the rest)
    if (campHeld(c, seed).some(([hx, hz, k]) => off(hx, hz) < T[k])) continue;
    const t = T.tent !== undefined ? tentOf(c, seed) : null;
    if (t && off(t.x, t.z) < T.tent!) continue;
    const q = T.quintain !== undefined ? quintainOf(c, seed) : null;
    if (q && off(q.x, q.z) < T.quintain!) continue;
    return { x, z, land, ux, uz };
  }
  return null;
}

/**
 * A camp's quintain (docs/PHYSICS.md, "Quintains"): a post `post` m square and `tall` m tall, `far` m from the fire
 * (campSpot: ±`reach` m about it dry and within `uneven` m of level, clear of trees, boulders and ruins by `clear` m, of
 * the camp's ring objects by `crate` m, its wagon by `wagon`, standard by `standard`, watchtower or wall by `tower`
 * and tent by `tent`); on its top, `gap` m over it, an arm (`arm`: long, high, thick) free to turn about it; under the
 * arm's one end a shield (`shield`: along the arm, high, thick; stuck to the arm), from its other end, `inset` m in, a
 * sack (`sack`, kind sack) hung by a rope `rope` m long. A stroke through the shield's middle line within `hit` m (a
 * level one, a blade's, taken `up` m over where it runs) turns the arm `kick` rad/s more (an arrow's step: `arrow`),
 * as square as it is to the arm, at most once in `again` s and to at most `spin` rad/s. Named (cellName(QUINTAIN, the
 * camp's cell x), its cell z · 8, + 4 for the spawn camp's, + 0 its post, 1 its arm, 2 its shield, 3 its sack). Size
 * 0.9: too big to break or take.
 */
export const QUINTAIN = {
  from: TENT.to, to: TENT.to + 2 * CELL0, far: 8, tries: 8, reach: 1.6, uneven: 0.3, clear: 1, crate: 3, wagon: 5, standard: 3, tower: 5.5, tent: 4.5,
  post: 0.14, tall: 1.75, gap: 0.01, arm: [2.2, 0.08, 0.08], shield: [0.5, 0.6, 0.04], sack: [0.26, 0.4, 0.26], inset: 0.05, rope: 0.5,
  hit: 0.4, up: 0.9, kick: 3, arrow: 1, again: 0.4, spin: 8, rub: 2, size: 0.9,
} as const;
const SACK_KIND = ROCK_KINDS.indexOf('sack');

/**
 * A ruin's hanging cage (docs/PHYSICS.md, "Hanging cages"): iron bars round a box `size` m (cage, a rock kind), its
 * foot `low` m over the platform, hung on a chain (a rope marked chain) from the middle of a lintel's underside that
 * is neither the gate's nor the log trap's, the back row's nearest the middle first; there only where the chain is
 * `chain` m or more and the cage, swung `swing` rad along the lintel and across it (the way through its gap), keeps
 * `clear` m off the ruin's other stones. A stroke within `hit` m of its upright middle line (a level one, a blade's, taken `up` m over where it runs)
 * pushes it `push` m/s along the stroke (an arrow's step `arrow`), each cage once in `again` s. Named
 * (cellName(CAGE, the ruin's cell x), its cell z). Size 0.9. Its lantern's light is `light` strong (gpu/lanterns.ts:
 * as a hanging lantern of the Eyries, reaching 7 × √light m).
 */
export const CAGE = { from: QUINTAIN.to, to: QUINTAIN.to + 2 * CELL0, size: [0.6, 1, 0.6], low: 1, chain: 0.5, swing: [0.15, 0.5], clear: 0.2, hit: 0.4, up: 0.9, push: 2, arrow: 1, again: 0.4, prop: 0.9, light: 0.8 } as const;
const CAGE_KIND = ROCK_KINDS.indexOf('cage');
/** Where a cage hangs: under (x, z), from the lintel's underside `under` high, on a chain `len` m long; the platform's top; the ruin's yaw. */
export type CageSite = { x: number; z: number; top: number; under: number; len: number; yaw: number };

/** Ruin s's hanging cage (see CAGE), or null. */
export function cageOf(s: RuinSite): CageSite | null {
  const C = CAGE, yaw = s.boxes[0].yaw, cs = Math.cos(yaw), sn = Math.sin(yaw), g = gateGap(s), t = trapOf(s), hx = C.size[0] / 2, hy = C.size[1] / 2, hz = C.size[2] / 2;
  const at = (u: number, v: number): [number, number] => [s.x + cs * u + sn * v, s.z - sn * u + cs * v];
  // (its lintels are its only boxes 0.45 m high and 0.7 m deep)
  const lintels = s.boxes.filter((b) => b.hy === 0.45 && b.hz === 0.7).map((b) => {
    const dx = b.x - s.x, dz = b.z - s.z;
    return { b, u: cs * dx - sn * dz, v: sn * dx + cs * dz, under: b.y - b.hy };
  }).filter((l) => (!g || Math.abs(l.v - g.v) > 0.01 || Math.abs(l.u - (g.ua + g.ub) / 2) > 0.01) && (!t || Math.hypot(at(l.u, l.v)[0] - t.x, at(l.u, l.v)[1] - t.z) > 0.01));
  lintels.sort((a, b) => (a.v > 0 ? 0 : 1) - (b.v > 0 ? 0 : 1) || Math.abs(a.u) - Math.abs(b.u));
  const clear = (x: number, y: number, z: number, not: RuinSite['boxes'][number]) => !s.boxes.some((b) => {
    if (b === not) return false;
    const [bu, bv] = toBoxLocal(b, x, z);
    return Math.abs(bu) < b.hx + hx + C.clear && Math.abs(bv) < b.hz + hz + C.clear && Math.abs(y - b.y) < b.hy + hy + C.clear;
  });
  for (const l of lintels) {
    const len = l.under - s.top - C.low - C.size[1], r = len + hy;
    if (len < C.chain) continue;
    let ok = true;
    for (let i = 0; i <= 8 && ok; i++) {
      const f = i / 4 - 1, a = C.swing[0] * f, b = C.swing[1] * f;
      ok = clear(...withY(at(l.u + r * Math.sin(a), l.v), l.under - r * Math.cos(a)), l.b) && clear(...withY(at(l.u, l.v + r * Math.sin(b)), l.under - r * Math.cos(b)), l.b);
    }
    if (!ok) continue;
    const [x, z] = at(l.u, l.v);
    return { x, z, top: s.top, under: l.under, len, yaw };
  }
  return null;
}
/** (x, z) and y as (x, y, z). */
const withY = ([x, z]: [number, number], y: number): [number, number, number] => [x, y, z];

/**
 * A camp's rockslide (docs/PHYSICS.md, "Rockslides"): on a slope over the camp, a wedge log (`log`: long, thick; kind
 * log) pinned across the fall line, and `stones` stones (kind `rock`, size `stone`, scaled `shape` into a round
 * stone) resting on the slope above it, `apart` m apart along it, `gap` m off it. Looked for on `rings` rings from
 * `near[0]` to `near[1]` m from the fire, `ways` ways round each from a hashed start: where the land falls toward the
 * fire (its way down within acos(`aim`) of the way to the fire), as steep as `slope`, `rise` m or more over the fire's
 * land, `dry` m over any water, clear by `clear` m of trees, the seed's boulders and ruins and by `held` m of the camp's
 * standard, wagon, watchtower, wall and trebuchet. A stroke within `hit` m of the log's line, or a body striking it at
 * `knock` m/s or more, lets it go. Its stones' bodies are balls (RockBodies.ball). Named (cellName(SLIDE, the camp's cell x), its cell z · 8, + 4 for the spawn camp's,
 * + 0 the log, 1… its stones). The log size `prop` (too big to take).
 */
export const SLIDE = {
  from: CAGE.to, to: CAGE.to + 2 * CELL0, near: [20, 60], rings: 5, ways: 16, aim: Math.cos((35 * Math.PI) / 180), slope: [0.3, 0.8], rise: 3, dry: 0.3, clear: 1, held: 8,
  log: [4, 0.25], stones: 3, rock: 'boulder', stone: 1.1, shape: [0.5, 0.8, 0.5], apart: 1.3, gap: 0.02, cross: 0.05, roll: 0.15, hit: 0.4, knock: 4, prop: 0.9,
} as const;
/** Where a rockslide is: its log's middle (x, z) on the land `land` high there, the land's way down (dx, dz, a unit vector) and its slope. */
export type SlideSite = { x: number; z: number; land: number; dx: number; dz: number; slope: number };
const SLIDES_SEEN = new Map<string, SlideSite | null>();
/** A rockslide stone's body (RockBodies.ball): a ball of radius r, its mesh's half width and half height averaged, its middle `at` over its origin (its mesh's middle). */
export const SLIDE_BALL = (() => {
  const X = ROCK_EXTENT[ROCK_KINDS.indexOf(SLIDE.rock)], [sx, sy] = SLIDE.shape, s = SLIDE.stone;
  return { r: ((X.rxz * sx + ((X.top - X.bottom) / 2) * sy) / 2) * s, at: ((X.top + X.bottom) / 2) * sy * s, roll: SLIDE.roll };
})();

/**
 * A cable ferry (docs/PHYSICS.md, "Cable ferries"): a 256 m cell a river runs through (`flow` m/s) has one where the
 * river is too deep to pole a raft across (RAFT.pole) and `wide` m from bank to bank across its flow, at the first
 * place of a `grid` × `grid` look, `clear` m from the cell's raft, water wheel and rope bridge: a cable across the flow
 * from shore to shore (each shore found in `stride` m strides, then to 0.5 m), `high` m over the water at its ends and sagging `sag` of its length, on two posts (`post`: wide,
 * at most tall; `sunk` m in the land) `up` m up each bank on land `bank` m over the water and no steeper than `steep`,
 * clear by `trees` m of trees, the seed's boulders and ruins. A raft (RAFT's five logs, lashed) is tied by a rope
 * (`tie` m long) from its middle log's upstream end to a ring (`ring` m a side) running on the cable (rubbing at `rub` N), the raft
 * downstream of it by its first bank (the first place `berth` m or more out where the water is RAFT.under deep under
 * all of it). Aboard, the action key pulls it hand over hand `push` m/s along the cable the way the hero faces, up to
 * `top` m/s, but not within `end` m of the cable's end, nor where the water just ahead is shallower than a log is thick. Named (cellName(FERRY, cell x), cell z × 8 + k): logs 0 to 4, 5 the post at the cable's first end, 6 at
 * its second, 7 the ring. Size 0.9.
 */
export const FERRY = {
  from: SLIDE.to, to: SLIDE.to + 2 * CELL0, cell: 256, grid: 8, flow: RAFT.flow, wide: [20, 80], clear: 15, high: 2.2, sag: 0.005,
  post: [0.25, 4], sunk: 0.3, up: 1.5, bank: 0.3, steep: 0.6, trees: 1, stride: 4, tie: 3, slack: 0.1, ring: 0.2, rub: 300, berth: 1, push: 2.5, top: 3, end: 0.5, size: 0.9,
} as const;
/** Where a ferry is: its look's place on the water (`water` high), the flow's way (fx, fz), its cable (from its first end to its second along (ux, uz), level) and posts (x, y middle, z, height), and its raft's middle to begin with, its ring `at` m along the cable. */
export type FerrySite = { x: number; z: number; water: number; fx: number; fz: number; ux: number; uz: number; c: Cable; posts: readonly (readonly [number, number, number, number])[]; raft: readonly [number, number]; at: number };
/** A ferry in a game: its logs (log 2 the middle), its ring and cable, the cable's way. */
export type Ferry = { logs: RockBody[]; ring: RockBody | null; c: Cable; ux: number; uz: number };

/** The ferry of cell (cx, cz) (see FERRY), or null (`span`, `raft`: the cell's rope bridge and raft, if already found). */
// shortcut: worked out once a cell, when first met (7.8 ms at worst of the 625 cells about the spawn); look from fewer places if it hitches
export function ferryAt(cx: number, cz: number, seed: number, span: Span | null = spanAt(cx, cz, seed), raft: RaftSite | null = raftAt(cx, cz, seed, span)): FerrySite | null {
  const F = FERRY, R = RAFT, [L, D] = R.log, w = R.logs * (D + R.gap) / 2, wheel = wheelAt(cx, cz, seed);
  for (let i = 0; i < F.grid * F.grid; i++) {
    const x = (cx + ((i % F.grid) + 0.5) / F.grid) * F.cell, z = (cz + (Math.floor(i / F.grid) + 0.5) / F.grid) * F.cell;
    if (!deepAt(x, z, R.pole, seed)) continue;
    const water = SURF[1], [fx, fz, speed] = lastFlow();
    if (speed < F.flow[0] || speed > F.flow[1]) continue;
    if ((wheel && Math.hypot(x - wheel.x, z - wheel.z) < F.clear) || (span && segDist(x, z, span.ax, span.az, span.bx, span.bz) < F.clear) || (raft && Math.hypot(x - raft.x, z - raft.z) < F.clear)) continue;
    // (the shore each way across the flow, to 0.5 m, no farther than `far`: the cable's ends; its first end the −(ux, uz) one. Walked in
    // `stride` m strides, then back over the last in 0.5 m steps: a river too wide is given up on in 20 looks, not 160; a bar narrower than a stride is passed over)
    const ux = -fz, uz = fx, dry = (side: number, k: number) => { const [l, t] = surfaceAt(x + ux * side * k, z + uz * side * k, seed, SURF); return l >= t; };
    const shore = (side: number, far: number) => {
      for (let k0 = 0; k0 < far; k0 += F.stride) {
        const k1 = Math.min(k0 + F.stride, far);
        if (!dry(side, k1)) continue;
        for (let k = k0 + 0.5; k < k1; k += 0.5) if (dry(side, k)) return k;
        return k1;
      }
      return -1;
    };
    const a = shore(-1, F.wide[1] - 0.5), b = a < 0 ? -1 : shore(1, F.wide[1] - a);
    if (b < 0 || a + b < F.wide[0] || a + b > F.wide[1]) continue;
    const posts: [number, number, number, number][] = [], y = water + F.high;
    for (const k of [-(a + F.up), b + F.up]) {
      const px = x + ux * k, pz = z + uz * k, [pl, pw] = surfaceAt(px, pz, seed, SURF), top = y + F.post[0], h = top - (pl - F.sunk);
      if (pl < pw + F.bank || slope(px, pz, seed) > F.steep || h > F.post[1]) break;
      const blocks = (q: { x: number; z: number; r: number }) => Math.hypot(q.x - px, q.z - pz) < q.r + F.post[0] / 2 + F.trees;
      if (trunksNear(px, pz, seed, TRUNKS, false).some(blocks) || laidRocksNear(px, pz, seed, LAID).some(blocks)) break;
      if ((ruinSiteAt(px, pz, seed)?.boxes ?? []).some((q) => { const [u, v] = toBoxLocal(q, px, pz); return Math.abs(u) < q.hx + F.trees && Math.abs(v) < q.hz + F.trees; })) break;
      posts.push([px, top - h / 2, pz, h]);
    }
    if (posts.length < 2) continue;
    const c: Cable = { x1: x - ux * a, y1: y, z1: z - uz * a, x2: x + ux * b, y2: y, z2: z + uz * b, sag: F.sag * (a + b), friction: F.rub };
    // (the raft by the first bank, downstream of the ring by its rope drawn taut from the ring to its upstream end)
    for (let k = F.berth; k <= (a + b) / 2; k += 0.5) {
      const t = k / (a + b), dy = c.y1 - 4 * c.sag * t * (1 - t) - F.ring / 2 - (water + D / 2), back = Math.sqrt(Math.max(0, F.tie * F.tie - dy * dy)) + (L / 2 - 0.15);
      const mx = c.x1 + ux * k + fx * back, mz = c.z1 + uz * k + fz * back;
      if (!RAFT_FOOT.every(([p, q]) => deepAt(mx + fx * p * L / 2 + ux * q * w, mz + fz * p * L / 2 + uz * q * w, R.under, seed))) continue;
      return { x, z, water, fx, fz, ux, uz, c, posts, raft: [mx, mz], at: k };
    }
  }
  return null;
}

/**
 * A water wheel's mill (docs/PHYSICS.md, "Mills"). Every wheel turns between two timber posts (`pier` m thick) standing
 * in the river either side of it along its axle, `gap` m off its faces, from `sunk` m in the bed to `over` m over its
 * axle. A wheel with a lift (LIFT) also has a millstone (`stone`: radius, thickness), upright, on the bank `away` m from
 * the lift's drum along the flow (downstream, else upstream), on land `dry` m over the water and no steeper than
 * `steep`, clear by `clear` m of trees, the seed's boulders and ruins, its foot `lift` m over the highest land under it;
 * geared to the wheel, turning `ratio` times as fast on its spindle (rubbing at `rub` N·m); and a sluice gate (`gate`: thick along the flow, wide along the
 * axle) across the flow `off` m upstream of the wheel's rim, on a slider straight up: shut, its foot `under` m below the
 * wheel's (or just over the bed) and its top `top` m over the water; raised (open) by its height. The action key within
 * `reach` m of the millstone shuts it or opens it (at `speed` m/s); how far it is open is how far the river turns the
 * wheel. Named (cellName(MILL, the wheel's cell x), its cell z × 4 + k): k 0 the post on the axle's −side, 1 on its
 * +side, 2 the gate, 3 the millstone. Size 0.9.
 */
export const MILL = {
  from: FERRY.to, to: FERRY.to + 2 * CELL0, pier: 0.3, gap: 0.05, sunk: 0.3, over: 0.15,
  stone: [0.6, 0.3], away: 3.5, dry: 0.3, steep: 0.5, clear: 0.5, lift: 0.02, ratio: 3, rub: 2,
  gate: [0.08, 0.7], off: 0.15, under: 0.1, top: 0.3, reach: 1.6, speed: 0.5, size: 0.9,
} as const;
/** Where a wheel's mill is: its millstone's middle (sx, sy, sz), its gate's middle raised (gx, gy, gz), the gate's height (its travel). */
export type MillSite = { sx: number; sy: number; sz: number; gx: number; gy: number; gz: number; h: number };

/**
 * A mine cart's track (docs/PHYSICS.md, "Mine carts"): `share` of the 256 m cells have one where a walk climbs from a
 * place of a `grid` × `grid` look (dry, no steeper than `steep`), the first that goes far enough: `step` m (level) at a
 * time, each step's way within `turn` of the last's (the first: as far off the land's way up as makes it `aim` steep),
 * of five ways (straight on, ±`turn`/2, ±`turn`) the one whose middle rises nearest `aim` whose rails' tops rise within
 * `grade`, on land dry by `dry` m across it (±`gauge`/2 m), rising across it no more than `raise` m over its middle,
 * clear by `clear` m of trees, the seed's boulders and ruins' stones, `inset` m inside its cell; `steps` steps long (the
 * least to the most), rising `rise` m or more, its every point `ruin` m outside a ruin's footprint, `camp` m from a camp's
 * fire and `away` m from the cell's water wheel, rocking stone, rope swing, zipline, counterweight lift, ferry, rope bridge
 * and raft's stake. Its rails' tops `bed` m over the land across it at its highest, `rails` m apart (its cart's wheels'); its cart's middle runs
 * `ride` m over them (its wheels' foot: 0.44 of its size) along the curve through its points (rails.ts: the engine's path
 * joint, rubbing at `rub` N, stopping at its ends); a sleeper every `every` m, drawn within `drawn` m. Named
 * (cellName(RAIL, cell x), cell z): the cart, at its low end. Size `size` (its model 1.1 m long: 1.05 m): under 1, walked
 * into it is pushed, not climbed (hero/locomotion.ts); too big to take (its reach 0.64 m, past STONE.liftMax).
 */
export const RAIL = {
  from: MILL.to, to: MILL.to + 2 * CELL0, cell: 256, share: 0.15, grid: 4, steep: 0.35, step: 2, steps: [12, 20], turn: (10 * Math.PI) / 180, aim: 0.05,
  grade: [0.03, 0.08], dry: 0.3, gauge: 1.2, raise: 0.15, clear: 1, inset: 8, rise: 1, ruin: 6, camp: 25, away: 15,
  bed: 0.15, rails: 2 * 0.29 * 1.1 * 0.95, ride: 0.4 * 1.1 * 0.95, rub: 20, every: 1.2, drawn: 80, size: 0.95,
} as const;
const MINECART = ROCK_KINDS.indexOf('minecart'), TURNS = [0, -0.5, 0.5, -1, 1] as const, RA = new Float64Array(6);

/**
 * A camp's trampoline (docs/PHYSICS.md, "Springy things"): a hide (`bed`: m along, thick, across; canvas, as a sail's
 * cloth: 4.8 kg), its top `high` m over the land at its highest corner, on the engine's slider straight up, pushed back to
 * where it was put by a spring (`spring` N/m, `damp` N·s/m: Pin.sprung), `stops` m its end stops; four posts (`post` m square) at its corners, `gap`
 * m off its edges, from the land to `over` m over its top. Its spot as a tent's (campSpot), `far` m from the fire, clear
 * of the tent by `tent` m and of the quintain by `quintain` m besides. Named (cellName(TRAMP, the camp's cell x), its
 * cell z · 16, + 8 for the spawn camp's, + 0 its bed, 1 to 4 its posts). Size 1: walked into, it is climbed onto (the
 * hero's walk climbs props of size 1 or more, a step's height walked up; under 1 they are pushed), and too big to take.
 */
export const TRAMP = {
  from: RAIL.to, to: RAIL.to + 2 * CELL0, far: 11, tries: 8, uneven: 0.2, clear: 1, crate: 3, wagon: 5, standard: 3, tower: 5.5, tent: 5, quintain: 4.5,
  bed: [2, 0.06, 2], high: 0.7, post: 0.12, gap: 0.03, over: 0.15, spring: 25000, damp: 150, stops: [-0.55, 0.3], size: 1,
} as const;
const TRAMPS_SEEN = new Map<string, TentSite | null>();
/** Camp c's trampoline (see TRAMP): its bed's middle, its highest corner's land, the way its sides run; or null. Worked out once a camp. */
export const trampOf = (c: Camp, seed: number): TentSite | null => once(TRAMPS_SEEN, c, seed, () => campSpot(c, seed, TRAMP, [TRAMP.bed[0] / 2 + TRAMP.gap + TRAMP.post, TRAMP.bed[2] / 2 + TRAMP.gap + TRAMP.post], 23130));

/**
 * A springboard (docs/PHYSICS.md, "Springy things"): a split bough (`board`: m long, thick, wide; wood) laid from a bank
 * out over deep water, its root end on the bank `back` m in from the shore, its top there `top` m over the land and
 * `step` m over the land `behind` m behind its root (where the hero climbs onto its block: the walk climbs a prop's
 * face 0.4 m high or more, lower ones are walls, hero/locomotion.ts vaultLedge); hinged
 * across it at that end, pushed back to where it was put by a spring (`spring` N·m/rad, `damp` N·m·s/rad: Pin.sprung; `stops` rad its end stops),
 * its own weight carried there, so it lies level; behind its root end, `gap` m off it, a block (`block` m along it, as
 * wide) from the land up to its top, pinned (a step up onto it: `step` to `vault` m over the land `behind` m behind the root,
 * where the walker stands; the block deep enough that the walk's vault finds its top level 0.35 m in from its face). Where: the first place of a cell's `grid`² look on water `deep` m deep
 * whose shore, along the first of `ways` ways from a hashed start, is within `shore` m, the land at the root `bank` to
 * `cliff` m over the water and no steeper than `steep`, under the board all the way out, the water `deep` m deep under
 * its end and `beyond` m past it, clear by `clear` m of trees, the seed's boulders and ruins' stones, `away` m from the
 * cell's other things. Named (cellName(BOARD, cell x), cell z · 2, + 0 the board, 1 the block). Size 1, as TRAMP's.
 */
export const BOARD = {
  from: TRAMP.to, to: TRAMP.to + 2 * CELL0, cell: 256, grid: 8, ways: 8, deep: 1.5, shore: 32, back: 0.6, top: 0.4, board: [2.8, 0.1, 0.8],
  bank: 0.15, cliff: 4, steep: 0.5, beyond: 1, clear: 1, away: 15, spring: 69000, damp: 640, stops: [-0.5, 0.5], block: 0.6, gap: 0.03, step: 0.5, vault: 0.8, behind: 0.8, size: 1,
} as const;
/** Where a springboard lies: its root's hinge over (x, z) on the bank, its top there `top` high, out along (fx, fz) (a unit way) over water `water` high. */
export type BoardSite = { x: number; z: number; top: number; water: number; fx: number; fz: number };

/** The springboard of cell (cx, cz) (see BOARD), or null; `keep(x, z)`: whether its root may be at (x, z), clear of the cell's other things. */
export function boardAt(cx: number, cz: number, seed: number, keep: (x: number, z: number) => boolean): BoardSite | null {
  const B = BOARD, [L, T] = B.board, a0 = 2 * Math.PI * hash01(cx, cz, seed + 23140);
  const clear = (x: number, z: number) => {
    const off = (r: { x: number; z: number; r: number }) => Math.hypot(r.x - x, r.z - z) >= r.r + B.clear;
    return trunksNear(x, z, seed, TRUNKS, false).every(off) && laidRocksNear(x, z, seed, LAID).every(off)
      && (ruinSiteAt(x, z, seed)?.boxes ?? []).every((r) => { const [u, v] = toBoxLocal(r, x, z); return Math.abs(u) >= r.hx + B.clear || Math.abs(v) >= r.hz + B.clear; });
  };
  const G = B.grid, at = (i: number) => [(cx + ((i % G) + 0.5) / G) * B.cell, (cz + (Math.floor(i / G) + 0.5) / G) * B.cell];
  const deep = Array.from({ length: G * G }, (_, i) => deepAt(at(i)[0], at(i)[1], B.deep, seed));
  // (a place whose 8 neighbours of the look, 32 m off, are deep too is out in the water: no shore near; one at the
  // look's edge is tried. Every deep place tried, a lake's cell took 27 ms)
  const inner = (i: number) => { const u = i % G, v = Math.floor(i / G); for (let du = -1; du <= 1; du++) for (let dv = -1; dv <= 1; dv++) { const a = u + du, b = v + dv; if (a < 0 || b < 0 || a >= G || b >= G || !deep[b * G + a]) return false; } return true; };
  for (let i = 0; i < G * G; i++) {
    const [x, z] = at(i);
    if (!deep[i] || inner(i)) continue;
    const water = surfaceAt(x, z, seed, SURF)[1];
    ways: for (let k = 0; k < B.ways; k++) {
      const a = a0 + (k * 2 * Math.PI) / B.ways, sx = Math.cos(a), sz = Math.sin(a);
      // (4 m strides, then the last stride in 0.5 m steps: in 0.5 m steps a lake's cell took 245 ms, 2 m strides 51)
      let shore = -1;
      for (let d = 4; d <= B.shore && shore < 0; d += 4) { const [l, t] = surfaceAt(x + sx * d, z + sz * d, seed, SURF); if (l >= t) shore = d; }
      if (shore < 0) continue;
      for (let d = shore - 3.5; d < shore; d += 0.5) { const [l, t] = surfaceAt(x + sx * d, z + sz * d, seed, SURF); if (l >= t) { shore = d; break; } }
      const rx = x + sx * (shore + B.back), rz = z + sz * (shore + B.back), land = elevation(rx, rz, seed, 0), fx = -sx, fz = -sz;
      if (land < water + B.bank || land > water + B.cliff || land <= waterLevel(rx, rz, seed) || slope(rx, rz, seed) > B.steep) continue;
      if (!deepAt(rx + fx * L, rz + fz * L, B.deep, seed) || !deepAt(rx + fx * (L + B.beyond), rz + fz * (L + B.beyond), B.deep, seed)) continue;
      const back = elevation(rx - fx * B.behind, rz - fz * B.behind, seed, 0), top = Math.max(land + B.top, back + B.step);
      if (top - back > B.vault || !clear(rx - fx * B.behind, rz - fz * B.behind)) continue;
      for (let d = 0; d <= L; d += 0.5) {
        const px = rx + fx * d, pz = rz + fz * d;
        if (elevation(px, pz, seed, 0) >= top - T || !clear(px, pz)) continue ways;
      }
      if (!keep(rx, rz)) continue;
      return { x: rx, z: rz, top, water, fx, fz };
    }
  }
  return null;
}

/** The track of cell (cx, cz) (see RAIL), or null; `keep(x, z)`: whether a track may pass (x, z), clear of the cell's other things. */
// shortcut: a cell finding none walks every look's way in one frame (20.6 ms worst, its other things found), spread it over frames if a hitch shows
function trackAt(cx: number, cz: number, seed: number, keep: (x: number, z: number) => boolean): Rail | null {
  const R = RAIL, C = R.cell, g = R.gauge / 2, E = (x: number, z: number) => elevation(x, z, seed, 0);
  if (hash01(cx, cz, seed + 23150) >= R.share) return null;
  const blocks = (x: number, z: number) => (q: { x: number; z: number; r: number }) => Math.hypot(q.x - x, q.z - z) < q.r + R.clear;
  // (the rails' top at (x, z), the land `land` there, going (fx, fz): over the land across it at its highest; NaN where a step may not be)
  const topAt = (x: number, z: number, fx: number, fz: number, land: number): number => {
    if (x < cx * C + R.inset || x > (cx + 1) * C - R.inset || z < cz * C + R.inset || z > (cz + 1) * C - R.inset) return NaN;
    const hi = Math.max(land, E(x - fz * g, z + fx * g), E(x + fz * g, z - fx * g));
    return hi - land > R.raise ? NaN : hi + R.bed;
  };
  // (whether (x, z) is `ruin` m outside a ruin's footprint, `camp` m from a camp's fire and `away` m from the cell's other things)
  const away = (x: number, z: number) => keep(x, z) && !campsNear(x, z, R.camp, seed, CAMPS).length && !ruinSitesNear(x, z, 48, seed, 4).some((r) => Math.hypot(r.x - x, r.z - z) < r.radius + R.ruin);
  // (and whether it is dry across it and clear of trees, boulders and ruins' stones: asked only of a step whose grade will
  // do, the dear part: asked of every way first, a cell finding none took up to 235 ms)
  const clearAt = (x: number, z: number, fx: number, fz: number, land: number): boolean => {
    if (Math.min(land, E(x - fz * g, z + fx * g), E(x + fz * g, z - fx * g)) < waterLevel(x, z, seed) + R.dry) return false;
    if (trunksNear(x, z, seed, TRUNKS, false).some(blocks(x, z)) || laidRocksNear(x, z, seed, LAID).some(blocks(x, z))) return false;
    return !(ruinSiteAt(x, z, seed)?.boxes ?? []).some((q) => { const [u, v] = toBoxLocal(q, x, z); return Math.abs(u) < q.hx + R.clear && Math.abs(v) < q.hz + R.clear; });
  };
  for (let i = 0; i < R.grid * R.grid; i++) {
    const x0 = (cx + ((i % R.grid) + 0.5) / R.grid) * C, z0 = (cz + (Math.floor(i / R.grid) + 0.5) / R.grid) * C, l0 = E(x0, z0);
    // (the land's way up over a metre either side; set off as far off it as climbs `aim`, either side, or straight up it)
    const gx = (E(x0 + 1, z0) - E(x0 - 1, z0)) / 2, gz = (E(x0, z0 + 1) - E(x0, z0 - 1)) / 2, sl = Math.hypot(gx, gz);
    if (sl > R.steep || sl < R.grade[0]) continue;
    const off = sl > R.aim ? Math.acos(R.aim / sl) : 0;
    for (const side of off ? [1, -1] : [0]) {
      let hx = Math.cos(side * off) * gx / sl - Math.sin(side * off) * gz / sl, hz = Math.sin(side * off) * gx / sl + Math.cos(side * off) * gz / sl;
      let x = x0, z = z0, y = topAt(x, z, hx, hz, l0);
      if (Number.isNaN(y) || !clearAt(x, z, hx, hz, l0) || !away(x, z)) continue;
      const top = [x, y, z];
      let gone = false;
      for (let k = 0; k < R.steps[1] && !gone; k++) {
        const ways = TURNS.map((t) => {
          const c = Math.cos(t * R.turn), n = Math.sin(t * R.turn), dx = hx * c - hz * n, dz = hx * n + hz * c, nx = x + dx * R.step, nz = z + dz * R.step, l = E(nx, nz);
          return { dx, dz, nx, nz, l, d: Math.abs((l + R.bed - y) / R.step - R.aim) };
        }).sort((a, b) => a.d - b.d);
        let went = false;
        for (const w of ways) {
          const ty = topAt(w.nx, w.nz, w.dx, w.dz, w.l), gr = (ty - y) / R.step;
          if (!(gr >= R.grade[0] && gr <= R.grade[1]) || !clearAt(w.nx, w.nz, w.dx, w.dz, w.l)) continue;
          x = w.nx; z = w.nz; y = ty; hx = w.dx; hz = w.dz; went = true;
          top.push(x, y, z);
          // (a point too near a ruin, a camp or the cell's other things loses the whole walk: given up there, not at its end)
          gone = !away(x, z);
          break;
        }
        if (!went) break;
      }
      const n = top.length / 3;
      if (gone || n < R.steps[0] + 1 || top[3 * n - 2] - top[1] < R.rise) continue;
      return { top, pts: top.map((v, j) => (j % 3 === 1 ? v + R.ride : v)), friction: R.rub };
    }
  }
  return null;
}

/** The mill of the wheel at `w` (see MILL), or null: none where it has no lift, or no dry land beside the lift's drum. */
function millAt(w: { x: number; z: number; water: number; fx: number; fz: number }, seed: number): MillSite | null {
  const M = MILL, lift = liftAt(w, seed);
  if (!lift) return null;
  const [r, t] = M.stone, ax = -w.fz, az = w.fx;
  for (const side of [1, -1]) {
    const sx = lift.dx + w.fx * side * M.away, sz = lift.dz + w.fz * side * M.away;
    let hi = elevation(sx, sz, seed, 0), ok = slope(sx, sz, seed) <= M.steep;
    for (let k = 0; k < 8 && ok; k++) {
      const a = (k / 8) * 2 * Math.PI, x = sx + Math.cos(a) * r, z = sz + Math.sin(a) * r, l = elevation(x, z, seed, 0);
      ok = l >= Math.max(w.water, waterLevel(x, z, seed)) + M.dry;
      hi = Math.max(hi, l);
    }
    if (!ok || hi < Math.max(w.water, waterLevel(sx, sz, seed)) + M.dry) continue;
    const blocks = (q: { x: number; z: number; r: number }) => Math.hypot(q.x - sx, q.z - sz) < q.r + r + M.clear;
    if (trunksNear(sx, sz, seed, TRUNKS, false).some(blocks) || laidRocksNear(sx, sz, seed, LAID).some(blocks)) continue;
    if ((ruinSiteAt(sx, sz, seed)?.boxes ?? []).some((q) => { const [u, v] = toBoxLocal(q, sx, sz); return Math.abs(u) < q.hx + r + M.clear && Math.abs(v) < q.hz + r + M.clear; })) continue;
    // (the gate: upstream of the rim, its foot shut under the wheel's or just over the bed under it)
    const [gt, gw] = M.gate, back = WHEEL.r + M.off + gt / 2, gx = w.x - w.fx * back, gz = w.z - w.fz * back;
    let bed = -Infinity;
    for (const [p, q] of [[1, 1], [1, -1], [-1, 1], [-1, -1], [0, 0]]) bed = Math.max(bed, elevation(gx + w.fx * p * gt / 2 + ax * q * gw / 2, gz + w.fz * p * gt / 2 + az * q * gw / 2, seed, 0));
    const foot = Math.max(w.water - WHEEL.dip - M.under, bed + 0.02), h = w.water + M.top - foot;
    return { sx, sy: hi + M.lift + t / 2, sz, gx, gy: w.water + M.top + h / 2, gz, h };
  }
  return null;
}

/** Camp c's rockslide (see SLIDE), or null; worked out once a camp. */
export const slideOf = (c: Camp, seed: number): SlideSite | null => once(SLIDES_SEEN, c, seed, () => slideSite(c, seed));

function slideSite(c: Camp, seed: number): SlideSite | null {
  const S = SLIDE, cx = Math.floor(c.x / FOE.campCell), cz = Math.floor(c.z / FOE.campCell) * 2 + (c.key === -1 ? 1 : 0), reach = S.log[0] / 2 + 1;
  const a0 = 2 * Math.PI * hash01(cx, cz, seed + 23130), base = elevation(c.x, c.z, seed, 0), E = (x: number, z: number) => elevation(x, z, seed, 0);
  for (let r = 0; r < S.rings; r++) for (let k = 0; k < S.ways; k++) {
    const d = S.near[0] + ((S.near[1] - S.near[0]) * r) / (S.rings - 1), a = a0 + (2 * Math.PI * k) / S.ways;
    const x = c.x + Math.cos(a) * d, z = c.z + Math.sin(a) * d, land = E(x, z);
    if (land - base < S.rise || land < waterLevel(x, z, seed) + S.dry) continue;
    // (the land's way down, over a metre either side)
    const gx = (E(x + 1, z) - E(x - 1, z)) / 2, gz = (E(x, z + 1) - E(x, z - 1)) / 2, slope = Math.hypot(gx, gz);
    if (slope < S.slope[0] || slope > S.slope[1]) continue;
    const dx = -gx / slope, dz = -gz / slope;
    if (((c.x - x) * dx + (c.z - z) * dz) / d < S.aim) continue;
    // (level along the log where its stones lie, over a metre: they would roll along it and off its end)
    const back = S.log[1] + SLIDE_BALL.r;
    if ([-1, 0, 1].some((k) => { const px = x - dz * k * S.apart - dx * back, pz = z + dx * k * S.apart - dz * back; return Math.abs(E(px - dz * 0.5, pz + dx * 0.5) - E(px + dz * 0.5, pz - dx * 0.5)) > S.cross; })) continue;
    const blocks = (q: { x: number; z: number; r: number }) => Math.hypot(q.x - x, q.z - z) < q.r + reach + S.clear;
    if (trunksNear(x, z, seed, TRUNKS, false).some(blocks) || laidRocksNear(x, z, seed, LAID).some(blocks)) continue;
    if ((ruinSiteAt(x, z, seed)?.boxes ?? []).some((b) => { const [u, v] = toBoxLocal(b, x, z); return Math.abs(u) < b.hx + reach + S.clear && Math.abs(v) < b.hz + reach + S.clear; })) continue;
    const tb = trebuchetOf(c, seed);
    if ((tb && Math.hypot(tb.x - x, tb.z - z) < S.held) || campHeld(c, seed).some(([hx, hz]) => Math.hypot(hx - x, hz - z) < S.held)) continue;
    return { x, z, land, dx, dz, slope };
  }
  return null;
}

/** Where a rocking stone stands: on the summit (x, z), the land `land` high there; its size. */
export type LoganSite = { x: number; z: number; land: number; size: number };
const ROUND8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const, CAMPS: Camp[] = [];

/** The rocking stone of cell (cx, cz) (see LOGAN), or null. */
export function loganAt(cx: number, cz: number, seed: number): LoganSite | null {
  const L = LOGAN, C = L.cell;
  let x = 0, z = 0, h = -Infinity;
  for (let i = 0; i < L.grid * L.grid; i++) {
    const px = (cx + ((i % L.grid) + 0.5) / L.grid) * C, pz = (cz + (Math.floor(i / L.grid) + 0.5) / L.grid) * C, e = elevation(px, pz, seed, 0);
    if (e > h) { h = e; x = px; z = pz; }
  }
  x = Math.round(x * 2) / 2; z = Math.round(z * 2) / 2; h = elevation(x, z, seed, 0);
  // (in strides of 4 m, then 1 m, then the lattice's 0.5 m)
  for (let k = 0, d = 4; d >= 0.5; d /= d === 1 ? 2 : 4) for (; ; k++) {
    let nx = x, nz = z;
    for (const [dx, dz] of ROUND8) { const e = elevation(x + dx * d, z + dz * d, seed, 0); if (e > h) { h = e; nx = x + dx * d; nz = z + dz * d; } }
    if (nx === x && nz === z) break;
    if (k === L.climb) return null;
    x = nx; z = nz;
  }
  if (Math.floor(x / C) !== cx || Math.floor(z / C) !== cz) return null;
  for (let a = 0; a < 8; a++) {
    const c = Math.cos((a * Math.PI) / 4), n = Math.sin((a * Math.PI) / 4);
    if (elevation(x + c * L.ring, z + n * L.ring, seed, 0) >= h - L.rise || elevation(x + c * 2, z + n * 2, seed, 0) < h - L.top) return null;
  }
  const [l, w] = surfaceAt(x, z, seed, SURF);
  if (l < w + L.dry) return null;
  const blocks = (r: { x: number; z: number; r: number }) => Math.hypot(r.x - x, r.z - z) < r.r + L.clear;
  if (trunksNear(x, z, seed, TRUNKS, false).some(blocks) || laidRocksNear(x, z, seed, LAID).some(blocks)) return null;
  if ((ruinSiteAt(x, z, seed)?.boxes ?? []).some((r) => { const [u, v] = toBoxLocal(r, x, z); return Math.abs(u) < r.hx + L.clear && Math.abs(v) < r.hz + L.clear; })) return null;
  if (campsNear(x, z, L.camp, seed, CAMPS).length) return null;
  return { x, z, land: h, size: L.size[0] + (L.size[1] - L.size[0]) * hash01(cx, cz, seed + 23101) };
}
const AXES = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const, SECTION = new Float64Array(3), CLEAR: Trunk[] = [];

/** The rope swing of cell (cx, cz) (see SWING), or null. */
// shortcut: a cell's look takes 1.6 ms on average, 5-6 ms at the 99th percentile and up to 17 ms (each place's trees 0.34 ms), once, when first met; look from fewer places if it hitches
export function swingAt(cx: number, cz: number, seed: number): SwingSite | null {
  const W = SWING, C = W.cell;
  let looks = 0, talls = 0;
  for (let i = 0; i < W.grid * W.grid; i++) {
    const x = (cx + ((i % W.grid) + 0.5) / W.grid) * C, z = (cz + (Math.floor(i / W.grid) + 0.5) / W.grid) * C, [l0, w0] = surfaceAt(x, z, seed, SURF);
    if (w0 > l0 + W.dry) continue;
    let fall = false;
    for (const [ax, az] of AXES) { const [l, w] = surfaceAt(x + ax * W.near, z + az * W.near, seed, SURF); if ((fall = w > l + W.dry || l < l0 - W.fall)) break; }
    if (!fall) continue;
    if (++looks > W.looks) return null;
    for (const t of trunksNear(x, z, seed, TRUNKS, false)) {
      if (t.top < W.tall || Math.floor(t.x / C) !== cx || Math.floor(t.z / C) !== cz) continue;
      if (++talls > W.talls) return null;
      const s = swingBy(t, seed);
      if (s) return s;
    }
  }
  return null;
}

/** A rope swing from tree t (see SWING), or null: of the 8 ways from it a drop or water lies `ways` m off, the first that fits. */
function swingBy(t: Trunk, seed: number): SwingSite | null {
  const W = SWING, [tl] = surfaceAt(t.x, t.z, seed, SURF);
  // (not an island's tree)
  if (Math.abs(t.y - tl) > W.island) return null;
  const py = t.y + Math.min(t.top - 1, Math.max(W.high[0], W.high[1] * t.top));
  trunkSection(t, py - t.y, SECTION);
  const bx = SECTION[0], bz = SECTION[1];
  for (let a = 0; a < 8; a++) {
    const dx = Math.cos(a * Math.PI / 4), dz = Math.sin(a * Math.PI / 4), [l, w] = surfaceAt(t.x + dx * W.ways, t.z + dz * W.ways, seed, SURF);
    if (!(w > l + W.dry) && l > tl - W.fall) continue;
    for (const side of [1, -1]) {
      const x = bx - dz * side * W.bough, z = bz + dx * side * W.bough, [land, wet] = surfaceAt(x, z, seed, SURF);
      if (land < wet + W.dry || lastIce() || slope(x, z, seed) > W.flat) continue;
      const len = py - (land + W.rest + W.bar[1] / 2);
      if (len < W.rope) continue;
      const [ol, ow] = surfaceAt(x + dx * W.out * len, z + dz * W.out * len, seed, SURF);
      if (!(ow > ol + W.dry && !lastIce()) && ol > land - W.drop) continue;
      const r = W.out * len, crossed = trunksNear(x, z, seed, CLEAR, false).some((u) => {
        if (u.x === t.x && u.z === t.z) return false;
        const px = u.x - x, pz = u.z - z, k = Math.max(-r, Math.min(r, px * dx + pz * dz));
        return Math.hypot(px - k * dx, pz - k * dz) < W.clear + u.r;
      });
      if (!crossed) return { x, z, land, py, dx, dz, len, bx, bz, tx: t.x, tz: t.z };
    }
  }
  return null;
}

/** The raft moored in cell (cx, cz) (see RAFT), or null (`span`: the cell's rope bridge, if already found). */
// shortcut: a cell's look takes 1.6 ms on average and up to 15 ms (wide water searched 40 m across from 64 places), once, when first met; look from fewer places if it hitches
export function raftAt(cx: number, cz: number, seed: number, span: Span | null = spanAt(cx, cz, seed)): RaftSite | null {
  const R = RAFT, wheel = wheelAt(cx, cz, seed);
  const clear = (mx: number, mz: number) => !(wheel && Math.hypot(mx - wheel.x, mz - wheel.z) < R.clear) && !(span && segDist(mx, mz, span.ax, span.az, span.bx, span.bz) < R.clear);
  for (let i = 0; i < R.grid * R.grid; i++) {
    const x = (cx + ((i % R.grid) + 0.5) / R.grid) * R.cell, z = (cz + (Math.floor(i / R.grid) + 0.5) / R.grid) * R.cell;
    if (!deepAt(x, z, R.deep, seed)) continue;
    const [fx, fz, speed] = lastFlow();
    if (speed < R.flow[0] || speed > R.flow[1]) continue;
    const s = moorAt(x, z, fx, fz, seed, clear);
    if (s) return s;
  }
  return null;
}

/** Whether the water at (x, z) is `d` m deep, not frozen and not lava (its flow then lastFlow()'s). */
function deepAt(x: number, z: number, d: number, seed: number): boolean {
  const [l, t] = surfaceAt(x, z, seed, SURF);
  return t - l >= d && !lastIce() && !(lastLava() > 0);
}

/**
 * A raft moored off (x, z), its logs along (fx, fz) (see RAFT): the shore searched for either way across them, the
 * stake up its bank, the raft `off` m out where the water under all of it is deep enough and `keep` holds; or null.
 */
function moorAt(x: number, z: number, fx: number, fz: number, seed: number, keep: (mx: number, mz: number) => boolean): RaftSite | null {
  const R = RAFT, [L, D] = R.log, w = R.logs * (D + R.gap) / 2;
  for (const side of [1, -1]) {
    const sx = -fz * side, sz = fx * side;
    let shore = -1;
    for (let k = 0.5; k <= R.shore && shore < 0; k += 0.5) { const [l, t] = surfaceAt(x + sx * k, z + sz * k, seed, SURF); if (l >= t) shore = k; }
    if (shore < 0) continue;
    const kx = x + sx * (shore + R.up), kz = z + sz * (shore + R.up), [kl, kw] = surfaceAt(kx, kz, seed, SURF);
    if (kl < kw + R.bank || slope(kx, kz, seed) > R.steep) continue;
    for (let off = R.off[0]; off <= Math.min(R.off[1], shore); off += 0.5) {
      const mx = x + sx * (shore - off), mz = z + sz * (shore - off);
      if (!keep(mx, mz) || !RAFT_FOOT.every(([a, c]) => deepAt(mx + fx * a * L / 2 + sx * c * w, mz + fz * a * L / 2 + sz * c * w, R.under, seed))) continue;
      return { x: mx, z: mz, water: surfaceAt(mx, mz, seed, SURF)[1], fx, fz, sx, sz, stake: [kx, kl + R.stake[1] / 2 - R.sunk, kz] };
    }
  }
  return null;
}

/** The sail raft moored in cell (cx, cz) (see SAIL), or null: the first place of the raft's look on still water (of the first `looks` such), its logs along x or z. */
// shortcut: a cell's look takes 1.1 ms on average and 22 ms at worst, once, when first met (each of its first `looks` still places'
// shore searched both ways: all 64 took up to 91 ms in a cell of open lake); look from fewer places if it hitches
export function sailAt(cx: number, cz: number, seed: number): RaftSite | null {
  const R = RAFT, wl = Math.hypot(WIND.x, WIND.z), wx = WIND.x / wl, wz = WIND.z / wl;
  const open = (mx: number, mz: number) => {
    for (let d = SAIL.room / 3; d <= SAIL.room; d += SAIL.room / 3) for (const a of SAIL_SPREAD) {
      const c = Math.cos(a), n = Math.sin(a);
      if (!deepAt(mx + (wx * c - wz * n) * d, mz + (wz * c + wx * n) * d, R.under, seed)) return false;
    }
    return true;
  };
  for (let i = 0, tried = 0; i < R.grid * R.grid && tried < SAIL.looks; i++) {
    const x = (cx + ((i % R.grid) + 0.5) / R.grid) * R.cell, z = (cz + (Math.floor(i / R.grid) + 0.5) / R.grid) * R.cell;
    if (!deepAt(x, z, R.deep, seed) || lastFlow()[2] >= R.flow[0]) continue;
    tried++;
    for (const [fx, fz] of [[1, 0], [0, 1]] as const) { const s = moorAt(x, z, fx, fz, seed, open); if (s) return s; }
  }
  return null;
}

/** Block k of wall s: its size (m, its own x along the wall, y, z), middle and turn; null past the last. */
function wallPart(s: WallSite, k: number): { w: number; h: number; t: number; x: number; y: number; z: number; q: [number, number, number, number] } | null {
  const W = WALL, H = W.block[1];
  if (k >= LAYOUT.length) return null;
  const [c, u, l] = LAYOUT[k], foot = c === 0 ? s.feet[k] + W.gap : s.bed + W.gap + (c - 1) * (H + W.gap), top = c === 0 ? s.bed : foot + H, yaw = Math.atan2(-s.uz, s.ux);
  return { w: l, h: top - foot, t: W.block[2], x: s.x + s.ux * u, y: (foot + top) / 2, z: s.z + s.uz * u, q: [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)] };
}

type Known = { b: RockBody; out: boolean; gone?: boolean; dropped?: boolean; at?: readonly [number, number] }; // out: taken out by near() (so near() brings it back); gone: sunk, for good; dropped: sank here, only its owner's word brings it back; at: where it is from (a rope bridge's middle, so its planks come and go together)
const SURF: [number, number] = [0, 0];

/** Whether (ix, iz) names a ride's anchor (Props.ride): a raft's or sail raft's middle log, a ferry's ring. */
export function isRideAnchor(ix: number, iz: number): boolean {
  const k = iz - 8 * Math.floor(iz / 8);
  if (ix >= FERRY.from && ix < FERRY.to) return k === RAFT.logs + 2;
  return k === 2 && ((ix >= RAFT.from && ix < RAFT.to) || (ix >= SAIL.from && ix < SAIL.to));
}

export class Props {
  private known = new Map<string, Known | null>();
  private camps: Camp[] = [];
  private spans = new Map<string, Span | null>();
  private zips = new Map<string, Cable | null>();
  private hoists = new Map<string, Site | null>();
  private towers = new Map<string, TowerSite | null>();
  private walls = new Map<string, WallSite | null>();
  private raftSites = new Map<string, RaftSite | null>();
  private sailSites = new Map<string, RaftSite | null>();
  private loganSites = new Map<string, LoganSite | null>();
  /** The rafts this game has met, by their cell (`ix,cz`). */
  readonly rafts = new Map<string, Raft>();
  private raftOf = new Map<RockBody, { logs: RockBody[] }>();
  private ferrySites = new Map<string, FerrySite | null>();
  /** The ferries this game has met, by their cell (`ix,cz`). */
  readonly ferries = new Map<string, Ferry>();
  private swingSites = new Map<string, SwingSite | null>();
  /** Each rope swing's bar made, and its rope. */
  readonly swings = new Map<RockBody, Rope>();
  /** Each watchtower part and wall block made: its tower's or wall's middle and reach (RockBodies.anchor's: across x, and across z if not the same). */
  private stands = new Map<RockBody, readonly number[]>();
  /** Each wall block made: where it was laid. */
  private laid = new Map<RockBody, readonly [number, number, number]>();
  /** What gives under the hero on its springs (docs/PHYSICS.md, "Springy things"): each trampoline's bed and springboard made. */
  readonly springy = new Set<RockBody>();
  private boards = new Map<string, BoardSite | null>();

  /**
   * `pin`: told of each gate leaf, portcullis, plate, deck, lever, wheel, drum and platform made, to join it to the
   * world; `tie`: of each rope of a bridge's planks; `gear`: of each lift's two links, a's hinge to b's (b turning k
   * times as far, the same way for k < 0), and its drum's to its platform's slider (`rack`: k m for each rad);
   * `cable`: of each zipline's trolley, to run it along its cable; `hoist`: of each counterweight lift's rope; `stick`:
   * of each watchtower's lashing, a and b held at the world point `at` till held past `strength` N; `trap`: of each log
   * trap's log, its catch rope (told to `tie` too, as its two hanging ropes are) and its place; `rail`: of each mine
   * cart, to run it along its track.
   */
  constructor(private seed: number, private pin?: (b: RockBody, p: Pin) => void, private tie?: (r: Rope) => void, private gear?: (a: RockBody, b: RockBody, k: number, rack: boolean) => void, private cable?: (b: RockBody, c: Cable) => void, private hoist?: (r: Pulley) => void, private stick?: (a: RockBody, b: RockBody, strength: number, at: readonly [number, number, number], fixed?: boolean) => void, private trap?: (b: RockBody, r: Rope, t: TrapSite) => void, private rail?: (b: RockBody, r: Rail) => void) {}

  /** Where watchtower part b's tower stands, wall block b's wall while b lies where it was laid, or raft log b's raft is, and its reach (RockBodies.anchor's); null if none. */
  standsAt(b: RockBody): readonly number[] | null {
    const l = this.laid.get(b);
    if (l && Math.hypot(b.x - l[0], b.y - l[1], b.z - l[2]) > WALL.laid) return null;
    // (a raft's log: about its middle log, wherever the raft has gone)
    const r = this.raftOf.get(b), m = r && (r.logs[2] ?? b);
    if (m) return [m.x, m.z, RAFT.reach];
    return this.stands.get(b) ?? null;
  }
  /** Whether b is a wall's block (it stands while it lies where it was laid, held by nothing). */
  isLaid(b: RockBody): boolean { return this.laid.has(b); }

  /** Once a frame, (x, z) the hero: makes the objects of camps coming into range, brings in those within PROPS.in, takes out those lying still beyond PROPS.out. */
  near(x: number, z: number): void {
    campsNear(x, z, PROPS.in + PROPS.ring, this.seed, this.camps);
    for (const c of this.camps) {
      const ix = Math.floor(c.x / FOE.campCell), cz = Math.floor(c.z / FOE.campCell), n0 = c.key === -1 ? 4 : 0;
      for (let n = n0; n < n0 + 4; n++) this.make(ix, cz * 8 + n, true);
      // (its standard: none past where standardOf names one)
      if (ix >= -CELL0 && ix < CELL0) { const m0 = cz * 4 + (c.key === -1 ? 2 : 0); this.make(cellName(STANDARD, ix), m0, true); this.make(cellName(STANDARD, ix), m0 + 1, true); }
      // (its watchtower: the spawn camp's key is −1, a camp's west of x = 0 is below 0 too)
      if (ix >= -32768 && ix < 32768 && this.towerAt(ix, cz, c.key === -1)) for (let k = 0; k < 13; k++) this.make(TOWER.from + 32768 + ix, cz * 32 + (c.key === -1 ? 16 : 0) + k, true);
      if (ix >= -CELL0 && ix < CELL0 && this.wallAt(ix, cz, c.key === -1)) for (let k = 0; k < WALL.blocks; k++) this.make(cellName(WALL, ix), cz * 128 + (c.key === -1 ? 64 : 0) + k, true);
      if (ix >= -CELL0 && ix < CELL0 && tentOf(c, this.seed)) for (let k = 0; k < 3; k++) this.make(cellName(TENT, ix), cz * 8 + (c.key === -1 ? 4 : 0) + k, true);
      if (ix >= -CELL0 && ix < CELL0 && quintainOf(c, this.seed)) for (let k = 0; k < 4; k++) this.make(cellName(QUINTAIN, ix), cz * 8 + (c.key === -1 ? 4 : 0) + k, true);
      if (ix >= -CELL0 && ix < CELL0 && slideOf(c, this.seed)) for (let k = 0; k <= SLIDE.stones; k++) this.make(cellName(SLIDE, ix), cz * 8 + (c.key === -1 ? 4 : 0) + k, true);
      if (ix >= -CELL0 && ix < CELL0 && trampOf(c, this.seed)) for (let k = 0; k < 5; k++) this.make(cellName(TRAMP, ix), cz * 16 + (c.key === -1 ? 8 : 0) + k, true);
    }
    for (const r of ruinSitesNear(x, z, PROPS.in + 16, this.seed, 4)) {
      const ix = cellName(GATE, Math.floor(r.x / RUINS.cell)), iz = Math.floor(r.z / RUINS.cell) * 2;
      this.make(ix, iz, true); this.make(ix, iz + 1, true);
      this.make(ix - GATE.from + PORT.from, iz, true); this.make(ix - GATE.from + PORT.from, iz + 1, true);
      const dx = ix - GATE.from + DRAW.from;
      this.make(dx, iz, true); this.make(dx, iz + 1, true);
      this.make(dx - DRAW.from + PLATE.from, iz / 2, true);
      // (its log trap: named apart west of x = 0)
      const tx = Math.floor(r.x / RUINS.cell);
      if (tx >= -32768 && tx < 32768) this.make(TRAP.from + 32768 + tx, iz / 2, true);
      if (tx >= -CELL0 && tx < CELL0 && cageOf(r)) this.make(cellName(CAGE, tx), iz / 2, true);
    }
    const c = WHEEL.cell, d = PROPS.in + WHEEL.r;
    for (let cx = Math.max(-CELL0, Math.floor((x - d) / c)); cx <= Math.min(CELL0 - 1, Math.floor((x + d) / c)); cx++) for (let cz = Math.floor((z - d) / c); cz <= Math.floor((z + d) / c); cz++) {
      this.make(cellName(WHEEL, cx), cz, true); this.make(cellName(LIFT, cx), 2 * cz, true); this.make(cellName(LIFT, cx), 2 * cz + 1, true);
      for (let k = 0; k < 4; k++) this.make(cellName(MILL, cx), 4 * cz + k, true);
    }
    const tc = RAIL.cell, td = PROPS.in + RAIL.step * RAIL.steps[1];
    for (let cx = Math.max(-CELL0, Math.floor((x - td) / tc)); cx <= Math.min(CELL0 - 1, Math.floor((x + td) / tc)); cx++) for (let cz = Math.floor((z - td) / tc); cz <= Math.floor((z + td) / tc); cz++) this.make(cellName(RAIL, cx), cz, true);
    const bc = BOARD.cell, bd = PROPS.in + BOARD.board[0];
    for (let cx = Math.max(-CELL0, Math.floor((x - bd) / bc)); cx <= Math.min(CELL0 - 1, Math.floor((x + bd) / bc)); cx++) for (let cz = Math.floor((z - bd) / bc); cz <= Math.floor((z + bd) / bc); cz++) {
      if (this.board(cx, cz)) { this.make(cellName(BOARD, cx), 2 * cz, true); this.make(cellName(BOARD, cx), 2 * cz + 1, true); }
    }
    const rc = RAFT.cell, rd = PROPS.in + RAFT.shore;
    for (let cx = Math.max(-CELL0, Math.floor((x - rd) / rc)); cx <= Math.min(CELL0 - 1, Math.floor((x + rd) / rc)); cx++) for (let cz = Math.floor((z - rd) / rc); cz <= Math.floor((z + rd) / rc); cz++) {
      if (this.raftSite(cx, cz)) for (let k = 0; k <= RAFT.logs; k++) this.make(cellName(RAFT, cx), cz * 8 + k, true);
    }
    for (let cx = Math.max(-CELL0, Math.floor((x - rd) / rc)); cx <= Math.min(CELL0 - 1, Math.floor((x + rd) / rc)); cx++) for (let cz = Math.floor((z - rd) / rc); cz <= Math.floor((z + rd) / rc); cz++) {
      if (this.sailSite(cx, cz)) for (let k = 0; k <= RAFT.logs + 2; k++) this.make(cellName(SAIL, cx), cz * 8 + k, true);
    }
    const lc = LOGAN.cell, ld = PROPS.in;
    for (let cx = Math.max(-CELL0, Math.floor((x - ld) / lc)); cx <= Math.min(CELL0 - 1, Math.floor((x + ld) / lc)); cx++) for (let cz = Math.floor((z - ld) / lc); cz <= Math.floor((z + ld) / lc); cz++) {
      if (this.loganSite(cx, cz)) this.make(cellName(LOGAN, cx), cz, true);
    }
    const fd = PROPS.in + FERRY.wide[1] / 2;
    for (let cx = Math.max(-CELL0, Math.floor((x - fd) / rc)); cx <= Math.min(CELL0 - 1, Math.floor((x + fd) / rc)); cx++) for (let cz = Math.floor((z - fd) / rc); cz <= Math.floor((z + fd) / rc); cz++) {
      if (this.ferrySite(cx, cz)) for (let k = 0; k < 8; k++) this.make(cellName(FERRY, cx), cz * 8 + k, true);
    }
    const sc = SWING.cell, sd = PROPS.in;
    for (let cx = Math.max(-CELL0, Math.floor((x - sd) / sc)); cx <= Math.min(CELL0 - 1, Math.floor((x + sd) / sc)); cx++) for (let cz = Math.floor((z - sd) / sc); cz <= Math.floor((z + sd) / sc); cz++) {
      if (this.swingSite(cx, cz)) for (let k = 0; k < 2; k++) this.make(cellName(SWING, cx), cz * 2 + k, true);
    }
    const e = ROPE.cell, f = PROPS.in + ROPE.span[1];
    for (let cx = Math.max(-CELL0, Math.floor((x - f) / e)); cx <= Math.min(CELL0 - 1, Math.floor((x + f) / e)); cx++) for (let cz = Math.floor((z - f) / e); cz <= Math.floor((z + f) / e); cz++) {
      const s = this.span(cx, cz);
      if (s) for (let k = 0; k < s.n; k++) this.make(cellName(ROPE, cx), cz * 64 + k, true);
    }
    const g = ZIP.cell, h = PROPS.in + ZIP.span[1];
    for (let cx = Math.max(-CELL0, Math.floor((x - h) / g)); cx <= Math.min(CELL0 - 1, Math.floor((x + h) / g)); cx++) for (let cz = Math.floor((z - h) / g); cz <= Math.floor((z + h) / g); cz++) {
      if (this.zip(cx, cz)) for (let n = 0; n < 3; n++) this.make(cellName(ZIP, cx), cz * 4 + n, true);
    }
    const o = HOIST.cell, q = PROPS.in + HOIST.reach[1];
    for (let cx = Math.max(-CELL0, Math.floor((x - q) / o)); cx <= Math.min(CELL0 - 1, Math.floor((x + q) / o)); cx++) for (let cz = Math.floor((z - q) / o); cz <= Math.floor((z + q) / o); cz++) {
      if (this.hoistAt(cx, cz)) for (let n = 0; n < 3; n++) this.make(cellName(HOIST, cx), cz * 8 + n, true);
    }
    const inPlay = freeRocks();
    // shortcut: every known object is looked at each frame (four a camp visited), upgrade to a grid if a session ever knows thousands.
    for (const k of this.known.values()) {
      if (!k) continue;
      const d = k.at ? Math.hypot(k.at[0] - x, k.at[1] - z) : Math.hypot(k.b.x - x, k.b.z - z);
      if (k.gone || k.dropped) continue;
      if (k.out) {
        if (d <= PROPS.in) { addFree(k.b, this.seed); k.out = false; }
      } else if (!inPlay.includes(k.b)) {
        // Missing from play: it sank here (the same place test as RockBodies.step), or the rocks' field was cleared under it
        // (a hero made with another seed does), so it is in play again whatever its state, or out until near.
        // (A stale Props cannot touch a new seed's list: engineCore disposes the session on the first frame that sees the seed differ.)
        const [land, water] = surfaceAt(k.b.x, k.b.z, this.seed, SURF);
        if (k.b.y - k.b.roll < water && water > land + 0.3) k.dropped = true;
        else if (d <= PROPS.in || k.b.state !== 'loose') addFree(k.b, this.seed);
        else k.out = true;
      } else if (d > PROPS.out && k.b.state === 'loose') {
        dropRock(k.b); k.out = true;
      }
    }
  }

  /** Another player says the named object sank: it is gone for good, here as there. */
  sunk(b: RockBody): void {
    for (const k of this.known.values()) if (k && k.b === b) k.gone = true;
  }

  /** The object named (ix, iz), made out of play if this game has not met it (near puts it in play); null if there is none or it is gone. */
  byName(ix: number, iz: number): RockBody | null {
    const k = this.make(ix, iz, true);
    return k && !k.gone ? k.b : null;
  }

  /** The object named (ix, iz) if this game has made it (met it near), else null: nothing is made. */
  met(ix: number, iz: number): RockBody | null {
    const k = this.known.get(ix + ',' + iz);
    return k && !k.gone ? k.b : null;
  }

  /** Whether b is out of play here because this game's hero went off (near), not because it sank. */
  away(b: RockBody): boolean {
    const k = this.known.get(b.ix + ',' + b.iz);
    return !!k && k.b === b && k.out && !k.gone && !k.dropped;
  }

  /** The object named (ix, iz), made if this game has not met it, and in play; null if there is none or it sank. */
  ofCell(ix: number, iz: number): RockBody | null {
    const k = this.make(ix, iz, false);
    if (!k || k.gone) return null;
    k.dropped = false;
    addFree(k.b, this.seed);
    k.out = false;
    return k.b;
  }

  /**
   * The ride (ix, iz) names by its anchor, each part made if this game has not met it, and in play: a raft's or sail
   * raft's middle log, then its other logs (and mast and sail); a ferry's ring, then its logs. Null if (ix, iz) is no
   * ride's anchor (a stake, a post, a log not the middle one), or a part sank.
   */
  ride(ix: number, iz: number): RockBody[] | null {
    if (!isRideAnchor(ix, iz)) return null;
    const cz = Math.floor(iz / 8), k = iz - 8 * cz, sail = ix >= SAIL.from && ix < SAIL.to;
    const parts = [this.ofCell(ix, iz)];
    for (let n = 0; n < RAFT.logs + (sail ? 3 : 0); n++) if (n !== k && n !== RAFT.logs) parts.push(this.ofCell(ix, cz * 8 + n));
    return parts.every((b) => b) ? parts as RockBody[] : null;
  }

  /** The named object (made if new), or null. `out`: a new one starts out of play, for near() to bring in. */
  private make(ix: number, iz: number, out: boolean): Known | null {
    const key = ix + ',' + iz;
    const had = this.known.get(key);
    if (had !== undefined) return had;
    const k = this.build(ix, iz, out);
    this.known.set(key, k);
    return k;
  }

  private build(ix: number, iz: number, out: boolean): Known | null {
    if (ix >= HOIST.to) return null;
    if (ix < TOWER.to) return ix >= TOWER.from ? this.towerPiece(ix, iz, out) : null;
    if (ix < TRAP.to) return this.trapLog(ix, iz, out);
    if (ix < WALL.to) return this.wallBlock(ix, iz, out);
    if (ix < RAFT.to) return this.raftPart(ix, iz, out);
    if (ix < SWING.to) return this.swingPart(ix, iz, out);
    if (ix < SAIL.to) return this.raftPart(ix, iz, out);
    if (ix < LOGAN.to) return this.loganStone(ix, iz, out);
    if (ix < TENT.to) return this.tentPart(ix, iz, out);
    if (ix < QUINTAIN.to) return this.quintainPart(ix, iz, out);
    if (ix < CAGE.to) return this.cage(ix, iz, out);
    if (ix < SLIDE.to) return this.slidePart(ix, iz, out);
    if (ix < FERRY.to) return this.ferryPart(ix, iz, out);
    if (ix < MILL.to) return this.millPart(ix, iz, out);
    if (ix < RAIL.to) return this.railCart(ix, iz, out);
    if (ix < TRAMP.to) return this.trampPart(ix, iz, out);
    if (ix < BOARD.to) return this.boardPart(ix, iz, out);
    if (ix >= HOIST.from) return this.hoistPart(ix, iz, out);
    if (ix >= ZIP.from) return this.zipPart(ix, iz, out);
    if (ix >= ROPE.from) return this.plank(ix, iz, out);
    if (ix >= LIFT.from) return this.lift(ix, iz, out);
    if (ix >= WHEEL.from) return this.wheel(ix, iz, out);
    if (ix >= PLATE.from) return this.plate(ix, iz, out);
    if (ix >= DRAW.from) return this.bridge(ix, iz, out);
    if (ix >= STANDARD.from) return this.standardPart(ix, iz, out);
    if (ix >= PORT.from) return this.port(ix, iz, out);
    if (ix >= GATE.from) return this.leaf(ix, iz, out);
    const cz = Math.floor(iz / 8), n = ((iz % 8) + 8) % 8, m = n & 3, seed = this.seed;
    const camp = n < 4 ? campInCell(ix, cz, seed) : spawnCamp(seed);
    if (!camp || Math.floor(camp.x / FOE.campCell) !== ix || Math.floor(camp.z / FOE.campCell) !== cz) return null;
    const [x, z] = ringAt(camp, m, seed);
    if (elevation(x, z, seed, 0) < waterLevel(x, z, seed) + 0.3 || slope(x, z, seed) > 0.5) return null;
    const [kind, size] = KIND[m];
    const b = looseBody(PROP_TIER, ix, iz, kind, size, Math.floor(hash01(ix, iz, seed + 23002) * 2 ** 32));
    const t = 2 * Math.PI * hash01(ix, iz, seed + 23001);
    b.x = x; b.z = z; b.y = elevation(x, z, seed, 0) + 0.5 * size;
    b.qy = Math.sin(t / 2); b.qw = Math.cos(t / 2);
    movedRock(b);
    return { b, out };
  }

  /** Part n of the standard of the camp in cell (ix − STANDARD.from, ⌊iz/4⌋): its pole (0) or bar (1), the spawn camp's (2, 3); or null. */
  private standardPart(ix: number, iz: number, out: boolean): Known | null {
    const S = STANDARD, cx = cellOf(S, ix), cz = Math.floor(iz / 4), n = iz - 4 * cz, seed = this.seed;
    const camp = n < 2 ? campInCell(cx, cz, seed) : spawnCamp(seed);
    if (!camp || Math.floor(camp.x / FOE.campCell) !== cx || Math.floor(camp.z / FOE.campCell) !== cz) return null;
    const s = standardOf(camp, seed);
    if (!s) return null;
    const bar = (n & 1) === 1, [w, h, t] = bar ? S.bar : S.pole, yaw = Math.atan2(-s.uz, s.ux);
    const b = looseBody(PROP_TIER, ix, iz, 8, S.size, Math.floor(hash01(ix, iz, seed + 23002) * 2 ** 32), w / S.size, h / S.size, t / S.size);
    b.qy = Math.sin(yaw / 2); b.qw = Math.cos(yaw / 2);
    if (bar) { b.x = s.x; b.y = s.y; b.z = s.z; } else { b.x = s.px; b.y = s.land + h / 2; b.z = s.pz; }
    movedRock(b);
    // (pinned where it stands, a hinge with no play, as a zipline's post)
    this.pin?.(b, { x: b.x, y: b.y, z: b.z, ax: 0, ay: 1, az: 0, lo: -0.001, hi: 0.001, q0: [0, b.qy, 0, b.qw] });
    return { b, out };
  }

  /** Leaf n (0: at the left pillar, 1: the right) of the gate of the ruin in cell (ix − GATE.from, ⌊iz/2⌋), or null (none, or a portcullis there). */
  private leaf(ix: number, iz: number, out: boolean): Known | null {
    const cx = cellOf(GATE, ix), cz = Math.floor(iz / 2), n = iz - 2 * cz, s = siteInCell(cx, cz, this.seed);
    const g = s && !this.ported(cx, cz) ? gateGap(s) : null;
    if (!s || !g) return null;
    const yaw = s.boxes[0].yaw, cs = Math.cos(yaw), sn = Math.sin(yaw), { ua, ub, v } = g, G = GATE;
    const w = (ub - ua - 1.2 - 2 * G.gap) / 2 - 0.02;
    const post = n === 0 ? ua + 0.6 + G.gap : ub - 0.6 - G.gap, u = n === 0 ? post + w / 2 : post - w / 2;
    const b = looseBody(PROP_TIER, ix, iz, 8, G.size, Math.floor(hash01(ix, iz, this.seed + 23002) * 2 ** 32), w / G.size, G.tall / G.size, G.thick / G.size);
    b.x = s.x + cs * u + sn * v; b.z = s.z - sn * u + cs * v; b.y = s.top + 0.05 + G.tall / 2;
    b.qy = Math.sin(yaw / 2); b.qw = Math.cos(yaw / 2);
    movedRock(b);
    // (its closer: a spring each side of its pillar, from `back` behind the post to `at` along the leaf, at mid-height)
    const S = G.springs, side = n === 0 ? 1 : -1, len = Math.hypot(S.at + S.back, S.off[0]);
    const springs = S.off.map((o) => {
      const au = post - side * S.back;
      return { a: [s.x + cs * au + sn * (v + o), b.y, s.z - sn * au + cs * (v + o)] as const, pb: [side * (S.at - w / 2), 0, 0] as const, len, stiffness: S.stiffness, damping: S.damping };
    });
    this.pin?.(b, { x: s.x + cs * post + sn * v, y: b.y, z: s.z - sn * post + cs * v, ax: 0, ay: 1, az: 0, lo: -G.swing, hi: G.swing, q0: [0, b.qy, 0, b.qw], springs });
    return { b, out };
  }

  /** Whether the ruin in cell (cx, cz) has a portcullis in place of its gate's leaves. */
  private ported(cx: number, cz: number): boolean {
    return hash01(cx, cz, this.seed + 23004) < PORT.share;
  }

  /** The portcullis (n 0) or its plate (n 1) of the ruin in cell (ix − PORT.from, ⌊iz/2⌋), or null. */
  private port(ix: number, iz: number, out: boolean): Known | null {
    const cx = cellOf(PORT, ix), cz = Math.floor(iz / 2), n = iz - 2 * cz, s = siteInCell(cx, cz, this.seed);
    const g = s && this.ported(cx, cz) ? gateGap(s) : null;
    if (!s || !g) return null;
    const yaw = s.boxes[0].yaw, cs = Math.cos(yaw), sn = Math.sin(yaw), u = (g.ua + g.ub) / 2, P = PORT, L = PLATE;
    const v = n === 0 ? g.v : g.v + P.back, seed = Math.floor(hash01(ix, iz, this.seed + 23002) * 2 ** 32);
    const b = n === 0
      ? looseBody(PROP_TIER, ix, iz, 8, P.size, seed, (g.ub - g.ua - 1.2 - 2 * P.gap) / P.size, P.tall / P.size, P.thick / P.size)
      : looseBody(PROP_TIER, ix, iz, 8, L.size, seed, L.wide / L.size, L.thick / L.size, L.wide / L.size);
    b.x = s.x + cs * u + sn * v; b.z = s.z - sn * u + cs * v; b.y = n === 0 ? s.top + 0.05 + P.tall / 2 : s.top + L.thick / 2 + 0.01;
    b.qy = Math.sin(yaw / 2); b.qw = Math.cos(yaw / 2);
    movedRock(b);
    // (the portcullis slides straight up from where it stands; the plate is pinned where it lies, as a drawbridge's)
    if (n === 0) this.pin?.(b, { x: b.x, y: b.y, z: b.z, ax: 0, ay: 1, az: 0, lo: 0, hi: P.lift, q0: [0, b.qy, 0, b.qw], slide: true });
    else this.pin?.(b, { x: b.x, y: b.y, z: b.z, ax: 0, ay: 1, az: 0, lo: -0.001, hi: 0.001, q0: [0, b.qy, 0, b.qw] });
    return { b, out };
  }

  /** The deck (n 0) or lever (n 1) of the drawbridge of the ruin in cell (ix − DRAW.from, ⌊iz/2⌋), or null. */
  private bridge(ix: number, iz: number, out: boolean): Known | null {
    const cz = Math.floor(iz / 2), n = iz - 2 * cz, s = siteInCell(cellOf(DRAW, ix), cz, this.seed), D = DRAW;
    const g = s ? this.landing(s) : null;
    if (!s || g === null) return null;
    const yaw = s.boxes[0].yaw, cs = Math.cos(yaw), sn = Math.sin(yaw), hx = s.boxes[0].hx, y0 = s.top + 0.05;
    const [w, h, t] = n === 0 ? D.deck : D.lever, [pu, pv] = n === 0 ? [-hx, 0] : [-hx + D.at[0], D.at[1]];
    // (lowered, the deck's outer face lies on the land: its far end 3 m down the slope from its foot)
    const down = Math.PI / 2 + Math.asin(Math.min(1, (y0 - g) / h));
    const lo = -D.lean, hi = n === 0 ? down + D.past : D.swing;
    const b = looseBody(PROP_TIER, ix, iz, 8, D.size, Math.floor(hash01(ix, iz, this.seed + 23002) * 2 ** 32), w / D.size, h / D.size, t / D.size);
    // (q: yaw, then tipped `lo` about the site's v axis (sn, 0, cs); + tips its top to −u)
    const sy = Math.sin(yaw / 2), cy = Math.cos(yaw / 2), st = Math.sin(lo / 2), ct = Math.cos(lo / 2);
    b.qx = st * sy; b.qy = ct * sy; b.qz = st * cy; b.qw = ct * cy;
    // (its middle from its pivot (the deck's outer foot, the lever's foot): (ox, h/2) in its own (u, up), tipped)
    const ox = n === 0 ? w / 2 : 0, du = ox * Math.cos(lo) - (h / 2) * Math.sin(lo), dy = ox * Math.sin(lo) + (h / 2) * Math.cos(lo);
    const px = s.x + cs * pu + sn * pv, pz = s.z - sn * pu + cs * pv;
    b.x = px + cs * du; b.z = pz - sn * du; b.y = y0 + dy;
    movedRock(b);
    this.pin?.(b, { x: px, y: y0, z: pz, ax: sn, ay: 0, az: cs, lo, hi, q0: [0, sy, 0, cy] });
    return { b, out };
  }

  /** The land's height `DRAW.out` m off ruin s's −u end, where its drawbridge's deck comes down, or null: it has none. */
  private landing(s: RuinSite): number | null {
    const cs = Math.cos(s.boxes[0].yaw), sn = Math.sin(s.boxes[0].yaw), o = s.boxes[0].hx + DRAW.out, D = DRAW;
    // (a sky island's ruin stands far over the land below: never in the drop)
    const fx = s.x - cs * o, fz = s.z + sn * o, g = elevation(fx, fz, this.seed, 0);
    return s.top - g < D.drop[0] || s.top - g > D.drop[1] || g < waterLevel(fx, fz, this.seed) + 0.3 ? null : g;
  }

  /** The pressure plate of the drawbridge of the ruin in cell (ix − PLATE.from, iz), or null. */
  private plate(ix: number, iz: number, out: boolean): Known | null {
    const s = siteInCell(cellOf(PLATE, ix), iz, this.seed), P = PLATE, seed = this.seed;
    if (!s || this.landing(s) === null) return null;
    const yaw = s.boxes[0].yaw, cs = Math.cos(yaw), sn = Math.sin(yaw), u = -s.boxes[0].hx - P.at[0], v = P.at[1];
    const x = s.x + cs * u + sn * v, z = s.z - sn * u + cs * v;
    if (elevation(x, z, seed, 0) < waterLevel(x, z, seed) + 0.3 || slope(x, z, seed) > 0.5) return null;
    // (it rests on the highest of the land under its corners)
    let top = -Infinity;
    for (const [a, c] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) top = Math.max(top, elevation(x + (cs * a + sn * c) * P.wide / 2, z + (cs * c - sn * a) * P.wide / 2, seed, 0));
    const b = looseBody(PROP_TIER, ix, iz, 8, P.size, Math.floor(hash01(ix, iz, seed + 23002) * 2 ** 32), P.wide / P.size, P.thick / P.size, P.wide / P.size);
    b.x = x; b.z = z; b.y = top + P.thick / 2 + 0.01;
    b.qy = Math.sin(yaw / 2); b.qw = Math.cos(yaw / 2);
    movedRock(b);
    // (pinned where it lies, a hinge with no play: weight on it does not shove it off)
    this.pin?.(b, { x, y: b.y, z, ax: 0, ay: 1, az: 0, lo: -0.001, hi: 0.001, q0: [0, b.qy, 0, b.qw] });
    return { b, out };
  }

  /** The water wheel of cell (ix − WHEEL.from, iz): at the first place of its look where a river flows deep enough, or null. */
  private wheel(ix: number, iz: number, out: boolean): Known | null {
    const W = WHEEL, seed = this.seed, at = wheelAt(cellOf(W, ix), iz, seed);
    if (!at) return null;
    const { x, z, water, fx, fz } = at;
    // (the cylinder's axis is its own y: turned a quarter about y × axle, where the axle (−fz, 0, fx) is across the flow)
    const ax = -fz, az = fx, s = Math.SQRT1_2;
    const b = looseBody(PROP_TIER, ix, iz, WATERWHEEL, 1, Math.floor(hash01(ix, iz, seed + 23002) * 2 ** 32), W.r / 0.5, W.wide, W.r / 0.5);
    b.qx = s * az; b.qy = 0; b.qz = -s * ax; b.qw = s;
    b.x = x; b.z = z; b.y = water - W.dip + W.r;
    movedRock(b);
    this.pin?.(b, { x, y: b.y, z, ax, ay: 0, az, lo: -Math.PI, hi: Math.PI, q0: [b.qx, b.qy, b.qz, b.qw] });
    return { b, out };
  }

  /** The drum (n 0) or platform (n 1) of the lift of the wheel of cell (ix − LIFT.from, ⌊iz/2⌋), made after what it is linked to; or null. */
  private lift(ix: number, iz: number, out: boolean): Known | null {
    const L = LIFT, cx = cellOf(L, ix), cz = Math.floor(iz / 2), n = iz - 2 * cz, at = wheelAt(cx, cz, this.seed);
    const site = at && liftAt(at, this.seed);
    if (!at || !site) return null;
    const prev = n === 0 ? this.make(cellName(WHEEL, cx), cz, out) : this.make(ix, 2 * cz, out);
    if (!prev) return null;
    const ax = -at.fz, az = at.fx, seed = Math.floor(hash01(ix, iz, this.seed + 23002) * 2 ** 32), [along, thick, across] = L.deck;
    let b: RockBody;
    if (n === 0) {
      // (as the wheel: the cylinder's own y turned onto the axle)
      b = looseBody(PROP_TIER, ix, iz, 9, 1, seed, L.r / 0.4, L.wide, L.r / 0.4);
      b.qx = Math.SQRT1_2 * az; b.qz = -Math.SQRT1_2 * ax; b.qw = Math.SQRT1_2;
      b.x = site.dx; b.y = site.dy; b.z = site.dz;
    } else {
      b = looseBody(PROP_TIER, ix, iz, 8, L.size, seed, along / L.size, thick / L.size, across / L.size);
      // (its own x along the axle)
      const yaw = Math.atan2(-az, ax);
      b.qy = Math.sin(yaw / 2); b.qw = Math.cos(yaw / 2);
      b.x = site.px; b.y = site.py; b.z = site.pz;
    }
    movedRock(b);
    if (n === 0) this.pin?.(b, { x: b.x, y: b.y, z: b.z, ax, ay: 0, az, lo: -Math.PI, hi: Math.PI, q0: [b.qx, b.qy, b.qz, b.qw] });
    else this.pin?.(b, { x: b.x, y: b.y, z: b.z, ax: 0, ay: 1, az: 0, lo: 0, hi: L.rise, q0: [0, b.qy, 0, b.qw], slide: true });
    this.gear?.(prev.b, b, n === 0 ? -L.ratio : L.r, n === 1);
    return { b, out };
  }

  /**
   * Part k (iz − 4·cz) of the mill of the wheel of cell (ix − MILL.from − CELL0, cz): its posts (0, 1), always with the
   * wheel; its sluice gate (2) and millstone (3, made after the wheel and geared to it), where it has a mill; or null.
   */
  private millPart(ix: number, iz: number, out: boolean): Known | null {
    const M = MILL, cx = cellOf(M, ix), cz = Math.floor(iz / 4), k = iz - 4 * cz, w = wheelAt(cx, cz, this.seed);
    if (!w) return null;
    const ax = -w.fz, az = w.fx, yaw = Math.atan2(-az, ax), seed = Math.floor(hash01(ix, iz, this.seed + 23002) * 2 ** 32), axle = w.water - WHEEL.dip + WHEEL.r, at = [w.x, w.z] as const;
    let b: RockBody;
    if (k < 2) {
      // (an upright log, pinned where it stands: a hinge with no play; timber, not stone: stone under water is let sink)
      const u = (k === 0 ? -1 : 1) * (WHEEL.wide / 2 + M.gap + M.pier / 2), x = w.x + ax * u, z = w.z + az * u, top = axle + M.over, foot = elevation(x, z, this.seed, 0) - M.sunk;
      b = looseBody(PROP_TIER, ix, iz, LOG, M.size, seed, M.pier / M.size, (top - foot) / M.size, M.pier / M.size);
      b.x = x; b.y = (top + foot) / 2; b.z = z; b.qy = Math.sin(yaw / 2); b.qw = Math.cos(yaw / 2);
      movedRock(b);
      this.pin?.(b, { x: b.x, y: b.y, z: b.z, ax: 0, ay: 1, az: 0, lo: -0.001, hi: 0.001, q0: [0, b.qy, 0, b.qw] });
      return { b, out, at };
    }
    const s = this.millSite(cx, cz, w);
    if (!s) return null;
    if (k === 2) {
      // (raised, on a slider straight down by its height: its own x along the axle, z along the flow)
      const [gt, gw] = M.gate;
      b = looseBody(PROP_TIER, ix, iz, 8, M.size, seed, gw / M.size, s.h / M.size, gt / M.size);
      b.x = s.gx; b.y = s.gy; b.z = s.gz; b.qy = Math.sin(yaw / 2); b.qw = Math.cos(yaw / 2);
      movedRock(b);
      this.pin?.(b, { x: b.x, y: b.y, z: b.z, ax: 0, ay: 1, az: 0, lo: -s.h, hi: 0, q0: [0, b.qy, 0, b.qw], slide: true });
      return { b, out, at };
    }
    if (k !== 3) return null;
    const wheel = this.make(cellName(WHEEL, cx), cz, out);
    if (!wheel) return null;
    const [r, t] = M.stone;
    b = looseBody(PROP_TIER, ix, iz, MILLSTONE, M.size, seed, r / (0.5 * M.size), t / M.size, r / (0.5 * M.size));
    b.x = s.sx; b.y = s.sy; b.z = s.sz;
    movedRock(b);
    this.pin?.(b, { x: b.x, y: b.y, z: b.z, ax: 0, ay: 1, az: 0, lo: -Math.PI, hi: Math.PI, q0: [0, 0, 0, 1], friction: M.rub });
    this.gear?.(wheel.b, b, -M.ratio, false);
    return { b, out, at };
  }
  private millSites = new Map<string, MillSite | null>();
  /** The mill of the wheel `w` of cell (cx, cz), cached. */
  private millSite(cx: number, cz: number, w: { x: number; z: number; water: number; fx: number; fz: number }): MillSite | null {
    const key = cx + ',' + cz;
    let s = this.millSites.get(key);
    if (s === undefined) this.millSites.set(key, s = millAt(w, this.seed));
    return s;
  }

  private tracks = new Map<string, Rail | null>();
  /** The mine cart's track of cell (cx, cz) (see RAIL), cached; null if none. */
  track(cx: number, cz: number): Rail | null {
    const key = cx + ',' + cz, had = this.tracks.get(key);
    if (had !== undefined) return had;
    // (the cell's other things, looked at once a walk sets off: the game's other kinds find them all the same)
    let near: Array<readonly [number, number, number, number]> | null = null;
    const keep = (x: number, z: number) => (near ??= this.cellThings(cx, cz)).every(([ax, az, bx, bz]) => segDist(x, z, ax, az, bx, bz) >= RAIL.away);
    const t = trackAt(cx, cz, this.seed, keep);
    this.tracks.set(key, t);
    return t;
  }

  /** Cell (cx, cz)'s water wheel, rocking stone, rope swing, zipline, counterweight lift, ferry, rope bridge and raft (its stake, and where it lies), as segments. */
  private cellThings(cx: number, cz: number): Array<readonly [number, number, number, number]> {
    const near: Array<readonly [number, number, number, number]> = [];
    const w = wheelAt(cx, cz, this.seed), l = this.loganSite(cx, cz), s = this.swingSite(cx, cz), c = this.zip(cx, cz), h = this.hoistAt(cx, cz), f = this.ferrySite(cx, cz), b = this.span(cx, cz), r = this.raftSite(cx, cz);
    if (w) near.push([w.x, w.z, w.x, w.z]);
    if (l) near.push([l.x, l.z, l.x, l.z]);
    if (s) near.push([s.x, s.z, s.tx, s.tz]);
    if (c) near.push([c.x1, c.z1, c.x2, c.z2]);
    if (h) near.push([h.fx, h.fz, h.fx + h.ux * h.d, h.fz + h.uz * h.d], [h.gx, h.gz, h.gx, h.gz]);
    if (f) near.push([f.c.x1, f.c.z1, f.c.x2, f.c.z2]);
    if (b) near.push([b.ax, b.az, b.bx, b.bz]);
    if (r) near.push([r.stake[0], r.stake[2], r.x, r.z]);
    return near;
  }

  /** The springboard of cell (cx, cz) (see BOARD), or null: found once, `away` m from the cell's other things. */
  board(cx: number, cz: number): BoardSite | null {
    const key = cx + ',' + cz, had = this.boards.get(key);
    if (had !== undefined) return had;
    let near: Array<readonly [number, number, number, number]> | null = null;
    const s = boardAt(cx, cz, this.seed, (x, z) => (near ??= this.cellThings(cx, cz)).every(([ax, az, bx, bz]) => segDist(x, z, ax, az, bx, bz) >= BOARD.away));
    this.boards.set(key, s);
    return s;
  }

  /**
   * Part k of the trampoline named (ix, iz) (see TRAMP), or null: its bed on a slider straight up, sprung where it was
   * put; its posts at its corners, pinned where they stand.
   */
  private trampPart(ix: number, iz: number, out: boolean): Known | null {
    const T = TRAMP, cx = cellOf(T, ix), cz = Math.floor(iz / 16), n = iz - 16 * cz, k = n & 7, seed = this.seed;
    if (k > 4) return null;
    const camp = n < 8 ? campInCell(cx, cz, seed) : spawnCamp(seed);
    if (!camp || Math.floor(camp.x / FOE.campCell) !== cx || Math.floor(camp.z / FOE.campCell) !== cz) return null;
    const t = trampOf(camp, seed);
    if (!t) return null;
    const top = t.land + T.high, yaw = Math.atan2(-t.uz, t.ux), rnd = Math.floor(hash01(ix, iz, seed + 23002) * 2 ** 32);
    let b: RockBody;
    if (k === 0) {
      b = looseBody(PROP_TIER, ix, iz, CANVAS, T.size, rnd, T.bed[0] / T.size, T.bed[1] / T.size, T.bed[2] / T.size);
      b.x = t.x; b.y = top - T.bed[1] / 2; b.z = t.z;
    } else {
      const [p, q] = RAFT_FOOT[k], e = T.bed[0] / 2 + T.gap + T.post / 2, f = T.bed[2] / 2 + T.gap + T.post / 2;
      const px = t.x + t.ux * p * e - t.uz * q * f, pz = t.z + t.uz * p * e + t.ux * q * f, foot = elevation(px, pz, seed, 0), tall = top + T.over - foot;
      b = looseBody(PROP_TIER, ix, iz, 8, T.size, rnd, T.post / T.size, tall / T.size, T.post / T.size);
      b.x = px; b.y = foot + tall / 2; b.z = pz;
    }
    b.qy = Math.sin(yaw / 2); b.qw = Math.cos(yaw / 2);
    movedRock(b);
    if (k === 0) this.springy.add(b);
    this.pin?.(b, k === 0
      ? { x: b.x, y: b.y, z: b.z, ax: 0, ay: 1, az: 0, lo: T.stops[0], hi: T.stops[1], q0: [0, b.qy, 0, b.qw], slide: true, sprung: [T.spring, T.damp], friction: 0 }
      : { x: b.x, y: b.y, z: b.z, ax: 0, ay: 1, az: 0, lo: -0.001, hi: 0.001, q0: [0, b.qy, 0, b.qw] });
    return { b, out };
  }

  /**
   * Part k of the springboard named (ix, iz) (see BOARD), or null: the board hinged across it at its root on the bank,
   * sprung where it was put, rising by its own weight's sag; the block behind it pinned where it stands.
   */
  private boardPart(ix: number, iz: number, out: boolean): Known | null {
    const B = BOARD, s = this.board(cellOf(B, ix), Math.floor(iz / 2)), k = iz & 1;
    if (!s) return null;
    const [L, T, W] = B.board, hy = s.top - T / 2;
    if (k === 1) {
      const d = -B.gap - B.block / 2, x = s.x + s.fx * d, z = s.z + s.fz * d, foot = elevation(x, z, this.seed, 0), tall = hy + T / 2 - foot, yaw = Math.atan2(-s.fz, s.fx);
      const b = looseBody(PROP_TIER, ix, iz, 8, B.size, Math.floor(hash01(ix, iz, this.seed + 23002) * 2 ** 32), B.block / B.size, tall / B.size, W / B.size);
      b.qy = Math.sin(yaw / 2); b.qw = Math.cos(yaw / 2);
      b.x = x; b.y = foot + tall / 2; b.z = z;
      movedRock(b);
      this.pin?.(b, { x: b.x, y: b.y, z: b.z, ax: 0, ay: 1, az: 0, lo: -0.001, hi: 0.001, q0: [0, b.qy, 0, b.qw] });
      return { b, out };
    }
    // (level, its own x out along f; its spring carries its own weight there: Joints.spring)
    const yaw = Math.atan2(-s.fz, s.fx);
    const b = looseBody(PROP_TIER, ix, iz, 8, B.size, Math.floor(hash01(ix, iz, this.seed + 23002) * 2 ** 32), L / B.size, T / B.size, W / B.size);
    b.qy = Math.sin(yaw / 2); b.qw = Math.cos(yaw / 2);
    b.x = s.x + s.fx * (L / 2); b.y = hy; b.z = s.z + s.fz * (L / 2);
    movedRock(b);
    this.springy.add(b);
    this.pin?.(b, { x: s.x, y: hy, z: s.z, ax: -s.fz, ay: 0, az: s.fx, lo: B.stops[0], hi: B.stops[1], q0: [b.qx, b.qy, b.qz, b.qw], sprung: [B.spring, B.damp], friction: 0 });
    return { b, out };
  }

  /** The mine cart of the track of cell (cellOf(RAIL, ix), iz), at its low end along it; or null. */
  private railCart(ix: number, iz: number, out: boolean): Known | null {
    const R = RAIL, r = this.track(cellOf(R, ix), iz);
    if (!r) return null;
    railAt(r.pts, 0, RA);
    const b = looseBody(PROP_TIER, ix, iz, MINECART, R.size, Math.floor(hash01(ix, iz, this.seed + 23002) * 2 ** 32));
    b.x = RA[0]; b.y = RA[1]; b.z = RA[2];
    [b.qx, b.qy, b.qz, b.qw] = railTurn(RA[3], RA[4], RA[5]);
    movedRock(b);
    this.rail?.(b, r);
    return { b, out };
  }

  /** The rope bridge of cell (cx, cz): at the first place of its look across a river of the span, or null. */
  private span(cx: number, cz: number): Span | null {
    const key = cx + ',' + cz;
    let s = this.spans.get(key);
    if (s === undefined) this.spans.set(key, s = spanAt(cx, cz, this.seed));
    return s;
  }

  /** Plank iz − 64·cz of the rope bridge of cell (ix − ROPE.from, cz), tied to the one before it (made first) and to both banks. */
  private plank(ix: number, iz: number, out: boolean): Known | null {
    const R = ROPE, cz = Math.floor(iz / 64), k = iz - 64 * cz, s = this.span(cellOf(R, ix), cz);
    if (!s || k >= s.n) return null;
    const [along, thick, across] = R.plank, L = Math.hypot(s.bx - s.ax, s.bz - s.az), ux = (s.bx - s.ax) / L, uz = (s.bz - s.az) / L;
    const b = looseBody(PROP_TIER, ix, iz, 8, R.size, Math.floor(hash01(ix, iz, this.seed + 23002) * 2 ** 32), along / R.size, thick / R.size, across / R.size);
    Object.assign(b, laid(s, k));
    movedRock(b);
    const known: Known = { b, out, at: [(s.ax + s.bx) / 2, (s.az + s.bz) / 2] };
    const prev = k > 0 ? this.make(ix, iz - 1, out) : null;
    for (const w of [across / 2 - R.inset, R.inset - across / 2]) {
      const near = [-along / 2, 0, w] as const, far = [along / 2, 0, w] as const;
      if (prev) this.tied(prev.b, far, b, near, k);
      // (and a rope from each bank as long as this side's chain from there: never taut while the chain is not stretched, so
      // it swings, sags and dips as a chain does; but it holds what the solver lets a long chain of short ropes stretch,
      // which hung on those alone sags metres. With k = 0 or n − 1 it is that plank's own rope to the bank)
      const A = [s.ax - uz * w, s.ay - thick / 2, s.az + ux * w] as const, B = [s.bx - uz * w, s.by - thick / 2, s.bz + ux * w] as const;
      let arc = dist(A, turned(laid(s, 0), near));
      for (let j = 1; j <= k; j++) arc += along + dist(turned(laid(s, j - 1), far), turned(laid(s, j), near));
      this.tie?.({ a: null, pa: A, b, pb: near, len: arc, strength: R.strength, gaps: [0, k] });
      arc = dist(B, turned(laid(s, s.n - 1), far));
      for (let j = s.n - 2; j >= k; j--) arc += along + dist(turned(laid(s, j + 1), near), turned(laid(s, j), far));
      this.tie?.({ a: null, pa: B, b, pb: far, len: arc, strength: R.strength, gaps: [k + 1, s.n] });
    }
    return known;
  }

  /** The zipline of cell (cx, cz): its cable, or null. */
  private zip(cx: number, cz: number): Cable | null {
    const key = cx + ',' + cz, had = this.zips.get(key);
    if (had !== undefined) return had;
    if (hash01(cx, cz, this.seed + 23007) >= ZIP.share) { this.zips.set(key, null); return null; }
    const Z = ZIP, seed = this.seed, E = (x: number, z: number) => elevation(x, z, seed, 0);
    const dry = (x: number, z: number) => E(x, z) >= waterLevel(x, z, seed) + 0.3 && slope(x, z, seed) < 0.5;
    const tops: Array<[number, number, number]> = [];
    for (let i = 0; i < Z.grid * Z.grid; i++) {
      const x = (cx + ((i % Z.grid) + 0.5) / Z.grid) * Z.cell, z = (cz + (Math.floor(i / Z.grid) + 0.5) / Z.grid) * Z.cell;
      if (dry(x, z)) tops.push([x, z, E(x, z)]);
    }
    tops.sort((a, b) => b[2] - a[2]);
    const a0 = 2 * Math.PI * hash01(cx, cz, seed + 23006);
    let found: Cable | null = null;
    for (const [ax, az] of tops) for (let k = 0; k < 8 && !found; k++) for (const L of Z.lens) {
      const ux = Math.cos(a0 + k * Math.PI / 4), uz = Math.sin(a0 + k * Math.PI / 4), bx = ax + ux * L, bz = az + uz * L;
      if (!dry(bx, bz)) continue;
      const span = L - 2 * Z.out, y1 = E(ax, az) + Z.post[1], y2 = E(bx, bz) + Z.post[1], grade = (y1 - y2) / span;
      if (grade < Z.grade[0] || grade > Z.grade[1]) continue;
      const c: Cable = { x1: ax + ux * Z.out, y1, z1: az + uz * Z.out, x2: bx - ux * Z.out, y2, z2: bz - uz * Z.out, sag: Z.sag * span };
      // shortcut: clear of the land only, not of trees or ruins under it; test those too if a rider is seen going through one
      let ok = true;
      for (let j = 1; j < 32 && ok; j++) {
        const t = j / 32, x = c.x1 + (c.x2 - c.x1) * t, z = c.z1 + (c.z2 - c.z1) * t;
        ok = c.y1 + (c.y2 - c.y1) * t - 4 * c.sag * t * (1 - t) - E(x, z) >= Z.clear;
      }
      if (ok) { found = c; break; }
    }
    this.zips.set(key, found);
    return found;
  }

  /** Part n of the zipline of cell (ix − ZIP.from, ⌊iz/4⌋): its top post (0), foot post (1), or trolley (2); or null. */
  private zipPart(ix: number, iz: number, out: boolean): Known | null {
    const Z = ZIP, cz = Math.floor(iz / 4), n = iz - 4 * cz, c = this.zip(cellOf(Z, ix), cz);
    if (!c || n > 2) return null;
    // (the trolley after its posts, as a lift's parts after what they are linked to)
    if (n === 2) { this.make(ix, 4 * cz, out); this.make(ix, 4 * cz + 1, out); }
    const L = Math.hypot(c.x2 - c.x1, c.z2 - c.z1), ux = (c.x2 - c.x1) / L, uz = (c.z2 - c.z1) / L, yaw = Math.atan2(-uz, ux);
    const [w, h, t] = n === 2 ? Z.trolley : Z.post, seed = Math.floor(hash01(ix, iz, this.seed + 23002) * 2 ** 32);
    const b = looseBody(PROP_TIER, ix, iz, 8, Z.size, seed, w / Z.size, h / Z.size, t / Z.size);
    b.qy = Math.sin(yaw / 2); b.qw = Math.cos(yaw / 2);
    if (n === 2) { b.x = c.x1; b.y = c.y1; b.z = c.z1; }
    else {
      const [x, z] = n === 0 ? [c.x1 - ux * Z.out, c.z1 - uz * Z.out] : [c.x2 + ux * Z.out, c.z2 + uz * Z.out];
      b.x = x; b.z = z; b.y = elevation(x, z, this.seed, 0) + h / 2;
    }
    movedRock(b);
    if (n === 2) this.cable?.(b, c);
    // (a post pinned where it stands, a hinge with no play, as a plate)
    else this.pin?.(b, { x: b.x, y: b.y, z: b.z, ax: 0, ay: 1, az: 0, lo: -0.001, hi: 0.001, q0: [0, b.qy, 0, b.qw] });
    return { b, out, at: [(c.x1 + c.x2) / 2, (c.z1 + c.z2) / 2] };
  }

  /** The counterweight lift of cell (cx, cz): its place, or null. */
  private hoistAt(cx: number, cz: number): Site | null {
    const key = cx + ',' + cz, had = this.hoists.get(key);
    if (had !== undefined) return had;
    const H = HOIST, seed = this.seed, E = (x: number, z: number) => elevation(x, z, seed, 0);
    const dry = (x: number, z: number) => E(x, z) >= waterLevel(x, z, seed) + 0.3;
    // (the highest land under a square of half side h at (x, z), or NaN if it is not flat to H.flat)
    const flat = (x: number, z: number, h: number) => {
      let lo = Infinity, hi = -Infinity;
      for (const [a, c] of [[-1, -1], [-1, 1], [1, -1], [1, 1], [0, 0]]) { const e = E(x + a * h, z + c * h); lo = Math.min(lo, e); hi = Math.max(hi, e); }
      return hi - lo <= H.flat ? hi : NaN;
    };
    const a0 = 2 * Math.PI * hash01(cx, cz, seed + 23008), [, thick] = H.deck;
    let found: Site | null = null;
    for (let i = 0; i < H.grid * H.grid && !found; i++) {
      const fx = (cx + ((i % H.grid) + 0.5) / H.grid) * H.cell, fz = (cz + (Math.floor(i / H.grid) + 0.5) / H.grid) * H.cell;
      // (the deck's footprint, square however it is turned: its corners within the 1.4 m look's)
      const fl = dry(fx, fz) ? flat(fx, fz, H.deck[0] / 2) : NaN;
      if (Number.isNaN(fl)) continue;
      const y0 = fl + 0.05 + thick / 2, low = y0 + thick / 2;
      for (let k = 0; k < 8 && !found; k++) for (let d: number = H.reach[0]; d <= H.reach[1] && !found; d++) {
        const ux = Math.cos(a0 + k * Math.PI / 4), uz = Math.sin(a0 + k * Math.PI / 4), sx = fx + ux * d, sz = fz + uz * d;
        const top = E(sx, sz) + 0.1, rise = top - low;
        if (rise < H.rise[0] || rise > H.rise[1] || !dry(sx, sz) || slope(sx, sz, seed) >= HERO.walkSlope) continue;
        // shortcut: clear of the land only, not of trees or ruins; test those too if a gangway is seen through one
        let clear = true;
        for (let t = 0; t < 0.86 && clear; t += 0.05) { const r = H.near + (d - H.near) * t; clear = E(fx + ux * r, fz + uz * r) < top - H.gang[0] - 0.05; }
        if (!clear) continue;
        for (const side of [1, -1]) {
          const gx = fx - uz * side * H.side, gz = fz + ux * side * H.side, gl = dry(gx, gz) ? flat(gx, gz, H.weight[0] / 2) : NaN;
          if (Number.isNaN(gl)) continue;
          const c0 = gl + 0.05 + H.weight[1] / 2, w = top + H.wheel;
          if (c0 + rise + H.weight[1] / 2 > w - 0.3) continue;
          found = { fx, fz, y0, rise, ux, uz, d, gx, gz, c0, w };
          break;
        }
      }
    }
    this.hoists.set(key, found);
    return found;
  }

  /** Part n of the counterweight lift of cell (ix − HOIST.from, ⌊iz/8⌋): its deck (0), weight (1) or gangway (2); or null. */
  private hoistPart(ix: number, iz: number, out: boolean): Known | null {
    const H = HOIST, cz = Math.floor(iz / 8), n = iz - 8 * cz, s = this.hoistAt(cellOf(H, ix), cz);
    if (!s || n > 2) return null;
    // (the weight after the deck: its rope is told of both)
    const deck = n === 1 ? this.make(ix, 8 * cz, out) : null;
    const L = s.d - H.near, [w, h, t] = n === 0 ? H.deck : n === 1 ? H.weight : [L, H.gang[0], H.gang[1]];
    const b = looseBody(PROP_TIER, ix, iz, 8, H.size, Math.floor(hash01(ix, iz, this.seed + 23002) * 2 ** 32), w / H.size, h / H.size, t / H.size);
    const yaw = Math.atan2(-s.uz, s.ux);
    b.qy = Math.sin(yaw / 2); b.qw = Math.cos(yaw / 2);
    if (n === 0) { b.x = s.fx; b.y = s.y0; b.z = s.fz; }
    else if (n === 1) { b.x = s.gx; b.y = s.c0 + s.rise; b.z = s.gz; }
    else { const r = H.near + L / 2; b.x = s.fx + s.ux * r; b.y = s.y0 + H.deck[1] / 2 + s.rise - h / 2; b.z = s.fz + s.uz * r; }
    movedRock(b);
    const q0 = [0, b.qy, 0, b.qw] as const;
    if (n === 0) this.pin?.(b, { x: b.x, y: b.y, z: b.z, ax: 0, ay: 1, az: 0, lo: 0, hi: s.rise, q0, slide: true });
    else if (n === 1) this.pin?.(b, { x: b.x, y: b.y, z: b.z, ax: 0, ay: 1, az: 0, lo: -s.rise, hi: 0, q0, slide: true });
    else this.pin?.(b, { x: b.x, y: b.y, z: b.z, ax: 0, ay: 1, az: 0, lo: -0.001, hi: 0.001, q0 });
    if (deck) {
      const dh = H.deck[1] / 2, wh = h / 2;
      this.hoist?.({ a: deck.b, pa: [0, dh, 0], fa: [s.fx, s.w, s.fz], b, pb: [0, wh, 0], fb: [s.gx, s.w, s.gz], len: s.w - (deck.b.y + dh) + s.w - (b.y + wh) });
    }
    return { b, out, at: [s.fx, s.fz] };
  }

  /** The watchtower of the camp in cell (cx, cz) (`spawn`: the spawn camp's, if its cell is that), or null. */
  private towerAt(cx: number, cz: number, spawn: boolean): TowerSite | null {
    const key = `${cx},${cz},${spawn}`;
    let s = this.towers.get(key);
    if (s === undefined) {
      const c = spawn ? spawnCamp(this.seed) : campInCell(cx, cz, this.seed);
      s = c && Math.floor(c.x / FOE.campCell) === cx && Math.floor(c.z / FOE.campCell) === cz ? towerOf(c, this.seed) : null;
      this.towers.set(key, s);
    }
    return s;
  }

  private wallAt(cx: number, cz: number, spawn: boolean): WallSite | null {
    const key = `${cx},${cz},${spawn}`;
    let s = this.walls.get(key);
    if (s === undefined) {
      const c = spawn ? spawnCamp(this.seed) : campInCell(cx, cz, this.seed);
      s = c && Math.floor(c.x / FOE.campCell) === cx && Math.floor(c.z / FOE.campCell) === cz ? wallOf(c, this.seed) : null;
      this.walls.set(key, s);
    }
    return s;
  }

  /** Block k of the wall named (ix, iz) (see WALL), or null. */
  private wallBlock(ix: number, iz: number, out: boolean): Known | null {
    const W = WALL, cz = Math.floor(iz / 128), r = iz - 128 * cz, s = this.wallAt(cellOf(W, ix), cz, r >= 64), p = s && wallPart(s, r & 63);
    if (!s || !p) return null;
    const b = looseBody(PROP_TIER, ix, iz, ASHLAR, W.size, Math.floor(hash01(ix, iz, this.seed + 23002) * 2 ** 32), p.w / W.size, p.h / W.size, p.t / W.size);
    b.x = p.x; b.y = p.y; b.z = p.z; [b.qx, b.qy, b.qz, b.qw] = p.q;
    movedRock(b);
    // (the window holds it with the rest: its reach along the wall and through it, on the world's axes)
    const t = W.block[2] / 2;
    this.stands.set(b, [s.x, s.z, Math.abs(s.ux) * W.reach + Math.abs(s.uz) * t, Math.abs(s.uz) * W.reach + Math.abs(s.ux) * t]);
    this.laid.set(b, [p.x, p.y, p.z]);
    return { b, out, at: [s.x, s.z] };
  }

  /** The raft of cell (cx, cz), cached. */
  private raftSite(cx: number, cz: number): RaftSite | null {
    const key = cx + ',' + cz;
    let s = this.raftSites.get(key);
    if (s === undefined) this.raftSites.set(key, s = raftAt(cx, cz, this.seed, this.span(cx, cz)));
    return s;
  }

  /** The ferry of cell (cx, cz), cached. */
  private ferrySite(cx: number, cz: number): FerrySite | null {
    const key = cx + ',' + cz;
    let s = this.ferrySites.get(key);
    if (s === undefined) this.ferrySites.set(key, s = ferryAt(cx, cz, this.seed, this.span(cx, cz), this.raftSite(cx, cz)));
    return s;
  }

  /**
   * Part k of the ferry named (ix, iz) (see FERRY), or null: a log lashed to the one before it (as a raft's), a post
   * pinned on a bank, or the ring on the cable, tied to the middle log's upstream end.
   */
  private ferryPart(ix: number, iz: number, out: boolean): Known | null {
    const F = FERRY, R = RAFT, cz = Math.floor(iz / 8), k = iz - 8 * cz, [L, D] = R.log, s = this.ferrySite(cellOf(F, ix), cz);
    if (!s) return null;
    const c = s.c, mid = [(c.x1 + c.x2) / 2, (c.z1 + c.z2) / 2] as const, seed = Math.floor(hash01(ix, iz, this.seed + 23002) * 2 ** 32);
    const key = ix + ',' + cz, ferry = this.ferries.get(key) ?? { logs: [], ring: null, c, ux: s.ux, uz: s.uz };
    this.ferries.set(key, ferry);
    if (k < R.logs) {
      const prev = k > 0 ? this.make(ix, iz - 1, out) : null, o = (k - (R.logs - 1) / 2) * (D + R.gap);
      const b = looseBody(PROP_TIER, ix, iz, LOG, F.size, seed, D / F.size, L / F.size, D / F.size);
      b.x = s.raft[0] + s.ux * o; b.y = s.water; b.z = s.raft[1] + s.uz * o;
      lying(b, s.fx, s.fz);
      movedRock(b);
      ferry.logs[k] = b;
      this.raftOf.set(b, ferry);
      if (prev) this.stick?.(prev.b, b, R.lash, [(prev.b.x + b.x) / 2, b.y, (prev.b.z + b.z) / 2], true);
      return { b, out };
    }
    if (k === R.logs || k === R.logs + 1) {
      // (pinned where it stands, a hinge with no play, as a zipline's post)
      const [px, py, pz, h] = s.posts[k - R.logs], [wd] = F.post, yaw = Math.atan2(-s.uz, s.ux);
      const b = looseBody(PROP_TIER, ix, iz, 8, F.size, seed, wd / F.size, h / F.size, wd / F.size);
      b.x = px; b.y = py; b.z = pz; b.qy = Math.sin(yaw / 2); b.qw = Math.cos(yaw / 2);
      movedRock(b);
      this.pin?.(b, { x: b.x, y: b.y, z: b.z, ax: 0, ay: 1, az: 0, lo: -0.001, hi: 0.001, q0: [0, b.qy, 0, b.qw] });
      return { b, out, at: mid };
    }
    if (k !== R.logs + 2) return null;
    // (the ring after its posts and the middle log, as a zipline's trolley after its posts)
    this.make(ix, cz * 8 + R.logs, out); this.make(ix, cz * 8 + R.logs + 1, out);
    const m = this.make(ix, cz * 8 + 2, out);
    const span = Math.hypot(c.x2 - c.x1, c.z2 - c.z1), t = s.at / span, b = looseBody(PROP_TIER, ix, iz, 8, F.size, seed, F.ring / F.size, F.ring / F.size, F.ring / F.size);
    b.x = c.x1 + s.ux * s.at; b.y = c.y1 + (c.y2 - c.y1) * t - 4 * c.sag * t * (1 - t); b.z = c.z1 + s.uz * s.at;
    movedRock(b);
    ferry.ring = b;
    this.cable?.(b, c);
    if (m) {
      // (from the ring's foot to the top of the middle log's upstream end: its own −x is up, −y up the river)
      const pa = [0, -F.ring / 2, 0] as const, pb = [-D / 2, -(L / 2 - 0.15), 0] as const, [ax, ay, az] = turned(b, pa), [bx, by, bz] = turned(m.b, pb);
      this.tie?.({ a: b, pa, b: m.b, pb, len: Math.hypot(bx - ax, by - ay, bz - az) + F.slack });
    }
    return { b, out, at: mid };
  }

  /** The sail raft of cell (cx, cz), cached. */
  private sailSite(cx: number, cz: number): RaftSite | null {
    const key = cx + ',' + cz;
    let s = this.sailSites.get(key);
    if (s === undefined) this.sailSites.set(key, s = sailAt(cx, cz, this.seed));
    return s;
  }

  /** The rocking stone of cell (cx, cz), cached. */
  private loganSite(cx: number, cz: number): LoganSite | null {
    const key = cx + ',' + cz;
    let s = this.loganSites.get(key);
    if (s === undefined) this.loganSites.set(key, s = loganAt(cx, cz, this.seed));
    return s;
  }

  /** The rope swing of cell (cx, cz), cached. */
  private swingSite(cx: number, cz: number): SwingSite | null {
    const key = cx + ',' + cz;
    let s = this.swingSites.get(key);
    if (s === undefined) this.swingSites.set(key, s = swingAt(cx, cz, this.seed));
    return s;
  }

  /** Part k of the rope swing named (ix, iz) (see SWING), or null: its bough out of the trunk, pinned; its bar hung from the bough's end by its rope. */
  private swingPart(ix: number, iz: number, out: boolean): Known | null {
    const W = SWING, cz = Math.floor(iz / 2), k = iz - 2 * cz, s = this.swingSite(cellOf(W, ix), cz);
    if (!s || k > 1) return null;
    const seed = Math.floor(hash01(ix, iz, this.seed + 23002) * 2 ** 32), ux = (s.x - s.bx) / W.bough, uz = (s.z - s.bz) / W.bough;
    if (k === 0) {
      const L = W.bough + W.past, b = looseBody(PROP_TIER, ix, iz, LOG, W.size, seed, W.thick / W.size, L / W.size, W.thick / W.size);
      b.x = s.bx + ux * L / 2; b.y = s.py; b.z = s.bz + uz * L / 2;
      lying(b, ux, uz);
      movedRock(b);
      // (pinned where it is, a hinge with no play, as a zipline's post)
      this.pin?.(b, { x: b.x, y: b.y, z: b.z, ax: 0, ay: 1, az: 0, lo: -0.001, hi: 0.001, q0: [b.qx, b.qy, b.qz, b.qw] });
      return { b, out, at: [s.x, s.z] };
    }
    const [L, D] = W.bar, b = looseBody(PROP_TIER, ix, iz, LOG, W.size, seed, D / W.size, L / W.size, D / W.size);
    b.x = s.x; b.y = s.land + W.rest; b.z = s.z;
    lying(b, ux, uz);
    movedRock(b);
    // (from the bough's end to the middle of the bar's top: its own −x is up)
    const r: Rope = { a: null, pa: [s.x, s.py, s.z], b, pb: [-D / 2, 0, 0], len: s.len };
    this.swings.set(b, r);
    this.tie?.(r);
    return { b, out, at: [s.x, s.z] };
  }

  /** Part k of the tent named (ix, iz) (see TENT), or null: 0 and 1 its poles (at its ridge's start and end), 2 its ridge pole, each pinned where it stands. */
  private tentPart(ix: number, iz: number, out: boolean): Known | null {
    const T = TENT, cx = cellOf(T, ix), cz = Math.floor(iz / 8), n = iz - 8 * cz, k = n & 3, seed = this.seed;
    const camp = n < 4 ? campInCell(cx, cz, seed) : spawnCamp(seed);
    if (k > 2 || !camp || Math.floor(camp.x / FOE.campCell) !== cx || Math.floor(camp.z / FOE.campCell) !== cz) return null;
    const t = tentOf(camp, seed);
    if (!t) return null;
    // (the ridge pole's top just under the cloth's ridge, which lies `high` over the highest corner: its points are 3 cm round, world.ts CLOTH)
    const top = t.land + T.high - 0.04, yaw = Math.atan2(-t.uz, t.ux), e = k === 0 ? -T.ridge / 2 : T.ridge / 2;
    const x = k === 2 ? t.x : t.x + t.ux * e, z = k === 2 ? t.z : t.z + t.uz * e, foot = elevation(x, z, seed, 0), tall = top - T.pole - foot;
    const [w, h] = k === 2 ? [T.ridge + 0.2, T.pole] : [T.pole, tall];
    const b = looseBody(PROP_TIER, ix, iz, 8, T.size, Math.floor(hash01(ix, iz, seed + 23002) * 2 ** 32), w / T.size, h / T.size, T.pole / T.size);
    b.qy = Math.sin(yaw / 2); b.qw = Math.cos(yaw / 2);
    b.x = x; b.z = z; b.y = k === 2 ? top - T.pole / 2 : foot + tall / 2;
    movedRock(b);
    // (pinned where it stands, a hinge with no play, as the standard's)
    this.pin?.(b, { x: b.x, y: b.y, z: b.z, ax: 0, ay: 1, az: 0, lo: -0.001, hi: 0.001, q0: [0, b.qy, 0, b.qw] });
    return { b, out };
  }

  /**
   * Part k of the quintain named (ix, iz) (see QUINTAIN), or null: its post pinned where it stands, its arm on a hinge
   * about the post free to turn, its shield stuck under the arm's +x end, its sack tied under its −x end.
   */
  private quintainPart(ix: number, iz: number, out: boolean): Known | null {
    const Q = QUINTAIN, cx = cellOf(Q, ix), cz = Math.floor(iz / 8), n = iz - 8 * cz, k = n & 3, seed = this.seed;
    const camp = n < 4 ? campInCell(cx, cz, seed) : spawnCamp(seed);
    if (!camp || Math.floor(camp.x / FOE.campCell) !== cx || Math.floor(camp.z / FOE.campCell) !== cz) return null;
    const q = quintainOf(camp, seed);
    if (!q) return null;
    const foot = elevation(q.x, q.z, seed, 0), ay = foot + Q.tall + Q.gap + Q.arm[1] / 2, under = ay - Q.arm[1] / 2, e = Q.arm[0] / 2, yaw = Math.atan2(-q.uz, q.ux);
    // (its middle along the arm from the post, its height and its size)
    const [along, y, size, kind] = [
      [0, foot + Q.tall / 2, [Q.post, Q.tall, Q.post], 8],
      [0, ay, Q.arm, 8],
      [e - Q.shield[0] / 2, under - Q.gap - Q.shield[1] / 2, Q.shield, 8],
      [Q.inset - e, under - Q.rope - Q.sack[1] / 2, Q.sack, SACK_KIND],
    ][k] as [number, number, readonly number[], number];
    const b = looseBody(PROP_TIER, ix, iz, kind, Q.size, Math.floor(hash01(ix, iz, seed + 23002) * 2 ** 32), size[0] / Q.size, size[1] / Q.size, size[2] / Q.size);
    b.qy = Math.sin(yaw / 2); b.qw = Math.cos(yaw / 2);
    b.x = q.x + q.ux * along; b.y = y; b.z = q.z + q.uz * along;
    movedRock(b);
    const arm = k > 1 ? this.make(ix, iz - k + 1, out) : null;
    if (k === 0) this.pin?.(b, { x: b.x, y: b.y, z: b.z, ax: 0, ay: 1, az: 0, lo: -0.001, hi: 0.001, q0: [0, b.qy, 0, b.qw] });
    if (k === 1) this.pin?.(b, { x: b.x, y: b.y, z: b.z, ax: 0, ay: 1, az: 0, lo: -Math.PI, hi: Math.PI, q0: [0, b.qy, 0, b.qw], friction: Q.rub });
    if (k === 2 && arm) this.stick?.(arm.b, b, Infinity, [b.x, b.y, b.z], true);
    if (k === 3 && arm) this.tie?.({ a: arm.b, pa: [Q.inset - e, -Q.arm[1] / 2, 0], b, pb: [0, Q.sack[1] / 2, 0], len: Q.rope });
    return { b, out };
  }

  /**
   * Part k of the rockslide named (ix, iz) (see SLIDE), or null: its wedge log laid level across the fall line on the
   * land and pinned there (a hinge with no play), or stone k resting on the slope above it.
   */
  private slidePart(ix: number, iz: number, out: boolean): Known | null {
    const S = SLIDE, cx = cellOf(S, ix), cz = Math.floor(iz / 8), n = iz - 8 * cz, k = n & 3, seed = this.seed;
    const camp = n < 4 ? campInCell(cx, cz, seed) : spawnCamp(seed);
    if (k > S.stones || !camp || Math.floor(camp.x / FOE.campCell) !== cx || Math.floor(camp.z / FOE.campCell) !== cz) return null;
    const s = slideOf(camp, seed);
    if (!s) return null;
    const ax = -s.dz, az = s.dx, rnd = Math.floor(hash01(ix, iz, seed + 23002) * 2 ** 32);
    if (k === 0) {
      // (a cylinder about its own y, turned a quarter about y × along onto the way along it)
      const b = looseBody(PROP_TIER, ix, iz, LOG, S.prop, rnd, (2 * S.log[1]) / S.prop, S.log[0] / S.prop, (2 * S.log[1]) / S.prop), h = Math.SQRT1_2;
      b.qx = az * h; b.qy = 0; b.qz = -ax * h; b.qw = h;
      b.x = s.x; b.y = s.land + S.log[1]; b.z = s.z;
      movedRock(b);
      this.pin?.(b, { x: b.x, y: b.y, z: b.z, ax: 0, ay: 1, az: 0, lo: -0.001, hi: 0.001, q0: [b.qx, b.qy, b.qz, b.qw] });
      return { b, out };
    }
    // (its ball resting on the slope `gap` off it and `gap` off the log: a m back from the log's line, where a ball whose
    // middle is r·√(1+s²) over a plane falling s is r + r_log + gap from the log's middle)
    const { r, at } = SLIDE_BALL, [sx, sy, sz] = S.shape, o = (k - (S.stones + 1) / 2) * S.apart, t = 2 * Math.PI * hash01(ix, iz, seed + 23001);
    const q = Math.hypot(1, s.slope), K = r * q - S.log[1], D = r + S.log[1] + S.gap, back = (-s.slope * K + Math.sqrt((s.slope * K) ** 2 - q * q * (K * K - D * D))) / (q * q);
    const b = looseBody(PROP_TIER, ix, iz, ROCK_KINDS.indexOf(S.rock), S.stone, rnd, sx, sy, sz);
    b.x = s.x + ax * o - s.dx * back; b.z = s.z + az * o - s.dz * back; b.y = elevation(b.x, b.z, seed, 0) + r * q + S.gap - at;
    b.qy = Math.sin(t / 2); b.qw = Math.cos(t / 2);
    movedRock(b);
    return { b, out };
  }

  /** The hanging cage named (ix, iz) (see CAGE), or null: plumb under its hook, turned as its ruin is, on its chain. */
  private cage(ix: number, iz: number, out: boolean): Known | null {
    const C = CAGE, s = siteInCell(cellOf(C, ix), iz, this.seed), c = s && cageOf(s);
    if (!c) return null;
    const b = looseBody(PROP_TIER, ix, iz, CAGE_KIND, C.prop, Math.floor(hash01(ix, iz, this.seed + 23002) * 2 ** 32), C.size[0] / C.prop, C.size[1] / C.prop, C.size[2] / C.prop);
    b.qy = Math.sin(c.yaw / 2); b.qw = Math.cos(c.yaw / 2);
    b.x = c.x; b.y = c.top + C.low + C.size[1] / 2; b.z = c.z;
    movedRock(b);
    this.tie?.({ a: null, pa: [c.x, c.under, c.z], b, pb: [0, C.size[1] / 2, 0], len: c.len, chain: true });
    return { b, out };
  }

  /** The rocking stone named (ix, iz) (see LOGAN), or null: upright over its summit, its foot's bottom `lift` over the land. */
  private loganStone(ix: number, iz: number, out: boolean): Known | null {
    const s = this.loganSite(cellOf(LOGAN, ix), iz);
    if (!s) return null;
    const b = looseBody(PROP_TIER, ix, iz, LOGAN_KIND, s.size, Math.floor(hash01(ix, iz, this.seed + 23002) * 2 ** 32)), t = 2 * Math.PI * hash01(ix, iz, this.seed + 23001);
    b.x = s.x; b.y = s.land + LOGAN.lift - (LOGAN_FOOT.y - LOGAN_FOOT.r) * s.size; b.z = s.z;
    b.qy = Math.sin(t / 2); b.qw = Math.cos(t / 2);
    movedRock(b);
    return { b, out };
  }

  /** Part k of the raft (or sail raft: see SAIL) named (ix, iz) (see RAFT), or null: a log lashed to the one before it, or the stake, its rope tied to the bank's log; a sail raft's mast, or its sail. */
  private raftPart(ix: number, iz: number, out: boolean): Known | null {
    const R = RAFT, sails = ix >= SAIL.from, cz = Math.floor(iz / 8), k = iz - 8 * cz, [L, D] = R.log;
    const s = sails ? this.sailSite(cellOf(SAIL, ix), cz) : this.raftSite(cellOf(R, ix), cz);
    if (!s || k > R.logs + (sails ? 2 : 0)) return null;
    // (the parts before it first: each log is lashed to the one before, the stake's rope tied to the last)
    const prev = k > 0 ? this.make(ix, iz - 1, out) : null, seed = Math.floor(hash01(ix, iz, this.seed + 23002) * 2 ** 32);
    const key = ix + ',' + cz, raft = this.rafts.get(key) ?? { logs: [], mooring: null, sx: s.sx, sz: s.sz, mast: null, sail: null };
    this.rafts.set(key, raft);
    if (k > R.logs) {
      const S = SAIL, deck = s.water + D / 2;
      if (k === R.logs + 1) {
        // (the mast upright on the middle log, lashed to it)
        const [t, H] = S.mast, mid = this.make(ix, cz * 8 + 2, out)!, b = looseBody(PROP_TIER, ix, iz, LOG, R.size, seed, t / R.size, H / R.size, t / R.size);
        b.x = s.x; b.y = deck + S.gap + H / 2; b.z = s.z;
        movedRock(b);
        raft.mast = b;
        this.raftOf.set(b, raft);
        this.stick?.(mid.b, b, R.lash, [b.x, deck, b.z], true);
        return { b, out };
      }
      // (the sail before the mast, square to the wind (its own z downwind), lashed to it)
      const [w, h, t] = S.cloth, wl = Math.hypot(WIND.x, WIND.z), nx = WIND.x / wl, nz = WIND.z / wl, off = S.mast[0] / 2 + t / 2 + S.gap, yaw = Math.atan2(nx, nz);
      const b = looseBody(PROP_TIER, ix, iz, CANVAS, R.size, seed, w / R.size, h / R.size, t / R.size);
      b.x = s.x + nx * off; b.y = deck + S.foot + h / 2; b.z = s.z + nz * off;
      b.qy = Math.sin(yaw / 2); b.qw = Math.cos(yaw / 2);
      movedRock(b);
      raft.sail = b;
      this.raftOf.set(b, raft);
      if (prev) this.stick?.(prev.b, b, R.lash, [b.x, b.y, b.z], true);
      return { b, out };
    }
    if (k === R.logs) {
      const [w, h, t] = R.stake, b = looseBody(PROP_TIER, ix, iz, 8, R.size, seed, w / R.size, h / R.size, t / R.size);
      [b.x, b.y, b.z] = s.stake;
      movedRock(b);
      // (pinned where it stands, a hinge with no play, as a zipline's post)
      this.pin?.(b, { x: b.x, y: b.y, z: b.z, ax: 0, ay: 1, az: 0, lo: -0.001, hi: 0.001, q0: [0, 0, 0, 1] });
      if (prev) {
        // (from the stake's top to the top of the bank log's upstream end: its own −x is up, −y up the river)
        const pa = [0, h / 2 - 0.05, 0] as const, pb = [-D / 2, -(L / 2 - 0.15), 0] as const, [ax, ay, az] = turned(b, pa), [bx, by, bz] = turned(prev.b, pb);
        raft.mooring = { a: b, pa, b: prev.b, pb, len: Math.hypot(bx - ax, by - ay, bz - az) + R.slack };
        this.tie?.(raft.mooring);
      }
      return { b, out, at: [b.x, b.z] };
    }
    const b = looseBody(PROP_TIER, ix, iz, LOG, R.size, seed, D / R.size, L / R.size, D / R.size), c = (k - (R.logs - 1) / 2) * (D + R.gap);
    b.x = s.x + s.sx * c; b.y = s.water; b.z = s.z + s.sz * c;
    lying(b, s.fx, s.fz);
    movedRock(b);
    raft.logs[k] = b;
    this.raftOf.set(b, raft);
    if (prev) this.stick?.(prev.b, b, R.lash, [(prev.b.x + b.x) / 2, b.y, (prev.b.z + b.z) / 2], true);
    return { b, out };
  }

  /** Part k of the watchtower named (ix, iz) (see TOWER), or null; its lashings to the parts before it told of. */
  private towerPiece(ix: number, iz: number, out: boolean): Known | null {
    const T = TOWER, cz = Math.floor(iz / 32), r = iz - 32 * cz, k = r & 15, s = this.towerAt(ix - T.from - 32768, cz, r >= 16);
    if (!s || k > 12) return null;
    const p = towerPart(s, k);
    const b = looseBody(PROP_TIER, ix, iz, 8, T.size, Math.floor(hash01(ix, iz, this.seed + 23002) * 2 ** 32), p.w / T.size, p.h / T.size, p.t / T.size);
    b.x = p.x; b.y = p.y; b.z = p.z; [b.qx, b.qy, b.qz, b.qw] = p.q;
    movedRock(b);
    this.stands.set(b, [s.x, s.z, T.reach]);
    // (each lashed where it meets post i: the floor on the post's axis, a rail or brace at its end there)
    for (const [i, j] of LASHINGS) if (j === k) {
      const o = this.make(ix, iz - k + i, out);
      if (!o) continue;
      const [px, , pz] = s.posts[i], e1 = turned(b, [p.w / 2, 0, 0]), e2 = turned(b, [-p.w / 2, 0, 0]);
      this.stick?.(o.b, b, T.lash, k === 4 ? [px, s.deck, pz] : Math.hypot(e1[0] - px, e1[2] - pz) < Math.hypot(e2[0] - px, e2[2] - pz) ? e1 : e2);
    }
    return { b, out, at: [s.x, s.z] };
  }

  /** The log of the log trap of the ruin in cell (ix − TRAP.from − 32768, iz), held back where it hangs from its two ropes and its catch rope; or null. */
  private trapLog(ix: number, iz: number, out: boolean): Known | null {
    const T = TRAP, s = siteInCell(ix - T.from - 32768, iz, this.seed), t = s && trapOf(s);
    if (!t) return null;
    const h = T.thick / 2, lv = t.len * Math.sin(t.tilt), cs = Math.cos(t.yaw), sn = Math.sin(t.yaw), e = t.long / 2 - T.inset;
    const b = looseBody(PROP_TIER, ix, iz, 8, T.size, Math.floor(hash01(ix, iz, this.seed + 23002) * 2 ** 32), t.long / T.size, T.thick / T.size, T.thick / T.size);
    b.x = t.x + t.nx * lv; b.y = t.under - t.len * Math.cos(t.tilt) - h; b.z = t.z + t.nz * lv;
    b.qy = Math.sin(t.yaw / 2); b.qw = Math.cos(t.yaw / 2);
    movedRock(b);
    // (each end from the lintel's underside straight over it when hanging; the catch rope from its inner face, its own ±z)
    for (const k of [-1, 1]) this.tie?.({ a: null, pa: [t.x + cs * k * e, t.under, t.z - sn * k * e], b, pb: [k * e, h, 0], len: t.len });
    const pb: [number, number, number] = [0, 0, h * Math.round(t.nx * sn + t.nz * cs)], [qx, qy, qz] = turned(b, pb);
    const r: Rope = { a: null, pa: t.stake, b, pb, len: Math.hypot(t.stake[0] - qx, t.stake[1] - qy, t.stake[2] - qz) };
    this.tie?.(r);
    this.trap?.(b, r, t);
    return { b, out };
  }

  /** A rope from pa of a (null: the world) to pb of b, as long as it is between them now, across gap `gap` of its bridge. */
  private tied(a: RockBody | null, pa: readonly [number, number, number], b: RockBody, pb: readonly [number, number, number], gap: number): void {
    const [x1, y1, z1] = a ? turned(a, pa) : pa, [x2, y2, z2] = turned(b, pb);
    this.tie?.({ a, pa, b, pb, len: Math.hypot(x2 - x1, y2 - y1, z2 - z1), strength: ROPE.strength, gaps: [gap, gap] });
  }
}

/** Where plank k of span s lies: on a sag curve from bank to bank, yawed so its own x runs along the span (its own z,
 * across, is then (−uz, ux)) and pitched to the curve's slope there, so its ties lie on the curve (flat planks make a stair
 * whose ropes hold slack that sags far once let go). */
function laid(s: Span, k: number): { x: number; y: number; z: number; qx: number; qy: number; qz: number; qw: number } {
  const dx = s.bx - s.ax, dz = s.bz - s.az, L = Math.hypot(dx, dz), t = (k + 0.5) / s.n;
  const yaw = Math.atan2(-dz / L, dx / L), pitch = Math.atan(((s.by - s.ay) - 4 * s.sag * (1 - 2 * t)) / L);
  const sy = Math.sin(yaw / 2), cy = Math.cos(yaw / 2), sp = Math.sin(pitch / 2), cp = Math.cos(pitch / 2);
  return { x: s.ax + t * dx, y: s.ay + t * (s.by - s.ay) - 4 * s.sag * t * (1 - t) - ROPE.plank[1] / 2, z: s.az + t * dz, qx: sy * sp, qy: sy * cp, qz: cy * sp, qw: cy * cp };
}

/** The rope bridge of cell (cx, cz) (see ROPE): its banks' ends and planks, or null. */
function spanAt(cx: number, cz: number, seed: number): Span | null {
  const R = ROPE, wheel = wheelAt(cx, cz, seed);
  let found: Span | null = null;
  for (let i = 0; i < R.grid * R.grid && !found; i++) {
    const x = (cx + ((i % R.grid) + 0.5) / R.grid) * R.cell, z = (cz + (Math.floor(i / R.grid) + 0.5) / R.grid) * R.cell;
    const [land, water] = surfaceAt(x, z, seed, SURF);
    if (water <= land || lastIce() || lastLava() > 0) continue;
    const [fx, fz, speed] = lastFlow();
    if (speed < R.flow) continue;
    // (out across the flow each way to the first land `bank` over this water: its distance, or −1)
    const bank = (dx: number, dz: number) => {
      for (let d = 0.25; d <= R.span[1]; d += 0.25) if (surfaceAt(x + dx * d, z + dz * d, seed, SURF)[0] >= water + R.bank) return d;
      return -1;
    };
    const da = bank(-fz, fx), db = bank(fz, -fx);
    if (da < 0 || db < 0 || da + db < R.span[0] || da + db > R.span[1]) continue;
    const ax = x - fz * da, az = z + fx * da, bx = x + fz * db, bz = z - fx * db;
    // (not through the cell's water wheel: its rim clear of the planks by `clear`)
    if (wheel && segDist(wheel.x, wheel.z, ax, az, bx, bz) < WHEEL.r + R.plank[2] / 2 + R.clear) continue;
    const ay = elevation(ax, az, seed, 0) + R.lift, by = elevation(bx, bz, seed, 0) + R.lift;
    const sag = Math.min(R.sag * (da + db), Math.min(ay, by) - R.plank[1] - water - R.clear);
    if (Math.abs(ay - by) > R.even || sag < R.taut) continue;
    found = { ax, ay, az, bx, by, bz, n: Math.round((da + db) / R.pitch), sag };
  }
  return found;
}
/** Where the water wheel of cell (cx, cz) turns: the first place of its look where a river flows deep enough, or null. */
function wheelAt(cx: number, cz: number, seed: number): { x: number; z: number; water: number; fx: number; fz: number } | null {
  const W = WHEEL, foot = W.dip + W.bed;
  for (let i = 0; i < W.grid * W.grid; i++) {
    const x = (cx + ((i % W.grid) + 0.5) / W.grid) * W.cell, z = (cz + (Math.floor(i / W.grid) + 0.5) / W.grid) * W.cell;
    const [land, water] = surfaceAt(x, z, seed, SURF);
    if (water - land < foot || lastIce() || lastLava() > 0) continue;
    const [fx, fz, speed] = lastFlow();
    if (speed < W.flow) continue;
    // (as deep under its rims, up and down the river: no bank in its way)
    const deep = (k: number) => { const [l, w] = surfaceAt(x + fx * k, z + fz * k, seed, SURF); return w - l >= foot && w > water - 0.1; };
    if (!deep(W.r) || !deep(-W.r)) continue;
    return { x, z, water, fx, fz };
  }
  return null;
}
/**
 * Where the lift of the wheel at `w` stands: the drum's middle (dx, dy, dz) and the platform's (px, py, pz), on the
 * wheel's axle at the nearer bank it reaches within LIFT.reach m, both on dry, gentle land; or null.
 */
function liftAt(w: { x: number; z: number; water: number; fx: number; fz: number }, seed: number): { dx: number; dy: number; dz: number; px: number; py: number; pz: number } | null {
  const L = LIFT, ax = -w.fz, az = w.fx, [along, thick, across] = L.deck;
  const dry = (x: number, z: number) => elevation(x, z, seed, 0) >= Math.max(w.water, waterLevel(x, z, seed)) + L.bank && slope(x, z, seed) < 0.5;
  // (the highest land under a box of half sizes (hu along the axle, hv across it) at (x, z))
  const under = (x: number, z: number, hu: number, hv: number) => {
    let top = -Infinity;
    for (const [a, c] of [[-1, -1], [-1, 1], [1, -1], [1, 1], [0, 0]]) top = Math.max(top, elevation(x + ax * a * hu - az * c * hv, z + az * a * hu + ax * c * hv, seed, 0));
    return top;
  };
  for (let k = WHEEL.wide / 2 + 0.5; k <= L.reach; k += 0.5) for (const side of [1, -1]) {
    const u = side * k, d = u + side * L.wide / 2, p = d + side * (L.wide / 2 + L.gap + along / 2);
    const dx = w.x + ax * d, dz = w.z + az * d, px = w.x + ax * p, pz = w.z + az * p;
    if (!dry(w.x + ax * u, w.z + az * u) || !dry(dx, dz) || !dry(px, pz)) continue;
    return { dx, dy: under(dx, dz, L.wide / 2, L.r) + L.r + L.clear, dz, px, py: under(px, pz, along / 2, across / 2) + thick / 2 + 0.01, pz };
  }
  return null;
}
/** How far (x, z) is from the segment a–b on the ground. */
function segDist(x: number, z: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax, dz = bz - az, t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
  return Math.hypot(x - ax - t * dx, z - az - t * dz);
}
const dist = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Ruin s's gate: the standing front pillars side by side nearest its middle, (ua, ub) their u, v their row's and (ta, tb) the heights of their tops; or null. */
export function gateGap(s: RuinSite): { ua: number; ub: number; v: number; ta: number; tb: number } | null {
  const yaw = s.boxes[0].yaw, cs = Math.cos(yaw), sn = Math.sin(yaw);
  // (its pillars are its only 0.6 m-square boxes; the front row is at −v; broken ones are at most 4 m, whole ones 6–9)
  const row: Array<{ u: number; v: number; up: boolean; top: number }> = [];
  for (const p of s.boxes) {
    if (p.hx !== 0.6 || p.hz !== 0.6) continue;
    const dx = p.x - s.x, dz = p.z - s.z, v = sn * dx + cs * dz;
    if (v < 0) row.push({ u: cs * dx - sn * dz, v, up: p.hy > 2.5, top: p.y + p.hy });
  }
  row.sort((a, b) => a.u - b.u);
  let i = -1;
  for (let k = 0; k + 1 < row.length; k++) if (row[k].up && row[k + 1].up && (i < 0 || Math.abs(row[k].u + row[k + 1].u) < Math.abs(row[i].u + row[i + 1].u))) i = k;
  return i < 0 ? null : { ua: row[i].u, ub: row[i + 1].u, v: row[i].v, ta: row[i].top, tb: row[i + 1].top };
}
