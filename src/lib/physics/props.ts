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
import { ruinSitesNear, siteInCell } from '../ruins';
import type { Pin } from './joints';
import { elevation, slope, surfaceAt, waterLevel } from '../terrainMath';

export const PROPS = { ring: 8.5, in: 96, out: 128 } as const;
/**
 * A ruin's gate: two leaves between the standing front pillars side by side nearest its middle, each hinged to the
 * world at its pillar (`gap` m off its face), swinging `swing` rad either way. Named (from + the ruin's cell x, its
 * cell z·2 + 0 or 1). Size 0.9: too big to break, too tall to take, pushed not climbed.
 */
export const GATE = { from: 262144, size: 0.9, tall: 2.8, thick: 0.15, gap: 0.1, swing: 1.5 } as const;

/** What object n of a camp is: [kind, size] (crate, crate, barrel, big crate). */
const KIND: ReadonlyArray<readonly [number, number]> = [[8, 0.8], [8, 0.8], [9, 0.9], [8, 1.3]];

type Known = { b: RockBody; out: boolean; gone?: boolean; dropped?: boolean }; // out: taken out by near() (so near() brings it back); gone: sunk, for good; dropped: sank here, only its owner's word brings it back
const SURF: [number, number] = [0, 0];

export class Props {
  private known = new Map<string, Known | null>();
  private camps: Camp[] = [];

  /** `pin`: told of each gate leaf made, to hinge it to the world. */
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
    }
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

  /** Leaf n (0: at the left pillar, 1: the right) of the gate of the ruin in cell (ix − GATE.from, ⌊iz/2⌋), or null. */
  private leaf(ix: number, iz: number, out: boolean): Known | null {
    const cz = Math.floor(iz / 2), n = iz - 2 * cz, s = siteInCell(ix - GATE.from, cz, this.seed);
    if (!s) return null;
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
    if (i < 0) return null;
    const ua = row[i].u, ub = row[i + 1].u, v = row[i].v, G = GATE;
    const w = (ub - ua - 1.2 - 2 * G.gap) / 2 - 0.02;
    const post = n === 0 ? ua + 0.6 + G.gap : ub - 0.6 - G.gap, u = n === 0 ? post + w / 2 : post - w / 2;
    const b = looseBody(PROP_TIER, ix, iz, 8, G.size, Math.floor(hash01(ix, iz, this.seed + 23002) * 2 ** 32), w / G.size, G.tall / G.size, G.thick / G.size);
    b.x = s.x + cs * u + sn * v; b.z = s.z - sn * u + cs * v; b.y = s.top + 0.05 + G.tall / 2;
    b.qy = Math.sin(yaw / 2); b.qw = Math.cos(yaw / 2);
    movedRock(b);
    this.pin?.(b, { x: s.x + cs * post + sn * v, y: b.y, z: s.z - sn * post + cs * v, ax: 0, ay: 1, az: 0, lo: -G.swing, hi: G.swing, q0: [0, b.qy, 0, b.qw] });
    return { b, out };
  }
}
