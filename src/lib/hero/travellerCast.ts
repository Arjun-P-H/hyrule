/**
 * The travellers in the world: the cells around the hero are compiled once per seed (a little each step, nearest
 * first); the travellers in range each hold a render slot, posed from their loop at the sky clock's real second and
 * packed for the renderer's remote-hero slots. Nothing here is sent over the net or hit by combat; travellers.ts
 * holds the loops and docs/TRAVELLERS.md the decisions.
 */
import { createHeroState, type HeroState } from './locomotion';
import { characterOf } from './characters';
import { HERO_UNIFORM, createCombatPose, createHeroRig, packHeroUniforms, updateHeroRig, type CombatPose, type HeroRig } from './rig';
import { MODEL } from '../combat/weapons';
import { PLAYER } from '../constants';
import { CELL, LOAD_RANGE, MAX_TRAVELLER_SLOTS, UNLOAD_RANGE, compileCell, drawn, poseAt, type Compiled, type Pose } from './travellers';

/** Compile budget per step (ms): a step compiles at least one queued cell (about 5 ms), then more while under this. */
const BUDGET_MS = 2;

/** A compiled cell (c: null if it holds no traveller), its centre, and the slot its traveller holds (-1: none). */
type Entry = { c: Compiled | null; cx: number; cz: number; slot: number; d: number; p: Pose | null };

type Slot = { e: Entry | null; rig: HeroRig; body: HeroState; pose: CombatPose; packed: Float32Array };

const keyOf = (cx: number, cz: number) => (cx + 0x8000) * 0x10000 + (cz + 0x8000);

function newSlot(): Slot {
  const body = createHeroState(0, 0, 0, 0);
  body.move = 'ground';
  body.water = -Infinity;                            // dry land: the rig reads no water
  return { e: null, rig: createHeroRig(), body, pose: createCombatPose(), packed: new Float32Array(HERO_UNIFORM.length) };
}

export class TravellerCast {
  private seed = NaN;                                // the seed the cells were compiled for
  private cells = new Map<number, Entry>();          // by keyOf(cx, cz)
  private cx = NaN; private cz = NaN;                // the hero's cell when the ring was last built
  private ring: [number, number][] = [];             // cells still to compile, nearest last (popped first)
  private slots: Slot[] = Array.from({ length: MAX_TRAVELLER_SLOTS }, newSlot);
  private out: (Float32Array | null)[] = new Array(MAX_TRAVELLER_SLOTS).fill(null);

  /**
   * Streams the cells around the hero (hx, hz), places the travellers in range at real second T, and steps the rigs
   * of those in slots by dt. Two clients with the same seed and clock place the same travellers in the same cells.
   */
  step(seed: number, T: number, dt: number, hx: number, hz: number): void {
    if (seed !== this.seed) {
      this.seed = seed;
      this.cells.clear();
      for (const s of this.slots) s.e = null;
      this.cx = NaN;
    }
    const cx = Math.floor(hx / CELL), cz = Math.floor(hz / CELL);
    if (cx !== this.cx || cz !== this.cz) this.refresh(hx, hz, cx, cz);
    this.compile(seed);

    for (const e of this.cells.values()) {
      if (!e.c) continue;
      e.p = poseAt(e.c, T);
      e.d = Math.hypot(e.p.x - hx, e.p.z - hz);
    }
    for (const s of this.slots) {
      if (s.e && !drawn(true, s.e.d)) this.release(s);
    }
    const want: Entry[] = [];
    for (const e of this.cells.values()) if (e.c && e.slot < 0 && drawn(false, e.d)) want.push(e);
    want.sort((a, b) => a.d - b.d);
    for (const e of want) {
      const i = this.slots.findIndex((s) => !s.e);
      if (i < 0) break;
      this.slots[i].e = e;
      this.slots[i].rig = createHeroRig();
      e.slot = i;
    }

    for (const s of this.slots) {
      const e = s.e;
      if (!e?.c || !e.p) continue;
      const p = e.p, b = s.body, cp = s.pose;
      b.x = p.x; b.y = p.y + PLAYER.groundBias; b.z = p.z;
      b.vx = p.vx; b.vy = 0; b.vz = p.vz; b.yaw = p.yaw;
      b.ground = p.y; b.gx = p.gx; b.gz = p.gz; b.sneaking = p.crouch;
      cp.weapon = MODEL.none;                        // (a traveller carries no sword: the kit is its only gear)
      cp.shield = e.c.kit.shield > 0; cp.shieldModel = e.c.kit.shield;
      cp.armorModel = e.c.kit.armor;
      updateHeroRig(s.rig, b, dt, cp);
    }
  }

  /** The travellers in range, one block per slot (null where the slot is free). */
  pack(camX: number, camY: number, camZ: number): (Float32Array | null)[] {
    for (let i = 0; i < this.slots.length; i++) this.out[i] = this.slots[i].e ? this.packOne(i, camX, camY, camZ) : null;
    return this.out;
  }

  /** The traveller in slot i packed for a camera, whatever its range (the contact sheet: bench/travellers.ts). */
  packOne(i: number, camX: number, camY: number, camZ: number): Float32Array {
    const s = this.slots[i];
    packHeroUniforms(s.rig, s.body, camX, camY, camZ, s.packed, characterOf(s.e!.c!.dress).dress);
    return s.packed;
  }

  /** The travellers compiled around the hero: their cell, loop and place at the last step (two-client check: bench/travellersSync.ts). */
  loops(): Array<{ cx: number; cz: number; c: Compiled; p: Pose | null }> {
    const out: Array<{ cx: number; cz: number; c: Compiled; p: Pose | null }> = [];
    for (const e of this.cells.values()) if (e.c) out.push({ cx: e.cx, cz: e.cz, c: e.c, p: e.p });
    return out;
  }

  private release(s: Slot): void {
    if (s.e) s.e.slot = -1;
    s.e = null;
  }

  /** Drops the cells beyond UNLOAD_RANGE and queues the missing ones within LOAD_RANGE, nearest last. */
  private refresh(hx: number, hz: number, cx: number, cz: number): void {
    this.cx = cx; this.cz = cz;
    for (const [k, e] of this.cells) {
      if (Math.hypot((e.cx + 0.5) * CELL - hx, (e.cz + 0.5) * CELL - hz) <= UNLOAD_RANGE) continue;
      if (e.slot >= 0) this.slots[e.slot].e = null;
      this.cells.delete(k);
    }
    const R = Math.ceil(LOAD_RANGE / CELL);
    const queued: [number, number, number][] = [];
    for (let i = -R; i <= R; i++) {
      for (let j = -R; j <= R; j++) {
        const x = cx + i, z = cz + j;
        const d = Math.hypot((x + 0.5) * CELL - hx, (z + 0.5) * CELL - hz);
        if (d <= LOAD_RANGE && !this.cells.has(keyOf(x, z))) queued.push([d, x, z]);
      }
    }
    queued.sort((a, b) => b[0] - a[0]);
    this.ring = queued.map(([, x, z]) => [x, z]);
  }

  private compile(seed: number): void {
    const t0 = performance.now();
    while (this.ring.length && performance.now() - t0 < BUDGET_MS) {
      const [x, z] = this.ring.pop()!;
      this.cells.set(keyOf(x, z), { c: compileCell(x, z, seed), cx: x, cz: z, slot: -1, d: 0, p: null });
    }
  }
}
