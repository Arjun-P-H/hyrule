import {
  HILLSHADE_SIZE,
  sampleHillshadeRow,
  shadeHillshadeGrid,
} from '@/components/terrain/hillshadeCompute';

const grid = new Float32Array(HILLSHADE_SIZE * HILLSHADE_SIZE);

self.onmessage = (ev: MessageEvent<{ id: number; seed: number }>) => {
  const { id, seed } = ev.data;
  for (let row = 0; row < HILLSHADE_SIZE; row++) {
    sampleHillshadeRow(grid, row, seed);
  }
  const rgba = new Uint8ClampedArray(HILLSHADE_SIZE * HILLSHADE_SIZE * 4);
  shadeHillshadeGrid(grid, rgba);
  self.postMessage({ id, buffer: rgba.buffer }, { transfer: [rgba.buffer] });
};
