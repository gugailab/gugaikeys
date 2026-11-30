import React, { useId, useMemo, useState } from 'react';
import {
  buildVelocityLookupTable,
  presetToVelocityParams,
} from '../audio/velocityCurveMath';
import { HoldLearnState } from '../hooks/useLongPressLearn';
import {
  AssignableControlId,
  MidiAssignmentMap,
  VelocityCurve,
} from '../types/audio';
import { RotaryKnob } from './RotaryKnob';

interface VelocityCurvePanelProps {
  curveAmount: number; // -50 to +50 (0 = Linear)
  maxVel: number; // 1 to 127 (Altura do Topo)
  minVel: number; // 1 to 127 (Altura do Pé)
  lastRawVelocity: number | null;
  lastMappedVelocity: number | null;
  isNoteActive: boolean;
  midiAssignments: MidiAssignmentMap;
  holdingControlId: AssignableControlId | null;
  learningControlId: AssignableControlId | null;
  onHoldChange: (state: HoldLearnState | null) => void;
  onTriggerLearn: (id: AssignableControlId) => void;
  onChangeCurve: (nextCurve: number) => void;
  onChangeMax: (nextMax: number) => void;
  onChangeMin: (nextMin: number) => void;
  onSelectPreset: (preset: VelocityCurve) => void;
}

const QUICK_CURVE_PRESETS: Array<{ id: VelocityCurve; label: string; title: string }> = [
  { id: 'linear', label: 'LIN', title: 'Resposta Linear 1:1 (Curva 0 · Pé 1 · Topo 127)' },
  { id: 'soft', label: 'SUAVE', title: 'Toque Leve / Suave (+24 · mais presença com pouco esforço)' },
  { id: 'hard', label: 'PESADA', title: 'Toque Firme / Pesado (-24 · maior controle dinâmico)' },
];

export const VelocityCurvePanel: React.FC<VelocityCurvePanelProps> = ({
  curveAmount,
  maxVel,
  minVel,
  lastRawVelocity,
  lastMappedVelocity,
  isNoteActive,
  midiAssignments,
  holdingControlId,
  learningControlId,
  onHoldChange,
  onTriggerLearn,
  onChangeCurve,
  onChangeMax,
  onChangeMin,
  onSelectPreset,
}) => {
  const uid = useId();
  const barGradId = `${uid}-vel-bar`;
  const activeBarGradId = `${uid}-vel-active`;
  const contourGlowId = `${uid}-vel-glow`;

  const [hoveredMidiVel, setHoveredMidiVel] = useState<number | null>(null);

  const lookupTable = useMemo(
    () => buildVelocityLookupTable(curveAmount, minVel, maxVel),
    [curveAmount, minVel, maxVel]
  );

  const isPureLinear = curveAmount === 0 && minVel === 1 && maxVel === 127;

  // Contour polyline tracing the exact top center of all 127 MIDI velocity bars
  const contourPoints = useMemo(() => {
    return lookupTable
      .map((outVal, idx) => {
        const x = idx * 2 + 0.68;
        const barH = Math.max(1.2, (outVal / 127) * 95);
        const y = 98 - barH;
        return `${x.toFixed(2)},${y.toFixed(2)}`;
      })
      .join(' ');
  }, [lookupTable]);

  const activeInputVel =
    hoveredMidiVel !== null
      ? hoveredMidiVel
      : lastRawVelocity !== null
      ? Math.max(1, Math.min(127, Math.round(lastRawVelocity)))
      : null;

  const activeOutputVel =
    hoveredMidiVel !== null
      ? lookupTable[hoveredMidiVel - 1]
      : lastMappedVelocity !== null
      ? lastMappedVelocity
      : activeInputVel !== null
      ? lookupTable[activeInputVel - 1]
      : null;

  const footY = 98 - Math.max(1.2, (lookupTable[0] / 127) * 95);
  const topY = 98 - Math.max(1.2, (lookupTable[126] / 127) * 95);

  const handleGraphPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratioX = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const vIn = Math.max(1, Math.min(127, Math.round(1 + ratioX * 126)));
    setHoveredMidiVel(vIn);
  };

  return (
    <div className="h-full min-h-0 min-w-0 flex flex-col justify-between nord-bay-surface rounded-[4px] overflow-hidden select-none">
      {/* Brushed Satin-Silver Nord Section Header: VELOCITY + Live IN→OUT Readout + Quick Curve Switches + Status LED */}
      <div className="shrink-0 nord-header-strip px-1.5 sm:px-2 py-[1.5px] [@media(min-height:481px)]:py-[2px] flex items-center justify-between gap-1">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="font-display text-[7.5px] sm:text-[8.5px] font-bold tracking-wider text-[#0D1116] leading-none whitespace-nowrap">
            VELOCITY
          </span>
          <span
            title="Velocidade MIDI de entrada → saída processada"
            className="h-[11px] sm:h-[12px] px-1 rounded-[2px] bg-[#0B0E13] font-mono tabular-nums text-[5.8px] sm:text-[6.3px] font-bold leading-none inline-flex items-center gap-0.5 shadow-[inset_0_1px_2px_rgba(0,0,0,0.9)] shrink-0"
          >
            <span className="text-[#94B8D7]">
              {activeInputVel !== null ? activeInputVel : '--'}
            </span>
            <span className="text-[#566A7F]" aria-hidden="true">
              →
            </span>
            <span
              className={
                isNoteActive || hoveredMidiVel !== null
                  ? 'text-[#FFE066]'
                  : activeOutputVel !== null
                  ? 'text-[#B8F218]'
                  : 'text-[#8295A9]'
              }
            >
              {activeOutputVel !== null ? activeOutputVel : '--'}
            </span>
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <div className="flex items-center gap-[2px]">
            {QUICK_CURVE_PRESETS.map((preset) => {
              const target = presetToVelocityParams(preset.id);
              const isSelected =
                curveAmount === target.velocityCurveAmount &&
                minVel === target.velocityMin &&
                maxVel === target.velocityMax;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => onSelectPreset(preset.id)}
                  title={preset.title}
                  className={`h-[11px] sm:h-[12px] px-1 rounded-[2px] nord-keycap-dark font-display text-[5.5px] sm:text-[6px] font-bold tracking-wider uppercase leading-none flex items-center justify-center transition-all active:translate-y-[0.5px] whitespace-nowrap ${
                    isSelected
                      ? preset.id === 'linear'
                        ? 'text-[#B8F218]'
                        : 'text-[#BFE7FF]'
                      : 'text-[#8E9CAC] hover:text-[#F4F8FC]'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          <span className="p-[1px] rounded-full bg-[#1C222A] shadow-[0_1px_0_rgba(255,255,255,0.55),inset_0_1px_1px_rgba(0,0,0,0.9)] shrink-0">
            <span
              aria-hidden="true"
              className={`block w-1.5 h-1.5 rounded-full transition-all duration-100 ${
                !isPureLinear
                  ? 'bg-[radial-gradient(circle_at_35%_35%,#FFFFFF_0%,#FF9999_28%,#FF1E1E_68%,#8C0000_100%)] shadow-[0_0_6px_#FF2424]'
                  : 'bg-[radial-gradient(circle_at_35%_35%,#FFFFFF_0%,#DCFF78_32%,#9EFF1A_70%,#4D8800_100%)] shadow-[0_0_5px_#9EFF1A]'
              }`}
            />
          </span>
        </div>
      </div>

      {/* Sleek Studio Velocity Rack Body: [ Left 3 Knobs: Curva / Topo / Pé ] + [ Right 127-Bar Keyboard Velocity Graph ] */}
      <div className="flex-1 min-h-0 grid grid-cols-[auto_minmax(0,1fr)] divide-x divide-[#0D1218]">
        {/* Left Column: 3 Dedicated Nord Knobs (Curva · Altura do Topo · Altura do Pé) */}
        <div className="w-[66px] sm:w-[74px] [@media(min-width:768px)_and_(min-height:600px)]:w-[86px] lg:w-[86px] min-h-0 grid grid-rows-3 divide-y divide-[#0E141C] bg-gradient-to-b from-[#1A2029]/70 to-[#12171E]/90">
          <div className="min-h-0 flex items-center px-1 py-[1px]">
            <RotaryKnob
              controlId="knob:velCurve"
              label="Curva"
              value={curveAmount}
              defaultValue={0}
              min={-50}
              max={50}
              step={1}
              mode="bipolar"
              size="compact"
              layout="horizontal"
              formatValue={(val) => (val > 0 ? `+${val}` : `${val}`)}
              binding={midiAssignments['knob:velCurve']}
              isHoldingLearn={holdingControlId === 'knob:velCurve'}
              isLearningCc={learningControlId === 'knob:velCurve'}
              onHoldChange={onHoldChange}
              onTriggerLearn={onTriggerLearn}
              onChange={onChangeCurve}
            />
          </div>

          <div className="min-h-0 flex items-center px-1 py-[1px] shadow-[inset_0_1px_0_rgba(255,255,255,0.025)]">
            <RotaryKnob
              controlId="knob:velMax"
              label="Topo"
              value={maxVel}
              defaultValue={127}
              min={1}
              max={127}
              step={1}
              mode="unipolar"
              size="compact"
              layout="horizontal"
              formatValue={(val) => `${val}`}
              binding={midiAssignments['knob:velMax']}
              isHoldingLearn={holdingControlId === 'knob:velMax'}
              isLearningCc={learningControlId === 'knob:velMax'}
              onHoldChange={onHoldChange}
              onTriggerLearn={onTriggerLearn}
              onChange={onChangeMax}
            />
          </div>

          <div className="min-h-0 flex items-center px-1 py-[1px] shadow-[inset_0_1px_0_rgba(255,255,255,0.025)]">
            <RotaryKnob
              controlId="knob:velMin"
              label="Pé"
              value={minVel}
              defaultValue={1}
              min={1}
              max={127}
              step={1}
              mode="unipolar"
              size="compact"
              layout="horizontal"
              formatValue={(val) => `${val}`}
              binding={midiAssignments['knob:velMin']}
              isHoldingLearn={holdingControlId === 'knob:velMin'}
              isLearningCc={learningControlId === 'knob:velMin'}
              onHoldChange={onHoldChange}
              onTriggerLearn={onTriggerLearn}
              onChange={onChangeMin}
            />
          </div>
        </div>

        {/* Right Recessed Display: Full-Height 127-Bar Discrete MIDI Key Velocity Graph */}
        <div className="min-h-0 min-w-0 p-1 flex flex-col bg-gradient-to-b from-[#141920] to-[#0F1319]">
          <div className="relative flex-1 min-h-[42px] rounded-[3px] bg-[#04070B] border border-[#0A0E14] shadow-[inset_0_2px_7px_rgba(0,0,0,0.98),0_1px_0_rgba(255,255,255,0.06)] ring-1 ring-inset ring-white/[0.04] overflow-hidden">
            {/* Subtle Smoked-Acrylic Optical Sheen */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 bg-[linear-gradient(125deg,rgba(181,226,255,0.045)_0%,rgba(181,226,255,0.01)_28%,transparent_42%,transparent_100%)]"
            />

            <svg
              viewBox="0 0 254 100"
              preserveAspectRatio="none"
              onPointerMove={handleGraphPointerMove}
              onPointerLeave={() => setHoveredMidiVel(null)}
              onDoubleClick={() => onSelectPreset('linear')}
              role="img"
              aria-label={`Gráfico de velocidade das teclas: Curva ${curveAmount}, Pé ${minVel}, Topo ${maxVel}`}
              className="relative z-10 w-full h-full block cursor-crosshair"
            >
              <defs>
                <linearGradient id={barGradId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#DCEFFF" stopOpacity="0.95" />
                  <stop offset="48%" stopColor="#89BAE0" stopOpacity="0.82" />
                  <stop offset="100%" stopColor="#35516B" stopOpacity="0.65" />
                </linearGradient>

                <linearGradient id={activeBarGradId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#FFFFFF" />
                  <stop offset="28%" stopColor="#FFE066" />
                  <stop offset="100%" stopColor="#FF3B2F" />
                </linearGradient>

                <filter id={contourGlowId} x="-10%" y="-20%" width="120%" height="140%">
                  <feDropShadow
                    dx="0"
                    dy="0"
                    stdDeviation="1.4"
                    floodColor={isPureLinear ? '#7EC8FF' : '#FF3B2F'}
                    floodOpacity="0.85"
                  />
                </filter>
              </defs>

              {/* Calibrated Quarter-Scale Coordinate Gridlines (25% / 50% / 75%) */}
              {[25.75, 50.5, 75.25].map((gy) => (
                <line
                  key={`gy-${gy}`}
                  x1="0"
                  y1={gy}
                  x2="254"
                  y2={gy}
                  stroke="#16202C"
                  strokeWidth="0.7"
                />
              ))}
              {[63.5, 127, 190.5].map((gx) => (
                <line
                  key={`gx-${gx}`}
                  x1={gx}
                  y1="0"
                  x2={gx}
                  y2="100"
                  stroke="#131C27"
                  strokeWidth="0.7"
                />
              ))}

              {/* Subtle 1:1 Linear Reference Diagonal When Customized */}
              {!isPureLinear && (
                <line
                  x1="0.68"
                  y1="96.8"
                  x2="253.3"
                  y2="3"
                  stroke="#36485C"
                  strokeWidth="0.85"
                  strokeDasharray="2.5 2.5"
                />
              )}

              {/* 127 Discrete Vertical MIDI Velocity Bars (1..127 -> Kontakt KSP Style) */}
              {lookupTable.map((outVal, idx) => {
                const midiVel = idx + 1;
                const barH = Math.max(1.2, (outVal / 127) * 95);
                const x = idx * 2;
                const y = 98 - barH;
                const isHighlightedBar = activeInputVel === midiVel;

                return (
                  <rect
                    key={midiVel}
                    x={x}
                    y={y}
                    width={isHighlightedBar ? 1.75 : 1.32}
                    height={barH}
                    fill={
                      isHighlightedBar
                        ? `url(#${activeBarGradId})`
                        : `url(#${barGradId})`
                    }
                  />
                );
              })}

              {/* Smooth Luminous Curve Contour Over Bar Tips */}
              <polyline
                points={contourPoints}
                fill="none"
                stroke={isPureLinear ? '#A8DCFF' : '#FF4B3E'}
                strokeWidth="1.25"
                strokeLinejoin="round"
                strokeLinecap="round"
                filter={`url(#${contourGlowId})`}
              />

              {/* Foot ("Pé" at v=1) and Top ("Topo" at v=127) Anchor Ticks */}
              <circle
                cx="1.4"
                cy={footY}
                r="1.9"
                fill={minVel !== 1 ? '#FF4B3E' : '#B8F218'}
              />
              <circle
                cx="252.6"
                cy={topY}
                r="1.9"
                fill={maxVel !== 127 ? '#FF4B3E' : '#B8F218'}
              />

              {/* Live Key Strike / Hover Output Crosshair Line */}
              {activeInputVel !== null && activeOutputVel !== null && (
                <>
                  <line
                    x1="0"
                    y1={98 - Math.max(1.2, (activeOutputVel / 127) * 95)}
                    x2="254"
                    y2={98 - Math.max(1.2, (activeOutputVel / 127) * 95)}
                    stroke={isNoteActive || hoveredMidiVel !== null ? '#FFE066' : '#FF4B3E'}
                    strokeOpacity={isNoteActive || hoveredMidiVel !== null ? '0.62' : '0.32'}
                    strokeWidth="0.75"
                    strokeDasharray="2 2"
                  />
                  <circle
                    cx={(activeInputVel - 1) * 2 + 0.68}
                    cy={98 - Math.max(1.2, (activeOutputVel / 127) * 95)}
                    r="2.3"
                    fill="#FFE066"
                    stroke="#04070B"
                    strokeWidth="0.7"
                  />
                </>
              )}
            </svg>

            {/* Corner Axis Silkscreen Micro-Labels Inside Display */}
            <span className="pointer-events-none absolute left-1 top-0.5 z-20 font-mono text-[5.8px] font-bold tracking-wider text-[#7A93AE] leading-none">
              PÉ:{minVel}
            </span>
            <span className="pointer-events-none absolute right-1 top-0.5 z-20 font-mono text-[5.8px] font-bold tracking-wider text-[#7A93AE] leading-none">
              TOPO:{maxVel}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
