/**
 * The physics switch (on unless ?physics=off) in the real game, in headless Chrome against a production build.
 * ---------------------------------------------------------------------------
 *   bun bench/physics.ts             off: no engine code is fetched; on: the session is handed to combat, the page draws on
 *   bun bench/physics.ts --cost      the frame's CPU time, off / on / on / off (bench/play.ts, uncapped)
 *   --no-build                       serve the .next/verify-build that is there (and leave it there)
 *
 * It builds and serves by itself into .next/verify-build: bench/lib/server.ts would build into .next, where the
 * previews live, and `next build` rewrites tsconfig.json, which is put back at the end.
 */
import path from 'node:path';
import { existsSync, rmSync } from 'node:fs';
import { launchChrome, connectToPage, type CDPSession } from './lib/chrome';
import { runPlaySession } from './play';

const ROOT = path.resolve(import.meta.dir, '..');
const DIST = '.next/verify-build', PORT = 3491, BASE = `http://localhost:${PORT}`;
const ENV = { ...process.env, NEXT_DIST_DIR: DIST, NODE_ENV: 'production' };
const NEXT = path.join(ROOT, 'node_modules/.bin/next');
/** A name only the engine's chunks hold. */
const MARK = 'HeightFieldShapeSettings';

async function evalJson<T>(cdp: CDPSession, expression: string): Promise<T> {
  const r = await cdp.send<{ result: { value: T }; exceptionDetails?: { text: string } }>('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
  return r.result.value;
}

/** 20 s of /game as the hero; what was seen of the switch. */
async function visit(on: boolean): Promise<{ ready: number; said: string[]; engineScripts: number; frames: number; mode: string; flag: string | null }> {
  const chrome = await launchChrome({ url: 'about:blank', remoteDebugging: true });
  try {
    const cdp = await connectToPage(chrome.wsEndpoint!);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    const said: string[] = [];
    cdp.on('Runtime.consoleAPICalled', (p) => {
      const e = p as { type: string; args: Array<{ value?: unknown; description?: string }> };
      if (e.type === 'error' || e.type === 'warning') said.push(`${e.type}: ${e.args.map((a) => String(a.value ?? a.description ?? '')).join(' ')}`);
    });
    cdp.on('Runtime.exceptionThrown', (p) => said.push(`error: ${(p as { exceptionDetails: { text: string } }).exceptionDetails.text}`));
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `window.__raf = 0; (function tick() { window.__raf++; requestAnimationFrame(tick); })();` });
    const loaded = new Promise<void>((r) => cdp.on('Page.loadEventFired', () => r()));
    await cdp.send('Page.navigate', { url: `${BASE}/game?solo=1&foes=0${on ? '' : '&physics=off'}` });
    await loaded;
    const t0 = Date.now();
    let ready = -1, mode = '';
    const flag = () => evalJson<string | null>(cdp, `document.querySelector('canvas')?.dataset.physics ?? null`);
    while (Date.now() - t0 < 20000) {
      if (!mode) {
        mode = await evalJson<string>(cdp, `document.querySelector('[data-engine-mode]')?.getAttribute('data-engine-mode') ?? ''`);
        // (the session starts in the hero's branch of the frame)
        if (mode && mode !== 'hero') for (const type of ['keyDown', 'keyUp']) await cdp.send('Input.dispatchKeyEvent', { type, code: 'KeyV', key: 'v', windowsVirtualKeyCode: 86 });
      }
      if (ready < 0 && await flag() === 'jolt') ready = Date.now() - t0;
      await Bun.sleep(250);
    }
    const f0 = await evalJson<number>(cdp, `__raf`);
    await Bun.sleep(1000);
    const frames = await evalJson<number>(cdp, `__raf`) - f0;
    // (every script the page fetched, its workers' too, read again from the cache)
    const engineScripts = await evalJson<number>(cdp, `(async () => {
      const urls = [...new Set(performance.getEntriesByType('resource').map((e) => e.name).filter((u) => /\\.js(\\?|$)/.test(u)))];
      let n = 0;
      for (const u of urls) if ((await (await fetch(u)).text()).includes('${MARK}')) n++;
      return n;
    })()`);
    return { ready, said, engineScripts, frames, mode, flag: await flag() };
  } finally {
    await chrome.close();
  }
}

async function smoke(): Promise<boolean> {
  let ok = true;
  const off = await visit(false);
  const offBad = [
    off.flag !== null && `canvas.dataset.physics is ${off.flag}`,
    off.engineScripts > 0 && `${off.engineScripts} engine script(s) fetched`,
    off.said.some((s) => s.startsWith('error')) && `console: ${off.said.filter((s) => s.startsWith('error')).join(' | ')}`,
    off.frames < 5 && `the page drew ${off.frames} frames in a second`,
  ].filter(Boolean);
  console.log(offBad.length ? `off: FAILED (${offBad.join('; ')})` : 'off: ok');
  if (offBad.length) ok = false;

  const on = await visit(true);
  const onBad = [
    (on.ready < 0 || on.ready > 15000) && `no session within 15 s (mode ${on.mode || 'none'})`,
    on.engineScripts === 0 && 'no engine script was fetched',
    on.said.some((s) => /physics/i.test(s)) && `console: ${on.said.filter((s) => /physics/i.test(s)).join(' | ')}`,
    on.said.some((s) => s.startsWith('error')) && `console: ${on.said.filter((s) => s.startsWith('error')).join(' | ')}`,
    on.frames < 5 && `the page drew ${on.frames} frames in a second`,
  ].filter(Boolean);
  console.log(onBad.length ? `on: FAILED (${onBad.join('; ')})` : `on: ok, engine ready after ${on.ready} ms`);
  if (onBad.length) ok = false;
  return ok;
}

async function cost(): Promise<boolean> {
  const p50: number[][] = [[], []];
  const order = [false, true, true, false];
  for (let i = 0; i < order.length; i++) {
    if (i) await Bun.sleep(20000); // (the machine cools: a long A/B throttles)
    const on = order[i];
    const r = await runPlaySession(BASE, { seconds: 30, mode: 'hero', uncapped: true, renderer: 'auto', ...(on ? {} : { query: 'physics=off' }) });
    if (!r.cpuMs) { console.log(`${on ? 'on' : 'off'}: no CPU times (not uncapped?)`); return false; }
    p50[+on].push(r.cpuMs.p50);
    console.log(`${on ? 'on ' : 'off'}: cpu p50 ${r.cpuMs.p50.toFixed(3)} ms, p95 ${r.cpuMs.p95.toFixed(3)} ms, ${r.rafPerSec.toFixed(0)} frames/s`);
  }
  const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;
  const d = mean(p50[1]) - mean(p50[0]);
  console.log(`cost: ${d >= 0 ? '+' : ''}${d.toFixed(3)} ms a frame (mean p50 on − off; limit 0.3)`);
  return d <= 0.3;
}

const noBuild = process.argv.includes('--no-build');
let server: ReturnType<typeof Bun.spawn> | null = null;
let ok = false;
try {
  if (!noBuild || !existsSync(path.join(ROOT, DIST))) {
    const b = Bun.spawn([NEXT, 'build'], { cwd: ROOT, env: ENV, stdout: 'ignore', stderr: 'inherit' });
    if (await b.exited !== 0) throw new Error('next build failed');
  }
  server = Bun.spawn([NEXT, 'start', '-p', String(PORT)], { cwd: ROOT, env: ENV, stdout: 'ignore', stderr: 'ignore' });
  let up = false;
  for (let i = 0; i < 100 && !up; i++) {
    up = await fetch(`${BASE}/game`).then((r) => r.status === 200, () => false);
    if (!up) await Bun.sleep(200);
  }
  if (!up) throw new Error(`no answer from ${BASE}/game`);
  ok = process.argv.includes('--cost') ? await cost() : await smoke();
} finally {
  server?.kill();
  Bun.spawnSync(['git', 'checkout', '--', 'tsconfig.json'], { cwd: ROOT });
  if (!noBuild) rmSync(path.join(ROOT, DIST), { recursive: true, force: true });
}
process.exit(ok ? 0 : 1);
