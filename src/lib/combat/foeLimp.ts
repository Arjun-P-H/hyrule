/**
 * Foes struck down fall limp (docs/PHYSICS.md, "The limp body"): slain or knocked flat, a foe goes limp as the
 * thrown hero does (hero/ragdoll.ts), the blow's knock in its body; where the physics engine's world is, as an engine
 * body of its own (physics/session.ts limpSolids). A corpse lies limp till it goes up in smoke; a foe knocked flat
 * is handed back to its rig lying on its back, in time to get up.
 */
import { FOE, HERO, PLAYER } from '../constants';
import { Ragdoll, type Solids } from '../hero/ragdoll';
import { J } from '../hero/rig';
import { elevation, surfaceAt } from '../terrainMath';
import type { Foe } from './foes';

/** When a foe knocked flat is handed back to its rig at the latest (s into the knockdown), and how long the rig takes
 *  the body back: done before it starts getting up (foes.ts 'down', at FOE.knockdown − 0.45). */
const HANDOVER = FOE.knockdown - 0.8;
const FADE = 0.3;
/** How far from the pelvis the root (the feet) of a body lying on its back is: world.ts LIE_REACH. */
const LIE_REACH = 0.8;

type Limp = { R: Ragdoll; solids: Solids | null; from: object | null; t: number; phase: 'off' | 'limp' | 'handed' | 'done' };

export class FoeLimp {
  private limp = new Map<Foe, Limp>();
  private P = new Float64Array(3);
  private sf: [number, number] = [0, 0];
  private g = { x: 0, z: 0, y: 0, gx: 0, gz: 0 };

  /** Ahead of stepFoe: foe f, if struck down, a tick limp; its root follows its pelvis and its rig is drawn from the body. */
  step(f: Foe, dt: number, seed: number, physics: { limpSolids?(): Solids } | null): void {
    const p = f.pose, s = f.body;
    let e = this.limp.get(f);
    if (f.mind !== 'dead' && f.mind !== 'down') { if (e) e.phase = 'off'; p.ragW = 0; return; }
    if (!e) this.limp.set(f, e = { R: new Ragdoll(), solids: null, from: null, t: 0, phase: 'off' });
    // (struck down, or slain while down: f.t starts over)
    if (e.phase === 'off' || f.t < e.t) {
      if (e.from !== physics) { e.from = physics; e.solids = physics?.limpSolids?.() ?? null; }
      // shortcut: Ragdoll.start counts a velocity twice (q a tick back, steps half ticks); the hero's throws are tuned
      // with it, so halve it here that a foe flies at its knock. Fix in start (and retune the throws) to drop this.
      e.R.start(f.rig.local, s.x, s.y, s.z, s.yaw, s.vx, s.vy, s.vz, dt * 0.5);
      e.phase = 'limp';
      p.rag = e.R.p;
    }
    e.t = f.t;
    if (e.phase === 'done') return;
    if (e.phase === 'handed') { p.ragW = Math.max(0, p.ragW - dt / FADE); if (p.ragW === 0) e.phase = 'done'; return; }
    const R = e.R, P = this.P, g = this.g, sf = this.sf;
    R.at(J.pelvis, P);
    surfaceAt(P[0], P[2], seed, sf);
    g.x = P[0]; g.z = P[2]; g.y = sf[0];
    g.gx = (elevation(P[0] + 0.5, P[2], seed, 0) - g.y) / 0.5;
    g.gz = (elevation(P[0], P[2] + 0.5, seed, 0) - g.y) / 0.5;
    // (into deep water: the body is left as it was)
    if (sf[1] - sf[0] > HERO.swimDepth) { e.phase = 'done'; p.ragW = 0; return; }
    R.step(dt, g, e.solids);
    R.at(J.pelvis, P);
    s.x = P[0]; s.z = P[2];
    s.y = Math.max(P[1] - 0.9, g.y) + PLAYER.groundBias;
    s.ground = g.y; s.water = sf[1]; s.gx = g.gx; s.gz = g.gz;
    s.vx = s.vy = s.vz = 0;
    s.move = 'ground';
    p.ragW = 1;
    if (f.mind !== 'down' || !(R.settled || f.t > HANDOVER)) return;
    // Handed back: facing from the head toward the feet, the root where the knockdown pose (on the back) has its feet.
    const bx = P[0], bz = P[2];
    R.at(J.head, P);
    const dx = P[0] - bx, dz = P[2] - bz;
    if (Math.hypot(dx, dz) > 0.05) s.yaw = Math.atan2(-dx, -dz);
    s.x = bx + Math.sin(s.yaw) * LIE_REACH; s.z = bz + Math.cos(s.yaw) * LIE_REACH;
    s.y = elevation(s.x, s.z, seed, 0) + PLAYER.groundBias;
    e.phase = 'handed';
  }
}
