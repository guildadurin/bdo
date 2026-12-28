import {
  AppWindow,
  Globe,
  Loader2,
  Mic,
  Monitor,
  MonitorUp,
  RotateCcw,
  SlidersHorizontal,
  Volume2,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  DEFAULT_STREAM_SETTINGS,
  getStreamBitrateKbps,
  isCodecSupported,
  STREAM_BITRATE_MODE_OPTIONS,
  STREAM_CODEC_OPTIONS,
  STREAM_CURSOR_OPTIONS,
  STREAM_FPS_OPTIONS,
  STREAM_OPTIMIZATION_OPTIONS,
  STREAM_RESOLUTION_OPTIONS,
  STREAM_SURFACE_OPTIONS,
  type StreamSettings,
  type StreamSurface,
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

function getSurfaceIcon(surface: StreamSurface) {
  if (surface === 'monitor') return <Monitor className="w-3.5 h-3.5 shrink-0" />;
  if (surface === 'window') return <AppWindow className="w-3.5 h-3.5 shrink-0" />;
  if (surface === 'browser') return <Globe className="w-3.5 h-3.5 shrink-0" />;
  return <MonitorUp className="w-3.5 h-3.5 shrink-0" />;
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
  const [tab, setTab] = useState<'video' | 'advanced'>('video');
  const [micDevices, setMicDevices] = useState<Array<{ deviceId: string; label: string }>>([]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !starting) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, starting, onClose]);

  useEffect(() => {
    if (!open || typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
      return;
    }
    let cancelled = false;
    void navigator.mediaDevices
      .enumerateDevices()
      .then((devices) => {
        if (cancelled) return;
        const inputs = devices
          .filter((d) => d.kind === 'audioinput')
          .map((d, idx) => ({
            deviceId: d.deviceId,
            label: d.label || `Microfone ${idx + 1}`,
          }));
        setMicDevices(inputs);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open]);

  if (!open) return null;

  const bitrateKbps = getStreamBitrateKbps(
    settings.resolution,
    settings.fps,
    settings.bitrateMode
  );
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
      <div className="w-full max-w-xl bg-[#0e0c09] border border-[#c9a14a]/45 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#c9a14a]/20 bg-[#13100b] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <p className="text-[11px] tracking-[0.16em] text-[#c9a14a] uppercase">
              Configurar Go Live · {roomLabel}
            </p>
            <h3
              id="discord-stream-modal-title"
              className="font-display text-xl font-semibold text-[#f2ece1] truncate"
            >
              Compartilhar Tela (Discord Web)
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

        {/* Tabs */}
        <div className="px-5 pt-3 bg-[#100e0a] border-b border-[#c9a14a]/16 flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setTab('video')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border-b-2 transition-colors cursor-pointer ${
              tab === 'video'
                ? 'border-[#e6c678] text-[#e6c678]'
                : 'border-transparent text-[#9c9282] hover:text-[#f2ece1]'
            }`}
          >
            <MonitorUp className="w-3.5 h-3.5" />
            Vídeo e Captura
          </button>
          <button
            type="button"
            onClick={() => setTab('advanced')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border-b-2 transition-colors cursor-pointer ${
              tab === 'advanced'
                ? 'border-[#e6c678] text-[#e6c678]'
                : 'border-transparent text-[#9c9282] hover:text-[#f2ece1]'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            Áudio e Avançado
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 overflow-y-auto flex-1">
          {tab === 'video' ? (
            <>
              {/* Title */}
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
                    roomId === 'auditorio'
                      ? 'Ex: Reunião da guilda, revisão de VOD, apresentação...'
                      : roomId === 'sala-3'
                        ? 'Ex: Filme da guilda, outro jogo, tutorial...'
                        : 'Ex: Node War, Grind Gyfin, Arena...'
                  }
                  className="w-full px-3.5 py-2.5 bg-[#15120d] border border-[#c9a14a]/25 text-sm text-[#f2ece1] placeholder:text-[#7e7566] focus:outline-none focus:border-[#e6c678]"
                />
              </div>

              {/* Preferred Capture Surface */}
              <div className="space-y-2">
                <span className="block text-xs font-medium text-[#d6cec0]">
                  O que compartilhar (preferência inicial)
                </span>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  {STREAM_SURFACE_OPTIONS.map((opt) => {
                    const active = settings.surface === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => onChange({ ...settings, surface: opt.id })}
                        className={`px-2.5 py-2 border text-left transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#1d170f] border-[#e6c678] text-[#e6c678]'
                            : 'bg-[#14110d] border-[#c9a14a]/20 text-[#cfc6b6] hover:border-[#c9a14a]/50'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 text-[11px] font-semibold">
                          {getSurfaceIcon(opt.id)}
                          <span className="truncate">{opt.label}</span>
                        </div>
                        <span className="block text-[10px] text-[#8f8574] mt-0.5 truncate">
                          {opt.detail}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Resolution */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-[#d6cec0]">Resolução</span>
                  <span className="text-[#9c9282] tabular-nums">
                    ~{bitrateMbps} Mbps estimados
                  </span>
                </div>
                <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5">
                  {STREAM_RESOLUTION_OPTIONS.map((opt) => {
                    const active = settings.resolution === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => onChange({ ...settings, resolution: opt.id })}
                        className={`px-2 py-2.5 border text-center transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#c9a14a] border-[#e6c678] text-[#090807] font-semibold'
                            : 'bg-[#14110d] border-[#c9a14a]/20 text-[#cfc6b6] hover:border-[#c9a14a]/50 hover:text-[#f2ece1]'
                        }`}
                      >
                        <span className="block text-xs sm:text-sm leading-tight">
                          {opt.shortLabel}
                        </span>
                        <span
                          className={`block text-[10px] mt-0.5 ${
                            active ? 'text-[#211a0f]' : 'text-[#8f8574]'
                          }`}
                        >
                          {opt.id === 'auto' ? 'Adaptativo' : `${opt.height}p`}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Frame rate */}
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
                        className={`px-3 py-2 border text-center transition-colors cursor-pointer ${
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

              {/* Optimization */}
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
                        className={`px-3 py-2 border text-left transition-colors cursor-pointer ${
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

              {/* Quick audio toggles */}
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
            </>
          ) : (
            <>
              {/* Codec */}
              <div className="space-y-2">
                <span className="block text-xs font-medium text-[#d6cec0]">
                  Codec de vídeo
                </span>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  {STREAM_CODEC_OPTIONS.map((opt) => {
                    const supported = isCodecSupported(opt.id);
                    const active = settings.codec === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={!supported}
                        onClick={() => onChange({ ...settings, codec: opt.id })}
                        className={`px-2.5 py-2 border text-center transition-colors disabled:opacity-35 disabled:cursor-not-allowed ${
                          supported ? 'cursor-pointer' : ''
                        } ${
                          active
                            ? 'bg-[#c9a14a] border-[#e6c678] text-[#090807] font-semibold'
                            : 'bg-[#14110d] border-[#c9a14a]/20 text-[#cfc6b6] hover:border-[#c9a14a]/50'
                        }`}
                      >
                        <span className="block text-xs font-semibold">{opt.label}</span>
                        <span
                          className={`block text-[10px] mt-0.5 ${
                            active ? 'text-[#211a0f]' : 'text-[#8f8574]'
                          }`}
                        >
                          {supported ? opt.detail : 'Indisponível'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Bitrate Preset */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-[#d6cec0]">Taxa de bits (Bitrate)</span>
                  <span className="text-[#e6c678] tabular-nums">~{bitrateMbps} Mbps</span>
                </div>
                <div className="grid grid-cols-5 gap-1">
                  {STREAM_BITRATE_MODE_OPTIONS.map((opt) => {
                    const active = settings.bitrateMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => onChange({ ...settings, bitrateMode: opt.id })}
                        className={`py-2 text-xs border transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#1d170f] border-[#e6c678] text-[#e6c678] font-semibold'
                            : 'bg-[#14110d] border-[#c9a14a]/20 text-[#cfc6b6] hover:border-[#c9a14a]/50'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Cursor Visibility */}
              <div className="space-y-2">
                <span className="block text-xs font-medium text-[#d6cec0]">
                  Cursor do mouse
                </span>
                <div className="grid grid-cols-3 gap-1.5">
                  {STREAM_CURSOR_OPTIONS.map((opt) => {
                    const active = settings.cursor === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => onChange({ ...settings, cursor: opt.id })}
                        className={`py-2 px-2 text-xs border transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#1d170f] border-[#e6c678] text-[#e6c678] font-semibold'
                            : 'bg-[#14110d] border-[#c9a14a]/20 text-[#cfc6b6] hover:border-[#c9a14a]/50'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Microphone Device & Processing */}
              <div className="space-y-2.5 pt-1 border-t border-[#c9a14a]/16">
                <div className="space-y-1.5">
                  <label
                    htmlFor="go-live-mic-device"
                    className="block text-xs font-medium text-[#d6cec0]"
                  >
                    Dispositivo de entrada (Microfone)
                  </label>
                  <select
                    id="go-live-mic-device"
                    value={settings.micDeviceId}
                    onChange={(e) => onChange({ ...settings, micDeviceId: e.target.value })}
                    className="w-full px-3 py-2 bg-[#15120d] border border-[#c9a14a]/25 text-xs text-[#f2ece1] focus:outline-none focus:border-[#e6c678]"
                  >
                    <option value="">Padrão do sistema</option>
                    {micDevices.map((d) => (
                      <option key={d.deviceId} value={d.deviceId}>
                        {d.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                  <label className="flex items-center gap-2 px-3 py-2 border border-[#c9a14a]/20 bg-[#14110d] text-[#d6cec0] cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={settings.noiseSuppression}
                      onChange={(e) =>
                        onChange({ ...settings, noiseSuppression: e.target.checked })
                      }
                      className="accent-[#c9a14a] w-3.5 h-3.5"
                    />
                    <span className="truncate">Supressão ruído</span>
                  </label>
                  <label className="flex items-center gap-2 px-3 py-2 border border-[#c9a14a]/20 bg-[#14110d] text-[#d6cec0] cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={settings.echoCancellation}
                      onChange={(e) =>
                        onChange({ ...settings, echoCancellation: e.target.checked })
                      }
                      className="accent-[#c9a14a] w-3.5 h-3.5"
                    />
                    <span className="truncate">Cancel. de eco</span>
                  </label>
                  <label className="flex items-center gap-2 px-3 py-2 border border-[#c9a14a]/20 bg-[#14110d] text-[#d6cec0] cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={settings.autoGainControl}
                      onChange={(e) =>
                        onChange({ ...settings, autoGainControl: e.target.checked })
                      }
                      className="accent-[#c9a14a] w-3.5 h-3.5"
                    />
                    <span className="truncate">Ganho autom.</span>
                  </label>
                </div>
              </div>

              <div className="pt-1 flex justify-end">
                <button
                  type="button"
                  onClick={() =>
                    onChange({ ...DEFAULT_STREAM_SETTINGS, title: settings.title })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-[#c9a14a]/25 text-[11px] text-[#bfb5a5] hover:text-[#e6c678] hover:border-[#c9a14a]/50 transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  Restaurar padrão Discord
                </button>
              </div>
            </>
          )}

          <p className="text-[11px] leading-relaxed text-[#9c9282] bg-[#13100b] border border-[#c9a14a]/16 px-3 py-2">
            Suas preferências ficam salvas automaticamente neste navegador. A transmissão é distribuída pelo servidor central da guilda, funcionando entre qualquer rede ou operadora.
          </p>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-[#c9a14a]/20 bg-[#13100b] flex flex-wrap items-center justify-between gap-2.5 shrink-0">
          <span className="text-[11px] text-[#a69c8c] tabular-nums">
            {settings.resolution === 'auto' ? 'Auto' : settings.resolution} · {settings.fps} FPS ·{' '}
            {settings.codec.toUpperCase()} · ~{bitrateMbps} Mbps
          </span>
          <div className="flex items-center gap-2">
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
    </div>
  );
}
