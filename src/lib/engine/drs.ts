/**
 * §28 — Dynamic Resolution Scaling controller (pure, framework-free).
 * ---------------------------------------------------------------------------
 * Extracted from useTerrainEngine so the exact code the engine runs can be
 * exercised by tests in a closed loop (tests/drs.test.ts) instead of a copy.
 *
 * It holds 60 FPS. The engine reports every display refresh, drawn or skipped because the GPU still had frames in
 * flight, and the controller counts them over windowMs windows. A window is bad when it skipped refreshes and drew
 * fewer than targetFps frames: a 120 Hz display drawing 100 FPS is fine, and a 30 Hz one drawing every refresh is
 * not chased. A main-thread hitch skips no refresh (the GPU is idle after it), so above panicFps only the GPU lowers
 * the resolution; below it any window is bad, as browser back-pressure can slow the refreshes instead of skipping.
 * - Two bad windows in a row step down: by holdFactor, to holdFloor at the lowest; below panicFps by downFactor, to
 *   minScale.
 * - upDwellMs without a bad window steps up: by upFactor, or by 1 / downFactor below holdFloor. The step is on trial
 *   for upDwellMs: a bad window in that time undoes it, and that scale then waits backoffMs before the next try,
 *   twice as long per failure in a row (up to maxBackoffMs). A GPU just over budget so settles one step below it
 *   instead of pumping. Every change reallocates the TAA targets and restarts their history: keep changes rare.
 * - A window that holds a main-thread stall (a gap between refreshes over STALL_MS) is not judged above panicFps:
 *   the refreshes around a stall skip whatever the scale (in game, 50–100 ms stalls came with 3–7 skipped).
 */

export type DrsConfig = {
  warmupMs: number;       // ignore everything before this (shader compile, first frames)
  windowMs: number;       // refreshes are counted over windows this long
  targetFps: number;      // a window that skipped refreshes and drew fewer frames than this is bad
  panicFps: number;       // below this the scale may fall under holdFloor
  holdFactor: number;     // linear scale multiplier per step down while missing targetFps
  holdFloor: number;      // the lowest scale for missing targetFps above panicFps
  downFactor: number;     // linear scale multiplier per step down below panicFps
  upFactor: number;       // linear scale multiplier per step up at or above holdFloor
  upDwellMs: number;      // a step up waits this long without a bad window, and stays on trial as long
  backoffMs: number;      // a scale whose trial failed waits this long, twice as long per failure in a row
  maxBackoffMs: number;
  minScale: number;
  maxScale: number;
};

export type DrsState = {
  scale: number;
  winStart: number;       // the window counts the refreshes after this
  lastTick: number;
  ticks: number;
  drawn: number;
  stalled: boolean;       // the window holds a gap between refreshes over STALL_MS
  bad: number;            // bad windows in a row
  calmSince: number;      // the last change, bad window or pause
  upFrom: number | null;  // the scale before a step up still on trial
  ceiling: number;        // a scale whose trial failed: out of reach until ceilingUntil
  ceilingUntil: number;
  backoff: number;
};

export const DRS_HARDWARE: DrsConfig = {
  warmupMs: 2500,
  windowMs: 1000,
  targetFps: 59.5,
  panicFps: 22,
  holdFactor: 0.9,
  holdFloor: 0.7,
  downFactor: 0.85,
  upFactor: 1.05,
  upDwellMs: 5000,
  backoffMs: 30_000,
  maxBackoffMs: 120_000,
  minScale: 0.35,
  maxScale: 1.0,
};

/** Software rasterizers (SwiftShader, llvmpipe) start and stay small, and step down only below panicFps. */
export const DRS_SOFTWARE: DrsConfig = { ...DRS_HARDWARE, minScale: 0.15, maxScale: 0.25, holdFloor: 0.25 };

/** A longer gap between refreshes is a main-thread stall: 2.4 refreshes at 60 Hz, more than one at 30 Hz. */
const STALL_MS = 40;

export function createDrsState(cfg: DrsConfig): DrsState {
  return {
    scale: cfg.maxScale,
    winStart: 0,
    lastTick: -Infinity,
    ticks: 0,
    drawn: 0,
    stalled: false,
    bad: 0,
    calmSince: 0,
    upFrom: null,
    ceiling: Infinity,
    ceilingUntil: 0,
    backoff: cfg.backoffMs,
  };
}

/** Per-rendered-frame EMA of instantaneous FPS (α = 0.1), as the HUD shows it. */
export function updateFpsEma(fpsEma: number, renderDtSeconds: number): number {
  return fpsEma + (1 / Math.max(renderDtSeconds, 1e-4) - fpsEma) * 0.1;
}

function change(state: DrsState, scale: number, now: number): true {
  state.scale = scale;
  state.calmSince = now;
  state.bad = 0;
  state.upFrom = null;
  return true;
}

/**
 * Advance the controller once per display refresh; `drawn` is false when the GPU was too far behind to take a frame.
 * Mutates `state`; returns true when the resolution scale changed, which happens on drawn refreshes only.
 */
export function drsStep(state: DrsState, cfg: DrsConfig, drawn: boolean, now: number, t0: number): boolean {
  if (now - t0 <= cfg.warmupMs) return false;
  const gap = now - state.lastTick;
  if (gap > cfg.windowMs) {
    // the first refresh after warm-up or a pause (a hidden tab): count afresh
    state.lastTick = state.winStart = state.calmSince = now;
    state.ticks = state.drawn = 0;
    state.stalled = false;
    return false;
  }
  if (gap > STALL_MS) state.stalled = true;
  state.lastTick = now;
  state.ticks++;
  if (drawn) state.drawn++;
  if (!drawn || now - state.winStart < cfg.windowMs) return false;

  const fps = (state.drawn * 1000) / (now - state.winStart);
  // below panicFps a slow GPU may show as slow refreshes (browser back-pressure, software rendering), none skipped
  const bad = fps < cfg.panicFps || (state.drawn < state.ticks && fps < cfg.targetFps);
  const stalled = state.stalled;
  state.winStart = now;
  state.ticks = state.drawn = 0;
  state.stalled = false;

  if (bad) {
    state.calmSince = now;
    if (stalled && fps >= cfg.panicFps) return false;
    if (state.upFrom !== null) {
      // the step up was one too many: undo it, and that scale waits before the next try
      state.ceiling = state.scale;
      state.ceilingUntil = now + state.backoff;
      state.backoff = Math.min(2 * state.backoff, cfg.maxBackoffMs);
      return change(state, state.upFrom, now);
    }
    if (++state.bad < 2) return false;
    const next = fps < cfg.panicFps
      ? Math.max(cfg.minScale, state.scale * cfg.downFactor)
      : Math.max(cfg.holdFloor, state.scale * cfg.holdFactor);
    return next < state.scale && change(state, next, now);
  }

  state.bad = 0;
  if (now - state.calmSince < cfg.upDwellMs) return false;
  if (state.upFrom !== null) {
    // the step up held its trial
    state.upFrom = null;
    state.backoff = cfg.backoffMs;
    if (state.scale >= state.ceiling) state.ceiling = Infinity;
  }
  const from = state.scale;
  const next = Math.min(cfg.maxScale, from * (from < cfg.holdFloor ? 1 / cfg.downFactor : cfg.upFactor));
  if (next <= from || (next >= state.ceiling && now < state.ceilingUntil)) return false;
  change(state, next, now);
  state.upFrom = from;
  return true;
}
