'use client';

/**
 * Hillshade relief map — the CPU twin rendered as a 2D vista (spec §30 panel).
 * Samples E(x, z) on a grid around the tuned spawn, shades with the §17
 * analytic normal against the contract sun, and paints the water plane at
 * W_LEVEL. Runs off the main thread in a Web Worker (with time-budgeted
 * main-thread fallback) and reserves explicit 1:1 dimensions to avoid CLS.
 */

import { useEffect, useRef } from 'react';
import { DEFAULT_SEED } from '@/lib/constants';
import {
  HILLSHADE_SIZE,
  sampleHillshadeRow,
  shadeHillshadeGrid,
} from '@/components/terrain/hillshadeCompute';

function drawOverlay(ctx: CanvasRenderingContext2D, size: number) {
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(size / 2 - 7, size / 2);
  ctx.lineTo(size / 2 + 7, size / 2);
  ctx.moveTo(size / 2, size / 2 - 7);
  ctx.lineTo(size / 2, size / 2 + 7);
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.font = '9px monospace';
  ctx.fillText('spawn', size / 2 + 10, size / 2 + 3);
  ctx.fillText('N', 5, 12);
  ctx.beginPath();
  ctx.moveTo(6, 16);
  ctx.lineTo(6, 26);
  ctx.stroke();
}

export default function HillshadePanel({
  seed = DEFAULT_SEED,
}: {
  seed?: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const workerRef = useRef<Worker | null>(null);
  const reqIdRef = useRef(0);
  const renderedOnceRef = useRef(false);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    canvas.width = HILLSHADE_SIZE;
    canvas.height = HILLSHADE_SIZE;

    if (typeof Worker === 'undefined') return;

    let worker: Worker | null = null;
    try {
      worker = new Worker(new URL('./hillshade.worker.ts', import.meta.url));
      worker.onmessage = (ev: MessageEvent<{ id: number; buffer: ArrayBuffer }>) => {
        if (ev.data.id !== reqIdRef.current) return;
        const pixels = new Uint8ClampedArray(ev.data.buffer);
        ctx.putImageData(new ImageData(pixels, HILLSHADE_SIZE, HILLSHADE_SIZE), 0, 0);
        drawOverlay(ctx, HILLSHADE_SIZE);
      };
      workerRef.current = worker;
    } catch {
      workerRef.current = null;
    }

    return () => {
      worker?.terminate();
      workerRef.current = null;
      renderedOnceRef.current = false;
    };
  }, []);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let cancelled = false;
    let rafId = 0;
    let delayId: number | null = null;

    const run = () => {
      if (cancelled) return;
      const reqId = ++reqIdRef.current;
      const worker = workerRef.current;
      if (worker) {
        worker.postMessage({ id: reqId, seed });
        return;
      }

      // Main-thread fallback with strict < 6ms per-frame slice budget
      const data = new Float32Array(HILLSHADE_SIZE * HILLSHADE_SIZE);
      let row = 0;
      const sample = () => {
        if (cancelled || reqId !== reqIdRef.current) return;
        const sliceStart = performance.now();
        while (row < HILLSHADE_SIZE) {
          sampleHillshadeRow(data, row, seed);
          row++;
          if (performance.now() - sliceStart >= 6) break;
        }
        if (row >= HILLSHADE_SIZE) {
          const img = ctx.createImageData(HILLSHADE_SIZE, HILLSHADE_SIZE);
          shadeHillshadeGrid(data, img.data);
          ctx.putImageData(img, 0, 0);
          drawOverlay(ctx, HILLSHADE_SIZE);
          return;
        }
        rafId = requestAnimationFrame(sample);
      };
      rafId = requestAnimationFrame(sample);
    };

    if (!renderedOnceRef.current) {
      renderedOnceRef.current = true;
      run();
    } else {
      delayId = window.setTimeout(run, 120);
    }

    return () => {
      cancelled = true;
      if (delayId !== null) window.clearTimeout(delayId);
      cancelAnimationFrame(rafId);
    };
  }, [seed]);

  return (
    <canvas
      ref={ref}
      width={HILLSHADE_SIZE}
      height={HILLSHADE_SIZE}
      className="block aspect-square h-auto w-full rounded-lg border border-stone-800"
      style={{ imageRendering: 'pixelated' }}
      role="img"
      aria-label="Hillshade relief map of the terrain field around the spawn point, computed live by the CPU twin"
    />
  );
}
