import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { midiToNoteName } from '../data/factoryPatches';

export type KeybedSpanOption = 88 | 61 | 49 | 37;

interface StageKeyboardProps {
  activeNotes: Set<number>;
  sustainedNotes: Set<number>;
  noteVelocities: Map<number, number>;
  keyboardOctaveBase: number;
  computerVelocity: number;
  sustainActive: boolean;
  sustainLatched: boolean;
  sostenutoActive: boolean;
  softPedalActive: boolean;
  pitchBend: number;
  expression: number;
  onShiftOctave: (deltaSemitones: number) => void;
  onChangeComputerVelocity: (nextVel: number) => void;
  onToggleSustainLatch: () => void;
  onToggleSostenuto: () => void;
  onToggleSoftPedal: () => void;
  onPitchBendChange: (normalizedMinusOneToOne: number) => void;
  onExpressionChange: (midiVal127: number) => void;
  onNoteOn: (midi: number, velocity: number) => void;
  onNoteOff: (midi: number, releaseVelocity?: number) => void;
}

interface ActivePointerNote {
  midi: number;
  lastY: number;
  lastTs: number;
}

const WHITE_KEY_WITH_SHARP = new Set([0, 2, 5, 7, 9]);
const BLACK_SEMITONES = new Set([1, 3, 6, 8, 10]);
const SPAN_OPTIONS: readonly KeybedSpanOption[] = [37, 49, 61, 88];

const COMPUTER_KEY_HINTS: Record<number, string> = {
  0: 'A',
  1: 'W',
  2: 'S',
  3: 'E',
  4: 'D',
  5: 'F',
  6: 'T',
  7: 'G',
  8: 'Y',
  9: 'H',
  10: 'U',
  11: 'J',
  12: 'K',
  13: 'O',
  14: 'L',
  15: 'P',
};

function getWhiteKeyActionClasses(
  isActive: boolean,
  isSustained: boolean,
  vel: number
): string {
  if (isActive) {
    if (vel >= 98) {
      return 'translate-y-[3px] bg-[linear-gradient(180deg,#991B1B_0%,#DC2626_38%,#EF4444_100%)] text-white border-b border-b-[#7F1D1D] shadow-[inset_0_5px_10px_rgba(0,0,0,0.62)]';
    }
    if (vel >= 56) {
      return 'translate-y-[2px] bg-[linear-gradient(180deg,#B91C24_0%,#DC2626_42%,#F87171_100%)] text-white border-b-[2px] border-b-[#7F1D1D] shadow-[inset_0_4px_8px_rgba(0,0,0,0.5)]';
    }
    return 'translate-y-[1px] bg-[linear-gradient(180deg,#881337_0%,#BE123C_48%,#FB7185_100%)] text-white border-b-[3px] border-b-[#6B1229] shadow-[inset_0_3px_6px_rgba(0,0,0,0.42)]';
  }

  if (isSustained) {
    return 'bg-[linear-gradient(180deg,#D6E3EE_0%,#EFF7FF_16%,#E0EEF9_88%,#B7CDE0_100%)] text-zinc-700 border-b-[4px] border-b-[#6EA3C8] shadow-[inset_0_-2px_6px_rgba(56,189,248,0.32),inset_-1px_0_0_rgba(255,255,255,0.88)]';
  }

  return 'bg-[linear-gradient(180deg,#DCE1E8_0%,#F8FAFC_12%,#EEF2F7_88%,#C7D0DC_100%)] hover:brightness-[1.02] text-zinc-600 border-b-[4px] border-b-[#94A0B0] shadow-[inset_0_-2px_0_rgba(148,160,176,0.45),inset_-1px_0_0_rgba(255,255,255,0.88)]';
}

function getBlackKeyActionClasses(
  isActive: boolean,
  isSustained: boolean,
  vel: number
): string {
  if (isActive) {
    if (vel >= 98) {
      return 'translate-y-[3px] bg-[linear-gradient(180deg,#7F1D1D_0%,#DC2626_82%,#FCA5A5_100%)] shadow-[0_1px_2px_rgba(0,0,0,0.8)]';
    }
    if (vel >= 56) {
      return 'translate-y-[2px] bg-[linear-gradient(180deg,#991B1B_0%,#EF4444_85%,#FCA5A5_100%)] shadow-[0_2px_3px_rgba(0,0,0,0.78)]';
    }
    return 'translate-y-[1px] bg-[linear-gradient(180deg,#881337_0%,#E11D48_86%,#FDA4AF_100%)] shadow-[0_3px_4px_rgba(0,0,0,0.8)]';
  }

  if (isSustained) {
    return 'bg-[linear-gradient(180deg,#1E293B_0%,#0F172A_76%,#082F49_100%)] border-[#38BDF8]/55 shadow-[0_4px_6px_rgba(0,0,0,0.85),0_0_6px_rgba(56,189,248,0.28)]';
  }

  return 'bg-[linear-gradient(180deg,#222731_0%,#0E1117_78%,#050609_100%)] hover:brightness-110 border-[#050608] shadow-[0_4px_6px_rgba(0,0,0,0.88),inset_0_-2px_1px_rgba(255,255,255,0.14)]';
}

export const StageKeyboard: React.FC<StageKeyboardProps> = ({
  activeNotes,
  sustainedNotes,
  noteVelocities,
  keyboardOctaveBase,
  computerVelocity,
  sustainActive,
  sustainLatched,
  sostenutoActive,
  softPedalActive,
  pitchBend,
  expression,
  onShiftOctave,
  onChangeComputerVelocity,
  onToggleSustainLatch,
  onToggleSostenuto,
  onToggleSoftPedal,
  onPitchBendChange,
  onExpressionChange,
  onNoteOn,
  onNoteOff,
}) => {
  const activePointersRef = useRef<Map<number, ActivePointerNote>>(new Map());
  const userSelectedSpanRef = useRef<boolean>(false);
  const pitchDragIdRef = useRef<number | null>(null);
  const exprDragIdRef = useRef<number | null>(null);

  const [keySpan, setKeySpan] = useState<KeybedSpanOption>(() => {
    if (typeof window === 'undefined') return 61;
    if (window.innerWidth < 740) return 37;
    if (window.innerWidth < 1120) return 49;
    return 61;
  });

  useEffect(() => {
    const updateSpanOnResize = () => {
      if (userSelectedSpanRef.current) return;
      if (window.innerWidth < 740) {
        setKeySpan(37);
      } else if (window.innerWidth < 1120) {
        setKeySpan(49);
      } else {
        setKeySpan(61);
      }
    };
    window.addEventListener('resize', updateSpanOnResize);
    return () => window.removeEventListener('resize', updateSpanOnResize);
  }, []);

  const { startMidi, endMidi, whiteKeys } = useMemo(() => {
    let start = 36;
    let end = 96;

    if (keySpan === 88) {
      start = 21; // A0
      end = 108; // C8 (Full 88-Key Concert Grand)
    } else if (keySpan === 61) {
      start = Math.max(24, Math.min(48, keyboardOctaveBase - 24));
      end = start + 60;
    } else if (keySpan === 49) {
      start = Math.max(24, Math.min(60, keyboardOctaveBase - 12));
      end = start + 48;
    } else {
      start = Math.max(24, Math.min(72, keyboardOctaveBase - 12));
      end = start + 36;
    }

    const whites: number[] = [];
    for (let m = start; m <= end; m++) {
      if (!BLACK_SEMITONES.has(m % 12)) {
        whites.push(m);
      }
    }

    return { startMidi: start, endMidi: end, whiteKeys: whites };
  }, [keySpan, keyboardOctaveBase]);

  // If keySpan changes while notes are held by touch, cleanly release out-of-range notes
  useEffect(() => {
    return () => {
      activePointersRef.current.forEach((entry) => {
        onNoteOff(entry.midi, 64);
      });
      activePointersRef.current.clear();
    };
  }, [onNoteOff]);

  const hasOtherPointerOnMidi = (midi: number, ignorePointerId: number): boolean => {
    for (const [pid, state] of activePointersRef.current.entries()) {
      if (pid !== ignorePointerId && state.midi === midi) {
        return true;
      }
    }
    return false;
  };

  /**
   * Authentic Acoustic Piano Key-Lever Touch Velocity (Full 1..127 MIDI Resolution):
   * - Top near the red plush balance rail (0%) -> delicate pianissimo (ppp ~12)
   * - Center of key -> natural mezzo-forte (mf ~78)
   * - Front lip of key (100%) -> full concert fortissimo (fff 127)
   * - Automatically blends genuine hardware finger/stylus pressure when supported by device!
   */
  const computeTouchStrikeVelocity = (
    keyEl: HTMLElement,
    clientY: number,
    pointerType: string,
    pressure: number,
    isGlissando: boolean
  ): number => {
    const rect = keyEl.getBoundingClientRect();
    const relY = Math.max(0, Math.min(1, (clientY - rect.top) / Math.max(1, rect.height)));
    const leverNorm = Math.pow(relY, 0.88);

    const hasDynamicHardwarePressure =
      pointerType !== 'mouse' &&
      pressure > 0.02 &&
      pressure !== 0.5 &&
      pressure !== 1;

    const combinedNorm = hasDynamicHardwarePressure
      ? leverNorm * 0.58 + Math.min(1, pressure * 1.15) * 0.42
      : leverNorm;

    const rawVel = 12 + combinedNorm * 115;
    const finalVel = isGlissando ? rawVel * 0.92 : rawVel;
    return Math.max(1, Math.min(127, Math.round(finalVel)));
  };

  const computeReleaseVelocity = (prev: ActivePointerNote, clientY: number, nowTs: number): number => {
    const dtMs = Math.max(4, nowTs - prev.lastTs);
    const upwardPxPerMs = Math.max(0, (prev.lastY - clientY) / dtMs);
    if (upwardPxPerMs > 0.05) {
      return Math.max(24, Math.min(127, Math.round(42 + upwardPxPerMs * 58)));
    }
    return 64;
  };

  const resolveKeyElementAtPoint = (clientX: number, clientY: number): HTMLElement | null => {
    if (typeof document === 'undefined') return null;
    const hit = document.elementFromPoint(clientX, clientY);
    if (!hit) return null;
    return hit.closest<HTMLElement>('[data-midi]');
  };

  const handleKeybedPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const keyEl = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-midi]');
    if (!keyEl) return;

    const midi = Number(keyEl.dataset.midi);
    if (!Number.isFinite(midi)) return;

    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Safe fallback if synthetic event
    }

    const nowTs = performance.now();
    const vel = computeTouchStrikeVelocity(
      keyEl,
      e.clientY,
      e.pointerType,
      e.pressure,
      false
    );

    activePointersRef.current.set(e.pointerId, {
      midi,
      lastY: e.clientY,
      lastTs: nowTs,
    });
    onNoteOn(midi, vel);
  };

  const handleKeybedPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const current = activePointersRef.current.get(e.pointerId);
    if (!current) return;

    const nowTs = performance.now();
    const keyEl = resolveKeyElementAtPoint(e.clientX, e.clientY);
    if (!keyEl) {
      current.lastY = e.clientY;
      current.lastTs = nowTs;
      return;
    }

    const nextMidi = Number(keyEl.dataset.midi);
    if (!Number.isFinite(nextMidi)) return;

    if (nextMidi !== current.midi) {
      const prevMidi = current.midi;
      const relVel = computeReleaseVelocity(current, e.clientY, nowTs);
      current.midi = nextMidi;
      current.lastY = e.clientY;
      current.lastTs = nowTs;

      if (!hasOtherPointerOnMidi(prevMidi, e.pointerId)) {
        onNoteOff(prevMidi, relVel);
      }

      const glissVel = computeTouchStrikeVelocity(
        keyEl,
        e.clientY,
        e.pointerType,
        e.pressure,
        true
      );
      onNoteOn(nextMidi, glissVel);
    } else {
      current.lastY = e.clientY;
      current.lastTs = nowTs;
    }
  };

  const releasePointer = (e: React.PointerEvent<HTMLDivElement>) => {
    const current = activePointersRef.current.get(e.pointerId);
    if (!current) return;
    activePointersRef.current.delete(e.pointerId);

    const relVel = computeReleaseVelocity(current, e.clientY, performance.now());
    if (!hasOtherPointerOnMidi(current.midi, e.pointerId)) {
      onNoteOff(current.midi, relVel);
    }
  };

  // Pitch Bend Wheel Handlers (-1..+1 with spring-return to 0 on release)
  const updatePitchFromPointer = (el: SVGSVGElement, clientY: number) => {
    const rect = el.getBoundingClientRect();
    const normTopToBottom = Math.max(0, Math.min(1, (clientY - rect.top) / Math.max(1, rect.height)));
    const bend = Number(((0.5 - normTopToBottom) * 2).toFixed(3));
    onPitchBendChange(Math.abs(bend) < 0.04 ? 0 : bend);
  };

  // Expression Wheel Handlers (CC11: 0..127)
  const updateExprFromPointer = (el: SVGSVGElement, clientY: number) => {
    const rect = el.getBoundingClientRect();
    const normBottomToTop = 1 - Math.max(0, Math.min(1, (clientY - rect.top) / Math.max(1, rect.height)));
    onExpressionChange(Math.round(normBottomToTop * 127));
  };

  const pitchThumbY = 36 - Math.max(-1, Math.min(1, pitchBend)) * 27;
  const exprNorm = Math.max(0, Math.min(1, expression / 127));
  const exprThumbY = 63 - exprNorm * 54;
  const exprFillHeight = Math.max(2, exprNorm * 54);
  const isCompact88 = keySpan === 88;

  return (
    <div className="relative w-full h-full flex items-stretch gap-1.5 select-none touch-none">
      {/* LEFT NORD PROFESSIONAL MIDI CONTROLLER CHEEK BLOCK (WHEELS + PEDALS + KEYSPAN + OCTAVE) */}
      <div className="shrink-0 w-[104px] sm:w-[168px] lg:w-[188px] nord-bay-surface rounded-[3px] p-1 sm:p-1.5 flex items-stretch gap-1 sm:gap-1.5 text-[8px] font-mono">
        {/* Tactile Pitch Bend (Spring-Return) & Expression (CC11) Wheels (Visible on sm+ viewports) */}
        <div className="hidden sm:flex items-stretch gap-1 shrink-0 pr-1 border-r border-[#0D1218]">
          {/* PITCH WHEEL */}
          <div className="flex flex-col items-center justify-between w-[24px] lg:w-[26px]">
            <span className="font-display text-[6.5px] font-bold tracking-wider text-zinc-300 leading-none">
              PITCH
            </span>
            <svg
              viewBox="0 0 24 72"
              role="slider"
              aria-label="Roda de Pitch Bend (-2 a +2 semitons)"
              aria-valuemin={-100}
              aria-valuemax={100}
              aria-valuenow={Math.round(pitchBend * 100)}
              onPointerDown={(e) => {
                e.preventDefault();
                pitchDragIdRef.current = e.pointerId;
                e.currentTarget.setPointerCapture(e.pointerId);
                updatePitchFromPointer(e.currentTarget, e.clientY);
              }}
              onPointerMove={(e) => {
                if (pitchDragIdRef.current !== e.pointerId) return;
                updatePitchFromPointer(e.currentTarget, e.clientY);
              }}
              onPointerUp={(e) => {
                if (pitchDragIdRef.current === e.pointerId) {
                  pitchDragIdRef.current = null;
                  onPitchBendChange(0);
                }
              }}
              onPointerCancel={() => {
                pitchDragIdRef.current = null;
                onPitchBendChange(0);
              }}
              className="w-[22px] flex-1 min-h-0 cursor-ns-resize touch-none"
            >
              <rect
                x="3"
                y="2"
                width="18"
                height="68"
                rx="3"
                fill="#07090D"
                stroke="#222834"
                strokeWidth="1"
              />
              {/* Center detent line */}
              <line x1="5" y1="36" x2="19" y2="36" stroke="#475569" strokeWidth="1" strokeDasharray="2 1" />
              {/* Ribbed wheel shading */}
              {[14, 21, 28, 44, 51, 58].map((gy) => (
                <line key={gy} x1="6" y1={gy} x2="18" y2={gy} stroke="#161B24" strokeWidth="1" />
              ))}
              {/* Active deflection glow */}
              {Math.abs(pitchBend) > 0.01 && (
                <rect
                  x="6"
                  y={pitchBend > 0 ? pitchThumbY : 36}
                  width="12"
                  height={Math.max(1.5, Math.abs(36 - pitchThumbY))}
                  fill="#EF4444"
                  fillOpacity="0.45"
                />
              )}
              {/* Physical thumb notch */}
              <rect
                x="4.5"
                y={pitchThumbY - 3.5}
                width="15"
                height="7"
                rx="1.5"
                fill={Math.abs(pitchBend) > 0.02 ? '#EF4444' : '#CBD5E1'}
                stroke="#05070A"
                strokeWidth="0.8"
              />
            </svg>
          </div>

          {/* EXPRESSION (CC11) WHEEL */}
          <div className="flex flex-col items-center justify-between w-[24px] lg:w-[26px]">
            <span className="font-display text-[6.5px] font-bold tracking-wider text-zinc-300 leading-none">
              EXPR
            </span>
            <svg
              viewBox="0 0 24 72"
              role="slider"
              aria-label="Roda de Expressão CC11 (0 a 127)"
              aria-valuemin={0}
              aria-valuemax={127}
              aria-valuenow={expression}
              onDoubleClick={() => onExpressionChange(127)}
              onPointerDown={(e) => {
                e.preventDefault();
                exprDragIdRef.current = e.pointerId;
                e.currentTarget.setPointerCapture(e.pointerId);
                updateExprFromPointer(e.currentTarget, e.clientY);
              }}
              onPointerMove={(e) => {
                if (exprDragIdRef.current !== e.pointerId) return;
                updateExprFromPointer(e.currentTarget, e.clientY);
              }}
              onPointerUp={(e) => {
                if (exprDragIdRef.current === e.pointerId) {
                  exprDragIdRef.current = null;
                }
              }}
              onPointerCancel={() => {
                exprDragIdRef.current = null;
              }}
              className="w-[22px] flex-1 min-h-0 cursor-ns-resize touch-none"
            >
              <rect
                x="3"
                y="2"
                width="18"
                height="68"
                rx="3"
                fill="#07090D"
                stroke="#222834"
                strokeWidth="1"
              />
              <rect
                x="6"
                y={63 - exprFillHeight}
                width="12"
                height={exprFillHeight}
                rx="1"
                fill="#38BDF8"
                fillOpacity="0.38"
              />
              <rect
                x="4.5"
                y={exprThumbY - 3.5}
                width="15"
                height="7"
                rx="1.5"
                fill="#BAE6FD"
                stroke="#05070A"
                strokeWidth="0.8"
              />
            </svg>
          </div>
        </div>

        {/* Controller Deck Matrix: Span (37/49/61/88) · Octave · Pedals (HOLD / SOST / SOFT) · Vel */}
        <div className="flex-1 min-w-0 flex flex-col justify-between gap-1">
          {/* Row 1: Keybed Span Selector (37 · 49 · 61 · 88 Keys) */}
          <div
            role="radiogroup"
            aria-label="Quantidade de teclas do controlador"
            className="grid grid-cols-4 gap-[2px] p-[1.5px] bg-[#06080C] border border-[#0E131B] rounded-[2px]"
          >
            {SPAN_OPTIONS.map((opt) => {
              const selected = keySpan === opt;
              return (
                <button
                  key={opt}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => {
                    userSelectedSpanRef.current = true;
                    setKeySpan(opt);
                  }}
                  title={
                    opt === 88
                      ? 'Piano de Concerto Completo: 88 Teclas (A0–C8)'
                      : `Controlador de ${opt} Teclas`
                  }
                  className={`h-[15px] sm:h-[16px] rounded-[1.5px] font-mono tabular-nums text-[7.5px] sm:text-[8px] font-bold leading-none transition-colors ${
                    selected
                      ? 'bg-[#9E1B24] text-white shadow-[0_1px_2px_rgba(0,0,0,0.8)]'
                      : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06]'
                  }`}
                >
                  {opt}
                </button>
              );
            })}
          </div>

          {/* Row 2: Octave Transpose (- / Range / +) */}
          <div className="flex items-center justify-between gap-1">
            <button
              type="button"
              onClick={() => onShiftOctave(-12)}
              disabled={keySpan === 88 || keyboardOctaveBase <= 24}
              title="Descer Oitava do Teclado (Tecla Z)"
              className="px-1.5 h-[18px] flex items-center justify-center nord-keycap-dark active:translate-y-[0.5px] disabled:opacity-35 rounded-[2px] text-white"
            >
              <ChevronLeft className="w-2.5 h-2.5" />
            </button>

            <span
              title="Extensão atual do teclado controlador"
              className="flex-1 h-[18px] px-1 rounded-[2px] bg-[#06090D] border border-[#0B0F15] shadow-[inset_0_1.5px_3px_rgba(0,0,0,0.95)] flex items-center justify-center tabular-nums text-[#EAF7FF] font-bold text-[8px] sm:text-[8.5px] truncate"
            >
              {midiToNoteName(startMidi)}–{midiToNoteName(endMidi)}
            </span>

            <button
              type="button"
              onClick={() => onShiftOctave(12)}
              disabled={keySpan === 88 || keyboardOctaveBase >= 84}
              title="Subir Oitava do Teclado (Tecla X)"
              className="px-1.5 h-[18px] flex items-center justify-center nord-keycap-dark active:translate-y-[0.5px] disabled:opacity-35 rounded-[2px] text-white"
            >
              <ChevronRight className="w-2.5 h-2.5" />
            </button>
          </div>

          {/* Row 3: Grand Piano 3-Pedal Controller Suite (HOLD CC64 · SOST CC66 · SOFT CC67) */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-1">
            <button
              type="button"
              aria-pressed={sustainActive || sustainLatched}
              onClick={onToggleSustainLatch}
              title="Pedal Sustain / Damper (CC64 · Barra de Espaço momentâneo ou clique para travar)"
              className={`h-[18px] sm:h-[20px] px-1 rounded-[2px] font-display text-[7px] sm:text-[7.5px] font-bold tracking-wider uppercase flex items-center justify-center gap-1 transition-all ${
                sustainActive || sustainLatched
                  ? 'bg-[#9E1B24] border border-[#EF4444] text-white shadow-[0_0_6px_rgba(239,68,68,0.45)]'
                  : 'nord-keycap-dark text-zinc-300 hover:text-white'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  sustainActive || sustainLatched ? 'bg-[#B8F218]' : 'bg-zinc-600'
                }`}
              />
              <span>HOLD</span>
            </button>

            <button
              type="button"
              aria-pressed={sostenutoActive}
              onClick={onToggleSostenuto}
              title="Pedal Sostenuto (CC66 · Sustenta apenas as notas já pressionadas no momento do acionamento)"
              className={`hidden sm:flex h-[18px] sm:h-[20px] px-1 rounded-[2px] font-display text-[7px] sm:text-[7.5px] font-bold tracking-wider uppercase items-center justify-center transition-all ${
                sostenutoActive
                  ? 'bg-[#132A3E] border border-[#38BDF8] text-[#BAE6FD]'
                  : 'nord-keycap-dark text-zinc-300 hover:text-white'
              }`}
            >
              SOST
            </button>

            <button
              type="button"
              aria-pressed={softPedalActive}
              onClick={onToggleSoftPedal}
              title="Pedal Una Corda / Soft (CC67 · Dinâmica mais delicada sem alterar o timbre)"
              className={`h-[18px] sm:h-[20px] px-1 rounded-[2px] font-display text-[7px] sm:text-[7.5px] font-bold tracking-wider uppercase flex items-center justify-center transition-all ${
                softPedalActive
                  ? 'bg-[#292112] border border-[#FBBF24] text-[#FDE68A]'
                  : 'nord-keycap-dark text-zinc-300 hover:text-white'
              }`}
            >
              SOFT
            </button>
          </div>

          {/* Row 4: QWERTY Velocity Stepper (Teclas 1–8 ou C/V) */}
          <div className="hidden sm:flex items-center justify-between gap-1 px-1 h-[16px] bg-[#06090D] border border-[#0D1219] rounded-[2px]">
            <span className="font-display text-[6.5px] font-bold tracking-wider text-zinc-400">
              QWERTY VEL
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => onChangeComputerVelocity(Math.max(12, computerVelocity - 12))}
                title="Diminuir força das teclas do computador (Tecla C)"
                className="px-1 text-[8px] font-bold text-zinc-300 hover:text-white"
              >
                -
              </button>
              <span className="tabular-nums text-[8px] font-bold text-[#BFE7FF] min-w-[18px] text-center">
                {computerVelocity}
              </span>
              <button
                type="button"
                onClick={() => onChangeComputerVelocity(Math.min(127, computerVelocity + 12))}
                title="Aumentar força das teclas do computador (Tecla V)"
                className="px-1 text-[8px] font-bold text-zinc-300 hover:text-white"
              >
                +
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* WEIGHTED TOUCH-SENSITIVE PIANO KEYBED (POLYPHONIC MULTI-TOUCH + FULL 1–127 VERTICAL LEVER VELOCITY) */}
      <div
        onPointerDown={handleKeybedPointerDown}
        onPointerMove={handleKeybedPointerMove}
        onPointerUp={releasePointer}
        onPointerCancel={releasePointer}
        onLostPointerCapture={releasePointer}
        onContextMenu={(e) => e.preventDefault()}
        className="relative flex-1 h-full bg-[#06080B] border border-[#0C1016] rounded-[3px] overflow-hidden flex shadow-[inset_0_3px_8px_rgba(0,0,0,0.95)] touch-none"
      >
        {/* Authentic Nord Red Plush Keybed Felt Rail */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[3.5px] z-20 bg-gradient-to-b from-[#5E070D] via-[#B41622] to-[#3B0408] shadow-[0_1.5px_3px_rgba(0,0,0,0.85)]"
        />

        {whiteKeys.map((midi) => {
          const isActive = activeNotes.has(midi);
          const isSustained = !isActive && sustainedNotes.has(midi);
          const keyVel = noteVelocities.get(midi) ?? 80;
          const semi = midi % 12;
          const isC = semi === 0;
          const hint = !isCompact88 ? COMPUTER_KEY_HINTS[midi - keyboardOctaveBase] : undefined;
          const hasSharpRight = WHITE_KEY_WITH_SHARP.has(semi) && midi + 1 <= endMidi;
          const sharpMidi = midi + 1;
          const isSharpActive = hasSharpRight && activeNotes.has(sharpMidi);
          const isSharpSustained =
            hasSharpRight && !isSharpActive && sustainedNotes.has(sharpMidi);
          const sharpVel = hasSharpRight ? (noteVelocities.get(sharpMidi) ?? 80) : 80;

          return (
            <div key={midi} className="relative flex-1 h-full min-w-0">
              <button
                type="button"
                tabIndex={-1}
                data-midi={midi}
                aria-label={`Nota ${midiToNoteName(midi)} · Topo suave (pp), ponta forte (ff)`}
                className={`w-full h-full border-r border-[#1B1E26] flex flex-col justify-end items-center pb-1 transition-transform duration-75 outline-none touch-none ${getWhiteKeyActionClasses(
                  isActive,
                  isSustained,
                  keyVel
                )}`}
              >
                {isActive && !isCompact88 && (
                  <span className="hidden sm:inline text-[7.5px] font-mono font-bold tabular-nums text-white/95 leading-none mb-0.5 pointer-events-none">
                    {keyVel}
                  </span>
                )}
                {hint && !isC && !isActive && (
                  <span className="hidden xl:inline text-[8.5px] font-mono text-zinc-400 leading-none pointer-events-none">
                    {hint}
                  </span>
                )}
                {isC && (
                  <span
                    className={`font-mono tabular-nums leading-none pointer-events-none ${
                      isCompact88 ? 'text-[7px] sm:text-[8px]' : 'text-[8.5px] sm:text-[9.5px]'
                    } ${
                      isActive
                        ? 'text-white font-bold'
                        : isSustained
                        ? 'text-sky-800 font-semibold'
                        : 'text-zinc-500 font-medium'
                    }`}
                  >
                    {midiToNoteName(midi)}
                  </span>
                )}
              </button>

              {hasSharpRight && (
                <button
                  type="button"
                  tabIndex={-1}
                  data-midi={sharpMidi}
                  aria-label={`Nota ${midiToNoteName(sharpMidi)} · Topo suave (pp), ponta forte (ff)`}
                  className={`absolute -right-[32%] top-0 w-[64%] h-[60%] z-10 rounded-b-[3px] border px-[1.5px] pb-[3px] pt-[2px] flex flex-col justify-end items-center transition-transform duration-75 outline-none touch-none ${getBlackKeyActionClasses(
                    isSharpActive,
                    isSharpSustained,
                    sharpVel
                  )}`}
                >
                  <span
                    aria-hidden="true"
                    className={`w-full h-full rounded-b-[1.5px] pointer-events-none flex items-end justify-center pb-0.5 ${
                      isSharpActive
                        ? 'bg-gradient-to-b from-[#DC2626] to-[#F87171]'
                        : isSharpSustained
                        ? 'bg-gradient-to-b from-[#1E293B] via-[#0F172A] to-[#0284C7]/45 border-x border-b border-sky-400/25'
                        : 'bg-gradient-to-b from-[#2A2F3A] via-[#1C2028] to-[#13161E] border-x border-b border-white/[0.09]'
                    }`}
                  >
                    {isSharpActive && !isCompact88 && (
                      <span className="hidden md:inline text-[7px] font-mono font-bold tabular-nums text-white leading-none">
                        {sharpVel}
                      </span>
                    )}
                  </span>
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
