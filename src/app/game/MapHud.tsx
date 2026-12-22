'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Moon, Sun, Sunrise, Sunset } from 'lucide-react';
import { useEngineStats, useWeatherState, type StatsStore } from '@/lib/engine/statsStore';
import { characterOf } from '@/lib/hero/characters';
import { tempFraction, tempWord } from '@/lib/map/gauges';
import { NO_CLOUD_MAP, type MapHudState } from '@/lib/map/mapHud';
import { tileService } from '@/lib/map/tileService';
import { clockText5, dayPhase } from '@/lib/sky/clock';
import type { WeatherId } from '@/lib/weather';
import { MAP_GROUND, drawArrow, drawEdgePointer, drawPeer, drawTiles } from './mapDraw';

/**
 * The corner of the screen the map lives in, after Tears of the Kingdom, kept flat and quiet: a round
 * minimap that turns with the view (the hero's arrow always up, a pale cone for what the camera sees, a
 * small N and the hero's coordinates along the rim), the temperature gauge and the sound meter beside it,
 * the time of day under them in steps of five minutes. Other players are on the minimap: a dot where they
 * are in reach, a pointer on the rim towards them where they are not. The map is drawn in its own animation
 * frames from the engine's channel (mapHud.ts), not by React. Everything is sized by the screen's width, as
 * a console's HUD is by its screen's.
 */

const MINI_RADIUS = 360; // metres from the hero to the minimap's rim

type Sizes = { mini: number; gauge: number };

function sizesFor(width: number): Sizes {
  const mini = Math.round(Math.min(224, Math.max(128, width * 0.125)));
  return { mini, gauge: Math.round(mini * 0.225) };
}

function useHudSizes(): Sizes {
  const [sizes, setSizes] = useState(() => sizesFor(typeof window === 'undefined' ? 1440 : window.innerWidth));
  useEffect(() => {
    const onResize = () => setSizes((prev) => {
      const next = sizesFor(window.innerWidth);
      return next.mini === prev.mini ? prev : next;
    });
    onResize();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return sizes;
}

/** Piecewise-linear colour along the temperature scale (cold → hot): pale ice blue to amber. */
const TEMP_STOPS: ReadonlyArray<readonly [number, readonly [number, number, number]]> = [
  [0, [128, 214, 250]], [0.3, [176, 232, 252]], [0.5, [238, 236, 220]], [0.72, [255, 196, 96]], [1, [255, 138, 42]],
];
function tempColour(t: number): string {
  for (let k = 1; k < TEMP_STOPS.length; k++) {
    const [t1, c1] = TEMP_STOPS[k];
    if (t <= t1) {
      const [t0, c0] = TEMP_STOPS[k - 1];
      const u = (t - t0) / (t1 - t0);
      return `rgb(${c0.map((v, i) => Math.round(v + (c1[i] - v) * u)).join(',')})`;
    }
  }
  const last = TEMP_STOPS[TEMP_STOPS.length - 1][1];
  return `rgb(${last.join(',')})`;
}

/** The dark, translucent disc the gauges sit on. */
const DISC = 'relative rounded-full bg-[#222b30]/70 ring-1 ring-white/[0.13] backdrop-blur-[2px]';

/** A coordinate as the rim prints it: a sign for the south and west, four digits at least. */
const coord = (n: number) => `${n < 0 ? '-' : ''}${String(Math.abs(Math.round(n))).padStart(4, '0')}`;

// ---- the minimap ----------------------------------------------------------------------------

const Minimap = React.memo(function Minimap({ mapHud, size }: { mapHud: MapHudState; size: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    const svc = tileService();
    const R = size / 2;
    const mpp = (2 * MINI_RADIUS) / size;
    const small = size * 0.045; // the arrow, the dots: they grow with the map
    let raf = 0, sig = '';
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const m = mapHud;
      if (!m.live || document.hidden) return;
      // (nothing moved, nothing arrived: the picture is as it was)
      let s = `${svc.arrived}|${m.seed}|${m.world}|${m.x.toFixed(1)}|${m.y.toFixed(0)}|${m.z.toFixed(1)}|${m.heading.toFixed(3)}|${m.facing.toFixed(3)}|${m.peerCount}`;
      for (let k = 0; k < m.peerCount; k++) s += `|${m.peers[k].x.toFixed(1)},${m.peers[k].z.toFixed(1)},${m.peers[k].yaw.toFixed(2)}`;
      if (s === sig) return;
      sig = s;

      const clouds = m.world === 'clouds';
      if (!clouds) {
        svc.setSeed(m.seed);
        svc.begin(m.x, m.z);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, size, size);
      ctx.save();
      ctx.beginPath();
      ctx.arc(R, R, R - 0.5, 0, Math.PI * 2);
      ctx.clip();
      ctx.fillStyle = MAP_GROUND;
      ctx.fillRect(0, 0, size, size);
      // the ground, turned so that the view faces up
      ctx.save();
      ctx.translate(R, R);
      ctx.rotate(-m.heading);
      if (!clouds) drawTiles(ctx, svc, m.x, m.z, mpp, R * 1.02);
      ctx.restore();
      if (clouds) {
        ctx.save();
        ctx.fillStyle = 'rgba(255,255,255,0.75)';
        ctx.font = `${Math.round(size * 0.065)}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillText(NO_CLOUD_MAP, R, R + size * 0.2);
        ctx.restore();
      }
      // muted: a slate wash over the colours, so that the markers are what the eye finds
      ctx.fillStyle = 'rgba(32,40,45,0.5)';
      ctx.fillRect(0, 0, size, size);
      // what the camera sees: a pale cone fading out towards the rim
      const cone = ctx.createRadialGradient(R, R, 0, R, R, R);
      cone.addColorStop(0, 'rgba(255,255,255,0.2)');
      cone.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.beginPath();
      ctx.moveTo(R, R);
      ctx.arc(R, R, R, -Math.PI / 2 - Math.PI / 4, -Math.PI / 2 + Math.PI / 4);
      ctx.closePath();
      ctx.fillStyle = cone;
      ctx.fill();

      // markers, upright: world → map (z is north) → turned by the heading
      const ch = Math.cos(m.heading), sh = Math.sin(m.heading);
      const place = (x: number, z: number): [number, number] => {
        const sx = (x - m.x) / mpp, sy = -(z - m.z) / mpp;
        return [sx * ch + sy * sh, -sx * sh + sy * ch];
      };
      for (let k = 0; k < m.peerCount; k++) {
        const p = m.peers[k];
        const [px, py] = place(p.x, p.z);
        const d = Math.hypot(px, py), colour = characterOf(p.char).swatch;
        if (d <= R - small * 2.4) drawPeer(ctx, R + px, R + py, p.yaw - m.heading, colour, small * 0.62);
        else drawEdgePointer(ctx, R + (px / d) * (R - small * 1.7), R + (py / d) * (R - small * 1.7), Math.atan2(px, -py), colour, small * 0.85);
      }
      drawArrow(ctx, R, R, m.facing - m.heading, small * 1.05);

      // north, and the hero's x, z and height along the lower rim, each tilted to the curve
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const fontPx = Math.round(size * 0.064);
      ctx.font = `600 ${fontPx}px ui-sans-serif, system-ui, sans-serif`;
      const [nx, ny] = place(m.x, m.z + mpp * (R - fontPx * 1.1));
      ctx.fillStyle = 'rgba(255,255,255,0.92)';
      ctx.fillText('N', R + nx, R + ny);
      ctx.font = `500 ${fontPx}px ui-sans-serif, system-ui, sans-serif`;
      const label = [coord(m.x), coord(m.z), coord(m.y)];
      for (let k = 0; k < 3; k++) {
        const a = ((k - 1) * 33 * Math.PI) / 180; // from straight down
        ctx.save();
        ctx.translate(R + Math.sin(a) * (R - fontPx * 1.15), R + Math.cos(a) * (R - fontPx * 1.15));
        ctx.rotate(-a);
        ctx.fillStyle = 'rgba(255,255,255,0.78)';
        ctx.fillText(label[k], 0, 0);
        ctx.restore();
      }
      ctx.restore();

      ctx.beginPath();
      ctx.arc(R, R, R - 0.7, 0, Math.PI * 2);
      ctx.lineWidth = 1.3;
      ctx.strokeStyle = 'rgba(255,255,255,0.55)';
      ctx.stroke();
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [mapHud, size]);
  return <canvas ref={ref} style={{ width: size, height: size }} className="rounded-full" aria-hidden />;
});

// ---- the temperature gauge --------------------------------------------------------------------

const SEGMENTS = 9;
const SWEEP = 270; // degrees of arc, open at the bottom
const GAP = 5;     // degrees between segments

const TempGauge = React.memo(function TempGauge({ temp, size }: { temp: number; size: number }) {
  const f = tempFraction(temp);
  const c = size / 2;
  const r = size * 0.35;
  const seg = (SWEEP - GAP * (SEGMENTS - 1)) / SEGMENTS;
  const at = (deg: number) => {
    const a = (deg * Math.PI) / 180;
    return [c + Math.sin(a) * r, c - Math.cos(a) * r] as const;
  };
  const arcs = [];
  for (let k = 0; k < SEGMENTS; k++) {
    const a0 = -SWEEP / 2 + k * (seg + GAP), a1 = a0 + seg;
    const mid = (k + 0.5) / SEGMENTS;
    const [x0, y0] = at(a0), [x1, y1] = at(a1);
    arcs.push(
      <path
        key={k}
        d={`M${x0.toFixed(2)} ${y0.toFixed(2)}A${r} ${r} 0 0 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`}
        fill="none" stroke={mid <= f + 0.5 / SEGMENTS ? tempColour(mid) : 'rgba(255,255,255,0.16)'} strokeWidth={size * 0.115}
      />,
    );
  }
  const needle = -SWEEP / 2 + SWEEP * f;
  return (
    <div className={DISC} style={{ width: size, height: size }} title={`${tempWord(temp)}: ${temp.toFixed(0)} °C`} data-hud="temperature">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden>
        {arcs}
        <g transform={`rotate(${needle} ${c} ${c})`}>
          <line x1={c} y1={c} x2={c} y2={c - size * 0.2} stroke="#fff" strokeWidth={size * 0.055} strokeLinecap="round" />
        </g>
        <circle cx={c} cy={c} r={size * 0.062} fill="#fff" />
        <text x={c} y={size * 0.9} textAnchor="middle" fontSize={size * 0.2} fontWeight="700" fill="#fff" fontFamily="ui-sans-serif, system-ui, sans-serif">°C</text>
      </svg>
    </div>
  );
});

// ---- the sound meter --------------------------------------------------------------------------

const COLUMNS = 26;

const SoundMeter = React.memo(function SoundMeter({ mapHud, size }: { mapHud: MapHudState; size: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    const trace = new Float32Array(COLUMNS);
    let raf = 0, pushed = 0;
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      if (document.hidden) return;
      const n = mapHud.noise;
      // a new column of the trace about every 40 ms: as loud as the hero is, with the jitter of a voice on a scope,
      // and a faint tremor even at rest
      if (now - pushed > 40) {
        pushed = now;
        trace.copyWithin(0, 1);
        trace[COLUMNS - 1] = (0.05 + n * 0.95) * (Math.random() * 2 - 1) * (n < 0.02 ? 0.35 : 1);
      }
      // quiet: violet; loud: warm pink
      const hot = Math.min(1, Math.max(0, (n - 0.3) / 0.6));
      const colour = `rgb(${Math.round(168 + 87 * hot)},${Math.round(130 - 22 * hot)},${Math.round(236 - 100 * hot)})`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, size, size);
      const c = size / 2, w = size * 0.8, x0 = (size - w) / 2;
      ctx.beginPath();
      for (let k = 0; k < COLUMNS; k++) {
        const x = x0 + (w * k) / (COLUMNS - 1);
        // (the ends fade into the disc)
        const edge = Math.sin((Math.PI * k) / (COLUMNS - 1));
        const y = c + trace[k] * edge * size * 0.36;
        if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.lineWidth = Math.max(1.2, size * 0.04);
      ctx.strokeStyle = colour;
      ctx.stroke();
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [mapHud, size]);
  return (
    <div className={DISC} style={{ width: size, height: size }} title="Sound: how much noise you make" data-hud="sound">
      <canvas ref={ref} style={{ width: size, height: size }} aria-hidden />
    </div>
  );
});

// ---- the weather forecast strip -------------------------------------------------------------------

const WEATHER_SHORT: Record<WeatherId, string> = {
  clear: 'Clear',
  partlyCloudy: 'Partly Cloudy',
  overcast: 'Overcast',
  mist: 'Mist',
  heatHaze: 'Heat Haze',
  sunshower: 'Sunshower',
  drizzle: 'Drizzle',
  rain: 'Rain',
  storm: 'Storm',
  snow: 'Snow',
  blizzard: 'Blizzard',
  sandstorm: 'Sandstorm',
  ashfall: 'Ashfall',
};

const CLOUD_PATH = 'M6.8 16.5h10.2a3.3 3.3 0 0 0 .4-6.58 4.8 4.8 0 0 0-9.2-1.1A3.9 3.9 0 0 0 6.8 16.5Z';

function WeatherIcon({ id, size, active }: { id: WeatherId; size: number; active: boolean }) {
  const stroke = active ? '#ffffff' : 'rgba(255,255,255,0.62)';
  const sun = active ? '#fcd34d' : 'rgba(252,211,77,0.58)';
  const rain = active ? '#7dd3fc' : 'rgba(125,211,252,0.55)';
  const snow = active ? '#e0f2fe' : 'rgba(224,242,254,0.58)';
  const sand = active ? '#fbbf24' : 'rgba(251,191,36,0.58)';
  const ash = active ? '#a8a29e' : 'rgba(168,162,158,0.52)';
  const ember = active ? '#fb923c' : 'rgba(251,146,60,0.45)';
  const bolt = active ? '#fde047' : 'rgba(253,224,71,0.6)';

  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {id === 'clear' && (
        <>
          <circle cx="12" cy="12" r="4.2" fill={sun} stroke={sun} strokeWidth="1.5" />
          <path d="M12 2.8v2.2M12 19v2.2M2.8 12h2.2M19 12h2.2M5.5 5.5l1.6 1.6M16.9 16.9l1.6 1.6M18.5 5.5l-1.6 1.6M7.1 16.9l-1.6 1.6" stroke={sun} strokeWidth="1.8" />
        </>
      )}
      {id === 'partlyCloudy' && (
        <>
          <circle cx="16.2" cy="7.8" r="3.1" fill={sun} stroke={sun} strokeWidth="1.2" />
          <path d="M16.2 2.4v1.3M21.6 7.8h-1.3M20 4l-.9.9" stroke={sun} strokeWidth="1.5" />
          <path d="M5.5 18.2h10.4a3.1 3.1 0 0 0 .3-6.18 4.6 4.6 0 0 0-8.85-.95A3.6 3.6 0 0 0 5.5 18.2Z" fill="rgba(255,255,255,0.22)" stroke={stroke} strokeWidth="1.7" />
        </>
      )}
      {id === 'overcast' && (
        <>
          <path d="M10.5 12h8a2.5 2.5 0 0 0 .25-4.98 3.6 3.6 0 0 0-6.9-.8" stroke={active ? 'rgba(255,255,255,0.58)' : 'rgba(255,255,255,0.34)'} strokeWidth="1.5" />
          <path d={CLOUD_PATH} fill="rgba(203,213,225,0.24)" stroke={stroke} strokeWidth="1.8" />
        </>
      )}
      {id === 'mist' && (
        <>
          <path d="M4.5 8h11M7.5 12h12M4.5 16h10M11 19.5h7.5" stroke={stroke} strokeWidth="1.85" />
        </>
      )}
      {id === 'heatHaze' && (
        <>
          <circle cx="12" cy="8.2" r="3.4" fill={ember} stroke={sun} strokeWidth="1.4" />
          <path d="M4.5 13.8q2.2-1.8 4.5 0t4.5 0 4.5 0" stroke={sun} strokeWidth="1.7" />
          <path d="M5.5 17.8q2-1.6 4 0t4 0 4 0" stroke={ember} strokeWidth="1.7" />
        </>
      )}
      {id === 'sunshower' && (
        <>
          <circle cx="16.4" cy="6.6" r="2.6" fill={sun} stroke={sun} strokeWidth="1.2" />
          <path d="M5.6 15.2h9.8a2.8 2.8 0 0 0 .3-5.58 4.2 4.2 0 0 0-8.1-.88A3.3 3.3 0 0 0 5.6 15.2Z" fill="rgba(255,255,255,0.18)" stroke={stroke} strokeWidth="1.6" />
          <path d="M8.5 17.6l-1 2.8M12.5 17.6l-1 2.8M16.2 17.6l-1 2.8" stroke={rain} strokeWidth="1.7" />
        </>
      )}
      {id === 'drizzle' && (
        <>
          <path d="M6.8 14.8h10.2a3.3 3.3 0 0 0 .4-6.58 4.8 4.8 0 0 0-9.2-1.1A3.9 3.9 0 0 0 6.8 14.8Z" fill="rgba(255,255,255,0.16)" stroke={stroke} strokeWidth="1.65" />
          <path d="M8.2 17.6l-.5 1.6M12.2 18l-.5 1.6M16.2 17.4l-.5 1.6" stroke={rain} strokeWidth="1.75" />
        </>
      )}
      {id === 'rain' && (
        <>
          <path d="M6.8 14.2h10.2a3.3 3.3 0 0 0 .4-6.58 4.8 4.8 0 0 0-9.2-1.1A3.9 3.9 0 0 0 6.8 14.2Z" fill="rgba(148,163,184,0.28)" stroke={stroke} strokeWidth="1.65" />
          <path d="M8 16.8l-1.4 3.8M12.5 16.8l-1.4 3.8M17 16.8l-1.4 3.8" stroke={rain} strokeWidth="1.85" />
        </>
      )}
      {id === 'storm' && (
        <>
          <path d="M6.4 13.8h10.8a3.1 3.1 0 0 0 .4-6.18 4.6 4.6 0 0 0-8.9-1.05A3.6 3.6 0 0 0 6.4 13.8Z" fill="rgba(100,116,139,0.45)" stroke={stroke} strokeWidth="1.65" />
          <path d="M12.7 13.2l-2.6 4.1h2.4l-1.5 4.2 4.3-5.2h-2.5l1.5-3.1Z" fill={bolt} stroke={bolt} strokeWidth="0.7" />
          <path d="M7.6 16.5l-1 2.7M17.2 16.5l-1 2.7" stroke={rain} strokeWidth="1.6" />
        </>
      )}
      {id === 'snow' && (
        <>
          <path d="M6.8 13.8h10.2a3.2 3.2 0 0 0 .4-6.38 4.6 4.6 0 0 0-8.9-1.05A3.7 3.7 0 0 0 6.8 13.8Z" fill="rgba(224,242,254,0.18)" stroke={stroke} strokeWidth="1.6" />
          <circle cx="8.2" cy="17.2" r="1.15" fill={snow} />
          <circle cx="12.2" cy="19.4" r="1.2" fill={snow} />
          <circle cx="16.2" cy="17.1" r="1.15" fill={snow} />
        </>
      )}
      {id === 'blizzard' && (
        <>
          <path d="M3.5 8.5h12.2a2.2 2.2 0 1 0-1.6-3.7" stroke={snow} strokeWidth="1.75" />
          <path d="M3.5 12.6h15.3a2.2 2.2 0 1 1-1.5 3.8" stroke={stroke} strokeWidth="1.75" />
          <circle cx="6.2" cy="17.2" r="1.15" fill={snow} />
          <circle cx="10.8" cy="19" r="1.25" fill={snow} />
          <circle cx="14.5" cy="16.8" r="1.05" fill={snow} />
        </>
      )}
      {id === 'sandstorm' && (
        <>
          <path d="M3.8 8.2q4-2.2 8 0t8-0.6" stroke={sand} strokeWidth="1.8" />
          <path d="M3.2 12.5q4.5-2.1 9 0t8.6-.4" stroke={sand} strokeWidth="1.8" />
          <path d="M4.6 16.8q4-1.8 8 0t6.8-.3" stroke={active ? 'rgba(251,191,36,0.75)' : 'rgba(251,191,36,0.4)'} strokeWidth="1.6" />
          <circle cx="7" cy="19.6" r="0.95" fill={sand} />
          <circle cx="13.5" cy="19.8" r="0.95" fill={sand} />
        </>
      )}
      {id === 'ashfall' && (
        <>
          <path d="M6.8 13.8h10.2a3.2 3.2 0 0 0 .4-6.38 4.6 4.6 0 0 0-8.9-1.05A3.7 3.7 0 0 0 6.8 13.8Z" fill="rgba(87,83,78,0.52)" stroke={ash} strokeWidth="1.6" />
          <circle cx="7.8" cy="17.5" r="1.1" fill={ember} />
          <circle cx="12.1" cy="19.3" r="1.0" fill={ash} />
          <circle cx="16.1" cy="17.2" r="1.05" fill={ember} />
          <circle cx="14.1" cy="15.8" r="0.7" fill={ash} />
        </>
      )}
    </svg>
  );
}

const WeatherStrip = React.memo(function WeatherStrip({ statsStore, size }: { statsStore: StatsStore; size: number }) {
  const w = useWeatherState(statsStore);
  if (!w) return null;
  const icon = Math.round(size * 0.34);
  const charge = w.lightningCharge > 0.05;
  const slots: [WeatherId, WeatherId, WeatherId, WeatherId] = [w.weather, w.forecast[0], w.forecast[1], w.forecast[2]];
  const tip = `${w.weatherLabel}${charge ? ' · Lightning danger!' : ''} · Next: ${WEATHER_SHORT[slots[1]]}, ${WEATHER_SHORT[slots[2]]}, ${WEATHER_SHORT[slots[3]]}`;
  return (
    <div
      title={tip}
      data-hud="weather"
      data-weather={w.weather}
      data-lightning-warn={charge ? '1' : '0'}
      className={`flex items-center rounded-full bg-[#222b30]/70 backdrop-blur-[2px] transition-shadow ${
        charge
          ? 'ring-2 ring-amber-300/90 shadow-[0_0_12px_rgba(56,189,248,0.75)] animate-pulse'
          : 'ring-1 ring-white/[0.13]'
      }`}
      style={{ gap: size * 0.14, padding: `${size * 0.14}px ${size * 0.22}px` }}
    >
      {slots.map((id, k) => (
        <span key={k} className={`relative flex ${k === 0 ? 'opacity-100' : 'opacity-65'}`}>
          {k === 0 && (
            <span
              className={`absolute left-1/2 -translate-x-1/2 border-x-transparent ${charge ? 'border-t-amber-300' : 'border-t-white/90'}`}
              style={{ top: -size * 0.11, borderWidth: `${size * 0.065}px ${size * 0.055}px 0` }}
            />
          )}
          <WeatherIcon id={id} size={icon} active={k === 0} />
        </span>
      ))}
    </div>
  );
});

// ---- the time of day ------------------------------------------------------------------------------

const PHASE_ICONS = [Moon, Sunrise, Sun, Sunset] as const;
function phaseIndex(hour: number): number {
  switch (dayPhase(hour)) {
    case 'Night': return 0;
    case 'Dawn': case 'Sunrise': case 'Morning glow': return 1;
    case 'Morning': case 'Midday': case 'Afternoon': return 2;
    default: return 3;
  }
}

const TimeOfDay = React.memo(function TimeOfDay({ hour, size }: { hour: number; size: number }) {
  const now = phaseIndex(hour);
  const icon = size * 0.3;
  return (
    <div className="flex flex-col items-start" style={{ gap: size * 0.1 }}>
      <span className="pl-0.5 font-normal leading-none tracking-wide tabular-nums text-white/95" style={{ fontSize: size * 0.33 }} data-hud="clock">
        {clockText5(hour)}
      </span>
      <div className="flex items-center rounded-full bg-[#222b30]/70 ring-1 ring-white/[0.13] backdrop-blur-[2px]" style={{ gap: size * 0.2, padding: `${size * 0.19}px ${size * 0.26}px` }}>
        {PHASE_ICONS.map((Icon, k) => (
          <span key={k} className="relative flex">
            {k === now && <span className="absolute left-1/2 -translate-x-1/2 border-x-transparent border-t-white/90" style={{ top: -size * 0.15, borderWidth: `${size * 0.07}px ${size * 0.06}px 0` }} />}
            <Icon className={k === now ? 'text-white' : 'text-white/30'} style={{ width: icon, height: icon }} strokeWidth={k === now ? 2.2 : 1.7} />
          </span>
        ))}
      </div>
    </div>
  );
});

// ---- the cluster ----------------------------------------------------------------------------------

export const MapHud = React.memo(function MapHud({ statsStore, mapHud, onOpen }: { statsStore: StatsStore; mapHud: MapHudState; onOpen: () => void }) {
  const stats = useEngineStats(statsStore);
  const { mini, gauge } = useHudSizes();
  return (
    <div className="pointer-events-none absolute bottom-4 right-4 z-20 flex select-none items-end font-sans" style={{ gap: mini * 0.07 }}>
      <div className="flex flex-col items-end" style={{ gap: gauge * 0.22 }}>
        <TempGauge temp={mapHud.temp} size={gauge} />
        <SoundMeter mapHud={mapHud} size={gauge} />
        <div className="mt-1 flex flex-col items-start self-stretch" style={{ gap: gauge * 0.16 }}>
          <WeatherStrip statsStore={statsStore} size={gauge} />
          <TimeOfDay hour={Math.floor((stats?.hour ?? 12) * 12) / 12} size={gauge} />
        </div>
      </div>
      <button
        type="button"
        onClick={onOpen}
        title="Open the map"
        aria-label="Open the map"
        data-hud="minimap"
        className="pointer-events-auto cursor-pointer rounded-full outline-none focus-visible:ring-2 focus-visible:ring-white/70"
      >
        <Minimap mapHud={mapHud} size={mini} />
      </button>
    </div>
  );
});
