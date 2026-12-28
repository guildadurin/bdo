import {
  Activity,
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
import { useEffect, useRef, useState } from 'react';
import {
  getCodecLabel,
  getOptimizationLabel,
  getResolutionLabel,
  getStreamBitrateKbps,
  getSurfaceLabel,
  isCodecSupported,
  STREAM_BITRATE_MODE_OPTIONS,
  STREAM_CODEC_OPTIONS,
  STREAM_FPS_OPTIONS,
  STREAM_OPTIMIZATION_OPTIONS,
  STREAM_RESOLUTION_OPTIONS,
  type PlayerStats,
  type StreamBitrateMode,
  type StreamCodec,
  type StreamFps,
  type StreamOptimization,
  type StreamResolution,
  type StreamSettings,
  type StreamSurface,
} from '../lib/streamRelay';

interface StreamSettingsPopoverProps {
  open: boolean;
  mode: 'broadcaster' | 'viewer';
  settings: StreamSettings;
  activeResolution: StreamResolution;
  activeFps: StreamFps;
  activeOptimization: StreamOptimization;
  activeCodec: StreamCodec;
  activeSurface: StreamSurface;
  activeBitrateMode: StreamBitrateMode;
  actualResolutionText: string;
  bitrateKbps: number;
  measuredBitrateKbps: number;
  hasScreenAudio: boolean;
  screenAudioMuted: boolean;
  hasMicAudio: boolean;
  micMuted: boolean;
  viewerCount: number;
  videoFit?: 'contain' | 'cover';
  playerStats?: PlayerStats | null;
  onClose: () => void;
  onChangeLiveSettings?: (next: {
    resolution?: StreamResolution;
    fps?: StreamFps;
    optimization?: StreamOptimization;
    codec?: StreamCodec;
    bitrateMode?: StreamBitrateMode;
  }) => void;
  onToggleScreenAudio?: () => void;
  onToggleMic?: () => void;
  onSwapSource?: () => void;
  onReconnect?: () => void;
  onChangeVideoFit?: (fit: 'contain' | 'cover') => void;
}

export function StreamSettingsPopover({
  open,
  mode,
  settings,
  activeResolution,
  activeFps,
  activeOptimization,
  activeCodec,
  activeSurface,
  activeBitrateMode,
  actualResolutionText,
  bitrateKbps,
  measuredBitrateKbps,
  hasScreenAudio,
  screenAudioMuted,
  hasMicAudio,
  micMuted,
  viewerCount,
  videoFit = 'contain',
  playerStats,
  onClose,
  onChangeLiveSettings,
  onToggleScreenAudio,
  onToggleMic,
  onSwapSource,
  onReconnect,
  onChangeVideoFit,
}: StreamSettingsPopoverProps) {
  const [tab, setTab] = useState<'controls' | 'stats'>('controls');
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

  const targetKbps =
    mode === 'broadcaster'
      ? getStreamBitrateKbps(settings.resolution, settings.fps, settings.bitrateMode)
      : bitrateKbps;

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-label={
        mode === 'broadcaster'
          ? 'Configurações da transmissão ao vivo'
          : 'Detalhes e estatísticas da transmissão'
      }
      className="absolute bottom-full right-0 mb-2 w-[332px] max-w-[92vw] z-40 bg-[#0f0d0a] border border-[#c9a14a]/45 shadow-2xl p-4 space-y-3 text-left"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#c9a14a]/18">
        <div className="flex items-center gap-2 text-xs font-semibold text-[#e6c678]">
          {tab === 'stats' ? (
            <Activity className="w-3.5 h-3.5" />
          ) : (
            <SlidersHorizontal className="w-3.5 h-3.5" />
          )}
          <span>{mode === 'broadcaster' ? 'Controle ao vivo' : 'Transmissão'}</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setTab('controls')}
            className={`px-2 py-0.5 text-[10px] border cursor-pointer transition-colors ${
              tab === 'controls'
                ? 'border-[#e6c678] text-[#e6c678] bg-[#1a150e]'
                : 'border-transparent text-[#9c9282] hover:text-[#f2ece1]'
            }`}
          >
            Ajustes
          </button>
          <button
            type="button"
            onClick={() => setTab('stats')}
            className={`px-2 py-0.5 text-[10px] border cursor-pointer transition-colors ${
              tab === 'stats'
                ? 'border-[#e6c678] text-[#e6c678] bg-[#1a150e]'
                : 'border-transparent text-[#9c9282] hover:text-[#f2ece1]'
            }`}
          >
            Stats
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar painel"
            className="ml-1 text-[#9c9282] hover:text-[#f2ece1] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {tab === 'stats' ? (
        <div className="space-y-1.5 text-xs tabular-nums">
          <div className="flex items-center justify-between py-1 border-b border-[#c9a14a]/12">
            <span className="text-[#9c9282]">Rede</span>
            <span className="inline-flex items-center gap-1 text-[#e6c678] font-medium">
              <Server className="w-3 h-3" />
              Servidor Central
            </span>
          </div>
          <div className="flex items-center justify-between py-1 border-b border-[#c9a14a]/12">
            <span className="text-[#9c9282]">Resolução alvo</span>
            <span className="text-[#f2ece1]">
              {getResolutionLabel(activeResolution)} · {activeFps} FPS
            </span>
          </div>
          {actualResolutionText && (
            <div className="flex items-center justify-between py-1 border-b border-[#c9a14a]/12">
              <span className="text-[#9c9282]">Resolução real</span>
              <span className="text-[#f2ece1]">{actualResolutionText}</span>
            </div>
          )}
          <div className="flex items-center justify-between py-1 border-b border-[#c9a14a]/12">
            <span className="text-[#9c9282]">Codec / Fonte</span>
            <span className="text-[#f2ece1]">
              {getCodecLabel(activeCodec)} · {getSurfaceLabel(activeSurface)}
            </span>
          </div>
          <div className="flex items-center justify-between py-1 border-b border-[#c9a14a]/12">
            <span className="text-[#9c9282]">Otimização</span>
            <span className="text-[#f2ece1]">{getOptimizationLabel(activeOptimization)}</span>
          </div>
          <div className="flex items-center justify-between py-1 border-b border-[#c9a14a]/12">
            <span className="text-[#9c9282]">Bitrate (alvo / real)</span>
            <span className="text-[#f2ece1]">
              {(targetKbps / 1000).toFixed(1)} /{' '}
              {measuredBitrateKbps > 0
                ? `${(measuredBitrateKbps / 1000).toFixed(1)} Mbps`
                : 'calculando'}
            </span>
          </div>
          <div className="flex items-center justify-between py-1 border-b border-[#c9a14a]/12">
            <span className="text-[#9c9282]">Preset bitrate</span>
            <span className="text-[#f2ece1] uppercase text-[10px]">{activeBitrateMode}</span>
          </div>
          {mode === 'viewer' && playerStats && (
            <>
              <div className="flex items-center justify-between py-1 border-b border-[#c9a14a]/12">
                <span className="text-[#9c9282]">Buffer atual</span>
                <span className="text-[#f2ece1]">{playerStats.bufferSeconds.toFixed(1)} s</span>
              </div>
              <div className="flex items-center justify-between py-1 border-b border-[#c9a14a]/12">
                <span className="text-[#9c9282]">Quadros (perdidos/total)</span>
                <span className="text-[#f2ece1]">
                  {playerStats.droppedFrames} / {playerStats.decodedFrames}
                </span>
              </div>
            </>
          )}
          <div className="flex items-center justify-between py-1">
            <span className="text-[#9c9282]">Espectadores</span>
            <span className="text-[#f2ece1]">{viewerCount}</span>
          </div>
        </div>
      ) : mode === 'broadcaster' ? (
        <>
          {/* Resolution */}
          <div className="space-y-1">
            <span className="block text-[11px] text-[#a69c8c]">Resolução</span>
            <div className="grid grid-cols-5 gap-1">
              {STREAM_RESOLUTION_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChangeLiveSettings?.({ resolution: opt.id })}
                  className={`py-1.5 text-[10px] border transition-colors cursor-pointer ${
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
          <div className="space-y-1">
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

          {/* Optimization + Codec */}
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <span className="block text-[11px] text-[#a69c8c]">Otimização</span>
              <select
                value={settings.optimization}
                onChange={(e) =>
                  onChangeLiveSettings?.({
                    optimization: e.target.value as StreamOptimization,
                  })
                }
                className="w-full px-2 py-1.5 bg-[#15120d] border border-[#c9a14a]/25 text-[11px] text-[#f2ece1] focus:outline-none focus:border-[#e6c678]"
              >
                {STREAM_OPTIMIZATION_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.shortLabel}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <span className="block text-[11px] text-[#a69c8c]">Codec</span>
              <select
                value={settings.codec}
                onChange={(e) =>
                  onChangeLiveSettings?.({ codec: e.target.value as StreamCodec })
                }
                className="w-full px-2 py-1.5 bg-[#15120d] border border-[#c9a14a]/25 text-[11px] text-[#f2ece1] focus:outline-none focus:border-[#e6c678]"
              >
                {STREAM_CODEC_OPTIONS.filter((c) => isCodecSupported(c.id)).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Bitrate mode */}
          <div className="space-y-1">
            <span className="block text-[11px] text-[#a69c8c]">Qualidade / Bitrate</span>
            <div className="grid grid-cols-5 gap-1">
              {STREAM_BITRATE_MODE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChangeLiveSettings?.({ bitrateMode: opt.id })}
                  className={`py-1 text-[10px] border transition-colors cursor-pointer ${
                    settings.bitrateMode === opt.id
                      ? 'bg-[#1d170f] border-[#e6c678] text-[#e6c678] font-semibold'
                      : 'bg-[#15120d] border-[#c9a14a]/20 text-[#cfc6b6] hover:border-[#c9a14a]/50'
                  }`}
                >
                  {opt.label}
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
        <div className="space-y-2.5 text-xs">
          <div className="space-y-1">
            <span className="block text-[11px] text-[#a69c8c]">Enquadramento da imagem</span>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => onChangeVideoFit?.('contain')}
                className={`py-1.5 text-xs border transition-colors cursor-pointer ${
                  videoFit === 'contain'
                    ? 'bg-[#c9a14a] border-[#e6c678] text-[#090807] font-semibold'
                    : 'bg-[#15120d] border-[#c9a14a]/20 text-[#cfc6b6] hover:border-[#c9a14a]/50'
                }`}
              >
                Ajustar tela
              </button>
              <button
                type="button"
                onClick={() => onChangeVideoFit?.('cover')}
                className={`py-1.5 text-xs border transition-colors cursor-pointer ${
                  videoFit === 'cover'
                    ? 'bg-[#c9a14a] border-[#e6c678] text-[#090807] font-semibold'
                    : 'bg-[#15120d] border-[#c9a14a]/20 text-[#cfc6b6] hover:border-[#c9a14a]/50'
                }`}
              >
                Preencher
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between py-1 border-t border-[#c9a14a]/12 text-[11px]">
            <span className="text-[#9c9282]">Qualidade ativa</span>
            <span className="text-[#e6c678] tabular-nums">
              {getResolutionLabel(activeResolution)} · {activeFps} FPS ·{' '}
              {getCodecLabel(activeCodec)}
            </span>
          </div>

          <button
            type="button"
            onClick={() => {
              onClose();
              onReconnect?.();
            }}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 border border-[#c9a14a]/35 bg-[#18130d] text-xs font-medium text-[#e6c678] hover:border-[#e6c678] transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Reconectar transmissão
          </button>
        </div>
      )}

      <div className="pt-2 border-t border-[#c9a14a]/16 flex items-center justify-between text-[11px] text-[#9c9282] tabular-nums">
        <span className="inline-flex items-center gap-1">
          <Server className="w-3 h-3 text-[#c9a14a]" />
          Servidor Central
        </span>
        <span>
          {measuredBitrateKbps > 0
            ? `${(measuredBitrateKbps / 1000).toFixed(1)} Mbps`
            : `~${(targetKbps / 1000).toFixed(1)} Mbps`}
        </span>
      </div>
    </div>
  );
}
