/**
 * Physics is always on in the real game, in headless Chrome against a production build: the session is handed to combat
 * and the page draws on, with ?physics=off in the URL too (it is not heard), and when the engine fails to start once (its
 * wasm refused, as short of memory: it is asked for again 10 s later). A failed download of its code is not tried: the
 * bundler keeps a failed chunk as failed, so only loading the page again brings it.
 * ---------------------------------------------------------------------------
 *   bun bench/physics.ts             the three visits
 *   --no-build                       serve the .next/verify-build that is there (and leave it there)
 *
 * It builds and serves by itself into .next/verify-build: bench/lib/server.ts would build into .next, where the
 * previews live, and `next build` rewrites tsconfig.json, which is put back at the end.
 */
import path from 'node:path';
import { existsSync, rmSync } from 'node:fs';
import { launchChrome, connectToPage, type CDPSession } from './lib/chrome';

const ROOT = path.resolve(import.meta.dir, '..');
const DIST = '.next/verify-build', PORT = 3491, BASE = `http://localhost:${PORT}`;
const ENV = { ...process.env, NEXT_DIST_DIR: DIST, NODE_ENV: 'production' };
const NEXT = path.join(ROOT, 'node_modules/.bin/next');
/** A name only the engine's own code holds (its glue to the wasm; its class names are in the game's chunks too). */
const MARK = '_emscripten_bind_';

async function evalJson<T>(cdp: CDPSession, expression: string): Promise<T> {
  const r = await cdp.send<{ result: { value: T }; exceptionDetails?: { text: string } }>('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
  return r.result.value;
}

/** 20 s of /game as the hero (30 s if the engine is made to fail once), `query` added to its URL; what was seen of the engine. */
async function visit(query: string, failFirst: boolean): Promise<{ ready: number; said: string[]; engineScripts: number; frames: number; mode: string; flag: string | null }> {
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
    // (the engine's wasm is the only wasm the game makes: the first making of it fails, as short of memory)
    if (failFirst) await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => { const make = WebAssembly.instantiate; let failed = false; WebAssembly.instantiate = function (...a) { if (failed) return make.apply(this, a); failed = true; return Promise.reject(new Error('bench: no memory for the engine')); }; })();` });
    const loaded = new Promise<void>((r) => cdp.on('Page.loadEventFired', () => r()));
    await cdp.send('Page.navigate', { url: `${BASE}/game?solo=1&foes=0${query}` });
    await loaded;
    const t0 = Date.now();
    let ready = -1, mode = '';
    const flag = () => evalJson<string | null>(cdp, `document.querySelector('canvas')?.dataset.physics ?? null`);
    while (Date.now() - t0 < (failFirst ? 30000 : 20000)) {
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
  for (const [name, query, failFirst] of [['plain', '', false], ['?physics=off', '&physics=off', false], ['the engine failed to start once', '', true]] as const) {
    const v = await visit(query, failFirst), within = failFirst ? 25000 : 15000;
    const errors = v.said.filter((s) => s.startsWith('error')), physics = v.said.filter((s) => /physics/i.test(s));
    const bad = [
      (v.ready < 0 || v.ready > within) && `no session within ${within / 1000} s (mode ${v.mode || 'none'})`,
      v.engineScripts === 0 && 'no engine script was fetched',
      failFirst ? !physics.some((s) => /trying again/.test(s)) && `no word of trying again (console: ${v.said.join(' | ') || 'nothing'})`
        : physics.length > 0 && `console: ${physics.join(' | ')}`,
      !failFirst && errors.length > 0 && `console: ${errors.join(' | ')}`,
      v.frames < 5 && `the page drew ${v.frames} frames in a second`,
    ].filter(Boolean);
    console.log(`${name}: ${bad.length ? `FAILED (${bad.join('; ')})` : `ok, engine ready after ${v.ready} ms`}${failFirst ? ` (console: ${v.said.join(' | ') || 'nothing'})` : ''}`);
    if (bad.length) ok = false;
  }
  return ok;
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
  ok = await smoke();
} finally {
  server?.kill();
  Bun.spawnSync(['git', 'checkout', '--', 'tsconfig.json'], { cwd: ROOT });
  if (!noBuild) rmSync(path.join(ROOT, DIST), { recursive: true, force: true });
}
process.exit(ok ? 0 : 1);
