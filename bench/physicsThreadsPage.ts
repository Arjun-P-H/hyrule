/**
 * The page of bench/physicsThreads.ts: three scenes stepped on the single-thread build the game loads and on the
 * multithread build with 0–4 worker threads, each in both orders; tells /say each row as it goes.
 */
import { PHYS, PhysicsWorld, loadJolt, type JoltModule } from '../src/lib/physics/world';
import { SLIME } from '../src/lib/physics/slimes';

type Scene = { name: string; make(w: PhysicsWorld): (i: number) => void };
/** A floor 80 m across, and its top at y 0. */
const floor = (w: PhysicsWorld) => w.addBox(40, 0.5, 40, 0, -0.5, 0, 'static');
/** n slimes and m balls in a row along z = z0, each hopping every 40 steps (staggered). */
const jelly = (w: PhysicsWorld, n: number, m: number, z0: number) => {
  const bs: number[] = [];
  for (let i = 0; i < n + m; i++) {
    const x = -8 + 1.6 * i;
    bs.push(i < n ? w.addSlime(SLIME.r, x, SLIME.r + 0.05, z0, SLIME.mass, 0, SLIME.roll) : w.addBall(0.3, x, 0.35, z0, 0.45, 60, 0.3));
  }
  return (i: number) => { for (const [k, b] of bs.entries()) if ((i + 7 * k) % 40 === 0) w.pushBall(b, k % 2 ? 1.5 : -1.5, 4.5, 0); };
};
const SCENES: Scene[] = [
  {
    name: 'camp: 30 crates at rest, 2 slimes and a ball hopping',
    make(w) {
      floor(w);
      for (let i = 0; i < 30; i++) w.addBox(0.4, 0.4, 0.4, -10 + (i % 6) * 1.2, 0.4, 6 + Math.floor(i / 6) * 1.2, 'dynamic');
      return jelly(w, 2, 1, -2);
    },
  },
  {
    name: 'pile: 150 crates falling into a heap, 4 slimes hopping',
    make(w) {
      floor(w);
      for (let i = 0; i < 150; i++) w.addBox(0.3, 0.3, 0.3, -3 + (i % 5) * 0.8, 0.5 + Math.floor(i / 25) * 0.7, 6 + (Math.floor(i / 5) % 5) * 0.8, 'dynamic');
      return jelly(w, 4, 0, -2);
    },
  },
  { name: 'jelly: 12 slimes and 4 balls hopping', make(w) { floor(w); return jelly(w, 12, 4, 0); } },
];

/** J asking for n worker threads in its settings (PhysicsWorld leaves the build's own number). */
const workers = (J: JoltModule, n: number) => new Proxy(J, {
  get(t, k) {
    if (k === 'JoltSettings') return function () { const s = new t.JoltSettings(); s.mMaxWorkerThreads = n; return s; };
    return (t as unknown as Record<string | symbol, unknown>)[k];
  },
}) as JoltModule;
type Listening = { SetContactListener(l: null): void; SetSoftBodyContactListener(l: null): void };

/**
 * µs an engine step of `scene` on J: 60 steps to start, then 30 batches of 10; the median and the 90th percentile.
 * `bare`: without the world's contact listeners (JS the engine calls in its step: a worker thread has none of the
 * page's JS, so it cannot call them).
 */
function time(J: JoltModule, scene: Scene, bare: boolean): [number, number] {
  let w: PhysicsWorld;
  try { w = new PhysicsWorld(J, 22); } catch (e) { throw new Error(`made: ${String(e)}`); }
  // (taken off by the engine's own call, not by changing the system's JS wrapper: a later world at the same address
  // gets the same wrapper back)
  if (bare) { const sys = (w as unknown as { sys: Listening }).sys; sys.SetContactListener(null); sys.SetSoftBodyContactListener(null); }
  const act = scene.make(w), each: number[] = [];
  let i = 0;
  try { act(i); w.advance(PHYS.dt); i++; } catch (e) { throw new Error(`first step: ${String(e)}`); }
  for (; i < 60; i++) { act(i); w.advance(PHYS.dt); }
  for (let b = 0; b < 30; b++) {
    const t0 = performance.now();
    for (let k = 0; k < 10; k++, i++) { act(i); w.advance(PHYS.dt); }
    each.push(((performance.now() - t0) * 1000) / 10);
  }
  w.dispose();
  each.sort((p, q) => p - q);
  return [each[15], each[27]];
}

const say = (o: object) => fetch('/say', { method: 'POST', body: JSON.stringify(o) });
try {
  await say({ at: 'loading', isolated: crossOriginIsolated, cores: navigator.hardwareConcurrency });
  const ST = await loadJolt();
  // (what the engine and its threads print, and why it stops, told too)
  const tell = (log: unknown) => void say({ log: String(log) });
  for (const k of ['log', 'warn', 'error'] as const) { const was = console[k]; console[k] = (...a: unknown[]) => { tell(`console.${k}: ${a.map(String).join(' ')}`); was(...a); }; }
  const made = (await import('jolt-physics/wasm-compat-multithread')).default as unknown as (o: object) => Promise<JoltModule>;
  const MT = await made({ print: tell, printErr: tell, onAbort: (why: unknown) => tell(`aborted: ${String(why)}`) });
  const configs: Array<[string, JoltModule, boolean]> = [
    ['single-thread build', ST, false],
    ['single-thread build, bare', ST, true],
    ['threads build, 0 workers', workers(MT, 0), false],
    ...[0, 1, 2, 3, 4].map((n) => [`threads build, ${n} workers, bare`, workers(MT, n), true] as [string, JoltModule, boolean]),
  ];
  const runs: Array<[Scene, string, string, JoltModule, boolean]> = [];
  for (const scene of SCENES) for (const [order, list] of [['forward', configs], ['backward', [...configs].reverse()]] as const) for (const [config, J, bare] of list) runs.push([scene, order, config, J, bare]);
  // (last, as it leaves the threads build broken: one worker thread and the listeners)
  runs.push([SCENES[0], 'once', 'threads build, 1 workers', workers(MT, 1), false]);
  for (const [scene, order, config, J, bare] of runs) {
    await say({ at: `${scene.name} | ${config} | ${order}` });
    try { const [median, p90] = time(J, scene, bare); await say({ row: { scene: scene.name, config, order, median, p90 } }); } catch (e) { await say({ failed: `${scene.name} | ${config} | ${order}: ${String(e)}` }); }
    // (back to the event loop: the threads build gives a finished thread's worker back, and starts a new one, there)
    await new Promise((r) => setTimeout(r, 100));
  }
  await say({ end: true });
} catch (e) {
  await say({ failed: String((e as Error)?.stack ?? e), end: true });
}
