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
 * Checks if any viewer is listening via SSE or HTTPS polling and, ONLY when
 * relayViewers > 0, captures crisp WebP/JPEG frames from the local screen share
 * stream and uploads them sequentially to /api/stream-relay/frame.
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
  let relayActive = false;
  let loopRunning = false;

  // Mount video hidden inside DOM so Chromium/Safari never freeze decoding in background tabs
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.autoplay = true;
  video.style.cssText =
    'position:fixed;width:2px;height:2px;opacity:0.01;pointer-events:none;left:-9999px;top:-9999px;';
  video.srcObject = stream;
  document.body.appendChild(video);
  void video.play().catch(() => {});

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { alpha: false });
  if (ctx) {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
  }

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
      ? 1600
      : settings.resolution === '1080p' || settings.resolution === 'source'
        ? 1440
        : settings.resolution === '480p'
          ? 960
          : 1280;
  const targetSpacingMs = settings.profile === 'detail' ? 240 : 190;
  const qualityLadder =
    settings.profile === 'detail' ? [0.85, 0.78, 0.7, 0.62] : [0.8, 0.72, 0.65, 0.56];
  const MAX_SAFE_LEN = 480_000;

  let frameTimeout: number | null = null;

  const scheduleNextFrame = (delayMs: number) => {
    if (stopped || !relayActive) {
      loopRunning = false;
      return;
    }
    frameTimeout = window.setTimeout(() => {
      void pushFrameAndLoop();
    }, delayMs);
  };

  const pushFrameAndLoop = async () => {
    if (stopped || !relayActive) {
      loopRunning = false;
      return;
    }
    const startedAt = Date.now();
    try {
      if (ctx && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
        const vw = video.videoWidth;
        const vh = video.videoHeight;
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

        if (dataUrl && dataUrl.length <= 880_000) {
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
        }
      }
    } catch {
      // Transient network hiccup; retry smoothly
    }

    const elapsed = Date.now() - startedAt;
    scheduleNextFrame(Math.max(40, targetSpacingMs - elapsed));
  };

  const ensureLoop = () => {
    if (!loopRunning && relayActive && !stopped) {
      loopRunning = true;
      void pushFrameAndLoop();
    }
  };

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
      if (needed) {
        ensureLoop();
      }
    } catch {
      // Ignore transient poll error
    }
  };

  void checkStatus();
  const statusTimer = window.setInterval(() => {
    void checkStatus();
  }, 1000);

  return () => {
    stopped = true;
    relayActive = false;
    window.clearInterval(statusTimer);
    if (frameTimeout !== null) {
      window.clearTimeout(frameTimeout);
      frameTimeout = null;
    }
    video.srcObject = null;
    video.remove();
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
 * Subscribes to live screen frames using HTTPS SSE with automatic HTTPS polling
 * fallback so viewers behind strict proxies/carriers always see the live image.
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
  let closed = false;
  let lastSeq = 0;
  let lastFrameAt = 0;
  const viewerId = `v_${Math.random().toString(36).slice(2, 10)}_${Date.now()}`;

  const emitFrame = (msg: RelayFrameMessage) => {
    if (closed || !msg?.frame || !msg.frame.startsWith('data:image/')) return;
    if (msg.seq && msg.seq <= lastSeq) return;
    lastSeq = Math.max(lastSeq, msg.seq || 0);
    lastFrameAt = Date.now();
    onFrame(msg);
  };

  const qs = new URLSearchParams({
    roomId,
    broadcasterUid,
    ...(sessionId ? { sessionId } : {}),
  });
  const es = new EventSource(`/api/stream-relay/events?${qs.toString()}`);

  es.addEventListener('frame', (ev) => {
    try {
      const parsed = JSON.parse((ev as MessageEvent).data) as RelayFrameMessage;
      emitFrame(parsed);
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

  // Automatic HTTPS polling safety net (activates immediately and stays active if SSE is buffered)
  let pollTimer: number | null = null;
  const pollLatest = async () => {
    if (closed) return;
    const sseQuiet = Date.now() - lastFrameAt > 1500;
    if (sseQuiet) {
      try {
        const pollQs = new URLSearchParams({
          roomId,
          broadcasterUid,
          viewerId,
          afterSeq: String(lastSeq),
          ...(sessionId ? { sessionId } : {}),
        });
        const res = await fetch(`/api/stream-relay/latest?${pollQs.toString()}`, {
          cache: 'no-store',
        });
        if (res.ok) {
          const data = (await res.json()) as {
            unchanged?: boolean;
            frame?: string;
            sessionId?: string;
            width?: number;
            height?: number;
            seq?: number;
            ts?: number;
          };
          if (!data.unchanged && data.frame) {
            emitFrame({
              sessionId: data.sessionId || sessionId || '',
              frame: data.frame,
              width: data.width || 0,
              height: data.height || 0,
              seq: data.seq || lastSeq + 1,
              ts: data.ts || Date.now(),
            });
          }
        }
      } catch {
        // Retry next tick
      }
    }
    if (!closed) {
      pollTimer = window.setTimeout(() => {
        void pollLatest();
      }, sseQuiet ? 260 : 1200);
    }
  };

  void pollLatest();

  return () => {
    closed = true;
    es.close();
    if (pollTimer !== null) {
      window.clearTimeout(pollTimer);
    }
  };
}
