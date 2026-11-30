import React, { useCallback, useId, useRef, useState } from 'react';
import { formatMidiBinding } from '../audio/midiControllerDetector';
import {
  HoldLearnState,
  useContinuousLongPressLearn,
} from '../hooks/useLongPressLearn';
import { AssignableControlId, MidiBinding } from '../types/audio';

interface RotaryKnobProps {
  controlId: AssignableControlId;
  label: string;
  value: number;
  defaultValue: number;
  min?: number;
  max?: number;
  step?: number;
  mode?: 'unipolar' | 'bipolar' | 'selector';
  standbyLit?: boolean;
  formatValue?: (value: number) => string;
  binding?: MidiBinding;
  isHoldingLearn: boolean;
  isLearningCc: boolean;
  disabled?: boolean;
  size?: 'default' | 'effects' | 'compact';
  layout?: 'vertical' | 'horizontal';
  onHoldChange: (state: HoldLearnState | null) => void;
  onTriggerLearn: (id: AssignableControlId) => void;
  onChange: (nextValue: number) => void;
}

const TOTAL_LED_DOTS = 13;
const CENTER_DOT_IDX = 6;
const RING_RADIUS = 27.6;

export const RotaryKnob: React.FC<RotaryKnobProps> = ({
  controlId,
  label,
  value,
  defaultValue,
  min = 0,
  max = 100,
  step = 1,
  mode = 'unipolar',
  standbyLit = false,
  formatValue,
  binding,
  isHoldingLearn,
  isLearningCc,
  disabled = false,
  size = 'default',
  layout = 'vertical',
  onHoldChange,
  onTriggerLearn,
  onChange,
}) => {
  const dragStartY = useRef<number | null>(null);
  const dragStartVal = useRef<number>(value);
  const [isDragging, setIsDragging] = useState(false);

  const uid = useId();
  const ledGlowId = `${uid}-glow`;
  const skirtGradId = `${uid}-skirt`;
  const capGradId = `${uid}-cap`;
  const dishGradId = `${uid}-dish`;
  const dropShadowId = `${uid}-shadow`;

  const knobHold = useContinuousLongPressLearn(controlId, onHoldChange, onTriggerLearn);
  const isHighlighted = isLearningCc || isHoldingLearn;

  const span = Math.max(1, max - min);
  const normalized = Math.max(0, Math.min(1, (value - min) / span));
  const startAngle = -135;
  const maxAngle = 135;
  const currentAngle = startAngle + normalized * 270;

  const collarDotsCount =
    mode === 'selector' && span >= 2 && span <= 16 ? span + 1 : TOTAL_LED_DOTS;
  const selectorDotIdx = Math.round(normalized * (collarDotsCount - 1));

  // Unipolar vs Bipolar (Center-Detent Nord EQ / Octave) LED ring math
  const litDotCount =
    value <= min ? 0 : Math.max(1, Math.round(normalized * collarDotsCount));
  const bipolarTargetIdx = Math.round(normalized * (collarDotsCount - 1));
  const isBipolarFlat =
    mode === 'bipolar' &&
    (min === 0 && max === 100
      ? Math.round(((value - 50) / 50) * 15) === 0
      : value === (min + max) / 2);

  const formatReadout = (): string => {
    if (formatValue) {
      return formatValue(value);
    }
    if (mode === 'bipolar') {
      const db = Math.round(((value - 50) / 50) * 15);
      if (db === 0) return '0dB';
      return db > 0 ? `+${db}dB` : `${db}dB`;
    }
    return `${value}%`;
  };

  const polarToCartesian = (cx: number, cy: number, r: number, angleDeg: number) => {
    const rad = ((angleDeg - 90) * Math.PI) / 180.0;
    return {
      x: cx + r * Math.cos(rad),
      y: cy + r * Math.sin(rad),
    };
  };

  const describeClockwiseArc = (
    cx: number,
    cy: number,
    r: number,
    fromDeg: number,
    toDeg: number
  ): string => {
    const clampedSpan = Math.min(359.9, Math.max(0, toDeg - fromDeg));
    if (clampedSpan < 0.6) return '';
    const start = polarToCartesian(cx, cy, r, fromDeg);
    const end = polarToCartesian(cx, cy, r, fromDeg + clampedSpan);
    const largeArcFlag = clampedSpan > 180 ? 1 : 0;
    return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArcFlag} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
  };

  const clampVal = useCallback(
    (raw: number) => {
      const stepped = Math.round(raw / step) * step;
      return Math.max(min, Math.min(max, stepped));
    },
    [max, min, step]
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStartY.current = e.clientY;
    dragStartVal.current = value;
    knobHold.beginPress(e.pointerId, e.clientX, e.clientY);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragStartY.current === null) return;
    if (knobHold.checkMoveShouldDrag(e.clientX, e.clientY)) {
      if (!isDragging) setIsDragging(true);
      const deltaY = dragStartY.current - e.clientY;
      const dragPixels = span <= 12 ? 132 : 120;
      const next = clampVal(dragStartVal.current + (deltaY / dragPixels) * span);
      if (next !== value) onChange(next);
    }
  };

  const finishKnobPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragStartY.current !== null) {
      dragStartY.current = null;
      setIsDragging(false);
      knobHold.endPress();
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Safe release
      }
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const wheelDelta = span <= 12 ? step : e.shiftKey ? 1 : 2;
    const delta = e.deltaY < 0 ? wheelDelta : -wheelDelta;
    onChange(clampVal(value + delta));
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const keyDelta = span <= 12 ? step : e.shiftKey ? 1 : 4;
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
      e.preventDefault();
      onChange(clampVal(value + keyDelta));
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
      e.preventDefault();
      onChange(clampVal(value - keyDelta));
    }
  };

  const fullTrackArc = describeClockwiseArc(32, 32, RING_RADIUS, startAngle, maxAngle);
  const activeFromDeg = mode === 'bipolar' ? Math.min(0, currentAngle) : startAngle;
  const activeToDeg = mode === 'bipolar' ? Math.max(0, currentAngle) : currentAngle;
  const activeValueArc =
    mode === 'selector'
      ? !disabled && value > min
        ? describeClockwiseArc(32, 32, RING_RADIUS, startAngle, currentAngle)
        : ''
      : mode === 'bipolar' && isBipolarFlat
      ? ''
      : value <= min && mode === 'unipolar'
      ? ''
      : describeClockwiseArc(32, 32, RING_RADIUS, activeFromDeg, activeToDeg);

  // High-contrast pointer extending from center hub to outer cap edge
  const indicatorTip = polarToCartesian(32, 32, 18.6, currentAngle);
  const indicatorInner = polarToCartesian(32, 32, 6.2, currentAngle);
  const tipDot = polarToCartesian(32, 32, 17.8, currentAngle);

  // Reference tick marks at min (-135°), center (0° for bipolar), and max (+135°)
  const minTickInner = polarToCartesian(32, 32, 24.8, startAngle);
  const minTickOuter = polarToCartesian(32, 32, 30.8, startAngle);
  const maxTickInner = polarToCartesian(32, 32, 24.8, maxAngle);
  const maxTickOuter = polarToCartesian(32, 32, 30.8, maxAngle);
  const zeroTickInner = polarToCartesian(32, 32, 24.4, 0);
  const zeroTickOuter = polarToCartesian(32, 32, 31.2, 0);

  const activeColor = disabled ? (standbyLit ? '#4E8FBD' : '#64748B') : '#FF3B2F';
  const pointerColor = disabled
    ? standbyLit
      ? '#E2F1FF'
      : '#CBD5E1'
    : isBipolarFlat
    ? '#B8F218'
    : '#FFFFFF';
  const readoutText = formatReadout();
  const isEffects = size === 'effects';
  const isCompact = size === 'compact';
  const isHorizontal = layout === 'horizontal';

  const dialSizeClass = isHorizontal
    ? 'w-[20px] h-[20px] sm:w-[22px] sm:h-[22px] lg:w-[23px] lg:h-[23px] [@media(max-height:420px)]:!w-[17px] [@media(max-height:420px)]:!h-[17px] shrink-0'
    : isEffects
    ? 'w-[24px] h-[24px] sm:w-[28px] sm:h-[28px] md:w-[31px] md:h-[31px] [@media(min-width:768px)_and_(min-height:760px)]:w-[36px] [@media(min-width:768px)_and_(min-height:760px)]:h-[36px] lg:w-[34px] lg:h-[34px] xl:w-[36px] xl:h-[36px] [@media(max-height:420px)]:!w-[19px] [@media(max-height:420px)]:!h-[19px] [@media(min-height:421px)_and_(max-height:520px)]:!w-[23px] [@media(min-height:421px)_and_(max-height:520px)]:!h-[23px]'
    : isCompact
    ? 'w-[21px] h-[21px] sm:w-[24px] sm:h-[24px] md:w-[26px] md:h-[26px] lg:w-[28px] lg:h-[28px] [@media(max-height:420px)]:!w-[19px] [@media(max-height:420px)]:!h-[19px]'
    : 'w-[26px] h-[26px] sm:w-[31px] sm:h-[31px] md:w-[36px] md:h-[36px] lg:w-[39px] lg:h-[39px] xl:w-[41px] xl:h-[41px] [@media(max-height:360px)]:!w-[22px] [@media(max-height:360px)]:!h-[22px] [@media(min-height:361px)_and_(max-height:480px)]:!w-[25px] [@media(min-height:361px)_and_(max-height:480px)]:!h-[25px]';

  const readoutToneClass = isDragging
    ? 'text-[#FFE066]'
    : disabled
    ? standbyLit
      ? 'text-[#9CD4FF]'
      : 'text-[#6D7B8C]'
    : isBipolarFlat
    ? 'text-[#BFE88E]'
    : 'text-[#B8E2FF]';

  return (
    <div
      className={
        isHorizontal
          ? 'w-full min-w-0 flex items-center gap-1 select-none'
          : isEffects
          ? 'w-full max-w-[38px] sm:max-w-[42px] lg:max-w-[46px] min-w-0 flex flex-col items-center select-none'
          : isCompact
          ? 'w-full max-w-[34px] sm:max-w-[38px] lg:max-w-[42px] min-w-0 flex flex-col items-center select-none'
          : 'w-full max-w-[38px] sm:max-w-[44px] lg:max-w-[50px] min-w-0 flex flex-col items-center select-none'
      }
    >
      {/* Top Nord Silkscreen Parameter Label (Vertical Mode on Tablet & Desktop) */}
      {!isHorizontal && (
        <span
          className={`hidden md:[@media(min-height:481px)]:block font-display font-bold tracking-wider uppercase leading-none whitespace-nowrap drop-shadow-[0_1px_1px_rgba(0,0,0,0.85)] transition-colors ${
            isEffects
              ? 'mb-[1.5px] text-[6.5px] sm:text-[7px] lg:text-[7.5px]'
              : isCompact
              ? 'mb-[1px] text-[6px] lg:text-[6.5px]'
              : 'mb-[2px] text-[7px] lg:text-[7.5px]'
          } ${
            disabled
              ? standbyLit
                ? 'text-[#C8D6E5]'
                : 'text-[#8E9DAE]'
              : 'text-[#F0F6FC]'
          }`}
        >
          {label}
        </span>
      )}

      <div
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-valuetext={readoutText}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishKnobPointer}
        onPointerCancel={finishKnobPointer}
        onContextMenu={(e) => e.preventDefault()}
        onWheel={handleWheel}
        onKeyDown={handleKeyDown}
        onDoubleClick={() => onChange(defaultValue)}
        title={`${label} (${formatMidiBinding(binding)}) · Arraste verticalmente · Duplo clique restaura padrão · Segure 3s sem mexer para assinar`}
        className={`relative ${dialSizeClass} flex items-center justify-center rounded-full touch-none outline-none transition-transform duration-100 active:scale-95 ${
          isHighlighted
            ? 'ring-2 ring-[#B8F218] bg-[#B8F218]/15'
            : 'cursor-ns-resize focus-visible:ring-2 focus-visible:ring-red-500'
        }`}
      >
        <svg viewBox="0 0 64 64" className="w-full h-full overflow-visible">
          <defs>
            <filter id={ledGlowId} x="-50%" y="-50%" width="200%" height="200%">
              <feDropShadow
                dx="0"
                dy="0"
                stdDeviation="2.1"
                floodColor={isBipolarFlat ? '#9EFF1A' : '#FF3B2F'}
                floodOpacity="0.95"
              />
            </filter>

            <filter id={dropShadowId} x="-28%" y="-28%" width="156%" height="168%">
              <feDropShadow dx="0" dy="2.8" stdDeviation="2.2" floodColor="#000000" floodOpacity="0.92" />
            </filter>

            {/* Machined Metallic Outer Skirt */}
            <linearGradient id={skirtGradId} x1="0.15" y1="0" x2="0.85" y2="1">
              <stop offset="0%" stopColor="#6D7E94" />
              <stop offset="42%" stopColor="#2F3846" />
              <stop offset="100%" stopColor="#0E1218" />
            </linearGradient>

            {/* Anodized Brushed Top Knob Cap (Realistic Overhead Studio Catchlight) */}
            <linearGradient id={capGradId} x1="0.18" y1="0.06" x2="0.82" y2="0.94">
              <stop offset="0%" stopColor="#5C6C82" />
              <stop offset="36%" stopColor="#35404E" />
              <stop offset="78%" stopColor="#202731" />
              <stop offset="100%" stopColor="#141921" />
            </linearGradient>

            {/* Subtle Concave Center Dish */}
            <linearGradient id={dishGradId} x1="0.2" y1="1" x2="0.8" y2="0">
              <stop offset="0%" stopColor="#3E4B5D" />
              <stop offset="100%" stopColor="#171D26" />
            </linearGradient>
          </defs>

          {/* Recessed Dark LED Collar Groove + Clear Sweep Rail */}
          <path
            d={fullTrackArc}
            fill="none"
            stroke="#06080C"
            strokeWidth="5.8"
            strokeLinecap="round"
          />
          <path
            d={fullTrackArc}
            fill="none"
            stroke="#26313F"
            strokeWidth="2.6"
            strokeLinecap="round"
          />

          {/* Min / Max End-Stop Ticks + Bipolar 0dB Center Tick */}
          <line
            x1={minTickInner.x}
            y1={minTickInner.y}
            x2={minTickOuter.x}
            y2={minTickOuter.y}
            stroke="#5E7086"
            strokeWidth="1.35"
            strokeLinecap="round"
          />
          <line
            x1={maxTickInner.x}
            y1={maxTickInner.y}
            x2={maxTickOuter.x}
            y2={maxTickOuter.y}
            stroke="#5E7086"
            strokeWidth="1.35"
            strokeLinecap="round"
          />
          {mode === 'bipolar' && (
            <line
              x1={zeroTickInner.x}
              y1={zeroTickInner.y}
              x2={zeroTickOuter.x}
              y2={zeroTickOuter.y}
              stroke={isBipolarFlat && !disabled ? '#9EFF1A' : '#96A9BE'}
              strokeWidth="1.65"
              strokeLinecap="round"
            />
          )}

          {/* Continuous Luminous Active Value Arc */}
          {activeValueArc && (
            <path
              d={activeValueArc}
              fill="none"
              stroke={activeColor}
              strokeWidth="3.2"
              strokeLinecap="round"
              filter={!disabled ? `url(#${ledGlowId})` : undefined}
            />
          )}

          {/* Socketed Incandescent Nord Stage LED Collar Dots */}
          {Array.from({ length: collarDotsCount }, (_, idx) => {
            const segDeg = -135 + (idx / (collarDotsCount - 1)) * 270;
            const pos = polarToCartesian(32, 32, RING_RADIUS, segDeg);
            const isSelectedTip = mode === 'selector' && idx === selectorDotIdx;
            const isLit =
              mode === 'selector'
                ? disabled
                  ? isSelectedTip
                  : idx <= selectorDotIdx
                : mode === 'bipolar'
                ? idx >= Math.min(CENTER_DOT_IDX, bipolarTargetIdx) &&
                  idx <= Math.max(CENTER_DOT_IDX, bipolarTargetIdx)
                : idx + 1 <= litDotCount;

            const isFlatCenter =
              mode === 'bipolar' && idx === CENTER_DOT_IDX && isBipolarFlat;

            const fill = !isLit
              ? '#2E3B4B'
              : disabled
              ? standbyLit
                ? isSelectedTip || idx === bipolarTargetIdx
                  ? '#7EC6FA'
                  : '#4A6B88'
                : '#7C8B9E'
              : isFlatCenter
              ? '#A8FF24'
              : '#FF4B3E';

            const coreFill = isFlatCenter ? '#F6FFCC' : '#FFF3F0';

            return (
              <g key={idx}>
                <circle cx={pos.x} cy={pos.y} r="2.35" fill="#070A0E" />
                <circle
                  cx={pos.x}
                  cy={pos.y}
                  r={isLit ? '2.15' : '1.45'}
                  fill={fill}
                  filter={isLit && !disabled ? `url(#${ledGlowId})` : undefined}
                />
                {isLit && (!disabled || (standbyLit && isSelectedTip)) && (
                  <circle
                    cx={pos.x}
                    cy={pos.y}
                    r="0.88"
                    fill={disabled ? '#D9F1FF' : coreFill}
                  />
                )}
              </g>
            );
          })}

          {/* 3D Sculpted Hardware Rotary Encoder Body with Knurled Grip */}
          <g filter={`url(#${dropShadowId})`}>
            {/* Outer Knurled Bevel Skirt */}
            <circle
              cx="32"
              cy="32"
              r="22.3"
              fill={`url(#${skirtGradId})`}
              stroke={isHighlighted ? '#B8F218' : isDragging ? '#FF6B5E' : '#080B0F'}
              strokeWidth={isHighlighted || isDragging ? '1.8' : '1.3'}
            />

            {/* 24 Precision Radial Knurl Teeth Around Encoder Skirt */}
            {Array.from({ length: 24 }, (_, k) => {
              const deg = k * 15;
              const p1 = polarToCartesian(32, 32, 19.2, deg);
              const p2 = polarToCartesian(32, 32, 22.0, deg);
              return (
                <line
                  key={k}
                  x1={p1.x}
                  y1={p1.y}
                  x2={p2.x}
                  y2={p2.y}
                  stroke="#0A0E14"
                  strokeOpacity="0.72"
                  strokeWidth="1.05"
                />
              );
            })}

            {/* Raised Brushed Anodized Cap */}
            <circle
              cx="32"
              cy="32"
              r="18.7"
              fill={`url(#${capGradId})`}
              stroke="#8497AF"
              strokeWidth="1.1"
            />

            {/* Subtle Concave Finger Dish */}
            <circle
              cx="32"
              cy="32"
              r="11.5"
              fill={`url(#${dishGradId})`}
              stroke="#1E2631"
              strokeWidth="0.95"
            />
          </g>

          {/* High-Visibility Dark-Haloed Stage Pointer Bar + Luminous Tip */}
          <line
            x1={indicatorInner.x}
            y1={indicatorInner.y}
            x2={indicatorTip.x}
            y2={indicatorTip.y}
            stroke="#07090D"
            strokeWidth="4.8"
            strokeLinecap="round"
          />
          <line
            x1={indicatorInner.x}
            y1={indicatorInner.y}
            x2={indicatorTip.x}
            y2={indicatorTip.y}
            stroke={pointerColor}
            strokeWidth="2.75"
            strokeLinecap="round"
          />
          <circle
            cx={tipDot.x}
            cy={tipDot.y}
            r="1.6"
            fill={pointerColor}
          />
        </svg>
      </div>

      {isHorizontal ? (
        <div className="flex-1 min-w-[28px] flex flex-col items-stretch justify-center gap-[1px]">
          <span
            className={`font-display text-[5.8px] sm:text-[6.2px] lg:text-[6.5px] font-bold tracking-wider uppercase leading-none whitespace-nowrap truncate drop-shadow-[0_1px_1px_rgba(0,0,0,0.8)] ${
              disabled
                ? standbyLit
                  ? 'text-[#C8D6E5]'
                  : 'text-[#8795A6]'
                : 'text-[#E6EFF8]'
            }`}
          >
            {label}
          </span>
          <span
            className={`inline-flex items-center justify-center w-full px-1 py-[1px] rounded-[2px] bg-[#070A0E] border border-[#0E141C] shadow-[inset_0_1px_2px_rgba(0,0,0,0.92),0_1px_0_rgba(255,255,255,0.04)] font-mono tabular-nums text-[6.5px] sm:text-[7px] lg:text-[7.5px] font-bold leading-none whitespace-nowrap transition-colors ${readoutToneClass}`}
          >
            {readoutText}
          </span>
        </div>
      ) : (
        <>
          {/* Compact Single-Line Label + Value (Mobile Portrait & Short Landscape) */}
          <div className="md:[@media(min-height:481px)]:hidden mt-[1px] flex items-baseline justify-center gap-0.5 leading-none whitespace-nowrap drop-shadow-[0_1px_1px_rgba(0,0,0,0.75)]">
            <span
              className={`font-display ${
                isEffects
                  ? 'text-[6.5px] sm:text-[7px]'
                  : isCompact
                  ? 'text-[6px] sm:text-[6.5px]'
                  : 'text-[6.5px] sm:text-[7.5px]'
              } font-bold tracking-wider uppercase transition-colors ${
                disabled
                  ? standbyLit
                    ? 'text-[#C8D6E5]'
                    : 'text-[#8E9DAE]'
                  : 'text-[#F0F6FC]'
              }`}
            >
              {label}
            </span>
            <span
              className={`font-mono tabular-nums ${
                isEffects
                  ? 'text-[6.5px] sm:text-[7px]'
                  : isCompact
                  ? 'text-[6px] sm:text-[6.5px]'
                  : 'text-[6.5px] sm:text-[7.5px]'
              } font-bold transition-colors ${readoutToneClass}`}
            >
              {readoutText}
            </span>
          </div>

          {/* Recessed Micro OLED Value Readout Below Knob (Tablet & Desktop) */}
          <span
            className={`hidden md:[@media(min-height:481px)]:inline-flex items-center justify-center rounded-[2px] bg-[#070A0E] border border-[#0E141C] shadow-[inset_0_1px_2px_rgba(0,0,0,0.92),0_1px_0_rgba(255,255,255,0.04)] font-mono tabular-nums font-bold leading-none whitespace-nowrap transition-colors ${
              isEffects
                ? 'min-w-[25px] mt-[1.5px] px-1.5 py-[1px] text-[7px] lg:text-[8px]'
                : isCompact
                ? 'min-w-[22px] mt-[1px] px-1 py-[0.5px] text-[6.5px] lg:text-[7px]'
                : 'min-w-[26px] mt-[2px] px-1.5 py-[1px] text-[7.5px] lg:text-[8px]'
            } ${readoutToneClass}`}
          >
            {readoutText}
          </span>
        </>
      )}
    </div>
  );
};
