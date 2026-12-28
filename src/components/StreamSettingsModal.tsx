import { AnimatePresence, motion } from 'framer-motion';
import { Headphones, Mic, MonitorUp, Sliders, Volume2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  type AudioSettings,
  type StreamFps,
  type StreamProfile,
  type StreamResolution,
  type StreamSettings,
} from '../lib/voiceRooms';

interface StreamSettingsModalProps {
  open: boolean;
  mode: 'stream' | 'audio';
  streamSettings: StreamSettings;
  audioSettings: AudioSettings;
  onClose: () => void;
  onChangeStreamSettings: (next: StreamSettings) => void;
  onChangeAudioSettings: (next: AudioSettings) => void;
  onStartStream?: (settings: StreamSettings) => void;
}

const RESOLUTIONS: { id: StreamResolution; label: string; hint: string }[] = [
  { id: '480p', label: '480p', hint: 'Econômico' },
  { id: '720p', label: '720p', hint: 'HD' },
  { id: '1080p', label: '1080p', hint: 'Full HD' },
  { id: '1440p', label: '1440p', hint: 'Ultra HD' },
  { id: 'source', label: 'Fonte', hint: 'Nativo' },
];

const FPS_OPTIONS: StreamFps[] = [15, 30, 60];

export function StreamSettingsModal({
  open,
  mode,
  streamSettings,
  audioSettings,
  onClose,
  onChangeStreamSettings,
  onChangeAudioSettings,
  onStartStream,
}: StreamSettingsModalProps) {
  const [activeTab, setActiveTab] = useState<'stream' | 'audio'>(mode);
  const [inputs, setInputs] = useState<MediaDeviceInfo[]>([]);
  const [outputs, setOutputs] = useState<MediaDeviceInfo[]>([]);

  useEffect(() => {
    if (open) {
      setActiveTab(mode);
      if (navigator.mediaDevices?.enumerateDevices) {
        void navigator.mediaDevices
          .enumerateDevices()
          .then((list) => {
            setInputs(list.filter((d) => d.kind === 'audioinput'));
            setOutputs(list.filter((d) => d.kind === 'audiooutput'));
          })
          .catch(() => {});
      }
    }
  }, [open, mode]);

  const setRes = (resolution: StreamResolution) =>
    onChangeStreamSettings({ ...streamSettings, resolution });
  const setFps = (fps: StreamFps) => onChangeStreamSettings({ ...streamSettings, fps });
  const setProfile = (profile: StreamProfile) =>
    onChangeStreamSettings({ ...streamSettings, profile });

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 6 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="w-full max-w-[500px] bg-[#1e1f22] border border-[#c9a14a]/30 rounded-lg shadow-2xl overflow-hidden text-[#f2ece1]"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="px-5 py-4 bg-[#17181b] border-b border-white/10 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                {activeTab === 'stream' ? (
                  <MonitorUp className="w-5 h-5 text-[#e6c678]" />
                ) : (
                  <Sliders className="w-5 h-5 text-[#e6c678]" />
                )}
                <div>
                  <h2 className="text-base font-semibold text-[#f2ece1]">
                    {activeTab === 'stream'
                      ? 'Transmitir sua tela'
                      : 'Configurações de Áudio e Voz'}
                  </h2>
                  <p className="text-[11px] text-[#9c9282]">
                    Ajustes no estilo Discord Web para a Guilda Durin
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 text-[#a69c8c] hover:text-[#f2ece1] rounded cursor-pointer"
                aria-label="Fechar"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Tabs */}
            <div className="px-5 pt-3 flex gap-2 border-b border-white/8 bg-[#1a1b1e]">
              <button
                type="button"
                onClick={() => setActiveTab('stream')}
                className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors cursor-pointer ${
                  activeTab === 'stream'
                    ? 'border-[#e6c678] text-[#e6c678]'
                    : 'border-transparent text-[#a69c8c] hover:text-[#f2ece1]'
                }`}
              >
                Transmissão de Tela
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('audio')}
                className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors cursor-pointer ${
                  activeTab === 'audio'
                    ? 'border-[#e6c678] text-[#e6c678]'
                    : 'border-transparent text-[#a69c8c] hover:text-[#f2ece1]'
                }`}
              >
                Voz e Dispositivos
              </button>
            </div>

            {/* Body */}
            <div className="p-5 space-y-5 max-h-[65vh] overflow-y-auto">
              {activeTab === 'stream' ? (
                <>
                  {/* Profile selector */}
                  <div className="space-y-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-[#b5bac1]">
                      Prioridade de transmissão
                    </p>
                    <div className="grid grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        onClick={() => setProfile('motion')}
                        className={`p-3 rounded-md border text-left transition-colors cursor-pointer ${
                          streamSettings.profile === 'motion'
                            ? 'bg-[#c9a14a]/16 border-[#e6c678] text-[#f2ece1]'
                            : 'bg-[#141517] border-white/10 text-[#b5bac1] hover:border-white/25'
                        }`}
                      >
                        <p className="text-xs font-semibold">Vídeo mais suave</p>
                        <p className="text-[11px] text-[#9c9282] mt-0.5">
                          Ideal para BDO, Node War e gameplay
                        </p>
                      </button>
                      <button
                        type="button"
                        onClick={() => setProfile('detail')}
                        className={`p-3 rounded-md border text-left transition-colors cursor-pointer ${
                          streamSettings.profile === 'detail'
                            ? 'bg-[#c9a14a]/16 border-[#e6c678] text-[#f2ece1]'
                            : 'bg-[#141517] border-white/10 text-[#b5bac1] hover:border-white/25'
                        }`}
                      >
                        <p className="text-xs font-semibold">Texto mais nítido</p>
                        <p className="text-[11px] text-[#9c9282] mt-0.5">
                          Ideal para builds, mapas e planilhas
                        </p>
                      </button>
                    </div>
                  </div>

                  {/* Resolution */}
                  <div className="space-y-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-[#b5bac1]">
                      Resolução
                    </p>
                    <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                      {RESOLUTIONS.map((opt) => {
                        const active = streamSettings.resolution === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setRes(opt.id)}
                            className={`py-2 px-1.5 rounded-md border text-center transition-colors cursor-pointer ${
                              active
                                ? 'bg-[#c9a14a] text-[#090807] border-[#e6c678] font-semibold'
                                : 'bg-[#141517] text-[#cfc6b6] border-white/10 hover:border-white/25'
                            }`}
                          >
                            <span className="block text-xs">{opt.label}</span>
                            <span
                              className={`block text-[10px] ${
                                active ? 'text-[#090807]/75' : 'text-[#8e9297]'
                              }`}
                            >
                              {opt.hint}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Frame rate */}
                  <div className="space-y-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-[#b5bac1]">
                      Taxa de quadros (FPS)
                    </p>
                    <div className="grid grid-cols-3 gap-2">
                      {FPS_OPTIONS.map((fps) => {
                        const active = streamSettings.fps === fps;
                        return (
                          <button
                            key={fps}
                            type="button"
                            onClick={() => setFps(fps)}
                            className={`py-2 rounded-md border text-xs font-medium transition-colors cursor-pointer ${
                              active
                                ? 'bg-[#c9a14a] text-[#090807] border-[#e6c678] font-semibold'
                                : 'bg-[#141517] text-[#cfc6b6] border-white/10 hover:border-white/25'
                            }`}
                          >
                            {fps} fps
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* System Audio */}
                  <label className="flex items-center justify-between gap-3 p-3 rounded-md bg-[#141517] border border-white/10 cursor-pointer">
                    <div className="flex items-center gap-2.5">
                      <Volume2 className="w-4 h-4 text-[#e6c678]" />
                      <div>
                        <p className="text-xs font-medium text-[#f2ece1]">
                          Compartilhar áudio da aba ou sistema
                        </p>
                        <p className="text-[11px] text-[#8e9297]">
                          Requer marcar &ldquo;Compartilhar áudio&rdquo; na janela do navegador
                        </p>
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={streamSettings.includeAudio}
                      onChange={(e) =>
                        onChangeStreamSettings({
                          ...streamSettings,
                          includeAudio: e.target.checked,
                        })
                      }
                      className="w-4 h-4 accent-[#c9a14a]"
                    />
                  </label>
                </>
              ) : (
                <>
                  {/* Microphone selector */}
                  <div className="space-y-1.5">
                    <label className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#b5bac1]">
                      <Mic className="w-3.5 h-3.5 text-[#e6c678]" />
                      Dispositivo de entrada (Microfone)
                    </label>
                    <select
                      value={audioSettings.inputDeviceId}
                      onChange={(e) =>
                        onChangeAudioSettings({
                          ...audioSettings,
                          inputDeviceId: e.target.value,
                        })
                      }
                      className="w-full px-3 py-2 rounded-md bg-[#141517] border border-white/12 text-xs text-[#f2ece1]"
                    >
                      <option value="">Padrão do sistema</option>
                      {inputs.map((dev, i) => (
                        <option key={dev.deviceId || i} value={dev.deviceId}>
                          {dev.label || `Microfone ${i + 1}`}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Speaker selector */}
                  <div className="space-y-1.5">
                    <label className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#b5bac1]">
                      <Headphones className="w-3.5 h-3.5 text-[#e6c678]" />
                      Dispositivo de saída (Fones / Caixas)
                    </label>
                    <select
                      value={audioSettings.outputDeviceId}
                      onChange={(e) =>
                        onChangeAudioSettings({
                          ...audioSettings,
                          outputDeviceId: e.target.value,
                        })
                      }
                      className="w-full px-3 py-2 rounded-md bg-[#141517] border border-white/12 text-xs text-[#f2ece1]"
                    >
                      <option value="">Padrão do sistema</option>
                      {outputs.map((dev, i) => (
                        <option key={dev.deviceId || i} value={dev.deviceId}>
                          {dev.label || `Saída de áudio ${i + 1}`}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Processing toggles */}
                  <div className="space-y-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-[#b5bac1]">
                      Processamento de voz
                    </p>
                    {(
                      [
                        [
                          'echoCancellation',
                          'Cancelamento de eco',
                          'Evita retorno de áudio quando sem fone',
                        ],
                        [
                          'noiseSuppression',
                          'Supressão de ruído',
                          'Reduz teclado, ventoinha e ruído ambiente',
                        ],
                        [
                          'autoGainControl',
                          'Controle automático de ganho',
                          'Mantém o volume da voz equilibrado',
                        ],
                      ] as const
                    ).map(([key, title, desc]) => (
                      <label
                        key={key}
                        className="flex items-center justify-between gap-3 p-2.5 rounded-md bg-[#141517] border border-white/10 cursor-pointer"
                      >
                        <div>
                          <p className="text-xs font-medium text-[#f2ece1]">{title}</p>
                          <p className="text-[11px] text-[#8e9297]">{desc}</p>
                        </div>
                        <input
                          type="checkbox"
                          checked={audioSettings[key]}
                          onChange={(e) =>
                            onChangeAudioSettings({
                              ...audioSettings,
                              [key]: e.target.checked,
                            })
                          }
                          className="w-4 h-4 accent-[#c9a14a]"
                        />
                      </label>
                    ))}
                  </div>
                </>
              )}
            </div>

            {/* Footer */}
            <div className="px-5 py-3.5 bg-[#17181b] border-t border-white/10 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs text-[#b5bac1] hover:text-[#f2ece1] rounded cursor-pointer"
              >
                Fechar
              </button>
              {activeTab === 'stream' && onStartStream && (
                <button
                  type="button"
                  onClick={() => onStartStream(streamSettings)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded bg-[#c9a14a] text-[#090807] text-xs font-semibold hover:bg-[#e6c678] transition-colors cursor-pointer"
                >
                  <MonitorUp className="w-3.5 h-3.5" />
                  Iniciar transmissão
                </button>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
