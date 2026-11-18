/**
 * The crates and barrels of the game's camps: which exist, where, and which are in play (free bodies).
 *
 * Four stand a camp's fire at a time (crate, crate, barrel, big crate), 8.5 m out in a row, made from the seed alone so
 * two games make the same ones. They come into play within PROPS.in of the hero, and go out of it when they lie still
 * beyond PROPS.out, where they are left. One missing from play that lies under water sank here: near() never brings it
 * back, but a message from its owner (ofCell) does. One another player says sank (sunk) is gone for good.
 */
import { FOE, RUINS } from '../constants';
import { campInCell, campsNear, spawnCamp, type Camp } from '../combat/foes';
import { hash01 } from '../noise';
import { addFree, dropRock, freeRocks, looseBody, movedRock, type RockBody } from '../rocks/field';
import { PROP_TIER } from '../rocks/tiers';
import { ruinSitesNear, siteInCell, type RuinSite } from '../ruins';
import type { Pin } from './joints';
import { elevation, lastFlow, lastIce, lastLava, slope, surfaceAt, waterLevel } from '../terrainMath';

export const PROPS = { ring: 8.5, in: 96, out: 128 } as const;
/**
 * A ruin's gate: two leaves between the standing front pillars side by side nearest its middle, each hinged to the
 * world at its pillar (`gap` m off its face), swinging `swing` rad either way. Named (from + the ruin's cell x, its
 * cell z·2 + 0 or 1). Size 0.9: too big to break, too tall to take, pushed not climbed.
 */
export const GATE = { from: 262144, size: 0.9, tall: 2.8, thick: 0.15, gap: 0.1, swing: 1.5 } as const;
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
 * 0 portcullis or 1 plate), up to DRAW.from. Size 0.9: too big to break or take.
 */
export const PORT = { from: GATE.from + 65536, size: 0.9, tall: 2.8, thick: 0.15, gap: 0.05, lift: 2.4, back: 1.5, share: 0.5 } as const;
export const DRAW = { from: 393216, to: 524288, size: 0.9, deck: [0.2, 3, 2.4], lever: [0.12, 1, 0.12], at: [0.8, -1.8], out: 2.6, drop: [0.8, 1.9], lean: 0.02, past: 0.3, swing: 0.45, drive: 3 } as const;
/**
 * A water wheel: one to a `cell` (m) at most, where a river flows `flow` m/s or more, found on a `grid` × `grid` look
 * over the cell; radius `r`, `wide` across, its foot `dip` under the water and `bed` over the bed (and as clear at
 * its rims, up and down the river). Hinged to the world at its axle, across the flow; its turning eased toward the
 * river's at the middle of its foot at `ease` /s. Named (from + its cell x, its
 * cell z), up to `to` (the conjured).
 */
/**
 * A drawbridge's pressure plate: a slab `wide` × `thick` × `wide` m on the land `at` (u past the platform's −u end, v
 * off the middle) beside where the deck comes down, pinned where it lies; `weight` kg or an actor on it lowers the
 * deck. Only where the land there is dry and gentle. Named (from + the ruin's cell x, its cell z), up to WHEEL.from.
 */
export const PLATE = { from: DRAW.from + 32768, size: 0.9, wide: 0.9, thick: 0.08, at: [1.5, 2.3], weight: 40 } as const;
export const WHEEL = { from: 458752, to: 524288, cell: 256, grid: 8, r: 1.2, wide: 0.4, dip: 0.45, bed: 0.15, flow: 0.4, ease: 0.5 } as const;

/** What object n of a camp is: [kind, size] (crate, crate, barrel, big crate). */
const KIND: ReadonlyArray<readonly [number, number]> = [[8, 0.8], [8, 0.8], [9, 0.9], [8, 1.3]];

type Known = { b: RockBody; out: boolean; gone?: boolean; dropped?: boolean }; // out: taken out by near() (so near() brings it back); gone: sunk, for good; dropped: sank here, only its owner's word brings it back
const SURF: [number, number] = [0, 0];

export class Props {
  private known = new Map<string, Known | null>();
  private camps: Camp[] = [];

  /** `pin`: told of each gate leaf, portcullis, plate, deck, lever and wheel made, to join it to the world. */
  constructor(private seed: number, private pin?: (b: RockBody, p: Pin) => void) {}

  /** Once a frame, (x, z) the hero: makes the objects of camps coming into range, brings in those within PROPS.in, takes out those lying still beyond PROPS.out. */
  near(x: number, z: number): void {
    campsNear(x, z, PROPS.in + PROPS.ring, this.seed, this.camps);
    for (const c of this.camps) {
      const ix = Math.floor(c.x / FOE.campCell), cz = Math.floor(c.z / FOE.campCell), n0 = c.key < 0 ? 4 : 0;
      for (let n = n0; n < n0 + 4; n++) this.make(ix, cz * 8 + n, true);
    }
    for (const r of ruinSitesNear(x, z, PROPS.in + 16, this.seed, 4)) {
      const ix = GATE.from + Math.floor(r.x / RUINS.cell), iz = Math.floor(r.z / RUINS.cell) * 2;
      this.make(ix, iz, true); this.make(ix, iz + 1, true);
      this.make(ix - GATE.from + PORT.from, iz, true); this.make(ix - GATE.from + PORT.from, iz + 1, true);
      const dx = ix - GATE.from + DRAW.from;
      this.make(dx, iz, true); this.make(dx, iz + 1, true);
      this.make(dx - DRAW.from + PLATE.from, iz / 2, true);
    }
    const c = WHEEL.cell, d = PROPS.in + WHEEL.r;
    // shortcut: none west of x = 0 (a negative cell's name would fall among DRAW's), as gates; name them apart if the world goes there
    for (let cx = Math.max(0, Math.floor((x - d) / c)); cx <= Math.floor((x + d) / c); cx++) for (let cz = Math.floor((z - d) / c); cz <= Math.floor((z + d) / c); cz++) this.make(WHEEL.from + cx, cz, true);
    const inPlay = freeRocks();
    // shortcut: every known object is looked at each frame (four a camp visited), upgrade to a grid if a session ever knows thousands.
    for (const k of this.known.values()) {
      if (!k) continue;
      const d = Math.hypot(k.b.x - x, k.b.z - z);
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

  /** The object named (ix, iz), made if this game has not met it, and in play; null if there is none or it sank. */
  ofCell(ix: number, iz: number): RockBody | null {
    const k = this.make(ix, iz, false);
    if (!k || k.gone) return null;
    k.dropped = false;
    addFree(k.b, this.seed);
    k.out = false;
    return k.b;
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
    if (ix >= WHEEL.from) return this.wheel(ix, iz, out);
    if (ix >= PLATE.from) return this.plate(ix, iz, out);
    if (ix >= DRAW.from) return this.bridge(ix, iz, out);
    if (ix >= PORT.from) return this.port(ix, iz, out);
    if (ix >= GATE.from) return this.leaf(ix, iz, out);
    const cz = Math.floor(iz / 8), n = ((iz % 8) + 8) % 8, m = n & 3, seed = this.seed;
    const camp = n < 4 ? campInCell(ix, cz, seed) : spawnCamp(seed);
    if (!camp || Math.floor(camp.x / FOE.campCell) !== ix || Math.floor(camp.z / FOE.campCell) !== cz) return null;
    const a = 2 * Math.PI * hash01(ix, cz, seed + 23000) + (m - 1.5) * 0.22;
    const x = camp.x + Math.cos(a) * PROPS.ring, z = camp.z + Math.sin(a) * PROPS.ring;
    if (elevation(x, z, seed, 0) < waterLevel(x, z, seed) + 0.3 || slope(x, z, seed) > 0.5) return null;
    const [kind, size] = KIND[m];
    const b = looseBody(PROP_TIER, ix, iz, kind, size, Math.floor(hash01(ix, iz, seed + 23002) * 2 ** 32));
    const t = 2 * Math.PI * hash01(ix, iz, seed + 23001);
    b.x = x; b.z = z; b.y = elevation(x, z, seed, 0) + 0.5 * size;
    b.qy = Math.sin(t / 2); b.qw = Math.cos(t / 2);
    movedRock(b);
    return { b, out };
  }

  /** Leaf n (0: at the left pillar, 1: the right) of the gate of the ruin in cell (ix − GATE.from, ⌊iz/2⌋), or null (none, or a portcullis there). */
  private leaf(ix: number, iz: number, out: boolean): Known | null {
    const cx = ix - GATE.from, cz = Math.floor(iz / 2), n = iz - 2 * cz, s = siteInCell(cx, cz, this.seed);
    const g = s && !this.ported(cx, cz) ? gateGap(s) : null;
    if (!s || !g) return null;
    const yaw = s.boxes[0].yaw, cs = Math.cos(yaw), sn = Math.sin(yaw), { ua, ub, v } = g, G = GATE;
    const w = (ub - ua - 1.2 - 2 * G.gap) / 2 - 0.02;
    const post = n === 0 ? ua + 0.6 + G.gap : ub - 0.6 - G.gap, u = n === 0 ? post + w / 2 : post - w / 2;
    const b = looseBody(PROP_TIER, ix, iz, 8, G.size, Math.floor(hash01(ix, iz, this.seed + 23002) * 2 ** 32), w / G.size, G.tall / G.size, G.thick / G.size);
    b.x = s.x + cs * u + sn * v; b.z = s.z - sn * u + cs * v; b.y = s.top + 0.05 + G.tall / 2;
    b.qy = Math.sin(yaw / 2); b.qw = Math.cos(yaw / 2);
    movedRock(b);
    this.pin?.(b, { x: s.x + cs * post + sn * v, y: b.y, z: s.z - sn * post + cs * v, ax: 0, ay: 1, az: 0, lo: -G.swing, hi: G.swing, q0: [0, b.qy, 0, b.qw] });
    return { b, out };
  }

  /** Whether the ruin in cell (cx, cz) has a portcullis in place of its gate's leaves. */
  private ported(cx: number, cz: number): boolean {
    return hash01(cx, cz, this.seed + 23004) < PORT.share;
  }

  /** The portcullis (n 0) or its plate (n 1) of the ruin in cell (ix − PORT.from, ⌊iz/2⌋), or null. */
  private port(ix: number, iz: number, out: boolean): Known | null {
    const cx = ix - PORT.from, cz = Math.floor(iz / 2), n = iz - 2 * cz, s = siteInCell(cx, cz, this.seed);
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
    const cz = Math.floor(iz / 2), n = iz - 2 * cz, s = siteInCell(ix - DRAW.from, cz, this.seed), D = DRAW;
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
    const s = siteInCell(ix - PLATE.from, iz, this.seed), P = PLATE, seed = this.seed;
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
    const W = WHEEL, seed = this.seed, foot = W.dip + W.bed;
    for (let i = 0; i < W.grid * W.grid; i++) {
      const x = (ix - W.from + ((i % W.grid) + 0.5) / W.grid) * W.cell, z = (iz + (Math.floor(i / W.grid) + 0.5) / W.grid) * W.cell;
      const [land, water] = surfaceAt(x, z, seed, SURF);
      if (water - land < foot || lastIce() || lastLava() > 0) continue;
      const [fx, fz, speed] = lastFlow();
      if (speed < W.flow) continue;
      // (as deep under its rims, up and down the river: no bank in its way)
      const deep = (k: number) => { const [l, w] = surfaceAt(x + fx * k, z + fz * k, seed, SURF); return w - l >= foot && w > water - 0.1; };
      if (!deep(W.r) || !deep(-W.r)) continue;
      // (the cylinder's axis is its own y: turned a quarter about y × axle, where the axle (−fz, 0, fx) is across the flow)
      const ax = -fz, az = fx, s = Math.SQRT1_2;
      const b = looseBody(PROP_TIER, ix, iz, 9, 1, Math.floor(hash01(ix, iz, seed + 23002) * 2 ** 32), W.r / 0.4, W.wide, W.r / 0.4);
      b.qx = s * az; b.qy = 0; b.qz = -s * ax; b.qw = s;
      b.x = x; b.z = z; b.y = water - W.dip + W.r;
      movedRock(b);
      this.pin?.(b, { x, y: b.y, z, ax, ay: 0, az, lo: -Math.PI, hi: Math.PI, q0: [b.qx, b.qy, b.qz, b.qw] });
      return { b, out };
    }
    return null;
  }
}

/** Ruin s's gate: the standing front pillars side by side nearest its middle, (ua, ub) their u and v their row's, or null. */
function gateGap(s: RuinSite): { ua: number; ub: number; v: number } | null {
  const yaw = s.boxes[0].yaw, cs = Math.cos(yaw), sn = Math.sin(yaw);
  // (its pillars are its only 0.6 m-square boxes; the front row is at −v; broken ones are at most 4 m, whole ones 6–9)
  const row: Array<{ u: number; v: number; up: boolean }> = [];
  for (const p of s.boxes) {
    if (p.hx !== 0.6 || p.hz !== 0.6) continue;
    const dx = p.x - s.x, dz = p.z - s.z, v = sn * dx + cs * dz;
    if (v < 0) row.push({ u: cs * dx - sn * dz, v, up: p.hy > 2.5 });
  }
  row.sort((a, b) => a.u - b.u);
  let i = -1;
  for (let k = 0; k + 1 < row.length; k++) if (row[k].up && row[k + 1].up && (i < 0 || Math.abs(row[k].u + row[k + 1].u) < Math.abs(row[i].u + row[i + 1].u))) i = k;
  return i < 0 ? null : { ua: row[i].u, ub: row[i + 1].u, v: row[i].v };
}
