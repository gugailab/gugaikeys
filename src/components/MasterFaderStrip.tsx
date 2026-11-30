import React, { useCallback, useId, useRef } from 'react';
import { formatMidiBinding } from '../audio/midiControllerDetector';
import {
  HoldLearnState,
  useButtonLongPressLearn,
  useContinuousLongPressLearn,
} from '../hooks/useLongPressLearn';
import { AssignableControlId, MidiBinding } from '../types/audio';

interface MasterFaderStripProps {
  volume: number;
  muted: boolean;
  peakLevel: number;
  faderBinding?: MidiBinding;
  muteBtnBinding?: MidiBinding;
  holdingControlId: AssignableControlId | null;
  learningControlId: AssignableControlId | null;
  onHoldChange: (state: HoldLearnState | null) => void;
  onTriggerLearn: (id: AssignableControlId) => void;
  onVolumeChange: (volume: number) => void;
  onToggleMute: () => void;
}

const LED_SEGMENTS = Array.from({ length: 12 }, (_, i) => i + 1);

export const MasterFaderStrip: React.FC<MasterFaderStripProps> = ({
  volume,
  muted,
  peakLevel,
  faderBinding,
  muteBtnBinding,
  holdingControlId,
  learningControlId,
  onHoldChange,
  onTriggerLearn,
  onVolumeChange,
  onToggleMute,
}) => {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const pointerActiveRef = useRef(false);
  const capGradId = useId();
  const capShadowId = useId();

  const faderHold = useContinuousLongPressLearn('fader:master', onHoldChange, onTriggerLearn);
  const muteBtnHold = useButtonLongPressLearn('btn:masterMute', onHoldChange, onTriggerLearn);

  const effectiveActive = !muted && volume > 0;
  const litVolumeSegments =
    volume <= 0 ? 0 : Math.max(1, Math.round((volume / 100) * 12));
  const litPeakSegments =
    muted || peakLevel <= 1 ? 0 : Math.min(12, Math.ceil((peakLevel / 100) * 12));
  const capYPercent = (100 - volume) * 0.8;

  const isLearningFader =
    learningControlId === 'fader:master' || holdingControlId === 'fader:master';
  const isLearningMuteBtn =
    learningControlId === 'btn:masterMute' || holdingControlId === 'btn:masterMute';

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
    onVolumeChange(Math.max(0, Math.min(100, volume + step)));
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 1 : 5;
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
      e.preventDefault();
      onVolumeChange(Math.min(100, volume + step));
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
      e.preventDefault();
      onVolumeChange(Math.max(0, volume - step));
    }
  };

  const upperRampGradId = `${capGradId}-up`;
  const lowerRampGradId = `${capGradId}-lo`;

  return (
    <div className="h-full min-h-0 min-w-0 flex flex-col justify-between nord-bay-surface rounded-[4px] overflow-hidden select-none">
      {/* Brushed Silver-Grey Nord Section Header Bar */}
      <div className="shrink-0 nord-header-strip px-1 sm:px-2 py-[3px] [@media(min-height:481px)]:py-1 flex items-center justify-between gap-1">
        <span className="font-display text-[8px] sm:text-[10px] font-bold tracking-wider text-[#0D1116] leading-none whitespace-nowrap">
          MASTER
        </span>
        <span className="p-[1px] rounded-full bg-[#1C222A] shadow-[0_1px_0_rgba(255,255,255,0.55),inset_0_1px_1.5px_rgba(0,0,0,0.9)] shrink-0">
          <span
            className={`block w-2 h-2 rounded-full ${
              effectiveActive
                ? 'bg-[radial-gradient(circle_at_35%_35%,#FFFFFF_0%,#FF9999_28%,#FF1E1E_68%,#8C0000_100%)] shadow-[0_0_6px_#FF2424]'
                : 'bg-[radial-gradient(circle_at_35%_35%,#586270_0%,#2C333D_65%,#161A20_100%)]'
            }`}
          />
        </span>
      </div>

      <div className="flex-1 min-h-0 flex flex-col justify-between p-1 [@media(min-height:481px)]:p-1.5 lg:p-2">
        <div className="min-w-0 shrink-0">
          <div className="flex items-center justify-between text-[8px] sm:text-[9px] lg:text-[9.5px] font-display font-bold tracking-wider text-[#C2CEDB] drop-shadow-[0_1px_1px_rgba(0,0,0,0.75)] mb-0.5 [@media(min-height:481px)]:mb-1 leading-none">
            <span className="truncate">MAIN</span>
            <span className="font-mono text-[8px] lg:text-[8.5px] text-[#8695A6] hidden xl:inline">
              ST
            </span>
          </div>
          <div className="w-full min-h-[20px] [@media(min-height:481px)]:min-h-[24px] lg:min-h-[27px] flex items-center justify-center px-1 sm:px-1.5 py-0.5 bg-gradient-to-b from-[#070A0E] to-[#0E1319] border border-[#06080B] rounded-[3px] text-center shadow-[inset_0_2px_4px_rgba(0,0,0,0.95),0_1px_0_rgba(255,255,255,0.07)] ring-1 ring-inset ring-white/[0.04]">
            <div className="font-mono text-[9.5px] sm:text-[10.5px] lg:text-[11px] font-semibold text-[#EAF7FF] drop-shadow-[0_0_3px_rgba(215,244,255,0.22)] truncate">
              <span className="xl:hidden">VOL</span>
              <span className="hidden xl:inline">Geral</span>
            </div>
          </div>
        </div>

        {/* Physical Black Fader + 12-Segment Nord Red LED Bargraph + Live Output VU */}
        <div className="flex-1 min-h-[44px] max-h-[210px] [@media(min-width:768px)_and_(min-height:760px)]:max-h-[270px] my-0.5 [@media(min-height:481px)]:my-1 lg:my-1.5 flex items-center justify-center">
          <div
            ref={trackRef}
            role="slider"
            tabIndex={0}
            aria-label="Master Volume"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={volume}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={finishFaderPointer}
            onPointerCancel={finishFaderPointer}
            onContextMenu={(e) => e.preventDefault()}
            onWheel={handleWheel}
            onKeyDown={handleKeyDown}
            onDoubleClick={() => onVolumeChange(88)}
            title="Arraste para ajustar · Segure 3s sem mexer para assinar no controlador MIDI"
            className={`relative h-full px-0.5 sm:px-1 flex items-center justify-center gap-1 sm:gap-1.5 touch-none outline-none rounded transition-shadow ${
              isLearningFader
                ? 'ring-2 ring-[#B8F218] bg-[#B8F218]/10'
                : 'cursor-ns-resize focus-visible:ring-2 focus-visible:ring-red-500'
            }`}
          >
            <svg
              aria-hidden="true"
              className="w-6 sm:w-7 lg:w-8 h-full overflow-visible pointer-events-none shrink-0"
            >
              <defs>
                <linearGradient id={capGradId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#485363" />
                  <stop offset="28%" stopColor="#20262F" />
                  <stop offset="72%" stopColor="#151A22" />
                  <stop offset="100%" stopColor="#080A0E" />
                </linearGradient>
                <linearGradient id={upperRampGradId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#505C6E" />
                  <stop offset="100%" stopColor="#202630" />
                </linearGradient>
                <linearGradient id={lowerRampGradId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#2D3642" />
                  <stop offset="100%" stopColor="#0B0E13" />
                </linearGradient>
                <filter id={capShadowId} x="-30%" y="-20%" width="160%" height="170%">
                  <feDropShadow dx="0" dy="4.5" stdDeviation="2.8" floodColor="#000000" floodOpacity="0.92" />
                </filter>
              </defs>

              {/* Silkscreen Horizontal Calibration Scale Ticks */}
              {[10, 26, 42, 58, 74, 90].map((pct) => {
                const isUnity = pct === 26;
                return (
                  <g key={pct}>
                    <line
                      x1={isUnity ? '5%' : '12%'}
                      y1={`${pct}%`}
                      x2="31%"
                      y2={`${pct}%`}
                      stroke={isUnity ? '#9BAEC2' : '#4D5B6B'}
                      strokeWidth={isUnity ? '1.25' : '0.9'}
                      strokeLinecap="round"
                    />
                    <line
                      x1="69%"
                      y1={`${pct}%`}
                      x2={isUnity ? '95%' : '88%'}
                      y2={`${pct}%`}
                      stroke={isUnity ? '#9BAEC2' : '#4D5B6B'}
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
                  <rect x="2" y="2" width="28" height="8.5" rx="1" fill={`url(#${upperRampGradId})`} />
                  <line x1="2.5" y1="2.2" x2="29.5" y2="2.2" stroke="#7E8EA4" strokeWidth="0.95" />
                  <rect x="2" y="17.5" width="28" height="8.5" rx="1" fill={`url(#${lowerRampGradId})`} />
                  <line x1="2.5" y1="18" x2="29.5" y2="18" stroke="#424E5E" strokeWidth="0.8" />
                  <rect x="1.8" y="10.5" width="28.4" height="7" fill="#080B0F" />
                  <line x1="2" y1="10.5" x2="30" y2="10.5" stroke="#161C24" strokeWidth="0.9" />
                  <line x1="2.2" y1="14" x2="29.8" y2="14" stroke="#FFFFFF" strokeWidth="1.5" />
                </g>
              </svg>
            </svg>

            {/* 12-Segment Luminous Nord Red-Orange LED Bargraph Behind Smoked Acrylic */}
            <div
              aria-hidden="true"
              className="w-[10px] sm:w-[12px] lg:w-[15px] h-full bg-[#05070A] p-[1.5px] sm:p-[2px] border border-[#0A0D12] rounded-[2px] flex flex-col-reverse justify-between gap-[1.5px] sm:gap-[2px] shadow-[inset_0_2px_5px_rgba(0,0,0,1),0_1px_0_rgba(255,255,255,0.07)] shrink-0"
            >
              {LED_SEGMENTS.map((seg) => {
                const isLit = !muted && seg <= litVolumeSegments;
                const isParkedMuted = muted && volume > 0 && seg === litVolumeSegments;
                return (
                  <div
                    key={seg}
                    className={`w-full flex-1 rounded-[1px] transition-all duration-75 ${
                      isLit
                        ? 'bg-gradient-to-r from-[#E01616] via-[#FF7363] to-[#E01616] shadow-[0_0_7px_rgba(255,42,42,0.88)]'
                        : isParkedMuted
                        ? 'bg-[#631C1C] border border-[#441111]'
                        : 'bg-[#171E26] border border-[#0F141A]'
                    }`}
                  />
                );
              })}
            </div>

            {/* Slim 12-Segment Live Stereo Peak Meter */}
            <div
              aria-hidden="true"
              className="w-[5px] h-full bg-[#05070A] p-[1px] border border-[#0A0D12] rounded-[1.5px] flex flex-col-reverse justify-between gap-[1.5px] sm:gap-[2px] shadow-[inset_0_1px_3px_rgba(0,0,0,1),0_1px_0_rgba(255,255,255,0.05)] shrink-0"
            >
              {LED_SEGMENTS.map((seg) => {
                const active = seg <= litPeakSegments;
                const colorClass = !active
                  ? 'bg-[#161C24]'
                  : seg >= 11
                  ? 'bg-[#FF2A2A] shadow-[0_0_4px_#FF2A2A]'
                  : seg >= 9
                  ? 'bg-[#FFB81C]'
                  : 'bg-[#9EFF1A]';
                return <div key={seg} className={`w-full flex-1 rounded-[0.5px] ${colorClass}`} />;
              })}
            </div>
          </div>
        </div>

        {/* Bottom Assignable Nord Hardware Button (Hold 3s to Assign) + Red Status LED */}
        <div className="shrink-0 space-y-0.5 [@media(min-height:481px)]:space-y-1 pt-0.5 [@media(min-height:481px)]:pt-1 border-t border-[#0E1319] shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
          <div className="flex items-center justify-between gap-1 px-0.5 leading-none">
            <div className="flex items-center gap-1">
              <span className="p-[1px] rounded-full bg-[#07090C] shadow-[0_1px_0_rgba(255,255,255,0.08),inset_0_1px_1.5px_rgba(0,0,0,0.95)] shrink-0">
                <span
                  className={`block w-[6px] h-[6px] sm:w-[7px] sm:h-[7px] rounded-full transition-all duration-100 ${
                    effectiveActive
                      ? 'bg-[radial-gradient(circle_at_35%_35%,#FFFFFF_0%,#FF9999_28%,#FF1E1E_68%,#8C0000_100%)] shadow-[0_0_7px_#FF2929]'
                      : 'bg-[radial-gradient(circle_at_35%_35%,#444D59_0%,#20262E_65%,#101318_100%)]'
                  }`}
                />
              </span>
              <span className="text-[7.5px] sm:text-[8.5px] font-display font-bold tracking-wider text-[#C2CEDB] drop-shadow-[0_1px_1px_rgba(0,0,0,0.75)]">
                {effectiveActive ? 'ON' : 'MUTE'}
              </span>
            </div>

            <span
              className={`font-mono tabular-nums text-[8px] sm:text-[9px] font-bold ${
                effectiveActive ? 'text-[#EAF7FF]' : 'text-[#6E7C8C]'
              }`}
            >
              {muted ? 'OFF' : `${volume}%`}
            </span>
          </div>

          <div
            className={`p-[1px] [@media(min-height:481px)]:p-[1.5px] bg-[#05070A] border rounded-[2.5px] shadow-[inset_0_2px_3.5px_rgba(0,0,0,0.98),0_1px_0_rgba(255,255,255,0.06)] transition-all ${
              isLearningMuteBtn
                ? 'border-[#B8F218] ring-1 ring-[#B8F218]'
                : 'border-[#0B0F14]'
            }`}
          >
            <button
              type="button"
              aria-pressed={!muted}
              {...muteBtnHold.holdProps}
              onClick={muteBtnHold.wrapClick(onToggleMute)}
              title="Toque para silenciar/ativar Master · Segure 3s sem mexer para assinar no controlador MIDI"
              className={`w-full h-[16px] [@media(min-height:481px)]:h-[18px] lg:h-[20px] [@media(min-width:768px)_and_(min-height:600px)]:h-[22px] px-1 rounded-[2px] font-display text-[7.5px] sm:text-[8px] lg:text-[8.5px] [@media(min-width:768px)_and_(min-height:600px)]:text-[9px] font-bold tracking-wider uppercase leading-none transition-all duration-100 active:translate-y-[0.5px] whitespace-nowrap truncate ${
                learningControlId === 'btn:masterMute'
                  ? 'bg-[#B8F218] text-black'
                  : effectiveActive
                  ? 'nord-keycap-dark text-[#F4F8FC]'
                  : 'nord-keycap-dark text-[#FF6B6B]'
              }`}
            >
              {learningControlId === 'btn:masterMute' ? (
                'MEXA..'
              ) : muted ? (
                'MUTE'
              ) : (
                'MAIN'
              )}
            </button>
          </div>

          {/* Clean Read-Only Silkscreen MIDI Binding Status */}
          <div className="flex items-center justify-between gap-1 text-[7.5px] sm:text-[8.5px] leading-none font-mono tabular-nums pt-0.5 text-[#7C8B9B]">
            <span className={`truncate ${muteBtnBinding ? 'text-[#C6E8FF]' : ''}`}>
              {muteBtnBinding ? `B:${formatMidiBinding(muteBtnBinding)}` : 'B:--'}
            </span>
            <span className="whitespace-nowrap">{formatMidiBinding(faderBinding)}</span>
          </div>
        </div>
      </div>
    </div>
  );
};
