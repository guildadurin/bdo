import { type ReactNode, useEffect, useState } from 'react';
import { useSiteContent } from '../contexts/SiteContentContext';
import { GUILD_ASSETS } from '../lib/guildData';

interface OrnateFrameProps {
  children: ReactNode;
  className?: string;
}

/**
 * Moldura discreta em fios de ouro envelhecido com ornamentos de canto.
 */
export function OrnateFrame({ children, className = '' }: OrnateFrameProps) {
  return (
    <div className={`relative border border-[#c9a14a]/25 bg-[#12100d]/92 ${className}`}>
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -top-px -left-px w-3.5 h-3.5 border-t border-l border-[#e6c678]/75"
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -top-px -right-px w-3.5 h-3.5 border-t border-r border-[#e6c678]/75"
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-px -left-px w-3.5 h-3.5 border-b border-l border-[#e6c678]/75"
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-px -right-px w-3.5 h-3.5 border-b border-r border-[#e6c678]/75"
      />
      {children}
    </div>
  );
}

interface GuildCrestProps {
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  ornate?: boolean;
  className?: string;
}

const SIZE_MAP = {
  xs: 'w-8 h-8',
  sm: 'w-10 h-10',
  md: 'w-14 h-14',
  lg: 'w-24 h-24',
  xl: 'w-32 h-32 md:w-36 md:h-36',
} as const;

/**
 * Brasão oficial da Guilda Durin com suporte a imagem personalizada via Painel Admin.
 */
export function GuildCrest({ size = 'sm', ornate = false, className = '' }: GuildCrestProps) {
  const { general, resolveUrl } = useSiteContent();
  const [failed, setFailed] = useState(false);
  const resolved = resolveUrl(general.crestUrl, GUILD_ASSETS.crest);

  useEffect(() => {
    setFailed(false);
  }, [resolved]);

  const src = failed ? GUILD_ASSETS.crest : resolved;
  const isDefaultCrest = src === GUILD_ASSETS.crest;

  return (
    <div
      className={`relative shrink-0 rounded-full p-[2px] ${
        ornate
          ? 'bg-gradient-to-b from-[#f0d28a] via-[#c9a14a] to-[#6e511e] shadow-[0_0_28px_rgba(158,36,36,0.38)]'
          : 'bg-gradient-to-b from-[#e6c678]/85 to-[#7d5f26]/75'
      } ${SIZE_MAP[size]} ${className}`}
    >
      <div className="w-full h-full rounded-full overflow-hidden bg-black flex items-center justify-center">
        <img
          src={src}
          alt={`Brasão da ${general.guildName}`}
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className={`w-full h-full object-cover select-none pointer-events-none ${
            isDefaultCrest ? 'scale-[1.21] translate-y-[1%]' : ''
          }`}
        />
      </div>
      {ornate && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -inset-2 rounded-full border border-[#c9a14a]/25"
        />
      )}
    </div>
  );
}

export function SectionDivider({ className = '' }: { className?: string }) {
  return (
    <div className={`flex items-center gap-4 ${className}`} aria-hidden="true">
      <div className="h-px flex-1 bg-gradient-to-r from-transparent to-[#c9a14a]/35" />
      <svg width="12" height="12" viewBox="0 0 12 12" className="text-[#c9a14a]/80 shrink-0">
        <path d="M6 0L12 6L6 12L0 6Z" fill="currentColor" />
      </svg>
      <div className="h-px flex-1 bg-gradient-to-l from-transparent to-[#c9a14a]/35" />
    </div>
  );
}
