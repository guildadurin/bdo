import { AnimatePresence, motion } from 'framer-motion';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { Calendar, Crown, Loader2, MapPin, Plus, Trash2, Upload, Users, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { useSiteContent } from '../contexts/SiteContentContext';
import { audioEngine } from '../lib/audio';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  BASELINE_EVENTS,
  VALIDATION_LIMITS,
  getEventSceneLabel,
  normalizeEventCategory,
  resolveEventImage,
  type EventCategory,
  type EventImageKey,
  type GuildEventRecord,
} from '../lib/guildData';
import { makeMediaRef, UPLOAD_PROFILES, uploadSiteMedia } from '../lib/mediaUpload';
import { EventAlbumSection } from './EventAlbumSection';
import { OrnateFrame } from './OrnateFrame';

type CategoryFilter = 'Todos' | EventCategory;
type EventsViewTab = 'galeria' | 'album';

const CATEGORIES: CategoryFilter[] = [
  'Todos',
  'Node War',
  'Chefe Mundial',
  'Expedição Marítima',
  'Encontro',
  'Sorteio',
  'Jogador Destaque',
];

export function EventsPage() {
  const { user, isAdmin } = useAuth();
  const { pages, mediaMap, registerUploadedMedia } = useSiteContent();
  const [customEvents, setCustomEvents] = useState<GuildEventRecord[]>([]);
  const [activeTab, setActiveTab] = useState<EventsViewTab>('galeria');
  const [filter, setFilter] = useState<CategoryFilter>('Todos');
  const [activeEvent, setActiveEvent] = useState<GuildEventRecord | null>(null);
  const [showCreate, setShowCreate] = useState(false);

  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<EventCategory>('Node War');
  const [eventDate, setEventDate] = useState('');
  const [location, setLocation] = useState('');
  const [summary, setSummary] = useState('');
  const [participantsCount, setParticipantsCount] = useState('40');
  const imageKey: EventImageKey = 'node_war';
  const [sceneLabel, setSceneLabel] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [uploadingImg, setUploadingImg] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadEvents = async () => {
    try {
      const q = query(
        collection(db, 'events'),
        where('isPublic', '==', true),
        limit(60)
      );
      const snap = await getDocs(q);
      const rows: GuildEventRecord[] = snap.docs
        .filter((d) => {
          const data = d.data();
          const imgRef = String(data.imageUrl ?? '');
          return !d.id.startsWith('alb_') && !imgRef.includes('alb_img_');
        })
        .map((d) => {
          const data = d.data();
          return {
            id: d.id,
            authorUid: String(data.authorUid ?? ''),
            title: String(data.title ?? ''),
            category: normalizeEventCategory(data.category),
            eventDate: String(data.eventDate ?? ''),
            location: String(data.location ?? ''),
            summary: String(data.summary ?? ''),
            participantsCount: Number(data.participantsCount ?? 1),
            imageKey: (data.imageKey as EventImageKey) ?? 'node_war',
            sceneLabel: data.sceneLabel ? String(data.sceneLabel) : undefined,
            imageUrl: data.imageUrl ? String(data.imageUrl) : undefined,
            isPublic: Boolean(data.isPublic),
            createdAt: data.createdAt?.toDate ? data.createdAt.toDate() : null,
            isLocalBaseline: false,
          };
        })
        .sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0));
      setCustomEvents(rows);
    } catch (error) {
      console.error('Erro ao buscar crônicas de eventos:', error);
    }
  };

  useEffect(() => {
    void loadEvents();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setActiveEvent(null);
        setShowCreate(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const allEvents = useMemo(() => {
    if (customEvents.length > 0) return customEvents;
    return BASELINE_EVENTS.map((e) => ({
      ...e,
      authorUid: 'baseline',
      createdAt: null,
    }));
  }, [customEvents]);

  const filtered = useMemo(
    () =>
      filter === 'Todos'
        ? allEvents
        : allEvents.filter((evt) => evt.category === filter),
    [allEvents, filter]
  );

  const handlePublishEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !isAdmin) return;
    setFormError(null);

    const t = title.trim();
    const d = eventDate.trim();
    const l = location.trim();
    const s = summary.trim();
    const p = Number.parseInt(participantsCount, 10);

    if (t.length < VALIDATION_LIMITS.eventTitleMin || t.length > VALIDATION_LIMITS.eventTitleMax) {
      setFormError('Título deve ter entre 3 e 80 caracteres.');
      return;
    }
    if (d.length < VALIDATION_LIMITS.eventDateMin || d.length > VALIDATION_LIMITS.eventDateMax) {
      setFormError('Informe a data do evento (4 a 40 caracteres).');
      return;
    }
    if (l.length < VALIDATION_LIMITS.eventLocationMin || l.length > VALIDATION_LIMITS.eventLocationMax) {
      setFormError('Informe o local do evento.');
      return;
    }
    if (s.length < VALIDATION_LIMITS.eventSummaryMin || s.length > VALIDATION_LIMITS.eventSummaryMax) {
      setFormError('Resumo deve ter entre 10 e 500 caracteres.');
      return;
    }
    if (Number.isNaN(p) || p < 1 || p > 200) {
      setFormError('Número de participantes deve estar entre 1 e 200.');
      return;
    }

    const cleanImageUrl = imageUrl.trim();
    if (
      cleanImageUrl &&
      !cleanImageUrl.startsWith('media://') &&
      !cleanImageUrl.startsWith('https://') &&
      !cleanImageUrl.startsWith('http://') &&
      !cleanImageUrl.startsWith('/')
    ) {
      setFormError('A imagem deve ser enviada por upload ou usar uma URL válida.');
      return;
    }

    setSaving(true);
    try {
      const id = `evt_${Date.now()}`;
      await setDoc(doc(db, 'events', id), {
        authorUid: user.uid,
        title: t,
        category,
        eventDate: d,
        location: l,
        summary: s,
        participantsCount: p,
        imageKey,
        sceneLabel: sceneLabel.trim().slice(0, 80),
        imageUrl: cleanImageUrl,
        isPublic: true,
        createdAt: serverTimestamp(),
      });
      audioEngine.playSfx('confirm');
      setTitle('');
      setEventDate('');
      setLocation('');
      setSummary('');
      setParticipantsCount('40');
      setSceneLabel('');
      setImageUrl('');
      setShowCreate(false);
      setActiveTab('galeria');
      if (filter !== 'Todos' && filter !== category) {
        setFilter('Todos');
      }
      await loadEvents();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'events');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteEvent = async (evt: GuildEventRecord) => {
    if (!isAdmin || evt.isLocalBaseline || deletingId) return;
    setDeletingId(evt.id);
    try {
      await deleteDoc(doc(db, 'events', evt.id));
      audioEngine.playSfx('click');
      setConfirmDeleteId(null);
      setActiveEvent((curr) => (curr?.id === evt.id ? null : curr));
      await loadEvents();
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `events/${evt.id}`);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <section className="relative z-10 max-w-[1200px] mx-auto px-5 md:px-8 py-14 md:py-20">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-8">
        <div>
          <p className="text-xs tracking-[0.2em] text-[#c9a14a] mb-2">
            {activeTab === 'galeria' ? pages.eventsEyebrow : 'Álbum da Irmandade'}
          </p>
          <h1 className="font-display text-3xl md:text-5xl font-semibold text-[#f2ece1] mb-3">
            {activeTab === 'galeria' ? pages.eventsTitle : 'Álbum de Imagens da Guilda'}
          </h1>
          <p className="text-sm md:text-base text-[#bfb5a5] max-w-2xl">
            {activeTab === 'galeria'
              ? pages.eventsSubtitle
              : 'Acervo independente de fotos e capturas enviadas pela guilda, separado das crônicas oficiais da galeria.'}
          </p>
        </div>

        {isAdmin && activeTab === 'galeria' && (
          <button
            type="button"
            onClick={() => {
              audioEngine.playSfx('open');
              if (filter !== 'Todos') {
                setCategory(filter);
              }
              setShowCreate(true);
            }}
            className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#c9a14a] text-[#090807] text-sm font-semibold hover:bg-[#e6c678] transition-colors cursor-pointer whitespace-nowrap self-start md:self-auto"
          >
            <Plus className="w-4 h-4" />
            Registrar evento
          </button>
        )}
      </div>

      {/* Dedicated View Switcher separating Galeria de Eventos from Álbum de Imagens */}
      <div
        role="tablist"
        aria-label="Alternar entre Galeria de Eventos e Álbum de Imagens da Guilda"
        className="flex flex-wrap items-center gap-2 mb-10 pb-6 border-b border-[#c9a14a]/20"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'galeria'}
          onClick={() => {
            audioEngine.playSfx('nav');
            setActiveTab('galeria');
          }}
          className={`px-5 py-2.5 text-sm font-medium border transition-colors cursor-pointer whitespace-nowrap ${
            activeTab === 'galeria'
              ? 'bg-[#c9a14a] text-[#090807] border-[#c9a14a] font-semibold'
              : 'bg-[#12100d] text-[#cfc6b6] border-[#c9a14a]/22 hover:border-[#c9a14a]/50 hover:text-[#f2ece1]'
          }`}
        >
          Galeria de Eventos
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'album'}
          onClick={() => {
            audioEngine.playSfx('nav');
            setActiveTab('album');
          }}
          className={`px-5 py-2.5 text-sm font-medium border transition-colors cursor-pointer whitespace-nowrap ${
            activeTab === 'album'
              ? 'bg-[#c9a14a] text-[#090807] border-[#c9a14a] font-semibold'
              : 'bg-[#12100d] text-[#cfc6b6] border-[#c9a14a]/22 hover:border-[#c9a14a]/50 hover:text-[#f2ece1]'
          }`}
        >
          Álbum de Imagens da Guilda
        </button>
      </div>

      {activeTab === 'galeria' ? (
        <>
          {/* Category Filter Buttons */}
          <div className="flex flex-wrap items-center gap-1 p-1 bg-[#14110d] border border-[#c9a14a]/20 w-fit mb-10">
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => {
                  audioEngine.playSfx('click');
                  setFilter(cat);
                }}
                className={`px-3.5 py-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  filter === cat
                    ? 'bg-[#c9a14a] text-[#090807]'
                    : 'text-[#bfb5a5] hover:text-[#f2ece1]'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>

          {/* Gallery Grid */}
          {filtered.length === 0 ? (
            <OrnateFrame className="py-14 px-6 text-center space-y-4">
              {filter === 'Jogador Destaque' && (
                <Crown className="w-8 h-8 text-[#e6c678]/65 mx-auto" />
              )}
              <p className="font-display text-lg text-[#f2ece1]">
                {filter === 'Todos'
                  ? 'Nenhum evento publicado na galeria ainda'
                  : `Nenhum registro em "${filter}" na Galeria de Eventos`}
              </p>
              <p className="text-sm text-[#a69c8c] max-w-md mx-auto">
                {filter === 'Jogador Destaque'
                  ? 'Publicações do Álbum de Imagens da Guilda são independentes e não aparecem aqui. Publique um registro na categoria Jogador Destaque dentro da Galeria de Eventos.'
                  : 'Publicações do Álbum de Imagens da Guilda são independentes e não aparecem nesta galeria.'}
              </p>
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    audioEngine.playSfx('open');
                    setCategory(filter === 'Todos' ? 'Node War' : filter);
                    setShowCreate(true);
                  }}
                  className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#c9a14a] text-[#090807] text-xs font-semibold hover:bg-[#e6c678] transition-colors cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  {filter === 'Jogador Destaque'
                    ? 'Publicar Jogador Destaque'
                    : 'Registrar evento'}
                </button>
              )}
            </OrnateFrame>
          ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-stretch">
            {filtered.map((evt, idx) => {
              const isHighlight = evt.category === 'Jogador Destaque';
              return (
              <motion.article
                key={evt.id}
                initial={{ opacity: 0, y: 16 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.15 }}
                transition={{ duration: 0.4, delay: idx * 0.05 }}
                className={`flex flex-col border bg-[#12100d] transition-colors overflow-hidden ${
                  isHighlight
                    ? 'border-[#e6c678]/60 shadow-[0_0_24px_rgba(230,198,120,0.1)] hover:border-[#f0d28a]'
                    : 'border-[#c9a14a]/24 hover:border-[#c9a14a]/52'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    audioEngine.playSfx('open');
                    setActiveEvent(evt);
                  }}
                  className="group flex-1 flex flex-col text-left cursor-pointer"
                >
                  <div className="relative aspect-[16/9] w-full overflow-hidden bg-[#1a1510]">
                    <img
                      src={resolveEventImage(evt, mediaMap)}
                      alt={evt.title}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-[1.04]"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-[#12100d] via-transparent to-transparent" />
                  </div>

                  <div className="p-6 flex-1 flex flex-col justify-between">
                    <div>
                      <p className={`text-xs mb-2 inline-flex items-center gap-1.5 ${isHighlight ? 'text-[#f0d28a] font-medium' : 'text-[#c9a14a]'}`}>
                        {isHighlight && <Crown className="w-3.5 h-3.5 shrink-0" />}
                        <span>
                          {evt.category} · {evt.eventDate} · {evt.participantsCount} presentes
                        </span>
                      </p>
                      <h2 className="font-display text-xl font-semibold text-[#f2ece1] mb-2 group-hover:text-[#e6c678] transition-colors">
                        {evt.title}
                      </h2>
                      <p className="text-sm text-[#bfb5a5] leading-relaxed line-clamp-3">
                        {evt.summary}
                      </p>
                    </div>
                    <p className="text-xs text-[#8e8474] mt-5 pt-4 border-t border-[#c9a14a]/14">
                      {evt.location} · {getEventSceneLabel(evt)}
                    </p>
                  </div>
                </button>

                {isAdmin && !evt.isLocalBaseline && (
                  <div className="px-6 py-3 border-t border-[#c9a14a]/14 bg-[#0f0d0a] flex flex-wrap items-center justify-end gap-2">
                    {confirmDeleteId === evt.id ? (
                      <>
                        <button
                          type="button"
                          disabled={deletingId === evt.id}
                          onClick={() => void handleDeleteEvent(evt)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#9e2424] text-[#f8e7e7] hover:bg-[#b82d2d] cursor-pointer disabled:opacity-50"
                        >
                          {deletingId === evt.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="w-3.5 h-3.5" />
                          )}
                          {deletingId === evt.id ? 'Excluindo...' : 'Confirmar exclusão'}
                        </button>
                        <button
                          type="button"
                          disabled={deletingId === evt.id}
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-3 py-1.5 text-xs text-[#cfc6b6] border border-[#c9a14a]/25 hover:text-[#f2ece1] cursor-pointer disabled:opacity-50"
                        >
                          Cancelar
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        aria-label={`Excluir publicação ${evt.title}`}
                        onClick={() => setConfirmDeleteId(evt.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs text-[#e07a7a] border border-[#9e2424]/50 hover:bg-[#9e2424]/20 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Excluir publicação
                      </button>
                    )}
                  </div>
                )}
              </motion.article>
              );
            })}
          </div>
          )}
        </>
      ) : (
        <EventAlbumSection hideHeader />
      )}

      {/* Lightbox Detail Modal */}
      <AnimatePresence>
        {activeEvent && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/86 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={() => setActiveEvent(null)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 10 }}
              transition={{ duration: 0.2 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-3xl max-h-[92vh] overflow-y-auto"
            >
              <OrnateFrame className="bg-[#12100d] overflow-hidden">
                <div className="relative aspect-[16/9] w-full bg-[#1a1510]">
                  <img
                    src={resolveEventImage(activeEvent, mediaMap)}
                    alt={activeEvent.title}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                  <button
                    type="button"
                    aria-label="Fechar imagem"
                    onClick={() => setActiveEvent(null)}
                    className="absolute top-4 right-4 p-2 bg-[#090807]/80 border border-[#c9a14a]/40 text-[#f2ece1] hover:text-[#e6c678] cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div className="p-7 md:p-8">
                  <p className="text-xs text-[#c9a14a] mb-2">
                    {activeEvent.category} · {getEventSceneLabel(activeEvent)}
                  </p>
                  <h2 className="font-display text-2xl md:text-3xl font-semibold text-[#f2ece1] mb-4">
                    {activeEvent.title}
                  </h2>

                  <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-[#a69c8c] mb-5">
                    <span className="inline-flex items-center gap-1.5">
                      <Calendar className="w-3.5 h-3.5 text-[#c9a14a]" />
                      {activeEvent.eventDate}
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-[#c9a14a]" />
                      {activeEvent.location}
                    </span>
                    <span className="inline-flex items-center gap-1.5 tabular-nums">
                      <Users className="w-3.5 h-3.5 text-[#c9a14a]" />
                      {activeEvent.participantsCount} guerreiros
                    </span>
                  </div>

                  <p className="text-sm md:text-base text-[#d2c9b8] leading-relaxed">
                    {activeEvent.summary}
                  </p>

                  {isAdmin && !activeEvent.isLocalBaseline && (
                    <div className="mt-6 pt-4 border-t border-[#c9a14a]/16 flex flex-wrap justify-end gap-2">
                      {confirmDeleteId === activeEvent.id ? (
                        <>
                          <button
                            type="button"
                            disabled={deletingId === activeEvent.id}
                            onClick={() => void handleDeleteEvent(activeEvent)}
                            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-[#9e2424] text-[#f8e7e7] hover:bg-[#b82d2d] cursor-pointer disabled:opacity-50"
                          >
                            {deletingId === activeEvent.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Trash2 className="w-3.5 h-3.5" />
                            )}
                            {deletingId === activeEvent.id ? 'Excluindo...' : 'Confirmar exclusão'}
                          </button>
                          <button
                            type="button"
                            disabled={deletingId === activeEvent.id}
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-4 py-2 text-xs text-[#cfc6b6] border border-[#c9a14a]/25 hover:text-[#f2ece1] cursor-pointer disabled:opacity-50"
                          >
                            Cancelar
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(activeEvent.id)}
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs text-[#e07a7a] border border-[#9e2424]/50 hover:bg-[#9e2424]/20 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Excluir publicação
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </OrnateFrame>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Admin Publish Event Modal */}
      <AnimatePresence>
        {showCreate && isAdmin && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={() => setShowCreate(false)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-xl"
            >
              <OrnateFrame className="p-7 bg-[#14110d]">
                <div className="flex items-center justify-between mb-5">
                  <h2 className="font-display text-2xl font-semibold text-[#f2ece1]">
                    Publicar crônica de evento
                  </h2>
                  <button
                    type="button"
                    aria-label="Fechar modal"
                    onClick={() => setShowCreate(false)}
                    className="p-2 text-[#a69c8c] hover:text-[#f2ece1] cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <form onSubmit={(e) => void handlePublishEvent(e)} className="space-y-4">
                  <div>
                    <label className="block text-xs text-[#c9a14a] mb-1.5">Título</label>
                    <input
                      type="text"
                      required
                      maxLength={80}
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      className="w-full px-3.5 py-2.5 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm text-[#f2ece1]"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs text-[#c9a14a] mb-1.5">Categoria</label>
                      <select
                        value={category}
                        onChange={(e) => setCategory(e.target.value as EventCategory)}
                        className="w-full px-3 py-2.5 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm text-[#f2ece1]"
                      >
                        {(['Node War', 'Chefe Mundial', 'Expedição Marítima', 'Encontro', 'Sorteio', 'Jogador Destaque'] as EventCategory[]).map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs text-[#c9a14a] mb-1.5">Data</label>
                      <input
                        type="text"
                        required
                        maxLength={40}
                        placeholder="Ex.: 20 de Dezembro de 2026"
                        value={eventDate}
                        onChange={(e) => setEventDate(e.target.value)}
                        className="w-full px-3.5 py-2.5 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm text-[#f2ece1]"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div className="sm:col-span-2">
                      <label className="block text-xs text-[#c9a14a] mb-1.5">Local</label>
                      <input
                        type="text"
                        required
                        maxLength={60}
                        placeholder="Ex.: Calpheon · Valência 1"
                        value={location}
                        onChange={(e) => setLocation(e.target.value)}
                        className="w-full px-3.5 py-2.5 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm text-[#f2ece1]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-[#c9a14a] mb-1.5">Presentes</label>
                      <input
                        type="number"
                        min={1}
                        max={200}
                        required
                        value={participantsCount}
                        onChange={(e) => setParticipantsCount(e.target.value)}
                        className="w-full px-3.5 py-2.5 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm font-mono tabular-nums text-[#f2ece1]"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs text-[#c9a14a] mb-1.5">Cenário padrão da galeria</label>
                    <input
                      type="text"
                      maxLength={80}
                      placeholder="Ex.: Cerco e Guerra de Nós"
                      value={sceneLabel}
                      onChange={(e) => setSceneLabel(e.target.value)}
                      className="w-full px-3.5 py-2.5 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm text-[#f2ece1] placeholder:text-[#786e5e]"
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="block text-xs text-[#c9a14a]">
                      Imagem personalizada (upload ou URL)
                    </label>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={async (ev) => {
                          const file = ev.target.files?.[0];
                          ev.target.value = '';
                          if (!file || !user || !isAdmin) return;
                          setFormError(null);
                          setUploadingImg(true);
                          try {
                            const rec = await uploadSiteMedia({
                              slotId: `evt_img_${Date.now()}`,
                              file,
                              uid: user.uid,
                              profile: UPLOAD_PROFILES.event,
                            });
                            registerUploadedMedia(rec);
                            setImageUrl(makeMediaRef(rec.id));
                            audioEngine.playSfx('confirm');
                          } catch (err) {
                            setFormError(err instanceof Error ? err.message : 'Falha no upload da imagem.');
                          } finally {
                            setUploadingImg(false);
                          }
                        }}
                      />
                      <button
                        type="button"
                        disabled={uploadingImg}
                        onClick={() => fileInputRef.current?.click()}
                        className="inline-flex items-center justify-center gap-2 px-3.5 py-2 border border-[#c9a14a]/45 text-xs font-medium text-[#e6c678] hover:border-[#e6c678] cursor-pointer shrink-0 disabled:opacity-50"
                      >
                        {uploadingImg ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Upload className="w-3.5 h-3.5" />
                        )}
                        {uploadingImg ? 'Enviando...' : 'Fazer upload'}
                      </button>
                      <input
                        type="text"
                        maxLength={500}
                        placeholder="ou cole https://..."
                        value={imageUrl}
                        onChange={(e) => setImageUrl(e.target.value)}
                        className="flex-1 px-3.5 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-xs text-[#f2ece1]"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs text-[#c9a14a] mb-1.5">Relato da campanha</label>
                    <textarea
                      rows={3}
                      required
                      maxLength={500}
                      value={summary}
                      onChange={(e) => setSummary(e.target.value)}
                      className="w-full px-3.5 py-2.5 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm text-[#f2ece1] resize-none"
                    />
                  </div>
                  {formError && <p className="text-xs text-[#e07a7a]">{formError}</p>}
                  <div className="flex justify-end gap-3 pt-3 border-t border-[#c9a14a]/16">
                    <button
                      type="button"
                      onClick={() => setShowCreate(false)}
                      className="px-4 py-2 text-xs text-[#cfc6b6] border border-[#c9a14a]/25 cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={saving}
                      className="px-5 py-2 text-xs font-semibold bg-[#c9a14a] text-[#090807] hover:bg-[#e6c678] cursor-pointer disabled:opacity-60"
                    >
                      {saving ? 'Publicando...' : 'Publicar'}
                    </button>
                  </div>
                </form>
              </OrnateFrame>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
