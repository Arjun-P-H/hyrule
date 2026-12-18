/**
 * Two-client sync check for the travellers (docs/TRAVELLERS.md, step 5).
 * ---------------------------------------------------------------------------
 * Needs the game server running in development (node server.mjs: the page sets window.__hyrule there).
 * Two headless Chrome clients (WebGPU) enter one world through the lobby: the first brings the seed and
 * the sky clock, the second takes them. Then, once a second for SECONDS, each client's seed, clock and
 * traveller places are read and compared. Each client compiles the cells round its own hero, so travellers
 * are matched by cell: a cell both clients have compiled is compared, the rest are left out of the gaps.
 *   - place gap: the largest distance between the two clients' places for the same cell (m)
 *   - clock gap: the difference in real seconds between the two clients' sky clocks (s)
 *   - formula gap: each client's places against poseAt(compileCell(cell, seed), its own clock) (m)
 *   - moved: the farthest any traveller went over the run (m), so a frozen cast does not pass
 *
 *   bun bench/travellersSync.ts --base=http://localhost:3100 --seconds=30
 */
import { launchChrome, connectToPage, type CDPSession, type ChromeHandle } from './lib/chrome';
import { CHARACTERS } from '../src/lib/hero/characters';
import { compileCell, poseAt, realSeconds, type Compiled } from '../src/lib/hero/travellers';

const args = process.argv.slice(2);
const opt = (k: string, d: string) => args.find((a) => a.startsWith(`--${k}=`))?.split('=')[1] ?? d;
const BASE = opt('base', 'http://localhost:3100');
const SECONDS = Number(opt('seconds', '30'));

/** One traveller in a compiled cell, as the page reports it: its cell key and its place at the last step. */
type Place = { k: string; name: string; x: number; z: number };
/** What one client shows of the shared world, read from window.__hyrule (development builds). */
type Snap = { seed: number; days: number; dayMinutes: number; paused: boolean; n: number; t: Place[] };

const SNAP = `(() => {
  const h = window.__hyrule, c = h.clock;
  const loops = h.travellers.loops().filter((l) => l.p);
  return { seed: h.seed, days: c.days, dayMinutes: c.dayMinutes, paused: c.paused, n: loops.length,
    t: loops.map((l) => ({ k: l.cx + ',' + l.cz, name: l.c.name, x: l.p.x, z: l.p.z })) };
})()`;

async function evalIn<T>(cdp: CDPSession, expression: string): Promise<T> {
  const r = await cdp.send<{ result: { value: T }; exceptionDetails?: { text: string } }>('Runtime.evaluate', {
    expression, returnByValue: true, awaitPromise: true,
  });
  if (r.exceptionDetails) throw new Error(`page: ${r.exceptionDetails.text}`);
  return r.result.value;
}

async function waitFor(cdp: CDPSession, expression: string, what: string, ms: number): Promise<void> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (await evalIn<boolean>(cdp, `!!(${expression})`)) return;
    await Bun.sleep(250);
  }
  throw new Error(`timed out waiting for ${what}`);
}

const LOBBY_INPUT = `document.querySelector('input[placeholder$=" hero"]')`;
const LOBBY_ENTER = `${LOBBY_INPUT}?.closest('form')?.querySelector('button[type=submit]')`;

/** Launch one client, pick a name and a hero in the lobby, enter the world, wait for the travellers. */
async function join(name: string, char: number): Promise<{ chrome: ChromeHandle; cdp: CDPSession }> {
  const chrome = await launchChrome({ url: 'about:blank', remoteDebugging: true, width: 1280, height: 720 });
  const cdp = await connectToPage(chrome.wsEndpoint!);
  await cdp.send('Page.enable');
  const loaded = new Promise<void>((r) => cdp.on('Page.loadEventFired', () => r()));
  await cdp.send('Page.navigate', { url: `${BASE}/game?renderer=webgpu` });
  await loaded;
  await waitFor(cdp, LOBBY_INPUT, 'the lobby', 120_000);
  await evalIn(cdp, `(() => {
    const input = ${LOBBY_INPUT};
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(name)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const pick = [...document.querySelectorAll('button')].find((b) => b.type !== 'submit' && b.textContent.includes(${JSON.stringify(CHARACTERS[char].name)}));
    pick?.click();
    return !!pick;
  })()`);
  await waitFor(cdp, `${LOBBY_ENTER} && !${LOBBY_ENTER}.disabled`, 'the enter button', 30_000);
  await evalIn(cdp, `${LOBBY_ENTER}.click()`);
  await waitFor(cdp, `!${LOBBY_INPUT}`, `${name} entering the world`, 60_000);
  await waitFor(cdp, `window.__hyrule?.travellers?.loops().some((l) => l.p)`, `${name}'s travellers`, 120_000);
  return { chrome, cdp };
}

/** Each compiled cell on a seed, cached: the formula the page's places should equal. */
const compiled = new Map<string, Compiled | null>();
function formulaGap(s: Snap): number {
  const T = realSeconds(s.days, s.dayMinutes);
  let worst = 0;
  for (const p of s.t) {
    const key = `${s.seed}:${p.k}`;
    if (!compiled.has(key)) {
      const [cx, cz] = p.k.split(',').map(Number);
      compiled.set(key, compileCell(cx, cz, s.seed));
    }
    const c = compiled.get(key);
    if (!c) return Infinity;                          // the page holds a traveller the formula does not place
    const q = poseAt(c, T);
    worst = Math.max(worst, Math.hypot(q.x - p.x, q.z - p.z));
  }
  return worst;
}

const byKey = (s: Snap) => new Map(s.t.map((p) => [p.k, p] as const));

const a = await join('Alpha', 0);
const b = await join('Bravo', 1);
const both = async (): Promise<[Snap, Snap]> => [await evalIn<Snap>(a.cdp, SNAP), await evalIn<Snap>(b.cdp, SNAP)];

try {
  // Let the second client take the first client's seed and clock (they arrive on join), and settle:
  // three reads in a row with one seed and clocks under 0.1 s apart before sampling starts.
  let calm = 0;
  const aligned = Date.now() + 40_000;
  while (Date.now() < aligned && calm < 3) {
    const [x, y] = await both();
    const gap = Math.abs(realSeconds(x.days, x.dayMinutes) - realSeconds(y.days, y.dayMinutes));
    calm = x.seed === y.seed && gap < 0.1 ? calm + 1 : 0;
    await Bun.sleep(500);
  }
  if (calm < 3) throw new Error('the two clients never settled on one clock');

  const rows: Array<[Snap, Snap]> = [];
  const at: number[] = [];
  for (let i = 0; i <= SECONDS; i++) {
    if (i > 0) await Bun.sleep(1000);
    rows.push(await both());
    at.push(Date.now());
  }

  let seedsEqual = true, shared = 0, maxPlace = 0, maxClock = 0, maxFormula = 0;
  for (const [x, y] of rows) {
    if (x.seed !== y.seed || x.paused !== y.paused) seedsEqual = false;
    maxClock = Math.max(maxClock, Math.abs(realSeconds(x.days, x.dayMinutes) - realSeconds(y.days, y.dayMinutes)));
    const ya = byKey(y);
    for (const p of x.t) {
      const q = ya.get(p.k);
      if (!q || q.name !== p.name) continue;
      shared++;
      maxPlace = Math.max(maxPlace, Math.hypot(p.x - q.x, p.z - q.z));
    }
    maxFormula = Math.max(maxFormula, formulaGap(x), formulaGap(y));
  }

  // Moved: the same cell's traveller, first sample to last, on the client that holds it at both ends.
  const first = rows[0][0], last = rows[rows.length - 1][0];
  const firstAt = byKey(first);
  let moved = 0;
  for (const p of last.t) {
    const q = firstAt.get(p.k);
    if (q && q.name === p.name) moved = Math.max(moved, Math.hypot(p.x - q.x, p.z - q.z));
  }

  // The clock is re-anchored by the keeper every 2 s, so the gap should saw-tooth, not drift.
  const gaps = rows.map(([x, y]) => Math.abs(realSeconds(x.days, x.dayMinutes) - realSeconds(y.days, y.dayMinutes)));
  const span = (at[at.length - 1] - at[0]) / 1000;
  const rate = (k: 0 | 1) => {
    const [f, l] = [rows[0][k], rows[rows.length - 1][k]];
    return (realSeconds(l.days, l.dayMinutes) - realSeconds(f.days, f.dayMinutes)) / span;
  };

  const [xa, xb] = rows[rows.length - 1];
  console.log(`two-client sync · ${BASE} · ${SECONDS} s · ${rows.length} samples`);
  console.log(`  clock gap per second (s): ${gaps.map((g) => g.toFixed(2)).join(' ')}`);
  console.log(`  clock rate against the wall clock: A ${rate(0).toFixed(3)} · B ${rate(1).toFixed(3)}  (1.000 = real time)`);
  console.log(`  seed  A ${xa.seed} · B ${xb.seed} · same seed and pause state in every sample: ${seedsEqual ? 'yes' : 'NO'}`);
  console.log(`  travellers compiled and placed: A ${xa.n} · B ${xb.n} · in both clients' cells, compared over the run: ${shared} samples`);
  console.log(`  clock gap, largest: ${maxClock.toFixed(3)} s   (last: A ${realSeconds(xa.days, xa.dayMinutes).toFixed(2)} s, B ${realSeconds(xb.days, xb.dayMinutes).toFixed(2)} s)`);
  console.log(`  place gap between clients for the same cell, largest: ${maxPlace.toFixed(3)} m`);
  const settle = gaps.findLastIndex((g) => g >= 0.1) + 1;
  let steadyPlace = 0;
  for (const [x, y] of rows.slice(settle)) {
    const ya = byKey(y);
    for (const p of x.t) {
      const q = ya.get(p.k);
      if (q && q.name === p.name) steadyPlace = Math.max(steadyPlace, Math.hypot(p.x - q.x, p.z - q.z));
    }
  }
  console.log(`  after settling (from sample ${settle}, ${rows.length - settle} samples): clock gap largest ${Math.max(0, ...gaps.slice(settle)).toFixed(3)} s, place gap largest ${steadyPlace.toFixed(3)} m`);
  console.log(`  formula gap (each client's places vs poseAt at its own clock), largest: ${maxFormula.toFixed(3)} m`);
  console.log(`  moved, farthest traveller over the run: ${moved.toFixed(2)} m`);
  for (const p of xa.t) {
    const q = byKey(xb).get(p.k);
    if (!q || q.name !== p.name) { console.log(`    ${p.k} ${p.name}: A only`); continue; }
    console.log(`    ${p.k} ${p.name}: A (${p.x.toFixed(2)}, ${p.z.toFixed(2)}) · B (${q.x.toFixed(2)}, ${q.z.toFixed(2)})`);
  }
} finally {
  a.cdp.close(); b.cdp.close();
  await a.chrome.close(); await b.chrome.close();
}
