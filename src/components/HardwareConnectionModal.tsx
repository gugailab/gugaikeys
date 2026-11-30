import React, { useState, useEffect } from 'react';
import {
  Check,
  CheckCircle2,
  HardDrive,
  Headphones,
  Keyboard,
  Music,
  Power,
  RefreshCw,
  Sliders,
  Usb,
  Volume2,
  X,
} from 'lucide-react';
import {
  AudioInterfaceStatus,
  EngineParams,
  MidiTelemetry,
  MixerChannel,
  SoundPatch,
} from '../types/audio';

interface HardwareConnectionModalProps {
  isOpen: boolean;
  onClose: () => void;
  midi: MidiTelemetry;
  audioStatus: AudioInterfaceStatus;
  params: EngineParams;
  onUpdateParams: (partial: Partial<EngineParams>) => void;
  onSelectMidiDevice: (id: string) => void;
  onRefreshHardware: () => void;
  onTestAudio: () => void;
  activeNotes: Set<number>;
  channels: MixerChannel[];
  patchMap: Map<string, SoundPatch>;
}

export const HardwareConnectionModal: React.FC<HardwareConnectionModalProps> = ({
  isOpen,
  onClose,
  midi,
  audioStatus,
  params,
  onUpdateParams,
  onSelectMidiDevice,
  onRefreshHardware,
  onTestAudio,
  activeNotes,
}) => {
  const [showOnStartup, setShowOnStartup] = useState<boolean>(() => {
    try {
      return localStorage.getItem('gugai_show_connection_splash') !== 'false';
    } catch {
      return true;
    }
  });

  const [isTestingAudio, setIsTestingAudio] = useState(false);
  const [isSpinning, setIsSpinning] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem('gugai_show_connection_splash', showOnStartup ? 'true' : 'false');
    } catch {
      // Ignore storage errors
    }
  }, [showOnStartup]);

  if (!isOpen) return null;

  const midiConnectedOk =
    Boolean(midi.activeControllerName) && !midi.permissionError && midi.supported;
  const audioConnectedOk =
    Boolean(audioStatus.isExternalActive) && audioStatus.routingOk !== false;
  const bothConnected = midiConnectedOk && audioConnectedOk;

  const bufferLatencyMs = ((params.bufferSize / params.sampleRate) * 1000).toFixed(1);
  const externalUsbOutputs = audioStatus.outputs.filter((d) => d.isExternalInterface);

  const handleRefreshClick = () => {
    setIsSpinning(true);
    onRefreshHardware();
    window.setTimeout(() => setIsSpinning(false), 900);
  };

  const handleTestAudioClick = () => {
    setIsTestingAudio(true);
    onTestAudio();
    window.setTimeout(() => setIsTestingAudio(false), 1200);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="hw-connection-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-2 sm:p-4 backdrop-blur-sm safe-x safe-b animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl max-h-[94dvh] flex flex-col bg-[#111317] border border-[#2B2F3A] rounded-lg overflow-hidden shadow-[0_20px_50px_rgba(0,0,0,0.9),0_0_0_1px_rgba(255,255,255,0.06)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* HEADER BAR (Matching user sketch: X button, Title, OK button and Refresh 🔄 button) */}
        <div className="shrink-0 flex items-center justify-between gap-2 px-3 sm:px-5 py-2.5 sm:py-3 bg-gradient-to-r from-[#8B141C] via-[#9E1B24] to-[#7A1219] text-white border-b border-[#B92B35]/40 select-none shadow-[0_2px_8px_rgba(0,0,0,0.5)]">
          {/* Left: Close X Button */}
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar tela de conexão"
            title="Fechar e ir para o GugAi Keys (Esc)"
            className="flex items-center justify-center w-7 h-7 sm:w-8 sm:h-8 rounded bg-black/25 hover:bg-black/45 text-white/90 hover:text-white transition-colors shrink-0"
          >
            <X className="w-4 h-4 sm:w-5 sm:h-5" />
          </button>

          {/* Center: Title & Live Summary */}
          <div className="flex-1 min-w-0 text-center px-1 sm:px-2">
            <h2
              id="hw-connection-modal-title"
              className="font-display text-xs sm:text-base font-bold tracking-wider uppercase text-white truncate drop-shadow-[0_1px_2px_rgba(0,0,0,0.8)]"
            >
              Conexões de Hardware · GugAi Keys
            </h2>
            <p className="text-[10px] sm:text-[11px] text-white/80 truncate">
              {bothConnected
                ? 'Controlador e Interface conectados · Sistema pronto para uso'
                : 'Verifique os cabos USB antes de começar a tocar'}
            </p>
          </div>

          {/* Right: Refresh 🔄 and Top OK Button (as drawn in user sketch) */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={handleRefreshClick}
              title="Re-escanear portas USB (Controlador MIDI e Interface de Áudio)"
              className="flex items-center justify-center gap-1 px-2.5 h-7 sm:h-8 rounded bg-black/30 hover:bg-black/50 border border-white/15 text-white text-xs font-semibold transition-all active:scale-95"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 text-[#86EFAC] transition-transform ${
                  isSpinning ? 'animate-spin' : ''
                }`}
              />
              <span className="hidden sm:inline">Re-escanear</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              title="Confirmar e entrar no GugAi Keys"
              className="flex items-center justify-center gap-1 px-3 sm:px-4 h-7 sm:h-8 rounded bg-[#16A34A] hover:bg-[#15803D] border border-white/25 text-white text-xs sm:text-sm font-bold tracking-wider uppercase shadow-[0_2px_6px_rgba(0,0,0,0.5)] transition-all active:scale-95"
            >
              <Check className="w-3.5 h-3.5 sm:w-4 sm:h-4 stroke-[3]" />
              <span>OK</span>
            </button>
          </div>
        </div>

        {/* BODY: TWO MAIN HARDWARE CARDS (Interface de Áudio de um lado e Controlador MIDI de outro) */}
        <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-5 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 sm:gap-4.5">
            {/* ============================================================== */}
            {/* CARD 1: INTERFACE DE ÁUDIO (PLACA USB)                         */}
            {/* ============================================================== */}
            <div
              className={`flex flex-col justify-between p-3.5 sm:p-4 rounded-lg border transition-all ${
                audioConnectedOk
                  ? 'bg-gradient-to-b from-[#101913] via-[#0E1510] to-[#0A0E0B] border-[#22C55E]/40 shadow-[0_4px_16px_rgba(34,197,94,0.12)]'
                  : 'bg-gradient-to-b from-[#1C1214] via-[#160E10] to-[#0E0A0B] border-red-900/40 shadow-[0_4px_16px_rgba(239,68,68,0.1)]'
              }`}
            >
              <div>
                {/* Device Type Title & USB Badge */}
                <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-white/[0.08]">
                  <div className="flex items-center gap-2 min-w-0">
                    <div
                      className={`p-1.5 rounded-md ${
                        audioConnectedOk
                          ? 'bg-[#15803D]/25 text-[#4ADE80]'
                          : 'bg-red-900/30 text-red-400'
                      }`}
                    >
                      <Headphones className="w-4 h-4 shrink-0" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="font-display text-xs sm:text-sm font-bold tracking-wide text-zinc-100 uppercase truncate">
                        Interface de Áudio
                      </h3>
                      <p className="text-[10px] text-zinc-400">
                        Saída estéreo USB para fones e PA
                      </p>
                    </div>
                  </div>

                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono font-bold tracking-wider uppercase shrink-0 ${
                      audioConnectedOk
                        ? 'bg-[#14532D]/70 text-[#86EFAC] border border-[#22C55E]/40'
                        : 'bg-red-950/70 text-red-300 border border-red-800/40'
                    }`}
                  >
                    <Usb className="w-3 h-3" />
                    {audioConnectedOk ? 'USB OK' : 'SEM USB'}
                  </span>
                </div>

                {/* Stylized Visual Illustration of the Audio Interface (with 3 Knobs as drawn in sketch) */}
                <div className="mt-3 p-3 rounded-md bg-[#080A0D] border border-white/[0.06] shadow-inner">
                  <div className="flex items-center justify-between gap-2 px-1 pb-1 text-[9px] font-mono text-zinc-500 uppercase">
                    <span>IN 1 · MIC/LINE</span>
                    <span>GAIN / CLIP</span>
                    <span>OUT · MONITOR</span>
                  </div>

                  {/* Audio Interface Hardware Illustration */}
                  <div className="relative py-2.5 px-3 rounded bg-gradient-to-r from-[#171B22] via-[#202530] to-[#171B22] border border-[#2D3442] shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_4px_10px_rgba(0,0,0,0.6)] flex items-center justify-around gap-2">
                    {/* Knob 1: Input 1 Gain */}
                    <div className="flex flex-col items-center gap-1">
                      <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-gradient-to-b from-[#2E3544] to-[#12161E] border border-black shadow-[0_2px_4px_rgba(0,0,0,0.8),inset_0_1px_1px_rgba(255,255,255,0.3)] flex items-center justify-center relative">
                        <span className="w-0.5 h-2.5 bg-[#4ADE80] rounded-full absolute top-1" />
                      </div>
                      <span className="text-[8px] font-mono text-zinc-400">GAIN 1</span>
                    </div>

                    {/* Knob 2: Input 2 Gain */}
                    <div className="flex flex-col items-center gap-1">
                      <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-gradient-to-b from-[#2E3544] to-[#12161E] border border-black shadow-[0_2px_4px_rgba(0,0,0,0.8),inset_0_1px_1px_rgba(255,255,255,0.3)] flex items-center justify-center relative">
                        <span className="w-0.5 h-2.5 bg-[#4ADE80] rounded-full absolute top-1" />
                      </div>
                      <span className="text-[8px] font-mono text-zinc-400">GAIN 2</span>
                    </div>

                    {/* Knob 3: Master Output Knob (larger) */}
                    <div className="flex flex-col items-center gap-1">
                      <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-gradient-to-b from-[#3A4356] to-[#161B24] border border-black shadow-[0_3px_5px_rgba(0,0,0,0.9),inset_0_1px_1.5px_rgba(255,255,255,0.35)] flex items-center justify-center relative">
                        <span className="w-0.5 h-3 bg-[#EAB308] rounded-full absolute top-1" />
                      </div>
                      <span className="text-[8px] font-mono text-zinc-300 font-semibold">OUTPUT</span>
                    </div>

                    {/* Level LEDs column */}
                    <div className="flex flex-col items-center gap-0.5 py-0.5 px-1 bg-black/60 rounded border border-white/10">
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          audioConnectedOk ? 'bg-[#EF4444]' : 'bg-zinc-700'
                        }`}
                      />
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          audioConnectedOk ? 'bg-[#FBBF24]' : 'bg-zinc-700'
                        }`}
                      />
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          audioConnectedOk ? 'bg-[#22C55E]' : 'bg-zinc-700'
                        }`}
                      />
                    </div>
                  </div>

                  {/* Active Hardware Name & Quick Controls */}
                  <div className="mt-2.5 space-y-1.5">
                    <div className="flex items-center justify-between gap-1 text-[11px]">
                      <span className="text-zinc-400">Dispositivo Ativo:</span>
                      <span
                        className={`font-mono font-bold truncate max-w-[65%] text-right ${
                          audioConnectedOk ? 'text-[#86EFAC]' : 'text-zinc-300'
                        }`}
                      >
                        {audioStatus.activeLabel}
                      </span>
                    </div>

                    {/* Output selection dropdown if multiple USB outputs connected */}
                    {externalUsbOutputs.length > 0 && (
                      <div className="pt-1">
                        <select
                          aria-label="Selecionar interface de áudio"
                          value={params.audioOutputId}
                          onChange={(e) => onUpdateParams({ audioOutputId: e.target.value })}
                          className="w-full px-2 py-1.5 bg-[#12151B] border border-[#2B313E] rounded text-xs text-zinc-200 focus:outline-none focus:border-red-500 font-mono"
                        >
                          <option value="default">
                            {audioStatus.outputs.find((d) => d.isDefault)?.label
                              ? `Padrão: ${audioStatus.outputs.find((d) => d.isDefault)?.label}`
                              : 'Saída Padrão do Sistema'}
                          </option>
                          {audioStatus.outputs
                            .filter((d) => !d.isDefault)
                            .map((dev) => (
                              <option key={dev.deviceId} value={dev.deviceId}>
                                {dev.isExternalInterface ? `USB · ${dev.label}` : dev.label}
                              </option>
                            ))}
                        </select>
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-2 pt-1 text-[10px] text-zinc-400 font-mono">
                      <span>
                        Buffer: <span className="text-zinc-200 font-bold">{params.bufferSize}</span> (~{bufferLatencyMs}ms)
                      </span>

                      <button
                        type="button"
                        onClick={handleTestAudioClick}
                        title="Tocar acorde de teste para verificar se o som está saindo na interface"
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded border text-[11px] font-sans font-semibold transition-all active:scale-95 ${
                          isTestingAudio
                            ? 'bg-[#15803D] text-white border-[#22C55E]'
                            : 'bg-[#1C212A] hover:bg-[#252C38] text-zinc-200 border-[#303847]'
                        }`}
                      >
                        <Volume2 className="w-3.5 h-3.5 text-[#4ADE80]" />
                        <span>{isTestingAudio ? 'Tocando Som...' : 'Testar Áudio'}</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* BOTTOM LED (Explicitly drawn in user's sketch) */}
              <div className="mt-4 pt-3 border-t border-white/[0.08] flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  {/* Heavy Recessed Bezel & Core LED */}
                  <span className="p-[2.5px] rounded-full bg-[#07090C] border border-white/10 shadow-[0_2px_4px_rgba(0,0,0,0.8),inset_0_1.5px_2px_rgba(0,0,0,0.95)] shrink-0">
                    <span
                      className={`block w-4 h-4 sm:w-5 sm:h-5 rounded-full transition-all duration-200 ${
                        audioConnectedOk
                          ? 'bg-[radial-gradient(circle_at_35%_35%,#FFFFFF_0%,#86EFAC_28%,#22C55E_68%,#14532D_100%)] shadow-[0_0_14px_#22C55E,0_0_5px_#4ADE80]'
                          : 'bg-[radial-gradient(circle_at_35%_35%,#FFFFFF_0%,#FCA5A5_25%,#EF4444_65%,#7F1D1D_100%)] shadow-[0_0_12px_#EF4444,0_0_4px_#B91C1C]'
                      }`}
                    />
                  </span>

                  <div className="min-w-0 leading-tight">
                    <div
                      className={`font-display text-xs sm:text-sm font-bold tracking-wide uppercase truncate ${
                        audioConnectedOk ? 'text-[#4ADE80]' : 'text-red-400'
                      }`}
                    >
                      {audioConnectedOk ? 'CONECTADA · OK' : 'DESCONECTADA'}
                    </div>
                    <div className="text-[10px] text-zinc-400 font-mono truncate">
                      {audioConnectedOk
                        ? `${audioStatus.activeLabel}${
                            audioStatus.externalCount > 1
                              ? ` (+${audioStatus.externalCount - 1} USB)`
                              : ''
                          }`
                        : 'Conecte a placa Behringer/MP no USB'}
                    </div>
                  </div>
                </div>

                <span
                  className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded uppercase shrink-0 ${
                    audioConnectedOk
                      ? 'bg-[#14532D]/50 text-[#86EFAC]'
                      : 'bg-red-950/60 text-red-300'
                  }`}
                >
                  {audioConnectedOk ? 'PRONTA' : 'OFFLINE'}
                </span>
              </div>
            </div>

            {/* ============================================================== */}
            {/* CARD 2: CONTROLADOR MIDI (TECLADO USB)                         */}
            {/* ============================================================== */}
            <div
              className={`flex flex-col justify-between p-3.5 sm:p-4 rounded-lg border transition-all ${
                midiConnectedOk
                  ? 'bg-gradient-to-b from-[#101913] via-[#0E1510] to-[#0A0E0B] border-[#22C55E]/40 shadow-[0_4px_16px_rgba(34,197,94,0.12)]'
                  : 'bg-gradient-to-b from-[#1C1214] via-[#160E10] to-[#0E0A0B] border-red-900/40 shadow-[0_4px_16px_rgba(239,68,68,0.1)]'
              }`}
            >
              <div>
                {/* Device Type Title & USB Badge */}
                <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-white/[0.08]">
                  <div className="flex items-center gap-2 min-w-0">
                    <div
                      className={`p-1.5 rounded-md ${
                        midiConnectedOk
                          ? 'bg-[#15803D]/25 text-[#4ADE80]'
                          : 'bg-red-900/30 text-red-400'
                      }`}
                    >
                      <Keyboard className="w-4 h-4 shrink-0" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="font-display text-xs sm:text-sm font-bold tracking-wide text-zinc-100 uppercase truncate">
                        Controlador MIDI
                      </h3>
                      <p className="text-[10px] text-zinc-400">
                        Teclado USB com sensibilidade ao toque
                      </p>
                    </div>
                  </div>

                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono font-bold tracking-wider uppercase shrink-0 ${
                      midiConnectedOk
                        ? 'bg-[#14532D]/70 text-[#86EFAC] border border-[#22C55E]/40'
                        : 'bg-red-950/70 text-red-300 border border-red-800/40'
                    }`}
                  >
                    <Usb className="w-3 h-3" />
                    {midiConnectedOk ? 'USB OK' : 'SEM USB'}
                  </span>
                </div>

                {/* Stylized Visual Illustration of the MIDI Keyboard (with keys as drawn in sketch) */}
                <div className="mt-3 p-3 rounded-md bg-[#080A0D] border border-white/[0.06] shadow-inner">
                  <div className="flex items-center justify-between gap-2 px-1 pb-1 text-[9px] font-mono text-zinc-500 uppercase">
                    <span>KEYBED SENSÍVEL</span>
                    <span>OCTAVE / PITCH</span>
                    <span>VELOCITY TEST</span>
                  </div>

                  {/* Stylized 2-Octave Mini Keybed (White and Black Keys) */}
                  <div className="relative h-14 sm:h-16 bg-[#16181E] rounded border border-[#2D3340] shadow-[0_4px_10px_rgba(0,0,0,0.7),inset_0_1px_0_rgba(255,255,255,0.08)] overflow-hidden flex select-none">
                    {/* White keys (C3 to B4) */}
                    {[60, 62, 64, 65, 67, 69, 71, 72, 74, 76, 77, 79, 81, 83].map((noteNum) => {
                      const isPressed = activeNotes.has(noteNum);
                      return (
                        <div
                          key={noteNum}
                          className={`flex-1 border-r border-[#1B1E26] last:border-r-0 rounded-b-[2px] transition-colors relative flex items-end justify-center pb-1 ${
                            isPressed
                              ? 'bg-gradient-to-t from-[#4ADE80] to-[#BBF7D0] shadow-[0_0_8px_#4ADE80]'
                              : 'bg-gradient-to-b from-[#F2F4F7] via-[#E4E7EC] to-[#CFD4DC] hover:bg-white'
                          }`}
                        >
                          {noteNum === 60 && (
                            <span className="text-[7.5px] font-bold font-mono text-zinc-600">
                              C3
                            </span>
                          )}
                          {noteNum === 72 && (
                            <span className="text-[7.5px] font-bold font-mono text-zinc-600">
                              C4
                            </span>
                          )}
                        </div>
                      );
                    })}

                    {/* Black keys overlaid on top */}
                    <div className="absolute inset-0 pointer-events-none flex">
                      {[
                        { note: 61, leftPct: '4.8%' },
                        { note: 63, leftPct: '12.0%' },
                        { note: 66, leftPct: '26.4%' },
                        { note: 68, leftPct: '33.6%' },
                        { note: 70, leftPct: '40.8%' },
                        { note: 73, leftPct: '55.2%' },
                        { note: 75, leftPct: '62.4%' },
                        { note: 78, leftPct: '76.8%' },
                        { note: 80, leftPct: '84.0%' },
                        { note: 82, leftPct: '91.2%' },
                      ].map(({ note, leftPct }) => {
                        const isPressed = activeNotes.has(note);
                        return (
                          <div
                            key={note}
                            style={{ left: leftPct }}
                            className={`absolute top-0 w-[5.5%] h-[60%] rounded-b-[2px] transition-colors z-10 ${
                              isPressed
                                ? 'bg-[#22C55E] shadow-[0_0_8px_#22C55E]'
                                : 'bg-gradient-to-b from-[#1C2029] via-[#0D0F14] to-black border-x border-b border-black'
                            }`}
                          />
                        );
                      })}
                    </div>
                  </div>

                  {/* Active Controller Name & Quick Port / Channel Controls */}
                  <div className="mt-2.5 space-y-1.5">
                    <div className="flex items-center justify-between gap-1 text-[11px]">
                      <span className="text-zinc-400">Controlador Ativo:</span>
                      <span
                        className={`font-mono font-bold truncate max-w-[65%] text-right ${
                          midiConnectedOk ? 'text-[#86EFAC]' : 'text-zinc-300'
                        }`}
                      >
                        {midiConnectedOk
                          ? midi.activeControllerName
                          : 'Aguardando conexão USB...'}
                      </span>
                    </div>

                    {/* Port & Channel Selectors */}
                    <div className="grid grid-cols-2 gap-2 pt-1">
                      <select
                        aria-label="Porta MIDI"
                        value={midi.selectedDeviceId}
                        onChange={(e) => onSelectMidiDevice(e.target.value)}
                        className="px-2 py-1.5 bg-[#12151B] border border-[#2B313E] rounded text-xs text-zinc-200 focus:outline-none focus:border-red-500 font-mono truncate"
                      >
                        <option value="all">
                          {midi.devices.length > 0
                            ? `Todas as Portas (${midi.devices.length})`
                            : 'Auto (Todas as Portas)'}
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
                        className="px-2 py-1.5 bg-[#12151B] border border-[#2B313E] rounded text-xs text-zinc-200 focus:outline-none focus:border-red-500 font-mono"
                      >
                        <option value={0}>Canal: Omni (1–16)</option>
                        {Array.from({ length: 16 }, (_, i) => i + 1).map((ch) => (
                          <option key={ch} value={ch}>
                            Canal {ch}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="flex items-center justify-between gap-1 text-[10px] text-zinc-400 font-mono pt-1">
                      <span>Toque no teclado para testar</span>
                      {midi.lastVelocity !== null && (
                        <span className="text-[#86EFAC] font-bold">
                          Nota {midi.lastNoteMidi} · Vel {midi.lastVelocity}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* BOTTOM LED (Explicitly drawn in user's sketch) */}
              <div className="mt-4 pt-3 border-t border-white/[0.08] flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  {/* Heavy Recessed Bezel & Core LED */}
                  <span className="p-[2.5px] rounded-full bg-[#07090C] border border-white/10 shadow-[0_2px_4px_rgba(0,0,0,0.8),inset_0_1.5px_2px_rgba(0,0,0,0.95)] shrink-0">
                    <span
                      className={`block w-4 h-4 sm:w-5 sm:h-5 rounded-full transition-all duration-200 ${
                        midiConnectedOk
                          ? 'bg-[radial-gradient(circle_at_35%_35%,#FFFFFF_0%,#86EFAC_28%,#22C55E_68%,#14532D_100%)] shadow-[0_0_14px_#22C55E,0_0_5px_#4ADE80]'
                          : 'bg-[radial-gradient(circle_at_35%_35%,#FFFFFF_0%,#FCA5A5_25%,#EF4444_65%,#7F1D1D_100%)] shadow-[0_0_12px_#EF4444,0_0_4px_#B91C1C]'
                      }`}
                    />
                  </span>

                  <div className="min-w-0 leading-tight">
                    <div
                      className={`font-display text-xs sm:text-sm font-bold tracking-wide uppercase truncate ${
                        midiConnectedOk ? 'text-[#4ADE80]' : 'text-red-400'
                      }`}
                    >
                      {midiConnectedOk ? 'CONECTADO · OK' : 'DESCONECTADO'}
                    </div>
                    <div className="text-[10px] text-zinc-400 font-mono truncate">
                      {midiConnectedOk
                        ? `${midi.activeControllerName}`
                        : 'Conecte o teclado via cabo USB / OTG'}
                    </div>
                  </div>
                </div>

                <span
                  className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded uppercase shrink-0 ${
                    midiConnectedOk
                      ? 'bg-[#14532D]/50 text-[#86EFAC]'
                      : 'bg-red-950/60 text-red-300'
                  }`}
                >
                  {midiConnectedOk ? 'PRONTO' : 'OFFLINE'}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* FOOTER BAR: PREFERENCE CHECKBOX & LARGE "PRONTO PARA TOCAR" BUTTON */}
        <div className="shrink-0 flex flex-col sm:flex-row items-center justify-between gap-3 px-3 sm:px-5 py-3 bg-[#0A0C0E] border-t border-[#252832] select-none">
          {/* Startup check preference toggle */}
          <label className="flex items-center gap-2 cursor-pointer text-xs text-zinc-300 hover:text-white transition-colors">
            <input
              type="checkbox"
              checked={showOnStartup}
              onChange={(e) => setShowOnStartup(e.target.checked)}
              className="w-4 h-4 rounded border-[#383E4C] bg-[#161920] text-[#9E1B24] focus:ring-0 focus:ring-offset-0 cursor-pointer"
            />
            <span>Sempre abrir esta verificação ao iniciar o app</span>
          </label>

          {/* Action buttons */}
          <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
            <button
              type="button"
              onClick={handleRefreshClick}
              className="px-3 py-2 text-xs font-semibold bg-[#1A1E26] hover:bg-[#232934] text-zinc-200 border border-[#303746] rounded transition-colors"
            >
              Re-escanear USB
            </button>

            <button
              type="button"
              onClick={onClose}
              className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 px-5 py-2 text-xs sm:text-sm font-bold tracking-wider uppercase bg-[#9E1B24] hover:bg-[#B5202B] text-white rounded border border-[#CE2932] shadow-[0_0_15px_rgba(158,27,36,0.5)] transition-all active:scale-95"
            >
              <Check className="w-4 h-4 stroke-[2.5]" />
              <span>OK · Pronto para Tocar</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
