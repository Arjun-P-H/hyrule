// Prints the tables of out/raw.jsonl that the evaluation quotes: `node summarize.mjs [experiment]`.
import { readFileSync } from 'node:fs';
const want = process.argv[2];
const L = readFileSync(new URL('./out/raw.jsonl', import.meta.url), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((r) => !want || r.exp.startsWith(want));
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };
const rng = (a) => `${med(a).toFixed(3)} (${Math.min(...a).toFixed(3)}–${Math.max(...a).toFixed(3)})`;
const by = (rows, key) => { const m = new Map(); for (const r of rows) { const k = key(r); if (!m.has(k)) m.set(k, []); m.get(k).push(r); } return m; };
for (const [k, rows] of by(L.filter((r) => r.exp.startsWith('perf')), (r) => `${r.exp} ${r.rt} ${r.engine}`))
  console.log(k.padEnd(28), 'runs', rows.length, '| p50', rng(rows.map((r) => r.step_ms.p50)), '| p99', rng(rows.map((r) => r.step_ms.p99)), '| max', rng(rows.map((r) => r.step_ms.max)), '| settled p99', rng(rows.map((r) => r.last300.p99)), '| under', Math.max(...rows.map((r) => r.under)), '| left the tiles', Math.max(...rows.map((r) => r.left)));
for (const [k, rows] of by(L.filter((r) => r.exp === 'tilecost'), (r) => `tilecost ${r.rt} ${r.engine}`))
  console.log(k.padEnd(28), 'runs', rows.length, '| add p50', rng(rows.map((r) => r.add_ms.p50)), 'p99', rng(rows.map((r) => r.add_ms.p99)), '| remove p99', rng(rows.map((r) => r.remove_ms.p99)), '| step after p99', rng(rows.map((r) => r.stepAfter_ms.p99)));
for (const [k, rows] of by(L.filter((r) => r.exp === 'snap'), (r) => `snap ${r.rt} ${r.engine}`))
  console.log(k.padEnd(28), 'runs', rows.length, '| save p50', rng(rows.map((r) => r.save_ms.p50)), '| restore p50', rng(rows.map((r) => r.restore_ms.p50)), '| restore p99', rng(rows.map((r) => r.restore_ms.p99)), '| bytes', rows[0].bytes, '| replay diff', Math.max(...rows.map((r) => r.replayDiff)));
for (const [k, rows] of by(L.filter((r) => r.exp.startsWith('window')), (r) => `${r.exp} ${r.rt} ${r.engine}`))
  console.log(k.padEnd(28), 'runs', rows.length, '| step p99', rng(rows.map((r) => r.step_ms.p99)), '| swap p50', rng(rows.map((r) => r.swap_ms.p50)), 'max', rng(rows.map((r) => r.swap_ms.max)), '| step after swap max', rng(rows.map((r) => r.stepAfterSwap_ms.max)), '| watched', rows[0].watched, 'moved', Math.max(...rows.map((r) => r.movedBySwaps)), '| stack top off', rows[0].stackTopOff);
for (const r of L.filter((r) => r.exp === 'seam')) console.log('seam', r.engine.padEnd(9), r.ground.padEnd(6), r.kind.padEnd(5), 'endX', r.endX, 'bump', r.bump, 'side', r.side);
for (const r of L.filter((r) => r.exp === 'far')) console.log('far', r.engine.padEnd(9), String(r.dist).padEnd(8), r.mode.padEnd(9), 'jitterY', r.jitterY, 'restError', r.restError, 'crept', r.crept);
for (const r of L.filter((r) => r.exp === 'mem')) console.log('mem', r.engine.padEnd(9), 'growth', r.growth);
for (const r of L.filter((r) => r.exp === 'closed')) console.log('closed', r.engine.padEnd(9), r.test.padEnd(26), r.pass ? 'PASS' : 'MISS', r.fell ?? r.drift ?? r.off ?? r.lowest);
