// Diagnosis only: why the ten-box stack of C4 does not stand. Varies gravity, sub-steps, the gap and the box's rounding.
import { createJolt } from './jolt';
import { createRapier } from './rapier';
const P = new Float64Array(3);
for (const mk of [() => createJolt({ bits: 8 }), () => createRapier()]) {
  const sim = await mk();
  for (const g of [9.81, 22]) for (const sub of [1, 2]) for (const gap of [0, 0.002]) {
    sim.world(g);
    sim.addBox(10, 0.5, 10, 0, -0.5, 0, { dynamic: false });
    const ids: number[] = [];
    for (let i = 0; i < 10; i++) ids.push(sim.addBox(0.25, 0.25, 0.25, 0, 0.25 + (0.5 + gap) * i + gap, 0, { dynamic: true }));
    let worst = 0, when = -1;
    for (let i = 0; i < 600 * sub; i++) { sim.step(1 / 60 / sub); sim.pos(ids[9], P); const off = Math.hypot(P[0], P[2]); if (off > worst) { worst = off; if (off > 0.02 && when < 0) when = i / sub / 60; } }
    console.log(sim.name, 'g', g, 'substeps', sub, 'gap', gap, 'top y', P[1].toFixed(3), 'worst side', worst.toFixed(3), when < 0 ? '' : `left at ${when.toFixed(2)} s`);
  }
}
