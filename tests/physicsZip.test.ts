/**
 * Ziplines (docs/PHYSICS.md, "Ziplines"): a trolley on the engine's path joint along a sagging cable, a cable from a
 * high post to a lower one in the land, and the hero hung from its trolley down it.
 */
import { beforeAll, describe, expect, test } from 'bun:test';
import { DEFAULT_SEED as SEED, PLAYER } from '../src/lib/constants';
import { PHYS, PhysicsWorld, loadJolt, type JoltModule } from '../src/lib/physics/world';
import { elevation, waterLevel } from '../src/lib/terrainMath';
import { freeRocks, resetRocks, ropeLines, type RockBody } from '../src/lib/rocks/field';
import { PROP_TIER } from '../src/lib/rocks/tiers';
import { sampleWindow } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';
import { Props, ZIP, cellName } from '../src/lib/physics/props';
import type { Cable, Pin } from '../src/lib/physics/joints';

const DT = PHYS.dt, G = PLAYER.gravity;
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });
const run = (w: PhysicsWorld, n: number) => { for (let i = 0; i < n; i++) w.advance(DT); };
const pose = new Float64Array(13);
/** The cable's height at x, for one from (0, 20, 0) to (40, 10, 0) sagging 2 m. */
const cable = (x: number) => { const t = x / 40; return 20 - 10 * t - 8 * t * (1 - t); };
const E = (x: number, z: number) => elevation(x, z, SEED, 0);

describe('a cable joint', () => {
  test('a trolley slides down a sagging cable and stays on it', () => {
    const w = new PhysicsWorld(J, G), b = w.addBox(0.2, 0.2, 0.2, 0.5, cable(0.5), 0);
    const j = w.joinCable(b, 0, 20, 0, 40, 10, 0, 2);
    run(w, 240);
    const t = w.angle(j);
    expect(t).toBeGreaterThan(0.4);
    w.read(b, pose);
    expect(Math.abs(pose[1] - cable(pose[0]))).toBeLessThan(0.1);
    expect(Math.abs(pose[2])).toBeLessThan(0.05);
    expect(pose[0] / 40).toBeCloseTo(t, 1);
    w.dispose();
  });

  test('it stops at the cable\'s end, not past it', () => {
    const w = new PhysicsWorld(J, G), b = w.addBox(0.2, 0.2, 0.2, 0.5, cable(0.5), 0);
    const j = w.joinCable(b, 0, 20, 0, 40, 10, 0, 2);
    run(w, 900);
    expect(w.angle(j)).toBeLessThanOrEqual(1.0001);
    w.read(b, pose);
    expect(pose[0]).toBeLessThan(40.3);
    w.dispose();
  });

  test('friction holds it where it is', () => {
    const w = new PhysicsWorld(J, G), b = w.addBox(0.2, 0.2, 0.2, 10, cable(10), 0);
    const j = w.joinCable(b, 0, 20, 0, 40, 10, 0, 2, 1e5);
    run(w, 120);
    expect(w.angle(j)).toBeCloseTo(0.25, 2);
    w.dispose();
  });

  test('its motor winds it back up to the start', () => {
    const w = new PhysicsWorld(J, G), b = w.addBox(0.2, 0.2, 0.2, 30, cable(30), 0);
    const j = w.joinCable(b, 0, 20, 0, 40, 10, 0, 2);
    w.motor(j, -3, 5000);
    run(w, 240);
    expect(w.angle(j)).toBeLessThan(0.6);
    w.dispose();
  });

  test('a cable joined and unjoined again and again leaks nothing', () => {
    const w = new PhysicsWorld(J, G), b = w.addBox(0.2, 0.2, 0.2, 10, cable(10), 0);
    const cycle = () => { const j = w.joinCable(b, 0, 20, 0, 40, 10, 0, 2); w.advance(DT); w.unjoin(j); };
    for (let i = 0; i < 20; i++) cycle();
    const m0 = w.memoryUsed();
    for (let i = 0; i < 500; i++) cycle();
    expect(w.memoryUsed() - m0).toBeLessThan(4096);
    w.dispose();
  });
});

/** The first zipline of the seed east of x = 0 near z = 0: its trolley, its cable and its pinned posts. */
function firstZip(): { trolley: RockBody; c: Cable; posts: Array<{ b: RockBody; p: Pin }>; cx: number; cz: number } {
  resetRocks();
  const pins: Array<{ b: RockBody; p: Pin }> = [], cables: Array<{ b: RockBody; c: Cable }> = [];
  const props = new Props(SEED, (b, p) => pins.push({ b, p }), undefined, undefined, (b, c) => cables.push({ b, c }));
  for (let r = 0; r < 24; r++) for (let cx = 0; cx <= r; cx++) for (const cz of [r - cx, -(r - cx)]) {
    const trolley = props.ofCell(cellName(ZIP, cx), cz * 4 + 2);
    if (!trolley) continue;
    const c = cables.find((k) => k.b === trolley)!.c;
    return { trolley, c, posts: pins.filter((k) => k.b.ix === trolley.ix && k.b.iz !== trolley.iz), cx, cz };
  }
  throw new Error('no zipline within 24 cells');
}

describe('a zipline in the land', () => {
  test('runs from a high post down to a lower one, its span and fall within bounds', () => {
    const { c } = firstZip(), L = Math.hypot(c.x2 - c.x1, c.z2 - c.z1);
    expect(L).toBeGreaterThanOrEqual(ZIP.span[0]);
    expect(L).toBeLessThanOrEqual(ZIP.span[1]);
    const grade = (c.y1 - c.y2) / L;
    expect(grade).toBeGreaterThanOrEqual(ZIP.grade[0]);
    expect(grade).toBeLessThanOrEqual(ZIP.grade[1]);
  });

  test('its cable is clear of the land all the way for a hero hung from it', () => {
    const { c } = firstZip();
    for (let i = 1; i < 32; i++) {
      const t = i / 32, x = c.x1 + (c.x2 - c.x1) * t, z = c.z1 + (c.z2 - c.z1) * t, y = c.y1 + (c.y2 - c.y1) * t - 4 * c.sag * t * (1 - t);
      expect(y - E(x, z)).toBeGreaterThanOrEqual(ZIP.clear);
    }
  });

  test('both posts stand pinned on dry land, the trolley on the cable at its top', () => {
    const { trolley, c, posts } = firstZip();
    expect(posts.length).toBe(2);
    for (const { b } of posts) {
      expect(E(b.x, b.z)).toBeGreaterThan(waterLevel(b.x, b.z, SEED));
      expect(b.y - ZIP.post[1] / 2).toBeGreaterThan(E(b.x, b.z) - 0.3);
    }
    expect(Math.hypot(trolley.x - c.x1, trolley.y - c.y1, trolley.z - c.z1)).toBeLessThan(1);
  });
});

/** The cable's point at t (0 at its top, 1 at its foot). */
/** The rope drawn into ropeLines from (x, y, z) on, piece to piece (its points), and how long it is. */
const chain = (x: number, y: number, z: number): { p: number[]; len: number } => {
  const p = [x, y, z];
  let len = 0;
  for (let k = 0; k < 200; k++) {
    let i = 0;
    while (i < ropeLines.length && Math.hypot(ropeLines[i] - x, ropeLines[i + 1] - y, ropeLines[i + 2] - z) > 0.01) i += 6;
    if (i >= ropeLines.length) break;
    len += Math.hypot(ropeLines[i + 3] - x, ropeLines[i + 4] - y, ropeLines[i + 5] - z);
    x = ropeLines[i + 3]; y = ropeLines[i + 4]; z = ropeLines[i + 5];
    p.push(x, y, z);
  }
  return { p, len };
};
const on = (c: Cable, t: number): [number, number, number] => [c.x1 + (c.x2 - c.x1) * t, c.y1 + (c.y2 - c.y1) * t - 4 * c.sag * t * (1 - t), c.z1 + (c.z2 - c.z1) * t];
type Hero = { x: number; y: number; z: number; yaw: number; vx: number; vy: number; vz: number; clinging: boolean; move: string };

describe('riding a zipline', () => {
  /** A session at the first zipline's top, a hero standing under its trolley. */
  async function atZip() {
    const { c } = firstZip();
    resetRocks();
    const x = c.x1, z = c.z1, y = E(x, z);
    const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), x, y, z);
    const run = async (n: number, h?: Hero, each?: () => void) => {
      for (let i = 0; i < n; i++) {
        ses.frame(DT, h?.x ?? x, h?.y ?? y, h?.z ?? z, h);
        for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') ses.stepRock(r, DT);
        each?.();
        await Promise.resolve();
      }
    };
    await run(60);
    const trolley = freeRocks().find((b) => b.tier === PROP_TIER && b.ix >= ZIP.from && b.ix < ZIP.to && (((b.iz % 4) + 4) % 4) === 2 && Math.hypot(b.x - c.x1, b.z - c.z1) < 3)!;
    const h: Hero = { x: trolley.x, y: E(trolley.x, trolley.z), z: trolley.z, yaw: 0, vx: 0, vy: 0, vz: 0, clinging: false, move: 'ground' };
    const along = () => ((h.x - c.x1) * (c.x2 - c.x1) + (h.z - c.z1) * (c.z2 - c.z1)) / Math.hypot(c.x2 - c.x1, c.z2 - c.z1);
    return { ses, run, c, trolley, h, along };
  }

  test('an empty trolley waits at the top of its cable', async () => {
    const { run, c, trolley } = await atZip();
    await run(120);
    expect(Math.hypot(trolley.x - c.x1, trolley.y - c.y1, trolley.z - c.z1)).toBeLessThan(1);
  });

  test('the action key under the trolley hangs the hero from it, and it carries them down the cable', async () => {
    const { ses, run, trolley, h, along } = await atZip();
    expect(ses.pull(h)).toBe(true);
    await run(90, h);
    expect(h.clinging).toBe(true);
    expect(Math.hypot(h.x - trolley.x, h.z - trolley.z)).toBeLessThan(0.05);
    expect(Math.abs(h.y - (trolley.y - ZIP.hang))).toBeLessThan(0.05);
    expect(along()).toBeGreaterThan(3);
  });

  test('it rides no faster than its top speed, and lets go at the cable\'s foot, the hero flying on', async () => {
    const { ses, run, c, trolley, h } = await atZip();
    ses.pull(h);
    let fast = 0, n = 0;
    while (h.clinging && n++ < 60 * 30) await run(1, h, () => { fast = Math.max(fast, Math.hypot(h.vx, h.vy, h.vz)); });
    expect(h.clinging).toBe(false);
    expect(h.move).toBe('air');
    expect(Math.hypot(h.x - c.x2, h.z - c.z2)).toBeLessThan(3);
    expect(Math.hypot(h.vx, h.vz)).toBeGreaterThan(1);
    expect(fast).toBeLessThan(ZIP.top + 0.5);
    expect(trolley.y - h.y).toBeGreaterThan(ZIP.hang - 0.2);
  });

  test('let go mid-way, the hero falls from there and the trolley runs back up', async () => {
    const { ses, run, c, trolley, h } = await atZip();
    ses.pull(h);
    await run(90, h);
    expect(ses.letGo(h)).toBe(true);
    expect(h.clinging).toBe(false);
    expect(h.move).toBe('air');
    expect(Math.hypot(h.vx, h.vz)).toBeGreaterThan(1);
    const [x, y, z] = [h.x, h.y, h.z];
    await run(10, h);
    expect([h.x, h.y, h.z]).toEqual([x, y, z]);
    expect(ses.letGo(h)).toBe(false);
    await run(60 * 20);
    expect(Math.hypot(trolley.x - c.x1, trolley.y - c.y1, trolley.z - c.z1)).toBeLessThan(1);
  });

  test('a blade across the cable cuts it: the trolley falls, and the hero with it', async () => {
    const { ses, run, c, trolley, h } = await atZip();
    ses.pull(h);
    await run(30, h);
    const [mx, my, mz] = on(c, 0.6), L = Math.hypot(c.x2 - c.x1, c.z2 - c.z1), bx = -(c.z2 - c.z1) / L, bz = (c.x2 - c.x1) / L;
    expect(ses.cut(mx + bx * 3, my, mz + bz * 3, mx + bx * 2, my, mz + bz * 2)).toBe(false);
    expect(ses.cut(mx - bx, my, mz - bz, mx + bx, my, mz + bz)).toBe(true);
    expect(h.clinging).toBe(false);
    const y0 = trolley.y;
    await run(60);
    expect(trolley.y).toBeLessThan(y0 - 2);
  });

  test('cut, the cable hangs in two from its posts, each half as long as its part of it, down to the land and along it', async () => {
    const { ses, run, c } = await atZip();
    const [mx, my, mz] = on(c, 0.3), L = Math.hypot(c.x2 - c.x1, c.z2 - c.z1), bx = -(c.z2 - c.z1) / L, bz = (c.x2 - c.x1) / L;
    expect(ses.cut(mx - bx, my, mz - bz, mx + bx, my, mz + bz)).toBe(true);
    await run(300);
    const halves = [[chain(c.x1, c.y1, c.z1), Math.hypot(mx - c.x1, my - c.y1, mz - c.z1)], [chain(c.x2, c.y2, c.z2), Math.hypot(c.x2 - mx, c.y2 - my, c.z2 - mz)]] as const;
    for (const [{ p, len }, d] of halves) {
      const n = p.length;
      let under = Infinity;
      for (let i = 0; i < n; i += 3) under = Math.min(under, p[i + 1] - E(p[i], p[i + 2]));
      console.log(`a cut ${(L).toFixed(1)} m zipline: a half ${len.toFixed(2)} m long for ${d.toFixed(2)} m of cable, its free end ${(p[n - 2] - E(p[n - 3], p[n - 1])).toFixed(3)} m over the land, its lowest point ${under.toFixed(3)} m`);
      expect(Math.abs(len - d) / d).toBeLessThan(0.05);
      expect(under).toBeGreaterThan(-0.05);
      expect(p[n - 2] - E(p[n - 3], p[n - 1])).toBeLessThan(0.25);
    }
    ses.dispose();
  });

  test('the action key away from the trolley grabs nothing', async () => {
    const { ses, h } = await atZip();
    h.x += 4;
    expect(ses.pull(h)).toBe(false);
    expect(h.clinging).toBe(false);
  });
});
