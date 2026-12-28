import type { StreamQuality, StreamingRoomId } from './guildData';

export const RELAY_FRAME_META = 1;
export const RELAY_FRAME_CHUNK = 2;
export const RELAY_FRAME_RESET = 3;
export const RELAY_FRAME_PING = 4;
export const RELAY_FRAME_ENDED = 5;

export type StreamResolution = 'auto' | '480p' | '720p' | '1080p' | '1440p';
export type StreamFps = 15 | 30 | 60;
export type StreamOptimization = 'balanced' | 'motion' | 'detail';
export type StreamCodec = 'auto' | 'vp8' | 'vp9' | 'h264';
export type StreamSurface = 'any' | 'monitor' | 'window' | 'browser';
export type StreamCursorMode = 'always' | 'motion' | 'never';
export type StreamBitrateMode = 'auto' | 'low' | 'standard' | 'high' | 'max';

export interface StreamSettings {
  resolution: StreamResolution;
  fps: StreamFps;
  optimization: StreamOptimization;
  codec: StreamCodec;
  surface: StreamSurface;
  cursor: StreamCursorMode;
  bitrateMode: StreamBitrateMode;
  shareSystemAudio: boolean;
  includeMic: boolean;
  micDeviceId: string;
  echoCancellation: boolean;
  noiseSuppression: boolean;
  autoGainControl: boolean;
  title: string;
}

export interface RelayViewerInfo {
  uid: string;
  name: string;
}

export interface RelayStreamMeta {
  mimeType: string;
  hasAudio: boolean;
  hasMic: boolean;
  resolution: StreamResolution;
  fps: StreamFps;
  optimization: StreamOptimization;
  codec: StreamCodec;
  surface: StreamSurface;
  bitrateMode: StreamBitrateMode;
  bitrateKbps: number;
  measuredBitrateKbps: number;
  title: string;
  viewerCount: number;
  uptimeSeconds: number;
}

export interface RelayRoomInfoResponse {
  isLive: boolean;
  sessionId?: string;
  resolution: StreamResolution;
  fps: StreamFps;
  optimization: StreamOptimization;
  codec: StreamCodec;
  surface: StreamSurface;
  bitrateMode: StreamBitrateMode;
  bitrateKbps: number;
  measuredBitrateKbps: number;
  uptimeSeconds: number;
  hasAudio: boolean;
  hasMic: boolean;
  title: string;
  viewerCount: number;
  viewers: RelayViewerInfo[];
}

export interface PlayerStats {
  bufferSeconds: number;
  droppedFrames: number;
  decodedFrames: number;
}

const SETTINGS_STORAGE_KEY = 'guilda_durin_discord_stream_prefs_v1';

export const STREAM_RESOLUTION_OPTIONS: Array<{
  id: StreamResolution;
  label: string;
  shortLabel: string;
  detail: string;
  width: number;
  height: number;
}> = [
  {
    id: 'auto',
    label: 'Automático',
    shortLabel: 'Auto',
    detail: 'Adapta resolução automaticamente',
    width: 1280,
    height: 720,
  },
  {
    id: '480p',
    label: '480p (Leve)',
    shortLabel: '480p',
    detail: '854 × 480 · economia de rede',
    width: 854,
    height: 480,
  },
  {
    id: '720p',
    label: '720p HD',
    shortLabel: '720p',
    detail: '1280 × 720 · padrão Discord',
    width: 1280,
    height: 720,
  },
  {
    id: '1080p',
    label: '1080p Full HD',
    shortLabel: '1080p',
    detail: '1920 × 1080 · alta nitidez',
    width: 1920,
    height: 1080,
  },
  {
    id: '1440p',
    label: '1440p QHD',
    shortLabel: '1440p',
    detail: '2560 × 1440 · máxima definição',
    width: 2560,
    height: 1440,
  },
];

export const STREAM_FPS_OPTIONS: Array<{ id: StreamFps; label: string; detail: string }> = [
  { id: 15, label: '15 FPS', detail: 'Documentos e leitura' },
  { id: 30, label: '30 FPS', detail: 'Equilíbrio ideal' },
  { id: 60, label: '60 FPS', detail: 'Jogos e fluidez máxima' },
];

export const STREAM_OPTIMIZATION_OPTIONS: Array<{
  id: StreamOptimization;
  label: string;
  shortLabel: string;
  detail: string;
}> = [
  {
    id: 'motion',
    label: 'Fluidez (Jogos)',
    shortLabel: 'Fluidez',
    detail: 'Prioriza FPS suave em movimento',
  },
  {
    id: 'balanced',
    label: 'Equilibrado',
    shortLabel: 'Equilibrado',
    detail: 'Combina nitidez e fluidez',
  },
  {
    id: 'detail',
    label: 'Nitidez (Texto)',
    shortLabel: 'Nitidez',
    detail: 'Prioriza leitura de interfaces',
  },
];

export const STREAM_CODEC_OPTIONS: Array<{
  id: StreamCodec;
  label: string;
  detail: string;
}> = [
  { id: 'auto', label: 'Auto', detail: 'Melhor compatibilidade' },
  { id: 'vp8', label: 'VP8', detail: 'Menor latência' },
  { id: 'vp9', label: 'VP9', detail: 'Maior compressão' },
  { id: 'h264', label: 'H.264', detail: 'Aceleração por GPU' },
];

export const STREAM_SURFACE_OPTIONS: Array<{
  id: StreamSurface;
  label: string;
  detail: string;
}> = [
  { id: 'any', label: 'Perguntar', detail: 'Escolha livre' },
  { id: 'monitor', label: 'Tela inteira', detail: 'Monitor completo' },
  { id: 'window', label: 'Janela / Jogo', detail: 'Aplicativo específico' },
  { id: 'browser', label: 'Guia', detail: 'Aba com áudio fácil' },
];

export const STREAM_CURSOR_OPTIONS: Array<{ id: StreamCursorMode; label: string }> = [
  { id: 'always', label: 'Sempre visível' },
  { id: 'motion', label: 'Ao mover' },
  { id: 'never', label: 'Ocultar cursor' },
];

export const STREAM_BITRATE_MODE_OPTIONS: Array<{
  id: StreamBitrateMode;
  label: string;
  multiplier: number;
}> = [
  { id: 'low', label: 'Baixo', multiplier: 0.65 },
  { id: 'standard', label: 'Padrão', multiplier: 1.0 },
  { id: 'auto', label: 'Auto', multiplier: 1.0 },
  { id: 'high', label: 'Alto', multiplier: 1.35 },
  { id: 'max', label: 'Máximo', multiplier: 1.75 },
];

export const DEFAULT_STREAM_SETTINGS: StreamSettings = {
  resolution: '720p',
  fps: 30,
  optimization: 'motion',
  codec: 'auto',
  surface: 'any',
  cursor: 'always',
  bitrateMode: 'auto',
  shareSystemAudio: true,
  includeMic: true,
  micDeviceId: '',
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
  title: '',
};

export function normalizeResolution(raw: unknown): StreamResolution {
  const val = String(raw ?? '').toLowerCase();
  if (val === 'auto' || val === '480p' || val === '720p' || val === '1080p' || val === '1440p') {
    return val;
  }
  return '720p';
}

export function normalizeFps(raw: unknown): StreamFps {
  const n = Number(raw ?? 30);
  if (n === 15 || n === 30 || n === 60) return n;
  return 30;
}

export function normalizeOptimization(raw: unknown): StreamOptimization {
  const val = String(raw ?? '').toLowerCase();
  if (val === 'balanced' || val === 'motion' || val === 'detail') return val;
  return 'balanced';
}

export function normalizeCodec(raw: unknown): StreamCodec {
  const val = String(raw ?? '').toLowerCase();
  if (val === 'auto' || val === 'vp8' || val === 'vp9' || val === 'h264') return val;
  return 'auto';
}

export function normalizeSurface(raw: unknown): StreamSurface {
  const val = String(raw ?? '').toLowerCase();
  if (val === 'any' || val === 'monitor' || val === 'window' || val === 'browser') return val;
  return 'any';
}

export function normalizeCursor(raw: unknown): StreamCursorMode {
  const val = String(raw ?? '').toLowerCase();
  if (val === 'always' || val === 'motion' || val === 'never') return val;
  return 'always';
}

export function normalizeBitrateMode(raw: unknown): StreamBitrateMode {
  const val = String(raw ?? '').toLowerCase();
  if (val === 'auto' || val === 'low' || val === 'standard' || val === 'high' || val === 'max') {
    return val;
  }
  return 'auto';
}

export function loadSavedStreamSettings(): StreamSettings {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return DEFAULT_STREAM_SETTINGS;
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_STREAM_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<StreamSettings>;
    return {
      resolution: normalizeResolution(parsed.resolution),
      fps: normalizeFps(parsed.fps),
      optimization: normalizeOptimization(parsed.optimization),
      codec: normalizeCodec(parsed.codec),
      surface: normalizeSurface(parsed.surface),
      cursor: normalizeCursor(parsed.cursor),
      bitrateMode: normalizeBitrateMode(parsed.bitrateMode),
      shareSystemAudio:
        typeof parsed.shareSystemAudio === 'boolean' ? parsed.shareSystemAudio : true,
      includeMic: typeof parsed.includeMic === 'boolean' ? parsed.includeMic : true,
      micDeviceId: typeof parsed.micDeviceId === 'string' ? parsed.micDeviceId : '',
      echoCancellation:
        typeof parsed.echoCancellation === 'boolean' ? parsed.echoCancellation : true,
      noiseSuppression:
        typeof parsed.noiseSuppression === 'boolean' ? parsed.noiseSuppression : true,
      autoGainControl:
        typeof parsed.autoGainControl === 'boolean' ? parsed.autoGainControl : true,
      title: typeof parsed.title === 'string' ? parsed.title.slice(0, 80) : '',
    };
  } catch {
    return DEFAULT_STREAM_SETTINGS;
  }
}

export function saveStreamSettings(settings: StreamSettings): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Non-blocking preference save.
  }
}

export function getResolutionLabel(resolution: StreamResolution): string {
  return STREAM_RESOLUTION_OPTIONS.find((opt) => opt.id === resolution)?.shortLabel ?? '720p';
}

export function getOptimizationLabel(opt: StreamOptimization): string {
  return STREAM_OPTIMIZATION_OPTIONS.find((o) => o.id === opt)?.label ?? 'Equilibrado';
}

export function getCodecLabel(codec: StreamCodec): string {
  return STREAM_CODEC_OPTIONS.find((c) => c.id === codec)?.label ?? 'Auto';
}

export function getSurfaceLabel(surface: StreamSurface): string {
  return STREAM_SURFACE_OPTIONS.find((s) => s.id === surface)?.label ?? 'Tela';
}

// Keep Firestore streamingRooms.quality compliant with existing security rules ('auto' | '720p' | '1080p').
export function mapResolutionToFirestoreQuality(resolution: StreamResolution): StreamQuality {
  if (resolution === '1080p' || resolution === '1440p') return '1080p';
  if (resolution === '720p') return '720p';
  return 'auto';
}

export function getBaseStreamBitrate(resolution: StreamResolution, fps: StreamFps): number {
  if (resolution === '480p') {
    if (fps === 15) return 800_000;
    if (fps === 60) return 1_800_000;
    return 1_200_000;
  }
  if (resolution === '720p') {
    if (fps === 15) return 1_500_000;
    if (fps === 60) return 3_800_000;
    return 2_500_000;
  }
  if (resolution === '1080p') {
    if (fps === 15) return 2_500_000;
    if (fps === 60) return 6_000_000;
    return 4_000_000;
  }
  if (resolution === '1440p') {
    if (fps === 15) return 4_000_000;
    if (fps === 60) return 8_500_000;
    return 6_000_000;
  }
  // auto
  if (fps === 60) return 2_800_000;
  if (fps === 15) return 1_200_000;
  return 1_800_000;
}

export function getStreamBitrate(
  resolution: StreamResolution,
  fps: StreamFps,
  bitrateMode: StreamBitrateMode = 'auto'
): number {
  const base = getBaseStreamBitrate(resolution, fps);
  const mult =
    STREAM_BITRATE_MODE_OPTIONS.find((m) => m.id === bitrateMode)?.multiplier ?? 1.0;
  return Math.max(400_000, Math.min(14_000_000, Math.round(base * mult)));
}

export function getStreamBitrateKbps(
  resolution: StreamResolution,
  fps: StreamFps,
  bitrateMode: StreamBitrateMode = 'auto'
): number {
  return Math.round(getStreamBitrate(resolution, fps, bitrateMode) / 1000);
}

export function getStreamConstraints(
  resolution: StreamResolution,
  fps: StreamFps,
  surface: StreamSurface = 'any',
  cursor: StreamCursorMode = 'always'
): MediaTrackConstraints & { cursor?: StreamCursorMode; displaySurface?: string } {
  const opt =
    STREAM_RESOLUTION_OPTIONS.find((o) => o.id === resolution) ??
    STREAM_RESOLUTION_OPTIONS[2];
  const base: MediaTrackConstraints & { cursor?: StreamCursorMode; displaySurface?: string } =
    resolution === 'auto'
      ? {
          width: { ideal: 1280, max: 1920 },
          height: { ideal: 720, max: 1080 },
          frameRate: { ideal: fps, max: fps },
        }
      : {
          width: { ideal: opt.width, max: opt.width },
          height: { ideal: opt.height, max: opt.height },
          frameRate: { ideal: fps, max: fps },
        };
  if (surface !== 'any') {
    base.displaySurface = surface;
  }
  base.cursor = cursor;
  return base;
}

export function applyTrackOptimization(
  track: MediaStreamTrack | undefined,
  optimization: StreamOptimization
): void {
  if (!track) return;
  try {
    if ('contentHint' in track) {
      if (optimization === 'motion') {
        track.contentHint = 'motion';
      } else if (optimization === 'detail') {
        track.contentHint = 'detail';
      } else {
        track.contentHint = '';
      }
    }
  } catch {
    // Some browsers disallow writing contentHint on certain capture tracks.
  }
}

export function isCodecSupported(codec: StreamCodec): boolean {
  if (codec === 'auto') return true;
  if (typeof MediaRecorder === 'undefined') return true;
  if (codec === 'vp8') {
    return (
      MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus') ||
      MediaRecorder.isTypeSupported('video/webm;codecs=vp8')
    );
  }
  if (codec === 'vp9') {
    return (
      MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus') ||
      MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
    );
  }
  return (
    MediaRecorder.isTypeSupported('video/webm;codecs=h264,opus') ||
    MediaRecorder.isTypeSupported('video/webm;codecs=h264')
  );
}

export function pickRelayMimeType(hasAudio: boolean, preferredCodec: StreamCodec = 'auto'): string {
  const withAudioByCodec: Record<StreamCodec, string[]> = {
    auto: [
      'video/webm;codecs=vp8,opus',
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=h264,opus',
      'video/webm;codecs=vp8',
      'video/webm',
    ],
    vp8: [
      'video/webm;codecs=vp8,opus',
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8',
      'video/webm',
    ],
    vp9: [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm;codecs=vp9',
      'video/webm',
    ],
    h264: [
      'video/webm;codecs=h264,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm;codecs=h264',
      'video/webm',
    ],
  };

  const videoOnlyByCodec: Record<StreamCodec, string[]> = {
    auto: [
      'video/webm;codecs=vp8',
      'video/webm;codecs=vp9',
      'video/webm;codecs=h264',
      'video/webm',
    ],
    vp8: ['video/webm;codecs=vp8', 'video/webm;codecs=vp9', 'video/webm'],
    vp9: ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'],
    h264: ['video/webm;codecs=h264', 'video/webm;codecs=vp8', 'video/webm'],
  };

  const candidates = hasAudio
    ? withAudioByCodec[preferredCodec]
    : videoOnlyByCodec[preferredCodec];

  if (typeof MediaRecorder === 'undefined') {
    return candidates[0];
  }
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return 'video/webm';
}

export interface MixedBroadcastStream {
  stream: MediaStream;
  hasScreenAudio: boolean;
  hasMicAudio: boolean;
  setScreenAudioMuted: (muted: boolean) => void;
  setMicMuted: (muted: boolean) => void;
  cleanup: () => void;
}

// Mixes system/tab audio + microphone through independent GainNodes into one Opus track
// so toggling game audio or mic works instantaneously without restarting MediaRecorder.
export function createRelayMediaStream(
  displayStream: MediaStream,
  micStream: MediaStream | null,
  initialScreenMuted = false,
  initialMicMuted = false
): MixedBroadcastStream {
  const videoTracks = displayStream.getVideoTracks();
  const screenAudioTracks = displayStream.getAudioTracks();
  const micAudioTracks = micStream ? micStream.getAudioTracks() : [];
  const hasScreenAudio = screenAudioTracks.length > 0;
  const hasMicAudio = micAudioTracks.length > 0;

  if (!hasScreenAudio && !hasMicAudio) {
    return {
      stream: new MediaStream([...videoTracks]),
      hasScreenAudio: false,
      hasMicAudio: false,
      setScreenAudioMuted: () => {},
      setMicMuted: () => {},
      cleanup: () => {},
    };
  }

  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (AudioCtx) {
      const ctx = new AudioCtx();
      const dest = ctx.createMediaStreamDestination();
      let screenGain: GainNode | null = null;
      let micGain: GainNode | null = null;

      if (hasScreenAudio) {
        const screenSrc = ctx.createMediaStreamSource(new MediaStream([screenAudioTracks[0]]));
        screenGain = ctx.createGain();
        screenGain.gain.value = initialScreenMuted ? 0 : 1;
        screenSrc.connect(screenGain);
        screenGain.connect(dest);
      }

      if (hasMicAudio) {
        const micSrc = ctx.createMediaStreamSource(new MediaStream([micAudioTracks[0]]));
        micGain = ctx.createGain();
        micGain.gain.value = initialMicMuted ? 0 : 1;
        micSrc.connect(micGain);
        micGain.connect(dest);
      }

      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }

      const mixedTrack = dest.stream.getAudioTracks()[0];
      return {
        stream: new MediaStream([...videoTracks, ...(mixedTrack ? [mixedTrack] : [])]),
        hasScreenAudio,
        hasMicAudio,
        setScreenAudioMuted: (muted: boolean) => {
          if (screenGain) {
            screenGain.gain.setTargetAtTime(muted ? 0 : 1, ctx.currentTime, 0.015);
          }
          for (const t of screenAudioTracks) {
            t.enabled = !muted;
          }
        },
        setMicMuted: (muted: boolean) => {
          if (micGain) {
            micGain.gain.setTargetAtTime(muted ? 0 : 1, ctx.currentTime, 0.015);
          }
          for (const t of micAudioTracks) {
            t.enabled = !muted;
          }
        },
        cleanup: () => {
          void ctx.close().catch(() => {});
        },
      };
    }
  } catch {
    // Fallback below if AudioContext mixing isn't available.
  }

  const fallbackAudio = hasScreenAudio ? screenAudioTracks[0] : micAudioTracks[0];
  return {
    stream: new MediaStream([...videoTracks, ...(fallbackAudio ? [fallbackAudio] : [])]),
    hasScreenAudio,
    hasMicAudio,
    setScreenAudioMuted: (muted: boolean) => {
      for (const t of screenAudioTracks) t.enabled = !muted;
    },
    setMicMuted: (muted: boolean) => {
      for (const t of micAudioTracks) t.enabled = !muted;
    },
    cleanup: () => {},
  };
}

export async function fetchRelayRoomInfo(
  roomId: StreamingRoomId,
  idToken: string
): Promise<RelayRoomInfoResponse | null> {
  try {
    const resp = await fetch(`/api/relay/${encodeURIComponent(roomId)}/info`, {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (!resp.ok) return null;
    const raw = (await resp.json()) as Partial<RelayRoomInfoResponse>;
    return {
      isLive: Boolean(raw.isLive),
      sessionId: raw.sessionId ? String(raw.sessionId) : undefined,
      resolution: normalizeResolution(raw.resolution),
      fps: normalizeFps(raw.fps),
      optimization: normalizeOptimization(raw.optimization),
      codec: normalizeCodec(raw.codec),
      surface: normalizeSurface(raw.surface),
      bitrateMode: normalizeBitrateMode(raw.bitrateMode),
      bitrateKbps: Number(raw.bitrateKbps ?? 2500),
      measuredBitrateKbps: Math.max(0, Number(raw.measuredBitrateKbps ?? 0)),
      uptimeSeconds: Math.max(0, Number(raw.uptimeSeconds ?? 0)),
      hasAudio: Boolean(raw.hasAudio),
      hasMic: Boolean(raw.hasMic),
      title: String(raw.title ?? ''),
      viewerCount: Math.max(0, Number(raw.viewerCount ?? 0)),
      viewers: Array.isArray(raw.viewers)
        ? raw.viewers.map((v) => ({
            uid: String((v as RelayViewerInfo).uid ?? ''),
            name: String((v as RelayViewerInfo).name ?? 'Membro'),
          }))
        : [],
    };
  } catch {
    return null;
  }
}

export async function postRelayMeta(
  roomId: StreamingRoomId,
  sessionId: string,
  idToken: string,
  patch: Partial<{
    hasAudio: boolean;
    hasMic: boolean;
    resolution: StreamResolution;
    fps: StreamFps;
    optimization: StreamOptimization;
    codec: StreamCodec;
    surface: StreamSurface;
    bitrateMode: StreamBitrateMode;
    bitrateKbps: number;
    title: string;
  }>
): Promise<void> {
  try {
    await fetch(`/api/relay/${encodeURIComponent(roomId)}/meta`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ sessionId, ...patch }),
    });
  } catch {
    // Non-blocking live metadata sync.
  }
}

interface RelayPlayerOptions {
  roomId: StreamingRoomId;
  sessionId: string;
  viewerName?: string;
  videoEl: HTMLVideoElement;
  getIdToken: () => Promise<string | null>;
  isMuted: () => boolean;
  onStatus: (status: 'connecting' | 'connected' | 'ended' | 'failed', message?: string) => void;
  onAutoplayBlocked: () => void;
  onMeta?: (meta: RelayStreamMeta) => void;
  onStats?: (stats: PlayerStats) => void;
}

export interface RelayPlayerHandle {
  stop: () => void;
}

export function startRelayPlayer(options: RelayPlayerOptions): RelayPlayerHandle {
  const {
    roomId,
    sessionId,
    viewerName,
    videoEl,
    getIdToken,
    isMuted,
    onStatus,
    onAutoplayBlocked,
    onMeta,
    onStats,
  } = options;
  const abortCtrl = new AbortController();
  let stopped = false;
  let mediaSource: MediaSource | null = null;
  let sourceBuffer: SourceBuffer | null = null;
  let objectUrl: string | null = null;
  let currentMimeType = 'video/webm;codecs=vp8,opus';
  let chunkQueue: ArrayBuffer[] = [];
  let hasStartedPlayback = false;
  let statsTimer: number | null = null;

  const disposeMediaSource = () => {
    chunkQueue = [];
    sourceBuffer = null;
    hasStartedPlayback = false;
    if (mediaSource) {
      try {
        if (mediaSource.readyState === 'open') {
          mediaSource.endOfStream();
        }
      } catch {
        // Ignore endOfStream errors during teardown.
      }
      mediaSource = null;
    }
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
      objectUrl = null;
    }
    if (!stopped) {
      videoEl.removeAttribute('src');
    }
  };

  const pumpQueue = () => {
    if (stopped || !sourceBuffer || sourceBuffer.updating) return;
    if (chunkQueue.length === 0) return;

    // Keep buffered memory tight so long live streams stay responsive with low latency.
    try {
      if (sourceBuffer.buffered.length > 0 && videoEl.currentTime > 10) {
        const start = sourceBuffer.buffered.start(0);
        const safeEnd = videoEl.currentTime - 5;
        if (safeEnd > start + 2) {
          sourceBuffer.remove(start, safeEnd);
          return;
        }
      }
    } catch {
      // Non-blocking trim failure.
    }

    const nextChunk = chunkQueue.shift();
    if (!nextChunk) return;

    try {
      sourceBuffer.appendBuffer(nextChunk);
      if (!hasStartedPlayback) {
        hasStartedPlayback = true;
        onStatus('connected');
      }
      // Keep playback near the live edge like Discord Web.
      if (sourceBuffer.buffered.length > 0 && !videoEl.seeking) {
        const bufStart = sourceBuffer.buffered.start(0);
        const liveEdge = sourceBuffer.buffered.end(sourceBuffer.buffered.length - 1);
        if (videoEl.currentTime < bufStart || liveEdge - videoEl.currentTime > 2.6) {
          videoEl.currentTime = Math.max(bufStart, liveEdge - 0.55);
        }
      }
      if (videoEl.paused) {
        videoEl.muted = isMuted();
        videoEl.play().catch(() => {
          if (!isMuted()) {
            videoEl.muted = true;
            onAutoplayBlocked();
            videoEl.play().catch(() => {});
          }
        });
      }
    } catch (err) {
      const name = (err as { name?: string })?.name ?? '';
      if (name === 'QuotaExceededError') {
        try {
          if (sourceBuffer.buffered.length > 0) {
            const start = sourceBuffer.buffered.start(0);
            const end = Math.max(start + 1, videoEl.currentTime - 1.5);
            sourceBuffer.remove(start, end);
            chunkQueue.unshift(nextChunk);
            return;
          }
        } catch {
          // Clear queue below if trim fails.
        }
      }
      console.warn('Erro ao anexar bloco de vídeo da transmissão:', err);
      chunkQueue = [];
    }
  };

  const resolveSupportedMime = (requested: string): string | null => {
    if (typeof MediaSource === 'undefined') return null;
    const candidates = [
      requested,
      'video/webm;codecs=vp8,opus',
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=h264,opus',
      'video/webm;codecs=vp8',
      'video/webm',
    ];
    for (const mime of candidates) {
      if (mime && MediaSource.isTypeSupported(mime)) {
        return mime;
      }
    }
    return null;
  };

  const initMediaSource = (mimeType: string) => {
    disposeMediaSource();
    const resolved = resolveSupportedMime(mimeType);
    if (!resolved) {
      onStatus('failed', 'Seu navegador não suporta reprodução WebM ao vivo.');
      return;
    }
    currentMimeType = resolved;
    const ms = new MediaSource();
    mediaSource = ms;
    objectUrl = URL.createObjectURL(ms);
    videoEl.srcObject = null;
    videoEl.src = objectUrl;
    videoEl.muted = isMuted();

    ms.addEventListener(
      'sourceopen',
      () => {
        if (stopped || mediaSource !== ms) return;
        try {
          const sb = ms.addSourceBuffer(currentMimeType);
          sb.mode = 'sequence';
          sb.addEventListener('updateend', pumpQueue);
          sourceBuffer = sb;
          pumpQueue();
        } catch (err) {
          console.error('Erro ao inicializar reprodutor de vídeo:', err);
          onStatus('failed', 'Não foi possível inicializar o player desta transmissão.');
        }
      },
      { once: true }
    );
  };

  const parseMetaFrame = (payload: Uint8Array<ArrayBufferLike>): RelayStreamMeta => {
    try {
      const raw = JSON.parse(new TextDecoder().decode(payload)) as Record<string, unknown>;
      return {
        mimeType: String(raw.mimeType ?? 'video/webm;codecs=vp8,opus'),
        hasAudio: Boolean(raw.hasAudio),
        hasMic: Boolean(raw.hasMic),
        resolution: normalizeResolution(raw.resolution),
        fps: normalizeFps(raw.fps),
        optimization: normalizeOptimization(raw.optimization),
        codec: normalizeCodec(raw.codec),
        surface: normalizeSurface(raw.surface),
        bitrateMode: normalizeBitrateMode(raw.bitrateMode),
        bitrateKbps: Number(raw.bitrateKbps ?? 2500),
        measuredBitrateKbps: Math.max(0, Number(raw.measuredBitrateKbps ?? 0)),
        title: String(raw.title ?? ''),
        viewerCount: Math.max(0, Number(raw.viewerCount ?? 0)),
        uptimeSeconds: Math.max(0, Number(raw.uptimeSeconds ?? 0)),
      };
    } catch {
      return {
        mimeType: 'video/webm;codecs=vp8,opus',
        hasAudio: true,
        hasMic: false,
        resolution: '720p',
        fps: 30,
        optimization: 'balanced',
        codec: 'auto',
        surface: 'any',
        bitrateMode: 'auto',
        bitrateKbps: 2500,
        measuredBitrateKbps: 0,
        title: '',
        viewerCount: 0,
        uptimeSeconds: 0,
      };
    }
  };

  if (onStats) {
    statsTimer = window.setInterval(() => {
      if (stopped) return;
      let bufferSeconds = 0;
      if (sourceBuffer && sourceBuffer.buffered.length > 0) {
        const edge = sourceBuffer.buffered.end(sourceBuffer.buffered.length - 1);
        bufferSeconds = Math.max(0, Number((edge - videoEl.currentTime).toFixed(2)));
      }
      const quality =
        typeof videoEl.getVideoPlaybackQuality === 'function'
          ? videoEl.getVideoPlaybackQuality()
          : null;
      onStats({
        bufferSeconds,
        droppedFrames: quality ? quality.droppedVideoFrames : 0,
        decodedFrames: quality ? quality.totalVideoFrames : 0,
      });
    }, 1000);
  }

  const run = async () => {
    onStatus('connecting');
    try {
      const idToken = await getIdToken();
      if (stopped) return;
      if (!idToken) {
        onStatus('failed', 'Sessão expirada. Faça login novamente.');
        return;
      }

      const nameParam = (viewerName ?? 'Membro').trim().slice(0, 40) || 'Membro';
      const url =
        `/api/relay/${encodeURIComponent(roomId)}/stream` +
        `?sessionId=${encodeURIComponent(sessionId)}` +
        `&name=${encodeURIComponent(nameParam)}`;

      const resp = await fetch(url, {
        method: 'GET',
        headers: { Authorization: `Bearer ${idToken}` },
        signal: abortCtrl.signal,
      });

      if (!resp.ok || !resp.body) {
        if (resp.status === 404) {
          onStatus('ended', 'A transmissão nesta sala foi encerrada.');
        } else if (resp.status === 401 || resp.status === 403) {
          onStatus('failed', 'Sem permissão para assistir a esta transmissão.');
        } else {
          onStatus('failed', 'Não foi possível conectar ao servidor da guilda.');
        }
        return;
      }

      const reader = resp.body.getReader();
      let pending: Uint8Array<ArrayBufferLike> = new Uint8Array(0);

      const concatBytes = (
        a: Uint8Array<ArrayBufferLike>,
        b: Uint8Array<ArrayBufferLike>
      ): Uint8Array<ArrayBufferLike> => {
        if (a.length === 0) return b;
        const out = new Uint8Array(a.length + b.length);
        out.set(a, 0);
        out.set(b, a.length);
        return out;
      };

      while (!stopped) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;

        pending = concatBytes(pending, value);

        while (pending.byteLength >= 5) {
          const type = pending[0];
          const view = new DataView(pending.buffer, pending.byteOffset, 5);
          const length = view.getUint32(1, false);
          if (pending.byteLength < 5 + length) break;

          const payload = pending.slice(5, 5 + length);
          pending = pending.slice(5 + length);

          if (type === RELAY_FRAME_PING) {
            continue;
          }
          if (type === RELAY_FRAME_ENDED) {
            onStatus('ended', 'A transmissão nesta sala foi encerrada.');
            disposeMediaSource();
            return;
          }
          if (type === RELAY_FRAME_META) {
            const meta = parseMetaFrame(payload);
            onMeta?.(meta);
            if (!mediaSource) {
              initMediaSource(meta.mimeType);
            }
            continue;
          }
          if (type === RELAY_FRAME_RESET) {
            const meta = parseMetaFrame(payload);
            onMeta?.(meta);
            // Recreate MediaSource cleanly on epoch reset so Chromium never freezes on a new EBML init header.
            initMediaSource(meta.mimeType);
            continue;
          }
          if (type === RELAY_FRAME_CHUNK) {
            if (!mediaSource) {
              initMediaSource(currentMimeType);
            }
            const bufferCopy = new Uint8Array(payload).buffer;
            chunkQueue.push(bufferCopy);
            if (chunkQueue.length > 24) {
              chunkQueue.splice(0, chunkQueue.length - 12);
            }
            pumpQueue();
          }
        }
      }

      if (!stopped) {
        onStatus('ended', 'A conexão com a transmissão foi encerrada.');
      }
    } catch (err) {
      if (stopped || (err as { name?: string })?.name === 'AbortError') return;
      console.error('Erro ao reproduzir transmissão central:', err);
      onStatus('failed', 'Falha na conexão com o servidor de transmissão.');
    }
  };

  void run();

  return {
    stop: () => {
      stopped = true;
      if (statsTimer !== null) window.clearInterval(statsTimer);
      abortCtrl.abort();
      disposeMediaSource();
    },
  };
}
