import { describe, it, expect } from 'bun:test';
import { readFileSync } from 'node:fs';
import { DEFAULT_SEED, SPAWN } from '../src/lib/constants';
import { createHeroState } from '../src/lib/hero/locomotion';
import { J, createCombatPose } from '../src/lib/hero/rig';
import { RAG_N } from '../src/lib/hero/ragdoll';
import { RemoteHeroes, encodeSnapshot } from '../src/lib/net/remoteHeroes';
import type { ClockState, NetLink } from '../src/lib/net/link';

/**
 * Other players see a thrown hero's limp body (docs/PHYSICS.md, "The limp body"): its 17 points ride in the
 * snapshot while it is limp, and the hero played back here is drawn from them.
 */

function fakeLink(peers: Map<string, number>) {
  const inbox: Array<[string, number, number[]]> = [];
  const link: NetLink = {
    inWorld: () => true, peers: () => peers,
    drain: (take) => { for (const [id, at, d] of inbox) take(id, at, d); inbox.length = 0; },
    sendState: () => {}, drainCombat: () => {}, sendCombat: () => {}, peerName: (id) => id,
    takeClock: (): ClockState | null => null, sendClock: () => {}, keepsClock: () => false,
  };
  return { link, inbox };
}

/** A body lying on its side by the hero at (x, y, z), sliding `dx` along x. */
function lying(x: number, y: number, z: number, dx: number): Float64Array {
  const p = new Float64Array(RAG_N * 3);
  for (let j = 0; j < RAG_N; j++) { p[3 * j] = x + dx + 0.09 * j; p[3 * j + 1] = y + 0.15 + 0.02 * (j % 3); p[3 * j + 2] = z + 0.3 * Math.sin(j); }
  return p;
}

const relayMax = Number(/const MAX_SNAPSHOT = (\d+)/.exec(readFileSync(new URL('../server.mjs', import.meta.url), 'utf8'))![1]);

describe('the limp body in multiplayer', () => {
  it('a thrown hero is drawn from its limp body for the others, its points between two snapshots', () => {
    const { link, inbox } = fakeLink(new Map([['a', 0]]));
    const r = new RemoteHeroes();
    const s = createHeroState(SPAWN.x, SPAWN.z, 0.7, DEFAULT_SEED);
    const pose = { ...createCombatPose(), act: 'none' as const, ragW: 1 };
    inbox.push(['a', 0, encodeSnapshot(s, 0, [], { ...pose, rag: lying(s.x, s.y, s.z, 0) })]);
    inbox.push(['a', 100, encodeSnapshot(s, 100, [], { ...pose, rag: lying(s.x, s.y, s.z, 0.4) })]);
    // (played back 120 ms late: sender time 50, halfway)
    r.update(link, 170, 1 / 60);
    const p = r.list()[0];
    expect(p.pose.ragW).toBe(1);
    const want = lying(s.x, s.y, s.z, 0.2);
    let worst = 0;
    for (let i = 0; i < RAG_N * 3; i++) worst = Math.max(worst, Math.abs(p.pose.rag![i] - want[i]));
    console.log(`limp points played back within ${(worst * 100).toFixed(2)} cm`);
    expect(worst).toBeLessThan(0.01);
    // (the rig drawn from them: its pelvis is the limp body's, camera-relative)
    const packed = r.pack(SPAWN.x, 0, SPAWN.z, 4)[0];
    expect(Math.abs(packed[3 * J.pelvis] + SPAWN.x - want[3 * J.pelvis])).toBeLessThan(0.02);
    expect(Math.abs(packed[3 * J.pelvis + 2] + SPAWN.z - want[3 * J.pelvis + 2])).toBeLessThan(0.02);
  });

  it('the points ride only while limp, within what the relay passes on; older snapshots are not limp', () => {
    const s = createHeroState(SPAWN.x, SPAWN.z, 0, DEFAULT_SEED);
    const still = encodeSnapshot(s, 0, []);
    const limp = encodeSnapshot(s, 0, [], { ...createCombatPose(), ragW: 1, rag: lying(s.x, s.y, s.z, 0) });
    expect(limp.length).toBeGreaterThan(still.length);
    expect(limp.length).toBeLessThanOrEqual(relayMax);
    const { link, inbox } = fakeLink(new Map([['a', 0], ['b', 1]]));
    const r = new RemoteHeroes();
    inbox.push(['a', 0, still], ['b', 0, limp.slice(0, still.length)]);
    r.update(link, 200, 1 / 60);
    for (const p of r.list()) expect(p.pose.ragW).toBe(0);
  });
});
