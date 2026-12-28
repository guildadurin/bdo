import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { useCallback, useEffect, useRef, useState } from 'react';
import { db } from './firebase';
import { type MemberRank } from './guildData';
import {
  startFirestoreRelayBroadcaster,
  subscribeFirestoreRelayStream,
  type FirestoreRelayBroadcasterHandle,
} from './firestoreStreamRelay';
import { startRelayBroadcaster, subscribeRelayStream } from './streamRelayClient';
import {
  fetchRtcConfig,
  formatStreamQualityLabel,
  getMinStreamBitrate,
  getResolutionDimensions,
  getStreamBitrate,
  makeParticipantDocId,
  makeSignalId,
  type AudioSettings,
  type StreamSettings,
  type VoiceParticipantRecord,
  type VoiceRoomId,
  VOICE_HEARTBEAT_MS,
} from './voiceRooms';

export type WatchConnectionState = 'connecting' | 'connected' | 'relay' | 'failed';

export interface WatchedStreamState {
  broadcasterUid: string;
  sessionId: string;
  state: WatchConnectionState;
  mode: 'webrtc' | 'relay';
  relaySource?: 'http' | 'cloud';
  stream: MediaStream | null;
  relayFrame: string | null;
  relayWidth: number;
  relayHeight: number;
  error?: string;
}

interface UseVoiceRoomRtcParams {
  uid: string | null;
  displayName: string;
  familyName: string;
  avatarUrl: string;
  rank: MemberRank;
  isVerified: boolean;
  joinedRoomId: VoiceRoomId | null;
  roomParticipants: VoiceParticipantRecord[];
  audioSettings: AudioSettings;
  onNotice: (type: 'ok' | 'err', text: string) => void;
}

interface PeerEntry {
  pc: RTCPeerConnection;
  sessionId: string;
  pendingIce: RTCIceCandidateInit[];
  remoteDescSet: boolean;
  restartedOnce: boolean;
}

const MAX_SIGNAL_PAYLOAD = 27_500;

function preferSharpVideoCodecs(pc: RTCPeerConnection, track: MediaStreamTrack): void {
  if (typeof RTCRtpSender.getCapabilities !== 'function') return;
  const caps = RTCRtpSender.getCapabilities('video');
  if (!caps?.codecs?.length) return;

  const transceiver = pc.getTransceivers().find((t) => t.sender?.track === track);
  if (!transceiver || typeof transceiver.setCodecPreferences !== 'function') return;

  const rankMime = (mime: string): number => {
    const m = mime.toLowerCase();
    if (m === 'video/vp9') return 0;
    if (m === 'video/h264') return 1;
    if (m === 'video/av1') return 2;
    if (m === 'video/vp8') return 3;
    return 4;
  };

  const sorted = [...caps.codecs].sort((a, b) => rankMime(a.mimeType) - rankMime(b.mimeType));
  try {
    transceiver.setCodecPreferences(sorted);
  } catch {
    // Ignore unsupported codec preferences
  }
}

function boostVideoSdpBitrate(sdp: string, maxBps: number, minBps: number): string {
  const maxKbps = Math.max(600, Math.round(maxBps / 1000));
  const minKbps = Math.max(300, Math.round(minBps / 1000));
  const startKbps = Math.max(minKbps, Math.round(maxKbps * 0.65));

  const lines = sdp.split('\r\n');
  const out: string[] = [];
  let inVideo = false;
  let insertedBandwidth = false;
  const videoPayloadTypes = new Set<string>();

  for (const line of lines) {
    if (line.startsWith('m=video ')) {
      inVideo = true;
      insertedBandwidth = false;
      const parts = line.split(' ');
      parts.slice(3).forEach((pt) => {
        if (/^\d+$/.test(pt)) videoPayloadTypes.add(pt);
      });
      out.push(line);
      continue;
    }
    if (line.startsWith('m=')) {
      inVideo = false;
      out.push(line);
      continue;
    }

    if (inVideo && (line.startsWith('b=AS:') || line.startsWith('b=TIAS:'))) {
      continue;
    }

    if (inVideo && line.startsWith('c=IN ') && !insertedBandwidth) {
      out.push(line);
      out.push(`b=AS:${maxKbps}`);
      out.push(`b=TIAS:${Math.round(maxKbps * 1000)}`);
      insertedBandwidth = true;
      continue;
    }

    if (inVideo && line.startsWith('a=fmtp:')) {
      const match = /^a=fmtp:(\d+)\s+(.*)$/.exec(line);
      if (match && videoPayloadTypes.has(match[1])) {
        const pt = match[1];
        const params = match[2];
        // Avoid injecting into RTX/FEC lines (apt=...)
        if (!params.includes('apt=')) {
          const filtered = params
            .split(';')
            .map((p) => p.trim())
            .filter(
              (p) =>
                p &&
                !p.startsWith('x-google-min-bitrate=') &&
                !p.startsWith('x-google-max-bitrate=') &&
                !p.startsWith('x-google-start-bitrate=')
            );
          filtered.push(
            `x-google-min-bitrate=${minKbps}`,
            `x-google-start-bitrate=${startKbps}`,
            `x-google-max-bitrate=${maxKbps}`
          );
          out.push(`a=fmtp:${pt} ${filtered.join(';')}`);
          continue;
        }
      }
    }

    out.push(line);
  }

  return out.join('\r\n');
}

export function useVoiceRoomRtc(params: UseVoiceRoomRtcParams) {
  const {
    uid,
    displayName,
    familyName,
    avatarUrl,
    rank,
    isVerified,
    joinedRoomId,
    roomParticipants,
    audioSettings,
    onNotice,
  } = params;

  const [muted, setMuted] = useState(false);
  const [deafened, setDeafened] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [handRaised, setHandRaised] = useState(false);
  const [cameraOn, setCameraOn] = useState(false);
  const [localCameraStream, setLocalCameraStream] = useState<MediaStream | null>(null);
  const [localScreenStream, setLocalScreenStream] = useState<MediaStream | null>(null);
  const [localScreenSessionId, setLocalScreenSessionId] = useState<string | null>(null);
  const [localScreenQuality, setLocalScreenQuality] = useState<string>('');
  const [localScreenHasAudio, setLocalScreenHasAudio] = useState(false);
  const [httpRelayServing, setHttpRelayServing] = useState(false);
  const [cloudRelayServing, setCloudRelayServing] = useState(false);
  const relayServing = httpRelayServing || cloudRelayServing;
  const [hasTurnServer, setHasTurnServer] = useState(false);
  const [remoteVoiceStreams, setRemoteVoiceStreams] = useState<Record<string, MediaStream>>({});
  const [remoteCameraStreams, setRemoteCameraStreams] = useState<Record<string, MediaStream>>({});
  const [watchedStreams, setWatchedStreams] = useState<Record<string, WatchedStreamState>>({});
  const [remoteSpeakingMap, setRemoteSpeakingMap] = useState<Record<string, boolean>>({});
  const [micAvailable, setMicAvailable] = useState(true);

  const localMicStreamRef = useRef<MediaStream | null>(null);
  const localScreenStreamRef = useRef<MediaStream | null>(null);
  const localScreenSessionRef = useRef<string | null>(null);
  const localScreenSettingsRef = useRef<StreamSettings | null>(null);
  const localCameraStreamRef = useRef<MediaStream | null>(null);
  const localCameraSessionRef = useRef<string | null>(null);
  const stopRelayBroadcastRef = useRef<(() => void) | null>(null);
  const firestoreRelayHandleRef = useRef<FirestoreRelayBroadcasterHandle | null>(null);
  const firestoreRelayViewersRef = useRef<Map<string, number>>(new Map());
  const httpRelayServingRef = useRef(httpRelayServing);
  httpRelayServingRef.current = httpRelayServing;
  const cloudRelayServingRef = useRef(cloudRelayServing);
  cloudRelayServingRef.current = cloudRelayServing;

  const rtcConfigRef = useRef<RTCConfiguration>({
    iceServers: [
      { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
      { urls: ['stun:stun2.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] },
    ],
    iceCandidatePoolSize: 6,
  });

  const screenOutPeersRef = useRef<Map<string, PeerEntry>>(new Map());
  const screenInPeersRef = useRef<Map<string, PeerEntry>>(new Map());
  const voicePeersRef = useRef<Map<string, PeerEntry>>(new Map());
  const cameraOutPeersRef = useRef<Map<string, PeerEntry>>(new Map());
  const cameraInPeersRef = useRef<Map<string, PeerEntry>>(new Map());
  const relaySubsRef = useRef<Map<string, () => void>>(new Map());
  const firestoreRelaySubsRef = useRef<Map<string, () => void>>(new Map());
  const relayKeepaliveTimersRef = useRef<Map<string, number>>(new Map());
  const lastHttpRelayFrameAtRef = useRef<Map<string, number>>(new Map());
  const pendingWatchRef = useRef<{
    broadcasterUid: string;
    sessionId: string;
    roomId?: VoiceRoomId;
  } | null>(null);
  const watchTimersRef = useRef<Map<string, number>>(new Map());
  const statsTimersRef = useRef<Map<string, number>>(new Map());
  const verifiedWebRtcFramesRef = useRef<Set<string>>(new Set());
  const activeWatchedTargetsRef = useRef<Map<string, string>>(new Map());
  const processedSignalsRef = useRef<Set<string>>(new Set());

  const joinedRoomRef = useRef<VoiceRoomId | null>(joinedRoomId);
  joinedRoomRef.current = joinedRoomId;
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const deafenedRef = useRef(deafened);
  deafenedRef.current = deafened;
  const speakingRef = useRef(speaking);
  speakingRef.current = speaking;
  const handRaisedRef = useRef(handRaised);
  handRaisedRef.current = handRaised;
  const cameraOnRef = useRef(cameraOn);
  cameraOnRef.current = cameraOn;
  const displayRef = useRef({ displayName, familyName, avatarUrl, rank });
  displayRef.current = { displayName, familyName, avatarUrl, rank };

  useEffect(() => {
    void fetchRtcConfig().then((cfg) => {
      rtcConfigRef.current = {
        iceServers: cfg.iceServers,
        iceCandidatePoolSize: 6,
      };
      setHasTurnServer(cfg.hasTurn);
    });
  }, []);

  const sendSignal = useCallback(
    async (
      toUid: string,
      channelKind: 'screen' | 'voice' | 'camera',
      sessionId: string,
      type:
        | 'watch-request'
        | 'offer'
        | 'answer'
        | 'ice'
        | 'stop'
        | 'ice-restart'
        | 'relay-request'
        | 'relay-keepalive'
        | 'relay-stop',
      payloadObj: unknown,
      roomIdOverride?: VoiceRoomId
    ) => {
      const roomId = roomIdOverride ?? joinedRoomRef.current;
      if (!uid || !isVerified || !roomId || !toUid || toUid === uid) return;
      const payload = JSON.stringify(payloadObj ?? {});
      if (payload.length > MAX_SIGNAL_PAYLOAD) return;
      const signalId = makeSignalId('sig');
      try {
        await setDoc(doc(db, 'voiceSignals', signalId), {
          roomId,
          channelKind,
          sessionId: sessionId.slice(0, 80) || 'default',
          fromUid: uid,
          toUid,
          type,
          payload,
          createdAt: serverTimestamp(),
        });
      } catch {
        // Ignore transient signal send failure
      }
    },
    [uid, isVerified]
  );

  const closePeerMapEntry = (map: Map<string, PeerEntry>, key: string) => {
    const entry = map.get(key);
    if (entry) {
      try {
        entry.pc.onicecandidate = null;
        entry.pc.ontrack = null;
        entry.pc.onconnectionstatechange = null;
        entry.pc.oniceconnectionstatechange = null;
        entry.pc.close();
      } catch {
        // Ignore close error
      }
      map.delete(key);
    }
  };

  const closeAllInMap = (map: Map<string, PeerEntry>) => {
    for (const key of Array.from(map.keys())) {
      closePeerMapEntry(map, key);
    }
  };

  const stopStatsMonitor = useCallback((broadcasterUid: string) => {
    const t = statsTimersRef.current.get(broadcasterUid);
    if (t !== undefined) {
      window.clearInterval(t);
      statsTimersRef.current.delete(broadcasterUid);
    }
  }, []);

  const clearWatchFallback = useCallback(
    (broadcasterUid: string, sendRelayStop = true) => {
      const timer = watchTimersRef.current.get(broadcasterUid);
      if (timer !== undefined) {
        window.clearTimeout(timer);
        watchTimersRef.current.delete(broadcasterUid);
      }
      const unsub = relaySubsRef.current.get(broadcasterUid);
      if (unsub) {
        unsub();
        relaySubsRef.current.delete(broadcasterUid);
      }
      const cloudUnsub = firestoreRelaySubsRef.current.get(broadcasterUid);
      const hadCloudRelay = Boolean(cloudUnsub);
      if (cloudUnsub) {
        cloudUnsub();
        firestoreRelaySubsRef.current.delete(broadcasterUid);
      }
      const keepalive = relayKeepaliveTimersRef.current.get(broadcasterUid);
      if (keepalive !== undefined) {
        window.clearInterval(keepalive);
        relayKeepaliveTimersRef.current.delete(broadcasterUid);
      }
      lastHttpRelayFrameAtRef.current.delete(broadcasterUid);
      if (sendRelayStop && hadCloudRelay) {
        const sessionId = activeWatchedTargetsRef.current.get(broadcasterUid) || 'default';
        void sendSignal(broadcasterUid, 'screen', sessionId, 'relay-stop', {});
      }
    },
    [sendSignal]
  );

  const markWebRtcFrameVerified = useCallback(
    (broadcasterUid: string, sessionId: string) => {
      if (!activeWatchedTargetsRef.current.has(broadcasterUid)) return;
      verifiedWebRtcFramesRef.current.add(broadcasterUid);
      stopStatsMonitor(broadcasterUid);
      clearWatchFallback(broadcasterUid);
      setWatchedStreams((prev) => {
        const current = prev[broadcasterUid];
        if (!current) return prev;
        if (current.state === 'connected' && current.mode === 'webrtc') return prev;
        return {
          ...prev,
          [broadcasterUid]: {
            ...current,
            sessionId: sessionId || current.sessionId,
            state: 'connected',
            mode: 'webrtc',
          },
        };
      });
    },
    [stopStatsMonitor, clearWatchFallback]
  );

  const startStatsMonitor = useCallback(
    (broadcasterUid: string, sessionId: string, pc: RTCPeerConnection) => {
      stopStatsMonitor(broadcasterUid);
      const checkStats = async () => {
        if (!activeWatchedTargetsRef.current.has(broadcasterUid)) {
          stopStatsMonitor(broadcasterUid);
          return;
        }
        try {
          const stats = await pc.getStats();
          let hasRealVideo = false;
          stats.forEach((report) => {
            if (report.type === 'inbound-rtp' && report.kind === 'video') {
              const frames = Number((report as { framesDecoded?: number }).framesDecoded ?? 0);
              const bytes = Number((report as { bytesReceived?: number }).bytesReceived ?? 0);
              if (frames > 0 || bytes > 15_000) {
                hasRealVideo = true;
              }
            }
          });
          if (hasRealVideo) {
            markWebRtcFrameVerified(broadcasterUid, sessionId);
          }
        } catch {
          // Peer may have closed
        }
      };
      void checkStats();
      const timer = window.setInterval(() => {
        void checkStats();
      }, 700);
      statsTimersRef.current.set(broadcasterUid, timer);
    },
    [stopStatsMonitor, markWebRtcFrameVerified]
  );

  const activateRelayFallback = useCallback(
    (broadcasterUid: string, sessionId: string) => {
      const roomId = joinedRoomRef.current;
      if (
        !roomId ||
        relaySubsRef.current.has(broadcasterUid) ||
        firestoreRelaySubsRef.current.has(broadcasterUid)
      ) {
        return;
      }
      if (!activeWatchedTargetsRef.current.has(broadcasterUid)) return;

      // Only skip fallback if WebRTC actually proved real decoded frames AND ICE is live
      const activePc = screenInPeersRef.current.get(broadcasterUid)?.pc;
      if (
        verifiedWebRtcFramesRef.current.has(broadcasterUid) &&
        activePc &&
        (activePc.iceConnectionState === 'connected' || activePc.iceConnectionState === 'completed')
      ) {
        return;
      }

      const timer = watchTimersRef.current.get(broadcasterUid);
      if (timer !== undefined) {
        window.clearTimeout(timer);
        watchTimersRef.current.delete(broadcasterUid);
      }

      setWatchedStreams((prev) => {
        const existing = prev[broadcasterUid];
        return {
          ...prev,
          [broadcasterUid]: {
            broadcasterUid,
            sessionId,
            state: 'relay',
            mode: 'relay',
            relaySource: existing?.relaySource ?? 'cloud',
            stream: existing?.stream ?? null,
            relayFrame: existing?.relayFrame ?? null,
            relayWidth: existing?.relayWidth ?? 0,
            relayHeight: existing?.relayHeight ?? 0,
          },
        };
      });

      const applyRelayFrame = (
        msg: { sessionId: string; frame: string; width: number; height: number },
        source: 'http' | 'cloud'
      ) => {
        if (source === 'http') {
          lastHttpRelayFrameAtRef.current.set(broadcasterUid, Date.now());
        } else {
          // Prefer faster same-instance HTTPS relay frames whenever actively flowing
          const lastHttpAt = lastHttpRelayFrameAtRef.current.get(broadcasterUid) ?? 0;
          if (Date.now() - lastHttpAt < 2500) return;
        }
        setWatchedStreams((prev) => {
          const current = prev[broadcasterUid];
          if (
            current &&
            current.mode === 'webrtc' &&
            current.state === 'connected' &&
            verifiedWebRtcFramesRef.current.has(broadcasterUid)
          ) {
            return prev;
          }
          return {
            ...prev,
            [broadcasterUid]: {
              broadcasterUid,
              sessionId: msg.sessionId || sessionId,
              state: 'relay',
              mode: 'relay',
              relaySource: source,
              stream: current?.stream ?? null,
              relayFrame: msg.frame,
              relayWidth: msg.width,
              relayHeight: msg.height,
            },
          };
        });
      };

      // 1. Fast same-instance HTTPS SSE + polling relay
      const httpUnsub = subscribeRelayStream({
        roomId,
        broadcasterUid,
        sessionId,
        onFrame: (msg) => applyRelayFrame(msg, 'http'),
        onStopped: () => {
          stopStatsMonitor(broadcasterUid);
          clearWatchFallback(broadcasterUid, false);
          verifiedWebRtcFramesRef.current.delete(broadcasterUid);
          setWatchedStreams((prev) => {
            const next = { ...prev };
            delete next[broadcasterUid];
            return next;
          });
        },
      });
      relaySubsRef.current.set(broadcasterUid, httpUnsub);

      // 2. Universal Firestore cloud relay (bridges ais-dev <-> ais-pre & different container instances)
      const cloudUnsub = subscribeFirestoreRelayStream({
        roomId,
        broadcasterUid,
        sessionId,
        onFrame: (msg) => applyRelayFrame(msg, 'cloud'),
      });
      firestoreRelaySubsRef.current.set(broadcasterUid, cloudUnsub);

      // Request broadcaster to start pushing frames into shared Firestore doc immediately
      void sendSignal(broadcasterUid, 'screen', sessionId, 'relay-request', {});
      const keepaliveTimer = window.setInterval(() => {
        if (
          !activeWatchedTargetsRef.current.has(broadcasterUid) ||
          verifiedWebRtcFramesRef.current.has(broadcasterUid)
        ) {
          window.clearInterval(keepaliveTimer);
          relayKeepaliveTimersRef.current.delete(broadcasterUid);
          return;
        }
        void sendSignal(broadcasterUid, 'screen', sessionId, 'relay-keepalive', {});
      }, 6000);
      relayKeepaliveTimersRef.current.set(broadcasterUid, keepaliveTimer);
    },
    [clearWatchFallback, stopStatsMonitor, sendSignal]
  );

  const flushPendingIce = async (entry: PeerEntry) => {
    while (entry.pendingIce.length > 0) {
      const candidate = entry.pendingIce.shift();
      if (candidate) {
        try {
          await entry.pc.addIceCandidate(new RTCIceCandidate(candidate));
        } catch {
          // Ignore stale candidate
        }
      }
    }
  };

  const updatePresenceDoc = useCallback(
    async (roomId: VoiceRoomId, extra?: Partial<Record<string, unknown>>) => {
      if (!uid || !isVerified) return;
      const docRef = doc(db, 'voiceParticipants', makeParticipantDocId(roomId, uid));
      try {
        await updateDoc(docRef, {
          displayName: displayRef.current.displayName.slice(0, 60) || 'Aventureiro',
          familyName: displayRef.current.familyName.slice(0, 40) || 'Durin',
          avatarUrl: displayRef.current.avatarUrl.slice(0, 500),
          muted: mutedRef.current,
          deafened: deafenedRef.current,
          speaking: speakingRef.current && !mutedRef.current,
          handRaised: handRaisedRef.current,
          cameraOn: cameraOnRef.current,
          streaming: Boolean(localScreenStreamRef.current && localScreenSessionRef.current),
          streamSessionId: localScreenSessionRef.current ?? '',
          streamQuality: localScreenSettingsRef.current
            ? formatStreamQualityLabel(localScreenSettingsRef.current)
            : '',
          streamAudio: Boolean(
            localScreenStreamRef.current?.getAudioTracks().length
          ),
          transportMode: httpRelayServingRef.current || cloudRelayServingRef.current ? 'relay' : 'webrtc',
          lastSeen: serverTimestamp(),
          ...extra,
        });
      } catch {
        // Doc may have been removed on leave
      }
    },
    [uid, isVerified]
  );

  const stopFirestoreRelayBroadcast = useCallback(() => {
    if (firestoreRelayHandleRef.current) {
      firestoreRelayHandleRef.current.stop();
      firestoreRelayHandleRef.current = null;
    }
    firestoreRelayViewersRef.current.clear();
    setCloudRelayServing(false);
  }, []);

  const ensureFirestoreRelayBroadcast = useCallback(() => {
    const stream = localScreenStreamRef.current;
    const sessionId = localScreenSessionRef.current;
    const roomId = joinedRoomRef.current;
    if (!stream || !sessionId || !roomId || !uid) return;

    if (firestoreRelayHandleRef.current) {
      firestoreRelayHandleRef.current.triggerImmediateFrame();
      return;
    }

    const settings = localScreenSettingsRef.current ?? {
      resolution: '1080p' as const,
      fps: 30 as const,
      profile: 'detail' as const,
      includeAudio: true,
    };

    firestoreRelayHandleRef.current = startFirestoreRelayBroadcaster({
      roomId,
      broadcasterUid: uid,
      sessionId,
      stream,
      settings,
      onActiveChange: (active) => {
        setCloudRelayServing(active);
        if (joinedRoomRef.current) {
          void updatePresenceDoc(joinedRoomRef.current, {
            transportMode: active || httpRelayServingRef.current ? 'relay' : 'webrtc',
          });
        }
      },
    });
  }, [uid, updatePresenceDoc]);

  // Evict stale Firestore cloud relay viewers (>18s without keepalive) to save quota
  useEffect(() => {
    if (!localScreenStream) return;
    const gcTimer = window.setInterval(() => {
      const now = Date.now();
      for (const [viewerUid, lastSeen] of Array.from(firestoreRelayViewersRef.current.entries())) {
        if (now - lastSeen > 18_000) {
          firestoreRelayViewersRef.current.delete(viewerUid);
        }
      }
      if (firestoreRelayViewersRef.current.size === 0 && firestoreRelayHandleRef.current) {
        stopFirestoreRelayBroadcast();
      }
    }, 5000);
    return () => {
      window.clearInterval(gcTimer);
    };
  }, [localScreenStream, stopFirestoreRelayBroadcast]);

  // Stop local screen sharing cleanly
  const stopScreenShare = useCallback(async () => {
    const stream = localScreenStreamRef.current;
    const sessionId = localScreenSessionRef.current;
    localScreenStreamRef.current = null;
    localScreenSessionRef.current = null;
    localScreenSettingsRef.current = null;

    if (stopRelayBroadcastRef.current) {
      stopRelayBroadcastRef.current();
      stopRelayBroadcastRef.current = null;
    }
    stopFirestoreRelayBroadcast();

    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
    }

    for (const viewerUid of Array.from(screenOutPeersRef.current.keys())) {
      void sendSignal(viewerUid, 'screen', sessionId ?? 'stop', 'stop', {});
      closePeerMapEntry(screenOutPeersRef.current, viewerUid);
    }

    setLocalScreenStream(null);
    setLocalScreenSessionId(null);
    setLocalScreenQuality('');
    setLocalScreenHasAudio(false);
    setHttpRelayServing(false);
    setCloudRelayServing(false);

    if (joinedRoomRef.current) {
      await updatePresenceDoc(joinedRoomRef.current, {
        streaming: false,
        streamSessionId: '',
        streamQuality: '',
        streamAudio: false,
        transportMode: 'webrtc',
      });
    }
  }, [sendSignal, updatePresenceDoc, stopFirestoreRelayBroadcast]);

  // Stop local camera cleanly
  const stopCamera = useCallback(async () => {
    const stream = localCameraStreamRef.current;
    const sessionId = localCameraSessionRef.current;
    localCameraStreamRef.current = null;
    localCameraSessionRef.current = null;
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
    }
    for (const viewerUid of Array.from(cameraOutPeersRef.current.keys())) {
      void sendSignal(viewerUid, 'camera', sessionId ?? 'stop', 'stop', {});
      closePeerMapEntry(cameraOutPeersRef.current, viewerUid);
    }
    setLocalCameraStream(null);
    setCameraOn(false);
    cameraOnRef.current = false;
    if (joinedRoomRef.current) {
      await updatePresenceDoc(joinedRoomRef.current, { cameraOn: false });
    }
  }, [sendSignal, updatePresenceDoc]);

  // Create outgoing screen offer for a specific viewer (zero glare!)
  const sendScreenOfferToViewer = useCallback(
    async (viewerUid: string, sessionId: string) => {
      const stream = localScreenStreamRef.current;
      if (!stream || !uid || localScreenSessionRef.current !== sessionId) return;

      closePeerMapEntry(screenOutPeersRef.current, viewerUid);
      const pc = new RTCPeerConnection(rtcConfigRef.current);
      const entry: PeerEntry = {
        pc,
        sessionId,
        pendingIce: [],
        remoteDescSet: false,
        restartedOnce: false,
      };
      screenOutPeersRef.current.set(viewerUid, entry);

      const settings = localScreenSettingsRef.current;
      for (const track of stream.getTracks()) {
        if (track.kind === 'video' && settings) {
          try {
            track.contentHint = settings.profile;
          } catch {
            // Unsupported hint
          }
        }
        const sender = pc.addTrack(track, stream);
        if (track.kind === 'video' && settings) {
          preferSharpVideoCodecs(pc, track);
          try {
            const params = sender.getParameters();
            if (!params.encodings || params.encodings.length === 0) {
              params.encodings = [{}];
            }
            const enc = params.encodings[0] as RTCRtpEncodingParameters & {
              priority?: string;
              networkPriority?: string;
            };
            enc.maxBitrate = getStreamBitrate(settings);
            enc.maxFramerate = settings.fps;
            enc.scaleResolutionDownBy = 1.0;
            enc.priority = 'high';
            enc.networkPriority = 'high';
            (
              params as RTCRtpSendParameters & { degradationPreference?: string }
            ).degradationPreference = 'maintain-resolution';
            await sender.setParameters(params);
          } catch {
            // Browser rejected custom sender params
          }
        }
      }

      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          void sendSignal(viewerUid, 'screen', sessionId, 'ice', ev.candidate.toJSON());
        }
      };

      pc.oniceconnectionstatechange = () => {
        if (pc.iceConnectionState === 'failed' && !entry.restartedOnce) {
          entry.restartedOnce = true;
          void pc
            .createOffer({ iceRestart: true })
            .then(async (offer) => {
              await pc.setLocalDescription(offer);
              await sendSignal(viewerUid, 'screen', sessionId, 'offer', {
                sdp: offer.sdp,
                type: offer.type,
              });
            })
            .catch(() => {});
        } else if (pc.iceConnectionState === 'closed') {
          closePeerMapEntry(screenOutPeersRef.current, viewerUid);
        }
      };

      try {
        const rawOffer = await pc.createOffer();
        let chosenSdp = rawOffer.sdp ?? '';
        if (settings && chosenSdp) {
          const boosted = boostVideoSdpBitrate(
            chosenSdp,
            getStreamBitrate(settings),
            getMinStreamBitrate(settings)
          );
          try {
            await pc.setLocalDescription({ type: rawOffer.type, sdp: boosted });
            chosenSdp = boosted;
          } catch {
            await pc.setLocalDescription(rawOffer);
            chosenSdp = rawOffer.sdp ?? '';
          }
        } else {
          await pc.setLocalDescription(rawOffer);
        }
        await sendSignal(viewerUid, 'screen', sessionId, 'offer', {
          sdp: pc.localDescription?.sdp ?? chosenSdp,
          type: rawOffer.type,
        });
      } catch {
        closePeerMapEntry(screenOutPeersRef.current, viewerUid);
      }
    },
    [uid, sendSignal]
  );

  // Create outgoing camera offer for a specific viewer
  const sendCameraOfferToViewer = useCallback(
    async (viewerUid: string, sessionId: string) => {
      const stream = localCameraStreamRef.current;
      if (!stream || !uid || localCameraSessionRef.current !== sessionId) return;

      closePeerMapEntry(cameraOutPeersRef.current, viewerUid);
      const pc = new RTCPeerConnection(rtcConfigRef.current);
      const entry: PeerEntry = {
        pc,
        sessionId,
        pendingIce: [],
        remoteDescSet: false,
        restartedOnce: false,
      };
      cameraOutPeersRef.current.set(viewerUid, entry);

      for (const track of stream.getTracks()) {
        pc.addTrack(track, stream);
      }

      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          void sendSignal(viewerUid, 'camera', sessionId, 'ice', ev.candidate.toJSON());
        }
      };

      try {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        await sendSignal(viewerUid, 'camera', sessionId, 'offer', {
          sdp: offer.sdp,
          type: offer.type,
        });
      } catch {
        closePeerMapEntry(cameraOutPeersRef.current, viewerUid);
      }
    },
    [uid, sendSignal]
  );

  // Request to watch another user's screen share
  const watchStream = useCallback(
    async (broadcasterUid: string, sessionId: string, roomIdOverride?: VoiceRoomId) => {
      if (!uid || broadcasterUid === uid) return;
      const effectiveSession = sessionId || 'default';

      // Avoid silently dropping watch-request while joinedRoomId state is still transitioning
      if (!joinedRoomRef.current || (roomIdOverride && joinedRoomRef.current !== roomIdOverride)) {
        pendingWatchRef.current = {
          broadcasterUid,
          sessionId: effectiveSession,
          roomId: roomIdOverride,
        };
        setWatchedStreams((prev) => ({
          ...prev,
          [broadcasterUid]: {
            broadcasterUid,
            sessionId: effectiveSession,
            state: 'connecting',
            mode: 'webrtc',
            stream: null,
            relayFrame: null,
            relayWidth: 0,
            relayHeight: 0,
          },
        }));
        return;
      }

      if (pendingWatchRef.current?.broadcasterUid === broadcasterUid) {
        pendingWatchRef.current = null;
      }

      verifiedWebRtcFramesRef.current.delete(broadcasterUid);
      stopStatsMonitor(broadcasterUid);
      clearWatchFallback(broadcasterUid);
      closePeerMapEntry(screenInPeersRef.current, broadcasterUid);
      activeWatchedTargetsRef.current.set(broadcasterUid, effectiveSession);

      setWatchedStreams((prev) => ({
        ...prev,
        [broadcasterUid]: {
          broadcasterUid,
          sessionId: effectiveSession,
          state: 'connecting',
          mode: 'webrtc',
          stream: null,
          relayFrame: null,
          relayWidth: 0,
          relayHeight: 0,
        },
      }));

      // Auto-fallback to dual HTTP + universal Firestore cloud relay if real decoded video frames
      // do not arrive within 6 seconds (prevents black screen on cross-network NATs & cross-instance URLs)
      const timer = window.setTimeout(() => {
        activateRelayFallback(broadcasterUid, effectiveSession);
      }, 6000);
      watchTimersRef.current.set(broadcasterUid, timer);

      await sendSignal(broadcasterUid, 'screen', effectiveSession, 'watch-request', {});
    },
    [uid, stopStatsMonitor, clearWatchFallback, activateRelayFallback, sendSignal]
  );

  const stopWatchingStream = useCallback(
    (broadcasterUid: string) => {
      if (pendingWatchRef.current?.broadcasterUid === broadcasterUid) {
        pendingWatchRef.current = null;
      }
      clearWatchFallback(broadcasterUid);
      activeWatchedTargetsRef.current.delete(broadcasterUid);
      verifiedWebRtcFramesRef.current.delete(broadcasterUid);
      stopStatsMonitor(broadcasterUid);
      closePeerMapEntry(screenInPeersRef.current, broadcasterUid);
      setWatchedStreams((prev) => {
        if (!prev[broadcasterUid]) return prev;
        const next = { ...prev };
        delete next[broadcasterUid];
        return next;
      });
    },
    [stopStatsMonitor, clearWatchFallback]
  );

  const startScreenShare = useCallback(
    async (settings: StreamSettings): Promise<boolean> => {
      if (!uid || !isVerified || !joinedRoomRef.current) {
        onNotice('err', 'Entre em uma sala de voz antes de transmitir sua tela.');
        return false;
      }
      if (!navigator.mediaDevices?.getDisplayMedia) {
        onNotice('err', 'Seu navegador não suporta transmissão de tela.');
        return false;
      }

      if (localScreenStreamRef.current) {
        await stopScreenShare();
      }

      const dims = getResolutionDimensions(settings.resolution);
      const videoConstraint: MediaTrackConstraints = {
        ...(dims.width ? { width: { ideal: dims.width, max: dims.width } } : {}),
        ...(dims.height ? { height: { ideal: dims.height, max: dims.height } } : {}),
        frameRate: { ideal: settings.fps, max: settings.fps },
        ...(settings.resolution === 'source' ? { resizeMode: 'none' } : {}),
      } as MediaTrackConstraints;

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getDisplayMedia({
          video: videoConstraint,
          audio: settings.includeAudio
            ? {
                echoCancellation: false,
                noiseSuppression: false,
                autoGainControl: false,
              }
            : false,
        });
      } catch (err) {
        const name = (err as { name?: string })?.name ?? '';
        if (name === 'NotAllowedError' || name === 'AbortError') {
          return false;
        }
        // Fallback retry without audio constraint if OS/browser rejected it
        try {
          stream = await navigator.mediaDevices.getDisplayMedia({
            video: true,
            audio: false,
          });
        } catch {
          onNotice('err', 'Não foi possível iniciar a captura de tela.');
          return false;
        }
      }

      const videoTrack = stream.getVideoTracks()[0];
      if (!videoTrack) {
        stream.getTracks().forEach((t) => t.stop());
        return false;
      }

      try {
        videoTrack.contentHint = settings.profile;
      } catch {
        // Ignore
      }

      const sessionId = `st_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      localScreenStreamRef.current = stream;
      localScreenSessionRef.current = sessionId;
      localScreenSettingsRef.current = settings;

      setLocalScreenStream(stream);
      setLocalScreenSessionId(sessionId);
      setLocalScreenQuality(formatStreamQualityLabel(settings));
      setLocalScreenHasAudio(stream.getAudioTracks().length > 0);

      videoTrack.onended = () => {
        void stopScreenShare();
      };

      // Start on-demand HTTPS SSE relay broadcaster (only encodes frames if a viewer falls back!)
      if (stopRelayBroadcastRef.current) {
        stopRelayBroadcastRef.current();
      }
      stopRelayBroadcastRef.current = startRelayBroadcaster({
        roomId: joinedRoomRef.current,
        broadcasterUid: uid,
        sessionId,
        stream,
        settings,
        onRelayActiveChange: (active) => {
          setHttpRelayServing(active);
          if (joinedRoomRef.current) {
            void updatePresenceDoc(joinedRoomRef.current, {
              transportMode: active || cloudRelayServingRef.current ? 'relay' : 'webrtc',
            });
          }
        },
      });

      await updatePresenceDoc(joinedRoomRef.current, {
        streaming: true,
        streamSessionId: sessionId,
        streamQuality: formatStreamQualityLabel(settings),
        streamAudio: stream.getAudioTracks().length > 0,
        transportMode: 'webrtc',
      });

      onNotice('ok', `Transmissão ao vivo iniciada (${formatStreamQualityLabel(settings)}).`);
      return true;
    },
    [uid, isVerified, onNotice, stopScreenShare, updatePresenceDoc]
  );

  const toggleCamera = useCallback(async () => {
    if (!uid || !isVerified || !joinedRoomRef.current) return;
    if (cameraOnRef.current) {
      await stopCamera();
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      onNotice('err', 'Câmera indisponível neste navegador.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 24 } },
        audio: false,
      });
      const sessionId = `cam_${Date.now()}`;
      localCameraStreamRef.current = stream;
      localCameraSessionRef.current = sessionId;
      setLocalCameraStream(stream);
      setCameraOn(true);
      cameraOnRef.current = true;
      await updatePresenceDoc(joinedRoomRef.current, { cameraOn: true });
      for (const p of roomParticipants) {
        if (p.uid !== uid) {
          void sendCameraOfferToViewer(p.uid, sessionId);
        }
      }
    } catch {
      onNotice('err', 'Permissão de câmera negada ou dispositivo não encontrado.');
    }
  }, [uid, isVerified, onNotice, roomParticipants, sendCameraOfferToViewer, stopCamera, updatePresenceDoc]);

  // Create voice peer connection (deterministic offerer: myUid < peerUid)
  const ensureVoicePeer = useCallback(
    async (peerUid: string, shouldOffer: boolean) => {
      if (!uid || !joinedRoomRef.current || peerUid === uid) return null;
      const existing = voicePeersRef.current.get(peerUid);
      if (existing && existing.pc.connectionState !== 'closed' && existing.pc.connectionState !== 'failed') {
        return existing;
      }
      closePeerMapEntry(voicePeersRef.current, peerUid);

      const pc = new RTCPeerConnection(rtcConfigRef.current);
      const entry: PeerEntry = {
        pc,
        sessionId: 'voice',
        pendingIce: [],
        remoteDescSet: false,
        restartedOnce: false,
      };
      voicePeersRef.current.set(peerUid, entry);

      const micStream = localMicStreamRef.current;
      if (micStream) {
        micStream.getAudioTracks().forEach((track) => {
          pc.addTrack(track, micStream);
        });
      } else {
        try {
          pc.addTransceiver('audio', { direction: 'recvonly' });
        } catch {
          // Ignore
        }
      }

      pc.ontrack = (ev) => {
        const remoteStream = ev.streams[0] ?? new MediaStream([ev.track]);
        setRemoteVoiceStreams((prev) => ({ ...prev, [peerUid]: remoteStream }));
      };

      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          void sendSignal(peerUid, 'voice', 'voice', 'ice', ev.candidate.toJSON());
        }
      };

      pc.oniceconnectionstatechange = () => {
        if (pc.iceConnectionState === 'failed' && shouldOffer && !entry.restartedOnce) {
          entry.restartedOnce = true;
          void pc
            .createOffer({ iceRestart: true })
            .then(async (offer) => {
              await pc.setLocalDescription(offer);
              await sendSignal(peerUid, 'voice', 'voice', 'offer', {
                sdp: offer.sdp,
                type: offer.type,
              });
            })
            .catch(() => {});
        }
      };

      if (shouldOffer) {
        try {
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          await sendSignal(peerUid, 'voice', 'voice', 'offer', {
            sdp: offer.sdp,
            type: offer.type,
          });
        } catch {
          closePeerMapEntry(voicePeersRef.current, peerUid);
          return null;
        }
      }
      return entry;
    },
    [uid, sendSignal]
  );

  // Join/leave presence & microphone lifecycle when joinedRoomId changes
  useEffect(() => {
    if (!joinedRoomId || !uid || !isVerified) return;
    let cancelled = false;
    const roomId = joinedRoomId;
    const docRef = doc(db, 'voiceParticipants', makeParticipantDocId(roomId, uid));

    // Create presence document immediately
    void setDoc(docRef, {
      roomId,
      uid,
      displayName: displayRef.current.displayName.slice(0, 60) || 'Aventureiro',
      familyName: displayRef.current.familyName.slice(0, 40) || 'Durin',
      avatarUrl: displayRef.current.avatarUrl.slice(0, 500),
      rank: displayRef.current.rank,
      muted: mutedRef.current,
      deafened: deafenedRef.current,
      speaking: false,
      handRaised: false,
      cameraOn: false,
      streaming: false,
      streamSessionId: '',
      streamQuality: '',
      streamAudio: false,
      transportMode: 'webrtc',
      joinedAt: serverTimestamp(),
      lastSeen: serverTimestamp(),
    }).catch(() => {});

    // Acquire microphone (non-blocking — listen-only if user denies mic!)
    let analyserTimer: number | null = null;
    let audioCtx: AudioContext | null = null;

    if (navigator.mediaDevices?.getUserMedia) {
      void navigator.mediaDevices
        .getUserMedia({
          audio: {
            deviceId: audioSettings.inputDeviceId
              ? { exact: audioSettings.inputDeviceId }
              : undefined,
            echoCancellation: audioSettings.echoCancellation,
            noiseSuppression: audioSettings.noiseSuppression,
            autoGainControl: audioSettings.autoGainControl,
          },
          video: false,
        })
        .then((stream) => {
          if (cancelled) {
            stream.getTracks().forEach((t) => t.stop());
            return;
          }
          localMicStreamRef.current = stream;
          setMicAvailable(true);
          stream.getAudioTracks().forEach((t) => {
            t.enabled = !mutedRef.current && !deafenedRef.current;
          });

          // Attach mic track to any existing voice peers
          voicePeersRef.current.forEach((entry, peerUid) => {
            const hasSender = entry.pc
              .getSenders()
              .some((s) => s.track?.kind === 'audio');
            if (!hasSender) {
              stream.getAudioTracks().forEach((track) => {
                entry.pc.addTrack(track, stream);
              });
              if (uid < peerUid) {
                void entry.pc
                  .createOffer()
                  .then(async (offer) => {
                    await entry.pc.setLocalDescription(offer);
                    await sendSignal(peerUid, 'voice', 'voice', 'offer', {
                      sdp: offer.sdp,
                      type: offer.type,
                    });
                  })
                  .catch(() => {});
              }
            }
          });

          // Speaking detection via AnalyserNode
          try {
            audioCtx = new AudioContext();
            const source = audioCtx.createMediaStreamSource(stream);
            const analyser = audioCtx.createAnalyser();
            analyser.fftSize = 256;
            source.connect(analyser);
            const data = new Uint8Array(analyser.frequencyBinCount);
            let lastSpoken = false;
            analyserTimer = window.setInterval(() => {
              if (mutedRef.current || deafenedRef.current) {
                if (lastSpoken) {
                  lastSpoken = false;
                  setSpeaking(false);
                }
                return;
              }
              analyser.getByteFrequencyData(data);
              let sum = 0;
              for (let i = 0; i < data.length; i += 1) sum += data[i];
              const avg = sum / data.length;
              const nowSpeaking = avg > 16;
              if (nowSpeaking !== lastSpoken) {
                lastSpoken = nowSpeaking;
                setSpeaking(nowSpeaking);
              }
            }, 180);
          } catch {
            // AudioContext blocked or unsupported
          }
        })
        .catch(() => {
          setMicAvailable(false);
        });
    }

    // Heartbeat so ghost participants expire cleanly
    const heartbeat = window.setInterval(() => {
      void updatePresenceDoc(roomId);
    }, VOICE_HEARTBEAT_MS);

    const onPageHide = () => {
      void deleteDoc(docRef).catch(() => {});
    };
    window.addEventListener('pagehide', onPageHide);

    return () => {
      cancelled = true;
      window.clearInterval(heartbeat);
      window.removeEventListener('pagehide', onPageHide);
      if (analyserTimer !== null) window.clearInterval(analyserTimer);
      if (audioCtx) void audioCtx.close().catch(() => {});

      if (stopRelayBroadcastRef.current) {
        stopRelayBroadcastRef.current();
        stopRelayBroadcastRef.current = null;
      }
      stopFirestoreRelayBroadcast();

      if (localMicStreamRef.current) {
        localMicStreamRef.current.getTracks().forEach((t) => t.stop());
        localMicStreamRef.current = null;
      }
      if (localScreenStreamRef.current) {
        localScreenStreamRef.current.getTracks().forEach((t) => t.stop());
        localScreenStreamRef.current = null;
        localScreenSessionRef.current = null;
      }
      if (localCameraStreamRef.current) {
        localCameraStreamRef.current.getTracks().forEach((t) => t.stop());
        localCameraStreamRef.current = null;
        localCameraSessionRef.current = null;
      }

      closeAllInMap(screenOutPeersRef.current);
      closeAllInMap(screenInPeersRef.current);
      closeAllInMap(voicePeersRef.current);
      closeAllInMap(cameraOutPeersRef.current);
      closeAllInMap(cameraInPeersRef.current);

      for (const timer of watchTimersRef.current.values()) window.clearTimeout(timer);
      watchTimersRef.current.clear();
      for (const timer of statsTimersRef.current.values()) window.clearInterval(timer);
      statsTimersRef.current.clear();
      for (const timer of relayKeepaliveTimersRef.current.values()) window.clearInterval(timer);
      relayKeepaliveTimersRef.current.clear();
      verifiedWebRtcFramesRef.current.clear();
      for (const unsub of relaySubsRef.current.values()) unsub();
      relaySubsRef.current.clear();
      for (const unsub of firestoreRelaySubsRef.current.values()) unsub();
      firestoreRelaySubsRef.current.clear();
      lastHttpRelayFrameAtRef.current.clear();
      activeWatchedTargetsRef.current.clear();
      processedSignalsRef.current.clear();

      setLocalScreenStream(null);
      setLocalScreenSessionId(null);
      setLocalScreenQuality('');
      setLocalScreenHasAudio(false);
      setLocalCameraStream(null);
      setCameraOn(false);
      setSpeaking(false);
      setHandRaised(false);
      setHttpRelayServing(false);
      setCloudRelayServing(false);
      setRemoteVoiceStreams({});
      setRemoteCameraStreams({});
      setWatchedStreams({});
      setRemoteSpeakingMap({});

      void deleteDoc(docRef).catch(() => {});
    };
  }, [
    joinedRoomId,
    uid,
    isVerified,
    audioSettings.inputDeviceId,
    audioSettings.echoCancellation,
    audioSettings.noiseSuppression,
    audioSettings.autoGainControl,
    sendSignal,
    updatePresenceDoc,
    stopFirestoreRelayBroadcast,
  ]);

  // Drain any queued watch request after joining the target room
  useEffect(() => {
    if (!joinedRoomId || !uid || !isVerified) return;
    const pending = pendingWatchRef.current;
    if (!pending) return;
    if (pending.roomId && pending.roomId !== joinedRoomId) return;
    pendingWatchRef.current = null;
    void watchStream(pending.broadcasterUid, pending.sessionId, joinedRoomId);
  }, [joinedRoomId, uid, isVerified, watchStream]);

  // Sync mute/deafen/speaking/handRaised to mic tracks and Firestore presence
  useEffect(() => {
    if (localMicStreamRef.current) {
      localMicStreamRef.current.getAudioTracks().forEach((t) => {
        t.enabled = !muted && !deafened;
      });
    }
    if (joinedRoomId) {
      void updatePresenceDoc(joinedRoomId);
    }
  }, [muted, deafened, speaking, handRaised, joinedRoomId, updatePresenceDoc]);

  // Reconcile voice peers, camera requests, and stopped streams when roomParticipants changes
  useEffect(() => {
    if (!joinedRoomId || !uid || !isVerified) return;
    const activeUids = new Set(roomParticipants.map((p) => p.uid));

    // Sync speaking map from Firestore
    const nextSpeak: Record<string, boolean> = {};
    roomParticipants.forEach((p) => {
      nextSpeak[p.uid] = p.speaking && !p.muted;
    });
    setRemoteSpeakingMap(nextSpeak);

    // Connect voice mesh with active peers
    for (const p of roomParticipants) {
      if (p.uid === uid) continue;
      if (uid < p.uid && !voicePeersRef.current.has(p.uid)) {
        void ensureVoicePeer(p.uid, true);
      }
      if (p.cameraOn && !cameraInPeersRef.current.has(p.uid)) {
        void sendSignal(p.uid, 'camera', 'cam', 'watch-request', {});
      }
      if (!p.cameraOn && cameraInPeersRef.current.has(p.uid)) {
        closePeerMapEntry(cameraInPeersRef.current, p.uid);
        setRemoteCameraStreams((prev) => {
          const next = { ...prev };
          delete next[p.uid];
          return next;
        });
      }
      // If we are sharing our camera and a new peer enters, offer camera to them
      if (localCameraStreamRef.current && localCameraSessionRef.current && !cameraOutPeersRef.current.has(p.uid)) {
        void sendCameraOfferToViewer(p.uid, localCameraSessionRef.current);
      }
    }

    // Remove peers who left
    for (const peerUid of Array.from(voicePeersRef.current.keys())) {
      if (!activeUids.has(peerUid)) {
        closePeerMapEntry(voicePeersRef.current, peerUid);
        setRemoteVoiceStreams((prev) => {
          const next = { ...prev };
          delete next[peerUid];
          return next;
        });
      }
    }
    for (const viewerUid of Array.from(screenOutPeersRef.current.keys())) {
      if (!activeUids.has(viewerUid)) {
        closePeerMapEntry(screenOutPeersRef.current, viewerUid);
      }
    }
    const hasCurrentRoomSnapshot = roomParticipants.some((x) => x.roomId === joinedRoomId);
    if (hasCurrentRoomSnapshot) {
      for (const broadcasterUid of Array.from(activeWatchedTargetsRef.current.keys())) {
        const p = roomParticipants.find((x) => x.uid === broadcasterUid);
        if (!p || !p.streaming) {
          stopWatchingStream(broadcasterUid);
        } else {
          const expectedSession = activeWatchedTargetsRef.current.get(broadcasterUid);
          if (p.streamSessionId && expectedSession && p.streamSessionId !== expectedSession) {
            void watchStream(broadcasterUid, p.streamSessionId, joinedRoomId);
          }
        }
      }
    }
  }, [
    joinedRoomId,
    uid,
    isVerified,
    roomParticipants,
    ensureVoicePeer,
    sendSignal,
    sendCameraOfferToViewer,
    stopWatchingStream,
    watchStream,
  ]);

  // Real-time Firestore signaling listener for this user
  useEffect(() => {
    if (!joinedRoomId || !uid || !isVerified) return;
    const q = query(
      collection(db, 'voiceSignals'),
      where('toUid', '==', uid),
      limit(60)
    );

    const unsub = onSnapshot(q, (snap) => {
      snap.docChanges().forEach((change) => {
        if (change.type !== 'added') return;
        const sigId = change.doc.id;
        if (processedSignalsRef.current.has(sigId)) return;
        processedSignalsRef.current.add(sigId);

        const data = change.doc.data();
        const sigRoomId = String(data.roomId ?? '');
        const fromUid = String(data.fromUid ?? '');
        const channelKind = String(data.channelKind ?? '') as 'screen' | 'voice' | 'camera';
        const sessionId = String(data.sessionId ?? '');
        const type = String(data.type ?? '');
        const payloadRaw = String(data.payload ?? '{}');

        // Delete processed signal immediately to keep Firestore clean
        void deleteDoc(change.doc.ref).catch(() => {});

        if (sigRoomId !== joinedRoomId || !fromUid || fromUid === uid) return;

        let payload: Record<string, unknown> = {};
        try {
          payload = JSON.parse(payloadRaw) as Record<string, unknown>;
        } catch {
          payload = {};
        }

        void (async () => {
          // SCREEN SHARE SIGNALING
          if (channelKind === 'screen') {
            if (type === 'watch-request') {
              if (localScreenStreamRef.current && localScreenSessionRef.current) {
                await sendScreenOfferToViewer(fromUid, localScreenSessionRef.current);
              }
              return;
            }
            if (type === 'relay-request' || type === 'relay-keepalive') {
              if (localScreenStreamRef.current && localScreenSessionRef.current) {
                firestoreRelayViewersRef.current.set(fromUid, Date.now());
                ensureFirestoreRelayBroadcast();
              }
              return;
            }
            if (type === 'relay-stop') {
              firestoreRelayViewersRef.current.delete(fromUid);
              if (firestoreRelayViewersRef.current.size === 0) {
                stopFirestoreRelayBroadcast();
              }
              return;
            }
            if (type === 'stop') {
              stopWatchingStream(fromUid);
              return;
            }
            if (type === 'offer') {
              const targetSession = activeWatchedTargetsRef.current.get(fromUid);
              if (!targetSession) return;
              closePeerMapEntry(screenInPeersRef.current, fromUid);
              const pc = new RTCPeerConnection(rtcConfigRef.current);
              const entry: PeerEntry = {
                pc,
                sessionId: sessionId || targetSession,
                pendingIce: [],
                remoteDescSet: false,
                restartedOnce: false,
              };
              screenInPeersRef.current.set(fromUid, entry);

              pc.ontrack = (ev) => {
                const remoteStream = ev.streams[0] ?? new MediaStream([ev.track]);
                // Do NOT clear fallback or mark connected here — ontrack fires before ICE connects!
                // Wait until pc.getStats() proves real decoded video frames are flowing.
                setWatchedStreams((prev) => {
                  const current = prev[fromUid];
                  const alreadyVerified = verifiedWebRtcFramesRef.current.has(fromUid);
                  return {
                    ...prev,
                    [fromUid]: {
                      broadcasterUid: fromUid,
                      sessionId: entry.sessionId,
                      state: alreadyVerified
                        ? 'connected'
                        : current?.mode === 'relay'
                          ? 'relay'
                          : 'connecting',
                      mode: alreadyVerified
                        ? 'webrtc'
                        : current?.mode === 'relay'
                          ? 'relay'
                          : 'webrtc',
                      stream: remoteStream,
                      relaySource: current?.relaySource,
                      relayFrame: current?.relayFrame ?? null,
                      relayWidth: current?.relayWidth ?? 0,
                      relayHeight: current?.relayHeight ?? 0,
                    },
                  };
                });
                startStatsMonitor(fromUid, entry.sessionId, pc);
              };

              pc.onicecandidate = (ev) => {
                if (ev.candidate) {
                  void sendSignal(fromUid, 'screen', entry.sessionId, 'ice', ev.candidate.toJSON());
                }
              };

              pc.oniceconnectionstatechange = () => {
                if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
                  startStatsMonitor(fromUid, entry.sessionId, pc);
                } else if (
                  pc.iceConnectionState === 'failed' ||
                  (pc.iceConnectionState === 'disconnected' &&
                    !verifiedWebRtcFramesRef.current.has(fromUid))
                ) {
                  activateRelayFallback(fromUid, entry.sessionId);
                }
              };

              try {
                await pc.setRemoteDescription(
                  new RTCSessionDescription({
                    type: 'offer',
                    sdp: String(payload.sdp ?? ''),
                  })
                );
                entry.remoteDescSet = true;
                await flushPendingIce(entry);
                const answer = await pc.createAnswer();
                await pc.setLocalDescription(answer);
                await sendSignal(fromUid, 'screen', entry.sessionId, 'answer', {
                  sdp: answer.sdp,
                  type: answer.type,
                });
              } catch {
                activateRelayFallback(fromUid, entry.sessionId);
              }
              return;
            }
            if (type === 'answer') {
              const entry = screenOutPeersRef.current.get(fromUid);
              if (!entry || entry.sessionId !== sessionId) return;
              try {
                await entry.pc.setRemoteDescription(
                  new RTCSessionDescription({
                    type: 'answer',
                    sdp: String(payload.sdp ?? ''),
                  })
                );
                entry.remoteDescSet = true;
                await flushPendingIce(entry);
              } catch {
                // Ignore stale answer
              }
              return;
            }
            if (type === 'ice') {
              const candidate = payload as unknown as RTCIceCandidateInit;
              const targetEntry =
                screenInPeersRef.current.get(fromUid) ??
                screenOutPeersRef.current.get(fromUid);
              if (!targetEntry) return;
              if (targetEntry.remoteDescSet) {
                try {
                  await targetEntry.pc.addIceCandidate(new RTCIceCandidate(candidate));
                } catch {
                  // Ignore invalid candidate
                }
              } else {
                targetEntry.pendingIce.push(candidate);
              }
              return;
            }
          }

          // CAMERA SIGNALING
          if (channelKind === 'camera') {
            if (type === 'watch-request') {
              if (localCameraStreamRef.current && localCameraSessionRef.current) {
                await sendCameraOfferToViewer(fromUid, localCameraSessionRef.current);
              }
              return;
            }
            if (type === 'stop') {
              closePeerMapEntry(cameraInPeersRef.current, fromUid);
              setRemoteCameraStreams((prev) => {
                const next = { ...prev };
                delete next[fromUid];
                return next;
              });
              return;
            }
            if (type === 'offer') {
              closePeerMapEntry(cameraInPeersRef.current, fromUid);
              const pc = new RTCPeerConnection(rtcConfigRef.current);
              const entry: PeerEntry = {
                pc,
                sessionId,
                pendingIce: [],
                remoteDescSet: false,
                restartedOnce: false,
              };
              cameraInPeersRef.current.set(fromUid, entry);
              pc.ontrack = (ev) => {
                const stream = ev.streams[0] ?? new MediaStream([ev.track]);
                setRemoteCameraStreams((prev) => ({ ...prev, [fromUid]: stream }));
              };
              pc.onicecandidate = (ev) => {
                if (ev.candidate) {
                  void sendSignal(fromUid, 'camera', sessionId, 'ice', ev.candidate.toJSON());
                }
              };
              try {
                await pc.setRemoteDescription(
                  new RTCSessionDescription({ type: 'offer', sdp: String(payload.sdp ?? '') })
                );
                entry.remoteDescSet = true;
                await flushPendingIce(entry);
                const answer = await pc.createAnswer();
                await pc.setLocalDescription(answer);
                await sendSignal(fromUid, 'camera', sessionId, 'answer', {
                  sdp: answer.sdp,
                  type: answer.type,
                });
              } catch {
                closePeerMapEntry(cameraInPeersRef.current, fromUid);
              }
              return;
            }
            if (type === 'answer') {
              const entry = cameraOutPeersRef.current.get(fromUid);
              if (!entry) return;
              try {
                await entry.pc.setRemoteDescription(
                  new RTCSessionDescription({ type: 'answer', sdp: String(payload.sdp ?? '') })
                );
                entry.remoteDescSet = true;
                await flushPendingIce(entry);
              } catch {
                // Ignore
              }
              return;
            }
            if (type === 'ice') {
              const candidate = payload as unknown as RTCIceCandidateInit;
              const entry =
                cameraInPeersRef.current.get(fromUid) ?? cameraOutPeersRef.current.get(fromUid);
              if (!entry) return;
              if (entry.remoteDescSet) {
                await entry.pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
              } else {
                entry.pendingIce.push(candidate);
              }
              return;
            }
          }

          // VOICE SIGNALING
          if (channelKind === 'voice') {
            if (type === 'offer') {
              const entry = await ensureVoicePeer(fromUid, false);
              if (!entry) return;
              try {
                await entry.pc.setRemoteDescription(
                  new RTCSessionDescription({ type: 'offer', sdp: String(payload.sdp ?? '') })
                );
                entry.remoteDescSet = true;
                await flushPendingIce(entry);
                const answer = await entry.pc.createAnswer();
                await entry.pc.setLocalDescription(answer);
                await sendSignal(fromUid, 'voice', 'voice', 'answer', {
                  sdp: answer.sdp,
                  type: answer.type,
                });
              } catch {
                // Ignore stale offer
              }
              return;
            }
            if (type === 'answer') {
              const entry = voicePeersRef.current.get(fromUid);
              if (!entry) return;
              try {
                await entry.pc.setRemoteDescription(
                  new RTCSessionDescription({ type: 'answer', sdp: String(payload.sdp ?? '') })
                );
                entry.remoteDescSet = true;
                await flushPendingIce(entry);
              } catch {
                // Ignore
              }
              return;
            }
            if (type === 'ice') {
              const candidate = payload as unknown as RTCIceCandidateInit;
              const entry = voicePeersRef.current.get(fromUid);
              if (!entry) return;
              if (entry.remoteDescSet) {
                await entry.pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
              } else {
                entry.pendingIce.push(candidate);
              }
            }
          }
        })();
      });
    });

    return unsub;
  }, [
    joinedRoomId,
    uid,
    isVerified,
    sendSignal,
    sendScreenOfferToViewer,
    sendCameraOfferToViewer,
    stopWatchingStream,
    clearWatchFallback,
    startStatsMonitor,
    activateRelayFallback,
    ensureVoicePeer,
    ensureFirestoreRelayBroadcast,
    stopFirestoreRelayBroadcast,
  ]);

  const toggleMute = () => setMuted((prev) => !prev);
  const toggleDeafen = () => {
    setDeafened((prev) => {
      const next = !prev;
      if (next) setMuted(true);
      return next;
    });
  };
  const toggleHandRaised = () => setHandRaised((prev) => !prev);

  return {
    muted,
    deafened,
    speaking,
    handRaised,
    cameraOn,
    micAvailable,
    hasTurnServer,
    relayServing,
    localCameraStream,
    localScreenStream,
    localScreenSessionId,
    localScreenQuality,
    localScreenHasAudio,
    remoteVoiceStreams,
    remoteCameraStreams,
    watchedStreams,
    remoteSpeakingMap,
    toggleMute,
    toggleDeafen,
    toggleHandRaised,
    toggleCamera,
    startScreenShare,
    stopScreenShare,
    watchStream,
    stopWatchingStream,
  };
}
