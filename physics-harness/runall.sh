#!/bin/zsh
# Every measurement the evaluation quotes, one process a run, results appended to out/raw.jsonl (a line each) and the
# commands to out/commands.txt (the window runs use N=128; perf and window have continuous collision on, CCD=0 turns it off). Timings: 5 processes each, in Node (V8) and Bun (JSC); the rest once, in Bun.
cd "${0:A:h}" && mkdir -p out && : > out/raw.jsonl && : > out/commands.txt && : > out/errors.txt
bun build run.ts --target=node --outfile out/run.mjs > /dev/null
go() { # go <runtime> <engine> <experiment> [seed]
  local rt=$1; shift
  echo "$rt $*" >> out/commands.txt
  if [[ $rt == node ]]; then node out/run.mjs "$@"; else bun run.ts "$@"; fi 2>> out/errors.txt | sed "s/^{/{\"rt\":\"$rt\",/" >> out/raw.jsonl
}
for e in jolt16 jolt16t rapier rapiert; do go bun $e closed; done
for e in jolt16 jolt16e jolt16te rapier rapiere; do go bun $e seam; done
for e in jolt16 rapier; do go bun $e far; go bun $e mem; done
for seed in 193 7 4242; do for e in jolt8 jolt16 rapier; do go bun $e ground $seed; done; done
N=65 go bun rapier ground 193
for i in 1 2 3 4 5; do
  for rt in node bun; do
    for e in jolt16e jolt16te rapiere rapiert; do go $rt $e perf100; go $rt $e perf1000; done
    for e in jolt16 rapier; do go $rt $e tilecost; go $rt $e snap; done
    for e in jolt16te rapiere; do N=128 go $rt $e window; N=128 go $rt $e windowAwake; done
  done
done
