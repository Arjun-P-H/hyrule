/**
 * The portals (host side: portals.ts; spec §3, §4b): one upright quad a portal, the frame's ellipse
 * (PORTALS.halfWidth × height) and a 40 % margin for its flames, and a disc of glow on the ground under it,
 * blended in the effects stage. A ragged asymmetric ring seeded by the pair id; flames streaming outward
 * (violet, blue and pink for the veil, navy and teal for the rift) with sparks; a dark swirl inside.
 * Fixed display colours, as the void's (terrain.wgsl.ts VOID_WGSL): the portal keeps no time of day.
 * demoShader.ts (GLSL) draws the same ring.
 */

import { PORTALS } from '../constants';

/** One portal: camera-relative base x, y, z, yaw; kind (0 veil, 1 rift), linked, fade 0..1, seed (u32 bits). */
export const PORTAL_BYTES = 32;

export function portalsWGSL(): string {
  return /* wgsl */ `
// ---- portals (portals.ts: one record a portal) --------------------------------------------------
struct PortalRec {
  a: vec4f, // camera-relative base x, y, z; yaw (the normal is (sin yaw, 0, cos yaw))
  b: vec4f, // kind (0 veil, 1 rift), linked, fade 0..1, seed (u32 bits)
};
@group(1) @binding(53) var<storage, read> portalRecs: array<PortalRec>;
@group(1) @binding(54) var portalView: texture_2d<f32>;  // the live view (portalView.ts: half size), for linked == 2
@group(1) @binding(55) var portalViewSamp: sampler;

const PT_HW: f32 = ${PORTALS.halfWidth.toFixed(3)};
const PT_HH: f32 = ${(PORTALS.height * 0.5).toFixed(3)};
const PT_MARGIN: f32 = 1.4;
const PT_GLOW: f32 = 2.4;  // the ground glow's half-size (m)
const PT_RANGE: f32 = ${PORTALS.viewRange.toFixed(1)};
const PT_QUAD = array<vec2f, 6>(vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0), vec2f(-1.0, -1.0), vec2f(1.0, 1.0), vec2f(-1.0, 1.0));

struct PortalOut {
  @builtin(position) pos: vec4f,
  @location(0) lp: vec2f,                      // ring: m from the frame's centre (across, up); glow: m from the base (x, z)
  @location(1) @interpolate(flat) id: u32,
  @location(2) @interpolate(flat) glow: u32,   // 0 the ring, 1 the ground glow
  @location(3) dist: f32,
};

// Vertices 0..5: the ring's quad; 6..11: the glow's, flat on the ground.
@vertex
fn vsPortal(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> PortalOut {
  let P = portalRecs[ii];
  let q = PT_QUAD[vi % 6u];
  var o: PortalOut;
  var rel: vec3f;
  if (vi < 6u) {
    let side = vec3f(cos(P.a.w), 0.0, -sin(P.a.w));
    o.lp = q * vec2f(PT_HW, PT_HH) * PT_MARGIN;
    rel = P.a.xyz + side * o.lp.x + vec3f(0.0, PT_HH + o.lp.y, 0.0);
    o.glow = 0u;
  } else {
    o.lp = q * PT_GLOW;
    rel = P.a.xyz + vec3f(o.lp.x, 0.05, o.lp.y);
    o.glow = 1u;
  }
  o.pos = project(rel);
  o.id = ii;
  o.dist = length(rel);
  return o;
}

fn ptHash(x: i32, y: i32, s: u32) -> f32 {
  return f32(hashU((bitcast<u32>(x) * 0x9e3779b9u) ^ hashU(bitcast<u32>(y) + s))) * (1.0 / 4294967296.0);
}
// Value noise in 0..1 on (u, v), u wrapping every n cells (round the ring, no seam).
fn ptNoise(u: f32, v: f32, n: i32, s: u32) -> f32 {
  let iu = floor(u);
  let iv = floor(v);
  let f = vec2f(u - iu, v - iv);
  let w = f * f * (3.0 - 2.0 * f);
  let x0 = ((i32(iu) % n) + n) % n;
  let x1 = (x0 + 1) % n;
  let y0 = i32(iv);
  let a = mix(ptHash(x0, y0, s), ptHash(x1, y0, s), w.x);
  let b = mix(ptHash(x0, y0 + 1, s), ptHash(x1, y0 + 1, s), w.x);
  return mix(a, b, w.y);
}
fn ptPhase(s: u32, k: u32) -> f32 { return f32(hashU(s ^ (k * 0x68e31da4u))) * (6.2831853 / 4294967296.0); }

@fragment
fn fsPortal(i: PortalOut) -> @location(0) vec4f {
  let P = portalRecs[i.id];
  let s = bitcast<u32>(P.b.w);
  let rift = P.b.x > 0.5;
  let linked = P.b.y > 0.5;
  let t = u.time;
  let fade = P.b.z * (1.0 - smoothstep(0.8 * PT_RANGE, PT_RANGE, i.dist));
  // violet, blue, pink (the veil); navy, teal, pale teal (the rift)
  let c0 = select(vec3f(0.55, 0.16, 1.0), vec3f(0.04, 0.10, 0.50), rift);
  let c1 = select(vec3f(0.20, 0.36, 1.0), vec3f(0.06, 0.70, 0.68), rift);
  let c2 = select(vec3f(1.0, 0.30, 0.76), vec3f(0.30, 0.95, 0.90), rift);
  if (i.glow == 1u) {
    // light pooling on the ground, flickering with the flames
    let r = length(i.lp) / PT_GLOW;
    let m = exp(-6.0 * r * r) * (1.0 - smoothstep(0.75, 1.0, r)) * (0.85 + 0.15 * sin(t * 6.1 + f32(s & 63u)));
    return vec4f(mix(c1, c0, r) * (m * 0.5 * fade), 0.0);
  }
  let e = i.lp / vec2f(PT_HW, PT_HH);
  let r = length(e);
  let a = atan2(e.y, e.x + 1e-6); // (never atan2(0, 0))
  let a01 = a * (1.0 / 6.2831853) + 0.5;
  // the ragged rim: a few seeded harmonics (asymmetric), slowly writhing, and a finer jag
  var R = 1.0 + 0.085 * sin(2.0 * a + ptPhase(s, 1u)) + 0.06 * sin(3.0 * a + ptPhase(s, 2u))
    + 0.04 * sin(5.0 * a + ptPhase(s, 3u) + 0.5 * t) + 0.025 * sin(8.0 * a + ptPhase(s, 4u) - 0.8 * t);
  R += 0.07 * (ptNoise(a01 * 26.0, t * 0.9, 26, s ^ 0x2au) - 0.5);
  let d = r - R; // < 0 inside the ring (the frame's ellipse units, ~m)
  let up = max(e.y / max(r, 1e-3), 0.0);
  // the colour round the rim: drifting patches of the three
  let k = ptNoise(a01 * 6.0, t * 0.35, 6, s ^ 0x0bu);
  let col = mix(mix(c0, c1, smoothstep(0.25, 0.5, k)), c2, smoothstep(0.55, 0.8, k));
  // flames: tongues streaming outward (noise scrolled out along the radius), longer at the top
  let flen = (0.24 + 0.3 * ptNoise(a01 * 11.0, t * 0.8, 11, s ^ 0x71u)) * (1.0 + 0.8 * up);
  let n1 = ptNoise(a01 * 36.0, d * 7.0 - t * 3.4, 36, s);
  let n2 = ptNoise(a01 * 17.0, d * 3.5 - t * 2.2, 17, s ^ 0x33u);
  let x = max(d, 0.0) / flen;
  let flame = smoothstep(0.0, 0.35, 0.55 * n1 + 0.65 * n2 - 0.8 * x) * smoothstep(-0.08, 0.0, d)
    * (1.0 - smoothstep(0.8, 1.0, max(abs(i.lp.x) / (PT_HW * PT_MARGIN), abs(i.lp.y) / (PT_HH * PT_MARGIN))));
  let core = exp(-abs(d) * 26.0);
  var add = col * flame * 1.15 + mix(col, vec3f(1.0, 0.92, 1.0), 0.45) * core * 1.2;
  // sparks flung out from the rim, a few round the ring in each of two layers
  for (var l = 0u; l < 2u; l++) {
    let cells = 30.0 + 14.0 * f32(l);
    let cell = floor(a01 * cells);
    let h = ptHash(i32(cell), i32(l), s ^ 0x51u);
    let life = fract(t * (0.45 + 0.35 * h) + h * 7.0);
    let sa = ((cell + 0.5 + 0.3 * (h - 0.5)) / cells - 0.5) * 6.2831853;
    let sp = vec2f(cos(sa), sin(sa)) * (R + 0.05 + life * (0.5 + 0.4 * h)) * vec2f(PT_HW, PT_HH);
    let dd = i.lp - sp;
    add += mix(c2, vec3f(1.0), 0.5) * (step(0.45, h) * (1.0 - life) * 1.6 * exp(-dot(dd, dd) * 900.0));
  }
  // inside: a dark swirling void (brighter once linked), its arms lit toward the rim
  let inside = 1.0 - smoothstep(-0.03, 0.02, d);
  let twist = 0.55 / (r + 0.25) - t * select(0.22, -0.22, (s & 1u) == 1u);
  let sw = ptNoise((a01 + twist) * 9.0, r * 3.0 - t * 0.6, 9, s ^ 0x99u);
  let arms = pow(0.5 + 0.5 * sin(6.2831853 * ((a01 + twist) * 3.0) + 5.0 * r), 3.0);
  let base = select(vec3f(0.012, 0.0, 0.03), vec3f(0.0, 0.01, 0.025), rift);
  var deep = base + c0 * (0.14 * arms * sw) + c1 * (0.45 * exp(d * 7.0));
  if (linked) { deep = deep * 1.8 + c2 * 0.06; }
  if (P.b.y > 1.5) {
    // the far side, this pixel's at half size, softened by three taps; the swirl stays round the rim
    let px = 1.0 / vec2f(textureDimensions(portalView));
    let uv = i.pos.xy * 0.5 * px;
    let far = 0.5 * textureSampleLevel(portalView, portalViewSamp, uv, 0.0).rgb
      + 0.25 * textureSampleLevel(portalView, portalViewSamp, uv + vec2f(0.75, 0.4) * px, 0.0).rgb
      + 0.25 * textureSampleLevel(portalView, portalViewSamp, uv - vec2f(0.4, 0.75) * px, 0.0).rgb;
    deep = mix(far, deep, smoothstep(-0.22, -0.02, d));
  }
  let rgb = deep * inside + add;
  return vec4f(rgb * fade, inside * fade);
}
`;
}
