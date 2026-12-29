import { Mic, SlidersHorizontal, Video, Volume2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { AudioVideoSettings } from '../lib/streamingTypes';

interface StreamingAvSettingsModalProps {
  open: boolean;
  settings: AudioVideoSettings;
  micLevel: number;
  onClose: () => void;
  onApply: (next: AudioVideoSettings) => void;
}

export function StreamingAvSettingsModal({
  open,
  settings,
  micLevel,
  onClose,
  onApply,
}: StreamingAvSettingsModalProps) {
  const [draft, setDraft] = useState<AudioVideoSettings>(settings);
  const [mics, setMics] = useState<MediaDeviceInfo[]>([]);
  const [cams, setCams] = useState<MediaDeviceInfo[]>([]);
  const [speakers, setSpeakers] = useState<MediaDeviceInfo[]>([]);

  useEffect(() => {
    if (!open) return;
    setDraft(settings);
    const loadDevices = async () => {
      try {
        const list = await navigator.mediaDevices.enumerateDevices();
        setMics(list.filter((d) => d.kind === 'audioinput'));
        setCams(list.filter((d) => d.kind === 'videoinput'));
        setSpeakers(list.filter((d) => d.kind === 'audiooutput'));
      } catch {
        // Ignore enumerateDevices errors
      }
    };
    void loadDevices();
  }, [open, settings]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Configurações de Voz e Vídeo"
    >
      <div className="w-full max-w-md bg-[#12100d] border border-[#c9a14a]/35 rounded-sm shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#c9a14a]/20 bg-[#0d0b09]">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="w-4 h-4 text-[#e6c678]" />
            <h3 className="font-display text-sm tracking-[0.12em] text-[#f2ece1]">
              Voz &amp; Vídeo
            </h3>
          </div>
          <button type="button" onClick={onClose} className="text-[#9c9282] hover:text-[#f2ece1] cursor-pointer p-1" aria-label="Fechar">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <label className="block space-y-1">
            <span className="text-xs text-[#cfc6b6] inline-flex items-center gap-1.5">
              <Mic className="w-3.5 h-3.5 text-[#e6c678]" /> Microfone
            </span>
            <select
              value={draft.micDeviceId}
              onChange={(e) => setDraft((p) => ({ ...p, micDeviceId: e.target.value }))}
              className="w-full px-3 py-2 text-xs bg-[#090807] border border-[#c9a14a]/25 text-[#f2ece1] rounded-sm outline-none"
            >
              <option value="">Padrão do sistema</option>
              {mics.map((d, i) => (
                <option key={d.deviceId || i} value={d.deviceId}>
                  {d.label || `Microfone ${i + 1}`}
                </option>
              ))}
            </select>
          </label>

          {/* Live mic level meter */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] text-[#9c9282]">
              <span>Teste de entrada do microfone</span>
              <span className="font-mono text-[#e6c678]">{micLevel}%</span>
            </div>
            <div className="h-2 bg-[#090807] border border-[#c9a14a]/20 rounded-sm overflow-hidden">
              <div
                className={`h-full transition-all duration-75 ${
                  micLevel > draft.speakingThreshold * 2.2 ? 'bg-emerald-400' : 'bg-[#c9a14a]/60'
                }`}
                style={{ width: `${Math.min(100, micLevel)}%` }}
              />
            </div>
          </div>

          <label className="block space-y-1">
            <div className="flex items-center justify-between text-xs text-[#cfc6b6]">
              <span>Sensibilidade de detecção de fala</span>
              <span className="font-mono text-[#e6c678]">{draft.speakingThreshold}</span>
            </div>
            <input
              type="range"
              min={8}
              max={60}
              value={draft.speakingThreshold}
              onChange={(e) => setDraft((p) => ({ ...p, speakingThreshold: Number(e.target.value) }))}
              className="w-full accent-[#c9a14a] cursor-pointer"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-xs text-[#cfc6b6] inline-flex items-center gap-1.5">
              <Video className="w-3.5 h-3.5 text-[#e6c678]" /> Câmera
            </span>
            <select
              value={draft.cameraDeviceId}
              onChange={(e) => setDraft((p) => ({ ...p, cameraDeviceId: e.target.value }))}
              className="w-full px-3 py-2 text-xs bg-[#090807] border border-[#c9a14a]/25 text-[#f2ece1] rounded-sm outline-none"
            >
              <option value="">Padrão do sistema</option>
              {cams.map((d, i) => (
                <option key={d.deviceId || i} value={d.deviceId}>
                  {d.label || `Câmera ${i + 1}`}
                </option>
              ))}
            </select>
          </label>

          {speakers.length > 0 && (
            <label className="block space-y-1">
              <span className="text-xs text-[#cfc6b6] inline-flex items-center gap-1.5">
                <Volume2 className="w-3.5 h-3.5 text-[#e6c678]" /> Saída de Áudio
              </span>
              <select
                value={draft.speakerDeviceId}
                onChange={(e) => setDraft((p) => ({ ...p, speakerDeviceId: e.target.value }))}
                className="w-full px-3 py-2 text-xs bg-[#090807] border border-[#c9a14a]/25 text-[#f2ece1] rounded-sm outline-none"
              >
                <option value="">Padrão do sistema</option>
                {speakers.map((d, i) => (
                  <option key={d.deviceId || i} value={d.deviceId}>
                    {d.label || `Alto-falante ${i + 1}`}
                  </option>
                ))}
              </select>
            </label>
          )}

          <div className="space-y-2 pt-1 border-t border-[#c9a14a]/15">
            <label className="flex items-center justify-between text-xs text-[#cfc6b6] cursor-pointer">
              <span>Cancelamento de eco</span>
              <input
                type="checkbox"
                checked={draft.echoCancellation}
                onChange={(e) => setDraft((p) => ({ ...p, echoCancellation: e.target.checked }))}
                className="accent-[#c9a14a]"
              />
            </label>
            <label className="flex items-center justify-between text-xs text-[#cfc6b6] cursor-pointer">
              <span>Supressão de ruído</span>
              <input
                type="checkbox"
                checked={draft.noiseSuppression}
                onChange={(e) => setDraft((p) => ({ ...p, noiseSuppression: e.target.checked }))}
                className="accent-[#c9a14a]"
              />
            </label>
            <label className="flex items-center justify-between text-xs text-[#cfc6b6] cursor-pointer">
              <span>Controle automático de ganho (AGC)</span>
              <input
                type="checkbox"
                checked={draft.autoGainControl}
                onChange={(e) => setDraft((p) => ({ ...p, autoGainControl: e.target.checked }))}
                className="accent-[#c9a14a]"
              />
            </label>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#c9a14a]/15">
            <button type="button" onClick={onClose} className="px-4 py-2 text-xs text-[#cfc6b6] hover:text-[#f2ece1] cursor-pointer">
              Fechar
            </button>
            <button
              type="button"
              onClick={() => {
                onApply(draft);
                onClose();
              }}
              className="px-5 py-2 text-xs font-semibold bg-[#c9a14a] hover:bg-[#dfb963] text-[#090807] rounded-sm cursor-pointer"
            >
              Aplicar Dispositivos
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
