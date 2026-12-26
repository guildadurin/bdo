import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { motion } from 'framer-motion';
import { ArrowRight, MessageSquare, Shield, Swords, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useSiteContent } from '../contexts/SiteContentContext';
import { audioEngine } from '../lib/audio';
import { db } from '../lib/firebase';
import {
  BASELINE_EVENTS,
  GUILD_ASSETS,
  normalizeEventCategory,
  resolveEventImage,
  type EventImageKey,
  type GuildEventRecord,
  type GuildPage,
} from '../lib/guildData';
import { GuildCrest, OrnateFrame, SectionDivider } from './OrnateFrame';

interface HomePageProps {
  onNavigate: (page: GuildPage) => void;
}

const PILLAR_ICONS = [Swords, Users, MessageSquare];

const GUILD_BENEFITS = [
  {
    number: '1.',
    title: 'Salário',
    description: 'Resgate diário de pratas.',
  },
  {
    number: '2.',
    title: 'Bônus',
    description: 'Moedas de prata extras.',
  },
  {
    number: '3.',
    title: 'Provisão',
    description: 'Coleta realizando missões de guilda.',
  },
  {
    number: '4.',
    title: 'Eventos da Guilda',
    description: 'Recompensas exclusivas.',
  },
] as const;

export function HomePage({ onNavigate }: HomePageProps) {
  const { home, general, mediaMap, resolveUrl } = useSiteContent();
  const [heroSrc, setHeroSrc] = useState<string>(() =>
    resolveUrl(general.heroImageUrl, GUILD_ASSETS.heroFortress)
  );
  const [liveEvents, setLiveEvents] = useState<GuildEventRecord[]>([]);
  const [benefitsImgFailed, setBenefitsImgFailed] = useState(false);

  useEffect(() => {
    setHeroSrc(resolveUrl(general.heroImageUrl, GUILD_ASSETS.heroFortress));
  }, [general.heroImageUrl, resolveUrl]);

  useEffect(() => {
    let active = true;
    const loadFeatured = async () => {
      try {
        const q = query(
          collection(db, 'events'),
          where('isPublic', '==', true),
          limit(10)
        );
        const snap = await getDocs(q);
        if (!active || snap.empty) return;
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
          });
        rows.sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0));
        setLiveEvents(rows);
      } catch {
        // Fallback to baseline events
      }
    };
    void loadFeatured();
    return () => {
      active = false;
    };
  }, []);

  const fallbackFeatured: GuildEventRecord = {
    ...BASELINE_EVENTS[0],
    authorUid: 'baseline',
    createdAt: null,
  };
  const fallbackSecondary: GuildEventRecord = {
    ...BASELINE_EVENTS[1],
    authorUid: 'baseline',
    createdAt: null,
  };
  const featuredEvent = liveEvents[0] ?? fallbackFeatured;
  const secondaryEvent = liveEvents[1] ?? fallbackSecondary;

  const go = (page: GuildPage) => {
    audioEngine.playSfx('nav');
    onNavigate(page);
  };

  return (
    <div className="relative z-10">
      {/* Hero Section */}
      <section className="relative min-h-[82vh] flex items-center justify-center overflow-hidden border-b border-[#c9a14a]/22">
        <div className="absolute inset-0">
          <img
            src={heroSrc}
            alt="Fortaleza de obsidiana da Guilda Durin ao crepúsculo"
            referrerPolicy="no-referrer"
            onError={() => {
              if (heroSrc !== GUILD_ASSETS.heroFortress) {
                setHeroSrc(GUILD_ASSETS.heroFortress);
              }
            }}
            className="w-full h-full object-cover object-center scale-[1.02]"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#090807] via-[#090807]/62 to-[#090807]/45" />
          <div className="absolute inset-0 bg-gradient-to-r from-[#090807]/75 via-transparent to-[#090807]/75" />
        </div>

        <div className="relative z-10 max-w-[960px] mx-auto px-5 md:px-8 py-20 text-center flex flex-col items-center">
          <motion.div
            initial={{ opacity: 0, scale: 0.92 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.55, ease: [0.16, 1, 0.3, 1] }}
            className="mb-8"
          >
            <GuildCrest size="xl" ornate />
          </motion.div>

          <motion.p
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, delay: 0.1 }}
            className="text-xs md:text-sm tracking-[0.22em] text-[#e6c678] mb-4"
          >
            {home.heroEyebrow}
          </motion.p>

          <motion.h1
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.16 }}
            className="font-display font-semibold text-[#f5efe4] leading-[1.08] tracking-[0.04em] mb-6"
            style={{ fontSize: 'clamp(2.35rem, 4.6vw, 4rem)' }}
          >
            {home.heroTitle}{' '}
            {home.heroHighlight && (
              <span className="gold-text-gradient">{home.heroHighlight}</span>
            )}
          </motion.h1>

          <motion.p
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.24 }}
            className="max-w-2xl text-base md:text-lg text-[#d6cec0] leading-relaxed mb-10"
          >
            {home.heroSubtitle}
          </motion.p>

          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, delay: 0.32 }}
            className="flex flex-wrap items-center justify-center gap-4"
          >
            <button
              type="button"
              onClick={() => go('recrutamento')}
              className="inline-flex items-center gap-2.5 px-7 py-3.5 bg-[#c9a14a] text-[#090807] text-sm font-semibold tracking-wide hover:bg-[#e6c678] transition-colors cursor-pointer whitespace-nowrap"
            >
              {home.heroPrimaryCta}
              <ArrowRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => go('regras')}
              className="inline-flex items-center gap-2 px-6 py-3.5 border border-[#c9a14a]/45 text-[#f2ece1] text-sm font-medium tracking-wide hover:border-[#e6c678] hover:text-[#e6c678] transition-colors cursor-pointer whitespace-nowrap"
            >
              <Shield className="w-4 h-4" />
              {home.heroSecondaryCta}
            </button>
          </motion.div>
        </div>
      </section>

      {/* 4-column Guild Metrics Strip */}
      <section className="max-w-[1200px] mx-auto px-5 md:px-8 -mt-px">
        <div className="grid grid-cols-2 lg:grid-cols-4 border-b border-x border-[#c9a14a]/22 bg-[#110f0d]/95">
          {home.stats.map((stat, idx) => (
            <div
              key={`${stat.label}-${idx}`}
              className={`px-6 py-7 ${
                idx < home.stats.length - 1 ? 'lg:border-r border-[#c9a14a]/16' : ''
              } ${idx < 2 ? 'border-b lg:border-b-0 border-[#c9a14a]/16' : ''} ${
                idx % 2 === 0 ? 'border-r lg:border-r border-[#c9a14a]/16' : ''
              }`}
            >
              <p className="font-display text-2xl md:text-3xl font-semibold text-[#e6c678] tabular-nums">
                {stat.value}
              </p>
              <p className="text-sm font-medium text-[#f2ece1] mt-1">{stat.label}</p>
              <p className="text-xs text-[#a69c8c] mt-0.5">{stat.detail}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Core Pillars */}
      <section className="max-w-[1200px] mx-auto px-5 md:px-8 py-20 md:py-24">
        <div className="max-w-2xl mb-14">
          <p className="text-xs tracking-[0.2em] text-[#c9a14a] mb-3">
            {home.pillarsEyebrow}
          </p>
          <h2 className="font-display text-2xl md:text-4xl font-semibold text-[#f2ece1] leading-tight">
            {home.pillarsHeading}
          </h2>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-stretch">
          {home.pillars.map((pillar, idx) => {
            const Icon = PILLAR_ICONS[idx % PILLAR_ICONS.length];
            return (
              <motion.article
                key={pillar.number}
                initial={{ opacity: 0, y: 18 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.2 }}
                transition={{ duration: 0.45, delay: idx * 0.08 }}
                className="flex flex-col"
              >
                <OrnateFrame className="flex-1 p-7 flex flex-col justify-between hover:border-[#c9a14a]/48 transition-colors">
                  <div>
                    <div className="flex items-center justify-between mb-6">
                      <span className="font-mono text-xs text-[#c9a14a] tabular-nums">
                        {pillar.number}.
                      </span>
                      <Icon className="w-5 h-5 text-[#c9a14a]/80" />
                    </div>
                    <h3 className="font-display text-xl font-semibold text-[#f2ece1] mb-3">
                      {pillar.title}
                    </h3>
                    <p className="text-sm text-[#bfb5a5] leading-relaxed mb-6">
                      {pillar.description}
                    </p>
                  </div>
                  <div className="pt-4 border-t border-[#c9a14a]/16">
                    <p className="text-xs text-[#a69c8c] mb-3">{pillar.meta}</p>
                    <button
                      type="button"
                      onClick={() => go(pillar.page)}
                      className="inline-flex items-center gap-1.5 text-sm font-medium text-[#e6c678] hover:text-[#f5e2ad] transition-colors cursor-pointer"
                    >
                      {pillar.cta}
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </OrnateFrame>
              </motion.article>
            );
          })}
        </div>
      </section>

      <div className="max-w-[1200px] mx-auto px-5 md:px-8">
        <SectionDivider />
      </div>

      {/* Featured Chronicles Split */}
      <section className="max-w-[1200px] mx-auto px-5 md:px-8 py-20 md:py-24">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-12">
          <div>
            <p className="text-xs tracking-[0.2em] text-[#c9a14a] mb-2">
              {home.chroniclesEyebrow}
            </p>
            <h2 className="font-display text-2xl md:text-4xl font-semibold text-[#f2ece1]">
              {home.chroniclesHeading}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => go('eventos')}
            className="inline-flex items-center gap-2 text-sm text-[#e6c678] hover:text-[#f5e2ad] transition-colors cursor-pointer self-start md:self-auto"
          >
            {home.chroniclesCta}
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          <button
            type="button"
            onClick={() => go('eventos')}
            className="lg:col-span-7 group relative overflow-hidden border border-[#c9a14a]/25 text-left cursor-pointer min-h-[340px]"
          >
            <img
              src={resolveEventImage(featuredEvent, mediaMap)}
              alt={featuredEvent.title}
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-[1.04]"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#090807] via-[#090807]/45 to-transparent" />
            <div className="absolute bottom-0 inset-x-0 p-7">
              <p className="text-xs text-[#e6c678] mb-2">
                {featuredEvent.category} · {featuredEvent.eventDate} · {featuredEvent.participantsCount} guerreiros
              </p>
              <h3 className="font-display text-2xl font-semibold text-[#f5efe4] mb-2">
                {featuredEvent.title}
              </h3>
              <p className="text-sm text-[#cfc6b6] max-w-xl leading-relaxed">
                {featuredEvent.summary}
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => go('eventos')}
            className="lg:col-span-5 group relative overflow-hidden border border-[#c9a14a]/25 text-left cursor-pointer min-h-[340px]"
          >
            <img
              src={resolveEventImage(secondaryEvent, mediaMap)}
              alt={secondaryEvent.title}
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-[1.04]"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#090807] via-[#090807]/50 to-transparent" />
            <div className="absolute bottom-0 inset-x-0 p-7">
              <p className="text-xs text-[#e6c678] mb-2">
                {secondaryEvent.category} · {secondaryEvent.eventDate}
              </p>
              <h3 className="font-display text-xl font-semibold text-[#f5efe4] mb-2">
                {secondaryEvent.title}
              </h3>
              <p className="text-sm text-[#cfc6b6] leading-relaxed">
                {secondaryEvent.summary}
              </p>
            </div>
          </button>
        </div>
      </section>

      <div className="max-w-[1200px] mx-auto px-5 md:px-8">
        <SectionDivider />
      </div>

      {/* Benefícios da Guilda */}
      <section className="max-w-[1200px] mx-auto px-5 md:px-8 py-20 md:py-24">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-stretch">
          <motion.div
            initial={{ opacity: 0, y: 18 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.2 }}
            transition={{ duration: 0.45 }}
            className="lg:col-span-5 flex"
          >
            <div className="relative w-full min-h-[300px] overflow-hidden border border-[#c9a14a]/28 bg-gradient-to-br from-[#1b150d] via-[#120e09] to-[#211111] flex items-center justify-center">
              {!benefitsImgFailed ? (
                <>
                  <img
                    src={GUILD_ASSETS.guildBenefits}
                    alt="Ilustração do tesouro da Guilda Durin com baú de pratas, pergaminhos selados e elixires"
                    referrerPolicy="no-referrer"
                    onError={() => setBenefitsImgFailed(true)}
                    className="w-full h-full object-cover"
                  />
                  <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#090807]/55 via-transparent to-[#090807]/15" />
                </>
              ) : (
                <div className="p-8 text-center">
                  <Shield className="w-10 h-10 text-[#c9a14a]/70 mx-auto mb-3" />
                  <p className="font-display text-lg text-[#e6c678]">Benefícios da Guilda</p>
                </div>
              )}
            </div>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 18 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.2 }}
            transition={{ duration: 0.45, delay: 0.08 }}
            className="lg:col-span-7 flex flex-col justify-center"
          >
            <p className="text-xs tracking-[0.2em] text-[#c9a14a] mb-3">
              Programas de Incentivo Exclusivos
            </p>
            <h2 className="font-display text-2xl md:text-4xl font-semibold text-[#f2ece1] mb-5 text-balance">
              Benefícios da Guilda
            </h2>
            <p className="text-sm md:text-base text-[#bfb5a5] leading-relaxed mb-3.5">
              O apoio e suporte que a comunidade de uma guilda provê é essencial, sem contar os vários benefícios que são concedidos, como Buffs, Salário, Provisão, Bônus em Pratas e muito mais!
            </p>
            <p className="text-sm md:text-base text-[#d6cec0] leading-relaxed mb-8">
              Além disso, a Durin possui benefícios extras concedido aos membros através de vários Programas de Incentivo Exclusivos!
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {GUILD_BENEFITS.map((item) => (
                <div
                  key={item.title}
                  className="p-5 border border-[#c9a14a]/20 bg-[#110f0c]"
                >
                  <p className="font-display text-base font-semibold text-[#f2ece1] mb-1.5">
                    <span className="font-mono text-sm text-[#e6c678] tabular-nums mr-2">
                      {item.number}
                    </span>
                    {item.title}:
                  </p>
                  <p className="text-sm text-[#bfb5a5] leading-relaxed">
                    {item.description}
                  </p>
                </div>
              ))}
            </div>
          </motion.div>
        </div>
      </section>

      {/* Final Recruitment Call */}
      <section className="max-w-[1200px] mx-auto px-5 md:px-8 pb-24">
        <OrnateFrame className="p-8 md:p-12 flex flex-col md:flex-row items-start md:items-center justify-between gap-8">
          <div className="max-w-xl">
            <p className="text-xs tracking-[0.2em] text-[#c9a14a] mb-2">
              {general.recruitmentOpen ? home.ctaEyebrow : 'Alistamento Temporariamente Pausado'}
            </p>
            <h2 className="font-display text-2xl md:text-3xl font-semibold text-[#f2ece1] mb-3">
              {home.ctaTitle}
            </h2>
            <p className="text-sm text-[#bfb5a5] leading-relaxed">
              {home.ctaDescription}
            </p>
          </div>
          <button
            type="button"
            onClick={() => go('recrutamento')}
            className="px-7 py-3.5 bg-[#c9a14a] text-[#090807] text-sm font-semibold tracking-wide hover:bg-[#e6c678] transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            {home.ctaButtonLabel}
          </button>
        </OrnateFrame>
      </section>
    </div>
  );
}
