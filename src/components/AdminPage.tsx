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
  CheckCircle2,
  Download,
  Edit3,
  ExternalLink,
  Loader2,
  LogIn,
  Plus,
  RefreshCw,
  Save,
  Shield,
  Trash2,
  Upload,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { useSiteContent } from '../contexts/SiteContentContext';
import { audioEngine } from '../lib/audio';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  ACCENT_THEME_META,
  BASELINE_EVENTS,
  BASELINE_MEMBERS,
  BDO_CLASSES,
  GS_FORMULA,
  GUILD_ASSETS,
  GUILD_RULES,
  MEMBER_RANKS,
  STATUS_LABELS,
  formatShortDate,
  getEventSceneLabel,
  isLeadershipRank,
  normalizeEventCategory,
  normalizeRank,
  resolveEventImage,
  type AccentTheme,
  type ApplicationStatus,
  type ChatChannel,
  type ChatMessageRecord,
  type EventCategory,
  type EventImageKey,
  type GuildEventRecord,
  type GuildMemberRecord,
  type GuildPage,
  type MemberRank,
  type PlayFocus,
  type RecruitmentAppRecord,
  type RuleChapterRecord,
  type SiteGeneralSettings,
  type SiteHomeContent,
  type SitePagesContent,
} from '../lib/guildData';
import {
  UPLOAD_PROFILES,
  deleteSiteMedia,
  downloadSiteConfigJson,
  formatBytes,
  makeMediaRef,
  readSiteConfigJsonFile,
  uploadSiteMedia,
} from '../lib/mediaUpload';
import {
  cleanupOldMemberAvatar,
  fetchMemberAvatarMap,
  resolveMemberAvatarUrl,
  uploadMemberAvatar,
} from '../lib/memberAvatars';
import { EventAlbumSection } from './EventAlbumSection';
import { MediaUploadField } from './MediaUploadField';
import { OrnateFrame } from './OrnateFrame';
import { StreamersPage } from './StreamersPage';

type AdminTab =
  | 'geral'
  | 'midia'
  | 'home'
  | 'paginas'
  | 'regras'
  | 'membros'
  | 'eventos'
  | 'streamers'
  | 'comunidade';

interface AdminPageProps {
  onNavigate: (page: GuildPage) => void;
}

const TABS: { id: AdminTab; label: string }[] = [
  { id: 'geral', label: 'Geral' },
  { id: 'midia', label: 'Imagens e Tema' },
  { id: 'home', label: 'Página Inicial' },
  { id: 'paginas', label: 'Textos das Páginas' },
  { id: 'regras', label: 'Regras' },
  { id: 'membros', label: 'Membros' },
  { id: 'eventos', label: 'Eventos' },
  { id: 'streamers', label: 'Streamers' },
  { id: 'comunidade', label: 'Recrutamento e Taverna' },
];

export function AdminPage({ onNavigate }: AdminPageProps) {
  const { user, isAdmin, signingIn, signInWithGoogle } = useAuth();
  const {
    general,
    home,
    pages,
    rules,
    rulesAreBaseline,
    mediaList,
    mediaMap,
    resolveUrl,
    registerUploadedMedia,
    removeUploadedMedia,
    refreshSiteContent,
  } = useSiteContent();

  const [tab, setTab] = useState<AdminTab>('geral');
  const [eventsSubTab, setEventsSubTab] = useState<'galeria' | 'album'>('galeria');
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploadingEventImg, setUploadingEventImg] = useState(false);
  const [uploadingLibImg, setUploadingLibImg] = useState(false);
  const [uploadingMemberAvatar, setUploadingMemberAvatar] = useState(false);
  const eventFileRef = useRef<HTMLInputElement | null>(null);
  const libFileRef = useRef<HTMLInputElement | null>(null);
  const jsonFileRef = useRef<HTMLInputElement | null>(null);
  const memberAvatarFileRef = useRef<HTMLInputElement | null>(null);

  // General & Media form
  const [genForm, setGenForm] = useState<SiteGeneralSettings>(general);
  useEffect(() => {
    setGenForm(general);
  }, [general]);

  // Home form
  const [homeForm, setHomeForm] = useState<SiteHomeContent>(home);
  useEffect(() => {
    setHomeForm(home);
  }, [home]);

  // Pages form
  const [pagesForm, setPagesForm] = useState<SitePagesContent>(pages);
  useEffect(() => {
    setPagesForm(pages);
  }, [pages]);

  // Rules editor
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [ruleNumber, setRuleNumber] = useState('07');
  const [ruleTitle, setRuleTitle] = useState('');
  const [ruleSummary, setRuleSummary] = useState('');
  const [ruleClausesText, setRuleClausesText] = useState('');
  const [ruleOrder, setRuleOrder] = useState('6');

  // Members admin state
  const [membersList, setMembersList] = useState<GuildMemberRecord[]>([]);
  const [loadingMembers, setLoadingMembers] = useState(false);
  const [memberEditId, setMemberEditId] = useState<string | null>(null);
  const [mFamily, setMFamily] = useState('');
  const [mChar, setMChar] = useState('');
  const [mClass, setMClass] = useState<string>('Guerreiro');
  const [mRank, setMRank] = useState<MemberRank>('Membro');
  const [mFocus, setMFocus] = useState<PlayFocus>('PvP');
  const [mAp, setMAp] = useState('300');
  const [mAap, setMAap] = useState('300');
  const [mDp, setMDp] = useState('390');
  const [mBio, setMBio] = useState('');
  const [mAvatarUrl, setMAvatarUrl] = useState('');
  const [memberAvatarMap, setMemberAvatarMap] = useState<Record<string, string>>({});

  const getMemberAvatarSrc = (raw?: string) =>
    resolveMemberAvatarUrl(raw, memberAvatarMap, resolveUrl);

  // Events admin state
  const [eventsList, setEventsList] = useState<GuildEventRecord[]>([]);
  const [loadingEvents, setLoadingEvents] = useState(false);
  const [eventEditId, setEventEditId] = useState<string | null>(null);
  const [eTitle, setETitle] = useState('');
  const [eCategory, setECategory] = useState<EventCategory>('Node War');
  const [eDate, setEDate] = useState('');
  const [eLocation, setELocation] = useState('');
  const [eParticipants, setEParticipants] = useState('45');
  const [eImageKey, setEImageKey] = useState<EventImageKey>('node_war');
  const [eSceneLabel, setESceneLabel] = useState('');
  const [eImageUrl, setEImageUrl] = useState('');
  const [eSummary, setESummary] = useState('');

  // Recruitment & Chat Moderation
  const [appsList, setAppsList] = useState<RecruitmentAppRecord[]>([]);
  const [officerNotes, setOfficerNotes] = useState<Record<string, string>>({});
  const [chatChannel, setChatChannel] = useState<ChatChannel>('geral');
  const [chatList, setChatList] = useState<ChatMessageRecord[]>([]);
  const [loadingCommunity, setLoadingCommunity] = useState(false);

  const flashOk = (text: string) => {
    audioEngine.playSfx('confirm');
    setNotice({ type: 'ok', text });
    window.setTimeout(() => setNotice(null), 4500);
  };

  const flashErr = (text: string) => {
    setNotice({ type: 'err', text });
  };

  const persistGeneralDoc = async (next: SiteGeneralSettings, msg: string) => {
    if (!user || !isAdmin) return;
    setSaving(true);
    setNotice(null);
    try {
      await setDoc(doc(db, 'siteContent', 'general'), {
        guildName: next.guildName.trim().slice(0, 40),
        brandShort: next.brandShort.trim().slice(0, 24),
        serverLabel: next.serverLabel.trim().slice(0, 80),
        discordUrl: next.discordUrl.trim().slice(0, 200),
        nodeWarSchedule: next.nodeWarSchedule.trim().slice(0, 120),
        recruitmentOpen: next.recruitmentOpen,
        recruitmentBanner: next.recruitmentBanner.trim().slice(0, 240),
        footerCopyright: next.footerCopyright.trim().slice(0, 180),
        siteTitle: next.siteTitle.trim().slice(0, 80),
        crestUrl: next.crestUrl.trim().slice(0, 500),
        heroImageUrl: next.heroImageUrl.trim().slice(0, 500),
        tavernaBgUrl: next.tavernaBgUrl.trim().slice(0, 500),
        accentTheme: next.accentTheme,
        defaultAudioVolume: Math.max(0, Math.min(100, Math.round(next.defaultAudioVolume))),
        isPublic: true,
        updatedBy: user.uid,
        updatedAt: serverTimestamp(),
      });
      await refreshSiteContent();
      flashOk(msg);
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'siteContent/general');
    } finally {
      setSaving(false);
    }
  };

  const handleImportConfigJson = async (file: File | undefined) => {
    if (!file || !user || !isAdmin) return;
    setNotice(null);
    setSaving(true);
    try {
      const payload = await readSiteConfigJsonFile(file);
      let importedCount = 0;

      if (payload.general && typeof payload.general === 'object') {
        const merged: SiteGeneralSettings = {
          ...genForm,
          ...payload.general,
        };
        setGenForm(merged);
        await setDoc(doc(db, 'siteContent', 'general'), {
          guildName: String(merged.guildName).trim().slice(0, 40) || 'Guilda Durin',
          brandShort: String(merged.brandShort).trim().slice(0, 24) || 'Durin',
          serverLabel: String(merged.serverLabel).trim().slice(0, 80),
          discordUrl: String(merged.discordUrl ?? '').trim().slice(0, 200),
          nodeWarSchedule: String(merged.nodeWarSchedule).trim().slice(0, 120),
          recruitmentOpen: Boolean(merged.recruitmentOpen),
          recruitmentBanner: String(merged.recruitmentBanner ?? '').trim().slice(0, 240),
          footerCopyright: String(merged.footerCopyright).trim().slice(0, 180),
          siteTitle: String(merged.siteTitle ?? '').trim().slice(0, 80),
          crestUrl: String(merged.crestUrl ?? GUILD_ASSETS.crest).trim().slice(0, 500),
          heroImageUrl: String(merged.heroImageUrl ?? GUILD_ASSETS.heroFortress).trim().slice(0, 500),
          tavernaBgUrl: String(merged.tavernaBgUrl ?? GUILD_ASSETS.eventBanquet).trim().slice(0, 500),
          accentTheme:
            merged.accentTheme === 'carmesim' || merged.accentTheme === 'prata'
              ? merged.accentTheme
              : 'ouro',
          defaultAudioVolume: Math.max(
            0,
            Math.min(100, Math.round(Number(merged.defaultAudioVolume ?? 35)))
          ),
          isPublic: true,
          updatedBy: user.uid,
          updatedAt: serverTimestamp(),
        });
        importedCount++;
      }

      if (payload.home && typeof payload.home === 'object') {
        const merged: SiteHomeContent = {
          ...homeForm,
          ...payload.home,
        };
        setHomeForm(merged);
        await setDoc(doc(db, 'siteContent', 'home'), {
          heroEyebrow: String(merged.heroEyebrow).trim().slice(0, 80),
          heroTitle: String(merged.heroTitle).trim().slice(0, 80),
          heroHighlight: String(merged.heroHighlight ?? '').trim().slice(0, 80),
          heroSubtitle: String(merged.heroSubtitle).trim().slice(0, 400),
          heroPrimaryCta: String(merged.heroPrimaryCta).trim().slice(0, 40),
          heroSecondaryCta: String(merged.heroSecondaryCta).trim().slice(0, 40),
          pillarsEyebrow: String(merged.pillarsEyebrow).trim().slice(0, 60),
          pillarsHeading: String(merged.pillarsHeading).trim().slice(0, 100),
          chroniclesEyebrow: String(merged.chroniclesEyebrow ?? '').trim().slice(0, 60),
          chroniclesHeading: String(merged.chroniclesHeading ?? '').trim().slice(0, 100),
          chroniclesCta: String(merged.chroniclesCta ?? '').trim().slice(0, 40),
          ctaEyebrow: String(merged.ctaEyebrow).trim().slice(0, 60),
          ctaTitle: String(merged.ctaTitle).trim().slice(0, 100),
          ctaDescription: String(merged.ctaDescription).trim().slice(0, 320),
          ctaButtonLabel: String(merged.ctaButtonLabel).trim().slice(0, 40),
          stats: (Array.isArray(merged.stats) ? merged.stats : homeForm.stats).slice(0, 4).map((s) => ({
            label: String(s.label ?? '').trim().slice(0, 48),
            value: String(s.value ?? '').trim().slice(0, 24),
            detail: String(s.detail ?? '').trim().slice(0, 64),
          })),
          pillars: (Array.isArray(merged.pillars) ? merged.pillars : homeForm.pillars).slice(0, 3).map((p, idx) => ({
            number: String(p.number ?? `0${idx + 1}`).trim().slice(0, 6),
            title: String(p.title ?? '').trim().slice(0, 60),
            description: String(p.description ?? '').trim().slice(0, 260),
            meta: String(p.meta ?? '').trim().slice(0, 80),
            cta: String(p.cta ?? '').trim().slice(0, 40),
            page: p.page ?? 'inicio',
          })),
          isPublic: true,
          updatedBy: user.uid,
          updatedAt: serverTimestamp(),
        });
        importedCount++;
      }

      if (payload.pages && typeof payload.pages === 'object') {
        const merged: SitePagesContent = {
          ...pagesForm,
          ...payload.pages,
        };
        setPagesForm(merged);
        await setDoc(doc(db, 'siteContent', 'pages'), {
          membersEyebrow: String(merged.membersEyebrow ?? '').trim().slice(0, 60),
          membersTitle: String(merged.membersTitle ?? '').trim().slice(0, 80),
          membersSubtitle: String(merged.membersSubtitle ?? '').trim().slice(0, 260),
          eventsEyebrow: String(merged.eventsEyebrow ?? '').trim().slice(0, 60),
          eventsTitle: String(merged.eventsTitle ?? '').trim().slice(0, 80),
          eventsSubtitle: String(merged.eventsSubtitle ?? '').trim().slice(0, 260),
          rulesEyebrow: String(merged.rulesEyebrow ?? '').trim().slice(0, 60),
          rulesTitle: String(merged.rulesTitle ?? '').trim().slice(0, 80),
          rulesSubtitle: String(merged.rulesSubtitle ?? '').trim().slice(0, 260),
          rulesAckTitle: String(merged.rulesAckTitle ?? '').trim().slice(0, 100),
          rulesAckSubtitle: String(merged.rulesAckSubtitle ?? '').trim().slice(0, 180),
          tavernaEyebrow: String(merged.tavernaEyebrow ?? '').trim().slice(0, 60),
          tavernaTitle: String(merged.tavernaTitle ?? '').trim().slice(0, 80),
          tavernaSubtitle: String(merged.tavernaSubtitle ?? '').trim().slice(0, 260),
          tavernaNote: String(merged.tavernaNote ?? '').trim().slice(0, 240),
          recruitmentEyebrow: String(merged.recruitmentEyebrow ?? '').trim().slice(0, 60),
          recruitmentTitle: String(merged.recruitmentTitle ?? '').trim().slice(0, 80),
          recruitmentSubmitLabel: String(merged.recruitmentSubmitLabel ?? '').trim().slice(0, 40),
          isPublic: true,
          updatedBy: user.uid,
          updatedAt: serverTimestamp(),
        });
        importedCount++;
      }

      if (Array.isArray(payload.rules) && payload.rules.length > 0) {
        const batch = writeBatch(db);
        payload.rules.slice(0, 20).forEach((ch, idx) => {
          const num = String(ch.number ?? `0${idx + 1}`).trim().slice(0, 8);
          const safeId = `rule_${num.replace(/[^a-zA-Z0-9_-]/g, '') || idx + 1}`;
          const clauses = Array.isArray(ch.clauses)
            ? ch.clauses.map((c) => String(c).trim()).filter(Boolean).slice(0, 15)
            : [];
          if (clauses.length === 0) return;
          batch.set(doc(db, 'guildRules', safeId), {
            number: num,
            title: String(ch.title ?? '').trim().slice(0, 100),
            summary: String(ch.summary ?? '').trim().slice(0, 220),
            clauses,
            order: idx,
            isPublic: true,
            updatedBy: user.uid,
            updatedAt: serverTimestamp(),
          });
        });
        await batch.commit();
        importedCount++;
      }

      await refreshSiteContent();
      flashOk(`Arquivo importado com sucesso (${importedCount} seção${importedCount === 1 ? '' : 'ões'} atualizada${importedCount === 1 ? '' : 's'}).`);
    } catch (error) {
      flashErr(error instanceof Error ? error.message : 'Erro ao importar arquivo JSON.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteUploadedMedia = async (mediaId: string) => {
    if (!isAdmin) return;
    try {
      await deleteSiteMedia(mediaId);
      removeUploadedMedia(mediaId);
      flashOk('Imagem removida da biblioteca.');
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `siteMedia/${mediaId}`);
    }
  };

  const handleSaveHome = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !isAdmin) return;
    setSaving(true);
    setNotice(null);
    try {
      await setDoc(doc(db, 'siteContent', 'home'), {
        heroEyebrow: homeForm.heroEyebrow.trim().slice(0, 80),
        heroTitle: homeForm.heroTitle.trim().slice(0, 80),
        heroHighlight: homeForm.heroHighlight.trim().slice(0, 80),
        heroSubtitle: homeForm.heroSubtitle.trim().slice(0, 400),
        heroPrimaryCta: homeForm.heroPrimaryCta.trim().slice(0, 40),
        heroSecondaryCta: homeForm.heroSecondaryCta.trim().slice(0, 40),
        pillarsEyebrow: homeForm.pillarsEyebrow.trim().slice(0, 60),
        pillarsHeading: homeForm.pillarsHeading.trim().slice(0, 100),
        chroniclesEyebrow: homeForm.chroniclesEyebrow.trim().slice(0, 60),
        chroniclesHeading: homeForm.chroniclesHeading.trim().slice(0, 100),
        chroniclesCta: homeForm.chroniclesCta.trim().slice(0, 40),
        ctaEyebrow: homeForm.ctaEyebrow.trim().slice(0, 60),
        ctaTitle: homeForm.ctaTitle.trim().slice(0, 100),
        ctaDescription: homeForm.ctaDescription.trim().slice(0, 320),
        ctaButtonLabel: homeForm.ctaButtonLabel.trim().slice(0, 40),
        stats: homeForm.stats.slice(0, 4).map((s) => ({
          label: s.label.trim().slice(0, 48),
          value: s.value.trim().slice(0, 24),
          detail: s.detail.trim().slice(0, 64),
        })),
        pillars: homeForm.pillars.slice(0, 3).map((p, idx) => ({
          number: p.number.trim().slice(0, 6) || `0${idx + 1}`,
          title: p.title.trim().slice(0, 60),
          description: p.description.trim().slice(0, 260),
          meta: p.meta.trim().slice(0, 80),
          cta: p.cta.trim().slice(0, 40),
          page: p.page,
        })),
        isPublic: true,
        updatedBy: user.uid,
        updatedAt: serverTimestamp(),
      });
      await refreshSiteContent();
      flashOk('Página inicial atualizada com sucesso.');
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'siteContent/home');
    } finally {
      setSaving(false);
    }
  };

  const handleSavePages = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !isAdmin) return;
    setSaving(true);
    setNotice(null);
    try {
      await setDoc(doc(db, 'siteContent', 'pages'), {
        membersEyebrow: pagesForm.membersEyebrow.trim().slice(0, 60),
        membersTitle: pagesForm.membersTitle.trim().slice(0, 80),
        membersSubtitle: pagesForm.membersSubtitle.trim().slice(0, 260),
        eventsEyebrow: pagesForm.eventsEyebrow.trim().slice(0, 60),
        eventsTitle: pagesForm.eventsTitle.trim().slice(0, 80),
        eventsSubtitle: pagesForm.eventsSubtitle.trim().slice(0, 260),
        rulesEyebrow: pagesForm.rulesEyebrow.trim().slice(0, 60),
        rulesTitle: pagesForm.rulesTitle.trim().slice(0, 80),
        rulesSubtitle: pagesForm.rulesSubtitle.trim().slice(0, 260),
        rulesAckTitle: pagesForm.rulesAckTitle.trim().slice(0, 100),
        rulesAckSubtitle: pagesForm.rulesAckSubtitle.trim().slice(0, 180),
        tavernaEyebrow: pagesForm.tavernaEyebrow.trim().slice(0, 60),
        tavernaTitle: pagesForm.tavernaTitle.trim().slice(0, 80),
        tavernaSubtitle: pagesForm.tavernaSubtitle.trim().slice(0, 260),
        tavernaNote: pagesForm.tavernaNote.trim().slice(0, 240),
        recruitmentEyebrow: pagesForm.recruitmentEyebrow.trim().slice(0, 60),
        recruitmentTitle: pagesForm.recruitmentTitle.trim().slice(0, 80),
        recruitmentSubmitLabel: pagesForm.recruitmentSubmitLabel.trim().slice(0, 40),
        isPublic: true,
        updatedBy: user.uid,
        updatedAt: serverTimestamp(),
      });
      await refreshSiteContent();
      flashOk('Textos das páginas internas salvos com sucesso.');
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'siteContent/pages');
    } finally {
      setSaving(false);
    }
  };

  const loadMembersAdmin = async () => {
    setLoadingMembers(true);
    try {
      const [membersRes, avatarsRes] = await Promise.allSettled([
        getDocs(query(collection(db, 'members'), where('isPublic', '==', true), limit(100))),
        fetchMemberAvatarMap(),
      ]);

      if (membersRes.status === 'rejected') {
        throw membersRes.reason;
      }

      const snap = membersRes.value;
      setMembersList(
        snap.docs.map((d) => {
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
            bio: data.bio ? String(data.bio) : '',
            avatarUrl: data.avatarUrl ? String(data.avatarUrl) : '',
            isPublic: Boolean(data.isPublic),
          };
        })
      );

      if (avatarsRes.status === 'fulfilled') {
        setMemberAvatarMap(avatarsRes.value);
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'members');
    } finally {
      setLoadingMembers(false);
    }
  };

  const loadEventsAdmin = async () => {
    setLoadingEvents(true);
    try {
      const snap = await getDocs(
        query(collection(db, 'events'), where('isPublic', '==', true), limit(60))
      );
      setEventsList(
        snap.docs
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
            sceneLabel: data.sceneLabel ? String(data.sceneLabel) : '',
            imageUrl: data.imageUrl ? String(data.imageUrl) : '',
            isPublic: Boolean(data.isPublic),
          };
        })
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'events');
    } finally {
      setLoadingEvents(false);
    }
  };

  const loadCommunityAdmin = async () => {
    if (!isAdmin) return;
    setLoadingCommunity(true);
    try {
      const [appsSnap, chatSnap] = await Promise.all([
        getDocs(query(collection(db, 'applications'), limit(60))),
        getDocs(
          query(
            collection(db, 'chatMessages'),
            where('channel', '==', chatChannel),
            limit(60)
          )
        ),
      ]);
      const apps = appsSnap.docs.map((d) => {
        const data = d.data();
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
          officerNote: data.officerNote ? String(data.officerNote) : '',
          createdAt: data.createdAt?.toDate ? data.createdAt.toDate() : null,
        };
      });
      setAppsList(apps);
      const notes: Record<string, string> = {};
      apps.forEach((a) => {
        notes[a.id] = a.officerNote ?? '';
      });
      setOfficerNotes(notes);

      const msgs = chatSnap.docs
        .map((d) => {
          const data = d.data();
          return {
            id: d.id,
            channel: (data.channel as ChatChannel) ?? chatChannel,
            text: String(data.text ?? ''),
            authorUid: String(data.authorUid ?? ''),
            authorName: String(data.authorName ?? ''),
            authorFamily: String(data.authorFamily ?? ''),
            authorRank: normalizeRank(data.authorRank),
            createdAt: data.createdAt?.toDate ? data.createdAt.toDate() : null,
          };
        })
        .sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0));
      setChatList(msgs);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'applications/chatMessages');
    } finally {
      setLoadingCommunity(false);
    }
  };

  useEffect(() => {
    if (!isAdmin) return;
    if (tab === 'membros') void loadMembersAdmin();
    if (tab === 'eventos') void loadEventsAdmin();
    if (tab === 'comunidade') void loadCommunityAdmin();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, isAdmin, chatChannel]);

  const handleSeedRules = async () => {
    if (!user || !isAdmin) return;
    setSaving(true);
    try {
      const batch = writeBatch(db);
      GUILD_RULES.forEach((chapter, idx) => {
        batch.set(doc(db, 'guildRules', `rule_${chapter.number}`), {
          number: chapter.number,
          title: chapter.title,
          summary: chapter.summary,
          clauses: chapter.clauses,
          order: idx,
          isPublic: true,
          updatedBy: user.uid,
          updatedAt: serverTimestamp(),
        });
      });
      await batch.commit();
      await refreshSiteContent();
      flashOk('Capítulos iniciais importados para edição.');
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'guildRules');
    } finally {
      setSaving(false);
    }
  };

  const startEditRule = (chapter: RuleChapterRecord) => {
    setEditingRuleId(chapter.id);
    setRuleNumber(chapter.number);
    setRuleTitle(chapter.title);
    setRuleSummary(chapter.summary);
    setRuleClausesText(chapter.clauses.join('\n'));
    setRuleOrder(String(chapter.order));
  };

  const resetRuleForm = () => {
    setEditingRuleId(null);
    setRuleNumber(`0${rules.length + 1}`.slice(-2));
    setRuleTitle('');
    setRuleSummary('');
    setRuleClausesText('');
    setRuleOrder(String(rules.length));
  };

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !isAdmin) return;
    const clauses = ruleClausesText
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(0, 15);
    if (clauses.length === 0) {
      flashErr('Adicione pelo menos uma cláusula (uma por linha).');
      return;
    }
    setSaving(true);
    try {
      const id = editingRuleId ?? `rule_${Date.now()}`;
      await setDoc(doc(db, 'guildRules', id), {
        number: ruleNumber.trim().slice(0, 8),
        title: ruleTitle.trim().slice(0, 100),
        summary: ruleSummary.trim().slice(0, 220),
        clauses,
        order: Math.max(0, Math.min(100, Number.parseInt(ruleOrder, 10) || 0)),
        isPublic: true,
        updatedBy: user.uid,
        updatedAt: serverTimestamp(),
      });
      await refreshSiteContent();
      resetRuleForm();
      flashOk('Capítulo de regras salvo.');
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'guildRules');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteRule = async (id: string) => {
    if (!isAdmin) return;
    try {
      await deleteDoc(doc(db, 'guildRules', id));
      await refreshSiteContent();
      flashOk('Capítulo removido.');
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `guildRules/${id}`);
    }
  };

  const handleSeedMembers = async () => {
    if (!user || !isAdmin) return;
    setSaving(true);
    try {
      const batch = writeBatch(db);
      BASELINE_MEMBERS.slice(0, 8).forEach((m) => {
        batch.set(doc(db, 'members', m.id), {
          ownerUid: user.uid,
          familyName: m.familyName,
          characterName: m.characterName,
          bdoClass: m.bdoClass,
          rank: m.rank,
          ap: m.ap,
          aap: m.aap,
          dp: m.dp,
          gs: m.gs,
          focus: m.focus,
          bio: m.bio ?? '',
          isPublic: true,
          updatedAt: serverTimestamp(),
        });
      });
      await batch.commit();
      await loadMembersAdmin();
      flashOk('Elenco inicial salvo no banco de dados.');
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'members');
    } finally {
      setSaving(false);
    }
  };

  const startEditMember = (m: GuildMemberRecord) => {
    setMemberEditId(m.id);
    setMFamily(m.familyName);
    setMChar(m.characterName);
    setMClass(m.bdoClass);
    setMRank(m.rank);
    setMFocus(m.focus);
    setMAp(String(m.ap));
    setMAap(String(m.aap));
    setMDp(String(m.dp));
    setMBio(m.bio ?? '');
    setMAvatarUrl(m.avatarUrl ?? '');
  };

  const resetMemberForm = () => {
    setMemberEditId(null);
    setMFamily('');
    setMChar('');
    setMClass('Guerreiro');
    setMRank('Membro');
    setMFocus('PvP');
    setMAp('300');
    setMAap('300');
    setMDp('390');
    setMBio('');
    setMAvatarUrl('');
  };

  const handleSaveMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !isAdmin) return;
    const ap = Number.parseInt(mAp, 10) || 0;
    const aap = Number.parseInt(mAap, 10) || 0;
    const dp = Number.parseInt(mDp, 10) || 0;
    const gs = GS_FORMULA(ap, aap, dp);
    const cleanAvatar = mAvatarUrl.trim().slice(0, 500);

    const previousAvatarUrl = memberEditId
      ? membersList.find((x) => x.id === memberEditId)?.avatarUrl ?? ''
      : '';

    setSaving(true);
    try {
      if (memberEditId) {
        await updateDoc(doc(db, 'members', memberEditId), {
          familyName: mFamily.trim().slice(0, 40),
          characterName: mChar.trim().slice(0, 40),
          bdoClass: mClass,
          rank: mRank,
          ap,
          aap,
          dp,
          gs,
          focus: mFocus,
          bio: mBio.trim().slice(0, 240),
          avatarUrl: cleanAvatar,
          isPublic: true,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(doc(db, 'members', `mem_${Date.now()}`), {
          ownerUid: user.uid,
          familyName: mFamily.trim().slice(0, 40),
          characterName: mChar.trim().slice(0, 40),
          bdoClass: mClass,
          rank: mRank,
          ap,
          aap,
          dp,
          gs,
          focus: mFocus,
          bio: mBio.trim().slice(0, 240),
          ...(cleanAvatar ? { avatarUrl: cleanAvatar } : {}),
          isPublic: true,
          updatedAt: serverTimestamp(),
        });
      }

      if (previousAvatarUrl && previousAvatarUrl !== cleanAvatar) {
        await cleanupOldMemberAvatar(previousAvatarUrl, {
          isAdmin: true,
          onRemoveSiteMedia: removeUploadedMedia,
          onRemoveMemberAvatar: (id) => {
            setMemberAvatarMap((prev) => {
              const next = { ...prev };
              delete next[id];
              return next;
            });
          },
        });
      }

      resetMemberForm();
      await loadMembersAdmin();
      flashOk('Ficha de membro salva.');
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'members');
    } finally {
      setSaving(false);
    }
  };

  const handleQuickRemoveMemberAvatar = async (member: GuildMemberRecord) => {
    if (!isAdmin || !member.avatarUrl) return;
    try {
      await updateDoc(doc(db, 'members', member.id), {
        avatarUrl: '',
        updatedAt: serverTimestamp(),
      });
      await cleanupOldMemberAvatar(member.avatarUrl, {
        isAdmin: true,
        onRemoveSiteMedia: removeUploadedMedia,
        onRemoveMemberAvatar: (id) => {
          setMemberAvatarMap((prev) => {
            const next = { ...prev };
            delete next[id];
            return next;
          });
        },
      });
      if (memberEditId === member.id) {
        setMAvatarUrl('');
      }
      setMembersList((prev) =>
        prev.map((m) => (m.id === member.id ? { ...m, avatarUrl: '' } : m))
      );
      flashOk('Foto de perfil removida.');
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `members/${member.id}`);
    }
  };

  const handleDeleteMember = async (id: string) => {
    if (!isAdmin) return;
    const target = membersList.find((x) => x.id === id);
    try {
      await deleteDoc(doc(db, 'members', id));
      if (target?.avatarUrl) {
        await cleanupOldMemberAvatar(target.avatarUrl, {
          isAdmin: true,
          onRemoveSiteMedia: removeUploadedMedia,
          onRemoveMemberAvatar: (avatarId) => {
            setMemberAvatarMap((prev) => {
              const next = { ...prev };
              delete next[avatarId];
              return next;
            });
          },
        });
      }
      await loadMembersAdmin();
      flashOk('Membro removido do registro.');
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `members/${id}`);
    }
  };

  const handleSeedEvents = async () => {
    if (!user || !isAdmin) return;
    setSaving(true);
    try {
      const batch = writeBatch(db);
      BASELINE_EVENTS.forEach((evt) => {
        batch.set(doc(db, 'events', evt.id), {
          authorUid: user.uid,
          title: evt.title,
          category: evt.category,
          eventDate: evt.eventDate,
          location: evt.location,
          summary: evt.summary,
          participantsCount: evt.participantsCount,
          imageKey: evt.imageKey,
          sceneLabel: '',
          imageUrl: '',
          isPublic: true,
          createdAt: serverTimestamp(),
        });
      });
      await batch.commit();
      await loadEventsAdmin();
      flashOk('Crônicas iniciais importadas para edição.');
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'events');
    } finally {
      setSaving(false);
    }
  };

  const startEditEvent = (evt: GuildEventRecord) => {
    setEventEditId(evt.id);
    setETitle(evt.title);
    setECategory(evt.category);
    setEDate(evt.eventDate);
    setELocation(evt.location);
    setEParticipants(String(evt.participantsCount));
    setEImageKey(evt.imageKey);
    setESceneLabel(evt.sceneLabel ?? '');
    setEImageUrl(evt.imageUrl ?? '');
    setESummary(evt.summary);
  };

  const resetEventForm = () => {
    setEventEditId(null);
    setETitle('');
    setECategory('Node War');
    setEDate('');
    setELocation('');
    setEParticipants('45');
    setEImageKey('node_war');
    setESceneLabel('');
    setEImageUrl('');
    setESummary('');
  };

  const handleSaveEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !isAdmin) return;
    const count = Math.max(1, Math.min(200, Number.parseInt(eParticipants, 10) || 1));
    setSaving(true);
    try {
      if (eventEditId) {
        await updateDoc(doc(db, 'events', eventEditId), {
          title: eTitle.trim().slice(0, 80),
          category: eCategory,
          eventDate: eDate.trim().slice(0, 40),
          location: eLocation.trim().slice(0, 60),
          participantsCount: count,
          imageKey: eImageKey,
          sceneLabel: eSceneLabel.trim().slice(0, 80),
          imageUrl: eImageUrl.trim().slice(0, 500),
          summary: eSummary.trim().slice(0, 500),
          isPublic: true,
        });
      } else {
        await setDoc(doc(db, 'events', `evt_${Date.now()}`), {
          authorUid: user.uid,
          title: eTitle.trim().slice(0, 80),
          category: eCategory,
          eventDate: eDate.trim().slice(0, 40),
          location: eLocation.trim().slice(0, 60),
          participantsCount: count,
          imageKey: eImageKey,
          sceneLabel: eSceneLabel.trim().slice(0, 80),
          imageUrl: eImageUrl.trim().slice(0, 500),
          summary: eSummary.trim().slice(0, 500),
          isPublic: true,
          createdAt: serverTimestamp(),
        });
      }
      resetEventForm();
      await loadEventsAdmin();
      flashOk('Evento salvo na galeria.');
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'events');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteEvent = async (id: string) => {
    if (!isAdmin) return;
    try {
      await deleteDoc(doc(db, 'events', id));
      await loadEventsAdmin();
      flashOk('Evento excluído.');
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `events/${id}`);
    }
  };

  const handleUpdateApplication = async (app: RecruitmentAppRecord, status: ApplicationStatus) => {
    if (!user || !isAdmin) return;
    const note = (officerNotes[app.id] ?? '').trim().slice(0, 400);
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'applications', app.id), {
        status,
        officerNote: note,
        updatedAt: serverTimestamp(),
      });
      const approvedRef = doc(db, 'approvedUsers', app.ownerUid);
      if (status === 'aprovado') {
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
      await loadCommunityAdmin();
      flashOk(`Candidatura de ${app.familyName} marcada como ${STATUS_LABELS[status]}.`);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `applications/${app.id}`);
    }
  };

  const handleSyncApprovedUsers = async () => {
    if (!user || !isAdmin) return;
    const approvedApps = appsList.filter((a) => a.status === 'aprovado');
    if (approvedApps.length === 0) {
      flashOk('Nenhuma candidatura aprovada para sincronizar.');
      return;
    }
    setSaving(true);
    try {
      const batch = writeBatch(db);
      approvedApps.forEach((app) => {
        batch.set(doc(db, 'approvedUsers', app.ownerUid), {
          approved: true,
          applicationId: app.id,
          approvedBy: user.uid,
          updatedAt: serverTimestamp(),
        });
      });
      await batch.commit();
      flashOk(`${approvedApps.length} aprovação(ões) sincronizada(s) para cadastro de ficha.`);
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'approvedUsers');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteApplication = async (id: string) => {
    if (!isAdmin) return;
    const target = appsList.find((a) => a.id === id);
    try {
      const batch = writeBatch(db);
      batch.delete(doc(db, 'applications', id));
      if (target && target.status === 'aprovado') {
        batch.delete(doc(db, 'approvedUsers', target.ownerUid));
      }
      await batch.commit();
      await loadCommunityAdmin();
      flashOk('Candidatura excluída.');
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `applications/${id}`);
    }
  };

  const handleDeleteMessage = async (id: string) => {
    if (!isAdmin) return;
    try {
      await deleteDoc(doc(db, 'chatMessages', id));
      setChatList((prev) => prev.filter((m) => m.id !== id));
      flashOk('Mensagem removida da Taverna.');
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `chatMessages/${id}`);
    }
  };

  if (!user || !isAdmin) {
    return (
      <section className="relative z-10 max-w-xl mx-auto px-5 py-24">
        <OrnateFrame className="p-8 md:p-10 text-center">
          <Shield className="w-10 h-10 text-[#c9a14a] mx-auto mb-4" />
          <h1 className="font-display text-2xl md:text-3xl font-semibold text-[#f2ece1] mb-3">
            Painel Administrativo
          </h1>
          <p className="text-sm text-[#bfb5a5] leading-relaxed mb-7">
            {!user
              ? 'Entre com a conta Google do administrador da Guilda Durin para editar textos, imagens, regras, membros, eventos e candidaturas.'
              : 'Esta conta não possui privilégios administrativos para alterar o conteúdo do portal.'}
          </p>
          {!user ? (
            <button
              type="button"
              disabled={signingIn}
              onClick={() => void signInWithGoogle()}
              className="inline-flex items-center gap-2 px-6 py-3 bg-[#c9a14a] text-[#090807] text-sm font-semibold hover:bg-[#e6c678] transition-colors cursor-pointer"
            >
              <LogIn className="w-4 h-4" />
              {signingIn ? 'Entrando...' : 'Entrar com Google'}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onNavigate('inicio')}
              className="px-6 py-2.5 border border-[#c9a14a]/40 text-sm text-[#e6c678] hover:border-[#e6c678] cursor-pointer"
            >
              Voltar ao início
            </button>
          )}
        </OrnateFrame>
      </section>
    );
  }

  return (
    <section className="relative z-10 max-w-[1200px] mx-auto px-5 md:px-8 py-12 md:py-16">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-8">
        <div>
          <p className="text-xs tracking-[0.2em] text-[#c9a14a] mb-2">
            Conselho da Guilda
          </p>
          <h1 className="font-display text-3xl md:text-4xl font-semibold text-[#f2ece1]">
            Painel Administrativo
          </h1>
          <p className="text-sm text-[#bfb5a5] mt-1">
            Atualize todos os textos, imagens, tema visual, regras, membros, eventos e moderação.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            audioEngine.playSfx('nav');
            onNavigate('inicio');
          }}
          className="inline-flex items-center gap-2 px-4 py-2 border border-[#c9a14a]/35 text-xs font-medium text-[#e6c678] hover:border-[#e6c678] cursor-pointer self-start md:self-auto"
        >
          <ExternalLink className="w-3.5 h-3.5" />
          Visualizar site
        </button>
      </div>

      {notice && (
        <div
          className={`mb-6 px-4 py-3 border text-sm flex items-center gap-2.5 ${
            notice.type === 'ok'
              ? 'border-[#c9a14a]/50 bg-[#19150f] text-[#e6c678]'
              : 'border-[#9e2424]/60 bg-[#1c1010] text-[#f09a9a]'
          }`}
        >
          {notice.type === 'ok' && <CheckCircle2 className="w-4 h-4 shrink-0" />}
          <span>{notice.text}</span>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-[#14110d] border border-[#c9a14a]/22 mb-8">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => {
              audioEngine.playSfx('click');
              setTab(t.id);
              setNotice(null);
            }}
            className={`px-3.5 py-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              tab === t.id
                ? 'bg-[#c9a14a] text-[#090807]'
                : 'text-[#bfb5a5] hover:text-[#f2ece1]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* TAB 1: GERAL */}
      {tab === 'geral' && (
        <OrnateFrame className="p-6 md:p-8">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void persistGeneralDoc(genForm, 'Configurações gerais atualizadas e publicadas no site.');
            }}
            className="space-y-5 max-w-3xl"
          >
            <h2 className="font-display text-xl font-semibold text-[#f2ece1]">
              Identidade e Configurações Globais
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs text-[#c9a14a] mb-1.5">Nome completo da guilda</label>
                <input
                  type="text"
                  required
                  maxLength={40}
                  value={genForm.guildName}
                  onChange={(e) => setGenForm({ ...genForm, guildName: e.target.value })}
                  className="w-full px-3.5 py-2.5 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm text-[#f2ece1]"
                />
              </div>
              <div>
                <label className="block text-xs text-[#c9a14a] mb-1.5">Marca curta no topo</label>
                <input
                  type="text"
                  required
                  maxLength={24}
                  value={genForm.brandShort}
                  onChange={(e) => setGenForm({ ...genForm, brandShort: e.target.value })}
                  className="w-full px-3.5 py-2.5 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm text-[#f2ece1]"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs text-[#c9a14a] mb-1.5">Título da aba do navegador</label>
              <input
                type="text"
                maxLength={80}
                value={genForm.siteTitle}
                onChange={(e) => setGenForm({ ...genForm, siteTitle: e.target.value })}
                className="w-full px-3.5 py-2.5 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm text-[#f2ece1]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs text-[#c9a14a] mb-1.5">Servidor / região</label>
                <input
                  type="text"
                  required
                  maxLength={80}
                  value={genForm.serverLabel}
                  onChange={(e) => setGenForm({ ...genForm, serverLabel: e.target.value })}
                  className="w-full px-3.5 py-2.5 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm text-[#f2ece1]"
                />
              </div>
              <div>
                <label className="block text-xs text-[#c9a14a] mb-1.5">Horário das Node Wars</label>
                <input
                  type="text"
                  required
                  maxLength={120}
                  value={genForm.nodeWarSchedule}
                  onChange={(e) => setGenForm({ ...genForm, nodeWarSchedule: e.target.value })}
                  className="w-full px-3.5 py-2.5 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm text-[#f2ece1]"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs text-[#c9a14a] mb-1.5">Link do Discord (opcional)</label>
              <input
                type="url"
                maxLength={200}
                placeholder="https://discord.gg/..."
                value={genForm.discordUrl}
                onChange={(e) => setGenForm({ ...genForm, discordUrl: e.target.value })}
                className="w-full px-3.5 py-2.5 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm text-[#f2ece1]"
              />
            </div>

            <div className="flex items-center gap-3 pt-1">
              <input
                id="recruit-open-toggle"
                type="checkbox"
                checked={genForm.recruitmentOpen}
                onChange={(e) => setGenForm({ ...genForm, recruitmentOpen: e.target.checked })}
                className="w-4 h-4 accent-[#c9a14a] cursor-pointer"
              />
              <label htmlFor="recruit-open-toggle" className="text-sm text-[#f2ece1] cursor-pointer">
                Recrutamento aberto para novas candidaturas
              </label>
            </div>

            <div>
              <label className="block text-xs text-[#c9a14a] mb-1.5">Aviso na página de recrutamento</label>
              <textarea
                rows={2}
                maxLength={240}
                value={genForm.recruitmentBanner}
                onChange={(e) => setGenForm({ ...genForm, recruitmentBanner: e.target.value })}
                className="w-full px-3.5 py-2.5 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm text-[#f2ece1] resize-none"
              />
            </div>

            <div>
              <label className="block text-xs text-[#c9a14a] mb-1.5">Texto de copyright do rodapé</label>
              <input
                type="text"
                required
                maxLength={180}
                value={genForm.footerCopyright}
                onChange={(e) => setGenForm({ ...genForm, footerCopyright: e.target.value })}
                className="w-full px-3.5 py-2.5 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm text-[#f2ece1]"
              />
            </div>

            <div className="pt-3 border-t border-[#c9a14a]/16">
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 px-6 py-2.5 bg-[#c9a14a] text-[#090807] text-sm font-semibold hover:bg-[#e6c678] transition-colors cursor-pointer disabled:opacity-50"
              >
                <Save className="w-4 h-4" />
                {saving ? 'Salvando...' : 'Salvar configurações gerais'}
              </button>
            </div>
          </form>

          <div className="mt-8 pt-6 border-t border-[#c9a14a]/20 max-w-3xl space-y-3">
            <h3 className="font-display text-lg font-semibold text-[#f2ece1]">
              Atualizar textos por upload de arquivo (.json)
            </h3>
            <p className="text-xs text-[#a69c8c] leading-relaxed">
              Baixe o arquivo de configuração atual, edite todos os textos no seu computador e envie de volta para atualizar o site inteiro de uma só vez.
            </p>
            <input
              ref={jsonFileRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                void handleImportConfigJson(file);
              }}
            />
            <div className="flex flex-wrap gap-3 pt-1">
              <button
                type="button"
                onClick={() => {
                  audioEngine.playSfx('click');
                  downloadSiteConfigJson({
                    general: genForm,
                    home: homeForm,
                    pages: pagesForm,
                    rules: rules.map(({ number, title, summary, clauses }) => ({
                      number,
                      title,
                      summary,
                      clauses,
                    })),
                  });
                }}
                className="inline-flex items-center gap-2 px-4 py-2 border border-[#c9a14a]/40 text-xs font-medium text-[#e6c678] hover:border-[#e6c678] cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Baixar backup de textos (.json)
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => jsonFileRef.current?.click()}
                className="inline-flex items-center gap-2 px-4 py-2 bg-[#1b1610] border border-[#c9a14a]/50 text-xs font-medium text-[#f2ece1] hover:border-[#e6c678] cursor-pointer disabled:opacity-50"
              >
                <Upload className="w-3.5 h-3.5 text-[#c9a14a]" />
                {saving ? 'Importando...' : 'Enviar arquivo de textos (.json)'}
              </button>
            </div>
          </div>
        </OrnateFrame>
      )}

      {/* TAB 2: IMAGENS E TEMA */}
      {tab === 'midia' && (
        <OrnateFrame className="p-6 md:p-8">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void persistGeneralDoc(genForm, 'Imagens, paleta de destaque e áudio salvos no portal.');
            }}
            className="space-y-6"
          >
            <div>
              <h2 className="font-display text-xl font-semibold text-[#f2ece1]">
                Upload de Logotipo, Imagens Principais, Tema e Áudio
              </h2>
              <p className="text-xs text-[#a69c8c] mt-1">
                Faça upload direto do seu computador (arraste e solte ou clique para escolher o arquivo). As imagens são otimizadas automaticamente e publicadas imediatamente no site.
              </p>
            </div>

            <MediaUploadField
              label="Logotipo / Brasão da Guilda"
              slotId="crest"
              value={genForm.crestUrl}
              defaultUrl={GUILD_ASSETS.crest}
              profile={UPLOAD_PROFILES.crest}
              userUid={user.uid}
              onChange={(url) => setGenForm((prev) => ({ ...prev, crestUrl: url }))}
              onUploaded={async (_rec, mediaRef) => {
                const next = { ...genForm, crestUrl: mediaRef };
                setGenForm(next);
                await persistGeneralDoc(next, 'Novo logotipo enviado e publicado em todo o site.');
              }}
              circular
              helper="Exibido no topo, na abertura da página inicial e no rodapé."
            />

            <MediaUploadField
              label="Banner de Fundo da Página Inicial (Hero)"
              slotId="hero"
              value={genForm.heroImageUrl}
              defaultUrl={GUILD_ASSETS.heroFortress}
              profile={UPLOAD_PROFILES.banner}
              userUid={user.uid}
              onChange={(url) => setGenForm((prev) => ({ ...prev, heroImageUrl: url }))}
              onUploaded={async (_rec, mediaRef) => {
                const next = { ...genForm, heroImageUrl: mediaRef };
                setGenForm(next);
                await persistGeneralDoc(next, 'Novo banner da página inicial enviado e publicado.');
              }}
              helper="Recomendado em formato paisagem (16:9)."
            />

            <MediaUploadField
              label="Imagem de Fundo da Taverna"
              slotId="taverna"
              value={genForm.tavernaBgUrl}
              defaultUrl={GUILD_ASSETS.eventBanquet}
              profile={UPLOAD_PROFILES.banner}
              userUid={user.uid}
              onChange={(url) => setGenForm((prev) => ({ ...prev, tavernaBgUrl: url }))}
              onUploaded={async (_rec, mediaRef) => {
                const next = { ...genForm, tavernaBgUrl: mediaRef };
                setGenForm(next);
                await persistGeneralDoc(next, 'Nova imagem de fundo da Taverna enviada e publicada.');
              }}
              helper="Exibida na tela de boas-vindas do chat em tempo real."
            />

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-2">
              <div className="p-4 border border-[#c9a14a]/20 bg-[#0d0b09]">
                <label className="block text-xs font-medium text-[#c9a14a] mb-3">
                  Paleta de destaque
                </label>
                <div className="flex flex-wrap gap-2">
                  {(Object.keys(ACCENT_THEME_META) as AccentTheme[]).map((key) => {
                    const meta = ACCENT_THEME_META[key];
                    const active = genForm.accentTheme === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => {
                          audioEngine.playSfx('click');
                          setGenForm({ ...genForm, accentTheme: key });
                        }}
                        className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs border transition-colors cursor-pointer ${
                          active
                            ? 'border-[#e6c678] bg-[#1b1610] text-[#f2ece1]'
                            : 'border-[#c9a14a]/20 text-[#a69c8c] hover:text-[#f2ece1]'
                        }`}
                      >
                        <span
                          className="w-3 h-3 rounded-full shrink-0"
                          style={{ backgroundColor: meta.preview }}
                        />
                        {meta.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="p-4 border border-[#c9a14a]/20 bg-[#0d0b09]">
                <div className="flex items-center justify-between mb-3">
                  <label className="text-xs font-medium text-[#c9a14a]">
                    Volume padrão da trilha medieval
                  </label>
                  <span className="font-mono text-xs text-[#e6c678] tabular-nums">
                    {genForm.defaultAudioVolume}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={genForm.defaultAudioVolume}
                  onChange={(e) =>
                    setGenForm({ ...genForm, defaultAudioVolume: Number(e.target.value) })
                  }
                  className="w-full accent-[#c9a14a] cursor-pointer"
                />
              </div>
            </div>

            <div className="pt-3 border-t border-[#c9a14a]/16">
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 px-6 py-2.5 bg-[#c9a14a] text-[#090807] text-sm font-semibold hover:bg-[#e6c678] transition-colors cursor-pointer disabled:opacity-50"
              >
                <Save className="w-4 h-4" />
                {saving ? 'Salvando...' : 'Salvar imagens e tema'}
              </button>
            </div>
          </form>

          {/* Biblioteca de Uploads */}
          <div className="mt-10 pt-6 border-t border-[#c9a14a]/20 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-lg font-semibold text-[#f2ece1]">
                  Biblioteca de Imagens Enviadas ({mediaList.length})
                </h3>
                <p className="text-xs text-[#a69c8c]">
                  Envie novas imagens para reutilizar no logotipo, banners ou eventos.
                </p>
              </div>
              <div>
                <input
                  ref={libFileRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (!file || !user) return;
                    setUploadingLibImg(true);
                    setNotice(null);
                    try {
                      const rec = await uploadSiteMedia({
                        slotId: `asset_${Date.now()}`,
                        file,
                        uid: user.uid,
                        profile: UPLOAD_PROFILES.library,
                      });
                      registerUploadedMedia(rec);
                      flashOk(`Imagem "${rec.fileName}" adicionada à biblioteca.`);
                    } catch (err) {
                      flashErr(err instanceof Error ? err.message : 'Erro ao enviar imagem.');
                    } finally {
                      setUploadingLibImg(false);
                    }
                  }}
                />
                <button
                  type="button"
                  disabled={uploadingLibImg}
                  onClick={() => libFileRef.current?.click()}
                  className="inline-flex items-center gap-2 px-4 py-2 border border-[#c9a14a]/45 text-xs font-medium text-[#e6c678] hover:border-[#e6c678] cursor-pointer disabled:opacity-50"
                >
                  {uploadingLibImg ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Upload className="w-3.5 h-3.5" />
                  )}
                  {uploadingLibImg ? 'Enviando...' : 'Adicionar imagem'}
                </button>
              </div>
            </div>

            {mediaList.length === 0 ? (
              <p className="text-xs text-[#8e8474] py-6 border border-[#c9a14a]/14 bg-[#0d0b09] text-center">
                Nenhuma imagem personalizada enviada ainda.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {mediaList.map((item) => {
                  const ref = makeMediaRef(item.id);
                  return (
                    <div
                      key={item.id}
                      className="border border-[#c9a14a]/20 bg-[#0d0b09] overflow-hidden flex flex-col"
                    >
                      <div className="aspect-[16/9] bg-[#15120e] overflow-hidden">
                        <img
                          src={item.dataUrl}
                          alt={item.fileName}
                          className="w-full h-full object-cover"
                        />
                      </div>
                      <div className="p-3 space-y-2 flex-1 flex flex-col justify-between">
                        <div>
                          <p className="text-xs font-medium text-[#f2ece1] truncate" title={item.fileName}>
                            {item.fileName}
                          </p>
                          <p className="text-[11px] font-mono text-[#8e8474] tabular-nums">
                            {formatBytes(item.sizeBytes)} · {item.width}×{item.height}px
                          </p>
                        </div>
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          <button
                            type="button"
                            onClick={() => {
                              const next = { ...genForm, crestUrl: ref };
                              setGenForm(next);
                              void persistGeneralDoc(next, 'Imagem aplicada como Logotipo.');
                            }}
                            className="px-2 py-1 text-[10px] border border-[#c9a14a]/25 text-[#cfc6b6] hover:text-[#e6c678] cursor-pointer"
                          >
                            Usar logo
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const next = { ...genForm, heroImageUrl: ref };
                              setGenForm(next);
                              void persistGeneralDoc(next, 'Imagem aplicada no banner da Home.');
                            }}
                            className="px-2 py-1 text-[10px] border border-[#c9a14a]/25 text-[#cfc6b6] hover:text-[#e6c678] cursor-pointer"
                          >
                            Usar hero
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const next = { ...genForm, tavernaBgUrl: ref };
                              setGenForm(next);
                              void persistGeneralDoc(next, 'Imagem aplicada no fundo da Taverna.');
                            }}
                            className="px-2 py-1 text-[10px] border border-[#c9a14a]/25 text-[#cfc6b6] hover:text-[#e6c678] cursor-pointer"
                          >
                            Usar taverna
                          </button>
                          <button
                            type="button"
                            aria-label={`Excluir ${item.fileName}`}
                            onClick={() => void handleDeleteUploadedMedia(item.id)}
                            className="ml-auto p-1 border border-[#9e2424]/45 text-[#e07a7a] cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </OrnateFrame>
      )}

      {/* TAB 3: PÁGINA INICIAL */}
      {tab === 'home' && (
        <OrnateFrame className="p-6 md:p-8">
          <form onSubmit={(e) => void handleSaveHome(e)} className="space-y-8">
            <div>
              <h2 className="font-display text-xl font-semibold text-[#f2ece1] mb-4">
                Destaque Principal (Hero)
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-4">
                <div>
                  <label className="block text-xs text-[#c9a14a] mb-1.5">Subtítulo superior</label>
                  <input
                    type="text"
                    required
                    maxLength={80}
                    value={homeForm.heroEyebrow}
                    onChange={(e) => setHomeForm({ ...homeForm, heroEyebrow: e.target.value })}
                    className="w-full px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm text-[#f2ece1]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#c9a14a] mb-1.5">Título principal</label>
                  <input
                    type="text"
                    required
                    maxLength={80}
                    value={homeForm.heroTitle}
                    onChange={(e) => setHomeForm({ ...homeForm, heroTitle: e.target.value })}
                    className="w-full px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm text-[#f2ece1]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#c9a14a] mb-1.5">Trecho dourado</label>
                  <input
                    type="text"
                    maxLength={80}
                    value={homeForm.heroHighlight}
                    onChange={(e) => setHomeForm({ ...homeForm, heroHighlight: e.target.value })}
                    className="w-full px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm text-[#f2ece1]"
                  />
                </div>
              </div>
              <div className="mb-4">
                <label className="block text-xs text-[#c9a14a] mb-1.5">Descrição</label>
                <textarea
                  rows={3}
                  required
                  maxLength={400}
                  value={homeForm.heroSubtitle}
                  onChange={(e) => setHomeForm({ ...homeForm, heroSubtitle: e.target.value })}
                  className="w-full px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm text-[#f2ece1] resize-none"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs text-[#c9a14a] mb-1.5">Botão primário</label>
                  <input
                    type="text"
                    required
                    maxLength={40}
                    value={homeForm.heroPrimaryCta}
                    onChange={(e) => setHomeForm({ ...homeForm, heroPrimaryCta: e.target.value })}
                    className="w-full px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm text-[#f2ece1]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#c9a14a] mb-1.5">Botão secundário</label>
                  <input
                    type="text"
                    required
                    maxLength={40}
                    value={homeForm.heroSecondaryCta}
                    onChange={(e) => setHomeForm({ ...homeForm, heroSecondaryCta: e.target.value })}
                    className="w-full px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm text-[#f2ece1]"
                  />
                </div>
              </div>
            </div>

            <div className="border-t border-[#c9a14a]/16 pt-6">
              <h2 className="font-display text-xl font-semibold text-[#f2ece1] mb-4">
                Indicadores de Destaque (4 números)
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {homeForm.stats.slice(0, 4).map((stat, idx) => (
                  <div key={idx} className="grid grid-cols-3 gap-2 p-3 border border-[#c9a14a]/16 bg-[#0d0b09]">
                    <input
                      type="text"
                      value={stat.value}
                      placeholder="Valor"
                      onChange={(e) => {
                        const next = [...homeForm.stats];
                        next[idx] = { ...next[idx], value: e.target.value };
                        setHomeForm({ ...homeForm, stats: next });
                      }}
                      className="px-2.5 py-2 bg-[#14110d] border border-[#c9a14a]/22 text-xs text-[#e6c678] font-mono"
                    />
                    <input
                      type="text"
                      value={stat.label}
                      placeholder="Rótulo"
                      onChange={(e) => {
                        const next = [...homeForm.stats];
                        next[idx] = { ...next[idx], label: e.target.value };
                        setHomeForm({ ...homeForm, stats: next });
                      }}
                      className="px-2.5 py-2 bg-[#14110d] border border-[#c9a14a]/22 text-xs text-[#f2ece1]"
                    />
                    <input
                      type="text"
                      value={stat.detail}
                      placeholder="Detalhe"
                      onChange={(e) => {
                        const next = [...homeForm.stats];
                        next[idx] = { ...next[idx], detail: e.target.value };
                        setHomeForm({ ...homeForm, stats: next });
                      }}
                      className="px-2.5 py-2 bg-[#14110d] border border-[#c9a14a]/22 text-xs text-[#a69c8c]"
                    />
                  </div>
                ))}
              </div>
            </div>

            <div className="border-t border-[#c9a14a]/16 pt-6">
              <h2 className="font-display text-xl font-semibold text-[#f2ece1] mb-4">
                Seção dos 3 Pilares
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-4">
                <input
                  type="text"
                  maxLength={60}
                  value={homeForm.pillarsEyebrow}
                  onChange={(e) => setHomeForm({ ...homeForm, pillarsEyebrow: e.target.value })}
                  placeholder="Subtítulo da seção"
                  className="px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm text-[#f2ece1]"
                />
                <input
                  type="text"
                  maxLength={100}
                  value={homeForm.pillarsHeading}
                  onChange={(e) => setHomeForm({ ...homeForm, pillarsHeading: e.target.value })}
                  placeholder="Título da seção"
                  className="px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm text-[#f2ece1]"
                />
              </div>
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                {homeForm.pillars.slice(0, 3).map((pillar, idx) => (
                  <div key={idx} className="space-y-2.5 p-4 border border-[#c9a14a]/18 bg-[#0d0b09]">
                    <p className="text-xs font-mono text-[#c9a14a]">Pilar 0{idx + 1}</p>
                    <input
                      type="text"
                      value={pillar.title}
                      onChange={(e) => {
                        const next = [...homeForm.pillars];
                        next[idx] = { ...next[idx], title: e.target.value };
                        setHomeForm({ ...homeForm, pillars: next });
                      }}
                      className="w-full px-2.5 py-1.5 bg-[#14110d] border border-[#c9a14a]/22 text-xs text-[#f2ece1]"
                    />
                    <textarea
                      rows={3}
                      value={pillar.description}
                      onChange={(e) => {
                        const next = [...homeForm.pillars];
                        next[idx] = { ...next[idx], description: e.target.value };
                        setHomeForm({ ...homeForm, pillars: next });
                      }}
                      className="w-full px-2.5 py-1.5 bg-[#14110d] border border-[#c9a14a]/22 text-xs text-[#cfc6b6] resize-none"
                    />
                    <input
                      type="text"
                      value={pillar.meta}
                      placeholder="Rodapé"
                      onChange={(e) => {
                        const next = [...homeForm.pillars];
                        next[idx] = { ...next[idx], meta: e.target.value };
                        setHomeForm({ ...homeForm, pillars: next });
                      }}
                      className="w-full px-2.5 py-1.5 bg-[#14110d] border border-[#c9a14a]/22 text-xs text-[#a69c8c]"
                    />
                    <input
                      type="text"
                      value={pillar.cta}
                      placeholder="Texto do link"
                      onChange={(e) => {
                        const next = [...homeForm.pillars];
                        next[idx] = { ...next[idx], cta: e.target.value };
                        setHomeForm({ ...homeForm, pillars: next });
                      }}
                      className="w-full px-2.5 py-1.5 bg-[#14110d] border border-[#c9a14a]/22 text-xs text-[#e6c678]"
                    />
                  </div>
                ))}
              </div>
            </div>

            <div className="border-t border-[#c9a14a]/16 pt-6">
              <h2 className="font-display text-xl font-semibold text-[#f2ece1] mb-4">
                Seção de Crônicas em Destaque
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <input
                  type="text"
                  maxLength={60}
                  value={homeForm.chroniclesEyebrow}
                  onChange={(e) => setHomeForm({ ...homeForm, chroniclesEyebrow: e.target.value })}
                  placeholder="Subtítulo"
                  className="px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm text-[#f2ece1]"
                />
                <input
                  type="text"
                  maxLength={100}
                  value={homeForm.chroniclesHeading}
                  onChange={(e) => setHomeForm({ ...homeForm, chroniclesHeading: e.target.value })}
                  placeholder="Título"
                  className="px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm text-[#f2ece1]"
                />
                <input
                  type="text"
                  maxLength={40}
                  value={homeForm.chroniclesCta}
                  onChange={(e) => setHomeForm({ ...homeForm, chroniclesCta: e.target.value })}
                  placeholder="Texto do link"
                  className="px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm text-[#f2ece1]"
                />
              </div>
            </div>

            <div className="border-t border-[#c9a14a]/16 pt-6">
              <h2 className="font-display text-xl font-semibold text-[#f2ece1] mb-4">
                Chamada Final de Alistamento
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-3">
                <input
                  type="text"
                  value={homeForm.ctaEyebrow}
                  onChange={(e) => setHomeForm({ ...homeForm, ctaEyebrow: e.target.value })}
                  className="px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm text-[#f2ece1]"
                />
                <input
                  type="text"
                  value={homeForm.ctaTitle}
                  onChange={(e) => setHomeForm({ ...homeForm, ctaTitle: e.target.value })}
                  className="px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm text-[#f2ece1]"
                />
                <input
                  type="text"
                  value={homeForm.ctaButtonLabel}
                  onChange={(e) => setHomeForm({ ...homeForm, ctaButtonLabel: e.target.value })}
                  className="px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm text-[#f2ece1]"
                />
              </div>
              <textarea
                rows={2}
                value={homeForm.ctaDescription}
                onChange={(e) => setHomeForm({ ...homeForm, ctaDescription: e.target.value })}
                className="w-full px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm text-[#f2ece1] resize-none"
              />
            </div>

            <div className="pt-3 border-t border-[#c9a14a]/16">
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 px-6 py-2.5 bg-[#c9a14a] text-[#090807] text-sm font-semibold hover:bg-[#e6c678] transition-colors cursor-pointer disabled:opacity-50"
              >
                <Save className="w-4 h-4" />
                {saving ? 'Salvando...' : 'Publicar página inicial'}
              </button>
            </div>
          </form>
        </OrnateFrame>
      )}

      {/* TAB 4: TEXTOS DAS PÁGINAS */}
      {tab === 'paginas' && (
        <OrnateFrame className="p-6 md:p-8">
          <form onSubmit={(e) => void handleSavePages(e)} className="space-y-7 max-w-4xl">
            <h2 className="font-display text-xl font-semibold text-[#f2ece1]">
              Cabeçalhos e Textos das Páginas Internas
            </h2>

            <div className="space-y-3 border-t border-[#c9a14a]/16 pt-5">
              <p className="text-xs font-medium text-[#c9a14a]">Página de Membros</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  maxLength={60}
                  value={pagesForm.membersEyebrow}
                  onChange={(e) => setPagesForm({ ...pagesForm, membersEyebrow: e.target.value })}
                  placeholder="Subtítulo superior"
                  className="px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-xs text-[#f2ece1]"
                />
                <input
                  type="text"
                  maxLength={80}
                  value={pagesForm.membersTitle}
                  onChange={(e) => setPagesForm({ ...pagesForm, membersTitle: e.target.value })}
                  placeholder="Título"
                  className="px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-xs text-[#f2ece1]"
                />
              </div>
              <textarea
                rows={2}
                maxLength={260}
                value={pagesForm.membersSubtitle}
                onChange={(e) => setPagesForm({ ...pagesForm, membersSubtitle: e.target.value })}
                className="w-full px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-xs text-[#f2ece1] resize-none"
              />
            </div>

            <div className="space-y-3 border-t border-[#c9a14a]/16 pt-5">
              <p className="text-xs font-medium text-[#c9a14a]">Galeria de Eventos</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  maxLength={60}
                  value={pagesForm.eventsEyebrow}
                  onChange={(e) => setPagesForm({ ...pagesForm, eventsEyebrow: e.target.value })}
                  className="px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-xs text-[#f2ece1]"
                />
                <input
                  type="text"
                  maxLength={80}
                  value={pagesForm.eventsTitle}
                  onChange={(e) => setPagesForm({ ...pagesForm, eventsTitle: e.target.value })}
                  className="px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-xs text-[#f2ece1]"
                />
              </div>
              <textarea
                rows={2}
                maxLength={260}
                value={pagesForm.eventsSubtitle}
                onChange={(e) => setPagesForm({ ...pagesForm, eventsSubtitle: e.target.value })}
                className="w-full px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-xs text-[#f2ece1] resize-none"
              />
            </div>

            <div className="space-y-3 border-t border-[#c9a14a]/16 pt-5">
              <p className="text-xs font-medium text-[#c9a14a]">Página de Regras</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  maxLength={60}
                  value={pagesForm.rulesEyebrow}
                  onChange={(e) => setPagesForm({ ...pagesForm, rulesEyebrow: e.target.value })}
                  className="px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-xs text-[#f2ece1]"
                />
                <input
                  type="text"
                  maxLength={80}
                  value={pagesForm.rulesTitle}
                  onChange={(e) => setPagesForm({ ...pagesForm, rulesTitle: e.target.value })}
                  className="px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-xs text-[#f2ece1]"
                />
              </div>
              <textarea
                rows={2}
                maxLength={260}
                value={pagesForm.rulesSubtitle}
                onChange={(e) => setPagesForm({ ...pagesForm, rulesSubtitle: e.target.value })}
                className="w-full px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-xs text-[#f2ece1] resize-none"
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  maxLength={100}
                  placeholder="Título da confirmação"
                  value={pagesForm.rulesAckTitle}
                  onChange={(e) => setPagesForm({ ...pagesForm, rulesAckTitle: e.target.value })}
                  className="px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-xs text-[#f2ece1]"
                />
                <input
                  type="text"
                  maxLength={180}
                  placeholder="Texto da confirmação"
                  value={pagesForm.rulesAckSubtitle}
                  onChange={(e) => setPagesForm({ ...pagesForm, rulesAckSubtitle: e.target.value })}
                  className="px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-xs text-[#f2ece1]"
                />
              </div>
            </div>

            <div className="space-y-3 border-t border-[#c9a14a]/16 pt-5">
              <p className="text-xs font-medium text-[#c9a14a]">Taverna (Chat em Tempo Real)</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  maxLength={60}
                  value={pagesForm.tavernaEyebrow}
                  onChange={(e) => setPagesForm({ ...pagesForm, tavernaEyebrow: e.target.value })}
                  className="px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-xs text-[#f2ece1]"
                />
                <input
                  type="text"
                  maxLength={80}
                  value={pagesForm.tavernaTitle}
                  onChange={(e) => setPagesForm({ ...pagesForm, tavernaTitle: e.target.value })}
                  className="px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-xs text-[#f2ece1]"
                />
              </div>
              <textarea
                rows={2}
                maxLength={260}
                value={pagesForm.tavernaSubtitle}
                onChange={(e) => setPagesForm({ ...pagesForm, tavernaSubtitle: e.target.value })}
                className="w-full px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-xs text-[#f2ece1] resize-none"
              />
              <textarea
                rows={2}
                maxLength={240}
                placeholder="Nota da barra lateral do chat"
                value={pagesForm.tavernaNote}
                onChange={(e) => setPagesForm({ ...pagesForm, tavernaNote: e.target.value })}
                className="w-full px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-xs text-[#f2ece1] resize-none"
              />
            </div>

            <div className="space-y-3 border-t border-[#c9a14a]/16 pt-5">
              <p className="text-xs font-medium text-[#c9a14a]">Página de Recrutamento</p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  type="text"
                  maxLength={60}
                  value={pagesForm.recruitmentEyebrow}
                  onChange={(e) => setPagesForm({ ...pagesForm, recruitmentEyebrow: e.target.value })}
                  className="px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-xs text-[#f2ece1]"
                />
                <input
                  type="text"
                  maxLength={80}
                  value={pagesForm.recruitmentTitle}
                  onChange={(e) => setPagesForm({ ...pagesForm, recruitmentTitle: e.target.value })}
                  className="px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-xs text-[#f2ece1]"
                />
                <input
                  type="text"
                  maxLength={40}
                  placeholder="Rótulo do botão de envio"
                  value={pagesForm.recruitmentSubmitLabel}
                  onChange={(e) => setPagesForm({ ...pagesForm, recruitmentSubmitLabel: e.target.value })}
                  className="px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-xs text-[#f2ece1]"
                />
              </div>
            </div>

            <div className="pt-3 border-t border-[#c9a14a]/16">
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 px-6 py-2.5 bg-[#c9a14a] text-[#090807] text-sm font-semibold hover:bg-[#e6c678] transition-colors cursor-pointer disabled:opacity-50"
              >
                <Save className="w-4 h-4" />
                {saving ? 'Salvando...' : 'Salvar textos das páginas'}
              </button>
            </div>
          </form>
        </OrnateFrame>
      )}

      {/* TAB 5: REGRAS */}
      {tab === 'regras' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <OrnateFrame className="lg:col-span-5 p-6">
            <h2 className="font-display text-lg font-semibold text-[#f2ece1] mb-4">
              {editingRuleId ? 'Editar capítulo' : 'Novo capítulo'}
            </h2>
            <form onSubmit={(e) => void handleSaveRule(e)} className="space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-[#c9a14a] mb-1">Número</label>
                  <input
                    type="text"
                    required
                    maxLength={8}
                    value={ruleNumber}
                    onChange={(e) => setRuleNumber(e.target.value)}
                    className="w-full px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm font-mono text-[#f2ece1]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#c9a14a] mb-1">Ordem</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    required
                    value={ruleOrder}
                    onChange={(e) => setRuleOrder(e.target.value)}
                    className="w-full px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm font-mono text-[#f2ece1]"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs text-[#c9a14a] mb-1">Título</label>
                <input
                  type="text"
                  required
                  maxLength={100}
                  value={ruleTitle}
                  onChange={(e) => setRuleTitle(e.target.value)}
                  className="w-full px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm text-[#f2ece1]"
                />
              </div>
              <div>
                <label className="block text-xs text-[#c9a14a] mb-1">Resumo</label>
                <input
                  type="text"
                  required
                  maxLength={220}
                  value={ruleSummary}
                  onChange={(e) => setRuleSummary(e.target.value)}
                  className="w-full px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm text-[#f2ece1]"
                />
              </div>
              <div>
                <label className="block text-xs text-[#c9a14a] mb-1">Cláusulas (uma por linha)</label>
                <textarea
                  rows={6}
                  required
                  value={ruleClausesText}
                  onChange={(e) => setRuleClausesText(e.target.value)}
                  className="w-full px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-xs text-[#f2ece1] resize-none"
                />
              </div>
              <div className="flex items-center gap-2 pt-2">
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-2 px-4 py-2 bg-[#c9a14a] text-[#090807] text-xs font-semibold hover:bg-[#e6c678] cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {editingRuleId ? 'Atualizar' : 'Adicionar'}
                </button>
                {editingRuleId && (
                  <button
                    type="button"
                    onClick={resetRuleForm}
                    className="px-3 py-2 text-xs text-[#cfc6b6] border border-[#c9a14a]/25 cursor-pointer"
                  >
                    Cancelar
                  </button>
                )}
              </div>
            </form>
          </OrnateFrame>

          <OrnateFrame className="lg:col-span-7 p-6">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <h2 className="font-display text-lg font-semibold text-[#f2ece1]">
                Capítulos publicados ({rules.length})
              </h2>
              {rulesAreBaseline && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSeedRules()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-[#c9a14a]/40 text-xs text-[#e6c678] cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Importar regras iniciais
                </button>
              )}
            </div>
            <div className="divide-y divide-[#c9a14a]/14">
              {rules.map((r) => (
                <div key={r.id} className="py-4 flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[#f2ece1]">
                      <span className="font-mono text-[#c9a14a] mr-2">{r.number}.</span>
                      {r.title}
                    </p>
                    <p className="text-xs text-[#a69c8c] mt-0.5">{r.summary}</p>
                    <p className="text-[11px] text-[#847a6b] mt-1">
                      {r.clauses.length} cláusulas {r.isLocalBaseline ? '· Base local' : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => startEditRule(r)}
                      aria-label={`Editar ${r.title}`}
                      className="p-2 border border-[#c9a14a]/25 text-[#e6c678] cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    {!r.isLocalBaseline && (
                      <button
                        type="button"
                        onClick={() => void handleDeleteRule(r.id)}
                        aria-label={`Excluir ${r.title}`}
                        className="p-2 border border-[#9e2424]/45 text-[#e07a7a] cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </OrnateFrame>
        </div>
      )}

      {/* TAB 6: MEMBROS */}
      {tab === 'membros' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <OrnateFrame className="lg:col-span-5 p-6">
            <h2 className="font-display text-lg font-semibold text-[#f2ece1] mb-4">
              {memberEditId ? 'Editar membro' : 'Adicionar membro'}
            </h2>
            <form onSubmit={(e) => void handleSaveMember(e)} className="space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="text"
                  required
                  maxLength={40}
                  placeholder="Família"
                  value={mFamily}
                  onChange={(e) => setMFamily(e.target.value)}
                  className="px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm text-[#f2ece1]"
                />
                <input
                  type="text"
                  required
                  maxLength={40}
                  placeholder="Personagem"
                  value={mChar}
                  onChange={(e) => setMChar(e.target.value)}
                  className="px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm text-[#f2ece1]"
                />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <select
                  value={mClass}
                  onChange={(e) => setMClass(e.target.value)}
                  className="px-2 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-xs text-[#f2ece1]"
                >
                  {BDO_CLASSES.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
                <select
                  value={mRank}
                  onChange={(e) => setMRank(e.target.value as MemberRank)}
                  className="px-2 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-xs text-[#f2ece1]"
                >
                  {MEMBER_RANKS.map((r) => (
                    <option key={r} value={r}>{r}</option>
                  ))}
                </select>
                <select
                  value={mFocus}
                  onChange={(e) => setMFocus(e.target.value as PlayFocus)}
                  className="px-2 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-xs text-[#f2ece1]"
                >
                  {(['PvP', 'PvE', 'Lifeskill', 'Híbrido'] as PlayFocus[]).map((f) => (
                    <option key={f} value={f}>{f}</option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <input
                  type="number"
                  placeholder="PA"
                  value={mAp}
                  onChange={(e) => setMAp(e.target.value)}
                  className="px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-xs font-mono text-[#f2ece1]"
                />
                <input
                  type="number"
                  placeholder="AAP"
                  value={mAap}
                  onChange={(e) => setMAap(e.target.value)}
                  className="px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-xs font-mono text-[#f2ece1]"
                />
                <input
                  type="number"
                  placeholder="PD"
                  value={mDp}
                  onChange={(e) => setMDp(e.target.value)}
                  className="px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-xs font-mono text-[#f2ece1]"
                />
              </div>
              <div className="p-3 border border-[#c9a14a]/28 bg-[#0f0c09] space-y-2.5">
                <p className="text-[11px] text-[#e6c678]">Foto de perfil (todas as patentes)</p>
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 rounded-full overflow-hidden border border-[#e6c678]/65 bg-[#1a1510] flex items-center justify-center shrink-0">
                    {mAvatarUrl && getMemberAvatarSrc(mAvatarUrl) ? (
                      <img
                        src={getMemberAvatarSrc(mAvatarUrl)}
                        alt="Prévia do avatar"
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <span className="font-display text-base text-[#e6c678]">
                        {(mFamily.trim()[0] ?? 'D').toUpperCase()}
                      </span>
                    )}
                  </div>
                  <div className="flex-1 space-y-1.5 min-w-0">
                    <input
                      ref={memberAvatarFileRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={async (ev) => {
                        const file = ev.target.files?.[0];
                        ev.target.value = '';
                        if (!file || !user) return;
                        setNotice(null);
                        setUploadingMemberAvatar(true);
                        try {
                          const targetMember = memberEditId
                            ? membersList.find((x) => x.id === memberEditId)
                            : undefined;
                          const uploaded = await uploadMemberAvatar({
                            ownerUid: targetMember?.ownerUid || user.uid,
                            file,
                          });
                          setMemberAvatarMap((prev) => ({
                            ...prev,
                            [uploaded.id]: uploaded.dataUrl,
                          }));
                          setMAvatarUrl(uploaded.refUrl);
                          flashOk('Foto de perfil enviada. Clique em Salvar/Atualizar.');
                        } catch (err) {
                          flashErr(
                            err instanceof Error ? err.message : 'Erro ao enviar foto de perfil.'
                          );
                        } finally {
                          setUploadingMemberAvatar(false);
                        }
                      }}
                    />
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        disabled={uploadingMemberAvatar}
                        onClick={() => memberAvatarFileRef.current?.click()}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-[#c9a14a] text-[#090807] text-[11px] font-semibold hover:bg-[#e6c678] cursor-pointer disabled:opacity-50"
                      >
                        {uploadingMemberAvatar ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Upload className="w-3 h-3" />
                        )}
                        {uploadingMemberAvatar ? 'Enviando...' : 'Upload'}
                      </button>
                      {mAvatarUrl && (
                        <button
                          type="button"
                          onClick={() => setMAvatarUrl('')}
                          className="px-2 py-1.5 border border-[#9e2424]/45 text-[11px] text-[#e07a7a] cursor-pointer"
                        >
                          Remover
                        </button>
                      )}
                    </div>
                    <input
                      type="text"
                      maxLength={500}
                      placeholder="ou URL personalizada"
                      value={mAvatarUrl}
                      onChange={(e) => setMAvatarUrl(e.target.value)}
                      className="w-full px-2.5 py-1 bg-[#0c0a08] border border-[#c9a14a]/24 text-[11px] text-[#f2ece1]"
                    />
                  </div>
                </div>
              </div>
              <textarea
                rows={2}
                maxLength={240}
                placeholder="Função / biografia"
                value={mBio}
                onChange={(e) => setMBio(e.target.value)}
                className="w-full px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-xs text-[#f2ece1] resize-none"
              />
              <div className="flex items-center justify-between pt-1">
                <span className="text-xs font-mono text-[#e6c678] tabular-nums">
                  GS: {GS_FORMULA(Number(mAp) || 0, Number(mAap) || 0, Number(mDp) || 0)}
                </span>
                <div className="flex gap-2">
                  {memberEditId && (
                    <button
                      type="button"
                      onClick={resetMemberForm}
                      className="px-3 py-2 text-xs text-[#cfc6b6] border border-[#c9a14a]/25 cursor-pointer"
                    >
                      Cancelar
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-4 py-2 bg-[#c9a14a] text-[#090807] text-xs font-semibold cursor-pointer"
                  >
                    {memberEditId ? 'Atualizar' : 'Salvar'}
                  </button>
                </div>
              </div>
            </form>
          </OrnateFrame>

          <OrnateFrame className="lg:col-span-7 p-6">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <h2 className="font-display text-lg font-semibold text-[#f2ece1]">
                Elenco no banco ({membersList.length})
              </h2>
              {membersList.length === 0 && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSeedMembers()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-[#c9a14a]/40 text-xs text-[#e6c678] cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Importar elenco inicial
                </button>
              )}
            </div>
            {loadingMembers ? (
              <p className="text-sm text-[#a69c8c] py-8 text-center">Carregando...</p>
            ) : membersList.length === 0 ? (
              <p className="text-sm text-[#a69c8c] py-8 text-center">
                Nenhum membro gravado no Firestore ainda.
              </p>
            ) : (
              <div className="divide-y divide-[#c9a14a]/14">
                {membersList.map((m) => {
                  const avatarSrc = getMemberAvatarSrc(m.avatarUrl);
                  const isLeader = isLeadershipRank(m.rank);
                  return (
                  <div key={m.id} className="py-3 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`w-9 h-9 rounded-full overflow-hidden border bg-[#1a1510] flex items-center justify-center shrink-0 ${
                          isLeader ? 'border-[#e6c678]/65' : 'border-[#c9a14a]/35'
                        }`}
                      >
                        {avatarSrc ? (
                          <img
                            src={avatarSrc}
                            alt={`Foto de ${m.familyName}`}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <span className="font-display text-xs text-[#e6c678]">
                            {(m.familyName.trim()[0] ?? 'D').toUpperCase()}
                          </span>
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-[#f2ece1] truncate">
                          {m.familyName} · {m.characterName}
                        </p>
                        <p className="text-xs text-[#a69c8c]">
                          <span className={isLeader ? 'text-[#e6c678] font-medium' : ''}>{m.rank}</span> · {m.bdoClass} · {m.focus} ·{' '}
                          <span className="font-mono text-[#e6c678] tabular-nums">{m.gs} GS</span>
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {m.avatarUrl && (
                        <button
                          type="button"
                          onClick={() => void handleQuickRemoveMemberAvatar(m)}
                          className="px-2 py-1.5 border border-[#9e2424]/45 text-[11px] text-[#e07a7a] hover:bg-[#9e2424]/15 cursor-pointer whitespace-nowrap"
                          title="Excluir foto de perfil"
                        >
                          Excluir foto
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => startEditMember(m)}
                        className="p-2 border border-[#c9a14a]/25 text-[#e6c678] cursor-pointer"
                        title="Editar membro / foto"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteMember(m.id)}
                        className="p-2 border border-[#9e2424]/45 text-[#e07a7a] cursor-pointer"
                        title="Excluir membro"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  );
                })}
              </div>
            )}
          </OrnateFrame>
        </div>
      )}

      {/* TAB 7: EVENTOS */}
      {tab === 'eventos' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center gap-2 pb-4 border-b border-[#c9a14a]/20">
            <button
              type="button"
              onClick={() => setEventsSubTab('galeria')}
              className={`px-4 py-2 text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                eventsSubTab === 'galeria'
                  ? 'bg-[#c9a14a] text-[#090807] border-[#c9a14a] font-semibold'
                  : 'bg-[#12100d] text-[#cfc6b6] border-[#c9a14a]/22 hover:border-[#c9a14a]/50'
              }`}
            >
              Galeria de Eventos (Arquivo Visual)
            </button>
            <button
              type="button"
              onClick={() => setEventsSubTab('album')}
              className={`px-4 py-2 text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                eventsSubTab === 'album'
                  ? 'bg-[#c9a14a] text-[#090807] border-[#c9a14a] font-semibold'
                  : 'bg-[#12100d] text-[#cfc6b6] border-[#c9a14a]/22 hover:border-[#c9a14a]/50'
              }`}
            >
              Álbum de Imagens da Guilda (Álbum da Irmandade)
            </button>
          </div>

          {eventsSubTab === 'galeria' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <OrnateFrame className="lg:col-span-5 p-6">
            <h2 className="font-display text-lg font-semibold text-[#f2ece1] mb-4">
              {eventEditId ? 'Editar evento' : 'Publicar evento'}
            </h2>
            <form onSubmit={(e) => void handleSaveEvent(e)} className="space-y-3.5">
              <input
                type="text"
                required
                maxLength={80}
                placeholder="Título da campanha"
                value={eTitle}
                onChange={(e) => setETitle(e.target.value)}
                className="w-full px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-sm text-[#f2ece1]"
              />
              <div className="grid grid-cols-2 gap-3">
                <select
                  value={eCategory}
                  onChange={(e) => setECategory(e.target.value as EventCategory)}
                  className="px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-xs text-[#f2ece1]"
                >
                  {(['Node War', 'Chefe Mundial', 'Expedição Marítima', 'Encontro', 'Sorteio', 'Jogador Destaque'] as EventCategory[]).map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
                <input
                  type="number"
                  min={1}
                  max={200}
                  required
                  placeholder="Presentes"
                  value={eParticipants}
                  onChange={(e) => setEParticipants(e.target.value)}
                  className="px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-xs font-mono text-[#f2ece1]"
                />
              </div>
              <input
                type="text"
                required
                maxLength={40}
                placeholder="Data (ex.: 21 de Dezembro de 2026)"
                value={eDate}
                onChange={(e) => setEDate(e.target.value)}
                className="w-full px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-xs text-[#f2ece1]"
              />
              <input
                type="text"
                required
                maxLength={60}
                placeholder="Local / servidor"
                value={eLocation}
                onChange={(e) => setELocation(e.target.value)}
                className="w-full px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-xs text-[#f2ece1]"
              />
              <div>
                <label className="block text-[11px] text-[#c9a14a] mb-1.5">
                  Cenário padrão da galeria
                </label>
                <input
                  type="text"
                  maxLength={80}
                  placeholder="Ex.: Cerco e Guerra de Nós"
                  value={eSceneLabel}
                  onChange={(e) => setESceneLabel(e.target.value)}
                  className="w-full px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-xs text-[#f2ece1] placeholder:text-[#786e5e]"
                />
              </div>
              <div className="space-y-2">
                <input
                  ref={eventFileRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
                  className="hidden"
                  onChange={async (ev) => {
                    const file = ev.target.files?.[0];
                    ev.target.value = '';
                    if (!file || !user) return;
                    setNotice(null);
                    setUploadingEventImg(true);
                    try {
                      const rec = await uploadSiteMedia({
                        slotId: eventEditId ? `evt_img_${eventEditId}` : `evt_img_${Date.now()}`,
                        file,
                        uid: user.uid,
                        profile: UPLOAD_PROFILES.event,
                      });
                      registerUploadedMedia(rec);
                      setEImageUrl(makeMediaRef(rec.id));
                      flashOk('Imagem do evento enviada. Clique em Salvar/Publicar para confirmar.');
                    } catch (err) {
                      flashErr(err instanceof Error ? err.message : 'Erro ao enviar imagem do evento.');
                    } finally {
                      setUploadingEventImg(false);
                    }
                  }}
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={uploadingEventImg}
                    onClick={() => eventFileRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 bg-[#c9a14a] text-[#090807] text-xs font-semibold hover:bg-[#e6c678] cursor-pointer shrink-0 disabled:opacity-50"
                  >
                    {uploadingEventImg ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Upload className="w-3.5 h-3.5" />
                    )}
                    {uploadingEventImg ? 'Enviando...' : 'Upload'}
                  </button>
                  <input
                    type="text"
                    maxLength={500}
                    placeholder="ou URL personalizada (opcional)"
                    value={eImageUrl}
                    onChange={(e) => setEImageUrl(e.target.value)}
                    className="flex-1 px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-xs text-[#f2ece1]"
                  />
                </div>
              </div>
              <div className="aspect-[16/9] w-full overflow-hidden border border-[#c9a14a]/22 bg-[#14110d]">
                <img
                  src={resolveEventImage({ imageKey: eImageKey, imageUrl: eImageUrl }, mediaMap)}
                  alt="Prévia do evento"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
              <textarea
                rows={3}
                required
                maxLength={500}
                placeholder="Relato da campanha"
                value={eSummary}
                onChange={(e) => setESummary(e.target.value)}
                className="w-full px-3 py-2 bg-[#0c0a08] border border-[#c9a14a]/28 text-xs text-[#f2ece1] resize-none"
              />
              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 bg-[#c9a14a] text-[#090807] text-xs font-semibold cursor-pointer"
                >
                  {eventEditId ? 'Atualizar' : 'Publicar'}
                </button>
                {eventEditId && (
                  <button
                    type="button"
                    onClick={resetEventForm}
                    className="px-3 py-2 text-xs text-[#cfc6b6] border border-[#c9a14a]/25 cursor-pointer"
                  >
                    Cancelar
                  </button>
                )}
              </div>
            </form>
          </OrnateFrame>

          <OrnateFrame className="lg:col-span-7 p-6">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <h2 className="font-display text-lg font-semibold text-[#f2ece1]">
                Eventos no banco ({eventsList.length})
              </h2>
              {eventsList.length === 0 && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSeedEvents()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-[#c9a14a]/40 text-xs text-[#e6c678] cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Importar eventos iniciais
                </button>
              )}
            </div>
            {loadingEvents ? (
              <p className="text-sm text-[#a69c8c] py-8 text-center">Carregando...</p>
            ) : eventsList.length === 0 ? (
              <p className="text-sm text-[#a69c8c] py-8 text-center">
                A galeria está usando as 4 crônicas base. Importe para editá-las ou publique novas ao lado.
              </p>
            ) : (
              <div className="divide-y divide-[#c9a14a]/14">
                {eventsList.map((evt) => (
                  <div key={evt.id} className="py-3.5 flex items-center gap-3">
                    <img
                      src={resolveEventImage(evt, mediaMap)}
                      alt={evt.title}
                      referrerPolicy="no-referrer"
                      className="w-20 aspect-[16/9] object-cover border border-[#c9a14a]/20 shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-[#f2ece1] truncate">{evt.title}</p>
                      <p className="text-xs text-[#a69c8c] mt-0.5">
                        {evt.category} · {evt.eventDate} · {evt.participantsCount} presentes · {getEventSceneLabel(evt)}
                      </p>
                    </div>
                    <div className="flex gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => startEditEvent(evt)}
                        className="p-2 border border-[#c9a14a]/25 text-[#e6c678] cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Excluir publicação ${evt.title}`}
                        onClick={() => void handleDeleteEvent(evt.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-2 border border-[#9e2424]/45 text-[11px] text-[#e07a7a] hover:bg-[#9e2424]/20 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Excluir
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </OrnateFrame>
          </div>
          )}

          {eventsSubTab === 'album' && (
          <OrnateFrame className="p-6">
            <EventAlbumSection compact />
          </OrnateFrame>
          )}
        </div>
      )}

      {/* TAB 8: RECRUTAMENTO & TAVERNA */}
      {tab === 'comunidade' && (
        <div className="space-y-6">
          <OrnateFrame className="p-6">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <h2 className="font-display text-xl font-semibold text-[#f2ece1]">
                Candidaturas de Recrutamento ({appsList.length})
              </h2>
              {appsList.some((a) => a.status === 'aprovado') && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSyncApprovedUsers()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-[#c9a14a]/40 text-xs text-[#e6c678] hover:border-[#e6c678] cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Sincronizar aprovações
                </button>
              )}
            </div>
            {loadingCommunity ? (
              <p className="text-sm text-[#a69c8c] py-6">Carregando...</p>
            ) : appsList.length === 0 ? (
              <p className="text-sm text-[#a69c8c] py-6">Nenhuma candidatura registrada.</p>
            ) : (
              <div className="divide-y divide-[#c9a14a]/14">
                {appsList.map((app) => (
                  <div key={app.id} className="py-4 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-sm font-semibold text-[#f2ece1]">
                          {app.familyName} · {app.characterName}
                        </p>
                        <p className="text-xs text-[#a69c8c]">
                          {app.bdoClass} · {app.gs} GS ({app.ap}/{app.aap}/{app.dp}) · Discord: {app.discordHandle}
                        </p>
                      </div>
                      <span className="text-xs text-[#e6c678]">{STATUS_LABELS[app.status]}</span>
                    </div>
                    <p className="text-xs text-[#cfc6b6]">{app.motivation}</p>
                    <div className="flex flex-col md:flex-row gap-2">
                      <input
                        type="text"
                        maxLength={400}
                        placeholder="Nota do oficial"
                        value={officerNotes[app.id] ?? ''}
                        onChange={(e) =>
                          setOfficerNotes((prev) => ({ ...prev, [app.id]: e.target.value }))
                        }
                        className="flex-1 px-3 py-1.5 bg-[#0c0a08] border border-[#c9a14a]/25 text-xs text-[#f2ece1]"
                      />
                      <div className="flex flex-wrap gap-1.5">
                        {(['pendente', 'entrevista', 'aprovado', 'recusado'] as ApplicationStatus[]).map((st) => (
                          <button
                            key={st}
                            type="button"
                            onClick={() => void handleUpdateApplication(app, st)}
                            className={`px-2.5 py-1.5 text-xs border cursor-pointer ${
                              app.status === st
                                ? 'bg-[#c9a14a] text-[#090807] border-[#c9a14a]'
                                : 'border-[#c9a14a]/30 text-[#cfc6b6]'
                            }`}
                          >
                            {STATUS_LABELS[st]}
                          </button>
                        ))}
                        <button
                          type="button"
                          aria-label="Excluir candidatura"
                          onClick={() => void handleDeleteApplication(app.id)}
                          className="p-1.5 border border-[#9e2424]/45 text-[#e07a7a] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </OrnateFrame>

          <OrnateFrame className="p-6">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <h2 className="font-display text-xl font-semibold text-[#f2ece1]">
                Moderação da Taverna
              </h2>
              <div className="flex gap-1 p-1 bg-[#0e0c09] border border-[#c9a14a]/20">
                {(['geral', 'nodewar', 'comercio'] as ChatChannel[]).map((ch) => (
                  <button
                    key={ch}
                    type="button"
                    onClick={() => setChatChannel(ch)}
                    className={`px-3 py-1.5 text-xs cursor-pointer ${
                      chatChannel === ch
                        ? 'bg-[#c9a14a] text-[#090807] font-medium'
                        : 'text-[#bfb5a5]'
                    }`}
                  >
                    {ch === 'geral' ? 'Geral' : ch === 'nodewar' ? 'Node War' : 'Comércio'}
                  </button>
                ))}
              </div>
            </div>

            {chatList.length === 0 ? (
              <p className="text-sm text-[#a69c8c] py-6">Nenhuma mensagem recente neste canal.</p>
            ) : (
              <div className="divide-y divide-[#c9a14a]/14">
                {chatList.map((msg) => (
                  <div key={msg.id} className="py-3 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs text-[#e6c678]">
                        {msg.authorFamily} · {msg.authorRank} ·{' '}
                        <span className="font-mono text-[#847a6b]">
                          {formatShortDate(msg.createdAt)}
                        </span>
                      </p>
                      <p className="text-sm text-[#f2ece1] mt-0.5 break-words">{msg.text}</p>
                    </div>
                    <button
                      type="button"
                      aria-label="Apagar mensagem"
                      onClick={() => void handleDeleteMessage(msg.id)}
                      className="p-2 border border-[#9e2424]/45 text-[#e07a7a] hover:bg-[#9e2424]/20 shrink-0 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </OrnateFrame>
        </div>
      )}

      {tab === 'streamers' && (
        <OrnateFrame className="p-6 md:p-8">
          <StreamersPage compact />
        </OrnateFrame>
      )}
    </section>
  );
}
