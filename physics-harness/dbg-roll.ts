// How far does a thrown rock go before it rests: the game's stepRock against the engine, by turn damping.
import { elevation } from '../src/lib/terrainMath';
import { DEFAULT_SEED as SEED, SPAWN } from '../src/lib/constants';
import { freeRocks, resetRocks, rockBodiesNear, stepRock, takeRock, type RockBody } from '../src/lib/rocks/field';
import { PHYS, PhysicsWorld, loadJolt, sampleWindow, windowOrigin } from './ref/physicsWorld';
import { RockBodies } from './ref/rockBodies';
const DT = PHYS.dt, E = (x: number, z: number) => elevation(x, z, SEED, 0);
const J = await loadJolt();
const throws: Array<[number, number, number]> = [[6, 5, 2], [10, 4, 0], [0, 6, -9], [-7, 3, 5], [3, 1, 3]];
const sites = [[0, 0], [40, 10], [-60, 30], [20, -80], [120, 60]];
const rows: string[] = [];
let sumOld = 0, sumNew = 0, tOld = 0, tNew = 0, n = 0;
for (const [dx, dz] of sites) for (const size of ['stone', 'boulder'] as const) {
  resetRocks();
  const near: RockBody[] = [];
  const pick = () => rockBodiesNear(SPAWN.x + dx, SPAWN.z + dz, SEED, 1, near).filter((r) => r.state === 'ground').sort((a, b) => size === 'stone' ? a.size - b.size : b.size - a.size)[0];
  const proto = pick();
  if (!proto) continue;
  for (const [vx, vy, vz] of throws) {
    const run = (engine: boolean): [number, number] => {
      resetRocks();
      const b = pick();
      takeRock(b);
      const x0 = b.x, z0 = b.z;
      b.state = 'flying'; b.y += 1.5; b.vx = vx; b.vy = vy; b.vz = vz; b.wx = 5; b.wy = 0; b.wz = 0; b.still = 0; b.age = 0;
      let w: PhysicsWorld | null = null, rocks: RockBodies | null = null;
      if (engine) {
        w = new PhysicsWorld(J, 22, Math.round(x0 / 64) * 64, Math.round(E(x0, z0)), Math.round(z0 / 64) * 64);
        const [wx, wz] = windowOrigin(x0, z0, PHYS.windowN, PHYS.spacing, PHYS.snap, [0, 0]);
        w.setWindow(wx, wz, PHYS.windowN, PHYS.spacing, sampleWindow(E, wx, wz, PHYS.windowN, PHYS.spacing, w.oy));
        rocks = new RockBodies(w, SEED);
      }
      let f = 0;
      for (; f < 1800 && (b.state as string) !== 'loose'; f++) {
        if (w) { w.advance(DT); rocks!.sweep(freeRocks()); if (rocks!.step(b, DT) === 'water') break; } else if (stepRock(b, DT, SEED) === 'water') break;
      }
      w?.dispose();
      return [Math.hypot(b.x - x0, b.z - z0), f * DT];
    };
    const [d0, t0] = run(false), [d1, t1] = run(true);
    sumOld += d0; sumNew += d1; tOld += t0; tNew += t1; n++;
    rows.push(`${size} ${proto.size.toFixed(2)} site ${dx},${dz} v(${vx},${vy},${vz}): old ${d0.toFixed(1)} m ${t0.toFixed(1)} s | engine ${d1.toFixed(1)} m ${t1.toFixed(1)} s`);
  }
}
if (process.env.ROWS) console.log(rows.join('\n'));
console.log(`turn damping ${process.env.ROCK_TURN_DAMPING ?? 0.05}: ${n} throws, mean distance old ${(sumOld / n).toFixed(2)} m engine ${(sumNew / n).toFixed(2)} m (×${(sumNew / sumOld).toFixed(2)}); mean time to rest old ${(tOld / n).toFixed(2)} s engine ${(tNew / n).toFixed(2)} s`);
