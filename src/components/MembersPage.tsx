import { AnimatePresence, motion } from 'framer-motion';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  ArrowUpDown,
  Crown,
  Edit3,
  Loader2,
  Lock,
  Plus,
  Search,
  Shield,
  Trash2,
  Upload,
  UserPlus,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { useSiteContent } from '../contexts/SiteContentContext';
import { audioEngine } from '../lib/audio';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  BASELINE_MEMBERS,
  BDO_CLASSES,
  GS_FORMULA,
  MEMBER_RANKS,
  RANK_ORDER,
  VALIDATION_LIMITS,
  isLeadershipRank,
  normalizeRank,
  type ApplicationStatus,
  type GuildMemberRecord,
  type GuildPage,
  type MemberRank,
  type PlayFocus,
} from '../lib/guildData';
import {
  cleanupOldMemberAvatar,
  fetchMemberAvatarMap,
  resolveMemberAvatarUrl,
  uploadMemberAvatar,
} from '../lib/memberAvatars';
import { OrnateFrame } from './OrnateFrame';

type FocusFilter = 'Todos' | PlayFocus;
type SortMode = 'gs-desc' | 'gs-asc' | 'rank' | 'name';

interface MemberFormState {
  familyName: string;
  characterName: string;
  bdoClass: string;
  rank: MemberRank;
  ap: string;
  aap: string;
  dp: string;
  focus: PlayFocus;
  bio: string;
  avatarUrl: string;
}

const EMPTY_FORM: MemberFormState = {
  familyName: '',
  characterName: '',
  bdoClass: 'Guerreiro',
  rank: 'Membro',
  ap: '300',
  aap: '300',
  dp: '390',
  focus: 'PvP',
  bio: '',
  avatarUrl: '',
};

const FOCUS_OPTIONS: FocusFilter[] = ['Todos', 'PvP', 'PvE', 'Lifeskill', 'Híbrido'];
const RANK_OPTIONS: MemberRank[] = MEMBER_RANKS;

function LeadershipRankRing(rank: MemberRank): string {
  if (rank === 'Mestre') return 'border-[#f0d28a] shadow-[0_0_24px_rgba(240,210,138,0.28)]';
  if (rank === 'Assistente') return 'border-[#e6c678]/85 shadow-[0_0_18px_rgba(230,198,120,0.2)]';
  if (rank === 'Conselheiro') return 'border-[#d9b45f]/80 shadow-[0_0_14px_rgba(217,180,95,0.16)]';
  if (rank === 'Oficial') return 'border-[#c9a14a]/70';
  return 'border-[#c9a14a]/35';
}

function MemberAvatar({
  member,
  resolvedUrl,
  size = 'md',
}: {
  member: Pick<GuildMemberRecord, 'familyName' | 'rank' | 'avatarUrl'>;
  resolvedUrl: string;
  size?: 'sm' | 'md' | 'lg';
}) {
  const dims =
    size === 'lg'
      ? 'w-20 h-20 text-2xl'
      : size === 'sm'
        ? 'w-10 h-10 text-sm'
        : 'w-16 h-16 text-xl';
  const hasPhoto = Boolean(member.avatarUrl && member.avatarUrl.trim() && resolvedUrl);
  const initial = (member.familyName.trim()[0] ?? 'D').toUpperCase();

  return (
    <div
      className={`relative ${dims} rounded-full overflow-hidden shrink-0 border-2 bg-[#1a1510] flex items-center justify-center ${LeadershipRankRing(member.rank)}`}
    >
      {hasPhoto ? (
        <img
          src={resolvedUrl}
          alt={`Foto de ${member.familyName}`}
          referrerPolicy="no-referrer"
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

interface MembersPageProps {
  onNavigate?: (page: GuildPage) => void;
}

export function MembersPage({ onNavigate }: MembersPageProps) {
  const { user, authReady, isAdmin, signInWithGoogle, familyName: savedFamily } = useAuth();
  const { pages, resolveUrl, removeUploadedMedia } = useSiteContent();
  const [members, setMembers] = useState<GuildMemberRecord[]>([]);
  const [memberAvatarMap, setMemberAvatarMap] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [seeding, setSeeding] = useState(false);

  const [checkingApproval, setCheckingApproval] = useState(false);
  const [hasApprovedDoc, setHasApprovedDoc] = useState(false);
  const [latestAppStatus, setLatestAppStatus] = useState<ApplicationStatus | null>(null);

  const [search, setSearch] = useState('');
  const [focusFilter, setFocusFilter] = useState<FocusFilter>('Todos');
  const [rankFilter, setRankFilter] = useState<'Todos' | MemberRank>('Todos');
  const [sortBy, setSortBy] = useState<SortMode>('gs-desc');

  const [selectedMember, setSelectedMember] = useState<GuildMemberRecord | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingMember, setEditingMember] = useState<GuildMemberRecord | null>(null);
  const [form, setForm] = useState<MemberFormState>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [removingAvatarId, setRemovingAvatarId] = useState<string | null>(null);
  const avatarFileRef = useRef<HTMLInputElement | null>(null);

  const getAvatarSrc = (rawUrl?: string) =>
    resolveMemberAvatarUrl(rawUrl, memberAvatarMap, resolveUrl);

  useEffect(() => {
    if (!authReady) return;
    if (!user) {
      setHasApprovedDoc(false);
      setLatestAppStatus(null);
      setCheckingApproval(false);
      return;
    }
    if (isAdmin) {
      setHasApprovedDoc(true);
      setLatestAppStatus('aprovado');
      setCheckingApproval(false);
      return;
    }

    let cancelled = false;
    const checkApproval = async () => {
      setCheckingApproval(true);
      try {
        const [approvedSnap, appsSnap] = await Promise.all([
          getDoc(doc(db, 'approvedUsers', user.uid)),
          getDocs(
            query(collection(db, 'applications'), where('ownerUid', '==', user.uid), limit(10))
          ),
        ]);
        if (cancelled) return;
        const approvedFlag =
          approvedSnap.exists() && Boolean(approvedSnap.data()?.approved);
        setHasApprovedDoc(approvedFlag);

        const statuses = appsSnap.docs
          .map((d) => ({
            status: (d.data().status as ApplicationStatus) ?? 'pendente',
            time: d.data().updatedAt?.toDate
              ? d.data().updatedAt.toDate().getTime()
              : d.data().createdAt?.toDate
                ? d.data().createdAt.toDate().getTime()
                : 0,
          }))
          .sort((a, b) => b.time - a.time);

        if (statuses.some((s) => s.status === 'aprovado')) {
          setLatestAppStatus('aprovado');
        } else {
          setLatestAppStatus(statuses[0]?.status ?? null);
        }
      } catch (err) {
        if (!cancelled) {
          console.error('Erro ao verificar aprovação do candidato:', err);
          setHasApprovedDoc(false);
        }
      } finally {
        if (!cancelled) setCheckingApproval(false);
      }
    };

    void checkApproval();
    return () => {
      cancelled = true;
    };
  }, [authReady, user, isAdmin]);

  const canRegisterMember = isAdmin || hasApprovedDoc;

  const loadMembers = async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [membersRes, avatarsRes] = await Promise.allSettled([
        getDocs(query(collection(db, 'members'), where('isPublic', '==', true), limit(100))),
        fetchMemberAvatarMap(),
      ]);
      if (avatarsRes.status === 'fulfilled') {
        setMemberAvatarMap(avatarsRes.value);
      }
      if (membersRes.status === 'rejected') {
        throw membersRes.reason;
      }
      const snap = membersRes.value;
      const rows: GuildMemberRecord[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ownerUid: String(data.ownerUid ?? ''),
          familyName: String(data.familyName ?? ''),
          characterName: String(data.characterName ?? ''),
          bdoClass: String(data.bdoClass ?? ''),
          rank: normalizeRank(data.rank),
          ap: Number(data.ap ?? 0),
          aap: Number(data.aap ?? 0),
          dp: Number(data.dp ?? 0),
          gs: Number(data.gs ?? 0),
          focus: (data.focus as PlayFocus) ?? 'Híbrido',
          bio: data.bio ? String(data.bio) : undefined,
          avatarUrl: data.avatarUrl ? String(data.avatarUrl) : undefined,
          isPublic: Boolean(data.isPublic),
          updatedAt: data.updatedAt?.toDate ? data.updatedAt.toDate() : null,
          isLocalBaseline: false,
        };
      });
      if (rows.length > 0) {
        setMembers(rows);
      } else {
        setMembers(
          BASELINE_MEMBERS.map((m) => ({
            ...m,
            ownerUid: 'baseline',
            updatedAt: null,
          }))
        );
      }
    } catch (error) {
      setErrorMsg('Não foi possível consultar o elenco no banco de dados. Exibindo o registro base da guilda.');
      setMembers(
        BASELINE_MEMBERS.map((m) => ({
          ...m,
          ownerUid: 'baseline',
          updatedAt: null,
        }))
      );
      console.error('Members load error:', error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadMembers();
  }, []);

  const hasOnlyBaseline = members.length > 0 && members.every((m) => m.isLocalBaseline);

  const handleSeedRoster = async () => {
    if (!user || !isAdmin) return;
    setSeeding(true);
    setErrorMsg(null);
    try {
      const batch = writeBatch(db);
      BASELINE_MEMBERS.slice(0, 8).forEach((member) => {
        const ref = doc(db, 'members', member.id);
        batch.set(ref, {
          ownerUid: user.uid,
          familyName: member.familyName,
          characterName: member.characterName,
          bdoClass: member.bdoClass,
          rank: member.rank,
          ap: member.ap,
          aap: member.aap,
          dp: member.dp,
          gs: member.gs,
          focus: member.focus,
          bio: member.bio ?? '',
          isPublic: true,
          updatedAt: serverTimestamp(),
        });
      });
      await batch.commit();
      audioEngine.playSfx('confirm');
      await loadMembers();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'members');
    } finally {
      setSeeding(false);
    }
  };

  const openCreateModal = () => {
    if (!canRegisterMember) return;
    audioEngine.playSfx('open');
    setEditingMember(null);
    setForm({
      ...EMPTY_FORM,
      familyName: savedFamily || '',
      rank: isAdmin ? 'Membro' : 'Recruta',
    });
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (member: GuildMemberRecord) => {
    audioEngine.playSfx('open');
    setEditingMember(member);
    setForm({
      familyName: member.familyName,
      characterName: member.characterName,
      bdoClass: member.bdoClass,
      rank: member.rank,
      ap: String(member.ap),
      aap: String(member.aap),
      dp: String(member.dp),
      focus: member.focus,
      bio: member.bio ?? '',
      avatarUrl: member.avatarUrl ?? '',
    });
    setFormError(null);
    setModalOpen(true);
  };

  const handleSaveMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setFormError(null);

    const family = form.familyName.trim();
    const charName = form.characterName.trim();
    const ap = Number.parseInt(form.ap, 10);
    const aap = Number.parseInt(form.aap, 10);
    const dp = Number.parseInt(form.dp, 10);
    const bio = form.bio.trim();

    if (family.length < VALIDATION_LIMITS.familyMin || family.length > VALIDATION_LIMITS.familyMax) {
      setFormError('Nome de família deve ter entre 2 e 40 caracteres.');
      return;
    }
    if (charName.length < VALIDATION_LIMITS.charMin || charName.length > VALIDATION_LIMITS.charMax) {
      setFormError('Nome do personagem deve ter entre 2 e 40 caracteres.');
      return;
    }
    if ([ap, aap, dp].some((n) => Number.isNaN(n) || n < 0 || n > 550)) {
      setFormError('Valores de PA, AAP e PD devem ser números válidos.');
      return;
    }
    if (bio.length > VALIDATION_LIMITS.bioMax) {
      setFormError('Biografia deve ter no máximo 240 caracteres.');
      return;
    }

    const safeRank: MemberRank = isAdmin
      ? form.rank
      : editingMember
        ? editingMember.rank
        : isLeadershipRank(form.rank)
          ? 'Membro'
          : form.rank;
    const gs = GS_FORMULA(ap, aap, dp);

    const cleanAvatarUrl = form.avatarUrl.trim().slice(0, 500);
    if (
      cleanAvatarUrl &&
      !cleanAvatarUrl.startsWith('media://') &&
      !cleanAvatarUrl.startsWith('https://') &&
      !cleanAvatarUrl.startsWith('http://') &&
      !cleanAvatarUrl.startsWith('/')
    ) {
      setFormError('A foto de perfil deve ser enviada por upload ou usar uma URL válida.');
      return;
    }

    setSaving(true);
    try {
      if (editingMember && !editingMember.isLocalBaseline) {
        const previousAvatarUrl = editingMember.avatarUrl ?? '';
        const docRef = doc(db, 'members', editingMember.id);
        await updateDoc(docRef, {
          familyName: family,
          characterName: charName,
          bdoClass: form.bdoClass,
          ...(isAdmin ? { rank: safeRank } : {}),
          ap,
          aap,
          dp,
          gs,
          focus: form.focus,
          bio,
          avatarUrl: cleanAvatarUrl,
          updatedAt: serverTimestamp(),
        });
        if (previousAvatarUrl && previousAvatarUrl !== cleanAvatarUrl) {
          await cleanupOldMemberAvatar(previousAvatarUrl, {
            isAdmin,
            onRemoveSiteMedia: removeUploadedMedia,
            onRemoveMemberAvatar: (id) =>
              setMemberAvatarMap((prev) => {
                const next = { ...prev };
                delete next[id];
                return next;
              }),
          });
        }
      } else {
        if (!canRegisterMember) {
          setFormError('Sua candidatura precisa ser aprovada pelo administrador para cadastrar sua ficha.');
          setSaving(false);
          return;
        }
        const safeId = `mem_${user.uid.slice(0, 8)}_${Date.now()}`;
        const docRef = doc(db, 'members', safeId);
        await setDoc(docRef, {
          ownerUid: user.uid,
          familyName: family,
          characterName: charName,
          bdoClass: form.bdoClass,
          rank: safeRank,
          ap,
          aap,
          dp,
          gs,
          focus: form.focus,
          bio,
          ...(cleanAvatarUrl ? { avatarUrl: cleanAvatarUrl } : {}),
          isPublic: true,
          updatedAt: serverTimestamp(),
        });
      }
      audioEngine.playSfx('confirm');
      setModalOpen(false);
      setSelectedMember(null);
      await loadMembers();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'members');
    } finally {
      setSaving(false);
    }
  };

  const handleQuickRemoveAvatar = async (member: GuildMemberRecord) => {
    if (!user || member.isLocalBaseline || !member.avatarUrl) return;
    if (!isAdmin && member.ownerUid !== user.uid) return;
    const oldAvatarUrl = member.avatarUrl;
    setRemovingAvatarId(member.id);
    try {
      await updateDoc(doc(db, 'members', member.id), {
        avatarUrl: '',
        updatedAt: serverTimestamp(),
      });
      await cleanupOldMemberAvatar(oldAvatarUrl, {
        isAdmin,
        onRemoveSiteMedia: removeUploadedMedia,
        onRemoveMemberAvatar: (id) =>
          setMemberAvatarMap((prev) => {
            const next = { ...prev };
            delete next[id];
            return next;
          }),
      });
      setMembers((prev) =>
        prev.map((m) => (m.id === member.id ? { ...m, avatarUrl: undefined } : m))
      );
      setSelectedMember((prev) =>
        prev && prev.id === member.id ? { ...prev, avatarUrl: undefined } : prev
      );
      audioEngine.playSfx('click');
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `members/${member.id}`);
    } finally {
      setRemovingAvatarId(null);
    }
  };

  const handleDeleteMember = async (member: GuildMemberRecord) => {
    if (!user || member.isLocalBaseline) return;
    if (!isAdmin && member.ownerUid !== user.uid) return;
    try {
      await deleteDoc(doc(db, 'members', member.id));
      if (member.avatarUrl) {
        await cleanupOldMemberAvatar(member.avatarUrl, {
          isAdmin,
          onRemoveSiteMedia: removeUploadedMedia,
          onRemoveMemberAvatar: (id) =>
            setMemberAvatarMap((prev) => {
              const next = { ...prev };
              delete next[id];
              return next;
            }),
        });
      }
      audioEngine.playSfx('click');
      setSelectedMember(null);
      await loadMembers();
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `members/${member.id}`);
    }
  };

  const filteredMembers = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = members.filter((m) => {
      if (focusFilter !== 'Todos' && m.focus !== focusFilter) return false;
      if (rankFilter !== 'Todos' && m.rank !== rankFilter) return false;
      if (!q) return true;
      return (
        m.familyName.toLowerCase().includes(q) ||
        m.characterName.toLowerCase().includes(q) ||
        m.bdoClass.toLowerCase().includes(q)
      );
    });

    list.sort((a, b) => {
      if (sortBy === 'gs-desc') return b.gs - a.gs;
      if (sortBy === 'gs-asc') return a.gs - b.gs;
      if (sortBy === 'rank') return RANK_ORDER[a.rank] - RANK_ORDER[b.rank] || b.gs - a.gs;
      return a.familyName.localeCompare(b.familyName, 'pt-BR');
    });
    return list;
  }, [members, search, focusFilter, rankFilter, sortBy]);

  const leadershipMembers = useMemo(
    () =>
      filteredMembers
        .filter((m) => isLeadershipRank(m.rank))
        .sort((a, b) => RANK_ORDER[a.rank] - RANK_ORDER[b.rank] || b.gs - a.gs),
    [filteredMembers]
  );

  const regularMembers = useMemo(
    () => filteredMembers.filter((m) => !isLeadershipRank(m.rank)),
    [filteredMembers]
  );

  const summary = useMemo(() => {
    if (members.length === 0) return { avgGs: 0, maxGs: 0, pvpCount: 0 };
    const totalGs = members.reduce((acc, m) => acc + m.gs, 0);
    const maxGs = members.reduce((acc, m) => Math.max(acc, m.gs), 0);
    const pvpCount = members.filter((m) => m.focus === 'PvP' || m.focus === 'Híbrido').length;
    return {
      avgGs: Math.round(totalGs / members.length),
      maxGs,
      pvpCount,
    };
  }, [members]);

  return (
    <section className="relative z-10 max-w-[1200px] mx-auto px-5 md:px-8 py-14 md:py-20">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-10">
        <div>
          <p className="text-xs tracking-[0.2em] text-[#c9a14a] mb-2">
            {pages.membersEyebrow}
          </p>
          <h1 className="font-display text-3xl md:text-5xl font-semibold text-[#f2ece1] mb-3">
            {pages.membersTitle}
          </h1>
          <p className="text-sm md:text-base text-[#bfb5a5] max-w-2xl">
            {pages.membersSubtitle}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {isAdmin && hasOnlyBaseline && (
            <button
              type="button"
              disabled={seeding}
              onClick={() => void handleSeedRoster()}
              className="inline-flex items-center gap-2 px-4 py-2.5 border border-[#c9a14a]/45 text-xs font-medium text-[#e6c678] hover:border-[#e6c678] transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
            >
              <Shield className="w-3.5 h-3.5" />
              {seeding ? 'Sincronizando...' : 'Salvar elenco inicial'}
            </button>
          )}
          {user ? (
            <button
              type="button"
              disabled={!canRegisterMember || checkingApproval}
              onClick={openCreateModal}
              title={
                checkingApproval
                  ? 'Verificando status da candidatura...'
                  : canRegisterMember
                    ? 'Cadastrar sua ficha na Guilda Durin'
                    : 'Disponível somente após aprovação da sua candidatura pelo administrador'
              }
              className={`inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold transition-colors whitespace-nowrap ${
                canRegisterMember && !checkingApproval
                  ? 'bg-[#c9a14a] text-[#090807] hover:bg-[#e6c678] cursor-pointer'
                  : 'bg-[#1c1813] text-[#8e8474] border border-[#c9a14a]/24 cursor-not-allowed opacity-80'
              }`}
            >
              {canRegisterMember && !checkingApproval ? (
                <Plus className="w-4 h-4" />
              ) : (
                <Lock className="w-4 h-4" />
              )}
              {checkingApproval ? 'Verificando aprovação...' : 'Cadastrar minha ficha'}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                audioEngine.playSfx('click');
                void signInWithGoogle();
              }}
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#c9a14a] text-[#090807] text-sm font-semibold hover:bg-[#e6c678] transition-colors cursor-pointer whitespace-nowrap"
            >
              <UserPlus className="w-4 h-4" />
              Entrar para registrar ficha
            </button>
          )}
        </div>
      </div>

      {/* Approval status notice for logged-in unapproved users */}
      {user && !isAdmin && !checkingApproval && !canRegisterMember && (
        <div className="mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border border-[#c9a14a]/28 bg-[#14110d] px-4 py-3 text-xs text-[#cfc6b6]">
          <div className="flex items-start gap-2.5">
            <Lock className="w-4 h-4 text-[#c9a14a] shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              {latestAppStatus === null && (
                <>O botão <strong className="text-[#f2ece1]">Cadastrar minha ficha</strong> é liberado somente após o administrador aprovar sua candidatura no Recrutamento.</>
              )}
              {latestAppStatus === 'pendente' && (
                <>Sua candidatura está <strong className="text-[#e6c678]">em análise</strong>. Assim que for aprovada pelo administrador, você poderá cadastrar sua ficha.</>
              )}
              {latestAppStatus === 'entrevista' && (
                <>Sua candidatura está na etapa de <strong className="text-[#e6c678]">entrevista</strong>. Aguarde a aprovação final para liberar o cadastro da ficha.</>
              )}
              {latestAppStatus === 'recusado' && (
                <>Sua última candidatura foi <strong className="text-[#e07a7a]">recusada</strong>. Você pode enviar uma nova solicitação na aba de Recrutamento.</>
              )}
              {latestAppStatus === 'aprovado' && (
                <>Sua candidatura consta como aprovada, mas a liberação ainda não foi sincronizada. Peça ao administrador para clicar em <strong className="text-[#e6c678]">Sincronizar aprovações</strong> no Painel Administrativo.</>
              )}
            </p>
          </div>
          {onNavigate && (latestAppStatus === null || latestAppStatus === 'recusado') && (
            <button
              type="button"
              onClick={() => {
                audioEngine.playSfx('nav');
                onNavigate('recrutamento');
              }}
              className="px-3.5 py-2 border border-[#c9a14a]/45 text-[#e6c678] hover:border-[#e6c678] whitespace-nowrap cursor-pointer shrink-0 self-start sm:self-auto"
            >
              Ir para Recrutamento
            </button>
          )}
        </div>
      )}

      {/* Summary metrics strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 border border-[#c9a14a]/22 bg-[#12100d]/92 mb-8">
        <div className="px-5 py-4 border-r border-b md:border-b-0 border-[#c9a14a]/16">
          <p className="text-xs text-[#a69c8c]">Total listado</p>
          <p className="font-display text-2xl font-semibold text-[#f2ece1] tabular-nums mt-0.5">
            {members.length}
          </p>
        </div>
        <div className="px-5 py-4 md:border-r border-b md:border-b-0 border-[#c9a14a]/16">
          <p className="text-xs text-[#a69c8c]">Média de GS</p>
          <p className="font-display text-2xl font-semibold text-[#e6c678] tabular-nums mt-0.5">
            {summary.avgGs}
          </p>
        </div>
        <div className="px-5 py-4 border-r border-[#c9a14a]/16">
          <p className="text-xs text-[#a69c8c]">Maior GS</p>
          <p className="font-display text-2xl font-semibold text-[#f2ece1] tabular-nums mt-0.5">
            {summary.maxGs}
          </p>
        </div>
        <div className="px-5 py-4">
          <p className="text-xs text-[#a69c8c]">Frente PvP / Híbrido</p>
          <p className="font-display text-2xl font-semibold text-[#f2ece1] tabular-nums mt-0.5">
            {summary.pvpCount}
          </p>
        </div>
      </div>

      {errorMsg && (
        <div className="mb-6 border border-[#c9a14a]/35 bg-[#19140f] px-4 py-3 text-sm text-[#e6c678]">
          {errorMsg}
        </div>
      )}

      {/* Filter Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 mb-6">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-[#14110d] border border-[#c9a14a]/20">
          {FOCUS_OPTIONS.map((opt) => (
            <button
              key={opt}
              type="button"
              onClick={() => {
                audioEngine.playSfx('click');
                setFocusFilter(opt);
              }}
              className={`px-3.5 py-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                focusFilter === opt
                  ? 'bg-[#c9a14a] text-[#090807]'
                  : 'text-[#bfb5a5] hover:text-[#f2ece1]'
              }`}
            >
              {opt}
            </button>
          ))}
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-[#a69c8c] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar família, personagem ou classe"
              className="w-full sm:w-64 pl-9 pr-3 py-2 bg-[#14110d] border border-[#c9a14a]/25 text-sm text-[#f2ece1] placeholder:text-[#847a6b] focus:border-[#c9a14a]"
            />
          </div>

          <select
            value={rankFilter}
            aria-label="Filtrar por patente"
            onChange={(e) => {
              audioEngine.playSfx('click');
              setRankFilter(e.target.value as 'Todos' | MemberRank);
            }}
            className="px-3 py-2 bg-[#14110d] border border-[#c9a14a]/25 text-sm text-[#f2ece1] cursor-pointer"
          >
            <option value="Todos">Todas as patentes</option>
            {RANK_OPTIONS.map((rank) => (
              <option key={rank} value={rank}>
                {rank}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => {
              audioEngine.playSfx('click');
              const order: SortMode[] = ['gs-desc', 'gs-asc', 'rank', 'name'];
              const next = order[(order.indexOf(sortBy) + 1) % order.length];
              setSortBy(next);
            }}
            className="inline-flex items-center justify-center gap-2 px-3.5 py-2 bg-[#14110d] border border-[#c9a14a]/25 text-xs font-medium text-[#cfc6b6] hover:text-[#e6c678] hover:border-[#c9a14a]/50 transition-colors cursor-pointer whitespace-nowrap"
          >
            <ArrowUpDown className="w-3.5 h-3.5" />
            {sortBy === 'gs-desc' && 'Maior GS'}
            {sortBy === 'gs-asc' && 'Menor GS'}
            {sortBy === 'rank' && 'Patente'}
            {sortBy === 'name' && 'Nome A–Z'}
          </button>
        </div>
      </div>

      {/* Highlighted Leadership Section + Separate Regular Members Spreadsheet */}
      {loading ? (
        <OrnateFrame className="py-16 text-center text-sm text-[#a69c8c]">
          Carregando registro de famílias da Fortaleza...
        </OrnateFrame>
      ) : filteredMembers.length === 0 ? (
        <OrnateFrame className="py-16 text-center px-6">
          <p className="font-display text-lg text-[#f2ece1] mb-2">
            Nenhum guerreiro encontrado
          </p>
          <p className="text-sm text-[#a69c8c]">
            Ajuste os filtros de foco, patente ou termo de busca.
          </p>
        </OrnateFrame>
      ) : (
        <div className="space-y-8">
          {/* Leadership Highlight Block (Mestre, Assistente, Conselheiro, Oficial) */}
          {leadershipMembers.length > 0 && (
            <OrnateFrame className="overflow-hidden border-[#c9a14a]/45 bg-gradient-to-b from-[#1a150e]/95 to-[#12100d]/95">
              <div className="px-6 py-4 border-b border-[#c9a14a]/28 bg-[#17120c] flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <Crown className="w-4 h-4 text-[#f0d28a]" />
                  <h2 className="font-display text-lg md:text-xl font-semibold text-[#f0d28a]">
                    Liderança da Guilda
                  </h2>
                  <span className="text-xs text-[#a69c8c]">
                    · Mestre, Assistente, Conselheiro e Oficiais ({leadershipMembers.length})
                  </span>
                </div>
              </div>

              <div className="p-5 md:p-6 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {leadershipMembers.map((member) => {
                  const avatarSrc = getAvatarSrc(member.avatarUrl);
                  const isMaster = member.rank === 'Mestre';
                  return (
                    <div
                      key={member.id}
                      onClick={() => {
                        audioEngine.playSfx('open');
                        setSelectedMember(member);
                      }}
                      className={`group relative flex flex-col justify-between p-5 border transition-colors cursor-pointer ${
                        isMaster
                          ? 'border-[#f0d28a]/55 bg-[#1b150d] hover:border-[#f0d28a]'
                          : 'border-[#c9a14a]/30 bg-[#15120d] hover:border-[#e6c678]/65'
                      }`}
                    >
                      <div className="flex items-center gap-4">
                        <MemberAvatar member={member} resolvedUrl={avatarSrc} size="md" />
                        <div className="min-w-0 flex-1">
                          <p
                            className={`text-xs font-medium tracking-wide mb-0.5 ${
                              isMaster ? 'text-[#f0d28a]' : 'text-[#e6c678]'
                            }`}
                          >
                            {member.rank} · {member.focus}
                          </p>
                          <h3 className="font-display text-lg font-semibold text-[#f2ece1] truncate group-hover:text-[#e6c678] transition-colors">
                            {member.familyName}
                          </h3>
                          <p className="text-xs text-[#a69c8c] truncate">
                            {member.characterName} · {member.bdoClass}
                          </p>
                        </div>
                      </div>

                      <div className="mt-4 pt-3.5 border-t border-[#c9a14a]/16 flex items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-3 font-mono tabular-nums text-[#cfc6b6]">
                          <span>PA {member.ap}</span>
                          <span>AAP {member.aap}</span>
                          <span>PD {member.dp}</span>
                        </div>
                        <span className="font-mono font-semibold tabular-nums text-[#f0d28a]">
                          {member.gs} GS
                        </span>
                      </div>

                      {(isAdmin || (user && member.ownerUid === user.uid)) && !member.isLocalBaseline && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openEditModal(member);
                          }}
                          className="mt-3 w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 border border-[#c9a14a]/32 text-[11px] text-[#e6c678] hover:border-[#e6c678] hover:bg-[#c9a14a]/10 transition-colors cursor-pointer"
                        >
                          <Upload className="w-3 h-3" />
                          {member.avatarUrl ? 'Alterar foto / editar' : 'Adicionar foto de perfil'}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </OrnateFrame>
          )}

          {/* Regular Members Spreadsheet (Membro e Recruta) */}
          {regularMembers.length > 0 && (
            <OrnateFrame className="overflow-hidden">
              <div className="px-6 py-4 border-b border-[#c9a14a]/20 bg-[#14110d] flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <Shield className="w-4 h-4 text-[#c9a14a]" />
                  <h2 className="font-display text-lg font-semibold text-[#f2ece1]">
                    Membros e Recrutas
                  </h2>
                  <span className="text-xs text-[#a69c8c]">({regularMembers.length})</span>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#c9a14a]/22 bg-[#16130f] text-xs font-medium text-[#c9a14a]">
                      <th className="py-3.5 px-5 whitespace-nowrap">Família</th>
                      <th className="py-3.5 px-4 whitespace-nowrap">Personagem · Classe</th>
                      <th className="py-3.5 px-4 whitespace-nowrap">Patente</th>
                      <th className="py-3.5 px-4 whitespace-nowrap">Foco</th>
                      <th className="py-3.5 px-4 text-right whitespace-nowrap">PA</th>
                      <th className="py-3.5 px-4 text-right whitespace-nowrap">AAP</th>
                      <th className="py-3.5 px-4 text-right whitespace-nowrap">PD</th>
                      <th className="py-3.5 px-5 text-right whitespace-nowrap">GS</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#c9a14a]/12 text-sm">
                    {regularMembers.map((member) => {
                      const avatarSrc = getAvatarSrc(member.avatarUrl);
                      const canEditRow = Boolean(
                        user && !member.isLocalBaseline && (isAdmin || member.ownerUid === user.uid)
                      );
                      return (
                        <tr
                          key={member.id}
                          onClick={() => {
                            audioEngine.playSfx('open');
                            setSelectedMember(member);
                          }}
                          className="hover:bg-[#c9a14a]/[0.06] transition-colors cursor-pointer"
                        >
                          <td className="py-3.5 px-5 font-medium text-[#f2ece1] whitespace-nowrap">
                            <div className="flex items-center gap-3">
                              <MemberAvatar member={member} resolvedUrl={avatarSrc} size="sm" />
                              <span>{member.familyName}</span>
                              {canEditRow && (
                                <button
                                  type="button"
                                  title="Editar ficha ou foto de perfil"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openEditModal(member);
                                  }}
                                  className="ml-1 p-1 text-[#c9a14a]/75 hover:text-[#e6c678] cursor-pointer"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                          <td className="py-3.5 px-4 text-[#cfc6b6] whitespace-nowrap">
                            {member.characterName}
                            <span className="text-[#847a6b] mx-2">·</span>
                            <span className="text-[#a69c8c]">{member.bdoClass}</span>
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap text-[#bfb5a5]">
                            {member.rank}
                          </td>
                          <td className="py-3.5 px-4 text-[#a69c8c] whitespace-nowrap">
                            {member.focus}
                          </td>
                          <td className="py-3.5 px-4 text-right font-mono tabular-nums text-[#cfc6b6]">
                            {member.ap}
                          </td>
                          <td className="py-3.5 px-4 text-right font-mono tabular-nums text-[#cfc6b6]">
                            {member.aap}
                          </td>
                          <td className="py-3.5 px-4 text-right font-mono tabular-nums text-[#cfc6b6]">
                            {member.dp}
                          </td>
                          <td className="py-3.5 px-5 text-right font-mono font-semibold tabular-nums text-[#e6c678]">
                            {member.gs}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </OrnateFrame>
          )}
        </div>
      )}

      {/* Member Detail Modal */}
      <AnimatePresence>
        {selectedMember && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={() => setSelectedMember(null)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              transition={{ duration: 0.2 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-lg"
            >
              <OrnateFrame className="p-7 bg-[#14110d]">
                <div className="flex items-start justify-between gap-4 mb-5">
                  <div className="flex items-center gap-4">
                    <MemberAvatar
                      member={selectedMember}
                      resolvedUrl={getAvatarSrc(selectedMember.avatarUrl)}
                      size="lg"
                    />
                    <div>
                      <p className="text-xs text-[#c9a14a] mb-1">
                        {selectedMember.rank} · {selectedMember.focus}
                      </p>
                      <h2 className="font-display text-2xl font-semibold text-[#f2ece1]">
                        {selectedMember.familyName}
                      </h2>
                      <p className="text-sm text-[#a69c8c] mt-0.5">
                        {selectedMember.characterName} · {selectedMember.bdoClass}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-label="Fechar detalhes"
                    onClick={() => setSelectedMember(null)}
                    className="p-2 text-[#a69c8c] hover:text-[#f2ece1] cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div className="grid grid-cols-4 border border-[#c9a14a]/22 bg-[#0d0b09] mb-5">
                  <div className="p-3.5 text-center border-r border-[#c9a14a]/16">
                    <p className="text-[11px] text-[#a69c8c]">PA</p>
                    <p className="font-mono text-lg font-medium text-[#f2ece1] tabular-nums">
                      {selectedMember.ap}
                    </p>
                  </div>
                  <div className="p-3.5 text-center border-r border-[#c9a14a]/16">
                    <p className="text-[11px] text-[#a69c8c]">AAP</p>
                    <p className="font-mono text-lg font-medium text-[#f2ece1] tabular-nums">
                      {selectedMember.aap}
                    </p>
                  </div>
                  <div className="p-3.5 text-center border-r border-[#c9a14a]/16">
                    <p className="text-[11px] text-[#a69c8c]">PD</p>
                    <p className="font-mono text-lg font-medium text-[#f2ece1] tabular-nums">
                      {selectedMember.dp}
                    </p>
                  </div>
                  <div className="p-3.5 text-center">
                    <p className="text-[11px] text-[#c9a14a]">GS Total</p>
                    <p className="font-mono text-lg font-semibold text-[#e6c678] tabular-nums">
                      {selectedMember.gs}
                    </p>
                  </div>
                </div>

                <p className="text-sm text-[#cfc6b6] leading-relaxed mb-6">
                  {selectedMember.bio || 'Sem observações registradas para esta família.'}
                </p>

                {user && !selectedMember.isLocalBaseline && (isAdmin || selectedMember.ownerUid === user.uid) && (
                  <div className="flex flex-wrap items-center justify-end gap-2.5 pt-4 border-t border-[#c9a14a]/16">
                    {selectedMember.avatarUrl && (
                      <button
                        type="button"
                        disabled={removingAvatarId === selectedMember.id}
                        onClick={() => void handleQuickRemoveAvatar(selectedMember)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#e07a7a] border border-[#9e2424]/45 hover:bg-[#9e2424]/18 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        {removingAvatarId === selectedMember.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="w-3.5 h-3.5" />
                        )}
                        Excluir foto
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleDeleteMember(selectedMember)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[#e07a7a] border border-[#9e2424]/50 hover:bg-[#9e2424]/20 transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Remover ficha
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditModal(selectedMember)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#c9a14a] text-[#090807] hover:bg-[#e6c678] transition-colors cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      Editar ficha / foto
                    </button>
                  </div>
                )}
              </OrnateFrame>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Create / Edit Member Modal */}
      <AnimatePresence>
        {modalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={() => setModalOpen(false)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              transition={{ duration: 0.2 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-xl max-h-[92vh] overflow-y-auto"
            >
              <OrnateFrame className="p-7 bg-[#14110d]">
                <div className="flex items-center justify-between mb-6">
                  <h2 className="font-display text-2xl font-semibold text-[#f2ece1]">
                    {editingMember ? 'Atualizar ficha de membro' : 'Registrar ficha na guilda'}
                  </h2>
                  <button
                    type="button"
                    aria-label="Fechar formulário"
                    onClick={() => setModalOpen(false)}
                    className="p-2 text-[#a69c8c] hover:text-[#f2ece1] cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <form onSubmit={(e) => void handleSaveMember(e)} className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs text-[#c9a14a] mb-1.5">
                        Nome de Família
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={40}
                        value={form.familyName}
                        onChange={(e) => setForm({ ...form, familyName: e.target.value })}
                        className="w-full px-3.5 py-2.5 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm text-[#f2ece1] focus:border-[#c9a14a]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-[#c9a14a] mb-1.5">
                        Personagem Principal
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={40}
                        value={form.characterName}
                        onChange={(e) => setForm({ ...form, characterName: e.target.value })}
                        className="w-full px-3.5 py-2.5 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm text-[#f2ece1] focus:border-[#c9a14a]"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div>
                      <label className="block text-xs text-[#c9a14a] mb-1.5">Classe</label>
                      <select
                        value={form.bdoClass}
                        onChange={(e) => setForm({ ...form, bdoClass: e.target.value })}
                        className="w-full px-3 py-2.5 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm text-[#f2ece1]"
                      >
                        {BDO_CLASSES.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs text-[#c9a14a] mb-1.5">Foco</label>
                      <select
                        value={form.focus}
                        onChange={(e) => setForm({ ...form, focus: e.target.value as PlayFocus })}
                        className="w-full px-3 py-2.5 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm text-[#f2ece1]"
                      >
                        {(['PvP', 'PvE', 'Lifeskill', 'Híbrido'] as PlayFocus[]).map((f) => (
                          <option key={f} value={f}>
                            {f}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs text-[#c9a14a] mb-1.5">Patente</label>
                      <select
                        value={form.rank}
                        disabled={!isAdmin && Boolean(editingMember)}
                        onChange={(e) => setForm({ ...form, rank: e.target.value as MemberRank })}
                        className="w-full px-3 py-2.5 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm text-[#f2ece1] disabled:opacity-60"
                      >
                        {(isAdmin ? RANK_OPTIONS : (['Membro', 'Recruta'] as MemberRank[])).map(
                          (r) => (
                            <option key={r} value={r}>
                              {r}
                            </option>
                          )
                        )}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-4">
                    <div>
                      <label className="block text-xs text-[#c9a14a] mb-1.5">PA</label>
                      <input
                        type="number"
                        min={0}
                        max={500}
                        required
                        value={form.ap}
                        onChange={(e) => setForm({ ...form, ap: e.target.value })}
                        className="w-full px-3.5 py-2.5 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm font-mono tabular-nums text-[#f2ece1]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-[#c9a14a] mb-1.5">AAP</label>
                      <input
                        type="number"
                        min={0}
                        max={500}
                        required
                        value={form.aap}
                        onChange={(e) => setForm({ ...form, aap: e.target.value })}
                        className="w-full px-3.5 py-2.5 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm font-mono tabular-nums text-[#f2ece1]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-[#c9a14a] mb-1.5">PD</label>
                      <input
                        type="number"
                        min={0}
                        max={550}
                        required
                        value={form.dp}
                        onChange={(e) => setForm({ ...form, dp: e.target.value })}
                        className="w-full px-3.5 py-2.5 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm font-mono tabular-nums text-[#f2ece1]"
                      />
                    </div>
                  </div>

                  <div className="p-4 border border-[#c9a14a]/28 bg-[#0f0c09] space-y-3">
                    <label className="block text-xs text-[#e6c678]">
                      Foto de perfil (disponível para todas as patentes)
                    </label>
                    <div className="flex items-center gap-4">
                      <MemberAvatar
                        member={{
                          familyName: form.familyName || 'D',
                          rank: form.rank,
                          avatarUrl: form.avatarUrl,
                        }}
                        resolvedUrl={getAvatarSrc(form.avatarUrl)}
                        size="md"
                      />
                      <div className="flex-1 space-y-2 min-w-0">
                        <input
                          ref={avatarFileRef}
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={async (ev) => {
                            const file = ev.target.files?.[0];
                            ev.target.value = '';
                            if (!file || !user) return;
                            setFormError(null);
                            setUploadingAvatar(true);
                            try {
                              const ownerUid =
                                editingMember && !editingMember.isLocalBaseline
                                  ? editingMember.ownerUid || user.uid
                                  : user.uid;
                              const uploaded = await uploadMemberAvatar({ ownerUid, file });
                              setMemberAvatarMap((prev) => ({
                                ...prev,
                                [uploaded.id]: uploaded.dataUrl,
                              }));
                              setForm((prev) => ({ ...prev, avatarUrl: uploaded.refUrl }));
                              audioEngine.playSfx('confirm');
                            } catch (err) {
                              setFormError(
                                err instanceof Error ? err.message : 'Falha ao enviar foto de perfil.'
                              );
                            } finally {
                              setUploadingAvatar(false);
                            }
                          }}
                        />
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={uploadingAvatar}
                            onClick={() => avatarFileRef.current?.click()}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#c9a14a] text-[#090807] text-xs font-semibold hover:bg-[#e6c678] cursor-pointer disabled:opacity-50"
                          >
                            {uploadingAvatar ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Upload className="w-3.5 h-3.5" />
                            )}
                            {uploadingAvatar ? 'Enviando...' : 'Fazer upload'}
                          </button>
                          {form.avatarUrl && (
                            <button
                              type="button"
                              onClick={() => setForm((prev) => ({ ...prev, avatarUrl: '' }))}
                              className="px-2.5 py-1.5 border border-[#9e2424]/45 text-xs text-[#e07a7a] hover:bg-[#9e2424]/20 cursor-pointer"
                            >
                              Remover foto
                            </button>
                          )}
                        </div>
                        <input
                          type="text"
                          maxLength={500}
                          placeholder="ou cole https://..."
                          value={form.avatarUrl}
                          onChange={(e) => setForm({ ...form, avatarUrl: e.target.value })}
                          className="w-full px-3 py-1.5 bg-[#090807] border border-[#c9a14a]/24 text-xs text-[#f2ece1]"
                        />
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs text-[#c9a14a] mb-1.5">
                      Resumo de função (opcional)
                    </label>
                    <textarea
                      rows={3}
                      maxLength={240}
                      value={form.bio}
                      onChange={(e) => setForm({ ...form, bio: e.target.value })}
                      placeholder="Ex.: Linha de frente em Node War, capitão de galeão ou suporte em Atoraxxion."
                      className="w-full px-3.5 py-2.5 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm text-[#f2ece1] resize-none"
                    />
                  </div>

                  {formError && (
                    <p className="text-xs text-[#e07a7a]">{formError}</p>
                  )}

                  <div className="flex items-center justify-between pt-3 border-t border-[#c9a14a]/16">
                    <span className="text-xs text-[#a69c8c] font-mono tabular-nums">
                      GS estimado:{' '}
                      <strong className="text-[#e6c678]">
                        {GS_FORMULA(
                          Number(form.ap) || 0,
                          Number(form.aap) || 0,
                          Number(form.dp) || 0
                        )}
                      </strong>
                    </span>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => setModalOpen(false)}
                        className="px-4 py-2 text-xs text-[#cfc6b6] border border-[#c9a14a]/25 hover:border-[#c9a14a]/50 cursor-pointer"
                      >
                        Cancelar
                      </button>
                      <button
                        type="submit"
                        disabled={saving}
                        className="px-5 py-2 text-xs font-semibold bg-[#c9a14a] text-[#090807] hover:bg-[#e6c678] transition-colors cursor-pointer disabled:opacity-60"
                      >
                        {saving ? 'Salvando...' : 'Salvar ficha'}
                      </button>
                    </div>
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
