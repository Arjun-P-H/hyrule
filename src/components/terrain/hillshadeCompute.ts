import { clamp, elevation } from '@/lib/terrainMath';
import { LIGHT, SPAWN, VALLEY } from '@/lib/constants';

export const HILLSHADE_SIZE = 200;
export const HILLSHADE_EXTENT = 3600.0;

function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

const SUN = LIGHT.sunDir;
const SL = Math.hypot(SUN[0], SUN[1], SUN[2]);
const SX = SUN[0] / SL;
const SY = SUN[1] / SL;
const SZ = SUN[2] / SL;
const STEP = HILLSHADE_EXTENT / (HILLSHADE_SIZE - 1);

export function shadeHillshadeGrid(
  data: Float32Array,
  outRgba: Uint8ClampedArray,
): void {
  const size = HILLSHADE_SIZE;
  for (let i = 0; i < size; i++) {
    const rowOff = i * size;
    const prevRow = Math.max(i - 1, 0) * size;
    const nextRow = Math.min(i + 1, size - 1) * size;
    for (let j = 0; j < size; j++) {
      const e = data[rowOff + j];
      const eL = data[rowOff + Math.max(j - 1, 0)];
      const eR = data[rowOff + Math.min(j + 1, size - 1)];
      const eD = data[prevRow + j];
      const eU = data[nextRow + j];
      const gx = (eR - eL) / (2 * STEP);
      const gz = (eU - eD) / (2 * STEP);
      const gl = Math.hypot(gx, 1, gz);
      const ndl = Math.max((-gx / gl) * SX + (1 / gl) * SY + (-gz / gl) * SZ, 0);

      let r: number;
      let g: number;
      let b: number;
      if (e < VALLEY.wLevel) {
        const d = clamp((VALLEY.wLevel - e) / 22, 0, 1);
        r = lerp(0.10, 0.03, d);
        g = lerp(0.30, 0.10, d);
        b = lerp(0.29, 0.13, d);
      } else {
        let tr: number;
        let tg: number;
        let tb: number;
        const he = clamp((e - 40) / 700, 0, 1);
        if (he < 0.5) {
          const t2 = he * 2;
          tr = lerp(0.31, 0.43, t2);
          tg = lerp(0.43, 0.39, t2);
          tb = lerp(0.19, 0.34, t2);
        } else {
          const t2 = (he - 0.5) * 2;
          tr = lerp(0.43, 0.92, t2);
          tg = lerp(0.39, 0.93, t2);
          tb = lerp(0.34, 0.95, t2);
        }
        const shade = 0.30 + 0.70 * ndl;
        r = tr * shade;
        g = tg * shade;
        b = tb * shade;
      }
      const o = (rowOff + j) * 4;
      outRgba[o] = Math.round(Math.min(255, r * 255));
      outRgba[o + 1] = Math.round(Math.min(255, g * 255));
      outRgba[o + 2] = Math.round(Math.min(255, b * 255));
      outRgba[o + 3] = 255;
    }
  }
}

export function sampleHillshadeRow(
  data: Float32Array,
  row: number,
  seed: number,
): void {
  const z = SPAWN.z - HILLSHADE_EXTENT / 2 + row * STEP;
  const x0 = SPAWN.x - HILLSHADE_EXTENT / 2;
  const base = row * HILLSHADE_SIZE;
  for (let j = 0; j < HILLSHADE_SIZE; j++) {
    data[base + j] = elevation(x0 + j * STEP, z, seed, 0);
  }
}
