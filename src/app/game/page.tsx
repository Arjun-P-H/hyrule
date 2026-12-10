'use client';

import { Fragment, useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import {
  Compass,
  Maximize2,
  Minimize2,
  Sliders,
  Sparkles,
  ArrowLeft,
  Move,
  PersonStanding,
  RotateCcw,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { SeedControl } from '@/components/terrain/SeedControl';
import { PresetSelector } from '@/components/terrain/PresetSelector';
import { useTerrainEngine } from '@/lib/engine/useTerrainEngine';
import { useSeedState } from '@/lib/engine/useSeedState';
import {
  CAMERA,
  CONTROLS_LEGEND,
  DEFAULT_SEED,
  type PresetId,
} from '@/lib/constants';

const SPEED_OPTIONS = [1, 2, 3] as const;
const FOV_OPTIONS = [
  { deg: 60, label: '60°' },
  { deg: 75, label: '75°' },
  { deg: 90, label: '90°' },
] as const;
const SENSITIVITY_OPTIONS = [
  { val: 0.0012, label: 'Low' },
  { val: 0.0022, label: 'Med' },
  { val: 0.0038, label: 'High' },
] as const;

export default function GamePage() {
  const { seed, seedText, onSeedChange, randomizeSeed } = useSeedState(DEFAULT_SEED);
  const [preset, setPreset] = useState<PresetId>('med');
  const [showSettings, setShowSettings] = useState(false);
  const [showHud, setShowHud] = useState(true);
  const [isPointerLocked, setIsPointerLocked] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const [fov, setFov] = useState<number>(CAMERA.fov);
  const [sensitivity, setSensitivity] = useState<number>(CAMERA.sensitivity);
  const [speedMultiplier, setSpeedMultiplier] = useState<number>(1);

  const canvasRef = useRef<HTMLCanvasElement>(null);

  const { stats, error, respawn, toggleMode } = useTerrainEngine({
    canvasRef,
    seed,
    preset,
    fov,
    sensitivity,
    speedMultiplier,
    enablePointerLock: true,
    running: true,
    onPointerLockChange: setIsPointerLocked,
    onToggleHud: () => setShowHud((v) => !v),
  });

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  };

  useEffect(() => {
    const handleFsChange = () => {
      setIsFullscreen(!!document.fullscreenElement);
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => document.removeEventListener('fullscreenchange', handleFsChange);
  }, []);

  return (
    <TooltipProvider>
      <main className="relative h-screen w-screen overflow-hidden bg-black select-none font-sans">
        <h1 className="sr-only">W(x, y) Interactive WebGL2 Terrain Engine</h1>
        {/* Fullscreen Canvas */}
        <canvas
          ref={canvasRef}
          className="absolute inset-0 block h-full w-full cursor-crosshair touch-none focus:outline-none"
          tabIndex={0}
          role="img"
          aria-label="Fullscreen interactive procedural terrain raymarcher — click to lock mouse, WASD to move, F to toggle walk mode"
        />

        {/* Top Navigation, HUD & Quick Controls */}
        <div className="pointer-events-none absolute inset-x-4 top-4 z-30 flex flex-wrap items-start justify-between gap-2">
          <div className="pointer-events-auto flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <Link
              href="/"
              prefetch={false}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-stone-800 bg-stone-950/80 px-3 font-mono text-xs font-medium text-stone-300 backdrop-blur transition-all hover:bg-stone-900 hover:text-white"
            >
              <ArrowLeft className="size-3.5" /> Spec Console
            </Link>
            <span className="flex h-8 items-center rounded-md border border-emerald-500/40 bg-emerald-950/85 px-2.5 font-mono text-xs font-semibold text-emerald-300 backdrop-blur">
              <Sparkles className="mr-1.5 size-3.5" /> WebGL2 Terrain Engine
            </span>
          </div>

          {showHud && (
            <div className="flex min-w-[280px] flex-col gap-1.5 rounded-lg border border-stone-800/80 bg-stone-950/85 p-3 font-mono text-xs text-stone-200 shadow-2xl backdrop-blur-md">
              <div className="flex items-center justify-between border-b border-stone-800 pb-1.5">
                <span className="text-sm font-bold text-emerald-400">
                  {stats ? stats.fps : '—'} <span className="text-[10px] font-normal text-stone-400">FPS</span>
                </span>
                <span className="rounded bg-stone-800 px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-stone-300">
                  {preset} quality
                </span>
              </div>
              <div className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-1 pt-0.5 text-[11px] tabular-nums">
                <span className="text-stone-400">Mode:</span>
                <span className="text-right font-semibold uppercase text-amber-300">
                  {stats ? `${stats.mode}${stats.mode === 'walk' ? (stats.grounded ? ' (ground)' : ' (air)') : ''}` : 'fly'}
                </span>
                <span className="text-stone-400">Pos (X,Y,Z):</span>
                <span className="text-right text-stone-200">
                  {stats ? `${stats.x.toFixed(1)}, ${stats.y.toFixed(1)}, ${stats.z.toFixed(1)}` : '—'}
                </span>
                <span className="text-stone-400">Chunk Origin:</span>
                <span className="text-right text-stone-400">
                  {stats ? `[${stats.originX}, ${stats.originZ}]` : '[—]'}
                </span>
                <span className="text-stone-400">Resolution:</span>
                <span className="text-right text-stone-300">{stats ? `${stats.resPct}% native` : '—'}</span>
              </div>
            </div>
          )}
        </div>

          {/* Top Right Quick Controls */}
          <div className="relative pointer-events-auto flex flex-wrap items-center gap-2">
          <PresetSelector preset={preset} onChange={setPreset} variant="compact" />

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={toggleMode}
                className="flex h-8 items-center gap-1.5 border-stone-800 bg-stone-950/80 px-2.5 font-mono text-xs text-stone-300 backdrop-blur hover:bg-stone-900 hover:text-emerald-400"
              >
                {stats?.mode === 'walk' ? (
                  <>
                    <PersonStanding className="size-3.5 text-amber-400" />
                    <span>WALK</span>
                  </>
                ) : (
                  <>
                    <Compass className="size-3.5 text-emerald-400" />
                    <span>FLY</span>
                  </>
                )}
              </Button>
            </TooltipTrigger>
            <TooltipContent className="border-stone-700 bg-stone-900 font-mono text-xs">
              Toggle Walk / Flight Mode (F)
            </TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="icon"
                onClick={respawn}
                aria-label="Respawn at spawn point"
                className="h-8 w-8 border-stone-800 bg-stone-950/80 text-stone-300 backdrop-blur hover:bg-stone-900 hover:text-emerald-400"
              >
                <RotateCcw className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent className="border-stone-700 bg-stone-900 font-mono text-xs">
              Respawn at Spawn Point (R)
            </TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="icon"
                onClick={() => setShowSettings((v) => !v)}
                aria-label="Engine settings"
                aria-expanded={showSettings}
                className="h-8 w-8 border-stone-800 bg-stone-950/80 text-stone-300 backdrop-blur hover:bg-stone-900"
              >
                <Sliders className="size-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent className="border-stone-700 bg-stone-900 font-mono text-xs">
              World Settings &amp; Seed
            </TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="icon"
                onClick={toggleFullscreen}
                aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
                className="h-8 w-8 border-stone-800 bg-stone-950/80 text-stone-300 backdrop-blur hover:bg-stone-900"
              >
                {isFullscreen ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
              </Button>
            </TooltipTrigger>
            <TooltipContent className="border-stone-700 bg-stone-900 font-mono text-xs">
              Toggle Fullscreen
            </TooltipContent>
          </Tooltip>

          {/* Settings Modal Popover */}
          {showSettings && (
            <div className="pointer-events-auto absolute right-0 top-full z-30 mt-2 flex max-h-[65vh] w-80 max-w-[calc(100vw-2rem)] flex-col gap-3 overflow-y-auto rounded-lg border border-stone-800 bg-stone-950/95 p-4 font-mono text-xs text-stone-200 shadow-2xl backdrop-blur-md">
              <div className="flex items-center justify-between border-b border-stone-800 pb-2">
                <span className="font-semibold uppercase tracking-wider text-stone-100">
                  Engine Settings
                </span>
                <button
                  type="button"
                  onClick={() => setShowSettings(false)}
                  aria-label="Close settings"
                  className="text-sm text-stone-400 hover:text-stone-200"
                >
                  ✕
                </button>
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="game-seed-input" className="text-[11px] text-stone-400">
                  Terrain Seed (uint32)
                </label>
                <SeedControl
                  id="game-seed-input"
                  seedText={seedText}
                  onSeedChange={onSeedChange}
                  onRandomize={randomizeSeed}
                  size="sm"
                  inputClassName="border-stone-800 bg-stone-900"
                  buttonClassName="border-stone-800 bg-stone-900"
                />
              </div>

              <div className="flex items-center justify-between border-t border-stone-800/80 pt-1">
                <span className="text-[11px] text-stone-400">Flight Speed</span>
                <div className="flex gap-1">
                  {SPEED_OPTIONS.map((mult) => (
                    <button
                      key={mult}
                      type="button"
                      onClick={() => setSpeedMultiplier(mult)}
                      aria-pressed={speedMultiplier === mult}
                      className={`rounded border px-2 py-0.5 font-mono text-[11px] transition-colors ${
                        speedMultiplier === mult
                          ? 'border-emerald-500 bg-emerald-500/20 font-bold text-emerald-300'
                          : 'border-stone-800 bg-stone-900 text-stone-400 hover:text-stone-200'
                      }`}
                    >
                      {mult}x
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between border-t border-stone-800/80 pt-1">
                <span className="text-[11px] text-stone-400">Field of View</span>
                <div className="flex gap-1">
                  {FOV_OPTIONS.map((opt) => (
                    <button
                      key={opt.deg}
                      type="button"
                      onClick={() => setFov(opt.deg)}
                      aria-pressed={fov === opt.deg}
                      className={`rounded border px-2 py-0.5 font-mono text-[11px] transition-colors ${
                        fov === opt.deg
                          ? 'border-emerald-500 bg-emerald-500/20 font-bold text-emerald-300'
                          : 'border-stone-800 bg-stone-900 text-stone-400 hover:text-stone-200'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between border-t border-stone-800/80 pt-1">
                <span className="text-[11px] text-stone-400">Mouse Look</span>
                <div className="flex gap-1">
                  {SENSITIVITY_OPTIONS.map((opt) => (
                    <button
                      key={opt.label}
                      type="button"
                      onClick={() => setSensitivity(opt.val)}
                      aria-pressed={sensitivity === opt.val}
                      className={`rounded border px-2 py-0.5 font-mono text-[11px] transition-colors ${
                        sensitivity === opt.val
                          ? 'border-emerald-500 bg-emerald-500/20 font-bold text-emerald-300'
                          : 'border-stone-800 bg-stone-900 text-stone-400 hover:text-stone-200'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between border-t border-stone-800/80 pt-1">
                <span className="text-[11px] text-stone-400">Control Mode</span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={toggleMode}
                  className="h-6 border-stone-800 bg-stone-900 px-2 font-mono text-[10px] uppercase text-stone-200"
                >
                  {stats?.mode ?? 'fly'} (F)
                </Button>
              </div>

              <div className="flex items-center justify-between border-t border-stone-800/80 pt-1">
                <span className="text-[11px] text-stone-400">HUD Overlay</span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setShowHud((v) => !v)}
                  className="h-6 border-stone-800 bg-stone-900 px-2 text-[10px]"
                >
                  {showHud ? 'Visible (H)' : 'Hidden (H)'}
                </Button>
              </div>
            </div>
          )}
          </div>
        </div>

        {/* Bottom Center Controls Banner */}
        <div className="pointer-events-none absolute inset-x-4 bottom-4 z-20 flex justify-center">
          <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 rounded-2xl border border-stone-800/80 bg-stone-950/80 px-4 py-2 font-mono text-[11px] text-stone-300 shadow-xl backdrop-blur-md xl:rounded-full">
            {CONTROLS_LEGEND.map((item, idx) => (
              <Fragment key={item.key}>
                {idx > 0 && <span className="hidden text-stone-600 xl:inline" aria-hidden="true">•</span>}
                <span className="whitespace-nowrap">
                  <strong className="text-emerald-400">{item.key}</strong> {item.action}
                </span>
              </Fragment>
            ))}
            <span className="hidden text-stone-600 xl:inline" aria-hidden="true">•</span>
            <span className="whitespace-nowrap text-amber-300">
              {isPointerLocked ? 'Mouse Locked (Esc to free)' : 'Click to Lock Mouse'}
            </span>
          </div>
        </div>

        {/* Pointer lock hint on canvas initial click */}
        {!isPointerLocked && (
          <div className="pointer-events-none absolute left-1/2 top-1/2 z-10 -translate-x-1/2 -translate-y-1/2 opacity-80 transition-opacity">
            <div className="flex animate-pulse items-center gap-2.5 rounded-xl border border-stone-700 bg-stone-950/90 px-5 py-2.5 font-mono text-xs text-stone-300 shadow-2xl backdrop-blur-md">
              <Move className="size-4 text-emerald-400" />
              <span>Click anywhere to lock mouse and look around</span>
            </div>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="absolute inset-0 z-50 flex items-center justify-center bg-stone-950/90 p-6"
          >
            <div className="max-w-md rounded-xl border border-red-900 bg-red-950/40 p-6 text-center">
              <h2 className="mb-2 font-bold text-red-400">WebGL Engine Error</h2>
              <p className="font-mono text-xs text-stone-300">{error}</p>
            </div>
          </div>
        )}
      </main>
    </TooltipProvider>
  );
}
