import { AnimatePresence, motion } from 'framer-motion';
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  ArrowLeft,
  CalendarClock,
  Edit3,
  Loader2,
  Lock,
  LogIn,
  Megaphone,
  MessageSquare,
  Pin,
  Plus,
  Search,
  Send,
  Shield,
  Swords,
  Trash2,
  Unlock,
  Users,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { audioEngine } from '../lib/audio';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  BDO_CLASSES,
  FORUM_CATEGORIES,
  FORUM_CATEGORY_DESCRIPTIONS,
  VALIDATION_LIMITS,
  formatShortDate,
  normalizeRank,
  type ForumCategory,
  type ForumReplyRecord,
  type ForumTopicRecord,
} from '../lib/guildData';
import { OrnateFrame } from './OrnateFrame';

type CategoryFilter = 'Todos' | ForumCategory;

const FILTER_TABS: CategoryFilter[] = ['Todos', ...FORUM_CATEGORIES];

function CategoryIcon({ category, className }: { category: ForumCategory; className?: string }) {
  if (category === 'Avisos') return <Megaphone className={className} />;
  if (category === 'Builds e Dúvidas') return <Swords className={className} />;
  if (category === 'Organizar Grupos') return <Users className={className} />;
  return <MessageSquare className={className} />;
}

export function ForumPage() {
  const { user, authReady, isAdmin, signingIn, signInWithGoogle, familyName, setFamilyName } =
    useAuth();

  const [topics, setTopics] = useState<ForumTopicRecord[]>([]);
  const [loadingTopics, setLoadingTopics] = useState(true);
  const [filter, setFilter] = useState<CategoryFilter>('Todos');
  const [search, setSearch] = useState('');

  const [activeTopicId, setActiveTopicId] = useState<string | null>(null);
  const [replies, setReplies] = useState<ForumReplyRecord[]>([]);
  const [loadingReplies, setLoadingReplies] = useState(false);
  const [replyDraft, setReplyDraft] = useState('');
  const [sendingReply, setSendingReply] = useState(false);
  const [replyError, setReplyError] = useState<string | null>(null);

  const [editingFamily, setEditingFamily] = useState(false);
  const [familyDraft, setFamilyDraft] = useState(familyName);

  const [showModal, setShowModal] = useState(false);
  const [editingTopic, setEditingTopic] = useState<ForumTopicRecord | null>(null);
  const [formCategory, setFormCategory] = useState<ForumCategory>('Builds e Dúvidas');
  const [formTitle, setFormTitle] = useState('');
  const [formContent, setFormContent] = useState('');
  const [formClass, setFormClass] = useState('');
  const [formGroupSize, setFormGroupSize] = useState('');
  const [formSchedule, setFormSchedule] = useState('');
  const [formPinned, setFormPinned] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [savingTopic, setSavingTopic] = useState(false);

  const [confirmDeleteTopicId, setConfirmDeleteTopicId] = useState<string | null>(null);
  const [deletingTopicId, setDeletingTopicId] = useState<string | null>(null);
  const [confirmDeleteReplyId, setConfirmDeleteReplyId] = useState<string | null>(null);
  const [deletingReplyId, setDeletingReplyId] = useState<string | null>(null);

  useEffect(() => {
    setFamilyDraft(familyName);
  }, [familyName]);

  // Real-time public topics feed
  useEffect(() => {
    setLoadingTopics(true);
    const q = query(
      collection(db, 'forumTopics'),
      where('isPublic', '==', true),
      limit(60)
    );

    const unsubscribe = onSnapshot(
      q,
      (snap) => {
        const list: ForumTopicRecord[] = snap.docs
          .map((d) => {
            const data = d.data();
            return {
              id: d.id,
              title: String(data.title ?? ''),
              content: String(data.content ?? ''),
              category: (data.category as ForumCategory) ?? 'Comunidade',
              authorUid: String(data.authorUid ?? ''),
              authorName: String(data.authorName ?? 'Aventureiro'),
              authorFamily: String(data.authorFamily ?? 'Durin'),
              authorRank: normalizeRank(data.authorRank),
              bdoClass: data.bdoClass ? String(data.bdoClass) : undefined,
              groupSize: typeof data.groupSize === 'number' ? data.groupSize : undefined,
              schedule: data.schedule ? String(data.schedule) : undefined,
              isPinned: Boolean(data.isPinned),
              isLocked: Boolean(data.isLocked),
              repliesCount: Number(data.repliesCount ?? 0),
              isPublic: Boolean(data.isPublic),
              createdAt: data.createdAt?.toDate ? data.createdAt.toDate() : null,
              updatedAt: data.updatedAt?.toDate ? data.updatedAt.toDate() : null,
            };
          })
          .sort((a, b) => {
            if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
            const ta = a.updatedAt?.getTime() ?? a.createdAt?.getTime() ?? 0;
            const tb = b.updatedAt?.getTime() ?? b.createdAt?.getTime() ?? 0;
            return tb - ta;
          });
        setTopics(list);
        setLoadingTopics(false);
      },
      (error) => {
        setLoadingTopics(false);
        console.error('Erro ao carregar fórum:', error);
      }
    );

    return unsubscribe;
  }, []);

  const activeTopic = useMemo(
    () => (activeTopicId ? topics.find((t) => t.id === activeTopicId) ?? null : null),
    [activeTopicId, topics]
  );

  // Real-time replies thread for the opened topic
  useEffect(() => {
    if (!activeTopicId) {
      setReplies([]);
      return;
    }

    setLoadingReplies(true);
    const q = query(collection(db, 'forumTopics', activeTopicId, 'replies'), limit(100));

    const unsubscribe = onSnapshot(
      q,
      (snap) => {
        const list: ForumReplyRecord[] = snap.docs
          .map((d) => {
            const data = d.data();
            return {
              id: d.id,
              topicId: String(data.topicId ?? activeTopicId),
              text: String(data.text ?? ''),
              authorUid: String(data.authorUid ?? ''),
              authorName: String(data.authorName ?? 'Aventureiro'),
              authorFamily: String(data.authorFamily ?? 'Durin'),
              authorRank: normalizeRank(data.authorRank),
              createdAt: data.createdAt?.toDate ? data.createdAt.toDate() : null,
            };
          })
          .sort((a, b) => {
            const ta = a.createdAt?.getTime() ?? Date.now();
            const tb = b.createdAt?.getTime() ?? Date.now();
            return ta - tb;
          });
        setReplies(list);
        setLoadingReplies(false);
      },
      (error) => {
        setLoadingReplies(false);
        console.error('Erro ao carregar respostas do tópico:', error);
      }
    );

    return unsubscribe;
  }, [activeTopicId]);

  const filteredTopics = useMemo(() => {
    const q = search.trim().toLowerCase();
    return topics.filter((t) => {
      if (filter !== 'Todos' && t.category !== filter) return false;
      if (!q) return true;
      return (
        t.title.toLowerCase().includes(q) ||
        t.content.toLowerCase().includes(q) ||
        t.authorFamily.toLowerCase().includes(q) ||
        (t.bdoClass ?? '').toLowerCase().includes(q)
      );
    });
  }, [topics, filter, search]);

  const categoryCounts = useMemo(() => {
    const counts: Record<CategoryFilter, number> = {
      Todos: topics.length,
      Avisos: 0,
      'Builds e Dúvidas': 0,
      'Organizar Grupos': 0,
      Comunidade: 0,
    };
    topics.forEach((t) => {
      counts[t.category] = (counts[t.category] ?? 0) + 1;
    });
    return counts;
  }, [topics]);

  const openCreateModal = () => {
    audioEngine.playSfx('open');
    setEditingTopic(null);
    const defaultCat: ForumCategory =
      filter !== 'Todos' && (filter !== 'Avisos' || isAdmin)
        ? filter
        : isAdmin
          ? 'Avisos'
          : 'Builds e Dúvidas';
    setFormCategory(defaultCat);
    setFormTitle('');
    setFormContent('');
    setFormClass('');
    setFormGroupSize('');
    setFormSchedule('');
    setFormPinned(false);
    setFormError(null);
    setShowModal(true);
  };

  const openEditModal = (topic: ForumTopicRecord) => {
    audioEngine.playSfx('open');
    setEditingTopic(topic);
    setFormCategory(topic.category);
    setFormTitle(topic.title);
    setFormContent(topic.content);
    setFormClass(topic.bdoClass ?? '');
    setFormGroupSize(topic.groupSize ? String(topic.groupSize) : '');
    setFormSchedule(topic.schedule ?? '');
    setFormPinned(topic.isPinned);
    setFormError(null);
    setShowModal(true);
  };

  const handleSaveTopic = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || savingTopic) return;
    setFormError(null);

    const title = formTitle.trim();
    const content = formContent.trim();
    const schedule = formSchedule.trim().slice(0, VALIDATION_LIMITS.forumScheduleMax);
    const groupSizeNum = formGroupSize.trim() ? Number.parseInt(formGroupSize, 10) : null;

    if (!isAdmin && formCategory === 'Avisos') {
      setFormError('Apenas administradores podem publicar na categoria Avisos.');
      return;
    }
    if (title.length < VALIDATION_LIMITS.forumTitleMin || title.length > VALIDATION_LIMITS.forumTitleMax) {
      setFormError('O título deve ter entre 3 e 100 caracteres.');
      return;
    }
    if (
      content.length < VALIDATION_LIMITS.forumContentMin ||
      content.length > VALIDATION_LIMITS.forumContentMax
    ) {
      setFormError('A mensagem deve ter entre 10 e 2000 caracteres.');
      return;
    }
    if (groupSizeNum !== null && (Number.isNaN(groupSizeNum) || groupSizeNum < 2 || groupSizeNum > 100)) {
      setFormError('Tamanho do grupo deve estar entre 2 e 100 jogadores.');
      return;
    }

    const cleanFamily = (familyName.trim() || 'Aventureiro').slice(0, 40);
    const cleanName = (user.displayName ?? cleanFamily).slice(0, 60);

    setSavingTopic(true);
    try {
      if (editingTopic) {
        const updatePayload: Record<string, unknown> = {
          title,
          content,
          category: isAdmin ? formCategory : formCategory === 'Avisos' ? editingTopic.category : formCategory,
          updatedAt: serverTimestamp(),
        };
        if (formClass) updatePayload.bdoClass = formClass;
        else updatePayload.bdoClass = deleteField();

        if (groupSizeNum !== null) updatePayload.groupSize = groupSizeNum;
        else updatePayload.groupSize = deleteField();

        if (schedule) updatePayload.schedule = schedule;
        else updatePayload.schedule = deleteField();

        if (isAdmin) {
          updatePayload.isPinned = formPinned;
        }

        await updateDoc(doc(db, 'forumTopics', editingTopic.id), updatePayload);
      } else {
        const id = `top_${user.uid.slice(0, 6)}_${Date.now()}`;
        const createPayload: Record<string, unknown> = {
          title,
          content,
          category: formCategory,
          authorUid: user.uid,
          authorName: cleanName,
          authorFamily: cleanFamily,
          authorRank: isAdmin ? 'Mestre' : 'Membro',
          isPinned: isAdmin ? formPinned : false,
          isLocked: false,
          repliesCount: 0,
          isPublic: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (formClass) createPayload.bdoClass = formClass;
        if (groupSizeNum !== null) createPayload.groupSize = groupSizeNum;
        if (schedule) createPayload.schedule = schedule;

        await setDoc(doc(db, 'forumTopics', id), createPayload);
        setActiveTopicId(id);
      }

      audioEngine.playSfx('confirm');
      setShowModal(false);
      setEditingTopic(null);
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'forumTopics');
    } finally {
      setSavingTopic(false);
    }
  };

  const handleTogglePin = async (topic: ForumTopicRecord) => {
    if (!isAdmin) return;
    try {
      await updateDoc(doc(db, 'forumTopics', topic.id), {
        isPinned: !topic.isPinned,
        updatedAt: serverTimestamp(),
      });
      audioEngine.playSfx('click');
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `forumTopics/${topic.id}`);
    }
  };

  const handleToggleLock = async (topic: ForumTopicRecord) => {
    if (!isAdmin) return;
    try {
      await updateDoc(doc(db, 'forumTopics', topic.id), {
        isLocked: !topic.isLocked,
        updatedAt: serverTimestamp(),
      });
      audioEngine.playSfx('click');
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `forumTopics/${topic.id}`);
    }
  };

  const handleDeleteTopic = async (topic: ForumTopicRecord) => {
    if (!user || (!isAdmin && topic.authorUid !== user.uid) || deletingTopicId) return;
    setDeletingTopicId(topic.id);
    try {
      await deleteDoc(doc(db, 'forumTopics', topic.id));
      audioEngine.playSfx('click');
      setConfirmDeleteTopicId(null);
      if (activeTopicId === topic.id) setActiveTopicId(null);
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `forumTopics/${topic.id}`);
    } finally {
      setDeletingTopicId(null);
    }
  };

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !activeTopic || sendingReply) return;
    if (activeTopic.isLocked && !isAdmin) return;
    setReplyError(null);

    const text = replyDraft.trim();
    if (text.length < VALIDATION_LIMITS.forumReplyMin || text.length > VALIDATION_LIMITS.forumReplyMax) {
      setReplyError('A resposta deve ter entre 1 e 1200 caracteres.');
      return;
    }

    const cleanFamily = (familyName.trim() || 'Aventureiro').slice(0, 40);
    const cleanName = (user.displayName ?? cleanFamily).slice(0, 60);
    const replyId = `rep_${user.uid.slice(0, 6)}_${Date.now()}`;

    setSendingReply(true);
    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'forumTopics', activeTopic.id, 'replies', replyId), {
        topicId: activeTopic.id,
        text,
        authorUid: user.uid,
        authorName: cleanName,
        authorFamily: cleanFamily,
        authorRank: isAdmin ? 'Mestre' : 'Membro',
        createdAt: serverTimestamp(),
      });
      batch.update(doc(db, 'forumTopics', activeTopic.id), {
        repliesCount: activeTopic.repliesCount + 1,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      audioEngine.playSfx('confirm');
      setReplyDraft('');
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `forumTopics/${activeTopic.id}/replies`);
    } finally {
      setSendingReply(false);
    }
  };

  const handleDeleteReply = async (reply: ForumReplyRecord) => {
    if (!user || !activeTopic || (!isAdmin && reply.authorUid !== user.uid) || deletingReplyId) {
      return;
    }
    setDeletingReplyId(reply.id);
    try {
      const batch = writeBatch(db);
      batch.delete(doc(db, 'forumTopics', activeTopic.id, 'replies', reply.id));
      if (activeTopic.repliesCount > 0) {
        batch.update(doc(db, 'forumTopics', activeTopic.id), {
          repliesCount: activeTopic.repliesCount - 1,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      audioEngine.playSfx('click');
      setConfirmDeleteReplyId(null);
    } catch (error) {
      handleFirestoreError(
        error,
        OperationType.DELETE,
        `forumTopics/${activeTopic.id}/replies/${reply.id}`
      );
    } finally {
      setDeletingReplyId(null);
    }
  };

  const availableFormCategories: ForumCategory[] = isAdmin
    ? FORUM_CATEGORIES
    : FORUM_CATEGORIES.filter((c) => c !== 'Avisos');

  return (
    <section className="relative z-10 max-w-[1200px] mx-auto px-5 md:px-8 py-14 md:py-20">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-10">
        <div>
          <p className="text-xs tracking-[0.2em] text-[#c9a14a] mb-2">
            Praça da Fortaleza · Em Tempo Real
          </p>
          <h1 className="font-display text-3xl md:text-5xl font-semibold text-[#f2ece1] mb-3">
            Fórum da Guilda
          </h1>
          <p className="text-sm md:text-base text-[#bfb5a5] max-w-2xl">
            Acompanhe avisos oficiais, tire dúvidas sobre builds, organize grupos para grind ou chefes e converse com toda a comunidade.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {user ? (
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#c9a14a] text-[#090807] text-sm font-semibold hover:bg-[#e6c678] transition-colors cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              Novo tópico
            </button>
          ) : (
            <button
              type="button"
              disabled={signingIn}
              onClick={() => {
                audioEngine.playSfx('click');
                void signInWithGoogle();
              }}
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#c9a14a] text-[#090807] text-sm font-semibold hover:bg-[#e6c678] transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
            >
              <LogIn className="w-4 h-4" />
              {signingIn ? 'Entrando...' : 'Entrar para participar'}
            </button>
          )}
        </div>
      </div>

      {/* Signed-in family bar */}
      {user && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 px-4 py-3 border border-[#c9a14a]/20 bg-[#12100d]/90 text-xs">
          <div className="flex items-center gap-2 text-[#bfb5a5]">
            <Shield className="w-3.5 h-3.5 text-[#c9a14a]" />
            <span>
              Publicando como{' '}
              <strong className="text-[#f2ece1] font-medium">
                {familyName.trim() || user.displayName || 'Aventureiro'}
              </strong>{' '}
              · {isAdmin ? 'Mestre' : 'Membro'}
            </span>
          </div>
          {editingFamily ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setFamilyName(familyDraft.trim().slice(0, 40));
                setEditingFamily(false);
                audioEngine.playSfx('confirm');
              }}
              className="flex items-center gap-2"
            >
              <input
                type="text"
                maxLength={40}
                value={familyDraft}
                onChange={(e) => setFamilyDraft(e.target.value)}
                placeholder="Nome de Família BDO"
                className="px-2.5 py-1 bg-[#090807] border border-[#c9a14a]/35 text-xs text-[#f2ece1]"
              />
              <button
                type="submit"
                className="px-2.5 py-1 bg-[#c9a14a] text-[#090807] font-semibold cursor-pointer"
              >
                Salvar
              </button>
              <button
                type="button"
                onClick={() => setEditingFamily(false)}
                className="px-2 py-1 text-[#a69c8c] hover:text-[#f2ece1] cursor-pointer"
              >
                Cancelar
              </button>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => setEditingFamily(true)}
              className="text-[#e6c678] hover:underline cursor-pointer"
            >
              Definir nome de família
            </button>
          )}
        </div>
      )}

      {/* Thread Detail View */}
      {activeTopic ? (
        <div className="space-y-6">
          <button
            type="button"
            onClick={() => {
              audioEngine.playSfx('click');
              setActiveTopicId(null);
              setConfirmDeleteTopicId(null);
              setConfirmDeleteReplyId(null);
              setReplyError(null);
            }}
            className="inline-flex items-center gap-2 text-xs text-[#c9a14a] hover:text-[#e6c678] cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            Voltar para todos os tópicos
          </button>

          <OrnateFrame className="p-6 md:p-8 bg-[#12100d]">
            <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-[#c9a14a]/16">
              <div className="space-y-2 min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#c9a14a]">
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <CategoryIcon category={activeTopic.category} className="w-3.5 h-3.5" />
                    {activeTopic.category}
                  </span>
                  {activeTopic.isPinned && (
                    <span className="inline-flex items-center gap-1 text-[#e6c678]">
                      <Pin className="w-3 h-3" />
                      Fixado
                    </span>
                  )}
                  {activeTopic.isLocked && (
                    <span className="inline-flex items-center gap-1 text-[#d19a72]">
                      <Lock className="w-3 h-3" />
                      Trancado
                    </span>
                  )}
                </div>

                <h2 className="font-display text-2xl md:text-3xl font-semibold text-[#f2ece1]">
                  {activeTopic.title}
                </h2>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#a69c8c]">
                  <span>
                    Família <strong className="text-[#e6dccb] font-medium">{activeTopic.authorFamily}</strong> ({activeTopic.authorRank})
                  </span>
                  <span>{formatShortDate(activeTopic.createdAt)}</span>
                  {activeTopic.bdoClass && (
                    <span className="inline-flex items-center gap-1 text-[#cfc6b6]">
                      <Swords className="w-3 h-3 text-[#c9a14a]" />
                      {activeTopic.bdoClass}
                    </span>
                  )}
                  {activeTopic.groupSize && (
                    <span className="inline-flex items-center gap-1 text-[#cfc6b6]">
                      <Users className="w-3 h-3 text-[#c9a14a]" />
                      Grupo: {activeTopic.groupSize} vagas
                    </span>
                  )}
                  {activeTopic.schedule && (
                    <span className="inline-flex items-center gap-1 text-[#cfc6b6]">
                      <CalendarClock className="w-3 h-3 text-[#c9a14a]" />
                      {activeTopic.schedule}
                    </span>
                  )}
                </div>
              </div>

              {user && (isAdmin || user.uid === activeTopic.authorUid) && (
                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  {isAdmin && (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleTogglePin(activeTopic)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] border border-[#c9a14a]/30 text-[#e6c678] hover:border-[#e6c678] cursor-pointer"
                      >
                        <Pin className="w-3 h-3" />
                        {activeTopic.isPinned ? 'Desfixar' : 'Fixar'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleToggleLock(activeTopic)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] border border-[#c9a14a]/30 text-[#cfc6b6] hover:text-[#e6c678] cursor-pointer"
                      >
                        {activeTopic.isLocked ? (
                          <>
                            <Unlock className="w-3 h-3" /> Destrancar
                          </>
                        ) : (
                          <>
                            <Lock className="w-3 h-3" /> Trancar
                          </>
                        )}
                      </button>
                    </>
                  )}
                  {(isAdmin || !activeTopic.isLocked) && (
                    <button
                      type="button"
                      onClick={() => openEditModal(activeTopic)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] border border-[#c9a14a]/30 text-[#cfc6b6] hover:text-[#e6c678] cursor-pointer"
                    >
                      <Edit3 className="w-3 h-3" />
                      Editar
                    </button>
                  )}
                  {confirmDeleteTopicId === activeTopic.id ? (
                    <>
                      <button
                        type="button"
                        disabled={deletingTopicId === activeTopic.id}
                        onClick={() => void handleDeleteTopic(activeTopic)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium bg-[#9e2424] text-[#f8e7e7] cursor-pointer disabled:opacity-50"
                      >
                        {deletingTopicId === activeTopic.id ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Trash2 className="w-3 h-3" />
                        )}
                        Confirmar
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteTopicId(null)}
                        className="px-2 py-1.5 text-[11px] border border-[#c9a14a]/25 text-[#cfc6b6] cursor-pointer"
                      >
                        Cancelar
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteTopicId(activeTopic.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] border border-[#9e2424]/50 text-[#e07a7a] hover:bg-[#9e2424]/20 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                      Excluir tópico
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="pt-6 text-sm md:text-base text-[#e4dccd] leading-relaxed whitespace-pre-wrap">
              {activeTopic.content}
            </div>
          </OrnateFrame>

          {/* Replies Thread */}
          <div className="space-y-4">
            <h3 className="font-display text-lg font-semibold text-[#f2ece1]">
              Respostas ({replies.length})
            </h3>

            {loadingReplies ? (
              <div className="py-10 text-center text-sm text-[#a69c8c] border border-[#c9a14a]/16 bg-[#12100d]">
                Carregando respostas...
              </div>
            ) : replies.length === 0 ? (
              <div className="py-10 text-center text-sm text-[#a69c8c] border border-[#c9a14a]/16 bg-[#12100d]">
                Nenhuma resposta ainda. Seja o primeiro a contribuir neste tópico.
              </div>
            ) : (
              <div className="space-y-3">
                {replies.map((reply) => (
                  <article
                    key={reply.id}
                    className="p-5 border border-[#c9a14a]/18 bg-[#12100d]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                      <div className="text-xs text-[#a69c8c]">
                        <strong className="text-[#e6c678] font-medium">
                          {reply.authorFamily}
                        </strong>{' '}
                        · {reply.authorRank} · {formatShortDate(reply.createdAt)}
                      </div>
                      {user && (isAdmin || user.uid === reply.authorUid) && (
                        <div className="flex items-center gap-1.5">
                          {confirmDeleteReplyId === reply.id ? (
                            <>
                              <button
                                type="button"
                                disabled={deletingReplyId === reply.id}
                                onClick={() => void handleDeleteReply(reply)}
                                className="px-2 py-1 text-[11px] bg-[#9e2424] text-[#f8e7e7] cursor-pointer"
                              >
                                Confirmar
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteReplyId(null)}
                                className="px-2 py-1 text-[11px] text-[#a69c8c] cursor-pointer"
                              >
                                Cancelar
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              aria-label="Excluir resposta"
                              onClick={() => setConfirmDeleteReplyId(reply.id)}
                              className="inline-flex items-center gap-1 text-[11px] text-[#e07a7a] hover:underline cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                              Excluir
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                    <p className="text-sm text-[#e4dccd] leading-relaxed whitespace-pre-wrap">
                      {reply.text}
                    </p>
                  </article>
                ))}
              </div>
            )}

            {/* Reply Composer */}
            {!authReady ? null : !user ? (
              <OrnateFrame className="p-6 text-center bg-[#12100d]">
                <p className="text-sm text-[#bfb5a5] mb-4">
                  Entre com sua conta Google para responder e interagir em tempo real neste tópico.
                </p>
                <button
                  type="button"
                  onClick={() => void signInWithGoogle()}
                  className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#c9a14a] text-[#090807] text-xs font-semibold hover:bg-[#e6c678] cursor-pointer"
                >
                  <LogIn className="w-4 h-4" />
                  Entrar com Google
                </button>
              </OrnateFrame>
            ) : activeTopic.isLocked && !isAdmin ? (
              <div className="p-4 border border-[#c9a14a]/22 bg-[#14110d] text-xs text-[#d19a72] inline-flex items-center gap-2 w-full">
                <Lock className="w-4 h-4 shrink-0" />
                Este tópico está trancado pela liderança e não aceita novas respostas.
              </div>
            ) : (
              <form
                onSubmit={(e) => void handleSendReply(e)}
                className="p-5 border border-[#c9a14a]/24 bg-[#12100d] space-y-3"
              >
                <label className="block text-xs text-[#c9a14a]">Escrever resposta</label>
                <textarea
                  rows={3}
                  required
                  maxLength={VALIDATION_LIMITS.forumReplyMax}
                  placeholder="Compartilhe uma dica de build, confirme presença no grupo ou responda ao aviso..."
                  value={replyDraft}
                  onChange={(e) => setReplyDraft(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-[#090807] border border-[#c9a14a]/28 text-sm text-[#f2ece1] placeholder:text-[#786e5e] resize-y"
                />
                {replyError && <p className="text-xs text-[#e07a7a]">{replyError}</p>}
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[11px] text-[#7e7566] tabular-nums">
                    {replyDraft.length}/{VALIDATION_LIMITS.forumReplyMax}
                  </span>
                  <button
                    type="submit"
                    disabled={sendingReply || !replyDraft.trim()}
                    className="inline-flex items-center gap-2 px-5 py-2 bg-[#c9a14a] text-[#090807] text-xs font-semibold hover:bg-[#e6c678] cursor-pointer disabled:opacity-50"
                  >
                    {sendingReply ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Send className="w-3.5 h-3.5" />
                    )}
                    {sendingReply ? 'Enviando...' : 'Publicar resposta'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      ) : (
        <>
          {/* Category Filter + Search */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 mb-6">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-[#14110d] border border-[#c9a14a]/20">
              {FILTER_TABS.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => {
                    audioEngine.playSfx('click');
                    setFilter(cat);
                  }}
                  className={`px-3.5 py-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5 ${
                    filter === cat
                      ? 'bg-[#c9a14a] text-[#090807]'
                      : 'text-[#bfb5a5] hover:text-[#f2ece1]'
                  }`}
                >
                  {cat !== 'Todos' && <CategoryIcon category={cat} className="w-3.5 h-3.5" />}
                  {cat}
                  <span className={`tabular-nums text-[10px] ${filter === cat ? 'text-[#090807]/80' : 'text-[#8e8474]'}`}>
                    {categoryCounts[cat]}
                  </span>
                </button>
              ))}
            </div>

            <div className="relative w-full lg:w-72">
              <Search className="w-4 h-4 text-[#8e8474] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar tópico, classe ou família..."
                className="w-full pl-9 pr-3 py-2 bg-[#12100d] border border-[#c9a14a]/24 text-xs text-[#f2ece1] placeholder:text-[#786e5e]"
              />
            </div>
          </div>

          {filter !== 'Todos' && (
            <p className="text-xs text-[#a69c8c] mb-5">
              {FORUM_CATEGORY_DESCRIPTIONS[filter]}
            </p>
          )}

          {/* Topics List */}
          {loadingTopics ? (
            <div className="py-16 text-center text-sm text-[#a69c8c] border border-[#c9a14a]/18 bg-[#12100d]">
              Carregando discussões da guilda...
            </div>
          ) : filteredTopics.length === 0 ? (
            <OrnateFrame className="py-14 px-6 text-center space-y-4">
              <p className="font-display text-xl text-[#f2ece1]">
                Nenhum tópico encontrado
              </p>
              <p className="text-sm text-[#a69c8c] max-w-md mx-auto">
                {topics.length === 0
                  ? 'Abra o primeiro tópico para publicar um aviso, tirar dúvidas sobre builds ou organizar um grupo.'
                  : 'Tente mudar o filtro de categoria ou os termos da busca.'}
              </p>
              {user && (
                <button
                  type="button"
                  onClick={openCreateModal}
                  className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#c9a14a] text-[#090807] text-xs font-semibold hover:bg-[#e6c678] cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  Criar primeiro tópico
                </button>
              )}
            </OrnateFrame>
          ) : (
            <div className="space-y-3">
              {filteredTopics.map((topic, idx) => (
                <motion.article
                  key={topic.id}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.22, delay: Math.min(idx, 8) * 0.03 }}
                  className={`border bg-[#12100d] transition-colors ${
                    topic.isPinned
                      ? 'border-[#c9a14a]/52 hover:border-[#e6c678]'
                      : 'border-[#c9a14a]/22 hover:border-[#c9a14a]/48'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      audioEngine.playSfx('open');
                      setActiveTopicId(topic.id);
                    }}
                    className="w-full text-left p-5 md:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4 cursor-pointer"
                  >
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#c9a14a]">
                        <span className="inline-flex items-center gap-1.5 font-medium">
                          <CategoryIcon category={topic.category} className="w-3.5 h-3.5" />
                          {topic.category}
                        </span>
                        {topic.isPinned && (
                          <span className="inline-flex items-center gap-1 text-[#e6c678]">
                            <Pin className="w-3 h-3" /> Fixado
                          </span>
                        )}
                        {topic.isLocked && (
                          <span className="inline-flex items-center gap-1 text-[#d19a72]">
                            <Lock className="w-3 h-3" /> Trancado
                          </span>
                        )}
                        {topic.bdoClass && (
                          <span className="text-[#bfb5a5]">{topic.bdoClass}</span>
                        )}
                        {topic.groupSize && (
                          <span className="text-[#bfb5a5] tabular-nums">
                            {topic.groupSize} vagas
                          </span>
                        )}
                        {topic.schedule && (
                          <span className="text-[#bfb5a5]">{topic.schedule}</span>
                        )}
                      </div>

                      <h2 className="font-display text-lg md:text-xl font-semibold text-[#f2ece1] truncate">
                        {topic.title}
                      </h2>

                      <p className="text-xs md:text-sm text-[#a69c8c] line-clamp-2">
                        {topic.content}
                      </p>

                      <p className="text-[11px] text-[#8e8474] pt-1">
                        Por <span className="text-[#d2c9b8]">{topic.authorFamily}</span> ({topic.authorRank}) · atualizado {formatShortDate(topic.updatedAt ?? topic.createdAt)}
                      </p>
                    </div>

                    <div className="flex md:flex-col items-center md:items-end justify-between md:justify-center gap-1 shrink-0 pt-2 md:pt-0 border-t md:border-t-0 border-[#c9a14a]/12 md:pl-6">
                      <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#e6c678] tabular-nums">
                        <MessageSquare className="w-4 h-4" />
                        {topic.repliesCount}
                      </span>
                      <span className="text-[11px] text-[#8e8474]">
                        {topic.repliesCount === 1 ? 'resposta' : 'respostas'}
                      </span>
                    </div>
                  </button>
                </motion.article>
              ))}
            </div>
          )}
        </>
      )}

      {/* Create / Edit Topic Modal */}
      <AnimatePresence>
        {showModal && user && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/82 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={() => setShowModal(false)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-xl max-h-[92vh] overflow-y-auto"
            >
              <OrnateFrame className="p-6 md:p-7 bg-[#14110d]">
                <div className="flex items-center justify-between mb-5">
                  <h2 className="font-display text-2xl font-semibold text-[#f2ece1]">
                    {editingTopic ? 'Editar tópico' : 'Criar novo tópico'}
                  </h2>
                  <button
                    type="button"
                    aria-label="Fechar modal"
                    onClick={() => setShowModal(false)}
                    className="p-1.5 text-[#a69c8c] hover:text-[#f2ece1] cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <form onSubmit={(e) => void handleSaveTopic(e)} className="space-y-4">
                  <div>
                    <label className="block text-xs text-[#c9a14a] mb-1.5">Categoria</label>
                    <select
                      value={formCategory}
                      onChange={(e) => setFormCategory(e.target.value as ForumCategory)}
                      className="w-full px-3 py-2.5 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm text-[#f2ece1]"
                    >
                      {availableFormCategories.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs text-[#c9a14a] mb-1.5">Título</label>
                    <input
                      type="text"
                      required
                      maxLength={VALIDATION_LIMITS.forumTitleMax}
                      placeholder={
                        formCategory === 'Avisos'
                          ? 'Ex.: Escala da Guerra de Nós desta terça'
                          : formCategory === 'Builds e Dúvidas'
                            ? 'Ex.: Melhor cristal PvE para Agent?'
                            : formCategory === 'Organizar Grupos'
                              ? 'Ex.: PT Atoraxxion sábado às 21h'
                              : 'Assunto do tópico'
                      }
                      value={formTitle}
                      onChange={(e) => setFormTitle(e.target.value)}
                      className="w-full px-3.5 py-2.5 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm text-[#f2ece1] placeholder:text-[#786e5e]"
                    />
                  </div>

                  {(formCategory === 'Builds e Dúvidas' || formCategory === 'Organizar Grupos' || formCategory === 'Avisos') && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      {(formCategory === 'Builds e Dúvidas' || formCategory === 'Organizar Grupos') && (
                        <div>
                          <label className="block text-xs text-[#c9a14a] mb-1.5">
                            Classe (opcional)
                          </label>
                          <select
                            value={formClass}
                            onChange={(e) => setFormClass(e.target.value)}
                            className="w-full px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-xs text-[#f2ece1]"
                          >
                            <option value="">Qualquer / Todas</option>
                            {BDO_CLASSES.map((cls) => (
                              <option key={cls} value={cls}>
                                {cls}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                      {formCategory === 'Organizar Grupos' && (
                        <div>
                          <label className="block text-xs text-[#c9a14a] mb-1.5">
                            Vagas (opcional)
                          </label>
                          <input
                            type="number"
                            min={2}
                            max={100}
                            placeholder="Ex.: 5"
                            value={formGroupSize}
                            onChange={(e) => setFormGroupSize(e.target.value)}
                            className="w-full px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-xs font-mono text-[#f2ece1]"
                          />
                        </div>
                      )}
                      <div className={formCategory === 'Avisos' ? 'sm:col-span-3' : formCategory === 'Builds e Dúvidas' ? 'sm:col-span-2' : ''}>
                        <label className="block text-xs text-[#c9a14a] mb-1.5">
                          Data / Horário (opcional)
                        </label>
                        <input
                          type="text"
                          maxLength={VALIDATION_LIMITS.forumScheduleMax}
                          placeholder="Ex.: Sábado às 21h"
                          value={formSchedule}
                          onChange={(e) => setFormSchedule(e.target.value)}
                          className="w-full px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-xs text-[#f2ece1] placeholder:text-[#786e5e]"
                        />
                      </div>
                    </div>
                  )}

                  <div>
                    <label className="block text-xs text-[#c9a14a] mb-1.5">Mensagem</label>
                    <textarea
                      rows={5}
                      required
                      maxLength={VALIDATION_LIMITS.forumContentMax}
                      placeholder="Detalhe seu aviso, dúvida de build, requisitos do grupo ou tópico..."
                      value={formContent}
                      onChange={(e) => setFormContent(e.target.value)}
                      className="w-full px-3.5 py-2.5 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm text-[#f2ece1] placeholder:text-[#786e5e] resize-y"
                    />
                  </div>

                  {isAdmin && (
                    <label className="inline-flex items-center gap-2 text-xs text-[#e6c678] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={formPinned}
                        onChange={(e) => setFormPinned(e.target.checked)}
                        className="accent-[#c9a14a]"
                      />
                      Fixar este tópico no topo do fórum
                    </label>
                  )}

                  {formError && <p className="text-xs text-[#e07a7a]">{formError}</p>}

                  <div className="flex justify-end gap-3 pt-3 border-t border-[#c9a14a]/16">
                    <button
                      type="button"
                      onClick={() => setShowModal(false)}
                      className="px-4 py-2 text-xs text-[#cfc6b6] border border-[#c9a14a]/25 cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={savingTopic}
                      className="px-5 py-2 text-xs font-semibold bg-[#c9a14a] text-[#090807] hover:bg-[#e6c678] cursor-pointer disabled:opacity-60"
                    >
                      {savingTopic
                        ? 'Salvando...'
                        : editingTopic
                          ? 'Salvar alterações'
                          : 'Publicar tópico'}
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
