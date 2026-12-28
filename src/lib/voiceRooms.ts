import { type MemberRank } from './guildData';

export type VoiceRoomId = 'sala-1' | 'sala-2' | 'sala-3' | 'auditorio' | 'afk';
export type TextChannelId = 'geral' | 'node-war' | 'organizacao-pt';
export type StreamingChannelId = TextChannelId | VoiceRoomId;

export type StreamResolution = '480p' | '720p' | '1080p' | '1440p' | 'source';
export type StreamFps = 15 | 30 | 60;
export type StreamProfile = 'motion' | 'detail';

export interface StreamSettings {
  resolution: StreamResolution;
  fps: StreamFps;
  profile: StreamProfile;
  includeAudio: boolean;
}

export interface AudioSettings {
  inputDeviceId: string;
  outputDeviceId: string;
  echoCancellation: boolean;
  noiseSuppression: boolean;
  autoGainControl: boolean;
}

export interface VoiceRoomDefinition {
  id: VoiceRoomId;
  name: string;
  subtitle: string;
  maxSlots: number;
  kind: 'standard' | 'stage' | 'afk';
}

export interface TextChannelDefinition {
  id: TextChannelId;
  name: string;
  topic: string;
}

export interface VoiceParticipantRecord {
  id: string;
  roomId: VoiceRoomId;
  uid: string;
  displayName: string;
  familyName: string;
  avatarUrl?: string;
  rank: MemberRank;
  muted: boolean;
  deafened: boolean;
  speaking: boolean;
  handRaised: boolean;
  cameraOn: boolean;
  streaming: boolean;
  streamSessionId?: string;
  streamQuality?: string;
  streamAudio?: boolean;
  transportMode?: 'webrtc' | 'relay';
  joinedAtMs: number;
  lastSeenMs: number;
}

export interface VoiceMessageRecord {
  id: string;
  channelId: StreamingChannelId;
  text: string;
  authorUid: string;
  authorName: string;
  authorFamily: string;
  authorAvatar?: string;
  authorRank: MemberRank;
  createdAt?: Date | null;
}

export const VOICE_ROOMS: VoiceRoomDefinition[] = [
  {
    id: 'sala-1',
    name: 'Sala 1',
    subtitle: 'Call aberta e transmissão de tela',
    maxSlots: 25,
    kind: 'standard',
  },
  {
    id: 'sala-2',
    name: 'Sala 2',
    subtitle: 'PTs de grind, chefes e transmissões',
    maxSlots: 25,
    kind: 'standard',
  },
  {
    id: 'sala-3',
    name: 'Sala 3',
    subtitle: 'PvP, Arena de Solare e treinos',
    maxSlots: 25,
    kind: 'standard',
  },
  {
    id: 'auditorio',
    name: 'Auditório',
    subtitle: 'Reuniões da guilda, Node War e palco',
    maxSlots: 50,
    kind: 'stage',
  },
  {
    id: 'afk',
    name: 'AFK / Ausente',
    subtitle: 'Sala de espera silenciosa',
    maxSlots: 30,
    kind: 'afk',
  },
];

export const TEXT_CHANNELS: TextChannelDefinition[] = [
  {
    id: 'geral',
    name: 'geral',
    topic: 'Conversa geral da comunidade, avisos rápidos e links das calls.',
  },
  {
    id: 'node-war',
    name: 'node-war',
    topic: 'Estratégias, escalas, builds e coordenação de Node War e Siege.',
  },
  {
    id: 'organizacao-pt',
    name: 'organizacao-pt',
    topic: 'Monte grupos para grind, Atoraxxion, Vell, Garmoth e Khan.',
  },
];

export const DEFAULT_STREAM_SETTINGS: StreamSettings = {
  resolution: '1080p',
  fps: 30,
  profile: 'detail',
  includeAudio: true,
};

export const DEFAULT_AUDIO_SETTINGS: AudioSettings = {
  inputDeviceId: '',
  outputDeviceId: '',
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
};

export const STREAM_SETTINGS_STORAGE_KEY = 'durin_stream_settings_v2';
export const AUDIO_SETTINGS_STORAGE_KEY = 'durin_audio_settings_v1';

export const VOICE_HEARTBEAT_MS = 14_000;
export const VOICE_STALE_MS = 48_000;

export function makeParticipantDocId(roomId: VoiceRoomId, uid: string): string {
  const safeUid = uid.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 96);
  return `${roomId}_${safeUid}`;
}

export function makeSignalId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now()}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80);
}

export function getResolutionDimensions(
  resolution: StreamResolution
): { width?: number; height?: number } {
  switch (resolution) {
    case '480p':
      return { width: 854, height: 480 };
    case '720p':
      return { width: 1280, height: 720 };
    case '1080p':
      return { width: 1920, height: 1080 };
    case '1440p':
      return { width: 2560, height: 1440 };
    case 'source':
    default:
      return {};
  }
}

export function getStreamBitrate(settings: StreamSettings): number {
  const base =
    settings.resolution === '1440p'
      ? 12_000_000
      : settings.resolution === '1080p'
        ? 8_000_000
        : settings.resolution === '720p'
          ? 4_200_000
          : settings.resolution === '480p'
            ? 1_600_000
            : 10_000_000;
  const fpsFactor = settings.fps === 60 ? 1.35 : settings.fps === 15 ? 0.72 : 1;
  return Math.round(base * fpsFactor);
}

export function getMinStreamBitrate(settings: StreamSettings): number {
  return Math.max(600_000, Math.round(getStreamBitrate(settings) * 0.42));
}

export function formatStreamQualityLabel(settings: StreamSettings): string {
  const res = settings.resolution === 'source' ? 'Fonte' : settings.resolution;
  return `${res} · ${settings.fps} fps`;
}

export function loadStoredStreamSettings(): StreamSettings {
  try {
    const raw = window.localStorage.getItem(STREAM_SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_STREAM_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<StreamSettings>;
    return {
      resolution:
        parsed.resolution &&
        ['480p', '720p', '1080p', '1440p', 'source'].includes(parsed.resolution)
          ? parsed.resolution
          : '1080p',
      fps: parsed.fps && [15, 30, 60].includes(parsed.fps) ? parsed.fps : 30,
      profile: parsed.profile === 'motion' ? 'motion' : 'detail',
      includeAudio: typeof parsed.includeAudio === 'boolean' ? parsed.includeAudio : true,
    };
  } catch {
    return DEFAULT_STREAM_SETTINGS;
  }
}

export function saveStoredStreamSettings(settings: StreamSettings): void {
  try {
    window.localStorage.setItem(STREAM_SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage errors
  }
}

export function loadStoredAudioSettings(): AudioSettings {
  try {
    const raw = window.localStorage.getItem(AUDIO_SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_AUDIO_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AudioSettings>;
    return {
      inputDeviceId: typeof parsed.inputDeviceId === 'string' ? parsed.inputDeviceId : '',
      outputDeviceId: typeof parsed.outputDeviceId === 'string' ? parsed.outputDeviceId : '',
      echoCancellation:
        typeof parsed.echoCancellation === 'boolean' ? parsed.echoCancellation : true,
      noiseSuppression:
        typeof parsed.noiseSuppression === 'boolean' ? parsed.noiseSuppression : true,
      autoGainControl:
        typeof parsed.autoGainControl === 'boolean' ? parsed.autoGainControl : true,
    };
  } catch {
    return DEFAULT_AUDIO_SETTINGS;
  }
}

export function saveStoredAudioSettings(settings: AudioSettings): void {
  try {
    window.localStorage.setItem(AUDIO_SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage errors
  }
}

export interface RtcServerConfig {
  iceServers: RTCIceServer[];
  hasTurn: boolean;
}

const FALLBACK_RTC_CONFIG: RtcServerConfig = {
  iceServers: [
    { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
    { urls: ['stun:stun2.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] },
  ],
  hasTurn: false,
};

let cachedRtcConfig: { value: RtcServerConfig; fetchedAt: number } | null = null;

export async function fetchRtcConfig(): Promise<RtcServerConfig> {
  if (cachedRtcConfig && Date.now() - cachedRtcConfig.fetchedAt < 5 * 60_000) {
    return cachedRtcConfig.value;
  }
  try {
    const res = await fetch('/api/rtc-config', { cache: 'no-store' });
    if (!res.ok) return FALLBACK_RTC_CONFIG;
    const data = (await res.json()) as Partial<RtcServerConfig>;
    if (Array.isArray(data.iceServers) && data.iceServers.length > 0) {
      const value: RtcServerConfig = {
        iceServers: data.iceServers,
        hasTurn: Boolean(data.hasTurn),
      };
      cachedRtcConfig = { value, fetchedAt: Date.now() };
      return value;
    }
  } catch {
    // Use fallback STUN servers
  }
  return FALLBACK_RTC_CONFIG;
}
