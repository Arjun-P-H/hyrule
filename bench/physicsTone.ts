/**
 * The limp body's muscles' tone (docs/PHYSICS.md "The limp body"): the time of a thrown body's engine steps over its
 * first 1.2 s (while its tone holds) with tense() each step and without, alternating, the median of 9 runs.
 * bun bench/physicsTone.ts
 */
import { DEFAULT_SEED as SEED, PLAYER } from '../src/lib/constants';
import { PHYS, PhysicsWorld, loadJolt } from '../src/lib/physics/world';
import { LimpBody } from '../src/lib/physics/limp';
import { RAG_N } from '../src/lib/hero/ragdoll';
import { createHeroRig, updateHeroRig } from '../src/lib/hero/rig';
import { createHeroState } from '../src/lib/hero/locomotion';

const J = await loadJolt(), DT = PHYS.dt, STEPS = 72;
const pose = (() => { const rig = createHeroRig(); updateHeroRig(rig, createHeroState(0, 0, 0, SEED), 1 / 60); return rig.local; })();
function run(tense: boolean): number {
  const w = new PhysicsWorld(J, PLAYER.gravity);
  w.addBox(40, 0.5, 40, 0, -0.5, 0, 'static');
  const p = new Float64Array(RAG_N * 3), v = new Float64Array(RAG_N * 3);
  for (let j = 0; j < RAG_N; j++) {
    p[3 * j] = pose[3 * j]; p[3 * j + 1] = pose[3 * j + 1] + 0.02; p[3 * j + 2] = pose[3 * j + 2];
    v[3 * j] = 0.5; v[3 * j + 1] = 4; v[3 * j + 2] = 7 * (p[3 * j + 1] > 1 ? 1.4 : 0.8);
  }
  const L = new LimpBody(w); L.begin(p, v);
  const hook = tense ? () => L.tense(DT) : undefined, t0 = performance.now();
  for (let k = 0; k < STEPS; k++) w.advance(DT, hook);
  const us = ((performance.now() - t0) * 1000) / STEPS;
  L.dispose(); w.dispose();
  return us;
}
const med = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1];
for (let i = 0; i < 3; i++) { run(true); run(false); }
const on: number[] = [], off: number[] = [];
for (let i = 0; i < 9; i++) if (i % 2) { off.push(run(false)); on.push(run(true)); } else { on.push(run(true)); off.push(run(false)); }
console.log(`an engine step with a thrown limp body, its first 1.2 s: ${med(on).toFixed(0)} us with tone, ${med(off).toFixed(0)} us limp (median of 9 runs alternating; runs ${on.map((x) => x.toFixed(0)).join(' ')} / ${off.map((x) => x.toFixed(0)).join(' ')})`);
