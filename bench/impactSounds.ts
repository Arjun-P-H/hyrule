/**
 * The impacts' sounds, measured (headless Chrome, Web Audio rendered offline; docs/PHYSICS.md, "Sounds by matter").
 * ---------------------------------------------------------------------------
 *   bun bench/impactSounds.ts [--out=bench/out/impact-sounds.wav]
 *
 * Renders combat/sfx.ts's impact sound, as the game plays it at its own volume, for each matter on its own and for
 * the pairs a game hears most, at 10 and 3 m/s. Prints each one's peak, its brightness (the spectral centroid of its
 * first 85 ms) and how long it rings (till 40 dB under its peak); checks the voices differ as they are meant to; and
 * writes the pairs at 10 m/s, one after another, to a WAV to listen to.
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

const build = await Bun.build({ entrypoints: [path.join(import.meta.dir, 'impactSoundsPage.ts')], target: 'browser' });
if (!build.success) throw new Error(build.logs.map(String).join('\n'));
const res = await runSession({ pairs: asked, stallMs: 60_000, timeoutMs: 3 * 60_000 }, { pageJs: await build.outputs[0].text() });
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
if (bad) process.exitCode = 1;
