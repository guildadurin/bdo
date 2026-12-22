import { AnimatePresence, motion } from 'framer-motion';
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  Clock,
  Crown,
  Edit3,
  ExternalLink,
  Loader2,
  Plus,
  Radio,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { useSiteContent } from '../contexts/SiteContentContext';
import { audioEngine } from '../lib/audio';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  BDO_CLASSES,
  STREAMER_PLATFORMS,
  VALIDATION_LIMITS,
  sanitizeExternalUrl,
  type StreamerPlatform,
  type StreamerRecord,
  type StreamerTier,
} from '../lib/guildData';
import { makeMediaRef, UPLOAD_PROFILES, uploadSiteMedia } from '../lib/mediaUpload';
import { OrnateFrame, SectionDivider } from './OrnateFrame';

type TierFilter = 'todos' | StreamerTier;
type PlatformFilter = 'Todas' | StreamerPlatform;

interface StreamerFormState {
  name: string;
  familyName: string;
  tier: StreamerTier;
  platform: StreamerPlatform;
  channelUrl: string;
  description: string;
  schedule: string;
  bdoClass: string;
  avatarUrl: string;
  bannerUrl: string;
  order: string;
}

const EMPTY_STREAMER_FORM: StreamerFormState = {
  name: '',
  familyName: '',
  tier: 'parceiro',
  platform: 'Twitch',
  channelUrl: '',
  description: '',
  schedule: '',
  bdoClass: '',
  avatarUrl: '',
  bannerUrl: '',
  order: '0',
};

function makeSafeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now()}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

function StreamerAvatar({
  name,
  resolvedUrl,
  rawUrl,
  tier,
  size = 'md',
}: {
  name: string;
  resolvedUrl: string;
  rawUrl?: string;
  tier: StreamerTier;
  size?: 'sm' | 'md' | 'lg';
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [resolvedUrl]);

  const dims =
    size === 'lg'
      ? 'w-20 h-20 text-2xl'
      : size === 'sm'
        ? 'w-11 h-11 text-sm'
        : 'w-12 h-12 text-base';
  const ringClass =
    tier === 'parceiro'
      ? 'border-2 border-[#f0d28a] shadow-[0_0_24px_rgba(240,210,138,0.3)] bg-[#1f170e]'
      : 'border border-[#c9a14a]/35 bg-[#16120e]';
  const showImg = Boolean(rawUrl?.trim() && resolvedUrl && !failed);
  const initial = (name.trim()[0] ?? 'S').toUpperCase();

  return (
    <div
      className={`relative ${dims} rounded-full overflow-hidden shrink-0 flex items-center justify-center ${ringClass}`}
    >
      {showImg ? (
        <img
          src={resolvedUrl}
          alt={`Foto de perfil de ${name}`}
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="w-full h-full object-cover"
        />
      ) : (
        <span className="font-display font-semibold text-[#e6c678] select-none">
          {initial}
        </span>
      )}
    </div>
  );
}

function PartnerBanner({
  name,
  resolvedUrl,
  rawUrl,
}: {
  name: string;
  resolvedUrl: string;
  rawUrl?: string;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [resolvedUrl]);

  const showImg = Boolean(rawUrl?.trim() && resolvedUrl && !failed);

  return (
    <div className="relative w-full h-44 md:h-52 overflow-hidden bg-gradient-to-br from-[#23190f] via-[#17110b] to-[#261111]">
      {showImg ? (
        <img
          src={resolvedUrl}
          alt={`Banner de ${name}`}
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="w-full h-full object-cover"
        />
      ) : (
        <div
          aria-hidden="true"
          className="w-full h-full flex items-center justify-center bg-[radial-gradient(ellipse_at_top,rgba(201,161,74,0.22),transparent_65%),radial-gradient(ellipse_at_bottom_right,rgba(158,36,36,0.25),transparent_65%)]"
        >
          <Crown className="w-12 h-12 text-[#c9a14a]/25" />
        </div>
      )}
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-gradient-to-t from-[#130f0a] via-[#130f0a]/40 to-transparent"
      />
    </div>
  );
}

interface StreamersViewProps {
  compact?: boolean;
}

export function StreamersPage({ compact = false }: StreamersViewProps) {
  const { user, isAdmin, signInWithGoogle } = useAuth();
  const { resolveUrl, registerUploadedMedia } = useSiteContent();

  const [streamers, setStreamers] = useState<StreamerRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [tierFilter, setTierFilter] = useState<TierFilter>('todos');
  const [platformFilter, setPlatformFilter] = useState<PlatformFilter>('Todas');

  // Inline delete confirmation
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Create / Edit modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<StreamerFormState>(EMPTY_STREAMER_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [uploadingBanner, setUploadingBanner] = useState(false);

  const avatarInputRef = useRef<HTMLInputElement | null>(null);
  const bannerInputRef = useRef<HTMLInputElement | null>(null);

  const loadStreamers = async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const q = query(collection(db, 'streamers'), where('isPublic', '==', true), limit(80));
      const snap = await getDocs(q);
      const list: StreamerRecord[] = snap.docs
        .map((d) => {
          const data = d.data();
          const tier: StreamerTier = data.tier === 'parceiro' ? 'parceiro' : 'indicado';
          const platform: StreamerPlatform = STREAMER_PLATFORMS.includes(
            data.platform as StreamerPlatform
          )
            ? (data.platform as StreamerPlatform)
            : 'Twitch';
          return {
            id: d.id,
            name: String(data.name ?? ''),
            familyName: data.familyName ? String(data.familyName) : undefined,
            tier,
            platform,
            channelUrl: String(data.channelUrl ?? ''),
            description: String(data.description ?? ''),
            schedule: data.schedule ? String(data.schedule) : undefined,
            bdoClass: data.bdoClass ? String(data.bdoClass) : undefined,
            avatarUrl: data.avatarUrl ? String(data.avatarUrl) : undefined,
            bannerUrl: data.bannerUrl ? String(data.bannerUrl) : undefined,
            order: typeof data.order === 'number' ? data.order : 0,
            isPublic: Boolean(data.isPublic),
            updatedBy: data.updatedBy ? String(data.updatedBy) : undefined,
            updatedAt: data.updatedAt?.toDate ? data.updatedAt.toDate() : null,
          };
        })
        .sort((a, b) => {
          if (a.order !== b.order) return a.order - b.order;
          return a.name.localeCompare(b.name, 'pt-BR');
        });
      setStreamers(list);
    } catch (err) {
      setErrorMsg('Não foi possível carregar os streamers no momento.');
      handleFirestoreError(err, OperationType.LIST, 'streamers');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadStreamers();
  }, []);

  const filtered = useMemo(() => {
    return streamers.filter((s) => {
      if (tierFilter !== 'todos' && s.tier !== tierFilter) return false;
      if (platformFilter !== 'Todas' && s.platform !== platformFilter) return false;
      return true;
    });
  }, [streamers, tierFilter, platformFilter]);

  const partners = useMemo(() => filtered.filter((s) => s.tier === 'parceiro'), [filtered]);
  const recommended = useMemo(() => filtered.filter((s) => s.tier === 'indicado'), [filtered]);

  const totalPartners = useMemo(
    () => streamers.filter((s) => s.tier === 'parceiro').length,
    [streamers]
  );
  const totalRecommended = useMemo(
    () => streamers.filter((s) => s.tier === 'indicado').length,
    [streamers]
  );

  const openCreateModal = (defaultTier: StreamerTier = 'parceiro') => {
    audioEngine.playSfx('click');
    setEditingId(null);
    setForm({
      ...EMPTY_STREAMER_FORM,
      tier: defaultTier,
      order: String(streamers.length),
    });
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (streamer: StreamerRecord) => {
    audioEngine.playSfx('click');
    setEditingId(streamer.id);
    setForm({
      name: streamer.name,
      familyName: streamer.familyName ?? '',
      tier: streamer.tier,
      platform: streamer.platform,
      channelUrl: streamer.channelUrl,
      description: streamer.description,
      schedule: streamer.schedule ?? '',
      bdoClass: streamer.bdoClass ?? '',
      avatarUrl: streamer.avatarUrl ?? '',
      bannerUrl: streamer.bannerUrl ?? '',
      order: String(streamer.order ?? 0),
    });
    setFormError(null);
    setModalOpen(true);
  };

  const handleUploadImage = async (file: File | undefined, target: 'avatar' | 'banner') => {
    if (!file || !user || !isAdmin) return;
    setFormError(null);
    if (target === 'avatar') setUploadingAvatar(true);
    else setUploadingBanner(true);

    try {
      const slotId = makeSafeId(target === 'avatar' ? 'streamer_avatar' : 'streamer_banner');
      const profile = target === 'avatar' ? UPLOAD_PROFILES.avatar : UPLOAD_PROFILES.event;
      const uploaded = await uploadSiteMedia({
        slotId,
        file,
        uid: user.uid,
        profile,
      });
      registerUploadedMedia(uploaded);
      const refUrl = makeMediaRef(uploaded.id);
      setForm((prev) =>
        target === 'avatar' ? { ...prev, avatarUrl: refUrl } : { ...prev, bannerUrl: refUrl }
      );
      audioEngine.playSfx('confirm');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Falha ao enviar a imagem.');
    } finally {
      if (target === 'avatar') {
        setUploadingAvatar(false);
        if (avatarInputRef.current) avatarInputRef.current.value = '';
      } else {
        setUploadingBanner(false);
        if (bannerInputRef.current) bannerInputRef.current.value = '';
      }
    }
  };

  const handleSaveStreamer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !isAdmin) {
      void signInWithGoogle();
      return;
    }

    const name = form.name.trim();
    const channelUrl = sanitizeExternalUrl(form.channelUrl);
    const description = form.description.trim();
    const familyName = form.familyName.trim();
    const schedule = form.schedule.trim();
    const bdoClass = form.bdoClass.trim();
    const avatarUrl = form.avatarUrl.trim();
    const bannerUrl = form.bannerUrl.trim();
    const orderNum = Math.max(0, Math.min(500, Math.round(Number(form.order) || 0)));

    if (name.length < VALIDATION_LIMITS.streamerNameMin || name.length > VALIDATION_LIMITS.streamerNameMax) {
      setFormError(`O nome do canal deve ter entre ${VALIDATION_LIMITS.streamerNameMin} e ${VALIDATION_LIMITS.streamerNameMax} caracteres.`);
      return;
    }
    if (!channelUrl || channelUrl.length < VALIDATION_LIMITS.streamerUrlMin || channelUrl.length > VALIDATION_LIMITS.streamerUrlMax) {
      setFormError('Informe um link válido começando com https:// ou http://.');
      return;
    }
    if (description.length > VALIDATION_LIMITS.streamerDescMax) {
      setFormError(`A descrição deve ter no máximo ${VALIDATION_LIMITS.streamerDescMax} caracteres.`);
      return;
    }
    if (schedule.length > VALIDATION_LIMITS.streamerScheduleMax) {
      setFormError(`O horário deve ter no máximo ${VALIDATION_LIMITS.streamerScheduleMax} caracteres.`);
      return;
    }
    if (familyName.length > VALIDATION_LIMITS.familyMax) {
      setFormError(`O nome de família deve ter no máximo ${VALIDATION_LIMITS.familyMax} caracteres.`);
      return;
    }
    if (avatarUrl && !avatarUrl.startsWith('media://') && !avatarUrl.startsWith('https://') && !avatarUrl.startsWith('http://') && !avatarUrl.startsWith('/')) {
      setFormError('A foto de perfil deve ser um upload válido ou URL iniciada por https://.');
      return;
    }
    if (bannerUrl && !bannerUrl.startsWith('media://') && !bannerUrl.startsWith('https://') && !bannerUrl.startsWith('http://') && !bannerUrl.startsWith('/')) {
      setFormError('O banner deve ser um upload válido ou URL iniciada por https://.');
      return;
    }

    setSaving(true);
    setFormError(null);
    setNotice(null);

    const basePayload: Record<string, unknown> = {
      name,
      tier: form.tier,
      platform: form.platform,
      channelUrl,
      description,
      order: orderNum,
      isPublic: true,
      updatedBy: user.uid,
      updatedAt: serverTimestamp(),
    };

    try {
      if (editingId) {
        const updatePayload: Record<string, unknown> = {
          ...basePayload,
          familyName: familyName ? familyName : deleteField(),
          schedule: schedule ? schedule : deleteField(),
          bdoClass: bdoClass ? bdoClass : deleteField(),
          avatarUrl: avatarUrl ? avatarUrl : deleteField(),
          bannerUrl: form.tier === 'parceiro' && bannerUrl ? bannerUrl : deleteField(),
        };
        await updateDoc(doc(db, 'streamers', editingId), updatePayload);
        setNotice({ type: 'ok', text: `Streamer "${name}" atualizado com sucesso.` });
      } else {
        const createPayload: Record<string, unknown> = {
          ...basePayload,
          ...(familyName ? { familyName } : {}),
          ...(schedule ? { schedule } : {}),
          ...(bdoClass ? { bdoClass } : {}),
          ...(avatarUrl ? { avatarUrl } : {}),
          ...(form.tier === 'parceiro' && bannerUrl ? { bannerUrl } : {}),
        };
        const newId = makeSafeId('streamer');
        await setDoc(doc(db, 'streamers', newId), createPayload);
        setNotice({ type: 'ok', text: `Streamer "${name}" publicado com sucesso.` });
      }
      audioEngine.playSfx('confirm');
      setModalOpen(false);
      setEditingId(null);
      setForm(EMPTY_STREAMER_FORM);
      await loadStreamers();
    } catch (err) {
      setFormError('Não foi possível salvar o streamer. Verifique suas permissões de administrador.');
      handleFirestoreError(err, editingId ? OperationType.UPDATE : OperationType.CREATE, 'streamers');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteStreamer = async (streamer: StreamerRecord) => {
    if (!user || !isAdmin) return;
    setDeletingId(streamer.id);
    setNotice(null);
    try {
      await deleteDoc(doc(db, 'streamers', streamer.id));
      audioEngine.playSfx('confirm');
      setConfirmDeleteId(null);
      setStreamers((prev) => prev.filter((item) => item.id !== streamer.id));
      setNotice({ type: 'ok', text: `Publicação de "${streamer.name}" excluída.` });
    } catch (err) {
      setNotice({ type: 'err', text: 'Não foi possível excluir o streamer.' });
      handleFirestoreError(err, OperationType.DELETE, `streamers/${streamer.id}`);
    } finally {
      setDeletingId(null);
    }
  };

  const formModal = (
    <AnimatePresence>
      {modalOpen && isAdmin && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm overflow-y-auto"
          onClick={() => !saving && setModalOpen(false)}
        >
          <motion.div
            initial={{ opacity: 0, y: 14, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.98 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl my-6 max-h-[90vh] overflow-y-auto"
          >
            <OrnateFrame className="p-6 md:p-8 bg-[#120f0b]">
              <div className="flex items-start justify-between gap-4 mb-6">
                <div>
                  <p className="text-xs tracking-[0.18em] text-[#c9a14a] uppercase">
                    {editingId ? 'Editar canal' : 'Novo streamer'}
                  </p>
                  <h2 className="font-display text-2xl font-semibold text-[#f7f2e7] mt-1">
                    {editingId ? 'Atualizar streamer' : 'Cadastrar streamer'}
                  </h2>
                </div>
                <button
                  type="button"
                  aria-label="Fechar janela"
                  onClick={() => !saving && setModalOpen(false)}
                  className="w-10 h-10 inline-flex items-center justify-center border border-[#c9a14a]/25 text-[#cfc6b6] hover:text-[#e6c678] hover:border-[#c9a14a] transition-colors cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form onSubmit={handleSaveStreamer} className="space-y-5">
                {/* Tier selector */}
                <div>
                  <span className="block text-xs text-[#c9b99b] mb-2">Categoria de destaque</span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => setForm((prev) => ({ ...prev, tier: 'parceiro' }))}
                      className={`px-4 py-3 text-left border transition-colors cursor-pointer ${
                        form.tier === 'parceiro'
                          ? 'bg-[#c9a14a]/18 border-[#f0d28a] text-[#f7f2e7]'
                          : 'bg-[#0b0908] border-[#c9a14a]/20 text-[#b7ad9d] hover:border-[#c9a14a]/45'
                      }`}
                    >
                      <span className="flex items-center gap-2 text-sm font-semibold">
                        <Crown className="w-4 h-4 text-[#e6c678]" />
                        Streamer Parceiro
                      </span>
                      <span className="block text-xs text-[#9c9282] mt-1">
                        Exibido em destaque com moldura dourada e banner
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setForm((prev) => ({ ...prev, tier: 'indicado' }))}
                      className={`px-4 py-3 text-left border transition-colors cursor-pointer ${
                        form.tier === 'indicado'
                          ? 'bg-[#c9a14a]/14 border-[#c9a14a] text-[#f7f2e7]'
                          : 'bg-[#0b0908] border-[#c9a14a]/20 text-[#b7ad9d] hover:border-[#c9a14a]/45'
                      }`}
                    >
                      <span className="flex items-center gap-2 text-sm font-semibold">
                        <Radio className="w-4 h-4 text-[#c9a14a]" />
                        Streamer Indicado
                      </span>
                      <span className="block text-xs text-[#9c9282] mt-1">
                        Listado na seção compacta de recomendações
                      </span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <label className="block">
                    <span className="block text-xs text-[#c9b99b] mb-1.5">Nome do streamer / canal *</span>
                    <input
                      type="text"
                      required
                      maxLength={VALIDATION_LIMITS.streamerNameMax}
                      value={form.name}
                      onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                      placeholder="Ex.: ReiVarcan"
                      className="w-full px-3.5 py-2.5 bg-[#090807] border border-[#c9a14a]/25 text-sm text-[#f2ece1] focus:outline-none focus:border-[#e6c678]"
                    />
                  </label>
                  <label className="block">
                    <span className="block text-xs text-[#c9b99b] mb-1.5">Plataforma *</span>
                    <select
                      value={form.platform}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, platform: e.target.value as StreamerPlatform }))
                      }
                      className="w-full px-3.5 py-2.5 bg-[#090807] border border-[#c9a14a]/25 text-sm text-[#f2ece1] focus:outline-none focus:border-[#e6c678]"
                    >
                      {STREAMER_PLATFORMS.map((plat) => (
                        <option key={plat} value={plat}>
                          {plat}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <label className="block">
                  <span className="block text-xs text-[#c9b99b] mb-1.5">Link do canal (URL) *</span>
                  <input
                    type="url"
                    required
                    maxLength={VALIDATION_LIMITS.streamerUrlMax}
                    value={form.channelUrl}
                    onChange={(e) => setForm((prev) => ({ ...prev, channelUrl: e.target.value }))}
                    placeholder="https://www.twitch.tv/seucanal"
                    className="w-full px-3.5 py-2.5 bg-[#090807] border border-[#c9a14a]/25 text-sm text-[#f2ece1] focus:outline-none focus:border-[#e6c678]"
                  />
                </label>

                <label className="block">
                  <span className="block text-xs text-[#c9b99b] mb-1.5">
                    Descrição das lives ({form.description.length}/{VALIDATION_LIMITS.streamerDescMax})
                  </span>
                  <textarea
                    rows={3}
                    maxLength={VALIDATION_LIMITS.streamerDescMax}
                    value={form.description}
                    onChange={(e) => setForm((prev) => ({ ...prev, description: e.target.value }))}
                    placeholder="Foco em Node War, grind em spot de alto nível, eventos com inscritos..."
                    className="w-full px-3.5 py-2.5 bg-[#090807] border border-[#c9a14a]/25 text-sm text-[#f2ece1] focus:outline-none focus:border-[#e6c678] resize-none"
                  />
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <label className="block">
                    <span className="block text-xs text-[#c9b99b] mb-1.5">Família BDO (opcional)</span>
                    <input
                      type="text"
                      maxLength={VALIDATION_LIMITS.familyMax}
                      value={form.familyName}
                      onChange={(e) => setForm((prev) => ({ ...prev, familyName: e.target.value }))}
                      placeholder="Ex.: ForjaRubra"
                      className="w-full px-3.5 py-2.5 bg-[#090807] border border-[#c9a14a]/25 text-sm text-[#f2ece1] focus:outline-none focus:border-[#e6c678]"
                    />
                  </label>
                  <label className="block">
                    <span className="block text-xs text-[#c9b99b] mb-1.5">Classe (opcional)</span>
                    <select
                      value={form.bdoClass}
                      onChange={(e) => setForm((prev) => ({ ...prev, bdoClass: e.target.value }))}
                      className="w-full px-3.5 py-2.5 bg-[#090807] border border-[#c9a14a]/25 text-sm text-[#f2ece1] focus:outline-none focus:border-[#e6c678]"
                    >
                      <option value="">Não informar</option>
                      {BDO_CLASSES.map((cls) => (
                        <option key={cls} value={cls}>
                          {cls}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block">
                    <span className="block text-xs text-[#c9b99b] mb-1.5">Ordem de exibição</span>
                    <input
                      type="number"
                      min={0}
                      max={500}
                      value={form.order}
                      onChange={(e) => setForm((prev) => ({ ...prev, order: e.target.value }))}
                      className="w-full px-3.5 py-2.5 bg-[#090807] border border-[#c9a14a]/25 text-sm text-[#f2ece1] tabular-nums focus:outline-none focus:border-[#e6c678]"
                    />
                  </label>
                </div>

                <label className="block">
                  <span className="block text-xs text-[#c9b99b] mb-1.5">Horários das lives (opcional)</span>
                  <input
                    type="text"
                    maxLength={VALIDATION_LIMITS.streamerScheduleMax}
                    value={form.schedule}
                    onChange={(e) => setForm((prev) => ({ ...prev, schedule: e.target.value }))}
                    placeholder="Ex.: Seg, Qua e Sex às 20h"
                    className="w-full px-3.5 py-2.5 bg-[#090807] border border-[#c9a14a]/25 text-sm text-[#f2ece1] focus:outline-none focus:border-[#e6c678]"
                  />
                </label>

                {/* Avatar Upload */}
                <div className="pt-2 border-t border-[#c9a14a]/15 space-y-3">
                  <span className="block text-xs text-[#c9b99b]">Foto de perfil do streamer (opcional)</span>
                  <div className="flex flex-wrap items-center gap-4">
                    <StreamerAvatar
                      name={form.name || 'S'}
                      rawUrl={form.avatarUrl}
                      resolvedUrl={resolveUrl(form.avatarUrl, '')}
                      tier={form.tier}
                      size="md"
                    />
                    <div className="flex-1 min-w-[200px] space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          ref={avatarInputRef}
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => void handleUploadImage(e.target.files?.[0], 'avatar')}
                        />
                        <button
                          type="button"
                          disabled={uploadingAvatar}
                          onClick={() => avatarInputRef.current?.click()}
                          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium border border-[#c9a14a]/40 text-[#e6c678] hover:bg-[#c9a14a]/12 transition-colors cursor-pointer disabled:opacity-50"
                        >
                          {uploadingAvatar ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Upload className="w-3.5 h-3.5" />
                          )}
                          {uploadingAvatar ? 'Enviando...' : 'Enviar foto'}
                        </button>
                        {form.avatarUrl && (
                          <button
                            type="button"
                            onClick={() => setForm((prev) => ({ ...prev, avatarUrl: '' }))}
                            className="px-3 py-2 text-xs text-[#d6a0a0] border border-[#9e2424]/40 hover:bg-[#9e2424]/15 transition-colors cursor-pointer"
                          >
                            Remover
                          </button>
                        )}
                      </div>
                      <input
                        type="text"
                        maxLength={500}
                        value={form.avatarUrl}
                        onChange={(e) => setForm((prev) => ({ ...prev, avatarUrl: e.target.value }))}
                        placeholder="Ou cole o link https:// da foto de perfil"
                        className="w-full px-3 py-2 bg-[#090807] border border-[#c9a14a]/20 text-xs text-[#e6dfd3] focus:outline-none focus:border-[#e6c678]"
                      />
                    </div>
                  </div>
                </div>

                {/* Partner Banner Upload */}
                {form.tier === 'parceiro' && (
                  <div className="pt-2 border-t border-[#c9a14a]/15 space-y-3">
                    <span className="block text-xs text-[#c9b99b]">
                      Banner de destaque do parceiro (opcional)
                    </span>
                    <div className="space-y-2.5">
                      {form.bannerUrl && (
                        <div className="h-28 w-full overflow-hidden border border-[#c9a14a]/25 bg-[#090807]">
                          <img
                            src={resolveUrl(form.bannerUrl, '')}
                            alt="Prévia do banner"
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        </div>
                      )}
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          ref={bannerInputRef}
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => void handleUploadImage(e.target.files?.[0], 'banner')}
                        />
                        <button
                          type="button"
                          disabled={uploadingBanner}
                          onClick={() => bannerInputRef.current?.click()}
                          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium border border-[#c9a14a]/40 text-[#e6c678] hover:bg-[#c9a14a]/12 transition-colors cursor-pointer disabled:opacity-50"
                        >
                          {uploadingBanner ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Upload className="w-3.5 h-3.5" />
                          )}
                          {uploadingBanner ? 'Enviando...' : 'Enviar banner'}
                        </button>
                        {form.bannerUrl && (
                          <button
                            type="button"
                            onClick={() => setForm((prev) => ({ ...prev, bannerUrl: '' }))}
                            className="px-3 py-2 text-xs text-[#d6a0a0] border border-[#9e2424]/40 hover:bg-[#9e2424]/15 transition-colors cursor-pointer"
                          >
                            Remover
                          </button>
                        )}
                      </div>
                      <input
                        type="text"
                        maxLength={500}
                        value={form.bannerUrl}
                        onChange={(e) => setForm((prev) => ({ ...prev, bannerUrl: e.target.value }))}
                        placeholder="Ou cole o link https:// do banner horizontal"
                        className="w-full px-3 py-2 bg-[#090807] border border-[#c9a14a]/20 text-xs text-[#e6dfd3] focus:outline-none focus:border-[#e6c678]"
                      />
                    </div>
                  </div>
                )}

                {formError && (
                  <p className="text-xs text-[#f0a3a3] bg-[#9e2424]/20 border border-[#9e2424]/45 px-3.5 py-2.5">
                    {formError}
                  </p>
                )}

                <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#c9a14a]/15">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => setModalOpen(false)}
                    className="px-4 py-2.5 text-sm text-[#cfc6b6] border border-[#c9a14a]/25 hover:border-[#c9a14a]/50 transition-colors cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={saving || uploadingAvatar || uploadingBanner}
                    className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#c9a14a] text-[#090807] text-sm font-semibold hover:bg-[#e6c678] transition-colors cursor-pointer disabled:opacity-60"
                  >
                    {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                    {editingId ? 'Salvar alterações' : 'Publicar streamer'}
                  </button>
                </div>
              </form>
            </OrnateFrame>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );

  // Compact mode embedded inside AdminPage
  if (compact) {
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="font-display text-xl font-semibold text-[#f7f2e7]">
              Streamers Parceiros e Indicados
            </h3>
            <p className="text-xs text-[#9c9282] mt-1 tabular-nums">
              {totalPartners} parceiro(s) em destaque · {totalRecommended} indicado(s)
            </p>
          </div>
          {isAdmin && (
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => openCreateModal('parceiro')}
                className="inline-flex items-center gap-2 px-4 py-2 bg-[#c9a14a] text-[#090807] text-xs font-semibold hover:bg-[#e6c678] transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Novo parceiro
              </button>
              <button
                type="button"
                onClick={() => openCreateModal('indicado')}
                className="inline-flex items-center gap-2 px-4 py-2 border border-[#c9a14a]/40 text-[#e6c678] text-xs font-medium hover:bg-[#c9a14a]/10 transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Novo indicado
              </button>
            </div>
          )}
        </div>

        {notice && (
          <p
            className={`text-xs px-3.5 py-2.5 border ${
              notice.type === 'ok'
                ? 'bg-[#c9a14a]/12 border-[#c9a14a]/40 text-[#e6c678]'
                : 'bg-[#9e2424]/20 border-[#9e2424]/45 text-[#f0a3a3]'
            }`}
          >
            {notice.text}
          </p>
        )}

        {loading ? (
          <div className="py-10 flex items-center justify-center gap-2 text-sm text-[#9c9282]">
            <Loader2 className="w-4 h-4 animate-spin text-[#c9a14a]" />
            Carregando streamers...
          </div>
        ) : streamers.length === 0 ? (
          <p className="py-8 text-sm text-[#9c9282] text-center border border-[#c9a14a]/15 bg-[#0b0908]">
            Nenhum streamer cadastrado ainda. Use os botões acima para adicionar parceiros e indicados.
          </p>
        ) : (
          <div className="divide-y divide-[#c9a14a]/12 border border-[#c9a14a]/18 bg-[#0b0908]">
            {streamers.map((s) => (
              <div
                key={s.id}
                className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <StreamerAvatar
                    name={s.name}
                    rawUrl={s.avatarUrl}
                    resolvedUrl={resolveUrl(s.avatarUrl, '')}
                    tier={s.tier}
                    size="sm"
                  />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#f2ece1] truncate">{s.name}</p>
                    <p className="text-xs text-[#9c9282] truncate">
                      {s.tier === 'parceiro' ? 'Parceiro Oficial' : 'Indicado'} · {s.platform}
                      {s.familyName ? ` · Família ${s.familyName}` : ''}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {confirmDeleteId === s.id ? (
                    <>
                      <button
                        type="button"
                        disabled={deletingId === s.id}
                        onClick={() => void handleDeleteStreamer(s)}
                        className="px-3 py-1.5 text-xs font-semibold bg-[#9e2424] text-white hover:bg-[#b83232] transition-colors cursor-pointer disabled:opacity-50"
                      >
                        {deletingId === s.id ? 'Excluindo...' : 'Confirmar exclusão'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="px-3 py-1.5 text-xs text-[#cfc6b6] border border-[#c9a14a]/25 hover:border-[#c9a14a]/50 transition-colors cursor-pointer"
                      >
                        Cancelar
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => openEditModal(s)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs text-[#e6c678] border border-[#c9a14a]/35 hover:bg-[#c9a14a]/10 transition-colors cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        Editar
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(s.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs text-[#e2a3a3] border border-[#9e2424]/40 hover:bg-[#9e2424]/15 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Excluir
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {formModal}
      </div>
    );
  }

  return (
    <section className="max-w-[1200px] mx-auto px-5 md:px-8 py-12 md:py-16">
      {/* Page Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-10">
        <div className="max-w-2xl">
          <p className="text-xs font-medium tracking-[0.22em] text-[#c9a14a] uppercase">
            Transmissões da Irmandade
          </p>
          <h1 className="font-display text-3xl md:text-5xl font-semibold text-[#f7f2e7] mt-2 leading-tight">
            Streamers da Guilda Durin
          </h1>
          <p className="text-sm md:text-base text-[#b8ae9e] mt-3 leading-relaxed">
            Acompanhe nossos streamers parceiros oficiais em destaque e conheça os criadores
            indicados pela irmandade em Black Desert Online.
          </p>
        </div>

        {isAdmin && (
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => openCreateModal('parceiro')}
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#c9a14a] text-[#090807] text-sm font-semibold hover:bg-[#e6c678] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Adicionar streamer
            </button>
          </div>
        )}
      </div>

      {notice && (
        <div
          className={`mb-6 px-4 py-3 text-sm border flex items-center justify-between gap-4 ${
            notice.type === 'ok'
              ? 'bg-[#c9a14a]/12 border-[#c9a14a]/40 text-[#e6c678]'
              : 'bg-[#9e2424]/20 border-[#9e2424]/45 text-[#f0a3a3]'
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-xs underline opacity-80 hover:opacity-100 cursor-pointer"
          >
            Fechar
          </button>
        </div>
      )}

      {/* Filter Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 mb-10 border-b border-[#c9a14a]/18">
        <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Filtrar categoria">
          {(
            [
              ['todos', `Todos (${streamers.length})`],
              ['parceiro', `Parceiros (${totalPartners})`],
              ['indicado', `Indicados (${totalRecommended})`],
            ] as [TierFilter, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tierFilter === id}
              onClick={() => {
                audioEngine.playSfx('click');
                setTierFilter(id);
              }}
              className={`px-4 py-2 text-xs font-medium tracking-wide transition-colors whitespace-nowrap shrink-0 cursor-pointer border tabular-nums ${
                tierFilter === id
                  ? 'bg-[#c9a14a] text-[#090807] border-[#c9a14a]'
                  : 'bg-[#12100d] text-[#cfc6b6] border-[#c9a14a]/20 hover:border-[#c9a14a]/50 hover:text-[#f2ece1]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5" aria-label="Filtrar plataforma">
          {(['Todas', ...STREAMER_PLATFORMS] as PlatformFilter[]).map((plat) => (
            <button
              key={plat}
              type="button"
              onClick={() => {
                audioEngine.playSfx('click');
                setPlatformFilter(plat);
              }}
              className={`px-3 py-1.5 text-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer border ${
                platformFilter === plat
                  ? 'bg-[#c9a14a]/18 text-[#e6c678] border-[#c9a14a]/55'
                  : 'bg-transparent text-[#9c9282] border-transparent hover:text-[#f2ece1] hover:border-[#c9a14a]/25'
              }`}
            >
              {plat}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="py-20 flex flex-col items-center justify-center gap-3 text-[#a69c8c]">
          <Loader2 className="w-6 h-6 animate-spin text-[#c9a14a]" />
          <p className="text-sm">Carregando canais da guilda...</p>
        </div>
      ) : errorMsg ? (
        <div className="py-16 text-center border border-[#9e2424]/40 bg-[#9e2424]/10 px-6">
          <p className="text-sm text-[#f0a3a3]">{errorMsg}</p>
          <button
            type="button"
            onClick={() => void loadStreamers()}
            className="mt-4 px-4 py-2 text-xs text-[#f2ece1] border border-[#c9a14a]/35 hover:border-[#c9a14a] cursor-pointer"
          >
            Tentar novamente
          </button>
        </div>
      ) : (
        <div className="space-y-16">
          {/* SECTION 1: Streamers Parceiros (Featured / Highlighted) */}
          {(tierFilter === 'todos' || tierFilter === 'parceiro') && (
            <div>
              <div className="mb-8">
                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                  <div>
                    <p className="inline-flex items-center gap-2 text-xs font-medium tracking-[0.2em] text-[#e6c678] uppercase">
                      <Crown className="w-3.5 h-3.5" />
                      Destaque Oficial
                    </p>
                    <h2 className="font-display text-2xl md:text-3xl font-semibold text-[#f7f2e7] mt-1.5">
                      Streamers Parceiros
                    </h2>
                    <p className="text-sm text-[#a69c8c] mt-1.5 max-w-2xl">
                      Criadores oficialmente vinculados à Guilda Durin com cobertura de eventos,
                      guerras de nós e apoio direto da liderança.
                    </p>
                  </div>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => openCreateModal('parceiro')}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium border border-[#c9a14a]/45 text-[#e6c678] hover:bg-[#c9a14a]/12 transition-colors whitespace-nowrap shrink-0 cursor-pointer self-start sm:self-auto"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Adicionar parceiro
                    </button>
                  )}
                </div>
                <SectionDivider className="mt-5" />
              </div>

              {partners.length === 0 ? (
                <OrnateFrame className="p-10 text-center bg-[#120f0b]/80">
                  <Crown className="w-8 h-8 text-[#c9a14a]/50 mx-auto mb-3" />
                  <p className="text-sm text-[#cfc6b6]">
                    {streamers.length === 0
                      ? 'Nenhum streamer parceiro cadastrado ainda.'
                      : 'Nenhum streamer parceiro corresponde aos filtros selecionados.'}
                  </p>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => openCreateModal('parceiro')}
                      className="mt-4 inline-flex items-center gap-2 px-5 py-2.5 bg-[#c9a14a] text-[#090807] text-xs font-semibold hover:bg-[#e6c678] transition-colors cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                      Cadastrar primeiro parceiro
                    </button>
                  )}
                </OrnateFrame>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-7">
                  {partners.map((streamer) => {
                    const safeUrl = sanitizeExternalUrl(streamer.channelUrl);
                    return (
                      <OrnateFrame
                        key={streamer.id}
                        className="overflow-hidden bg-gradient-to-b from-[#18130c]/95 to-[#100d09]/95 border-[#c9a14a]/45 shadow-[0_0_32px_rgba(201,161,74,0.12)] flex flex-col"
                      >
                        <PartnerBanner
                          name={streamer.name}
                          rawUrl={streamer.bannerUrl}
                          resolvedUrl={resolveUrl(streamer.bannerUrl, '')}
                        />

                        <div className="px-6 pb-6 -mt-10 relative flex-1 flex flex-col">
                          <div className="flex items-end justify-between gap-4">
                            <StreamerAvatar
                              name={streamer.name}
                              rawUrl={streamer.avatarUrl}
                              resolvedUrl={resolveUrl(streamer.avatarUrl, '')}
                              tier="parceiro"
                              size="lg"
                            />
                            <span className="inline-flex items-center gap-1.5 text-xs font-medium tracking-[0.14em] text-[#e6c678] uppercase pb-2">
                              <Crown className="w-3.5 h-3.5" />
                              Parceiro · {streamer.platform}
                            </span>
                          </div>

                          <div className="mt-4 flex-1">
                            <h3 className="font-display text-2xl font-semibold text-[#f7f2e7]">
                              {streamer.name}
                            </h3>
                            {(streamer.familyName || streamer.bdoClass) && (
                              <p className="text-xs text-[#c9b99b] mt-1">
                                {[
                                  streamer.familyName ? `Família ${streamer.familyName}` : null,
                                  streamer.bdoClass || null,
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </p>
                            )}
                            {streamer.description && (
                              <p className="text-sm text-[#cfc6b6] mt-3 leading-relaxed">
                                {streamer.description}
                              </p>
                            )}
                            {streamer.schedule && (
                              <p className="mt-4 inline-flex items-center gap-2 text-xs text-[#a69c8c]">
                                <Clock className="w-3.5 h-3.5 text-[#c9a14a] shrink-0" />
                                {streamer.schedule}
                              </p>
                            )}
                          </div>

                          <div className="mt-6 pt-4 border-t border-[#c9a14a]/20 flex flex-wrap items-center justify-between gap-3">
                            {safeUrl ? (
                              <a
                                href={safeUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={() => audioEngine.playSfx('click')}
                                className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#c9a14a] text-[#090807] text-sm font-semibold hover:bg-[#e6c678] transition-colors whitespace-nowrap shrink-0"
                              >
                                Assistir canal
                                <ExternalLink className="w-4 h-4" />
                              </a>
                            ) : (
                              <span className="text-xs text-[#7e7566]">Link indisponível</span>
                            )}

                            {isAdmin && (
                              <div className="flex flex-wrap items-center gap-2">
                                {confirmDeleteId === streamer.id ? (
                                  <>
                                    <button
                                      type="button"
                                      disabled={deletingId === streamer.id}
                                      onClick={() => void handleDeleteStreamer(streamer)}
                                      className="px-3 py-2 text-xs font-semibold bg-[#9e2424] text-white hover:bg-[#b83232] transition-colors cursor-pointer disabled:opacity-50"
                                    >
                                      {deletingId === streamer.id
                                        ? 'Excluindo...'
                                        : 'Confirmar exclusão'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteId(null)}
                                      className="px-3 py-2 text-xs text-[#cfc6b6] border border-[#c9a14a]/25 hover:border-[#c9a14a]/50 cursor-pointer"
                                    >
                                      Cancelar
                                    </button>
                                  </>
                                ) : (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => openEditModal(streamer)}
                                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs text-[#e6c678] border border-[#c9a14a]/35 hover:bg-[#c9a14a]/10 transition-colors cursor-pointer"
                                    >
                                      <Edit3 className="w-3.5 h-3.5" />
                                      Editar
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteId(streamer.id)}
                                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs text-[#e2a3a3] border border-[#9e2424]/40 hover:bg-[#9e2424]/15 transition-colors cursor-pointer"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                      Excluir
                                    </button>
                                  </>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      </OrnateFrame>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* SECTION 2: Streamers Indicados (Secondary / Compact Grid) */}
          {(tierFilter === 'todos' || tierFilter === 'indicado') && (
            <div className={tierFilter === 'todos' ? 'pt-12 border-t border-[#c9a14a]/15' : ''}>
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-7">
                <div>
                  <p className="text-xs font-medium tracking-[0.18em] text-[#a69c8c] uppercase">
                    Comunidade Recomendada
                  </p>
                  <h2 className="font-display text-xl md:text-2xl font-semibold text-[#ebe4d6] mt-1">
                    Streamers Indicados
                  </h2>
                  <p className="text-sm text-[#9c9282] mt-1 max-w-2xl">
                    Canais amigos, criadores de conteúdo de BDO e membros recomendados pela guilda.
                  </p>
                </div>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => openCreateModal('indicado')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium border border-[#c9a14a]/28 text-[#cfc6b6] hover:text-[#e6c678] hover:border-[#c9a14a]/50 transition-colors whitespace-nowrap shrink-0 cursor-pointer self-start sm:self-auto"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Adicionar indicado
                  </button>
                )}
              </div>

              {recommended.length === 0 ? (
                <div className="p-8 text-center border border-[#c9a14a]/14 bg-[#0f0d0a]">
                  <p className="text-sm text-[#9c9282]">
                    {streamers.length === 0
                      ? 'Nenhum streamer indicado cadastrado ainda.'
                      : 'Nenhum streamer indicado corresponde aos filtros selecionados.'}
                  </p>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => openCreateModal('indicado')}
                      className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 border border-[#c9a14a]/40 text-[#e6c678] text-xs font-medium hover:bg-[#c9a14a]/10 transition-colors cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Adicionar primeiro indicado
                    </button>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
                  {recommended.map((streamer) => {
                    const safeUrl = sanitizeExternalUrl(streamer.channelUrl);
                    return (
                      <article
                        key={streamer.id}
                        className="p-5 bg-[#0f0d0a] border border-[#c9a14a]/15 hover:border-[#c9a14a]/35 transition-colors flex flex-col"
                      >
                        <div className="flex items-center gap-3.5">
                          <StreamerAvatar
                            name={streamer.name}
                            rawUrl={streamer.avatarUrl}
                            resolvedUrl={resolveUrl(streamer.avatarUrl, '')}
                            tier="indicado"
                            size="md"
                          />
                          <div className="min-w-0">
                            <h3 className="font-display text-lg font-semibold text-[#ebe4d6] truncate">
                              {streamer.name}
                            </h3>
                            <p className="text-xs text-[#9c9282]">
                              Indicado · {streamer.platform}
                            </p>
                          </div>
                        </div>

                        {(streamer.familyName || streamer.bdoClass) && (
                          <p className="text-xs text-[#b7ad9d] mt-3">
                            {[
                              streamer.familyName ? `Família ${streamer.familyName}` : null,
                              streamer.bdoClass || null,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        )}

                        {streamer.description && (
                          <p className="text-sm text-[#a69c8c] mt-2.5 leading-relaxed line-clamp-3 flex-1">
                            {streamer.description}
                          </p>
                        )}

                        {streamer.schedule && (
                          <p className="mt-3 inline-flex items-center gap-1.5 text-xs text-[#8f8576]">
                            <Clock className="w-3.5 h-3.5 text-[#c9a14a]/70 shrink-0" />
                            {streamer.schedule}
                          </p>
                        )}

                        <div className="mt-5 pt-3.5 border-t border-[#c9a14a]/12 flex flex-wrap items-center justify-between gap-2">
                          {safeUrl ? (
                            <a
                              href={safeUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={() => audioEngine.playSfx('click')}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#e6c678] border border-[#c9a14a]/35 hover:bg-[#c9a14a]/10 transition-colors whitespace-nowrap shrink-0"
                            >
                              Abrir canal
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                          ) : (
                            <span className="text-xs text-[#7e7566]">Link indisponível</span>
                          )}

                          {isAdmin && (
                            <div className="flex items-center gap-1.5">
                              {confirmDeleteId === streamer.id ? (
                                <>
                                  <button
                                    type="button"
                                    disabled={deletingId === streamer.id}
                                    onClick={() => void handleDeleteStreamer(streamer)}
                                    className="px-2.5 py-1.5 text-xs font-semibold bg-[#9e2424] text-white hover:bg-[#b83232] transition-colors cursor-pointer disabled:opacity-50"
                                  >
                                    {deletingId === streamer.id ? '...' : 'Confirmar'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(null)}
                                    className="px-2.5 py-1.5 text-xs text-[#cfc6b6] border border-[#c9a14a]/25 cursor-pointer"
                                  >
                                    Cancelar
                                  </button>
                                </>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => openEditModal(streamer)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs text-[#cfc6b6] border border-[#c9a14a]/20 hover:text-[#e6c678] hover:border-[#c9a14a]/45 transition-colors cursor-pointer"
                                  >
                                    <Edit3 className="w-3 h-3" />
                                    Editar
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(streamer.id)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs text-[#e2a3a3] border border-[#9e2424]/35 hover:bg-[#9e2424]/15 transition-colors cursor-pointer"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                    Excluir
                                  </button>
                                </>
                              )}
                            </div>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {formModal}
    </section>
  );
}
