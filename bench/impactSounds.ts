/**
 * The impacts' sounds, measured (headless Chrome, Web Audio rendered offline; docs/PHYSICS.md, "Sounds by matter").
 * ---------------------------------------------------------------------------
 *   bun bench/impactSounds.ts [--out=bench/out/impact-sounds.wav]
 *
 * Renders combat/sfx.ts's impact sound, as the game plays it at its own volume, for each matter on its own and for
 * the pairs a game hears most, at 10 and 3 m/s. Prints each one's peak, its brightness (the spectral centroid of its
 * first 85 ms) and how long it rings (till 40 dB under its peak); checks the voices differ as they are meant to; and
 * writes the pairs at 10 m/s, one after another, to a WAV to listen to. Then the sounds of things going along the land
 * (each sent each tick for 0.5 s, then no more): each one's level (RMS, 0.1–0.5 s), brightness there, and how soon it
 * falls quiet once no tick comes (40 dB under that level); checks each ground sounds its own, rolling darker than
 * sliding, faster louder, and quiet within a fifth of a second.
 */
import path from 'node:path';
import { mkdirSync } from 'node:fs';
import { runSession } from './gpu/runner';
import { CLOTH, EARTH, ICE, IRON, MATTER, MUD, SAND, SNOW, STONE, WOOD } from '../src/lib/physics/ground';

const ROOT = path.resolve(import.meta.dir, '..');
const args = process.argv.slice(2);
const opt = (k: string, d: string) => args.find((a) => a.startsWith(`--${k}=`))?.split('=')[1] ?? d;
const outFile = path.resolve(ROOT, opt('out', 'bench/out/impact-sounds.wav'));
const RATE = 48000;

const PAIRS: Array<[number, number]> = [
  [WOOD, EARTH], [STONE, EARTH], [IRON, EARTH], [CLOTH, EARTH], [WOOD, STONE], [STONE, STONE], [IRON, STONE], [WOOD, WOOD],
  [STONE, WOOD], [WOOD, SNOW], [IRON, SNOW], [STONE, SAND], [WOOD, MUD], [WOOD, ICE], [STONE, ICE],
];
const asked: Array<[number, number, number]> = [
  ...MATTER.map((_, i): [number, number, number] => [i, i, 10]),
  ...PAIRS.map(([m, n]): [number, number, number] => [m, n, 10]),
  ...PAIRS.map(([m, n]): [number, number, number] => [m, n, 3]),
];

/** What goes along the land: [what, ground, m/s, rolling]. */
const RUBS: Array<[number, number, number, number]> = [
  ...[MUD, EARTH, SNOW, STONE, SAND, ICE].map((g): [number, number, number, number] => [WOOD, g, 4, 0]),
  ...[EARTH, STONE, SNOW].map((g): [number, number, number, number] => [STONE, g, 4, 1]),
  [WOOD, EARTH, 1.5, 0], [IRON, STONE, 4, 0], [WOOD, STONE, 4, 0], [CLOTH, EARTH, 4, 0],
];
const build = await Bun.build({ entrypoints: [path.join(import.meta.dir, 'impactSoundsPage.ts')], target: 'browser' });
if (!build.success) throw new Error(build.logs.map(String).join('\n'));
const res = await runSession({ pairs: asked, rubs: RUBS, stallMs: 60_000, timeoutMs: 3 * 60_000 }, { pageJs: await build.outputs[0].text() });
const sounds = asked.map((_, i) => {
  const b = res.blobs.find((x) => x.query.kind === 'sound' && Number(x.query.i) === i);
  if (!b) throw new Error(`no sound ${i}`);
  return new Float32Array(b.data.buffer.slice(b.data.byteOffset, b.data.byteOffset + b.data.byteLength));
});

/** In-place radix-2 FFT of (re, im), n a power of two. */
function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = -2 * Math.PI / len, wr = Math.cos(a), wi = Math.sin(a);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const p = i + k, q = p + len / 2, tr = re[q] * cr - im[q] * ci, ti = re[q] * ci + im[q] * cr;
        re[q] = re[p] - tr; im[q] = im[p] - ti; re[p] += tr; im[p] += ti;
        [cr, ci] = [cr * wr - ci * wi, cr * wi + ci * wr];
      }
    }
  }
}

/** A sound's peak, when it rings till (s after its onset, 40 dB under its peak in 5 ms windows), and brightness (Hz). */
function measure(s: Float32Array): { peak: number; ring: number; bright: number; onset: number } {
  let peak = 0;
  for (const v of s) peak = Math.max(peak, Math.abs(v));
  const onset = Math.max(0, s.findIndex((v) => Math.abs(v) > peak * 0.01));
  let end = onset;
  const W = 240;
  for (let i = onset; i + W <= s.length; i += W) {
    let e = 0;
    for (let j = 0; j < W; j++) e += s[i + j] ** 2;
    if (Math.sqrt(e / W) > peak / 100) end = i + W;
  }
  const N = 4096, re = new Float64Array(N), im = new Float64Array(N);
  for (let i = 0; i < N && onset + i < s.length; i++) re[i] = s[onset + i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1)));
  fft(re, im);
  let num = 0, den = 0;
  for (let k = 1; k < N / 2; k++) { const a = Math.hypot(re[k], im[k]); num += a * k * RATE / N; den += a; }
  return { peak, ring: (end - onset) / RATE, bright: den ? num / den : 0, onset };
}

const M = sounds.map(measure);
const label = (i: number) => asked[i][0] === asked[i][1] ? `${MATTER[asked[i][0]]} alone` : `${MATTER[asked[i][0]]} on ${MATTER[asked[i][1]]}`;
console.log('sound                 m/s   peak   rings (s)  brightness (Hz)');
for (let i = 0; i < asked.length; i++) console.log(`${label(i).padEnd(20)} ${String(asked[i][2]).padStart(4)}  ${M[i].peak.toFixed(3)}  ${M[i].ring.toFixed(3).padStart(8)}  ${M[i].bright.toFixed(0).padStart(8)}`);

const one = (m: number) => M[m];
const at = (m: number, n: number, speed: number) => M[asked.findIndex((a) => a[0] === m && a[1] === n && a[2] === speed)];
let bad = 0;
const check = (what: string, ok: boolean, got: string) => { if (!ok) bad++; console.log(`${what}: ${ok ? 'ok' : 'FAILED'}: ${got}`); };
const others = MATTER.map((_, i) => i).filter((i) => i !== IRON);
check('iron rings longest', others.every((i) => one(IRON).ring > 2 * one(i).ring), `iron ${one(IRON).ring.toFixed(3)} s, the next ${Math.max(...others.map((i) => one(i).ring)).toFixed(3)}`);
check('stone and ice are brighter than wood, earth and cloth', [STONE, ICE].every((h) => [WOOD, EARTH, CLOTH].every((s) => one(h).bright > one(s).bright)), [STONE, ICE, WOOD, EARTH, CLOTH].map((i) => `${MATTER[i]} ${one(i).bright.toFixed(0)}`).join(', '));
check('cloth, sand and snow are quieter than stone, wood and iron', [CLOTH, SAND, SNOW].every((s) => [STONE, WOOD, IRON].every((h) => one(s).peak < one(h).peak)), MATTER.map((m, i) => `${m} ${one(i).peak.toFixed(3)}`).join(', '));
check('snow deadens iron', at(IRON, SNOW, 10).peak < at(IRON, STONE, 10).peak && at(IRON, SNOW, 10).ring < at(IRON, STONE, 10).ring, `iron on snow ${at(IRON, SNOW, 10).peak.toFixed(3)} peak, ${at(IRON, SNOW, 10).ring.toFixed(3)} s; on stone ${at(IRON, STONE, 10).peak.toFixed(3)}, ${at(IRON, STONE, 10).ring.toFixed(3)} s`);
check('harder is louder', PAIRS.every(([m, n]) => at(m, n, 10).peak > at(m, n, 3).peak), PAIRS.map(([m, n]) => `${(at(m, n, 10).peak / at(m, n, 3).peak).toFixed(2)}`).join(' '));

// (to listen to: each matter alone, then the pairs, at 10 m/s, each 0.7 s with 0.25 s between)
const heardOnce = new Set<string>();
const take = asked.map((a, i) => i).filter((i) => asked[i][2] === 10 && !heardOnce.has(label(i)) && !!heardOnce.add(label(i))), clip = Math.round(0.7 * RATE), gap = Math.round(0.25 * RATE);
const pcm = new Int16Array(take.length * (clip + gap));
take.forEach((i, k) => { const s = sounds[i]; for (let j = 0; j < clip; j++) pcm[k * (clip + gap) + j] = Math.round(Math.max(-1, Math.min(1, s[j] ?? 0)) * 32767); });
const head = new DataView(new ArrayBuffer(44)), str = (o: number, t: string) => { for (let i = 0; i < t.length; i++) head.setUint8(o + i, t.charCodeAt(i)); };
str(0, 'RIFF'); head.setUint32(4, 36 + pcm.byteLength, true); str(8, 'WAVE'); str(12, 'fmt '); head.setUint32(16, 16, true);
head.setUint16(20, 1, true); head.setUint16(22, 1, true); head.setUint32(24, RATE, true); head.setUint32(28, RATE * 2, true);
head.setUint16(32, 2, true); head.setUint16(34, 16, true); str(36, 'data'); head.setUint32(40, pcm.byteLength, true);
mkdirSync(path.dirname(outFile), { recursive: true });
await Bun.write(outFile, new Blob([head.buffer, pcm.buffer]));
console.log(`written to ${path.relative(ROOT, outFile)}: ${take.map((i, k) => `${(k * (clip + gap) / RATE).toFixed(2)} s ${label(i)}`).join('; ')}`);

const rubs = RUBS.map((_, i) => {
  const b = res.blobs.find((x) => x.query.kind === 'rub' && Number(x.query.i) === i);
  if (!b) throw new Error(`no rub ${i}`);
  const s = new Float32Array(b.data.buffer.slice(b.data.byteOffset, b.data.byteOffset + b.data.byteLength));
  const at = (t0: number, t1: number) => { let e = 0; const a = Math.round(t0 * RATE), z = Math.round(t1 * RATE); for (let j = a; j < z; j++) e += s[j] ** 2; return Math.sqrt(e / (z - a)); };
  const level = at(0.1, 0.5);
  // (when it falls quiet: the first 5 ms after the last tick (29/60 s) under 40 dB of its level)
  let quiet = 29 / 60;
  while (quiet < 0.995 && at(quiet, quiet + 0.005) > level / 100) quiet += 0.005;
  const N = 16384, re = new Float64Array(N), im = new Float64Array(N), o = Math.round(0.1 * RATE);
  for (let j = 0; j < N; j++) re[j] = s[o + j] * (0.5 - 0.5 * Math.cos(2 * Math.PI * j / (N - 1)));
  fft(re, im);
  let num = 0, den = 0;
  for (let k = 1; k < N / 2; k++) { const a = Math.hypot(re[k], im[k]); num += a * k * RATE / N; den += a; }
  return { level, bright: den ? num / den : 0, quiet: quiet - 29 / 60 };
});
const rl = (i: number) => `${MATTER[RUBS[i][0]]} ${RUBS[i][3] ? 'rolling' : 'sliding'} on ${MATTER[RUBS[i][1]]} at ${RUBS[i][2]}`;
console.log('going along the land                 level   brightness (Hz)  quiet after (s)');
RUBS.forEach((_, i) => console.log(`${rl(i).padEnd(36)} ${rubs[i].level.toFixed(4)}  ${rubs[i].bright.toFixed(0).padStart(8)}  ${rubs[i].quiet.toFixed(3).padStart(8)}`));
const R = (m: number, n: number, v: number, r: number) => rubs[RUBS.findIndex((a) => a[0] === m && a[1] === n && a[2] === v && a[3] === r)];
const order = [MUD, EARTH, SNOW, STONE, SAND, ICE];
check('each ground slides brighter in turn: mud, earth, snow, stone, sand, ice', order.every((g, k) => k === 0 || R(WOOD, g, 4, 0).bright > R(WOOD, order[k - 1], 4, 0).bright), order.map((g) => `${MATTER[g]} ${R(WOOD, g, 4, 0).bright.toFixed(0)}`).join(', '));
check('rolling is darker than sliding there', [EARTH, STONE, SNOW].every((g) => R(STONE, g, 4, 1).bright < R(WOOD, g, 4, 0).bright), [EARTH, STONE, SNOW].map((g) => `${MATTER[g]} ${R(STONE, g, 4, 1).bright.toFixed(0)} < ${R(WOOD, g, 4, 0).bright.toFixed(0)}`).join(', '));
check('faster is louder', R(WOOD, EARTH, 4, 0).level > 2 * R(WOOD, EARTH, 1.5, 0).level, `${R(WOOD, EARTH, 4, 0).level.toFixed(4)} at 4 m/s, ${R(WOOD, EARTH, 1.5, 0).level.toFixed(4)} at 1.5`);
check('iron grates brighter than wood on stone; cloth is hushed', R(IRON, STONE, 4, 0).bright > R(WOOD, STONE, 4, 0).bright && R(CLOTH, EARTH, 4, 0).level < 0.5 * R(WOOD, EARTH, 4, 0).level, `iron ${R(IRON, STONE, 4, 0).bright.toFixed(0)} Hz, wood ${R(WOOD, STONE, 4, 0).bright.toFixed(0)}; cloth ${R(CLOTH, EARTH, 4, 0).level.toFixed(4)}, wood ${R(WOOD, EARTH, 4, 0).level.toFixed(4)}`);
check('quiet within 0.2 s of the last tick', rubs.every((r) => r.quiet < 0.2), `the slowest ${Math.max(...rubs.map((r) => r.quiet)).toFixed(3)} s`);
if (bad) process.exitCode = 1;
