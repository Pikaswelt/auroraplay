import { useEffect, useRef } from 'react';

export interface GamepadActions {
  enabled: boolean;
  onPrevGame: () => void;
  onNextGame: () => void;
  onLaunch: () => void;
  onBack: () => void;
  onToggleAllGames: () => void;
  onToggleVideoPause: () => void;
  onOpenSettings: () => void;
  onConnectedChange?: (name: string | null) => void;
}

/**
 * Zero-idle-CPU W3C Gamepad hook:
 * Only runs requestAnimationFrame while a controller is actually connected
 * and the window is visible (0% CPU when no controller is plugged in or in tray).
 */
export function useGamepad(actions: GamepadActions) {
  const actionsRef = useRef(actions);
  actionsRef.current = actions;

  const prevButtonsRef = useRef<boolean[]>([]);
  const lastMoveTimeRef = useRef(0);
  const connectedNameRef = useRef<string | null>(null);

  useEffect(() => {
    if (!actions.enabled) return;

    let rafId = 0;
    let running = false;

    const getActivePad = (): Gamepad | undefined => {
      const pads = navigator.getGamepads?.();
      if (!pads) return undefined;
      for (let i = 0; i < pads.length; i++) {
        const p = pads[i];
        if (p && p.connected) return p;
      }
      return undefined;
    };

    const stopLoop = () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      running = false;
    };

    const tick = () => {
      if (document.hidden) {
        stopLoop();
        return;
      }

      const pad = getActivePad();
      if (!pad) {
        if (connectedNameRef.current !== null) {
          connectedNameRef.current = null;
          actionsRef.current.onConnectedChange?.(null);
        }
        stopLoop();
        return;
      }

      if (connectedNameRef.current !== pad.id) {
        connectedNameRef.current = pad.id;
        actionsRef.current.onConnectedChange?.(pad.id);
      }

      const now = performance.now();
      const prev = prevButtonsRef.current;
      const justPressed = (idx: number) => Boolean(pad.buttons[idx]?.pressed && !prev[idx]);

      if (justPressed(0)) actionsRef.current.onLaunch();
      if (justPressed(1)) actionsRef.current.onBack();
      if (justPressed(2)) actionsRef.current.onToggleAllGames();
      if (justPressed(3)) actionsRef.current.onToggleVideoPause();
      if (justPressed(9)) actionsRef.current.onOpenSettings();

      const upPressed = justPressed(12) || justPressed(14) || justPressed(4);
      const downPressed = justPressed(13) || justPressed(15) || justPressed(5);

      const axisY = pad.axes[1] ?? 0;
      const axisX = pad.axes[0] ?? 0;

      if (upPressed) {
        actionsRef.current.onPrevGame();
        lastMoveTimeRef.current = now;
      } else if (downPressed) {
        actionsRef.current.onNextGame();
        lastMoveTimeRef.current = now;
      } else if (now - lastMoveTimeRef.current > 210) {
        if (axisY < -0.58 || axisX < -0.65) {
          actionsRef.current.onPrevGame();
          lastMoveTimeRef.current = now;
        } else if (axisY > 0.58 || axisX > 0.65) {
          actionsRef.current.onNextGame();
          lastMoveTimeRef.current = now;
        }
      }

      const btnCount = pad.buttons.length;
      if (prevButtonsRef.current.length !== btnCount) {
        prevButtonsRef.current = new Array<boolean>(btnCount);
      }
      for (let i = 0; i < btnCount; i++) {
        prevButtonsRef.current[i] = Boolean(pad.buttons[i]?.pressed);
      }

      rafId = window.requestAnimationFrame(tick);
    };

    const startLoopIfNeeded = () => {
      if (running || document.hidden) return;
      if (!getActivePad()) return;
      running = true;
      rafId = window.requestAnimationFrame(tick);
    };

    const onConnect = (e: GamepadEvent) => {
      connectedNameRef.current = e.gamepad.id;
      actionsRef.current.onConnectedChange?.(e.gamepad.id);
      startLoopIfNeeded();
    };

    const onDisconnect = () => {
      const active = getActivePad();
      connectedNameRef.current = active ? active.id : null;
      actionsRef.current.onConnectedChange?.(connectedNameRef.current);
      if (!active) stopLoop();
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        stopLoop();
      } else {
        startLoopIfNeeded();
      }
    };

    window.addEventListener('gamepadconnected', onConnect);
    window.addEventListener('gamepaddisconnected', onDisconnect);
    document.addEventListener('visibilitychange', onVisibilityChange);

    // Only start immediately if a gamepad is already connected
    startLoopIfNeeded();

    return () => {
      stopLoop();
      window.removeEventListener('gamepadconnected', onConnect);
      window.removeEventListener('gamepaddisconnected', onDisconnect);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [actions.enabled]);
}
