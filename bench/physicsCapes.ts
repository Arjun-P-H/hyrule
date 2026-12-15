/**
 * Capes (docs/PHYSICS.md "Capes"): a frame's time (the engine's step; the capes chosen, hung, blown and read; each drawn)
 * with no cape, one and CAPE.most, their wearers running round a 6 m circle at the hero's run, the order turned each
 * run, the median of 9 runs.
 * bun bench/physicsCapes.ts
 */
import { HERO, PLAYER } from '../src/lib/constants';
import { PHYS, PhysicsWorld, loadJolt } from '../src/lib/physics/world';
import { breeze } from '../src/lib/physics/banners';
import { CAPE, Capes, capesFrame, drawCape, wearCape } from '../src/lib/physics/capes';
import { HERO_UNIFORM } from '../src/lib/hero/rig';

const J = await loadJolt(), DT = PHYS.dt, WARM = 60, FRAMES = 120;
function run(n: number): number {
  const w = new PhysicsWorld(J, PLAYER.gravity), capes = new Capes(w, breeze), pts = new Float64Array(CAPE.nx * CAPE.ny * 3);
  const blocks = Array.from({ length: n }, () => new Float32Array(HERO_UNIFORM.length)), t = HERO_UNIFORM.torso;
  let us = 0;
  for (let k = 0; k < WARM + FRAMES; k++) {
    const t0 = performance.now();
    capes.frame(0, 0);
    w.advance(DT, () => capes.step(DT));
    capes.after();
    blocks.forEach((b, i) => {
      // (round the circle, facing the way it runs)
      const a = (k * DT * HERO.runSpeed) / 6 + i * 0.8, yaw = a + Math.PI / 2, s = Math.sin(yaw), c = Math.cos(yaw);
      b[0] = 6 * Math.sin(a); b[1] = 0; b[2] = 6 * Math.cos(a);
      b[t] = c; b[t + 1] = 0; b[t + 2] = -s; b[t + 3] = 0; b[t + 4] = 1; b[t + 5] = 0; b[t + 6] = s; b[t + 7] = 0; b[t + 8] = c;
      b[HERO_UNIFORM.dress + 3] = 5; // (Stormcaller Mail: combat/weapons.ts ARMOR_MODEL.storm, the number capes.ts keys by)
      if (wearCape(b, 0, 0, 0)) drawCape(b, pts);
    });
    capesFrame();
    if (k >= WARM) us += (performance.now() - t0) * 1000;
  }
  capes.dispose(); w.dispose();
  // (its wearers stale for the next run)
  for (let i = 0; i < 2 * CAPE.stale; i++) capesFrame();
  return us / FRAMES;
}
const med = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1];
const COUNTS = [0, 1, CAPE.most], times: number[][] = COUNTS.map(() => []);
for (let i = 0; i < 3; i++) COUNTS.forEach((n) => run(n));
for (let i = 0; i < 9; i++) for (let j = 0; j < COUNTS.length; j++) { const c = (i + j) % COUNTS.length; times[c].push(run(COUNTS[c])); }
console.log(`a frame with capes, their wearers running: ${COUNTS.map((n, c) => `${n} capes ${med(times[c]).toFixed(1)} us`).join(', ')} (median of 9 runs, the order turned each run; runs ${times.map((r) => r.map((x) => x.toFixed(0)).join(' ')).join(' / ')})`);
