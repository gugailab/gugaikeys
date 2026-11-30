import React from 'react';
import {
  Keyboard,
  MicOff,
  RefreshCw,
  Sliders,
  Trash2,
  Usb,
  Volume2,
  X,
} from 'lucide-react';
import {
  ASSIGNABLE_CONTROL_NAMES,
  formatMidiBinding,
} from '../audio/midiControllerDetector';
import { presetToVelocityParams } from '../audio/velocityCurveMath';
import {
  AssignableControlId,
  AudioInterfaceStatus,
  BufferSizeOption,
  EngineParams,
  MidiAssignmentMap,
  MidiTelemetry,
  SampleRateOption,
  VelocityCurve,
} from '../types/audio';

interface AudioSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  params: EngineParams;
  onUpdateParams: (partial: Partial<EngineParams>) => void;
  midi: MidiTelemetry;
  audioStatus: AudioInterfaceStatus;
  midiAssignments: MidiAssignmentMap;
  onSelectMidiDevice: (id: string) => void;
  onRefreshMidi: () => void;
  onRefreshAudioDevices: () => void;
  onClearControlBinding: (id: AssignableControlId) => void;
  onResetFaderCcs: () => void;
}

const BUFFER_OPTIONS: Array<{ size: BufferSizeOption; hint: string }> = [
  { size: 64, hint: 'Ultra-Baixa' },
  { size: 128, hint: 'Equilibrado' },
  { size: 256, hint: 'Estável' },
];
const SAMPLE_RATES: SampleRateOption[] = [44100, 48000, 96000];
const VELOCITY_CURVES: Array<{ id: VelocityCurve; label: string }> = [
  { id: 'linear', label: 'Linear' },
  { id: 'soft', label: 'Suave' },
  { id: 'hard', label: 'Pesada' },
  { id: 'fixed', label: 'Fixa' },
];

const ALL_ASSIGNABLE_IDS = Object.keys(ASSIGNABLE_CONTROL_NAMES) as AssignableControlId[];

export const AudioSettingsModal: React.FC<AudioSettingsModalProps> = ({
  isOpen,
  onClose,
  params,
  onUpdateParams,
  midi,
  audioStatus,
  midiAssignments,
  onSelectMidiDevice,
  onRefreshMidi,
  onRefreshAudioDevices,
  onClearControlBinding,
  onResetFaderCcs,
}) => {
  if (!isOpen) return null;

  const bufferLatencyMs = ((params.bufferSize / params.sampleRate) * 1000).toFixed(2);
  const nonDefaultOutputs = audioStatus.outputs.filter((d) => !d.isDefault);
  const externalUsbOutputs = audioStatus.outputs.filter((d) => d.isExternalInterface);
  const defaultSystemOutput = audioStatus.outputs.find((d) => d.isDefault);
  const assignedCount = ALL_ASSIGNABLE_IDS.filter((id) => Boolean(midiAssignments[id])).length;
  const midiConnectedOk =
    Boolean(midi.activeControllerName) && !midi.permissionError && midi.supported;
  const audioConnectedOk =
    Boolean(audioStatus.isExternalActive) && audioStatus.routingOk !== false;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-2.5 sm:p-4 safe-x safe-b"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl max-h-[92dvh] flex flex-col bg-[#141519] border border-[#2C2F38] rounded-lg overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="shrink-0 flex items-center justify-between px-4 sm:px-5 py-3 bg-[#9E1B24] text-white">
          <h2 id="settings-modal-title" className="font-display text-sm sm:text-base font-bold truncate">
            GugAi Keys · Controlador MIDI, Interface & Assinaturas
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="p-1 text-white/80 hover:text-white rounded transition-colors shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-5">
          {/* 1. MIDI CONTROLLER RECOGNITION */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Keyboard
                  className={`w-4 h-4 shrink-0 ${
                    midiConnectedOk ? 'text-[#4ADE80]' : 'text-red-400'
                  }`}
                />
                <span className="text-xs font-semibold text-zinc-100 whitespace-nowrap">
                  Teclado Controlador MIDI
                </span>
                <span
                  aria-hidden="true"
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    midiConnectedOk
                      ? 'bg-[#22C55E] shadow-[0_0_6px_#22C55E]'
                      : 'bg-zinc-600'
                  }`}
                />
                <span
                  className={`text-xs font-mono truncate ${
                    midiConnectedOk ? 'text-[#4ADE80] font-semibold' : 'text-zinc-400'
                  }`}
                >
                  {midiConnectedOk
                    ? `${midi.activeControllerName} · Conectado OK`
                    : 'Nenhum USB detectado'}
                </span>
              </div>

              <button
                type="button"
                onClick={onRefreshMidi}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs bg-[#1C2029] hover:bg-[#262B37] border border-[#2E3442] rounded text-zinc-200 transition-colors whitespace-nowrap shrink-0"
              >
                <RefreshCw className="w-3.5 h-3.5 text-red-400" />
                Reconhecer
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <select
                id="midi-device-select"
                aria-label="Selecionar Teclado Controlador MIDI"
                value={midi.selectedDeviceId}
                onChange={(e) => onSelectMidiDevice(e.target.value)}
                className="sm:col-span-2 px-3 py-2 bg-[#0C0D10] border border-[#2A2D36] rounded text-xs text-zinc-200 focus:outline-none focus:border-red-500"
              >
                <option value="all">
                  Reconhecimento Automático ({midi.devices.length} porta
                  {midi.devices.length === 1 ? '' : 's'})
                </option>
                {midi.devices.map((dev) => (
                  <option key={dev.id} value={dev.id}>
                    {dev.name}
                  </option>
                ))}
              </select>

              <select
                aria-label="Canal MIDI"
                value={params.midiChannel}
                onChange={(e) => onUpdateParams({ midiChannel: Number(e.target.value) })}
                className="px-2.5 py-2 bg-[#0C0D10] border border-[#2A2D36] rounded text-xs font-mono tabular-nums text-zinc-200 focus:outline-none focus:border-red-500"
              >
                <option value={0}>Omni (1–16)</option>
                {Array.from({ length: 16 }, (_, i) => i + 1).map((ch) => (
                  <option key={ch} value={ch}>
                    Canal {ch}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-4 gap-1.5">
              {VELOCITY_CURVES.map((vc) => {
                const targetPreset = presetToVelocityParams(vc.id);
                const isSelected =
                  params.velocityCurveAmount === targetPreset.velocityCurveAmount &&
                  params.velocityMin === targetPreset.velocityMin &&
                  params.velocityMax === targetPreset.velocityMax;
                return (
                  <button
                    key={vc.id}
                    type="button"
                    onClick={() => onUpdateParams(targetPreset)}
                    className={`py-1.5 text-xs font-medium rounded border transition-colors whitespace-nowrap ${
                      isSelected
                        ? 'bg-[#9E1B24] border-[#C82330] text-white'
                        : 'bg-[#0C0D10] border-[#262932] text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {vc.label}
                  </button>
                );
              })}
            </div>
          </div>

          <hr className="border-[#24262E]" />

          {/* 2. AUDIO INTERFACE RECOGNITION (ZERO MICROPHONE) */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <Usb
                  className={`w-4 h-4 shrink-0 ${
                    audioConnectedOk ? 'text-[#4ADE80]' : 'text-red-400'
                  }`}
                />
                <span className="font-semibold text-zinc-100 whitespace-nowrap">
                  Interface de Áudio
                </span>
                <span
                  aria-hidden="true"
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    audioConnectedOk
                      ? 'bg-[#22C55E] shadow-[0_0_6px_#22C55E]'
                      : 'bg-zinc-600'
                  }`}
                />
                <span
                  className={`font-mono tabular-nums truncate ${
                    audioConnectedOk ? 'text-[#4ADE80] font-semibold' : 'text-zinc-400'
                  }`}
                >
                  {audioConnectedOk
                    ? `${audioStatus.activeLabel}${
                        externalUsbOutputs.length > 1
                          ? ` (${externalUsbOutputs.length} USB)`
                          : ''
                      } · Conectada OK`
                    : `${audioStatus.activeLabel} · Sem Interface USB`}
                </span>
              </div>

              <button
                type="button"
                onClick={onRefreshAudioDevices}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs bg-[#1C2029] hover:bg-[#262B37] border border-[#2E3442] rounded text-zinc-200 transition-colors whitespace-nowrap shrink-0"
              >
                <RefreshCw className="w-3.5 h-3.5 text-[#4ADE80]" />
                Reconhecer
              </button>
            </div>

            {externalUsbOutputs.length > 0 && (
              <div className="bg-[#0C0D10] border border-[#252A34] rounded divide-y divide-[#1B1F27]">
                <div className="px-3 py-1.5 flex items-center justify-between text-[11px] text-zinc-400">
                  <span>
                    Interfaces USB Reconhecidas ({externalUsbOutputs.length})
                  </span>
                  <span className="font-mono text-[#4ADE80]">Plug & Play</span>
                </div>
                {externalUsbOutputs.map((dev) => {
                  const isCurrentActive =
                    params.audioOutputId === dev.deviceId ||
                    (params.audioOutputId === 'default' &&
                      Boolean(defaultSystemOutput?.groupId) &&
                      defaultSystemOutput?.groupId === dev.groupId);
                  return (
                    <div
                      key={dev.deviceId}
                      className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          aria-hidden="true"
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            isCurrentActive
                              ? 'bg-[#22C55E] shadow-[0_0_6px_#22C55E]'
                              : 'bg-zinc-600'
                          }`}
                        />
                        <span
                          className={`font-mono truncate ${
                            isCurrentActive
                              ? 'text-[#4ADE80] font-semibold'
                              : 'text-zinc-200'
                          }`}
                        >
                          {dev.label}
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() => onUpdateParams({ audioOutputId: dev.deviceId })}
                        className={`px-2.5 py-1 text-[11px] font-semibold rounded border transition-colors whitespace-nowrap shrink-0 ${
                          isCurrentActive
                            ? 'bg-[#0F291A] border-[#22C55E]/60 text-[#4ADE80]'
                            : 'bg-[#181C24] hover:bg-[#232936] border-[#2E3545] text-zinc-200'
                        }`}
                      >
                        {isCurrentActive ? 'Conectada · OK' : 'Usar Interface'}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="flex items-center gap-2 px-3 py-2 bg-[#0C0E13] border border-[#242934] rounded text-[11px] text-zinc-300">
              <MicOff className="w-3.5 h-3.5 text-[#4ADE80] shrink-0" />
              <span>
                Captação de microfone 100% desativada · Saída exclusiva Playback estéreo sem perdas
              </span>
            </div>

            <div className="flex items-center justify-between gap-3 px-3 py-2 bg-[#0C0D10] border border-[#262932] rounded">
              <div className="min-w-0">
                <div className="text-xs font-medium text-zinc-200">
                  Reconhecimento Plug & Play Automático
                </div>
                <div className="text-[11px] text-zinc-500">
                  Conecta automaticamente à interface USB/OTG assim que plugada
                </div>
              </div>

              <button
                type="button"
                aria-pressed={params.autoDetectAudioInterface}
                onClick={() =>
                  onUpdateParams({
                    autoDetectAudioInterface: !params.autoDetectAudioInterface,
                  })
                }
                className={`px-3 py-1.5 min-h-[34px] text-xs font-semibold rounded border transition-colors whitespace-nowrap shrink-0 ${
                  params.autoDetectAudioInterface
                    ? 'bg-[#9E1B24] hover:bg-[#B41E28] border-[#DC2626] text-white'
                    : 'bg-[#191B22] hover:bg-[#232630] border-[#2E313A] text-zinc-400'
                }`}
              >
                {params.autoDetectAudioInterface ? 'Ativo' : 'Manual'}
              </button>
            </div>

            <div className="relative flex items-center">
              <Volume2 className="w-4 h-4 text-zinc-400 absolute left-3 pointer-events-none" />
              <select
                aria-label="Dispositivo de saída de áudio"
                value={params.audioOutputId}
                onChange={(e) => onUpdateParams({ audioOutputId: e.target.value })}
                className="w-full pl-9 pr-3 py-2 bg-[#0C0D10] border border-[#2A2D36] rounded text-xs text-zinc-200 focus:outline-none focus:border-red-500"
              >
                <option value="default">
                  {defaultSystemOutput?.label
                    ? `Reconhecimento Automático (${defaultSystemOutput.label})`
                    : 'Reconhecimento Automático (Saída Principal do Sistema)'}
                </option>
                {nonDefaultOutputs.map((dev) => (
                  <option key={dev.deviceId} value={dev.deviceId}>
                    {dev.isExternalInterface ? `USB · ${dev.label}` : dev.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div>
                <div className="flex items-center justify-between text-[11px] text-zinc-400 mb-1.5">
                  <span>Buffer (Samples)</span>
                  <span className="font-mono tabular-nums text-red-400">{bufferLatencyMs} ms</span>
                </div>
                <div className="grid grid-cols-3 gap-1 p-0.5 bg-[#0C0D10] border border-[#262932] rounded">
                  {BUFFER_OPTIONS.map(({ size, hint }) => (
                    <button
                      key={size}
                      type="button"
                      onClick={() => onUpdateParams({ bufferSize: size })}
                      className={`py-1 px-1 flex flex-col items-center justify-center rounded transition-colors ${
                        params.bufferSize === size
                          ? 'bg-[#9E1B24] text-white font-semibold'
                          : 'text-zinc-400 hover:text-white'
                      }`}
                    >
                      <span className="text-xs font-mono tabular-nums leading-tight">{size}</span>
                      <span
                        className={`text-[9px] leading-tight ${
                          params.bufferSize === size ? 'text-white/85' : 'text-zinc-500'
                        }`}
                      >
                        {hint}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="text-[11px] text-zinc-400 mb-1.5">Sample Rate</div>
                <div className="grid grid-cols-3 gap-1 p-0.5 bg-[#0C0D10] border border-[#262932] rounded">
                  {SAMPLE_RATES.map((sr) => (
                    <button
                      key={sr}
                      type="button"
                      onClick={() => onUpdateParams({ sampleRate: sr })}
                      className={`py-1.5 text-xs font-mono tabular-nums rounded transition-colors ${
                        params.sampleRate === sr
                          ? 'bg-[#9E1B24] text-white font-semibold'
                          : 'text-zinc-400 hover:text-white'
                      }`}
                    >
                      {Math.round(sr / 1000)}k
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          <hr className="border-[#24262E]" />

          {/* 3. COMPLETE ASSIGNABLE FADERS, KNOBS & BUTTONS MAP (READ-ONLY + CLEAR) */}
          <div className="space-y-2.5">
            <div className="flex items-center gap-2">
              <Sliders className="w-4 h-4 text-[#B8F218] shrink-0" />
              <span className="text-xs font-semibold text-zinc-100">
                Controles Assinados ({assignedCount}/{ALL_ASSIGNABLE_IDS.length})
              </span>
            </div>

            <p className="text-[11px] text-zinc-400 leading-relaxed">
              Para assinar qualquer botão, knob ou fader: segure o controle no painel por{' '}
              <strong className="text-zinc-200">3 segundos sem mexer</strong> e depois acione uma
              tecla, botão ou fader do seu controlador MIDI.
            </p>

            <div className="max-h-44 overflow-y-auto bg-[#0C0D10] border border-[#252832] rounded divide-y divide-[#1C1F27]">
              {ALL_ASSIGNABLE_IDS.map((controlId) => {
                const binding = midiAssignments[controlId];
                return (
                  <div
                    key={controlId}
                    className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs"
                  >
                    <span className="text-zinc-300 truncate">
                      {ASSIGNABLE_CONTROL_NAMES[controlId]}
                    </span>

                    <div className="flex items-center gap-2 shrink-0 font-mono tabular-nums">
                      <span
                        className={`text-[11px] ${
                          binding ? 'text-[#EAF7FF] font-semibold' : 'text-zinc-600'
                        }`}
                      >
                        {formatMidiBinding(binding)}
                      </span>

                      {binding && (
                        <button
                          type="button"
                          onClick={() => onClearControlBinding(controlId)}
                          title="Remover assinatura deste controle"
                          className="p-1 text-zinc-500 hover:text-red-400 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="flex items-center justify-between pt-2 border-t border-[#24262E]">
            <button
              type="button"
              onClick={onResetFaderCcs}
              className="text-xs text-zinc-400 hover:text-white transition-colors whitespace-nowrap"
            >
              Restaurar Mapa Padrão
            </button>
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-1.5 text-xs font-semibold bg-[#9E1B24] hover:bg-[#B41E28] text-white rounded transition-colors whitespace-nowrap"
            >
              Fechar
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
