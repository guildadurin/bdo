import { AnimatePresence, motion } from 'framer-motion';
import { LogIn, LogOut, Shield, SlidersHorizontal, Volume2, VolumeX } from 'lucide-react';
import { useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { audioEngine } from '../lib/audio';
import { type GuildPage } from '../lib/guildData';

interface FloatingUtilityBarProps {
  onNavigate: (page: GuildPage) => void;
}

export function FloatingUtilityBar({ onNavigate }: FloatingUtilityBarProps) {
  const { user, isAdmin, signingIn, signInWithGoogle, logout } = useAuth();
  const [audioOn, setAudioOn] = useState(false);
  const [volume, setVolume] = useState(0.35);
  const [showAudioPanel, setShowAudioPanel] = useState(false);
  const [showAccountPanel, setShowAccountPanel] = useState(false);

  const toggleAudio = () => {
    const next = audioEngine.toggle();
    setAudioOn(next);
  };

  const handleVolumeChange = (next: number) => {
    setVolume(next);
    audioEngine.setVolume(next);
  };

  return (
    <div className="fixed bottom-4 right-4 z-30 flex flex-col items-end gap-2">
      {/* Volume control popover */}
      <AnimatePresence>
        {showAudioPanel && (
          <motion.div
            initial={{ opacity: 0, y: 6, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.96 }}
            transition={{ duration: 0.16 }}
            className="bg-[#14110d]/95 backdrop-blur-md border border-[#c9a14a]/35 px-4 py-3 w-56 shadow-xl"
          >
            <div className="flex items-center justify-between text-xs text-[#cfc6b6] mb-2">
              <span className="font-display tracking-wide">Trilha Medieval</span>
              <span className="font-mono tabular-nums text-[#e6c678]">
                {Math.round(volume * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={volume}
              aria-label="Volume do áudio ambiente"
              onChange={(e) => handleVolumeChange(Number(e.target.value))}
              className="w-full accent-[#c9a14a] cursor-pointer"
            />
            <p className="text-[11px] text-[#a69c8c] mt-2 leading-snug">
              Alaúde e drone em Ré Dórico com sons sutis de navegação.
            </p>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Account popover */}
      <AnimatePresence>
        {showAccountPanel && user && (
          <motion.div
            initial={{ opacity: 0, y: 6, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.96 }}
            transition={{ duration: 0.16 }}
            className="bg-[#14110d]/95 backdrop-blur-md border border-[#c9a14a]/35 p-4 w-60 shadow-xl"
          >
            <p className="text-sm font-medium text-[#f2ece1] truncate">
              {user.displayName ?? 'Aventureiro Durin'}
            </p>
            <p className="text-xs text-[#a69c8c] truncate mt-0.5">
              {isAdmin ? 'Conselho · Administrador' : 'Membro autenticado'}
            </p>
            <div className="durin-divider my-3" />
            {isAdmin && (
              <button
                type="button"
                onClick={() => {
                  audioEngine.playSfx('nav');
                  setShowAccountPanel(false);
                  onNavigate('admin');
                }}
                className="w-full mb-2 flex items-center justify-center gap-2 py-2 text-xs font-semibold bg-[#c9a14a] text-[#090807] hover:bg-[#e6c678] transition-colors cursor-pointer"
              >
                <Shield className="w-3.5 h-3.5" />
                Painel Admin
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                audioEngine.playSfx('click');
                setShowAccountPanel(false);
                void logout();
              }}
              className="w-full flex items-center justify-center gap-2 py-2 text-xs font-medium text-[#f2ece1] border border-[#c9a14a]/30 hover:border-[#c9a14a] transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sair da conta
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Compact single-row floating utility strip */}
      <div className="flex items-center bg-[#120f0c]/92 backdrop-blur-md border border-[#c9a14a]/32 shadow-2xl">
        <button
          type="button"
          onClick={toggleAudio}
          title={audioOn ? 'Desativar áudio medieval' : 'Ativar áudio medieval'}
          aria-label={audioOn ? 'Desativar áudio medieval' : 'Ativar áudio medieval'}
          className={`flex items-center gap-2 px-3.5 h-10 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
            audioOn
              ? 'text-[#e6c678] hover:bg-[#c9a14a]/12'
              : 'text-[#cfc6b6] hover:text-[#f2ece1] hover:bg-white/5'
          }`}
        >
          {audioOn ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
          <span className="hidden sm:inline">{audioOn ? 'Som ativo' : 'Áudio'}</span>
        </button>

        <button
          type="button"
          onClick={() => {
            audioEngine.playSfx('click');
            setShowAccountPanel(false);
            setShowAudioPanel((prev) => !prev);
          }}
          title="Ajustar volume"
          aria-label="Ajustar volume do áudio ambiente"
          className="px-2.5 h-10 border-l border-[#c9a14a]/20 text-[#a69c8c] hover:text-[#e6c678] transition-colors cursor-pointer"
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
        </button>

        <div className="w-px h-6 bg-[#c9a14a]/25" />

        {user ? (
          <button
            type="button"
            onClick={() => {
              audioEngine.playSfx('click');
              setShowAudioPanel(false);
              setShowAccountPanel((prev) => !prev);
            }}
            className="flex items-center gap-2 px-3.5 h-10 text-xs font-medium text-[#f2ece1] hover:bg-white/5 transition-colors cursor-pointer whitespace-nowrap"
          >
            {isAdmin && <Shield className="w-3.5 h-3.5 text-[#e6c678]" />}
            <span className="max-w-[100px] truncate">
              {(user.displayName ?? 'Conta').split(' ')[0]}
            </span>
          </button>
        ) : (
          <button
            type="button"
            disabled={signingIn}
            onClick={() => {
              audioEngine.playSfx('click');
              void signInWithGoogle();
            }}
            className="flex items-center gap-2 px-3.5 h-10 text-xs font-medium text-[#e6c678] hover:bg-[#c9a14a]/12 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
          >
            <LogIn className="w-3.5 h-3.5" />
            <span>{signingIn ? 'Entrando...' : 'Entrar'}</span>
          </button>
        )}
      </div>
    </div>
  );
}
