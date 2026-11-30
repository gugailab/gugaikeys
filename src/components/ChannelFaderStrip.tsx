import React, { useCallback, useId, useRef } from 'react';
import { ChevronDown } from 'lucide-react';
import { formatMidiBinding } from '../audio/midiControllerDetector';
import {
  HoldLearnState,
  useButtonLongPressLearn,
  useContinuousLongPressLearn,
} from '../hooks/useLongPressLearn';
import {
  AssignableControlId,
  MidiBinding,
  MixerChannel,
  SoundPatch,
} from '../types/audio';

interface ChannelFaderStripProps {
  channel: MixerChannel;
  patch?: SoundPatch;
  isSounding: boolean;
  faderBinding?: MidiBinding;
  layerBtnBinding?: MidiBinding;
  octBtnBinding?: MidiBinding;
  holdingControlId: AssignableControlId | null;
  learningControlId: AssignableControlId | null;
  onHoldChange: (state: HoldLearnState | null) => void;
  onTriggerLearn: (id: AssignableControlId) => void;
  onVolumeChange: (volume: number) => void;
  onToggleMute: () => void;
  onOctaveChange: (oct: -1 | 0 | 1) => void;
  onOpenPatchPicker: () => void;
  isSlotDragTarget?: boolean;
  onSlotDragStart?: (channelIndex: number) => void;
  onSlotDragOver?: (channelIndex: number) => void;
  onSlotDragLeave?: (channelIndex: number) => void;
  onSlotDrop?: (targetChannelIndex: number) => void;
  onSlotDragEnd?: () => void;
}

const SLOT_DND_MIME = 'application/x-gugaikeys-channel-slot';

const LED_SEGMENTS = Array.from({ length: 12 }, (_, i) => i + 1);
const LAYER_LETTERS = ['A', 'B', 'C', 'D', 'E'];

export const ChannelFaderStrip: React.FC<ChannelFaderStripProps> = ({
  channel,
  patch,
  isSounding,
  faderBinding,
  layerBtnBinding,
  octBtnBinding,
  holdingControlId,
  learningControlId,
  onHoldChange,
  onTriggerLearn,
  onVolumeChange,
  onToggleMute,
  onOctaveChange,
  onOpenPatchPicker,
  isSlotDragTarget = false,
  onSlotDragStart,
  onSlotDragOver,
  onSlotDragLeave,
  onSlotDrop,
  onSlotDragEnd,
}) => {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const pointerActiveRef = useRef(false);
  const capGradId = useId();
  const capShadowId = useId();

  const faderId = `fader:ch:${channel.index}` as AssignableControlId;
  const layerBtnId = `btn:layer:${channel.index}` as AssignableControlId;
  const octBtnId = `btn:oct:${channel.index}` as AssignableControlId;

  const faderHold = useContinuousLongPressLearn(faderId, onHoldChange, onTriggerLearn);
  const layerBtnHold = useButtonLongPressLearn(layerBtnId, onHoldChange, onTriggerLearn);
  const octBtnHold = useButtonLongPressLearn(octBtnId, onHoldChange, onTriggerLearn);

  const isLearningFader =
    learningControlId === faderId || holdingControlId === faderId;
  const isLearningLayerBtn =
    learningControlId === layerBtnId || holdingControlId === layerBtnId;
  const isLearningOctBtn =
    learningControlId === octBtnId || holdingControlId === octBtnId;

  const hasPatch = Boolean(patch);
  const effectiveActive = hasPatch && !channel.muted && channel.volume > 0;
  const litSegments =
    channel.volume <= 0 ? 0 : Math.max(1, Math.round((channel.volume / 100) * 12));
  const layerCode = LAYER_LETTERS[channel.index] || `${channel.index + 1}`;
  const capYPercent = (100 - channel.volume) * 0.8;

  const updateFromClientY = useCallback(
    (clientY: number) => {
      const el = trackRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const pad = Math.min(12, Math.max(6, Math.round(rect.height * 0.1)));
      const usableHeight = Math.max(1, rect.height - pad * 2);
      const relY = clientY - (rect.top + pad);
      const ratio = 1 - Math.max(0, Math.min(1, relY / usableHeight));
      onVolumeChange(Math.round(ratio * 100));
    },
    [onVolumeChange]
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    pointerActiveRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    faderHold.beginPress(e.pointerId, e.clientX, e.clientY);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointerActiveRef.current) return;
    if (faderHold.checkMoveShouldDrag(e.clientX, e.clientY)) {
      updateFromClientY(e.clientY);
    }
  };

  const finishFaderPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointerActiveRef.current) return;
    pointerActiveRef.current = false;
    const { wasQuickTap } = faderHold.endPress();
    if (wasQuickTap) {
      updateFromClientY(e.clientY);
    }
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Safe release
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const step = e.deltaY < 0 ? 4 : -4;
    onVolumeChange(Math.max(0, Math.min(100, channel.volume + step)));
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 1 : 5;
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
      e.preventDefault();
      onVolumeChange(Math.min(100, channel.volume + step));
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
      e.preventDefault();
      onVolumeChange(Math.max(0, channel.volume - step));
    } else if (e.key === 'Home') {
      e.preventDefault();
      onVolumeChange(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      onVolumeChange(100);
    }
  };

  const upperRampGradId = `${capGradId}-up`;
  const lowerRampGradId = `${capGradId}-lo`;

  return (
    <div className="h-full min-h-0 min-w-0 flex flex-col justify-between p-1 [@media(min-height:481px)]:p-1.5 lg:p-2 select-none">
      {/* Top Silkscreen Label + Recessed Piano Selector */}
      <div className="min-w-0 shrink-0">
        <div className="flex items-center justify-between gap-1 text-[8px] sm:text-[9px] lg:text-[9.5px] font-display font-bold tracking-wider text-[#C2CEDB] drop-shadow-[0_1px_1px_rgba(0,0,0,0.75)] mb-0.5 [@media(min-height:481px)]:mb-1 leading-none">
          <span className="truncate">
            <span className="lg:hidden">{layerCode}·P{channel.index + 1}</span>
            <span className="hidden lg:inline">
              {layerCode} · PIANO {channel.index + 1}
            </span>
          </span>
          <span className="font-mono text-[8px] lg:text-[8.5px] uppercase text-[#8695A6] hidden lg:inline shrink-0">
            {patch ? `.${patch.format}` : '--'}
          </span>
        </div>

        <button
          type="button"
          draggable={hasPatch}
          onDragStart={(e) => {
            if (!hasPatch) {
              e.preventDefault();
              return;
            }
            e.stopPropagation();
            e.dataTransfer.effectAllowed = 'move';
            try {
              e.dataTransfer.setData(SLOT_DND_MIME, String(channel.index));
            } catch {
              // Safe fallback
            }
            onSlotDragStart?.(channel.index);
          }}
          onDragOver={(e) => {
            if (!e.dataTransfer?.types?.includes(SLOT_DND_MIME)) return;
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = 'move';
            onSlotDragOver?.(channel.index);
          }}
          onDragLeave={(e) => {
            if (!e.dataTransfer?.types?.includes(SLOT_DND_MIME)) return;
            e.stopPropagation();
            onSlotDragLeave?.(channel.index);
          }}
          onDrop={(e) => {
            if (!e.dataTransfer?.types?.includes(SLOT_DND_MIME)) return;
            e.preventDefault();
            e.stopPropagation();
            onSlotDrop?.(channel.index);
          }}
          onDragEnd={() => onSlotDragEnd?.()}
          onClick={onOpenPatchPicker}
          title={
            hasPatch
              ? 'Clique para abrir biblioteca ou arraste este slot para reordenar entre Piano 1–5'
              : 'Escolher ou importar piano (.NPNO / .SF2) para este fader'
          }
          className={`w-full min-w-0 min-h-[20px] [@media(min-height:481px)]:min-h-[24px] lg:min-h-[27px] flex items-center justify-between gap-1 px-1.5 sm:px-2 lg:px-2.5 py-0.5 bg-gradient-to-b from-[#070A0E] to-[#0E1319] hover:from-[#0C1118] hover:to-[#151C25] border rounded-[3px] text-left transition-all shadow-[inset_0_2px_4px_rgba(0,0,0,0.95),0_1px_0_rgba(255,255,255,0.07)] group ${
            isSlotDragTarget
              ? 'border-[#EF4444] ring-1 ring-[#EF4444] from-[#241015] to-[#170C10]'
              : 'border-[#06080B] ring-1 ring-inset ring-white/[0.04]'
          } ${hasPatch ? 'cursor-grab active:cursor-grabbing' : ''}`}
        >
          <span
            className={
              patch
                ? 'font-mono text-[10px] sm:text-[11px] lg:text-xs font-semibold text-[#EAF7FF] drop-shadow-[0_0_3px_rgba(215,244,255,0.22)] truncate'
                : 'font-mono text-[9.5px] sm:text-[10.5px] lg:text-[11px] font-medium text-[#6E869E] group-hover:text-[#BFE7FF] truncate'
            }
          >
            {patch ? patch.name : 'Vazio'}
          </span>
          <ChevronDown className="w-2.5 h-2.5 sm:w-3 sm:h-3 text-[#8A99A8] group-hover:text-white shrink-0" />
        </button>
      </div>

      {/* NORD STAGE 4 FADER + LUMINOUS 12-SEGMENT LIME-CHARTREUSE LED BARGRAPH */}
      <div className="flex-1 min-h-[44px] max-h-[210px] [@media(min-width:768px)_and_(min-height:760px)]:max-h-[270px] my-0.5 [@media(min-height:481px)]:my-1 lg:my-1.5 flex items-center justify-center">
        <div
          ref={trackRef}
          role="slider"
          tabIndex={0}
          aria-label={`Volume ${patch ? patch.name : 'Vazio'} (Piano ${channel.index + 1})`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={channel.volume}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishFaderPointer}
          onPointerCancel={finishFaderPointer}
          onContextMenu={(e) => e.preventDefault()}
          onWheel={handleWheel}
          onKeyDown={handleKeyDown}
          onDoubleClick={() => onVolumeChange(channel.volume > 0 ? 0 : 80)}
          title="Arraste para ajustar · Segure 3s sem mexer para assinar no controlador MIDI"
          className={`relative h-full px-0.5 sm:px-1 flex items-center justify-center gap-1 sm:gap-1.5 lg:gap-2.5 touch-none outline-none rounded transition-shadow ${
            isLearningFader
              ? 'ring-2 ring-[#B8F218] bg-[#B8F218]/10'
              : 'cursor-ns-resize focus-visible:ring-2 focus-visible:ring-[#B8F218]'
          }`}
        >
          {/* Physical Recessed Black Fader Slot + Silkscreen Calibration Ticks + 3D Concave Nord Cap */}
          <svg
            aria-hidden="true"
            className="w-6 sm:w-7 lg:w-8 h-full overflow-visible pointer-events-none shrink-0"
          >
            <defs>
              <linearGradient id={capGradId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#434D5B" />
                <stop offset="28%" stopColor="#1E242C" />
                <stop offset="72%" stopColor="#14181F" />
                <stop offset="100%" stopColor="#080A0E" />
              </linearGradient>
              <linearGradient id={upperRampGradId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#4A5565" />
                <stop offset="100%" stopColor="#1D232B" />
              </linearGradient>
              <linearGradient id={lowerRampGradId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#2A323D" />
                <stop offset="100%" stopColor="#0B0E13" />
              </linearGradient>
              <filter id={capShadowId} x="-30%" y="-20%" width="160%" height="170%">
                <feDropShadow dx="0" dy="4.5" stdDeviation="2.8" floodColor="#000000" floodOpacity="0.92" />
              </filter>
            </defs>

            {/* Silkscreen Horizontal Calibration Scale Ticks (100%, 80% Unity, 60%, 40%, 20%, 0%) */}
            {[10, 26, 42, 58, 74, 90].map((pct) => {
              const isUnity = pct === 26;
              return (
                <g key={pct}>
                  <line
                    x1={isUnity ? '5%' : '12%'}
                    y1={`${pct}%`}
                    x2="31%"
                    y2={`${pct}%`}
                    stroke={isUnity ? '#93A4B8' : '#4D5B6B'}
                    strokeWidth={isUnity ? '1.25' : '0.9'}
                    strokeLinecap="round"
                  />
                  <line
                    x1="69%"
                    y1={`${pct}%`}
                    x2={isUnity ? '95%' : '88%'}
                    y2={`${pct}%`}
                    stroke={isUnity ? '#93A4B8' : '#4D5B6B'}
                    strokeWidth={isUnity ? '1.25' : '0.9'}
                    strokeLinecap="round"
                  />
                </g>
              );
            })}

            {/* Deep Recessed Dust-Sealed Fader Track */}
            <rect
              x="38%"
              y="2%"
              width="24%"
              height="96%"
              rx="1.5"
              fill="#030406"
              stroke="#26303C"
              strokeWidth="1"
            />
            <line
              x1="50%"
              y1="4%"
              x2="50%"
              y2="96%"
              stroke="#121820"
              strokeWidth="1"
            />

            {/* 3D Sculpted Concave Matte-Black Nord Fader Cap with White Center Reference Line */}
            <svg
              x="0"
              y={`${capYPercent}%`}
              width="100%"
              height="20%"
              viewBox="0 0 32 28"
              preserveAspectRatio="none"
              overflow="visible"
            >
              <g filter={`url(#${capShadowId})`}>
                <rect
                  x="1"
                  y="1"
                  width="30"
                  height="26"
                  rx="2.2"
                  fill={`url(#${capGradId})`}
                  stroke={isLearningFader ? '#B8F218' : '#090C10'}
                  strokeWidth={isLearningFader ? '1.8' : '1.1'}
                />
                {/* Upper Sloped Ramp */}
                <rect x="2" y="2" width="28" height="8.5" rx="1" fill={`url(#${upperRampGradId})`} />
                <line x1="2.5" y1="2.2" x2="29.5" y2="2.2" stroke="#758498" strokeWidth="0.95" />
                {/* Lower Sloped Ramp */}
                <rect x="2" y="17.5" width="28" height="8.5" rx="1" fill={`url(#${lowerRampGradId})`} />
                <line x1="2.5" y1="18" x2="29.5" y2="18" stroke="#3F4A59" strokeWidth="0.8" />
                {/* Deep Concave Center Saddle + Crisp White Inlaid Reference Line */}
                <rect x="1.8" y="10.5" width="28.4" height="7" fill="#080B0F" />
                <line x1="2" y1="10.5" x2="30" y2="10.5" stroke="#161C24" strokeWidth="0.9" />
                <line x1="2.2" y1="14" x2="29.8" y2="14" stroke="#EEF5FC" strokeWidth="1.45" />
              </g>
            </svg>
          </svg>

          {/* 12-Segment Luminous Chartreuse / Lime-Green Nord LED Bargraph Behind Smoked Acrylic */}
          <div
            aria-hidden="true"
            className="w-[10px] sm:w-[12px] lg:w-[15px] h-full bg-[#05070A] p-[1.5px] sm:p-[2px] border border-[#0A0D12] rounded-[2px] flex flex-col-reverse justify-between gap-[1.5px] sm:gap-[2px] shadow-[inset_0_2px_5px_rgba(0,0,0,1),0_1px_0_rgba(255,255,255,0.07)] shrink-0"
          >
            {LED_SEGMENTS.map((seg) => {
              const isLit = !channel.muted && seg <= litSegments;
              const isParkedMuted =
                channel.muted && channel.volume > 0 && seg === litSegments;
              const isTopActivePulse = isLit && hasPatch && isSounding && seg === litSegments;

              return (
                <div
                  key={seg}
                  className={`w-full flex-1 rounded-[1px] transition-all duration-75 ${
                    isTopActivePulse
                      ? 'bg-gradient-to-r from-[#BAFF1F] via-[#F7FFB8] to-[#BAFF1F] shadow-[0_0_9px_rgba(210,255,68,0.98)]'
                      : isLit
                      ? 'bg-gradient-to-r from-[#9BE30E] via-[#E1FF66] to-[#9BE30E] shadow-[0_0_6px_rgba(184,242,24,0.85)]'
                      : isParkedMuted
                      ? 'bg-[#4E611E] border border-[#354412]'
                      : 'bg-[#171E26] border border-[#0F141A]'
                  }`}
                />
              );
            })}
          </div>
        </div>
      </div>

      {/* NORD STAGE 4 BOTTOM LAYER LED + UNIFIED HARDWARE BUTTON (HOLD 3S TO ASSIGN) */}
      <div className="shrink-0 space-y-0.5 [@media(min-height:481px)]:space-y-1 pt-0.5 [@media(min-height:481px)]:pt-1 border-t border-[#0E1319] shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
        <div className="flex items-center justify-between gap-1 px-0.5 leading-none">
          <div className="flex items-center gap-1">
            <span className="text-[8px] sm:text-[8.5px] font-display font-bold tracking-wider text-[#D6E0EB] drop-shadow-[0_1px_1px_rgba(0,0,0,0.75)]">
              {layerCode}
            </span>
            <span className="p-[1px] rounded-full bg-[#07090C] shadow-[0_1px_0_rgba(255,255,255,0.08),inset_0_1px_1.5px_rgba(0,0,0,0.95)] shrink-0">
              <span
                className={`block w-[6px] h-[6px] sm:w-[7px] sm:h-[7px] rounded-full transition-all duration-100 ${
                  effectiveActive
                    ? 'bg-[radial-gradient(circle_at_35%_35%,#FFFFFF_0%,#D9FF75_30%,#96FA14_68%,#457D00_100%)] shadow-[0_0_7px_#9EFF1A]'
                    : 'bg-[radial-gradient(circle_at_35%_35%,#444D59_0%,#20262E_65%,#101318_100%)]'
                }`}
              />
            </span>
          </div>

          <span
            className={`font-mono tabular-nums text-[8px] sm:text-[9px] font-bold truncate ${
              effectiveActive ? 'text-[#EAF7FF]' : 'text-[#6E7C8C]'
            }`}
          >
            {channel.muted ? 'MUTE' : `${channel.volume}%`}
          </span>
        </div>

        {/* Assignable Unified Nord Rectangular Layer Button Inside Recessed Socket */}
        <div
          className={`p-[1px] [@media(min-height:481px)]:p-[1.5px] bg-[#05070A] border rounded-[2.5px] shadow-[inset_0_2px_3.5px_rgba(0,0,0,0.98),0_1px_0_rgba(255,255,255,0.06)] transition-all ${
            isLearningLayerBtn
              ? 'border-[#B8F218] ring-1 ring-[#B8F218]'
              : 'border-[#0B0F14]'
          }`}
        >
          <button
            type="button"
            aria-pressed={!channel.muted}
            {...layerBtnHold.holdProps}
            onClick={layerBtnHold.wrapClick(onToggleMute)}
            title={`Toque para ativar/desativar Layer ${layerCode} · Segure 3s sem mexer para assinar no controlador MIDI`}
            className={`w-full h-[16px] [@media(min-height:481px)]:h-[18px] lg:h-[20px] [@media(min-width:768px)_and_(min-height:600px)]:h-[22px] px-1 rounded-[2px] font-display text-[7.5px] sm:text-[8px] lg:text-[8.5px] [@media(min-width:768px)_and_(min-height:600px)]:text-[9px] font-bold tracking-wider uppercase leading-none transition-all duration-100 active:translate-y-[0.5px] whitespace-nowrap truncate ${
              learningControlId === layerBtnId
                ? 'bg-[#B8F218] text-black'
                : effectiveActive
                ? 'nord-keycap-dark text-[#F4F8FC]'
                : 'nord-keycap-dark text-[#8492A2]'
            }`}
          >
            {learningControlId === layerBtnId ? (
              'MEXA..'
            ) : (
              <>
                <span className="lg:hidden">LYR {layerCode}</span>
                <span className="hidden lg:inline">LAYER {layerCode}</span>
              </>
            )}
          </button>
        </div>

        {/* Assignable Octave Selector (Hold 3s to Assign) & Read-Only MIDI Binding Status */}
        <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-0.5 [@media(min-height:481px)]:gap-1">
          <div
            {...octBtnHold.holdProps}
            className={`grid grid-cols-3 bg-[#05070A] border rounded-[2.5px] p-[1px] font-mono tabular-nums text-[7.5px] sm:text-[8.5px] leading-none shadow-[inset_0_1.5px_3px_rgba(0,0,0,0.95),0_1px_0_rgba(255,255,255,0.05)] transition-all ${
              isLearningOctBtn
                ? 'border-[#B8F218] ring-1 ring-[#B8F218]'
                : 'border-[#0B0F14]'
            }`}
          >
            {([-1, 0, 1] as const).map((oct) => (
              <button
                key={oct}
                type="button"
                onClick={octBtnHold.wrapClick(() => onOctaveChange(oct))}
                title="Toque para mudar oitava · Segure 3s sem mexer para assinar no controlador MIDI"
                className={`h-[14px] [@media(min-height:481px)]:h-[16px] px-0.5 lg:px-1.5 rounded-[1.5px] flex items-center justify-center text-center transition-all whitespace-nowrap ${
                  channel.octaveShift === oct
                    ? oct !== 0
                      ? 'bg-gradient-to-b from-[#CF232A] to-[#941218] text-white font-bold shadow-[0_1px_2px_rgba(0,0,0,0.8),0_0_5px_rgba(255,42,42,0.55),inset_0_1px_0_rgba(255,255,255,0.28)]'
                      : 'nord-keycap-dark text-[#F4F8FC] font-bold'
                    : 'text-[#788696] hover:text-zinc-200'
                }`}
              >
                {oct > 0 ? '+1' : oct === 0 ? '0' : '-1'}
              </button>
            ))}
          </div>

          <div
            title={
              layerBtnBinding || octBtnBinding
                ? `Fader: ${formatMidiBinding(faderBinding)} · Layer: ${formatMidiBinding(
                    layerBtnBinding
                  )} · Oitava: ${formatMidiBinding(octBtnBinding)}`
                : `Fader: ${formatMidiBinding(faderBinding)}`
            }
            className={`inline-flex items-center justify-center xl:justify-end gap-1 text-[8px] sm:text-[9px] leading-none font-mono tabular-nums whitespace-nowrap ${
              layerBtnBinding || octBtnBinding ? 'text-[#C6E8FF]' : 'text-[#7C8B9B]'
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                isLearningFader || isLearningLayerBtn || isLearningOctBtn
                  ? 'bg-[#B8F218] shadow-[0_0_5px_#B8F218]'
                  : layerBtnBinding || octBtnBinding
                  ? 'bg-[#7CFF2B] shadow-[0_0_4px_#7CFF2B]'
                  : channel.octaveShift !== 0
                  ? 'bg-[#FF2929] shadow-[0_0_5px_#FF2929]'
                  : 'bg-[#2B333D]'
              }`}
            />
            <span>{formatMidiBinding(faderBinding)}</span>
          </div>
        </div>
      </div>
    </div>
  );
};
