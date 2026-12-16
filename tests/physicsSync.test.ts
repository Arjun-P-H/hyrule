/**
 * Others see it (docs/PHYSICS.md, "Others see it"): what one player's game does to the world reaches the other games as
 * the object messages (ROCK_MSG.state, 18 numbers) they already trade. Each test runs the acting game, takes what it
 * sends, then runs another game at the same place (a new session, the shared module state cleared, as on another
 * machine) and gives it those messages.
 */
import { beforeAll, describe, expect, test } from 'bun:test';
import { DEFAULT_SEED as SEED, PLAYER } from '../src/lib/constants';
import { spawnCamp } from '../src/lib/combat/foes';
import { ruinSiteAt, type RuinSite } from '../src/lib/ruins';
import { elevation, surfaceAt } from '../src/lib/terrainMath';
import { PROP_TIER } from '../src/lib/rocks/tiers';
import { ROCK_PROP_KIND } from '../src/lib/rocks/tiers';
import { addFree, clothDrawn, freeRocks, looseBody, piecesDrawn, resetRocks, ropeLines, type RockBody } from '../src/lib/rocks/field';
import { trunksNear, type Trunk } from '../src/lib/forest/collision';
import { resetFelled } from '../src/lib/forest/felled';
import { PHYS, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';
import { WIND } from '../src/lib/physics/forces';
import { DRAW, GATE, PLATE, PORT, ROPE, STANDARD, standardOf } from '../src/lib/physics/props';
import { BANNER, bannerSites, type BannerSite } from '../src/lib/physics/banners';
import { FELL } from '../src/lib/physics/felling';
import { TREB, trebuchetOf } from '../src/lib/physics/trebuchets';
import { WAGON, wagonOf } from '../src/lib/physics/wagons';
import { ballSite } from '../src/lib/physics/balls';
import { pieces, turned } from '../src/lib/physics/joints';
import { EARTH, MATTER, WOOD } from '../src/lib/physics/ground';

const DT = PHYS.dt, E = (x: number, z: number) => elevation(x, z, SEED, 0);
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

type Hero = { x: number; y: number; z: number; yaw: number; vx?: number; vz?: number };
type Scene = { ses: PhysicsSession; run(n: number, h?: Hero, foes?: Hero[], each?: () => void): Promise<void> };
let last: PhysicsSession | null = null;
/** A game at (x, z), as on its own machine: the rocks and felled trees the last one left forgotten. */
async function game(x: number, z: number, y = E(x, z), frames = 120): Promise<Scene> {
  last?.dispose();
  resetRocks();
  resetFelled();
  const ses = last = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), x, y, z);
  const run = async (n: number, h?: Hero, foes?: Hero[], each?: () => void) => {
    for (let i = 0; i < n; i++) {
      ses.frame(DT, h?.x ?? x, h?.y ?? y, h?.z ?? z, h as never, foes as never);
      for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') ses.stepRock(r, DT);
      each?.();
      await Promise.resolve();
    }
  };
  await run(frames);
  return { ses, run };
}
/** What a game sends now, of kind st (copies: its buffers are reused). */
let now = 1e6;
const sent = (ses: PhysicsSession, ...st: number[]) => ses.outgoing(now += 1000).filter((d) => st.includes(d[4])).map((d) => [...d]);

const camp = spawnCamp(SEED)!;

describe('a stroke', () => {
  // (the camp's banner, as physicsBanners.test.ts finds it, and a blade swung through it from its downwind side)
  const HALF = (BANNER.nx - 1) * BANNER.s / 2, s = standardOf(camp, SEED)!;
  const b = bannerSites(camp.x, camp.z, 10, SEED, []).find((o) => Math.hypot(o.x + o.ux * HALF - s.x, o.y - (s.y - 0.03), o.z + o.uz * HALF - s.z) < 0.01) as BannerSite;
  const wl = Math.hypot(WIND.x, WIND.z), sg = -b.uz * WIND.x / wl + b.ux * WIND.z / wl >= 0 ? 1 : -1, nx = -b.uz * sg, nz = b.ux * sg;
  const mx = b.x + b.ux * HALF, mz = b.z + b.uz * HALF, hx = mx + 1.5 * nx, hz = mz + 1.5 * nz, hy = E(hx, hz) + PLAYER.groundBias;
  const blade = [hx - nx * 0.5, hy + 0.3, hz - nz * 0.5, hx - nx * 2.25, hy + 0.3, hz - nz * 2.25] as const;
  const faces = () => clothDrawn.find((d) => Math.hypot(d.pts[0] - b.x, d.pts[1] - b.y, d.pts[2] - b.z) < 0.01)!.faces.length;

  test('that tears a banner is sent once, as it was struck; the other game tears its own banner with it, and tells no one', async () => {
    const A = await game(camp.x, camp.z, undefined, 240);
    sent(A.ses);
    expect(A.ses.cut(...blade)).toBe(true);
    const told = sent(A.ses, 10, 13);
    expect(told.length).toBe(1);
    expect(told[0][4]).toBe(10);
    expect(told[0].slice(5, 11)).toEqual([...blade]);
    expect(told[0].slice(1, 4).concat(told[0].slice(11))).toEqual(Array(10).fill(0));
    const B = await game(camp.x, camp.z, undefined, 240);
    sent(B.ses);
    expect(faces()).toBe(192);
    for (const d of told) B.ses.receive(d);
    await B.run(60);
    console.log(`the banner torn in the other game: ${faces() / 3} of 64 faces left`);
    expect(faces()).toBeLessThan(192);
    expect(sent(B.ses, 10, 13)).toEqual([]);
  });

  test('told while its banner is not in play here, tears it when it comes into play', async () => {
    const A = await game(camp.x, camp.z, undefined, 240);
    sent(A.ses);
    expect(A.ses.cut(...blade)).toBe(true);
    const told = sent(A.ses, 10);
    const B = await game(camp.x + 1000, camp.z, undefined, 60);
    expect(clothDrawn.some((d) => Math.hypot(d.pts[0] - b.x, d.pts[1] - b.y, d.pts[2] - b.z) < 0.01)).toBe(false);
    for (const d of told) B.ses.receive(d);
    await B.run(60);
    await B.run(240, { x: camp.x, y: E(camp.x, camp.z), z: camp.z, yaw: 0 });
    console.log(`told far off, the banner come into play: ${faces() / 3} of 64 faces left`);
    expect(faces()).toBeLessThan(192);
    expect(sent(B.ses, 10, 13)).toEqual([]);
  }, 30000);

  test('told again (as the relay tells a game that comes back), tears it no more', async () => {
    const A = await game(camp.x, camp.z, undefined, 240);
    sent(A.ses);
    A.ses.cut(...blade);
    const told = sent(A.ses, 10);
    // (nor a game told of its own stroke)
    await A.run(60);
    const mine = faces();
    for (const d of told) A.ses.receive(d);
    await A.run(60);
    expect(faces()).toBe(mine);
    expect(sent(A.ses, 10, 13)).toEqual([]);
    const B = await game(camp.x, camp.z, undefined, 240);
    for (const d of told) B.ses.receive(d);
    await B.run(120);
    const once = faces();
    for (let i = 0; i < 3; i++) { for (const d of told) B.ses.receive(d); await B.run(60); }
    console.log(`told four times: ${faces() / 3} of 64 faces left (${once / 3} after the first)`);
    expect(faces()).toBe(once);
  });

  test('that meets nothing is not sent', async () => {
    const A = await game(camp.x, camp.z, undefined, 60);
    sent(A.ses);
    expect(A.ses.cut(hx + 40, hy + 0.3, hz, hx + 41.75, hy + 0.3, hz)).toBe(false);
    expect(sent(A.ses, 10, 13)).toEqual([]);
  });
});

describe('a felled tree', () => {
  // (a birch by the spawn camp, on gentle ground, as physicsFelled.test.ts fells it: two slashes)
  const T: Trunk[] = [], [BX, BZ] = [19093.6, 21194.9];
  const birch = trunksNear(BX, BZ, SEED, T, false).filter((u) => u.prof && !u.sky).sort((p, q) => Math.hypot(p.x - BX, p.z - BZ) - Math.hypot(q.x - BX, q.z - BZ))[0];
  const standing = () => trunksNear(birch.x, birch.z, SEED, T, false).find((u) => u.x === birch.x && u.z === birch.z)!;
  const logs = () => freeRocks().filter((r) => r.tier === PROP_TIER && r.ix >= FELL.from && r.ix < FELL.to);
  async function slash(ses: Scene, yaw: number, n: number) {
    const fx = Math.sin(yaw), fz = Math.cos(yaw), d = birch.r + 0.4, x = birch.x - fx * d, z = birch.z - fz * d, y = E(x, z) + PLAYER.groundBias + 0.3;
    for (let k = 0; k < n; k++) {
      for (let i = 0; i < 8; i++) { ses.ses.cut(x + fx * 0.5, y, z + fz * 0.5, x + fx * 2.25, y, z + fz * 2.25); await ses.run(1); }
      await ses.run(4);
    }
  }

  test('is sent once, by its cell and where the blade came from; the other game fells the same tree the same way, and tells no one', async () => {
    const A = await game(birch.x, birch.z, undefined, 30);
    sent(A.ses);
    await slash(A, 0.6, 2);
    expect(standing().prof).toBeUndefined();
    const told = sent(A.ses, 10, 11, 13);
    // (the chops themselves are not sent: the felling is)
    expect(told.map((d) => d[4])).toEqual([11]);
    expect(told[0].slice(2, 4)).toEqual([birch.ix!, birch.iz!]);
    const [, , , , , fx, fz] = told[0];
    const a = logs()[0], ax = a.x - birch.x, az = a.z - birch.z;
    const B = await game(birch.x, birch.z, undefined, 30);
    expect(standing().prof).toBeDefined();
    for (const d of told) B.ses.receive(d);
    await B.run(1);
    expect(standing().prof).toBeUndefined();
    expect(logs().length).toBe(1);
    await B.run(170);
    const o = logs()[0], ox = o.x - birch.x, oz = o.z - birch.z;
    console.log(`felled from (${(fx - birch.x).toFixed(2)}, ${(fz - birch.z).toFixed(2)}) off the trunk: the log's middle went (${ax.toFixed(2)}, ${az.toFixed(2)}) here, (${ox.toFixed(2)}, ${oz.toFixed(2)}) in the other game`);
    // (the same way: its middle on the far side from the blade in both)
    expect((ox * ax + oz * az) / (Math.hypot(ox, oz) * Math.hypot(ax, az))).toBeGreaterThan(0.9);
    expect(sent(B.ses, 10, 11, 13)).toEqual([]);
  });

  test('told of twice, or told of one that is not a tree of the land, the other game fells it once and nothing else', async () => {
    const A = await game(birch.x, birch.z, undefined, 30);
    await slash(A, 0.6, 2);
    const told = sent(A.ses, 11);
    const B = await game(birch.x, birch.z, undefined, 30);
    B.ses.receive(told[0]);
    B.ses.receive(told[0]);
    B.ses.receive([...told[0].slice(0, 2), birch.ix! + 0.5, ...told[0].slice(3)]);
    B.ses.receive([...told[0].slice(0, 2), 1e6, ...told[0].slice(3)]);
    await B.run(2);
    expect(logs().length).toBe(1);
  });
});

// (a ruin's drawbridge whose platform stands over the land, as physicsPlates.test.ts finds it)
const BRIDGED: [number, number] = [16014.7, 20969.5];
const PORTED: [number, number] = [22930.2, 23155.9];
const upright = (b: RockBody) => 1 - 2 * (b.qx * b.qx + b.qz * b.qz);

describe('a lever', () => {
  const site = ruinSiteAt(...BRIDGED, SEED) as RuinSite;
  const parts = () => freeRocks().filter((r) => r.tier === PROP_TIER && r.ix >= DRAW.from && r.ix < PLATE.from);
  const deck = () => parts().find((r) => (r.iz & 1) === 0)!, lever = () => parts().find((r) => (r.iz & 1) === 1)!;
  const pullAt = (l: RockBody) => ({ x: l.x + 0.8, y: site.top + PLAYER.groundBias, z: l.z, yaw: 0 });

  test('pulled, its drawbridge is sent down by name; the other game lowers its own, and raises it as it is told up', async () => {
    const A = await game(site.x, site.z, site.top);
    sent(A.ses);
    expect(A.ses.pull(pullAt(lever()))).toBe(true);
    const down = sent(A.ses, 12);
    expect(down.length).toBe(1);
    await A.run(240);
    expect(A.ses.pull(pullAt(lever()))).toBe(true);
    const up = sent(A.ses, 12);
    expect(up.length).toBe(1);
    expect(down[0][5]).toBe(1);
    expect([down[0][6], up[0][6]]).toEqual([1, 0]);
    const B = await game(site.x, site.z, site.top);
    expect(upright(deck())).toBeGreaterThan(0.99);
    B.ses.receive(down[0]);
    await B.run(240);
    console.log(`the drawbridge told down: its deck's upright ${upright(deck()).toFixed(3)} (1 standing, 0 flat)`);
    expect(upright(deck())).toBeLessThan(0.5);
    B.ses.receive(down[0]);
    B.ses.receive(up[0]);
    B.ses.receive(up[0]);
    await B.run(240);
    expect(upright(deck())).toBeGreaterThan(0.99);
    expect(sent(B.ses, 12)).toEqual([]);
  });

  test('told down while its bridge is not in play, the bridge comes into play down', async () => {
    const A = await game(site.x, site.z, site.top);
    A.ses.pull(pullAt(lever()));
    const down = sent(A.ses, 12);
    const far = site.x + 1000, B = await game(far, site.z, E(far, site.z), 30);
    expect(parts().length).toBe(0);
    B.ses.receive(down[0]);
    await B.run(360, { x: site.x, y: site.top, z: site.z, yaw: 0 });
    expect(upright(deck())).toBeLessThan(0.5);
  });

  test('a message of an unknown kind of lever, a name that is not whole, or a state not 0 or 1 changes nothing', async () => {
    const A = await game(site.x, site.z, site.top);
    A.ses.pull(pullAt(lever()));
    const d = sent(A.ses, 12)[0];
    const B = await game(site.x, site.z, site.top);
    for (const [i, v] of [[5, 9], [5, 0], [2, d[2] + 0.5], [6, 2], [6, 0.5], [7, 1]] as const) { const e = [...d]; e[i] = v; B.ses.receive(e); }
    await B.run(240);
    expect(upright(deck())).toBeGreaterThan(0.99);
  });
});

describe('a trebuchet', () => {
  const site = trebuchetOf(camp, SEED)!;
  const slung = () => freeRocks().filter((r) => r.tier === 1 && r.ix === TREB.name);
  const hx = site.x - site.fx * 2 + site.fz * 1.5, hz = site.z - site.fz * 2 - site.fx * 1.5, h = { x: hx, y: E(hx, hz), z: hz, yaw: 0 };

  test('let go is sent by its camp\'s name; the other game lets its own go and it throws; wound back, theirs winds back', async () => {
    const A = await game(hx, hz, undefined, 60);
    sent(A.ses);
    expect(A.ses.pull(h)).toBe(true);
    const go = sent(A.ses, 12);
    expect(go.length).toBe(1);
    expect(go[0].slice(2, 7)).toEqual([Math.round(camp.x), Math.round(camp.z), 12, 5, 0]);
    await A.run(240, h);
    expect(A.ses.pull(h)).toBe(true);
    const wind = sent(A.ses, 12);
    expect(wind.map((d) => d[6])).toEqual([1]);
    const B = await game(hx, hz, undefined, 60);
    B.ses.receive(go[0]);
    await B.run(120, h);
    expect(slung().length).toBe(1);
    B.ses.receive(wind[0]);
    await B.run(600, h);
    // (wound back and loaded, it throws again for the next one told to)
    B.ses.receive(go[0]);
    await B.run(120, h);
    expect(slung().length).toBe(2);
    expect(sent(B.ses, 12)).toEqual([]);
  });

  test('told let go while not in play here, comes into play let go, its stone not thrown', async () => {
    const B = await game(hx + 1000, hz, undefined, 60);
    B.ses.receive([30, 0, Math.round(camp.x), Math.round(camp.z), 12, 5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    await B.run(60);
    await B.run(240, { x: hx, y: E(hx, hz), z: hz, yaw: 0 });
    const inner = B.ses as unknown as { world: { joined(j: number): boolean }; trebs: { built: Map<string, { rope: number; stone: number }> } };
    const t = inner.trebs.built.get(site.key)!;
    console.log(`told let go far off, come into play: tied ${inner.world.joined(t.rope)}, loaded ${t.stone >= 0}, stones thrown ${slung().length}`);
    expect(inner.world.joined(t.rope)).toBe(false);
    expect(t.stone).toBeLessThan(0);
    expect(slung().length).toBe(0);
  }, 30000);
});

describe('a portcullis', () => {
  const site = ruinSiteAt(...PORTED, SEED) as RuinSite;
  const ofGate = () => freeRocks().filter((r) => r.tier === PROP_TIER && r.ix >= GATE.from && r.ix < STANDARD.from);
  const port = () => ofGate().find((r) => r.ix >= PORT.from && (r.iz & 1) === 0)!, plate = () => ofGate().find((r) => r.ix >= PORT.from && (r.iz & 1) === 1)!;

  test('needs no message: another player standing on its plate (a walker in this game, as combat/world.ts passes them) holds it up here too', async () => {
    const A = await game(site.x, site.z, site.top);
    const p = plate(), top = p.y + p.size * p.ay / 2, other = { x: p.x, y: top + PLAYER.groundBias, z: p.z, yaw: 0, vx: 0, vz: 0 };
    await A.run(180, undefined, [other]);
    const up = port().y - port().size * port().ay / 2 - site.top;
    console.log(`another player on the plate: the portcullis ${up.toFixed(2)} m up`);
    expect(up).toBeGreaterThan(PORT.lift - 0.1);
  });
});

describe('an impact', () => {
  // (dry, flat land near the camp, as physicsImpacts.test.ts finds it)
  const SURF: [number, number] = [0, 0];
  const [DX, DZ] = ((): [number, number] => {
    for (let r = 10; r <= 4000; r += 10) for (let a = 0; a < 32; a++) {
      const x = camp.x + r * Math.cos(a * Math.PI / 16), z = camp.z + r * Math.sin(a * Math.PI / 16), [land, water] = surfaceAt(x, z, SEED, SURF);
      if (water < land && Math.abs(E(x + 1, z) - E(x - 1, z)) + Math.abs(E(x, z + 1) - E(x, z - 1)) < 0.2) return [x, z];
    }
    throw new Error('no dry flat land');
  })();
  /** The big crate, falling from `high` m (a small one breaks). */
  const crate = (high: number) => {
    const b = looseBody(PROP_TIER, 9000, 76000, ROCK_PROP_KIND, 1.3, 0.5);
    b.x = DX; b.z = DZ; b.y = E(DX, DZ) + high; b.state = 'flying'; b.still = 0;
    addFree(b, SEED);
    return b;
  };

  test('of this game\'s crate landing on the land is sent as it was heard here; the other game hears it, once', async () => {
    const A = await game(DX, DZ, undefined, 30);
    sent(A.ses);
    crate(3);
    const heard: { x: number; y: number; z: number; speed: number; m: number; n: number }[] = [], told: number[][] = [];
    await A.run(120, undefined, undefined, () => { heard.push(...A.ses.impacts); told.push(...sent(A.ses, 14)); });
    expect(heard.length).toBeGreaterThan(0);
    expect(told.length).toBe(heard.length);
    // (what met, for its sound: the crate's wood on the earth)
    expect(told.map((d) => d.slice(5, 11))).toEqual(heard.map((i) => [i.x, i.y, i.z, i.speed, i.m, i.n]));
    expect([told[0][9], told[0][10]]).toEqual([WOOD, EARTH]);
    expect(told.every((d) => d.slice(1, 4).concat(d.slice(11)).every((v) => v === 0))).toBe(true);
    const B = await game(DX, DZ, undefined, 30);
    for (const d of told) B.ses.receive(d);
    await B.run(1);
    console.log(`the crate's landing, heard in the other game: ${B.ses.impacts.map((i) => i.speed.toFixed(2)).join(', ')} m/s`);
    expect(B.ses.impacts.map((i) => [i.x, i.y, i.z, i.speed, i.water, i.m, i.n])).toEqual(heard.map((i) => [i.x, i.y, i.z, i.speed, false, i.m, i.n]));
    await B.run(1);
    expect(B.ses.impacts).toEqual([]);
    expect(sent(B.ses, 14)).toEqual([]);
  });

  test('a message of an impact that is not one changes nothing', async () => {
    const B = await game(DX, DZ, undefined, 30);
    const d = [30, 0, 0, 0, 14, DX, E(DX, DZ), DZ, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (const [i, v] of [[8, 0], [8, -1], [8, 1e6], [1, 1], [9, -1], [9, 2.5], [10, MATTER.length], [11, 1]] as const) { const e = [...d]; e[i] = v; B.ses.receive(e); }
    await B.run(1);
    expect(B.ses.impacts).toEqual([]);
  });
});

describe('a camp\'s wagon', () => {
  const site = wagonOf(camp, SEED)!, FX = Math.sin(site.yaw), FZ = Math.cos(site.yaw);
  /** The wagon's bed as drawn (a kind 0 piece of the bed's size), or null. */
  const bed = () => {
    const [bx, by, bz] = WAGON.bed, p = piecesDrawn;
    for (let k = 0; k + 10 < p.length; k += 11) if (p[k + 10] === 0 && Math.abs(p[k + 7] - 2 * bx) < 1e-9 && Math.abs(p[k + 8] - 2 * by) < 1e-9 && Math.abs(p[k + 9] - 2 * bz) < 1e-9) return [p[k], p[k + 1], p[k + 2]];
    return null;
  };
  /** A walker `d` m before the wagon's middle along its front, and n frames of it walking at (vx, vz) m/s. */
  const walker = (d = WAGON.tip + 0.6) => ({ x: site.x + FX * d, y: E(site.x + FX * d, site.z + FZ * d) + PLAYER.groundBias, z: site.z + FZ * d, vx: 0, vz: 0, yaw: site.yaw });
  async function walk(g: Scene, h: ReturnType<typeof walker>, n: number, vx = 0, vz = 0, each?: () => void) {
    for (let i = 0; i < n; i++) {
      h.x += vx * DT; h.z += vz * DT; h.vx = vx; h.vz = vz; h.y = E(h.x, h.z) + PLAYER.groundBias;
      await g.run(1, h, undefined, each);
    }
  }

  test('hauled, its state is sent as it moves and once as it stops; the other game\'s wagon follows it and stops where it stopped', async () => {
    const h = walker(), A = await game(h.x, h.z, h.y, 0);
    await walk(A, h, 60);
    sent(A.ses);
    expect(A.ses.haul(h)).toBe(true);
    const told: number[][] = [];
    await walk(A, h, 180, FX * 2, FZ * 2, () => told.push(...sent(A.ses, 16)));
    expect(A.ses.haul(h)).toBe(true);
    await walk(A, h, 240, 0, 0, () => told.push(...sent(A.ses, 16)));
    const end = bed()!, moving = told.slice(0, -1), last = told.at(-1)!;
    console.log(`hauled 3 s: ${told.length} wagon states sent, the last ${Math.hypot(last[12], last[13], last[14]).toFixed(3)} m/s`);
    expect(moving.length).toBeGreaterThan(20);
    expect(told.every((d) => d[1] === 0 && d[2] === Math.round(camp.x) && d[3] === Math.round(camp.z))).toBe(true);
    expect(Math.hypot(last[5] - end[0], last[7] - end[2])).toBeLessThan(0.05);
    expect(sent(A.ses, 16)).toEqual([]);
    const B = await game(h.x, h.z, h.y, 60);
    const from = bed()!;
    expect(Math.hypot(from[0] - end[0], from[2] - end[2])).toBeGreaterThan(4);
    // (each as it came, a frame apart; then on its own, braked)
    for (const d of told) { B.ses.receive(d); await B.run(1, h); }
    await B.run(120, h);
    const there = bed()!;
    console.log(`the other game's wagon came to rest ${Math.hypot(there[0] - end[0], there[2] - end[2]).toFixed(3)} m from where it was hauled to`);
    expect(Math.hypot(there[0] - end[0], there[2] - end[2])).toBeLessThan(0.3);
    expect(sent(B.ses, 16)).toEqual([]);
  }, 30000);

  test('settling as it is made, or walked by, it is not sent', async () => {
    const h = walker(), A = await game(h.x, h.z, h.y, 0);
    const told: number[][] = [];
    await walk(A, h, 120, 0, 0, () => told.push(...sent(A.ses, 16)));
    await walk(A, h, 60, -FX * 2, -FZ * 2, () => told.push(...sent(A.ses, 16)));
    expect(told).toEqual([]);
  });

  test('its haul rope is sent while it is hauled; the other game draws it between the hauler and the pole, and lets it go when told no more', async () => {
    const h = walker(), A = await game(h.x, h.z, h.y, 0);
    await walk(A, h, 60);
    expect(A.ses.haul(h)).toBe(true);
    await walk(A, h, 30, FX * 2, FZ * 2);
    const told = sent(A.ses, 15);
    expect(told.length).toBe(1);
    const d = told[0], len = d[11];
    expect(d.slice(1, 4)).toEqual([0, Math.round(camp.x), Math.round(camp.z)]);
    expect(Math.hypot(d[5] - h.x, d[7] - h.z)).toBeLessThan(0.5);
    expect(len).toBeGreaterThan(0.5);
    expect(d[12]).toBe(0);
    const B = await game(h.x, h.z, h.y, 60);
    const lines = () => { const out: number[][] = []; for (let k = 0; k < ropeLines.length; k += 6) out.push(ropeLines.slice(k, k + 6)); return out; };
    const before = lines().length;
    B.ses.receive(d);
    await B.run(1, h);
    const drawn = lines();
    expect(drawn.length - before).toBe(pieces(len));
    expect(drawn.some((a) => Math.hypot(a[0] - d[5], a[1] - d[6], a[2] - d[7]) < 0.01)).toBe(true);
    expect(drawn.some((z) => Math.hypot(z[3] - d[8], z[4] - d[9], z[5] - d[10]) < 0.01)).toBe(true);
    await B.run(40, h);
    expect(lines().length).toBe(before);
  }, 30000);
});

describe('a rope bridge', () => {
  // (as physicsSnap.test.ts cuts it: across a gap between two planks, at the ropes' height)
  const SPANNED: [number, number] = [1552.1, -3183.3];
  const planks = () => freeRocks().filter((r) => r.tier === PROP_TIER && r.ix >= ROPE.from && r.ix < ROPE.to).sort((p, q) => p.iz - q.iz);
  const across = (k: number): [number, number, number, number, number, number] => {
    const ps = planks(), p = ps[k - 1], q = ps[k], [ex, , ez] = turned(p, [ROPE.plank[0] / 2, 0, 0]), [nx, ny, nz] = turned(q, [-ROPE.plank[0] / 2, 0, 0]);
    const cx = (ex + nx) / 2, cz = (ez + nz) / 2, ux = q.x - p.x, uz = q.z - p.z, l = Math.hypot(ux, uz);
    return [cx + (uz / l) * 1.5, ny, cz - (ux / l) * 1.5, cx - (uz / l) * 1.5, ny, cz + (ux / l) * 1.5];
  };

  test('cut while it is not in play here is cut when it comes into play', async () => {
    const [x, z] = SPANNED, A = await game(x, z, undefined, 240);
    sent(A.ses);
    const n = planks().length, k = n >> 1;
    expect(A.ses.cut(...across(k))).toBe(true);
    const told = sent(A.ses, 7);
    expect(told.length).toBe(1);
    const B = await game(x + 1000, z, undefined, 60);
    expect(planks().length).toBe(0);
    for (const d of told) B.ses.receive(d);
    await B.run(60);
    await B.run(240, { x, y: E(x, z), z, yaw: 0 });
    const ps = planks(), mid = ps[k];
    console.log(`cut far off, the bridge come into play: the plank by the cut ${(E(mid.x, mid.z) - mid.y).toFixed(2)} m under the land there, ${ps.length} planks`);
    expect(ps.length).toBe(n);
    // (its two halves hang from their banks: the planks by the cut far under where a whole bridge holds them)
    const y = ps.map((p) => p.y), sag = Math.max(...y) - Math.min(y[k - 1], y[k]);
    expect(sag).toBeGreaterThan(2);
  }, 30000);
});

describe('a camp\'s ball', () => {
  const NAME = [Math.round(camp.x), Math.round(camp.z)], site = ballSite(camp, SEED)!;
  /** The ball drawn (a closed skin of 80 faces): its points' middle, or null. */
  const ball = () => {
    const d = clothDrawn.find((c) => c.faces.length === 240);
    if (!d) return null;
    let x = 0, y = 0, z = 0;
    const n = d.pts.length / 3;
    for (let i = 0; i < d.pts.length; i += 3) { x += d.pts[i]; y += d.pts[i + 1]; z += d.pts[i + 2]; }
    return { x: x / n, y: y / n, z: z / n };
  };
  const on = (x: number, z: number, yaw = 0): Hero => ({ x, y: E(x, z) + PLAYER.groundBias, z, yaw, vx: 0, vz: 0 });
  const told = (x: number, y: number, z: number, vx: number, vy: number, vz: number, dist: number, rest: number) => [30, 0, NAME[0], NAME[1], 18, x, y, z, vx, vy, vz, dist, rest, 0, 0, 0, 0, 0];

  test('kicked, it is sent as it moves and once at rest; the other game, its player farther off, follows it a moment behind, comes to rest where it did, and sends nothing once it is told', async () => {
    const A = await game(camp.x, camp.z, undefined, 0);
    const heard: number[][] = [];
    // (settling as it is made it is not sent)
    await A.run(180, undefined, undefined, () => heard.push(...sent(A.ses, 18)));
    expect(heard).toEqual([]);
    const b0 = ball()!, l = Math.hypot(b0.x - camp.x, b0.z - camp.z), ux = (b0.x - camp.x) / l, uz = (b0.z - camp.z) / l;
    // (from 2 m on the fire's side, walking out through it at 4 m/s for 1.5 s, then standing)
    const h = on(b0.x - ux * 2, b0.z - uz * 2, Math.atan2(ux, uz));
    const each: number[][][] = [], path: Hero[] = [], at: { x: number; y: number; z: number }[] = [];
    for (let i = 0; i < 480; i++) {
      const v = i < 90 ? 4 : 0;
      h.x += ux * v * DT; h.z += uz * v * DT; h.vx = ux * v; h.vz = uz * v; h.y = E(h.x, h.z) + PLAYER.groundBias;
      await A.run(1, h);
      const s = sent(A.ses, 18);
      each.push(s); heard.push(...s); path.push({ ...h }); at.push(ball()!);
    }
    const end = at.at(-1)!, last = heard.at(-1)!;
    console.log(`kicked: ${heard.length} ball states sent, it came to rest ${Math.hypot(end.x - b0.x, end.z - b0.z).toFixed(2)} m on`);
    expect(heard.length).toBeGreaterThan(10);
    expect(heard.every((d) => d[1] === 0 && d[2] === NAME[0] && d[3] === NAME[1] && d.slice(13).every((v) => v === 0))).toBe(true);
    expect(heard.slice(0, -1).every((d) => d[12] === 0)).toBe(true);
    expect(last[12]).toBe(1);
    expect(Math.hypot(last[5] - end.x, last[6] - end.y, last[7] - end.z)).toBeLessThan(0.02);
    expect(sent(A.ses, 18)).toEqual([]);
    // (each said how far the sender's player was from it)
    const k = each.findIndex((s) => s.length > 0);
    expect(Math.abs(each[k][0][11] - Math.hypot(path[k].x - each[k][0][5], path[k].z - each[k][0][7]))).toBeLessThan(0.01);

    // another player's game, its player 20 m off on the fire's side: A's player there as a walker, each word 100 ms late
    const B = await game(camp.x, camp.z, undefined, 180);
    const far = on(b0.x - ux * 20, b0.z - uz * 20), LATE = 6, sentB: number[][] = [], sentAt: number[] = [];
    let worst = 0;
    for (let i = 0; i < 480 + LATE; i++) {
      for (const d of each[i - LATE] ?? []) B.ses.receive(d);
      await B.run(1, far, [path[Math.min(i, 479)]]);
      for (const d of sent(B.ses, 18)) { sentB.push(d); sentAt.push(i); }
      const b = ball()!, a = at[Math.max(0, i - LATE)];
      if (i >= LATE) worst = Math.max(worst, Math.hypot(b.x - a.x, b.z - a.z));
    }
    await B.run(60, far);
    const there = ball()!;
    console.log(`the other game's ball, 100 ms behind: at most ${worst.toFixed(3)} m from where it was then; at rest ${Math.hypot(there.x - end.x, there.z - end.z).toFixed(3)} m from where it lies`);
    expect(Math.hypot(there.x - end.x, there.z - end.z)).toBeLessThan(0.05);
    expect(worst).toBeLessThan(0.3);
    // (only its own copy of the kick, A's player a walker here, till A's first word reaches it: told with its player's
    // distance, which A, nearer, takes no word of)
    const heardAt = k + LATE;
    console.log(`the other game sent ${sentB.length} states, all before A's first word reached it (${(heardAt / 60).toFixed(2)} s)`);
    expect(sentAt.every((i) => i <= heardAt)).toBe(true);
    expect(sentB.every((d) => d[11] > 15)).toBe(true);
  }, 30000);

  test('a game whose player is nearer than the sender\'s takes no word of it, and tells its own', async () => {
    const A = await game(camp.x, camp.z, undefined, 180);
    const b0 = ball()!, l = Math.hypot(b0.x - camp.x, b0.z - camp.z), ux = (b0.x - camp.x) / l, uz = (b0.z - camp.z) / l;
    const h = on(b0.x - ux * 2, b0.z - uz * 2, Math.atan2(ux, uz));
    for (let i = 0; i < 40; i++) { h.x += ux * 4 * DT; h.z += uz * 4 * DT; h.vx = ux * 4; h.vz = uz * 4; h.y = E(h.x, h.z) + PLAYER.groundBias; await A.run(1, h); }
    sent(A.ses);
    // (told by a game whose player is 30 m off that it is 5 m aside, still)
    A.ses.receive(told(b0.x + uz * 5, b0.y, b0.z - ux * 5, 0, 0, 0, 30, 0));
    await A.run(1, h);
    const b1 = ball()!, s = sent(A.ses, 18);
    expect(Math.hypot(b1.x - (b0.x + uz * 5), b1.z - (b0.z - ux * 5))).toBeGreaterThan(3);
    expect(s.length).toBe(1);
    expect(s[0][11]).toBeLessThan(30);
  }, 30000);

  test('told while not in play here, it is put there as it comes into play', async () => {
    // (the flattest place 2.5 m from its own)
    const g = (x: number, z: number) => Math.hypot(E(x + 0.5, z) - E(x - 0.5, z), E(x, z + 0.5) - E(x, z - 0.5));
    let px = 0, pz = 0, best = Infinity;
    for (let k = 0; k < 16; k++) { const x = site.x + 2.5 * Math.sin(k * Math.PI / 8), z = site.z + 2.5 * Math.cos(k * Math.PI / 8); if (g(x, z) < best) { best = g(x, z); px = x; pz = z; } }
    const B = await game(camp.x + 1000, camp.z, undefined, 60);
    expect(ball()).toBeNull();
    B.ses.receive(told(px, E(px, pz) + 0.29, pz, 0, 0, 0, 2, 1));
    await B.run(60);
    await B.run(240, on(camp.x, camp.z));
    const b = ball()!;
    console.log(`told 2.5 m from its own place (the land there ${best.toFixed(2)} steep): it came into play ${Math.hypot(b.x - px, b.z - pz).toFixed(3)} m from where it was told`);
    expect(Math.hypot(b.x - px, b.z - pz)).toBeLessThan(0.2);
  }, 30000);

  test('a message of a ball that is not one changes nothing', async () => {
    const B = await game(camp.x, camp.z, undefined, 180);
    const b0 = ball()!, ok = told(b0.x + 2, b0.y, b0.z, 0, 0, 0, 1, 0);
    const bad = (i: number, v: number) => { const d = [...ok]; d[i] = v; return d; };
    // (a name no camp's ball has; a tier; faster than 50 m/s; a distance under 0; at rest neither 0 nor 1; more than said)
    for (const d of [bad(2, NAME[0] + 1), bad(1, 1), bad(8, 60), bad(11, -1), bad(12, 2), bad(13, 1)]) B.ses.receive(d);
    await B.run(10);
    const b1 = ball()!;
    expect(Math.hypot(b1.x - b0.x, b1.z - b0.z)).toBeLessThan(0.05);
    B.ses.receive(ok);
    await B.run(1);
    const b2 = ball()!;
    expect(Math.hypot(b2.x - (b0.x + 2), b2.z - b0.z)).toBeLessThan(0.1);
  }, 30000);
});

describe('a crate broken', () => {
  /** The camp's first 0.8 m crate (one that breaks), at rest. */
  const crate = () => freeRocks().filter((r) => r.tier === PROP_TIER && r.kind === ROCK_PROP_KIND && Math.abs(r.size - 0.8) < 0.01)[0];
  /** Its boards lying now (the engine's boxes), each where it is. */
  const boards = (ses: PhysicsSession) => (ses as unknown as { splinters: { list: { h: number }[] } }).splinters.list.map((p) => [...ses.world.read(p.h, new Float64Array(13)).subarray(0, 3)]);
  /** n frames of a game, as combat's stepStones steps the rocks; the crates the session named broken. */
  async function step(ses: PhysicsSession, n: number, broke: RockBody[] = []): Promise<RockBody[]> {
    for (let i = 0; i < n; i++) {
      ses.frame(DT, camp.x, E(camp.x, camp.z), camp.z);
      const free = freeRocks();
      for (let k = free.length - 1; k >= 0; k--) {
        const r = free[k];
        if (r.state !== 'flying' && r.state !== 'rolling') continue;
        ses.stepRock(r, DT);
        if (ses.broke) broke.push(ses.broke);
      }
      await Promise.resolve();
    }
    return broke;
  }
  const of = (b: RockBody) => (d: readonly number[]) => d[1] === b.tier && d[2] === b.ix && d[3] === b.iz;
  /** All a game sends now (copies). */
  const all = (ses: PhysicsSession) => ses.outgoing(now += 1000).map((d) => [...d]);

  test('thrown down hard it breaks: where and how is sent (19), and that it is gone (3); the other game breaks its own there, its boards flying as these did, heard, and sends nothing of it', async () => {
    const A = await game(camp.x, camp.z, undefined, 180);
    const a = crate(), l = Math.hypot(a.x - camp.x, a.z - camp.z), ux = -(a.z - camp.z) / l, uz = (a.x - camp.x) / l, rnd = a.rnd;
    all(A.ses);
    // (as physicsBreak.test.ts throws it)
    a.y += 1; a.state = 'flying'; a.vx = -ux * 16; a.vz = -uz * 16; a.vy = -32; a.wx = 0; a.wy = 0; a.wz = 0; a.still = 0; a.struck = 0;
    const each: number[][][] = [], broke: RockBody[] = [];
    let at = -1, seen: number[][] = [];
    for (let i = 0; i < 120; i++) {
      await step(A.ses, 1, broke);
      each.push(all(A.ses).filter(of(a)));
      if (at < 0 && broke.length) at = i;
      if (i === at + 60) seen = boards(A.ses);
    }
    const told = each.flat(), said = told.filter((d) => d[4] === 19);
    expect(broke).toEqual([a]);
    expect(said.length).toBe(1);
    expect(told.filter((d) => d[4] === 3).length).toBe(1);
    const d = said[0];
    expect(Math.abs(Math.hypot(d[8], d[9], d[10], d[11]) - 1)).toBeLessThan(1e-6);
    expect([d[15], d[16], d[17]]).toEqual([0, 0, rnd]);
    expect(seen.length).toBe(8);

    // the other game: its copy of the crate followed as A told it, each word a frame late
    const B = await game(camp.x, camp.z, undefined, 180);
    const b = crate(), brokeB: RockBody[] = [], sentB: number[][] = [];
    let atB = -1, seenB: number[][] = [];
    for (let i = 0; i < 121; i++) {
      for (const m of each[i - 1] ?? []) B.ses.receive(m);
      await step(B.ses, 1, brokeB);
      sentB.push(...all(B.ses).filter(of(b)));
      if (atB < 0 && brokeB.length) atB = i;
      if (atB >= 0 && i === atB + 60) seenB = boards(B.ses);
    }
    const apart = seen.map((p, k) => Math.hypot(p[0] - seenB[k][0], p[1] - seenB[k][1], p[2] - seenB[k][2]));
    console.log(`broken here ${atB - at} frames after there; its 8 boards 1 s on ${(apart.reduce((s, v) => s + v, 0) / 8).toFixed(3)} m from theirs on average (at most ${Math.max(...apart).toFixed(3)})`);
    expect(brokeB).toEqual([b]);
    expect(freeRocks()).not.toContain(b);
    expect(seenB.length).toBe(8);
    expect(Math.max(...apart)).toBeLessThan(0.5);
    expect(sentB).toEqual([]);
  }, 30000);

  test('told broken while it is not in play here, it is gone when it comes into play; told by the relay (broken long ago) while in play, it goes quietly', async () => {
    const A = await game(camp.x, camp.z, undefined, 180);
    const a = crate(), n = freeRocks().filter((r) => r.tier === PROP_TIER).length;
    const word = [30, a.tier, a.ix, a.iz, 19, a.x, a.y, a.z, a.qx, a.qy, a.qz, a.qw, 0, 0, 0, 0, 0, a.rnd];
    const B = await game(camp.x + 1000, camp.z, undefined, 60);
    B.ses.receive(word);
    await B.run(60);
    await B.run(240, { x: camp.x, y: E(camp.x, camp.z), z: camp.z, yaw: 0 });
    expect(freeRocks().filter((r) => r.tier === PROP_TIER).length).toBe(n - 1);
    expect(freeRocks().some((r) => r.tier === a.tier && r.ix === a.ix && r.iz === a.iz)).toBe(false);
    // (in play: no boards, not heard broken)
    const C = await game(camp.x, camp.z, undefined, 180);
    const c = crate(), late = [...word];
    late[16] = 1;
    C.ses.receive(late);
    const brokeC = await step(C.ses, 30);
    expect(freeRocks()).not.toContain(c);
    expect(brokeC).toEqual([]);
    expect(boards(C.ses)).toEqual([]);
    void A;
  }, 30000);

  test('a message of a crate broken that is not one changes nothing', async () => {
    const B = await game(camp.x, camp.z, undefined, 180);
    // (a box stretched into a part, not a crate as made: the camp standard's pole or bar; since leftover D the big crate breaks)
    const b = crate(), big = freeRocks().find((r) => r.tier === PROP_TIER && r.kind === b.kind && r.ay !== r.ax)!;
    const ok = [30, b.tier, b.ix, b.iz, 19, b.x, b.y, b.z, b.qx, b.qy, b.qz, b.qw, 0, 0, 0, 0, 0, b.rnd];
    const bad = (i: number, v: number) => { const d = [...ok]; d[i] = v; return d; };
    // (another tier; a stretched box, which does not break; a turn not whole; faster than 100 m/s; burnt past through; long
    // ago neither 0 nor 1; a turning hash not whole)
    const bigOne = bad(2, big.ix);
    bigOne[3] = big.iz;
    for (const d of [bad(1, 0), bigOne, bad(8, 0.5), bad(12, 120), bad(15, 1.5), bad(16, 2), bad(17, 0.5)]) B.ses.receive(d);
    const broke = await step(B.ses, 10);
    expect(broke).toEqual([]);
    expect(freeRocks()).toContain(b);
    expect(freeRocks()).toContain(big);
    B.ses.receive(ok);
    expect(await step(B.ses, 2)).toEqual([b]);
  }, 30000);
});

describe('the relay', () => {
  test('is asked for what the others changed that lasts, with the seed, when the game first sends, and again when it sends after a second without', async () => {
    const A = await game(camp.x, camp.z, undefined, 0);
    const asks = (t: number) => A.ses.outgoing(t).filter((d) => d[4] === 17).map((d) => [...d]);
    expect(asks(5e7)).toEqual([[30, 0, 0, 0, 17, SEED, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]]);
    expect(asks(5e7 + 500)).toEqual([]);
    expect(asks(5e7 + 1400)).toEqual([]);
    expect(asks(5e7 + 2500)).toHaveLength(1);
    // (and another game takes no ask for anything)
    const B = await game(camp.x, camp.z, undefined, 0);
    B.ses.receive([30, 0, 0, 0, 17, SEED, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    await B.run(1);
    expect(B.ses.outgoing(9e7).filter((d) => d[4] !== 17)).toEqual([]);
  });
});
