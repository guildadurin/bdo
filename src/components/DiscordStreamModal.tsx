import { Loader2, Mic, MonitorUp, Volume2, X } from 'lucide-react';
import { useEffect } from 'react';
import {
  getStreamBitrateKbps,
  STREAM_FPS_OPTIONS,
  STREAM_OPTIMIZATION_OPTIONS,
  STREAM_RESOLUTION_OPTIONS,
  type StreamSettings,
} from '../lib/streamRelay';

interface DiscordStreamModalProps {
  open: boolean;
  roomLabel: string;
  roomId: string;
  settings: StreamSettings;
  starting: boolean;
  onChange: (next: StreamSettings) => void;
  onClose: () => void;
  onConfirm: () => void;
}

export function DiscordStreamModal({
  open,
  roomLabel,
  roomId,
  settings,
  starting,
  onChange,
  onClose,
  onConfirm,
}: DiscordStreamModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !starting) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, starting, onClose]);

  if (!open) return null;

  const bitrateKbps = getStreamBitrateKbps(settings.resolution, settings.fps);
  const bitrateMbps = (bitrateKbps / 1000).toFixed(1);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="discord-stream-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#050403]/85 backdrop-blur-xs p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !starting) onClose();
      }}
    >
      <div className="w-full max-w-lg bg-[#0e0c09] border border-[#c9a14a]/40 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#c9a14a]/20 bg-[#13100b] flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] tracking-[0.16em] text-[#c9a14a] uppercase">
              Configurar Transmissão · {roomLabel}
            </p>
            <h3
              id="discord-stream-modal-title"
              className="font-display text-xl font-semibold text-[#f2ece1] truncate"
            >
              Compartilhar Tela (Go Live)
            </h3>
          </div>
          <button
            type="button"
            disabled={starting}
            onClick={onClose}
            aria-label="Fechar"
            className="w-8 h-8 flex items-center justify-center border border-[#c9a14a]/25 text-[#bfb5a5] hover:text-[#f2ece1] hover:border-[#c9a14a]/60 transition-colors cursor-pointer disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-5 max-h-[75vh] overflow-y-auto">
          {/* Optional stream title */}
          <div className="space-y-1.5">
            <label
              htmlFor="go-live-title"
              className="block text-xs font-medium text-[#d6cec0]"
            >
              Título da transmissão (opcional)
            </label>
            <input
              id="go-live-title"
              type="text"
              maxLength={80}
              value={settings.title}
              onChange={(e) => onChange({ ...settings, title: e.target.value })}
              placeholder={
                roomId === 'sala-3'
                  ? 'Ex: Filme da guilda, outro jogo, tutorial...'
                  : 'Ex: Node War, Grind Gyfin, Arena...'
              }
              className="w-full px-3.5 py-2.5 bg-[#15120d] border border-[#c9a14a]/25 text-sm text-[#f2ece1] placeholder:text-[#7e7566] focus:outline-none focus:border-[#e6c678]"
            />
          </div>

          {/* Resolution selector */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-[#d6cec0]">Resolução</span>
              <span className="text-[#9c9282] tabular-nums">
                ~{bitrateMbps} Mbps estimados
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
              {STREAM_RESOLUTION_OPTIONS.map((opt) => {
                const active = settings.resolution === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onChange({ ...settings, resolution: opt.id })}
                    className={`px-3 py-2.5 border text-center transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#c9a14a] border-[#e6c678] text-[#090807] font-semibold'
                        : 'bg-[#14110d] border-[#c9a14a]/20 text-[#cfc6b6] hover:border-[#c9a14a]/50 hover:text-[#f2ece1]'
                    }`}
                  >
                    <span className="block text-sm leading-tight">{opt.shortLabel}</span>
                    <span
                      className={`block text-[10px] mt-0.5 ${
                        active ? 'text-[#211a0f]' : 'text-[#8f8574]'
                      }`}
                    >
                      {opt.id === 'auto'
                        ? 'Adaptativo'
                        : `${opt.height}p`}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Frame rate (FPS) selector */}
          <div className="space-y-2">
            <span className="block text-xs font-medium text-[#d6cec0]">
              Taxa de quadros (FPS)
            </span>
            <div className="grid grid-cols-3 gap-1.5">
              {STREAM_FPS_OPTIONS.map((opt) => {
                const active = settings.fps === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onChange({ ...settings, fps: opt.id })}
                    className={`px-3 py-2.5 border text-center transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#c9a14a] border-[#e6c678] text-[#090807] font-semibold'
                        : 'bg-[#14110d] border-[#c9a14a]/20 text-[#cfc6b6] hover:border-[#c9a14a]/50 hover:text-[#f2ece1]'
                    }`}
                  >
                    <span className="block text-sm tabular-nums leading-tight">
                      {opt.label}
                    </span>
                    <span
                      className={`block text-[10px] mt-0.5 ${
                        active ? 'text-[#211a0f]' : 'text-[#8f8574]'
                      }`}
                    >
                      {opt.id === 15 ? 'Leve' : opt.id === 30 ? 'Padrão' : 'Fluido'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Optimization mode (contentHint) */}
          <div className="space-y-2">
            <span className="block text-xs font-medium text-[#d6cec0]">
              Otimização de vídeo
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
              {STREAM_OPTIMIZATION_OPTIONS.map((opt) => {
                const active = settings.optimization === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onChange({ ...settings, optimization: opt.id })}
                    className={`px-3 py-2.5 border text-left transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#1d170f] border-[#e6c678] text-[#f2ece1]'
                        : 'bg-[#14110d] border-[#c9a14a]/20 text-[#bfb5a5] hover:border-[#c9a14a]/50'
                    }`}
                  >
                    <span
                      className={`block text-xs font-semibold leading-tight ${
                        active ? 'text-[#e6c678]' : 'text-[#f2ece1]'
                      }`}
                    >
                      {opt.label}
                    </span>
                    <span className="block text-[10px] text-[#8f8574] mt-0.5">
                      {opt.detail}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Audio options */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
            <button
              type="button"
              onClick={() =>
                onChange({ ...settings, shareSystemAudio: !settings.shareSystemAudio })
              }
              className={`flex items-center gap-2.5 px-3.5 py-2.5 border text-left transition-colors cursor-pointer ${
                settings.shareSystemAudio
                  ? 'bg-[#1a150e] border-[#c9a14a]/55 text-[#f2ece1]'
                  : 'bg-[#110f0c] border-[#c9a14a]/18 text-[#8f8574]'
              }`}
            >
              <Volume2
                className={`w-4 h-4 shrink-0 ${
                  settings.shareSystemAudio ? 'text-[#e6c678]' : 'text-[#7e7566]'
                }`}
              />
              <div className="min-w-0 leading-tight">
                <p className="text-xs font-medium">Áudio da tela / guia</p>
                <p className="text-[10px] text-[#9c9282]">
                  {settings.shareSystemAudio ? 'Ativado' : 'Desativado'}
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => onChange({ ...settings, includeMic: !settings.includeMic })}
              className={`flex items-center gap-2.5 px-3.5 py-2.5 border text-left transition-colors cursor-pointer ${
                settings.includeMic
                  ? 'bg-[#1a150e] border-[#c9a14a]/55 text-[#f2ece1]'
                  : 'bg-[#110f0c] border-[#c9a14a]/18 text-[#8f8574]'
              }`}
            >
              <Mic
                className={`w-4 h-4 shrink-0 ${
                  settings.includeMic ? 'text-[#e6c678]' : 'text-[#7e7566]'
                }`}
              />
              <div className="min-w-0 leading-tight">
                <p className="text-xs font-medium">Incluir microfone</p>
                <p className="text-[10px] text-[#9c9282]">
                  {settings.includeMic ? 'Ativado' : 'Desativado'}
                </p>
              </div>
            </button>
          </div>

          <p className="text-[11px] leading-relaxed text-[#9c9282] bg-[#13100b] border border-[#c9a14a]/16 px-3 py-2">
            A transmissão passa pelo servidor central da guilda, funcionando entre qualquer rede, operadora ou firewall sem falha de conexão. Você pode alterar resolução, FPS, áudio ou trocar a tela ao vivo sem derrubar os espectadores.
          </p>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-[#c9a14a]/20 bg-[#13100b] flex items-center justify-end gap-2.5">
          <button
            type="button"
            disabled={starting}
            onClick={onClose}
            className="px-4 py-2 border border-[#c9a14a]/30 text-[#bfb5a5] text-xs font-medium hover:text-[#f2ece1] hover:border-[#c9a14a]/60 transition-colors cursor-pointer disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={starting}
            onClick={onConfirm}
            className="inline-flex items-center gap-2 px-5 py-2 bg-[#c9a14a] text-[#090807] text-xs font-semibold hover:bg-[#e6c678] transition-colors cursor-pointer disabled:opacity-50"
          >
            {starting ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <MonitorUp className="w-4 h-4" />
            )}
            Iniciar Transmissão
          </button>
        </div>
      </div>
    </div>
  );
}
