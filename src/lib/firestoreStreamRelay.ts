import {
  deleteDoc,
  doc,
  onSnapshot,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import { db } from './firebase';
import { type StreamSettings, type VoiceRoomId } from './voiceRooms';

export interface FirestoreRelayFrame {
  sessionId: string;
  frame: string;
  width: number;
  height: number;
  seq: number;
  ts: number;
}

export interface FirestoreRelayBroadcasterHandle {
  triggerImmediateFrame: () => void;
  stop: () => void;
}

const COLLECTION_NAME = 'voiceStreamFrames';
const MAX_SAFE_FRAME_CHARS = 360_000;
const HARD_RULE_FRAME_CHARS = 420_000;
const DEFAULT_FRAME_SPACING_MS = 700;

export function makeStreamFrameDocId(roomId: VoiceRoomId, broadcasterUid: string): string {
  const safeUid = broadcasterUid.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 96);
  return `${roomId}_${safeUid}`;
}

function detectPreferredMime(): 'image/webp' | 'image/jpeg' {
  try {
    const probe = document.createElement('canvas');
    probe.width = 4;
    probe.height = 4;
    if (probe.toDataURL('image/webp', 0.78).startsWith('data:image/webp')) {
      return 'image/webp';
    }
  } catch {
    // Fallback to JPEG below
  }
  return 'image/jpeg';
}

/**
 * Cloud relay broadcaster backed by a single overwritten Firestore document per
 * active broadcaster. Works across every network, URL (ais-dev / ais-pre), and
 * Cloud Run container instance with zero WebSockets.
 *
 * Only runs while at least one viewer is actively requesting frames via
 * `relay-request` / `relay-keepalive` signals.
 */
export function startFirestoreRelayBroadcaster(params: {
  roomId: VoiceRoomId;
  broadcasterUid: string;
  sessionId: string;
  stream: MediaStream;
  settings: StreamSettings;
  onActiveChange?: (active: boolean) => void;
}): FirestoreRelayBroadcasterHandle {
  const { roomId, broadcasterUid, sessionId, stream, settings, onActiveChange } = params;
  const docId = makeStreamFrameDocId(roomId, broadcasterUid);
  const frameDocRef = doc(db, COLLECTION_NAME, docId);

  let stopped = false;
  let seq = 0;
  let inFlight = false;
  let timer: number | null = null;

  // Mount hidden <video> inside DOM so Chromium/Safari never freeze decoding in background tabs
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

  const preferredMime = detectPreferredMime();
  const maxWidth = settings.resolution === '480p' ? 960 : 1280;
  const maxHeight = settings.resolution === '480p' ? 540 : 1080;
  const qualityLadder =
    settings.profile === 'detail' ? [0.78, 0.68, 0.58, 0.48] : [0.72, 0.62, 0.52, 0.44];
  const spacingMs = settings.profile === 'detail' ? 720 : 620;

  onActiveChange?.(true);

  const scheduleNext = (delayMs: number) => {
    if (stopped) return;
    if (timer !== null) {
      window.clearTimeout(timer);
    }
    timer = window.setTimeout(() => {
      void pushOneFrame();
    }, delayMs);
  };

  const captureDataUrl = (): { frame: string; width: number; height: number } | null => {
    if (!ctx || video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) {
      return null;
    }
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const scale = Math.min(1, maxWidth / vw, maxHeight / vh);
    const width = Math.max(16, Math.min(1920, Math.round(vw * scale)));
    const height = Math.max(16, Math.min(1080, Math.round(vh * scale)));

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
      if (candidate.length <= MAX_SAFE_FRAME_CHARS) break;
    }

    // If still above the Firestore rule ceiling (e.g. ultra-detailed static scene),
    // downscale slightly so frames are never rejected by rules.
    if (dataUrl.length > HARD_RULE_FRAME_CHARS) {
      const fallbackScale = 0.75;
      const fw = Math.max(16, Math.round(width * fallbackScale));
      const fh = Math.max(16, Math.round(height * fallbackScale));
      canvas.width = fw;
      canvas.height = fh;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(video, 0, 0, fw, fh);
      dataUrl = canvas.toDataURL(preferredMime, 0.48);
      if (dataUrl.length > HARD_RULE_FRAME_CHARS) {
        dataUrl = canvas.toDataURL('image/jpeg', 0.42);
      }
      if (dataUrl.length < 64 || dataUrl.length > HARD_RULE_FRAME_CHARS) {
        return null;
      }
      return { frame: dataUrl, width: fw, height: fh };
    }

    if (dataUrl.length < 64) return null;
    return { frame: dataUrl, width, height };
  };

  const pushOneFrame = async () => {
    if (stopped || inFlight) return;
    inFlight = true;
    const startedAt = Date.now();
    try {
      const captured = captureDataUrl();
      if (captured && !stopped) {
        seq += 1;
        await setDoc(frameDocRef, {
          roomId,
          broadcasterUid,
          sessionId: sessionId.slice(0, 80) || 'default',
          frame: captured.frame,
          width: captured.width,
          height: captured.height,
          seq,
          updatedAt: serverTimestamp(),
        });
      }
    } catch {
      // Transient Firestore write error; next tick retries cleanly
    } finally {
      inFlight = false;
      if (!stopped) {
        const elapsed = Date.now() - startedAt;
        const target = Math.max(200, (spacingMs || DEFAULT_FRAME_SPACING_MS) - elapsed);
        scheduleNext(target);
      }
    }
  };

  void pushOneFrame();

  return {
    triggerImmediateFrame: () => {
      if (stopped || inFlight) return;
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
      void pushOneFrame();
    },
    stop: () => {
      if (stopped) return;
      stopped = true;
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
      video.srcObject = null;
      video.remove();
      onActiveChange?.(false);
      void deleteDoc(frameDocRef).catch(() => {});
    },
  };
}

/**
 * Subscribes to live screen frames from the shared Firestore document so any
 * viewer on any network, URL, or instance receives the stream cleanly.
 */
export function subscribeFirestoreRelayStream(params: {
  roomId: VoiceRoomId;
  broadcasterUid: string;
  sessionId?: string;
  onFrame: (msg: FirestoreRelayFrame) => void;
  onError?: () => void;
}): () => void {
  const { roomId, broadcasterUid, sessionId, onFrame, onError } = params;
  const docId = makeStreamFrameDocId(roomId, broadcasterUid);
  const frameDocRef = doc(db, COLLECTION_NAME, docId);
  let closed = false;
  let lastSeq = 0;

  const unsub = onSnapshot(
    frameDocRef,
    (snap) => {
      if (closed || !snap.exists()) return;
      const data = snap.data();
      const frame = typeof data.frame === 'string' ? data.frame : '';
      const frameSessionId = typeof data.sessionId === 'string' ? data.sessionId : '';
      const seq = Number(data.seq ?? 0);
      if (!frame || !frame.startsWith('data:image/')) return;
      if (sessionId && frameSessionId && frameSessionId !== sessionId) return;
      if (seq > 0 && seq === lastSeq) return;
      // Allow sequence reset when broadcaster starts a new session
      lastSeq = seq;
      onFrame({
        sessionId: frameSessionId || sessionId || 'default',
        frame,
        width: Number(data.width ?? 0),
        height: Number(data.height ?? 0),
        seq,
        ts: Date.now(),
      });
    },
    () => {
      if (!closed) {
        onError?.();
      }
    }
  );

  return () => {
    closed = true;
    unsub();
  };
}
