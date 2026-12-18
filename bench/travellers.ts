/**
 * Travellers' contact sheet: one traveller of each kind at a steady walk, framed from behind.
 * ---------------------------------------------------------------------------
 *   bun bench/travellers.ts frames [--t=60]   one traveller of each kind at real second t, framed from behind at 3.5 m
 *                                             → bench/out/.cache/framed-travellers.json. Render it with
 *                                             `bun bench/webgpu.ts hero --config=travellers --frames=all`.
 *   bun bench/travellers.ts sheet             the centre half of each WebGPU render, in frame (spec) order, side by
 *                                             side → bench/out/travellers-sheet.png
 */

import path from 'node:path';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { CameraFrame } from './spline';
import { decodePNG, encodePNG } from './lib/image';
import { elevation } from '../src/lib/terrainMath';
import { DEFAULT_SEED, SPAWN } from '../src/lib/constants';
import { CELL, compileCell, poseAt, type Compiled } from '../src/lib/hero/travellers';
import { TravellerCast } from '../src/lib/hero/travellerCast';

const ROOT = path.resolve(import.meta.dir, '..');
const OUT = path.join(ROOT, 'bench/out');
const SEED = DEFAULT_SEED;
const DT = 1 / 60;
const HALF = 8;                                    // cells either side of the spawn cell (the square the travellers are taken from)
const KINDS = ['Ashfen', 'Tallowmere', 'Fernwhistle', 'Saltreach', 'Rushcairn'];
const args = process.argv.slice(2);
const mode = args[0] ?? 'frames';
const opt = (k: string, d: string) => args.find((a) => a.startsWith(`--${k}=`))?.split('=')[1] ?? d;
const FRAMED = path.join(OUT, '.cache', 'framed-travellers.json');
const DIR = path.join(OUT, 'webgpu', 'hero-travellers');

/** The first traveller of each kind in the square of cells round spawn, on the seed's own loops, with its cell. */
function oneOfEachKind(seed: number): { cx: number; cz: number; c: Compiled }[] {
  const sx = Math.floor(SPAWN.x / CELL), sz = Math.floor(SPAWN.z / CELL);
  const found = new Map<string, { cx: number; cz: number; c: Compiled }>();
  for (let i = -HALF; i < HALF && found.size < KINDS.length; i++) {
    for (let j = -HALF; j < HALF && found.size < KINDS.length; j++) {
      const c = compileCell(sx + i, sz + j, seed);
      if (c && !found.has(c.name)) found.set(c.name, { cx: sx + i, cz: sz + j, c });
    }
  }
  return KINDS.map((k) => {
    const f = found.get(k);
    if (!f) throw new Error(`no ${k} in the square round spawn on seed ${seed}`);
    return f;
  });
}

/** One frame per kind. The traveller's slot is found in a cast held on it; the rig is warmed up over 3 s; the camera stands 3.5 m behind, 2 m above the ground there. */
function frames(): void {
  const T = Number(opt('t', '60'));
  const framed: CameraFrame[] = oneOfEachKind(SEED).map(({ cx, cz, c }, i) => {
    const cast = new TravellerCast();
    for (let k = 0; k < 400; k++) {
      const q = poseAt(c, T);
      cast.step(SEED, T, DT, q.x, q.z);
    }
    for (let k = 0; k <= 180; k++) {
      const t = T - 3 + k * DT;
      const q = poseAt(c, t);
      cast.step(SEED, t, DT, q.x, q.z);
    }
    // The cast compiles its own copy of each cell, so the slot is found by cell, not by object.
    const slot = (cast as unknown as { slots: { e: { cx: number; cz: number } | null }[] }).slots.findIndex((s) => s.e?.cx === cx && s.e?.cz === cz);
    if (slot < 0) throw new Error(`${c.name} holds no render slot`);
    const p = poseAt(c, T);
    const x = p.x - Math.sin(p.yaw) * 3.5, z = p.z - Math.cos(p.yaw) * 3.5;
    const y = elevation(x, z, SEED, 0) + 2;
    console.log(`  ${c.name.padEnd(12)} dress ${c.dress} kit ${JSON.stringify(c.kit)} state ${p.state} at (${p.x.toFixed(1)}, ${p.z.toFixed(1)})`);
    return { frame: i, x, y, z, yaw: p.yaw, pitch: -0.08, scene: c.name, hero: Array.from(cast.packOne(slot, x, y, z)) };
  });
  mkdirSync(path.dirname(FRAMED), { recursive: true });
  writeFileSync(FRAMED, JSON.stringify(framed));
  console.log(`${framed.length} frames at t=${T} → ${FRAMED}`);
}

/** The centre half of each WebGPU render, side by side in frame order. Names come from the frames file. */
function sheet(): void {
  const framed: CameraFrame[] = JSON.parse(readFileSync(FRAMED, 'utf8'));
  const variant = opt('variant', 'raster128');
  const files = readdirSync(DIR).filter((f) => f.startsWith(`${variant}_f`) && f.endsWith('.png')).sort();
  if (files.length !== framed.length) {
    throw new Error(`${files.length} ${variant} renders in ${DIR}, expected ${framed.length}: run bun bench/webgpu.ts hero --config=travellers --frames=all`);
  }
  const imgs = files.map((f) => decodePNG(new Uint8Array(readFileSync(path.join(DIR, f)))));
  const { width: w, height: h } = imgs[0];
  const cw = Math.floor(w / 2), x0 = Math.floor((w - cw) / 2), n = imgs.length;
  const data = new Uint8Array(cw * n * h * 4);
  imgs.forEach((img, k) => {
    for (let y = 0; y < h; y++) {
      const src = (y * w + x0) * 4, dst = (y * cw * n + k * cw) * 4;
      data.set(img.data.subarray(src, src + cw * 4), dst);
    }
  });
  const outFile = path.join(OUT, 'travellers-sheet.png');
  writeFileSync(outFile, encodePNG({ width: cw * n, height: h, data }));
  console.log(`${framed.map((f) => f.scene).join(' | ')} → ${outFile}`);
}

if (mode === 'frames') frames();
else if (mode === 'sheet') sheet();
else throw new Error(`unknown mode ${mode}: frames | sheet`);
