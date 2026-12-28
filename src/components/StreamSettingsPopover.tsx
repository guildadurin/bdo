import {
  Mic,
  MicOff,
  RefreshCw,
  Repeat2,
  Server,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useEffect, useRef } from 'react';
import {
  getOptimizationLabel,
  getResolutionLabel,
  getStreamBitrateKbps,
  STREAM_FPS_OPTIONS,
  STREAM_OPTIMIZATION_OPTIONS,
  STREAM_RESOLUTION_OPTIONS,
  type StreamFps,
  type StreamOptimization,
  type StreamResolution,
  type StreamSettings,
} from '../lib/streamRelay';

interface StreamSettingsPopoverProps {
  open: boolean;
  mode: 'broadcaster' | 'viewer';
  settings: StreamSettings;
  activeResolution: StreamResolution;
  activeFps: StreamFps;
  activeOptimization: StreamOptimization;
  actualResolutionText: string;
  bitrateKbps: number;
  hasScreenAudio: boolean;
  screenAudioMuted: boolean;
  hasMicAudio: boolean;
  micMuted: boolean;
  viewerCount: number;
  onClose: () => void;
  onChangeLiveSettings?: (next: {
    resolution?: StreamResolution;
    fps?: StreamFps;
    optimization?: StreamOptimization;
  }) => void;
  onToggleScreenAudio?: () => void;
  onToggleMic?: () => void;
  onSwapSource?: () => void;
  onReconnect?: () => void;
}

export function StreamSettingsPopover({
  open,
  mode,
  settings,
  activeResolution,
  activeFps,
  activeOptimization,
  actualResolutionText,
  bitrateKbps,
  hasScreenAudio,
  screenAudioMuted,
  hasMicAudio,
  micMuted,
  viewerCount,
  onClose,
  onChangeLiveSettings,
  onToggleScreenAudio,
  onToggleMic,
  onSwapSource,
  onReconnect,
}: StreamSettingsPopoverProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  const estKbps =
    mode === 'broadcaster'
      ? getStreamBitrateKbps(settings.resolution, settings.fps)
      : bitrateKbps;

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-label={
        mode === 'broadcaster'
          ? 'Configurações da transmissão ao vivo'
          : 'Detalhes da transmissão'
      }
      className="absolute bottom-full right-0 mb-2 w-[310px] max-w-[92vw] z-40 bg-[#0f0d0a] border border-[#c9a14a]/45 shadow-2xl p-4 space-y-3.5 text-left"
    >
      <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#c9a14a]/18">
        <div className="flex items-center gap-2 text-xs font-semibold text-[#e6c678]">
          <SlidersHorizontal className="w-3.5 h-3.5" />
          <span>
            {mode === 'broadcaster'
              ? 'Ajustes ao vivo'
              : 'Detalhes da transmissão'}
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Fechar painel"
          className="text-[#9c9282] hover:text-[#f2ece1] transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {mode === 'broadcaster' ? (
        <>
          {/* Resolution */}
          <div className="space-y-1.5">
            <span className="block text-[11px] text-[#a69c8c]">Resolução</span>
            <div className="grid grid-cols-4 gap-1">
              {STREAM_RESOLUTION_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChangeLiveSettings?.({ resolution: opt.id })}
                  className={`py-1.5 text-[11px] border transition-colors cursor-pointer ${
                    settings.resolution === opt.id
                      ? 'bg-[#c9a14a] border-[#e6c678] text-[#090807] font-semibold'
                      : 'bg-[#15120d] border-[#c9a14a]/20 text-[#cfc6b6] hover:border-[#c9a14a]/50'
                  }`}
                >
                  {opt.shortLabel}
                </button>
              ))}
            </div>
          </div>

          {/* FPS */}
          <div className="space-y-1.5">
            <span className="block text-[11px] text-[#a69c8c]">Taxa de quadros</span>
            <div className="grid grid-cols-3 gap-1">
              {STREAM_FPS_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChangeLiveSettings?.({ fps: opt.id })}
                  className={`py-1.5 text-[11px] border tabular-nums transition-colors cursor-pointer ${
                    settings.fps === opt.id
                      ? 'bg-[#c9a14a] border-[#e6c678] text-[#090807] font-semibold'
                      : 'bg-[#15120d] border-[#c9a14a]/20 text-[#cfc6b6] hover:border-[#c9a14a]/50'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Optimization */}
          <div className="space-y-1.5">
            <span className="block text-[11px] text-[#a69c8c]">Otimização</span>
            <div className="grid grid-cols-3 gap-1">
              {STREAM_OPTIMIZATION_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChangeLiveSettings?.({ optimization: opt.id })}
                  className={`py-1.5 px-1 text-[10px] border transition-colors cursor-pointer leading-tight ${
                    settings.optimization === opt.id
                      ? 'bg-[#1d170f] border-[#e6c678] text-[#e6c678] font-semibold'
                      : 'bg-[#15120d] border-[#c9a14a]/20 text-[#cfc6b6] hover:border-[#c9a14a]/50'
                  }`}
                >
                  {opt.id === 'motion'
                    ? 'Fluidez'
                    : opt.id === 'detail'
                      ? 'Nitidez'
                      : 'Equilibrado'}
                </button>
              ))}
            </div>
          </div>

          {/* Audio controls */}
          <div className="pt-1 space-y-1.5">
            <button
              type="button"
              disabled={!hasScreenAudio}
              onClick={onToggleScreenAudio}
              className="w-full flex items-center justify-between px-3 py-2 border border-[#c9a14a]/20 bg-[#14110d] text-xs text-[#f2ece1] hover:border-[#c9a14a]/50 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <span className="inline-flex items-center gap-2">
                {screenAudioMuted || !hasScreenAudio ? (
                  <VolumeX className="w-3.5 h-3.5 text-[#f09a9a]" />
                ) : (
                  <Volume2 className="w-3.5 h-3.5 text-[#e6c678]" />
                )}
                Áudio da tela
              </span>
              <span className="text-[11px] text-[#9c9282]">
                {!hasScreenAudio
                  ? 'Não capturado'
                  : screenAudioMuted
                    ? 'Mutado'
                    : 'Ativo'}
              </span>
            </button>

            <button
              type="button"
              onClick={onToggleMic}
              className="w-full flex items-center justify-between px-3 py-2 border border-[#c9a14a]/20 bg-[#14110d] text-xs text-[#f2ece1] hover:border-[#c9a14a]/50 transition-colors cursor-pointer"
            >
              <span className="inline-flex items-center gap-2">
                {!hasMicAudio || micMuted ? (
                  <MicOff className="w-3.5 h-3.5 text-[#f09a9a]" />
                ) : (
                  <Mic className="w-3.5 h-3.5 text-[#e6c678]" />
                )}
                Microfone
              </span>
              <span className="text-[11px] text-[#9c9282]">
                {!hasMicAudio ? 'Desativado' : micMuted ? 'Mutado' : 'Ativo'}
              </span>
            </button>

            <button
              type="button"
              onClick={onSwapSource}
              className="w-full flex items-center justify-center gap-2 px-3 py-2 border border-[#c9a14a]/35 bg-[#18130d] text-xs font-medium text-[#e6c678] hover:border-[#e6c678] transition-colors cursor-pointer"
            >
              <Repeat2 className="w-3.5 h-3.5" />
              Trocar tela / janela
            </button>
          </div>
        </>
      ) : (
        <div className="space-y-2 text-xs">
          <div className="flex items-center justify-between py-1 border-b border-[#c9a14a]/12">
            <span className="text-[#9c9282]">Modo de entrega</span>
            <span className="inline-flex items-center gap-1 text-[#e6c678] font-medium">
              <Server className="w-3 h-3" />
              Servidor da Guilda
            </span>
          </div>
          <div className="flex items-center justify-between py-1 border-b border-[#c9a14a]/12">
            <span className="text-[#9c9282]">Qualidade ativa</span>
            <span className="text-[#f2ece1] tabular-nums">
              {getResolutionLabel(activeResolution)} · {activeFps} FPS
            </span>
          </div>
          {actualResolutionText && (
            <div className="flex items-center justify-between py-1 border-b border-[#c9a14a]/12">
              <span className="text-[#9c9282]">Resolução recebida</span>
              <span className="text-[#f2ece1] tabular-nums">{actualResolutionText}</span>
            </div>
          )}
          <div className="flex items-center justify-between py-1 border-b border-[#c9a14a]/12">
            <span className="text-[#9c9282]">Otimização</span>
            <span className="text-[#f2ece1]">
              {getOptimizationLabel(activeOptimization)}
            </span>
          </div>
          <div className="flex items-center justify-between py-1 border-b border-[#c9a14a]/12">
            <span className="text-[#9c9282]">Taxa de dados</span>
            <span className="text-[#f2ece1] tabular-nums">
              ~{(estKbps / 1000).toFixed(1)} Mbps
            </span>
          </div>
          <div className="flex items-center justify-between py-1">
            <span className="text-[#9c9282]">Espectadores</span>
            <span className="text-[#f2ece1] tabular-nums">{viewerCount}</span>
          </div>

          <button
            type="button"
            onClick={() => {
              onClose();
              onReconnect?.();
            }}
            className="w-full mt-2 flex items-center justify-center gap-2 px-3 py-2 border border-[#c9a14a]/35 bg-[#18130d] text-xs font-medium text-[#e6c678] hover:border-[#e6c678] transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Reconectar transmissão
          </button>
        </div>
      )}

      {mode === 'broadcaster' && (
        <div className="pt-2 border-t border-[#c9a14a]/16 flex items-center justify-between text-[11px] text-[#9c9282] tabular-nums">
          <span className="inline-flex items-center gap-1">
            <Server className="w-3 h-3 text-[#c9a14a]" />
            Servidor da Guilda
          </span>
          <span>~{(estKbps / 1000).toFixed(1)} Mbps</span>
        </div>
      )}
    </div>
  );
}
