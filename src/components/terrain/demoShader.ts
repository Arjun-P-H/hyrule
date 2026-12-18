/**
 * W(x,y) — WebGL2 / GLSL ES 3.00 raymarcher.
 * ---------------------------------------------------------------------------
 * EXACT port of src/lib/terrainMath.ts (the double-precision CPU twin).
 * Parity rules (spec §27, worklog constants lock):
 *   - Hashing: strict uint32 integer math (Math.imul → GLSL uint mult).
 *   - All constants mirror src/lib/constants.ts verbatim.
 *   - The GPU evaluates the field on the fp32 global coordinate
 *     (chunk_local + u_chunk_origin); the CPU twin evaluates fp64 globals.
 *     Rebasing is seamless because both floating origins round a world point
 *     to (nearly) the same fp32 value: GPU readback 0.000 mm at 8.6 / 98 /
 *     1000 km, 0.14 mm at the boundary through the world origin. Precision
 *     therefore follows distance from the origin: 0.6 mm at 3 km, 15 mm at
 *     108 km, 99 mm at 534 km (bench/baseline/parity.json, GROUND_BIAS).
 *   - Restructurings that leave E(x,z) bit-identical (octave unrolling,
 *     vectorized Worley) need no CPU mirror; any change to
 *     the value of E does (tests/mathCore.test.ts pins the shared constants).
 *   - Output transform: gamma 1/2.2 for sRGB monitor calibration.
 *
 * Coordinate convention: y-up. Terrain field is E(p.x, p.z). Spec z ↔ engine y.
 * Camera basis is LEFT-handed (x=right, z=forward) to match the CPU twin's
 * yaw convention: forward = (sin yaw, 0, cos yaw), right = (cos yaw, 0, −sin yaw).
 */

import { CLIMATE, HERO_SHAPE, PORTALS, VALLEY } from '../../lib/constants';
import { MODEL } from '../../lib/combat/weapons';
import { LANDS_CONST_GLSL, landsGlsl } from './landsGlsl';

/** A GLSL float literal for a JS number. */
const glf = (x: number): string => { const t = String(x); return /[.eE]/.test(t) ? t : `${t}.0`; };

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
uniform int   u_void_mode;    // the portal void (combat/portals.ts): 0 none, 1 veil (a flat grid at u_void_floor), 2 rift (the grid on the land)
uniform float u_void_floor;   // the veil's floor, world y (m)
uniform int   u_portal_n;     // portals drawn (src/lib/gpu/portals.wgsl.ts' ring, nearest 4; 0: none, nothing done)
uniform vec4  u_portal_a[4];  // base chunk-local x, y, z; yaw (the normal is (sin yaw, 0, cos yaw))
uniform vec4  u_portal_b[4];  // kind (0 veil, 1 rift), linked, fade 0..1
uniform uvec4 u_portal_s;     // their seeds (the pair ids)

// ---- third-person hero (packed by src/lib/hero/rig.ts) ----------------------
// Read only by the withHero() program (third person); first person and fly
// compile without them. Camera-relative, so the body keeps full fp32
// precision anywhere in the world. u_hero_bound.w == 0 disables the hero.
uniform vec4  u_hero_bound;   // bounding sphere: centre (camera-relative), radius
uniform vec3  u_hero_j[18];   // joints (rig.ts J.*), camera-relative
uniform mat3  u_hero_torso;   // torso frame, columns right / up / forward
uniform mat3  u_hero_head;    // head frame, columns right / up / forward
uniform vec4  u_hero_misc;    // x glider open 0..1, y ground under the hero (camera-relative), zw sin/cos facing
uniform vec3  u_hero_dress;   // the tunic's albedo (src/lib/hero/characters.ts)
uniform float u_hero_armor;   // the armor on the body (combat/weapons.ts ARMOR_MODEL; 0 none)
uniform vec4  u_hero_gear[9]; // rig.ts GEAR: the weapon (grip, axis, flat), the shield (centre, right, up), the bow (grip, up, aim)

out vec4 fragColor;

// ---- contract constants (MIRROR src/lib/constants.ts — audit together) ----
const float MAXH      = 1300.0;              // early-exit ceiling (§26)
const float MAXDIST   = 6000.0;              // march cutoff (§16)
${LANDS_CONST_GLSL}
const float VEG_WL    = 14.0;                // vegetation clump wavelength (m)

const int   OCT_WARP = 2;
const float S_WARP   = 620.0;
const float W_VALLEY = ${glf(VALLEY.wValley)}, W_LEVEL = ${glf(VALLEY.wLevel)};
const float T_BASE = ${glf(CLIMATE.tBase)}, L_LAT = ${glf(CLIMATE.lambdaLat)}, L_ALT = ${glf(CLIMATE.lambdaAlt)};
const float M_BASE = ${glf(CLIMATE.mBase)},  M_AMP = ${glf(CLIMATE.mNoiseAmp)}, M_OCEAN = ${glf(CLIMATE.mOceanLambda)};

const float LAMBDA  = 0.8;    // Lipschitz step relax (§16)
const float DMIN    = 0.05;   // minimum step (§16)
const float GROWTH  = 0.0015; // adaptive step growth (§26)
const float START_T = 0.4;
const int   BISECT  = 6;
const float BISECT_TOL = 0.001;
// Horizon clamp (§26, MARCH.clamp* in constants.ts): tight near the surface,
// wider for samples comfortably above it where the clamp alone paces the march.
const float CLAMP_SLOPE = 0.06, CLAMP_SLOPE_FAR = 0.12, CLAMP_BASE = 2.0;
const float GRAD_GATE = 2.5,    GRAD_EPS_MIN = 0.15;
const int   GRAD_CADENCE = 3;
// Soft shadows (§18, SHADOW in constants.ts)
const float SH_START = 0.6, SH_FOOT = 4.0, SH_K = 10.0, SH_CUTOFF = 0.005;
const float SH_STEP_SCALE = 0.8, SH_STEP_MIN = 0.5, SH_STEP_MAX = 60.0, SH_GROWTH = 0.04;

const vec3  SUN      = vec3(0.550744, 0.420568, 0.720974); // normalize(0.55,0.42,0.72)
const vec3  SUN_COL  = vec3(1.0, 0.955, 0.885) * 3.4;
const vec3  SKY_ZEN  = vec3(0.20, 0.36, 0.52);
const vec3  SKY_HOR  = vec3(0.78, 0.80, 0.82);
const vec3  SKY_TINT = (SKY_HOR + SKY_ZEN) * 0.5;
const vec3  SKY_HOR_104 = SKY_HOR * 1.04;
const vec3  SUN_COL_010 = SUN_COL * 0.10;
const vec3  SUN_COL_030 = SUN_COL * 0.30;
const vec3  SUN_COL_600 = SUN_COL * 6.0;
const float CLOUD_PLANE = 1500.0;
const int   CLOUD_OCT = 4;
const float SIGMA_FOG = 9.0e-4;   // 1/m extinction at sea level (§19)
const float FOG_H     = 900.0;    // fog scale height (§19)
// Hero extents (HERO_SHAPE in constants.ts): every primitive of heroMap() lies
// within HERO_LIMB_PAD of its limb joints, HERO_HEAD_REACH of the head joint,
// HERO_BACK_REACH of the pelvis / chest joints and HERO_GLIDER_REACH × open of
// the glider joint; the CPU builds u_hero_bound from the same numbers.
const float HERO_LIMB_PAD = 0.09, HERO_HEAD_REACH = 0.46, HERO_BACK_REACH = 0.52, HERO_GLIDER_REACH = 1.3;
const int   HERO_STEPS = 64;
// Hero palette (linear, pre-exposed for SUN_COL)
const vec3  HC_SKIN    = vec3(0.38, 0.23, 0.15);
const vec3  HC_HAIR    = vec3(0.40, 0.25, 0.055);
const vec3  HC_LEATHER = vec3(0.095, 0.045, 0.018);
const vec3  HC_CREAM   = vec3(0.33, 0.30, 0.23);
const vec3  HC_GOLD    = vec3(0.45, 0.30, 0.05);
const vec3  HC_SILVER  = vec3(0.34, 0.35, 0.37);
const vec3  HC_SHIELD  = vec3(0.014, 0.038, 0.17);
const vec3  HC_RED     = vec3(0.30, 0.022, 0.015);
const vec3  HC_HILT    = vec3(0.045, 0.032, 0.19);
const vec3  HC_SHEATH  = vec3(0.018, 0.025, 0.07);
const vec3  HC_GLIDER  = vec3(0.28, 0.05, 0.02);
const vec3  HC_GLIDER2 = vec3(0.40, 0.31, 0.19);
const vec3  HC_WOOD    = vec3(0.14, 0.075, 0.035);
const vec3  HC_EYE     = vec3(0.015, 0.05, 0.075);
const vec3  HC_STEEL   = vec3(0.5, 0.53, 0.58);
const vec3  HC_CLUB    = vec3(0.17, 0.095, 0.045);
const vec3  HC_BONE    = vec3(0.5, 0.46, 0.37);
const vec3  HC_BOW     = vec3(0.11, 0.05, 0.022);
const vec3  HC_FLETCH  = vec3(0.36, 0.05, 0.03);
const vec3  HC_GLOW    = vec3(0.55, 0.85, 1.6);
const vec3  HC_PLANK   = vec3(0.20, 0.10, 0.04);
const vec3  HC_PLANK_D = vec3(0.07, 0.032, 0.012);
const vec3  HC_IRON    = vec3(0.12, 0.125, 0.14);
const vec3  HC_TRAV    = vec3(0.15, 0.072, 0.03);
const vec3  HC_LID     = vec3(0.22, 0.235, 0.26);
const vec3  HC_HIDE    = vec3(0.30, 0.25, 0.16);
const vec3  HC_RUST    = vec3(0.26, 0.085, 0.035);
const vec3  HC_FUR     = vec3(0.36, 0.33, 0.28);
const vec3  HC_HIDE_D  = vec3(0.11, 0.06, 0.03);
const vec3  HC_ICE     = vec3(0.06, 0.16, 0.36);
const vec3  HC_WHITE   = vec3(0.62, 0.64, 0.66);
const vec3  HC_BLACK   = vec3(0.035, 0.035, 0.045);
const vec3  HC_EMBER   = vec3(1.6, 0.45, 0.08);
const vec3  HC_DUSK    = vec3(0.7, 0.48, 0.18);
// The gear (rig.ts GEAR, HERO_SHAPE in constants.ts, combat/weapons.ts MODEL)
const float GEAR_SWORD_LEN = ${glf(HERO_SHAPE.swordLen)}, GEAR_CLUB_LEN = ${glf(HERO_SHAPE.clubLen)};
const float GEAR_BOW_HALF = ${glf(HERO_SHAPE.bowHalf)}, GEAR_ARROW_LEN = ${glf(HERO_SHAPE.arrowLen)};
const float MODEL_SWORD = ${glf(MODEL.sword)}, MODEL_CLUB = ${glf(MODEL.club)}, MODEL_SPIKED = ${glf(MODEL.spiked)};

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
float hash01(int xi, int yi, int seed) {
  // GPU note: float(uint) rounds beyond 2^24 — quantisation ≤ 6e-8, absorbed
  // by GROUND_BIAS (see header). CPU twin divides in double.
  return float(hash3(xi, yi, seed)) * (1.0 / 4294967295.0);
}

// ---------------------------------------------------------------------------
// §5 — quintic value noise (C²) + Nyquist weights
// ---------------------------------------------------------------------------
float quintic(float t) { return t * t * t * (t * (t * 6.0 - 15.0) + 10.0); }

const float INV_U32 = 1.0 / 4294967295.0;
const float INV_U32_X2 = 2.0 / 4294967295.0;

float vnoise(float x, float y, int seed) {
  vec2 p = vec2(x, y);
  vec2 ip = floor(p);
  vec2 f = p - ip;
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);

  uint ux0 = uint(int(ip.x));
  uint ux1 = ux0 + 1u;
  uint uy0 = uint(int(ip.y)) * 0x27d4eb2fu;
  uint uy1 = uy0 + 0x27d4eb2fu;
  uint s_term = uint(seed) * 0x9e3779b9u;

  uint h0 = uy0 ^ s_term;
  uint h1 = uy1 ^ s_term;

  uvec4 v = uvec4(ux0 ^ h0, ux1 ^ h0, ux0 ^ h1, ux1 ^ h1);
  v ^= v >> 16u; v *= 0x85ebca6bu;
  v ^= v >> 13u; v *= 0xc2b2ae35u;
  v ^= v >> 16u;
  vec4 abcd = vec4(v) * INV_U32_X2;

  vec2 ab_cd = mix(abcd.xz, abcd.yw, u.x);
  return mix(ab_cd.x, ab_cd.y, u.y) - 1.0;
}

float nyqW(float f, float dp) {
  // spec §5: fade an octave out between 0.5 and 1 cycle per pixel footprint (2.0 = 1.0 / 0.5)
  return clamp(2.0 - (f * dp) * 2.0, 0.0, 1.0);
}

const float ASUM_MACRO = 1.99609375;
const float ASUM_RIDGE = 0.93703808;
const float ASUM_WARP  = 1.5;
const float ASUM_CLOUD = 1.875;

const float MACRO_FREQ[9] = float[9](1.0, 2.0, 4.0, 8.0, 16.0, 32.0, 64.0, 128.0, 256.0);
const float MACRO_AMP[9]  = float[9](1.0, 0.5, 0.25, 0.125, 0.0625, 0.03125, 0.015625, 0.0078125, 0.00390625);
const float RIDGE_FREQ[5] = float[5](1.0, 2.17, 4.7089, 10.218313, 22.17373921);
const float RIDGE_AMP[5]  = float[5](0.5, 0.24, 0.1152, 0.055296, 0.02654208);
const float WARP_FREQ[2]  = float[2](1.0, 2.0);
const float WARP_AMP[2]   = float[2](1.0, 0.5);

float fbm(float x, float y, int seed, int oct, float lac, float gain, float dp, float f0, float totalAsum) {
  float k = 2.0 * f0 * dp;
  if (oct == 9 && lac == 2.0 && gain == 0.5) {
    if (k <= 0.0) {
      return vnoise(x, y, seed)
        + 0.5 * vnoise(x * 2.0, y * 2.0, seed + 40503)
        + 0.25 * vnoise(x * 4.0, y * 4.0, seed + 81006)
        + 0.125 * vnoise(x * 8.0, y * 8.0, seed + 121509)
        + 0.0625 * vnoise(x * 16.0, y * 16.0, seed + 162012)
        + 0.03125 * vnoise(x * 32.0, y * 32.0, seed + 202515)
        + 0.015625 * vnoise(x * 64.0, y * 64.0, seed + 243018)
        + 0.0078125 * vnoise(x * 128.0, y * 128.0, seed + 283521)
        + 0.00390625 * vnoise(x * 256.0, y * 256.0, seed + 324024);
    }
    float w0 = clamp(2.0 - k, 0.0, 1.0);
    if (w0 <= 0.0) return 0.0;
    float sum = w0 * vnoise(x, y, seed);
    float wsum = w0;

    float w1 = clamp(2.0 - 2.0 * k, 0.0, 1.0);
    if (w1 > 0.0) {
      sum += 0.5 * w1 * vnoise(x * 2.0, y * 2.0, seed + 40503);
      wsum += 0.5 * w1;
      float w2 = clamp(2.0 - 4.0 * k, 0.0, 1.0);
      if (w2 > 0.0) {
        sum += 0.25 * w2 * vnoise(x * 4.0, y * 4.0, seed + 81006);
        wsum += 0.25 * w2;
        float w3 = clamp(2.0 - 8.0 * k, 0.0, 1.0);
        if (w3 > 0.0) {
          sum += 0.125 * w3 * vnoise(x * 8.0, y * 8.0, seed + 121509);
          wsum += 0.125 * w3;
          float w4 = clamp(2.0 - 16.0 * k, 0.0, 1.0);
          if (w4 > 0.0) {
            sum += 0.0625 * w4 * vnoise(x * 16.0, y * 16.0, seed + 162012);
            wsum += 0.0625 * w4;
            float w5 = clamp(2.0 - 32.0 * k, 0.0, 1.0);
            if (w5 > 0.0) {
              sum += 0.03125 * w5 * vnoise(x * 32.0, y * 32.0, seed + 202515);
              wsum += 0.03125 * w5;
              float w6 = clamp(2.0 - 64.0 * k, 0.0, 1.0);
              if (w6 > 0.0) {
                sum += 0.015625 * w6 * vnoise(x * 64.0, y * 64.0, seed + 243018);
                wsum += 0.015625 * w6;
                float w7 = clamp(2.0 - 128.0 * k, 0.0, 1.0);
                if (w7 > 0.0) {
                  sum += 0.0078125 * w7 * vnoise(x * 128.0, y * 128.0, seed + 283521);
                  wsum += 0.0078125 * w7;
                  float w8 = clamp(2.0 - 256.0 * k, 0.0, 1.0);
                  if (w8 > 0.0) {
                    sum += 0.00390625 * w8 * vnoise(x * 256.0, y * 256.0, seed + 324024);
                    wsum += 0.00390625 * w8;
                  }
                }
              }
            }
          }
        }
      }
    }
    return sum * (totalAsum / max(wsum, 1e-6));
  }
  if (oct == 2 && lac == 2.0 && gain == 0.5) {
    if (k <= 0.0) {
      return vnoise(x, y, seed) + 0.5 * vnoise(x * 2.0, y * 2.0, seed + 40503);
    }
    float w0 = clamp(2.0 - k, 0.0, 1.0);
    if (w0 <= 0.0) return 0.0;
    float sum = w0 * vnoise(x, y, seed);
    float wsum = w0;
    float w1 = clamp(2.0 - 2.0 * k, 0.0, 1.0);
    if (w1 > 0.0) {
      sum += 0.5 * w1 * vnoise(x * 2.0, y * 2.0, seed + 40503);
      wsum += 0.5 * w1;
    }
    return sum * (totalAsum / max(wsum, 1e-6));
  }
  float freq = 1.0, amp = 1.0, sum = 0.0, wsum = 0.0;
  for (int i = 0; i < 9; i++) {
    if (i >= oct) break;
    float w = clamp(2.0 - freq * k, 0.0, 1.0);
    if (w <= 0.0) break;
    sum  += amp * w * vnoise(x * freq, y * freq, seed + i * 0x9e37);
    wsum += amp * w;
    freq *= lac;
    amp  *= gain;
  }
  return sum * (totalAsum / max(wsum, 1e-6));
}

float ridged(float x, float y, int seed, int oct, float lac, float gain, float dp, float f0, float totalAsum) {
  float k = 4.0 * f0 * dp;
  if (oct == 5 && lac == 2.17 && gain == 0.48) {
    if (k <= 0.0) {
      float n0 = 1.0 - abs(vnoise(x, y, seed));
      float n1 = 1.0 - abs(vnoise(x * 2.17, y * 2.17, seed + 34283));
      float n2 = 1.0 - abs(vnoise(x * 4.7089, y * 4.7089, seed + 68566));
      float n3 = 1.0 - abs(vnoise(x * 10.218313, y * 10.218313, seed + 102849));
      float n4 = 1.0 - abs(vnoise(x * 22.17373921, y * 22.17373921, seed + 137132));
      return 0.5 * (n0 * n0) + 0.24 * (n1 * n1) + 0.1152 * (n2 * n2) + 0.055296 * (n3 * n3) + 0.02654208 * (n4 * n4);
    }
    float w0 = clamp(2.0 - k, 0.0, 1.0);
    if (w0 <= 0.0) return 0.0;
    float n0 = 1.0 - abs(vnoise(x, y, seed));
    float sum = 0.5 * w0 * (n0 * n0);
    float wsum = 0.5 * w0;

    float w1 = clamp(2.0 - 2.17 * k, 0.0, 1.0);
    if (w1 > 0.0) {
      float n1 = 1.0 - abs(vnoise(x * 2.17, y * 2.17, seed + 34283));
      sum += 0.24 * w1 * (n1 * n1);
      wsum += 0.24 * w1;

      float w2 = clamp(2.0 - 4.7089 * k, 0.0, 1.0);
      if (w2 > 0.0) {
        float n2 = 1.0 - abs(vnoise(x * 4.7089, y * 4.7089, seed + 68566));
        sum += 0.1152 * w2 * (n2 * n2);
        wsum += 0.1152 * w2;

        float w3 = clamp(2.0 - 10.218313 * k, 0.0, 1.0);
        if (w3 > 0.0) {
          float n3 = 1.0 - abs(vnoise(x * 10.218313, y * 10.218313, seed + 102849));
          sum += 0.055296 * w3 * (n3 * n3);
          wsum += 0.055296 * w3;

          float w4 = clamp(2.0 - 22.17373921 * k, 0.0, 1.0);
          if (w4 > 0.0) {
            float n4 = 1.0 - abs(vnoise(x * 22.17373921, y * 22.17373921, seed + 137132));
            sum += 0.02654208 * w4 * (n4 * n4);
            wsum += 0.02654208 * w4;
          }
        }
      }
    }
    return sum * (totalAsum / max(wsum, 1e-6));
  }
  float freq = 1.0, amp = 0.5, sum = 0.0, wsum = 0.0;
  for (int i = 0; i < 5; i++) {
    if (i >= oct) break;
    float w = clamp(2.0 - freq * k, 0.0, 1.0);
    if (w <= 0.0) break;
    float n = 1.0 - abs(vnoise(x * freq, y * freq, seed + i * 0x85eb));
    sum  += amp * w * (n * n);
    wsum += amp * w;
    freq *= lac;
    amp  *= gain;
  }
  return sum * (totalAsum / max(wsum, 1e-6));
}

// ---------------------------------------------------------------------------
// §7/§12/§13 — cellular (Worley) fields: centre + 4 orthogonal neighbours hashed as one uvec4,
// diagonals as a second uvec4 only when a corner could hold F1/F2
// ---------------------------------------------------------------------------
float voronoiEdge(vec2 p_in, int seed) {
  vec2 ip = floor(p_in);
  vec2 f = p_in - ip;
  uint s_term = uint(seed) * 0x9e3779b9u;
  uint cy_term = uint(int(ip.y)) * 0x27d4eb2fu;
  uint row0  = cy_term ^ s_term;
  uint rowP1 = (cy_term + 0x27d4eb2fu) ^ s_term;
  uint rowM1 = (cy_term - 0x27d4eb2fu) ^ s_term;

  uint cx0 = uint(int(ip.x));
  uint cxP1 = cx0 + 1u;
  uint cxM1 = cx0 - 1u;

  // Center (0, 0)
  uint h0 = hashU(cx0 ^ row0);
  vec2 p0 = vec2(float(h0 & 0xfffu), float((h0 >> 12u) & 0xfffu)) * (1.0 / 4095.0);
  vec2 d0 = p0 - f;
  float f1_sq = dot(d0, d0);
  float f2_sq = 64.0;

  // 4 Orthogonal neighbors in a single uvec4: (+1, 0), (0, +1), (-1, 0), (0, -1)
  uvec4 h_ortho = uvec4(cxP1 ^ row0, cx0 ^ rowP1, cxM1 ^ row0, cx0 ^ rowM1);
  h_ortho ^= h_ortho >> 16u; h_ortho *= 0x85ebca6bu;
  h_ortho ^= h_ortho >> 13u; h_ortho *= 0xc2b2ae35u;
  h_ortho ^= h_ortho >> 16u;

  vec4 px_o = vec4(h_ortho & 0xfffu) * (1.0 / 4095.0);
  vec4 py_o = vec4((h_ortho >> 12u) & 0xfffu) * (1.0 / 4095.0);
  vec4 dx_o = px_o - f.x + vec4(1.0, 0.0, -1.0, 0.0);
  vec4 dy_o = py_o - f.y + vec4(0.0, 1.0, 0.0, -1.0);
  vec4 d2_o = dx_o * dx_o + dy_o * dy_o;

  for (int k = 0; k < 4; k++) {
    float d2 = d2_o[k];
    if (d2 < f1_sq) { f2_sq = f1_sq; f1_sq = d2; }
    else if (d2 < f2_sq) { f2_sq = d2; }
  }

  // 4 Diagonals: (+1, +1), (-1, +1), (+1, -1), (-1, -1)
  float fx0_2 = f.x * f.x;
  float fx1_2 = (1.0 - f.x) * (1.0 - f.x);
  float fy0_2 = f.y * f.y;
  float fy1_2 = (1.0 - f.y) * (1.0 - f.y);
  float minDiag = min(min(fx1_2 + fy1_2, fx0_2 + fy1_2), min(fx1_2 + fy0_2, fx0_2 + fy0_2));

  if (minDiag < f2_sq) {
    uvec4 h_diag = uvec4(cxP1 ^ rowP1, cxM1 ^ rowP1, cxP1 ^ rowM1, cxM1 ^ rowM1);
    h_diag ^= h_diag >> 16u; h_diag *= 0x85ebca6bu;
    h_diag ^= h_diag >> 13u; h_diag *= 0xc2b2ae35u;
    h_diag ^= h_diag >> 16u;

    vec4 px_d = vec4(h_diag & 0xfffu) * (1.0 / 4095.0);
    vec4 py_d = vec4((h_diag >> 12u) & 0xfffu) * (1.0 / 4095.0);
    vec4 dx_d = px_d - f.x + vec4(1.0, -1.0, 1.0, -1.0);
    vec4 dy_d = py_d - f.y + vec4(1.0, 1.0, -1.0, -1.0);
    vec4 d2_d = dx_d * dx_d + dy_d * dy_d;

    for (int k = 0; k < 4; k++) {
      float d2 = d2_d[k];
      if (d2 < f1_sq) { f2_sq = f1_sq; f1_sq = d2; }
      else if (d2 < f2_sq) { f2_sq = d2; }
    }
  }

  return sqrt(f2_sq) - sqrt(f1_sq);
}

// ---------------------------------------------------------------------------
// §14 — domain warp
// ---------------------------------------------------------------------------
void domainWarp(float x, float y, int seed, float dp, out vec2 q) {
  float wx = x * F_WARP, wy = y * F_WARP;
  float qx = fbm(wx, wy,         seed + 11, OCT_WARP, 2.0, 0.5, dp, F_WARP, ASUM_WARP);
  float qy = fbm(wx + 5.2, wy + 1.3, seed + 37, OCT_WARP, 2.0, 0.5, dp, F_WARP, ASUM_WARP);
  q = vec2(x + S_WARP * qx, y + S_WARP * qy);
}

${landsGlsl()}
// ---------------------------------------------------------------------------
// §18 — soft shadow ray (4× footprint → free penumbra)
// ---------------------------------------------------------------------------
float softShadow(vec3 p, int seed, float footprint) {
  float res = 1.0;
  float t = SH_START;
  float fp4 = SH_FOOT * footprint;
  for (int i = 0; i < 40; i++) {
    if (i >= u_shadow_steps) break;
    vec3 q = p + SUN * t;
    if (q.y > MAXH) break;
    float h = q.y - elevation(q.xz + u_chunk_origin, t * fp4, seed); // §18: 4×Δp
    if (h <= 0.0) return 0.0;
    res = min(res, SH_K * h / t);
    if (res < SH_CUTOFF) return 0.0;
    t += clamp(h * SH_STEP_SCALE, SH_STEP_MIN, SH_STEP_MAX) + t * SH_GROWTH;
  }
  return clamp(res, 0.0, 1.0);
}

// ---------------------------------------------------------------------------
// §20–§22 — sky, clouds, Beer-Lambert aerial perspective
// ---------------------------------------------------------------------------
vec3 skyColor(vec3 rd) {
  float sd = max(dot(rd, SUN), 0.0);
  float k = pow(max(rd.y, 0.0), 0.55);
  mediump vec3 sky = mix(SKY_HOR, SKY_ZEN, k);
  sky = mix(SKY_HOR_104, sky, smoothstep(-0.08, 0.06, rd.y));
  float sd2 = sd * sd;
  float sd4 = sd2 * sd2;
  float sd8 = sd4 * sd4;
  float sd90 = 0.0;
  if (sd > 0.8) {
    float sd16 = sd8 * sd8;
    float sd32 = sd16 * sd16;
    float sd64 = sd32 * sd32;
    sd90 = sd64 * sd16 * sd8 * sd2;
  }
  sky += SUN_COL_010 * sd8 + SUN_COL_030 * sd90;
  sky += SUN_COL_600 * smoothstep(0.99955, 0.99985, sd); // disc
  return sky;
}

// Aerial perspective: T = exp(−σ·t·exp(−h/H)) — Beer-Lambert with a
// 900 m scale height (§19). Distant geometry collapses into the horizon.
vec3 applyFog(vec3 col, float t, float h, vec3 rd) {
  float od = SIGMA_FOG * t * exp(-max(h, 0.0) * (1.0 / FOG_H));
  if (od < 0.0005) return col; // near-field early exit: optical depth negligible
  mediump vec3 inscatter = (skyColor(rd) + SKY_HOR) * 0.5;
  if (od > 5.82) return inscatter; // far-field complete fogging (exp(-0.95*od) < 0.004)
  mediump vec3 T = exp(-vec3(0.58, 0.72, 0.95) * od); // per-channel extinction
  if (T.b < 0.004) return inscatter; // far-field complete fogging
  return col * T + inscatter * (1.0 - T);
}

// The portal void's look, as terrain.wgsl.ts VOID_WGSL: a dark floor of faint dots and thin teal lines (1 m
// minor, 8 m major, fading with distance) under teal haze; fixed linear colours (main's output transform encodes them).
vec3 voidSky(vec3 rd) {
  return mix(vec3(0.05, 0.26, 0.28), vec3(0.004, 0.025, 0.035), sqrt(max(rd.y, 0.0)));
}
float voidLines(vec2 g, vec2 fw, float period, float w) {
  vec2 d = abs(fract(g / period + 0.5) - 0.5) * period;
  vec2 ww = max(vec2(w), fw);
  vec2 c = (1.0 - smoothstep(0.5 * (ww - fw), 0.5 * (ww + fw), d)) * (w / ww);
  return max(c.x, c.y) * (1.0 - smoothstep(0.2, 0.5, max(fw.x, fw.y) / period));
}
// g: chunk-local x/z (the origin is a multiple of 8 m); fw: the pixel's footprint on the ground per axis (m).
vec3 voidGround(vec2 g, vec2 fw, float tS, vec3 rd) {
  float minor = 0.3 * voidLines(g, fw, 1.0, 0.03) * (1.0 - smoothstep(15.0, 70.0, tS));
  float major = voidLines(g, fw, 8.0, 0.07) * (1.0 - smoothstep(60.0, 450.0, tS));
  float fm = max(fw.x, fw.y);
  float dots = 0.25 * (1.0 - smoothstep(0.03, 0.03 + fm, length(fract(g) - 0.5))) * (1.0 - smoothstep(0.1, 0.3, fm));
  vec3 col = vec3(0.006, 0.010, 0.013) + vec3(0.12, 0.85, 0.78) * max(max(minor, major), dots);
  return mix(col, voidSky(rd), 1.0 - exp(-tS / 220.0));
}

#ifdef HERO
// ---------------------------------------------------------------------------
// Hero — a signed-distance body built from capsules around the rig's joints
// (src/lib/hero/rig.ts), sphere-traced inside its bounding sphere. Material
// ids: 0 skin, 1 tunic, 2 a sleeve's band, 3 hair, 4 leather, 5 cream, 6 gold, 7 shield,
// 8 hilt, 9 sheath, 10 glider, 11 wood, 12/13 forearm L/R, 14/15 shin L/R.
// ---------------------------------------------------------------------------
float sdCapsule(vec3 p, vec3 a, vec3 b, float r) {
  vec3 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h) - r;
}
// Tapered capsule: radius r1 at a → r2 at b (Lipschitz ≈ 1 for gentle tapers).
float sdLimb(vec3 p, vec3 a, vec3 b, float r1, float r2) {
  vec3 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h) - mix(r1, r2, h);
}
float sdBox3(vec3 p, vec3 b) {
  vec3 d = abs(p) - b;
  return length(max(d, 0.0)) + min(max(d.x, max(d.y, d.z)), 0.0);
}
// Capped cone along y: half-height h, radius r1 at −h and r2 at +h.
float sdCone(vec3 p, float h, float r1, float r2) {
  vec2 q = vec2(length(p.xz), p.y);
  vec2 k1 = vec2(r2, h);
  vec2 k2 = vec2(r2 - r1, 2.0 * h);
  vec2 ca = vec2(q.x - min(q.x, (q.y < 0.0) ? r1 : r2), abs(q.y) - h);
  vec2 cb = q - k1 + k2 * clamp(dot(k1 - q, k2) / dot(k2, k2), 0.0, 1.0);
  float s = (cb.x < 0.0 && ca.y < 0.0) ? -1.0 : 1.0;
  return s * sqrt(min(dot(ca, ca), dot(cb, cb)));
}
// Equilateral triangle, apex up, half-side r (shield emblem).
float sdTri(vec2 p, float r) {
  const float k = 1.7320508;
  p.x = abs(p.x) - r;
  p.y = p.y + r / k;
  if (p.x + k * p.y > 0.0) p = vec2(p.x - k * p.y, -k * p.x - p.y) * 0.5;
  p.x -= clamp(p.x, -2.0 * r, 0.0);
  return -length(p) * sign(p.y);
}
float smin(float a, float b, float k) {
  float h = max(k - abs(a - b), 0.0) / k;
  return min(a, b) - h * h * k * 0.25;
}
vec2 hU(vec2 a, float d, float id) { return d < a.x ? vec2(d, id) : a; }
// A shield's outline round its centre, by its model m (as gpu/hero.wgsl.ts): the Sunward Bulwark's
// heater (an ellipse cut flat at the top, 0.33 m wide, rounding to its point
// 0.33 m below the centre), the Bonehide Targe's (narrower, longer), discs for the wooden
// shield (0.27 m), the Wayfarer's (0.28) and the Stewpot Lid (0.22).
float heroShieldEdge(vec2 s, float m) {
  if (m > 1.5 && m < 4.5) return length(s) - (m > 3.5 ? 0.22 : m > 2.5 ? 0.28 : 0.27);
  vec2 k = m > 4.5 ? vec2(0.17, 0.36) : vec2(0.19, 0.33);
  return max((length(s / k) - 1.0) * k.x, s.y - 0.16);
}

// The gear (rig.ts GEAR, as gpu/hero.wgsl.ts): a weapon (g0 grip, model; g1
// grip → tip, glow; g2 the blade's flat, sheathed), the shield (g3 centre,
// carried; g4 / g5 its face's right and up), the bow (g6 grip, in hand; g7
// along the limbs, draw; g8 toward the aim, an arrow on; nock: the string
// hand). Material ids 16 steel, 17 club wood, 18 bone, 19 bow, 22 fletching.
vec2 gearWeapon(vec3 p, vec4 g0, vec4 g1, vec4 g2, vec2 r) {
  float m = g0.w;
  float len = m < MODEL_SWORD + 0.5 ? GEAR_SWORD_LEN : GEAR_CLUB_LEN;
  if (m < 0.5 || sdCapsule(p, g0.xyz - g1.xyz * 0.13, g0.xyz + g1.xyz * len, 0.09) > r.x) return r;
  vec3 v = p - g0.xyz;
  vec3 w = cross(g1.xyz, g2.xyz);
  vec3 l = vec3(dot(v, w), dot(v, g2.xyz), dot(v, g1.xyz));
  if (m < MODEL_SWORD + 0.5) {
    r = hU(r, sdCapsule(l, vec3(0.0, 0.0, -0.09), vec3(0.0, 0.0, 0.07), 0.016), 8.0);
    r = hU(r, min(length(l - vec3(0.0, 0.0, -0.112)) - 0.023, length(l - vec3(0.0, 0.0, 0.086)) - 0.018), 6.0);
    r = hU(r, sdLimb(vec3(abs(l.x), l.yz), vec3(0.0, 0.0, 0.085), vec3(0.092, 0.0, 0.112), 0.019, 0.009), 8.0);
    if (g2.w < 0.5) {
      float taper = clamp((l.z - 0.76) / 0.19, 0.0, 1.0);
      float hw = 0.024 * (1.0 - 0.94 * taper);
      r = hU(r, sdBox3(vec3(l.x, l.y, l.z - 0.525), vec3(hw, 0.0035 * (1.0 - 0.5 * taper), 0.425)) - 0.0015, 16.0);
    }
    return r;
  }
  r = hU(r, sdCapsule(l, vec3(0.0, 0.0, -0.08), vec3(0.0, 0.0, 0.13), 0.021), 4.0);
  float head = sdLimb(l, vec3(0.0, 0.0, 0.12), vec3(0.0, 0.0, 0.66), 0.03, 0.062) + 0.004 * sin(l.z * 41.0 + l.x * 37.0) * sin(l.y * 53.0);
  r = hU(r, head, m > MODEL_SPIKED + 0.5 ? 18.0 : 17.0);
  if (m > MODEL_CLUB + 0.5) {
    vec3 a = vec3(abs(l.x), abs(l.y), l.z);
    float s1 = sdLimb(a, vec3(0.035, 0.035, 0.5), vec3(0.075, 0.075, 0.53), 0.013, 0.002);
    float s2 = sdLimb(a, vec3(0.045, 0.0, 0.36), vec3(0.098, 0.0, 0.38), 0.012, 0.002);
    float s3 = sdLimb(a, vec3(0.0, 0.047, 0.6), vec3(0.0, 0.1, 0.63), 0.012, 0.002);
    r = hU(r, min(s1, min(s2, s3)), m > MODEL_SPIKED + 0.5 ? 4.0 : 18.0);
  }
  return r;
}

vec2 gearShield(vec3 p, vec4 g3, vec4 g4, vec4 g5, vec2 r) {
  if (g3.w < 0.5 || length(p - g3.xyz) - 0.37 > r.x) return r;
  vec3 v = p - g3.xyz;
  vec2 sw = vec2(heroShieldEdge(vec2(dot(v, g4.xyz), dot(v, g5.xyz)), g3.w), abs(dot(v, cross(g4.xyz, g5.xyz))) - 0.015);
  return hU(r, min(max(sw.x, sw.y), 0.0) + length(max(sw, 0.0)), 7.0);
}

vec2 gearBow(vec3 p, vec4 g6, vec4 g7, vec4 g8, vec3 nock, vec2 r) {
  if (g6.w < 0.5 || length(p - g6.xyz) - (GEAR_BOW_HALF + 0.12) > r.x) return r;
  vec3 c = g6.xyz, up = g7.xyz, fw = g8.xyz;
  float bend = 0.07 + 0.09 * g7.w;
  vec3 m1 = c + up * 0.32 - fw * bend * 0.45, t1 = c + up * GEAR_BOW_HALF - fw * bend * 1.5;
  vec3 m2 = c - up * 0.32 - fw * bend * 0.45, t2 = c - up * GEAR_BOW_HALF - fw * bend * 1.5;
  float bow = sdCapsule(p, c - up * 0.075, c + up * 0.075, 0.019);
  bow = min(bow, min(sdLimb(p, c + up * 0.06, m1, 0.016, 0.012), sdLimb(p, m1, t1, 0.012, 0.006)));
  bow = min(bow, min(sdLimb(p, c - up * 0.06, m2, 0.016, 0.012), sdLimb(p, m2, t2, 0.012, 0.006)));
  r = hU(r, bow, 19.0);
  vec3 n = g7.w > 0.01 ? nock : c - fw * bend * 1.5;
  r = hU(r, min(sdCapsule(p, t1, n, 0.0035), sdCapsule(p, n, t2, 0.0035)), 5.0);
  if (g8.w > 0.5) {
    vec3 ad = normalize(c + fw * 0.05 - n);
    vec3 tip = n + ad * GEAR_ARROW_LEN;
    r = hU(r, sdCapsule(p, n, tip - ad * 0.05, 0.0048), 11.0);
    r = hU(r, sdLimb(p, tip - ad * 0.065, tip, 0.012, 0.0015), 16.0);
    r = hU(r, sdLimb(p, n + ad * 0.025, n + ad * 0.13, 0.013, 0.0065), 22.0);
  }
  return r;
}

// The armor's headgear (am: ARMOR_MODEL) in the head frame, in place of the cap (as gpu/hero.wgsl.ts heroHelm):
// Emberhide's horned hide hood with an ember, Frostscale's coif and crested nose-guard helm, Duskplate's
// closed horned helm with a glowing visor slit.
bool armorPlate(float am) { return am < 6.5 || am > 9.5; }
float armorPauldron(float am) {
  if (am < 2.5) return 1.0;
  if (am < 3.5) return 1.1;
  if (am < 4.5) return 1.05;
  if (am < 5.5) return 1.0;
  if (am < 6.5) return 1.3;
  if (am < 7.5) return 0.9;
  if (am < 8.5) return 0.8;
  if (am < 9.5) return 0.85;
  if (am < 10.5) return 1.1;
  return 1.15;
}
// Models 4–11, the body: torso shell, skirt, chest emblem, cape (as gpu/hero.wgsl.ts heroCostume).
vec2 heroCostume(vec3 q, float torso, float am, vec2 r) {
  bool pl = armorPlate(am);
  float th = pl ? 0.015 : 0.01;
  float yb = -0.26, yl = 1.0;
  if (am < 4.5) { yb = -0.3; yl = -0.33; }
  else if (am < 5.5) { yb = -0.4; yl = -0.3; }
  else if (am < 6.5) { yb = -0.24; }
  else if (am < 7.5) { yb = -0.32; yl = -0.05; }
  else if (am < 8.5) { yb = -0.4; }
  else if (am < 9.5) { yb = -0.4; yl = -0.3; }
  else if (am < 10.5) { yb = -0.4; }
  r = hU(r, abs(torso - th) - th, 20.0);
  float hh = 0.5 * (0.06 - yb);
  float rb = 0.21 + (-yb - 0.25) * 0.35;
  vec3 sc = q - vec3(0.0, 0.06 - hh, -0.01);
  if (length(sc) - length(vec2(hh, rb)) - 2.0 * th < r.x) {
    float sk = abs(sdCone(sc, hh, rb, 0.132) - th) - th;
    r = hU(r, sk, pl ? 25.0 : 20.0);
  }
  vec3 e = q - vec3(0.0, 0.24, 0.165);
  if (length(e) - (am > 10.5 ? 0.16 : 0.06) > r.x) {
    // (the emblem only near it)
  } else if (am < 4.5 || abs(am - 7.0) < 0.5 || abs(am - 10.0) < 0.5) {
    float R = am < 4.5 ? 0.04 : (am > 6.5 && am < 7.5) ? 0.022 : 0.035;
    r = hU(r, max(length(e.xy) - R, abs(e.z) - 0.012), 23.0);
    if (pl) r = hU(r, length(vec2(length(e.xy) - R - 0.01, e.z)) - 0.007, 21.0);
  } else if (abs(am - 5.0) < 0.5 || abs(am - 9.0) < 0.5) {
    r = hU(r, sdBox3(vec3((e.x + e.y) * 0.7071, (e.y - e.x) * 0.7071, e.z), vec3(0.028, 0.028, 0.012)), 23.0);
  } else if (am > 10.5) {
    vec2 v = vec2(abs(q.x), q.y - 0.16);
    float dl = abs(v.x * 0.84 - v.y * 0.543);
    r = hU(r, max(max(abs(torso - 2.0 * th) - 0.004, dl - 0.006), max(max(-v.y, v.y - 0.17), -q.z)), 23.0);
  }
  float w = abs(am - 9.0) < 0.5 ? 0.05 : 0.0;
  if (yl < 0.3 && max(length(q - vec3(0.0, 0.5 * (0.37 + yl), -0.3)) - (0.5 * (0.37 - yl) + 0.12 + w), q.z + 0.11) < r.x) {
    float dp = (q.z + 0.23 + w + 0.18 * (0.36 - q.y) - 1.2 * q.x * q.x - 0.5 * max(q.y - 0.25, 0.0)) * 0.8;
    r = hU(r, max(abs(dp) - 0.007, max(abs(q.x) - (0.17 + w + 0.12 * (0.36 - q.y)), max(q.y - 0.37, yl - q.y))), 26.0);
  }
  if (abs(am - 8.0) < 0.5) {
    float c = sdCone(vec3(q.x * 0.77, q.y - 0.24, q.z), 0.14, 0.2, 0.1);
    r = hU(r, max((abs(c) - 0.008) * 0.77, max(q.y - 0.36, 0.11 - q.y)), 26.0);
  }
  return r;
}
vec2 heroHelm(vec3 h, vec3 ha, float am, vec2 r) {
  if (am > 3.5) {
    if (abs(am - 9.0) < 0.5) {
      float hood = smin(length(h - vec3(0.0, 0.03, -0.04)) - 0.142, sdLimb(h, vec3(0.0, -0.02, -0.05), vec3(0.0, -0.18, -0.07), 0.125, 0.13), 0.05);
      return hU(r, max(abs(hood) - 0.008, -sdBox3(h - vec3(0.0, -0.06, 0.15), vec3(0.075, 0.11, 0.12))), 20.0);
    }
    vec3 cc = h - vec3(0.0, 0.068, -0.02);
    r = hU(r, length(vec2(length(cc.xz) - 0.114, cc.y)) - 0.008, abs(am - 10.0) < 0.5 ? 23.0 : 21.0);
    if (am > 10.5) r = hU(r, sdLimb(ha, vec3(0.09, 0.07, -0.02), vec3(0.13, 0.15, -0.09), 0.02, 0.003), 24.0);
    if (abs(am - 6.0) > 0.5 && abs(am - 8.0) > 0.5) r = hU(r, length(h - vec3(0.0, 0.068, 0.1)) - 0.014, 23.0);
    return r;
  }
  if (am < 1.5) {
    float hood = smin(length(h - vec3(0.0, 0.02, -0.03)) - 0.138, sdLimb(h, vec3(0.0, -0.02, -0.05), vec3(0.0, -0.18, -0.07), 0.125, 0.13), 0.05);
    r = hU(r, max(abs(hood) - 0.008, -sdBox3(h - vec3(0.0, -0.06, 0.15), vec3(0.075, 0.11, 0.12))), 20.0);
    r = hU(r, min(sdLimb(ha, vec3(0.08, 0.1, 0.0), vec3(0.15, 0.2, -0.04), 0.03, 0.018),
                  sdLimb(ha, vec3(0.15, 0.2, -0.04), vec3(0.16, 0.3, -0.12), 0.018, 0.004)), 21.0);
    return hU(r, length(h - vec3(0.0, 0.095, 0.098)) - 0.02, 23.0);
  }
  if (am < 2.5) {
    float coif = max(abs(sdLimb(h, vec3(0.0, 0.0, -0.01), vec3(0.0, -0.17, -0.04), 0.128, 0.12)) - 0.006,
                     -(sdBox3(h - vec3(0.0, -0.04, 0.13), vec3(0.05, 0.055, 0.08)) - 0.02));
    r = hU(r, coif, 20.0);
    float helm = max(abs(length(h - vec3(0.0, 0.025, -0.015)) - 0.138) - 0.008, (0.354 * h.z - 0.0075 - h.y) / 1.06);
    r = hU(r, min(helm, sdBox3(h - vec3(0.0, 0.015, 0.132), vec3(0.011, 0.045, 0.007))), 24.0);
    float crest = max(max(abs(h.x) - 0.014, length(h.yz - vec2(0.025, -0.015)) - 0.19), max(0.05 - h.y, h.z - 0.07));
    return hU(r, crest, 21.0);
  }
  float helm = smin(length(h - vec3(0.0, 0.015, -0.01)) - 0.142, sdLimb(h, vec3(0.0, -0.02, 0.01), vec3(0.0, -0.11, 0.035), 0.125, 0.1), 0.05);
  helm = max(helm, -sdBox3(h - vec3(0.0, 0.012, 0.14), vec3(0.075, 0.009, 0.06)));
  r = hU(r, helm, 24.0);
  r = hU(r, sdBox3(h - vec3(0.0, 0.012, 0.082), vec3(0.07, 0.008, 0.013)), 23.0);
  float ridge = max(max(abs(h.x) - 0.008, length(h.yz - vec2(0.015, -0.01)) - 0.152), -0.08 - h.y);
  float horn = min(sdLimb(ha, vec3(0.11, 0.07, 0.0), vec3(0.16, 0.13, -0.12), 0.032, 0.018),
                   sdLimb(ha, vec3(0.16, 0.13, -0.12), vec3(0.15, 0.17, -0.27), 0.018, 0.003));
  return hU(r, min(ridge, horn), 21.0);
}

// An arm, shoulder s → elbow e → wrist w, bare or under the armor (as gpu/hero.wgsl.ts heroArm).
vec2 heroArm(vec3 p, vec3 s, vec3 e, vec3 w, float fid, vec2 r) {
  float am = u_hero_armor;
  if (am < 0.5) {
    // the tunic's short sleeve to its woven band, the undershirt to the elbow; the forearm its cuff into a leather
    // bracer with a strap (painted, heroAlbedo)
    vec3 d = normalize(e - s);
    r = hU(r, sdLimb(p, s - d * 0.01, s + d * 0.09, 0.064, 0.069), 1.0);
    r = hU(r, sdLimb(p, s + d * 0.09, s + d * 0.12, 0.069, 0.071), 2.0);
    r = hU(r, sdLimb(p, s, e, 0.054, 0.047), 5.0);
    r = hU(r, sdLimb(p, e, w, 0.048, 0.047), fid);
    return hU(r, length(p - w) - 0.046, 0.0);
  }
  r = hU(r, sdLimb(p, s, e, 0.055, 0.048), am > 2.5 && am < 3.5 ? 24.0 : 25.0);
  vec3 ax = w - e;
  float L = length(ax);
  vec3 d = ax / L, v = p - e;
  float al = dot(v, d);
  float rad = length(v - d * al);
  if (am > 3.5) {
    bool pl = armorPlate(am);
    bool bare = am > 6.5 && am < 8.5;
    r = hU(r, sdLimb(p, e + ax * 0.08, e + ax * 0.95, pl ? 0.058 : 0.054, 0.05), 24.0);
    if (pl) r = hU(r, length(p - e) - 0.058, 24.0);
    r = hU(r, length(vec2(rad - (pl ? 0.056 : 0.052), al - 0.9 * L)) - 0.008, abs(am - 5.0) < 0.5 || am > 10.5 ? 23.0 : 21.0);
    return hU(r, length(p - w) - (bare ? 0.046 : 0.05), bare ? 0.0 : 24.0);
  }
  if (am < 1.5) {
    r = hU(r, sdLimb(p, e, w, 0.047, 0.04), 25.0);
    r = hU(r, sdLimb(p, e + ax * 0.25, e + ax * 0.95, 0.058, 0.05), 20.0);
    r = hU(r, length(vec2(rad - 0.056, abs(al - 0.6 * L) - 0.3 * L)) - 0.009, 21.0);
    return hU(r, length(p - w) - 0.046, 0.0);
  }
  r = hU(r, min(sdLimb(p, e + ax * 0.1, e + ax * 0.97, 0.057, 0.05), sdLimb(p, e + ax * 0.8, w, 0.052, 0.062)), 24.0);
  if (am > 2.5) {
    r = hU(r, length(p - e) - 0.06, 24.0);
    r = hU(r, length(vec2(rad - 0.058, al - 0.78 * L)) - 0.008, 21.0);
  }
  return hU(r, length(p - w) - (am > 2.5 ? 0.052 : 0.05), 24.0);
}

// A leg, hip a → knee k → ankle f → toe t, bare or under the armor (as gpu/hero.wgsl.ts heroLeg).
vec2 heroLeg(vec3 p, vec3 a, vec3 k, vec3 f, vec3 t, float sid, vec2 r) {
  float am = u_hero_armor;
  if (am < 0.5) {
    // dark trousers into boots with a folded cuff (painted, heroAlbedo)
    r = hU(r, sdLimb(p, a, k, 0.078, 0.06), sid);
    r = hU(r, sdLimb(p, k, f, 0.06, 0.052), sid);
    return hU(r, sdLimb(p, f, t, 0.058, 0.044), 4.0);
  }
  r = hU(r, sdLimb(p, a, k, 0.078, 0.06), 25.0);
  vec3 sh = f - k;
  if (am < 1.5) {
    r = hU(r, min(sdLimb(p, k, f, 0.06, 0.052), min(sdLimb(p, k + sh * 0.62, f, 0.058, 0.06), sdLimb(p, f, t, 0.06, 0.045))), 25.0);
    vec3 n = p - k;
    float fur = sdLimb(p, k + sh * 0.55, k + sh * 0.7, 0.075, 0.072) + 0.004 * sin(n.x * 97.0) * sin(n.y * 83.0 + n.z * 71.0);
    return hU(r, fur * 0.7, 24.0);
  }
  r = hU(r, min(sdLimb(p, k + sh * 0.08, k + sh * 0.96, 0.064, 0.056), sdLimb(p, f, t, 0.06, 0.046)), 24.0);
  if (am < 3.5 || armorPlate(am)) {
    vec3 c = cross(k - a, u_hero_torso[0]);
    vec3 kf = c / max(length(c), 0.1);
    r = hU(r, sdLimb(p, k, k + kf * 0.082, 0.064, 0.004), am > 2.5 ? 21.0 : 24.0);
  }
  if (abs(am - 5.0) < 0.5 || am > 10.5) {
    float ls = length(sh);
    float al = dot(p - k, sh) / ls;
    r = hU(r, length(vec2(length(p - k - sh * (al / ls)) - 0.066, al - 0.12 * ls)) - 0.006, 23.0);
  }
  if (am > 2.5 && am < 3.5) {
    vec3 ta = k - a;
    vec3 d = ta / length(ta), v = p - a;
    float al = dot(v, d);
    float rad = length(v - d * al);
    float t1 = max(abs(rad - 0.105) - 0.007, abs(al - 0.075) - 0.095);
    float t2 = max(abs(rad - 0.098) - 0.007, abs(al - 0.19) - 0.07);
    r = hU(r, max(min(t1, t2), -dot(v, u_hero_torso[2]) - 0.035), 24.0);
  }
  return r;
}

// Distance to the hero (x) and the material id of the nearest part (y), at a
// camera-relative point. Groups beyond the current nearest are skipped.
vec2 heroMap(vec3 p) {
  vec3 pel = u_hero_j[0], che = u_hero_j[1], hd = u_hero_j[2];
  // torso, tunic skirt, belt and the gear on the back (torso frame)
  vec3 q = (p - pel) * u_hero_torso;
  float body = smin(sdLimb(p, pel, che, 0.125, 0.135), sdCapsule(p, u_hero_j[3], u_hero_j[6], 0.062), 0.06);
  // the tunic (bare, to the knee)
  bool bare = u_hero_armor < 0.5;
  body = min(body, sdCone(q - vec3(0.0, bare ? -0.175 : -0.1, -0.01), bare ? 0.235 : 0.16, bare ? 0.2323 : 0.205, 0.132));
  vec2 r = vec2(body, 1.0);
  r = hU(r, sdCapsule(p, che, hd, 0.05), 0.0);
  // the armor (u_hero_armor: its model, 0 none), a costume from head to foot (as gpu/hero.wgsl.ts): its body here,
  // its headgear, arms and legs in heroHelm, heroArm and heroLeg
  float am = u_hero_armor;
  if (am > 0.5) {
    float torso = sdLimb(p, pel, che, 0.125, 0.135);
    if (am < 1.5) {
      float skirt = sdCone(q - vec3(0.0, -0.115, -0.01), 0.175, 0.215, 0.132);
      float hem = 0.6 * (0.025 * abs(sin(10.0 * atan(q.x, q.z + 1e-5))) - q.y - 0.28);
      r = hU(r, min(abs(torso - 0.012) - 0.012, max(abs(skirt - 0.012) - 0.012, hem)), 20.0);
      vec3 m = q - vec3(0.0, 0.375, 0.0);
      float collar = (length(vec2(length(m.xz) - 0.125, m.y * 1.5)) - 0.075) / 1.5;
      float fur = smin(sdCapsule(p, u_hero_j[3], u_hero_j[6], 0.085), collar, 0.04) + 0.004 * sin(q.x * 97.0) * sin(q.y * 83.0 + q.z * 71.0);
      r = hU(r, fur * 0.7, 24.0);
      r = hU(r, length(q - vec3(0.0, 0.37, 0.195)) - 0.024, 23.0);
    } else if (am < 2.5) {
      float skirt = sdCone(q - vec3(0.0, -0.16, -0.01), 0.23, 0.24, 0.132);
      r = hU(r, min(abs(torso - 0.01) - 0.01, max(abs(skirt - 0.01) - 0.01, -(q.y + 0.34))), 20.0);
      float tab = min(abs(torso - 0.025), abs(skirt - 0.025)) - 0.005;
      r = hU(r, max(max(tab, abs(q.x) - 0.1), max(-(q.y + 0.38), q.y - 0.36)), 21.0);
    } else if (am < 3.5) {
      float fauld = max(abs(sdCone(q - vec3(0.0, -0.1, -0.01), 0.16, 0.205, 0.132) - 0.015) - 0.015, -(q.y + 0.13));
      r = hU(r, min(abs(torso - 0.015) - 0.015, fauld), 20.0);
      r = hU(r, abs(sdCone(q - vec3(0.0, -0.1, -0.01), 0.16, 0.205, 0.132) - 0.006) - 0.006, 25.0);
      vec3 e = q - vec3(0.0, 0.24, 0.162);
      r = hU(r, sdBox3(vec3((e.x + e.y) * 0.7071, (e.y - e.x) * 0.7071, e.z), vec3(0.035, 0.035, 0.012)), 21.0);
    } else {
      r = heroCostume(q, torso, am, r);
    }
    float k = armorPauldron(am);
    if (am > 1.5) {
      float sd = q.x > 0.0 ? 1.0 : -1.0;
      vec3 s = ((q.x > 0.0 ? u_hero_j[6] : u_hero_j[3]) - pel) * u_hero_torso;
      vec3 a = vec3((q.x - s.x) * sd, q.y - s.y, q.z - s.z);
      if (length(a) - (am > 10.5 ? 0.2 : max(0.17, 0.15 * k)) < r.x) {
        vec3 b = a / k;
        float pd = max(abs(length(b) - 0.095) - 0.005, -0.015 - b.y);
        pd = min(pd, max(abs(length(b - vec3(0.0, -0.035, 0.0)) - 0.082) - 0.005, -0.06 - b.y));
        pd = min(pd, max(abs(length(b - vec3(0.0, -0.07, 0.0)) - 0.072) - 0.005, -0.11 - b.y));
        r = hU(r, max(pd, -0.06 - b.x) * k, 26.0);
        if (am > 10.5) r = hU(r, sdLimb(a, vec3(0.02, 0.07, 0.0), vec3(0.06, 0.17, -0.03), 0.025, 0.002), 24.0);
      }
    }
  }
  float br = am > 0.5 ? 0.172 : 0.142;
  vec2 bw = vec2(length(q.xz) - br, abs(q.y - 0.07) - 0.026);
  r = hU(r, min(max(bw.x, bw.y), 0.0) + length(max(bw, 0.0)), 4.0);
  r = hU(r, sdBox3(q - vec3(0.0, 0.07, br + 0.001), vec3(0.032, 0.026, 0.01)), 6.0);
  if (am < 0.5) r = hU(r, sdBox3(q - vec3(-0.105, 0.035, 0.1), vec3(0.03, 0.034, 0.024)) - 0.006, 11.0);
  // the sheath on the back (the sword, the shield and the bow are the gear: on the back or in hand)
  r = hU(r, sdCapsule(q, vec3(-0.15, -0.14, -0.175), vec3(0.1, 0.34, -0.175), 0.028), 9.0);
  r = gearWeapon(p, u_hero_gear[0], u_hero_gear[1], u_hero_gear[2], r);
  r = gearShield(p, u_hero_gear[3], u_hero_gear[4], u_hero_gear[5], r);
  r = gearBow(p, u_hero_gear[6], u_hero_gear[7], u_hero_gear[8], u_hero_j[8], r);

  // head: face, hair, cap, ears (head frame)
  if (length(p - hd) - HERO_HEAD_REACH < r.x) {
    vec3 h = (p - hd) * u_hero_head;
    vec3 ha = vec3(abs(h.x), h.yz);
    // (under a hood or a coif the ears are hidden, under Duskplate's closed helm the whole head; models 4–11 show the
    // face and hair)
    if (am < 2.5 || am > 3.5) {
      // the skull over a jaw tapering to the chin, a brow ledge, a straight nose; bare, small rounded ears
      float skin = smin(length(h - vec3(0.0, 0.005, -0.005)) - 0.108, sdLimb(h, vec3(0.0, -0.025, 0.02), vec3(0.0, -0.098, 0.068), 0.078, 0.026), 0.035);
      skin = smin(skin, sdCapsule(ha, vec3(0.02, 0.037, 0.097), vec3(0.062, 0.033, 0.086), 0.012), 0.012);
      skin = min(skin, sdLimb(h, vec3(0.0, 0.0, 0.102), vec3(0.0, -0.022, 0.112), 0.009, 0.011));
      if (am < 0.5) skin = min(skin, sdLimb(ha, vec3(0.104, 0.0, -0.01), vec3(0.11, 0.022, -0.022), 0.022, 0.016));
      r = hU(r, skin, 0.0);
    }
    if (am < 1.5 || am > 3.5) {
      float hair;
      if (am > 0.5 && (am < 1.5 || abs(am - 9.0) < 0.5)) {
        // under a hood (Emberhide, Shadowveil): the close crop, which stays inside it
        hair = max(length(h - vec3(0.0, 0.02, -0.02)) - 0.121, -sdBox3(h - vec3(0.0, -0.075, 0.1), vec3(0.09, 0.1, 0.09)));
        hair = min(hair, sdCapsule(h, vec3(-0.055, 0.035, 0.1), vec3(0.055, 0.035, 0.1), 0.026));
      } else if (am < 0.5) {
        // bare: loose to the shoulders, a fringe swept aside off the brow (as gpu/hero.wgsl.ts)
        hair = smin(length(h - vec3(0.0, 0.022, -0.022)) - 0.122, sdLimb(h, vec3(0.0, 0.0, -0.065), vec3(0.0, -0.13, -0.085), 0.11, 0.06), 0.04);
        hair = smin(hair, sdLimb(ha, vec3(0.085, 0.0, -0.035), vec3(0.095, -0.14, -0.05), 0.04, 0.025), 0.03);
        hair = min(hair, sdLimb(ha, vec3(0.025, 0.11, 0.09), vec3(0.085, 0.075, 0.095), 0.022, 0.01));
        hair = max(hair, -(sdBox3(h - vec3(0.0, -0.06, 0.12), vec3(0.07, 0.09, 0.09)) - 0.03));
      } else {
        // swept back from a high hairline: a shell over the skull, a crown rising off the brow and sweeping to the back,
        // a lock back over each temple, points swept back and at the nape, the face cut round
        hair = smin(length(h - vec3(0.0, 0.022, -0.022)) - 0.122, sdLimb(h, vec3(0.0, 0.098, 0.03), vec3(0.0, 0.075, -0.125), 0.056, 0.048), 0.03);
        hair = min(hair, sdLimb(ha, vec3(0.055, 0.08, 0.05), vec3(0.105, 0.045, -0.095), 0.028, 0.012));
        hair = min(hair, sdLimb(ha, vec3(0.035, 0.09, -0.08), vec3(0.06, 0.06, -0.2), 0.036, 0.004));
        hair = min(hair, sdLimb(ha, vec3(0.04, 0.0, -0.115), vec3(0.058, -0.095, -0.125), 0.034, 0.006));
        hair = max(hair, -(sdBox3(h - vec3(0.0, -0.06, 0.12), vec3(0.07, 0.09, 0.09)) - 0.03));
      }
      hair = min(hair, sdLimb(ha, vec3(0.09, 0.03, 0.06), vec3(0.1, -0.05, 0.055), 0.02, 0.006));
      r = hU(r, hair, 3.0);
    }
    if (am > 0.5) r = heroHelm(h, ha, am, r);
  }
  if (length(p - u_hero_j[4]) - 0.33 < r.x) r = heroArm(p, u_hero_j[3], u_hero_j[4], u_hero_j[5], 12.0, r);
  if (length(p - u_hero_j[7]) - 0.33 < r.x) r = heroArm(p, u_hero_j[6], u_hero_j[7], u_hero_j[8], 13.0, r);
  if (length(p - u_hero_j[10]) - 0.62 < r.x) r = heroLeg(p, u_hero_j[9], u_hero_j[10], u_hero_j[11], u_hero_j[12], 14.0, r);
  if (length(p - u_hero_j[14]) - 0.62 < r.x) r = heroLeg(p, u_hero_j[13], u_hero_j[14], u_hero_j[15], u_hero_j[16], 15.0, r);
  // paraglider: a dome-shell canopy in the (level) facing frame, two lines
  float g = u_hero_misc.x;
  if (g > 0.01 && length(p - u_hero_j[17]) - HERO_GLIDER_REACH * g < r.x) {
    vec3 c = u_hero_j[17];
    vec3 right = vec3(u_hero_misc.w, 0.0, -u_hero_misc.z);
    vec3 v = (p - c) / g;
    vec3 cq = vec3(dot(v, right), v.y, v.x * u_hero_misc.z + v.z * u_hero_misc.w);
    // dome shell (radius 1.6, crown 0.25 above the joint) cut to an elliptic
    // wing planform, 2.1 m span × 0.9 m chord
    float shell = abs(length(cq - vec3(0.0, -1.35, 0.0)) - 1.6) - 0.014;
    float wing = (length(cq.xz / vec2(1.05, 0.45)) - 1.0) * 0.45;
    r = hU(r, max(shell, max(wing, -cq.y - 0.3)) * g, 10.0);
    r = hU(r, min(sdCapsule(p, u_hero_j[5], c + g * (vec3(0.0, -0.1, 0.0) - 0.42 * right), 0.009),
                  sdCapsule(p, u_hero_j[8], c + g * (vec3(0.0, -0.1, 0.0) + 0.42 * right), 0.009)), 11.0);
  }
  return r;
}

// Sphere-trace the camera ray (origin 0, camera-relative) inside the bounds.
float heroTrace(vec3 rd) {
  vec3 c = u_hero_bound.xyz;
  float b = dot(c, rd);
  float h = b * b - dot(c, c) + u_hero_bound.w * u_hero_bound.w;
  if (h < 0.0) return -1.0;
  h = sqrt(h);
  float t = max(b - h, 0.0), t1 = b + h;
  if (t1 < 0.0) return -1.0;
  for (int i = 0; i < HERO_STEPS; i++) {
    float d = heroMap(rd * t).x;
    if (d < max(0.0015, 0.4 * t * u_footprint)) return t;
    t += d * 0.9;
    if (t > t1) break;
  }
  return -1.0;
}

// Soft shadow the hero casts on a camera-relative point (itself included).
float heroShadow(vec3 pr) {
  vec3 oc = pr - u_hero_bound.xyz;
  float b = dot(oc, SUN);
  float c = dot(oc, oc) - u_hero_bound.w * u_hero_bound.w;
  float h = b * b - c;
  if (h < 0.0 || (b > 0.0 && c > 0.0)) return 1.0;
  h = sqrt(h);
  float s = max(-b - h, 0.02), s1 = -b + h;
  float res = 1.0;
  for (int k = 0; k < 24; k++) {
    float d = heroMap(pr + SUN * s).x;
    res = min(res, 8.0 * d / s);
    if (res < 0.02) return 0.0;
    s += clamp(d, 0.02, 0.25);
    if (s > s1) break;
  }
  return clamp(res, 0.0, 1.0);
}

// Ambient contact darkening on the ground around the hero's legs.
float heroContactAO(vec3 pr) {
  float d = sdCapsule(pr, u_hero_j[0], 0.5 * (u_hero_j[11] + u_hero_j[15]), 0.18);
  return 1.0 - 0.5 * exp(-18.0 * d * max(d, 0.0) - 2.0 * max(-d, 0.0));
}

// Models 4–11's stuff, rgb and specular (as gpu/hero.wgsl.ts costumeAlbedo).
vec4 costumeAlbedo(int id, vec3 q, float m) {
  vec4 mn = vec4(0.015, 0.025, 0.06, 0.9), tr = vec4(HC_STEEL * 0.5, 0.9), pl = vec4(0.02, 0.03, 0.07, 0.9), un = vec4(0.03, 0.035, 0.05, 0.5);
  vec4 cp = mn;
  if (m < 4.5) { mn = vec4(0.6, 0.6, 0.58, 0.8); tr = vec4(HC_GOLD, 1.0); pl = mn; un = vec4(0.04, 0.04, 0.05, 0.4); cp = vec4(0.05, 0.3, 0.3, 0.0); }
  else if (m < 5.5) { mn = vec4(0.12, 0.13, 0.16, 0.8); tr = vec4(0.03, 0.06, 0.2, 0.6); pl = mn; un = tr; cp = vec4(0.03, 0.06, 0.2, 0.0); }
  else if (m < 6.5) { mn = vec4(0.17, 0.13, 0.09, 0.15); tr = vec4(0.08, 0.16, 0.03, 0.0); pl = vec4(0.15, 0.12, 0.085, 0.15); un = vec4(0.07, 0.045, 0.025, 0.0); cp = pl; }
  else if (m < 7.5) { mn = vec4(0.04, 0.22, 0.2, 0.6); tr = vec4(0.4, 0.32, 0.15, 0.8); pl = vec4(0.03, 0.15, 0.17, 0.3); un = vec4(0.03, 0.1, 0.12, 0.1); cp = vec4(0.1, 0.35, 0.4, 0.0); }
  else if (m < 8.5) { mn = vec4(0.5, 0.47, 0.38, 0.0); tr = vec4(0.55, 0.45, 0.2, 0.8); pl = vec4(0.22, 0.14, 0.07, 0.1); un = vec4(0.25, 0.28, 0.32, 0.0); cp = vec4(0.36, 0.48, 0.6, 0.0); }
  else if (m < 9.5) { mn = vec4(0.04, 0.02, 0.06, 0.2); tr = vec4(0.15, 0.05, 0.25, 0.4); pl = mn; un = vec4(0.03, 0.015, 0.04, 0.0); cp = vec4(0.08, 0.03, 0.14, 0.0); }
  else if (m < 10.5) { mn = vec4(0.62, 0.58, 0.48, 0.3); tr = vec4(HC_GOLD, 1.0); pl = tr; un = vec4(0.6, 0.56, 0.47, 0.0); cp = un; }
  if (id == 21) return tr;
  if (id == 23) return vec4(0.05, 0.05, 0.05, 0.0);
  if (id == 25) return un;
  float n = sin(q.x * 37.0 + q.y * 23.0) * sin(q.z * 41.0 - q.y * 19.0);
  if (id == 24) return m > 5.5 && m < 6.5 ? vec4(pl.rgb * (0.85 + 0.15 * n), pl.a) : pl;
  if (id == 26) {
    if (q.z < -0.15 || (m > 7.5 && m < 9.5)) {
      bool hem = (m > 7.5 && m < 8.5 && (q.y < -0.45 || (q.y < 0.14 && q.z > -0.15))) || (m > 6.5 && m < 7.5 && q.y < -0.02 + 0.015 * sin(q.x * 60.0));
      return hem ? (m < 7.5 ? vec4(0.6, 0.75, 0.8, 0.0) : mn) : cp;
    }
    vec3 s = ((q.x > 0.0 ? u_hero_j[6] : u_hero_j[3]) - u_hero_j[0]) * u_hero_torso;
    float by = (q.y - s.y) / armorPauldron(m);
    float e = by + 0.015, e2 = by + 0.06, e3 = by + 0.11;
    return (e > 0.0 && e < 0.01) || (e2 > 0.0 && e2 < 0.01) || (e3 > 0.0 && e3 < 0.01) ? tr : pl;
  }
  if (id == 20) {
    if (m < 4.5 || (m > 9.5 && m < 10.5)) return abs(fract(q.y * 8.0) - 0.5) > 0.46 ? tr : mn;
    if (m < 5.5) return fract((q.y + abs(q.x)) * 9.0) < 0.2 ? tr : mn;
    if (m < 6.5) return n > 0.55 ? tr : vec4(mn.rgb * (0.85 + 0.15 * n), mn.a);
    if (m < 7.5) return vec4(mn.rgb * (0.7 + 0.3 * fract(q.y * 40.0 + 0.25 * sin(q.x * 60.0))), mn.a);
    if (m > 10.5) return abs(fract(q.y * 14.0) - 0.5) > 0.44 ? tr : mn;
  }
  return mn;
}
// The armor's glow (id 23) by its model (as gpu/hero.wgsl.ts armorGlow).
vec3 armorGlow(float m) {
  if (m < 1.5) return HC_EMBER * (0.8 + 0.2 * sin(u_time * 3.0));
  if (m < 3.5) return HC_DUSK;
  if (m < 4.5) return vec3(0.3, 1.4, 1.3);
  if (m < 5.5) return vec3(0.5, 0.9, 2.0) * (fract(sin(floor(u_time * 14.0)) * 43758.5) > 0.2 ? 1.0 : 0.7);
  if (m < 7.5) return vec3(0.3, 1.1, 1.3);
  if (m < 9.5) return vec3(1.2, 0.35, 1.5);
  if (m < 10.5) return vec3(1.3, 0.95, 0.35) * 0.8;
  return vec3(0.2, 1.2, 1.0);
}

// The costume's materials (ids 20, 21, 23–26) under u_hero_armor = ARMOR_MODEL (as gpu/hero.wgsl.ts armorAlbedo).
vec3 armorAlbedo(int id, vec3 pr, out float spec) {
  float m = u_hero_armor;
  vec3 q = (pr - u_hero_j[0]) * u_hero_torso;
  if (m > 3.5) { vec4 c = costumeAlbedo(id, q, m); spec = c.a; return c.rgb; }
  if (id == 26) {
    // the pauldrons' plates, a band along the lower edge of each
    vec3 s = ((q.x > 0.0 ? u_hero_j[6] : u_hero_j[3]) - u_hero_j[0]) * u_hero_torso;
    float by = (q.y - s.y) / armorPauldron(m);
    float e = by + 0.015, e2 = by + 0.06, e3 = by + 0.11;
    bool edge = (e > 0.0 && e < 0.01) || (e2 > 0.0 && e2 < 0.01) || (e3 > 0.0 && e3 < 0.01);
    if (m > 2.5) { spec = edge ? 1.0 : 0.9; return edge ? HC_GOLD : HC_BLACK; }
    spec = 1.0;
    return HC_STEEL * (edge ? 0.5 : 1.0);
  }
  if (m < 1.5) {
    if (id == 21) { spec = 0.3; return HC_BONE; }
    if (id == 23) { spec = 0.6; return vec3(0.3, 0.06, 0.01); }
    if (id == 24) { spec = 0.0; return HC_FUR * (0.85 + 0.15 * sin(q.x * 160.0 + q.z * 90.0)); }
    if (id == 25) {
      // the nearer shin, wrapped from below the knee to the boot's fur
      vec3 a = u_hero_j[10], b = u_hero_j[11];
      if (sdCapsule(pr, u_hero_j[14], u_hero_j[15], 0.0) < sdCapsule(pr, a, b, 0.0)) { a = u_hero_j[14]; b = u_hero_j[15]; }
      vec3 ab = b - a;
      float t = dot(pr - a, ab) / dot(ab, ab);
      spec = 0.0;
      if (t > 0.04 && t < 0.58 && sdCapsule(pr, a, b, 0.0) < 0.09) {
        return abs(fract(t * 12.3) - 0.5) > 0.38 ? HC_HIDE_D : HC_HIDE * 0.85;
      }
      return HC_HIDE_D;
    }
    if (q.z > 0.12 && abs(q.x) < 0.03 && q.y > -0.05 && q.y < 0.33) {
      float s = (2.0 * fract(q.y * 12.0) - 1.0) * 0.025;
      if (min(abs(q.x - s), abs(q.x + s)) < 0.005) { spec = 0.3; return HC_BONE; }
    }
    spec = 0.05;
    return HC_RUST * (0.85 + 0.15 * sin(q.x * 37.0 + q.y * 23.0) * sin(q.z * 41.0 - q.y * 19.0));
  }
  if (m < 2.5) {
    if (id == 20) { spec = 0.8; return HC_STEEL * (fract(q.y * 55.0) < 0.5 ? 0.6 : 0.42); }
    if (id == 21) {
      bool edge = q.y < 0.4 && (abs(q.x) > 0.085 || q.y < -0.365);
      bool crs = q.z > 0.0 && ((abs(q.x) < 0.012 && q.y > 0.1 && q.y < 0.3) || (abs(q.y - 0.22) < 0.012 && abs(q.x) < 0.055));
      spec = 0.1;
      return edge || crs ? HC_WHITE : HC_ICE;
    }
    if (id == 24) { spec = 1.0; return HC_STEEL; }
    spec = 0.7;
    return HC_STEEL * 0.4;
  }
  if (id == 20) {
    bool gold = (q.y > 0.3 && length(q.xz) < 0.09) || q.y < -0.115 || (q.y < 0.0 && abs(fract(q.y * 22.0) - 0.5) > 0.45);
    spec = gold ? 1.0 : 0.9;
    return gold ? HC_GOLD : HC_BLACK;
  }
  if (id == 21) { spec = 1.0; return HC_GOLD; }
  if (id == 23) { spec = 0.0; return vec3(0.05, 0.03, 0.01); }
  if (id == 24) {
    // a gold band round the visor slit
    vec3 h = (pr - u_hero_j[2]) * u_hero_head;
    bool band = abs(h.y - 0.012) < 0.022 && h.z > 0.08 && abs(h.x) < 0.09;
    spec = band ? 1.0 : 0.9;
    return band ? HC_GOLD : HC_BLACK;
  }
  spec = 0.7;
  return HC_STEEL * 0.3;
}

// The plain tunic's woven band (as gpu/outfit.wgsl.ts's band and its mean).
vec3 leafBandMean(vec3 dress) { return 0.22 * HC_GOLD + 0.78 * mix(dress * 0.45, HC_CREAM, 0.3); }
vec3 leafBand(vec3 dress, float s, float t, float fade) {
  vec3 c = dress * 0.45;
  if (t < 0.11 || t > 0.89) c = HC_GOLD;
  else {
    float y = t - 0.5, k = floor(s / 0.9), sd = fract(k * 0.5) > 0.25 ? -1.0 : 1.0;
    vec2 p = vec2(s - (k + 0.5) * 0.9, y - sd * 0.145);
    vec2 q = vec2(0.9 * p.x + 0.44 * sd * p.y, 0.9 * p.y - 0.44 * sd * p.x);
    float lx = q.x / 0.31;
    if ((abs(lx) < 1.0 && abs(q.y) < 0.12 * (1.0 - lx * lx) && abs(q.y) > 0.016) || abs(y) < 0.022) c = HC_CREAM;
  }
  return mix(c, leafBandMean(dress), fade);
}

vec3 heroAlbedo(int id, vec3 pr, out float spec) {
  spec = 0.0;
  if (id == 0) {
    vec3 h = (pr - u_hero_j[2]) * u_hero_head;
    vec2 e = vec2(abs(h.x) - 0.04, (h.y + 0.004) * 0.75);
    if (h.z > 0.07 && dot(e, e) < 0.017 * 0.017) { spec = 0.5; return HC_EYE; }
    // brows slanting down toward the nose
    float bx = abs(h.x) - 0.042;
    if (h.z > 0.08 && abs(bx) < 0.024 && abs(h.y - 0.036 - 0.25 * bx) < 0.0055) return HC_SKIN * 0.45;
    // the undershirt's collar round the base of the neck (clear of the head: not the jaw's underside)
    vec3 q = (pr - u_hero_j[0]) * u_hero_torso;
    if (u_hero_armor < 0.5 && q.y < 0.475 && length(q.xz) < 0.08 && length(h) > 0.13) return HC_CREAM;
    return HC_SKIN;
  }
  if (id == 1) {
    // the tunic: to the knee, its woven band at the hem, split up the front from the belt (as gpu/hero.wgsl.ts)
    vec3 q = (pr - u_hero_j[0]) * u_hero_torso;
    if (u_hero_armor > 0.5) return u_hero_dress;
    if (q.y > 0.07 && abs(dot(q.xy, vec2(0.858, -0.515)) + 0.139) < 0.021) {
      // a leather strap from one shoulder to the other hip (it carries the sheath), a gold buckle on the chest
      if (q.z > 0.0 && abs(q.x) < 0.018 && abs(q.y - 0.27) < 0.022) { spec = 1.0; return HC_GOLD; }
      return HC_LEATHER;
    }
    if (q.y < -0.346) {
      float a = atan(q.x, q.z + 0.01) * (0.132 + 0.08 * (0.06 - q.y) / 0.375);
      return leafBand(u_hero_dress, a / 0.064, (q.y + 0.346) / -0.064, smoothstep(3.0, 9.0, length(pr)));
    }
    if (q.z > 0.0 && q.y < 0.04 && abs(q.x) < 0.004 + 0.006 * clamp(-q.y / 0.41, 0.0, 1.0)) return u_hero_dress * 0.35;
    return u_hero_dress;
  }
  // a sleeve's woven band, seen whole
  if (id == 2) return leafBandMean(u_hero_dress);
  if (id == 3) {
    // strands, running front to back
    vec3 h = (pr - u_hero_j[2]) * u_hero_head;
    return HC_HAIR * (0.78 + 0.22 * sin(160.0 * h.x + 80.0 * h.y));
  }
  if (id == 4) return HC_LEATHER;
  if (id == 5) return HC_CREAM;
  if (id == 6) { spec = 1.0; return HC_GOLD; }
  if (id == 7) {
    // shield face (its frame from the gear), by model: the Sunward Bulwark's silver rim, Triforce and red
    // chevron crest; planks and iron straps (wooden), a leather face in a steel rim with a boss
    // (Wayfarer's), dull steel (stewpot lid), hide and bone (Bonehide)
    vec3 v = pr - u_hero_gear[3].xyz;
    vec2 s = vec2(dot(v, u_hero_gear[4].xyz), dot(v, u_hero_gear[5].xyz));
    float m = u_hero_gear[3].w;
    float e = heroShieldEdge(s, m);
    if (m > 1.5) {
      float rr = length(s);
      if (m < 2.5) {
        if (e > -0.02 || abs(abs(s.y) - 0.12) < 0.022) { spec = 0.6; return HC_IRON; }
        return abs(fract((s.x + 0.27) / 0.108) - 0.5) > 0.455 ? HC_PLANK_D : HC_PLANK;
      }
      if (m < 3.5) {
        if (e > -0.025 || rr < 0.065) { spec = 0.8; return HC_STEEL; }
        if (abs(rr - 0.19) < 0.008) return HC_PLANK_D;
        return HC_TRAV;
      }
      if (m < 4.5) {
        if (rr < 0.04) { spec = 1.0; return HC_STEEL; }
        if (e > -0.02) { spec = 0.9; return HC_STEEL; }
        if (abs(rr - 0.135) < 0.006) { spec = 0.5; return HC_IRON; }
        spec = 0.7;
        return HC_LID;
      }
      if (e > -0.025 || abs(s.x) < 0.018) { spec = 0.3; return HC_BONE; }
      if (abs(fract(s.y * 7.5) - 0.5) > 0.42) return HC_PLANK_D;
      return HC_HIDE;
    }
    if (e > -0.022) { spec = 0.8; return HC_SILVER; }
    float tri = min(sdTri(s - vec2(0.0, 0.08), 0.034),
                    min(sdTri(s - vec2(-0.034, 0.021), 0.034), sdTri(s - vec2(0.034, 0.021), 0.034)));
    if (tri < 0.0) { spec = 0.9; return HC_GOLD; }
    if (abs(s.y + 0.1 + 0.55 * abs(s.x)) < 0.018 && abs(s.x) < 0.14) return HC_RED;
    return HC_SHIELD;
  }
  if (id == 16) { spec = 1.0; return HC_STEEL; }
  if (id == 17) return HC_CLUB;
  if (id == 18) { spec = 0.3; return HC_BONE; }
  if (id == 19) {
    // the bow's wood by model (as gpu/hero.wgsl.ts bowAlbedo)
    float m = u_hero_gear[6].w;
    if (m < 1.5) { spec = 0.25; return HC_BOW; }
    float along = abs(dot(pr - u_hero_gear[6].xyz, u_hero_gear[7].xyz));
    bool tip = along > GEAR_BOW_HALF - 0.12;
    if (m < 2.5) { spec = tip ? 0.3 : 0.1; return tip ? HC_BONE : vec3(0.19, 0.12, 0.065); }
    if (tip) { spec = 1.0; return HC_STEEL; }
    if (along < 0.09) { spec = 0.9; return HC_GOLD; }
    spec = 0.5;
    return vec3(0.04, 0.022, 0.016);
  }
  if (id == 20 || id == 21 || (id >= 23 && id <= 26)) return armorAlbedo(id, pr, spec);
  if (id == 22) return HC_FLETCH;
  if (id == 8) return HC_HILT;
  if (id == 9) return HC_SHEATH;
  if (id == 10) {
    vec3 v = pr - u_hero_j[17];
    float x = (v.x * u_hero_misc.w - v.z * u_hero_misc.z) / max(u_hero_misc.x, 0.05);
    return fract(x * 2.2 + 0.5) < 0.18 ? HC_GLIDER2 : HC_GLIDER;
  }
  if (id == 11) return HC_WOOD;
  // forearms 12/13 (cream cuff → leather bracer, a wood strap round it), legs 14/15 (charcoal trousers → boot with a
  // wood cuff, the thigh clamped to the knee).
  // Constant indices only: a dynamic u_hero_j[i] made ANGLE/Metal copy the
  // array and cost the whole program 8 % (bench, Apple M1).
  vec3 a = u_hero_j[14], b = u_hero_j[15];
  if (id == 12) { a = u_hero_j[4]; b = u_hero_j[5]; }
  else if (id == 13) { a = u_hero_j[7]; b = u_hero_j[8]; }
  else if (id == 14) { a = u_hero_j[10]; b = u_hero_j[11]; }
  vec3 ab = b - a;
  float t = clamp(dot(pr - a, ab) / dot(ab, ab), 0.0, 1.0);
  bool leg = id >= 14;
  if (abs(t - (leg ? 0.315 : 0.66)) < (leg ? 0.045 : 0.04)) return HC_WOOD;
  return t > (leg ? 0.3 : 0.42) ? HC_LEATHER : (leg ? HC_IRON : HC_CREAM);
}

// Tetrahedral-difference normal at a camera-relative hero point.
vec3 heroNormal(vec3 pr, float tH) {
  float e = max(0.001, 0.3 * tH * u_footprint);
  vec3 n = vec3(0.0);
  // (a bound the compiler cannot see through, so heroMap is not inlined once per tap: unrolled, the costumes made the
  // shader big enough to lose the context on ANGLE/Metal)
  int taps = 4 + int(min(u_time, 0.0));
  for (int i = 0; i < taps; i++) {
    vec3 k = 2.0 * vec3(float(((i + 3) >> 1) & 1), float((i >> 1) & 1), float(i & 1)) - 1.0;
    n += k * heroMap(pr + k * e).x;
  }
  return normalize(n);
}

// sh: sun visibility (terrain soft shadow × the hero's own shadow).
vec3 heroShade(vec3 rd, float tH, vec3 n, float sh) {
  vec3 pr = rd * tH;
  float spec;
  int id = int(heroMap(pr).y + 0.5);
  vec3 alb = heroAlbedo(id, pr, spec);
  float ndl = dot(n, SUN);
  float occ = 0.0;
  for (int i = 1; i <= 3 + int(min(u_time, 0.0)); i++) {
    float hp = 0.04 * float(i);
    occ += (hp - heroMap(pr + n * hp).x) / float(i);
  }
  float ao = clamp(1.0 - 3.0 * occ, 0.25, 1.0) * (0.55 + 0.45 * smoothstep(0.0, 0.8, pr.y - u_hero_misc.y));
  // Soft two-tone terminator, sky fill, warm ground bounce, sky rim.
  float lit = smoothstep(0.0, 0.25, ndl) * 0.7 + max(ndl, 0.0) * 0.3;
  vec3 col = alb * (SUN_COL * 0.85 * lit * sh
    + SKY_TINT * (0.38 + 0.3 * n.y) * ao
    + vec3(0.10, 0.085, 0.05) * max(-n.y, 0.0) * ao);
  float rim = 1.0 - max(dot(n, -rd), 0.0);
  col += SKY_HOR * 0.18 * rim * rim * rim * ao;
  if (spec > 0.0) {
    float sp = max(dot(n, normalize(SUN - rd)), 0.0);
    sp *= sp; sp *= sp; sp *= sp; sp *= sp; sp *= sp;
    col += SUN_COL * (0.5 * spec * sp * sh);
  }
  // a charged blade glows
  if (id == 16) col += HC_GLOW * u_hero_gear[1].w;
  if (id == 23) col += armorGlow(u_hero_armor);
  return applyFog(col, tH, u_cam_pos.y + pr.y, rd);
}
#endif // HERO

// ---------------------------------------------------------------------------
// §16/§26 — Lipschitz-corrected march + bisection + water plane
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Portals (combat/portals.ts) — the ring of src/lib/gpu/portals.wgsl.ts on an
// analytic ray–quad test, composited in display space (fixed display colours).
// ---------------------------------------------------------------------------
const float PT_HW = ${glf(PORTALS.halfWidth)}, PT_HH = ${glf(PORTALS.height * 0.5)};
const float PT_MARGIN = 1.4, PT_GLOW = 2.4, PT_RANGE = ${glf(PORTALS.viewRange)};
float ptHash(int x, int y, uint s) {
  return float(hashU((uint(x) * 0x9e3779b9u) ^ hashU(uint(y) + s))) * (1.0 / 4294967296.0);
}
float ptNoise(float u, float v, int n, uint s) {
  float iu = floor(u), iv = floor(v);
  vec2 f = vec2(u - iu, v - iv);
  vec2 w = f * f * (3.0 - 2.0 * f);
  int x0 = min(int(iu - float(n) * floor(iu / float(n))), n - 1); // (float modulo: GLSL ES % on negative ints is undefined)
  int x1 = (x0 + 1) % n;
  int y0 = int(iv);
  float a = mix(ptHash(x0, y0, s), ptHash(x1, y0, s), w.x);
  float b = mix(ptHash(x0, y0 + 1, s), ptHash(x1, y0 + 1, s), w.x);
  return mix(a, b, w.y);
}
float ptPhase(uint s, uint k) { return float(hashU(s ^ (k * 0x68e31da4u))) * (6.2831853 / 4294967296.0); }
vec3 ptCol(int k, bool rift) {
  if (k == 0) return rift ? vec3(0.04, 0.10, 0.50) : vec3(0.55, 0.16, 1.0);
  if (k == 1) return rift ? vec3(0.06, 0.70, 0.68) : vec3(0.20, 0.36, 1.0);
  return rift ? vec3(0.30, 0.95, 0.90) : vec3(1.0, 0.30, 0.76);
}
// The ring at lp (m from the frame's centre: across, up), premultiplied (rgb, coverage).
vec4 portalRing(vec2 lp, uint s, bool rift, bool linked, float fade) {
  float t = u_time;
  vec3 c0 = ptCol(0, rift), c1 = ptCol(1, rift), c2 = ptCol(2, rift);
  vec2 e = lp / vec2(PT_HW, PT_HH);
  float r = length(e);
  float a = atan(e.y, e.x + 1e-6);
  float a01 = a * (1.0 / 6.2831853) + 0.5;
  float R = 1.0 + 0.085 * sin(2.0 * a + ptPhase(s, 1u)) + 0.06 * sin(3.0 * a + ptPhase(s, 2u))
    + 0.04 * sin(5.0 * a + ptPhase(s, 3u) + 0.5 * t) + 0.025 * sin(8.0 * a + ptPhase(s, 4u) - 0.8 * t);
  R += 0.07 * (ptNoise(a01 * 26.0, t * 0.9, 26, s ^ 0x2au) - 0.5);
  float d = r - R;
  float up = max(e.y / max(r, 1e-3), 0.0);
  float k = ptNoise(a01 * 6.0, t * 0.35, 6, s ^ 0x0bu);
  vec3 col = mix(mix(c0, c1, smoothstep(0.25, 0.5, k)), c2, smoothstep(0.55, 0.8, k));
  float flen = (0.24 + 0.3 * ptNoise(a01 * 11.0, t * 0.8, 11, s ^ 0x71u)) * (1.0 + 0.8 * up);
  float n1 = ptNoise(a01 * 36.0, d * 7.0 - t * 3.4, 36, s);
  float n2 = ptNoise(a01 * 17.0, d * 3.5 - t * 2.2, 17, s ^ 0x33u);
  float x = max(d, 0.0) / flen;
  float flame = smoothstep(0.0, 0.35, 0.55 * n1 + 0.65 * n2 - 0.8 * x) * smoothstep(-0.08, 0.0, d)
    * (1.0 - smoothstep(0.8, 1.0, max(abs(lp.x) / (PT_HW * PT_MARGIN), abs(lp.y) / (PT_HH * PT_MARGIN))));
  float core = exp(-abs(d) * 26.0);
  vec3 add = col * flame * 1.15 + mix(col, vec3(1.0, 0.92, 1.0), 0.45) * core * 1.2;
  for (int l = 0; l < 2; l++) {
    float cells = 30.0 + 14.0 * float(l);
    float cell = floor(a01 * cells);
    float h = ptHash(int(cell), l, s ^ 0x51u);
    float life = fract(t * (0.45 + 0.35 * h) + h * 7.0);
    float sa = ((cell + 0.5 + 0.3 * (h - 0.5)) / cells - 0.5) * 6.2831853;
    vec2 sp = vec2(cos(sa), sin(sa)) * (R + 0.05 + life * (0.5 + 0.4 * h)) * vec2(PT_HW, PT_HH);
    vec2 dd = lp - sp;
    add += mix(c2, vec3(1.0), 0.5) * (step(0.45, h) * (1.0 - life) * 1.6 * exp(-dot(dd, dd) * 900.0));
  }
  float inside = 1.0 - smoothstep(-0.03, 0.02, d);
  float twist = 0.55 / (r + 0.25) - t * ((s & 1u) == 1u ? -0.22 : 0.22);
  float sw = ptNoise((a01 + twist) * 9.0, r * 3.0 - t * 0.6, 9, s ^ 0x99u);
  float arms = pow(0.5 + 0.5 * sin(6.2831853 * ((a01 + twist) * 3.0) + 5.0 * r), 3.0);
  vec3 deep = (rift ? vec3(0.0, 0.01, 0.025) : vec3(0.012, 0.0, 0.03)) + c0 * (0.14 * arms * sw) + c1 * (0.45 * exp(d * 7.0));
  if (linked) deep = deep * 1.8 + c2 * 0.06;
  return vec4((deep * inside + add) * fade, inside * fade);
}
// The portals over the display colour: rings nearer than tFront (the scene's
// hit, m), and their glow pooled on the ground point pg (chunk-local) when ground.
vec3 drawPortals(vec3 disp, vec3 ro, vec3 rd, float tFront, bool ground, vec3 pg) {
  for (int k = 0; k < 4; k++) {
    if (k >= u_portal_n) break;
    vec4 A = u_portal_a[k], B = u_portal_b[k];
    uint s = u_portal_s[k];
    bool rift = B.x > 0.5;
    if (ground) {
      float gr = length(pg.xz - A.xz) / PT_GLOW;
      if (gr < 1.0 && abs(pg.y - A.y) < 1.5) {
        float m = exp(-6.0 * gr * gr) * (1.0 - smoothstep(0.75, 1.0, gr)) * (0.85 + 0.15 * sin(u_time * 6.1 + float(s & 63u)));
        disp += mix(ptCol(1, rift), ptCol(0, rift), gr) * (m * 0.5 * B.z);
      }
    }
    vec3 nrm = vec3(sin(A.w), 0.0, cos(A.w));
    float den = dot(rd, nrm);
    if (abs(den) < 1e-4) continue;
    vec3 C = A.xyz + vec3(0.0, PT_HH, 0.0);
    float tp = dot(C - ro, nrm) / den;
    if (tp <= 0.0 || tp >= tFront) continue;
    vec3 q = ro + rd * tp - C;
    vec2 lp = vec2(dot(q, vec3(cos(A.w), 0.0, -sin(A.w))), q.y);
    if (abs(lp.x) > PT_HW * PT_MARGIN || abs(lp.y) > PT_HH * PT_MARGIN) continue;
    // shortcut: composited in list order, not depth order; overlapping portals (a linked pair seen edge-on) may sort wrong
    vec4 ring = portalRing(lp, s, rift, B.y > 0.5, B.z * (1.0 - smoothstep(0.8 * PT_RANGE, PT_RANGE, tp)));
    disp = disp * (1.0 - ring.a) + ring.rgb;
  }
  return disp;
}

void main() {
  vec2 ndc = (gl_FragCoord.xy / u_res) * 2.0 - 1.0;
  float aspect = u_res.x / u_res.y;
  vec3 dirView = vec3(ndc.x * aspect * u_tan_half, ndc.y * u_tan_half, 1.0);
  vec3 rd = normalize(u_basis * dirView);
  vec3 ro = u_cam_pos;

  // Underwater camera (below the water under it: the sea, a lake, a river's pool): cheap depth fog.
  float camWater = landSurface(ro.xz + u_chunk_origin, 0.0, u_seed).y;
  if (ro.y < camWater && u_void_mode == 0) {
    vec3 deep = vec3(0.012, 0.055, 0.075);
    fragColor = vec4(pow(deep * (0.6 + 0.4 * max(rd.y, 0.0)), vec3(1.0 / 2.2)), 1.0);
    return;
  }

  // §26 early exit: above the ceiling and climbing → pure sky
  if (ro.y > MAXH && rd.y >= 0.0 && u_void_mode == 0) {
    vec3 col = skyColor(rd);
    fragColor = vec4(pow(col, vec3(1.0 / 2.2)), 1.0);
    return;
  }

  // Hero first: its hit distance caps the terrain march.
#ifdef HERO
  float heroT = u_hero_bound.w > 0.0 ? heroTrace(rd) : -1.0;
#else
  const float heroT = -1.0;
#endif
  float tMax = heroT > 0.0 ? heroT : MAXDIST;

  // Analytical water-plane intersection distance
  float tWaterPlane = (rd.y < -1e-5 && ro.y > W_LEVEL) ? (W_LEVEL - ro.y) / rd.y : -1.0;
  bool waterChecked = false;
  float wWater = W_LEVEL;  // the water's surface where the ray meets water (the sea; a lake or river below)

  float t = START_T;
  float tPrev = t;
  float gradSq = 0.0;
  float tWater = -1.0;
  float eWater = 0.0;
  bool hit = false;
  float tHit = 0.0;

  for (int i = 0; i < 160; i++) {
    if (i >= u_march_steps) break;
    if (u_void_mode == 1) break;   // the veil's floor is a plane: no march
    vec3 p = ro + rd * t;

    if (p.y > MAXH && rd.y > 0.0) break;

    float dp = max(t * u_footprint, 1e-4);
    float e = elevation(p.xz + u_chunk_origin, dp, u_seed);

    // Analytical water plane crossing (§8): test at most ONCE when crossing plane
    if (!waterChecked && tWaterPlane > 0.0 && t >= tWaterPlane) {
      waterChecked = true;
      vec2 cw = ro.xz + rd.xz * tWaterPlane + u_chunk_origin;
      float dpw = max(tWaterPlane * u_footprint, 1e-4);
      float ew = elevation(cw, dpw, u_seed);
      if (ew < W_LEVEL - 0.25) {
        tWater = tWaterPlane;
        eWater = ew;
        break; // water is above any later terrain hit — nothing closer exists
      }
    }

    if (p.y < e) { hit = true; break; }

    // Lipschitz ‖∇E‖ via forward differences, refreshed every GRAD_CADENCE-th
    // sample (§16/§34.1) and only within GRAD_GATE clamp-lengths of the surface;
    // farther up the horizon clamp bounds the step and the 2 extra evaluations
    // are skipped.
    float clampT = t * CLAMP_SLOPE + CLAMP_BASE;   // horizon clamp (anti-tunnel)
    bool farAbove = (p.y - e) > clampT * GRAD_GATE;
    if ((i % GRAD_CADENCE) == 0) {
      if (!farAbove) {
        float eps = max(dp, GRAD_EPS_MIN);
        vec2 g = p.xz + u_chunk_origin;
        float ex = elevation(g + vec2(eps, 0.0), dp, u_seed);
        float ez = elevation(g + vec2(0.0, eps), dp, u_seed);
        float invEps = 1.0 / eps;
        float gx = (ex - e) * invEps;
        float gz = (ez - e) * invEps;
        gradSq = gx * gx + gz * gz;
      } else {
        gradSq = 0.0;
      }
    }

    tPrev = t;
    float step = max(DMIN, (p.y - e) * inversesqrt(gradSq + 1.0) * LAMBDA);
    step *= 1.0 + t * GROWTH;            // §26 adaptive growth
    // Far above the surface the gradient is not refreshed and the clamp alone
    // paces the march, so it may widen there without loosening the near cap.
    step = min(step, farAbove ? t * CLAMP_SLOPE_FAR + CLAMP_BASE : clampT);
    t += step;

    if (t > tMax) {
      // Past the hero: one last sample exactly at it resolves water or terrain
      // in front of the body, then stop. Without a hero tMax = MAXDIST.
      if (tMax >= MAXDIST || tPrev >= tMax) break;
      t = tMax;
    }
  }

  if (u_void_mode == 1 && rd.y < -1e-5) {
    float tF = (u_void_floor - ro.y) / rd.y;
    if (tF > 0.0 && tF < tMax) { hit = true; tHit = tF; }
  }
  if (hit && u_void_mode != 1) {
    // --- bisection refinement over [tPrev, t] (§16) ---
    float lo = tPrev, hi = t;
    for (int b = 0; b < BISECT; b++) {
      float tm = 0.5 * (lo + hi);
      vec3 m = ro + rd * tm;
      float gap = m.y - elevation(m.xz + u_chunk_origin, tm * u_footprint, u_seed);
      if (gap < 0.0) hi = tm; else lo = tm;
      if ((hi - lo) < BISECT_TOL) break;
    }
    tHit = 0.5 * (lo + hi);
    // Inland water (a lake, a river's pool above the sea): the ray crossed its surface before the bed.
    vec3 ph = ro + rd * tHit;
    float wl = landSurface(ph.xz + u_chunk_origin, 0.0, u_seed).y;
    if (wl > ph.y + 0.02 && rd.y < -1e-5) {
      float tW = (wl - ro.y) / rd.y;
      if (tW > 0.0 && tW < tHit) { tWater = tW; eWater = ph.y; wWater = wl; }
    }
  }

  vec3 col;
  bool heroFront = heroT > 0.0 && !hit && tWater < 0.0;
  bool terrainFront = hit && (tWater < 0.0 || tHit < tWater);
  bool waterFront = !heroFront && !terrainFront && tWater > 0.0;

  // The void grid's footprint from screen derivatives (right on slopes too); taken here, in uniform control flow.
  vec2 voidFw = u_void_mode > 0 ? fwidth((ro + rd * (terrainFront ? tHit : tWater)).xz) : vec2(0.0);

  if (heroFront || terrainFront || waterFront) {
    float tS = heroFront ? heroT : terrainFront ? tHit : tWater;
    vec3 p = ro + rd * tS;
    vec2 g = p.xz + u_chunk_origin;
    float dp = max(tS * u_footprint, 1e-4);

    // ---- surface normal ----
    vec3 n;
    float gradLenSq = 0.0;
#ifdef HERO
    if (heroFront) {
      n = heroNormal(rd * tS, tS);
    } else
#endif
    if (terrainFront && u_void_mode == 0) {
      vec2 grad2 = gradient(g, dp, dp, u_seed);   // §17: ε = pixel footprint
      gradLenSq = dot(grad2, grad2);
      float invLen = inversesqrt(gradLenSq + 1.0);
      n = vec3(-grad2.x, 1.0, -grad2.y) * invLen;
    } else {
      // ripple normal — dynamic surface, deterministic in (x, z, t)
      float r1 = vnoise(g.x / 5.5 + u_time * 0.35, g.y / 5.5 - u_time * 0.22, u_seed + 911);
      float r2 = vnoise(g.x / 9.7 - u_time * 0.20, g.y / 9.7 + u_time * 0.31, u_seed + 913);
      vec2 wr = vec2(-0.22 * r1, -0.22 * r2);
      float invWLen = inversesqrt(dot(wr, wr) + 1.0);
      n = vec3(wr.x, 1.0, wr.y) * invWLen;
    }

    // ---- sun visibility: one soft-shadow ray per pixel (§18), whatever the
    // surface, and one query of the hero's shadow; single call sites keep the
    // inlined shader small ----
    float ndl = max(dot(n, SUN), 0.0);
    float sh = 0.0;
    if ((waterFront || ndl > 0.0) && (u_void_mode == 0 || heroFront)) {
      vec3 so = heroFront ? n * 0.05 : terrainFront ? n * 0.15 : vec3(0.0, 0.15, 0.0);
      sh = u_void_mode == 0 ? softShadow(p + so, u_seed, u_footprint) : 1.0;   // in a void the hidden land casts no shadow
#ifdef HERO
      if (u_hero_bound.w > 0.0 && sh > 0.0) sh = min(sh, heroShadow(rd * tS + (heroFront ? n * 0.03 : vec3(0.0))));
#endif
    }

    if (u_void_mode > 0 && !heroFront) {
      // the void's grid on the floor, or on the land (water solid at its surface)
      col = voidGround(p.xz, voidFw, tS, rd);
    } else
#ifdef HERO
    if (heroFront) {
      col = heroShade(rd, tS, n, sh);
    } else
#endif
    if (terrainFront) {
      // ---------------- terrain shading ----------------
      float e = p.y; // bisection-converged surface hit point elevation (§16/§30)
      vec3 glow;
      float wlHere = landSurface(g, 0.0, u_seed).y;
      vec3 albedo = groundAlbedo(g, e, sqrt(gradLenSq), wlHere, u_seed, glow);

      vec3 sunTerm = albedo * SUN_COL * ndl * sh;
      vec3 ambTerm = albedo * SKY_TINT * (0.22 + 0.28 * max(n.y, 0.0));
#ifdef HERO
      if (u_hero_bound.w > 0.0) ambTerm *= heroContactAO(rd * tHit);
#endif

      col = sunTerm + ambTerm + glow;
      col = applyFog(col, tHit, p.y, rd);
    } else {
      // ---------------- water plane (§8) ----------------
      float depth = max(wWater - eWater, 0.0);
      vec3 shallow = vec3(0.110, 0.320, 0.300);
      vec3 deep    = vec3(0.016, 0.075, 0.100);
      vec3 body = mix(shallow, deep, smoothstep(1.5, 14.0, depth))
        * (0.35 + 0.65 * sh) * (0.6 + 0.4 * max(dot(n, SUN), 0.0));

      // shoreline foam band
      float foamN = vnoise(g.x / 3.1, g.y / 3.1, u_seed + 917);
      body += vec3(0.9) * (1.0 - smoothstep(0.05, 0.6, depth)) * (0.25 + 0.35 * foamN);

      vec3 refld = reflect(rd, n);
      vec3 refl = skyColor(refld);
      float f1 = 1.0 - max(dot(-rd, n), 0.0);
      float f2 = f1 * f1;
      float f4 = f2 * f2;
      float fres = 0.02 + 0.98 * (f4 * f1);

      float sdot = max(dot(refld, SUN), 0.0);
      float spec = 0.0;
      if (sdot > 0.8) {
        float sp2 = sdot * sdot;
        float sp4 = sp2 * sp2;
        float sp8 = sp4 * sp4;
        float sp16 = sp8 * sp8;
        float sp32 = sp16 * sp16;
        float sp64 = sp32 * sp32;
        float sp128 = sp64 * sp64;
        spec = (sp128 * sp64) * (sp32 * sp16) * 3.0;
      }

      col = mix(body, refl, fres) + SUN_COL * spec / 3.4;
      col = applyFog(col, tWater, wWater, rd);
    }
  } else if (u_void_mode > 0) {
    col = voidSky(rd);
  } else {
    // ---------------- sky + clouds (§20/§22) ----------------
    col = skyColor(rd);
    if (rd.y > 0.02 && ro.y < CLOUD_PLANE) {
      float tc = (CLOUD_PLANE - ro.y) / rd.y;
      vec2 cp = ro.xz + rd.xz * tc + u_chunk_origin
        + vec2(u_time * 6.0, u_time * 2.0); // slow drift
      float dpc = max(tc * u_footprint, 0.02);
      float c = fbm(cp.x * F_CLOUD, cp.y * F_CLOUD, u_seed + 501,
        CLOUD_OCT, 2.0, 0.5, dpc, F_CLOUD, ASUM_CLOUD);
      float cov = smoothstep(0.42, 0.78, 0.5 + 0.5 * c);
      float shade = 0.85 + 0.30 * (1.0 - smoothstep(0.2, 0.9, c));
      vec3 cloudCol = vec3(shade) * (0.62 + 0.38 * max(SUN.y, 0.0));
      float fade = exp(-tc * 6.0e-5) * smoothstep(0.02, 0.12, rd.y);
      col = mix(col, cloudCol, cov * fade);
    }
  }

  // output transform (gamma correction for sRGB display)
  vec3 disp = pow(max(col, 0.0), vec3(1.0 / 2.2));
  if (u_portal_n > 0) {
    float tF = heroFront ? heroT : terrainFront ? tHit : waterFront ? tWater : 1e9;
    disp = drawPortals(disp, ro, rd, tF, terrainFront || waterFront, ro + rd * tF);
  }
  fragColor = vec4(disp, 1.0);
}
`;

/**
 * The fragment shader with the third-person hero compiled in. Without the
 * define every hero function is preprocessed out and the terrain path is the
 * whole program, so first person and fly pay nothing for the hero.
 */
export function withHero(fs: string): string {
  const nl = fs.indexOf('\n');
  return `${fs.slice(0, nl + 1)}#define HERO 1\n${fs.slice(nl + 1)}`;
}

/**
 * Runtime GLSL comment/whitespace stripper, applied before handing the source
 * to the driver (~0.5 ms at startup). It does not shrink the download: the
 * bundle still ships the commented source (36 KB raw / 9.6 KB gzip); a
 * build-time strip would save 2.9 KB gzip (1.6 % of /game first-load JS).
 */
export function minifyGlsl(source: string): string {
  const lines = source.split('\n');
  const result: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('#')) {
      result.push(trimmed);
      continue;
    }
    const code = line.replace(/\/\/.*$/, '');
    if (code.trim().length > 0) {
      result.push(code);
    }
  }
  let joined = result.join('\n');
  joined = joined.replace(/\/\*[\s\S]*?\*\//g, '');
  joined = joined.replace(/[ \t]+/g, ' ');
  joined = joined.replace(/\n\s*\n/g, '\n');
  return joined.trim();
}

