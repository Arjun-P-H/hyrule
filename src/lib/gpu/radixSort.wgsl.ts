/**
 * Clean-room WGSL 4-bit LSD stable key-value radix sort (16-bit depth keys).
 * ---------------------------------------------------------------------------
 * Designed for sorting back-to-front transparent particle indices on any WebGPU
 * adapter without subgroup extensions:
 *   - 4-bit radix (16 bins) -> 4 passes for 16-bit logarithmic view-depth keys
 *     (finer relative precision than linear fp16 across 0.05 m .. 4096 m).
 *   - Workgroup size 256 (1 item per thread) with indirect workgroup dispatch so
 *     small active counts touch only ceil(count / 256) workgroups.
 *   - Scatter uses 4 overflow-free vec4u Hillis-Steele exclusive scans in shared
 *     memory (zero atomics in scatter, 100% deterministic stable ordering).
 */

export const RS_WG = 256;
export const RS_RADIX = 16;
export const RS_PASSES = 4; // 4 x 4 bits = 16-bit depth keys (even -> result lands back in buffer A)

export function radixSortWGSL(): string {
  return /* wgsl */ `
struct RsParams {
  shift: u32,
  maxWg: u32,
  maxCount: u32,
  _pad: u32,
};

struct RsCounters {
  // Matches particle counters layout at offset 0: [deadCount, addCount, alphaCount, pad]
  deadCount: u32,
  addCount: u32,
  alphaCount: u32,
  _pad: u32,
};

@group(0) @binding(0) var<uniform> rs: RsParams;
@group(0) @binding(1) var<storage, read> rsCounts: RsCounters;
@group(0) @binding(2) var<storage, read> keysIn: array<u32>;
@group(0) @binding(3) var<storage, read_write> keysOut: array<u32>;
@group(0) @binding(4) var<storage, read> valsIn: array<u32>;
@group(0) @binding(5) var<storage, read_write> valsOut: array<u32>;
@group(0) @binding(6) var<storage, read_write> hist: array<u32>;
@group(0) @binding(7) var<storage, read_write> binOffsets: array<u32>;

var<workgroup> wgHist: array<atomic<u32>, ${RS_RADIX}>;
var<workgroup> wgScan: array<vec4u, ${RS_WG}>;
var<workgroup> wgBinScan: array<u32, ${RS_RADIX}>;
var<workgroup> wgBases: array<u32, ${RS_RADIX}>;

// Pass 1: count each 4-bit digit per workgroup, stored digit-major: hist[digit * maxWg + wg].
@compute @workgroup_size(${RS_WG})
fn rsHistogram(
  @builtin(workgroup_id) wid: vec3u,
  @builtin(local_invocation_id) lid: vec3u,
) {
  let tid = lid.x;
  if (tid < ${RS_RADIX}u) {
    atomicStore(&wgHist[tid], 0u);
  }
  workgroupBarrier();

  let count = min(rsCounts.alphaCount, rs.maxCount);
  let idx = wid.x * ${RS_WG}u + tid;
  if (idx < count) {
    let digit = (keysIn[idx] >> rs.shift) & 15u;
    atomicAdd(&wgHist[digit], 1u);
  }
  workgroupBarrier();

  if (tid < ${RS_RADIX}u) {
    hist[tid * rs.maxWg + wid.x] = atomicLoad(&wgHist[tid]);
  }
}

// Pass 2: single-workgroup exclusive prefix sum across active workgroups for each digit,
// then exclusive prefix sum across the 16 digit totals.
@compute @workgroup_size(${RS_RADIX})
fn rsPrefix(@builtin(local_invocation_id) lid: vec3u) {
  let d = lid.x;
  let count = min(rsCounts.alphaCount, rs.maxCount);
  let activeWg = min((count + ${RS_WG - 1}u) / ${RS_WG}u, rs.maxWg);
  let base = d * rs.maxWg;
  var sum = 0u;
  for (var wg = 0u; wg < activeWg; wg++) {
    let h = hist[base + wg];
    hist[base + wg] = sum;
    sum += h;
  }
  wgBinScan[d] = sum;
  workgroupBarrier();

  var incl = sum;
  for (var offset = 1u; offset < ${RS_RADIX}u; offset <<= 1u) {
    let add = select(0u, wgBinScan[d - offset], d >= offset);
    workgroupBarrier();
    incl += add;
    wgBinScan[d] = incl;
    workgroupBarrier();
  }
  binOffsets[d] = incl - sum;
}

// Pass 3: deterministic stable scatter using 4 overflow-free vec4u exclusive scans per workgroup.
@compute @workgroup_size(${RS_WG})
fn rsScatter(
  @builtin(workgroup_id) wid: vec3u,
  @builtin(local_invocation_id) lid: vec3u,
) {
  let tid = lid.x;
  if (tid < ${RS_RADIX}u) {
    wgBases[tid] = binOffsets[tid] + hist[tid * rs.maxWg + wid.x];
  }

  let count = min(rsCounts.alphaCount, rs.maxCount);
  let idx = wid.x * ${RS_WG}u + tid;
  let valid = idx < count;
  let key = select(0u, keysIn[idx], valid);
  let val = select(0u, valsIn[idx], valid);
  let digit = (key >> rs.shift) & 15u;
  var rank = 0u;

  for (var g = 0u; g < 4u; g++) {
    let b = g * 4u;
    var v = vec4u(0u);
    if (valid) {
      v = vec4u(
        select(0u, 1u, digit == b),
        select(0u, 1u, digit == b + 1u),
        select(0u, 1u, digit == b + 2u),
        select(0u, 1u, digit == b + 3u),
      );
    }
    var incl = v;
    wgScan[tid] = incl;
    workgroupBarrier();
    for (var offset = 1u; offset < ${RS_WG}u; offset <<= 1u) {
      let add = select(vec4u(0u), wgScan[tid - offset], tid >= offset);
      workgroupBarrier();
      incl += add;
      wgScan[tid] = incl;
      workgroupBarrier();
    }
    if (valid && (digit >> 2u) == g) {
      let excl = incl - v;
      let lane = digit & 3u;
      rank = excl[lane];
    }
  }

  if (valid) {
    let dst = wgBases[digit] + rank;
    if (dst < rs.maxCount) {
      keysOut[dst] = key;
      valsOut[dst] = val;
    }
  }
}
`;
}
