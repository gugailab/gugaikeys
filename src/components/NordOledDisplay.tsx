import React, { useId } from 'react';
import {
  ASSIGNABLE_CONTROL_NAMES,
  formatMidiBinding,
} from '../audio/midiControllerDetector';
import { midiToNoteName, NOTE_NAMES } from '../data/factoryPatches';
import { HoldLearnState } from '../hooks/useLongPressLearn';
import {
  AssignableControlId,
  AudioInterfaceStatus,
  MidiAssignmentMap,
  MidiTelemetry,
  MixerChannel,
  SoundPatch,
} from '../types/audio';

interface NordOledDisplayProps {
  channels: MixerChannel[];
  patchMap: Map<string, SoundPatch>;
  masterVolume: number;
  reverb: number;
  delay: number;
  compressor: number;
  compressorEnabled: boolean;
  padEnabled: boolean;
  padNote: number;
  padVolume: number;
  padOctave: number;
  transpose: number;
  midiActivityLit: boolean;
  midi: MidiTelemetry;
  latencyMs?: number;
  audioStatus: AudioInterfaceStatus;
  holdState: HoldLearnState | null;
  learningControlId: AssignableControlId | null;
  learnFeedback: string | null;
  midiAssignments: MidiAssignmentMap;
  onClearControlBinding: (id: AssignableControlId) => void;
  onOpenChannelPicker: (channelIndex: number) => void;
  onOpenAudioSettings: () => void;
}

const HANGING_BAR_HEIGHT_CLASSES = [
  'h-[1.5px]',
  'h-[2px]',
  'h-[3px]',
  'h-[3.5px]',
  'h-[4px]',
  'h-[5px]',
  'h-[5.5px]',
  'h-[6px]',
  'h-[7px]',
];

function getHangingBarHeightClass(value: number): string {
  if (value <= 0) return HANGING_BAR_HEIGHT_CLASSES[0];
  const idx = Math.min(
    HANGING_BAR_HEIGHT_CLASSES.length - 1,
    Math.max(1, Math.round((value / 100) * (HANGING_BAR_HEIGHT_CLASSES.length - 1)))
  );
  return HANGING_BAR_HEIGHT_CLASSES[idx];
}

function getNordSizeBadge(patch: SoundPatch): string {
  if (patch.npnoMeta) {
    return patch.npnoMeta.sizeClass.toUpperCase();
  }
  if (patch.format === 'sf2') return 'SF2';
  if (patch.sizeMb >= 140) return 'XL';
  if (patch.sizeMb >= 75) return 'LRG';
  if (patch.sizeMb >= 35) return 'MED';
  return 'SML';
}

const NordCategoryPixelIcon: React.FC<{ category: SoundPatch['category'] }> = ({ category }) => {
  if (category === 'Órgão') {
    return (
      <svg
        viewBox="0 0 12 12"
        className="w-2.5 h-2.5 sm:w-3 sm:h-3 [@media(min-width:768px)_and_(min-height:600px)]:w-3.5 [@media(min-width:768px)_and_(min-height:600px)]:h-3.5 shrink-0"
        aria-hidden="true"
      >
        <rect x="0" y="0" width="12" height="12" rx="1" fill="#B5E2FF" />
        <rect x="1.8" y="1.4" width="2" height="6" fill="#020406" />
        <rect x="5" y="1.4" width="2" height="8.2" fill="#020406" />
        <rect x="8.2" y="1.4" width="2" height="4.6" fill="#020406" />
      </svg>
    );
  }

  if (category === 'Piano Acústico' || category === 'Piano Elétrico') {
    return (
      <svg
        viewBox="0 0 12 12"
        className="w-2.5 h-2.5 sm:w-3 sm:h-3 [@media(min-width:768px)_and_(min-height:600px)]:w-3.5 [@media(min-width:768px)_and_(min-height:600px)]:h-3.5 shrink-0"
        aria-hidden="true"
      >
        <rect x="0" y="0" width="12" height="12" rx="1" fill="#B5E2FF" />
        <rect x="2.1" y="1" width="2.1" height="6.2" fill="#020406" />
        <rect x="5.4" y="1" width="2.1" height="6.2" fill="#020406" />
        <line x1="4" y1="7.2" x2="4" y2="11" stroke="#020406" strokeWidth="1" />
        <line x1="8" y1="1" x2="8" y2="11" stroke="#020406" strokeWidth="1" />
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 12 12"
      className="w-2.5 h-2.5 sm:w-3 sm:h-3 [@media(min-width:768px)_and_(min-height:600px)]:w-3.5 [@media(min-width:768px)_and_(min-height:600px)]:h-3.5 shrink-0"
      aria-hidden="true"
    >
      <rect x="0" y="0" width="12" height="12" rx="1" fill="#B5E2FF" />
      <path
        d="M 2 9.5 L 2 2.5 L 9.8 9.5 Z"
        fill="none"
        stroke="#020406"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
    </svg>
  );
};

export const NordOledDisplay: React.FC<NordOledDisplayProps> = ({
  channels,
  patchMap,
  masterVolume,
  reverb,
  delay,
  compressor,
  compressorEnabled,
  padEnabled,
  padNote,
  padVolume,
  padOctave,
  transpose,
  midiActivityLit,
  midi,
  audioStatus,
  holdState,
  learningControlId,
  learnFeedback,
  midiAssignments,
  onClearControlBinding,
  onOpenChannelPicker,
  onOpenAudioSettings,
}) => {
  const patternId = useId();

  const activeEntries = channels
    .map((ch) => ({
      channel: ch,
      patch: patchMap.get(ch.patchId),
    }))
    .filter(
      (item): item is { channel: MixerChannel; patch: SoundPatch } =>
        Boolean(item.patch) && !item.channel.muted && item.channel.volume > 0
    );

  const leadEntry =
    activeEntries.length > 0
      ? [...activeEntries].sort((a, b) => b.channel.volume - a.channel.volume)[0]
      : null;

  const padNoteName = NOTE_NAMES[((Math.round(padNote) % 12) + 12) % 12] || 'C';
  const padOctaveText =
    padOctave > 0 ? `+${padOctave}` : padOctave < 0 ? `${padOctave}` : '';

  const programHeadline =
    activeEntries.length === 0
      ? padEnabled && padVolume > 0
        ? `GugAi Keys · Pad ${padNoteName}${padOctaveText ? ` (${padOctaveText})` : ''}`
        : patchMap.size === 0
        ? 'GugAi Keys · Sem Pianos'
        : 'GugAi Keys · Silenciado'
      : activeEntries.length === 1
      ? leadEntry!.patch.name
      : 'GugAi Keys';

  const hangingBars = [
    ...channels.map((c) => (c.muted || !patchMap.has(c.patchId) ? 0 : c.volume)),
    reverb,
    delay,
    compressorEnabled ? compressor : 0,
    padEnabled ? padVolume : 0,
  ];

  const midiConnectedOk =
    Boolean(midi.activeControllerName) && !midi.permissionError && midi.supported;
  const audioConnectedOk =
    Boolean(audioStatus.isExternalActive) && audioStatus.routingOk !== false;
  const audioRoutingFault =
    Boolean(audioStatus.isExternalActive) && audioStatus.routingOk === false;
  const hotplugBanner = midi.eventBanner || audioStatus.eventBanner;
  const activeLearningBinding = learningControlId
    ? midiAssignments[learningControlId]
    : undefined;

  return (
    <div className="flex items-center gap-1.5 sm:gap-2.5 [@media(min-width:768px)_and_(min-height:600px)]:gap-3 w-full landscape:flex-1 md:flex-1 min-w-0">
      {/* Nord Red Chassis MIDI (Controller) & AUDIO (Interface) Hardware LEDs — Green = Connected & OK */}
      <div className="flex flex-col items-center justify-center gap-1 [@media(min-height:481px)]:gap-1.5 sm:[@media(min-height:481px)]:gap-2 [@media(min-width:768px)_and_(min-height:600px)]:gap-2.5 shrink-0 select-none">
        <button
          type="button"
          onClick={onOpenAudioSettings}
          title={
            midiConnectedOk
              ? `Controlador MIDI conectado e OK: ${midi.activeControllerName}`
              : 'Sem Controlador MIDI conectado · Clique para reconhecer'
          }
          className="flex flex-col items-center gap-0.5 group"
        >
          <span
            className={`text-[7px] sm:text-[8px] [@media(min-width:768px)_and_(min-height:600px)]:text-[9px] font-display font-bold tracking-wider drop-shadow-[0_1px_1px_rgba(0,0,0,0.75)] group-hover:underline leading-none transition-colors ${
              midiConnectedOk ? 'text-[#86EFAC]' : 'text-white/95'
            }`}
          >
            MIDI
          </span>
          <span className="p-[1.5px] rounded-full bg-[#090B0E] shadow-[0_1px_0_rgba(255,255,255,0.2),inset_0_1px_2px_rgba(0,0,0,0.95)]">
            <span
              className={`block w-2 h-2 sm:w-2.5 sm:h-2.5 [@media(min-width:768px)_and_(min-height:600px)]:w-3 [@media(min-width:768px)_and_(min-height:600px)]:h-3 rounded-full transition-all duration-75 ${
                midiConnectedOk && midiActivityLit
                  ? 'bg-[radial-gradient(circle_at_35%_35%,#FFFFFF_0%,#BBF7D0_30%,#4ADE80_68%,#15803D_100%)] shadow-[0_0_10px_#4ADE80,0_0_4px_#22C55E]'
                  : midiConnectedOk
                  ? 'bg-[radial-gradient(circle_at_35%_35%,#FFFFFF_0%,#86EFAC_28%,#22C55E_68%,#14532D_100%)] shadow-[0_0_8px_#22C55E,0_0_3px_#4ADE80]'
                  : 'bg-[radial-gradient(circle_at_35%_35%,#4A525E_0%,#22272E_65%,#111418_100%)]'
              }`}
            />
          </span>
        </button>

        <button
          type="button"
          onClick={onOpenAudioSettings}
          title={
            audioConnectedOk
              ? `Interface de Áudio conectada e OK: ${audioStatus.activeLabel}`
              : audioRoutingFault
              ? `Verificar roteamento da Interface de Áudio: ${audioStatus.activeLabel}`
              : `Saída de Áudio: ${audioStatus.activeLabel} (Sem interface externa conectada)`
          }
          className="flex flex-col items-center gap-0.5 group"
        >
          <span
            className={`text-[7px] sm:text-[8px] [@media(min-width:768px)_and_(min-height:600px)]:text-[9px] font-display font-bold tracking-wider drop-shadow-[0_1px_1px_rgba(0,0,0,0.75)] group-hover:underline leading-none transition-colors ${
              audioConnectedOk ? 'text-[#86EFAC]' : 'text-white/95'
            }`}
          >
            AUDIO
          </span>
          <span className="p-[1.5px] rounded-full bg-[#090B0E] shadow-[0_1px_0_rgba(255,255,255,0.2),inset_0_1px_2px_rgba(0,0,0,0.95)]">
            <span
              className={`block w-2 h-2 sm:w-2.5 sm:h-2.5 [@media(min-width:768px)_and_(min-height:600px)]:w-3 [@media(min-width:768px)_and_(min-height:600px)]:h-3 rounded-full transition-all duration-150 ${
                audioConnectedOk
                  ? 'bg-[radial-gradient(circle_at_35%_35%,#FFFFFF_0%,#86EFAC_28%,#22C55E_68%,#14532D_100%)] shadow-[0_0_8px_#22C55E,0_0_3px_#4ADE80]'
                  : audioRoutingFault
                  ? 'bg-[radial-gradient(circle_at_35%_35%,#FFF7DF_0%,#FCD34D_35%,#EF4444_72%,#7F1D1D_100%)] shadow-[0_0_6px_#EF4444]'
                  : 'bg-[radial-gradient(circle_at_35%_35%,#4A525E_0%,#22272E_65%,#111418_100%)]'
              }`}
            />
          </span>
        </button>
      </div>

      {/* Compact on Phone · Enlarged Pitch-Black Nord Stage 4 OLED Bezel on Tablet & Desktop */}
      <div className="flex-1 min-w-0 landscape:max-w-[310px] md:max-w-[355px] [@media(min-width:768px)_and_(min-height:600px)]:max-w-[500px] [@media(min-width:1024px)_and_(min-height:680px)]:max-w-[590px]">
        <div className="bg-gradient-to-b from-[#171C22] via-[#0B0E12] to-[#050709] p-[2px] [@media(min-height:481px)]:p-[3px] [@media(min-width:768px)_and_(min-height:600px)]:p-[4px] rounded-[4px] border border-[#040507] shadow-[0_3px_8px_rgba(0,0,0,0.65),0_1px_0_rgba(255,255,255,0.22),inset_0_1px_0_rgba(255,255,255,0.06)]">
          <div className="relative bg-[#020406] px-2 py-[3px] [@media(min-height:481px)]:py-1 sm:px-2.5 [@media(min-width:768px)_and_(min-height:600px)]:px-3.5 [@media(min-width:768px)_and_(min-height:600px)]:py-2 [@media(min-width:1024px)_and_(min-height:680px)]:px-4 [@media(min-width:1024px)_and_(min-height:680px)]:py-2.5 rounded-[2px] font-mono text-[#B5E2FF] select-none overflow-hidden ring-1 ring-inset ring-white/[0.06] shadow-[inset_0_2px_10px_rgba(0,0,0,1)]">
            {/* Subtle Anti-Reflective Smoked Glass Diagonal Sheen */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 bg-[linear-gradient(122deg,rgba(181,226,255,0.06)_0%,rgba(181,226,255,0.016)_26%,transparent_36%,transparent_100%)]"
            />
            {/* Subtle OLED Pixel Matrix Texture */}
            <svg
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 w-full h-full opacity-[0.065]"
            >
              <defs>
                <pattern id={patternId} width="3" height="3" patternUnits="userSpaceOnUse">
                  <rect x="0" y="0" width="1" height="1" fill="#89CFF0" />
                </pattern>
              </defs>
              <rect width="100%" height="100%" fill={`url(#${patternId})`} />
            </svg>

            <div className="relative z-10">
              {/* Live Hold / MIDI Controller Auto-Recognition Banner inside OLED */}
              {(holdState || learningControlId || learnFeedback) && (
                <div className="mb-1 px-1.5 py-0.5 bg-[#B5E2FF] text-[#020406] rounded-[1px] flex items-center justify-between gap-1.5 text-[9px] sm:text-[10px] font-bold leading-tight">
                  <span className="truncate">
                    {learnFeedback
                      ? learnFeedback
                      : learningControlId
                      ? `MEXA EM UMA TECLA/CONTROLE -> ${ASSIGNABLE_CONTROL_NAMES[learningControlId].toUpperCase()}`
                      : holdState
                      ? `SEGURE SEM MEXER (${Math.round(holdState.progress * 100)}%): ${ASSIGNABLE_CONTROL_NAMES[holdState.controlId].toUpperCase()}`
                      : ''}
                  </span>
                  {learningControlId && activeLearningBinding && !learnFeedback && (
                    <button
                      type="button"
                      onClick={() => onClearControlBinding(learningControlId)}
                      className="px-1 py-[1px] bg-[#020406] text-[#BFE7FF] rounded-[1px] text-[8px] shrink-0 hover:opacity-85"
                    >
                      LIMPAR ({formatMidiBinding(activeLearningBinding)})
                    </button>
                  )}
                </div>
              )}

              {/* OLED Row 1: Nord Program Bank Code (A:01 [P]) + Selected Pad Key + Live Telemetry */}
              <div className="flex items-center justify-between gap-1.5 leading-none">
                <div className="flex items-center gap-1 [@media(min-width:768px)_and_(min-height:600px)]:gap-1.5 shrink-0 min-w-0">
                  <span className="text-[11px] sm:text-xs [@media(min-width:768px)_and_(min-height:600px)]:text-base [@media(min-width:1024px)_and_(min-height:680px)]:text-lg font-bold tracking-tight text-[#BFE7FF] drop-shadow-[0_0_4px_rgba(137,207,255,0.38)]">
                    A:01
                  </span>
                  <span className="inline-flex items-center justify-center px-1 [@media(min-width:768px)_and_(min-height:600px)]:px-1.5 py-[0.5px] [@media(min-width:768px)_and_(min-height:600px)]:py-[1px] bg-[#B5E2FF] text-[#020406] text-[8px] [@media(min-width:768px)_and_(min-height:600px)]:text-[10px] font-bold rounded-[1px] leading-none">
                    {midi.sustainActive ? 'S' : 'P'}
                  </span>
                  {transpose !== 0 && (
                    <span className="text-[9px] [@media(min-width:768px)_and_(min-height:600px)]:text-xs font-bold text-[#85CAFA] ml-0.5 tabular-nums">
                      TR {transpose > 0 ? `+${transpose}` : transpose}
                    </span>
                  )}
                  <span aria-hidden="true" className="text-[9px] text-[#64B5EC]/60 mx-0.5">
                    ·
                  </span>
                  {padEnabled ? (
                    <span className="inline-flex items-center gap-1 text-[9px] sm:text-[10px] [@media(min-width:768px)_and_(min-height:600px)]:text-xs tabular-nums">
                      <span className="px-1 [@media(min-width:768px)_and_(min-height:600px)]:px-1.5 py-[0.5px] bg-[#B5E2FF] text-[#020406] text-[8px] [@media(min-width:768px)_and_(min-height:600px)]:text-[9.5px] font-bold rounded-[1px] leading-none">
                        PAD
                      </span>
                      <span className="text-[#BFE7FF] font-bold drop-shadow-[0_0_4px_rgba(137,207,255,0.45)]">
                        {padNoteName}
                      </span>
                      {padOctave !== 0 && (
                        <span className="text-[8.5px] [@media(min-width:768px)_and_(min-height:600px)]:text-[11px] font-semibold text-[#85CAFA]">
                          {padOctaveText}
                        </span>
                      )}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-0.5 text-[9px] sm:text-[10px] [@media(min-width:768px)_and_(min-height:600px)]:text-xs tabular-nums">
                      <span className="text-[#64B5EC] font-semibold">PAD:</span>
                      <span className="text-[#BFE7FF] font-bold">{padNoteName}</span>
                      {padOctave !== 0 && (
                        <span className="text-[8.5px] [@media(min-width:768px)_and_(min-height:600px)]:text-[11px] text-[#85CAFA]">{padOctaveText}</span>
                      )}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1 text-[9px] sm:text-[10px] [@media(min-width:768px)_and_(min-height:600px)]:text-xs text-[#85CAFA] tabular-nums min-w-0 shrink-0">
                  <span className="shrink-0">Vol {masterVolume}%</span>
                  {midi.lastNoteMidi !== null && (
                    <>
                      <span aria-hidden="true" className="opacity-50">
                        ·
                      </span>
                      <span className="shrink-0">{midiToNoteName(midi.lastNoteMidi)}</span>
                    </>
                  )}
                </div>
              </div>

              {/* OLED Row 2: Compact Nord Stage Program Headline */}
              <div className="mt-[1px] [@media(min-height:481px)]:mt-[2px] [@media(min-width:768px)_and_(min-height:600px)]:mt-1 text-[11px] sm:text-xs [@media(min-height:481px)]:sm:text-sm [@media(min-width:768px)_and_(min-height:600px)]:text-base [@media(min-width:1024px)_and_(min-height:680px)]:text-[18px] font-bold tracking-tight text-[#BFE7FF] leading-tight truncate drop-shadow-[0_0_4px_rgba(137,207,255,0.34)]">
                {hotplugBanner ? hotplugBanner : programHeadline}
              </div>

              {/* OLED Hardware Recognition Line: Connected MIDI Controller + Audio Interface */}
              <button
                type="button"
                onClick={onOpenAudioSettings}
                title="Abrir reconhecimento de Teclado Controlador MIDI e Interface de Áudio"
                className="mt-[1px] [@media(min-width:768px)_and_(min-height:600px)]:mt-1 w-full flex items-center justify-between gap-2 text-[8px] sm:text-[8.5px] [@media(min-height:481px)]:sm:text-[9px] [@media(min-width:768px)_and_(min-height:600px)]:text-[10.5px] [@media(min-width:1024px)_and_(min-height:680px)]:text-[11px] text-[#64B5EC] hover:text-[#BFE7FF] transition-colors leading-none"
              >
                <span className="truncate">
                  MIDI:{' '}
                  <span
                    className={
                      midiConnectedOk ? 'text-[#4ADE80] font-bold' : 'text-[#82C6F5]/80'
                    }
                  >
                    {midiConnectedOk
                      ? `${midi.activeControllerName} · OK`
                      : 'Aguardando Controlador'}
                  </span>
                </span>
                <span className="truncate text-right shrink-0 max-w-[50%]">
                  AUDIO:{' '}
                  <span
                    className={
                      audioConnectedOk
                        ? 'text-[#4ADE80] font-bold'
                        : audioRoutingFault
                        ? 'text-red-400 font-semibold'
                        : 'text-[#82C6F5]/85'
                    }
                  >
                    {audioConnectedOk
                      ? `${audioStatus.activeLabel}${
                          audioStatus.externalCount > 1
                            ? ` (+${audioStatus.externalCount - 1})`
                            : ''
                        } · OK`
                      : audioStatus.activeLabel}
                  </span>
                </span>
              </button>

              {/* Signature Nord Stage 4 Horizontal Baby-Blue Divider Line + Compact Hanging Level Bars */}
              <div className="relative mt-[3px] [@media(min-height:481px)]:mt-1 [@media(min-width:768px)_and_(min-height:600px)]:mt-1.5 mb-[1px] [@media(min-height:481px)]:mb-0.5 [@media(min-width:768px)_and_(min-height:600px)]:mb-1">
                <div className="w-full h-[1px] bg-[#B5E2FF] shadow-[0_0_3px_rgba(165,220,255,0.45)]" />
                <div
                  aria-hidden="true"
                  className="flex items-start justify-end gap-[2.5px] [@media(min-width:768px)_and_(min-height:600px)]:gap-[3.5px] pr-4 sm:pr-7"
                >
                  {hangingBars.map((val, idx) => (
                    <div
                      key={idx}
                      className={`w-[2.5px] [@media(min-width:768px)_and_(min-height:600px)]:w-[3px] transition-all duration-100 ${getHangingBarHeightClass(
                        val
                      )} ${
                        val > 0
                          ? 'bg-[#B5E2FF] shadow-[0_0_3px_rgba(165,220,255,0.42)]'
                          : 'bg-[#64B5EC]/50'
                      }`}
                    />
                  ))}
                </div>
              </div>

              {/* OLED Selected Pianos List (Compact on Phone · Enlarged on Tablet & Desktop) */}
              <div className="max-h-[16px] [@media(min-height:460px)]:max-h-[30px] [@media(min-width:768px)_and_(min-height:600px)]:max-h-[68px] [@media(min-width:1024px)_and_(min-height:680px)]:max-h-[84px] overflow-y-auto space-y-[1px] [@media(min-width:768px)_and_(min-height:600px)]:space-y-[2.5px]">
                {activeEntries.length > 0 ? (
                  activeEntries.map(({ channel, patch }) => (
                    <button
                      key={channel.index}
                      type="button"
                      onClick={() => onOpenChannelPicker(channel.index)}
                      title={`Piano ${channel.index + 1}: ${patch.name} (${channel.volume}%) · Toque para trocar`}
                      className="w-full flex items-center justify-between gap-1.5 text-left py-[0.5px] [@media(min-width:768px)_and_(min-height:600px)]:py-[1px] px-0.5 rounded-[1px] hover:bg-[#B5E2FF]/14 transition-colors group leading-tight"
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <NordCategoryPixelIcon category={patch.category} />
                        <span className="text-[10px] sm:text-[10.5px] [@media(min-height:481px)]:sm:text-[11px] [@media(min-width:768px)_and_(min-height:600px)]:text-xs [@media(min-width:1024px)_and_(min-height:680px)]:text-[13px] font-bold tracking-tight text-[#BFE7FF] truncate drop-shadow-[0_0_3px_rgba(137,207,255,0.28)]">
                          {patch.name}
                        </span>
                        {channel.octaveShift !== 0 && (
                          <span className="text-[9px] [@media(min-width:768px)_and_(min-height:600px)]:text-[11px] text-[#85CAFA] shrink-0 tabular-nums">
                            {channel.octaveShift > 0 ? '+1' : '-1'}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0 tabular-nums">
                        <span className="hidden group-hover:inline text-[9px] [@media(min-width:768px)_and_(min-height:600px)]:text-[10.5px] text-[#64B5EC]">
                          F{channel.index + 1}·{channel.volume}%
                        </span>
                        <span className="w-5 sm:w-6 [@media(min-width:768px)_and_(min-height:600px)]:w-8 text-right text-[10px] sm:text-[10.5px] [@media(min-height:481px)]:sm:text-[11px] [@media(min-width:768px)_and_(min-height:600px)]:text-xs [@media(min-width:1024px)_and_(min-height:680px)]:text-[13px] font-bold text-[#BFE7FF] drop-shadow-[0_0_2px_rgba(137,207,255,0.26)]">
                          {getNordSizeBadge(patch)}
                        </span>
                      </div>
                    </button>
                  ))
                ) : (
                  <button
                    type="button"
                    onClick={() => onOpenChannelPicker(0)}
                    className="w-full flex items-center justify-between text-[9.5px] sm:text-[10.5px] [@media(min-width:768px)_and_(min-height:600px)]:text-xs text-[#64B5EC] py-[0.5px] hover:text-[#BFE7FF] leading-tight"
                  >
                    <span className="truncate">
                      {patchMap.size === 0
                        ? 'Sem pianos · Toque para incluir (.NPNO / .SF2)'
                        : 'Suba um fader de Piano (1–5) para ativar'}
                    </span>
                    <span className="font-bold shrink-0 ml-2">--</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* 4 Nord Chassis Vertical Alignment Ticks Below OLED (Tablet & Desktop) */}
        <div
          aria-hidden="true"
          className="hidden [@media(min-width:768px)_and_(min-height:660px)]:flex items-center justify-around px-8 pt-0.5 select-none"
        >
          <span className="w-[2px] h-1.5 bg-[#232830] rounded-full" />
          <span className="w-[2px] h-1.5 bg-[#232830] rounded-full" />
          <span className="w-[2px] h-1.5 bg-[#232830] rounded-full" />
          <span className="w-[2px] h-1.5 bg-[#232830] rounded-full" />
        </div>
      </div>
    </div>
  );
};
