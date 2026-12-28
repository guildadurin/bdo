import { type StreamSettings, type VoiceRoomId } from './voiceRooms';

export interface RelayFrameMessage {
  sessionId: string;
  frame: string;
  width: number;
  height: number;
  seq: number;
  ts: number;
}

/**
 * Periodically checks if any viewer is listening on the HTTPS SSE relay fallback
 * and, ONLY when relayViewers > 0, captures compressed JPEG frames from the local
 * screen share stream and uploads them to /api/stream-relay/frame.
 * Zero WebSockets are used anywhere.
 */
export function startRelayBroadcaster(params: {
  roomId: VoiceRoomId;
  broadcasterUid: string;
  sessionId: string;
  stream: MediaStream;
  settings: StreamSettings;
  onRelayActiveChange?: (active: boolean) => void;
}): () => void {
  const { roomId, broadcasterUid, sessionId, stream, settings, onRelayActiveChange } = params;
  let stopped = false;
  let pushing = false;
  let relayActive = false;

  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.srcObject = stream;
  void video.play().catch(() => {});

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { alpha: false });
  if (ctx) {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
  }

  // Detect WebP canvas encoding support once (30-40% sharper than JPEG at same size)
  let preferredMime: 'image/webp' | 'image/jpeg' = 'image/webp';
  try {
    const probe = document.createElement('canvas');
    probe.width = 4;
    probe.height = 4;
    if (!probe.toDataURL('image/webp', 0.8).startsWith('data:image/webp')) {
      preferredMime = 'image/jpeg';
    }
  } catch {
    preferredMime = 'image/jpeg';
  }

  const maxDim =
    settings.resolution === '1440p'
      ? 1920
      : settings.resolution === '1080p' || settings.resolution === 'source'
        ? 1600
        : settings.resolution === '480p'
          ? 960
          : 1280;
  const intervalMs = settings.profile === 'detail' ? 320 : settings.fps >= 30 ? 230 : 320;
  const qualityLadder =
    settings.profile === 'detail' ? [0.9, 0.84, 0.76, 0.66] : [0.86, 0.78, 0.7, 0.6];
  const MAX_SAFE_LEN = 880_000;

  const sendFrame = async () => {
    if (stopped || pushing || !ctx || video.readyState < 2) return;
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (!vw || !vh) return;

    const scale = Math.min(1, maxDim / vw);
    const width = Math.max(16, Math.round(vw * scale));
    const height = Math.max(16, Math.round(vh * scale));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
    }

    ctx.drawImage(video, 0, 0, width, height);
    let dataUrl = '';
    for (const q of qualityLadder) {
      const candidate = canvas.toDataURL(preferredMime, q);
      dataUrl = candidate;
      if (candidate.length <= MAX_SAFE_LEN) break;
    }
    if (!dataUrl || dataUrl.length > MAX_SAFE_LEN) return;

    pushing = true;
    try {
      const res = await fetch('/api/stream-relay/frame', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          roomId,
          broadcasterUid,
          sessionId,
          width,
          height,
          frame: dataUrl,
        }),
      });
      if (res.ok) {
        const json = (await res.json()) as { relayViewers?: number };
        const nextActive = Number(json.relayViewers ?? 0) > 0;
        if (nextActive !== relayActive) {
          relayActive = nextActive;
          onRelayActiveChange?.(relayActive);
        }
      }
    } catch {
      // Transient network hiccup; retry on next tick
    } finally {
      pushing = false;
    }
  };

  let frameTimer: number | null = null;

  const checkStatus = async () => {
    if (stopped) return;
    try {
      const url = `/api/stream-relay/status?roomId=${encodeURIComponent(
        roomId
      )}&broadcasterUid=${encodeURIComponent(broadcasterUid)}`;
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as { relayViewers?: number };
      const needed = Number(data.relayViewers ?? 0) > 0;
      if (needed !== relayActive) {
        relayActive = needed;
        onRelayActiveChange?.(relayActive);
      }
      if (needed && frameTimer === null) {
        void sendFrame();
        frameTimer = window.setInterval(() => {
          void sendFrame();
        }, intervalMs);
      } else if (!needed && frameTimer !== null) {
        window.clearInterval(frameTimer);
        frameTimer = null;
      }
    } catch {
      // Ignore transient poll error
    }
  };

  void checkStatus();
  const statusTimer = window.setInterval(() => {
    void checkStatus();
  }, 2000);

  return () => {
    stopped = true;
    window.clearInterval(statusTimer);
    if (frameTimer !== null) {
      window.clearInterval(frameTimer);
      frameTimer = null;
    }
    video.srcObject = null;
    onRelayActiveChange?.(false);
    void fetch(
      `/api/stream-relay/stop?roomId=${encodeURIComponent(
        roomId
      )}&broadcasterUid=${encodeURIComponent(broadcasterUid)}`,
      { method: 'DELETE' }
    ).catch(() => {});
  };
}

/**
 * Subscribes to live screen frames over HTTPS Server-Sent Events (no WebSocket).
 */
export function subscribeRelayStream(params: {
  roomId: VoiceRoomId;
  broadcasterUid: string;
  sessionId?: string;
  onFrame: (msg: RelayFrameMessage) => void;
  onStopped?: () => void;
  onError?: () => void;
}): () => void {
  const { roomId, broadcasterUid, sessionId, onFrame, onStopped, onError } = params;
  const qs = new URLSearchParams({
    roomId,
    broadcasterUid,
    ...(sessionId ? { sessionId } : {}),
  });
  const es = new EventSource(`/api/stream-relay/events?${qs.toString()}`);

  es.addEventListener('frame', (ev) => {
    try {
      const parsed = JSON.parse((ev as MessageEvent).data) as RelayFrameMessage;
      if (parsed?.frame && parsed.frame.startsWith('data:image/')) {
        onFrame(parsed);
      }
    } catch {
      // Malformed frame
    }
  });

  es.addEventListener('stopped', () => {
    onStopped?.();
  });

  es.onerror = () => {
    onError?.();
  };

  return () => {
    es.close();
  };
}
