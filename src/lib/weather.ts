/**
 * Deterministic region-dependent weather simulation (pure, zero-allocation with `out`).
 * ---------------------------------------------------------------------------
 * Weather is a pure function of `(seed, days, x, z, y)`:
 *   - Zero wire/server changes needed in multiplayer — every client sharing
 *     `(seed, clock.days)` experiences the exact same regional weather & fronts.
 *   - Macro spatial cells (~1.8 km) advected slowly along a seeded prevailing
 *     wind vector with Hermite border blends (~450 m transitions).
 *   - Discrete 4-hour time slots (`SLOTS_PER_DAY = 6`) with Hermite crossfades
 *     across the trailing 25% of each slot.
 *   - Full 15-biome probability table matching `biomes.ts` order, with
 *     elevation/temperature rain->snow phase shifting (except `volcanic`, which
 *     never snows), lagged deterministic `wetness` and `snowDrop`, clear-night
 *     polar `aurora`, and occasional two-phase lightning bolts in storms.
 */

import { BI, BIOMES, BIOME_COUNT } from './biomes';
import { clamp, hash01, hash3, landRegions, lastSnowLine, temperature, vnoise } from './terrainMath';

export const WEATHER_IDS = [
  'clear', 'partlyCloudy', 'overcast', 'mist', 'heatHaze', 'sunshower',
  'drizzle', 'rain', 'storm', 'snow', 'blizzard', 'sandstorm', 'ashfall',
] as const;

export type WeatherId = (typeof WEATHER_IDS)[number];
export type WeatherOverride = 'auto' | WeatherId;
export const SLOTS_PER_DAY = 6;

export interface LightningBolt {
  active: boolean;
  seed: number;
  x: number;
  y: number;
  z: number;
  topY: number;
  age: number;
  flash: number;
  azX: number;
  azZ: number;
  dist: number;
  id: number;
}

export interface WeatherFrame {
  id: WeatherId;
  nextId: WeatherId;
  blend: number;
  cloudCover: number;
  cloudDark: number;
  mist: number;
  wetness: number;
  rain: number;
  snow: number;
  sand: number;
  ash: number;
  windX: number;
  windZ: number;
  windStrength: number;
  gust: number;
  cloudDriftX: number;
  cloudDriftZ: number;
  snowDrop: number;
  lightningProb: number;
  lightningCharge: number;
  tempDelta: number;
  visibilityMul: number;
  sunAtten: number;
  aurora: number;
  frostRim: number;
  lensDrops: number;
  dustWash: number;
  skyTintR: number;
  skyTintG: number;
  skyTintB: number;
  flashIntensity: number;
  flashAzX: number;
  flashAzZ: number;
  intensity: number;
  bolt: LightningBolt;
  forecast: [WeatherId, WeatherId, WeatherId, WeatherId];
}

const WEATHER_COUNT = WEATHER_IDS.length;
const WEATHER_INDEX: Record<WeatherId, number> = Object.fromEntries(
  WEATHER_IDS.map((id, i) => [id, i]),
) as Record<WeatherId, number>;

const WEATHER_LABELS: Record<WeatherId, string> = {
  clear: 'Clear',
  partlyCloudy: 'Partly Cloudy',
  overcast: 'Overcast',
  mist: 'Mist',
  heatHaze: 'Heat Haze',
  sunshower: 'Sunshower',
  drizzle: 'Drizzle',
  rain: 'Rain',
  storm: 'Thunderstorm',
  snow: 'Snow',
  blizzard: 'Blizzard',
  sandstorm: 'Sandstorm',
  ashfall: 'Ashfall',
};

const OVERRIDE_LOOKUP: Record<string, WeatherId> = (() => {
  const map: Record<string, WeatherId> = {};
  for (const id of WEATHER_IDS) {
    const lower = id.toLowerCase();
    map[lower] = id;
    const kebab = id.replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`);
    map[kebab] = id;
    map[kebab.replace(/-/g, '_')] = id;
    map[kebab.replace(/-/g, '')] = id;
  }
  return map;
})();

const W_OVERCAST = WEATHER_INDEX.overcast;
const W_SUNSHOWER = WEATHER_INDEX.sunshower;
const W_DRIZZLE = WEATHER_INDEX.drizzle;
const W_RAIN = WEATHER_INDEX.rain;
const W_STORM = WEATHER_INDEX.storm;
const W_SNOW = WEATHER_INDEX.snow;
const W_BLIZZARD = WEATHER_INDEX.blizzard;
const W_ASH = WEATHER_INDEX.ashfall;

/** Macro weather cell size (m) and Hermite border width fraction (~450 m transition). */
const CELL_SIZE = 1800;
const BORDER_HALF = 0.125; // 2 * 0.125 * 1800 = 450 m Hermite front
const ADVECTION_M_PER_DAY = 810; // ~1 cell every 2.2 game days
const DRIFT_WRAP = 4096;
/** Trailing fraction of each 4-hour slot used for temporal Hermite crossfading. */
const SLOT_FADE_START = 0.75;
/** Altitude margin (m) below `lastSnowLine()` where rain begins converting to snow. */
const SNOW_CONVERT_MARGIN = 25;
const SNOW_CONVERT_TEMP = 0.5;
const MAX_SNOW_DROP = 120;
/** Deterministic storm lightning window (~6.7 in-game minutes). */
const STRIKE_WINDOW_DAYS = 1 / (SLOTS_PER_DAY * 36);
const STRIKE_DURATION_S = 0.85;

type WeatherProfile = {
  cloudCover: number;
  cloudDark: number;
  mist: number;
  wetTarget: number;
  rain: number;
  snow: number;
  sand: number;
  ash: number;
  windScale: number;
  gust: number;
  lightningProb: number;
  tempDelta: number;
  visibilityMul: number;
  sunAtten: number;
  frostRim: number;
  lensDrops: number;
  dustWash: number;
  skyTintR: number;
  skyTintG: number;
  skyTintB: number;
  snowAccum: number;
  intensity: number;
};

/** Physical target parameters for each weather state, indexed by `WEATHER_IDS` order. */
const PROFILES: readonly WeatherProfile[] = [
  // clear
  { cloudCover: 0.08, cloudDark: 0.0,  mist: 0.0,  wetTarget: 0.0,  rain: 0.0,  snow: 0.0,  sand: 0.0,  ash: 0.0,  windScale: 0.65, gust: 0.08, lightningProb: 0.0,  tempDelta: 0.0,   visibilityMul: 1.0,  sunAtten: 1.0,  frostRim: 0.0,  lensDrops: 0.0,  dustWash: 0.0,  skyTintR: 1.0,  skyTintG: 1.0,  skyTintB: 1.0,  snowAccum: 0.0,  intensity: 0.0 },
  // partlyCloudy
  { cloudCover: 0.36, cloudDark: 0.08, mist: 0.03, wetTarget: 0.0,  rain: 0.0,  snow: 0.0,  sand: 0.0,  ash: 0.0,  windScale: 0.85, gust: 0.16, lightningProb: 0.0,  tempDelta: -0.5,  visibilityMul: 0.96, sunAtten: 0.84, frostRim: 0.0,  lensDrops: 0.0,  dustWash: 0.0,  skyTintR: 0.99, skyTintG: 0.99, skyTintB: 1.0,  snowAccum: 0.0,  intensity: 0.12 },
  // overcast
  { cloudCover: 0.88, cloudDark: 0.42, mist: 0.14, wetTarget: 0.05, rain: 0.0,  snow: 0.0,  sand: 0.0,  ash: 0.0,  windScale: 1.0,  gust: 0.28, lightningProb: 0.0,  tempDelta: -1.6,  visibilityMul: 0.78, sunAtten: 0.30, frostRim: 0.0,  lensDrops: 0.0,  dustWash: 0.0,  skyTintR: 0.88, skyTintG: 0.90, skyTintB: 0.94, snowAccum: 0.0,  intensity: 0.3 },
  // mist
  { cloudCover: 0.52, cloudDark: 0.18, mist: 0.90, wetTarget: 0.28, rain: 0.0,  snow: 0.0,  sand: 0.0,  ash: 0.0,  windScale: 0.35, gust: 0.05, lightningProb: 0.0,  tempDelta: -1.2,  visibilityMul: 0.42, sunAtten: 0.48, frostRim: 0.0,  lensDrops: 0.0, dustWash: 0.0,  skyTintR: 0.92, skyTintG: 0.95, skyTintB: 0.96, snowAccum: 0.0,  intensity: 0.42 },
  // heatHaze (no rushing sand puffs or scrolling dust filter)
  { cloudCover: 0.06, cloudDark: 0.0,  mist: 0.08, wetTarget: 0.0,  rain: 0.0,  snow: 0.0,  sand: 0.0,  ash: 0.0,  windScale: 0.55, gust: 0.12, lightningProb: 0.0,  tempDelta: 5.5,   visibilityMul: 0.76, sunAtten: 0.92, frostRim: 0.0,  lensDrops: 0.0, dustWash: 0.0,  skyTintR: 1.10, skyTintG: 0.98, skyTintB: 0.82, snowAccum: 0.0,  intensity: 0.45 },
  // sunshower
  { cloudCover: 0.38, cloudDark: 0.15, mist: 0.18, wetTarget: 0.45, rain: 0.35, snow: 0.0,  sand: 0.0,  ash: 0.0,  windScale: 0.85, gust: 0.20, lightningProb: 0.0,  tempDelta: -1.8,  visibilityMul: 0.82, sunAtten: 0.72, frostRim: 0.0,  lensDrops: 0.0, dustWash: 0.0,  skyTintR: 1.02, skyTintG: 0.99, skyTintB: 0.94, snowAccum: 0.0,  intensity: 0.35 },
  // drizzle
  { cloudCover: 0.78, cloudDark: 0.36, mist: 0.36, wetTarget: 0.58, rain: 0.38, snow: 0.0,  sand: 0.0,  ash: 0.0,  windScale: 0.95, gust: 0.26, lightningProb: 0.0,  tempDelta: -2.4,  visibilityMul: 0.66, sunAtten: 0.36, frostRim: 0.0,  lensDrops: 0.0, dustWash: 0.0,  skyTintR: 0.86, skyTintG: 0.89, skyTintB: 0.93, snowAccum: 0.0,  intensity: 0.44 },
  // rain
  { cloudCover: 0.92, cloudDark: 0.62, mist: 0.42, wetTarget: 0.90, rain: 0.78, snow: 0.0,  sand: 0.0,  ash: 0.0,  windScale: 1.35, gust: 0.48, lightningProb: 0.08, tempDelta: -4.0,  visibilityMul: 0.52, sunAtten: 0.22, frostRim: 0.0,  lensDrops: 0.0, dustWash: 0.0,  skyTintR: 0.78, skyTintG: 0.82, skyTintB: 0.89, snowAccum: 0.0,  intensity: 0.72 },
  // storm
  { cloudCover: 1.0,  cloudDark: 0.92, mist: 0.55, wetTarget: 1.0,  rain: 1.0,  snow: 0.0,  sand: 0.0,  ash: 0.0,  windScale: 2.0,  gust: 0.92, lightningProb: 0.85, tempDelta: -5.0,  visibilityMul: 0.34, sunAtten: 0.12, frostRim: 0.0,  lensDrops: 0.0, dustWash: 0.0,  skyTintR: 0.62, skyTintG: 0.68, skyTintB: 0.78, snowAccum: 0.0,  intensity: 1.0 },
  // snow
  { cloudCover: 0.84, cloudDark: 0.24, mist: 0.38, wetTarget: 0.16, rain: 0.0,  snow: 0.65, sand: 0.0,  ash: 0.0,  windScale: 1.0,  gust: 0.30, lightningProb: 0.0,  tempDelta: -6.0,  visibilityMul: 0.56, sunAtten: 0.34, frostRim: 0.0,  lensDrops: 0.0,  dustWash: 0.0,  skyTintR: 0.92, skyTintG: 0.95, skyTintB: 1.03, snowAccum: 0.65, intensity: 0.64 },
  // blizzard
  { cloudCover: 1.0,  cloudDark: 0.60, mist: 0.78, wetTarget: 0.12, rain: 0.0,  snow: 1.0,  sand: 0.0,  ash: 0.0,  windScale: 2.25, gust: 1.0,  lightningProb: 0.0,  tempDelta: -11.0, visibilityMul: 0.22, sunAtten: 0.08, frostRim: 0.0,  lensDrops: 0.0,  dustWash: 0.0,  skyTintR: 0.84, skyTintG: 0.89, skyTintB: 1.04, snowAccum: 1.0,  intensity: 1.0 },
  // sandstorm
  { cloudCover: 0.65, cloudDark: 0.48, mist: 0.50, wetTarget: 0.0,  rain: 0.0,  snow: 0.0,  sand: 1.0,  ash: 0.0,  windScale: 2.15, gust: 0.94, lightningProb: 0.0,  tempDelta: 3.0,   visibilityMul: 0.24, sunAtten: 0.18, frostRim: 0.0,  lensDrops: 0.0,  dustWash: 0.0,  skyTintR: 1.16, skyTintG: 0.92, skyTintB: 0.68, snowAccum: 0.0,  intensity: 0.95 },
  // ashfall
  { cloudCover: 0.86, cloudDark: 0.76, mist: 0.45, wetTarget: 0.0,  rain: 0.0,  snow: 0.0,  sand: 0.0,  ash: 0.90, windScale: 1.15, gust: 0.40, lightningProb: 0.10, tempDelta: 1.2,   visibilityMul: 0.36, sunAtten: 0.22, frostRim: 0.0,  lensDrops: 0.0,  dustWash: 0.0,  skyTintR: 0.82, skyTintG: 0.76, skyTintB: 0.72, snowAccum: 0.0,  intensity: 0.82 },
];

/**
 * 15-biome weather probability weights matching `src/lib/biomes.ts` order.
 * Columns: clear, partlyCloudy, overcast, mist, heatHaze, sunshower, drizzle,
 *          rain, storm, snow, blizzard, sandstorm, ashfall
 */
const BIOME_WEIGHTS: Record<(typeof BIOMES)[number], readonly number[]> = {
  plains:     [30, 28, 12,  4,  2,  5,  6,  8,  5,  0,  0,  0,  0],
  forest:     [20, 24, 16, 10,  0,  4, 10, 10,  6,  0,  0,  0,  0],
  rainforest: [ 6, 10, 16, 16,  0,  8, 12, 20, 12,  0,  0,  0,  0],
  jungle:     [ 8, 12, 14, 16,  2,  8, 12, 18, 10,  0,  0,  0,  0],
  wetland:    [ 8, 12, 18, 28,  0,  4, 10, 14,  6,  0,  0,  0,  0],
  desert:     [44, 10,  2,  0, 26,  0,  0,  1,  1,  0,  0, 16,  0],
  badlands:   [34, 16,  8,  0, 20,  1,  2,  3,  4,  0,  0, 12,  0],
  savanna:    [36, 24,  8,  2, 14,  3,  3,  5,  4,  0,  0,  1,  0],
  volcanic:   [14, 12, 20,  6, 16,  0,  0,  0,  4,  0,  0,  0, 28],
  mountains:  [16, 18, 14, 10,  0,  1,  3,  4,  4, 18, 12,  0,  0],
  highland:   [20, 22, 16, 14,  0,  3,  6,  6,  4,  7,  2,  0,  0],
  tundra:     [22, 16, 14,  6,  0,  0,  0,  0,  0, 26, 16,  0,  0],
  taiga:      [20, 20, 16,  8,  0,  1,  3,  4,  2, 18,  8,  0,  0],
  sacred:     [26, 22, 10, 22,  0,  8,  5,  5,  2,  0,  0,  0,  0],
  lakes:      [22, 24, 14, 14,  0,  5,  6,  9,  6,  0,  0,  0,  0],
};

/** Flattened per-biome cumulative distributions: `BIOME_CDF[biome * WEATHER_COUNT + w]`. */
const BIOME_CDF = (() => {
  const table = new Float64Array(BIOME_COUNT * WEATHER_COUNT);
  for (let b = 0; b < BIOME_COUNT; b++) {
    const row = BIOME_WEIGHTS[BIOMES[b]];
    let sum = 0;
    for (let w = 0; w < WEATHER_COUNT; w++) sum += row[w];
    const inv = sum > 0 ? 1 / sum : 1;
    const o = b * WEATHER_COUNT;
    let acc = 0;
    for (let w = 0; w < WEATHER_COUNT; w++) {
      acc += row[w] * inv;
      table[o + w] = acc;
    }
    table[o + WEATHER_COUNT - 1] = 1;
  }
  return table;
})();

// Module-level zero-allocation scratch arrays.
const _reg = new Float64Array(BIOME_COUNT);
const _slotA = new Float64Array(WEATHER_COUNT);
const _slotB = new Float64Array(WEATHER_COUNT);

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

function wrapMod(v: number, m: number): number {
  return ((v % m) + m) % m;
}

/** Create a reusable `WeatherFrame` (zero-allocation target for `weatherAt`). */
export function createWeatherFrame(): WeatherFrame {
  return {
    id: 'clear',
    nextId: 'clear',
    blend: 0,
    cloudCover: 0.08,
    cloudDark: 0,
    mist: 0,
    wetness: 0,
    rain: 0,
    snow: 0,
    sand: 0,
    ash: 0,
    windX: 1,
    windZ: 0,
    windStrength: 0.25,
    gust: 0,
    cloudDriftX: 0,
    cloudDriftZ: 0,
    snowDrop: 0,
    lightningProb: 0,
    lightningCharge: 0,
    tempDelta: 0,
    visibilityMul: 1,
    sunAtten: 1,
    aurora: 0,
    frostRim: 0,
    lensDrops: 0,
    dustWash: 0,
    skyTintR: 1,
    skyTintG: 1,
    skyTintB: 1,
    flashIntensity: 0,
    flashAzX: 1,
    flashAzZ: 0,
    intensity: 0,
    bolt: {
      active: false,
      seed: 0,
      x: 0,
      y: 0,
      z: 0,
      topY: 0,
      age: 0,
      flash: 0,
      azX: 1,
      azZ: 0,
      dist: 0,
      id: 0,
    },
    forecast: ['clear', 'clear', 'clear', 'clear'],
  };
}

/** Parse a URL/UI weather override string, defaulting to `'auto'` when empty or unknown. */
export function parseWeatherOverride(raw: string | null | undefined): WeatherOverride {
  if (!raw) return 'auto';
  const key = raw.trim().toLowerCase();
  if (!key || key === 'auto') return 'auto';
  return OVERRIDE_LOOKUP[key] ?? 'auto';
}

/** Display label for a weather state. */
export function weatherLabel(id: WeatherId): string {
  return WEATHER_LABELS[id];
}

/** Return the index of the strongest biome in `_reg`. */
function dominantBiome(): number {
  let best = 0;
  let bestW = _reg[0];
  for (let b = 1; b < BIOME_COUNT; b++) {
    if (_reg[b] > bestW) { bestW = _reg[b]; best = b; }
  }
  return best;
}

/** Deterministic uniform roll in [0, 1) for macro cell `(ix, iz)` and discrete slot `slot`. */
function cellRoll(ix: number, iz: number, slot: number, seed: number): number {
  const sx = (Math.imul(slot, 7919) + ix) | 0;
  const sz = (Math.imul(slot, -6271) + iz) | 0;
  return hash01(sx, sz, (seed + 0x57ea74) | 0);
}

/** Pick raw weather index for biome `b` from its precomputed CDF using cell roll `u`. */
function pickBiomeIndex(b: number, u: number): number {
  const o = b * WEATHER_COUNT;
  for (let w = 0; w < WEATHER_COUNT; w++) {
    if (u <= BIOME_CDF[o + w]) return w;
  }
  return WEATHER_COUNT - 1;
}

/** Apply altitude/temperature phase shifts and volcanic no-snow guard to a picked weather index. */
function phaseShiftIndex(idx: number, coldShift: boolean, volcanicNoSnow: boolean): number {
  if (volcanicNoSnow) {
    if (idx === W_SNOW) return W_ASH;
    if (idx === W_BLIZZARD) return W_OVERCAST;
    return idx;
  }
  if (coldShift) {
    if (idx === W_DRIZZLE || idx === W_RAIN || idx === W_SUNSHOWER) return W_SNOW;
    if (idx === W_STORM) return W_BLIZZARD;
  }
  return idx;
}

/** Accumulate weather index weight with smooth cold rain->snow transition and volcanic guard. */
function addShiftedWeight(
  outW: Float64Array, idx: number, wt: number, coldT: number, volcanicNoSnow: boolean,
): void {
  if (wt <= 0) return;
  if (volcanicNoSnow) {
    outW[phaseShiftIndex(idx, false, true)] += wt;
    return;
  }
  const shifted = phaseShiftIndex(idx, true, false);
  if (shifted === idx || coldT <= 0) {
    outW[idx] += wt;
  } else if (coldT >= 1) {
    outW[shifted] += wt;
  } else {
    outW[idx] += wt * (1 - coldT);
    outW[shifted] += wt * coldT;
  }
}

/** Accumulate one macro cell corner's biome-blended weights into `outW`. */
function addCornerWeights(
  outW: Float64Array, ix: number, iz: number, slot: number, seed: number,
  cornerW: number, coldT: number, volcanicNoSnow: boolean,
): void {
  if (cornerW <= 0) return;
  const u = cellRoll(ix, iz, slot, seed);
  for (let b = 0; b < BIOME_COUNT; b++) {
    const wb = _reg[b];
    if (wb <= 0) continue;
    const raw = pickBiomeIndex(b, u);
    const localVolc = volcanicNoSnow || b === BI.volcanic;
    addShiftedWeight(outW, raw, cornerW * wb, localVolc ? 0 : coldT, localVolc);
  }
}

/** Wetness target for a single macro cell corner blended across local biome weights. */
function cornerWetTarget(
  ix: number, iz: number, slot: number, seed: number, coldT: number, volcanicNoSnow: boolean,
): number {
  const u = cellRoll(ix, iz, slot, seed);
  let wet = 0;
  for (let b = 0; b < BIOME_COUNT; b++) {
    const wb = _reg[b];
    if (wb <= 0) continue;
    const raw = pickBiomeIndex(b, u);
    const localVolc = volcanicNoSnow || b === BI.volcanic;
    if (localVolc) {
      wet += wb * PROFILES[phaseShiftIndex(raw, false, true)].wetTarget;
    } else {
      const shifted = phaseShiftIndex(raw, true, false);
      wet += wb * (shifted === raw
        ? PROFILES[raw].wetTarget
        : PROFILES[raw].wetTarget * (1 - coldT) + PROFILES[shifted].wetTarget * coldT);
    }
  }
  return wet;
}

/** Snow accumulation target for a single macro cell corner blended across local biome weights. */
function cornerSnowAccum(
  ix: number, iz: number, slot: number, seed: number, coldT: number,
): number {
  const u = cellRoll(ix, iz, slot, seed);
  let snow = 0;
  for (let b = 0; b < BIOME_COUNT; b++) {
    const wb = _reg[b];
    if (wb <= 0 || b === BI.volcanic) continue;
    const raw = pickBiomeIndex(b, u);
    const shifted = phaseShiftIndex(raw, true, false);
    snow += wb * (shifted === raw
      ? PROFILES[raw].snowAccum
      : PROFILES[raw].snowAccum * (1 - coldT) + PROFILES[shifted].snowAccum * coldT);
  }
  return snow;
}

/** Smooth decaying wetness/snow envelope across slot boundaries (C0 continuous). */
function lagEnvelope(ageSlots: number, fadeEnd: number): number {
  if (ageSlots <= -0.25 || ageSlots >= fadeEnd) return 0;
  if (ageSlots < 0) return smoothstep(-0.25, 0, ageSlots);
  if (ageSlots <= 0.75) return 1;
  return 1 - smoothstep(0.75, fadeEnd, ageSlots);
}

/** Populate the 4-corner Hermite-blended profile weights for `slot` into `outW` and return dominant index. */
function evaluateSlotWeights(
  ix: number, iz: number, ux: number, uz: number, slot: number, seed: number,
  domB: number, coldShift: boolean, coldT: number, volcanicNoSnow: boolean, outW: Float64Array,
): number {
  outW.fill(0);
  const w00 = (1 - ux) * (1 - uz);
  const w10 = ux * (1 - uz);
  const w01 = (1 - ux) * uz;
  const w11 = ux * uz;

  addCornerWeights(outW, ix, iz, slot, seed, w00, coldT, volcanicNoSnow);
  addCornerWeights(outW, ix + 1, iz, slot, seed, w10, coldT, volcanicNoSnow);
  addCornerWeights(outW, ix, iz + 1, slot, seed, w01, coldT, volcanicNoSnow);
  addCornerWeights(outW, ix + 1, iz + 1, slot, seed, w11, coldT, volcanicNoSnow);

  let dx = ix, dz = iz;
  if (w10 >= w00 && w10 >= w01 && w10 >= w11) { dx = ix + 1; dz = iz; }
  else if (w01 >= w00 && w01 >= w10 && w01 >= w11) { dx = ix; dz = iz + 1; }
  else if (w11 >= w00 && w11 >= w10 && w11 >= w01) { dx = ix + 1; dz = iz + 1; }
  return phaseShiftIndex(pickBiomeIndex(domB, cellRoll(dx, dz, slot, seed)), coldShift, volcanicNoSnow);
}

/** Wetness target for a discrete slot blended across its 4 macro cell corners. */
function slotWetTarget(
  ix: number, iz: number, ux: number, uz: number, slot: number, seed: number,
  coldT: number, volcanicNoSnow: boolean,
): number {
  const w00 = (1 - ux) * (1 - uz);
  const w10 = ux * (1 - uz);
  const w01 = (1 - ux) * uz;
  const w11 = ux * uz;
  return w00 * cornerWetTarget(ix, iz, slot, seed, coldT, volcanicNoSnow)
    + w10 * cornerWetTarget(ix + 1, iz, slot, seed, coldT, volcanicNoSnow)
    + w01 * cornerWetTarget(ix, iz + 1, slot, seed, coldT, volcanicNoSnow)
    + w11 * cornerWetTarget(ix + 1, iz + 1, slot, seed, coldT, volcanicNoSnow);
}

/** Snow accumulation target for a discrete slot blended across its 4 macro cell corners. */
function slotSnowAccum(
  ix: number, iz: number, ux: number, uz: number, slot: number, seed: number,
  coldT: number, volcanicNoSnow: boolean,
): number {
  if (volcanicNoSnow) return 0;
  const w00 = (1 - ux) * (1 - uz);
  const w10 = ux * (1 - uz);
  const w01 = (1 - ux) * uz;
  const w11 = ux * uz;
  return w00 * cornerSnowAccum(ix, iz, slot, seed, coldT)
    + w10 * cornerSnowAccum(ix + 1, iz, slot, seed, coldT)
    + w01 * cornerSnowAccum(ix, iz + 1, slot, seed, coldT)
    + w11 * cornerSnowAccum(ix + 1, iz + 1, slot, seed, coldT);
}

/** Dominant weather index at `(x, z, y)` for a specific discrete slot, using mid-slot advection. */
function forecastSlotId(
  seed: number, slot: number, advXPerDay: number, advZPerDay: number,
  x: number, z: number, domB: number, coldShift: boolean, volcanicNoSnow: boolean,
): WeatherId {
  const sampleDays = (slot + 0.5) / SLOTS_PER_DAY;
  const sx = (x - advXPerDay * sampleDays) / CELL_SIZE - 0.5;
  const sz = (z - advZPerDay * sampleDays) / CELL_SIZE - 0.5;
  const ix = Math.floor(sx), iz = Math.floor(sz);
  const nx = sx - ix >= 0.5 ? ix + 1 : ix;
  const nz = sz - iz >= 0.5 ? iz + 1 : iz;
  return WEATHER_IDS[phaseShiftIndex(pickBiomeIndex(domB, cellRoll(nx, nz, slot, seed)), coldShift, volcanicNoSnow)];
}

/** Populate `out.bolt` and `out.flashIntensity/Az` from a deterministic two-phase storm curve. */
function updateLightning(
  seed: number, days: number, x: number, y: number, z: number,
  cellX: number, cellZ: number, lightningProb: number, out: WeatherFrame,
): void {
  const b = out.bolt;
  if (lightningProb <= 0.12) {
    b.active = false;
    b.age = 0;
    b.flash = 0;
    b.id = 0;
    out.flashIntensity = 0;
    return;
  }

  const win = Math.floor(days / STRIKE_WINDOW_DAYS);
  const roll = hash01(win, (cellX * 31) ^ (cellZ * 17), (seed + 0x11647) | 0);
  if (roll >= lightningProb * 0.72) {
    b.active = false;
    b.age = 0;
    b.flash = 0;
    b.id = 0;
    out.flashIntensity = 0;
    return;
  }

  const offset = 0.12 + 0.55 * hash01((win + 13) | 0, seed | 0, 0x7711);
  const triggerDays = (win + offset) * STRIKE_WINDOW_DAYS;
  const age = (days - triggerDays) * 1440; // ~real seconds at 24 real min/day
  if (age < 0 || age > STRIKE_DURATION_S) {
    b.active = false;
    b.age = 0;
    b.flash = 0;
    b.id = 0;
    out.flashIntensity = 0;
    return;
  }

  // Two-phase curve: jittering stepped leader -> bright return stroke + restrike tail.
  let leader = 0;
  if (age < 0.08) {
    const flick = Math.sin(age * 110);
    leader = 0.28 * (0.4 + 0.6 * flick * flick);
  }
  const main = age >= 0.08 ? Math.exp(-(age - 0.08) * 14.0) : 0;
  const restrike = age >= 0.22 ? 0.55 * Math.exp(-(age - 0.22) * 7.5) : 0;
  const flash = clamp(leader + main + restrike, 0, 1);

  const boltSeed = hash3(win, 203, (seed + 0x3b17) | 0);
  const azAng = hash01(win, 99, (seed + 0x3b17) | 0) * Math.PI * 2;
  const dist = 90 + 380 * hash01(win, 101, (seed + 0x3b17) | 0);
  const azX = Math.cos(azAng);
  const azZ = Math.sin(azAng);

  b.active = flash > 0.01;
  b.seed = boltSeed;
  b.x = x + azX * dist;
  b.y = y;
  b.z = z + azZ * dist;
  b.topY = y + 480;
  b.age = age;
  b.flash = flash;
  b.azX = azX;
  b.azZ = azZ;
  b.dist = dist;
  b.id = (boltSeed & 0x7fffffff) || 1;

  out.flashIntensity = b.active ? flash * clamp(lightningProb, 0.25, 1) * (1 - clamp(dist / 650, 0, 0.5)) : 0;
  out.flashAzX = azX;
  out.flashAzZ = azZ;
}

/** Clear-night polar aurora strength in tundra, taiga, and sacred groves. */
function computeAurora(seed: number, days: number, cloudCover: number, biomeMask: number): number {
  if (biomeMask <= 0.001) return 0;
  const hour = wrapMod(days, 1) * 24;
  const night = hour < 12 ? 1 - smoothstep(4.5, 6.2, hour) : smoothstep(18.5, 20.2, hour);
  if (night <= 0.001) return 0;
  const clearSky = 1 - smoothstep(0.25, 0.72, cloudCover);
  if (clearSky <= 0.001) return 0;
  const cycle = 0.6 + 0.4 * smoothstep(-0.25, 0.55, vnoise(days * 0.9, 1.7, (seed + 0x91a7) | 0));
  return clamp(biomeMask * night * clearSky * cycle, 0, 1);
}

/**
 * Evaluate weather deterministically at `(seed, days, x, z, y)`.
 * Zero allocations when `out` is supplied.
 */
export function weatherAt(
  seed: number, days: number, x: number, z: number, y: number,
  out: WeatherFrame = createWeatherFrame(),
  override: WeatherOverride = 'auto',
): WeatherFrame {
  // 1. Sample biome weights + snowline FIRST (before temperature() touches warp scratch).
  landRegions(x, z, seed, _reg);
  const snowLine = lastSnowLine();
  const volcanicW = _reg[BI.volcanic];
  const volcanicNoSnow = volcanicW >= 0.5;
  const domB = dominantBiome();
  const auroraBiome = clamp(_reg[BI.tundra] + _reg[BI.taiga] + _reg[BI.sacred], 0, 1);

  const temp = temperature(x, z, y, seed);
  const coldShift = !volcanicNoSnow && (y >= snowLine - SNOW_CONVERT_MARGIN || temp <= SNOW_CONVERT_TEMP);
  const coldT = volcanicNoSnow ? 0 : Math.max(
    smoothstep(snowLine - SNOW_CONVERT_MARGIN - 15, snowLine - SNOW_CONVERT_MARGIN + 15, y),
    1 - smoothstep(SNOW_CONVERT_TEMP - 1.0, SNOW_CONVERT_TEMP + 1.0, temp),
  );

  // 2. Prevailing wind vector & wrapped cloud drift from `(seed, days)`.
  const baseAng = hash01(17, 31, seed | 0) * Math.PI * 2;
  const baseDirX = Math.cos(baseAng);
  const baseDirZ = Math.sin(baseAng);
  const advX = baseDirX * ADVECTION_M_PER_DAY;
  const advZ = baseDirZ * ADVECTION_M_PER_DAY;

  const windAng = baseAng + 0.65 * vnoise(x * 0.00018, z * 0.00018 + days * 0.4, (seed + 9101) | 0);
  const windX = Math.cos(windAng);
  const windZ = Math.sin(windAng);
  const baseWind = 0.34 + 0.14 * vnoise(x * 0.00025 + days * 0.3, z * 0.00025, (seed + 9109) | 0);

  out.windX = windX;
  out.windZ = windZ;
  out.cloudDriftX = wrapMod(advX * days, DRIFT_WRAP);
  out.cloudDriftZ = wrapMod(advZ * days, DRIFT_WRAP);

  // 3. Macro cell coordinates & temporal slot.
  const tSlot = days * SLOTS_PER_DAY;
  const slot = Math.floor(tSlot);
  const frac = tSlot - slot;
  const blend = smoothstep(SLOT_FADE_START, 1.0, frac);

  const sx = (x - advX * days) / CELL_SIZE - 0.5;
  const sz = (z - advZ * days) / CELL_SIZE - 0.5;
  const ix = Math.floor(sx), iz = Math.floor(sz);
  const fx = sx - ix, fz = sz - iz;
  const ux = smoothstep(0.5 - BORDER_HALF, 0.5 + BORDER_HALF, fx);
  const uz = smoothstep(0.5 - BORDER_HALF, 0.5 + BORDER_HALF, fz);
  const domX = fx >= 0.5 ? ix + 1 : ix;
  const domZ = fz >= 0.5 ? iz + 1 : iz;

  // 4. Populate upcoming 4-slot forecast (always derived from the natural regional simulation).
  const fc = out.forecast;
  for (let k = 0; k < 4; k++) {
    fc[k] = forecastSlotId(seed, slot + 1 + k, advX, advZ, x, z, domB, coldShift, volcanicNoSnow);
  }

  // 5. Explicit override path: full coherent weather profile preserving wind/aurora/forecast.
  const tMin = days * 1440;
  const gustWave = 0.5 + 0.35 * Math.sin(tMin * 0.9 + x * 0.013) + 0.15 * Math.sin(tMin * 2.3 + z * 0.017);

  if (override !== 'auto') {
    const p = PROFILES[WEATHER_INDEX[override]];
    const effectiveId = override;
    out.id = effectiveId;
    out.nextId = effectiveId;
    out.blend = 0;
    out.cloudCover = p.cloudCover;
    out.cloudDark = p.cloudDark;
    out.mist = p.mist;
    out.wetness = p.wetTarget;
    out.rain = p.rain;
    out.snow = p.snow;
    out.sand = p.sand;
    out.ash = p.ash;
    out.windStrength = clamp(baseWind * p.windScale, 0, 1.5);
    out.gust = clamp(p.gust * gustWave, 0, 1);
    out.snowDrop = p.snowAccum * 90;
    out.lightningProb = p.lightningProb;
    out.lightningCharge = 0;
    out.tempDelta = p.tempDelta;
    out.visibilityMul = p.visibilityMul;
    out.sunAtten = p.sunAtten;
    out.frostRim = p.frostRim;
    out.lensDrops = p.lensDrops;
    out.dustWash = p.dustWash;
    out.skyTintR = p.skyTintR;
    out.skyTintG = p.skyTintG;
    out.skyTintB = p.skyTintB;
    out.intensity = p.intensity;
    out.aurora = computeAurora(seed, days, p.cloudCover, auroraBiome);
    updateLightning(seed, days, x, y, z, domX, domZ, p.lightningProb, out);
    return out;
  }

  // 6. Spatial Hermite blend across 4 corners, then temporal Hermite crossfade across slot edge.
  const idA = evaluateSlotWeights(ix, iz, ux, uz, slot, seed, domB, coldShift, coldT, volcanicNoSnow, _slotA);
  const idB = evaluateSlotWeights(ix, iz, ux, uz, slot + 1, seed, domB, coldShift, coldT, volcanicNoSnow, _slotB);

  let cloudCover = 0, cloudDark = 0, mist = 0, rain = 0, snow = 0, sand = 0, ash = 0;
  let windScale = 0, gustBase = 0, lightningProb = 0, tempDelta = 0, visibilityMul = 0;
  let sunAtten = 0, frostRim = 0, lensDrops = 0, dustWash = 0;
  let skyTintR = 0, skyTintG = 0, skyTintB = 0, intensity = 0;

  const invBlend = 1 - blend;
  for (let w = 0; w < WEATHER_COUNT; w++) {
    const wt = invBlend * _slotA[w] + blend * _slotB[w];
    if (wt <= 0) continue;
    const p = PROFILES[w];
    cloudCover += wt * p.cloudCover;
    cloudDark += wt * p.cloudDark;
    mist += wt * p.mist;
    rain += wt * p.rain;
    snow += wt * p.snow;
    sand += wt * p.sand;
    ash += wt * p.ash;
    windScale += wt * p.windScale;
    gustBase += wt * p.gust;
    lightningProb += wt * p.lightningProb;
    tempDelta += wt * p.tempDelta;
    visibilityMul += wt * p.visibilityMul;
    sunAtten += wt * p.sunAtten;
    frostRim += wt * p.frostRim;
    lensDrops += wt * p.lensDrops;
    dustWash += wt * p.dustWash;
    skyTintR += wt * p.skyTintR;
    skyTintG += wt * p.skyTintG;
    skyTintB += wt * p.skyTintB;
    intensity += wt * p.intensity;
  }

  // 7. Continuous lagged wetness (previous 2 slots) and snowline drop (previous 3 slots).
  const wPrev2 = slotWetTarget(ix, iz, ux, uz, slot - 2, seed, coldT, volcanicNoSnow) * lagEnvelope(frac + 2, 2.75);
  const wPrev1 = slotWetTarget(ix, iz, ux, uz, slot - 1, seed, coldT, volcanicNoSnow) * lagEnvelope(frac + 1, 2.75);
  const wCurr  = slotWetTarget(ix, iz, ux, uz, slot,     seed, coldT, volcanicNoSnow) * lagEnvelope(frac,     2.75);
  const wNext  = slotWetTarget(ix, iz, ux, uz, slot + 1, seed, coldT, volcanicNoSnow) * lagEnvelope(frac - 1, 2.75);
  const wetness = clamp(Math.max(wPrev2, wPrev1, wCurr, wNext), 0, 1);

  let snowDrop = 0;
  if (!volcanicNoSnow) {
    const sAccum = slotSnowAccum(ix, iz, ux, uz, slot - 3, seed, coldT, false) * lagEnvelope(frac + 3, 3.75)
      + slotSnowAccum(ix, iz, ux, uz, slot - 2, seed, coldT, false) * lagEnvelope(frac + 2, 3.75)
      + slotSnowAccum(ix, iz, ux, uz, slot - 1, seed, coldT, false) * lagEnvelope(frac + 1, 3.75)
      + slotSnowAccum(ix, iz, ux, uz, slot,     seed, coldT, false) * lagEnvelope(frac,     3.75)
      + slotSnowAccum(ix, iz, ux, uz, slot + 1, seed, coldT, false) * lagEnvelope(frac - 1, 3.75);
    snowDrop = clamp(sAccum, 0, 1) * MAX_SNOW_DROP;
  } else {
    snow = 0;
    frostRim = 0;
  }

  out.id = WEATHER_IDS[idA];
  out.nextId = WEATHER_IDS[idB];
  out.blend = blend;
  out.cloudCover = clamp(cloudCover, 0, 1);
  out.cloudDark = clamp(cloudDark, 0, 1);
  out.mist = clamp(mist, 0, 1);
  out.wetness = wetness;
  out.rain = clamp(rain, 0, 1);
  out.snow = clamp(snow, 0, 1);
  out.sand = clamp(sand, 0, 1);
  out.ash = clamp(ash, 0, 1);
  out.windStrength = clamp(baseWind * windScale, 0, 1.5);
  out.gust = clamp(gustBase * gustWave, 0, 1);
  out.snowDrop = snowDrop;
  out.lightningProb = clamp(lightningProb, 0, 1);
  out.lightningCharge = 0;
  out.tempDelta = tempDelta;
  out.visibilityMul = clamp(visibilityMul, 0.15, 1);
  out.sunAtten = clamp(sunAtten, 0.05, 1);
  out.aurora = computeAurora(seed, days, out.cloudCover, auroraBiome);
  out.frostRim = clamp(frostRim, 0, 1);
  out.lensDrops = clamp(lensDrops, 0, 1);
  out.dustWash = clamp(dustWash, 0, 1);
  out.skyTintR = skyTintR;
  out.skyTintG = skyTintG;
  out.skyTintB = skyTintB;
  out.intensity = clamp(intensity, 0, 1);

  updateLightning(seed, days, x, y, z, domX, domZ, out.lightningProb, out);
  return out;
}

/**
 * Predict the next `count` (default 4) discrete 4-hour weather slots at `(x, z, y)`.
 * Matches the dominant `id` returned by `weatherAt()` at each future slot's midpoint.
 */
export function forecastAt(
  seed: number, days: number, x: number, z: number, y: number,
  count = 4, out: WeatherId[] = new Array<WeatherId>(count),
): WeatherId[] {
  landRegions(x, z, seed, _reg);
  const snowLine = lastSnowLine();
  const volcanicNoSnow = _reg[BI.volcanic] >= 0.5;
  const domB = dominantBiome();
  const temp = temperature(x, z, y, seed);
  const coldShift = !volcanicNoSnow && (y >= snowLine - SNOW_CONVERT_MARGIN || temp <= SNOW_CONVERT_TEMP);

  const baseAng = hash01(17, 31, seed | 0) * Math.PI * 2;
  const advX = Math.cos(baseAng) * ADVECTION_M_PER_DAY;
  const advZ = Math.sin(baseAng) * ADVECTION_M_PER_DAY;
  const slot = Math.floor(days * SLOTS_PER_DAY);

  out.length = count;
  for (let k = 0; k < count; k++) {
    out[k] = forecastSlotId(seed, slot + 1 + k, advX, advZ, x, z, domB, coldShift, volcanicNoSnow);
  }
  return out;
}
