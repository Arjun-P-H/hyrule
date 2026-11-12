// The browser probe's scene under bun: when do bodies end up under the land?
import { elevation } from '../src/lib/terrainMath';
import { DEFAULT_SEED, PLAYER, SPAWN } from '../src/lib/constants';
import { PHYS, PhysicsWorld, loadJolt, sampleWindow, windowOrigin } from './ref/physicsWorld';
const J = await loadJolt();
const E = (x: number, z: number) => elevation(x, z, DEFAULT_SEED, 0);
const w = new PhysicsWorld(J, PLAYER.gravity, Math.round(SPAWN.x / 64) * 64, Math.round(E(SPAWN.x, SPAWN.z)), Math.round(SPAWN.z / 64) * 64);
const [x0, z0] = windowOrigin(SPAWN.x, SPAWN.z, PHYS.windowN, PHYS.spacing, PHYS.snap, [0, 0]);
const a = sampleWindow(E, x0, z0, PHYS.windowN, PHYS.spacing, w.oy), b = sampleWindow(E, x0 + 16, z0, PHYS.windowN, PHYS.spacing, w.oy);
w.setWindow(x0, z0, PHYS.windowN, PHYS.spacing, a);
const ids: number[] = [];
for (let k = 0; k < 100; k++) {
  const x = SPAWN.x - 9 + (k % 10) * 2, z = SPAWN.z - 9 + Math.floor(k / 10) * 2, y = E(x, z) + 1 + (k % 7);
  ids.push(k & 1 ? w.addBox(0.25, 0.25, 0.25, x, y, z) : w.addSphere(0.25, x, y, z));
}
const S = new Float64Array(13);
const span = (PHYS.windowN - 1) * PHYS.spacing;
const census = (tag: string, wx: number) => {
  let under = 0, off = 0, awake = 0, minX = Infinity, maxX = -Infinity;
  for (const h of ids) { w.read(h, S); if (S[0] < wx || S[0] > wx + span || S[2] < z0 || S[2] > z0 + span) off++; else if (S[1] - E(S[0], S[2]) < -0.3) under++; if (w.isActive(h)) awake++; minX = Math.min(minX, S[0] - SPAWN.x); maxX = Math.max(maxX, S[0] - SPAWN.x); }
  console.log(`${tag}: under ${under}, off the window ${off}, awake ${awake}, x from ${minX.toFixed(1)} to ${maxX.toFixed(1)} of the spawn (window ${(wx - SPAWN.x).toFixed(1)}..${(wx + span - SPAWN.x).toFixed(1)})`);
};
for (let i = 0; i < 600; i++) w.advance(PHYS.dt);
census('after 600 steps', x0);
for (let k = 0; k < 20; k++) {
  const wx = k & 1 ? x0 : x0 + 16;
  w.setWindow(wx, z0, PHYS.windowN, PHYS.spacing, k & 1 ? a : b);
  for (let i = 0; i < 10; i++) w.advance(PHYS.dt);
  if (k < 3 || k === 19) census(`swap ${k}`, wx);
}
