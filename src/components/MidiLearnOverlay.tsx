import React from 'react';
import { Keyboard, Trash2, X } from 'lucide-react';
import {
  ASSIGNABLE_CONTROL_NAMES,
  formatMidiBinding,
} from '../audio/midiControllerDetector';
import { HoldLearnState } from '../hooks/useLongPressLearn';
import { AssignableControlId, MidiBinding } from '../types/audio';

interface MidiLearnOverlayProps {
  holdState: HoldLearnState | null;
  learningControlId: AssignableControlId | null;
  learnFeedback: string | null;
  currentBinding?: MidiBinding;
  activeControllerName: string | null;
  onCancelLearn: () => void;
  onClearBinding: (id: AssignableControlId) => void;
}

const PROGRESS_SEGMENTS = Array.from({ length: 12 }, (_, i) => i + 1);

export const MidiLearnOverlay: React.FC<MidiLearnOverlayProps> = ({
  holdState,
  learningControlId,
  learnFeedback,
  currentBinding,
  activeControllerName,
  onCancelLearn,
  onClearBinding,
}) => {
  // 1. Waiting for user to press/move a key, button, knob or fader on their MIDI controller
  if (learningControlId) {
    const controlLabel = ASSIGNABLE_CONTROL_NAMES[learningControlId];
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="midi-learn-dialog-title"
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 safe-x safe-b"
        onClick={onCancelLearn}
      >
        <div
          className="w-full max-w-md bg-[#13171E] border-2 border-[#B8F218] rounded-lg overflow-hidden shadow-[0_20px_50px_rgba(0,0,0,0.9)] select-none"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Nord Hardware Top Header */}
          <div className="flex items-center justify-between gap-2 px-4 py-2.5 bg-[#1B222C] border-b border-[#2A3442]">
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-2.5 h-2.5 rounded-full bg-[#B8F218] shadow-[0_0_9px_#B8F218] animate-pulse shrink-0" />
              <h2
                id="midi-learn-dialog-title"
                className="font-display text-xs sm:text-sm font-bold tracking-wider uppercase text-white truncate"
              >
                Assinar no Controlador MIDI
              </h2>
            </div>
            <button
              type="button"
              onClick={onCancelLearn}
              aria-label="Cancelar assinatura"
              className="p-1 text-zinc-400 hover:text-white rounded transition-colors shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Nord Pitch-Black OLED Prompt Screen */}
          <div className="p-4 space-y-3">
            <div className="bg-black border-2 border-[#07090C] rounded-[4px] p-3.5 font-mono text-[#EAF7FF] space-y-2 shadow-[inset_0_2px_8px_rgba(0,0,0,1)]">
              <div className="text-[10px] uppercase tracking-wider text-[#9CCDF0]">
                Controle selecionado no GugAi Keys
              </div>
              <div className="text-sm sm:text-base font-bold text-[#B8F218]">
                {controlLabel}
              </div>
              <div className="w-full h-[1px] bg-[#EAF7FF]/30" />
              <p className="text-xs sm:text-[13px] leading-relaxed text-[#F2FAFF]">
                Mexa agora em uma <strong>tecla</strong>, <strong>botão</strong>,{' '}
                <strong>knob</strong> ou <strong>fader</strong> do seu controlador MIDI
                para reconhecer automaticamente.
              </p>
            </div>

            <div className="flex items-center justify-between gap-2 text-xs text-zinc-300 px-1">
              <div className="flex items-center gap-1.5 min-w-0">
                <Keyboard className="w-3.5 h-3.5 text-[#9EFF1A] shrink-0" />
                <span className="truncate font-mono text-[11px]">
                  {activeControllerName
                    ? `Controlador: ${activeControllerName}`
                    : 'Aguardando sinal do controlador MIDI...'}
                </span>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#232B36]">
              {currentBinding ? (
                <button
                  type="button"
                  onClick={() => {
                    onClearBinding(learningControlId);
                    onCancelLearn();
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#1C222B] hover:bg-[#2A1B20] border border-[#2E3745] hover:border-red-700/70 text-zinc-200 hover:text-red-200 rounded transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5 text-red-400" />
                  <span>Limpar ({formatMidiBinding(currentBinding)})</span>
                </button>
              ) : (
                <span className="text-[11px] font-mono text-zinc-500">Sem vínculo atual</span>
              )}

              <button
                type="button"
                onClick={onCancelLearn}
                className="px-3.5 py-1.5 text-xs font-semibold bg-[#222934] hover:bg-[#2C3544] text-zinc-100 rounded transition-colors"
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // 2. Automatic recognition confirmation banner
  if (learnFeedback) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="fixed top-12 left-1/2 -translate-x-1/2 z-50 pointer-events-none px-3 w-full max-w-md flex justify-center"
      >
        <div className="bg-black/95 border-2 border-[#9EFF1A] rounded px-3.5 py-2 shadow-[0_10px_28px_rgba(0,0,0,0.85)] flex items-center gap-2.5 font-mono text-xs text-[#EAF7FF]">
          <span className="w-2.5 h-2.5 rounded-full bg-[#9EFF1A] shadow-[0_0_8px_#9EFF1A] shrink-0" />
          <span className="font-bold truncate">{learnFeedback}</span>
        </div>
      </div>
    );
  }

  // 3. 3-Second Hold Progress HUD ("Segure por 3 segundos sem mexer...")
  if (holdState) {
    const litCount = Math.max(1, Math.ceil(holdState.progress * PROGRESS_SEGMENTS.length));
    const remainingSec = Math.max(0.1, (1 - holdState.progress) * 2.7).toFixed(1);

    return (
      <div
        aria-live="off"
        className="fixed top-12 left-1/2 -translate-x-1/2 z-50 pointer-events-none px-3 w-full max-w-sm flex justify-center"
      >
        <div className="w-full bg-[#090C10]/95 border border-[#B8F218] rounded px-3 py-2 shadow-[0_10px_28px_rgba(0,0,0,0.88)] space-y-1.5 font-mono">
          <div className="flex items-center justify-between gap-2 text-[11px] text-[#EAF7FF]">
            <span className="font-bold text-[#B8F218] truncate">
              SEGURE SEM MEXER: {ASSIGNABLE_CONTROL_NAMES[holdState.controlId]}
            </span>
            <span className="tabular-nums text-[#9CCDF0] shrink-0">{remainingSec}s</span>
          </div>

          {/* 12-Segment Nord Luminous Lime Progress Bar */}
          <div className="w-full h-2 bg-[#05070A] p-[1.5px] border border-[#252F3A] rounded-[2px] flex items-center gap-[2px]">
            {PROGRESS_SEGMENTS.map((seg) => (
              <div
                key={seg}
                className={`flex-1 h-full rounded-[1px] transition-colors duration-75 ${
                  seg <= litCount
                    ? 'bg-[#B8F218] shadow-[0_0_6px_rgba(184,242,24,0.85)]'
                    : 'bg-[#1B232D]'
                }`}
              />
            ))}
          </div>
        </div>
      </div>
    );
  }

  return null;
};
