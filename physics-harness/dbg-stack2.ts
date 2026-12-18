// Diagnosis only: Jolt's ten-box stack at the game's gravity (22 m/s²) against its solver settings and the box's rounding.
import { createJolt } from './jolt';
const P = new Float64Array(3);
for (const [label, opt] of [['default', {}], ['radius 0', { radius: 0 }], ['radius 0.01', { radius: 0.01 }], ['vel 20 pos 4', { velSteps: 20, posSteps: 4 }], ['vel 20 pos 4 radius 0.01', { velSteps: 20, posSteps: 4, radius: 0.01 }]] as const) {
  const sim = await createJolt(opt);
  for (const sub of [1, 2]) for (const count of [5, 10]) {
    sim.world(22);
    sim.addBox(10, 0.5, 10, 0, -0.5, 0, { dynamic: false });
    const ids: number[] = [];
    for (let i = 0; i < count; i++) ids.push(sim.addBox(0.25, 0.25, 0.25, 0, 0.25 + 0.5 * i, 0, { dynamic: true }));
    let worst = 0;
    for (let i = 0; i < 600 * sub; i++) { sim.step(1 / 60 / sub); sim.pos(ids[count - 1], P); worst = Math.max(worst, Math.hypot(P[0], P[2])); }
    console.log(label.padEnd(26), 'substeps', sub, 'boxes', count, 'top y', P[1].toFixed(3), `(${(0.5 * count - 0.25).toFixed(2)})`, 'worst side', worst.toFixed(3));
  }
}
