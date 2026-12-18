// Why do rock steps fall to the old path while the hero runs? Where is the rock relative to the hero then?
import { elevation } from '../src/lib/terrainMath';
import { DEFAULT_SEED as SEED, SPAWN } from '../src/lib/constants';
import { freeRocks, resetRocks, rockBodiesNear, takeRock, type RockBody } from '../src/lib/rocks/field';
import { PHYS, loadJolt, sampleWindow } from './ref/physicsWorld';
import { PhysicsSession } from './ref/session';
const DT = PHYS.dt, E = (x: number, z: number) => elevation(x, z, SEED, 0);
const J = await loadJolt();
resetRocks();
const near: RockBody[] = [];
let b: RockBody | undefined;
for (let d = 0; d < 60 && !b; d += 6) b = rockBodiesNear(SPAWN.x + d, SPAWN.z, SEED, 1, near).find((r) => r.state === 'ground' && r.size < 0.8);
const rock = b!; takeRock(rock);
let hx = SPAWN.x, hz = SPAWN.z;
const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), hx, E(hx, hz), hz);
let line = '';
for (let f = 0; f < 60 * 30; f++) {
  hx += 6 * DT; hz += 1 * DT;
  if (f % 360 === 60) { rock.state = 'flying'; rock.x = hx; rock.z = hz; rock.y = E(hx, hz) + 1.6; rock.vx = 9; rock.vy = 5; rock.vz = 3; rock.wx = 5; rock.wy = 0; rock.wz = 0; rock.still = 0; rock.age = 0; line += `\nthrow f${f}: `; }
  await Promise.resolve(); await Promise.resolve();
  ses.frame(DT, hx, E(hx, hz), hz);
  for (const r of freeRocks()) {
    if (r.state !== 'flying' && r.state !== 'rolling') continue;
    const inWin = ses.world.windowHolds(r.x, r.z);
    const what = ses.stepRock(r, DT);
    if (f % 30 === 0 || what) line += `${inWin ? 'E' : 'o'}${what ? `[${what}@${((f % 360) - 60 + 360) % 360}]` : ''}(${(r.x - hx).toFixed(0)},${(r.y - E(r.x, r.z)).toFixed(1)},v${Math.hypot(r.vx, r.vy, r.vz).toFixed(1)},${r.state[0]}) `;
  }
}
console.log(line);
