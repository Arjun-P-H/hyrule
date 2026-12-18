/**
 * The engine's worker threads (docs/PHYSICS.md, "Threads"): engine steps on Jolt's multithread build, with 0 to 4
 * worker threads, against the single-thread build the game loads, on the same scenes, in headless Chrome
 * (bench/physicsThreadsPage.ts), in the page (where the game steps its physics) and in a worker of it. A page can have
 * threads only when cross-origin isolated (the COOP and COEP headers): this bench's own server sends them; the game's
 * server does not.
 *
 *   bun bench/physicsThreads.ts
 */
import path from 'node:path';
import { launchChrome } from './lib/chrome';

const DIST = path.join(import.meta.dir, '../node_modules/jolt-physics/dist');
const built = await Bun.build({ entrypoints: [path.join(import.meta.dir, 'physicsThreadsPage.ts')], format: 'esm', target: 'browser', external: ['jolt-physics'] });
if (!built.success) throw new AggregateError(built.logs, 'the page did not build');
// (the engine unbundled, from where its workers load it again: the multithread build makes them from its own URL; by
// URL, not an import map, which a worker does not have)
const pageJs = (await built.outputs[0].text())
  .replaceAll('"jolt-physics/wasm-compat-multithread"', '"/jolt/jolt-physics.multithread.wasm-compat.js"')
  .replaceAll('"jolt-physics/wasm-compat"', '"/jolt/jolt-physics.wasm-compat.js"');
if (!pageJs.includes('/jolt/jolt-physics.multithread.wasm-compat.js') || pageJs.includes('"jolt-physics/')) throw new Error('the engine is not loaded from /jolt/');
const ISO = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' };
// (run in the page, as the game runs its physics, or in a worker of it)
const html = (where: string) => where === 'worker'
  ? `<!doctype html><script type="module">new Worker('/page.js', { type: 'module' }).onerror = (e) => fetch('/say', { method: 'POST', body: JSON.stringify({ failed: 'the worker: ' + (e.message || 'did not load'), end: true }) });</script>`
  : `<!doctype html><script type="module" src="/page.js"></script>`;

type Row = { scene: string; config: string; order: string; median: number; p90: number };
type Said = { at?: string; isolated?: boolean; cores?: number; row?: Row; failed?: string; log?: string; end?: boolean };
let heard: (s: Said) => void = () => {};
const server = Bun.serve({
  port: 0,
  async fetch(req) {
    const u = new URL(req.url);
    if (u.pathname === '/') return new Response(html(u.searchParams.get('in') ?? 'page'), { headers: { ...ISO, 'content-type': 'text/html' } });
    if (u.pathname === '/page.js') return new Response(pageJs, { headers: { ...ISO, 'content-type': 'text/javascript' } });
    if (u.pathname.startsWith('/jolt/')) return new Response(Bun.file(path.join(DIST, path.basename(u.pathname))), { headers: { ...ISO, 'content-type': 'text/javascript' } });
    if (u.pathname === '/say' && req.method === 'POST') { heard(await req.json()); return new Response('ok', { headers: ISO }); }
    return new Response('not found', { status: 404, headers: ISO });
  },
});
const t0 = performance.now();
try {
  for (const where of ['page', 'worker']) {
    const rows: Row[] = [], failed: string[] = [];
    let at = 'nothing';
    const ended = new Promise<boolean>((r) => {
      heard = (s) => {
        if (s.isolated !== undefined) console.log(`in the ${where}: cross-origin isolated ${s.isolated}; ${s.cores} cores`);
        if (s.at) at = s.at;
        if (s.row) rows.push(s.row);
        if (s.failed) failed.push(s.failed);
        if (s.log) console.log(`  (${where} said, at ${at}) ${s.log.slice(0, 400)}`);
        if (s.end) r(true);
      };
    });
    const chrome = await launchChrome({ url: `http://127.0.0.1:${server.port}/?in=${where}` });
    try {
      if (!(await Promise.race([ended, Bun.sleep(180_000).then(() => false)]))) failed.push(`no end in 3 minutes, last at ${at}`);
      console.log(`in the ${where}: done ${((performance.now() - t0) / 1000).toFixed(0)} s on`);
      for (const e of failed) console.log(`failed: ${e}`);
      // (each scene and build: the two orders' medians and 90th percentiles, µs an engine step)
      const key = (x: Row) => `${x.scene} | ${x.config}`;
      for (const k of [...new Set(rows.map(key))]) {
        const two = rows.filter((x) => key(x) === k);
        console.log(`${k}: median ${two.map((x) => x.median.toFixed(0)).join(' / ')} µs, p90 ${two.map((x) => x.p90.toFixed(0)).join(' / ')} µs (${two.map((x) => x.order).join(' / ')})`);
      }
    } finally {
      await Promise.race([chrome.close(), Bun.sleep(10_000)]);
    }
  }
} finally {
  server.stop(true);
}
