import React from 'react';
import { formatMidiBinding } from '../audio/midiControllerDetector';
import {
  HoldLearnState,
  useButtonLongPressLearn,
} from '../hooks/useLongPressLearn';
import { AssignableControlId, MidiBinding } from '../types/audio';

interface NordEffectToggleButtonProps {
  controlId: AssignableControlId;
  slotNumber: number;
  label: string;
  shortLabel?: string;
  active: boolean;
  binding?: MidiBinding;
  isHoldingLearn: boolean;
  isLearningCc: boolean;
  compact?: boolean;
  title: string;
  onHoldChange: (state: HoldLearnState | null) => void;
  onTriggerLearn: (id: AssignableControlId) => void;
  onToggle: () => void;
}

export const NordEffectToggleButton: React.FC<NordEffectToggleButtonProps> = ({
  controlId,
  slotNumber,
  label,
  shortLabel,
  active,
  binding,
  isHoldingLearn,
  isLearningCc,
  compact = false,
  title,
  onHoldChange,
  onTriggerLearn,
  onToggle,
}) => {
  const hold = useButtonLongPressLearn(controlId, onHoldChange, onTriggerLearn);
  const isHighlighted = isLearningCc || isHoldingLearn;

  return (
    <div
      className={`flex flex-col items-center ${
        compact ? 'gap-[2px] [@media(min-height:481px)]:gap-[2.5px]' : 'gap-[2px] [@media(min-height:481px)]:gap-[3px]'
      } min-w-0 select-none`}
    >
      {/* Top Nord Hardware Indicator Row: Socketed Incandescent Red LED + Silkscreen Slot/CC */}
      <div className="flex items-center justify-center gap-1 leading-none">
        <span className="p-[1px] rounded-full bg-[#07090C] shadow-[0_1px_0_rgba(255,255,255,0.09),inset_0_1px_1.5px_rgba(0,0,0,0.95)] shrink-0">
          <span
            aria-hidden="true"
            className={`block ${
              compact ? 'w-[6px] h-[6px] sm:w-[6.5px] sm:h-[6.5px]' : 'w-[6px] h-[6px] sm:w-[7px] sm:h-[7px]'
            } rounded-full transition-all duration-100 ${
              isHighlighted
                ? 'bg-[radial-gradient(circle_at_38%_38%,#FFFFFF_0%,#DCFF78_32%,#9EFF1A_70%,#4D8800_100%)] shadow-[0_0_7px_1.5px_rgba(184,242,24,0.95)]'
                : active
                ? 'bg-[radial-gradient(circle_at_38%_38%,#FFFFFF_0%,#FF9999_26%,#FF1E1E_65%,#8C0000_100%)] shadow-[0_0_7px_1.5px_rgba(255,34,34,0.95),0_0_2.5px_1px_rgba(255,195,195,0.8)]'
                : 'bg-[radial-gradient(circle_at_35%_35%,#4F3236_0%,#25181B_62%,#110C0E_100%)]'
            }`}
          />
        </span>
        <span
          className={`font-mono tabular-nums ${
            compact ? 'text-[6.5px] sm:text-[7px]' : 'text-[6.5px] sm:text-[7.5px]'
          } font-bold leading-none truncate ${
            binding ? 'text-[#C6E8FF]' : active ? 'text-[#E8F1FA]' : 'text-[#96A4B4]'
          }`}
        >
          {binding ? formatMidiBinding(binding) : slotNumber}
        </span>
      </div>

      {/* Unified Nord Rectangular Hardware Switch Socket + Tactile Dark Keycap */}
      <div
        className={`w-full p-[1px] bg-[#05070A] border rounded-[2.5px] shadow-[inset_0_2px_3.5px_rgba(0,0,0,0.98),0_1px_0_rgba(255,255,255,0.06)] transition-all ${
          isHighlighted
            ? 'border-[#B8F218] ring-1 ring-[#B8F218]'
            : 'border-[#0B0F14]'
        }`}
      >
        <button
          type="button"
          aria-label={`${label} (${active ? 'Ativo' : 'Desativado'})`}
          aria-pressed={active}
          {...hold.holdProps}
          onClick={hold.wrapClick(onToggle)}
          title={title}
          className={`w-full ${
            compact
              ? 'h-[15px] [@media(min-height:481px)]:h-[17px] lg:h-[18px] text-[7px] sm:text-[7.5px] lg:text-[8px]'
              : 'h-[16px] [@media(min-height:481px)]:h-[18px] lg:h-[20px] text-[7px] sm:text-[7.5px] lg:text-[8.5px]'
          } px-1 rounded-[2px] flex items-center justify-center font-display font-bold tracking-wider uppercase leading-none outline-none transition-all duration-100 active:translate-y-[0.5px] whitespace-nowrap truncate focus-visible:ring-2 focus-visible:ring-red-500 ${
            isLearningCc
              ? 'bg-[#B8F218] text-black'
              : active
              ? 'nord-keycap-dark text-[#F4F8FC]'
              : 'nord-keycap-dark text-[#909FB0]'
          }`}
        >
          {isLearningCc ? (
            'MEXA..'
          ) : shortLabel ? (
            <>
              <span className="xl:hidden">{shortLabel}</span>
              <span className="hidden xl:inline">{label}</span>
            </>
          ) : (
            label
          )}
        </button>
      </div>
    </div>
  );
};
