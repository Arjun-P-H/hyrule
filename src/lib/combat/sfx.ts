/**
 * Combat's sounds, made on the fly with Web Audio — no sound files: a swing's
 * whoosh (a sweep of filtered noise), a blow's thump and crack, the shield's
 * clank and a Perfect Guard's bright ring, the bow's creak and twang, an
 * arrow's thud, a raider's alarm, the smoke it vanishes in, a pickup's
 * chime, a tick as gear is equipped and the crunch of a meal; an object's impact sounds as what met is made of (wood
 * knocks, stone clicks, iron clangs, snow and sand and cloth deaden it), and the scrape or rumble of one going along the land
 * for as long as it goes, as the ground it goes on sounds (RUB). Each is placed by where it happened: quieter with distance, panned
 * left or right of the view. Audio starts with the first click (browsers
 * allow it only after a gesture); `muted` silences it.
 */

import type { CombatEvent } from './world';
import { MATTER } from '../physics/ground';

type Ctx = AudioContext;
type Matter = (typeof MATTER)[number];
/** What gives under a blow, deadening what strikes it. */
const SOFT = new Set<Matter>(['mud', 'sand', 'snow', 'cloth']);
/**
 * What goes along the land, by the ground under it: sliding, a scrape of noise about `hz` (`q` how narrow; ice and sand
 * hiss high, mud slurps low), `loud` as loud at 5 m/s; rolling, a rumble under `roll` Hz. What slides shifts it:
 * iron rings higher and narrower, stone grates higher, cloth hushes it. On things (docs/PHYSICS.md, "Sliding and
 * rolling"): wood creaks lower and narrower than earth, hollow when rolled on; iron screeches high and narrow and
 * rattles rolled on; cloth (a sack, a canvas) hushes it.
 */
const RUB: Record<string, { hz: number; q: number; loud: number; roll: number }> = {
  earth: { hz: 520, q: 0.8, loud: 0.22, roll: 260 },
  mud: { hz: 260, q: 1.4, loud: 0.2, roll: 180 },
  sand: { hz: 2100, q: 0.7, loud: 0.16, roll: 380 },
  snow: { hz: 1150, q: 1.1, loud: 0.18, roll: 320 },
  ice: { hz: 3200, q: 0.9, loud: 0.08, roll: 520 },
  stone: { hz: 1400, q: 1.0, loud: 0.22, roll: 420 },
  wood: { hz: 400, q: 1.6, loud: 0.24, roll: 190 },
  iron: { hz: 2600, q: 4, loud: 0.14, roll: 640 },
  cloth: { hz: 950, q: 0.5, loud: 0.07, roll: 240 },
};
const RUB_BY = { iron: [1.7, 3], stone: [1.25, 1.2], cloth: [0.6, 0.8] } as Record<string, [number, number]>;
/** Voices for what goes along the land (each a looped noise kept up while its thing goes): the nearest this many are heard. */
const RUB_VOICES = 4;
type RubVoice = { f: BiquadFilterNode; f2: BiquadFilterNode; g: GainNode; pan: StereoPannerNode; x: number; z: number; at: number };

export class CombatSfx {
  private ctx: Ctx | null = null;
  private out: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private rubs: RubVoice[] = [];
  muted = false;
  volume = 0.5;

  /** Start or resume audio (from a user gesture). */
  wake(): void {
    if (typeof window === 'undefined') return;
    try {
      if (!this.ctx) {
        const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AC) return;
        this.ctx = new AC();
        this.out = this.ctx.createGain();
        this.out.gain.value = this.volume;
        // (a gentle limiter, so a crowd of blows does not clip)
        const comp = this.ctx.createDynamicsCompressor();
        comp.threshold.value = -14; comp.ratio.value = 6;
        this.out.connect(comp).connect(this.ctx.destination);
        const n = this.ctx.sampleRate;
        this.noise = this.ctx.createBuffer(1, n, n);
        const d = this.noise.getChannelData(0);
        let s = 12345;
        for (let i = 0; i < n; i++) { s = (s * 16807) % 2147483647; d[i] = (s / 1073741823.5) - 1; }
      }
      if (this.ctx.state === 'suspended') void this.ctx.resume();
    } catch { /* no audio */ }
  }

  dispose(): void {
    void this.ctx?.close().catch(() => {});
    this.ctx = null;
    this.rubs = [];
  }

  /** Play the sound of event e for a listener at (x, y, z) facing yaw. */
  play(e: CombatEvent, lx: number, ly: number, lz: number, yaw: number): void {
    const c = this.ctx;
    if (!c || !this.out || this.muted || c.state !== 'running') return;
    const dx = e.x - lx, dy = e.y - ly, dz = e.z - lz;
    const d = Math.hypot(dx, dy, dz);
    const near = e.type === 'quake' ? Math.min(1, e.a / 10) / (1 + d / 60) : 1 / (1 + d / 7); // (a colossus is heard from afar)
    if (near < 0.04) return;
    const pan = d > 0.5 ? Math.max(-0.8, Math.min(0.8, (dx * Math.cos(yaw) - dz * Math.sin(yaw)) / d)) : 0;
    if (e.type === 'slide' || e.type === 'roll') { this.rub(e, near, pan); return; }
    const bus = c.createStereoPanner();
    bus.pan.value = pan;
    const g = c.createGain();
    g.gain.value = near;
    g.connect(bus).connect(this.out);
    const t = c.currentTime + 0.005;
    switch (e.type) {
      case 'swing': this.whoosh(g, t, 0.14, 700, 2600, 0.32); break;
      case 'spin': this.whoosh(g, t, 0.45, 500, 2200, 0.4); break;
      case 'throw': this.whoosh(g, t, 0.3, 400, 1600, 0.35); break;
      case 'hit': this.thump(g, t, 150, 0.5); this.burst(g, t, 0.05, 'lowpass', 1800, 0.35); break;
      case 'sneak': case 'crit':
        this.thump(g, t, 150, 0.6); this.burst(g, t, 0.05, 'lowpass', 2200, 0.4); this.tone(g, t + 0.02, 'triangle', 1480, 1480, 0.3, 0.18);
        break;
      case 'block': this.clank(g, t, [520, 763, 1131], 0.18, 0.22); this.burst(g, t, 0.04, 'highpass', 2000, 0.25); break;
      case 'parry': case 'parried':
        this.clank(g, t, [1318, 1975, 2637, 3520], 0.9, 0.22); this.burst(g, t, 0.03, 'highpass', 3000, 0.35);
        break;
      case 'defeat': [523, 659, 784].forEach((f, i) => this.tone(g, t + i * 0.09, 'triangle', f, f, 0.22, 0.16)); break;
      case 'dodge': if (e.a === 2) { this.whoosh(g, t, 0.35, 300, 1200, 0.3); this.tone(g, t, 'sine', 880, 1760, 0.5, 0.15); } else this.whoosh(g, t, 0.2, 300, 900, 0.18); break;
      case 'flurry': this.whoosh(g, t, 0.6, 200, 3000, 0.35); this.tone(g, t, 'sine', 220, 110, 1.2, 0.18); break;
      case 'fire': this.tone(g, t, 'triangle', 240, 170, 0.16, 0.35); this.burst(g, t, 0.025, 'highpass', 2500, 0.2); break;
      case 'draw': this.burst(g, t, 0.22, 'bandpass', 320, 0.14); break;
      case 'thud': this.burst(g, t, 0.07, 'lowpass', 700, e.a ? 0.45 : 0.3); this.thump(g, t, 110, 0.18); break;
      case 'splash': { const k = e.a ? Math.min(1, e.a / 10) : 0.7; this.burst(g, t, 0.2 + 0.2 * k, 'bandpass', 900, 0.1 + 0.35 * k); break; }
      // (a = closing speed: a tap is a soft knock, a crash a deep boom)
      case 'impact': {
        // (each of the two that met sounds, as hard as they closed; one thing on its like, once)
        const k = Math.min(1, e.a / 12), m = MATTER[e.m] ?? 'earth', n = MATTER[e.n] ?? 'earth';
        if (m === n) this.matter(g, t, m, k, SOFT.has(n));
        else { this.matter(g, t, m, k * 0.85, SOFT.has(n)); this.matter(g, t, n, k * 0.85, SOFT.has(m)); }
        break;
      }
      case 'alert': this.tone(g, t, 'square', 660, 660, 0.07, 0.12); this.tone(g, t + 0.08, 'square', 990, 990, 0.11, 0.12); break;
      case 'down': this.thump(g, t, 90, 0.45); break;
      case 'quake': this.tone(g, t, 'sine', 55, 28, 0.9, 0.9); this.burst(g, t, 0.7, 'lowpass', 260, 0.7); this.thump(g, t, 70, 0.6); break;
      case 'poof': this.whoosh(g, t, 0.55, 2200, 180, 0.35); break;
      case 'vanish': this.whoosh(g, t, 0.9, 400, 2400, 0.22); [784, 1175, 1568].forEach((f, i) => this.tone(g, t + 0.1 + i * 0.12, 'sine', f, f, 0.5, 0.08)); break;
      case 'pickup': [880, 1109, 1319].forEach((f, i) => this.tone(g, t + i * 0.06, 'triangle', f, f, 0.12, 0.16)); break;
      case 'return': [659, 988, 1319, 1976].forEach((f, i) => this.tone(g, t + i * 0.07, 'sine', f, f, 0.25, 0.14)); break;
      case 'hurt': this.thump(g, t, 120, 0.6); this.burst(g, t, 0.08, 'lowpass', 900, 0.4); break;
      case 'die': this.tone(g, t, 'triangle', 440, 110, 1.1, 0.3); break;
      case 'break': this.burst(g, t, 0.12, 'highpass', 1500, 0.5); this.clank(g, t, [430, 610], 0.2, 0.2); break;
      case 'ignite': this.whoosh(g, t, 0.4, 300, 1400, 0.3); this.burst(g, t, 0.3, 'bandpass', 700, 0.25); break;
      case 'freeze': this.burst(g, t, 0.25, 'highpass', 4000, 0.25); this.clank(g, t, [1760, 2349, 3136], 0.5, 0.12); break;
      case 'shatter': this.burst(g, t, 0.18, 'highpass', 2500, 0.55); this.clank(g, t, [2093, 2637, 3322, 4186], 0.35, 0.2); this.thump(g, t, 140, 0.4); break;
      case 'surf': this.burst(g, t, 0.25, 'lowpass', 900, 0.25); break;
      case 'charged': this.tone(g, t, 'sine', 1320, 2640, 0.35, 0.16); break;
      case 'swap': case 'empty': this.burst(g, t, 0.03, 'bandpass', e.type === 'swap' ? 2400 : 600, 0.25); break;
      case 'equip': this.burst(g, t, 0.04, 'bandpass', 1800, 0.22); this.tone(g, t, 'triangle', 700, 1000, 0.08, 0.1); break;
      case 'eat':
        this.burst(g, t, 0.05, 'bandpass', 1200, 0.35); this.burst(g, t + 0.09, 0.05, 'bandpass', 900, 0.3);
        this.tone(g, t + 0.2, 'sine', 523, 784, 0.25, 0.1);
        break;
    }
  }

  /**
   * A thing going along the land this tick (sent each tick it goes): the voice already on it (the nearest within 1.5 m
   * heard lately) or the one longest quiet is set to its sound and kept up (through two filters: noise has as much in
   * each octave up as down, and one leaves a scrape hissing); once no tick keeps it up, it falls quiet within a fifth
   * of a second (held 50 ms: a slow frame's gap, at 20 frames a second, is no pause).
   */
  private rub(e: CombatEvent, near: number, pan: number): void {
    const c = this.ctx!, t = c.currentTime;
    if (!this.rubs.length) for (let i = 0; i < RUB_VOICES; i++) {
      const s = this.src(), f = c.createBiquadFilter(), f2 = c.createBiquadFilter(), g = c.createGain(), p = c.createStereoPanner();
      g.gain.value = 0;
      f2.type = 'lowpass';
      s.connect(f).connect(f2).connect(g).connect(p).connect(this.out!);
      s.start(t, i * 0.23);
      this.rubs.push({ f, f2, g, pan: p, x: 0, z: 0, at: -1 });
    }
    let v: RubVoice | null = null, best = 1.5;
    for (const o of this.rubs) { const d = Math.hypot(o.x - e.x, o.z - e.z); if (t - o.at < 0.2 && d < best) { best = d; v = o; } }
    if (!v) for (const o of this.rubs) if (!v || o.at < v.at) v = o;
    // (every voice taken this tick by one nearer)
    if (!v || (v.at >= t && Math.hypot(v.x - e.x, v.z - e.z) >= 1.5)) return;
    const ground = MATTER[e.n] ?? 'earth', what = MATTER[e.m] ?? 'wood', r = RUB[ground] ?? RUB.earth, [fm, qm] = RUB_BY[what] ?? [1, 1];
    const k = Math.min(1.4, e.a / 5), roll = e.type === 'roll';
    const hz = roll ? r.roll * (0.6 + 0.4 * k) : r.hz * fm * (0.75 + 0.25 * k);
    if (roll) { v.f.type = 'lowpass'; v.f.Q.value = 0.7; }
    else { v.f.type = 'bandpass'; v.f.Q.setTargetAtTime(r.q * qm, t, 0.04); }
    v.f.frequency.setTargetAtTime(hz, t, 0.04);
    v.f2.frequency.setTargetAtTime(roll ? hz : hz * 1.6, t, 0.04);
    const level = near * r.loud * k * (roll ? 1.6 : 1) * (what === 'cloth' ? 0.4 : 1);
    v.g.gain.cancelScheduledValues(t);
    v.g.gain.setTargetAtTime(level, t, 0.03);
    v.g.gain.setTargetAtTime(0, t + 0.05, 0.03);
    v.pan.pan.setTargetAtTime(pan, t, 0.05);
    v.x = e.x; v.z = e.z; v.at = t;
  }

  private src(): AudioBufferSourceNode {
    const s = this.ctx!.createBufferSource();
    s.buffer = this.noise;
    s.loop = true;
    return s;
  }

  /** Filtered noise sweeping from f0 to f1 Hz over dur s. */
  private whoosh(to: AudioNode, t: number, dur: number, f0: number, f1: number, peak: number): void {
    const c = this.ctx!, s = this.src(), f = c.createBiquadFilter(), g = c.createGain();
    f.type = 'bandpass'; f.Q.value = 1.4;
    f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + dur * 0.3); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(to);
    s.start(t, Math.random()); s.stop(t + dur + 0.02);
  }

  /** A short burst of filtered noise. */
  private burst(to: AudioNode, t: number, dur: number, type: BiquadFilterType, freq: number, peak: number): void {
    const c = this.ctx!, s = this.src(), f = c.createBiquadFilter(), g = c.createGain();
    f.type = type; f.frequency.value = freq;
    g.gain.setValueAtTime(peak, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(to);
    s.start(t, Math.random()); s.stop(t + dur + 0.02);
  }

  /** A pitched blip gliding from f0 to f1 Hz. */
  private tone(to: AudioNode, t: number, type: OscillatorType, f0: number, f1: number, dur: number, peak: number): void {
    const c = this.ctx!, o = c.createOscillator(), g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(to);
    o.start(t); o.stop(t + dur + 0.02);
  }

  /** A body blow: a low sine dropping fast. */
  private thump(to: AudioNode, t: number, f: number, peak: number): void {
    this.tone(to, t, 'sine', f, f * 0.4, 0.16, peak);
  }

  /**
   * An impact's sound from one of the two things that met, made of `m`, `k` (0–1) as hard as they closed; `soft`: the
   * other gives (MATTER's soft ones), and deadens it.
   */
  private matter(to: AudioNode, t: number, m: Matter, k: number, soft: boolean): void {
    const p = (0.1 + 0.4 * k) * (soft ? 0.5 : 1), q = 0.05 + 0.3 * k;
    switch (m) {
      // (a dull thud)
      case 'earth': this.burst(to, t, 0.05 + 0.05 * k, 'lowpass', 500 + 600 * k, p); this.thump(to, t, 130 - 40 * k, q); break;
      // (a wet slap: a low sweep down)
      case 'mud': this.whoosh(to, t, 0.16, 700, 220, p * 0.8); this.thump(to, t, 90 - 20 * k, q); break;
      // (a soft hiss)
      case 'sand': this.burst(to, t, 0.1 + 0.06 * k, 'bandpass', 1800, p * 0.45); this.thump(to, t, 110, q * 0.6); break;
      // (a muffled crunch, in two)
      case 'snow': this.burst(to, t, 0.05, 'bandpass', 1300, p * 0.5); this.burst(to, t + 0.04, 0.06, 'bandpass', 900, p * 0.35); this.thump(to, t, 100, q * 0.5); break;
      // (a glassy clack)
      case 'ice': this.burst(to, t, 0.03, 'highpass', 3500, p); this.tone(to, t, 'sine', 2300, 2240, 0.12 + 0.1 * k, p * 0.3); this.thump(to, t, 150, q * 0.5); break;
      // (a hard click over a low knock)
      case 'stone': this.burst(to, t, 0.03 + 0.02 * k, 'highpass', 2200, p); this.thump(to, t, 100 - 30 * k, q * 1.2); break;
      // (a hollow knock, lower the harder)
      case 'wood': this.tone(to, t, 'triangle', 330 - 80 * k, 300 - 80 * k, 0.1 + 0.06 * k, p * 0.7); this.burst(to, t, 0.04, 'bandpass', 1100, p * 0.6); this.thump(to, t, 140 - 30 * k, q * 0.7); break;
      // (a clang that rings, cut short on the soft)
      case 'iron': this.clank(to, t, [410, 1063, 1876, 2631], (0.3 + 0.4 * k) * (soft ? 0.4 : 1), p * 0.6); this.burst(to, t, 0.03, 'highpass', 2600, p * 0.5); break;
      // (a soft flump)
      case 'cloth': this.burst(to, t, 0.12, 'lowpass', 380, p * 0.6); this.thump(to, t, 80, q * 0.4); break;
    }
  }

  /** Metal: inharmonic partials ringing down. */
  private clank(to: AudioNode, t: number, partials: number[], dur: number, peak: number): void {
    for (let i = 0; i < partials.length; i++) this.tone(to, t, i ? 'sine' : 'triangle', partials[i], partials[i] * 0.995, dur * (1 - i * 0.15), peak / (1 + i * 0.6));
  }
}
