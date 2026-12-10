const PREVENT_SCROLL_CODES = new Set([
  'Space',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
]);

function shouldPreventScroll(e: KeyboardEvent): boolean {
  return PREVENT_SCROLL_CODES.has(e.code) || e.key === ' ';
}

function isTextEntryTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable
  );
}

function isInteractiveUITarget(
  target: EventTarget | null,
  canvas: HTMLCanvasElement,
): boolean {
  if (!(target instanceof Element) || target === canvas) return false;
  return (
    target.closest(
      'button, a, input, textarea, select, [role="button"], [contenteditable]',
    ) !== null
  );
}

export type InputControllerOptions = {
  canvas: HTMLCanvasElement;
  enablePointerLock: boolean;
  keys: Set<string>;
  getSensitivity: () => number;
  onLookDelta: (dyaw: number, dpitch: number) => void;
  onToggleMode: () => void;
  onRespawn: () => void;
  onToggleHud: () => void;
  onPointerLockChange: (locked: boolean) => void;
};

/**
 * Bind keyboard, pointer drag, and optional pointer-lock handlers for the canvas.
 * When pointer lock is disabled (embedded console), keyboard controls apply only
 * while the canvas is focused or actively dragged so page scrolling and shortcuts
 * like Cmd+F are never hijacked. When pointer lock is enabled but inactive,
 * focused interactive UI controls (buttons, links, form fields) keep normal
 * keyboard activation (e.g. Space/Enter) without interception.
 */
export function bindTerrainInput({
  canvas,
  enablePointerLock,
  keys,
  getSensitivity,
  onLookDelta,
  onToggleMode,
  onRespawn,
  onToggleHud,
  onPointerLockChange,
}: InputControllerOptions): () => void {
  let dragging = false;
  let lastX = 0;
  let lastY = 0;

  const isCanvasActive = (target: EventTarget | null) => {
    if (document.pointerLockElement === canvas) return true;
    if (isTextEntryTarget(target) || isTextEntryTarget(document.activeElement)) {
      return false;
    }
    if (enablePointerLock) {
      return (
        !isInteractiveUITarget(target, canvas) &&
        !isInteractiveUITarget(document.activeElement, canvas)
      );
    }
    return document.activeElement === canvas || dragging;
  };

  const onKey = (e: KeyboardEvent, down: boolean) => {
    const code = e.code || (e.key === ' ' ? 'Space' : '');
    if (!down) {
      if (code) keys.delete(code);
      return;
    }

    if (!isCanvasActive(e.target)) return;

    const hasModifier = e.metaKey || e.ctrlKey || e.altKey;
    if (!hasModifier && !e.repeat) {
      if (e.code === 'KeyF') {
        onToggleMode();
        return;
      }
      if (e.code === 'KeyR') {
        onRespawn();
        return;
      }
      if (e.code === 'KeyH') {
        onToggleHud();
        return;
      }
    }

    if (code) keys.add(code);
    if (shouldPreventScroll(e)) {
      e.preventDefault();
    }
  };

  const onKeyDown = (e: KeyboardEvent) => onKey(e, true);
  const onKeyUp = (e: KeyboardEvent) => onKey(e, false);
  const onKeyPress = (e: KeyboardEvent) => {
    if (isCanvasActive(e.target) && shouldPreventScroll(e)) {
      e.preventDefault();
    }
  };
  const clearKeys = () => keys.clear();

  const onPointerDown = (e: PointerEvent) => {
    canvas.focus({ preventScroll: true });
    if (enablePointerLock && document.pointerLockElement !== canvas) {
      Promise.resolve(canvas.requestPointerLock?.()).catch(() => {});
    } else if (!enablePointerLock) {
      canvas.setPointerCapture(e.pointerId);
    }
    dragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
  };

  const onPointerUp = (e?: PointerEvent) => {
    dragging = false;
    if (e && !enablePointerLock && canvas.hasPointerCapture(e.pointerId)) {
      canvas.releasePointerCapture(e.pointerId);
    }
  };

  const onPointerMove = (e: PointerEvent | MouseEvent) => {
    const sens = getSensitivity();
    if (enablePointerLock && document.pointerLockElement === canvas) {
      const mx = (e as MouseEvent).movementX || 0;
      const my = (e as MouseEvent).movementY || 0;
      if (Math.abs(mx) > 250 || Math.abs(my) > 250) return;
      onLookDelta(mx * sens * 0.8, -my * sens * 0.8);
    } else if (dragging) {
      onLookDelta((e.clientX - lastX) * sens, -(e.clientY - lastY) * sens);
      lastX = e.clientX;
      lastY = e.clientY;
    }
  };

  const handlePointerLockChange = () => {
    const locked = document.pointerLockElement === canvas;
    if (!locked) dragging = false;
    onPointerLockChange(locked);
  };

  if (enablePointerLock) {
    document.addEventListener('pointerlockchange', handlePointerLockChange);
  }
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keypress', onKeyPress);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', clearKeys);
  canvas.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointercancel', onPointerUp);

  return () => {
    if (enablePointerLock) {
      document.removeEventListener('pointerlockchange', handlePointerLockChange);
    }
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keypress', onKeyPress);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('blur', clearKeys);
    canvas.removeEventListener('pointerdown', onPointerDown);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('pointermove', onPointerMove);
    canvas.removeEventListener('pointercancel', onPointerUp);
  };
}
