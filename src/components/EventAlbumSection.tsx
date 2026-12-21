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
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  ChevronLeft,
  ChevronRight,
  Edit3,
  ImagePlus,
  Loader2,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { useSiteContent } from '../contexts/SiteContentContext';
import { audioEngine } from '../lib/audio';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  GUILD_ASSETS,
  type EventAlbumPhotoRecord,
  type EventCategory,
} from '../lib/guildData';
import {
  UPLOAD_PROFILES,
  deleteSiteMedia,
  makeMediaRef,
  uploadSiteMedia,
} from '../lib/mediaUpload';
import { OrnateFrame } from './OrnateFrame';

type AlbumCategoryFilter = 'Todos' | EventCategory;

const CATEGORIES: AlbumCategoryFilter[] = [
  'Todos',
  'Node War',
  'Chefe Mundial',
  'Expedição Marítima',
  'Encontro',
  'Sorteio',
  'Jogador Destaque do Mês',
];

const EVENT_CATEGORIES: EventCategory[] = [
  'Node War',
  'Chefe Mundial',
  'Expedição Marítima',
  'Encontro',
  'Sorteio',
  'Jogador Destaque do Mês',
];

interface EventAlbumSectionProps {
  compact?: boolean;
}

export function EventAlbumSection({ compact = false }: EventAlbumSectionProps) {
  const { user, isAdmin } = useAuth();
  const { resolveUrl, registerUploadedMedia, removeUploadedMedia } = useSiteContent();

  const [photos, setPhotos] = useState<EventAlbumPhotoRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<AlbumCategoryFilter>('Todos');
  const [uploading, setUploading] = useState(false);
  const [replacingId, setReplacingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [editing, setEditing] = useState<EventAlbumPhotoRecord | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editCaption, setEditCaption] = useState('');
  const [editCategory, setEditCategory] = useState<EventCategory>('Node War');
  const [editOrder, setEditOrder] = useState('0');
  const [savingEdit, setSavingEdit] = useState(false);

  const multiFileRef = useRef<HTMLInputElement | null>(null);
  const replaceFileRef = useRef<HTMLInputElement | null>(null);
  const pendingReplaceRef = useRef<EventAlbumPhotoRecord | null>(null);

  const flashOk = (text: string) => {
    audioEngine.playSfx('confirm');
    setNotice({ type: 'ok', text });
    window.setTimeout(() => setNotice(null), 4000);
  };

  const flashErr = (text: string) => {
    setNotice({ type: 'err', text });
  };

  const loadAlbum = useCallback(async () => {
    setLoading(true);
    try {
      const snap = await getDocs(
        query(collection(db, 'eventAlbum'), where('isPublic', '==', true), limit(40))
      );
      const list: EventAlbumPhotoRecord[] = snap.docs
        .map((d) => {
          const data = d.data();
          return {
            id: d.id,
            title: String(data.title ?? ''),
            caption: String(data.caption ?? ''),
            category: (data.category as EventCategory) ?? 'Encontro',
            imageRef: String(data.imageRef ?? ''),
            mediaId: data.mediaId ? String(data.mediaId) : undefined,
            order: Number(data.order ?? 0),
            isPublic: Boolean(data.isPublic),
            updatedAt: data.updatedAt?.toDate ? data.updatedAt.toDate() : null,
          };
        })
        .sort(
          (a, b) =>
            a.order - b.order ||
            (b.updatedAt?.getTime() ?? 0) - (a.updatedAt?.getTime() ?? 0)
        );
      setPhotos(list);
    } catch (error) {
      console.error('Erro ao carregar álbum de eventos:', error);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAlbum();
  }, [loadAlbum]);

  const filtered = useMemo(
    () =>
      filter === 'Todos'
        ? photos
        : photos.filter((p) => p.category === filter),
    [photos, filter]
  );

  useEffect(() => {
    if (lightboxIndex === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxIndex(null);
      if (e.key === 'ArrowRight') {
        setLightboxIndex((prev) =>
          prev === null ? null : (prev + 1) % Math.max(1, filtered.length)
        );
      }
      if (e.key === 'ArrowLeft') {
        setLightboxIndex((prev) =>
          prev === null
            ? null
            : (prev - 1 + Math.max(1, filtered.length)) % Math.max(1, filtered.length)
        );
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxIndex, filtered.length]);

  const handleUploadFiles = async (files: FileList | File[]) => {
    if (!user || !isAdmin) return;
    const list = Array.from(files).filter((f) => f.type.startsWith('image/'));
    if (list.length === 0) {
      flashErr('Selecione arquivos de imagem válidos (PNG, JPG ou WebP).');
      return;
    }

    setUploading(true);
    setNotice(null);
    let added = 0;
    const baseCategory: EventCategory = filter === 'Todos' ? 'Node War' : filter;

    try {
      for (let i = 0; i < list.length; i++) {
        const file = list[i];
        const stamp = `${Date.now()}_${i}`;
        const photoId = `alb_${stamp}`;
        const mediaId = `alb_img_${stamp}`;
        const rec = await uploadSiteMedia({
          slotId: mediaId,
          file,
          uid: user.uid,
          profile: UPLOAD_PROFILES.event,
        });
        registerUploadedMedia(rec);

        const cleanTitle =
          file.name
            .replace(/\.[^/.]+$/, '')
            .replace(/[_-]+/g, ' ')
            .trim()
            .slice(0, 80) || 'Registro da Guilda';

        await setDoc(doc(db, 'eventAlbum', photoId), {
          title: cleanTitle.length >= 2 ? cleanTitle : 'Foto da Guilda',
          caption: '',
          category: baseCategory,
          imageRef: makeMediaRef(mediaId),
          mediaId,
          order: photos.length + i,
          isPublic: true,
          updatedBy: user.uid,
          updatedAt: serverTimestamp(),
        });
        added++;
      }
      await loadAlbum();
      flashOk(
        `${added} ${added === 1 ? 'foto adicionada' : 'fotos adicionadas'} ao álbum de eventos.`
      );
    } catch (error) {
      flashErr(error instanceof Error ? error.message : 'Não foi possível enviar as imagens.');
    } finally {
      setUploading(false);
    }
  };

  const handleReplacePhoto = async (photo: EventAlbumPhotoRecord, file: File | undefined) => {
    if (!user || !isAdmin || !file) return;
    setReplacingId(photo.id);
    setNotice(null);
    try {
      const targetMediaId = photo.mediaId || `alb_img_${photo.id}_${Date.now()}`;
      const rec = await uploadSiteMedia({
        slotId: targetMediaId,
        file,
        uid: user.uid,
        profile: UPLOAD_PROFILES.event,
      });
      registerUploadedMedia(rec);

      await updateDoc(doc(db, 'eventAlbum', photo.id), {
        imageRef: makeMediaRef(targetMediaId),
        mediaId: targetMediaId,
        updatedBy: user.uid,
        updatedAt: serverTimestamp(),
      });
      await loadAlbum();
      flashOk(`Imagem de "${photo.title}" atualizada com sucesso.`);
    } catch (error) {
      flashErr(error instanceof Error ? error.message : 'Falha ao trocar a imagem.');
    } finally {
      setReplacingId(null);
      pendingReplaceRef.current = null;
    }
  };

  const openEditModal = (photo: EventAlbumPhotoRecord) => {
    audioEngine.playSfx('open');
    setEditing(photo);
    setEditTitle(photo.title);
    setEditCaption(photo.caption);
    setEditCategory(photo.category);
    setEditOrder(String(photo.order));
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !isAdmin || !editing) return;
    const cleanTitle = editTitle.trim().slice(0, 80);
    if (cleanTitle.length < 2) {
      flashErr('O título precisa ter ao menos 2 caracteres.');
      return;
    }
    setSavingEdit(true);
    try {
      await updateDoc(doc(db, 'eventAlbum', editing.id), {
        title: cleanTitle,
        caption: editCaption.trim().slice(0, 240),
        category: editCategory,
        order: Math.max(0, Math.min(500, Number.parseInt(editOrder, 10) || 0)),
        updatedBy: user.uid,
        updatedAt: serverTimestamp(),
      });
      setEditing(null);
      await loadAlbum();
      flashOk('Detalhes da foto atualizados.');
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `eventAlbum/${editing.id}`);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDeletePhoto = async (photo: EventAlbumPhotoRecord) => {
    if (!isAdmin || deletingId) return;
    setDeletingId(photo.id);
    setNotice(null);
    try {
      await deleteDoc(doc(db, 'eventAlbum', photo.id));
      if (photo.mediaId) {
        try {
          await deleteSiteMedia(photo.mediaId);
          removeUploadedMedia(photo.mediaId);
        } catch {
          // Non-fatal if media doc was already removed
        }
      }
      setConfirmDeleteId(null);
      setEditing((curr) => (curr?.id === photo.id ? null : curr));
      setLightboxIndex(null);
      await loadAlbum();
      flashOk('Publicação excluída do álbum.');
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `eventAlbum/${photo.id}`);
    } finally {
      setDeletingId(null);
    }
  };

  const activePhoto =
    lightboxIndex !== null && filtered[lightboxIndex] ? filtered[lightboxIndex] : null;

  return (
    <div
      className={compact ? 'space-y-5' : 'space-y-6'}
      onDragOver={(e) => {
        if (!isAdmin) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        if (!isAdmin) return;
        e.preventDefault();
        setDragging(false);
        void handleUploadFiles(e.dataTransfer.files);
      }}
    >
      {/* Hidden file inputs */}
      <input
        ref={multiFileRef}
        type="file"
        multiple
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            void handleUploadFiles(e.target.files);
          }
          e.target.value = '';
        }}
      />
      <input
        ref={replaceFileRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const target = pendingReplaceRef.current;
          const file = e.target.files?.[0];
          e.target.value = '';
          if (target && file) {
            void handleReplacePhoto(target, file);
          }
        }}
      />

      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <p className="text-xs tracking-[0.2em] text-[#c9a14a] mb-1.5">
            Álbum da Irmandade
          </p>
          <h2 className={`font-display font-semibold text-[#f2ece1] ${compact ? 'text-xl' : 'text-2xl md:text-4xl'}`}>
            Álbum de Imagens de Eventos
          </h2>
          <p className="text-sm text-[#bfb5a5] mt-1">
            {isAdmin
              ? 'Envie novas fotos (clique ou arraste para cá), troque imagens existentes e organize por categoria.'
              : 'Capturas e registros visuais das campanhas, chefes e encontros da Guilda Durin.'}
          </p>
        </div>

        {isAdmin && (
          <button
            type="button"
            disabled={uploading}
            onClick={() => multiFileRef.current?.click()}
            className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#c9a14a] text-[#090807] text-xs font-semibold hover:bg-[#e6c678] transition-colors cursor-pointer shrink-0 self-start md:self-auto disabled:opacity-50"
          >
            {uploading ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <ImagePlus className="w-4 h-4" />
            )}
            {uploading ? 'Enviando fotos...' : 'Enviar fotos ao álbum'}
          </button>
        )}
      </div>

      {notice && (
        <div
          className={`px-4 py-2.5 border text-xs ${
            notice.type === 'ok'
              ? 'border-[#c9a14a]/45 bg-[#19150f] text-[#e6c678]'
              : 'border-[#9e2424]/55 bg-[#1c1010] text-[#f09a9a]'
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-[#14110d] border border-[#c9a14a]/20 w-fit">
        {CATEGORIES.map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => {
              audioEngine.playSfx('click');
              setFilter(cat);
              setLightboxIndex(null);
            }}
            className={`px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              filter === cat
                ? 'bg-[#c9a14a] text-[#090807]'
                : 'text-[#bfb5a5] hover:text-[#f2ece1]'
            }`}
          >
            {cat}
          </button>
        ))}
      </div>

      {/* Drag Overlay hint for Admin */}
      {isAdmin && dragging && (
        <div className="border-2 border-dashed border-[#e6c678] bg-[#19150f]/90 py-8 text-center text-sm text-[#e6c678]">
          Solte as imagens aqui para adicionar ao álbum de eventos
        </div>
      )}

      {/* Album Grid */}
      {loading ? (
        <div className="py-12 text-center text-sm text-[#a69c8c] border border-[#c9a14a]/16 bg-[#12100d]">
          Carregando álbum de imagens...
        </div>
      ) : filtered.length === 0 ? (
        <OrnateFrame className="py-14 px-6 text-center space-y-4">
          <p className="font-display text-lg text-[#f2ece1]">
            {photos.length === 0
              ? 'O álbum de eventos ainda está vazio'
              : 'Nenhuma foto nesta categoria'}
          </p>
          <p className="text-sm text-[#a69c8c] max-w-md mx-auto">
            {isAdmin
              ? 'Clique no botão abaixo ou arraste várias imagens para montar o álbum de eventos da guilda.'
              : 'Em breve os oficiais publicarão capturas das próximas guerras e expedições.'}
          </p>
          {isAdmin && (
            <button
              type="button"
              disabled={uploading}
              onClick={() => multiFileRef.current?.click()}
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#c9a14a] text-[#090807] text-xs font-semibold hover:bg-[#e6c678] cursor-pointer"
            >
              <Upload className="w-4 h-4" />
              Selecionar imagens
            </button>
          )}
        </OrnateFrame>
      ) : (
        <div className={`grid gap-5 ${compact ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3' : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'}`}>
          {filtered.map((photo, idx) => {
            const imgSrc = resolveUrl(photo.imageRef, GUILD_ASSETS.eventNodeWar);
            const isReplacing = replacingId === photo.id;
            return (
              <motion.article
                key={photo.id}
                initial={{ opacity: 0, y: 12 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.15 }}
                transition={{ duration: 0.3, delay: Math.min(idx, 6) * 0.04 }}
                className="group border border-[#c9a14a]/22 bg-[#12100d] overflow-hidden flex flex-col"
              >
                <button
                  type="button"
                  onClick={() => {
                    audioEngine.playSfx('open');
                    setLightboxIndex(idx);
                  }}
                  className="relative aspect-[16/9] w-full overflow-hidden bg-[#1a1510] cursor-pointer"
                >
                  <img
                    src={imgSrc}
                    alt={photo.title}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-[1.05]"
                  />
                  {isReplacing && (
                    <div className="absolute inset-0 bg-black/75 flex items-center justify-center">
                      <Loader2 className="w-6 h-6 text-[#e6c678] animate-spin" />
                    </div>
                  )}
                </button>

                <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                  <div>
                    <p className="text-[11px] text-[#c9a14a] mb-1">{photo.category}</p>
                    <h3 className="font-display text-base font-semibold text-[#f2ece1] truncate">
                      {photo.title}
                    </h3>
                    {photo.caption && (
                      <p className="text-xs text-[#bfb5a5] mt-1 line-clamp-2 leading-relaxed">
                        {photo.caption}
                      </p>
                    )}
                  </div>

                  {isAdmin && (
                    <div className="pt-3 border-t border-[#c9a14a]/14 flex flex-wrap items-center gap-1.5">
                      {confirmDeleteId === photo.id ? (
                        <>
                          <button
                            type="button"
                            disabled={deletingId === photo.id}
                            onClick={() => void handleDeletePhoto(photo)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium bg-[#9e2424] text-[#f8e7e7] hover:bg-[#b82d2d] cursor-pointer disabled:opacity-50"
                          >
                            {deletingId === photo.id ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Trash2 className="w-3 h-3" />
                            )}
                            {deletingId === photo.id ? 'Excluindo...' : 'Confirmar exclusão'}
                          </button>
                          <button
                            type="button"
                            disabled={deletingId === photo.id}
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-2.5 py-1.5 text-[11px] border border-[#c9a14a]/25 text-[#cfc6b6] hover:text-[#f2ece1] cursor-pointer disabled:opacity-50"
                          >
                            Cancelar
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            disabled={isReplacing}
                            onClick={() => {
                              pendingReplaceRef.current = photo;
                              replaceFileRef.current?.click();
                            }}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] border border-[#c9a14a]/35 text-[#e6c678] hover:border-[#e6c678] cursor-pointer disabled:opacity-50"
                          >
                            <RefreshCw className={`w-3 h-3 ${isReplacing ? 'animate-spin' : ''}`} />
                            Trocar foto
                          </button>
                          <button
                            type="button"
                            aria-label={`Editar ${photo.title}`}
                            onClick={() => openEditModal(photo)}
                            className="p-1.5 border border-[#c9a14a]/25 text-[#cfc6b6] hover:text-[#e6c678] cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            aria-label={`Excluir publicação ${photo.title}`}
                            onClick={() => setConfirmDeleteId(photo.id)}
                            className="ml-auto inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] border border-[#9e2424]/50 text-[#e07a7a] hover:bg-[#9e2424]/20 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            Excluir
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              </motion.article>
            );
          })}
        </div>
      )}

      {/* Lightbox Modal */}
      <AnimatePresence>
        {activePhoto && lightboxIndex !== null && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/90 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={() => setLightboxIndex(null)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-4xl"
            >
              <OrnateFrame className="bg-[#12100d] overflow-hidden">
                <div className="relative aspect-[16/9] bg-black">
                  <img
                    src={resolveUrl(activePhoto.imageRef, GUILD_ASSETS.eventNodeWar)}
                    alt={activePhoto.title}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-contain"
                  />
                  <button
                    type="button"
                    aria-label="Fechar foto"
                    onClick={() => setLightboxIndex(null)}
                    className="absolute top-3 right-3 p-2 bg-[#090807]/85 border border-[#c9a14a]/40 text-[#f2ece1] hover:text-[#e6c678] cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                  {filtered.length > 1 && (
                    <>
                      <button
                        type="button"
                        aria-label="Foto anterior"
                        onClick={() =>
                          setLightboxIndex(
                            (lightboxIndex - 1 + filtered.length) % filtered.length
                          )
                        }
                        className="absolute left-3 top-1/2 -translate-y-1/2 p-2 bg-[#090807]/85 border border-[#c9a14a]/40 text-[#f2ece1] hover:text-[#e6c678] cursor-pointer"
                      >
                        <ChevronLeft className="w-5 h-5" />
                      </button>
                      <button
                        type="button"
                        aria-label="Próxima foto"
                        onClick={() => setLightboxIndex((lightboxIndex + 1) % filtered.length)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 p-2 bg-[#090807]/85 border border-[#c9a14a]/40 text-[#f2ece1] hover:text-[#e6c678] cursor-pointer"
                      >
                        <ChevronRight className="w-5 h-5" />
                      </button>
                    </>
                  )}
                </div>
                <div className="p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <p className="text-xs text-[#c9a14a] mb-1">
                      {activePhoto.category} · {lightboxIndex + 1} / {filtered.length}
                    </p>
                    <h3 className="font-display text-xl font-semibold text-[#f2ece1]">
                      {activePhoto.title}
                    </h3>
                    {activePhoto.caption && (
                      <p className="text-sm text-[#cfc6b6] mt-1">{activePhoto.caption}</p>
                    )}
                  </div>
                  {isAdmin && (
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {confirmDeleteId === activePhoto.id ? (
                        <>
                          <button
                            type="button"
                            disabled={deletingId === activePhoto.id}
                            onClick={() => void handleDeletePhoto(activePhoto)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#9e2424] text-[#f8e7e7] text-xs font-medium hover:bg-[#b82d2d] cursor-pointer disabled:opacity-50"
                          >
                            {deletingId === activePhoto.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Trash2 className="w-3.5 h-3.5" />
                            )}
                            {deletingId === activePhoto.id ? 'Excluindo...' : 'Confirmar exclusão'}
                          </button>
                          <button
                            type="button"
                            disabled={deletingId === activePhoto.id}
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-3 py-2 border border-[#c9a14a]/30 text-xs text-[#cfc6b6] hover:text-[#f2ece1] cursor-pointer"
                          >
                            Cancelar
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              pendingReplaceRef.current = activePhoto;
                              replaceFileRef.current?.click();
                            }}
                            className="inline-flex items-center gap-2 px-4 py-2 border border-[#c9a14a]/45 text-xs font-medium text-[#e6c678] hover:border-[#e6c678] cursor-pointer"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                            Trocar esta foto
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(activePhoto.id)}
                            className="inline-flex items-center gap-2 px-4 py-2 border border-[#9e2424]/55 text-xs font-medium text-[#e07a7a] hover:bg-[#9e2424]/20 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Excluir publicação
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              </OrnateFrame>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Edit Photo Metadata Modal */}
      <AnimatePresence>
        {editing && isAdmin && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={() => setEditing(null)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md"
            >
              <OrnateFrame className="p-6 bg-[#14110d]">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="font-display text-xl font-semibold text-[#f2ece1]">
                    Editar foto do álbum
                  </h3>
                  <button
                    type="button"
                    aria-label="Fechar"
                    onClick={() => setEditing(null)}
                    className="p-1.5 text-[#a69c8c] hover:text-[#f2ece1] cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
                <form onSubmit={(e) => void handleSaveEdit(e)} className="space-y-3.5">
                  <div>
                    <label className="block text-xs text-[#c9a14a] mb-1">Título</label>
                    <input
                      type="text"
                      required
                      maxLength={80}
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      className="w-full px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm text-[#f2ece1]"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs text-[#c9a14a] mb-1">Categoria</label>
                      <select
                        value={editCategory}
                        onChange={(e) => setEditCategory(e.target.value as EventCategory)}
                        className="w-full px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-xs text-[#f2ece1]"
                      >
                        {EVENT_CATEGORIES.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs text-[#c9a14a] mb-1">Ordem</label>
                      <input
                        type="number"
                        min={0}
                        max={500}
                        value={editOrder}
                        onChange={(e) => setEditOrder(e.target.value)}
                        className="w-full px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-xs font-mono text-[#f2ece1]"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs text-[#c9a14a] mb-1">Legenda (opcional)</label>
                    <textarea
                      rows={3}
                      maxLength={240}
                      value={editCaption}
                      onChange={(e) => setEditCaption(e.target.value)}
                      className="w-full px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-xs text-[#f2ece1] resize-none"
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                    <button
                      type="button"
                      disabled={deletingId === editing.id}
                      onClick={() => void handleDeletePhoto(editing)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs text-[#e07a7a] border border-[#9e2424]/50 hover:bg-[#9e2424]/20 cursor-pointer disabled:opacity-50"
                    >
                      {deletingId === editing.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5" />
                      )}
                      Excluir publicação
                    </button>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setEditing(null)}
                        className="px-4 py-2 text-xs text-[#cfc6b6] border border-[#c9a14a]/25 cursor-pointer"
                      >
                        Cancelar
                      </button>
                      <button
                        type="submit"
                        disabled={savingEdit}
                        className="px-4 py-2 text-xs font-semibold bg-[#c9a14a] text-[#090807] hover:bg-[#e6c678] cursor-pointer disabled:opacity-50"
                      >
                        {savingEdit ? 'Salvando...' : 'Salvar'}
                      </button>
                    </div>
                  </div>
                </form>
              </OrnateFrame>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
