/**
 * The crates and barrels of the game's camps: which exist, where, and which are in play (free bodies).
 *
 * Four stand a camp's fire at a time (crate, crate, barrel, big crate), 8.5 m out in a row, made from the seed alone so
 * two games make the same ones. They come into play within PROPS.in of the hero, and go out of it when they lie still
 * beyond PROPS.out, where they are left. One missing from play that lies under water sank here: near() never brings it
 * back, but a message from its owner (ofCell) does. One another player says sank (sunk) is gone for good.
 */
import { FOE } from '../constants';
import { campInCell, campsNear, spawnCamp, type Camp } from '../combat/foes';
import { hash01 } from '../noise';
import { addFree, dropRock, freeRocks, looseBody, movedRock, type RockBody } from '../rocks/field';
import { PROP_TIER } from '../rocks/tiers';
import { elevation, slope, surfaceAt, waterLevel } from '../terrainMath';

export const PROPS = { ring: 8.5, in: 96, out: 128 } as const;

/** What object n of a camp is: [kind, size] (crate, crate, barrel, big crate). */
const KIND: ReadonlyArray<readonly [number, number]> = [[8, 0.8], [8, 0.8], [9, 0.9], [8, 1.3]];

type Known = { b: RockBody; out: boolean; gone?: boolean; dropped?: boolean }; // out: taken out by near() (so near() brings it back); gone: sunk, for good; dropped: sank here, only its owner's word brings it back
const SURF: [number, number] = [0, 0];

export class Props {
  private known = new Map<string, Known | null>();
  private camps: Camp[] = [];

  constructor(private seed: number) {}

  /** Once a frame, (x, z) the hero: makes the objects of camps coming into range, brings in those within PROPS.in, takes out those lying still beyond PROPS.out. */
  near(x: number, z: number): void {
    campsNear(x, z, PROPS.in + PROPS.ring, this.seed, this.camps);
    for (const c of this.camps) {
      const ix = Math.floor(c.x / FOE.campCell), cz = Math.floor(c.z / FOE.campCell), n0 = c.key < 0 ? 4 : 0;
      for (let n = n0; n < n0 + 4; n++) this.make(ix, cz * 8 + n, true);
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
}
