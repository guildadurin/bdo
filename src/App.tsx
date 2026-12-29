import { AnimatePresence, motion, MotionConfig } from 'framer-motion';
import { lazy, Suspense, useEffect, useState } from 'react';
import { AdminPage } from './components/AdminPage';
import { EmberBackdrop } from './components/EmberBackdrop';
import { ErrorBoundary } from './components/ErrorBoundary';
import { EventsPage } from './components/EventsPage';
import { FloatingUtilityBar } from './components/FloatingUtilityBar';
import { ForumPage } from './components/ForumPage';
import { HomePage } from './components/HomePage';
import { MembersPage } from './components/MembersPage';
import { Navbar } from './components/Navbar';
import { GuildCrest } from './components/OrnateFrame';
import { RecruitmentPage } from './components/RecruitmentPage';
import { RulesPage } from './components/RulesPage';
import { StreamersPage } from './components/StreamersPage';
import { TavernaPage } from './components/TavernaPage';
import { AuthProvider } from './contexts/AuthContext';
import { SiteContentProvider, useSiteContent } from './contexts/SiteContentContext';
import { audioEngine } from './lib/audio';
import { type GuildPage } from './lib/guildData';

const StreamingPage = lazy(() => import('./components/StreamingPage'));

const VALID_PAGES: GuildPage[] = [
  'inicio',
  'membros',
  'eventos',
  'forum',
  'regras',
  'taverna',
  'streamers',
  'streaming',
  'recrutamento',
  'admin',
];

function getInitialPage(): GuildPage {
  const hash = window.location.hash.replace('#', '') as GuildPage;
  return VALID_PAGES.includes(hash) ? hash : 'inicio';
}

function AppShell() {
  const { general } = useSiteContent();
  const [activePage, setActivePage] = useState<GuildPage>(getInitialPage);

  useEffect(() => {
    const onHashChange = () => {
      setActivePage(getInitialPage());
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const navigate = (page: GuildPage) => {
    setActivePage(page);
    if (window.location.hash !== `#${page}`) {
      window.location.hash = page;
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen flex flex-col bg-[#090807] text-[#f2ece1] relative">
        <EmberBackdrop />
        <Navbar activePage={activePage} onNavigate={navigate} />

        <main className="flex-1 relative z-10">
          <AnimatePresence mode="wait">
            <motion.div
              key={activePage}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            >
              {activePage === 'inicio' && <HomePage onNavigate={navigate} />}
              {activePage === 'membros' && <MembersPage onNavigate={navigate} />}
              {activePage === 'eventos' && <EventsPage />}
              {activePage === 'forum' && <ForumPage />}
              {activePage === 'regras' && <RulesPage onNavigate={navigate} />}
              {activePage === 'taverna' && <TavernaPage />}
              {activePage === 'streamers' && <StreamersPage />}
              {activePage === 'streaming' && (
                <Suspense
                  fallback={
                    <div className="min-h-[60vh] flex items-center justify-center text-sm text-[#e6c678] tracking-wide">
                      Carregando Streaming e Call...
                    </div>
                  }
                >
                  <StreamingPage />
                </Suspense>
              )}
              {activePage === 'recrutamento' && <RecruitmentPage />}
              {activePage === 'admin' && <AdminPage onNavigate={navigate} />}
            </motion.div>
          </AnimatePresence>
        </main>

        <footer className="relative z-10 border-t border-[#c9a14a]/20 bg-[#0b0908]/95">
          <div className="max-w-[1200px] mx-auto px-5 md:px-8 py-10 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
            <div className="flex items-center gap-3.5">
              <GuildCrest size="sm" />
              <div>
                <p className="font-display text-base font-semibold tracking-[0.12em] text-[#f2ece1]">
                  {general.guildName}
                </p>
                <p className="text-xs text-[#9c9282]">
                  {general.serverLabel}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-[#a69c8c]">
              {(
                [
                  ['inicio', 'Início'],
                  ['membros', 'Membros'],
                  ['eventos', 'Eventos'],
                  ['forum', 'Fórum'],
                  ['regras', 'Regras'],
                  ['taverna', 'Taverna'],
                  ['streamers', 'Streamers'],
                  ['streaming', 'Streaming e Call'],
                  ['recrutamento', 'Recrutamento'],
                  ['admin', 'Admin'],
                ] as [GuildPage, string][]
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    audioEngine.playSfx('nav');
                    navigate(id);
                  }}
                  className="hover:text-[#e6c678] transition-colors cursor-pointer"
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="border-t border-[#c9a14a]/10 py-4 px-5 md:px-8">
            <p className="max-w-[1200px] mx-auto text-[11px] text-[#7e7566]">
              {general.footerCopyright}
            </p>
          </div>
        </footer>

        <FloatingUtilityBar onNavigate={navigate} />
      </div>
    </MotionConfig>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <SiteContentProvider>
          <AppShell />
        </SiteContentProvider>
      </AuthProvider>
    </ErrorBoundary>
  );
}
