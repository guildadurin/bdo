import { AnimatePresence, motion } from 'framer-motion';
import { Menu, X } from 'lucide-react';
import { useState } from 'react';
import { useSiteContent } from '../contexts/SiteContentContext';
import { audioEngine } from '../lib/audio';
import { type GuildPage } from '../lib/guildData';
import { GuildCrest } from './OrnateFrame';

interface NavbarProps {
  activePage: GuildPage;
  onNavigate: (page: GuildPage) => void;
}

const NAV_ITEMS: { id: GuildPage; label: string }[] = [
  { id: 'inicio', label: 'Início' },
  { id: 'membros', label: 'Membros' },
  { id: 'eventos', label: 'Eventos' },
  { id: 'forum', label: 'Fórum' },
  { id: 'regras', label: 'Regras' },
  { id: 'taverna', label: 'Taverna' },
  { id: 'streamers', label: 'Streamers' },
  { id: 'streaming', label: 'Streaming e Call' },
];

export function Navbar({ activePage, onNavigate }: NavbarProps) {
  const { general } = useSiteContent();
  const [mobileOpen, setMobileOpen] = useState(false);

  const handleSelect = (page: GuildPage) => {
    setMobileOpen(false);
    audioEngine.playSfx('nav');
    onNavigate(page);
  };

  return (
    <header className="sticky top-0 z-40 w-full bg-[#090807]/88 backdrop-blur-md border-b border-[#c9a14a]/22">
      <div className="max-w-[1280px] mx-auto px-4 md:px-6 lg:px-8 h-16 flex items-center justify-between gap-4 lg:gap-6">
        {/* Zone 1: Single-line brand wordmark with circular crest */}
        <button
          type="button"
          onClick={() => handleSelect('inicio')}
          className="flex items-center gap-3 whitespace-nowrap shrink-0 cursor-pointer group"
        >
          <GuildCrest size="xs" />
          <span className="font-display text-lg font-semibold tracking-[0.14em] text-[#f2ece1] group-hover:text-[#e6c678] transition-colors">
            {general.brandShort}
          </span>
        </button>

        {/* Zone 2: Concise single-line navigation links */}
        <nav aria-label="Navegação principal" className="hidden md:flex items-center gap-2.5 lg:gap-4 xl:gap-5">
          {NAV_ITEMS.map((item) => {
            const isActive = activePage === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelect(item.id)}
                className={`relative py-1.5 text-[12px] lg:text-[13px] xl:text-sm tracking-wide transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isActive ? 'text-[#e6c678] font-medium' : 'text-[#cfc6b6] hover:text-[#f2ece1]'
                }`}
              >
                {item.label}
                {isActive && (
                  <motion.span
                    layoutId="durin-nav-underline"
                    transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                    className="absolute left-0 right-0 -bottom-[1px] h-[2px] bg-gradient-to-r from-[#c9a14a]/60 via-[#f0d28a] to-[#c9a14a]/60"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: 1 primary CTA action */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => handleSelect('recrutamento')}
            className={`hidden md:inline-flex items-center px-5 py-2 text-sm font-semibold tracking-wide transition-colors whitespace-nowrap shrink-0 cursor-pointer border ${
              activePage === 'recrutamento'
                ? 'bg-[#e6c678] text-[#090807] border-[#e6c678]'
                : 'bg-[#c9a14a] text-[#090807] border-[#c9a14a] hover:bg-[#e6c678]'
            }`}
          >
            Recrutamento
          </button>

          <button
            type="button"
            aria-label={mobileOpen ? 'Fechar menu' : 'Abrir menu'}
            aria-expanded={mobileOpen}
            onClick={() => {
              audioEngine.playSfx('click');
              setMobileOpen((prev) => !prev);
            }}
            className="md:hidden inline-flex items-center justify-center w-11 h-11 text-[#f2ece1] border border-[#c9a14a]/30 hover:border-[#c9a14a] transition-colors"
          >
            {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {/* Mobile Drawer Menu */}
      <AnimatePresence>
        {mobileOpen && (
          <motion.nav
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            aria-label="Menu móvel"
            className="md:hidden border-t border-[#c9a14a]/20 bg-[#100e0b] px-5 py-4 flex flex-col gap-1"
          >
            {NAV_ITEMS.map((item) => {
              const isActive = activePage === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelect(item.id)}
                  className={`w-full text-left px-3 py-3 text-sm tracking-wide transition-colors border-b border-[#c9a14a]/10 ${
                    isActive ? 'text-[#e6c678] font-semibold' : 'text-[#cfc6b6]'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => handleSelect('recrutamento')}
              className="mt-3 w-full py-3 bg-[#c9a14a] text-[#090807] text-sm font-semibold tracking-wide text-center"
            >
              Recrutamento
            </button>
          </motion.nav>
        )}
      </AnimatePresence>
    </header>
  );
}
