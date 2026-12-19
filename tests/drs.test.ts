import { describe, it, expect } from 'bun:test';
import { DRS_HARDWARE, DRS_SOFTWARE, createDrsState, drsStep, type DrsConfig } from '../src/lib/engine/drs';

/**
 * §28 — closed-loop DRS harness. Simulates what the engine's frame loop does with the real controller: a display
 * refreshing at `hz` (one engine tick each), a GPU taking cost(scale, t) ms per frame (± jitter), and a tick that
 * skips its frame while `inFlight` frames are still on the GPU (WebGL2's fence: 1; WebGPU: 2). Every tick tells
 * drsStep whether it drew. Returns the scale changes and the drawn frame rate.
 */
function simulate(o: {
  cost: (scale: number, tMs: number) => number;
  seconds: number;
  cfg?: DrsConfig;
  hz?: number;
  inFlight?: 1 | 2;
  jitter?: number;
}) {
  const cfg = o.cfg ?? DRS_HARDWARE, V = 1000 / (o.hz ?? 60), state = createDrsState(cfg);
  let rnd = 0x9e3779b9;
  const noise = () => {
    rnd = (Math.imul(rnd, 1664525) + 1013904223) >>> 0;
    return rnd / 4294967296 - 0.5;
  };
  const queue: number[] = []; // when each frame still on the GPU finishes
  let gpuFreeAt = 0;
  const changes: Array<{ t: number; scale: number; dir: number }> = [];
  const drawnAt: number[] = [];
  for (let k = 1; k * V <= o.seconds * 1000; k++) {
    const now = k * V;
    while (queue.length && queue[0] <= now) queue.shift();
    const drawn = queue.length < (o.inFlight ?? 1);
    if (drawn) {
      gpuFreeAt = Math.max(now, gpuFreeAt) + o.cost(state.scale, now) * (1 + (o.jitter ?? 0.05) * noise());
      queue.push(gpuFreeAt);
      drawnAt.push(now);
    }
    const before = state.scale;
    if (drsStep(state, cfg, drawn, now, 0)) {
      changes.push({ t: now, scale: state.scale, dir: Math.sign(state.scale - before) });
    }
  }
  const end = o.seconds * 1000;
  const fps = (from: number) => drawnAt.filter((t) => t > from).length / ((end - from) / 1000);
  let reversals = 0;
  for (let i = 1; i < changes.length; i++) if (changes[i].dir !== changes[i - 1].dir) reversals++;
  // a step up undone by the very next change while on trial: a failed one
  const failedProbes = changes
    .filter((c, i) => c.dir > 0 && changes[i + 1]?.dir < 0 && changes[i + 1].t - c.t <= cfg.upDwellMs + cfg.windowMs)
    .map((c) => c.t);
  return { state, changes, reversals, fps, failedProbes };
}

// A Retina window (2880×1620), the hero by a camp, Medium: 10.45 ms + 8.05 ms × scale² of GPU time (an M1 Air
// measured 14.5 / 18.5 / 28.7 ms at the presets' 0.35 / 0.5 / 0.75 internal scale, 2026-12-19): 54 fps at full scale.
const RETINA_HERO = (s: number) => 10.45 + 8.05 * s * s;

describe('§28 DRS controller — closed loop on the engine’s real code', () => {
  it('a GPU just over the 60 Hz budget: steps down until every refresh draws, then holds 60', () => {
    for (const inFlight of [1, 2] as const) {
      const r = simulate({ cost: RETINA_HERO, seconds: 180, inFlight });
      expect(r.fps(60_000)).toBeGreaterThanOrEqual(59.5);
      expect(r.state.scale).toBeGreaterThan(0.75);
      expect(r.state.scale).toBeLessThan(0.9);
      expect(r.changes.length).toBeLessThanOrEqual(12);
    }
  });

  it('a scale that failed stays out of reach, twice as long after each failure in a row', () => {
    const cfg = DRS_HARDWARE;
    const r = simulate({ cost: RETINA_HERO, seconds: 900, inFlight: 2 });
    expect(r.failedProbes.length).toBeGreaterThanOrEqual(4);
    r.failedProbes.slice(1).forEach((t, i) => {
      const wait = Math.min(cfg.backoffMs * 2 ** i, cfg.maxBackoffMs);
      expect(t - r.failedProbes[i]).toBeGreaterThanOrEqual(wait);
      expect(t - r.failedProbes[i]).toBeLessThan(wait + 10_000); // and it does try again
    });
  });

  it('a scene that fits keeps full scale: no change at all', () => {
    for (const inFlight of [1, 2] as const) {
      const r = simulate({ cost: () => 12, seconds: 120, inFlight }); // the Retina window walking: 12 ms
      expect(r.changes.length).toBe(0);
    }
  });

  it('returns to full scale once a heavy stretch is over', () => {
    const r = simulate({ cost: (s, t) => (t < 60_000 ? RETINA_HERO(s) : 5 + 4 * s * s), seconds: 400, inFlight: 2 });
    expect(r.changes.some((c) => c.dir < 0 && c.t < 60_000)).toBe(true);
    expect(r.state.scale).toBe(DRS_HARDWARE.maxScale);
  });

  it('a refresh rate the GPU keeps up with is never chased: 30 Hz, and 120 Hz at 100 fps', () => {
    // a 30 Hz display (or a browser saving power, or a main thread that only manages 30 ticks): 20 ms frames fit
    expect(simulate({ cost: () => 20, seconds: 60, hz: 30 }).changes.length).toBe(0);
    // a 120 Hz display with the GPU drawing 100 fps: above 60 there is nothing to hold
    expect(simulate({ cost: () => 10, seconds: 60, hz: 120, inFlight: 2 }).changes.length).toBe(0);
  });

  it('a weak GPU: the hold rule stops at holdFloor, and above panicFps the scale stays there', () => {
    const r = simulate({ cost: (s) => 2 + 38 * s * s, seconds: 120 }); // 40 ms at full scale: 20 fps
    expect(r.state.scale).toBeCloseTo(DRS_HARDWARE.holdFloor, 6);
    expect(r.fps(60_000)).toBeGreaterThanOrEqual(DRS_HARDWARE.panicFps);
    expect(r.reversals).toBe(0);
  });

  it('sustained 14 FPS load: falls below holdFloor only while under panicFps, then holds (no thrash)', () => {
    const r = simulate({ cost: (s) => 5 + 66.4 * s * s, seconds: 120 }); // 71.4 ms at full scale
    expect(r.changes.length).toBeGreaterThan(0);
    expect(r.changes.every((c) => c.dir < 0)).toBe(true);
    expect(r.changes.filter((c) => c.t > 60_000).length).toBe(0);
    expect(r.fps(60_000)).toBeGreaterThanOrEqual(DRS_HARDWARE.panicFps);
    expect(r.state.scale).toBeGreaterThan(DRS_HARDWARE.minScale);
    expect(r.state.scale).toBeLessThan(DRS_HARDWARE.holdFloor);
  });

  it('never leaves [minScale, maxScale] for hardware and software configs', () => {
    for (const cfg of [DRS_HARDWARE, DRS_SOFTWARE]) {
      const heavy = simulate({ cfg, cost: (s) => 50 + 400 * s * s, seconds: 60 });
      const light = simulate({ cfg, cost: (s) => 0.5 + s * s, seconds: 60 });
      for (const r of [heavy, light]) {
        for (const c of r.changes) {
          expect(c.scale).toBeGreaterThanOrEqual(cfg.minScale - 1e-12);
          expect(c.scale).toBeLessThanOrEqual(cfg.maxScale + 1e-12);
        }
      }
      expect(heavy.state.scale).toBeCloseTo(cfg.minScale, 12);
      expect(light.state.scale).toBeCloseTo(cfg.maxScale, 12);
    }
  });

  it('warm-up and a long pause (a hidden tab) are not missed frames', () => {
    const cfg = DRS_HARDWARE, state = createDrsState(cfg), V = 1000 / 60;
    for (let t = 0; t <= cfg.warmupMs; t += V) expect(drsStep(state, cfg, false, t, 0)).toBe(false);
    // drawn for 5 s, ten seconds without a tick, drawn again
    for (let t = cfg.warmupMs + V; t < cfg.warmupMs + 5000; t += V) expect(drsStep(state, cfg, true, t, 0)).toBe(false);
    for (let t = cfg.warmupMs + 15_000; t < cfg.warmupMs + 25_000; t += V) {
      expect(drsStep(state, cfg, true, t, 0)).toBe(false);
    }
    expect(state.scale).toBe(cfg.maxScale);
  });
});
