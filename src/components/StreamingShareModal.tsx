import { AlertTriangle, MonitorUp, Sparkles, Volume2, X } from 'lucide-react';
import { useState } from 'react';
import {
  RESOLUTION_PRESETS,
  type StreamContentMode,
  type StreamShareOptions,
} from '../lib/streamingTypes';

interface StreamingShareModalProps {
  open: boolean;
  channelName: string;
  channelMaxBitrateKbps: number;
  initialOptions: StreamShareOptions;
  onClose: () => void;
  onStart: (options: StreamShareOptions) => void;
}

export function StreamingShareModal({
  open,
  channelName,
  channelMaxBitrateKbps,
  initialOptions,
  onClose,
  onStart,
}: StreamingShareModalProps) {
  const [title, setTitle] = useState(initialOptions.title);
  const [resolution, setResolution] = useState<480 | 720 | 1080>(initialOptions.resolution);
  const [fps, setFps] = useState<30 | 60>(initialOptions.fps);
  const [withAudio, setWithAudio] = useState<boolean>(initialOptions.withAudio);
  const [contentMode, setContentMode] = useState<StreamContentMode>(initialOptions.contentMode);

  if (!open) return null;

  const isLinuxOrMac =
    typeof navigator !== 'undefined' &&
    /Linux|Macintosh|Mac OS X/i.test(navigator.userAgent);

  const selectedBitrateKbps = Math.min(
    Math.round(RESOLUTION_PRESETS[resolution].bitrateBps / 1000),
    channelMaxBitrateKbps
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Go Live — Configurar Transmissão"
    >
      <div className="w-full max-w-md bg-[#12100d] border border-[#c9a14a]/35 rounded-sm shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#c9a14a]/20 bg-[#0d0b09]">
          <div className="flex items-center gap-2">
            <MonitorUp className="w-4 h-4 text-[#e6c678]" />
            <h3 className="font-display text-sm tracking-[0.12em] text-[#f2ece1]">
              Go Live — {channelName}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-[#9c9282] hover:text-[#f2ece1] cursor-pointer p-1"
            aria-label="Fechar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          <label className="block space-y-1">
            <span className="text-xs font-medium text-[#cfc6b6] uppercase tracking-wider">
              Título da Live (opcional)
            </span>
            <input
              type="text"
              maxLength={60}
              placeholder="ex: Node War Calpheon • Grind Gyfin"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-[#090807] border border-[#c9a14a]/25 focus:border-[#e6c678] outline-none text-[#f2ece1] rounded-sm"
            />
          </label>

          {/* Resolution */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#cfc6b6] uppercase tracking-wider">
                Resolução
              </span>
              <span className="text-[11px] text-[#e6c678]">
                Teto do canal: {channelMaxBitrateKbps} kbps
              </span>
            </div>
            <div className="space-y-1.5">
              {([480, 720, 1080] as const).map((res) => {
                const preset = RESOLUTION_PRESETS[res];
                const effective = Math.min(Math.round(preset.bitrateBps / 1000), channelMaxBitrateKbps);
                const active = resolution === res;
                return (
                  <button
                    key={res}
                    type="button"
                    onClick={() => setResolution(res)}
                    className={`w-full text-left px-3 py-2.5 rounded-sm border transition-colors cursor-pointer flex items-center justify-between ${
                      active
                        ? 'bg-[#c9a14a]/18 border-[#e6c678] text-[#f2ece1]'
                        : 'bg-[#090807] border-[#c9a14a]/18 text-[#a69c8c] hover:border-[#c9a14a]/40 hover:text-[#f2ece1]'
                    }`}
                  >
                    <div>
                      <p className="text-sm font-medium">{preset.label}</p>
                      <p className="text-[11px] text-[#9c9282]">{preset.hint}</p>
                    </div>
                    <span className="text-xs font-mono text-[#e6c678] shrink-0">
                      {effective} kbps
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* FPS & Content Preset */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <span className="text-xs font-medium text-[#cfc6b6] uppercase tracking-wider block">
                Taxa de Quadros
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                {([30, 60] as const).map((value) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setFps(value)}
                    className={`py-2 px-2 rounded-sm border text-xs font-medium cursor-pointer transition-colors ${
                      fps === value
                        ? 'bg-[#c9a14a]/20 border-[#e6c678] text-[#f2ece1]'
                        : 'bg-[#090807] border-[#c9a14a]/18 text-[#a69c8c] hover:text-[#f2ece1]'
                    }`}
                  >
                    {value} FPS
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <span className="text-xs font-medium text-[#cfc6b6] uppercase tracking-wider block">
                Prioridade
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setContentMode('detail')}
                  className={`py-2 px-2 rounded-sm border text-[11px] font-medium cursor-pointer transition-colors ${
                    contentMode === 'detail'
                      ? 'bg-[#c9a14a]/20 border-[#e6c678] text-[#f2ece1]'
                      : 'bg-[#090807] border-[#c9a14a]/18 text-[#a69c8c] hover:text-[#f2ece1]'
                  }`}
                >
                  Nitidez
                </button>
                <button
                  type="button"
                  onClick={() => setContentMode('motion')}
                  className={`py-2 px-2 rounded-sm border text-[11px] font-medium cursor-pointer transition-colors ${
                    contentMode === 'motion'
                      ? 'bg-[#c9a14a]/20 border-[#e6c678] text-[#f2ece1]'
                      : 'bg-[#090807] border-[#c9a14a]/18 text-[#a69c8c] hover:text-[#f2ece1]'
                  }`}
                >
                  Fluidez
                </button>
              </div>
            </div>
          </div>

          {/* Audio */}
          <div className="space-y-2">
            <label className="flex items-start gap-2.5 p-3 rounded-sm border border-[#c9a14a]/20 bg-[#090807] cursor-pointer">
              <input
                type="checkbox"
                checked={withAudio}
                onChange={(e) => setWithAudio(e.target.checked)}
                className="mt-0.5 accent-[#c9a14a]"
              />
              <div className="flex-1">
                <span className="text-xs font-medium text-[#f2ece1] inline-flex items-center gap-1.5">
                  <Volume2 className="w-3.5 h-3.5 text-[#e6c678]" />
                  Compartilhar áudio da aba ou sistema (Opus estéreo 128 kbps)
                </span>
                <p className="text-[11px] text-[#9c9282] mt-0.5">
                  No seletor do navegador, marque também “Compartilhar áudio”.
                </p>
              </div>
            </label>
            {isLinuxOrMac && withAudio && (
              <div className="flex items-start gap-2 px-3 py-2 text-[11px] text-amber-200 bg-amber-950/35 border border-amber-500/30 rounded-sm">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>
                  Aviso Linux/macOS: navegadores normalmente capturam áudio apenas ao selecionar uma{' '}
                  <strong>Aba</strong> no Chrome/Edge (não janela inteira).
                </span>
              </div>
            )}
          </div>

          <div className="text-[11px] text-[#9c9282] bg-[#0d0b09] border border-[#c9a14a]/12 px-3 py-2 rounded-sm flex items-center gap-2">
            <Sparkles className="w-3.5 h-3.5 text-[#e6c678] shrink-0" />
            <span>
              Codec <strong className="text-[#e6c678]">H.264</strong> (fallback VP8/VP9) • P2P até{' '}
              <strong className="text-[#f2ece1]">{selectedBitrateKbps} kbps</strong>.
            </span>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#c9a14a]/15">
            <button type="button" onClick={onClose} className="px-4 py-2 text-xs text-[#cfc6b6] hover:text-[#f2ece1] cursor-pointer">
              Cancelar
            </button>
            <button
              type="button"
              onClick={() => onStart({ title, resolution, fps, withAudio, contentMode })}
              className="px-5 py-2 text-xs font-semibold bg-[#c9a14a] hover:bg-[#dfb963] text-[#090807] rounded-sm cursor-pointer inline-flex items-center gap-1.5"
            >
              <MonitorUp className="w-3.5 h-3.5" />
              Iniciar Go Live
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
