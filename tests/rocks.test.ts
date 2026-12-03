/**
 * The rocks (src/lib/rocks/models.ts, gpu/rocks.wgsl.ts): the meshes made at start-up, and the tiers that scatter them.
 * They are made once and drawn flat-shaded: what matters is that they are the same every time (a rock keeps its shape), that
 * each kind's levels of detail nest (fewer triangles, the same extent), that the vertices are what the shader reads, and that
 * the tiers' numbers are the ones the scatter's lattices assume.
 */

import { describe, expect, it } from 'bun:test';
import { DEFAULT_SEED } from '../src/lib/constants';
import { ROCK_KINDS, ROCK_LODS, ROCK_VERTEX_BYTES, buildRockModels } from '../src/lib/rocks/models';
import { rocksNear, type RockCircle } from '../src/lib/rocks/collision';
import { surfaceAt } from '../src/lib/terrainMath';
import { createHeroState, updateHero } from '../src/lib/hero/locomotion';
import { ROCK_BUCKETS, ROCK_CAP, ROCK_CAST_SIZE, ROCK_EXTENT, ROCK_MESHES, ROCK_N, ROCK_TIERS, PROP_TIER } from '../src/lib/rocks/tiers';

const models = buildRockModels();

describe('rock meshes', () => {
  it('are the same every time they are made', () => {
    const again = buildRockModels();
    expect(again.meshes).toEqual(models.meshes);
    expect(Buffer.compare(Buffer.from(again.vertices), Buffer.from(models.vertices))).toBe(0);
    expect(again.extent).toEqual(models.extent);
  });

  it('a mesh for every kind at every level of detail, flat-shaded triangles, the finest the most', () => {
    expect(models.meshes.length).toBe(ROCK_KINDS.length * ROCK_LODS);
    expect(ROCK_MESHES).toBe(models.meshes.length);
    expect(ROCK_BUCKETS).toBe(2 * models.meshes.length); // (two sets: the rocks too small to cast a shadow, and the rest)
    expect(ROCK_CAST_SIZE).toBeLessThan(ROCK_TIERS[ROCK_TIERS.length - 2].size[0]); // (a boulder always casts)
    let total = 0;
    models.meshes.forEach((m, i) => {
      expect(m.count).toBeGreaterThan(0);
      expect(m.count % 3).toBe(0);
      expect(m.first).toBe(total);
      total += m.count;
      if (i % ROCK_LODS > 0) expect(m.count).toBeLessThanOrEqual(models.meshes[i - 1].count);
    });
    expect(models.vertices.byteLength).toBe(total * ROCK_VERTEX_BYTES);
    // every kind's finest mesh has more triangles than its coarsest (a level of detail is a saving)
    for (let k = 0; k < ROCK_KINDS.length; k++) expect(models.meshes[k * ROCK_LODS].count).toBeGreaterThan(models.meshes[k * ROCK_LODS + ROCK_LODS - 1].count);
  });

  it('vertices: finite positions in the unit mesh, normals of unit length, a flat base to sit on', () => {
    const dv = new DataView(models.vertices);
    const n = models.vertices.byteLength / ROCK_VERTEX_BYTES;
    for (let v = 0; v < n; v += 7) {
      const o = v * ROCK_VERTEX_BYTES;
      for (let c = 0; c < 3; c++) {
        const p = dv.getFloat32(o + 4 * c, true);
        expect(Number.isFinite(p)).toBe(true);
        expect(Math.abs(p)).toBeLessThan(4);
      }
      const nx = dv.getInt8(o + 12) / 127, ny = dv.getInt8(o + 13) / 127, nz = dv.getInt8(o + 14) / 127;
      expect(Math.abs(Math.hypot(nx, ny, nz) - 1)).toBeLessThan(0.12);
    }
    for (const e of models.extent) {
      expect(e.rxz).toBeGreaterThan(0.3);
      expect(e.rxz).toBeLessThan(4);
      expect(e.top).toBeGreaterThan(e.bottom);
      expect(e.bottom).toBeLessThan(0.05); // (a base at or under the middle: the rock sits in the ground)
    }
  });
});

describe('rock tiers', () => {
  it('lattices of powers of two, growing with the size of the rocks they hold, each drawn within the cells the scatter covers', () => {
    expect(ROCK_TIERS.length).toBeGreaterThanOrEqual(3);
    let cell = 0, size = 0;
    for (const t of ROCK_TIERS) {
      expect(Number.isInteger(Math.log2(t.cell))).toBe(true);
      expect(t.cell).toBeGreaterThan(cell);
      expect(t.size[0]).toBeGreaterThan(0);
      expect(t.size[1]).toBeGreaterThan(t.size[0]);
      expect(t.size[1]).toBeGreaterThan(size);
      expect(t.chance).toBeGreaterThan(0);
      expect(t.chance).toBeLessThanOrEqual(1);
      expect(t.radius).toBeLessThanOrEqual((ROCK_N / 2) * t.cell); // the lattice a side of N cells round the camera
      for (const k of t.kinds) expect(k).toBeLessThan(ROCK_KINDS.length);
      expect(t.kinds.length).toBe(6);
      cell = t.cell; size = t.size[1];
    }
    expect(ROCK_CAP).toBeGreaterThanOrEqual(256);
  });
  it('a crate and a barrel are kinds 8 and 9, and no tier scatters them', () => {
    expect(ROCK_KINDS.indexOf('crate')).toBe(8);
    expect(ROCK_KINDS.indexOf('barrel')).toBe(9);
    for (const t of ROCK_TIERS) for (const k of t.kinds) expect(k).toBeLessThan(8);
    expect(PROP_TIER).toBe(ROCK_TIERS.length);
  });

  it('the crate is a unit cube and the barrel a drum of radius 0.4, both centred', () => {
    expect(models.extent[8].top).toBeCloseTo(0.5, 3);
    expect(models.extent[8].bottom).toBeCloseTo(-0.5, 3);
    expect(models.extent[8].rxz).toBeCloseTo(Math.SQRT1_2, 2);
    expect(models.extent[9].top).toBeCloseTo(0.5, 3);
    expect(models.extent[9].bottom).toBeCloseTo(-0.5, 3);
    expect(models.extent[9].rxz).toBeGreaterThan(0.39);
    expect(models.extent[9].rxz).toBeLessThan(0.42);
  });

  it("the water wheel (paddles between two rims) and the millstone (a stone drum with an eye) are drums of radius 0.5 about y, centred: their bodies are the engine's cylinders", () => {
    for (const k of ['waterwheel', 'millstone'] as const) {
      const i = ROCK_KINDS.indexOf(k), e = models.extent[i];
      expect(i).toBeGreaterThan(9);
      expect(e.rxz).toBeCloseTo(0.5, 3);
      expect(e.top).toBeCloseTo(0.5, 3);
      expect(e.bottom).toBeCloseTo(-0.5, 3);
    }
    // (the wheel's paddles: faces out from its hub whose normals point round it (a drum's point out or along it), two
    // triangles a side of each of at least 8 paddles at its finest)
    const m = models.meshes[ROCK_KINDS.indexOf('waterwheel') * ROCK_LODS], dv = new DataView(models.vertices);
    let round = 0;
    for (let v = m.first; v + 2 < m.first + m.count; v += 3) {
      let cx = 0, cz = 0;
      for (let j = 0; j < 3; j++) { const o = (v + j) * ROCK_VERTEX_BYTES; cx += dv.getFloat32(o, true) / 3; cz += dv.getFloat32(o + 8, true) / 3; }
      const o = v * ROCK_VERTEX_BYTES, nx = dv.getInt8(o + 12) / 127, ny = dv.getInt8(o + 13) / 127, nz = dv.getInt8(o + 14) / 127, r = Math.hypot(cx, cz);
      if (r > 0.3 && Math.abs(ny) < 0.1 && Math.abs((nx * cx + nz * cz) / r) < 0.1) round++;
    }
    expect(round).toBeGreaterThanOrEqual(8 * 2 * 2);
  });

  it("the mine cart is an open wooden tub 1.1 m long and 0.77 m across in its own measure (drawn at 0.95: 1.05 m), from its iron wheels' foot (-0.44) to its rim (0.385): wood and iron, nothing facing up over its floor inside the rim", () => {
    const i = ROCK_KINDS.indexOf('minecart'), e = models.extent[i], m = models.meshes[i * ROCK_LODS], dv = new DataView(models.vertices);
    expect(i).toBeGreaterThan(9);
    expect(e.top).toBeCloseTo(0.385, 3);
    expect(e.bottom).toBeCloseTo(-0.44, 3);
    let x = 0, z = 0, iron = 0, lid = 0;
    for (let v = m.first; v < m.first + m.count; v++) {
      const o = v * ROCK_VERTEX_BYTES, mat = dv.getUint8(o + 19);
      x = Math.max(x, Math.abs(dv.getFloat32(o, true))); z = Math.max(z, Math.abs(dv.getFloat32(o + 8, true)));
      expect(mat === 0 || mat === 128).toBe(true);
      if (mat === 128) iron++;
    }
    for (let v = m.first; v + 2 < m.first + m.count; v += 3) {
      let cx = 0, cy = 0, cz = 0;
      for (let j = 0; j < 3; j++) { const o = (v + j) * ROCK_VERTEX_BYTES; cx += dv.getFloat32(o, true) / 3; cy += dv.getFloat32(o + 4, true) / 3; cz += dv.getFloat32(o + 8, true) / 3; }
      if (Math.abs(cx) < 0.44 && Math.abs(cz) < 0.275 && cy > -0.11 && dv.getInt8(v * ROCK_VERTEX_BYTES + 13) / 127 > 0.9) lid++;
    }
    expect(x).toBeCloseTo(0.55, 3);
    expect(z).toBeCloseTo(0.385, 3);
    expect(iron).toBeGreaterThan(0);
    expect(lid).toBe(0);
  });

  it('the material byte: stone 255 on every rock and dressed stone vertex, wood 0 or iron 128 on every crate, barrel, log, cage, water wheel and mine cart vertex, canvas 64 on every sail and sack vertex', () => {
    const a = new Uint8Array(models.vertices);
    models.meshes.forEach((m, i) => {
      const kind = ROCK_KINDS[Math.floor(i / ROCK_LODS)], prop = kind === 'crate' || kind === 'barrel' || kind === 'log' || kind === 'cage' || kind === 'waterwheel' || kind === 'minecart';
      for (let v = m.first; v < m.first + m.count; v++) {
        const mat = a[v * ROCK_VERTEX_BYTES + 19];
        if (kind === 'sail' || kind === 'sack') expect(mat).toBe(64); else if (prop) expect(mat === 0 || mat === 128).toBe(true); else expect(mat).toBe(255);
      }
    });
  });

  it("the barrel's coarsest mesh has at least 10 sides (a 6-sided hull does not roll)", () => {
    const m = models.meshes[9 * ROCK_LODS + ROCK_LODS - 1], dv = new DataView(models.vertices), seen = new Set<string>();
    for (let v = m.first; v < m.first + m.count; v++) {
      const o = v * ROCK_VERTEX_BYTES, x = dv.getFloat32(o, true), y = dv.getFloat32(o + 4, true), z = dv.getFloat32(o + 8, true);
      if (Math.abs(y + 0.5) < 1e-4 && Math.hypot(x, z) > 0.3) seen.add(`${x.toFixed(3)},${z.toFixed(3)}`);
    }
    expect(seen.size).toBeGreaterThanOrEqual(10);
  });
});

describe('boulders for collision (the CPU twin of the big tiers)', () => {
  it('ROCK_EXTENT is what the meshes measure', () => {
    models.extent.forEach((e, k) => {
      expect(Math.abs(ROCK_EXTENT[k].rxz - e.rxz)).toBeLessThan(0.005);
      expect(Math.abs(ROCK_EXTENT[k].top - e.top)).toBeLessThan(0.005);
      expect(Math.abs(ROCK_EXTENT[k].bottom - e.bottom)).toBeLessThan(0.005);
    });
  });

  it('are the same every time, stand on dry land, and are sized for a hero to meet', () => {
    const seen = new Map<string, RockCircle>();
    const out: RockCircle[] = [];
    for (let x = -6000; x < 6000; x += 200) {
      for (let z = -6000; z < 6000; z += 200) {
        out.length = 0;
        for (const c of rocksNear(x, z, DEFAULT_SEED, out)) seen.set(`${c.x.toFixed(3)},${c.z.toFixed(3)}`, c);
        // asked twice: the same circles
        const again: RockCircle[] = [];
        rocksNear(x, z, DEFAULT_SEED, again);
        expect(again.length).toBe(out.length);
      }
    }
    expect(seen.size).toBeGreaterThan(40);
    for (const c of seen.values()) {
      expect(Number.isFinite(c.x + c.z + c.y + c.r + c.top)).toBe(true);
      expect(c.r).toBeGreaterThan(0.3);
      expect(c.r).toBeLessThan(16);
      expect(c.top).toBeGreaterThanOrEqual(0.45);
      expect(c.top).toBeLessThan(30); // (a landmark shard: 8.5 m × 2.5, a touch taller by its aspect)
      const [land, water] = surfaceAt(c.x, c.z, DEFAULT_SEED);
      expect(land).toBeGreaterThanOrEqual(water + 0.1);
      expect(c.y).toBeLessThan(land);
      expect(c.y).toBeGreaterThan(land - 4);
    }
  }, 30_000);

  it('only the blocking tiers are placed: none of its circles is a pebble', () => {
    const out: RockCircle[] = [];
    let n = 0;
    for (let x = -3000; x < 3000; x += 100) {
      for (let z = -3000; z < 3000; z += 100) {
        out.length = 0;
        for (const c of rocksNear(x, z, DEFAULT_SEED, out)) { n++; expect(c.r).toBeGreaterThan(0.3); }
      }
    }
    expect(n).toBeGreaterThan(0);
  }, 30_000);
});

describe('a hero meets a boulder', () => {
  it('runs into the nearest boulder and is stopped by it (outside its circle all the way)', () => {
    // the nearest blocking boulder of a spot near the spawn
    const out: RockCircle[] = [];
    let rock: RockCircle | null = null, from = [0, 0];
    for (let x = -4000; x < 4000 && !rock; x += 120) {
      for (let z = -4000; z < 4000 && !rock; z += 120) {
        out.length = 0;
        rocksNear(x, z, DEFAULT_SEED, out);
        const c = out.find((r) => r.r > 1.2 && r.r < 3 && r.top > 1.5);
        if (c) { rock = c; from = [x, z]; }
      }
    }
    expect(rock).not.toBeNull();
    const c = rock!;
    // 7 m off, on the side the ground is flattest, running straight at it
    let best = 0, bestM = Infinity;
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      let m = 0;
      for (let d = 1.5; d <= 8; d += 0.5) {
        const x = c.x + Math.cos(a) * d, z = c.z + Math.sin(a) * d;
        const [e, w] = surfaceAt(x, z, DEFAULT_SEED);
        m = Math.max(m, Math.abs(e - surfaceAt(c.x, c.z, DEFAULT_SEED)[0]) / d + (e < w + 2.9 ? 9 : 0));
      }
      if (m < bestM) { bestM = m; best = a; }
    }
    void from;
    const sx = c.x + Math.cos(best) * (c.r + 7), sz = c.z + Math.sin(best) * (c.r + 7);
    const yaw = Math.atan2(c.x - sx, c.z - sz); // (the engine's heading: x = sin(yaw), z = cos(yaw))
    const s = createHeroState(sx, sz, yaw, DEFAULT_SEED);
    let closest = Infinity;
    for (let i = 0; i < 60 * 8; i++) {
      // (a foe's way: the hero pushing into a boulder climbs it, hero.test.ts)
      updateHero(s, { forward: 1, strafe: 0, sprint: false, jump: false, sneak: false, camYaw: yaw, noClimb: true }, 1 / 60, DEFAULT_SEED);
      closest = Math.min(closest, Math.hypot(s.x - c.x, s.z - c.z));
    }
    // (only its feet below the top count, and a hero may climb or slide: the circle is 0.35 m of body wider)
    expect(closest).toBeGreaterThan(c.r - 0.05);
  });
});
