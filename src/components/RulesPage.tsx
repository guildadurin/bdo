import { AnimatePresence, motion } from 'framer-motion';
import { Check, ChevronDown, Search, Shield } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useSiteContent } from '../contexts/SiteContentContext';
import { audioEngine } from '../lib/audio';
import { type GuildPage } from '../lib/guildData';
import { OrnateFrame } from './OrnateFrame';

interface RulesPageProps {
  onNavigate: (page: GuildPage) => void;
}

const RULES_ACK_KEY = 'durin_rules_acknowledged';

export function RulesPage({ onNavigate }: RulesPageProps) {
  const { rules, pages } = useSiteContent();
  const [expanded, setExpanded] = useState<string[]>(['01', '02']);
  const [search, setSearch] = useState('');
  const [acknowledged, setAcknowledged] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(RULES_ACK_KEY) === 'true';
    } catch {
      return false;
    }
  });

  const filteredRules = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rules;
    return rules.filter(
      (chapter) =>
        chapter.title.toLowerCase().includes(q) ||
        chapter.summary.toLowerCase().includes(q) ||
        chapter.clauses.some((c) => c.toLowerCase().includes(q))
    );
  }, [rules, search]);

  const toggleChapter = (num: string) => {
    audioEngine.playSfx('click');
    setExpanded((prev) =>
      prev.includes(num) ? prev.filter((item) => item !== num) : [...prev, num]
    );
  };

  const handleAcknowledge = () => {
    audioEngine.playSfx('confirm');
    setAcknowledged(true);
    try {
      window.localStorage.setItem(RULES_ACK_KEY, 'true');
    } catch {
      // Ignore storage errors
    }
  };

  return (
    <section className="relative z-10 max-w-[960px] mx-auto px-5 md:px-8 py-14 md:py-20">
      <div className="mb-10">
        <p className="text-xs tracking-[0.2em] text-[#c9a14a] mb-2">
          {pages.rulesEyebrow}
        </p>
        <h1 className="font-display text-3xl md:text-5xl font-semibold text-[#f2ece1] mb-3">
          {pages.rulesTitle}
        </h1>
        <p className="text-sm md:text-base text-[#bfb5a5] max-w-2xl leading-relaxed">
          {pages.rulesSubtitle}
        </p>
      </div>

      {/* Search */}
      <div className="relative mb-8">
        <Search className="w-4 h-4 text-[#a69c8c] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar por Node War, karma, saques, inatividade..."
          className="w-full pl-10 pr-4 py-3 bg-[#14110d] border border-[#c9a14a]/26 text-sm text-[#f2ece1] placeholder:text-[#847a6b] focus:border-[#c9a14a]"
        />
      </div>

      {/* Chapters */}
      <div className="space-y-4">
        {filteredRules.map((chapter) => {
          const isOpen = expanded.includes(chapter.number) || search.trim().length > 0;
          return (
            <OrnateFrame key={chapter.number} className="overflow-hidden">
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() => toggleChapter(chapter.number)}
                className="w-full px-6 py-5 flex items-center justify-between gap-4 text-left hover:bg-[#c9a14a]/[0.04] transition-colors cursor-pointer"
              >
                <div className="flex items-baseline gap-4 min-w-0">
                  <span className="font-mono text-sm text-[#c9a14a] tabular-nums shrink-0">
                    {chapter.number}.
                  </span>
                  <div className="min-w-0">
                    <h2 className="font-display text-lg md:text-xl font-semibold text-[#f2ece1]">
                      {chapter.title}
                    </h2>
                    <p className="text-xs md:text-sm text-[#a69c8c] mt-0.5">
                      {chapter.summary}
                    </p>
                  </div>
                </div>
                <ChevronDown
                  className={`w-5 h-5 text-[#c9a14a] shrink-0 transition-transform duration-200 ${
                    isOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              <AnimatePresence initial={false}>
                {isOpen && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                    className="overflow-hidden"
                  >
                    <ul className="px-6 pb-6 pt-2 border-t border-[#c9a14a]/14 space-y-3.5">
                      {chapter.clauses.map((clause, idx) => (
                        <li
                          key={idx}
                          className="flex items-start gap-3 text-sm text-[#d6cec0] leading-relaxed"
                        >
                          <span className="font-mono text-xs text-[#c9a14a]/80 mt-0.5 tabular-nums shrink-0">
                            {chapter.number}.{idx + 1}
                          </span>
                          <span>{clause}</span>
                        </li>
                      ))}
                    </ul>
                  </motion.div>
                )}
              </AnimatePresence>
            </OrnateFrame>
          );
        })}
      </div>

      {filteredRules.length === 0 && (
        <div className="py-14 text-center text-sm text-[#a69c8c] border border-[#c9a14a]/20 bg-[#12100d]">
          Nenhuma regra corresponde à sua busca.
        </div>
      )}

      {/* Acknowledgement Box */}
      <OrnateFrame className="mt-10 p-6 md:p-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6">
        <div className="flex items-start gap-3.5">
          <Shield className="w-5 h-5 text-[#c9a14a] mt-0.5 shrink-0" />
          <div>
            <p className="font-display text-lg font-semibold text-[#f2ece1]">
              {acknowledged
                ? 'Código lido e confirmado neste navegador'
                : pages.rulesAckTitle}
            </p>
            <p className="text-xs md:text-sm text-[#a69c8c] mt-1">
              {pages.rulesAckSubtitle}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {!acknowledged ? (
            <button
              type="button"
              onClick={handleAcknowledge}
              className="px-5 py-2.5 bg-[#c9a14a] text-[#090807] text-sm font-semibold hover:bg-[#e6c678] transition-colors cursor-pointer whitespace-nowrap"
            >
              Li e concordo
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                audioEngine.playSfx('nav');
                onNavigate('recrutamento');
              }}
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#c9a14a] text-[#090807] text-sm font-semibold hover:bg-[#e6c678] transition-colors cursor-pointer whitespace-nowrap"
            >
              <Check className="w-4 h-4" />
              Prosseguir ao recrutamento
            </button>
          )}
        </div>
      </OrnateFrame>
    </section>
  );
}
