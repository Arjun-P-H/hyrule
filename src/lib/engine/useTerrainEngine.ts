'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { elevation, updatePlayer, type PlayerState } from '@/lib/terrainMath';
import {
  CAMERA,
  CHUNK_SIZE,
  DEFAULT_SEED,
  PLAYER,
  PRESET_BY_ID,
  SPAWN,
  type PresetId,
} from '@/lib/constants';
import { initTerrainGL, type TerrainGLResources } from '@/lib/engine/webglProgram';
import { bindTerrainInput } from '@/lib/engine/inputController';

type CamMode = 'walk' | 'fly';

export type EngineStats = {
  fps: number;
  x: number;
  y: number;
  z: number;
  mode: CamMode;
  grounded: boolean;
  originX: number;
  originZ: number;
  resPct: number;
};

type CamState = {
  yaw: number;
  pitch: number;
  mode: CamMode;
  fly: { x: number; y: number; z: number };
  flyVel: { x: number; y: number; z: number };
  player: PlayerState;
};

export type TerrainEngineOptions = {
  canvasRef: RefObject<HTMLCanvasElement | null>;
  seed?: number;
  preset?: PresetId;
  fov?: number;
  sensitivity?: number;
  speedMultiplier?: number;
  enablePointerLock?: boolean;
  enabled?: boolean;
  running?: boolean;
  onPointerLockChange?: (locked: boolean) => void;
  onToggleHud?: () => void;
};

function createPlayerState(x: number, y: number, z: number): PlayerState {
  return { x, y, z, vx: 0, vy: 0, vz: 0, grounded: false };
}

export function useTerrainEngine({
  canvasRef,
  seed = DEFAULT_SEED,
  preset = 'med',
  fov = CAMERA.fov,
  sensitivity = CAMERA.sensitivity,
  speedMultiplier = 1.0,
  enablePointerLock = false,
  enabled = true,
  running = true,
  onPointerLockChange,
  onToggleHud,
}: TerrainEngineOptions) {
  const [stats, setStats] = useState<EngineStats | null>(null);
  const [error, setError] = useState<string | null>(null);

  const seedRef = useRef(seed);
  const presetRef = useRef(preset);
  const runRef = useRef(running);
  const fovRef = useRef(fov);
  const sensitivityRef = useRef(sensitivity);
  const speedMultiplierRef = useRef(speedMultiplier);
  const hudToggleRef = useRef(onToggleHud);
  const onPointerLockChangeRef = useRef(onPointerLockChange);

  const respawnTriggerRef = useRef<(() => void) | null>(null);
  const modeToggleRef = useRef<(() => void) | null>(null);
  const applySizeRef = useRef<(() => void) | null>(null);
  const syncLoopRef = useRef<(() => void) | null>(null);

  seedRef.current = seed;
  presetRef.current = preset;
  runRef.current = running;
  fovRef.current = fov;
  sensitivityRef.current = sensitivity;
  speedMultiplierRef.current = speedMultiplier;
  hudToggleRef.current = onToggleHud;
  onPointerLockChangeRef.current = onPointerLockChange;

  useEffect(() => {
    if (!enabled) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    let raf = 0;
    let loopActive = false;
    let contextLost = false;
    let ro: ResizeObserver | null = null;
    let resources: TerrainGLResources | null = null;
    let fence: WebGLSync | null = null;
    let unbindInput: (() => void) | null = null;
    const keys = new Set<string>();

    const stopLoop = () => {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      loopActive = false;
    };

    try {
      resources = initTerrainGL(canvas);
      const auto = { scale: resources.software ? 0.25 : 1.0, at: 0 };

      const initialGround = elevation(SPAWN.x, SPAWN.z, seedRef.current, 0);
      const cam: CamState = {
        yaw: SPAWN.yaw,
        pitch: SPAWN.pitch,
        mode: 'fly',
        fly: { x: SPAWN.x, y: initialGround + 30, z: SPAWN.z },
        flyVel: { x: 0, y: 0, z: 0 },
        player: createPlayerState(SPAWN.x, initialGround + PLAYER.height + PLAYER.groundBias, SPAWN.z),
      };

      const doRespawn = () => {
        const ground = elevation(SPAWN.x, SPAWN.z, seedRef.current, 0);
        cam.yaw = SPAWN.yaw;
        cam.pitch = SPAWN.pitch;
        cam.fly = { x: SPAWN.x, y: ground + 30, z: SPAWN.z };
        cam.flyVel = { x: 0, y: 0, z: 0 };
        cam.player = createPlayerState(SPAWN.x, ground + PLAYER.height + PLAYER.groundBias, SPAWN.z);
      };
      respawnTriggerRef.current = doRespawn;

      const doToggleMode = () => {
        if (cam.mode === 'fly') {
          cam.mode = 'walk';
          cam.player = createPlayerState(cam.fly.x, cam.fly.y, cam.fly.z);
        } else {
          cam.mode = 'fly';
          cam.fly = { x: cam.player.x, y: cam.player.y, z: cam.player.z };
          cam.flyVel = { x: 0, y: 0, z: 0 };
        }
      };
      modeToggleRef.current = doToggleMode;

      unbindInput = bindTerrainInput({
        canvas,
        enablePointerLock,
        keys,
        getSensitivity: () => sensitivityRef.current,
        onLookDelta: (dyaw, dpitch) => {
          cam.yaw += dyaw;
          cam.pitch = Math.max(-1.45, Math.min(1.45, cam.pitch + dpitch));
        },
        onToggleMode: doToggleMode,
        onRespawn: doRespawn,
        onToggleHud: () => hudToggleRef.current?.(),
        onPointerLockChange: (locked) => onPointerLockChangeRef.current?.(locked),
      });

      const applySize = () => {
        if (contextLost || !resources || !canvas) return;
        const p = PRESET_BY_ID[presetRef.current] ?? PRESET_BY_ID.med;
        const dpr = resources.software ? 1 : Math.min(window.devicePixelRatio || 1, 2);
        const s = p.resScale * auto.scale;
        const w = Math.max(2, Math.round(canvas.clientWidth * dpr * s));
        const h = Math.max(2, Math.round(canvas.clientHeight * dpr * s));
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
      };
      applySizeRef.current = applySize;

      ro = new ResizeObserver(applySize);
      ro.observe(canvas);
      applySize();

      const t0 = performance.now();
      let last = t0;
      let lastRender = t0;
      let fpsEma = 60;
      let statsAt = 0;
      const basis = new Float32Array(9);

      const frame = (now: number) => {
        raf = 0;
        if (!runRef.current || contextLost || !resources) {
          loopActive = false;
          return;
        }

        const dt = Math.min((now - last) / 1000, 0.05);
        last = now;

        try {
          if (!resources.checkReady()) {
            lastRender = now;
            raf = requestAnimationFrame(frame);
            return;
          }
        } catch (err) {
          stopLoop();
          resources.dispose();
          resources = null;
          setError(err instanceof Error ? err.message : String(err));
          return;
        }

        const { gl, program, uniforms, software } = resources;
        const s = seedRef.current;
        const p = PRESET_BY_ID[presetRef.current] ?? PRESET_BY_ID.med;

        const fwdKey = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
        const strKey = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
        const sprint = keys.has('ShiftLeft') || keys.has('ShiftRight');
        const jump = keys.has('Space');

        const cy = Math.cos(cam.yaw), sy = Math.sin(cam.yaw);
        const cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
        const fx = sy * cp, fy = sp, fz = cy * cp;
        const rx = cy, rz = -sy;
        const upx = fy * rz;
        const upy = fz * rx - fx * rz;
        const upz = -fy * rx;

        basis[0] = rx;   basis[1] = 0;   basis[2] = rz;
        basis[3] = upx;  basis[4] = upy; basis[5] = upz;
        basis[6] = fx;   basis[7] = fy;  basis[8] = fz;

        let px: number, py: number, pz: number, grounded = false;

        if (cam.mode === 'walk') {
          updatePlayer(
            cam.player,
            { forward: fwdKey, strafe: strKey, jump, sprint, yaw: cam.yaw },
            dt,
            s,
          );
          px = cam.player.x;
          py = cam.player.y;
          pz = cam.player.z;
          grounded = cam.player.grounded;
        } else {
          const boost = sprint ? PLAYER.flySprintMul : 1;
          const speed = PLAYER.flySpeed * boost * speedMultiplierRef.current;
          const wx = (fx * fwdKey + rx * strKey) * speed;
          const wy = fy * fwdKey * speed + (keys.has('Space') ? speed : 0) - (keys.has('KeyC') || keys.has('ControlLeft') ? speed : 0);
          const wz = (fz * fwdKey + rz * strKey) * speed;

          const k = 1 - Math.exp(-PLAYER.flyAccelK * dt);
          cam.flyVel.x += (wx - cam.flyVel.x) * k;
          cam.flyVel.y += (wy - cam.flyVel.y) * k;
          cam.flyVel.z += (wz - cam.flyVel.z) * k;
          cam.fly.x += cam.flyVel.x * dt;
          cam.fly.y += cam.flyVel.y * dt;
          cam.fly.z += cam.flyVel.z * dt;

          const minY = elevation(cam.fly.x, cam.fly.z, s, 0) + PLAYER.flyClearance;
          if (cam.fly.y < minY) {
            cam.fly.y = minY;
            cam.flyVel.y = Math.max(cam.flyVel.y, 0);
          }
          cam.fly.y = Math.min(cam.fly.y, PLAYER.flyMaxAltitude);
          px = cam.fly.x;
          py = cam.fly.y;
          pz = cam.fly.z;
        }

        const ox = Math.floor(px / CHUNK_SIZE) * CHUNK_SIZE;
        const oz = Math.floor(pz / CHUNK_SIZE) * CHUNK_SIZE;
        const lx = px - ox;
        const lz = pz - oz;

        const emitStats = () => {
          if (now - statsAt > 200) {
            statsAt = now;
            setStats({
              fps: Math.round(fpsEma),
              x: px,
              y: py,
              z: pz,
              mode: cam.mode,
              grounded,
              originX: ox,
              originZ: oz,
              resPct: Math.round(p.resScale * auto.scale * 100),
            });
          }
        };

        if (fence && gl.clientWaitSync(fence, 0, 0) === gl.TIMEOUT_EXPIRED) {
          emitStats();
          raf = requestAnimationFrame(frame);
          return;
        }

        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.useProgram(program);
        gl.uniform2f(uniforms.res, canvas.width, canvas.height);
        gl.uniform1f(uniforms.time, (now - t0) / 1000);
        gl.uniform3f(uniforms.cam, lx, py, lz);
        gl.uniform2f(uniforms.origin, ox, oz);
        gl.uniformMatrix3fv(uniforms.basis, false, basis);
        const tanHalf = Math.tan((fovRef.current * Math.PI / 180) * 0.5);
        gl.uniform1f(uniforms.tan, tanHalf);
        gl.uniform1i(uniforms.seed, s | 0);
        gl.uniform1i(uniforms.march, software ? Math.min(p.marchSteps, 48) : p.marchSteps);
        gl.uniform1i(uniforms.shadow, software ? Math.min(p.shadowSteps, 10) : p.shadowSteps);
        gl.uniform1f(uniforms.foot, (2 * tanHalf) / Math.max(canvas.height, 2));
        gl.drawArrays(gl.TRIANGLES, 0, 3);

        if (fence) gl.deleteSync(fence);
        fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);

        const rdt = Math.min((now - lastRender) / 1000, 1.0);
        lastRender = now;
        fpsEma += (1 / Math.max(rdt, 1e-4) - fpsEma) * 0.1;

        if (now - t0 > 2000 && now - auto.at > 1500 && fpsEma < 14 && auto.scale > 0.07) {
          auto.scale *= 0.5;
          auto.at = now;
          fpsEma = 30;
          applySize();
        }

        emitStats();
        raf = requestAnimationFrame(frame);
      };

      const startLoop = () => {
        if (loopActive || contextLost || !runRef.current || !resources) return;
        loopActive = true;
        const now = performance.now();
        last = now;
        lastRender = now;
        raf = requestAnimationFrame(frame);
      };

      syncLoopRef.current = () => {
        if (runRef.current) startLoop();
        else stopLoop();
      };

      const onContextLost = (e: Event) => {
        e.preventDefault();
        contextLost = true;
        fence = null;
        resources = null;
        stopLoop();
        setError('WebGL2 context lost — waiting for GPU recovery');
      };

      const onContextRestored = () => {
        try {
          resources = initTerrainGL(canvas);
          contextLost = false;
          setError(null);
          applySize();
          startLoop();
        } catch (err) {
          setError(err instanceof Error ? err.message : String(err));
        }
      };

      canvas.addEventListener('webglcontextlost', onContextLost);
      canvas.addEventListener('webglcontextrestored', onContextRestored);

      startLoop();

      return () => {
        stopLoop();
        ro?.disconnect();
        unbindInput?.();
        if (document.pointerLockElement === canvas) {
          try {
            document.exitPointerLock?.();
          } catch {
            /* ignore if pointer lock already exited */
          }
        }
        canvas.removeEventListener('webglcontextlost', onContextLost);
        canvas.removeEventListener('webglcontextrestored', onContextRestored);
        if (fence && resources) {
          resources.gl.deleteSync(fence);
          fence = null;
        }
        resources?.dispose();
        resources = null;
        respawnTriggerRef.current = null;
        modeToggleRef.current = null;
        applySizeRef.current = null;
        syncLoopRef.current = null;
      };
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return () => {
        stopLoop();
        ro?.disconnect();
        unbindInput?.();
        if (document.pointerLockElement === canvas) {
          try {
            document.exitPointerLock?.();
          } catch {
            /* ignore if pointer lock already exited */
          }
        }
      };
    }
  }, [canvasRef, enablePointerLock, enabled]);

  useEffect(() => {
    applySizeRef.current?.();
  }, [preset]);

  useEffect(() => {
    syncLoopRef.current?.();
  }, [running]);

  const respawn = useCallback(() => respawnTriggerRef.current?.(), []);
  const toggleMode = useCallback(() => modeToggleRef.current?.(), []);

  return {
    stats,
    error,
    respawn,
    toggleMode,
  };
}
