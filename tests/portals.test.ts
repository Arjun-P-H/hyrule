import { describe, it, expect } from 'bun:test';
import { Portals, PORTAL_MSG, surfaceY, portalCamera } from '../src/lib/combat/portals';
import { portalFade } from '../src/lib/gpu/portals';
import { clipPlane, facesCamera } from '../src/lib/gpu/portalView';
import { PORTALS, DEFAULT_SEED } from '../src/lib/constants';
import { elevation, waterLevel } from '../src/lib/terrainMath';

const S = DEFAULT_SEED;
const at = (x: number, z: number, yaw = 0, y = 50) => ({ x, y, z, yaw });
const flat = (p: Portals) => p.pairs[0];

describe('portals', () => {
  it('a first veil lasts 30 s, then fades', () => {
    const p = new Portals();
    const pair = p.plant('veil', at(0, 0), 10, S)!;
    expect(pair.expires).toBe(40);
    p.step({ x: 0, z: -5 }, at(0, -5), 39.9, S);
    expect(p.pairs.length).toBe(1);
    p.step({ x: 0, z: -5 }, at(0, -5), 40, S);
    expect(p.pairs.length).toBe(0);
  });
  it('the second veil links the pair and both fade 15 s later', () => {
    const p = new Portals();
    p.plant('veil', at(0, 0), 10, S);
    const pair = p.plant('veil', at(20, 0, 1), 20, S)!;
    expect(p.pairs.length).toBe(1);
    expect(pair.b).not.toBeNull();
    expect(pair.expires).toBe(20 + PORTALS.linked);
    p.step({ x: 0, z: -9 }, at(0, -9), 35, S);
    expect(p.pairs.length).toBe(0);
  });
  it('one pair at a time: planting after the fade starts a new pair', () => {
    const p = new Portals();
    p.plant('veil', at(0, 0), 0, S);
    p.plant('veil', at(5, 0), 1, S);
    expect(p.plant('veil', at(9, 0), 2, S)).toBeNull();
    p.step({ x: 0, z: -9 }, at(0, -9), 100, S);
    const n = p.plant('veil', at(9, 0), 101, S)!;
    expect(n.b).toBeNull();
    expect(n.expires).toBe(131);
  });
  it('walking through a linked veil teleports out of the other, facing kept relative to the portal', () => {
    const p = new Portals();
    p.plant('veil', at(0, 0, 0), 0, S);
    p.plant('veil', at(100, 0, 1.0), 1, S);
    const { a, b } = flat(p);
    const ev = p.step({ x: a.x, z: a.z - 0.3 }, at(a.x, a.z + 0.1, a.yaw + 0.3, a.y), 2, S);
    expect(ev?.t).toBe('teleport');
    if (ev?.t === 'teleport') {
      expect(ev.yaw).toBeCloseTo(b!.yaw + 0.3, 6);
      expect(Math.hypot(ev.x - b!.x, ev.z - b!.z)).toBeLessThan(1.5);
    }
  });
  it('crossing from behind does nothing', () => {
    const p = new Portals();
    p.plant('veil', at(0, 0, 0), 0, S);
    p.plant('veil', at(100, 0, 0), 1, S);
    const { a } = flat(p);
    expect(p.step({ x: a.x, z: a.z + 0.3 }, at(a.x, a.z - 0.1, 0, a.y), 2, S)).toBeNull();
    expect(p.void).toBeNull();
  });
  it('walking into an unlinked veil enters its void with floorY = the hero\'s y', () => {
    const p = new Portals();
    p.plant('veil', at(0, 0, 0, 60), 0, S);
    const a = flat(p).a;
    const ev = p.step({ x: a.x, z: a.z - 0.3 }, at(a.x, a.z + 0.1, 0, a.y), 1, S);
    expect(ev).toEqual({ t: 'enter', kind: 'veil' });
    expect(p.void?.floorY).toBe(a.y);
    expect(p.void?.pair).toBe(flat(p).id);
  });
  it('planting the second veil from inside the void opens it at surfaceY below the hero, links it, and exits through it', () => {
    const p = new Portals();
    p.plant('veil', at(0, 0, 0, 60), 0, S);
    const a = flat(p).a;
    p.step({ x: a.x, z: a.z - 0.3 }, at(a.x, a.z + 0.1, 0, a.y), 1, S);
    const h = at(300, 400, 0.5, a.y);
    const pair = p.plant('veil', h, 5, S)!;
    expect(pair.b!.y).toBe(surfaceY(300, 400, S));
    const ev = p.step({ x: 300, z: 400 }, h, 5.1, S);
    expect(ev).toMatchObject({ t: 'exit', fall: false, x: 300, z: 400, y: surfaceY(300, 400, S) });
    expect(p.void).toBeNull();
  });
  it('walking back out of the first veil from inside the void returns to its real position', () => {
    const p = new Portals();
    p.plant('veil', at(0, 0, 0, 60), 0, S);
    const a = flat(p).a;
    p.step({ x: a.x, z: a.z - 0.3 }, at(a.x, a.z + 0.1, 0, a.y), 1, S);
    const ev = p.step({ x: a.x, z: a.z + 0.3 }, at(a.x, a.z - 0.1, Math.PI, a.y), 2, S);
    expect(ev?.t).toBe('exit');
    if (ev?.t === 'exit') {
      expect(ev.fall).toBe(false);
      expect(Math.hypot(ev.x - a.x, ev.z - a.z)).toBeLessThan(1.5);
    }
    expect(p.void).toBeNull();
  });
  it('when the pair fades with the hero in the veil void, exit at surfaceY + 20 with fall = true', () => {
    const p = new Portals();
    p.plant('veil', at(0, 0, 0, 60), 0, S);
    const a = flat(p).a;
    p.step({ x: a.x, z: a.z - 0.3 }, at(a.x, a.z + 0.1, 0, a.y), 1, S);
    const h = at(70, 80, 1, a.y);
    const ev = p.step({ x: 70, z: 80 }, h, 30, S);
    expect(ev).toMatchObject({ t: 'exit', fall: true, x: 70, z: 80, y: surfaceY(70, 80, S) + PORTALS.fall });
    expect(p.void).toBeNull();
  });
  it('surfaceY is the summit inside a mountain and the water surface over water', () => {
    let hill: [number, number] | null = null, wet: [number, number] | null = null;
    for (let x = -4000; x <= 4000 && !(hill && wet); x += 97)
      for (let z = -4000; z <= 4000; z += 97) {
        const e = elevation(x, z, S, 0), w = waterLevel(x, z, S);
        if (!hill && e > w + 2) hill = [x, z];
        if (!wet && w > e + 1) wet = [x, z];
      }
    expect(hill).not.toBeNull();
    expect(wet).not.toBeNull();
    expect(surfaceY(hill![0], hill![1], S)).toBe(elevation(hill![0], hill![1], S, 0));
    expect(surfaceY(wet![0], wet![1], S)).toBe(waterLevel(wet![0], wet![1], S));
  });
  it('a rift never links: a second press while inside exits where the hero stands, fall = false', () => {
    const p = new Portals();
    p.plant('rift', at(0, 0, 0, 60), 0, S);
    const a = flat(p).a;
    expect(p.step({ x: a.x, z: a.z - 0.3 }, at(a.x, a.z + 0.1, 0, a.y), 1, S)).toEqual({ t: 'enter', kind: 'rift' });
    const h = at(a.x + 3, a.z + 4, 2, 61);
    expect(p.plant('rift', h, 5, S)).toBeNull();
    expect(p.step({ x: a.x, z: a.z }, h, 5.1, S)).toEqual({ t: 'exit', x: h.x, y: h.y, z: h.z, yaw: 2, fall: false });
    expect(flat(p).b).toBeNull();
    expect(p.void).toBeNull();
  });
  it('a rift exits by itself at 30 s, fall = false', () => {
    const p = new Portals();
    p.plant('rift', at(0, 0, 0, 60), 0, S);
    const a = flat(p).a;
    p.step({ x: a.x, z: a.z - 0.3 }, at(a.x, a.z + 0.1, 0, a.y), 1, S);
    const h = at(a.x + 3, a.z + 4, 2, 61);
    expect(p.step({ x: a.x, z: a.z }, h, 30, S)).toEqual({ t: 'exit', x: h.x, y: h.y, z: h.z, yaw: 2, fall: false });
  });
  it('leave() clears the void and this player\'s pair', () => {
    const p = new Portals();
    p.plant('veil', at(0, 0, 0, 60), 0, S);
    const a = flat(p).a;
    p.step({ x: a.x, z: a.z - 0.3 }, at(a.x, a.z + 0.1, 0, a.y), 1, S);
    p.leave();
    expect(p.void).toBeNull();
    expect(p.pairs.length).toBe(0);
    expect(p.outbox.at(-1)![0]).toBe(PORTAL_MSG.fade);
  });
  it('apply() ignores a link for an unknown pair and a plant whose expiry has passed', () => {
    const p = new Portals();
    p.step({ x: 0, z: 0 }, at(0, 0), 100, S);
    p.apply([PORTAL_MSG.link, 999, 1, 2, 3, 0, 150]);
    expect(p.pairs.length).toBe(0);
    p.apply([PORTAL_MSG.plant, 5 << 8, 0, 1, 2, 3, 0, 90]);
    expect(p.pairs.length).toBe(0);
    p.apply([PORTAL_MSG.plant, 5 << 8, 0, 1, 2, 3, 0, 130]);
    expect(p.pairs.length).toBe(1);
    p.apply([PORTAL_MSG.link, 5 << 8, 9, 2, 9, 0, 112]);
    expect(p.pairs[0].b).not.toBeNull();
    expect(p.pairs[0].expires).toBe(112);
  });
  it('crossing an unlinked veil from behind does not enter its void', () => {
    const p = new Portals();
    p.plant('veil', at(0, 0, 0), 0, S);
    const { a } = flat(p);
    expect(p.step({ x: a.x, z: a.z + 0.3 }, at(a.x, a.z - 0.1, 0, a.y), 1, S)).toBeNull();
    expect(p.void).toBeNull();
  });
  it('planting after the own pair ran out (before a step pruned it) starts a new pair', () => {
    const p = new Portals();
    p.plant('veil', at(0, 0), 0, S);
    const n = p.plant('veil', at(9, 0), PORTALS.first + 1, S)!;
    expect(n.b).toBeNull();
    expect(n.expires).toBe(2 * PORTALS.first + 1);
    p.step({ x: 0, z: -9 }, at(0, -9), PORTALS.first + 1, S);
    expect(p.pairs).toEqual([n]);
  });
  it('a rift press inside the own veil void links the veil like a second veil (exit at surfaceY)', () => {
    const p = new Portals();
    p.plant('veil', at(0, 0, 0, 60), 0, S);
    const a = flat(p).a;
    p.step({ x: a.x, z: a.z - 0.3 }, at(a.x, a.z + 0.1, 0, a.y), 1, S);
    const h = at(300, 400, 0.5, a.y);
    p.plant('rift', h, 5, S);
    expect(flat(p).b).not.toBeNull();
    expect(p.step({ x: 300, z: 400 }, h, 5.1, S)).toMatchObject({ t: 'exit', y: surfaceY(300, 400, S) });
  });
  it('apply() drops frames with non-finite numbers and clamps far expiries', () => {
    const p = new Portals();
    p.step({ x: 0, z: 0 }, at(0, 0), 100, S);
    p.apply([PORTAL_MSG.plant, 5 << 8, 0, NaN, 2, 3, 0, 120]);
    p.apply([PORTAL_MSG.plant, 5 << 8, 0, 1, 2, 3, 0, Infinity]);
    expect(p.pairs.length).toBe(0);
    p.apply([PORTAL_MSG.plant, 5 << 8, 0, 1, 2, 3, 0, 1e9]);
    expect(p.pairs[0].expires).toBe(100 + PORTALS.first);
    p.apply([PORTAL_MSG.link, 5 << 8, 9, 2, NaN, 0, 110]);
    expect(p.pairs[0].b).toBeNull();
    p.apply([PORTAL_MSG.link, 5 << 8, 9, 2, 9, 0, 1e9]);
    expect(p.pairs[0].expires).toBe(100 + PORTALS.linked);
  });
  it('apply() ignores a plant that arrives after its fade', () => {
    const p = new Portals();
    p.step({ x: 0, z: 0 }, at(0, 0), 100, S);
    p.apply([PORTAL_MSG.fade, 5 << 8]);
    p.apply([PORTAL_MSG.plant, 5 << 8, 0, 1, 2, 3, 0, 120]);
    expect(p.pairs.length).toBe(0);
  });
});

describe('portalFade', () => {
  it('keeps the standing portal opaque through the link and fades in only the new one', () => {
    // linking restarts the pair's clock: left = PORTALS.linked on the link frame
    expect(portalFade(PORTALS.linked, true, false)).toBe(1);
    expect(portalFade(PORTALS.linked, true, true)).toBe(0);
    expect(portalFade(PORTALS.linked - 0.2, true, true)).toBeCloseTo(0.5);
    expect(portalFade(PORTALS.linked - 1, true, true)).toBe(1);
  });
  it('fades a fresh portal in over 0.4 s and every portal out over its last second', () => {
    expect(portalFade(PORTALS.first, false, false)).toBe(0);
    expect(portalFade(PORTALS.first - 0.4, false, false)).toBeCloseTo(1);
    expect(portalFade(0.5, false, false)).toBe(0.5);
    expect(portalFade(0.5, true, false)).toBe(0.5);
    expect(portalFade(0, true, true)).toBe(0);
  });
});

describe('portalCamera', () => {
  it('portalCamera mirrors the camera through the pair', () => {
    const near = { x: 10, y: 50, z: 20, yaw: 0.3 }, far = { x: 310, y: 80, z: -40, yaw: 2.1 };
    // 3 m in front of near (its entry side, -normal), facing it
    const cam = { x: near.x - 3 * Math.sin(near.yaw), y: near.y + 1.6, z: near.z - 3 * Math.cos(near.yaw), yaw: near.yaw };
    const c = portalCamera(cam, near, far);
    // → 3 m behind far, facing out through it
    expect(c.x).toBeCloseTo(far.x - 3 * Math.sin(far.yaw), 9);
    expect(c.y).toBeCloseTo(far.y + 1.6, 9);
    expect(c.z).toBeCloseTo(far.z - 3 * Math.cos(far.yaw), 9);
    expect(c.yaw).toBeCloseTo(far.yaw, 9);
    // a yaw offset and a sideways step carry through, turned with the pair
    const side = { x: cam.x + Math.cos(near.yaw), y: cam.y, z: cam.z - Math.sin(near.yaw), yaw: near.yaw + 0.4 };
    const s = portalCamera(side, near, far);
    expect(s.yaw).toBeCloseTo(far.yaw + 0.4, 9);
    expect(s.x).toBeCloseTo(c.x + Math.cos(far.yaw), 9);
    expect(s.z).toBeCloseTo(c.z - Math.sin(far.yaw), 9);
  });
});

describe('portal view', () => {
  const near = { x: 10, y: 50, z: 20, yaw: 0.3 }, far = { x: 310, y: 80, z: -40, yaw: 2.1 };
  it('faces a camera on the entry side only', () => {
    expect(facesCamera(near, near.x - 3 * Math.sin(near.yaw), near.z - 3 * Math.cos(near.yaw))).toBe(true);
    expect(facesCamera(near, near.x + 3 * Math.sin(near.yaw), near.z + 3 * Math.cos(near.yaw))).toBe(false);
  });
  it('clips what lies between the view camera and the far portal, keeps what lies past it', () => {
    const cam = portalCamera({ x: near.x - 3 * Math.sin(near.yaw), y: 52, z: near.z - 3 * Math.cos(near.yaw), yaw: near.yaw }, near, far);
    const m = new Float32Array(20);
    clipPlane(far, cam.x, cam.z, m);
    const side = (d: number) => { // a point d m along the far portal's normal from it, camera-relative
      const rx = far.x + d * Math.sin(far.yaw) - cam.x, rz = far.z + d * Math.cos(far.yaw) - cam.z;
      return m[16] * rx + m[17] * rz + m[18];
    };
    expect(side(-1.5)).toBeLessThan(0); // between the camera (3 m behind) and the portal: clipped
    expect(side(5)).toBeGreaterThan(0);  // past it: kept
    expect(side(0)).toBeCloseTo(0, 4);
  });
});
