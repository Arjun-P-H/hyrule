/**
 * The impact sounds' page: bundled by bench/impactSounds.ts, served by bench/gpu/runner.ts to headless Chrome.
 * Renders combat/sfx.ts's 'impact' sound for each pair the config asks for (what struck, what it met, how fast) into
 * an OfflineAudioContext, one second each, and posts its samples (kind=sound, i).
 */
import { CombatSfx } from '../src/lib/combat/sfx';

const post = (path: string, body: BodyInit, headers: Record<string, string> = {}) => fetch(path, { method: 'POST', body, headers });
const postJSON = (path: string, obj: unknown) => post(path, JSON.stringify(obj), { 'content-type': 'application/json' });
const fail = (msg: unknown) => postJSON('/error', { message: String(msg instanceof Error ? msg.stack : msg) });
window.addEventListener('error', (e) => { void fail(e.error || e.message); });
window.addEventListener('unhandledrejection', (e) => { void fail(e.reason); });

const RATE = 48000;

/** The impact of m on n at `speed` m/s, heard where it happened, as CombatSfx plays it. */
async function rendered(m: number, n: number, speed: number): Promise<Float32Array> {
  const ctx = new OfflineAudioContext(1, RATE, RATE);
  // (CombatSfx plays only to a running context, and makes its own: it is handed this one)
  Object.defineProperty(ctx, 'state', { get: () => 'running' });
  const sfx = new CombatSfx(), win = window as unknown as { AudioContext: unknown };
  const real = win.AudioContext;
  win.AudioContext = function offline() { return ctx; };
  try { sfx.wake(); } finally { win.AudioContext = real; }
  const e = { type: 'impact' as const, x: 0, y: 0, z: 0.2, a: speed, m, n };
  sfx.play(e, 0, 0, 0, 0);
  return (await ctx.startRendering()).getChannelData(0);
}

async function main(): Promise<void> {
  const cfg = (await (await fetch('/config')).json()) as { pairs: Array<[number, number, number]> };
  for (let i = 0; i < cfg.pairs.length; i++) {
    const [m, n, speed] = cfg.pairs[i];
    const s = await rendered(m, n, speed);
    await post(`/blob?kind=sound&i=${i}`, s.slice().buffer as ArrayBuffer);
  }
  await postJSON('/done', { count: cfg.pairs.length });
}

main().catch(fail);
