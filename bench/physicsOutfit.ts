/**
 * The plain outfit (docs/PHYSICS.md "The plain outfit"): a frame's time (the engine's step with the wearers' tunics and
 * hair; the clothes chosen, skinned, played back and read; each wearer's drawn as the rocks' cloth takes it, clothOf)
 * with no wearer, one and OUTFIT.most, its wearers running side by side, the order turned each run, the median of 9 runs.
 * bun bench/physicsOutfit.ts
 */
import { DEFAULT_SEED as SEED, PLAYER, SPAWN } from '../src/lib/constants';
import { PHYS, PhysicsWorld, loadJolt } from '../src/lib/physics/world';
import { breeze } from '../src/lib/physics/banners';
import { CAPE, Capes, capesFrame, clothOf, wearGarb, type ClothPiece } from '../src/lib/physics/capes';
import { OUTFIT } from '../src/lib/physics/outfit';
import { HERO_UNIFORM, createHeroRig, packHeroUniforms, updateHeroRig } from '../src/lib/hero/rig';
import { createHeroState, updateHero } from '../src/lib/hero/locomotion';

const J = await loadJolt(), DT = PHYS.dt, WARM = 60, FRAMES = 120;
const RUN = { forward: 1, strafe: 0, sprint: false, jump: false, sneak: false, camYaw: 0 };
function run(n: number): number {
  // (a hero even with no wearer: the session's frame is about it)
  const heroes = Array.from({ length: Math.max(n, 1) }, (_, i) => ({
    s: createHeroState(SPAWN.x + 40 + 2 * i, SPAWN.z, 0, SEED), r: createHeroRig(), b: new Float32Array(HERO_UNIFORM.length),
  }));
  const h0 = heroes[0].s, cx = h0.x, cy = h0.y, cz = h0.z;
  const w = new PhysicsWorld(J, PLAYER.gravity, cx, cy, cz), capes = new Capes(w, breeze), out: ClothPiece[] = [];
  let us = 0;
  for (let k = 0; k < WARM + FRAMES; k++) {
    for (const h of heroes) { updateHero(h.s, RUN, DT, SEED); updateHeroRig(h.r, h.s, DT); packHeroUniforms(h.r, h.s, cx, cy, cz, h.b); }
    const t0 = performance.now();
    capes.frame(h0.x, h0.z);
    w.advance(DT, () => capes.step(DT));
    capes.after();
    out.length = 0;
    for (let i = 0; i < n; i++) if (wearGarb(heroes[i].b, cx, cy, cz)) clothOf(heroes[i].b, out);
    capesFrame();
    if (k >= WARM) us += (performance.now() - t0) * 1000;
  }
  capes.dispose(); w.dispose();
  // (its wearers stale for the next run)
  for (let i = 0; i < 2 * CAPE.stale; i++) capesFrame();
  return us / FRAMES;
}
const med = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1];
const COUNTS = [0, 1, OUTFIT.most], times: number[][] = COUNTS.map(() => []);
for (let i = 0; i < 3; i++) COUNTS.forEach((n) => run(n));
for (let i = 0; i < 9; i++) for (let j = 0; j < COUNTS.length; j++) { const c = (i + j) % COUNTS.length; times[c].push(run(COUNTS[c])); }
console.log(`a frame with the plain outfit, its wearers running: ${COUNTS.map((n, c) => `${n} wearer${n === 1 ? '' : 's'} ${med(times[c]).toFixed(1)} us`).join(', ')} (median of 9 runs, the order turned each run; runs ${times.map((r) => r.map((x) => x.toFixed(0)).join(' ')).join(' / ')})`);
