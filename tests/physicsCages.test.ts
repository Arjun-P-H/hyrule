/**
 * Hanging cages (docs/PHYSICS.md, "Hanging cages"): an iron cage hung on a chain from a ruin's lintel (not the gate's,
 * not the log trap's), its foot a metre over the platform. A blade's blow swings it; an arrow through its chain drops it.
 */
import { beforeAll, describe, expect, test } from 'bun:test';
import { elevation } from '../src/lib/terrainMath';
import { DEFAULT_SEED as SEED, PLAYER, RUINS } from '../src/lib/constants';
import { PROP_TIER } from '../src/lib/rocks/tiers';
import { freeRocks, resetRocks, type RockBody } from '../src/lib/rocks/field';
import { ruinSitesNear, siteInCell, toBoxLocal } from '../src/lib/ruins';
import { PHYS, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { LAMP, PhysicsSession } from '../src/lib/physics/session';
import { CAGE, cageOf, gateGap, trapOf, type CageSite } from '../src/lib/physics/props';
import { CombatScene } from '../src/lib/combat/scene';
import { CombatWorld } from '../src/lib/combat/world';
import { createHeroState } from '../src/lib/hero/locomotion';
import { createHeroRig } from '../src/lib/hero/rig';
import { SPRITE, SPRITE_BYTES } from '../src/lib/gpu/combat.wgsl';

const DT = PHYS.dt, E = (x: number, z: number) => elevation(x, z, SEED, 0);
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

const SITES = ruinSitesNear(0, 0, 30000, SEED, 300);

describe('a hanging cage’s place', () => {
  test('many ruins have one, under a lintel that is neither the gate’s nor the log trap’s, its foot CAGE.low m over the platform', () => {
    let n = 0;
    for (const s of SITES) {
      const c = cageOf(s);
      if (!c) continue;
      n++;
      const lintel = s.boxes.find((b) => { const [u, v] = toBoxLocal(b, c.x, c.z); return b.hy === 0.45 && b.hz === 0.7 && Math.abs(v) < 0.01 && Math.abs(u) < 0.01; });
      expect(lintel).toBeDefined();
      expect(c.under).toBeCloseTo(lintel!.y - lintel!.hy, 6);
      const t = trapOf(s), g = gateGap(s);
      if (t) expect(Math.hypot(t.x - c.x, t.z - c.z)).toBeGreaterThan(0.5);
      if (g) {
        const yaw = s.boxes[0].yaw, cs = Math.cos(yaw), sn = Math.sin(yaw), dx = c.x - s.x, dz = c.z - s.z;
        expect(Math.abs(cs * dx - sn * dz - (g.ua + g.ub) / 2) + Math.abs(sn * dx + cs * dz - g.v)).toBeGreaterThan(0.5);
      }
      expect(c.len).toBeCloseTo(c.under - c.top - CAGE.low - CAGE.size[1], 6);
      expect(c.len).toBeGreaterThanOrEqual(CAGE.chain);
    }
    console.log(`${n} of ${SITES.length} ruins have a hanging cage`);
    expect(n / SITES.length).toBeGreaterThan(0.3);
  });

  test('is the same each time, from the seed alone', () => {
    for (const s of SITES.slice(0, 60)) expect(cageOf(siteInCell(Math.floor(s.x / RUINS.cell), Math.floor(s.z / RUINS.cell), SEED)!)).toEqual(cageOf(s));
  });
});

type Hero = { x: number; y: number; z: number; yaw: number };
const S0 = SITES.find((s) => cageOf(s))!, C: CageSite = cageOf(S0)!;

describe('a hanging cage in play', () => {
  const cageNow = () => freeRocks().find((b) => b.tier === PROP_TIER && b.ix >= CAGE.from && b.ix < CAGE.to && Math.hypot(b.x - C.x, b.z - C.z) < 3)!;
  /** Across the lintel (the ruin's own z): the way through its gap. */
  const nx = Math.sin(C.yaw), nz = Math.cos(C.yaw);
  /** The hero `a` m from the cage across the lintel, on the platform, facing it. */
  const hero = (a: number): Hero => ({ x: C.x - nx * a, y: C.top + PLAYER.groundBias, z: C.z - nz * a, yaw: Math.atan2(nx, nz) });
  async function at(h?: Hero) {
    resetRocks();
    const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), C.x, C.top, C.z);
    const run = async (n: number, each?: (i: number) => void) => {
      for (let i = 0; i < n; i++) {
        each?.(i);
        ses.frame(DT, C.x, C.top, C.z, h);
        for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') ses.stepRock(r, DT);
        await Promise.resolve();
      }
    };
    await run(120);
    /** The hero's blade stroke as combat hands it on: knee high, from 0.5 m ahead to its reach (2.25 m). */
    const stroke = () => { const fx = Math.sin(h!.yaw), fz = Math.cos(h!.yaw); ses.cut(h!.x + fx * 0.5, h!.y + 0.3, h!.z + fz * 0.5, h!.x + fx * 2.25, h!.y + 0.3, h!.z + fz * 2.25); };
    return { ses, run, cage: cageNow(), stroke };
  }
  /** How far b's middle is from plumb under the hook, along the way across the lintel. */
  const along = (b: RockBody) => (b.x - C.x) * nx + (b.z - C.z) * nz;

  test('hangs still, plumb under its hook, its foot CAGE.low m over the platform', async () => {
    const { ses, run, cage } = await at();
    expect(cage).toBeDefined();
    const x0 = cage.x, y0 = cage.y, z0 = cage.z;
    await run(300);
    const foot = cage.y - CAGE.size[1] / 2 - C.top;
    console.log(`ruin (${S0.x.toFixed(0)}, ${S0.z.toFixed(0)}): a cage on a ${C.len.toFixed(2)} m chain; 5 s on it moved ${Math.hypot(cage.x - x0, cage.y - y0, cage.z - z0).toFixed(4)} m, ${Math.hypot(cage.x - C.x, cage.z - C.z).toFixed(3)} m off plumb, its foot ${foot.toFixed(2)} m over the platform`);
    expect(Math.hypot(cage.x - x0, cage.y - y0, cage.z - z0)).toBeLessThan(0.01);
    expect(Math.hypot(cage.x - C.x, cage.z - C.z)).toBeLessThan(0.02);
    expect(Math.abs(foot - CAGE.low)).toBeLessThan(0.05);
    ses.dispose();
  }, 120000);

  test('a blade’s stroke at it swings it away along the stroke, and back past plumb', async () => {
    const h = hero(1.2), { ses, run, cage, stroke } = await at(h);
    let out = 0, back = 0;
    await run(240, (i) => { if (i < 20) stroke(); out = Math.max(out, along(cage)); if (out > 0.05) back = Math.min(back, along(cage)); });
    console.log(`struck: it swung ${out.toFixed(2)} m away along the stroke and ${(-back).toFixed(2)} m back past plumb in 4 s`);
    expect(out).toBeGreaterThan(0.2);
    expect(back).toBeLessThan(-0.05);
    ses.dispose();
  }, 120000);

  test('one blow a stroke: handed on over 20 frames, it swings as handed on once', async () => {
    const swing = async (frames: number) => {
      const h = hero(1.2), { ses, run, cage, stroke } = await at(h);
      let out = 0;
      await run(60, (i) => { if (i < frames) stroke(); out = Math.max(out, along(cage)); });
      ses.dispose();
      return out;
    };
    const once = await swing(1), held = await swing(20);
    console.log(`1 s after a stroke: ${once.toFixed(3)} m out handed on once, ${held.toFixed(3)} m over 20 frames`);
    expect(once).toBeGreaterThan(0.1);
    expect(Math.abs(held - once)).toBeLessThan(0.05 * once);
  }, 120000);

  test('an arrow through its chain drops it onto the platform, with a blow there', async () => {
    const { ses, run, cage } = await at();
    const top = C.under - C.len / 2, ux = Math.cos(C.yaw), uz = -Math.sin(C.yaw);
    // (an arrow's step across the chain's middle, along the lintel, falling 0.1 m)
    ses.cut(C.x - ux, top + 0.05, C.z - uz, C.x + ux, top - 0.05, C.z + uz);
    let hit = 0;
    await run(120, () => { for (const m of ses.impacts) hit = Math.max(hit, m.speed); });
    const foot = cage.y - CAGE.size[1] / 2 - C.top;
    console.log(`its chain shot through: 2 s on its foot ${foot.toFixed(2)} m over the platform; the hardest blow ${hit.toFixed(2)} m/s`);
    expect(Math.abs(foot)).toBeLessThan(0.1);
    expect(hit).toBeGreaterThan(2);
    ses.dispose();
  }, 120000);

  test("its lantern is alight while it hangs (the session's lanterns), and out once its chain is shot through", async () => {
    const { ses, run, cage } = await at();
    const lit = () => [...(ses.lanterns ?? [])];
    expect(lit()).toEqual([cage]);
    const top = C.under - C.len / 2, ux = Math.cos(C.yaw), uz = -Math.sin(C.yaw);
    ses.cut(C.x - ux, top + 0.05, C.z - uz, C.x + ux, top - 0.05, C.z + uz);
    await run(30);
    console.log(`lanterns alight: hanging 1, its chain shot through ${lit().length}`);
    expect(lit()).toEqual([]);
    ses.dispose();
  }, 120000);

  test('the game draws its lantern: a small flame and a warm glow in the cage, swinging with it', async () => {
    const h = hero(1.2);
    const { ses, run, cage, stroke } = await at(h);
    const s = createHeroState(h.x, h.z, h.yaw, SEED), w = new CombatWorld(s, SEED), sc = new CombatScene(), rig = createHeroRig();
    w.campsOn = false;
    w.rockPhysics = ses as never;
    /** The flames and glows the scene draws within 0.3 m of the cage's middle (none else is near). */
    const drawn = () => {
      sc.update(w, rig, DT);
      const f = sc.pack(w, s.x - 3, s.y + 2, s.z), q = SPRITE_BYTES / 4, out = { flame: 0, glow: 0, at: [] as number[][] };
      for (let i = 0; i < f.nSprites; i++) {
        const k = f.sprites[i * q + 3], x = f.sprites[i * q] + s.x - 3, y = f.sprites[i * q + 1] + s.y + 2, z = f.sprites[i * q + 2] + s.z;
        if (Math.hypot(x - cage.x, y - cage.y, z - cage.z) > 0.3) continue;
        if (k === SPRITE.flame) out.flame++;
        if (k === SPRITE.glow) { out.glow++; out.at.push([x, z]); }
      }
      return out;
    };
    const still = drawn();
    // (struck as combat hands a stroke on: each frame of it)
    let far = 0;
    await run(60, (i) => { if (i < 20) stroke(); const d = drawn(); if (d.glow) far = Math.max(far, Math.hypot(d.at[0][0] - C.x, d.at[0][1] - C.z)); });
    console.log(`drawn at the hanging cage: ${still.flame} flame, ${still.glow} glow; struck, the glow went ${far.toFixed(2)} m from under the hook with it`);
    expect(still.flame).toBe(1);
    expect(still.glow).toBe(1);
    expect(far).toBeGreaterThan(0.3);
    ses.dispose();
  }, 120000);
});


describe('a hanging cage’s lantern lights the stones round it', () => {
  const cageNow = () => freeRocks().find((b) => b.tier === PROP_TIER && b.ix >= CAGE.from && b.ix < CAGE.to && Math.hypot(b.x - C.x, b.z - C.z) < 3)!;
  const nx = Math.sin(C.yaw), nz = Math.cos(C.yaw);

  test('lanternLights: where its lantern is, as strong as CAGE.light; given anew only when it moves LAMP.moved m or goes out', async () => {
    resetRocks();
    const h: Hero = { x: C.x - nx * 1.2, y: C.top + PLAYER.groundBias, z: C.z - nz * 1.2, yaw: Math.atan2(nx, nz) };
    const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), C.x, C.top, C.z);
    const run = async (n: number, each?: (i: number) => void) => {
      for (let i = 0; i < n; i++) {
        each?.(i);
        ses.frame(DT, C.x, C.top, C.z, h);
        for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') ses.stepRock(r, DT);
        await Promise.resolve();
      }
    };
    await run(120);
    const cage = cageNow();
    let L = ses.lanternLights();
    expect(L.n).toBe(1);
    expect([L.pts[0], L.pts[1], L.pts[2]]).toEqual([cage.x, cage.y, cage.z]);
    expect(L.pts[3]).toBe(CAGE.light);
    const v0 = L.version;
    // (hanging still: the same)
    await run(60, () => { L = ses.lanternLights(); });
    expect(L.version).toBe(v0);
    // (struck, swinging: given anew each time it has gone LAMP.moved m from where it was given)
    let news = 0, last = L.version, gap = 0;
    await run(180, (i) => {
      if (i < 20) { const fx = Math.sin(h.yaw), fz = Math.cos(h.yaw); ses.cut(h.x + fx * 0.5, h.y + 0.3, h.z + fz * 0.5, h.x + fx * 2.25, h.y + 0.3, h.z + fz * 2.25); }
      L = ses.lanternLights();
      if (L.version !== last) { news++; last = L.version; }
      gap = Math.max(gap, Math.hypot(cage.x - L.pts[0], cage.y - L.pts[1], cage.z - L.pts[2]));
    });
    console.log(`struck: its light given anew ${news} times in 3 s, at most ${gap.toFixed(3)} m from the lantern`);
    expect(news).toBeGreaterThan(1);
    expect(gap).toBeLessThan(LAMP.moved + 0.05);
    // (its chain cut: none, given anew)
    const top = C.under - C.len / 2, ux = Math.cos(C.yaw), uz = -Math.sin(C.yaw), v1 = L.version;
    ses.cut(C.x - ux, top + 0.05, C.z - uz, C.x + ux, top - 0.05, C.z + uz);
    await run(30);
    L = ses.lanternLights();
    expect(L.n).toBe(0);
    expect(L.version).not.toBe(v1);
    ses.dispose();
  }, 120000);
});
