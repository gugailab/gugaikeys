import React, { useCallback, useEffect, useRef } from 'react';
import { AssignableControlId } from '../types/audio';

export const LONG_PRESS_LEARN_MS = 3000;
export const HOLD_FEEDBACK_DELAY_MS = 260;
export const HOLD_MOVE_TOLERANCE_PX = 10;

export interface HoldLearnState {
  controlId: AssignableControlId;
  progress: number; // 0..1
}

function triggerSubtleHaptic() {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(25);
    }
  } catch {
    // Ignore unsupported environments
  }
}

/**
 * Long-press (~3 seconds without moving) hook for tactile buttons.
 * Normal taps fire immediately on release; holding still for 3 seconds
 * opens automatic MIDI controller recognition and suppresses the synthetic click on release.
 */
export function useButtonLongPressLearn(
  controlId: AssignableControlId,
  onHoldChange: (state: HoldLearnState | null) => void,
  onTriggerLearn: (id: AssignableControlId) => void
) {
  const rafRef = useRef<number | null>(null);
  const activePointerRef = useRef<number | null>(null);
  const startPosRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const startTimeRef = useRef<number>(0);
  const triggeredDuringHoldRef = useRef<boolean>(false);
  const suppressClickUntilRef = useRef<number>(0);
  const reportedHoldRef = useRef<boolean>(false);

  const callbacksRef = useRef({ onHoldChange, onTriggerLearn });
  callbacksRef.current = { onHoldChange, onTriggerLearn };

  const clearHold = useCallback((clearUi = true) => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    activePointerRef.current = null;
    if (clearUi && reportedHoldRef.current) {
      reportedHoldRef.current = false;
      callbacksRef.current.onHoldChange(null);
    }
  }, []);

  useEffect(() => {
    return () => clearHold(false);
  }, [clearHold]);

  const onPointerDown = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      clearHold(true);

      activePointerRef.current = e.pointerId;
      startPosRef.current = { x: e.clientX, y: e.clientY };
      startTimeRef.current = performance.now();
      triggeredDuringHoldRef.current = false;
      reportedHoldRef.current = false;

      const tick = (now: number) => {
        if (activePointerRef.current === null) return;
        const elapsed = now - startTimeRef.current;

        if (elapsed >= LONG_PRESS_LEARN_MS) {
          triggeredDuringHoldRef.current = true;
          suppressClickUntilRef.current = Number.POSITIVE_INFINITY;
          clearHold(true);
          triggerSubtleHaptic();
          callbacksRef.current.onTriggerLearn(controlId);
          return;
        }

        if (elapsed >= HOLD_FEEDBACK_DELAY_MS) {
          reportedHoldRef.current = true;
          const progress = Math.min(
            1,
            (elapsed - HOLD_FEEDBACK_DELAY_MS) /
              (LONG_PRESS_LEARN_MS - HOLD_FEEDBACK_DELAY_MS)
          );
          callbacksRef.current.onHoldChange({ controlId, progress });
        }

        rafRef.current = window.requestAnimationFrame(tick);
      };

      rafRef.current = window.requestAnimationFrame(tick);
    },
    [clearHold, controlId]
  );

  const onPointerMove = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (activePointerRef.current !== e.pointerId) return;
      const dist = Math.hypot(
        e.clientX - startPosRef.current.x,
        e.clientY - startPosRef.current.y
      );
      if (dist > HOLD_MOVE_TOLERANCE_PX) {
        clearHold(true);
      }
    },
    [clearHold]
  );

  const finishPointer = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (triggeredDuringHoldRef.current) {
        triggeredDuringHoldRef.current = false;
        suppressClickUntilRef.current = performance.now() + 650;
      }
      if (activePointerRef.current === e.pointerId) {
        clearHold(true);
      }
    },
    [clearHold]
  );

  const onContextMenu = useCallback((e: React.MouseEvent<HTMLElement>) => {
    e.preventDefault();
  }, []);

  const wrapClick = useCallback(
    (handler: () => void) => (e: React.MouseEvent<HTMLElement>) => {
      if (performance.now() < suppressClickUntilRef.current) {
        suppressClickUntilRef.current = 0;
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      handler();
    },
    []
  );

  return {
    holdProps: {
      onPointerDown,
      onPointerMove,
      onPointerUp: finishPointer,
      onPointerCancel: finishPointer,
      onPointerLeave: finishPointer,
      onContextMenu,
    },
    wrapClick,
  };
}

/**
 * Long-press (~3 seconds without moving) controller for continuous Faders and Rotary Knobs.
 * Holding still for 3s never alters the audio value and triggers MIDI Learn;
 * moving > 10px immediately cancels the hold timer and smoothly adjusts the fader/knob.
 */
export function useContinuousLongPressLearn(
  controlId: AssignableControlId,
  onHoldChange: (state: HoldLearnState | null) => void,
  onTriggerLearn: (id: AssignableControlId) => void
) {
  const rafRef = useRef<number | null>(null);
  const pointerIdRef = useRef<number | null>(null);
  const startPosRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const startTimeRef = useRef<number>(0);
  const movedRef = useRef<boolean>(false);
  const triggeredRef = useRef<boolean>(false);
  const reportedHoldRef = useRef<boolean>(false);

  const callbacksRef = useRef({ onHoldChange, onTriggerLearn });
  callbacksRef.current = { onHoldChange, onTriggerLearn };

  const cancelHoldTimer = useCallback((clearUi = true) => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (clearUi && reportedHoldRef.current) {
      reportedHoldRef.current = false;
      callbacksRef.current.onHoldChange(null);
    }
  }, []);

  useEffect(() => {
    return () => cancelHoldTimer(false);
  }, [cancelHoldTimer]);

  const beginPress = useCallback(
    (pointerId: number, clientX: number, clientY: number) => {
      cancelHoldTimer(true);
      pointerIdRef.current = pointerId;
      startPosRef.current = { x: clientX, y: clientY };
      startTimeRef.current = performance.now();
      movedRef.current = false;
      triggeredRef.current = false;
      reportedHoldRef.current = false;

      const tick = (now: number) => {
        if (pointerIdRef.current === null || movedRef.current) return;
        const elapsed = now - startTimeRef.current;

        if (elapsed >= LONG_PRESS_LEARN_MS) {
          triggeredRef.current = true;
          cancelHoldTimer(true);
          triggerSubtleHaptic();
          callbacksRef.current.onTriggerLearn(controlId);
          return;
        }

        if (elapsed >= HOLD_FEEDBACK_DELAY_MS) {
          reportedHoldRef.current = true;
          const progress = Math.min(
            1,
            (elapsed - HOLD_FEEDBACK_DELAY_MS) /
              (LONG_PRESS_LEARN_MS - HOLD_FEEDBACK_DELAY_MS)
          );
          callbacksRef.current.onHoldChange({ controlId, progress });
        }

        rafRef.current = window.requestAnimationFrame(tick);
      };

      rafRef.current = window.requestAnimationFrame(tick);
    },
    [cancelHoldTimer, controlId]
  );

  const checkMoveShouldDrag = useCallback(
    (clientX: number, clientY: number): boolean => {
      if (pointerIdRef.current === null || triggeredRef.current) return false;
      if (movedRef.current) return true;

      const dist = Math.hypot(
        clientX - startPosRef.current.x,
        clientY - startPosRef.current.y
      );
      if (dist > HOLD_MOVE_TOLERANCE_PX) {
        movedRef.current = true;
        cancelHoldTimer(true);
        return true;
      }
      return false;
    },
    [cancelHoldTimer]
  );

  const endPress = useCallback((): { wasQuickTap: boolean; wasTriggered: boolean } => {
    const elapsed = performance.now() - startTimeRef.current;
    const wasQuickTap =
      pointerIdRef.current !== null &&
      !movedRef.current &&
      !triggeredRef.current &&
      elapsed < HOLD_FEEDBACK_DELAY_MS;
    const wasTriggered = triggeredRef.current;

    pointerIdRef.current = null;
    movedRef.current = false;
    triggeredRef.current = false;
    cancelHoldTimer(true);

    return { wasQuickTap, wasTriggered };
  }, [cancelHoldTimer]);

  return {
    beginPress,
    checkMoveShouldDrag,
    endPress,
  };
}
