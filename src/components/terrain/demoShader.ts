/**
 * W(x,y) — WebGL2 / GLSL ES 3.00 raymarcher.
 * ---------------------------------------------------------------------------
 * Exact GLSL port of src/lib/terrainMath.ts (the double-precision CPU twin).
 * Contract constants and BIOME_ANCHORS are interpolated directly from
 * src/lib/constants.ts so CPU and GPU share a single source of truth.
 *
 * Parity rules (spec §27):
 *   - Hashing: strict uint32 integer math (Math.imul → GLSL uint mult).
 *   - The GPU evaluates the field on (chunk_local + u_chunk_origin) in fp32;
 *     the CPU twin evaluates globals in fp64. The dyadic frequency table
 *     (n / 2^20) keeps origin·f exactly representable, so lattice cells align
 *     across chunk borders; residual divergence (< 1 mm on a 700 m peak) is
 *     absorbed by GROUND_BIAS = 0.08 in the walk-mode physics twin.
 *   - Output transform: gamma 1/2.2 for sRGB monitor calibration.
 *
 * Coordinate convention: y-up. Terrain field is E(p.x, p.z). Spec z ↔ engine y.
 * Camera basis is LEFT-handed (x=right, z=forward) to match the CPU twin's
 * yaw convention: forward = (sin yaw, 0, cos yaw), right = (cos yaw, 0, −sin yaw).
 */

import {
  ANOMALY,
  BIOME_ANCHORS,
  CLIMATE,
  CONTINENT,
  F,
  LIGHT,
  MACRO,
  MARCH,
  MAX_DIST,
  MAX_WORLD_H,
  MOUNTAIN,
  REGION,
  VALLEY,
  WARP,
} from '@/lib/constants';

const f = (n: number): string => (Number.isInteger(n) ? `${n}.0` : String(n));
const v3 = (a: readonly [number, number, number]): string =>
  `vec3(${f(a[0])}, ${f(a[1])}, ${f(a[2])})`;

const [sx, sy, sz] = LIGHT.sunDir;
const sl = Math.hypot(sx, sy, sz);
const SUN_NORM: readonly [number, number, number] = [sx / sl, sy / sl, sz / sl];

const BIOME_WEIGHTS_GLSL = BIOME_ANCHORS.map(
  (b, i) =>
    `  float w${i} = rbf(T, ${f(b.t)}, ${f(b.sT)}) * rbf(M, ${f(b.m)}, ${f(b.sM)}) * rbf(e, ${f(b.e)}, ${f(b.sE)}) * rbf(slopeM, ${f(b.slope)}, ${f(b.sS)});`,
).join('\n');

const BIOME_WSUM_GLSL = BIOME_ANCHORS.map((_, i) => `w${i}`).join(' + ');

const BIOME_LAB_GLSL = BIOME_ANCHORS.map(
  (b, i) => `    w${i} * ${v3(b.oklab)}`,
).join(' +\n');

const BIOME_VEG_GLSL =
  BIOME_ANCHORS.flatMap((b, i) =>
    b.veg > 0 ? [`w${i} * ${f(b.veg)}`] : [],
  ).join(' + ') || '0.0';

export const TERRAIN_VS = /* glsl */ `#version 300 es
void main() {
  // Fullscreen triangle from gl_VertexID — no vertex buffers.
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

export const TERRAIN_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp int;

// ---- per-frame uniforms ---------------------------------------------------
uniform vec2  u_res;          // render-target size (px)
uniform float u_time;         // seconds (water ripple / cloud drift only)
uniform vec3  u_cam_pos;      // camera, chunk-local fp32
uniform vec2  u_chunk_origin; // multiples of CHUNK_SIZE (fp32-exact)
uniform mat3  u_basis;        // view→world rotation, columns (right, up, forward)
uniform float u_tan_half;     // tan(FOV/2)
uniform int   u_seed;
uniform int   u_march_steps;  // quality preset (spec §26)
uniform int   u_shadow_steps;
uniform float u_footprint;    // 2·tan(FOV/2)/Res_y  (Nyquist Δp per unit t)

out vec4 fragColor;

// ---- contract constants (interpolated from src/lib/constants.ts) ----------
const float MAXH      = ${f(MAX_WORLD_H)};
const float MAXDIST   = ${f(MAX_DIST)};
const float F_MACRO   = ${f(F.macro)};
const float F_RIDGE   = ${f(F.ridge)};
const float F_MASK    = ${f(F.mask)};
const float F_WARP    = ${f(F.warp)};
const float F_VALLEY  = ${f(F.valley)};
const float F_CONT    = ${f(F.cont)};
const float F_MOIST   = ${f(F.moist)};
const float F_DUNE    = ${f(F.dune)};
const float F_CLOUD   = ${f(F.cloud)};
const float VEG_WL    = ${f(F.veg)};

const int   OCT_MACRO = ${MACRO.octaves};
const float LAC_MACRO = ${f(MACRO.lacunarity)}, GAIN_MACRO = ${f(MACRO.gain)}, H_BASE = ${f(MACRO.hBase)};
const int   OCT_RIDGE = ${MOUNTAIN.octaves};
const float LAC_RIDGE = ${f(MOUNTAIN.lacunarity)}, GAIN_RIDGE = ${f(MOUNTAIN.gain)}, H_MOUNT = ${f(MOUNTAIN.hMount)};
const float MASK_LO = ${f(MOUNTAIN.maskLo)}, MASK_HI = ${f(MOUNTAIN.maskHi)};
const int   OCT_WARP = ${WARP.octaves};
const float S_WARP   = ${f(WARP.strength)};
const float C_DEPTH  = ${f(VALLEY.cDepth)}, W_VALLEY = ${f(VALLEY.wValley)}, W_LEVEL = ${f(VALLEY.wLevel)}, W_WIDTH = ${f(VALLEY.wWidth)};
const float CONT_LO  = ${f(CONTINENT.lo)}, CONT_HI = ${f(CONTINENT.hi)}, CONT_MIN = ${f(CONTINENT.minFactor)};
const float REGION_CELL = ${f(REGION.cell)};
const float REG_BLEND_LO = ${f(REGION.blendLo)}, REG_BLEND_HI = ${f(REGION.blendHi)};
const float REG_HILLS = ${f(REGION.hillsFactor)}, REG_MTN = ${f(REGION.mountainFactor)}, REG_DUNE = ${f(REGION.duneFactor)}, DUNE_H = ${f(REGION.duneHeight)};
const float ANOM_CELL = ${f(ANOMALY.cell)}, P_ANOM = ${f(ANOMALY.probability)};
const float ANOM_R_IN = ${f(ANOMALY.rIn)}, ANOM_R_OUT = ${f(ANOMALY.rOut)};
const float TERRACE_STEP = ${f(ANOMALY.terraceStep)}, TERRACE_H = ${f(ANOMALY.terraceHeight)};
const float SPIRE_H = ${f(ANOMALY.spireHeight)}, SPIRE_R = ${f(ANOMALY.spireRadius)};
const float SPIRAL_AMP = ${f(ANOMALY.spiralAmp)}, SPIRAL_TURNS = ${f(ANOMALY.spiralTurns)}, SPIRAL_RAD = ${f(ANOMALY.spiralRadial)};
const float T_BASE = ${f(CLIMATE.tBase)}, L_LAT = ${f(CLIMATE.lambdaLat)}, L_ALT = ${f(CLIMATE.lambdaAlt)};
const float M_BASE = ${f(CLIMATE.mBase)}, M_AMP = ${f(CLIMATE.mNoiseAmp)}, M_OCEAN = ${f(CLIMATE.mOceanLambda)};

const float LAMBDA  = ${f(MARCH.lambdaStep)};
const float DMIN    = ${f(MARCH.deltaMin)};
const float GROWTH  = ${f(MARCH.stepGrowth)};
const float START_T = ${f(MARCH.startT)};
const int   BISECT  = ${MARCH.bisectSteps};

const vec3  SUN      = ${v3(SUN_NORM)};
const vec3  SUN_RGB  = ${v3(LIGHT.sunColor)};
const vec3  SUN_COL  = SUN_RGB * ${f(LIGHT.sunEnergy)};
const vec3  SKY_ZEN  = ${v3(LIGHT.skyZenith)};
const vec3  SKY_HOR  = ${v3(LIGHT.skyHorizon)};
const float CLOUD_PLANE = ${f(LIGHT.cloudPlane)};
const int   CLOUD_OCT = ${LIGHT.cloudOctaves};
const float SIGMA_FOG = ${f(LIGHT.sigmaFog)};
const float FOG_H     = ${f(LIGHT.fogScaleHeight)};

// ---------------------------------------------------------------------------
// §4 — deterministic hashing (uint32, Murmur3 finalizer) — mirrors terrainMath
// ---------------------------------------------------------------------------
uint hashU(uint x) {
  x ^= x >> 16; x *= 0x85ebca6bu;
  x ^= x >> 13; x *= 0xc2b2ae35u;
  x ^= x >> 16;
  return x;
}
uint hash3(int xi, int yi, int seed) {
  // h = xi ⊕ (yi·0x27D4EB2F) ⊕ (seed·0x9E3779B9), all uint32-wrapping
  uint h = uint(xi) ^ (uint(yi) * 0x27d4eb2fu) ^ (uint(seed) * 0x9e3779b9u);
  return hashU(h);
}
// Feature point + cell type unpacked from ONE hash.
void cellData(int ix, int iy, int seed, out vec2 p, out float ctype) {
  uint h = hash3(ix, iy, seed);
  p = vec2(float(h & 0xfffu), float((h >> 12) & 0xfffu)) / 4095.0;
  ctype = float(h >> 24) / 255.0;
}

// ---------------------------------------------------------------------------
// §5 — quintic value noise (C²) + Nyquist weights
// ---------------------------------------------------------------------------
float quintic(float t) { return t * t * t * (t * (t * 6.0 - 15.0) + 10.0); }

float vnoise(float x, float y, int seed) {
  float ix = floor(x), iy = floor(y);
  float ux = quintic(x - ix);
  float uy = quintic(y - iy);

  uint ux0 = uint(int(ix));
  uint ux1 = ux0 + 1u;
  uint uy0 = uint(int(iy)) * 0x27d4eb2fu;
  uint uy1 = uint(int(iy) + 1) * 0x27d4eb2fu;
  uint s_term = uint(seed) * 0x9e3779b9u;

  uint h0 = uy0 ^ s_term;
  uint h1 = uy1 ^ s_term;

  float a = float(hashU(ux0 ^ h0)) / 4294967295.0;
  float b = float(hashU(ux1 ^ h0)) / 4294967295.0;
  float c = float(hashU(ux0 ^ h1)) / 4294967295.0;
  float d = float(hashU(ux1 ^ h1)) / 4294967295.0;

  float v = a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  return v * 2.0 - 1.0;
}

float nyqW(float f, float dp) {
  // spec §5: fade an octave out between 0.5 and 1 cycle per pixel footprint
  return clamp(2.0 - (f * dp) / 0.5, 0.0, 1.0);
}

float fbm(float x, float y, int seed, int oct, float lac, float gain, float dp, float f0) {
  float freq = 1.0, amp = 1.0, sum = 0.0, wsum = 0.0, asum = 0.0;
  for (int i = 0; i < oct; i++) {
    float w = nyqW(f0 * freq, dp);
    if (w > 0.0) {
      sum  += amp * w * vnoise(x * freq, y * freq, seed + i * 0x9e37);
      wsum += amp * w;
    }
    asum += amp;
    freq *= lac;
    amp  *= gain;
  }
  return sum * (asum / max(wsum, 1e-6)); // amplitude renormalisation (§5)
}

float ridged(float x, float y, int seed, int oct, float lac, float gain, float dp, float f0) {
  // (1 − |N|)² octaves; ridged features double bandwidth → Nyquist uses 2f (§5n)
  float freq = 1.0, amp = 0.5, sum = 0.0, wsum = 0.0, asum = 0.0;
  for (int i = 0; i < oct; i++) {
    float w = nyqW(2.0 * f0 * freq, dp);
    if (w > 0.0) {
      float n = 1.0 - abs(vnoise(x * freq, y * freq, seed + i * 0x85eb));
      float r = n * n;
      sum  += amp * w * r;
      wsum += amp * w;
    }
    asum += amp;
    freq *= lac;
    amp  *= gain;
  }
  return sum * (asum / max(wsum, 1e-6));
}

// ---------------------------------------------------------------------------
// §7/§12/§13 — cellular (Worley) fields
// ---------------------------------------------------------------------------
struct Vor {
  float f1;    float f2;    float edge;
  float cx;    float cy;    float type;
};

Vor voronoi(float x, float y, int seed) {
  float ipx = floor(x);
  float ipy = floor(y);
  float fx = x - ipx;
  float fy = y - ipy;
  Vor v = Vor(8.0, 8.0, 0.0, 0.0, 0.0, 0.0);
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      int cxi = int(ipx) + i;
      int cyi = int(ipy) + j;
      vec2 p;
      float ctype;
      cellData(cxi, cyi, seed, p, ctype);
      float dx = float(i) + p.x - fx;
      float dy = float(j) + p.y - fy;
      float d = sqrt(dx * dx + dy * dy);
      if (d < v.f1) {
        v.f2 = v.f1;
        v.f1 = d;
        v.cx = float(cxi) + p.x;
        v.cy = float(cyi) + p.y;
        v.type = ctype;
      } else if (d < v.f2) {
        v.f2 = d;
      }
    }
  }
  v.edge = v.f2 - v.f1;
  return v;
}

// ---------------------------------------------------------------------------
// §14 — domain warp
// ---------------------------------------------------------------------------
void domainWarp(float x, float y, int seed, float dp, out vec2 q) {
  float wx = x * F_WARP, wy = y * F_WARP;
  float qx = fbm(wx, wy,         seed + 11, OCT_WARP, 2.0, 0.5, dp, F_WARP);
  float qy = fbm(wx + 5.2, wy + 1.3, seed + 37, OCT_WARP, 2.0, 0.5, dp, F_WARP);
  q = vec2(x + S_WARP * qx, y + S_WARP * qy);
}

// ---------------------------------------------------------------------------
// §12 — geological anomalies (Zonai terraces + spire + spiral)
// ---------------------------------------------------------------------------
float anomalyE(float x, float y, int seed) {
  Vor v = voronoi(x / ANOM_CELL, y / ANOM_CELL, seed + 400);
  if (v.type >= P_ANOM) return 0.0;
  float cx = v.cx * ANOM_CELL;
  float cy = v.cy * ANOM_CELL;
  float dx = x - cx, dy = y - cy;
  float r = sqrt(dx * dx + dy * dy);
  if (r >= ANOM_R_OUT) return 0.0;
  float theta = atan(dy, dx);
  float fall = 1.0 - smoothstep(ANOM_R_IN, ANOM_R_OUT, r);
  float t = r / TERRACE_STEP;
  float ft = t - floor(t);
  float steps = (floor(t) + smoothstep(0.3, 0.7, ft)) * TERRACE_H;
  float spire = SPIRE_H * exp(-(r / SPIRE_R) * (r / SPIRE_R));
  float spiral = SPIRAL_AMP * sin(SPIRAL_TURNS * theta + SPIRAL_RAD * r);
  return fall * (steps + spire + spiral);
}

// ---------------------------------------------------------------------------
// §13 — regional rules
// ---------------------------------------------------------------------------
struct Reg { float wRegion; float mountFactor; float duneAmount; };

Reg regionField(float x, float y, int seed) {
  Vor v = voronoi(x / REGION_CELL, y / REGION_CELL, seed + 900);
  Reg r;
  r.wRegion = smoothstep(REG_BLEND_LO, REG_BLEND_HI, v.edge);
  float h = v.type;
  r.mountFactor = h < 0.33 ? REG_HILLS : (h < 0.66 ? REG_MTN : REG_DUNE);
  r.duneAmount = smoothstep(0.66, 0.8, h) * r.wRegion;
  return r;
}

float dunesE(float x, float y, int seed, float dp, float amount) {
  if (amount <= 0.0) return 0.0;
  float phase = x * F_DUNE * 6.28318530718
    + 3.0 * fbm(x * F_WARP, y * F_WARP, seed + 301, 2, 2.0, 0.5, dp, F_WARP);
  float c = 1.0 - abs(sin(phase));
  return DUNE_H * amount * c * c * c; // crescent (barchan) profile
}

float continentFactor(vec2 g, int seed) {
  return smoothstep(CONT_LO, CONT_HI,
    0.5 + 0.5 * vnoise(g.x * F_CONT, g.y * F_CONT, seed + 801));
}

// ---------------------------------------------------------------------------
// Master elevation field — spec §2 composition (mirror terrainMath.elevation)
// ---------------------------------------------------------------------------
float elevation(vec2 g, float dp, int seed) {
  vec2 wq;
  domainWarp(g.x, g.y, seed, dp, wq);          // §14 warp

  Reg reg = regionField(g.x, g.y, seed);       // §13 on the RAW plane
  float cont = continentFactor(g, seed);       // §9 continent field

  float base = H_BASE * (0.5 + 0.5 * fbm(      // §5 macro hills (warped)
    wq.x * F_MACRO, wq.y * F_MACRO, seed + 1,
    OCT_MACRO, LAC_MACRO, GAIN_MACRO, dp, F_MACRO));

  float maskVal = 0.5 + 0.5 * vnoise(wq.x * F_MASK, wq.y * F_MASK, seed + 77);
  float mask = smoothstep(MASK_LO, MASK_HI, maskVal);
  float hMount = H_MOUNT * (1.0 + (reg.mountFactor - 1.0) * reg.wRegion);

  float ridge = 0.0;
  if (mask > 0.0) {
    ridge = ridged(wq.x * F_RIDGE, wq.y * F_RIDGE, seed + 5,
      OCT_RIDGE, LAC_RIDGE, GAIN_RIDGE, dp, F_RIDGE);
  }

  Vor vv = voronoi(wq.x * F_VALLEY, wq.y * F_VALLEY, seed + 21); // §7 carve
  float sv = 1.0 - smoothstep(0.0, W_VALLEY, vv.edge);
  float valley = C_DEPTH * sv * sv;

  float dune = dunesE(g.x, g.y, seed, dp, reg.duneAmount); // §13 dunes (raw)
  float anom = anomalyE(g.x, g.y, seed);                  // §12 (raw)

  return base * (CONT_MIN + (1.0 - CONT_MIN) * cont)
       + hMount * mask * ridge
       + dune
       - valley
       + anom;
}

// §17 — analytic normal via central differences at the pixel footprint.
vec2 gradient(vec2 g, float eps, float dp, int seed) {
  float e = max(eps, 0.05);
  float gx = (elevation(g + vec2(e, 0.0), dp, seed) - elevation(g - vec2(e, 0.0), dp, seed)) / (2.0 * e);
  float gz = (elevation(g + vec2(0.0, e), dp, seed) - elevation(g - vec2(0.0, e), dp, seed)) / (2.0 * e);
  return vec2(gx, gz);
}

// ---------------------------------------------------------------------------
// §9 — climate fields
// ---------------------------------------------------------------------------
float temperature(vec2 g, float e) {
  return T_BASE - L_LAT * abs(g.y) - L_ALT * max(e, 0.0);
}
float moisture(vec2 g, int seed, float cont) {
  float n = fbm(g.x * F_MOIST, g.y * F_MOIST, seed + 61, 2, 2.0, 0.5, 0.0, F_MOIST);
  return M_BASE + M_AMP * n + M_OCEAN * (1.0 - cont);
}

// ---------------------------------------------------------------------------
// §10/§11/§21 — biome RBF anchors in OKLab (interpolated from constants.ts)
// ---------------------------------------------------------------------------
vec3 oklabToLinear(vec3 lab) {
  float l_ = lab.x + 0.3963377774 * lab.y + 0.2158037573 * lab.z;
  float m_ = lab.x - 0.1055613458 * lab.y - 0.0638541728 * lab.z;
  float s_ = lab.x - 0.0894841775 * lab.y - 1.2914855480 * lab.z;
  float l = l_ * l_ * l_, m = m_ * m_ * m_, s = s_ * s_ * s_;
  return vec3(
    +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s);
}

float rbf(float x, float c, float s) {
  float d = (x - c) / s;
  return exp(-d * d);
}

// Weights over (T, M, E, slope); colours mix in OKLab, convert once (§21).
vec3 biomeColor(float T, float M, float e, float slopeM, float vegNoise) {
${BIOME_WEIGHTS_GLSL}

  float wsum = max(${BIOME_WSUM_GLSL}, 1e-6);
  vec3 lab = (
${BIOME_LAB_GLSL}
  ) / wsum;

  float veg = (${BIOME_VEG_GLSL}) / wsum;

  // §11 vegetation clumps: canopy darkening modulated at the 14 m wavelength
  float clump = smoothstep(0.2, 0.8, 0.5 + 0.5 * vegNoise);
  vec3 col = oklabToLinear(lab);
  return mix(col, col * 0.52 + vec3(0.002, 0.020, 0.004), veg * clump * 0.85);
}

// ---------------------------------------------------------------------------
// §18 — soft shadow ray (4× footprint → free penumbra)
// ---------------------------------------------------------------------------
float softShadow(vec3 p, int seed, float footprint) {
  float res = 1.0;
  float t = 0.6;
  for (int i = 0; i < 40; i++) {
    if (i >= u_shadow_steps) break;
    vec3 q = p + SUN * t;
    if (q.y > MAXH) break;
    float h = q.y - elevation(q.xz + u_chunk_origin, 4.0 * t * footprint, seed); // §18: 4×Δp
    res = min(res, 10.0 * h / t);
    if (res < 0.005) break;
    t += clamp(h * 0.8, 0.5, 60.0) + t * 0.04;
  }
  return clamp(res, 0.0, 1.0);
}

// ---------------------------------------------------------------------------
// §20–§22 — sky, clouds, Beer-Lambert aerial perspective
// ---------------------------------------------------------------------------
vec3 skyColor(vec3 rd) {
  float sd = max(dot(rd, SUN), 0.0);
  float k = pow(max(rd.y, 0.0), 0.55);
  vec3 sky = mix(SKY_HOR, SKY_ZEN, k);
  sky = mix(SKY_HOR * 1.04, sky, smoothstep(-0.08, 0.06, rd.y));
  sky += SUN_COL * (pow(sd, 8.0) * 0.10 + pow(sd, 90.0) * 0.30);
  sky += SUN_COL * smoothstep(0.99955, 0.99985, sd) * 6.0; // disc
  return sky;
}

// Aerial perspective: T = exp(−σ·t·exp(−h/H)) — Beer-Lambert with a
// 900 m scale height (§19). Distant geometry collapses into the horizon.
vec3 applyFog(vec3 col, float t, float h, vec3 rd) {
  float od = SIGMA_FOG * t * exp(-max(h, 0.0) / FOG_H);
  vec3 T = exp(-vec3(0.58, 0.72, 0.95) * od); // per-channel extinction
  vec3 inscatter = mix(skyColor(rd), SKY_HOR, 0.5);
  return col * T + inscatter * (1.0 - T);
}

// ---------------------------------------------------------------------------
// §16/§26 — Lipschitz-corrected march + bisection + water plane
// ---------------------------------------------------------------------------
void main() {
  vec2 ndc = (gl_FragCoord.xy / u_res) * 2.0 - 1.0;
  float aspect = u_res.x / u_res.y;
  vec3 dirView = vec3(ndc.x * aspect * u_tan_half, ndc.y * u_tan_half, 1.0);
  vec3 rd = normalize(u_basis * dirView);
  vec3 ro = u_cam_pos;

  // Underwater camera: cheap depth fog (rare gameplay state).
  if (ro.y < W_LEVEL) {
    vec3 deep = vec3(0.012, 0.055, 0.075);
    fragColor = vec4(pow(deep * (0.6 + 0.4 * max(rd.y, 0.0)), vec3(1.0 / 2.2)), 1.0);
    return;
  }

  // §26 early exit: above the ceiling and climbing → pure sky
  if (ro.y > MAXH && rd.y >= 0.0) {
    vec3 col = skyColor(rd);
    fragColor = vec4(pow(col, vec3(1.0 / 2.2)), 1.0);
    return;
  }

  float t = START_T;
  float tPrev = t;
  float grad = 0.0;
  float prevY = ro.y;
  float tWater = -1.0;
  float eWater = 0.0;
  bool hit = false;
  float tHit = 0.0;

  for (int i = 0; i < 160; i++) {
    if (i >= u_march_steps) break;
    vec3 p = ro + rd * t;

    if (p.y > MAXH && rd.y > 0.0) break;

    float dp = max(t * u_footprint, 1e-4);
    float e = elevation(p.xz + u_chunk_origin, dp, u_seed);

    // water plane crossing (§8): accept only over a submerged column
    if (tWater < 0.0 && prevY > W_LEVEL && p.y <= W_LEVEL) {
      float f = (W_LEVEL - prevY) / (p.y - prevY);
      float tw = tPrev + (t - tPrev) * f;
      vec2 cw = ro.xz + rd.xz * tw + u_chunk_origin;
      float ew = elevation(cw, dp, u_seed);
      if (ew < W_LEVEL - 0.25) {
        tWater = tw;
        eWater = ew;
        break; // water is above any later terrain hit — nothing closer exists
      }
    }
    prevY = p.y;

    if (p.y < e) { hit = true; break; }

    // Lipschitz ‖∇E‖ via forward differences, refreshed every 2nd sample
    if (i % 2 == 0) {
      float eps = max(dp, 0.15);
      vec2 g = p.xz + u_chunk_origin;
      float ex = elevation(g + vec2(eps, 0.0), dp, u_seed);
      float ez = elevation(g + vec2(0.0, eps), dp, u_seed);
      grad = length(vec2((ex - e) / eps, (ez - e) / eps));
    }

    tPrev = t;
    float step = max(DMIN, (p.y - e) / sqrt(grad * grad + 1.0) * LAMBDA);
    step *= 1.0 + t * GROWTH;            // §26 adaptive growth
    step = min(step, t * 0.06 + 2.0);    // horizon clamp (anti-tunnel)
    t += step;

    if (t > MAXDIST) break;
  }

  if (hit) {
    // --- bisection refinement over [tPrev, t] (§16) ---
    float lo = tPrev, hi = t;
    for (int b = 0; b < BISECT; b++) {
      float tm = 0.5 * (lo + hi);
      vec3 m = ro + rd * tm;
      float gap = m.y - elevation(m.xz + u_chunk_origin, tm * u_footprint, u_seed);
      if (gap < 0.0) hi = tm; else lo = tm;
    }
    tHit = 0.5 * (lo + hi);
  }

  vec3 col;

  if (hit && (tWater < 0.0 || tHit < tWater)) {
    // ---------------- terrain shading ----------------
    vec3 p = ro + rd * tHit;
    vec2 g = p.xz + u_chunk_origin;
    float dp = max(tHit * u_footprint, 1e-4);

    vec2 grad2 = gradient(g, dp, dp, u_seed);   // §17: ε = pixel footprint
    vec3 n = normalize(vec3(-grad2.x, 1.0, -grad2.y));

    float e = elevation(g, dp, u_seed);
    float cont = continentFactor(g, u_seed);
    float T = temperature(g, e);
    float M = moisture(g, u_seed, cont);

    float vegNoise = vnoise(g.x / VEG_WL, g.y / VEG_WL, u_seed + 171);
    vec3 albedo = biomeColor(T, M, e, length(grad2), vegNoise);

    float ndl = max(dot(n, SUN), 0.0);
    float sh = softShadow(p + n * 0.15, u_seed, u_footprint);

    vec3 sunTerm = albedo * SUN_COL * ndl * sh;
    vec3 skyTint = mix(SKY_HOR, SKY_ZEN, 0.5);
    vec3 ambTerm = albedo * skyTint * (0.22 + 0.28 * max(n.y, 0.0));

    col = sunTerm + ambTerm;
    col = applyFog(col, tHit, p.y, rd);
  } else if (tWater > 0.0) {
    // ---------------- water plane (§8) ----------------
    vec3 p = ro + rd * tWater;
    vec2 g = p.xz + u_chunk_origin;
    float depth = max(W_LEVEL - eWater, 0.0);

    // ripple normal — dynamic surface, deterministic in (x, z, t)
    float r1 = vnoise(g.x / 5.5 + u_time * 0.35, g.y / 5.5 - u_time * 0.22, u_seed + 911);
    float r2 = vnoise(g.x / 9.7 - u_time * 0.20, g.y / 9.7 + u_time * 0.31, u_seed + 913);
    vec3 n = normalize(vec3(-0.22 * r1, 1.0, -0.22 * r2));

    float sh = softShadow(p + vec3(0.0, 0.15, 0.0), u_seed, u_footprint);
    vec3 shallow = vec3(0.110, 0.320, 0.300);
    vec3 deep    = vec3(0.016, 0.075, 0.100);
    vec3 body = mix(shallow, deep, smoothstep(1.5, 14.0, depth))
      * (0.35 + 0.65 * sh) * (0.6 + 0.4 * max(dot(n, SUN), 0.0));

    // shoreline foam band
    float foamN = vnoise(g.x / 3.1, g.y / 3.1, u_seed + 917);
    body += vec3(0.9) * (1.0 - smoothstep(0.05, 0.6, depth)) * (0.25 + 0.35 * foamN);

    vec3 refl = skyColor(reflect(rd, n));
    float fres = 0.02 + 0.98 * pow(1.0 - max(dot(-rd, n), 0.0), 5.0);
    float spec = pow(max(dot(reflect(rd, n), SUN), 0.0), 240.0) * 3.0;

    col = mix(body, refl, fres) + SUN_RGB * spec;
    col = applyFog(col, tWater, W_LEVEL, rd);
  } else {
    // ---------------- sky + clouds (§20/§22) ----------------
    col = skyColor(rd);
    if (rd.y > 0.02 && ro.y < CLOUD_PLANE) {
      float tc = (CLOUD_PLANE - ro.y) / rd.y;
      vec2 cp = ro.xz + rd.xz * tc + u_chunk_origin
        + vec2(u_time * 6.0, u_time * 2.0); // slow drift
      float dpc = max(tc * u_footprint, 0.02);
      float c = fbm(cp.x * F_CLOUD, cp.y * F_CLOUD, u_seed + 501,
        CLOUD_OCT, 2.0, 0.5, dpc, F_CLOUD);
      float cov = smoothstep(0.42, 0.78, 0.5 + 0.5 * c);
      float shade = 0.85 + 0.30 * (1.0 - smoothstep(0.2, 0.9, c));
      vec3 cloudCol = vec3(shade) * (0.62 + 0.38 * max(SUN.y, 0.0));
      float fade = exp(-tc * 6.0e-5) * smoothstep(0.02, 0.12, rd.y);
      col = mix(col, cloudCol, cov * fade);
    }
  }

  // output transform (gamma correction for sRGB display)
  fragColor = vec4(pow(max(col, 0.0), vec3(1.0 / 2.2)), 1.0);
}
`;
