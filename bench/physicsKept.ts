/**
 * Kept as left (docs/PHYSICS.md "Kept as left"): what saving and restoring an object's state costs, each kind as the
 * game keeps it: a crate (a body), a wagon (a body on the engine's wheels), a joint, a soft ball, a torn banner. Each a
 * save and a restore into one made anew (a joint: into itself; the making not counted), 200 times a run, the median of
 * 9 runs.
 * bun bench/physicsKept.ts
 */
import { PLAYER } from '../src/lib/constants';
import { PHYS, PhysicsWorld, loadJolt } from '../src/lib/physics/world';

const J = await loadJolt(), DT = PHYS.dt, N = 200, RUNS = 9;
const steps = (w: PhysicsWorld, n: number) => { for (let k = 0; k < n;) k += w.advance(DT); };
const med = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1];
type Kind = { name: string; make(w: PhysicsWorld): () => [number, number] };

/** µs a save and µs a restore, each the mean of N, for one kind: `make` sets up a world and gives a round (save, make anew, restore) timing both. */
function run(k: Kind): [number, number] {
  const w = new PhysicsWorld(J, PLAYER.gravity);
  w.addBox(40, 0.5, 40, 0, -0.5, 0, 'static');
  const round = k.make(w);
  let save = 0, restore = 0;
  for (let i = 0; i < N; i++) { const [s, r] = round(); save += s; restore += r; }
  w.dispose();
  return [save * 1000 / N, restore * 1000 / N];
}

const WHEELS = [-0.6, 0.6].flatMap((x) => [-0.9, 0.9].map((z) => ({ at: [x, -0.2, z] as [number, number, number], r: 0.35, width: 0.1, steer: z > 0 ? 0.5 : 0 })));
const KINDS: Kind[] = [
  { name: 'a crate', make: (w) => {
    let h = w.addBox(0.4, 0.4, 0.4, 0, 0.4, 0);
    steps(w, 60);
    return () => {
      const t0 = performance.now(), kept = w.saveBody(h), t1 = performance.now();
      w.remove(h); h = w.addBox(0.4, 0.4, 0.4, 5, 3, 5);
      const t2 = performance.now(); w.restoreBody(h, kept); const t3 = performance.now();
      return [t1 - t0, t3 - t2];
    };
  } },
  { name: 'a wagon (its wheels too)', make: (w) => {
    const make = (x: number) => { const h = w.addBox(0.8, 0.3, 1.4, x, 0.9, 0); w.addWheels(h, WHEELS); w.drive(h, 0, 0, 1); return h; };
    let h = make(0);
    steps(w, 60);
    return () => {
      const t0 = performance.now(), kept = w.saveBody(h), t1 = performance.now();
      w.remove(h); h = make(5);
      const t2 = performance.now(); w.restoreBody(h, kept); const t3 = performance.now();
      return [t1 - t0, t3 - t2];
    };
  } },
  { name: 'a hinge', make: (w) => {
    const f = w.addBox(0.05, 0.05, 0.05, 0, 10, 0, 'static'), arm = w.addBox(1, 0.1, 0.1, 1.2, 10, 0);
    const j = w.joinHingeAt(f, arm, 0, 10, 0, 0, 0, 1, -Math.PI, Math.PI, 0);
    steps(w, 30);
    return () => {
      const t0 = performance.now(), kept = w.saveJoint(j), t1 = performance.now();
      const t2 = performance.now(); w.restoreJoint(j, kept); const t3 = performance.now();
      return [t1 - t0, t3 - t2];
    };
  } },
  { name: 'a soft ball', make: (w) => {
    let b = w.addBall(0.3, 0, 0.35, 0, 0.45, 60, 0.3);
    steps(w, 60);
    return () => {
      const t0 = performance.now(), kept = w.saveBall(b), t1 = performance.now();
      w.removeBall(b); b = w.addBall(0.3, 5, 3, 5, 0.45, 60, 0.3);
      const t2 = performance.now(); w.restoreBall(b, kept); const t3 = performance.now();
      return [t1 - t0, t3 - t2];
    };
  } },
  { name: 'a torn banner (what hangs and what fell)', make: (w) => {
    let c = w.addCloth(5, 9, 0.2, 0, 2.5, 0, 1, 0);
    steps(w, 30);
    const cuts: number[] = [];
    for (const x of [0.1, 0.3, 0.5, 0.7]) cuts.push(x, 1.62, -1, x, 1.62, 1);
    w.tearCloth(c, cuts);
    steps(w, 120);
    return () => {
      const t0 = performance.now(), kept = w.saveCloth(c), t1 = performance.now();
      w.removeCloth(c); c = w.addCloth(5, 9, 0.2, 0, 2.5, 0, 1, 0);
      const t2 = performance.now(); w.restoreCloth(c, kept); const t3 = performance.now();
      return [t1 - t0, t3 - t2];
    };
  } },
];

const times = KINDS.map(() => [[] as number[], [] as number[]]);
for (let r = 0; r < RUNS; r++) {
  // (the order turned each run)
  const order = KINDS.map((_, i) => (i + r) % KINDS.length);
  for (const i of order) { const [s, l] = run(KINDS[i]); times[i][0].push(s); times[i][1].push(l); }
}
KINDS.forEach((k, i) => console.log(`${k.name}: saved ${med(times[i][0]).toFixed(1)} us, restored ${med(times[i][1]).toFixed(1)} us`));
