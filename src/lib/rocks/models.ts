/**
 * The rocks' meshes, made once at start-up (there are no model files, as the trees': forest/models.ts).
 * ---------------------------------------------------------------------------
 * Each kind is an icosphere pulled into an ellipsoid, cut by planes (which leave flat faces and sharp
 * edges, the way stone breaks), roughened by two octaves of noise and sat on a flat base. Three levels of
 * detail share a kind's planes, so a rock keeps its shape as it recedes. The mesh is drawn flat-shaded
 * (every face its own three vertices), each vertex's normal its face's softened toward the smooth normal
 * a third of the way, so the facets read without the sparkle of hard edges. A vertex also carries its
 * height over the base (the dirt the rock sits in, the moss on its top) and an occlusion from the noise's
 * hollows. The unit mesh has a radius of about 1: an instance scales it to its size.
 *
 *   boulder  round, three soft cuts          crag    angular, seven hard ones
 *   slab     flat and broad                  tall    a standing stone
 *   block    cut square                      shard   a tapering spike
 *   stone    a smooth river stone            cluster a handful of pebbles in one mesh
 *   crate    a framed wooden cube            barrel  a hooped wooden drum (made by hand, not from the icosphere)
 *   ashlar   a dressed stone block, its edges chamfered (made by hand: a wall's stone, docs/PHYSICS.md "Walls")
 *   log      a log, its bark in ridges and its sawn ends ringed (made by hand: a raft's, docs/PHYSICS.md "Rafts")
 *   sail     a box scaled thin into a sheet of canvas (made by hand: a sail raft's, docs/PHYSICS.md "Sail rafts")
 *   logan    a squat boulder perched on a rounded foot (a rocking stone's, docs/PHYSICS.md "Rocking stones")
 *   sack     a box of canvas, filled (made by hand as a sail is: a quintain's, docs/PHYSICS.md "Quintains")
 *   cage     iron bars round a box, two to a side between its corners (made by hand: a ruin's, docs/PHYSICS.md "Hanging cages")
 *   waterwheel  paddles between two spoked rims on an iron hub (made by hand: a water wheel's, docs/PHYSICS.md "Mills")
 *   millstone   a stone drum, its top dressed in furrows round an eye (made by hand: a mill's, docs/PHYSICS.md "Mills")
 *   minecart    an open wooden tub banded in iron on four iron wheels (made by hand: a track's, docs/PHYSICS.md "Mine carts")
 */

export const ROCK_KINDS = ['boulder', 'crag', 'slab', 'tall', 'block', 'shard', 'stone', 'cluster', 'crate', 'barrel', 'ashlar', 'log', 'sail', 'logan', 'sack', 'cage', 'waterwheel', 'millstone', 'minecart'] as const;
export type RockKind = (typeof ROCK_KINDS)[number];
export const ROCK_LODS = 3;
/** Bytes a vertex takes: position (3 × f32), normal (4 × snorm8), attributes (4 × unorm8: occlusion, height, hollow, material: 255 stone, 0 wood, 64 canvas, 128 iron). */
export const ROCK_VERTEX_BYTES = 20;

type V3 = [number, number, number];

/** mulberry32: a small seeded generator of [0, 1) values. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const hash3i = (x: number, y: number, z: number, s: number): number => {
  let h = Math.imul(x, 0x27d4eb2f) ^ Math.imul(y, 0x165667b1) ^ Math.imul(z, 0x9e3779b9) ^ Math.imul(s, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
};

/** Value noise on a 3-D lattice, −1 … 1 (quintic). */
function noise3(x: number, y: number, z: number, seed: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = x - ix, fy = y - iy, fz = z - iz;
  const u = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  const ux = u(fx), uy = u(fy), uz = u(fz);
  const c = (a: number, b: number, d: number) => hash3i(ix + a, iy + b, iz + d, seed);
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  const x00 = lerp(c(0, 0, 0), c(1, 0, 0), ux), x10 = lerp(c(0, 1, 0), c(1, 1, 0), ux);
  const x01 = lerp(c(0, 0, 1), c(1, 0, 1), ux), x11 = lerp(c(0, 1, 1), c(1, 1, 1), ux);
  return 2 * lerp(lerp(x00, x10, uy), lerp(x01, x11, uy), uz) - 1;
}

/** An icosphere's unit vertices and faces after `sub` subdivisions. */
function icosphere(sub: number): { v: V3[]; f: Array<[number, number, number]> } {
  const t = (1 + Math.sqrt(5)) / 2;
  const v: V3[] = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]];
  for (const p of v) { const l = Math.hypot(...p); p[0] /= l; p[1] /= l; p[2] /= l; }
  let f: Array<[number, number, number]> = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ];
  for (let s = 0; s < sub; s++) {
    const cache = new Map<number, number>();
    const mid = (a: number, b: number): number => {
      const k = a < b ? a * 65536 + b : b * 65536 + a;
      let m = cache.get(k);
      if (m === undefined) {
        const p: V3 = [(v[a][0] + v[b][0]) / 2, (v[a][1] + v[b][1]) / 2, (v[a][2] + v[b][2]) / 2];
        const l = Math.hypot(...p);
        v.push([p[0] / l, p[1] / l, p[2] / l]);
        m = v.length - 1;
        cache.set(k, m);
      }
      return m;
    };
    const next: Array<[number, number, number]> = [];
    for (const [a, b, c] of f) {
      const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
      next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
    }
    f = next;
  }
  return { v, f };
}

type Shape = {
  /** Ellipsoid radii. */
  r: V3;
  /** Planar cuts: how many, where along each (a share of the ellipsoid's reach: lo … hi) and how softly (m of rounding). */
  cuts: number; lo: number; hi: number; soft: number;
  /** Noise octaves: [frequency, amplitude]. */
  noise: Array<[number, number]>;
  /** The base's height (a share of the −y radius kept) and a taper of the top (0 none … 1 to a point). */
  base: number; taper: number;
  /** Bias of the cuts' normals toward the horizontal (1: all round the sides, as a standing stone's). */
  side: number;
  /** A rounded foot in place of the flat base (see LOGAN_FOOT). */
  foot?: typeof LOGAN_FOOT;
};

/**
 * A rocking stone's foot (unit mesh): the cap, to `cap` rad from the bottom, of a ball of radius `r` about (0, y, 0), its
 * bottom at the ellipsoid's; past it, a cone tangent to the ball; within `smooth` of straight down, the stone's surface is
 * the foot itself, noise and all pressed onto it (its body rocks on that ball: physics/rocks.ts).
 */
export const LOGAN_FOOT = { r: 0.7, y: -0.15, cap: (25 * Math.PI) / 180, smooth: 0.5 } as const;

type StoneKind = Exclude<RockKind, 'cluster' | 'crate' | 'barrel' | 'ashlar' | 'log' | 'sail' | 'sack' | 'cage' | 'waterwheel' | 'millstone' | 'minecart'>;

const SHAPES: Record<StoneKind, Shape> = {
  boulder: { r: [1.0, 0.84, 0.95], cuts: 4, lo: 0.62, hi: 0.8, soft: 0.2, noise: [[0.9, 0.15], [2.3, 0.07]], base: 0.55, taper: 0, side: 0.2 },
  crag: { r: [1.0, 0.92, 0.86], cuts: 10, lo: 0.5, hi: 0.7, soft: 0.0, noise: [[1.2, 0.1], [3.1, 0.05]], base: 0.55, taper: 0, side: 0.3 },
  slab: { r: [1.4, 0.48, 1.08], cuts: 5, lo: 0.62, hi: 0.82, soft: 0.05, noise: [[1.1, 0.06], [2.8, 0.03]], base: 0.6, taper: 0, side: 0.7 },
  tall: { r: [0.66, 1.3, 0.78], cuts: 5, lo: 0.6, hi: 0.8, soft: 0.05, noise: [[1.0, 0.07], [2.6, 0.035]], base: 0.7, taper: 0.18, side: 0.8 },
  block: { r: [0.94, 0.86, 0.9], cuts: 8, lo: 0.42, hi: 0.54, soft: 0.0, noise: [[1.4, 0.06], [3.4, 0.03]], base: 0.6, taper: 0, side: 0.5 },
  shard: { r: [0.52, 1.5, 0.46], cuts: 4, lo: 0.55, hi: 0.75, soft: 0.0, noise: [[1.3, 0.05], [3.0, 0.025]], base: 0.7, taper: 0.62, side: 0.9 },
  stone: { r: [1.1, 0.66, 0.86], cuts: 1, lo: 0.8, hi: 0.9, soft: 0.5, noise: [[1.0, 0.05], [2.4, 0.02]], base: 0.5, taper: 0, side: 0.0 },
  logan: { r: [1.2, 0.85, 1.1], cuts: 5, lo: 0.7, hi: 0.85, soft: 0.2, noise: [[0.9, 0.12], [2.3, 0.06]], base: 1, taper: 0, side: 0.8, foot: LOGAN_FOOT },
};

type Mesh = { pos: Float32Array; nrm: Int8Array; attr: Uint8Array; count: number };

/** A rock's planes (unit normals and offsets), the same at every level of detail. */
function planesOf(shape: Shape, rand: () => number): Array<{ n: V3; c: number }> {
  const out: Array<{ n: V3; c: number }> = [];
  for (let k = 0; k < shape.cuts; k++) {
    let y = (rand() * 2 - 1) * (1 - shape.side * 0.85);
    // (not a cut straight from below: the base is its own)
    y = Math.max(y, -0.3);
    const a = rand() * Math.PI * 2, s = Math.sqrt(Math.max(1 - y * y, 0));
    const n: V3 = [Math.cos(a) * s, y, Math.sin(a) * s];
    out.push({ n, c: shape.lo + (shape.hi - shape.lo) * rand() });
  }
  return out;
}

function shapeVertex(dir: V3, shape: Shape, planes: Array<{ n: V3; c: number }>, seed: number): { p: V3; hollow: number } {
  let x = dir[0] * shape.r[0], y = dir[1] * shape.r[1], z = dir[2] * shape.r[2];
  // taper toward a point at the top
  if (shape.taper > 0) {
    const t = Math.max(0, (y / shape.r[1] + 0.2) / 1.2);
    const k = 1 - shape.taper * t * t;
    x *= k; z *= k;
  }
  // planar cuts: what lies past a plane is pressed back onto it (softly, if the shape is round)
  for (const { n, c } of planes) {
    const reach = Math.abs(n[0] * shape.r[0]) + Math.abs(n[1] * shape.r[1]) + Math.abs(n[2] * shape.r[2]);
    const d = x * n[0] + y * n[1] + z * n[2] - c * reach;
    if (d > 0) {
      // (a soft cut presses back less near its edge, so the edge is rounded over about `soft`)
      const eased = shape.soft > 0 ? d * (1 - 0.5 * Math.exp(-d / shape.soft)) : d;
      x -= n[0] * eased; y -= n[1] * eased; z -= n[2] * eased;
    }
  }
  // roughness along the direction from the middle
  let nz = 0;
  for (let o = 0; o < shape.noise.length; o++) {
    const [f, a] = shape.noise[o];
    nz += a * noise3(x * f + 11.3, y * f - 4.7, z * f + 2.1, seed + o * 977);
  }
  const l = Math.hypot(x, y, z) || 1;
  x += (x / l) * nz; y += (y / l) * nz; z += (z / l) * nz;
  // a rounded foot (the ball's cap, then a cone tangent to it), the surface itself near straight down
  const F = shape.foot;
  if (F) {
    const q = Math.hypot(x, z), qc = F.r * Math.sin(F.cap), f = q <= qc ? F.y - Math.sqrt(F.r * F.r - q * q) : F.y - F.r * Math.cos(F.cap) + (q - qc) * Math.tan(F.cap);
    if (y < f || dir[1] < -F.smooth) y = f;
  }
  // the flat base
  const floor = -shape.base * shape.r[1];
  if (y < floor) y = floor;
  return { p: [x, y, z], hollow: nz };
}

/** One level of a kind (sub = icosphere subdivisions), flat-shaded: three vertices a face. */
function buildMesh(kind: StoneKind, sub: number, seed: number): Mesh {
  const shape = SHAPES[kind];
  const rand = rng(seed * 7919 + 13);
  const planes = planesOf(shape, rand);
  const ico = icosphere(sub);
  // a little jitter of the vertices (in the sphere's own directions) so the tessellation is not a regular lattice
  const jr = rng(seed * 104729 + 7);
  const dirs = ico.v.map((d): V3 => {
    const j = 0.05 / (1 << sub);
    const p: V3 = [d[0] + (jr() - 0.5) * j * 4, d[1] + (jr() - 0.5) * j * 4, d[2] + (jr() - 0.5) * j * 4];
    const l = Math.hypot(...p);
    return [p[0] / l, p[1] / l, p[2] / l];
  });
  const shaped = dirs.map((d) => shapeVertex(d, shape, planes, seed));
  const P = shaped.map((s) => s.p);
  // smooth normals (area-weighted face normals), and the faces' own
  const sm: V3[] = P.map(() => [0, 0, 0]);
  const fn: V3[] = [];
  for (const [a, b, c] of ico.f) {
    const ux = P[b][0] - P[a][0], uy = P[b][1] - P[a][1], uz = P[b][2] - P[a][2];
    const vx = P[c][0] - P[a][0], vy = P[c][1] - P[a][1], vz = P[c][2] - P[a][2];
    const n: V3 = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    for (const i of [a, b, c]) { sm[i][0] += n[0]; sm[i][1] += n[1]; sm[i][2] += n[2]; }
    const l = Math.hypot(...n) || 1;
    fn.push([n[0] / l, n[1] / l, n[2] / l]);
  }
  for (const n of sm) { const l = Math.hypot(...n) || 1; n[0] /= l; n[1] /= l; n[2] /= l; }
  // extent for the height share
  let lo = Infinity, hi = -Infinity;
  for (const p of P) { lo = Math.min(lo, p[1]); hi = Math.max(hi, p[1]); }
  const count = ico.f.length * 3;
  const pos = new Float32Array(count * 3), nrm = new Int8Array(count * 4), attr = new Uint8Array(count * 4);
  let o = 0;
  ico.f.forEach(([a, b, c], fi) => {
    for (const i of [a, b, c]) {
      pos[o * 3] = P[i][0]; pos[o * 3 + 1] = P[i][1]; pos[o * 3 + 2] = P[i][2];
      // the face's normal, softened toward the smooth one a third of the way
      const n: V3 = [fn[fi][0] * 0.68 + sm[i][0] * 0.32, fn[fi][1] * 0.68 + sm[i][1] * 0.32, fn[fi][2] * 0.68 + sm[i][2] * 0.32];
      const l = Math.hypot(...n) || 1;
      nrm[o * 4] = Math.round((n[0] / l) * 127); nrm[o * 4 + 1] = Math.round((n[1] / l) * 127); nrm[o * 4 + 2] = Math.round((n[2] / l) * 127);
      const h = (P[i][1] - lo) / Math.max(hi - lo, 1e-6);
      const hollow = shaped[i].hollow;
      // occlusion: the base is shaded by the ground, hollows by their walls
      const ao = Math.min(1, Math.max(0, 0.55 + 0.45 * Math.min(1, h * 2.2) + 0.9 * hollow));
      attr[o * 4] = Math.round(ao * 255);
      attr[o * 4 + 1] = Math.round(Math.min(1, Math.max(0, h)) * 255);
      attr[o * 4 + 2] = Math.round(Math.min(1, Math.max(0, 0.5 + 2.5 * hollow)) * 255);
      attr[o * 4 + 3] = 255;
      o++;
    }
  });
  return { pos, nrm, attr, count };
}

/** A handful of pebbles in one mesh: small stones on a disc, the biggest first. */
function buildCluster(sub: number, seed: number): Mesh {
  const rand = rng(seed * 31337 + 5);
  const n = sub >= 1 ? 6 : 4;
  const parts: Mesh[] = [];
  for (let i = 0; i < n; i++) {
    const m = buildMesh(rand() < 0.5 ? 'stone' : 'block', Math.max(sub - 1, 0), seed * 101 + i);
    const a = rand() * Math.PI * 2, r = 0.2 + 0.65 * Math.sqrt(rand());
    const s = (i === 0 ? 0.42 : 0.2 + 0.2 * rand()) * (1 - 0.35 * (i / n));
    const ox = Math.cos(a) * r * (i === 0 ? 0.3 : 1), oz = Math.sin(a) * r * (i === 0 ? 0.3 : 1);
    const ya = rand() * Math.PI * 2, cy = Math.cos(ya), sy = Math.sin(ya);
    for (let v = 0; v < m.count; v++) {
      const x = m.pos[v * 3], y = m.pos[v * 3 + 1], z = m.pos[v * 3 + 2];
      m.pos[v * 3] = (cy * x + sy * z) * s + ox;
      m.pos[v * 3 + 1] = y * s + s * 0.5 - 0.12;
      m.pos[v * 3 + 2] = (-sy * x + cy * z) * s + oz;
      const nx = m.nrm[v * 4], nz = m.nrm[v * 4 + 2];
      m.nrm[v * 4] = Math.round(cy * nx + sy * nz); m.nrm[v * 4 + 2] = Math.round(-sy * nx + cy * nz);
    }
    parts.push(m);
  }
  const count = parts.reduce((s, m) => s + m.count, 0);
  const pos = new Float32Array(count * 3), nrm = new Int8Array(count * 4), attr = new Uint8Array(count * 4);
  let o = 0;
  for (const m of parts) { pos.set(m.pos, o * 3); nrm.set(m.nrm, o * 4); attr.set(m.attr, o * 4); o += m.count; }
  return { pos, nrm, attr, count };
}

/** A crate, a barrel or a dressed stone, made by hand: every face three vertices of its own with the face's normal, no noise. */
function buildProp(kind: 'crate' | 'barrel' | 'ashlar' | 'log' | 'sail' | 'sack' | 'cage' | 'waterwheel' | 'millstone' | 'minecart', lod: number): Mesh {
  const pos: number[] = [], nrm: number[] = [], attr: number[] = [];
  /** A triangle, wound to face `hint`, shaded by its own plane. */
  const tri = (a: V3, b: V3, c: V3, hint: V3, ao: number, mat: number) => {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let n: V3 = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const flip = n[0] * hint[0] + n[1] * hint[1] + n[2] * hint[2] < 0;
    const l = Math.hypot(...n) || 1;
    n = [n[0] / l, n[1] / l, n[2] / l];
    if (flip) { n = [-n[0], -n[1], -n[2]]; [b, c] = [c, b]; }
    for (const p of [a, b, c]) {
      pos.push(...p);
      nrm.push(Math.round(n[0] * 127), Math.round(n[1] * 127), Math.round(n[2] * 127), 0);
      attr.push(ao, 255, 0, mat);
    }
  };
  const quad = (a: V3, b: V3, c: V3, d: V3, hint: V3, ao: number, mat: number) => { tri(a, b, c, hint, ao, mat); tri(a, c, d, hint, ao, mat); };
  /** A box from lo to hi, iron (128), its sides a little shaded. */
  const bar = (lo: V3, hi: V3) => {
    const p = (i: number, j: number, k: number): V3 => [i ? hi[0] : lo[0], j ? hi[1] : lo[1], k ? hi[2] : lo[2]];
    quad(p(0, 0, 0), p(0, 1, 0), p(0, 1, 1), p(0, 0, 1), [-1, 0, 0], 220, 128); quad(p(1, 0, 0), p(1, 1, 0), p(1, 1, 1), p(1, 0, 1), [1, 0, 0], 220, 128);
    quad(p(0, 0, 0), p(1, 0, 0), p(1, 0, 1), p(0, 0, 1), [0, -1, 0], 200, 128); quad(p(0, 1, 0), p(1, 1, 0), p(1, 1, 1), p(0, 1, 1), [0, 1, 0], 255, 128);
    quad(p(0, 0, 0), p(1, 0, 0), p(1, 1, 0), p(0, 1, 0), [0, 0, -1], 235, 128); quad(p(0, 0, 1), p(1, 0, 1), p(1, 1, 1), p(0, 1, 1), [0, 0, 1], 235, 128);
  };
  if (kind === 'cage') {
    // a unit cube's bars, iron, `t` thick: its 12 edges, two uprights between the corners of each side (one, then
    // none, coarser), and two bars across its top through its middle, where the chain is hooked
    const h = 0.5, t = 0.04;
    for (const s of [-1, 1]) for (const r of [-1, 1]) {
      bar([s * h - (s > 0 ? t : 0), -h, r * h - (r > 0 ? t : 0)], [s * h + (s < 0 ? t : 0), h, r * h + (r < 0 ? t : 0)]);
      for (const y of [-h, h - t]) { bar([-h, y, r * h - (r > 0 ? t : 0)], [h, y + t, r * h + (r < 0 ? t : 0)]); bar([r * h - (r > 0 ? t : 0), y, -h], [r * h + (r < 0 ? t : 0), y + t, h]); }
      for (const f of lod === 0 ? [-1 / 6, 1 / 6] : lod === 1 ? [0] : []) { bar([f - t / 2, -h, r * h - (r > 0 ? t : 0)], [f + t / 2, h, r * h + (r < 0 ? t : 0)]); bar([r * h - (r > 0 ? t : 0), -h, f - t / 2], [r * h + (r < 0 ? t : 0), h, f + t / 2]); }
    }
    bar([-h, h - t, -t / 2], [h, h, t / 2]); bar([-t / 2, h - t, -h], [t / 2, h, h]);
    return { pos: new Float32Array(pos), nrm: new Int8Array(nrm), attr: new Uint8Array(attr), count: pos.length / 3 };
  }
  if (kind === 'minecart') {
    // an open tub, wood (0), its sides `t` thick flaring from its floor (y `yb`) to its rim (`yt`), banded `band` deep in
    // iron round its rim (standing `p` proud, its outside 1 × 0.7); under it an iron axle block across at each end and
    // four iron wheels of radius `r` (`w` wide), their foot at -0.4, within the band's width; all of it then 1.1 times
    // as big (drawn at size 0.95: under 1, the hero's walk pushes it rather than climbing it, docs/PHYSICS.md "Mine carts")
    const yb = -0.2, yt = 0.35, t = 0.04, p = 0.012, band = 0.06, r = 0.1, w = 0.05, ax = 0.28, az = 0.29, sides = [10, 8, 6][lod];
    /** Corner (sx, sz)'s point at height y, `inset` m in from the band's outside (the tub 0.84 × 0.56 at its floor). */
    const at = (sx: number, sz: number, y: number, inset: number): V3 => { const f = (y - yb) / (yt - yb); return [sx * (0.42 + 0.08 * f - inset), y, sz * (0.28 + 0.07 * f - inset)]; };
    const C = [[1, 1], [-1, 1], [-1, -1], [1, -1]] as const;
    for (let k = 0; k < 4; k++) {
      const [sx, sz] = C[k], [ux, uz] = C[(k + 1) % 4], out: V3 = [sx === ux ? sx : 0, 0, sz === uz ? sz : 0], inn: V3 = [-out[0], 0, -out[2]];
      quad(at(sx, sz, yb, p), at(ux, uz, yb, p), at(ux, uz, yt - band, p), at(sx, sz, yt - band, p), out, 240, 0);
      quad(at(sx, sz, yb + t, p + t), at(ux, uz, yb + t, p + t), at(ux, uz, yt, p + t), at(sx, sz, yt, p + t), inn, 170, 0);
      // (the band: its face, its foot to the wall, its top to the inner wall over the wood's top)
      quad(at(sx, sz, yt - band, 0), at(ux, uz, yt - band, 0), at(ux, uz, yt, 0), at(sx, sz, yt, 0), out, 230, 128);
      quad(at(sx, sz, yt - band, 0), at(ux, uz, yt - band, 0), at(ux, uz, yt - band, p), at(sx, sz, yt - band, p), [0, -1, 0], 180, 128);
      quad(at(sx, sz, yt, 0), at(ux, uz, yt, 0), at(ux, uz, yt, p + t), at(sx, sz, yt, p + t), [0, 1, 0], 255, 128);
    }
    quad(at(1, 1, yb, p), at(-1, 1, yb, p), at(-1, -1, yb, p), at(1, -1, yb, p), [0, -1, 0], 160, 0);
    quad(at(1, 1, yb + t, p + t), at(-1, 1, yb + t, p + t), at(-1, -1, yb + t, p + t), at(1, -1, yb + t, p + t), [0, 1, 0], 150, 0);
    for (const sx of [-1, 1]) {
      bar([sx * ax - 0.03, -0.32, -az], [sx * ax + 0.03, yb, az]);
      for (const sz of [-1, 1]) {
        // (a wheel about z, a point at its foot: angle 0 is straight down)
        const z0 = sz * az - w / 2, z1 = sz * az + w / 2, rim = (k: number, z: number): V3 => { const a = (k / sides) * Math.PI * 2 - Math.PI / 2; return [sx * ax + Math.cos(a) * r, -0.3 + Math.sin(a) * r, z]; };
        for (let k = 0; k < sides; k++) {
          const m = ((k + 0.5) / sides) * Math.PI * 2 - Math.PI / 2;
          quad(rim(k, z0), rim(k + 1, z0), rim(k + 1, z1), rim(k, z1), [Math.cos(m), Math.sin(m), 0], 220, 128);
          for (const z of [z0, z1]) tri([sx * ax, -0.3, z], rim(k, z), rim(k + 1, z), [0, 0, z === z1 ? 1 : -1], 235, 128);
        }
      }
    }
    return { pos: new Float32Array(pos.map((c) => c * 1.1)), nrm: new Int8Array(nrm), attr: new Uint8Array(attr), count: pos.length / 3 };
  }
  /** A ring's point k of n at height y, r out from the axis (y). */
  const ringAt = (y: number, r: number, k: number, n: number): V3 => { const a = (k / n) * Math.PI * 2; return [Math.cos(a) * r, y, Math.sin(a) * r]; };
  /** A box about y, its sides from r0 to r1 out along angle a and ±t round it, from y0 to y1. */
  const spoke = (a: number, r0: number, r1: number, t: number, y0: number, y1: number, ao: number, mat: number) => {
    const u: V3 = [Math.cos(a), 0, Math.sin(a)], v: V3 = [-Math.sin(a), 0, Math.cos(a)];
    const p = (r: number, s: number, y: number): V3 => [u[0] * r + v[0] * s, y, u[2] * r + v[2] * s];
    const neg = (n: V3): V3 => [-n[0], -n[1], -n[2]];
    quad(p(r0, t, y0), p(r1, t, y0), p(r1, t, y1), p(r0, t, y1), v, ao, mat); quad(p(r0, -t, y0), p(r1, -t, y0), p(r1, -t, y1), p(r0, -t, y1), neg(v), ao, mat);
    quad(p(r1, -t, y0), p(r1, t, y0), p(r1, t, y1), p(r1, -t, y1), u, ao, mat); quad(p(r0, -t, y0), p(r0, t, y0), p(r0, t, y1), p(r0, -t, y1), neg(u), ao, mat);
    quad(p(r0, -t, y1), p(r1, -t, y1), p(r1, t, y1), p(r0, t, y1), [0, 1, 0], ao, mat); quad(p(r0, -t, y0), p(r1, -t, y0), p(r1, t, y0), p(r0, t, y0), [0, -1, 0], ao, mat);
  };
  if (kind === 'waterwheel') {
    // a drum of radius 0.5 about y (its body the engine's cylinder), wood (0): two rims 0.08 deep at its faces, paddles
    // between them from 0.28 out to 0.49, spokes in the rims' planes to an iron (128) hub through its middle
    const sides = [24, 16, 12][lod], paddles = [12, 8, 6][lod], spokes = [6, 4, 0][lod], rim = 0.42, hub = 0.08;
    for (const sg of [-1, 1]) {
      const ya = sg * 0.42, yb = sg * 0.5;
      for (let k = 0; k < sides; k++) {
        const m = ((k + 0.5) / sides) * Math.PI * 2, out: V3 = [Math.cos(m), 0, Math.sin(m)];
        quad(ringAt(ya, 0.5, k, sides), ringAt(ya, 0.5, k + 1, sides), ringAt(yb, 0.5, k + 1, sides), ringAt(yb, 0.5, k, sides), out, 235, 0);
        quad(ringAt(ya, rim, k, sides), ringAt(ya, rim, k + 1, sides), ringAt(yb, rim, k + 1, sides), ringAt(yb, rim, k, sides), [-out[0], 0, -out[2]], 200, 0);
        for (const y of [ya, yb]) quad(ringAt(y, rim, k, sides), ringAt(y, 0.5, k, sides), ringAt(y, 0.5, k + 1, sides), ringAt(y, rim, k + 1, sides), [0, y === yb ? sg : -sg, 0], 255, 0);
      }
      for (let k = 0; k < spokes; k++) spoke(((k + 0.25) / spokes) * Math.PI * 2, hub, rim, 0.02, Math.min(ya, yb), Math.max(ya, yb), 225, 0);
    }
    for (let k = 0; k < paddles; k++) spoke((k / paddles) * Math.PI * 2, 0.28, 0.49, 0.025, -0.42, 0.42, lod === 0 && k & 1 ? 215 : 240, 0);
    const hs = [8, 6, 6][lod];
    for (let k = 0; k < hs; k++) {
      const m = ((k + 0.5) / hs) * Math.PI * 2;
      quad(ringAt(-0.5, hub, k, hs), ringAt(-0.5, hub, k + 1, hs), ringAt(0.5, hub, k + 1, hs), ringAt(0.5, hub, k, hs), [Math.cos(m), 0, Math.sin(m)], 230, 128);
      for (const y of [-0.5, 0.5]) tri([0, y, 0], ringAt(y, hub, k, hs), ringAt(y, hub, k + 1, hs), [0, y, 0], 255, 128);
    }
    return { pos: new Float32Array(pos), nrm: new Int8Array(nrm), attr: new Uint8Array(attr), count: pos.length / 3 };
  }
  if (kind === 'millstone') {
    // a stone (255) drum of radius 0.5 about y (its body the engine's cylinder): its top dressed in furrows (every other
    // sector a little shaded, finest only) round an eye 0.12 across sunk 0.3 (none at the coarsest)
    const sides = [24, 16, 12][lod], eye = lod < 2 ? 0.12 : 0, sink = 0.3;
    for (let k = 0; k < sides; k++) {
      const m = ((k + 0.5) / sides) * Math.PI * 2, out: V3 = [Math.cos(m), 0, Math.sin(m)];
      quad(ringAt(-0.5, 0.5, k, sides), ringAt(-0.5, 0.5, k + 1, sides), ringAt(0.5, 0.5, k + 1, sides), ringAt(0.5, 0.5, k, sides), out, 240, 255);
      tri([0, -0.5, 0], ringAt(-0.5, 0.5, k, sides), ringAt(-0.5, 0.5, k + 1, sides), [0, -1, 0], 200, 255);
      const ao = lod === 0 && Math.floor((k * 8) / sides) & 1 ? 225 : 255;
      if (!eye) { tri([0, 0.5, 0], ringAt(0.5, 0.5, k, sides), ringAt(0.5, 0.5, k + 1, sides), [0, 1, 0], ao, 255); continue; }
      quad(ringAt(0.5, eye, k, sides), ringAt(0.5, 0.5, k, sides), ringAt(0.5, 0.5, k + 1, sides), ringAt(0.5, eye, k + 1, sides), [0, 1, 0], ao, 255);
      quad(ringAt(0.5, eye, k, sides), ringAt(0.5, eye, k + 1, sides), ringAt(0.5 - sink, eye, k + 1, sides), ringAt(0.5 - sink, eye, k, sides), [-out[0], 0, -out[2]], 150, 255);
      tri([0, 0.5 - sink, 0], ringAt(0.5 - sink, eye, k, sides), ringAt(0.5 - sink, eye, k + 1, sides), [0, 1, 0], 110, 255);
    }
    return { pos: new Float32Array(pos), nrm: new Int8Array(nrm), attr: new Uint8Array(attr), count: pos.length / 3 };
  }
  if (kind === 'sail' || kind === 'sack') {
    // a unit cube of canvas (64), scaled thin: its two broad faces (±z) sewn of 4 bolts of cloth (finest only, every
    // other one a little shaded), its edges a little shaded
    const h = 0.5, S = [-1, 1], bolts = lod === 0 ? 4 : 1;
    for (let a = 0; a < 3; a++) {
      const b = (a + 1) % 3, c = (a + 2) % 3;
      for (const s of S) {
        const p = (sb: number, sc: number): V3 => { const o: V3 = [0, 0, 0]; o[a] = s * h; o[b] = sb * h; o[c] = sc * h; return o; }, n: V3 = [0, 0, 0];
        n[a] = s;
        for (let k = 0, m = a === 2 ? bolts : 1; k < m; k++) {
          const x0 = -1 + (2 * k) / m, x1 = -1 + (2 * (k + 1)) / m;
          quad(p(x0, -1), p(x1, -1), p(x1, 1), p(x0, 1), n, a !== 2 ? 200 : k & 1 ? 235 : 255, 64);
        }
      }
    }
  } else if (kind === 'log') {
    // a cylinder about y, radius 0.5 (its body is the engine's true cylinder): the bark in ridges (every other side
    // darker), each sawn end a lighter heart within a ring of bark
    const sides = [12, 9, 7][lod], ring = (y: number, r: number, k: number): V3 => { const a = (k / sides) * Math.PI * 2; return [Math.cos(a) * r, y, Math.sin(a) * r]; };
    for (let k = 0; k < sides; k++) {
      const m = ((k + 0.5) / sides) * Math.PI * 2;
      quad(ring(-0.5, 0.5, k), ring(-0.5, 0.5, k + 1), ring(0.5, 0.5, k + 1), ring(0.5, 0.5, k), [Math.cos(m), 0, Math.sin(m)], lod === 0 && k & 1 ? 215 : 245, 0);
      for (const y of [-0.5, 0.5]) {
        if (lod > 0) { tri([0, y, 0], ring(y, 0.5, k), ring(y, 0.5, k + 1), [0, y, 0], 255, 0); continue; }
        tri([0, y, 0], ring(y, 0.42, k), ring(y, 0.42, k + 1), [0, y, 0], 255, 0);
        quad(ring(y, 0.42, k), ring(y, 0.5, k), ring(y, 0.5, k + 1), ring(y, 0.42, k + 1), [0, y, 0], 180, 0);
      }
    }
  } else if (kind === 'ashlar') {
    // a unit cube (the coarser levels, and so the body's hull, exactly that), its edges chamfered `c` at the finest
    const h = 0.5, i = lod === 0 ? h - 0.03 : h, S = [-1, 1];
    /** Corner (sx, sy, sz)'s point on the face across axis a. */
    const P = (sg: V3, a: number): V3 => [0, 1, 2].map((k) => sg[k] * (k === a ? h : i)) as V3;
    /** The signs with ±1 on axes b and c (in that order) and s on axis a. */
    const sg = (a: number, s: number, b: number, sb: number, c: number, sc: number): V3 => { const o: V3 = [0, 0, 0]; o[a] = s; o[b] = sb; o[c] = sc; return o; };
    for (let a = 0; a < 3; a++) {
      const b = (a + 1) % 3, c = (a + 2) % 3;
      for (const s of S) quad(P(sg(a, s, b, -1, c, -1), a), P(sg(a, s, b, 1, c, -1), a), P(sg(a, s, b, 1, c, 1), a), P(sg(a, s, b, -1, c, 1), a), sg(a, s, b, 0, c, 0), 255, 255);
      // (the chamfer along axis a between the faces across b and c)
      if (lod === 0) for (const sb of S) for (const sc of S) quad(P(sg(a, -1, b, sb, c, sc), b), P(sg(a, 1, b, sb, c, sc), b), P(sg(a, 1, b, sb, c, sc), c), P(sg(a, -1, b, sb, c, sc), c), sg(a, 0, b, sb, c, sc), 210, 255);
    }
    if (lod === 0) for (const x of S) for (const y of S) for (const z of S) tri(P([x, y, z], 0), P([x, y, z], 1), P([x, y, z], 2), [x, y, z], 190, 255);
  } else if (kind === 'crate') {
    // each of the six faces on its own axes: n the outward normal, u and v across it
    const axes: Array<[V3, V3, V3]> = [[[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[-1, 0, 0], [0, 1, 0], [0, 0, 1]], [[0, 1, 0], [1, 0, 0], [0, 0, 1]],
      [[0, -1, 0], [1, 0, 0], [0, 0, 1]], [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [1, 0, 0], [0, 1, 0]]];
    for (const [n, u, v] of axes) {
      /** The point at (a, b) across the face, `d` out from the middle along its normal. */
      const at = (a: number, b: number, d: number): V3 => [n[0] * d + u[0] * a + v[0] * b, n[1] * d + u[1] * a + v[1] * b, n[2] * d + u[2] * a + v[2] * b];
      if (lod > 0) { quad(at(-0.5, -0.5, 0.5), at(0.5, -0.5, 0.5), at(0.5, 0.5, 0.5), at(-0.5, 0.5, 0.5), n, 255, 0); continue; }
      const o = 0.5, i = 0.42, back = 0.47;
      // the frame: four strips flush with the face
      quad(at(-o, i, o), at(o, i, o), at(o, o, o), at(-o, o, o), n, 255, 0);
      quad(at(-o, -o, o), at(o, -o, o), at(o, -i, o), at(-o, -i, o), n, 255, 0);
      quad(at(-o, -i, o), at(-i, -i, o), at(-i, i, o), at(-o, i, o), n, 255, 0);
      quad(at(i, -i, o), at(o, -i, o), at(o, i, o), at(i, i, o), n, 255, 0);
      // the walls between the frame and the panel, facing the panel's middle, and the panel
      for (const [a0, b0, a1, b1] of [[-i, -i, i, -i], [i, -i, i, i], [i, i, -i, i], [-i, i, -i, -i]]) {
        const mid = at((a0 + a1) / 2, (b0 + b1) / 2, back);
        quad(at(a0, b0, o), at(a1, b1, o), at(a1, b1, back), at(a0, b0, back), [-mid[0] + n[0] * back, -mid[1] + n[1] * back, -mid[2] + n[2] * back], 170, 0);
      }
      quad(at(-i, -i, back), at(i, -i, back), at(i, i, back), at(-i, i, back), n, 170, 0);
    }
  } else {
    const sides = [20, 14, 10][lod];
    const profile: Array<[number, number]> = lod === 0 ? [[-0.5, 0.36], [-0.25, 0.39], [0, 0.4], [0.25, 0.39], [0.5, 0.36]] : [[-0.5, 0.36], [0, 0.4], [0.5, 0.36]];
    const radiusAt = (y: number): number => {
      for (let k = 1; k < profile.length; k++) {
        if (y <= profile[k][0]) { const [y0, r0] = profile[k - 1], [y1, r1] = profile[k]; return r0 + ((r1 - r0) * (y - y0)) / (y1 - y0); }
      }
      return profile[profile.length - 1][1];
    };
    const ring = (y: number, r: number, k: number): V3 => { const a = (k / sides) * Math.PI * 2; return [Math.cos(a) * r, y, Math.sin(a) * r]; };
    for (let k = 0; k < sides; k++) {
      const m = ((k + 0.5) / sides) * Math.PI * 2, out: V3 = [Math.cos(m), 0, Math.sin(m)];
      for (let j = 1; j < profile.length; j++) {
        const [y0, r0] = profile[j - 1], [y1, r1] = profile[j];
        quad(ring(y0, r0, k), ring(y0, r0, k + 1), ring(y1, r1, k + 1), ring(y1, r1, k), out, 255, 0);
      }
      // the caps
      for (const y of [-0.5, 0.5]) tri([0, y, 0], ring(y, 0.36, k), ring(y, 0.36, k + 1), [0, y, 0], 255, 0);
      // the hoops: a band standing proud, closed top and bottom
      if (lod === 0) {
        for (const sg of [-1, 1]) {
          const ya = sg * 0.28, yb = sg * 0.36, ra = radiusAt(ya), rb = radiusAt(yb), p = 0.012;
          quad(ring(ya, ra + p, k), ring(ya, ra + p, k + 1), ring(yb, rb + p, k + 1), ring(yb, rb + p, k), out, 255, 128);
          for (const [y, r] of [[ya, ra], [yb, rb]] as const) quad(ring(y, r, k), ring(y, r, k + 1), ring(y, r + p, k + 1), ring(y, r + p, k), [0, y === ya ? -sg : sg, 0], 255, 128);
        }
      }
    }
  }
  return { pos: new Float32Array(pos), nrm: new Int8Array(nrm), attr: new Uint8Array(attr), count: pos.length / 3 };
}

export type RockModels = {
  /** All the meshes' vertices, ROCK_VERTEX_BYTES each: kind-major, then level of detail (0 the finest). */
  vertices: ArrayBuffer;
  /** Per mesh (kind × ROCK_LODS + lod): its first vertex and vertex count. */
  meshes: Array<{ first: number; count: number }>;
  /** Per kind: the largest horizontal and vertical radius of its finest mesh, its top and its flat base's height (unit scale), for colliders, culling and setting it on the ground. */
  extent: Array<{ rxz: number; ry: number; top: number; bottom: number }>;
};

const SUBS: readonly number[] = [2, 1, 0];

export function buildRockModels(): RockModels {
  const meshes: Mesh[] = [];
  const extent: RockModels['extent'] = [];
  ROCK_KINDS.forEach((kind, ki) => {
    SUBS.forEach((sub, lod) => {
      meshes.push(kind === 'crate' || kind === 'barrel' || kind === 'ashlar' || kind === 'log' || kind === 'sail' || kind === 'sack' || kind === 'cage' || kind === 'waterwheel' || kind === 'millstone' || kind === 'minecart' ? buildProp(kind, lod) : kind === 'cluster' ? buildCluster(sub + (lod === 2 ? 0 : 1), ki + 1) : buildMesh(kind, sub, ki + 1));
      if (lod === 0) {
        const m = meshes[meshes.length - 1];
        let rxz = 0, ry = 0, top = -Infinity, bottom = Infinity;
        for (let v = 0; v < m.count; v++) {
          rxz = Math.max(rxz, Math.hypot(m.pos[v * 3], m.pos[v * 3 + 2]));
          ry = Math.max(ry, Math.abs(m.pos[v * 3 + 1]));
          top = Math.max(top, m.pos[v * 3 + 1]);
          bottom = Math.min(bottom, m.pos[v * 3 + 1]);
        }
        extent.push({ rxz, ry, top, bottom });
      }
    });
  });
  const total = meshes.reduce((s, m) => s + m.count, 0);
  const buf = new ArrayBuffer(total * ROCK_VERTEX_BYTES);
  const dv = new DataView(buf);
  const info: RockModels['meshes'] = [];
  let first = 0;
  for (const m of meshes) {
    for (let v = 0; v < m.count; v++) {
      const o = (first + v) * ROCK_VERTEX_BYTES;
      dv.setFloat32(o, m.pos[v * 3], true); dv.setFloat32(o + 4, m.pos[v * 3 + 1], true); dv.setFloat32(o + 8, m.pos[v * 3 + 2], true);
      for (let c = 0; c < 4; c++) dv.setInt8(o + 12 + c, m.nrm[v * 4 + c]);
      for (let c = 0; c < 4; c++) dv.setUint8(o + 16 + c, m.attr[v * 4 + c]);
    }
    info.push({ first, count: m.count });
    first += m.count;
  }
  return { vertices: buf, meshes: info, extent };
}
