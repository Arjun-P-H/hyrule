import { PORTALS } from '../constants';
import { elevation, waterLevel } from '../terrainMath';

type PortalKind = 'veil' | 'rift';
export type Portal = { x: number; y: number; z: number; yaw: number };
export type Pair = {
  id: number;            // unique on the network: (owner peer hash << 8) | counter
  kind: PortalKind;
  owner: string;         // '' = this player, else the owner's peer hash (String(id >>> 8))
  a: Portal; b: Portal | null;
  expires: number;       // world clock seconds
};
type VoidState = { pair: number; kind: PortalKind; floorY: number; until: number } | null;
type PortalEvent =
  | { t: 'teleport'; x: number; y: number; z: number; yaw: number }
  | { t: 'enter'; kind: PortalKind }
  | { t: 'exit'; x: number; y: number; z: number; yaw: number; fall: boolean };

export const PORTAL_MSG = { plant: 20, link: 21, fade: 22 } as const;

type Hero = { x: number; y: number; z: number; yaw: number };

/** Where a void exit stands: the summit inside a mountain, the water surface over water. */
export function surfaceY(x: number, z: number, seed: number): number {
  return Math.max(elevation(x, z, seed, 0), waterLevel(x, z, seed));
}

/**
 * Did the segment prev → now pass portal `p` (normal = (sin yaw, cos yaw)) within its frame?
 * +1: walked along the normal (entered from the front side), -1: against it, 0: no crossing.
 */
function crossing(p: Portal, prev: { x: number; z: number }, h: Hero, checkY: boolean): number {
  const nx = Math.sin(p.yaw), nz = Math.cos(p.yaw);
  const d0 = (prev.x - p.x) * nx + (prev.z - p.z) * nz;
  const d1 = (h.x - p.x) * nx + (h.z - p.z) * nz;
  if ((d0 < 0) === (d1 < 0)) return 0;
  const t = d0 / (d0 - d1);
  const cx = prev.x + (h.x - prev.x) * t - p.x, cz = prev.z + (h.z - prev.z) * t - p.z;
  if (Math.abs(cx * nz - cz * nx) > PORTALS.halfWidth) return 0;
  if (checkY && (h.y < p.y - 0.5 || h.y > p.y + PORTALS.height)) return 0;
  return d0 < 0 ? 1 : -1;
}

/**
 * Where the camera sees from through `near` into `far` (the live view, gpu/portalView.ts): far · inverse(near) · cam,
 * the same map a teleport makes (identity in each portal's own frame, the yaw turned by far.yaw − near.yaw).
 */
export function portalCamera(cam: Hero, near: Portal, far: Portal): Hero {
  const d = far.yaw - near.yaw, c = Math.cos(d), s = Math.sin(d);
  const x = cam.x - near.x, z = cam.z - near.z;
  return { x: far.x + x * c + z * s, y: cam.y - near.y + far.y, z: far.z - x * s + z * c, yaw: cam.yaw + d };
}

/** Exit just past portal `p`, `ahead` of the frame so the next step does not re-cross it. */
const beyond = (p: Portal, yaw: number, side: 1 | -1): PortalEvent =>
  ({ t: 'exit', x: p.x + Math.sin(p.yaw) * 0.6 * side, y: p.y, z: p.z + Math.cos(p.yaw) * 0.6 * side, yaw, fall: false });

export class Portals {
  pairs: Pair[] = [];
  void: VoidState = null;
  /** Outgoing PORTAL_MSG frames; the world drains it. */
  outbox: number[][] = [];
  private pending: PortalEvent | null = null;
  private now = 0;
  private counter = 0;
  /** Recently faded remote ids: a plant that arrives after its fade stays dead. */
  private faded: number[] = [];

  constructor(private readonly peerHash = 0) {}

  /** This player's live pair. */
  own(): Pair | undefined { return this.pairs.find((p) => p.owner === '' && this.now < p.expires); }

  plant(kind: PortalKind, hero: Hero, now: number, seed: number): Pair | null {
    this.now = now;
    const mine = this.own();
    const v = this.void;
    if (v) {
      if (!mine || v.pair !== mine.id) return null; // someone else's void: no planting
      if (mine.kind === 'rift') {
        this.pending = { t: 'exit', x: hero.x, y: hero.y, z: hero.z, yaw: hero.yaw, fall: false };
        this.void = null;
        return null;
      }
      if (mine.b) return null;
      const y = surfaceY(hero.x, hero.z, seed);
      this.link(mine, { x: hero.x, y, z: hero.z, yaw: hero.yaw }, now);
      this.pending = { t: 'exit', x: hero.x, y, z: hero.z, yaw: hero.yaw, fall: false };
      this.void = null;
      return mine;
    }
    if (mine && !(kind === 'veil' && mine.kind === 'veil' && !mine.b)) return null;
    const x = hero.x + Math.sin(hero.yaw) * PORTALS.ahead, z = hero.z + Math.cos(hero.yaw) * PORTALS.ahead;
    const portal = { x, y: surfaceY(x, z, seed), z, yaw: hero.yaw };
    if (mine) { this.link(mine, portal, now); return mine; }
    const pair: Pair = {
      id: ((this.peerHash << 8) | (this.counter++ & 255)) >>> 0, kind, owner: '', a: portal, b: null, expires: now + PORTALS.first,
    };
    this.pairs.push(pair);
    this.outbox.push([PORTAL_MSG.plant, pair.id, kind === 'rift' ? 1 : 0, portal.x, portal.y, portal.z, portal.yaw, pair.expires]);
    return pair;
  }

  private link(pair: Pair, b: Portal, now: number): void {
    pair.b = b;
    pair.expires = now + PORTALS.linked;
    this.outbox.push([PORTAL_MSG.link, pair.id, b.x, b.y, b.z, b.yaw, pair.expires]);
  }

  step(prev: { x: number; z: number }, hero: Hero, now: number, seed: number): PortalEvent | null {
    this.now = now;
    for (const p of this.pairs) {
      if (now < p.expires) continue;
      if (p.owner === '') this.outbox.push([PORTAL_MSG.fade, p.id]);
    }
    this.pairs = this.pairs.filter((p) => now < p.expires);
    const pending = this.pending;
    if (pending) { this.pending = null; return pending; }

    const v = this.void;
    if (v) {
      const pair = this.pairs.find((p) => p.id === v.pair);
      if (!pair) {
        this.void = null;
        return v.kind === 'rift'
          ? { t: 'exit', x: hero.x, y: hero.y, z: hero.z, yaw: hero.yaw, fall: false }
          : { t: 'exit', x: hero.x, y: surfaceY(hero.x, hero.z, seed) + PORTALS.fall, z: hero.z, yaw: hero.yaw, fall: true };
      }
      if (crossing(pair.a, prev, hero, false) < 0) { // walked back out through the first portal
        this.void = null;
        return beyond(pair.a, hero.yaw, -1);
      }
      return null;
    }
    for (const p of this.pairs) {
      const ca = crossing(p.a, prev, hero, true);
      if (ca > 0 && !p.b) {
        this.void = { pair: p.id, kind: p.kind, floorY: hero.y, until: p.expires };
        return { t: 'enter', kind: p.kind };
      }
      if (!p.b) continue;
      const cb = crossing(p.b, prev, hero, true);
      const [from, to] = ca > 0 ? [p.a, p.b] : cb > 0 ? [p.b, p.a] : [null, null];
      if (from && to) {
        const e = beyond(to, to.yaw + (hero.yaw - from.yaw), 1);
        return e.t === 'exit' ? { t: 'teleport', x: e.x, y: e.y, z: e.z, yaw: e.yaw } : null;
      }
    }
    return null;
  }

  leave(): void {
    this.void = null;
    this.pending = null;
    for (const p of this.pairs) if (p.owner === '') this.outbox.push([PORTAL_MSG.fade, p.id]);
    this.pairs = this.pairs.filter((p) => p.owner !== '');
  }

  apply(msg: readonly number[]): void {
    if (msg.length < 2 || !msg.every(Number.isFinite)) return;
    const [type, id] = msg;
    if (type === PORTAL_MSG.plant) {
      if (msg.length < 8 || msg[7] <= this.now || this.faded.includes(id)) return;
      const owner = String(id >>> 8);
      this.pairs = this.pairs.filter((p) => p.owner !== owner);
      const expires = Math.min(msg[7], this.now + PORTALS.first);
      this.pairs.push({ id, kind: msg[2] ? 'rift' : 'veil', owner, a: { x: msg[3], y: msg[4], z: msg[5], yaw: msg[6] }, b: null, expires });
    } else if (type === PORTAL_MSG.link) {
      const p = this.pairs.find((q) => q.id === id);
      if (msg.length < 7 || !p || p.kind !== 'veil' || msg[6] <= this.now) return;
      p.b = { x: msg[2], y: msg[3], z: msg[4], yaw: msg[5] };
      p.expires = Math.min(msg[6], this.now + PORTALS.linked);
      if (this.void?.pair === id) this.void.until = p.expires;
    } else if (type === PORTAL_MSG.fade) {
      this.pairs = this.pairs.filter((p) => p.id !== id);
      this.faded.push(id);
      if (this.faded.length > 64) this.faded.shift();
    }
  }
}
