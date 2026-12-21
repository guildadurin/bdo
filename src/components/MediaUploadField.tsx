import { Image as ImageIcon, Loader2, RotateCcw, Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useSiteContent } from '../contexts/SiteContentContext';
import { audioEngine } from '../lib/audio';
import { IMAGE_PRESETS } from '../lib/guildData';
import {
  formatBytes,
  isMediaRef,
  makeMediaRef,
  uploadSiteMedia,
  type SiteMediaRecord,
  type UploadProfile,
} from '../lib/mediaUpload';

interface MediaUploadFieldProps {
  label: string;
  slotId: string;
  value: string;
  defaultUrl: string;
  profile: UploadProfile;
  userUid: string;
  onChange: (nextValue: string) => void;
  onUploaded?: (record: SiteMediaRecord, mediaRef: string) => Promise<void> | void;
  circular?: boolean;
  helper?: string;
}

export function MediaUploadField({
  label,
  slotId,
  value,
  defaultUrl,
  profile,
  userUid,
  onChange,
  onUploaded,
  circular = false,
  helper,
}: MediaUploadFieldProps) {
  const { resolveUrl, registerUploadedMedia } = useSiteContent();
  const [imgFailed, setImgFailed] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [lastMeta, setLastMeta] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const previewSrc = resolveUrl(value, defaultUrl);

  useEffect(() => {
    setImgFailed(false);
  }, [previewSrc]);

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setUploadError(null);
    setLastMeta(null);
    setUploading(true);
    try {
      const record = await uploadSiteMedia({
        slotId,
        file,
        uid: userUid,
        profile,
      });
      registerUploadedMedia(record);
      const ref = makeMediaRef(record.id);
      onChange(ref);
      setLastMeta(
        `${record.mimeType.replace('image/', '').toUpperCase()} · ${formatBytes(record.sizeBytes)} · ${record.width}×${record.height}px`
      );
      if (onUploaded) {
        await onUploaded(record, ref);
      } else {
        audioEngine.playSfx('confirm');
      }
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : 'Não foi possível enviar a imagem.'
      );
    } finally {
      setUploading(false);
    }
  };

  const hasCustomUpload = isMediaRef(value);

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        void handleFile(e.dataTransfer.files?.[0]);
      }}
      className={`p-4 border transition-colors bg-[#0d0b09] space-y-3 ${
        dragging ? 'border-[#e6c678] bg-[#19150f]' : 'border-[#c9a14a]/22'
      }`}
    >
      <div className="flex flex-col sm:flex-row gap-4 items-start">
        <div
          className={`shrink-0 overflow-hidden border border-[#c9a14a]/35 bg-[#15120e] flex items-center justify-center relative ${
            circular ? 'w-24 h-24 rounded-full' : 'w-full sm:w-48 aspect-[16/9]'
          }`}
        >
          {previewSrc && !imgFailed ? (
            <img
              src={previewSrc}
              alt={label}
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="w-full h-full object-cover"
            />
          ) : (
            <ImageIcon className="w-6 h-6 text-[#847a6b]" />
          )}
          {uploading && (
            <div className="absolute inset-0 bg-black/70 flex items-center justify-center">
              <Loader2 className="w-6 h-6 text-[#e6c678] animate-spin" />
            </div>
          )}
        </div>

        <div className="flex-1 w-full space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="text-xs font-medium text-[#c9a14a]">{label}</label>
            {hasCustomUpload && (
              <span className="text-[11px] font-mono text-[#e6c678]">Upload salvo</span>
            )}
          </div>

          <input
            ref={inputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              void handleFile(file);
            }}
          />

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={uploading}
              onClick={() => inputRef.current?.click()}
              className="inline-flex items-center gap-2 px-4 py-2 bg-[#c9a14a] text-[#090807] text-xs font-semibold hover:bg-[#e6c678] transition-colors cursor-pointer disabled:opacity-50"
            >
              {uploading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Upload className="w-3.5 h-3.5" />
              )}
              {uploading ? 'Otimizando e enviando...' : 'Fazer upload de imagem'}
            </button>

            {value !== defaultUrl && (
              <button
                type="button"
                disabled={uploading}
                onClick={() => {
                  audioEngine.playSfx('click');
                  setLastMeta(null);
                  onChange(defaultUrl);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 border border-[#c9a14a]/28 text-xs text-[#cfc6b6] hover:text-[#f2ece1] cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Restaurar padrão
              </button>
            )}
          </div>

          <p className="text-[11px] text-[#8e8474]">
            Arraste um arquivo aqui ou clique em “Fazer upload de imagem” (PNG, JPG ou WebP — otimização automática).
          </p>

          {lastMeta && (
            <p className="text-[11px] font-mono text-[#e6c678]">
              Enviado com sucesso: {lastMeta}
            </p>
          )}
          {uploadError && <p className="text-xs text-[#f09a9a]">{uploadError}</p>}

          <div className="pt-1 space-y-1.5">
            <input
              type="text"
              maxLength={500}
              value={value}
              onChange={(e) => onChange(e.target.value)}
              placeholder="Ou cole uma URL externa (https://...)"
              className="w-full px-3 py-1.5 bg-[#14110d] border border-[#c9a14a]/22 text-xs text-[#f2ece1]"
            />
            {helper && <p className="text-[11px] text-[#8e8474]">{helper}</p>}
          </div>

          <div className="flex flex-wrap gap-1.5 pt-1">
            {IMAGE_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => {
                  audioEngine.playSfx('click');
                  setLastMeta(null);
                  onChange(preset.url);
                }}
                className={`px-2 py-1 text-[11px] border transition-colors cursor-pointer ${
                  value === preset.url
                    ? 'border-[#c9a14a] bg-[#c9a14a]/15 text-[#e6c678]'
                    : 'border-[#c9a14a]/20 text-[#a69c8c] hover:text-[#f2ece1]'
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
