export type UserPresenceStatus = 'online' | 'ocupado' | 'ausente' | 'em-raid';

export type SignalingMode = 'rtdb' | 'firestore-sdp';

export type StreamContentMode = 'detail' | 'motion';

export interface StreamingChannel {
  id: string;
  name: string;
  description: string;
  order: number;
  maxBitrateKbps: number;
}

export interface StreamingConfig {
  databaseUrl: string;
  stunUrls: string[];
  turnUrls: string[];
  turnUsername: string;
  turnCredential: string;
  turnApiUrl: string;
  livekitTokenUrl: string;
}

export interface StreamingProfile {
  uid: string;
  displayName: string;
  handle: string;
  bio: string;
  status: UserPresenceStatus;
  accentColor: string;
  avatarUrl: string;
  bannerUrl: string;
}

export interface RoomParticipant {
  uid: string;
  displayName: string;
  handle: string;
  avatarUrl: string;
  accentColor: string;
  status: UserPresenceStatus;
  bio: string;
  muted: boolean;
  deafened: boolean;
  speaking: boolean;
  cameraOn: boolean;
  screenSharing: boolean;
  streamTitle?: string;
  screenFps?: 0 | 30 | 60;
  screenHeight?: 0 | 480 | 720 | 1080;
  joinedAt: number;
  updatedAt: number;
}

export interface RoomHostInfo {
  uid: string;
  sessionId: string;
  startedAt: number;
  title?: string;
  resolution?: 480 | 720 | 1080;
  fps?: 30 | 60;
}

export interface RoomMessage {
  id: string;
  authorUid: string;
  authorName: string;
  authorAvatar: string;
  accentColor: string;
  text: string;
  ts: number;
}

export interface StreamShareOptions {
  title: string;
  resolution: 480 | 720 | 1080;
  fps: 30 | 60;
  withAudio: boolean;
  contentMode: StreamContentMode;
}

export interface AudioVideoSettings {
  micDeviceId: string;
  cameraDeviceId: string;
  speakerDeviceId: string;
  echoCancellation: boolean;
  noiseSuppression: boolean;
  autoGainControl: boolean;
  speakingThreshold: number;
}

export const DEFAULT_AV_SETTINGS: AudioVideoSettings = {
  micDeviceId: '',
  cameraDeviceId: '',
  speakerDeviceId: '',
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
  speakingThreshold: 20,
};

export interface PeerStats {
  peerUid: string;
  channelKind: 'screen' | 'media';
  bitrateKbps: number;
  fps: number;
  width: number;
  height: number;
  codec: string;
  candidateType: string;
  packetsLost: number;
  rttMs: number;
  iceState: RTCIceConnectionState;
  connectionState: RTCPeerConnectionState;
}

export interface IceLogEntry {
  id: string;
  ts: number;
  peerUid: string;
  channelKind: 'screen' | 'media';
  event: string;
  detail: string;
  iceState?: RTCIceConnectionState;
  connectionState?: RTCPeerConnectionState;
  candidateType?: string;
  codec?: string;
  packetsLost?: number;
}

export interface IceProbeResult {
  hostCount: number;
  srflxCount: number;
  relayCount: number;
  durationMs: number;
  summary: string;
}

export type AdminActionType = 'end-stream' | 'mute' | 'kick';

export interface AdminActionEvent {
  id: string;
  type: AdminActionType;
  targetUid: string;
  createdAt: number;
}

export const DEFAULT_STUN_URLS: string[] = [
  'stun:stun.l.google.com:19302',
  'stun:stun1.l.google.com:19302',
  'stun:stun2.l.google.com:19302',
  'stun:stun3.l.google.com:19302',
  'stun:stun4.l.google.com:19302',
  'stun:openrelay.metered.ca:80',
];

/**
 * Fallback público comunitário OpenRelay (Metered) usado somente quando
 * nenhum TURN próprio nem turnApiUrl está configurado pelo administrador.
 * Para tráfego dedicado e maior estabilidade, configure sua API gratuita
 * em Admin → Rede & ICE (sem expor chaves privadas no repositório).
 */
export const DEFAULT_PUBLIC_TURN_SERVERS: RTCIceServer[] = [
  {
    urls: 'turn:openrelay.metered.ca:80',
    username: 'openrelayproject',
    credential: 'openrelayproject',
  },
  {
    urls: 'turn:openrelay.metered.ca:443',
    username: 'openrelayproject',
    credential: 'openrelayproject',
  },
  {
    urls: 'turn:openrelay.metered.ca:443?transport=tcp',
    username: 'openrelayproject',
    credential: 'openrelayproject',
  },
  {
    urls: 'turns:openrelay.metered.ca:443?transport=tcp',
    username: 'openrelayproject',
    credential: 'openrelayproject',
  },
];

export const DEFAULT_STREAMING_CONFIG: StreamingConfig = {
  databaseUrl: '',
  stunUrls: DEFAULT_STUN_URLS,
  turnUrls: [],
  turnUsername: '',
  turnCredential: '',
  turnApiUrl: '',
  livekitTokenUrl: '',
};

export const DEFAULT_STREAMING_CHANNELS: StreamingChannel[] = [
  {
    id: 'salao-principal',
    name: 'Salão Principal',
    description: 'Conversa aberta, Go Live casual e encontro da guilda.',
    order: 0,
    maxBitrateKbps: 8000,
  },
  {
    id: 'boss-raid',
    name: 'Boss / Raid',
    description: 'Coordenação de Node War, chefes mundiais e grind em grupo.',
    order: 1,
    maxBitrateKbps: 8000,
  },
  {
    id: 'mesa-lore',
    name: 'Mesa & Lore',
    description: 'Análise de builds, classes, mercado e histórias de Black Desert.',
    order: 2,
    maxBitrateKbps: 4000,
  },
];

export const RESOLUTION_PRESETS: Record<
  480 | 720 | 1080,
  { width: number; height: number; bitrateBps: number; label: string; hint: string }
> = {
  480: {
    width: 854,
    height: 480,
    bitrateBps: 1_500_000,
    label: '480p (SD)',
    hint: '~1.5 Mbps • ótimo para 4G ou upload limitado',
  },
  720: {
    width: 1280,
    height: 720,
    bitrateBps: 4_000_000,
    label: '720p (HD)',
    hint: '~4.0 Mbps • alta nitidez com baixa latência',
  },
  1080: {
    width: 1920,
    height: 1080,
    bitrateBps: 8_000_000,
    label: '1080p (Full HD)',
    hint: '~8.0 Mbps • qualidade máxima Go Live',
  },
};

export const STATUS_LABELS: Record<UserPresenceStatus, string> = {
  online: 'Online',
  ocupado: 'Ocupado',
  ausente: 'Ausente',
  'em-raid': 'Em Raid / NW',
};

export const STATUS_DOT_CLASSES: Record<UserPresenceStatus, string> = {
  online: 'bg-emerald-400',
  ocupado: 'bg-rose-500',
  ausente: 'bg-amber-400',
  'em-raid': 'bg-purple-400',
};

export const MAX_ROOM_MESSAGES = 30;
export const P2P_VIEWER_WARN_THRESHOLD = 4;

export const SUGGESTED_RTDB_RULES = `{
  "rules": {
    ".read": false,
    ".write": false,
    "rooms": {
      "$roomId": {
        ".read": "auth != null && auth.token.email_verified == true",
        "host": {
          ".write": "auth != null && auth.token.email_verified == true && ((!newData.exists()) || (newData.child('uid').val() === auth.uid && (!data.exists() || data.child('uid').val() === auth.uid)) || auth.token.email === 'reivarcanplay@gmail.com')",
          ".validate": "!newData.exists() || (newData.hasChildren(['uid', 'sessionId', 'startedAt']) && newData.child('uid').isString() && newData.child('uid').val().length <= 128 && newData.child('sessionId').isString() && newData.child('sessionId').val().length <= 80 && (!newData.hasChild('title') || (newData.child('title').isString() && newData.child('title').val().length <= 60)))"
        },
        "participants": {
          "$uid": {
            ".write": "auth != null && auth.token.email_verified == true && ($uid === auth.uid || auth.token.email === 'reivarcanplay@gmail.com')",
            ".validate": "!newData.exists() || (newData.hasChildren(['uid', 'displayName', 'muted', 'deafened', 'streaming', 'cameraOn']) && newData.child('uid').val() === $uid && newData.child('displayName').isString() && newData.child('displayName').val().length <= 40)"
          }
        },
        "offers": {
          "$peerKey": {
            ".write": "auth != null && auth.token.email_verified == true",
            ".validate": "!newData.exists() || (newData.hasChildren(['fromUid', 'toUid', 'channelKind', 'sdp', 'createdAt']) && newData.child('fromUid').val() === auth.uid && newData.child('sdp').isString() && newData.child('sdp').val().length <= 32000)"
          }
        },
        "answers": {
          "$peerKey": {
            ".write": "auth != null && auth.token.email_verified == true",
            ".validate": "!newData.exists() || (newData.hasChildren(['fromUid', 'toUid', 'channelKind', 'sdp', 'createdAt']) && newData.child('fromUid').val() === auth.uid && newData.child('sdp').isString() && newData.child('sdp').val().length <= 32000)"
          }
        },
        "candidates": {
          "$peerKey": {
            "$candidateId": {
              ".write": "auth != null && auth.token.email_verified == true",
              ".validate": "!newData.exists() || (newData.hasChildren(['fromUid', 'toUid', 'channelKind', 'candidate', 'createdAt']) && newData.child('fromUid').val() === auth.uid && newData.child('candidate').isString() && newData.child('candidate').val().length <= 4096)"
            }
          }
        },
        "messages": {
          "$messageId": {
            ".write": "auth != null && auth.token.email_verified == true && ((!newData.exists() && (data.child('authorUid').val() === auth.uid || auth.token.email === 'reivarcanplay@gmail.com')) || (newData.exists() && !data.exists() && newData.child('authorUid').val() === auth.uid))",
            ".validate": "!newData.exists() || (newData.hasChildren(['authorUid', 'authorName', 'text', 'createdAt']) && newData.child('text').isString() && newData.child('text').val().length >= 1 && newData.child('text').val().length <= 500)"
          }
        },
        "adminActions": {
          "$actionId": {
            ".read": "auth != null && auth.token.email_verified == true",
            ".write": "auth != null && auth.token.email_verified == true && (auth.token.email === 'reivarcanplay@gmail.com' || (!newData.exists() && data.child('targetUid').val() === auth.uid))",
            ".validate": "!newData.exists() || (newData.hasChildren(['type', 'targetUid', 'createdAt']) && newData.child('type').isString())"
          }
        }
      }
    }
  }
}`;

export function sanitizeChannelId(raw: string): string {
  const clean = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);
  return clean || `canal-${Date.now().toString(36)}`;
}

export function buildIceServers(
  config: StreamingConfig,
  includePublicFallback = true
): RTCIceServer[] {
  const servers: RTCIceServer[] = [];
  const stunList = (config.stunUrls || [])
    .map((u) => u.trim())
    .filter((u) => /^stuns?:/i.test(u));

  servers.push({ urls: stunList.length > 0 ? stunList : DEFAULT_STUN_URLS });

  const turnList = (config.turnUrls || [])
    .map((u) => u.trim())
    .filter((u) => /^turns?:/i.test(u));

  if (turnList.length > 0) {
    const entry: RTCIceServer = { urls: turnList };
    if (config.turnUsername.trim()) entry.username = config.turnUsername.trim();
    if (config.turnCredential.trim()) entry.credential = config.turnCredential.trim();
    servers.push(entry);
  } else if (includePublicFallback) {
    servers.push(...DEFAULT_PUBLIC_TURN_SERVERS);
  }

  return servers;
}

let cachedTurnApiUrl = '';
let cachedTurnApiServers: RTCIceServer[] = [];
let cachedTurnApiTs = 0;

/**
 * Resolves static STUN/TURN + optional dynamic TURN API (e.g. Metered free tier)
 * without hardcoding private keys in the repository. Falls back to public
 * OpenRelay TURN servers when no custom TURN/API is configured so cross-network
 * (4G/5G/CGNAT) connections work immediately.
 */
export async function resolveEffectiveIceServers(
  config: StreamingConfig
): Promise<RTCIceServer[]> {
  const apiUrl = config.turnApiUrl?.trim() || '';
  if (!apiUrl || !/^https:\/\//i.test(apiUrl)) {
    return buildIceServers(config, true);
  }

  const baseWithoutPublic = buildIceServers(config, false);
  const now = Date.now();
  if (cachedTurnApiUrl === apiUrl && cachedTurnApiServers.length > 0 && now - cachedTurnApiTs < 10 * 60_000) {
    return [...baseWithoutPublic, ...cachedTurnApiServers];
  }

  try {
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), 4000);
    const res = await fetch(apiUrl, { signal: ctrl.signal });
    window.clearTimeout(timer);
    if (!res.ok) return buildIceServers(config, true);
    const data = (await res.json()) as unknown;
    const parsed: RTCIceServer[] = [];
    if (Array.isArray(data)) {
      data.forEach((item) => {
        if (item && typeof item === 'object' && 'urls' in item) {
          const rec = item as RTCIceServer;
          if (rec.urls) parsed.push(rec);
        }
      });
    }
    if (parsed.length > 0) {
      cachedTurnApiUrl = apiUrl;
      cachedTurnApiServers = parsed;
      cachedTurnApiTs = now;
      return [...baseWithoutPublic, ...parsed];
    }
  } catch {
    // Graceful fallback to configured STUN/TURN + public OpenRelay
  }
  return buildIceServers(config, true);
}

/**
 * Runs a real ICE candidate gathering probe so the admin can verify
 * whether STUN (srflx) and TURN (relay) respond across networks.
 */
export async function probeIceServers(
  iceServers: RTCIceServer[],
  timeoutMs = 7000
): Promise<IceProbeResult> {
  const start = Date.now();
  let hostCount = 0;
  let srflxCount = 0;
  let relayCount = 0;

  const pc = new RTCPeerConnection({ iceServers, iceCandidatePoolSize: 2 });
  pc.createDataChannel('probe');

  await new Promise<void>((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      resolve();
    };
    const timer = window.setTimeout(finish, timeoutMs);

    pc.onicecandidate = (ev) => {
      if (!ev.candidate) {
        finish();
        return;
      }
      const line = ev.candidate.candidate || '';
      if (line.includes(' typ relay ')) relayCount += 1;
      else if (line.includes(' typ srflx ')) srflxCount += 1;
      else if (line.includes(' typ host ')) hostCount += 1;
    };

    void pc
      .createOffer()
      .then((offer) => pc.setLocalDescription(offer))
      .catch(finish);
  });

  try {
    pc.close();
  } catch {
    // Ignore close errors
  }

  const durationMs = Date.now() - start;
  let summary = '';
  if (relayCount > 0) {
    summary = 'TURN ativo (relay OK) — pronto para redes restritas (4G/5G/NAT simétrico).';
  } else if (srflxCount > 0) {
    summary = 'STUN ativo (srflx OK), sem TURN relay. Funciona na maioria dos Wi-Fis; adicione TURN para 4G/NAT estrito.';
  } else {
    summary = 'Apenas candidatos locais (host) encontrados. Verifique firewall ou configure STUN/TURN.';
  }

  return { hostCount, srflxCount, relayCount, durationMs, summary };
}
