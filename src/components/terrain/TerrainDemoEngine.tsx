'use client';

import { useEffect, type RefObject } from 'react';
import { useTerrainEngine, type EngineStats } from '@/lib/engine/useTerrainEngine';
import type { PresetId } from '@/lib/constants';

export default function TerrainDemoEngine({
  canvasRef,
  seed,
  preset,
  running,
  onStats,
  onError,
  onRegisterRespawn,
}: {
  canvasRef: RefObject<HTMLCanvasElement | null>;
  seed: number;
  preset: PresetId;
  running: boolean;
  onStats: (stats: EngineStats | null) => void;
  onError: (error: string | null) => void;
  onRegisterRespawn: (fn: (() => void) | null) => void;
}) {
  const { stats, error, respawn } = useTerrainEngine({
    canvasRef,
    seed,
    preset,
    enabled: true,
    running,
    enablePointerLock: false,
  });

  useEffect(() => {
    onStats(stats);
  }, [onStats, stats]);

  useEffect(() => {
    onError(error);
  }, [onError, error]);

  useEffect(() => {
    onRegisterRespawn(respawn);
    return () => onRegisterRespawn(null);
  }, [onRegisterRespawn, respawn]);

  return null;
}
