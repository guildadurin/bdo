import { Check, ImagePlus, Loader2, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { compressProfileImage, saveStreamingProfile } from '../lib/streamingStore';
import {
  STATUS_DOT_CLASSES,
  STATUS_LABELS,
  type StreamingProfile,
  type UserPresenceStatus,
} from '../lib/streamingTypes';

interface StreamingProfileModalProps {
  open: boolean;
  profile: StreamingProfile;
  onClose: () => void;
  onSaved: (updated: StreamingProfile) => void;
}

const ACCENT_PRESETS = [
  '#c9a14a',
  '#e07a3f',
  '#4e9a76',
  '#5a89c7',
  '#9c6bc9',
  '#c95c6c',
];

export function StreamingProfileModal({
  open,
  profile,
  onClose,
  onSaved,
}: StreamingProfileModalProps) {
  const [draft, setDraft] = useState<StreamingProfile>(profile);
  const [uploading, setUploading] = useState<'avatar' | 'banner' | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uploadInfo, setUploadInfo] = useState<string | null>(null);

  const avatarInputRef = useRef<HTMLInputElement | null>(null);
  const bannerInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setDraft(profile);
      setError(null);
      setUploadInfo(null);
    }
  }, [open, profile]);

  if (!open) return null;

  const handleUpload = async (file: File | undefined, kind: 'avatar' | 'banner') => {
    if (!file) return;
    setError(null);
    setUploadInfo(null);
    setUploading(kind);
    try {
      const res = await compressProfileImage(file, kind);
      setDraft((prev) => ({
        ...prev,
        [kind === 'avatar' ? 'avatarUrl' : 'bannerUrl']: res.dataUrl,
      }));
      setUploadInfo(
        `${kind === 'avatar' ? 'Avatar' : 'Banner'} otimizado em WebP: ${res.width}×${res.height}px (${Math.round(
          res.sizeBytes / 1024
        )} KB).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao otimizar imagem.');
    } finally {
      setUploading(null);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const cleaned: StreamingProfile = {
        ...draft,
        displayName: draft.displayName.trim().slice(0, 40) || 'Aventureiro',
        handle: draft.handle.trim().replace(/^@+/, '').slice(0, 32),
        bio: draft.bio.trim().slice(0, 180),
      };
      await saveStreamingProfile(cleaned);
      onSaved(cleaned);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível salvar o perfil.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Editar Perfil da Call"
    >
      <div className="w-full max-w-xl bg-[#12100d] border border-[#c9a14a]/35 rounded-sm shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#c9a14a]/20 bg-[#0d0b09]">
          <h3 className="font-display text-base tracking-[0.12em] text-[#f2ece1]">
            Perfil de Streaming &amp; Call
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="text-[#9c9282] hover:text-[#f2ece1] cursor-pointer p-1"
            aria-label="Fechar modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="overflow-y-auto flex-1">
          {/* Preview Banner & Avatar */}
          <div className="relative h-28 border-b border-[#c9a14a]/15" style={{ backgroundColor: draft.accentColor }}>
            {draft.bannerUrl ? (
              <img
                src={draft.bannerUrl}
                alt="Prévia do banner"
                className="w-full h-full object-cover"
              />
            ) : (
              <div
                className="w-full h-full opacity-45"
                style={{
                  backgroundImage: `linear-gradient(135deg, ${draft.accentColor} 0%, #090807 100%)`,
                }}
              />
            )}
            <div className="absolute right-3 top-3 flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => bannerInputRef.current?.click()}
                disabled={uploading === 'banner'}
                className="px-2.5 py-1 text-[11px] font-medium bg-black/75 hover:bg-black/90 text-[#f2ece1] border border-[#c9a14a]/30 rounded-sm cursor-pointer inline-flex items-center gap-1"
              >
                {uploading === 'banner' ? <Loader2 className="w-3 h-3 animate-spin" /> : <ImagePlus className="w-3 h-3" />}
                Banner
              </button>
              {draft.bannerUrl && (
                <button
                  type="button"
                  onClick={() => setDraft((p) => ({ ...p, bannerUrl: '' }))}
                  className="p-1 bg-black/75 hover:bg-rose-900/80 text-[#f2ece1] border border-white/15 rounded-sm cursor-pointer"
                  aria-label="Remover banner"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              )}
            </div>

            <div className="absolute left-5 -bottom-9 flex items-end gap-3">
              <div className="relative w-20 h-20 rounded-full border-4 border-[#12100d] bg-[#1e1914] overflow-hidden flex items-center justify-center shadow-lg">
                {draft.avatarUrl ? (
                  <img src={draft.avatarUrl} alt="Prévia do avatar" className="w-full h-full object-cover" />
                ) : (
                  <span className="font-display text-2xl text-[#e6c678]">
                    {(draft.displayName || 'A').slice(0, 1).toUpperCase()}
                  </span>
                )}
                <span
                  className={`absolute right-1 bottom-1 w-3.5 h-3.5 rounded-full border-2 border-[#12100d] ${STATUS_DOT_CLASSES[draft.status]}`}
                />
              </div>
              <div className="pb-1 flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => avatarInputRef.current?.click()}
                  disabled={uploading === 'avatar'}
                  className="px-2.5 py-1 text-[11px] bg-[#1d1813] hover:bg-[#2a221b] text-[#e6c678] border border-[#c9a14a]/35 rounded-sm cursor-pointer inline-flex items-center gap-1"
                >
                  {uploading === 'avatar' ? <Loader2 className="w-3 h-3 animate-spin" /> : <ImagePlus className="w-3 h-3" />}
                  Trocar Avatar
                </button>
                {draft.avatarUrl && (
                  <button
                    type="button"
                    onClick={() => setDraft((p) => ({ ...p, avatarUrl: '' }))}
                    className="p-1 text-[#9c9282] hover:text-rose-400 cursor-pointer"
                    aria-label="Remover avatar"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          </div>

          <input
            ref={avatarInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(e) => {
              void handleUpload(e.target.files?.[0], 'avatar');
              e.target.value = '';
            }}
          />
          <input
            ref={bannerInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(e) => {
              void handleUpload(e.target.files?.[0], 'banner');
              e.target.value = '';
            }}
          />

          <div className="px-5 pt-12 pb-5 space-y-4">
            <p className="text-[11px] text-[#9c9282]">
              Uploads são comprimidos automaticamente no navegador (WebP, avatar máx. 256×256px) para manter o plano gratuito leve.
            </p>

            {uploadInfo && (
              <p className="text-xs text-emerald-300 bg-emerald-950/40 border border-emerald-500/30 px-3 py-2 rounded-sm">
                {uploadInfo}
              </p>
            )}
            {error && (
              <p className="text-xs text-rose-300 bg-rose-950/45 border border-rose-500/35 px-3 py-2 rounded-sm">
                {error}
              </p>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-xs text-[#cfc6b6]">Nome de Exibição</span>
                <input
                  type="text"
                  maxLength={40}
                  required
                  value={draft.displayName}
                  onChange={(e) => setDraft((p) => ({ ...p, displayName: e.target.value }))}
                  className="w-full px-3 py-2 text-sm bg-[#090807] border border-[#c9a14a]/25 focus:border-[#e6c678] outline-none text-[#f2ece1] rounded-sm"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs text-[#cfc6b6]">Handle / Tag (opcional)</span>
                <input
                  type="text"
                  maxLength={32}
                  placeholder="ex: FamíliaDurin"
                  value={draft.handle}
                  onChange={(e) => setDraft((p) => ({ ...p, handle: e.target.value }))}
                  className="w-full px-3 py-2 text-sm bg-[#090807] border border-[#c9a14a]/25 focus:border-[#e6c678] outline-none text-[#f2ece1] rounded-sm"
                />
              </label>
            </div>

            <label className="block space-y-1">
              <span className="text-xs text-[#cfc6b6]">Bio Curta</span>
              <textarea
                rows={2}
                maxLength={180}
                placeholder="Sua classe principal, objetivo ou recado na call..."
                value={draft.bio}
                onChange={(e) => setDraft((p) => ({ ...p, bio: e.target.value }))}
                className="w-full px-3 py-2 text-sm bg-[#090807] border border-[#c9a14a]/25 focus:border-[#e6c678] outline-none text-[#f2ece1] rounded-sm resize-none"
              />
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <span className="text-xs text-[#cfc6b6] block">Status</span>
                <div className="grid grid-cols-2 gap-1.5">
                  {(['online', 'em-raid', 'ocupado', 'ausente'] as UserPresenceStatus[]).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setDraft((p) => ({ ...p, status: st }))}
                      className={`px-2.5 py-1.5 text-xs rounded-sm border flex items-center gap-2 cursor-pointer transition-colors ${
                        draft.status === st
                          ? 'bg-[#c9a14a]/20 border-[#e6c678] text-[#f2ece1]'
                          : 'bg-[#090807] border-[#c9a14a]/18 text-[#a69c8c] hover:text-[#f2ece1]'
                      }`}
                    >
                      <span className={`w-2 h-2 rounded-full ${STATUS_DOT_CLASSES[st]}`} />
                      {STATUS_LABELS[st]}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <span className="text-xs text-[#cfc6b6] block">Cor de Destaque</span>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {ACCENT_PRESETS.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => setDraft((p) => ({ ...p, accentColor: hex }))}
                      className={`w-7 h-7 rounded-sm border-2 cursor-pointer transition-transform ${
                        draft.accentColor.toLowerCase() === hex
                          ? 'border-[#f2ece1] scale-110'
                          : 'border-transparent hover:scale-105'
                      }`}
                      style={{ backgroundColor: hex }}
                      aria-label={`Selecionar cor ${hex}`}
                    />
                  ))}
                  <input
                    type="color"
                    value={draft.accentColor}
                    onChange={(e) => setDraft((p) => ({ ...p, accentColor: e.target.value }))}
                    className="w-7 h-7 bg-transparent border border-[#c9a14a]/30 rounded-sm cursor-pointer"
                    aria-label="Cor personalizada"
                  />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <label className="block space-y-1">
                <span className="text-[11px] text-[#9c9282]">URL Externa do Avatar (opcional)</span>
                <input
                  type="url"
                  placeholder="https://..."
                  value={draft.avatarUrl.startsWith('data:') ? '' : draft.avatarUrl}
                  onChange={(e) => setDraft((p) => ({ ...p, avatarUrl: e.target.value }))}
                  className="w-full px-2.5 py-1.5 text-xs bg-[#090807] border border-[#c9a14a]/20 focus:border-[#e6c678] outline-none text-[#f2ece1] rounded-sm"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-[11px] text-[#9c9282]">URL Externa do Banner (opcional)</span>
                <input
                  type="url"
                  placeholder="https://..."
                  value={draft.bannerUrl.startsWith('data:') ? '' : draft.bannerUrl}
                  onChange={(e) => setDraft((p) => ({ ...p, bannerUrl: e.target.value }))}
                  className="w-full px-2.5 py-1.5 text-xs bg-[#090807] border border-[#c9a14a]/20 focus:border-[#e6c678] outline-none text-[#f2ece1] rounded-sm"
                />
              </label>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#c9a14a]/15">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs text-[#cfc6b6] hover:text-[#f2ece1] cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving || Boolean(uploading)}
                className="px-5 py-2 text-xs font-semibold bg-[#c9a14a] hover:bg-[#dfb963] disabled:opacity-60 text-[#090807] rounded-sm cursor-pointer inline-flex items-center gap-1.5"
              >
                {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                Salvar Perfil
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
