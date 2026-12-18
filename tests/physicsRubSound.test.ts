/**
 * What a thing going along sounds like by the ground under it (combat/sfx.ts `RUB`; docs/PHYSICS.md, "Sliding and
 * rolling"): each matter the engine names under a thing scrapes and rumbles as its own, none as earth's by default.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { CombatSfx } from '../src/lib/combat/sfx';
import type { CombatEvent } from '../src/lib/combat/world';
import { MATTER } from '../src/lib/physics/ground';

/** An audio parameter that keeps what it is set toward. */
class Param {
  value = 0;
  to: number[] = [];
  setTargetAtTime(v: number) { this.to.push(v); return this; }
  setValueAtTime(v: number) { this.value = v; return this; }
  cancelScheduledValues() { return this; }
  exponentialRampToValueAtTime() { return this; }
  linearRampToValueAtTime() { return this; }
}
const node = <T extends object>(o: T) => Object.assign(o, { connect: (n: unknown) => n, disconnect() {}, start() {}, stop() {} });
type Filter = { type: string; Q: Param; frequency: Param };
let filters: Filter[] = [];
/** The browser's audio, as far as the sounds use it: each filter made is kept. */
class Ctx {
  state = 'running';
  currentTime = 1;
  sampleRate = 64;
  destination = node({});
  createGain() { return node({ gain: new Param() }); }
  createDynamicsCompressor() { return node({ threshold: new Param(), ratio: new Param() }); }
  createBuffer(_: number, n: number) { const d = new Float32Array(n); return { getChannelData: () => d }; }
  createBufferSource() { return node({ buffer: null, loop: false }); }
  createBiquadFilter() { const f = node({ type: 'lowpass', Q: new Param(), frequency: new Param(), gain: new Param() }); filters.push(f); return f; }
  createStereoPanner() { return node({ pan: new Param() }); }
  resume() { return Promise.resolve(); }
  close() { return Promise.resolve(); }
}
beforeAll(() => { (globalThis as { window?: unknown }).window = { AudioContext: Ctx }; });
afterAll(() => { delete (globalThis as { window?: unknown }).window; });

/** A crate going at 4 m/s on ground g, heard from 2 m: its scrape's Q and pitch, then its rumble's pitch. */
function heard(g: (typeof MATTER)[number]): [number, number, number] {
  const sfx = new CombatSfx(), m = MATTER.indexOf('wood'), n = MATTER.indexOf(g);
  filters = [];
  sfx.wake();
  const e = (type: 'slide' | 'roll'): CombatEvent => ({ type, x: 2, y: 0, z: 0, a: 4, m, n });
  sfx.play(e('slide'), 0, 0, 0, 0);
  // (the first voice is the one longest quiet: its band-pass is the first filter made)
  const f = filters[0], q = f.Q.to.at(-1)!, hz = f.frequency.to.at(-1)!;
  sfx.play(e('roll'), 0, 0, 0, 0);
  const roll = f.frequency.to.at(-1)!;
  sfx.dispose();
  return [q, hz, roll];
}

test('a crate going along wood, iron or cloth sounds as that ground, not as earth: each matter its own scrape and rumble', () => {
  const of = Object.fromEntries(MATTER.map((g) => [g, heard(g)])) as Record<(typeof MATTER)[number], [number, number, number]>;
  console.log(`a crate going at 4 m/s, its scrape's Q and Hz and its rumble's Hz by the ground: ${MATTER.map((g) => `${g} ${of[g].map((v) => +v.toFixed(2)).join('/')}`).join(', ')}`);
  for (const g of MATTER) if (g !== 'earth') expect(of[g]).not.toEqual(of.earth);
  // (wood lower and narrower than earth, iron higher than stone and narrower still, cloth wider than earth)
  expect(of.wood[0]).toBeGreaterThan(of.earth[0]);
  expect(of.wood[1]).toBeLessThan(of.earth[1]);
  expect(of.iron[0]).toBeGreaterThan(of.wood[0]);
  expect(of.iron[1]).toBeGreaterThan(of.stone[1]);
  expect(of.cloth[0]).toBeLessThan(of.earth[0]);
});
