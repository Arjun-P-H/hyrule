// Which of the 1,000 end up under the land, and where: at a seam between tiles, or anywhere?
import { elevation } from '../src/lib/terrainMath';
import { DEFAULT_SEED, PLAYER, SPAWN } from '../src/lib/constants';
import { createJolt } from './jolt';
const G = PLAYER.gravity, DT = 1 / 60, P = new Float64Array(3);
const E = (x: number, z: number) => elevation(x, z, DEFAULT_SEED, 0);
function rng(a: number) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const snap = (v: number, s: number) => Math.round(v / s) * s;
for (const mode of ['nine', 'window'] as const) {
  const sim = await createJolt({ bits: 16, edgeFix: true, velSteps: 20, posSteps: 4 });
  const N = mode === 'nine' ? 64 : 128, s = 0.5, span = (N - 1) * s, x0 = snap(SPAWN.x - span / 2, s), z0 = snap(SPAWN.z - span / 2, s);
  const sample = (ax: number, az: number) => { const h = new Float64Array(N * N); for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) h[z * N + x] = E(ax + x * s, az + z * s); return h; };
  sim.world(G, SPAWN.x, Math.round(E(SPAWN.x, SPAWN.z)), SPAWN.z);
  if (mode === 'nine') { for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) sim.addTile(x0 + i * span, z0 + j * span, N, s, sample(x0 + i * span, z0 + j * span)); }
  else sim.addWindow(x0, z0, N, s, sample(x0, z0));
  const rnd = rng(777), ids: number[] = [];
  for (let k = 0; k < 1000; k++) {
    const x = SPAWN.x + (rnd() * 2 - 1) * 14, z = SPAWN.z + (rnd() * 2 - 1) * 14, y = E(x, z) + 1 + rnd() * 30;
    ids.push(k & 1 ? sim.addBox(0.25, 0.25, 0.25, x, y, z, { dynamic: true, damping: 0.05, ccd: true }) : sim.addSphere(0.25, x, y, z, { dynamic: true, damping: 0.05, ccd: true }));
  }
  const firstUnder = new Map<number, number>();
  for (let i = 0; i < 600; i++) {
    sim.step(DT);
    ids.forEach((id, k) => { sim.pos(id, P); const lo = mode === 'nine' ? x0 - span : x0, hi = mode === 'nine' ? x0 + 2 * span : x0 + span, zl = mode === 'nine' ? z0 - span : z0, zh = mode === 'nine' ? z0 + 2 * span : z0 + span;
      if (P[0] > lo && P[0] < hi && P[2] > zl && P[2] < zh && P[1] - E(P[0], P[2]) < -0.3 && !firstUnder.has(k)) { firstUnder.set(k, i);
        const sx = Math.min(Math.abs(P[0] - x0), Math.abs(P[0] - x0 - span)), sz = Math.min(Math.abs(P[2] - z0), Math.abs(P[2] - z0 - span));
        console.log(mode, 'body', k, k & 1 ? 'box' : 'ball', 'step', i, 'depth', (P[1] - E(P[0], P[2])).toFixed(2), 'to seam x', sx.toFixed(2), 'z', sz.toFixed(2), 'to rim', Math.min(P[0] - lo, hi - P[0], P[2] - zl, zh - P[2]).toFixed(2)); } });
  }
  console.log(mode, 'under total', firstUnder.size);
}
