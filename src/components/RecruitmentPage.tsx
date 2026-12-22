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
  writeBatch,
} from 'firebase/firestore';
import { CheckCircle2, LogIn, Shield, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { useSiteContent } from '../contexts/SiteContentContext';
import { audioEngine } from '../lib/audio';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  BDO_CLASSES,
  GS_FORMULA,
  STATUS_LABELS,
  VALIDATION_LIMITS,
  formatShortDate,
  type ApplicationStatus,
  type PlayFocus,
  type RecruitmentAppRecord,
} from '../lib/guildData';
import { OrnateFrame } from './OrnateFrame';

type RecruitmentTab = 'form' | 'mine' | 'officers';

export function RecruitmentPage() {
  const { user, authReady, isAdmin, signingIn, signInWithGoogle, familyName: savedFamily, setFamilyName: saveGlobalFamily } = useAuth();
  const { general, pages } = useSiteContent();
  const [tab, setTab] = useState<RecruitmentTab>('form');

  const [familyName, setFamilyName] = useState(savedFamily || '');
  const [characterName, setCharacterName] = useState('');
  const [discordHandle, setDiscordHandle] = useState('');
  const [bdoClass, setBdoClass] = useState<string>('Guerreiro');
  const [ap, setAp] = useState('295');
  const [aap, setAap] = useState('299');
  const [dp, setDp] = useState('385');
  const [focus, setFocus] = useState<PlayFocus>('PvP');
  const [availability, setAvailability] = useState('Terça e Sexta, 20h30 às 23h');
  const [motivation, setMotivation] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [submittedOk, setSubmittedOk] = useState(false);

  const [myApps, setMyApps] = useState<RecruitmentAppRecord[]>([]);
  const [allApps, setAllApps] = useState<RecruitmentAppRecord[]>([]);
  const [loadingApps, setLoadingApps] = useState(false);
  const [officerNotes, setOfficerNotes] = useState<Record<string, string>>({});

  useEffect(() => {
    if (savedFamily && !familyName) {
      setFamilyName(savedFamily);
    }
  }, [savedFamily, familyName]);

  const mapDoc = (d: { id: string; data: () => Record<string, unknown> }): RecruitmentAppRecord => {
    const data = d.data();
    const toDate = (v: unknown): Date | null =>
      v && typeof (v as { toDate?: () => Date }).toDate === 'function'
        ? (v as { toDate: () => Date }).toDate()
        : null;
    return {
      id: d.id,
      ownerUid: String(data.ownerUid ?? ''),
      familyName: String(data.familyName ?? ''),
      characterName: String(data.characterName ?? ''),
      discordHandle: String(data.discordHandle ?? ''),
      bdoClass: String(data.bdoClass ?? ''),
      ap: Number(data.ap ?? 0),
      aap: Number(data.aap ?? 0),
      dp: Number(data.dp ?? 0),
      gs: Number(data.gs ?? 0),
      focus: (data.focus as PlayFocus) ?? 'Híbrido',
      availability: String(data.availability ?? ''),
      motivation: String(data.motivation ?? ''),
      status: (data.status as ApplicationStatus) ?? 'pendente',
      officerNote: data.officerNote ? String(data.officerNote) : undefined,
      createdAt: toDate(data.createdAt),
      updatedAt: toDate(data.updatedAt),
    };
  };

  const loadMyApps = async () => {
    if (!authReady || !user) return;
    setLoadingApps(true);
    try {
      const q = query(
        collection(db, 'applications'),
        where('ownerUid', '==', user.uid),
        limit(25)
      );
      const snap = await getDocs(q);
      const list = snap.docs.map(mapDoc).sort((a, b) => {
        const ta = a.createdAt?.getTime() ?? 0;
        const tb = b.createdAt?.getTime() ?? 0;
        return tb - ta;
      });
      setMyApps(list);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'applications');
    } finally {
      setLoadingApps(false);
    }
  };

  const loadAllApps = async () => {
    if (!authReady || !user || !isAdmin) return;
    setLoadingApps(true);
    try {
      const q = query(collection(db, 'applications'), limit(60));
      const snap = await getDocs(q);
      const list = snap.docs.map(mapDoc).sort((a, b) => {
        const ta = a.createdAt?.getTime() ?? 0;
        const tb = b.createdAt?.getTime() ?? 0;
        return tb - ta;
      });
      setAllApps(list);
      const initialNotes: Record<string, string> = {};
      list.forEach((a) => {
        initialNotes[a.id] = a.officerNote ?? '';
      });
      setOfficerNotes(initialNotes);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'applications');
    } finally {
      setLoadingApps(false);
    }
  };

  useEffect(() => {
    if (tab === 'mine') void loadMyApps();
    if (tab === 'officers' && isAdmin) void loadAllApps();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, authReady, user?.uid, isAdmin]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSubmittedOk(false);

    if (!user) {
      setFormError('Faça login com sua conta Google para enviar sua candidatura.');
      return;
    }

    const fam = familyName.trim();
    const char = characterName.trim();
    const disc = discordHandle.trim();
    const avail = availability.trim();
    const mot = motivation.trim();
    const apNum = Number.parseInt(ap, 10);
    const aapNum = Number.parseInt(aap, 10);
    const dpNum = Number.parseInt(dp, 10);

    if (fam.length < VALIDATION_LIMITS.familyMin || fam.length > VALIDATION_LIMITS.familyMax) {
      setFormError('Nome de família deve ter entre 2 e 40 caracteres.');
      return;
    }
    if (char.length < VALIDATION_LIMITS.charMin || char.length > VALIDATION_LIMITS.charMax) {
      setFormError('Nome do personagem deve ter entre 2 e 40 caracteres.');
      return;
    }
    if (disc.length < VALIDATION_LIMITS.discordMin || disc.length > VALIDATION_LIMITS.discordMax) {
      setFormError('Informe um usuário de Discord válido.');
      return;
    }
    if ([apNum, aapNum, dpNum].some((n) => Number.isNaN(n) || n < 0 || n > 600)) {
      setFormError('Informe valores válidos para PA, AAP e PD.');
      return;
    }
    if (avail.length < VALIDATION_LIMITS.availabilityMin || avail.length > VALIDATION_LIMITS.availabilityMax) {
      setFormError('Informe sua disponibilidade de horário.');
      return;
    }
    if (mot.length < VALIDATION_LIMITS.motivationMin || mot.length > VALIDATION_LIMITS.motivationMax) {
      setFormError('Conte um pouco sobre você (mínimo de 10 caracteres).');
      return;
    }

    setSubmitting(true);
    try {
      const id = `app_${user.uid.slice(0, 8)}_${Date.now()}`;
      await setDoc(doc(db, 'applications', id), {
        ownerUid: user.uid,
        familyName: fam,
        characterName: char,
        discordHandle: disc,
        bdoClass,
        ap: apNum,
        aap: aapNum,
        dp: dpNum,
        gs: GS_FORMULA(apNum, aapNum, dpNum),
        focus,
        availability: avail,
        motivation: mot,
        status: 'pendente',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      saveGlobalFamily(fam);
      audioEngine.playSfx('confirm');
      setSubmittedOk(true);
      setCharacterName('');
      setMotivation('');
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'applications');
    } finally {
      setSubmitting(false);
    }
  };

  const handleWithdraw = async (id: string) => {
    try {
      await deleteDoc(doc(db, 'applications', id));
      audioEngine.playSfx('click');
      setMyApps((prev) => prev.filter((item) => item.id !== id));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `applications/${id}`);
    }
  };

  const handleOfficerUpdate = async (app: RecruitmentAppRecord, nextStatus: ApplicationStatus) => {
    if (!user || !isAdmin) return;
    const note = (officerNotes[app.id] ?? '').trim().slice(0, VALIDATION_LIMITS.officerNoteMax);
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'applications', app.id), {
        status: nextStatus,
        officerNote: note,
        updatedAt: serverTimestamp(),
      });
      const approvedRef = doc(db, 'approvedUsers', app.ownerUid);
      if (nextStatus === 'aprovado') {
        batch.set(approvedRef, {
          approved: true,
          applicationId: app.id,
          approvedBy: user.uid,
          updatedAt: serverTimestamp(),
        });
      } else if (app.status === 'aprovado') {
        batch.delete(approvedRef);
      }
      await batch.commit();
      audioEngine.playSfx('confirm');
      setAllApps((prev) =>
        prev.map((item) =>
          item.id === app.id ? { ...item, status: nextStatus, officerNote: note } : item
        )
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `applications/${app.id}`);
    }
  };

  const computedGs = GS_FORMULA(Number(ap) || 0, Number(aap) || 0, Number(dp) || 0);

  return (
    <section className="relative z-10 max-w-[1000px] mx-auto px-5 md:px-8 py-14 md:py-20">
      <div className="mb-10">
        <p className="text-xs tracking-[0.2em] text-[#c9a14a] mb-2">
          {pages.recruitmentEyebrow}
        </p>
        <h1 className="font-display text-3xl md:text-5xl font-semibold text-[#f2ece1] mb-3">
          {pages.recruitmentTitle}
        </h1>
        <p className="text-sm md:text-base text-[#bfb5a5] max-w-2xl">
          {general.recruitmentBanner ||
            'Envie a ficha da sua família para avaliação dos oficiais da Durin. O retorno é atualizado diretamente em “Minhas candidaturas”.'}
        </p>
        <p className="text-xs text-[#c9a14a] mt-3">
          {general.recruitmentOpen
            ? `Status: Aberto · Node Wars: ${general.nodeWarSchedule}`
            : 'Status: Pausado temporariamente pelo conselho'}
          {general.discordUrl && (
            <>
              {' · '}
              <a
                href={general.discordUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="underline hover:text-[#e6c678]"
              >
                Discord oficial
              </a>
            </>
          )}
        </p>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-[#14110d] border border-[#c9a14a]/22 w-fit mb-8">
        <button
          type="button"
          onClick={() => {
            audioEngine.playSfx('click');
            setTab('form');
          }}
          className={`px-4 py-2 text-xs font-medium cursor-pointer whitespace-nowrap transition-colors ${
            tab === 'form'
              ? 'bg-[#c9a14a] text-[#090807]'
              : 'text-[#bfb5a5] hover:text-[#f2ece1]'
          }`}
        >
          Nova candidatura
        </button>
        <button
          type="button"
          onClick={() => {
            audioEngine.playSfx('click');
            setTab('mine');
          }}
          className={`px-4 py-2 text-xs font-medium cursor-pointer whitespace-nowrap transition-colors ${
            tab === 'mine'
              ? 'bg-[#c9a14a] text-[#090807]'
              : 'text-[#bfb5a5] hover:text-[#f2ece1]'
          }`}
        >
          Minhas candidaturas
        </button>
        {isAdmin && (
          <button
            type="button"
            onClick={() => {
              audioEngine.playSfx('click');
              setTab('officers');
            }}
            className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium cursor-pointer whitespace-nowrap transition-colors ${
              tab === 'officers'
                ? 'bg-[#c9a14a] text-[#090807]'
                : 'text-[#e6c678] hover:text-[#f2ece1]'
            }`}
          >
            <Shield className="w-3.5 h-3.5" />
            Painel de oficiais
          </button>
        )}
      </div>

      {/* Tab 1: Form */}
      {tab === 'form' && (
        <OrnateFrame className="p-6 md:p-9">
          {!user && (
            <div className="mb-7 pb-6 border-b border-[#c9a14a]/18 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <p className="font-display text-lg text-[#f2ece1]">
                  Autenticação necessária para envio
                </p>
                <p className="text-xs text-[#a69c8c] mt-0.5">
                  Sua conta Google vincula sua ficha para que você acompanhe o status com segurança.
                </p>
              </div>
              <button
                type="button"
                disabled={signingIn}
                onClick={() => {
                  audioEngine.playSfx('click');
                  void signInWithGoogle();
                }}
                className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#c9a14a] text-[#090807] text-xs font-semibold hover:bg-[#e6c678] transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <LogIn className="w-4 h-4" />
                {signingIn ? 'Entrando...' : 'Entrar com Google'}
              </button>
            </div>
          )}

          {submittedOk && (
            <div className="mb-7 border border-[#c9a14a]/45 bg-[#19150f] p-5 flex items-start gap-3">
              <CheckCircle2 className="w-5 h-5 text-[#e6c678] shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-medium text-[#f2ece1]">
                  Candidatura registrada com sucesso.
                </p>
                <p className="text-xs text-[#bfb5a5] mt-1">
                  O conselho de oficiais recebeu sua ficha. Acompanhe o andamento na aba
                  “Minhas candidaturas”.
                </p>
              </div>
            </div>
          )}

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs text-[#c9a14a] mb-1.5">
                  Nome de Família
                </label>
                <input
                  type="text"
                  required
                  maxLength={40}
                  value={familyName}
                  onChange={(e) => setFamilyName(e.target.value)}
                  placeholder="Ex.: ForjaRubra"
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
                  value={characterName}
                  onChange={(e) => setCharacterName(e.target.value)}
                  placeholder="Ex.: KaldorDurin"
                  className="w-full px-3.5 py-2.5 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm text-[#f2ece1] focus:border-[#c9a14a]"
                />
              </div>
              <div>
                <label className="block text-xs text-[#c9a14a] mb-1.5">
                  Usuário no Discord
                </label>
                <input
                  type="text"
                  required
                  maxLength={40}
                  value={discordHandle}
                  onChange={(e) => setDiscordHandle(e.target.value)}
                  placeholder="Ex.: @guerreiro"
                  className="w-full px-3.5 py-2.5 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm text-[#f2ece1] focus:border-[#c9a14a]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs text-[#c9a14a] mb-1.5">
                  Classe principal
                </label>
                <select
                  value={bdoClass}
                  onChange={(e) => setBdoClass(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm text-[#f2ece1]"
                >
                  {BDO_CLASSES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-[#c9a14a] mb-1.5">
                  Foco principal
                </label>
                <select
                  value={focus}
                  onChange={(e) => setFocus(e.target.value as PlayFocus)}
                  className="w-full px-3.5 py-2.5 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm text-[#f2ece1]"
                >
                  {(['PvP', 'PvE', 'Lifeskill', 'Híbrido'] as PlayFocus[]).map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 items-end">
              <div>
                <label className="block text-xs text-[#c9a14a] mb-1.5">PA</label>
                <input
                  type="number"
                  min={0}
                  max={500}
                  required
                  value={ap}
                  onChange={(e) => setAp(e.target.value)}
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
                  value={aap}
                  onChange={(e) => setAap(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm font-mono tabular-nums text-[#f2ece1]"
                />
              </div>
              <div>
                <label className="block text-xs text-[#c9a14a] mb-1.5">PD</label>
                <input
                  type="number"
                  min={0}
                  max={600}
                  required
                  value={dp}
                  onChange={(e) => setDp(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm font-mono tabular-nums text-[#f2ece1]"
                />
              </div>
              <div className="px-3.5 py-2 bg-[#0c0a08] border border-[#c9a14a]/35 text-center">
                <p className="text-[11px] text-[#a69c8c]">GS Calculado</p>
                <p className="font-mono text-lg font-semibold text-[#e6c678] tabular-nums">
                  {computedGs}
                </p>
              </div>
            </div>

            <div>
              <label className="block text-xs text-[#c9a14a] mb-1.5">
                Disponibilidade de horários
              </label>
              <input
                type="text"
                required
                maxLength={80}
                value={availability}
                onChange={(e) => setAvailability(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm text-[#f2ece1]"
              />
            </div>

            <div>
              <label className="block text-xs text-[#c9a14a] mb-1.5">
                Experiência e motivação
              </label>
              <textarea
                rows={4}
                required
                minLength={10}
                maxLength={800}
                value={motivation}
                onChange={(e) => setMotivation(e.target.value)}
                placeholder="Conte sua trajetória em Black Desert Online, guildas anteriores e o que busca na Durin."
                className="w-full px-3.5 py-2.5 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm text-[#f2ece1] resize-none"
              />
              <p className="text-[11px] text-[#847a6b] mt-1 text-right font-mono tabular-nums">
                {motivation.length} / {VALIDATION_LIMITS.motivationMax}
              </p>
            </div>

            {formError && <p className="text-sm text-[#e07a7a]">{formError}</p>}

            <div className="pt-3 border-t border-[#c9a14a]/16 flex justify-end">
              <button
                type="submit"
                disabled={submitting || !user}
                className="px-7 py-3 bg-[#c9a14a] text-[#090807] text-sm font-semibold tracking-wide hover:bg-[#e6c678] transition-colors cursor-pointer disabled:opacity-50"
              >
                {submitting ? 'Enviando candidatura...' : pages.recruitmentSubmitLabel}
              </button>
            </div>
          </form>
        </OrnateFrame>
      )}

      {/* Tab 2: My Applications */}
      {tab === 'mine' && (
        <OrnateFrame className="p-6 md:p-8">
          {!user ? (
            <div className="py-12 text-center">
              <p className="font-display text-xl text-[#f2ece1] mb-2">
                Entre para consultar suas candidaturas
              </p>
              <p className="text-sm text-[#a69c8c] mb-5">
                Acompanhe se sua ficha está pendente, em entrevista ou aprovada.
              </p>
              <button
                type="button"
                onClick={() => void signInWithGoogle()}
                className="px-5 py-2.5 bg-[#c9a14a] text-[#090807] text-sm font-semibold cursor-pointer"
              >
                Entrar com Google
              </button>
            </div>
          ) : loadingApps ? (
            <div className="py-12 text-center text-sm text-[#a69c8c]">
              Consultando suas fichas...
            </div>
          ) : myApps.length === 0 ? (
            <div className="py-12 text-center">
              <p className="font-display text-lg text-[#f2ece1] mb-2">
                Nenhuma candidatura enviada ainda
              </p>
              <p className="text-sm text-[#a69c8c]">
                Preencha o formulário na aba anterior para se alistar na Guilda Durin.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[#c9a14a]/16">
              {myApps.map((app) => (
                <article key={app.id} className="py-5 first:pt-0 last:pb-0">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-2">
                    <div>
                      <h3 className="font-display text-lg font-semibold text-[#f2ece1]">
                        {app.familyName} · {app.characterName}
                      </h3>
                      <p className="text-xs text-[#a69c8c]">
                        {app.bdoClass} · {app.focus} · {app.gs} GS ({app.ap}/{app.aap}/{app.dp}) · {formatShortDate(app.createdAt)}
                      </p>
                    </div>
                    <span className="text-xs font-medium text-[#e6c678]">
                      Status: {STATUS_LABELS[app.status]}
                    </span>
                  </div>
                  <p className="text-sm text-[#cfc6b6] leading-relaxed mb-3">
                    {app.motivation}
                  </p>
                  {app.officerNote && (
                    <p className="text-xs text-[#e6c678] border border-[#c9a14a]/25 bg-[#19150f] px-3.5 py-2.5 mb-3">
                      Parecer do conselho: {app.officerNote}
                    </p>
                  )}
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => void handleWithdraw(app.id)}
                      className="inline-flex items-center gap-1.5 text-xs text-[#e07a7a] hover:text-[#f29b9b] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Retirar candidatura
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </OrnateFrame>
      )}

      {/* Tab 3: Officer Review Panel */}
      {tab === 'officers' && isAdmin && (
        <OrnateFrame className="p-6 md:p-8">
          <h2 className="font-display text-xl font-semibold text-[#f2ece1] mb-5">
            Avaliação do Conselho ({allApps.length})
          </h2>
          {loadingApps ? (
            <div className="py-12 text-center text-sm text-[#a69c8c]">
              Carregando candidaturas recebidas...
            </div>
          ) : allApps.length === 0 ? (
            <div className="py-12 text-center text-sm text-[#a69c8c]">
              Nenhuma candidatura recebida no momento.
            </div>
          ) : (
            <div className="divide-y divide-[#c9a14a]/16">
              {allApps.map((app) => (
                <article key={app.id} className="py-6 first:pt-0 last:pb-0 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <h3 className="font-display text-lg font-semibold text-[#f2ece1]">
                        {app.familyName} · {app.characterName}
                      </h3>
                      <p className="text-xs text-[#a69c8c]">
                        {app.bdoClass} · {app.focus} · {app.gs} GS ({app.ap}/{app.aap}/{app.dp}) · Discord: {app.discordHandle}
                      </p>
                    </div>
                    <span className="text-xs font-medium text-[#e6c678]">
                      {STATUS_LABELS[app.status]}
                    </span>
                  </div>
                  <p className="text-sm text-[#cfc6b6] leading-relaxed">{app.motivation}</p>
                  <p className="text-xs text-[#a69c8c]">Disponibilidade: {app.availability}</p>

                  <div className="flex flex-col md:flex-row gap-3 pt-2">
                    <input
                      type="text"
                      maxLength={400}
                      value={officerNotes[app.id] ?? ''}
                      onChange={(e) =>
                        setOfficerNotes((prev) => ({ ...prev, [app.id]: e.target.value }))
                      }
                      placeholder="Nota opcional do oficial para o candidato"
                      className="flex-1 px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/25 text-xs text-[#f2ece1]"
                    />
                    <div className="flex flex-wrap items-center gap-2">
                      {(['pendente', 'entrevista', 'aprovado', 'recusado'] as ApplicationStatus[]).map((st) => (
                        <button
                          key={st}
                          type="button"
                          onClick={() => void handleOfficerUpdate(app, st)}
                          className={`px-3 py-2 text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                            app.status === st
                              ? 'bg-[#c9a14a] text-[#090807] border-[#c9a14a]'
                              : 'border-[#c9a14a]/30 text-[#cfc6b6] hover:border-[#e6c678]'
                          }`}
                        >
                          {STATUS_LABELS[st]}
                        </button>
                      ))}
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </OrnateFrame>
      )}
    </section>
  );
}
