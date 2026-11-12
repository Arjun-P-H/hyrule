// Do the bodies pressed under the land keep falling, and does it happen without the pile (drop height / count)?
import { elevation } from '../src/lib/terrainMath';
import { DEFAULT_SEED, PLAYER, SPAWN } from '../src/lib/constants';
import { createJolt } from './jolt';
const G = PLAYER.gravity, DT = 1 / 60, P = new Float64Array(3), V = new Float64Array(3);
const E = (x: number, z: number) => elevation(x, z, DEFAULT_SEED, 0);
function rng(a: number) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const snap = (v: number, s: number) => Math.round(v / s) * s;
for (const [count, half, drop] of [[1000, 14, 30], [1000, 30, 30], [300, 14, 30], [1000, 14, 6]] as const) {
  const sim = await createJolt({ bits: 16, edgeFix: true, velSteps: 20, posSteps: 4 });
  const N = 128, s = 0.5, span = (N - 1) * s, x0 = snap(SPAWN.x - span / 2, s), z0 = snap(SPAWN.z - span / 2, s);
  const h = new Float64Array(N * N); for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) h[z * N + x] = E(x0 + x * s, z0 + z * s);
  sim.world(G, SPAWN.x, Math.round(E(SPAWN.x, SPAWN.z)), SPAWN.z);
  sim.addWindow(x0, z0, N, s, h);
  const rnd = rng(777), ids: number[] = [];
  for (let k = 0; k < count; k++) {
    const x = SPAWN.x + (rnd() * 2 - 1) * half, z = SPAWN.z + (rnd() * 2 - 1) * half, y = E(x, z) + 1 + rnd() * drop;
    ids.push(k & 1 ? sim.addBox(0.25, 0.25, 0.25, x, y, z, { dynamic: true, damping: 0.05, ccd: true }) : sim.addSphere(0.25, x, y, z, { dynamic: true, damping: 0.05, ccd: true }));
  }
  for (let i = 0; i < 600; i++) sim.step(DT);
  let under = 0, deep = 0, lowest = 0;
  ids.forEach((id) => { sim.pos(id, P); if (P[0] > x0 && P[0] < x0 + span && P[2] > z0 && P[2] < z0 + span) { const d = P[1] - E(P[0], P[2]); if (d < -0.3) under++; if (d < -5) deep++; lowest = Math.min(lowest, d); } });
  console.log(`count ${count} over ${2 * half} m square, dropped from up to ${drop + 1} m: under ${under}, of them fallen more than 5 m ${deep}, lowest ${lowest.toFixed(1)}`);
}
