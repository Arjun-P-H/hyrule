import { describe, expect, it } from 'bun:test';
import { BI, BIOMES, BIOME_COUNT } from '../src/lib/biomes';
import { DEFAULT_SEED } from '../src/lib/constants';
import { createHeroState } from '../src/lib/hero/locomotion';
import { ambientTemp, createNoiseMeter, heroNoise, stepNoise } from '../src/lib/map/gauges';
import { biomeAir, createBiomeAir } from '../src/lib/sky/air';
import { landRegions, lastSnowLine, surfaceAt } from '../src/lib/terrainMath';
import {
  SLOTS_PER_DAY,
  WEATHER_IDS,
  createWeatherFrame,
  forecastAt,
  parseWeatherOverride,
  weatherAt,
  weatherLabel,
  type WeatherId,
} from '../src/lib/weather';

/** Locate a sample coordinate whose dominant biome matches `target`. */
function findBiomePoint(target: (typeof BIOMES)[number], seed = DEFAULT_SEED, minWeight = 0.65): [number, number, number] {
  const idx = BI[target];
  const reg = new Float64Array(BIOME_COUNT);
  const surf: [number, number] = [0, 0];
  let bestX = 0, bestZ = 0, bestW = -1;
  // Deterministic expanding spiral covering diverse climates, volcanoes, and sacred groves.
  for (let r = 0; r <= 42000; r += 600) {
    const steps = r === 0 ? 1 : Math.max(8, Math.round((2 * Math.PI * r) / 1400));
    for (let s = 0; s < steps; s++) {
      const a = (s / steps) * Math.PI * 2;
      const x = Math.round(Math.cos(a) * r);
      const z = Math.round(Math.sin(a) * r);
      landRegions(x, z, seed, reg);
      const w = reg[idx];
      if (w > bestW) {
        bestW = w;
        bestX = x;
        bestZ = z;
        if (w >= minWeight) {
          surfaceAt(x, z, seed, surf);
          return [x, z, Math.max(surf[0], surf[1])];
        }
      }
    }
  }
  if (bestW < 0.35) throw new Error(`Could not locate biome ${target} (best weight ${bestW.toFixed(3)})`);
  surfaceAt(bestX, bestZ, seed, surf);
  return [bestX, bestZ, Math.max(surf[0], surf[1])];
}

describe('weather core contract', () => {
  it('exports labels and parses overrides safely', () => {
    expect(WEATHER_IDS.length).toBe(13);
    expect(SLOTS_PER_DAY).toBe(6);
    for (const id of WEATHER_IDS) {
      expect(weatherLabel(id).length).toBeGreaterThan(0);
      expect(parseWeatherOverride(id)).toBe(id);
      expect(parseWeatherOverride(id.toUpperCase())).toBe(id);
    }
    expect(parseWeatherOverride('partly-cloudy')).toBe('partlyCloudy');
    expect(parseWeatherOverride('heat_haze')).toBe('heatHaze');
    expect(parseWeatherOverride('')).toBe('auto');
    expect(parseWeatherOverride(null)).toBe('auto');
    expect(parseWeatherOverride(undefined)).toBe('auto');
    expect(parseWeatherOverride('tornado')).toBe('auto');
    expect(parseWeatherOverride('auto')).toBe('auto');
  });

  it('is strictly deterministic and reuses the provided output frame', () => {
    const a = createWeatherFrame();
    const b = createWeatherFrame();
    const ret = weatherAt(DEFAULT_SEED, 3.42, 1200, -850, 42, a);
    weatherAt(DEFAULT_SEED, 3.42, 1200, -850, 42, b);
    expect(ret).toBe(a);
    expect(a).toEqual(b);

    const other = createWeatherFrame();
    weatherAt(DEFAULT_SEED + 19, 3.42, 1200, -850, 42, other);
    expect(other.windX !== a.windX || other.cloudCover !== a.cloudCover || other.id !== a.id).toBe(true);
    expect(a.cloudDriftX).toBeGreaterThanOrEqual(0);
    expect(a.cloudDriftX).toBeLessThan(4096);
    expect(a.cloudDriftZ).toBeGreaterThanOrEqual(0);
    expect(a.cloudDriftZ).toBeLessThan(4096);
  });

  it('transitions smoothly across temporal slot boundaries and spatial borders', () => {
    const out = createWeatherFrame();
    // Temporal sweep across two full slots in tiny increments (must never jump across slot edges).
    let prev = { ...weatherAt(DEFAULT_SEED, 1.0, 400, 400, 30, out) };
    const dtDays = 0.004; // ~0.024 slots
    for (let d = 1.0 + dtDays; d <= 1.5; d += dtDays) {
      weatherAt(DEFAULT_SEED, d, 400, 400, 30, out);
      expect(Math.abs(out.cloudCover - prev.cloudCover)).toBeLessThan(0.18);
      expect(Math.abs(out.wetness - prev.wetness)).toBeLessThan(0.18);
      expect(Math.abs(out.snowDrop - prev.snowDrop)).toBeLessThan(20);
      expect(Math.abs(out.visibilityMul - prev.visibilityMul)).toBeLessThan(0.18);
      prev = { ...out };
    }

    // Spatial sweep across 4 km in 40 m steps (450 m Hermite fronts keep steps small).
    prev = { ...weatherAt(DEFAULT_SEED, 2.2, 0, 200, 20, out) };
    for (let x = 40; x <= 4000; x += 40) {
      weatherAt(DEFAULT_SEED, 2.2, x, 200, 20, out);
      expect(Math.abs(out.cloudCover - prev.cloudCover)).toBeLessThan(0.22);
      expect(Math.abs(out.wetness - prev.wetness)).toBeLessThan(0.22);
      prev = { ...out };
    }
  });

  it('matches forecastAt()[k] identically with future weatherAt() slot midpoints', () => {
    const out = createWeatherFrame();
    const fc = forecastAt(DEFAULT_SEED, 5.18, 1600, -900, 35, 4);
    expect(fc.length).toBe(4);
    const slot = Math.floor(5.18 * SLOTS_PER_DAY);
    for (let k = 0; k < fc.length; k++) {
      const futureDays = (slot + 1 + k + 0.5) / SLOTS_PER_DAY;
      weatherAt(DEFAULT_SEED, futureDays, 1600, -900, 35, out);
      expect(out.id).toBe(fc[k]);
    }
    weatherAt(DEFAULT_SEED, 5.18, 1600, -900, 35, out);
    expect([...out.forecast]).toEqual(fc);

    // Reusable out array path.
    const buf: WeatherId[] = [];
    const ret = forecastAt(DEFAULT_SEED, 5.18, 1600, -900, 35, 4, buf);
    expect(ret).toBe(buf);
    expect(buf).toEqual(fc);
  });

  it('samples valid weather across all 15 biomes with biome-appropriate regimes', () => {
    const out = createWeatherFrame();
    const countsByBiome = new Map<string, Map<WeatherId, number>>();

    for (const biome of BIOMES) {
      const [x, z, y] = findBiomePoint(biome, DEFAULT_SEED, biome === 'volcanic' || biome === 'sacred' ? 0.55 : 0.65);
      const counts = new Map<WeatherId, number>();
      let auroraSeen = false;
      for (let s = 0; s < 120; s++) {
        // Sample at night (hour ~23:00) every 1 day so aurora can trigger cleanly in polar/sacred biomes.
        const days = s / SLOTS_PER_DAY + (s % SLOTS_PER_DAY === 0 ? 0.95 : 0.5 / SLOTS_PER_DAY);
        weatherAt(DEFAULT_SEED, days, x, z, y, out);
        expect(WEATHER_IDS).toContain(out.id);
        expect(Number.isFinite(out.cloudCover)).toBe(true);
        expect(Number.isFinite(out.wetness)).toBe(true);
        expect(Number.isFinite(out.tempDelta)).toBe(true);
        counts.set(out.id, (counts.get(out.id) ?? 0) + 1);
        if (out.aurora > 0.05) auroraSeen = true;

        if (biome === 'volcanic') {
          expect(out.snow).toBe(0);
          expect(out.snowDrop).toBe(0);
          expect(out.id === 'snow' || out.id === 'blizzard').toBe(false);
        }
      }
      countsByBiome.set(biome, counts);
      if (biome === 'tundra' || biome === 'taiga' || biome === 'sacred') {
        expect(auroraSeen).toBe(true);
      }
    }

    const desert = countsByBiome.get('desert')!;
    expect((desert.get('sandstorm') ?? 0) + (desert.get('heatHaze') ?? 0)).toBeGreaterThan(10);
    expect(desert.get('sandstorm') ?? 0).toBeGreaterThan(0);

    const volcanic = countsByBiome.get('volcanic')!;
    expect(volcanic.get('ashfall') ?? 0).toBeGreaterThan(0);

    const wetland = countsByBiome.get('wetland')!;
    expect((wetland.get('mist') ?? 0) + (wetland.get('rain') ?? 0) + (wetland.get('drizzle') ?? 0)).toBeGreaterThan(30);

    const tundra = countsByBiome.get('tundra')!;
    expect((tundra.get('snow') ?? 0) + (tundra.get('blizzard') ?? 0)).toBeGreaterThan(15);
  });

  it('converts rain/storms to snow/blizzard above the snowline except in volcanic biomes', () => {
    const out = createWeatherFrame();
    const [px, pz] = findBiomePoint('plains', DEFAULT_SEED, 0.7);
    const reg = new Float64Array(BIOME_COUNT);
    landRegions(px, pz, DEFAULT_SEED, reg);
    const snowLine = lastSnowLine();

    let converted = 0;
    for (let s = 0; s < 160; s++) {
      const days = (s + 0.5) / SLOTS_PER_DAY;
      weatherAt(DEFAULT_SEED, days, px, pz, 10, out);
      const lowId = out.id;
      if (lowId === 'drizzle' || lowId === 'rain' || lowId === 'storm' || lowId === 'sunshower') {
        weatherAt(DEFAULT_SEED, days, px, pz, Math.max(snowLine + 40, 1400), out);
        expect(out.id).toBe(lowId === 'storm' ? 'blizzard' : 'snow');
        expect(out.snow).toBeGreaterThan(0);
        expect(out.rain).toBe(0);
        converted++;
      }
    }
    expect(converted).toBeGreaterThan(5);

    // Volcanic biome stays snow-free even at extreme altitude.
    const [vx, vz] = findBiomePoint('volcanic', DEFAULT_SEED, 0.55);
    for (let s = 0; s < 60; s++) {
      weatherAt(DEFAULT_SEED, (s + 0.5) / SLOTS_PER_DAY, vx, vz, 2200, out);
      expect(out.snow).toBe(0);
      expect(out.snowDrop).toBe(0);
      expect(out.id === 'snow' || out.id === 'blizzard').toBe(false);
    }
  });

  it('retains lagged wetness after rain stops and lowers snowDrop during snow', () => {
    const out = createWeatherFrame();
    const [rx, rz, ry] = findBiomePoint('rainforest', DEFAULT_SEED, 0.65);

    let wetLagChecked = false;
    for (let s = 2; s < 180; s++) {
      weatherAt(DEFAULT_SEED, (s - 1 + 0.5) / SLOTS_PER_DAY, rx, rz, ry, out);
      const prevId = out.id;
      weatherAt(DEFAULT_SEED, (s + 0.5) / SLOTS_PER_DAY, rx, rz, ry, out);
      if ((prevId === 'rain' || prevId === 'storm') && (out.id === 'clear' || out.id === 'partlyCloudy')) {
        expect(out.wetness).toBeGreaterThan(0.25);
        wetLagChecked = true;
        break;
      }
    }
    expect(wetLagChecked).toBe(true);

    const [tx, tz, ty] = findBiomePoint('tundra', DEFAULT_SEED, 0.65);
    let maxSnowDrop = 0;
    for (let s = 0; s < 80; s++) {
      weatherAt(DEFAULT_SEED, (s + 0.5) / SLOTS_PER_DAY, tx, tz, ty, out);
      if (out.snowDrop > maxSnowDrop) maxSnowDrop = out.snowDrop;
      expect(out.snowDrop).toBeGreaterThanOrEqual(0);
      expect(out.snowDrop).toBeLessThanOrEqual(120);
    }
    expect(maxSnowDrop).toBeGreaterThan(30);
  });

  it('produces coherent weather overrides and storm lightning flash descriptors', () => {
    const out = createWeatherFrame();
    const natural = createWeatherFrame();
    weatherAt(DEFAULT_SEED, 2.5, 500, 500, 30, natural);
    weatherAt(DEFAULT_SEED, 2.5, 500, 500, 30, out, 'storm');
    expect(out.id).toBe('storm');
    expect(out.nextId).toBe('storm');
    expect(out.rain).toBe(1);
    expect(out.lightningProb).toBeGreaterThan(0.7);
    expect(out.forecast).toEqual(natural.forecast);
    expect(out.windX).toBeCloseTo(natural.windX, 9);

    // Storm bolt activates deterministically at least once across short strike windows.
    let sawBolt = false;
    for (let i = 0; i < 600; i++) {
      weatherAt(DEFAULT_SEED, 2.5 + i * 0.00012, 500, 500, 30, out, 'storm');
      if (out.bolt.active) {
        expect(out.bolt.flash).toBeGreaterThan(0);
        expect(out.flashIntensity).toBeGreaterThan(0);
        expect(out.bolt.id).toBeGreaterThan(0);
        sawBolt = true;
        break;
      }
    }
    expect(sawBolt).toBe(true);
  });

  it('modifies biomeAir, ambientTemp, and hero noise masking without breaking legacy callers', () => {
    const clear = createWeatherFrame();
    const storm = createWeatherFrame();
    const blizzard = createWeatherFrame();
    const heat = createWeatherFrame();
    const overcast = createWeatherFrame();
    weatherAt(DEFAULT_SEED, 2.5, 500, 500, 30, clear, 'clear');
    weatherAt(DEFAULT_SEED, 2.5, 500, 500, 30, storm, 'storm');
    weatherAt(DEFAULT_SEED, 2.5, 500, 500, 30, blizzard, 'blizzard');
    weatherAt(DEFAULT_SEED, 2.5, 500, 500, 30, heat, 'heatHaze');
    weatherAt(DEFAULT_SEED, 2.5, 500, 500, 30, overcast, 'overcast');

    const baseAir = createBiomeAir();
    const stormAir = createBiomeAir();
    biomeAir(500, 40, 500, DEFAULT_SEED, baseAir);
    biomeAir(500, 40, 500, DEFAULT_SEED, stormAir, storm);
    expect(stormAir.haze).toBeGreaterThan(baseAir.haze);
    expect(stormAir.mist).toBeGreaterThan(baseAir.mist);
    expect(stormAir.tint[0]).toBeLessThan(baseAir.tint[0]);

    const baseDay = ambientTemp(500, 30, 500, DEFAULT_SEED, 15);
    const baseNight = ambientTemp(500, 30, 500, DEFAULT_SEED, 3);
    const overDay = ambientTemp(500, 30, 500, DEFAULT_SEED, 15, overcast);
    const overNight = ambientTemp(500, 30, 500, DEFAULT_SEED, 3, overcast);
    expect(overDay - overNight).toBeLessThan((baseDay - baseNight) * 0.65);

    const baseMid = ambientTemp(500, 30, 500, DEFAULT_SEED, 9);
    const rain = createWeatherFrame();
    weatherAt(DEFAULT_SEED, 2.5, 500, 500, 30, rain, 'rain');
    expect(ambientTemp(500, 30, 500, DEFAULT_SEED, 9, rain) - baseMid).toBeLessThanOrEqual(-3);
    expect(ambientTemp(500, 30, 500, DEFAULT_SEED, 9, rain) - baseMid).toBeGreaterThanOrEqual(-5);
    expect(ambientTemp(500, 30, 500, DEFAULT_SEED, 9, blizzard) - baseMid).toBeLessThanOrEqual(-8);
    expect(ambientTemp(500, 30, 500, DEFAULT_SEED, 9, blizzard) - baseMid).toBeGreaterThanOrEqual(-14);
    expect(ambientTemp(500, 30, 500, DEFAULT_SEED, 9, heat) - baseMid).toBeGreaterThanOrEqual(4);
    expect(ambientTemp(500, 30, 500, DEFAULT_SEED, 9, heat) - baseMid).toBeLessThanOrEqual(7);

    const h = createHeroState(0, 0, 0, DEFAULT_SEED);
    h.move = 'ground';
    h.vx = 5;
    h.sprinting = true;
    expect(heroNoise(h, 0.5)).toBeCloseTo(heroNoise(h) * 0.5, 9);

    const m = createNoiseMeter();
    const raw = stepNoise(m, 1 / 60, 0.9);
    const m2 = createNoiseMeter();
    const masked = stepNoise(m2, 1 / 60, 0.9, 0.4);
    expect(masked).toBeCloseTo(raw * 0.6, 9);
  });
});
