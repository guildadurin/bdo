import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  where,
} from 'firebase/firestore';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { audioEngine } from '../lib/audio';
import { db } from '../lib/firebase';
import {
  ACCENT_THEME_META,
  DEFAULT_GENERAL_SETTINGS,
  DEFAULT_HOME_CONTENT,
  DEFAULT_PAGES_CONTENT,
  GUILD_ASSETS,
  GUILD_RULES,
  resolveSafeUrl,
  type AccentTheme,
  type GuildPage,
  type HomePillarItem,
  type HomeStatItem,
  type RuleChapterRecord,
  type SiteGeneralSettings,
  type SiteHomeContent,
  type SitePagesContent,
} from '../lib/guildData';
import type { SiteMediaRecord } from '../lib/mediaUpload';

interface SiteContentContextValue {
  general: SiteGeneralSettings;
  home: SiteHomeContent;
  pages: SitePagesContent;
  rules: RuleChapterRecord[];
  rulesAreBaseline: boolean;
  mediaList: SiteMediaRecord[];
  mediaMap: Record<string, string>;
  loading: boolean;
  resolveUrl: (url: string | undefined, fallback: string) => string;
  registerUploadedMedia: (record: SiteMediaRecord) => void;
  removeUploadedMedia: (mediaId: string) => void;
  refreshSiteContent: () => Promise<void>;
}

const SiteContentContext = createContext<SiteContentContextValue | null>(null);

const BASELINE_RULE_RECORDS: RuleChapterRecord[] = GUILD_RULES.map((chapter, idx) => ({
  id: `rule_${chapter.number}`,
  number: chapter.number,
  title: chapter.title,
  summary: chapter.summary,
  clauses: chapter.clauses,
  order: idx,
  isLocalBaseline: true,
}));

function keepRawUrlOrMediaRef(raw: unknown, fallback: string): string {
  const clean = typeof raw === 'string' ? raw.trim() : '';
  if (!clean) return fallback;
  if (
    clean.startsWith('media://') ||
    clean.startsWith('https://') ||
    clean.startsWith('http://') ||
    clean.startsWith('/')
  ) {
    return clean;
  }
  return fallback;
}

export function SiteContentProvider({ children }: { children: ReactNode }) {
  const [general, setGeneral] = useState<SiteGeneralSettings>(DEFAULT_GENERAL_SETTINGS);
  const [home, setHome] = useState<SiteHomeContent>(DEFAULT_HOME_CONTENT);
  const [pages, setPages] = useState<SitePagesContent>(DEFAULT_PAGES_CONTENT);
  const [rules, setRules] = useState<RuleChapterRecord[]>(BASELINE_RULE_RECORDS);
  const [rulesAreBaseline, setRulesAreBaseline] = useState(true);
  const [mediaList, setMediaList] = useState<SiteMediaRecord[]>([]);
  const [loading, setLoading] = useState(true);

  const mediaMap = useMemo(() => {
    const map: Record<string, string> = {};
    mediaList.forEach((item) => {
      map[item.id] = item.dataUrl;
    });
    return map;
  }, [mediaList]);

  const resolveUrl = useCallback(
    (url: string | undefined, fallback: string) => resolveSafeUrl(url, fallback, mediaMap),
    [mediaMap]
  );

  const registerUploadedMedia = useCallback((record: SiteMediaRecord) => {
    setMediaList((prev) => {
      const filtered = prev.filter((item) => item.id !== record.id);
      return [record, ...filtered];
    });
  }, []);

  const removeUploadedMedia = useCallback((mediaId: string) => {
    setMediaList((prev) => prev.filter((item) => item.id !== mediaId));
  }, []);

  const applyThemeAndMeta = useCallback((settings: SiteGeneralSettings) => {
    if (settings.siteTitle?.trim()) {
      document.title = settings.siteTitle.trim();
    }
    const palette = ACCENT_THEME_META[settings.accentTheme] ?? ACCENT_THEME_META.ouro;
    document.documentElement.style.setProperty('--color-gold', palette.gold);
    document.documentElement.style.setProperty('--color-gold-bright', palette.bright);
    document.documentElement.style.setProperty('--color-gold-dim', palette.dim);
    audioEngine.setVolume(Math.max(0, Math.min(1, settings.defaultAudioVolume / 100)));
  }, []);

  const refreshSiteContent = useCallback(async () => {
    setLoading(true);
    try {
      const [genSnap, homeSnap, pagesSnap, rulesSnap, mediaSnap] = await Promise.allSettled([
        getDoc(doc(db, 'siteContent', 'general')),
        getDoc(doc(db, 'siteContent', 'home')),
        getDoc(doc(db, 'siteContent', 'pages')),
        getDocs(query(collection(db, 'guildRules'), where('isPublic', '==', true), limit(30))),
        getDocs(query(collection(db, 'siteMedia'), where('isPublic', '==', true), limit(60))),
      ]);

      if (mediaSnap.status === 'fulfilled') {
        const items: SiteMediaRecord[] = mediaSnap.value.docs
          .map((docSnap) => {
            const d = docSnap.data();
            const mime =
              d.mimeType === 'image/png' || d.mimeType === 'image/jpeg' ? d.mimeType : 'image/webp';
            return {
              id: docSnap.id,
              dataUrl: String(d.dataUrl ?? ''),
              mimeType: mime as 'image/webp' | 'image/jpeg' | 'image/png',
              width: Number(d.width ?? 0),
              height: Number(d.height ?? 0),
              sizeBytes: Number(d.sizeBytes ?? 0),
              fileName: String(d.fileName ?? docSnap.id),
              updatedAt: d.updatedAt?.toDate ? d.updatedAt.toDate() : null,
            };
          })
          .filter((item) => item.dataUrl.startsWith('data:image/'))
          .sort((a, b) => (b.updatedAt?.getTime() ?? 0) - (a.updatedAt?.getTime() ?? 0));
        setMediaList(items);
      }

      if (genSnap.status === 'fulfilled' && genSnap.value.exists()) {
        const d = genSnap.value.data();
        const theme = (['ouro', 'carmesim', 'prata'].includes(String(d.accentTheme))
          ? String(d.accentTheme)
          : 'ouro') as AccentTheme;
        const vol = typeof d.defaultAudioVolume === 'number'
          ? Math.max(0, Math.min(100, d.defaultAudioVolume))
          : DEFAULT_GENERAL_SETTINGS.defaultAudioVolume;
        const merged: SiteGeneralSettings = {
          guildName: String(d.guildName ?? DEFAULT_GENERAL_SETTINGS.guildName),
          brandShort: String(d.brandShort ?? DEFAULT_GENERAL_SETTINGS.brandShort),
          serverLabel: String(d.serverLabel ?? DEFAULT_GENERAL_SETTINGS.serverLabel),
          discordUrl: String(d.discordUrl ?? DEFAULT_GENERAL_SETTINGS.discordUrl),
          nodeWarSchedule: String(d.nodeWarSchedule ?? DEFAULT_GENERAL_SETTINGS.nodeWarSchedule),
          recruitmentOpen:
            typeof d.recruitmentOpen === 'boolean'
              ? d.recruitmentOpen
              : DEFAULT_GENERAL_SETTINGS.recruitmentOpen,
          recruitmentBanner: String(
            d.recruitmentBanner ?? DEFAULT_GENERAL_SETTINGS.recruitmentBanner
          ),
          footerCopyright: String(d.footerCopyright ?? DEFAULT_GENERAL_SETTINGS.footerCopyright),
          siteTitle: String(d.siteTitle ?? DEFAULT_GENERAL_SETTINGS.siteTitle),
          crestUrl: keepRawUrlOrMediaRef(d.crestUrl, GUILD_ASSETS.crest),
          heroImageUrl: keepRawUrlOrMediaRef(d.heroImageUrl, GUILD_ASSETS.heroFortress),
          tavernaBgUrl: keepRawUrlOrMediaRef(d.tavernaBgUrl, GUILD_ASSETS.eventBanquet),
          accentTheme: theme,
          defaultAudioVolume: vol,
        };
        setGeneral(merged);
        applyThemeAndMeta(merged);
      }

      if (homeSnap.status === 'fulfilled' && homeSnap.value.exists()) {
        const d = homeSnap.value.data();
        const stats = Array.isArray(d.stats) && d.stats.length > 0
          ? (d.stats as HomeStatItem[]).slice(0, 4).map((s, idx) => ({
              label: String(s.label ?? DEFAULT_HOME_CONTENT.stats[idx]?.label ?? ''),
              value: String(s.value ?? DEFAULT_HOME_CONTENT.stats[idx]?.value ?? ''),
              detail: String(s.detail ?? DEFAULT_HOME_CONTENT.stats[idx]?.detail ?? ''),
            }))
          : DEFAULT_HOME_CONTENT.stats;

        const pillars = Array.isArray(d.pillars) && d.pillars.length > 0
          ? (d.pillars as HomePillarItem[]).slice(0, 3).map((p, idx) => ({
              number: String(p.number ?? `0${idx + 1}`),
              title: String(p.title ?? DEFAULT_HOME_CONTENT.pillars[idx]?.title ?? ''),
              description: String(
                p.description ?? DEFAULT_HOME_CONTENT.pillars[idx]?.description ?? ''
              ),
              meta: String(p.meta ?? DEFAULT_HOME_CONTENT.pillars[idx]?.meta ?? ''),
              cta: String(p.cta ?? DEFAULT_HOME_CONTENT.pillars[idx]?.cta ?? ''),
              page: (p.page as GuildPage) ?? DEFAULT_HOME_CONTENT.pillars[idx]?.page ?? 'inicio',
            }))
          : DEFAULT_HOME_CONTENT.pillars;

        setHome({
          heroEyebrow: String(d.heroEyebrow ?? DEFAULT_HOME_CONTENT.heroEyebrow),
          heroTitle: String(d.heroTitle ?? DEFAULT_HOME_CONTENT.heroTitle),
          heroHighlight: String(d.heroHighlight ?? DEFAULT_HOME_CONTENT.heroHighlight),
          heroSubtitle: String(d.heroSubtitle ?? DEFAULT_HOME_CONTENT.heroSubtitle),
          heroPrimaryCta: String(d.heroPrimaryCta ?? DEFAULT_HOME_CONTENT.heroPrimaryCta),
          heroSecondaryCta: String(d.heroSecondaryCta ?? DEFAULT_HOME_CONTENT.heroSecondaryCta),
          pillarsEyebrow: String(d.pillarsEyebrow ?? DEFAULT_HOME_CONTENT.pillarsEyebrow),
          pillarsHeading: String(d.pillarsHeading ?? DEFAULT_HOME_CONTENT.pillarsHeading),
          chroniclesEyebrow: String(d.chroniclesEyebrow ?? DEFAULT_HOME_CONTENT.chroniclesEyebrow),
          chroniclesHeading: String(d.chroniclesHeading ?? DEFAULT_HOME_CONTENT.chroniclesHeading),
          chroniclesCta: String(d.chroniclesCta ?? DEFAULT_HOME_CONTENT.chroniclesCta),
          ctaEyebrow: String(d.ctaEyebrow ?? DEFAULT_HOME_CONTENT.ctaEyebrow),
          ctaTitle: String(d.ctaTitle ?? DEFAULT_HOME_CONTENT.ctaTitle),
          ctaDescription: String(d.ctaDescription ?? DEFAULT_HOME_CONTENT.ctaDescription),
          ctaButtonLabel: String(d.ctaButtonLabel ?? DEFAULT_HOME_CONTENT.ctaButtonLabel),
          stats,
          pillars,
        });
      }

      if (pagesSnap.status === 'fulfilled' && pagesSnap.value.exists()) {
        const d = pagesSnap.value.data();
        setPages({
          membersEyebrow: String(d.membersEyebrow ?? DEFAULT_PAGES_CONTENT.membersEyebrow),
          membersTitle: String(d.membersTitle ?? DEFAULT_PAGES_CONTENT.membersTitle),
          membersSubtitle: String(d.membersSubtitle ?? DEFAULT_PAGES_CONTENT.membersSubtitle),
          eventsEyebrow: String(d.eventsEyebrow ?? DEFAULT_PAGES_CONTENT.eventsEyebrow),
          eventsTitle: String(d.eventsTitle ?? DEFAULT_PAGES_CONTENT.eventsTitle),
          eventsSubtitle: String(d.eventsSubtitle ?? DEFAULT_PAGES_CONTENT.eventsSubtitle),
          rulesEyebrow: String(d.rulesEyebrow ?? DEFAULT_PAGES_CONTENT.rulesEyebrow),
          rulesTitle: String(d.rulesTitle ?? DEFAULT_PAGES_CONTENT.rulesTitle),
          rulesSubtitle: String(d.rulesSubtitle ?? DEFAULT_PAGES_CONTENT.rulesSubtitle),
          rulesAckTitle: String(d.rulesAckTitle ?? DEFAULT_PAGES_CONTENT.rulesAckTitle),
          rulesAckSubtitle: String(d.rulesAckSubtitle ?? DEFAULT_PAGES_CONTENT.rulesAckSubtitle),
          tavernaEyebrow: String(d.tavernaEyebrow ?? DEFAULT_PAGES_CONTENT.tavernaEyebrow),
          tavernaTitle: String(d.tavernaTitle ?? DEFAULT_PAGES_CONTENT.tavernaTitle),
          tavernaSubtitle: String(d.tavernaSubtitle ?? DEFAULT_PAGES_CONTENT.tavernaSubtitle),
          tavernaNote: String(d.tavernaNote ?? DEFAULT_PAGES_CONTENT.tavernaNote),
          recruitmentEyebrow: String(d.recruitmentEyebrow ?? DEFAULT_PAGES_CONTENT.recruitmentEyebrow),
          recruitmentTitle: String(d.recruitmentTitle ?? DEFAULT_PAGES_CONTENT.recruitmentTitle),
          recruitmentSubmitLabel: String(
            d.recruitmentSubmitLabel ?? DEFAULT_PAGES_CONTENT.recruitmentSubmitLabel
          ),
        });
      }

      if (rulesSnap.status === 'fulfilled' && !rulesSnap.value.empty) {
        const list: RuleChapterRecord[] = rulesSnap.value.docs
          .map((docSnap) => {
            const d = docSnap.data();
            return {
              id: docSnap.id,
              number: String(d.number ?? '01'),
              title: String(d.title ?? ''),
              summary: String(d.summary ?? ''),
              clauses: Array.isArray(d.clauses) ? d.clauses.map((c) => String(c)) : [],
              order: Number(d.order ?? 0),
              isLocalBaseline: false,
            };
          })
          .sort((a, b) => a.order - b.order || a.number.localeCompare(b.number));
        setRules(list);
        setRulesAreBaseline(false);
      } else {
        setRules(BASELINE_RULE_RECORDS);
        setRulesAreBaseline(true);
      }
    } finally {
      setLoading(false);
    }
  }, [applyThemeAndMeta]);

  useEffect(() => {
    void refreshSiteContent();
  }, [refreshSiteContent]);

  return (
    <SiteContentContext.Provider
      value={{
        general,
        home,
        pages,
        rules,
        rulesAreBaseline,
        mediaList,
        mediaMap,
        loading,
        resolveUrl,
        registerUploadedMedia,
        removeUploadedMedia,
        refreshSiteContent,
      }}
    >
      {children}
    </SiteContentContext.Provider>
  );
}

export function useSiteContent(): SiteContentContextValue {
  const ctx = useContext(SiteContentContext);
  if (!ctx) throw new Error('useSiteContent deve ser utilizado dentro de SiteContentProvider.');
  return ctx;
}
