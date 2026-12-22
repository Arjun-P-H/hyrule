/**
 * Rocks: GPU-scattered stones on world-anchored lattices round the camera, drawn as instanced meshes.
 * ---------------------------------------------------------------------------
 * Four tiers, a lattice each (as the grass rings): pebbles and small stones, rocks, boulders, and the
 * landmarks' big ones, their cells 0.5 / 2 / 8 / 32 m, their sizes growing with them. A cell holds at most
 * one rock at a hashed place, so rocks stay put while the tiers follow the camera. `rockScatter` (compute,
 * a thread a cell) keeps a cell's rock where the biome has rocks (biomes.ts GROUND_USE) thickened by drifts
 * of stone, on slopes and on bare ground, out of the water, the ruins and the view, picks its kind by the
 * tier, sets it a little into the ground, tilts it toward the slope, and appends it to the bucket of its
 * kind and level of detail (chosen by the pixels it spans: a rock under 2.5 px is not drawn). A tier's
 * rocks sink into the ground over the last of its radius, so none pops. In the box of cells round the hero
 * the CPU owns the rocks (rocks/field.ts: what is drawn there is what is solid): the scatter leaves those cells
 * and the cells whose rock was taken, and `rockList` (a thread a rock) puts the CPU's list into the same
 * buckets — the box's rocks set on the land here, and the free ones (in the hands, flying, rolling, lying
 * where they came to rest) where they are.
 *
 * `vsRock` / `fsRock` draw a bucket (its instances by a dynamic offset into one buffer, its vertices by
 * the indirect draw's first vertex). The rock's surface is the terrain's own rock (groundDetail.wgsl.ts
 * rockMix: fractured stone, strata or black stone by the biome, at the same scale and in the same
 * world axes, so a boulder at a cliff's foot is of a piece with the cliff), over the biome's colour at its
 * place; with the dirt it sits in at its foot (the ground's soil colour), moss on its upper faces in lush
 * country, snow on them where snow lies.
 *
 * Needs, from the raster shader: u (Frame), heightAt, waterAt, gradientAt, groundCacheAt, snowAt, inRuinSite,
 * landRegions + domainWarp (worldgen.wgsl.ts), sunAt, treeShadowAt, skyShadowAt, heroShadowAt, heroAOAt, the light
 * API (keyDir, keyCol, skyAmb), surfaceFog, display, underwater, project(), the ground detail (rockMix, rockFine,
 * gOne), SNOW. Holds its own copy of the plain outfit's colours (outfit.wgsl.ts).
 */

import { BIOME_COUNT } from '../biomes';
import { ROCK_KINDS, ROCK_LODS, buildRockModels } from '../rocks/models';
import { ROCK_CAP, ROCK_CAST_SIZE, ROCK_MESHES, ROCK_N, ROCK_SOLID_FROM, ROCK_TIERS } from '../rocks/tiers';
import { outfitWGSL } from './outfit.wgsl';
import { wgslF32 as f } from './worldgen.wgsl';

let models: ReturnType<typeof buildRockModels> | null = null;
/** The rock meshes (made once). */
export function rockModels(): ReturnType<typeof buildRockModels> {
  return (models ??= buildRockModels());
}

/** shadows: the trees' shadow map exists (forest.wgsl.ts), and rocks cast into it. */
export function rocksWGSL(shadows: boolean): string {
  const m = rockModels();
  return /* wgsl */ `
const RK_TIERS: u32 = ${ROCK_TIERS.length}u;
const RK_N: u32 = ${ROCK_N}u;
const RK_LODS: u32 = ${ROCK_LODS}u;
const RK_CAP: u32 = ${ROCK_CAP}u;
// (the solid tiers stand whatever the density: rocks/field.ts makes them on the CPU, where the hero meets them)
const RK_SOLID: u32 = ${ROCK_SOLID_FROM}u;
${outfitWGSL('cloth')}
// the parameters past the tiers': the frame's (density, cells taken, rocks listed), the CPU's box a tier, the cells taken
const RK_FRAME: u32 = ${ROCK_TIERS.length * 3}u;
const RK_ZONE0: u32 = ${ROCK_TIERS.length * 3 + 1}u;
const RK_TAKEN0: u32 = ${ROCK_TIERS.length * 4 + 1}u;
// the rockiest land (1) × a full drift (1.7) × the steepest slope's thickening (2.6)
const RK_MOST: f32 = 4.42;
const RK_MESHES: u32 = ${ROCK_MESHES}u;
const RK_CAST: f32 = ${f(ROCK_CAST_SIZE)};
const RK_KIND_TABLE = array<u32, ${ROCK_TIERS.length * 6}>(${ROCK_TIERS.flatMap((t) => t.kinds).map((k) => `${k}u`).join(', ')});
// Per kind: how far under its middle the finest mesh's flat base lies (a share of its size), for setting it on the ground.
const RK_BOTTOM = array<f32, ${ROCK_KINDS.length}>(${m.extent.map((e) => f(e.bottom)).join(', ')});

struct RockInst {
  p: vec4f,     // the mesh's origin (chunk-local), its size
  q: vec4f,     // its turn (a quaternion: tilt toward the slope, then yaw)
  s: vec4f,     // the scale of its axes (× size)
  c: vec4u,     // rock √rgb + strata; soil √rgb + snow; moss √rgb + moss; a random number
};
@group(1) @binding(30) var<storage, read> rkIn: array<RockInst>;
@group(1) @binding(31) var<storage, read_write> rkOut: array<RockInst>;
// A bucket's draw arguments: vertex count, instance count (the scatter's counter), first vertex, first instance.
@group(1) @binding(32) var<storage, read_write> rkArgs: array<atomic<u32>>;
@group(1) @binding(33) var<storage, read> rkp: array<vec4f>;
// The CPU's rocks (rocks/field.ts packRocks): the box round the hero and the free ones (lifted, thrown, rolled).
struct RockSrc {
  p: vec4f,     // chunk-local x, y (m: on its cell, the lift over the land), z; its size
  q: vec4f,     // its turn
  s: vec4f,     // the scale of its axes
  m: vec4u,     // tier, kind, a random number, 1: on its cell (set on the land here) or 0: where it is
};
@group(1) @binding(34) var<storage, read> rkSrc: array<RockSrc>;

fn rkHash(ix: i32, iz: i32, s: i32) -> vec4f {
  let h = hashU4(vec4u(hash3(ix, iz, s), hash3(ix, iz, s + 1), hash3(ix, iz, s + 2), hash3(ix, iz, s + 3)));
  return vec4f(h >> vec4u(8u)) * (1.0 / 16777216.0);
}

fn rkQuatMul(a: vec4f, b: vec4f) -> vec4f {
  return vec4f(a.w * b.xyz + b.w * a.xyz + cross(a.xyz, b.xyz), a.w * b.w - dot(a.xyz, b.xyz));
}
fn rkRot(q: vec4f, v: vec3f) -> vec3f {
  let t = 2.0 * cross(q.xyz, v);
  return v + q.w * t + cross(q.xyz, t);
}

fn rkInFrustum(c: vec3f, r: f32) -> bool {
  let v = c * u.basis;
  if (v.z < -r) { return false; }
  let tx = u.tanHalf * u.res.x / u.res.y;
  let ty = u.tanHalf;
  if (abs(v.x) - r * sqrt(1.0 + tx * tx) > v.z * tx) { return false; }
  if (abs(v.y) - r * sqrt(1.0 + ty * ty) > v.z * ty) { return false; }
  return true;
}

// How rocky the land is at world g: the biome's (GROUND_USE) blended by its regions' weights.
fn rkRockiness(g: vec2f) -> f32 {
  let r = landRegions(g, domainWarp(g.x, g.y, u.seed, 0.0), u.seed);
  var rocky = 0.0;
  for (var k = 0; k < ${BIOME_COUNT}; k++) { rocky += r.w[k] * LK_USE[k].w; }
  return rocky;
}

@compute @workgroup_size(8, 8, 1)
fn rockScatter(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= RK_N || id.y >= RK_N || id.z >= RK_TIERS) { return; }
  let t = id.z;
  let CAM = rkp[t * 3u];                       // camera's share of a cell (x, z), the cell (m), the radius (m)
  let IDX = bitcast<vec4i>(rkp[t * 3u + 1u]);  // the first cell's absolute index (x, z)
  let SZ = rkp[t * 3u + 2u];                   // size from, to; the chance; the kinds' count
  let dens = rkp[RK_FRAME].x;
  let ix = IDX.x + i32(id.x);
  let iz = IDX.y + i32(id.y);
  // (the CPU's box round the hero: its rocks come from the list, rockList)
  let Z = bitcast<vec4i>(rkp[RK_ZONE0 + t]);
  if (ix >= Z.x && iz >= Z.y && ix <= Z.z && iz <= Z.w) { return; }
  let hs = rkHash(ix, iz, u.seed + 9001 + i32(t) * 131);
  // a cell sits at a hashed place in the middle four fifths of it
  let half = f32(RK_N / 2u);
  let relXZ = (vec2f(f32(id.x), f32(id.y)) - half + 0.1 + 0.8 * hs.xy - CAM.xy) * CAM.z;
  let d = length(relXZ);
  if (d > CAM.w) { return; }
  let hs2 = rkHash(ix, iz, u.seed + 9501 + i32(t) * 131);
  let size = SZ.x * pow(SZ.y / SZ.x, hs2.x * hs2.x);
  // too small to see (under 2.5 pixels across) is not drawn
  let px = size / (max(d, 1.0) * u.footprint);
  if (px < 2.5) { return; }
  // (the most the chance can be: terrainMath-side rocks/collision.ts MOST. Over it, no rock stands here whatever the land is)
  if (hs.z > SZ.z * select(dens, 1.0, t >= RK_SOLID) * RK_MOST * select(1.0, 4.0, t == 0u)) { return; }
  // a cell whose rock was taken (lifted, rolled away) stays empty
  if (t >= RK_SOLID) {
    let nt = u32(rkp[RK_FRAME].y);
    for (var k = 0u; k < nt; k++) {
      let T = bitcast<vec4i>(rkp[RK_TAKEN0 + k]);
      if (T.x == i32(t) && T.y == ix && T.z == iz) { return; }
    }
  }
  let xz = u.camPos.xz + relXZ;
  if (inRuinSite(xz)) { return; }
  let land = heightAt(xz, vec2f(0.0), CAM.z);
  // in view
  if (!rkInFrustum(vec3f(relXZ.x, land + 0.4 * size - u.camPos.y, relXZ.y), size * 1.9)) { return; }
  if (land < waterAt(xz) + 0.1) { return; }
  // where the land is rocky, thickened by drifts of stone, on slopes and on bare ground
  let g = xz + u.origin;
  // (the ground's cover first: the pebbles' bare ground thickens them, and a second look at the most the chance can be, now with it,
  // leaves most of a lawn's cells before the biomes' regions are asked)
  let gc = groundCacheAt(xz);
  let bare = 1.0 + select(0.0, 3.0, t == 0u) * (1.0 - gc.bioA.a);
  if (hs.z > SZ.z * select(dens, 1.0, t >= RK_SOLID) * RK_MOST * bare) { return; }
  let rocky = rkRockiness(g);
  let fld = 0.5 + 0.5 * vnoise(g.x / 83.0, g.y / 83.0, u.seed + 9011);
  let drift = mix(0.15, 1.7, smoothstep(0.4, 0.8, fld));
  let grad = gradientAt(xz, max(0.4, 0.4 * size), CAM.z);
  let slope = length(grad);
  // (the solid tiers stand whatever the density: the hero meets them, as rocks/field.ts places them by the biomes alone)
  let chance = SZ.z * select(dens, 1.0, t >= RK_SOLID) * rocky * drift * bare * (1.0 + 1.6 * smoothstep(0.25, 0.75, slope)) * (1.0 - smoothstep(1.1, 1.5, slope));
  if (hs.z > chance) { return; }
  let kind = RK_KIND_TABLE[t * 6u + min(u32(hs2.y * 6.0), 5u)];
  // its level of detail by the pixels it spans
  let lod = select(select(2u, 1u, px > 18.0), 0u, px > 70.0);
  // aspect, set a little into the ground, sinking away over the last of the tier's radius
  let asp = vec3f(0.82 + 0.36 * hs.w, 0.85 + 0.3 * hs2.z, 0.82 + 0.36 * hs2.y);
  let edge = smoothstep(0.8, 1.0, d / CAM.w);
  let sink = size * asp.y * (0.14 + 0.16 * hs2.z) + edge * size * asp.y * 1.7;
  let y0 = land - sink - RK_BOTTOM[kind] * size * asp.y;
  // tilted toward the slope (two thirds of the way), then turned about its own axis
  let nrm = normalize(vec3f(-grad.x, 1.0, -grad.y));
  let tilt = normalize(mix(vec3f(0.0, 1.0, 0.0), nrm, 0.66));
  let ax = cross(vec3f(0.0, 1.0, 0.0), tilt);
  let al = length(ax);
  var q1 = vec4f(0.0, 0.0, 0.0, 1.0);
  if (al > 1e-4) {
    let cs = sqrt(0.5 * (1.0 + tilt.y));
    let sn = sqrt(max(0.5 * (1.0 - tilt.y), 0.0));
    q1 = vec4f(ax / al * sn, cs);
  }
  let yaw = hs2.w * 6.2831853;
  let q = rkQuatMul(q1, vec4f(0.0, sin(0.5 * yaw), 0.0, cos(0.5 * yaw)));
  rkEmit(xz, land, y0, size, q, asp, kind, lod, slope, hash3(ix, iz, u.seed + 9777), gc, 0.0);
}

// A rock into its bucket: what it is made of and sits in (the ground's colours at its place), its kind and level of detail.
fn rkEmit(xz: vec2f, land: f32, y0: f32, size: f32, q: vec4f, asp: vec3f, kind: u32, lod: u32, slope: f32, rnd: u32, gc: GroundCache, rope: f32) {
  let p3 = vec3f(xz.x, land, xz.y);
  let snow = snowAt(gc, p3, slope);
  let lush = clamp(max(gc.mat.y, 0.0) * 1.2 + 0.22 * gc.bioA.a, 0.0, 1.0);
  var inst: RockInst;
  inst.p = vec4f(xz.x, y0, xz.y, size);
  inst.q = q;
  inst.s = vec4f(asp, rope);
  inst.c = vec4u(
    pack4x8unorm(vec4f(gc.bioC.rgb, gc.bioC.a)),
    pack4x8unorm(vec4f(gc.bioA.rgb, snow)),
    pack4x8unorm(vec4f(gc.bioB.rgb, lush)),
    rnd);
  // (the bucket: a rock too small to cast a shadow is in the first set, the others in the second)
  let b = select(0u, RK_MESHES, size >= RK_CAST) + kind * RK_LODS + lod;
  let slot = atomicAdd(&rkArgs[b * 4u + 1u], 1u);
  if (slot >= RK_CAP) { return; }
  rkOut[b * RK_CAP + slot] = inst;
}

// The CPU's rocks (a thread a rock): those of its box round the hero, set on the land here as the scatter sets them, and the
// free ones where they are (in the hands, in the air, rolling, lying where they came to rest).
@compute @workgroup_size(64, 1, 1)
fn rockList(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= u32(rkp[RK_FRAME].z)) { return; }
  let R = rkSrc[id.x];
  let t = min(R.m.x, RK_TIERS - 1u);
  let CAM = rkp[t * 3u];
  let xz = R.p.xz;
  let relXZ = xz - u.camPos.xz;
  let d = length(relXZ);
  if (d > CAM.w) { return; }
  let size = R.p.w;
  let px = size / (max(d, 1.0) * u.footprint);
  let asp = R.s.xyz;
  // (seen, and in view, by its longest side, never less than its size: a felled tree's log, 0.3 m round and 13.6 m long,
  // was not drawn while it fell)
  let big = size * max(1.0, max(asp.x, max(asp.y, asp.z)));
  if (big / (max(d, 1.0) * u.footprint) < 2.5) { return; }
  var land = R.p.y;
  var y0 = R.p.y;
  var slope = 0.0;
  if (R.m.w == 1u) {
    land = heightAt(xz, vec2f(0.0), CAM.z);
    let edge = smoothstep(0.8, 1.0, d / CAM.w);
    y0 = land + R.p.y - edge * size * asp.y * 1.7;
    slope = length(gradientAt(xz, max(0.4, 0.4 * size), CAM.z));
  }
  if (!rkInFrustum(vec3f(relXZ.x, y0 + 0.2 * size - u.camPos.y, relXZ.y), big * 1.9)) { return; }
  // (a piece of rope, m.w 2, or of chain, 3, is a stretched barrel: never its nearest mesh, whose iron hoops would show;
  // anything else marked with how far it has burnt, as less than 0: rocks/field.ts packRocks, s.w)
  let rope = R.m.w == 2u || R.m.w == 3u;
  let lod = select(select(select(2u, 1u, px > 18.0), 0u, px > 70.0), max(select(2u, 1u, px > 18.0), 1u), rope);
  rkEmit(xz, land, y0, size, R.q, asp, min(R.m.y, ${ROCK_KINDS.length - 1}u), lod, slope, R.m.z, groundCacheAt(xz), select(select(-R.s.w, 1.0, rope), 2.0, R.m.w == 3u));
}

${shadows ? `
// The same transform into the sun's orthographic shadow map (as forest.wgsl.ts vsTreeShadow).
@vertex
fn vsRockShadow(@builtin(instance_index) ii: u32, @location(0) pos: vec3f) -> @builtin(position) vec4f {
  if (ii >= RK_CAP) { return vec4f(2.0, 2.0, 2.0, 1.0); }
  let R = rkIn[ii];
  let wp = rkRot(R.q, pos * R.s.xyz * R.p.w) + (R.p.xyz - u.camPos);
  let q = wp - forest.shN.xyz;
  let Rr = forest.shC.w;
  return vec4f(dot(q, forest.shR.xyz) / Rr, dot(q, forest.shU.xyz) / Rr, 0.5 + 0.5 * dot(q, forest.shF.xyz) / forest.shR.w, 1.0);
}

// A banner's points into the same map (as vsCloth: chunk-local already, no instance).
@vertex
fn vsClothShadow(@location(0) pos: vec3f) -> @builtin(position) vec4f {
  let q = pos - u.camPos - forest.shN.xyz;
  let Rr = forest.shC.w;
  return vec4f(dot(q, forest.shR.xyz) / Rr, dot(q, forest.shU.xyz) / Rr, 0.5 + 0.5 * dot(q, forest.shF.xyz) / forest.shR.w, 1.0);
}
` : ''}
struct RkOut {
  @builtin(position) pos: vec4f,
  @location(0) rel: vec3f,
  @location(1) n: vec3f,
  @location(2) @interpolate(flat) c: vec4u,
  @location(3) attr: vec4f,
  // the rock's own axes (its texture is laid on it, and turns with it): where on it, which way the face looks, its turn
  @location(4) loc: vec3f,
  @location(5) nl: vec3f,
  @location(6) @interpolate(flat) q: vec4f,
  // how far it has burnt (0 to 1: wood charring, physics/session.ts ignite)
  @location(7) @interpolate(flat) burn: f32,
};

@vertex
fn vsRock(@builtin(instance_index) ii: u32, @location(0) pos: vec3f, @location(1) nrm: vec4f, @location(2) attr: vec4f) -> RkOut {
  var o: RkOut;
  if (ii >= RK_CAP) {
    // (a bucket that overflowed: the instances past its end are not there)
    o.pos = vec4f(2.0, 2.0, 2.0, 1.0);
    o.rel = vec3f(0.0); o.n = vec3f(0.0, 1.0, 0.0); o.c = vec4u(0u); o.attr = vec4f(0.0);
    o.loc = vec3f(0.0); o.nl = vec3f(0.0, 1.0, 0.0); o.q = vec4f(0.0, 0.0, 0.0, 1.0);
    return o;
  }
  let R = rkIn[ii];
  let sc = R.s.xyz * R.p.w;
  let wp = rkRot(R.q, pos * sc) + (R.p.xyz - u.camPos);
  o.rel = wp;
  o.pos = project(wp);
  o.n = rkRot(R.q, normalize(nrm.xyz / max(R.s.xyz, vec3f(0.2))));
  o.c = R.c;
  // (a rope's pieces are marked below every prop's material: hemp in the fragment shader; a chain's iron)
  o.attr = vec4f(attr.xy, R.p.w, select(select(attr.w, -1.0, R.s.w > 0.5), 128.0 / 255.0, R.s.w > 1.5));
  o.burn = max(-R.s.w, 0.0);
  // (a window of the texture of its own: each rock's random number moves it over the tile)
  let rh = vec3f(f32(R.c.w & 1023u), f32((R.c.w >> 10u) & 1023u), f32((R.c.w >> 20u) & 1023u)) * (16.0 / 1024.0);
  o.loc = pos * sc + rh;
  o.nl = normalize(nrm.xyz / max(R.s.xyz, vec3f(0.2)));
  o.q = R.q;
  return o;
}

// A banner's points (rocks.ts drawCloth: rocks/field.ts packRocks, chunk-local x and z), no instance: a prop of
// fsRock's marked cloth (attr.w -2), lit on whichever face looks at the eye, (u, v) across and down it in loc, and in
// loc.z 1 for canvas (a tent's), 0 for dyed wool, a cape's armor's model (4 to 11), or a piece of the plain outfit
// (12 to 15, its dress's number / 255 over: physics/capes.ts clothOf).
@vertex
fn vsCloth(@location(0) pos: vec3f, @location(1) nrm: vec4f, @location(2) uv: vec4f) -> RkOut {
  var o: RkOut;
  let wp = pos - u.camPos;
  o.rel = wp;
  o.pos = project(wp);
  // (a point whose faces are all flat has no normal: any)
  o.n = select(vec3f(0.0, 1.0, 0.0), nrm.xyz, dot(nrm.xyz, nrm.xyz) > 1e-4);
  o.c = vec4u(0u);
  o.attr = vec4f(1.0, 1.0, 1.0, -2.0);
  o.loc = vec3f(uv.xy, uv.z + round(uv.w * 255.0));
  o.nl = o.n;
  o.q = vec4f(0.0, 0.0, 0.0, 1.0);
  // (how far a fire has burnt it, 0 to 1, in its normal's fourth: physics/banners.ts, packed by rocks/field.ts packCloth)
  o.burn = max(nrm.w, 0.0);
  return o;
}

// A cape's colour by its armor's model, at (u, v) across and down it (hero.wgsl.ts costumeAlbedo's cape: Aether Core's
// teal, Stormcaller's navy, Tide Strider's aqua hemmed in pale sea-green at a wave 0.015 m high, Shadowveil's violet).
fn capeColor(m: f32, u: f32, v: f32) -> vec3f {
  if (m < 4.5) { return vec3f(0.05, 0.3, 0.3); }
  if (m < 5.5) { return vec3f(0.03, 0.06, 0.2); }
  if (m < 7.5) { return select(vec3f(0.1, 0.35, 0.4), vec3f(0.6, 0.75, 0.8), v > 0.929 - 0.036 * sin(13.1 * (2.0 * u - 1.0))); }
  return vec3f(0.08, 0.03, 0.14);
}

// The plain outfit's cloth (physics/capes.ts OUTFIT_KIND) at (u, v) across and down its piece, dist m off: the hair
// (12) in strands down each lock, darker at its root; the tunic in its dress (dress number k), its skirt (13) and flaps
// (14) to the woven band at the hem, its sleeves (15) to the band at their ends (outfit.wgsl.ts's band: round a sleeve
// 9 leaves, so it meets itself; along the skirt's hem 0.86 m and a flap's 0.335, the band 0.064 and 0.062 m tall).
fn outfitColor(kind: f32, k: f32, u: f32, v: f32, dist: f32) -> vec3f {
  if (kind < 12.5) { return clothHair * (0.8 + 0.2 * sin(u * 19.0 + v * 2.0)) * (0.82 + 0.18 * v); }
  let d = clothDress(k);
  let v0 = select(select(0.86, 0.87, kind > 13.5), 0.6, kind > 14.5);
  if (v < v0) { return d; }
  let s = u * select(select(13.4, 5.37, kind > 13.5), 8.1, kind > 14.5);
  return clothBand(d, s, (v - v0) / (1.0 - v0), smoothstep(3.0, 9.0, dist));
}

@fragment
fn fsRock(i: RkOut) -> @location(0) vec4f {
  // (derivatives for the textures' filtering, taken where the control flow is uniform)
  let ddx = dpdx(i.rel);
  let ddy = dpdy(i.rel);
  let ddxL = dpdx(i.loc);
  let ddyL = dpdy(i.loc);
  let dist = length(i.rel);
  let rd = i.rel / dist;
  if (u.camPos.y < u.camWater) { return underwater(rd); }
  let p = u.camPos + i.rel;
  var n = normalize(i.n);
  if (dot(n, rd) > 0.0) { n = -n; }
  let c0 = unpack4x8unorm(i.c.x);
  let c1 = unpack4x8unorm(i.c.y);
  let c2 = unpack4x8unorm(i.c.z);
  let tv = f32(i.c.w & 255u) / 255.0;
  var albedo = c0.rgb * c0.rgb * (0.98 + 0.3 * tv);
  // the rock's own surface: the terrain's rock, laid on the rock in its own axes (so it stays on the rock as the rock
  // is carried, thrown and rolled), blurred and toned down: weathered stone, soft marks, no cuts
  var tone = 1.0;
  var cav = 1.0;
  var tilt = vec3f(0.0);
  var ember = vec3f(0.0);
  // (a rock is small: its texture is gone by a hundred metres, much sooner for a small one, and the taps are not made past it)
  // (a crate or a barrel, wood or iron, has none of the stone's marks: every stone block below is switched off for it)
  let prop = i.attr.w < 0.75;
  let stone = select(1.0, 0.0, prop);
  let dk = stone * (1.0 - smoothstep(0.5 * DETAIL_NEAR, 0.6 * DETAIL_FAR, dist)) * (1.0 - smoothstep(14.0 * i.attr.z, 36.0 * i.attr.z, dist));
  if (!STUB_DETAIL && dk > 0.0) {
    let blur = 3.0;
    let rm = rockMix(c0.rgb, c0.a, i.loc, i.nl, ddxL * blur, ddyL * blur);
    var r = rm.r;
    let nearK = 1.0 - smoothstep(2.5, 14.0, dist);
    if (nearK > 0.02) {
      let q = rockFine(rm.l0, i.loc, i.nl, ddxL * blur, ddyL * blur);
      r = Rock(r.t * mix(1.0, q.t, 0.45 * nearK), r.a * mix(1.0, q.a, 0.25 * nearK), r.o + q.o * nearK * 2.0);
    }
    tone = mix(1.0, r.t, 0.8 * K_TONE * dk);
    cav = mix(1.0, r.a, 0.4 * K_CAV * dk);
    tilt = rkRot(i.q, r.o) * (0.35 * dk);
    n = normalize(n + tilt);
  }
  // weathering: broad soft mottling and long faint streaks (rain runs, down the rock's own up), on the rock's own axes,
  // gone with distance (a speck of rock has none to show)
  let wk = stone * (1.0 - smoothstep(30.0 * i.attr.z, 120.0 * i.attr.z, dist));
  if (wk > 0.0) {
    let sz = 1.4 / sqrt(max(i.attr.z, 0.15));
    let ql = i.loc * sz;
    let sd = i32(i.c.w & 255u) + 41;
    let mot = vnoise(ql.x + 0.6 * ql.z, ql.y * 1.1 + 0.4 * ql.z, sd) * 0.6 + vnoise(ql.x * 2.3 - ql.z, ql.y * 2.1 + ql.z * 1.7, sd + 7) * 0.4;
    let stk = vnoise(ql.x * 4.0 + ql.z * 2.5, ql.y * 0.7 + ql.z * 0.3, sd + 19);
    tone *= 1.0 + wk * (0.13 * mot + 0.09 * stk);
    albedo = mix(albedo, albedo * vec3f(0.92, 0.9, 0.88), wk * 0.5 * smoothstep(0.1, 0.7, -stk * 0.5 - mot * 0.3 + 0.25));
  }
  albedo *= tone;
  if (prop) {
    // wood: brown with a grain stretched along the object's own y; iron: near black
    let grain = 1.0 + 0.12 * vnoise((i.loc.x + i.loc.z) * 14.0, i.loc.y, i32(i.c.w & 255u) + 77);
    albedo = select(vec3f(0.07, 0.07, 0.08), vec3f(0.30, 0.19, 0.10) * (0.85 + 0.3 * tv) * grain, i.attr.w < 0.125);
    if (i.burn > 0.0 && i.attr.w < 0.125) {
      // burning wood: charred black in patches that spread over it as it burns through (on its own axes, so they stay
      // on it as it is thrown), and while it burns embers in the cracks of the char, flickering
      let cn = vnoise(i.loc.x * 6.0 + i.loc.z * 4.0, i.loc.y * 6.0 - i.loc.z * 3.0, i32(i.c.w & 255u) + 131);
      let ch = smoothstep(0.0, 0.3, i.burn * 1.6 - 0.3 - 0.3 * cn);
      albedo = mix(albedo, vec3f(0.035, 0.03, 0.028), ch);
      let crack = 1.0 - smoothstep(0.0, 0.08, abs(vnoise(i.loc.x * 11.0 - i.loc.z * 7.0, i.loc.y * 11.0 + i.loc.z * 5.0, i32(i.c.w & 255u) + 137)));
      let fl = 0.75 + 0.25 * sin(u.time * 9.0 + 7.0 * cn) * sin(u.time * 5.3 + 3.0 * i.loc.y);
      ember = vec3f(1.6, 0.45, 0.08) * ch * crack * fl * (1.0 - smoothstep(0.9, 1.0, i.burn));
    }
    if (i.attr.w >= 0.125 && i.attr.w < 0.375) {
      // canvas (64): undyed linen, paler and greyer than the logs (twice this clipped to white in the sun), its weave
      // across (x) and down (y) its own face (gone with distance)
      let weave = 1.0 + 0.06 * sin(i.loc.x * 140.0) * sin(i.loc.y * 140.0) * (1.0 - smoothstep(1.5, 6.0, dist));
      albedo = vec3f(0.36, 0.32, 0.23) * (0.9 + 0.2 * tv) * weave;
    } else if (i.attr.w < -1.5) {
      // cloth: dyed wool, a gold band along its foot, its weave across (u) and down (v) it (gone with distance); or a
      // tent's canvas (loc.z 1), the sail's undyed linen, unhemmed; or a cape (loc.z its armor's model), as the hero
      // shader colours it; or the plain outfit
      let v = i.loc.y;
      let hem = smoothstep(0.84, 0.86, v) - smoothstep(0.93, 0.95, v);
      let weave = 1.0 + 0.07 * sin(i.loc.x * 160.0) * sin(v * 300.0) * (1.0 - smoothstep(1.5, 6.0, dist));
      let kind = round(i.loc.z);
      albedo = select(mix(vec3f(0.33, 0.035, 0.03), vec3f(0.55, 0.38, 0.09), hem), vec3f(0.36, 0.32, 0.23) * (0.9 + 0.2 * tv), kind == 1.0) * weave;
      if (kind > 11.5) { albedo = outfitColor(kind, round((i.loc.z - kind) * 255.0), i.loc.x, v, dist) * weave; }
      else if (kind > 1.5) { albedo = capeColor(kind, i.loc.x, v) * weave; }
      // (a banner a fire is eating: charred black as it comes, its embers in the char's cracks as burning wood's, above)
      albedo = mix(albedo, vec3f(0.035, 0.03, 0.028), smoothstep(0.0, 0.3, i.burn * 1.6 - 0.3));
    } else if (i.attr.w < -0.5) {
      // hemp: straw brown, its strands' twist a helix round its own y (gone where it is a thread across the screen)
      let tw = sin(3.0 * atan2(i.nl.z, i.nl.x + 1e-4) + i.loc.y * 250.0);
      albedo = vec3f(0.42, 0.34, 0.21) * (1.0 + 0.18 * tw * (1.0 - smoothstep(2.0, 10.0, dist)));
    }
  }
  // the dirt it sits in, climbing its foot
  let h = i.attr.y;
  let soil = c1.rgb * c1.rgb;
  albedo = mix(albedo, soil * 0.85, (1.0 - smoothstep(0.02, 0.3, h)) * 0.8 * stone);
  // moss on its upper faces in lush country
  let up = smoothstep(0.5, 0.85, n.y);
  if (c2.a * up * stone > 0.02) {
    let m = gOne(GL_MOSS, i.loc.xz * 1.7, ddxL.xz * 1.7, ddyL.xz * 1.7);
    let mk = smoothstep(0.2, 0.5, c2.a * up * (0.5 + 0.9 * m.a) * (0.7 + 0.6 * cav));
    albedo = mix(albedo, c2.rgb * c2.rgb * 0.75 * m.t, mk);
  }
  // and snow where it lies (baked snow line shifted by wxSnowDrop, plus live dusting during snowfall)
  let dynSnow = select(0.0, clamp(wxSnow() * 0.72, 0.0, 0.8), !prop || i.attr.w > -1.5);
  let snowCov = max(c1.a, dynSnow) * smoothstep(0.3, 0.78, n.y);
  albedo = mix(albedo, SNOW, snowCov);
  let rockWet = wxWetness() * (1.0 - snowCov * 0.9);
  if (rockWet > 0.01) {
    albedo *= 1.0 - rockWet * select(0.30, 0.20, prop && i.attr.w >= 0.125 && i.attr.w < 0.375);
  }
  // light: the sun by the ground's visibility of it at the rock's place (the terrain's, the trees' shadows, cloud shadows)
  let L = keyDir();
  let ndl = max(dot(n, L), 0.0);
  var sh = 0.0;
  if (ndl > 0.0) {
    sh = sunAt(p.xz) * treeShadowAt(p) * skyShadowAt(p) * cloudShadowAt(p.xz + u.origin, L);
    if (sh > 0.0) { sh = min(sh, heroShadowAt(i.rel)); }
  }
  let kc = keyCol(p.y);
  let ao = mix(1.0, i.attr.x, 0.55) * cav;
  var col = albedo * (kc * ndl * sh * mix(1.0, ao, 0.4) + skyAmb(n, 0.22 + 0.28 * max(n.y, 0.0)) * ao * heroAOAt(i.rel));
  if (prop && i.attr.w < -1.5 && round(i.loc.z) > 1.5) {
    // clothes (a cape, the plain outfit) lit as the hero shader lights their wearer (heroShade): the light wrapped round,
    // its shadow from 3 cm off the cloth, the sky's light as on the body, not the darkening the hero casts round its
    // feet (heroAOAt: within 0.18 m of its legs it halved the sky's light, the skirt near black at noon)
    var ws = 0.0;
    let nl = dot(n, L);
    if (nl > 0.0) {
      ws = sunAt(p.xz) * treeShadowAt(p) * skyShadowAt(p) * cloudShadowAt(p.xz + u.origin, L);
      if (ws > 0.0) { ws = min(ws, heroShadowAt(i.rel + n * 0.03)); }
    }
    let lit = smoothstep(0.0, 0.25, nl) * 0.7 + max(nl, 0.0) * 0.3;
    col = albedo * (kc * 0.85 * lit * ws + skyAmb(n, 0.38 + 0.3 * n.y) + bounceCol(vec3f(0.10, 0.085, 0.05)) * max(-n.y, 0.0));
  } else if (rockWet > 0.02 && dist < 160.0) {
    let wf = 1.0 - smoothstep(80.0, 160.0, dist);
    let refl = reflect(rd, n);
    let f1 = 1.0 - max(dot(-rd, n), 0.0);
    let f2 = f1 * f1;
    let fres = 0.02 + 0.98 * (f2 * f2 * f1);
    col += skyReflect(refl) * (fres * rockWet * 0.26 * wf) + kc * (pow(max(dot(n, normalize(L - rd)), 0.0), 48.0) * rockWet * 0.32 * sh * wf);
  }
  let rFlash = wxFlash().x;
  if (rFlash > 0.005) {
    col += albedo * vec3f(0.45, 0.56, 0.88) * (rFlash * 0.32 * (0.4 + 0.6 * max(n.y, 0.0)));
  }
  col = surfaceFog(col + ember, dist, p.y, rd);
  return display(col);
}
`;
}

