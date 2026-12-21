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
  writeBatch,
} from 'firebase/firestore';
import {
  ArrowUpDown,
  Edit3,
  Plus,
  Search,
  Shield,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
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
  normalizeRank,
  type GuildMemberRecord,
  type MemberRank,
  type PlayFocus,
} from '../lib/guildData';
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
};

const FOCUS_OPTIONS: FocusFilter[] = ['Todos', 'PvP', 'PvE', 'Lifeskill', 'Híbrido'];
const RANK_OPTIONS: MemberRank[] = MEMBER_RANKS;

export function MembersPage() {
  const { user, isAdmin, signInWithGoogle, familyName: savedFamily } = useAuth();
  const { pages } = useSiteContent();
  const [members, setMembers] = useState<GuildMemberRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [seeding, setSeeding] = useState(false);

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

  const loadMembers = async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const q = query(
        collection(db, 'members'),
        where('isPublic', '==', true),
        limit(100)
      );
      const snap = await getDocs(q);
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
        : form.rank === 'Mestre' || form.rank === 'Assistente' || form.rank === 'Oficial'
          ? 'Membro'
          : form.rank;
    const gs = GS_FORMULA(ap, aap, dp);

    setSaving(true);
    try {
      if (editingMember && !editingMember.isLocalBaseline) {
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
          updatedAt: serverTimestamp(),
        });
      } else {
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

  const handleDeleteMember = async (member: GuildMemberRecord) => {
    if (!user || member.isLocalBaseline) return;
    if (!isAdmin && member.ownerUid !== user.uid) return;
    try {
      await deleteDoc(doc(db, 'members', member.id));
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
              onClick={openCreateModal}
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#c9a14a] text-[#090807] text-sm font-semibold hover:bg-[#e6c678] transition-colors cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              Cadastrar minha ficha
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

      {/* Member Table (Desktop) / Stacked Rows (Mobile) */}
      <OrnateFrame className="overflow-hidden">
        {loading ? (
          <div className="py-16 text-center text-sm text-[#a69c8c]">
            Carregando registro de famílias da Fortaleza...
          </div>
        ) : filteredMembers.length === 0 ? (
          <div className="py-16 text-center px-6">
            <p className="font-display text-lg text-[#f2ece1] mb-2">
              Nenhum guerreiro encontrado
            </p>
            <p className="text-sm text-[#a69c8c]">
              Ajuste os filtros de foco, patente ou termo de busca.
            </p>
          </div>
        ) : (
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
                {filteredMembers.map((member) => (
                  <tr
                    key={member.id}
                    onClick={() => {
                      audioEngine.playSfx('open');
                      setSelectedMember(member);
                    }}
                    className="hover:bg-[#c9a14a]/[0.06] transition-colors cursor-pointer"
                  >
                    <td className="py-4 px-5 font-medium text-[#f2ece1] whitespace-nowrap">
                      {member.familyName}
                    </td>
                    <td className="py-4 px-4 text-[#cfc6b6] whitespace-nowrap">
                      {member.characterName}
                      <span className="text-[#847a6b] mx-2">·</span>
                      <span className="text-[#a69c8c]">{member.bdoClass}</span>
                    </td>
                    <td className="py-4 px-4 whitespace-nowrap">
                      <span
                        className={
                          member.rank === 'Mestre'
                            ? 'text-[#f0d28a] font-medium'
                            : member.rank === 'Assistente' || member.rank === 'Oficial'
                              ? 'text-[#e6c678]'
                              : 'text-[#bfb5a5]'
                        }
                      >
                        {member.rank}
                      </span>
                    </td>
                    <td className="py-4 px-4 text-[#a69c8c] whitespace-nowrap">
                      {member.focus}
                    </td>
                    <td className="py-4 px-4 text-right font-mono tabular-nums text-[#cfc6b6]">
                      {member.ap}
                    </td>
                    <td className="py-4 px-4 text-right font-mono tabular-nums text-[#cfc6b6]">
                      {member.aap}
                    </td>
                    <td className="py-4 px-4 text-right font-mono tabular-nums text-[#cfc6b6]">
                      {member.dp}
                    </td>
                    <td className="py-4 px-5 text-right font-mono font-semibold tabular-nums text-[#e6c678]">
                      {member.gs}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </OrnateFrame>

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
                  <div className="flex items-center justify-end gap-3 pt-4 border-t border-[#c9a14a]/16">
                    <button
                      type="button"
                      onClick={() => void handleDeleteMember(selectedMember)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[#e07a7a] border border-[#9e2424]/50 hover:bg-[#9e2424]/20 transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Remover
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditModal(selectedMember)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#c9a14a] text-[#090807] hover:bg-[#e6c678] transition-colors cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      Editar ficha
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
