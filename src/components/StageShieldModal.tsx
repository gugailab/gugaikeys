import React from 'react';
import { Maximize2, Minimize2, MicOff, Plane, ShieldCheck, Smartphone, X } from 'lucide-react';

interface StageShieldModalProps {
  isOpen: boolean;
  onClose: () => void;
  wakeLockEnabled: boolean;
  wakeLockActive: boolean;
  isFullscreen: boolean;
  isOfflineAirplane: boolean;
  onToggleWakeLock: () => void;
  onToggleFullscreen: () => void;
}

export const StageShieldModal: React.FC<StageShieldModalProps> = ({
  isOpen,
  onClose,
  wakeLockEnabled,
  wakeLockActive,
  isFullscreen,
  isOfflineAirplane,
  onToggleWakeLock,
  onToggleFullscreen,
}) => {
  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="stage-shield-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-2.5 sm:p-4 safe-x safe-b"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg max-h-[92dvh] flex flex-col bg-[#141519] border border-[#2C2F38] rounded-lg overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Nord Red Header */}
        <div className="shrink-0 flex items-center justify-between gap-3 px-4 sm:px-5 py-3 bg-[#9E1B24] text-white">
          <div className="flex items-center gap-2 min-w-0">
            <ShieldCheck className="w-5 h-5 shrink-0" />
            <h2 id="stage-shield-title" className="font-display text-sm sm:text-base font-bold truncate">
              GugAi Keys · Blindagem de Palco (Sem Interrupções)
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="p-1 text-white/80 hover:text-white rounded transition-colors shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-3.5">
          {/* 1. Microphone Capture Permanently Disabled */}
          <div className="flex items-start justify-between gap-3 p-3 bg-[#0C0E13] border border-[#252A34] rounded-md">
            <div className="flex items-start gap-2.5 min-w-0">
              <MicOff className="w-4 h-4 text-[#4ADE80] shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-zinc-100">
                  Captação de Microfone 100% Desativada
                </div>
                <p className="text-[11px] text-zinc-400 mt-0.5 leading-relaxed">
                  Nenhuma entrada de áudio é captada ou aberta na engine. O som opera em modo exclusivo{' '}
                  <span className="text-zinc-200 font-medium">Playback Estéreo</span> (reconhecendo
                  todas as interfaces USB sem derrubar a qualidade de saída).
                </p>
              </div>
            </div>
            <span className="font-mono text-[10px] font-bold text-[#4ADE80] shrink-0">
              ATIVO
            </span>
          </div>

          {/* 2. Screen Wake Lock (Never Sleep / Never Drop OTG MIDI) */}
          <div className="flex items-center justify-between gap-3 p-3 bg-[#0C0E13] border border-[#252A34] rounded-md">
            <div className="flex items-start gap-2.5 min-w-0">
              <Smartphone className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-zinc-100">
                  Manter Tela Sempre Acesa (Wake Lock)
                </div>
                <p className="text-[11px] text-zinc-400 mt-0.5">
                  Impede que o celular apague a tela ou desligue o cabo MIDI/USB enquanto você toca.
                </p>
              </div>
            </div>

            <button
              type="button"
              aria-pressed={wakeLockEnabled}
              onClick={onToggleWakeLock}
              className={`px-3 py-1.5 min-h-[34px] text-xs font-semibold rounded border transition-colors whitespace-nowrap shrink-0 ${
                wakeLockEnabled
                  ? 'bg-[#1D7A36] hover:bg-[#238E40] border-[#2EA04E] text-white'
                  : 'bg-[#1B1E26] hover:bg-[#252934] border-[#303543] text-zinc-300'
              }`}
            >
              {wakeLockEnabled ? (wakeLockActive ? 'Protegido' : 'Ativo') : 'Desligado'}
            </button>
          </div>

          {/* 3. Fullscreen Mode (Hide Top Notification Banners & Gesture Bars) */}
          <div className="flex items-center justify-between gap-3 p-3 bg-[#0C0E13] border border-[#252A34] rounded-md">
            <div className="flex items-start gap-2.5 min-w-0">
              {isFullscreen ? (
                <Minimize2 className="w-4 h-4 text-[#9EFF1A] shrink-0 mt-0.5" />
              ) : (
                <Maximize2 className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              )}
              <div className="min-w-0">
                <div className="text-xs font-semibold text-zinc-100">
                  Tela Cheia de Palco (Ocultar Barra de Status)
                </div>
                <p className="text-[11px] text-zinc-400 mt-0.5">
                  Oculta a barra superior de notificações do sistema e evita toques acidentais fora dos faders.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onToggleFullscreen}
              className={`px-3 py-1.5 min-h-[34px] text-xs font-semibold rounded border transition-colors whitespace-nowrap shrink-0 ${
                isFullscreen
                  ? 'bg-[#1D7A36] hover:bg-[#238E40] border-[#2EA04E] text-white'
                  : 'bg-[#9E1B24] hover:bg-[#B5202B] border-[#CE2932] text-white'
              }`}
            >
              {isFullscreen ? 'Sair Tela Cheia' : 'Ativar Tela Cheia'}
            </button>
          </div>

          {/* 4. Calls & Notifications Live Network / Airplane Detector */}
          <div
            className={`p-3 rounded-md border ${
              isOfflineAirplane
                ? 'bg-[#0C1911] border-[#1F5130]'
                : 'bg-[#181214] border-[#4B2329]'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2.5 min-w-0">
                <Plane
                  className={`w-4 h-4 shrink-0 mt-0.5 ${
                    isOfflineAirplane ? 'text-[#9EFF1A]' : 'text-[#FFB81C]'
                  }`}
                />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-zinc-100">
                    Bloqueio Total de Ligações & Notificações
                  </div>
                  {isOfflineAirplane ? (
                    <p className="text-[11px] text-emerald-200/90 mt-1 leading-relaxed">
                      Modo Avião / Sem Rede detectado. Seu telefone está blindado contra ligações e
                      mensagens, e o GugAi Keys continua funcionando 100% offline com seu teclado MIDI.
                    </p>
                  ) : (
                    <p className="text-[11px] text-zinc-300 mt-1 leading-relaxed">
                      O GugAi Keys já bloqueia notificações próprias, foco de mídia e desligamento de
                      tela. Para impedir ligações da operadora e WhatsApp no sistema Android/iOS,
                      ative o <span className="text-white font-semibold">Modo Avião</span> ou{' '}
                      <span className="text-white font-semibold">Não Perturbe</span> na central do
                      celular — todos os pianos e o cabo MIDI funcionam 100% offline.
                    </p>
                  )}
                </div>
              </div>

              <span
                className={`font-mono text-[10px] font-bold shrink-0 ${
                  isOfflineAirplane ? 'text-[#9EFF1A]' : 'text-[#FFB81C]'
                }`}
              >
                {isOfflineAirplane ? 'BLINDADO' : 'REDE ON'}
              </span>
            </div>
          </div>

          <div className="flex justify-end pt-1">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-1.5 text-xs font-semibold bg-[#9E1B24] hover:bg-[#B41E28] text-white rounded transition-colors"
            >
              Pronto para Tocar
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
