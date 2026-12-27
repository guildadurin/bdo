import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  AlertCircle,
  Camera,
  Headphones,
  Loader2,
  Lock,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Monitor,
  MonitorOff,
  MonitorUp,
  Moon,
  PictureInPicture2,
  Radio,
  ShieldAlert,
  SlidersHorizontal,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { audioEngine } from '../lib/audio';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  STREAM_QUALITY_OPTIONS,
  STREAMING_ROOMS,
  type AfkPresenceRecord,
  type AuditoriumVoiceRecord,
  type GuildPage,
  type StreamQuality,
  type StreamingChannelSelection,
  type StreamingRoomId,
  type StreamingRoomMeta,
  type StreamingRoomPresenceRecord,
  type StreamingRoomRecord,
  type StreamingViewerRecord,
  type UserProfileRecord,
} from '../lib/guildData';
import { AfkRoom } from './AfkRoom';
import { AuditoriumRoom, AvatarCircle, UserProfileModal } from './AuditoriumRoom';
import { OrnateFrame } from './OrnateFrame';

const RTC_CONFIG: RTCConfiguration = {
  iceCandidatePoolSize: 10,
  iceServers: [
    {
      urls: [
        'stun:stun.l.google.com:19302',
        'stun:stun1.l.google.com:19302',
        'stun:stun2.l.google.com:19302',
        'stun:stun3.l.google.com:19302',
        'stun:stun4.l.google.com:19302',
        'stun:stun.cloudflare.com:3478',
        'stun:openrelay.metered.ca:80',
      ],
    },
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
  ],
};

const MAX_SDP_LENGTH = 50000;
const MAX_AUTO_RETRIES = 2;
const MAX_TRICKLE_CANDIDATES = 30;
const OFFER_TIMEOUT_MS = 12000;

function makeEmptyRoom(meta: StreamingRoomMeta): StreamingRoomRecord {
  return {
    roomId: meta.id,
    label: meta.label,
    subtitle: meta.subtitle,
    isLive: false,
    broadcasterUid: '',
    broadcasterName: '',
    broadcasterFamily: '',
    quality: 'auto',
    hasAudio: false,
    hasMic: false,
    streamTitle: '',
    sessionId: '',
    viewerCount: 0,
    isPublic: true,
    updatedAt: null,
  };
}

function makeSessionId(): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `str_${Date.now()}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
}

function getQualityMeta(quality: StreamQuality) {
  return STREAM_QUALITY_OPTIONS.find((q) => q.id === quality) ?? STREAM_QUALITY_OPTIONS[0];
}

function getVideoConstraints(quality: StreamQuality): MediaTrackConstraints {
  const meta = getQualityMeta(quality);
  if (quality === '1080p') {
    return {
      width: { ideal: meta.width, max: meta.width },
      height: { ideal: meta.height, max: meta.height },
      frameRate: { ideal: meta.frameRate, max: meta.frameRate },
    };
  }
  if (quality === '720p') {
    return {
      width: { ideal: meta.width, max: meta.width },
      height: { ideal: meta.height, max: meta.height },
      frameRate: { ideal: meta.frameRate, max: meta.frameRate },
    };
  }
  return {
    width: { ideal: 1280 },
    height: { ideal: 720 },
    frameRate: { ideal: 30 },
  };
}

async function applySenderQuality(pc: RTCPeerConnection, quality: StreamQuality): Promise<void> {
  const meta = getQualityMeta(quality);
  const videoSender = pc.getSenders().find((s) => s.track && s.track.kind === 'video');
  if (!videoSender) return;

  try {
    const params = videoSender.getParameters();
    if (!params.encodings || params.encodings.length === 0) {
      params.encodings = [{}];
    }
    const enc = params.encodings[0];
    if (quality === 'auto') {
      delete enc.maxBitrate;
      delete enc.maxFramerate;
      enc.scaleResolutionDownBy = 1;
      params.degradationPreference = 'balanced';
    } else if (quality === '720p') {
      enc.maxBitrate = meta.maxBitrate;
      enc.maxFramerate = meta.frameRate;
      enc.scaleResolutionDownBy = 1;
      params.degradationPreference = 'balanced';
    } else {
      enc.maxBitrate = meta.maxBitrate;
      enc.maxFramerate = meta.frameRate;
      enc.scaleResolutionDownBy = 1;
      params.degradationPreference = 'maintain-resolution';
    }
    await videoSender.setParameters(params);
  } catch {
    // Some browsers restrict setParameters fields on display capture tracks.
  }
}

function waitForIceGatheringComplete(
  pc: RTCPeerConnection,
  timeoutMs = 4500
): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    let settled = false;
    let hasSrflx = false;
    let hasRelay = false;
    let srflxTimer: number | null = null;
    let relayTimer: number | null = null;

    const finish = () => {
      if (settled) return;
      settled = true;
      pc.removeEventListener('icegatheringstatechange', onState);
      pc.removeEventListener('icecandidate', onCandidate);
      window.clearTimeout(hardTimer);
      if (srflxTimer !== null) window.clearTimeout(srflxTimer);
      if (relayTimer !== null) window.clearTimeout(relayTimer);
      resolve();
    };

    const onState = () => {
      if (pc.iceGatheringState === 'complete') finish();
    };

    const onCandidate = (event: RTCPeerConnectionIceEvent) => {
      const cand = event.candidate?.candidate ?? '';
      if (!cand) return;
      if (cand.includes(' typ srflx')) {
        hasSrflx = true;
        // Wait up to 1.8s after srflx so TURN relay can arrive without stalling if TURN is slow
        if (srflxTimer === null && !hasRelay) {
          srflxTimer = window.setTimeout(finish, 1800);
        }
      }
      if (cand.includes(' typ relay')) {
        hasRelay = true;
        if (srflxTimer !== null) {
          window.clearTimeout(srflxTimer);
          srflxTimer = null;
        }
        // Give a brief grace window for remaining candidates once both srflx and relay exist
        if (relayTimer === null && hasSrflx) {
          relayTimer = window.setTimeout(finish, 350);
        }
      }
    };

    pc.addEventListener('icegatheringstatechange', onState);
    pc.addEventListener('icecandidate', onCandidate);
    const hardTimer = window.setTimeout(finish, timeoutMs);
  });
}

function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

function getSafeConnectionMessage(state: string): string {
  if (state === 'waiting_offer') return 'Aguardando sinal do transmissor...';
  if (state === 'no_offer_timeout') return 'Sem resposta do transmissor';
  if (state === 'connecting') return 'Conectando transmissão...';
  if (state === 'connected') return 'Conectado';
  if (state === 'disconnected') return 'Reconectando...';
  if (state === 'failed') return 'Falha na conexão';
  return 'Aguardando sinal';
}

export function StreamingPage({
  onNavigate,
}: {
  onNavigate?: (page: GuildPage) => void;
}) {
  const { user, authReady, isAdmin, familyName, signInWithGoogle, signingIn } = useAuth();

  const [checkingApproval, setCheckingApproval] = useState(true);
  const [hasApprovedDoc, setHasApprovedDoc] = useState(false);

  const [selectedRoomId, setSelectedRoomId] = useState<StreamingRoomId>('sala-1');
  const [selectedChannel, setSelectedChannel] = useState<StreamingChannelSelection>('sala-1');
  const [rooms, setRooms] = useState<Record<StreamingRoomId, StreamingRoomRecord>>({
    'sala-1': makeEmptyRoom(STREAMING_ROOMS[0]),
    'sala-2': makeEmptyRoom(STREAMING_ROOMS[1]),
    'sala-3': makeEmptyRoom(STREAMING_ROOMS[2]),
  });

  // User profiles (for profile photos), Auditorium voice presence, AFK presence, and Streaming room presence
  const [profiles, setProfiles] = useState<Record<string, UserProfileRecord>>({});
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [auditoriumVoice, setAuditoriumVoice] = useState<AuditoriumVoiceRecord[]>([]);
  const [afkParticipants, setAfkParticipants] = useState<AfkPresenceRecord[]>([]);
  const [roomPresence, setRoomPresence] = useState<StreamingRoomPresenceRecord[]>([]);

  // Setup options before/during broadcast
  const [selectedQuality, setSelectedQuality] = useState<StreamQuality>('auto');
  const [streamTitleInput, setStreamTitleInput] = useState('');
  const [shareSystemAudio, setShareSystemAudio] = useState(true);
  const [includeMic, setIncludeMic] = useState(true);

  // Active local broadcast state
  const [isBroadcasting, setIsBroadcasting] = useState(false);
  const [broadcastRoomId, setBroadcastRoomId] = useState<StreamingRoomId | null>(null);
  const [broadcastSessionId, setBroadcastSessionId] = useState<string>('');
  const [micMuted, setMicMuted] = useState(false);
  const [hasCapturedScreenAudio, setHasCapturedScreenAudio] = useState(false);
  const [hasCapturedMic, setHasCapturedMic] = useState(false);
  const [startingBroadcast, setStartingBroadcast] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [broadcastElapsed, setBroadcastElapsed] = useState(0);

  // Active viewer state
  const [isWatching, setIsWatching] = useState(false);
  const [watchingRoomId, setWatchingRoomId] = useState<StreamingRoomId | null>(null);
  const [watchingSessionId, setWatchingSessionId] = useState<string>('');
  const [viewerStatus, setViewerStatus] = useState<string>('idle');
  const [joiningRoom, setJoiningRoom] = useState(false);
  const [viewerMuted, setViewerMuted] = useState(false);
  const [viewerVolume, setViewerVolume] = useState(85);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [viewerQualityPref, setViewerQualityPref] = useState<StreamQuality>('auto');

  // Connected viewers list (populated for broadcaster/admin)
  const [roomViewers, setRoomViewers] = useState<StreamingViewerRecord[]>([]);

  // Stage UI state
  const [actualResolution, setActualResolution] = useState<string>('');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [forceStopping, setForceStopping] = useState(false);

  // Refs for WebRTC & media lifecycle
  const stageContainerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const displayStreamRef = useRef<MediaStream | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const previewStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const broadcasterPcsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const offeredViewerIdsRef = useRef<Set<string>>(new Set());
  const inFlightOfferUidsRef = useRef<Set<string>>(new Set());
  const answeredViewerIdsRef = useRef<Set<string>>(new Set());
  const broadcasterRetryCountRef = useRef<Map<string, number>>(new Map());
  const broadcasterRetryTimersRef = useRef<Map<string, number>>(new Map());
  const broadcasterCandUnsubsRef = useRef<Map<string, () => void>>(new Map());
  const broadcasterRemoteCandsRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const broadcasterAddedCandIdsRef = useRef<Map<string, Set<string>>>(new Map());
  const viewerPcRef = useRef<RTCPeerConnection | null>(null);
  const viewerHandledOfferRef = useRef<string>('');
  const viewerRemoteCandsRef = useRef<RTCIceCandidateInit[]>([]);
  const viewerAddedCandIdsRef = useRef<Set<string>>(new Set());
  const viewerOfferTimeoutRef = useRef<number | null>(null);
  const watchingBroadcasterUidRef = useRef<string>('');
  const audioCtxRef = useRef<AudioContext | null>(null);
  const meterRafRef = useRef<number | null>(null);
  const lastViewerCountRef = useRef<number>(0);
  const selectedQualityRef = useRef<StreamQuality>(selectedQuality);
  selectedQualityRef.current = selectedQuality;
  const viewerMutedRef = useRef<boolean>(viewerMuted);
  viewerMutedRef.current = viewerMuted;

  const selectedRoomMeta = useMemo(
    () => STREAMING_ROOMS.find((r) => r.id === selectedRoomId) ?? STREAMING_ROOMS[0],
    [selectedRoomId]
  );
  const selectedRoom = rooms[selectedRoomId];
  const isBroadcasterOfSelected =
    isBroadcasting && broadcastRoomId === selectedRoomId;
  const isViewerOfSelected =
    isWatching && watchingRoomId === selectedRoomId;
  const canShareScreen =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia);
  const canUsePiP =
    typeof document !== 'undefined' && Boolean(document.pictureInPictureEnabled);

  const canUseRooms = Boolean(isAdmin || (user?.emailVerified && hasApprovedDoc));

  const flashNotice = useCallback((type: 'ok' | 'err', text: string) => {
    setNotice({ type, text });
  }, []);

  // Verify authoritative approval status (approvedUsers/{uid}) in real time
  useEffect(() => {
    if (!authReady) return;
    if (!user) {
      setHasApprovedDoc(false);
      setCheckingApproval(false);
      return;
    }
    if (isAdmin) {
      setHasApprovedDoc(true);
      setCheckingApproval(false);
      return;
    }

    setCheckingApproval(true);
    const unsubscribe = onSnapshot(
      doc(db, 'approvedUsers', user.uid),
      (snap) => {
        setHasApprovedDoc(snap.exists() && Boolean(snap.data()?.approved));
        setCheckingApproval(false);
      },
      () => {
        setHasApprovedDoc(false);
        setCheckingApproval(false);
      }
    );

    return unsubscribe;
  }, [authReady, user, isAdmin]);

  // Subscribe to user profiles (own profile always for signed-in users; all public profiles for approved/admin)
  useEffect(() => {
    if (!authReady || !user) {
      setProfiles({});
      return;
    }

    if (!canUseRooms) {
      const unsubscribe = onSnapshot(
        doc(db, 'userProfiles', user.uid),
        (snap) => {
          if (!snap.exists()) {
            setProfiles({});
            return;
          }
          const data = snap.data();
          setProfiles({
            [user.uid]: {
              userId: String(data.userId ?? user.uid),
              displayName: String(data.displayName ?? user.displayName ?? ''),
              familyName: String(data.familyName ?? familyName ?? ''),
              avatarDataUrl: data.avatarDataUrl ? String(data.avatarDataUrl) : '',
              isPublic: Boolean(data.isPublic),
              updatedAt:
                data.updatedAt && typeof data.updatedAt.toDate === 'function'
                  ? data.updatedAt.toDate()
                  : null,
            },
          });
        },
        () => {}
      );
      return unsubscribe;
    }

    const q = query(
      collection(db, 'userProfiles'),
      where('isPublic', '==', true),
      limit(60)
    );
    const unsubscribe = onSnapshot(
      q,
      (snap) => {
        const next: Record<string, UserProfileRecord> = {};
        for (const d of snap.docs) {
          const data = d.data();
          const uid = String(data.userId ?? d.id);
          next[uid] = {
            userId: uid,
            displayName: String(data.displayName ?? ''),
            familyName: String(data.familyName ?? ''),
            avatarDataUrl: data.avatarDataUrl ? String(data.avatarDataUrl) : '',
            isPublic: Boolean(data.isPublic),
            updatedAt:
              data.updatedAt && typeof data.updatedAt.toDate === 'function'
                ? data.updatedAt.toDate()
                : null,
          };
        }
        setProfiles(next);
      },
      () => {}
    );
    return unsubscribe;
  }, [authReady, user, canUseRooms, familyName]);

  // Subscribe to Auditorium voice participants only when authorized
  useEffect(() => {
    if (!canUseRooms) {
      setAuditoriumVoice([]);
      return;
    }

    const q = query(
      collection(db, 'auditoriumVoice'),
      where('room', '==', 'auditorio'),
      limit(40)
    );
    const unsubscribe = onSnapshot(
      q,
      (snap) => {
        const list: AuditoriumVoiceRecord[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            participantUid: String(data.participantUid ?? d.id),
            room: 'auditorio',
            displayName: String(data.displayName ?? 'Membro'),
            familyName: String(data.familyName ?? ''),
            muted: Boolean(data.muted),
            deafened: Boolean(data.deafened),
            sessionId: String(data.sessionId ?? ''),
            joinedAt:
              data.joinedAt && typeof data.joinedAt.toDate === 'function'
                ? data.joinedAt.toDate()
                : null,
            updatedAt:
              data.updatedAt && typeof data.updatedAt.toDate === 'function'
                ? data.updatedAt.toDate()
                : null,
          };
        });
        setAuditoriumVoice(list);
      },
      () => {}
    );
    return unsubscribe;
  }, [canUseRooms]);

  // Subscribe to Jogador AFK silent presence only when authorized
  useEffect(() => {
    if (!canUseRooms) {
      setAfkParticipants([]);
      return;
    }

    const q = query(
      collection(db, 'afkPresence'),
      where('room', '==', 'afk'),
      limit(50)
    );
    const unsubscribe = onSnapshot(
      q,
      (snap) => {
        const list: AfkPresenceRecord[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            participantUid: String(data.participantUid ?? d.id),
            room: 'afk',
            displayName: String(data.displayName ?? 'Membro'),
            familyName: String(data.familyName ?? ''),
            joinedAt:
              data.joinedAt && typeof data.joinedAt.toDate === 'function'
                ? data.joinedAt.toDate()
                : null,
            updatedAt:
              data.updatedAt && typeof data.updatedAt.toDate === 'function'
                ? data.updatedAt.toDate()
                : null,
          };
        });
        setAfkParticipants(list);
      },
      () => {}
    );
    return unsubscribe;
  }, [canUseRooms]);

  // Refs for presence & AFK cleanup without stale closures or race conditions
  const hasMyRoomPresenceRef = useRef(false);
  const presenceLoadedRef = useRef(false);
  const presencePendingOpsRef = useRef(0);
  const presenceQueueRef = useRef<Promise<void>>(Promise.resolve());

  // Subscribe to Sala 1, Sala 2, and Sala 3 participant presence only when authorized
  // Using one equality query per room guarantees static Firestore rules compatibility.
  useEffect(() => {
    if (!canUseRooms || !user) {
      setRoomPresence([]);
      hasMyRoomPresenceRef.current = false;
      presenceLoadedRef.current = false;
      return;
    }

    const docsByRoom: Record<StreamingRoomId, StreamingRoomPresenceRecord[]> = {
      'sala-1': [],
      'sala-2': [],
      'sala-3': [],
    };
    const loadedRooms = new Set<StreamingRoomId>();
    const currentUid = user.uid;

    const unsubscribes = STREAMING_ROOMS.map((meta) => {
      const q = query(
        collection(db, 'streamingRoomPresence'),
        where('roomId', '==', meta.id),
        limit(25)
      );
      return onSnapshot(
        q,
        (snap) => {
          docsByRoom[meta.id] = snap.docs.map((d) => {
            const data = d.data();
            const role: 'broadcaster' | 'viewer' =
              data.role === 'broadcaster' ? 'broadcaster' : 'viewer';
            return {
              participantUid: String(data.participantUid ?? d.id),
              roomId: meta.id,
              role,
              displayName: String(data.displayName ?? 'Membro'),
              familyName: String(data.familyName ?? ''),
              joinedAt:
                data.joinedAt && typeof data.joinedAt.toDate === 'function'
                  ? data.joinedAt.toDate()
                  : null,
              updatedAt:
                data.updatedAt && typeof data.updatedAt.toDate === 'function'
                  ? data.updatedAt.toDate()
                  : null,
            };
          });
          loadedRooms.add(meta.id);
          const merged = [
            ...docsByRoom['sala-1'],
            ...docsByRoom['sala-2'],
            ...docsByRoom['sala-3'],
          ];
          setRoomPresence(merged);

          if (loadedRooms.size === STREAMING_ROOMS.length) {
            presenceLoadedRef.current = true;
            if (presencePendingOpsRef.current === 0) {
              hasMyRoomPresenceRef.current = merged.some(
                (p) => p.participantUid === currentUid
              );
            }
          } else if (
            presencePendingOpsRef.current === 0 &&
            merged.some((p) => p.participantUid === currentUid)
          ) {
            hasMyRoomPresenceRef.current = true;
          }
        },
        (err) => {
          console.error(`Erro ao ouvir presença da ${meta.label}:`, err);
        }
      );
    });

    return () => {
      for (const unsub of unsubscribes) {
        unsub();
      }
    };
  }, [canUseRooms, user]);

  const isMeAfk = useMemo(
    () => Boolean(user && afkParticipants.some((p) => p.participantUid === user.uid)),
    [user, afkParticipants]
  );

  const myRoomPresence = useMemo(
    () =>
      user ? roomPresence.find((p) => p.participantUid === user.uid) ?? null : null,
    [user, roomPresence]
  );

  const roomPresenceByRoom = useMemo(() => {
    const grouped: Record<StreamingRoomId, StreamingRoomPresenceRecord[]> = {
      'sala-1': [],
      'sala-2': [],
      'sala-3': [],
    };
    const seenByRoom: Record<StreamingRoomId, Set<string>> = {
      'sala-1': new Set(),
      'sala-2': new Set(),
      'sala-3': new Set(),
    };

    for (const p of roomPresence) {
      if (!seenByRoom[p.roomId].has(p.participantUid)) {
        seenByRoom[p.roomId].add(p.participantUid);
        grouped[p.roomId].push(p);
      }
    }

    // Ensure an active broadcaster always appears immediately even before presence snapshot arrives
    for (const meta of STREAMING_ROOMS) {
      const room = rooms[meta.id];
      if (room.isLive && room.broadcasterUid && !seenByRoom[meta.id].has(room.broadcasterUid)) {
        seenByRoom[meta.id].add(room.broadcasterUid);
        grouped[meta.id].unshift({
          participantUid: room.broadcasterUid,
          roomId: meta.id,
          role: 'broadcaster',
          displayName: room.broadcasterName || 'Membro',
          familyName: room.broadcasterFamily || room.broadcasterName || 'Membro',
          joinedAt: null,
          updatedAt: null,
        });
      }
    }

    // Sort broadcasters first, then alphabetically by family/display name
    for (const meta of STREAMING_ROOMS) {
      grouped[meta.id].sort((a, b) => {
        if (a.role !== b.role) return a.role === 'broadcaster' ? -1 : 1;
        return (a.familyName || a.displayName).localeCompare(
          b.familyName || b.displayName,
          'pt-BR'
        );
      });
    }

    return grouped;
  }, [roomPresence, rooms]);

  // Additional refs for AFK cleanup & current channel without stale closures
  const isMeAfkRef = useRef(isMeAfk);
  isMeAfkRef.current = isMeAfk;
  const profilesRef = useRef(profiles);
  profilesRef.current = profiles;
  const selectedChannelRef = useRef<StreamingChannelSelection>(selectedChannel);
  selectedChannelRef.current = selectedChannel;

  const removeFromAfkIfPresent = useCallback(
    async (roomLabel?: string): Promise<boolean> => {
      if (!user || !isMeAfkRef.current) return false;
      try {
        await deleteDoc(doc(db, 'afkPresence', user.uid));
        if (roomLabel) {
          flashNotice(
            'ok',
            `Você entrou na ${roomLabel} e saiu automaticamente da sala Jogador AFK.`
          );
        }
        return true;
      } catch (err) {
        console.error('Erro ao remover usuário da sala Jogador AFK:', err);
        return false;
      }
    },
    [flashNotice, user]
  );

  const syncMyRoomPresence = useCallback(
    (roomId: StreamingRoomId, role: 'broadcaster' | 'viewer') => {
      if (!canUseRooms || !user) return;
      const currentProfile = profilesRef.current[user.uid];
      const displayName = (
        currentProfile?.displayName ||
        user.displayName ||
        familyName ||
        'Membro'
      )
        .trim()
        .slice(0, 60) || 'Membro';
      const resolvedFamily = (
        currentProfile?.familyName ||
        familyName ||
        user.displayName ||
        'Membro'
      )
        .trim()
        .slice(0, 40) || 'Membro';

      const docRef = doc(db, 'streamingRoomPresence', user.uid);
      const createPayload = {
        participantUid: user.uid,
        roomId,
        role,
        displayName,
        familyName: resolvedFamily,
        joinedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      const updatePayload = {
        roomId,
        role,
        displayName,
        familyName: resolvedFamily,
        updatedAt: serverTimestamp(),
      };

      presencePendingOpsRef.current += 1;
      const run = async () => {
        try {
          if (hasMyRoomPresenceRef.current) {
            try {
              await updateDoc(docRef, updatePayload);
              return;
            } catch (err) {
              const code = (err as { code?: string })?.code ?? '';
              if (code !== 'not-found') throw err;
              hasMyRoomPresenceRef.current = false;
            }
          }

          // Always confirm existence on the server before creating when snapshots
          // haven't all loaded (prevents calling setDoc with a new joinedAt on an existing doc).
          if (!presenceLoadedRef.current) {
            const snap = await getDoc(docRef);
            if (snap.exists()) {
              hasMyRoomPresenceRef.current = true;
              await updateDoc(docRef, updatePayload);
              return;
            }
          }

          try {
            await setDoc(docRef, createPayload);
            hasMyRoomPresenceRef.current = true;
          } catch (err) {
            const code = (err as { code?: string })?.code ?? '';
            if (code !== 'permission-denied') throw err;
            // A concurrent tab or prior session may already have created the doc;
            // check once and switch to updateDoc (which preserves joinedAt).
            const snap = await getDoc(docRef);
            if (snap.exists()) {
              hasMyRoomPresenceRef.current = true;
              await updateDoc(docRef, updatePayload);
              return;
            }
            throw err;
          }
        } catch (err) {
          console.error('Erro ao atualizar presença na sala de transmissão:', err);
        } finally {
          presencePendingOpsRef.current = Math.max(0, presencePendingOpsRef.current - 1);
        }
      };

      presenceQueueRef.current = presenceQueueRef.current.then(run, run);
    },
    [canUseRooms, familyName, user]
  );

  const leaveMyRoomPresence = useCallback(() => {
    if (!user) return;
    const docRef = doc(db, 'streamingRoomPresence', user.uid);
    presencePendingOpsRef.current += 1;
    const run = async () => {
      try {
        if (!hasMyRoomPresenceRef.current) return;
        await deleteDoc(docRef);
        hasMyRoomPresenceRef.current = false;
      } catch (err) {
        console.error('Erro ao sair da presença da sala de transmissão:', err);
      } finally {
        presencePendingOpsRef.current = Math.max(0, presencePendingOpsRef.current - 1);
      }
    };
    presenceQueueRef.current = presenceQueueRef.current.then(run, run);
  }, [user]);

  // Subscribe to streaming rooms only when authorized (approved candidate or admin)
  useEffect(() => {
    if (!canUseRooms) {
      setRooms({
        'sala-1': makeEmptyRoom(STREAMING_ROOMS[0]),
        'sala-2': makeEmptyRoom(STREAMING_ROOMS[1]),
        'sala-3': makeEmptyRoom(STREAMING_ROOMS[2]),
      });
      return;
    }

    const q = query(
      collection(db, 'streamingRooms'),
      where('isPublic', '==', true)
    );
    const unsubscribe = onSnapshot(
      q,
      (snap) => {
        setRooms((prev) => {
          const next: Record<StreamingRoomId, StreamingRoomRecord> = {
            'sala-1': prev['sala-1'] ?? makeEmptyRoom(STREAMING_ROOMS[0]),
            'sala-2': prev['sala-2'] ?? makeEmptyRoom(STREAMING_ROOMS[1]),
            'sala-3': prev['sala-3'] ?? makeEmptyRoom(STREAMING_ROOMS[2]),
          };
          for (const d of snap.docs) {
            const data = d.data();
            const rid = String(data.roomId ?? d.id) as StreamingRoomId;
            if (rid !== 'sala-1' && rid !== 'sala-2' && rid !== 'sala-3') continue;
            const meta = STREAMING_ROOMS.find((m) => m.id === rid) ?? STREAMING_ROOMS[0];
            next[rid] = {
              roomId: rid,
              label: String(data.label ?? meta.label),
              subtitle: String(data.subtitle ?? meta.subtitle),
              isLive: Boolean(data.isLive),
              broadcasterUid: String(data.broadcasterUid ?? ''),
              broadcasterName: String(data.broadcasterName ?? ''),
              broadcasterFamily: String(data.broadcasterFamily ?? ''),
              quality: (data.quality === '720p' || data.quality === '1080p'
                ? data.quality
                : 'auto') as StreamQuality,
              hasAudio: Boolean(data.hasAudio),
              hasMic: Boolean(data.hasMic),
              streamTitle: String(data.streamTitle ?? ''),
              sessionId: String(data.sessionId ?? ''),
              viewerCount: Math.max(0, Number(data.viewerCount ?? 0)),
              isPublic: Boolean(data.isPublic),
              updatedAt: data.updatedAt?.toDate ? data.updatedAt.toDate() : null,
            };
          }
          return next;
        });
      },
      (error) => {
        console.error('Erro ao sincronizar salas de streaming:', error);
      }
    );
    return unsubscribe;
  }, [canUseRooms]);

  // Stop audio level meter
  const stopAudioMeter = useCallback(() => {
    if (meterRafRef.current !== null) {
      window.cancelAnimationFrame(meterRafRef.current);
      meterRafRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    setAudioLevel(0);
  }, []);

  // Real Web Audio amplitude meter for broadcaster mic/screen audio
  const startAudioMeter = useCallback(
    (stream: MediaStream) => {
      stopAudioMeter();
      const tracks = stream.getAudioTracks();
      if (tracks.length === 0) return;
      try {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        const src = ctx.createMediaStreamSource(stream);
        src.connect(analyser);
        audioCtxRef.current = ctx;
        const data = new Uint8Array(analyser.frequencyBinCount);

        const tick = () => {
          analyser.getByteFrequencyData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i++) sum += data[i];
          const avg = sum / data.length;
          setAudioLevel(Math.min(100, Math.round((avg / 110) * 100)));
          meterRafRef.current = window.requestAnimationFrame(tick);
        };
        meterRafRef.current = window.requestAnimationFrame(tick);
      } catch {
        // Silently skip meter if audio context is unavailable.
      }
    },
    [stopAudioMeter]
  );

  const attachVideoStream = useCallback((stream: MediaStream | null, muted: boolean) => {
    const el = videoRef.current;
    if (!el) return;
    el.srcObject = stream;
    el.muted = muted;
    if (stream) {
      el.play().catch(() => {
        if (!muted) {
          el.muted = true;
          setViewerMuted(true);
          setAutoplayBlocked(true);
          el.play().catch(() => {});
        }
      });
    }
  }, []);

  // Fullscreen listener
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Track actual video resolution flowing into <video>
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    const updateRes = () => {
      if (el.videoWidth > 0 && el.videoHeight > 0) {
        setActualResolution(`${el.videoWidth} × ${el.videoHeight}`);
      } else {
        setActualResolution('');
      }
    };
    el.addEventListener('loadedmetadata', updateRes);
    el.addEventListener('resize', updateRes);
    const interval = window.setInterval(updateRes, 2000);
    return () => {
      el.removeEventListener('loadedmetadata', updateRes);
      el.removeEventListener('resize', updateRes);
      window.clearInterval(interval);
    };
  }, [isBroadcasterOfSelected, isViewerOfSelected]);

  // Apply viewer volume changes to <video>
  useEffect(() => {
    const el = videoRef.current;
    if (!el || isBroadcasterOfSelected) return;
    el.volume = Math.max(0, Math.min(1, viewerVolume / 100));
    el.muted = viewerMuted;
  }, [viewerVolume, viewerMuted, isBroadcasterOfSelected]);

  // Broadcast elapsed timer
  useEffect(() => {
    if (!isBroadcasting) {
      setBroadcastElapsed(0);
      return;
    }
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setBroadcastElapsed(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isBroadcasting]);

  // Keep local preview attached when returning to the broadcasting room
  useEffect(() => {
    if (isBroadcasterOfSelected && previewStreamRef.current) {
      attachVideoStream(previewStreamRef.current, true);
    } else if (isViewerOfSelected && remoteStreamRef.current) {
      attachVideoStream(remoteStreamRef.current, viewerMuted);
    } else if (!isBroadcasterOfSelected && !isViewerOfSelected) {
      attachVideoStream(null, true);
      setActualResolution('');
    }
  }, [isBroadcasterOfSelected, isViewerOfSelected, attachVideoStream, viewerMuted]);

  const cleanupBroadcastResources = useCallback(() => {
    for (const pc of broadcasterPcsRef.current.values()) {
      try {
        pc.close();
      } catch {
        // Ignore close errors.
      }
    }
    for (const timer of broadcasterRetryTimersRef.current.values()) {
      window.clearTimeout(timer);
    }
    broadcasterRetryTimersRef.current.clear();
    broadcasterRetryCountRef.current.clear();
    for (const unsub of broadcasterCandUnsubsRef.current.values()) {
      unsub();
    }
    broadcasterCandUnsubsRef.current.clear();
    broadcasterRemoteCandsRef.current.clear();
    broadcasterAddedCandIdsRef.current.clear();
    broadcasterPcsRef.current.clear();
    offeredViewerIdsRef.current.clear();
    inFlightOfferUidsRef.current.clear();
    answeredViewerIdsRef.current.clear();
    lastViewerCountRef.current = 0;

    if (displayStreamRef.current) {
      for (const t of displayStreamRef.current.getTracks()) t.stop();
      displayStreamRef.current = null;
    }
    if (micStreamRef.current) {
      for (const t of micStreamRef.current.getTracks()) t.stop();
      micStreamRef.current = null;
    }
    previewStreamRef.current = null;
    stopAudioMeter();
    setRoomViewers([]);
    setHasCapturedScreenAudio(false);
    setHasCapturedMic(false);
    setMicMuted(false);
    setActualResolution('');
  }, [stopAudioMeter]);

  const stopBroadcast = useCallback(
    async (roomIdOverride?: StreamingRoomId, silent = false) => {
      const targetRoomId = roomIdOverride ?? broadcastRoomId;
      cleanupBroadcastResources();
      setIsBroadcasting(false);
      setBroadcastRoomId(null);
      setBroadcastSessionId('');
      if (videoRef.current) videoRef.current.srcObject = null;

      if (targetRoomId && user) {
        const meta = STREAMING_ROOMS.find((r) => r.id === targetRoomId) ?? STREAMING_ROOMS[0];
        try {
          await updateDoc(doc(db, 'streamingRooms', targetRoomId), {
            isLive: false,
            broadcasterUid: '',
            broadcasterName: '',
            broadcasterFamily: '',
            quality: 'auto',
            hasAudio: false,
            hasMic: false,
            streamTitle: '',
            sessionId: '',
            viewerCount: 0,
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          console.warn('Falha ao atualizar status offline da sala:', meta.label, err);
        }
      }
      if (!silent) {
        if (targetRoomId && selectedChannelRef.current === targetRoomId) {
          syncMyRoomPresence(targetRoomId, 'viewer');
        }
        audioEngine.playSfx('click');
        flashNotice('ok', 'Transmissão encerrada.');
      }
    },
    [broadcastRoomId, cleanupBroadcastResources, flashNotice, syncMyRoomPresence, user]
  );

  const leaveWatching = useCallback(
    async (silent = false) => {
      const rid = watchingRoomId;
      if (viewerOfferTimeoutRef.current !== null) {
        window.clearTimeout(viewerOfferTimeoutRef.current);
        viewerOfferTimeoutRef.current = null;
      }
      if (viewerPcRef.current) {
        try {
          viewerPcRef.current.close();
        } catch {
          // Ignore close errors.
        }
        viewerPcRef.current = null;
      }
      viewerHandledOfferRef.current = '';
      viewerRemoteCandsRef.current = [];
      viewerAddedCandIdsRef.current.clear();
      watchingBroadcasterUidRef.current = '';
      remoteStreamRef.current = null;
      if (videoRef.current) videoRef.current.srcObject = null;
      setIsWatching(false);
      setWatchingRoomId(null);
      setWatchingSessionId('');
      setViewerStatus('idle');
      setAutoplayBlocked(false);
      setActualResolution('');

      if (rid && user) {
        try {
          await deleteDoc(doc(db, 'streamingRooms', rid, 'viewers', user.uid));
        } catch {
          // Ignore missing doc on cleanup.
        }
      }
      if (!silent) {
        audioEngine.playSfx('click');
      }
    },
    [user, watchingRoomId]
  );

  // Stop local broadcast / leave watching on component unmount
  const stopBroadcastRef = useRef(stopBroadcast);
  stopBroadcastRef.current = stopBroadcast;
  const leaveWatchingRef = useRef(leaveWatching);
  leaveWatchingRef.current = leaveWatching;
  const isBroadcastingRef = useRef(isBroadcasting);
  isBroadcastingRef.current = isBroadcasting;
  const isWatchingRef = useRef(isWatching);
  isWatchingRef.current = isWatching;

  const leaveMyRoomPresenceRef = useRef(leaveMyRoomPresence);
  leaveMyRoomPresenceRef.current = leaveMyRoomPresence;

  useEffect(() => {
    const onBeforeUnload = () => {
      if (isBroadcastingRef.current) {
        void stopBroadcastRef.current(undefined, true);
      }
      if (isWatchingRef.current) {
        void leaveWatchingRef.current(true);
      }
      if (hasMyRoomPresenceRef.current) {
        leaveMyRoomPresenceRef.current();
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      if (isBroadcastingRef.current) {
        void stopBroadcastRef.current(undefined, true);
      }
      if (isWatchingRef.current) {
        void leaveWatchingRef.current(true);
      }
      if (hasMyRoomPresenceRef.current) {
        leaveMyRoomPresenceRef.current();
      }
    };
  }, []);

  // Broadcaster signaling loop: watch viewers joining current session
  // Query by broadcasterUid (single equality filter) so Firestore rules require zero get() calls on list.
  useEffect(() => {
    if (!isBroadcasting || !broadcastRoomId || !broadcastSessionId || !user) return;

    const viewersCol = collection(db, 'streamingRooms', broadcastRoomId, 'viewers');
    const q = query(viewersCol, where('broadcasterUid', '==', user.uid), limit(40));

    const unsubscribe = onSnapshot(
      q,
      (snap) => {
        const activeIds = new Set<string>();
        const list: StreamingViewerRecord[] = [];

        snap.docs.forEach((docSnap) => {
          const data = docSnap.data();
          if (String(data.sessionId ?? '') !== broadcastSessionId) return;
          const vUid = String(data.viewerUid ?? docSnap.id);
          activeIds.add(vUid);
          list.push({
            viewerUid: vUid,
            broadcasterUid: String(data.broadcasterUid ?? user.uid),
            viewerName: String(data.viewerName ?? 'Espectador'),
            viewerFamily: String(data.viewerFamily ?? 'Durin'),
            sessionId: String(data.sessionId ?? ''),
            preferredQuality: (data.preferredQuality === '720p' || data.preferredQuality === '1080p'
              ? data.preferredQuality
              : 'auto') as StreamQuality,
            status: (data.status ?? 'waiting') as StreamingViewerRecord['status'],
            offerSdp: data.offerSdp ? String(data.offerSdp) : undefined,
            answerSdp: data.answerSdp ? String(data.answerSdp) : undefined,
            joinedAt: data.joinedAt?.toDate ? data.joinedAt.toDate() : null,
            updatedAt: data.updatedAt?.toDate ? data.updatedAt.toDate() : null,
          });
        });

        setRoomViewers(list);

        // Update viewer count on room doc only when changed
        if (list.length !== lastViewerCountRef.current) {
          lastViewerCountRef.current = list.length;
          updateDoc(doc(db, 'streamingRooms', broadcastRoomId), {
            viewerCount: list.length,
            updatedAt: serverTimestamp(),
          }).catch(() => {});
        }

        // Cleanup peers that left
        for (const [peerUid, pc] of broadcasterPcsRef.current.entries()) {
          if (!activeIds.has(peerUid)) {
            const pendingTimer = broadcasterRetryTimersRef.current.get(peerUid);
            if (pendingTimer !== undefined) {
              window.clearTimeout(pendingTimer);
              broadcasterRetryTimersRef.current.delete(peerUid);
            }
            const candUnsub = broadcasterCandUnsubsRef.current.get(peerUid);
            if (candUnsub) {
              candUnsub();
              broadcasterCandUnsubsRef.current.delete(peerUid);
            }
            broadcasterRemoteCandsRef.current.delete(peerUid);
            broadcasterAddedCandIdsRef.current.delete(peerUid);
            try {
              pc.close();
            } catch {
              // Ignore
            }
            broadcasterPcsRef.current.delete(peerUid);
            offeredViewerIdsRef.current.delete(peerUid);
            inFlightOfferUidsRef.current.delete(peerUid);
            answeredViewerIdsRef.current.delete(peerUid);
            broadcasterRetryCountRef.current.delete(peerUid);
          }
        }

        const ensureCandidateListener = (viewerUid: string) => {
          if (broadcasterCandUnsubsRef.current.has(viewerUid)) return;
          const candCol = collection(
            db,
            'streamingRooms',
            broadcastRoomId,
            'viewers',
            viewerUid,
            'candidates'
          );
          const candQuery = query(candCol, where('toUid', '==', user.uid), limit(100));
          const unsub = onSnapshot(
            candQuery,
            (candSnap) => {
              let seen = broadcasterAddedCandIdsRef.current.get(viewerUid);
              if (!seen) {
                seen = new Set<string>();
                broadcasterAddedCandIdsRef.current.set(viewerUid, seen);
              }
              let queue = broadcasterRemoteCandsRef.current.get(viewerUid);
              if (!queue) {
                queue = [];
                broadcasterRemoteCandsRef.current.set(viewerUid, queue);
              }

              for (const docChange of candSnap.docChanges()) {
                if (docChange.type !== 'added') continue;
                const d = docChange.doc;
                if (seen.has(d.id)) continue;
                const cData = d.data();
                if (String(cData.sessionId ?? '') !== broadcastSessionId) continue;
                if (String(cData.role ?? '') !== 'viewer') continue;
                const candStr = String(cData.candidate ?? '');
                if (!candStr) continue;
                seen.add(d.id);

                const candInit: RTCIceCandidateInit = {
                  candidate: candStr,
                  sdpMid: typeof cData.sdpMid === 'string' && cData.sdpMid.length > 0 ? cData.sdpMid : null,
                  sdpMLineIndex:
                    typeof cData.sdpMLineIndex === 'number' ? cData.sdpMLineIndex : 0,
                };
                const pc = broadcasterPcsRef.current.get(viewerUid);
                if (pc && pc.remoteDescription && pc.signalingState !== 'closed') {
                  void pc.addIceCandidate(candInit).catch(() => {});
                } else {
                  queue.push(candInit);
                }
              }
            },
            (err) => {
              console.error('Erro ao ouvir candidatos ICE do espectador:', err);
            }
          );
          broadcasterCandUnsubsRef.current.set(viewerUid, unsub);
        };

        const flushBroadcasterQueuedCandidates = (viewerUid: string, pc: RTCPeerConnection) => {
          const queue = broadcasterRemoteCandsRef.current.get(viewerUid);
          if (!queue || queue.length === 0) return;
          const pending = [...queue];
          queue.length = 0;
          for (const candInit of pending) {
            if (pc.signalingState === 'closed') break;
            void pc.addIceCandidate(candInit).catch(() => {});
          }
        };

        const sendOfferToViewer = async (viewerUid: string, isRetry = false) => {
          const displayStream = displayStreamRef.current;
          if (!displayStream || inFlightOfferUidsRef.current.has(viewerUid)) return;
          const pendingTimer = broadcasterRetryTimersRef.current.get(viewerUid);
          if (pendingTimer !== undefined) {
            window.clearTimeout(pendingTimer);
            broadcasterRetryTimersRef.current.delete(viewerUid);
          }
          inFlightOfferUidsRef.current.add(viewerUid);
          offeredViewerIdsRef.current.add(viewerUid);
          answeredViewerIdsRef.current.delete(viewerUid);

          const prevPc = broadcasterPcsRef.current.get(viewerUid);
          if (prevPc) {
            try {
              prevPc.close();
            } catch {
              // Ignore close errors.
            }
            broadcasterPcsRef.current.delete(viewerUid);
          }
          broadcasterRemoteCandsRef.current.set(viewerUid, []);
          ensureCandidateListener(viewerUid);

          try {
            const pc = new RTCPeerConnection(RTC_CONFIG);
            broadcasterPcsRef.current.set(viewerUid, pc);

            const outboundStream = new MediaStream();
            for (const track of displayStream.getTracks()) {
              outboundStream.addTrack(track);
              pc.addTrack(track, outboundStream);
            }
            if (micStreamRef.current) {
              for (const mTrack of micStreamRef.current.getAudioTracks()) {
                outboundStream.addTrack(mTrack);
                pc.addTrack(mTrack, outboundStream);
              }
            }

            // Trickle ICE: publish every discovered candidate so late srflx/relay paths aren't lost
            let sentCandidates = 0;
            const candCol = collection(
              db,
              'streamingRooms',
              broadcastRoomId,
              'viewers',
              viewerUid,
              'candidates'
            );
            pc.onicecandidate = (event) => {
              if (!event.candidate || !event.candidate.candidate) return;
              if (sentCandidates >= MAX_TRICKLE_CANDIDATES) return;
              if (broadcasterPcsRef.current.get(viewerUid) !== pc) return;
              const candStr = event.candidate.candidate;
              if (candStr.length > 1000) return;
              sentCandidates += 1;
              void addDoc(candCol, {
                fromUid: user.uid,
                toUid: viewerUid,
                role: 'broadcaster',
                sessionId: broadcastSessionId,
                candidate: candStr,
                sdpMid: (event.candidate.sdpMid ?? '').slice(0, 64),
                sdpMLineIndex: Math.min(10, Math.max(0, event.candidate.sdpMLineIndex ?? 0)),
                createdAt: serverTimestamp(),
              }).catch(() => {});
            };

            let failureHandled = false;
            const handlePeerFailure = () => {
              if (failureHandled) return;
              if (broadcasterPcsRef.current.get(viewerUid) !== pc) return;
              failureHandled = true;

              const retries = broadcasterRetryCountRef.current.get(viewerUid) ?? 0;
              try {
                pc.close();
              } catch {
                // Ignore close errors.
              }
              broadcasterPcsRef.current.delete(viewerUid);
              answeredViewerIdsRef.current.delete(viewerUid);

              if (retries < MAX_AUTO_RETRIES && displayStreamRef.current) {
                broadcasterRetryCountRef.current.set(viewerUid, retries + 1);
                const existingTimer = broadcasterRetryTimersRef.current.get(viewerUid);
                if (existingTimer !== undefined) window.clearTimeout(existingTimer);
                const timer = window.setTimeout(() => {
                  broadcasterRetryTimersRef.current.delete(viewerUid);
                  void sendOfferToViewer(viewerUid, true);
                }, 1500);
                broadcasterRetryTimersRef.current.set(viewerUid, timer);
              } else {
                offeredViewerIdsRef.current.delete(viewerUid);
              }
            };

            pc.onconnectionstatechange = () => {
              if (pc.connectionState === 'connected') {
                broadcasterRetryCountRef.current.set(viewerUid, 0);
                void applySenderQuality(pc, selectedQualityRef.current);
              } else if (pc.connectionState === 'failed') {
                console.warn('WebRTC transmissor->espectador falhou (connectionState=failed).');
                handlePeerFailure();
              } else if (pc.connectionState === 'closed') {
                if (broadcasterPcsRef.current.get(viewerUid) === pc) {
                  broadcasterPcsRef.current.delete(viewerUid);
                }
              }
            };

            pc.oniceconnectionstatechange = () => {
              if (pc.iceConnectionState === 'failed') {
                console.warn('WebRTC transmissor->espectador falhou (iceConnectionState=failed).');
                handlePeerFailure();
              }
            };

            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            await waitForIceGatheringComplete(pc, 2200);
            const sdp = pc.localDescription?.sdp ?? '';
            if (!sdp || sdp.length > MAX_SDP_LENGTH) {
              throw new Error('Falha ao preparar oferta WebRTC.');
            }

            if (broadcasterPcsRef.current.get(viewerUid) !== pc) return;

            await updateDoc(
              doc(db, 'streamingRooms', broadcastRoomId, 'viewers', viewerUid),
              {
                offerSdp: sdp,
                status: 'offering',
                updatedAt: serverTimestamp(),
              }
            );
            await applySenderQuality(pc, selectedQualityRef.current);
          } catch (err) {
            offeredViewerIdsRef.current.delete(viewerUid);
            console.error(
              isRetry
                ? 'Erro ao reenviar oferta WebRTC para espectador:'
                : 'Erro ao enviar oferta WebRTC para espectador:',
              err
            );
            if (!isRetry) {
              flashNotice(
                'err',
                'Não foi possível enviar o sinal de vídeo para um espectador. Peça para ele tentar reconectar.'
              );
            }
          } finally {
            inFlightOfferUidsRef.current.delete(viewerUid);
          }
        };

        // Handle waiting viewers (send offer or honor retry) and answered viewers (apply answer)
        for (const viewer of list) {
          if (viewer.viewerUid === user.uid) continue;

          if (viewer.status === 'waiting') {
            if (inFlightOfferUidsRef.current.has(viewer.viewerUid)) continue;
            const existingPc = broadcasterPcsRef.current.get(viewer.viewerUid);
            const shouldReoffer =
              !offeredViewerIdsRef.current.has(viewer.viewerUid) ||
              !existingPc ||
              existingPc.connectionState === 'failed' ||
              existingPc.connectionState === 'closed' ||
              existingPc.connectionState === 'disconnected' ||
              answeredViewerIdsRef.current.has(viewer.viewerUid);

            if (shouldReoffer) {
              broadcasterRetryCountRef.current.set(viewer.viewerUid, 0);
              void sendOfferToViewer(viewer.viewerUid, false);
            }
          }

          if (
            viewer.status === 'answered' &&
            viewer.answerSdp &&
            !answeredViewerIdsRef.current.has(viewer.viewerUid)
          ) {
            const pc = broadcasterPcsRef.current.get(viewer.viewerUid);
            if (pc && pc.signalingState === 'have-local-offer') {
              answeredViewerIdsRef.current.add(viewer.viewerUid);
              void pc
                .setRemoteDescription({ type: 'answer', sdp: viewer.answerSdp })
                .then(() => {
                  flushBroadcasterQueuedCandidates(viewer.viewerUid, pc);
                })
                .catch((err) => {
                  answeredViewerIdsRef.current.delete(viewer.viewerUid);
                  console.error('Erro ao aplicar resposta WebRTC:', err);
                });
            }
          }
        }
      },
      (err) => {
        console.error('Erro no listener de espectadores:', err);
        flashNotice(
          'err',
          'Não foi possível acompanhar os espectadores desta sala. Tente reiniciar a transmissão.'
        );
      }
    );

    return unsubscribe;
  }, [isBroadcasting, broadcastRoomId, broadcastSessionId, user, flashNotice]);

  // Viewer signaling loop: wait for offer, send answer, and exchange Trickle ICE candidates
  useEffect(() => {
    if (!isWatching || !watchingRoomId || !watchingSessionId || !user) return;

    const viewerDocRef = doc(db, 'streamingRooms', watchingRoomId, 'viewers', user.uid);
    const candCol = collection(
      db,
      'streamingRooms',
      watchingRoomId,
      'viewers',
      user.uid,
      'candidates'
    );

    const clearOfferTimeout = () => {
      if (viewerOfferTimeoutRef.current !== null) {
        window.clearTimeout(viewerOfferTimeoutRef.current);
        viewerOfferTimeoutRef.current = null;
      }
    };

    const startOfferTimeout = () => {
      clearOfferTimeout();
      viewerOfferTimeoutRef.current = window.setTimeout(() => {
        if (!viewerHandledOfferRef.current) {
          setViewerStatus('no_offer_timeout');
        }
      }, OFFER_TIMEOUT_MS);
    };

    startOfferTimeout();

    const flushViewerQueuedCandidates = (pc: RTCPeerConnection) => {
      if (viewerRemoteCandsRef.current.length === 0) return;
      const pending = [...viewerRemoteCandsRef.current];
      viewerRemoteCandsRef.current = [];
      for (const candInit of pending) {
        if (pc.signalingState === 'closed') break;
        void pc.addIceCandidate(candInit).catch(() => {});
      }
    };

    const unsubscribeCand = onSnapshot(
      query(candCol, where('toUid', '==', user.uid), limit(100)),
      (candSnap) => {
        for (const docChange of candSnap.docChanges()) {
          if (docChange.type !== 'added') continue;
          const d = docChange.doc;
          if (viewerAddedCandIdsRef.current.has(d.id)) continue;
          const cData = d.data();
          if (String(cData.sessionId ?? '') !== watchingSessionId) continue;
          if (String(cData.role ?? '') !== 'broadcaster') continue;
          const candStr = String(cData.candidate ?? '');
          if (!candStr) continue;
          viewerAddedCandIdsRef.current.add(d.id);

          const candInit: RTCIceCandidateInit = {
            candidate: candStr,
            sdpMid: typeof cData.sdpMid === 'string' && cData.sdpMid.length > 0 ? cData.sdpMid : null,
            sdpMLineIndex: typeof cData.sdpMLineIndex === 'number' ? cData.sdpMLineIndex : 0,
          };
          const pc = viewerPcRef.current;
          if (pc && pc.remoteDescription && pc.signalingState !== 'closed') {
            void pc.addIceCandidate(candInit).catch(() => {});
          } else {
            viewerRemoteCandsRef.current.push(candInit);
          }
        }
      },
      (err) => {
        console.error('Erro ao ouvir candidatos ICE do transmissor:', err);
      }
    );

    const unsubscribe = onSnapshot(
      viewerDocRef,
      (snap) => {
        if (!snap.exists()) return;
        const data = snap.data();
        const status = String(data.status ?? 'waiting');
        const offerSdp = data.offerSdp ? String(data.offerSdp) : '';
        const bUid = String(data.broadcasterUid ?? watchingBroadcasterUidRef.current ?? '');
        if (bUid) watchingBroadcasterUidRef.current = bUid;

        if (status === 'offering' && offerSdp && viewerHandledOfferRef.current !== offerSdp) {
          viewerHandledOfferRef.current = offerSdp;
          clearOfferTimeout();
          setViewerStatus('connecting');
          void (async () => {
            try {
              if (viewerPcRef.current) {
                viewerPcRef.current.close();
              }
              const pc = new RTCPeerConnection(RTC_CONFIG);
              viewerPcRef.current = pc;
              const inbound = new MediaStream();
              remoteStreamRef.current = inbound;

              // Trickle ICE: publish every discovered viewer candidate back to broadcaster
              let sentCandidates = 0;
              pc.onicecandidate = (event) => {
                if (!event.candidate || !event.candidate.candidate) return;
                if (sentCandidates >= MAX_TRICKLE_CANDIDATES) return;
                if (viewerPcRef.current !== pc) return;
                const targetBroadcasterUid = watchingBroadcasterUidRef.current;
                if (!targetBroadcasterUid) return;
                const candStr = event.candidate.candidate;
                if (candStr.length > 1000) return;
                sentCandidates += 1;
                void addDoc(candCol, {
                  fromUid: user.uid,
                  toUid: targetBroadcasterUid,
                  role: 'viewer',
                  sessionId: watchingSessionId,
                  candidate: candStr,
                  sdpMid: (event.candidate.sdpMid ?? '').slice(0, 64),
                  sdpMLineIndex: Math.min(10, Math.max(0, event.candidate.sdpMLineIndex ?? 0)),
                  createdAt: serverTimestamp(),
                }).catch(() => {});
              };

              pc.ontrack = (event) => {
                if (event.streams && event.streams[0]) {
                  remoteStreamRef.current = event.streams[0];
                  attachVideoStream(event.streams[0], viewerMutedRef.current);
                } else {
                  inbound.addTrack(event.track);
                  attachVideoStream(inbound, viewerMutedRef.current);
                }
              };

              pc.onconnectionstatechange = () => {
                if (viewerPcRef.current !== pc) return;
                if (pc.connectionState === 'failed') {
                  console.warn('WebRTC espectador falhou (connectionState=failed).');
                }
                setViewerStatus(pc.connectionState);
              };

              pc.oniceconnectionstatechange = () => {
                if (viewerPcRef.current !== pc) return;
                if (
                  pc.iceConnectionState === 'connected' ||
                  pc.iceConnectionState === 'completed'
                ) {
                  setViewerStatus('connected');
                } else if (pc.iceConnectionState === 'failed') {
                  console.warn('WebRTC espectador falhou (iceConnectionState=failed).');
                  setViewerStatus('failed');
                }
              };

              await pc.setRemoteDescription({ type: 'offer', sdp: offerSdp });
              flushViewerQueuedCandidates(pc);
              const answer = await pc.createAnswer();
              await pc.setLocalDescription(answer);
              await waitForIceGatheringComplete(pc, 2200);
              const sdp = pc.localDescription?.sdp ?? '';
              if (!sdp || sdp.length > MAX_SDP_LENGTH) {
                throw new Error('Falha ao gerar resposta WebRTC.');
              }

              if (viewerPcRef.current !== pc) return;

              await updateDoc(viewerDocRef, {
                answerSdp: sdp,
                status: 'answered',
                updatedAt: serverTimestamp(),
              });
            } catch (err) {
              console.error('Erro ao conectar como espectador:', err);
              setViewerStatus('failed');
              flashNotice('err', 'Não foi possível estabelecer a conexão de vídeo com o transmissor.');
            }
          })();
        }
      },
      (err) => {
        console.error('Erro ao acompanhar sinalização da sala:', err);
        clearOfferTimeout();
        setViewerStatus('failed');
      }
    );

    return () => {
      clearOfferTimeout();
      unsubscribeCand();
      unsubscribe();
    };
  }, [isWatching, watchingRoomId, watchingSessionId, user, attachVideoStream, flashNotice]);

  const handleRetryWatch = useCallback(async () => {
    if (!isWatching || !watchingRoomId || !user) return;
    audioEngine.playSfx('click');
    if (viewerOfferTimeoutRef.current !== null) {
      window.clearTimeout(viewerOfferTimeoutRef.current);
      viewerOfferTimeoutRef.current = null;
    }
    if (viewerPcRef.current) {
      try {
        viewerPcRef.current.close();
      } catch {
        // Ignore close errors.
      }
      viewerPcRef.current = null;
    }
    viewerHandledOfferRef.current = '';
    viewerRemoteCandsRef.current = [];
    setViewerStatus('waiting_offer');
    setNotice(null);
    viewerOfferTimeoutRef.current = window.setTimeout(() => {
      if (!viewerHandledOfferRef.current) {
        setViewerStatus('no_offer_timeout');
      }
    }, OFFER_TIMEOUT_MS);
    try {
      await updateDoc(doc(db, 'streamingRooms', watchingRoomId, 'viewers', user.uid), {
        status: 'waiting',
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      console.error('Erro ao solicitar reconexão:', err);
      if (viewerOfferTimeoutRef.current !== null) {
        window.clearTimeout(viewerOfferTimeoutRef.current);
        viewerOfferTimeoutRef.current = null;
      }
      setViewerStatus('failed');
      flashNotice('err', 'Não foi possível solicitar reconexão. Tente sair e assistir novamente.');
    }
  }, [flashNotice, isWatching, user, watchingRoomId]);

  // If the broadcaster stops the room while we're watching, exit viewer cleanly
  useEffect(() => {
    if (!isWatching || !watchingRoomId) return;
    const room = rooms[watchingRoomId];
    if (!room.isLive || (room.sessionId && room.sessionId !== watchingSessionId)) {
      void leaveWatching(true);
      flashNotice('ok', 'A transmissão nesta sala foi encerrada.');
    }
  }, [isWatching, watchingRoomId, watchingSessionId, rooms, leaveWatching, flashNotice]);

  // If approval is revoked while active in a room, disconnect immediately
  useEffect(() => {
    if (checkingApproval || canUseRooms) return;
    if (isBroadcasting) {
      void stopBroadcast(broadcastRoomId ?? undefined, true);
      flashNotice('err', 'Seu acesso às salas foi revogado pelo administrador.');
    }
    if (isWatching) {
      void leaveWatching(true);
      flashNotice('err', 'Seu acesso às salas foi revogado pelo administrador.');
    }
  }, [checkingApproval, canUseRooms, isBroadcasting, broadcastRoomId, isWatching, stopBroadcast, leaveWatching, flashNotice]);

  // Start broadcasting screen + audio
  const handleStartBroadcast = async () => {
    if (!user) {
      await signInWithGoogle();
      return;
    }
    if (!user.emailVerified) {
      flashNotice('err', 'É necessário verificar seu e-mail Google para transmitir.');
      return;
    }
    if (!canUseRooms) {
      flashNotice('err', 'Somente membros com candidatura aprovada podem usar as salas de transmissão.');
      return;
    }
    if (!canShareScreen) {
      flashNotice('err', 'Seu navegador não oferece suporte à captura de tela. Use Chrome, Edge ou Firefox no computador.');
      return;
    }
    if (selectedRoom.isLive && selectedRoom.broadcasterUid !== user.uid) {
      flashNotice('err', 'Esta sala já possui uma transmissão ativa. Escolha outra sala ou assista.');
      return;
    }

    setStartingBroadcast(true);
    setNotice(null);
    audioEngine.playSfx('open');

    try {
      if (isWatching) {
        await leaveWatching(true);
      }
      if (isBroadcasting && broadcastRoomId && broadcastRoomId !== selectedRoomId) {
        await stopBroadcast(broadcastRoomId, true);
      }

      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: getVideoConstraints(selectedQuality),
        audio: shareSystemAudio
          ? {
              echoCancellation: false,
              noiseSuppression: false,
              autoGainControl: false,
            }
          : false,
      });

      const screenVideoTrack = displayStream.getVideoTracks()[0];
      if (!screenVideoTrack) {
        displayStream.getTracks().forEach((t) => t.stop());
        throw new Error('Nenhuma fonte de vídeo selecionada.');
      }

      const screenAudioTracks = displayStream.getAudioTracks();
      const gotScreenAudio = screenAudioTracks.length > 0;

      let micStream: MediaStream | null = null;
      let gotMic = false;
      if (includeMic && navigator.mediaDevices.getUserMedia) {
        try {
          micStream = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
          });
          gotMic = micStream.getAudioTracks().length > 0;
        } catch {
          gotMic = false;
        }
      }

      const combinedPreview = new MediaStream([
        ...displayStream.getVideoTracks(),
        ...screenAudioTracks,
        ...(micStream ? micStream.getAudioTracks() : []),
      ]);

      displayStreamRef.current = displayStream;
      micStreamRef.current = micStream;
      previewStreamRef.current = combinedPreview;
      setHasCapturedScreenAudio(gotScreenAudio);
      setHasCapturedMic(gotMic);
      setMicMuted(false);

      // Listen for native browser "Stop sharing" button
      screenVideoTrack.onended = () => {
        void stopBroadcast(selectedRoomId, false);
      };

      const sessionId = makeSessionId();
      const meta = STREAMING_ROOMS.find((r) => r.id === selectedRoomId) ?? STREAMING_ROOMS[0];
      const displayName = (user.displayName ?? 'Membro').trim().slice(0, 60) || 'Membro';
      const family = (familyName || displayName.split(/\s+/)[0] || 'Durin').trim().slice(0, 40) || 'Durin';
      const title = streamTitleInput.trim().slice(0, 80);

      await setDoc(doc(db, 'streamingRooms', selectedRoomId), {
        roomId: selectedRoomId,
        label: meta.label,
        subtitle: meta.subtitle,
        isLive: true,
        broadcasterUid: user.uid,
        broadcasterName: displayName,
        broadcasterFamily: family,
        quality: selectedQuality,
        hasAudio: gotScreenAudio,
        hasMic: gotMic,
        streamTitle: title,
        sessionId,
        viewerCount: 0,
        isPublic: true,
        updatedAt: serverTimestamp(),
      });

      setIsBroadcasting(true);
      setBroadcastRoomId(selectedRoomId);
      setBroadcastSessionId(sessionId);
      attachVideoStream(combinedPreview, true);
      startAudioMeter(combinedPreview);
      syncMyRoomPresence(selectedRoomId, 'broadcaster');
      const leftAfk = await removeFromAfkIfPresent();

      if (shareSystemAudio && !gotScreenAudio) {
        flashNotice(
          'ok',
          leftAfk
            ? 'Transmissão iniciada e você saiu da sala Jogador AFK. Dica: para enviar o som do jogo/guia, marque "Compartilhar áudio" na janela do navegador.'
            : 'Transmissão iniciada. Dica: para enviar o som do jogo/guia, marque "Compartilhar áudio" na janela do navegador.'
        );
      } else {
        flashNotice(
          'ok',
          leftAfk
            ? `Transmitindo ao vivo na ${meta.label} (${getQualityMeta(selectedQuality).label}). Você saiu automaticamente da sala Jogador AFK.`
            : `Transmitindo ao vivo na ${meta.label} (${getQualityMeta(selectedQuality).label}).`
        );
      }
    } catch (error) {
      const errName = (error as { name?: string })?.name ?? '';
      if (errName === 'NotAllowedError' || errName === 'AbortError') {
        flashNotice('err', 'Compartilhamento cancelado pelo navegador.');
      } else {
        flashNotice(
          'err',
          error instanceof Error ? error.message : 'Não foi possível iniciar a transmissão de tela.'
        );
      }
    } finally {
      setStartingBroadcast(false);
    }
  };

  // Join room as viewer
  const handleWatchRoom = async (roomId: StreamingRoomId) => {
    const room = rooms[roomId];
    if (!room.isLive || !room.sessionId) return;
    if (!user) {
      await signInWithGoogle();
      return;
    }
    if (!user.emailVerified) {
      flashNotice('err', 'É necessário verificar seu e-mail Google para assistir à sala.');
      return;
    }
    if (!canUseRooms) {
      flashNotice('err', 'Somente membros com candidatura aprovada podem acessar as salas de transmissão.');
      return;
    }

    setJoiningRoom(true);
    setNotice(null);
    audioEngine.playSfx('open');

    try {
      if (isBroadcasting) {
        await stopBroadcast(broadcastRoomId ?? undefined, true);
      }
      if (isWatching) {
        await leaveWatching(true);
      }

      const viewerRef = doc(db, 'streamingRooms', roomId, 'viewers', user.uid);
      // Clean any stale viewer doc from a previous broadcast session
      await deleteDoc(viewerRef).catch(() => {});

      const displayName = (user.displayName ?? 'Membro').trim().slice(0, 60) || 'Membro';
      const family = (familyName || displayName.split(/\s+/)[0] || 'Durin').trim().slice(0, 40) || 'Durin';

      await setDoc(viewerRef, {
        viewerUid: user.uid,
        broadcasterUid: room.broadcasterUid,
        viewerName: displayName,
        viewerFamily: family,
        sessionId: room.sessionId,
        preferredQuality: viewerQualityPref,
        status: 'waiting',
        joinedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      watchingBroadcasterUidRef.current = room.broadcasterUid;
      viewerRemoteCandsRef.current = [];
      viewerAddedCandIdsRef.current.clear();
      setSelectedRoomId(roomId);
      setIsWatching(true);
      setWatchingRoomId(roomId);
      setWatchingSessionId(room.sessionId);
      setViewerStatus('waiting_offer');
      setAutoplayBlocked(false);
      syncMyRoomPresence(roomId, 'viewer');
      const watchMeta = STREAMING_ROOMS.find((r) => r.id === roomId) ?? STREAMING_ROOMS[0];
      void removeFromAfkIfPresent(watchMeta.label);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `streamingRooms/${roomId}/viewers/${user.uid}`);
    } finally {
      setJoiningRoom(false);
    }
  };

  // Change quality live (broadcaster updates real track + SDP encoding; viewer stores preference)
  const handleQualityChange = async (nextQuality: StreamQuality) => {
    if (!canUseRooms) return;
    audioEngine.playSfx('click');
    if (isBroadcasterOfSelected && broadcastRoomId && displayStreamRef.current) {
      setSelectedQuality(nextQuality);
      const videoTrack = displayStreamRef.current.getVideoTracks()[0];
      if (videoTrack) {
        try {
          await videoTrack.applyConstraints(getVideoConstraints(nextQuality));
        } catch {
          // Display track may reject certain frameRate caps; bitrate parameters still apply below.
        }
      }
      for (const pc of broadcasterPcsRef.current.values()) {
        await applySenderQuality(pc, nextQuality);
      }
      try {
        await updateDoc(doc(db, 'streamingRooms', broadcastRoomId), {
          quality: nextQuality,
          updatedAt: serverTimestamp(),
        });
        flashNotice('ok', `Qualidade alterada para ${getQualityMeta(nextQuality).label}.`);
      } catch (err) {
        console.error('Erro ao atualizar qualidade da sala:', err);
      }
      return;
    }

    if (isViewerOfSelected && watchingRoomId && user) {
      setViewerQualityPref(nextQuality);
      try {
        await updateDoc(doc(db, 'streamingRooms', watchingRoomId, 'viewers', user.uid), {
          preferredQuality: nextQuality,
          updatedAt: serverTimestamp(),
        });
      } catch {
        // Non-blocking preference update.
      }
      return;
    }

    setSelectedQuality(nextQuality);
    setViewerQualityPref(nextQuality);
  };

  // Toggle broadcaster microphone
  const handleToggleMic = async () => {
    if (!isBroadcasterOfSelected || !broadcastRoomId) {
      setIncludeMic((prev) => !prev);
      return;
    }
    audioEngine.playSfx('click');

    if (!micStreamRef.current) {
      try {
        const micStream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
        micStreamRef.current = micStream;
        const mTrack = micStream.getAudioTracks()[0];
        if (mTrack && previewStreamRef.current) {
          previewStreamRef.current.addTrack(mTrack);
          startAudioMeter(previewStreamRef.current);
          // Renegotiate with already-connected viewers so they hear the mic immediately
          for (const [viewerUid, pc] of broadcasterPcsRef.current.entries()) {
            try {
              pc.addTrack(mTrack, previewStreamRef.current);
              const offer = await pc.createOffer();
              await pc.setLocalDescription(offer);
              await waitForIceGatheringComplete(pc, 2000);
              const sdp = pc.localDescription?.sdp ?? '';
              if (sdp && sdp.length <= 20000) {
                answeredViewerIdsRef.current.delete(viewerUid);
                await updateDoc(
                  doc(db, 'streamingRooms', broadcastRoomId, 'viewers', viewerUid),
                  {
                    offerSdp: sdp,
                    status: 'offering',
                    updatedAt: serverTimestamp(),
                  }
                );
              }
            } catch {
              // Non-blocking renegotiation per peer.
            }
          }
        }
        setHasCapturedMic(true);
        setMicMuted(false);
        await updateDoc(doc(db, 'streamingRooms', broadcastRoomId), {
          hasMic: true,
          updatedAt: serverTimestamp(),
        });
        flashNotice('ok', 'Microfone ativado.');
      } catch {
        flashNotice('err', 'Permissão de microfone negada no navegador.');
      }
      return;
    }

    const nextMuted = !micMuted;
    setMicMuted(nextMuted);
    for (const track of micStreamRef.current.getAudioTracks()) {
      track.enabled = !nextMuted;
    }
    try {
      await updateDoc(doc(db, 'streamingRooms', broadcastRoomId), {
        hasMic: !nextMuted,
        updatedAt: serverTimestamp(),
      });
    } catch {
      // Non-blocking update.
    }
  };

  const handleToggleFullscreen = async () => {
    audioEngine.playSfx('click');
    const el = stageContainerRef.current;
    if (!el) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await el.requestFullscreen();
      }
    } catch {
      // Ignore fullscreen denial.
    }
  };

  const handleTogglePiP = async () => {
    audioEngine.playSfx('click');
    const el = videoRef.current;
    if (!el || !document.pictureInPictureEnabled) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await el.requestPictureInPicture();
      }
    } catch {
      // Ignore PiP errors.
    }
  };

  const handleAdminForceReset = async (roomId: StreamingRoomId) => {
    if (!isAdmin) return;
    setForceStopping(true);
    try {
      await updateDoc(doc(db, 'streamingRooms', roomId), {
        isLive: false,
        broadcasterUid: '',
        broadcasterName: '',
        broadcasterFamily: '',
        quality: 'auto',
        hasAudio: false,
        hasMic: false,
        streamTitle: '',
        sessionId: '',
        viewerCount: 0,
        updatedAt: serverTimestamp(),
      });
      flashNotice('ok', 'Sala liberada pelo administrador.');
    } catch (err) {
      flashNotice('err', 'Não foi possível liberar a sala.');
      console.error(err);
    } finally {
      setForceStopping(false);
    }
  };

  const handleSelectRoom = (roomId: StreamingRoomId) => {
    const alreadyInRoom = selectedChannel === roomId && roomId === selectedRoomId;
    const needsPresenceSync =
      canUseRooms &&
      Boolean(user) &&
      (isMeAfk || myRoomPresence?.roomId !== roomId);

    if (alreadyInRoom && !needsPresenceSync) return;

    const meta = STREAMING_ROOMS.find((r) => r.id === roomId) ?? STREAMING_ROOMS[0];
    audioEngine.playSfx('nav');
    setSelectedRoomId(roomId);
    setSelectedChannel(roomId);
    setNotice(null);

    if (canUseRooms && user) {
      const role: 'broadcaster' | 'viewer' =
        isBroadcasting && broadcastRoomId === roomId ? 'broadcaster' : 'viewer';
      syncMyRoomPresence(roomId, role);
      void removeFromAfkIfPresent(meta.label);
    }
  };

  const handleSelectAuditorium = () => {
    if (selectedChannel === 'auditorio') return;
    audioEngine.playSfx('nav');
    setSelectedChannel('auditorio');
    setNotice(null);
    leaveMyRoomPresence();
  };

  const enteringAfkRef = useRef(false);

  const handleSelectAfk = () => {
    const alreadyOnAfk = selectedChannel === 'afk';
    if (!alreadyOnAfk) {
      audioEngine.playSfx('nav');
      setSelectedChannel('afk');
      setNotice(null);
    }

    leaveMyRoomPresence();

    if (!canUseRooms || !user || isMeAfk || enteringAfkRef.current) {
      return;
    }

    const currentProfile = profiles[user.uid];
    const displayName = (
      currentProfile?.displayName ||
      user.displayName ||
      familyName ||
      'Membro'
    ).slice(0, 60);
    const resolvedFamily = (
      currentProfile?.familyName ||
      familyName ||
      user.displayName ||
      'Membro'
    ).slice(0, 40);

    enteringAfkRef.current = true;
    void setDoc(doc(db, 'afkPresence', user.uid), {
      participantUid: user.uid,
      room: 'afk',
      displayName,
      familyName: resolvedFamily,
      joinedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
      .then(() => {
        audioEngine.playSfx('confirm');
        flashNotice('ok', 'Você entrou automaticamente na sala Jogador AFK.');
      })
      .catch((err) => {
        console.error('Erro ao entrar automaticamente na sala Jogador AFK:', err);
        flashNotice('err', 'Não foi possível entrar na sala Jogador AFK.');
      })
      .finally(() => {
        enteringAfkRef.current = false;
      });
  };

  const myProfile = user ? profiles[user.uid] ?? null : null;
  const myAvatarSrc = myProfile?.avatarDataUrl || user?.photoURL || undefined;
  const myLabel = myProfile?.familyName || familyName || user?.displayName || 'Membro';

  const activeQuality = isBroadcasterOfSelected
    ? selectedQuality
    : isViewerOfSelected
      ? viewerQualityPref
      : selectedRoom.isLive
        ? selectedRoom.quality
        : selectedQuality;

  const isAnyActiveStreamOnStage = isBroadcasterOfSelected || isViewerOfSelected;

  return (
    <section className="relative z-10 max-w-[1280px] mx-auto px-4 md:px-6 lg:px-8 py-10 md:py-14">
      {/* Page Header */}
      <div className="mb-8 flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <p className="text-xs tracking-[0.2em] text-[#c9a14a] mb-2">
            Transmissão de Tela, Áudio e Comunidade
          </p>
          <h1 className="font-display text-3xl md:text-5xl font-semibold text-[#f2ece1] mb-2.5 text-balance">
            Streaming e Call
          </h1>
          <p className="text-sm md:text-base text-[#bfb5a5] max-w-2xl">
            Três salas de transmissão de tela com áudio e qualidade ajustável (automático, 720p e 1080p), o Auditório para conversas por áudio, imagens e texto, e a sala Jogador AFK para ausências temporárias. Acesso exclusivo para membros com candidatura aprovada.
          </p>
        </div>

        {!user && (
          <button
            type="button"
            disabled={signingIn}
            onClick={() => void signInWithGoogle()}
            className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#c9a14a] text-[#090807] text-sm font-semibold hover:bg-[#e6c678] transition-colors cursor-pointer whitespace-nowrap shrink-0 self-start md:self-auto"
          >
            {signingIn && <Loader2 className="w-4 h-4 animate-spin" />}
            Entrar com Google
          </button>
        )}
      </div>

      {notice && (
        <div
          className={`mb-6 px-4 py-3 border text-xs md:text-sm flex items-center gap-2.5 ${
            notice.type === 'ok'
              ? 'border-[#c9a14a]/45 bg-[#17130d] text-[#e6c678]'
              : 'border-[#9e2424]/60 bg-[#1a0f0f] text-[#f09a9a]'
          }`}
        >
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{notice.text}</span>
        </div>
      )}

      {/* Discord Web-Inspired Two-Column Workspace */}
      <OrnateFrame className="overflow-hidden">
        <div className="grid grid-cols-1 lg:grid-cols-[276px_1fr] min-h-[580px]">
          {/* Left Channel Rail */}
          <aside className="border-b lg:border-b-0 lg:border-r border-[#c9a14a]/20 bg-[#0d0b09] flex flex-col">
            <div className="px-4 py-3.5 border-b border-[#c9a14a]/16 flex items-center justify-between gap-2">
              <span className="font-display text-sm font-semibold tracking-[0.08em] text-[#f2ece1]">
                Salas da Guilda
              </span>
              <span className="text-xs text-[#9c9282] tabular-nums">
                5 salas
              </span>
            </div>

            <div className="p-3 space-y-2">
              {STREAMING_ROOMS.map((meta) => {
                const room = rooms[meta.id];
                const isSelected = selectedChannel === meta.id;
                const isMyBroadcast = isBroadcasting && broadcastRoomId === meta.id;
                const isMyWatch = isWatching && watchingRoomId === meta.id;
                const membersInRoom = roomPresenceByRoom[meta.id] ?? [];

                return (
                  <button
                    key={meta.id}
                    type="button"
                    onClick={() => handleSelectRoom(meta.id)}
                    className={`w-full text-left p-3 border transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-[#19140e] border-[#c9a14a]/55'
                        : 'bg-[#110f0c] border-[#c9a14a]/12 hover:border-[#c9a14a]/35'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <div className="flex items-center gap-2 min-w-0">
                        <Monitor
                          className={`w-4 h-4 shrink-0 ${
                            room.isLive ? 'text-[#e05858]' : isSelected ? 'text-[#e6c678]' : 'text-[#8f8574]'
                          }`}
                        />
                        <span className="font-medium text-sm text-[#f2ece1] truncate">
                          {meta.label}
                        </span>
                      </div>

                      {!canUseRooms ? (
                        <span className="inline-flex items-center gap-1 text-[11px] text-[#9c9282] whitespace-nowrap shrink-0">
                          <Lock className="w-3 h-3 text-[#c9a14a]" />
                          Restrito
                        </span>
                      ) : room.isLive ? (
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#f09a9a] whitespace-nowrap shrink-0">
                          <span className="w-1.5 h-1.5 rounded-full bg-[#e05858] animate-pulse" />
                          Ao vivo
                        </span>
                      ) : (
                        <span className="text-[11px] text-[#7e7566] whitespace-nowrap shrink-0">
                          Livre
                        </span>
                      )}
                    </div>

                    <p className="text-xs text-[#9c9282] truncate mb-2">
                      {meta.subtitle}
                    </p>

                    <div className="flex items-center gap-2 text-[11px] text-[#bfb5a5] tabular-nums">
                      {!canUseRooms ? (
                        <span className="text-[#7e7566]">
                          Somente aprovados
                        </span>
                      ) : room.isLive ? (
                        <>
                          <span className="truncate text-[#e6c678]">
                            {isMyBroadcast ? 'Você transmitindo' : room.broadcasterFamily || room.broadcasterName}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="shrink-0">{getQualityMeta(room.quality).shortLabel}</span>
                          <span aria-hidden="true">·</span>
                          <span className="shrink-0 inline-flex items-center gap-1">
                            <Users className="w-3 h-3" />
                            {Math.max(room.viewerCount, membersInRoom.length)}
                          </span>
                        </>
                      ) : (
                        <span className="text-[#7e7566]">
                          {membersInRoom.length > 0
                            ? `${membersInRoom.length} ${membersInRoom.length === 1 ? 'perfil na sala' : 'perfis na sala'}`
                            : 'Pronta para transmitir'}
                        </span>
                      )}
                    </div>

                    {canUseRooms && membersInRoom.length > 0 && (
                      <div className="mt-2 pt-2 border-t border-[#c9a14a]/12 flex items-center gap-2">
                        <div className="flex items-center -space-x-2">
                          {membersInRoom.slice(0, 4).map((member) => {
                            const memberProfile = profiles[member.participantUid];
                            const avatarSrc =
                              memberProfile?.avatarDataUrl ||
                              (user && member.participantUid === user.uid
                                ? user.photoURL || undefined
                                : undefined);
                            const label =
                              memberProfile?.familyName ||
                              member.familyName ||
                              member.displayName ||
                              'Membro';
                            return (
                              <AvatarCircle
                                key={member.participantUid}
                                src={avatarSrc}
                                name={label}
                                size="xs"
                                speaking={member.role === 'broadcaster'}
                                className="ring-1 ring-[#110f0c]"
                              />
                            );
                          })}
                          {membersInRoom.length > 4 && (
                            <span className="w-7 h-7 rounded-full bg-[#1b1610] border border-[#c9a14a]/35 ring-1 ring-[#110f0c] text-[10px] text-[#e6c678] flex items-center justify-center tabular-nums">
                              +{membersInRoom.length - 4}
                            </span>
                          )}
                        </div>
                        <span className="text-[11px] text-[#9c9282] truncate">
                          {membersInRoom.length === 1
                            ? membersInRoom[0].participantUid === user?.uid
                              ? 'Você na sala'
                              : profiles[membersInRoom[0].participantUid]?.familyName ||
                                membersInRoom[0].familyName ||
                                membersInRoom[0].displayName
                            : `${membersInRoom.length} membros`}
                        </span>
                      </div>
                    )}

                    {isMyWatch && (
                      <p className="mt-1.5 text-[11px] text-[#e6c678]">
                        Assistindo agora
                      </p>
                    )}
                  </button>
                );
              })}

              {/* Fourth room: Auditório (Audio, Images & Text) */}
              <div className="pt-2 mt-2 border-t border-[#c9a14a]/16">
                <p className="px-1 pb-2 text-[11px] tracking-[0.14em] text-[#9c9282]">
                  Sala de Convívio
                </p>
                <button
                  type="button"
                  onClick={handleSelectAuditorium}
                  className={`w-full text-left p-3 border transition-colors cursor-pointer ${
                    selectedChannel === 'auditorio'
                      ? 'bg-[#19140e] border-[#c9a14a]/55'
                      : 'bg-[#110f0c] border-[#c9a14a]/12 hover:border-[#c9a14a]/35'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <div className="flex items-center gap-2 min-w-0">
                      <Headphones
                        className={`w-4 h-4 shrink-0 ${
                          selectedChannel === 'auditorio' || auditoriumVoice.length > 0
                            ? 'text-[#e6c678]'
                            : 'text-[#8f8574]'
                        }`}
                      />
                      <span className="font-medium text-sm text-[#f2ece1] truncate">
                        Auditório
                      </span>
                    </div>

                    {!canUseRooms ? (
                      <span className="inline-flex items-center gap-1 text-[11px] text-[#9c9282] whitespace-nowrap shrink-0">
                        <Lock className="w-3 h-3 text-[#c9a14a]" />
                        Restrito
                      </span>
                    ) : auditoriumVoice.length > 0 ? (
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#e6c678] whitespace-nowrap shrink-0 tabular-nums">
                        <Users className="w-3 h-3" />
                        {auditoriumVoice.length}
                      </span>
                    ) : (
                      <span className="text-[11px] text-[#7e7566] whitespace-nowrap shrink-0">
                        Livre
                      </span>
                    )}
                  </div>

                  <p className="text-xs text-[#9c9282] truncate mb-2">
                    Áudio, imagens e texto
                  </p>

                  <div className="flex items-center gap-2 text-[11px] text-[#7e7566] tabular-nums">
                    {!canUseRooms ? (
                      <span>Somente aprovados</span>
                    ) : auditoriumVoice.length > 0 ? (
                      <span className="text-[#e6c678]">
                        {auditoriumVoice.length}{' '}
                        {auditoriumVoice.length === 1 ? 'membro em voz' : 'membros em voz'}
                      </span>
                    ) : (
                      <span>Conversa aberta da guilda</span>
                    )}
                  </div>
                </button>

                {/* Fifth room: Jogador AFK (Silent presence only) */}
                <button
                  type="button"
                  onClick={handleSelectAfk}
                  className={`w-full text-left p-3 mt-2 border transition-colors cursor-pointer ${
                    selectedChannel === 'afk'
                      ? 'bg-[#19140e] border-[#c9a14a]/55'
                      : 'bg-[#110f0c] border-[#c9a14a]/12 hover:border-[#c9a14a]/35'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <div className="flex items-center gap-2 min-w-0">
                      <Moon
                        className={`w-4 h-4 shrink-0 ${
                          selectedChannel === 'afk' || afkParticipants.length > 0
                            ? 'text-[#e6c678]'
                            : 'text-[#8f8574]'
                        }`}
                      />
                      <span className="font-medium text-sm text-[#f2ece1] truncate">
                        Jogador AFK
                      </span>
                    </div>

                    {!canUseRooms ? (
                      <span className="inline-flex items-center gap-1 text-[11px] text-[#9c9282] whitespace-nowrap shrink-0">
                        <Lock className="w-3 h-3 text-[#c9a14a]" />
                        Restrito
                      </span>
                    ) : afkParticipants.length > 0 ? (
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#e6c678] whitespace-nowrap shrink-0 tabular-nums">
                        <Users className="w-3 h-3" />
                        {afkParticipants.length}
                      </span>
                    ) : (
                      <span className="text-[11px] text-[#7e7566] whitespace-nowrap shrink-0">
                        Livre
                      </span>
                    )}
                  </div>

                  <p className="text-xs text-[#9c9282] truncate mb-2">
                    Ausência temporária · silenciosa
                  </p>

                  <div className="flex items-center gap-2 text-[11px] text-[#7e7566] tabular-nums">
                    {!canUseRooms ? (
                      <span>Somente aprovados</span>
                    ) : afkParticipants.length > 0 ? (
                      <span className="text-[#bfb5a5]">
                        {afkParticipants.length}{' '}
                        {afkParticipants.length === 1 ? 'jogador ausente' : 'jogadores ausentes'}
                      </span>
                    ) : (
                      <span>Sem áudio, chat ou imagens</span>
                    )}
                  </div>
                </button>
              </div>
            </div>

            {/* Room Activity / Viewers (shown to broadcaster) */}
            {selectedChannel !== 'auditorio' && selectedChannel !== 'afk' && isBroadcasterOfSelected && (
              <div className="px-4 py-3 border-t border-[#c9a14a]/16 flex-1 min-h-0 overflow-y-auto">
                <div className="flex items-center justify-between text-xs text-[#a69c8c] mb-2">
                  <span>Espectadores na sala</span>
                  <span className="tabular-nums text-[#e6c678]">{roomViewers.length}</span>
                </div>
                {roomViewers.length === 0 ? (
                  <p className="text-xs text-[#7e7566]">
                    Aguardando membros entrarem para assistir...
                  </p>
                ) : (
                  <ul className="space-y-1.5">
                    {roomViewers.map((v) => {
                      const viewerProfile = profiles[v.viewerUid];
                      const viewerLabel =
                        viewerProfile?.familyName || v.viewerFamily || v.viewerName;
                      return (
                        <li
                          key={v.viewerUid}
                          className="flex items-center justify-between gap-2 text-xs text-[#d6cec0] py-1"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <AvatarCircle
                              src={viewerProfile?.avatarDataUrl || undefined}
                              name={viewerLabel}
                              size="xs"
                            />
                            <span className="truncate">{viewerLabel}</span>
                          </div>
                          <span className="text-[11px] text-[#8f8574] whitespace-nowrap shrink-0">
                            {getQualityMeta(v.preferredQuality).shortLabel}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            )}

            {/* Quick Info & User Profile Footer in Rail */}
            <div className="mt-auto p-4 border-t border-[#c9a14a]/16 space-y-3 bg-[#0a0907]">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-xs text-[#e6c678]">
                  <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
                  <span>Opções de qualidade</span>
                </div>
                <p className="text-[11px] leading-relaxed text-[#9c9282]">
                  Automático adapta à rede · 720p HD (30 fps) · 1080p Alta Qualidade (60 fps).
                </p>
              </div>

              {user && (
                <div className="pt-3 border-t border-[#c9a14a]/16 flex items-center justify-between gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      audioEngine.playSfx('click');
                      setProfileModalOpen(true);
                    }}
                    title="Alterar foto e dados do perfil"
                    className="flex items-center gap-2.5 min-w-0 flex-1 text-left group cursor-pointer"
                  >
                    <AvatarCircle
                      src={myAvatarSrc}
                      name={myLabel}
                      size="sm"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium text-[#f2ece1] truncate group-hover:text-[#e6c678] transition-colors">
                        {myLabel}
                      </p>
                      <p className="text-[11px] text-[#8f8574] truncate">
                        {isMeAfk
                          ? 'Ausente (AFK)'
                          : isBroadcasting
                            ? 'Transmitindo'
                            : isWatching
                              ? 'Assistindo'
                              : 'Editar foto'}
                      </p>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      audioEngine.playSfx('click');
                      setProfileModalOpen(true);
                    }}
                    aria-label="Alterar foto de perfil"
                    title="Alterar foto de perfil"
                    className="w-8 h-8 shrink-0 border border-[#c9a14a]/25 bg-[#120f0b] text-[#cfc6b6] hover:text-[#e6c678] hover:border-[#c9a14a]/60 flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <Camera className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          </aside>

          {/* Main Stage: Auditório OR Video Streaming Room */}
          <div className="flex flex-col bg-[#090807] min-w-0">
            {selectedChannel === 'auditorio' ? (
              canUseRooms ? (
                <AuditoriumRoom
                  profiles={profiles}
                  voiceParticipants={auditoriumVoice}
                  isMeAfk={isMeAfk}
                  onOpenProfileModal={() => setProfileModalOpen(true)}
                  onNotice={flashNotice}
                />
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center px-6 py-16 text-center space-y-5">
                  <div className="w-14 h-14 border border-[#c9a14a]/35 bg-[#120f0b] flex items-center justify-center">
                    <Lock className="w-7 h-7 text-[#e6c678]" />
                  </div>
                  {!user ? (
                    <>
                      <div className="space-y-2 max-w-lg">
                        <p className="font-display text-2xl font-semibold text-[#f2ece1]">
                          Auditório restrito a membros aprovados
                        </p>
                        <p className="text-sm text-[#a69c8c]">
                          Entre com sua conta Google aprovada para conversar por áudio, imagens e texto no Auditório da Guilda Durin.
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={signingIn}
                        onClick={() => void signInWithGoogle()}
                        className="inline-flex items-center gap-2 px-6 py-3 bg-[#c9a14a] text-[#090807] text-sm font-semibold hover:bg-[#e6c678] transition-colors cursor-pointer disabled:opacity-50"
                      >
                        {signingIn && <Loader2 className="w-4 h-4 animate-spin" />}
                        Entrar com Google
                      </button>
                    </>
                  ) : checkingApproval ? (
                    <div className="flex items-center justify-center gap-2.5 text-sm text-[#bfb5a5]">
                      <Loader2 className="w-4 h-4 animate-spin text-[#c9a14a]" />
                      <span>Verificando sua aprovação...</span>
                    </div>
                  ) : (
                    <>
                      <div className="space-y-2 max-w-lg">
                        <p className="font-display text-2xl font-semibold text-[#f2ece1]">
                          Candidatura ainda não aprovada
                        </p>
                        <p className="text-sm text-[#a69c8c]">
                          Somente membros com a candidatura aprovada pelo administrador podem acessar o Auditório. Você já pode configurar sua foto de perfil na barra ao lado.
                        </p>
                      </div>
                      {onNavigate && (
                        <button
                          type="button"
                          onClick={() => {
                            audioEngine.playSfx('nav');
                            onNavigate('recrutamento');
                          }}
                          className="inline-flex items-center gap-2 px-6 py-3 bg-[#c9a14a] text-[#090807] text-sm font-semibold hover:bg-[#e6c678] transition-colors cursor-pointer"
                        >
                          Ir para Recrutamento
                        </button>
                      )}
                    </>
                  )}
                </div>
              )
            ) : selectedChannel === 'afk' ? (
              canUseRooms ? (
                <AfkRoom
                  participants={afkParticipants}
                  profiles={profiles}
                  onNotice={flashNotice}
                />
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center px-6 py-16 text-center space-y-5">
                  <div className="w-14 h-14 border border-[#c9a14a]/35 bg-[#120f0b] flex items-center justify-center">
                    <Lock className="w-7 h-7 text-[#e6c678]" />
                  </div>
                  {!user ? (
                    <>
                      <div className="space-y-2 max-w-lg">
                        <p className="font-display text-2xl font-semibold text-[#f2ece1]">
                          Sala Jogador AFK restrita a membros aprovados
                        </p>
                        <p className="text-sm text-[#a69c8c]">
                          Entre com sua conta Google aprovada para acessar a sala silenciosa de ausência temporária.
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={signingIn}
                        onClick={() => void signInWithGoogle()}
                        className="inline-flex items-center gap-2 px-6 py-3 bg-[#c9a14a] text-[#090807] text-sm font-semibold hover:bg-[#e6c678] transition-colors cursor-pointer disabled:opacity-50"
                      >
                        {signingIn && <Loader2 className="w-4 h-4 animate-spin" />}
                        Entrar com Google
                      </button>
                    </>
                  ) : checkingApproval ? (
                    <div className="flex items-center justify-center gap-2.5 text-sm text-[#bfb5a5]">
                      <Loader2 className="w-4 h-4 animate-spin text-[#c9a14a]" />
                      <span>Verificando sua aprovação...</span>
                    </div>
                  ) : (
                    <>
                      <div className="space-y-2 max-w-lg">
                        <p className="font-display text-2xl font-semibold text-[#f2ece1]">
                          Candidatura ainda não aprovada
                        </p>
                        <p className="text-sm text-[#a69c8c]">
                          Somente membros com a candidatura aprovada pelo administrador podem acessar a sala Jogador AFK.
                        </p>
                      </div>
                      {onNavigate && (
                        <button
                          type="button"
                          onClick={() => {
                            audioEngine.playSfx('nav');
                            onNavigate('recrutamento');
                          }}
                          className="inline-flex items-center gap-2 px-6 py-3 bg-[#c9a14a] text-[#090807] text-sm font-semibold hover:bg-[#e6c678] transition-colors cursor-pointer"
                        >
                          Ir para Recrutamento
                        </button>
                      )}
                    </>
                  )}
                </div>
              )
            ) : (
              <>
            {/* Stage Top Header */}
            <div className="px-4 md:px-6 py-3.5 border-b border-[#c9a14a]/18 bg-[#100e0b] flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2.5 flex-wrap">
                  <h2 className="font-display text-lg font-semibold text-[#f2ece1] truncate">
                    {selectedRoomMeta.label} — {selectedRoomMeta.subtitle}
                  </h2>
                  {selectedRoom.isLive && (
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#f09a9a] whitespace-nowrap shrink-0">
                      <Radio className="w-3.5 h-3.5 text-[#e05858]" />
                      Ao vivo
                    </span>
                  )}
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-[#9c9282] tabular-nums">
                  {selectedRoom.isLive ? (
                    <>
                      <span className="text-[#d6cec0]">
                        {selectedRoom.streamTitle || `Transmissão de ${selectedRoom.broadcasterFamily || selectedRoom.broadcasterName}`}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{getQualityMeta(selectedRoom.quality).label}</span>
                      <span aria-hidden="true">·</span>
                      <span>{selectedRoom.viewerCount} assistindo</span>
                      {actualResolution && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{actualResolution}</span>
                        </>
                      )}
                      {isBroadcasterOfSelected && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{formatDuration(broadcastElapsed)}</span>
                        </>
                      )}
                    </>
                  ) : (
                    <span>{selectedRoomMeta.description}</span>
                  )}
                </div>
              </div>

              {/* Audio State Metadata */}
              {selectedRoom.isLive && (
                <div className="flex items-center gap-3 text-xs text-[#bfb5a5] whitespace-nowrap shrink-0">
                  <span className="inline-flex items-center gap-1">
                    {selectedRoom.hasAudio ? (
                      <Volume2 className="w-3.5 h-3.5 text-[#e6c678]" />
                    ) : (
                      <VolumeX className="w-3.5 h-3.5 text-[#7e7566]" />
                    )}
                    {selectedRoom.hasAudio ? 'Áudio da tela' : 'Sem áudio da tela'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1">
                    {selectedRoom.hasMic ? (
                      <Mic className="w-3.5 h-3.5 text-[#e6c678]" />
                    ) : (
                      <MicOff className="w-3.5 h-3.5 text-[#7e7566]" />
                    )}
                    {selectedRoom.hasMic ? 'Mic ativo' : 'Mic mudo'}
                  </span>
                </div>
              )}
            </div>

            {/* Active Profiles Inside Sala 1, Sala 2, Sala 3 */}
            {canUseRooms && (
              <div className="px-4 md:px-6 py-2.5 border-b border-[#c9a14a]/16 bg-[#0c0a08]">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  <div className="flex items-center gap-1.5 text-xs text-[#a69c8c] shrink-0">
                    <Users className="w-3.5 h-3.5 text-[#c9a14a]" />
                    <span>Perfis na sala</span>
                    <span className="tabular-nums text-[#e6c678]">
                      {(roomPresenceByRoom[selectedRoomId] ?? []).length}
                    </span>
                  </div>

                  {(roomPresenceByRoom[selectedRoomId] ?? []).length === 0 ? (
                    <span className="text-xs text-[#7e7566]">
                      Nenhum membro registrado nesta sala ainda. Clique na sala ao lado ou inicie uma transmissão para entrar.
                    </span>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      {(roomPresenceByRoom[selectedRoomId] ?? []).map((member) => {
                        const memberProfile = profiles[member.participantUid];
                        const isSelf = Boolean(user && member.participantUid === user.uid);
                        const avatarSrc =
                          memberProfile?.avatarDataUrl ||
                          (isSelf ? user?.photoURL || undefined : undefined);
                        const label =
                          memberProfile?.familyName ||
                          member.familyName ||
                          member.displayName ||
                          'Membro';
                        const isBroadcaster = member.role === 'broadcaster';

                        return (
                          <div
                            key={member.participantUid}
                            className={`flex items-center gap-2 px-2.5 py-1 border bg-[#120f0b] ${
                              isBroadcaster
                                ? 'border-[#c9a14a]/45'
                                : isSelf
                                  ? 'border-[#c9a14a]/30'
                                  : 'border-[#c9a14a]/16'
                            }`}
                          >
                            <AvatarCircle
                              src={avatarSrc}
                              name={label}
                              size="xs"
                              speaking={isBroadcaster}
                            />
                            <div className="min-w-0 leading-tight">
                              <p className="text-xs font-medium text-[#f2ece1] truncate max-w-[140px]">
                                {label}
                                {isSelf ? ' (você)' : ''}
                              </p>
                              <p
                                className={`text-[10px] truncate ${
                                  isBroadcaster ? 'text-[#e6c678]' : 'text-[#8f8574]'
                                }`}
                              >
                                {isBroadcaster ? 'Transmitindo' : 'Na sala'}
                              </p>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Video Stage Area */}
            <div
              ref={stageContainerRef}
              className="relative flex-1 bg-[#050403] aspect-video max-h-[560px] w-full flex items-center justify-center overflow-hidden"
            >
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted={isBroadcasterOfSelected ? true : viewerMuted}
                className={`w-full h-full object-contain bg-[#050403] ${
                  isAnyActiveStreamOnStage ? 'block' : 'hidden'
                }`}
              />

              {/* Autoplay sound unlock button for viewers */}
              {isViewerOfSelected && autoplayBlocked && (
                <button
                  type="button"
                  onClick={() => {
                    setViewerMuted(false);
                    setAutoplayBlocked(false);
                    if (videoRef.current) {
                      videoRef.current.muted = false;
                      videoRef.current.play().catch(() => {});
                    }
                  }}
                  className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 inline-flex items-center gap-2 px-4 py-2 bg-[#c9a14a] text-[#090807] text-xs font-semibold hover:bg-[#e6c678] transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Volume2 className="w-4 h-4" />
                  Ativar som da transmissão
                </button>
              )}

              {/* Viewer connecting overlay */}
              {isViewerOfSelected && viewerStatus !== 'connected' && (
                <div className="absolute top-4 left-4 z-10 px-3 py-1.5 bg-[#090807]/90 border border-[#c9a14a]/35 text-xs text-[#e6c678] flex items-center gap-2.5">
                  {(viewerStatus === 'connecting' || viewerStatus === 'waiting_offer') && (
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  )}
                  <span>{getSafeConnectionMessage(viewerStatus)}</span>
                  {(viewerStatus === 'failed' || viewerStatus === 'no_offer_timeout') && (
                    <button
                      type="button"
                      onClick={() => void handleRetryWatch()}
                      className="ml-1 px-2.5 py-0.5 bg-[#c9a14a] text-[#090807] font-semibold hover:bg-[#e6c678] transition-colors cursor-pointer whitespace-nowrap"
                    >
                      Tentar reconectar
                    </button>
                  )}
                </div>
              )}

              {/* Broadcaster live self-preview notice */}
              {isBroadcasterOfSelected && (
                <div className="pointer-events-none absolute top-4 left-4 z-10 px-3 py-1.5 bg-[#090807]/85 border border-[#c9a14a]/30 text-xs text-[#f2ece1] flex items-center gap-2 tabular-nums">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#e05858] animate-pulse" />
                  <span>Prévia da sua tela · {getQualityMeta(selectedQuality).label}</span>
                  {!hasCapturedScreenAudio && (
                    <span className="text-[#9c9282]">· sem som do sistema</span>
                  )}
                </div>
              )}

              {/* Idle / Waiting / Join / Approval Gate State */}
              {!isAnyActiveStreamOnStage && (
                <div className="px-6 py-10 text-center max-w-xl mx-auto space-y-5">
                  <div className="w-14 h-14 mx-auto border border-[#c9a14a]/35 bg-[#120f0b] flex items-center justify-center">
                    {!checkingApproval && user && !canUseRooms ? (
                      <Lock className="w-7 h-7 text-[#e6c678]" />
                    ) : (
                      <MonitorUp className="w-7 h-7 text-[#e6c678]" />
                    )}
                  </div>

                  {!user ? (
                    <>
                      <div className="space-y-2">
                        <p className="font-display text-2xl font-semibold text-[#f2ece1]">
                          Acesso restrito a membros aprovados
                        </p>
                        <p className="text-sm text-[#a69c8c]">
                          {selectedRoom.isLive
                            ? `${selectedRoom.broadcasterFamily || selectedRoom.broadcasterName} está transmitindo na ${selectedRoomMeta.label}. Entre com sua conta Google aprovada para assistir ou transmitir.`
                            : 'Entre com sua conta Google para verificar se sua candidatura está aprovada e utilizar as salas de transmissão.'}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center justify-center gap-3">
                        <button
                          type="button"
                          disabled={signingIn}
                          onClick={() => void signInWithGoogle()}
                          className="inline-flex items-center gap-2 px-6 py-3 bg-[#c9a14a] text-[#090807] text-sm font-semibold hover:bg-[#e6c678] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                        >
                          {signingIn && <Loader2 className="w-4 h-4 animate-spin" />}
                          Entrar com Google
                        </button>
                        {onNavigate && (
                          <button
                            type="button"
                            onClick={() => {
                              audioEngine.playSfx('nav');
                              onNavigate('recrutamento');
                            }}
                            className="inline-flex items-center gap-2 px-5 py-3 border border-[#c9a14a]/35 text-[#e6c678] text-sm font-medium hover:border-[#e6c678] transition-colors cursor-pointer whitespace-nowrap"
                          >
                            Ir para Recrutamento
                          </button>
                        )}
                      </div>
                    </>
                  ) : checkingApproval ? (
                    <div className="flex items-center justify-center gap-2.5 text-sm text-[#bfb5a5] py-4">
                      <Loader2 className="w-4 h-4 animate-spin text-[#c9a14a]" />
                      <span>Verificando sua aprovação...</span>
                    </div>
                  ) : !canUseRooms ? (
                    <>
                      <div className="space-y-2">
                        <p className="font-display text-2xl font-semibold text-[#f2ece1]">
                          Candidatura ainda não aprovada
                        </p>
                        <p className="text-sm text-[#a69c8c]">
                          Somente membros com a candidatura aprovada pelo administrador podem assistir ou transmitir nas salas da Guilda Durin.
                        </p>
                      </div>
                      {onNavigate && (
                        <div className="flex justify-center">
                          <button
                            type="button"
                            onClick={() => {
                              audioEngine.playSfx('nav');
                              onNavigate('recrutamento');
                            }}
                            className="inline-flex items-center gap-2 px-6 py-3 bg-[#c9a14a] text-[#090807] text-sm font-semibold hover:bg-[#e6c678] transition-colors cursor-pointer whitespace-nowrap"
                          >
                            Ir para Recrutamento
                          </button>
                        </div>
                      )}
                    </>
                  ) : selectedRoom.isLive ? (
                    <>
                      <div className="space-y-2">
                        <p className="font-display text-2xl font-semibold text-[#f2ece1]">
                          {selectedRoom.broadcasterFamily || selectedRoom.broadcasterName} está transmitindo
                        </p>
                        <p className="text-sm text-[#bfb5a5]">
                          {selectedRoom.streamTitle || `Transmissão ao vivo em ${getQualityMeta(selectedRoom.quality).label}.`}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center justify-center gap-3">
                        <button
                          type="button"
                          disabled={joiningRoom}
                          onClick={() => void handleWatchRoom(selectedRoomId)}
                          className="inline-flex items-center gap-2 px-6 py-3 bg-[#c9a14a] text-[#090807] text-sm font-semibold hover:bg-[#e6c678] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                        >
                          {joiningRoom ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <Monitor className="w-4 h-4" />
                          )}
                          Assistir Transmissão
                        </button>

                        {isAdmin && selectedRoom.broadcasterUid !== user?.uid && (
                          <button
                            type="button"
                            disabled={forceStopping}
                            onClick={() => void handleAdminForceReset(selectedRoomId)}
                            className="inline-flex items-center gap-2 px-4 py-3 border border-[#9e2424]/60 text-[#f09a9a] text-xs font-medium hover:bg-[#241111] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                          >
                            <ShieldAlert className="w-4 h-4" />
                            Encerrar sala (Admin)
                          </button>
                        )}
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="space-y-2">
                        <p className="font-display text-2xl font-semibold text-[#f2ece1]">
                          Nenhuma transmissão na {selectedRoomMeta.label}
                        </p>
                        <p className="text-sm text-[#a69c8c]">
                          Escolha o título, áudio e qualidade de imagem abaixo e compartilhe sua tela com a guilda em tempo real.
                        </p>
                      </div>

                      {/* Pre-stream setup form */}
                      <div className="text-left space-y-3 pt-2">
                        <input
                          type="text"
                          maxLength={80}
                          placeholder={
                            selectedRoomId === 'sala-3'
                              ? 'Título opcional (ex: Filme, outro jogo, tutorial...)'
                              : 'Título opcional (ex: Revisão Node War, Grind Gyfin...)'
                          }
                          value={streamTitleInput}
                          onChange={(e) => setStreamTitleInput(e.target.value)}
                          className="w-full px-3.5 py-2.5 bg-[#12100d] border border-[#c9a14a]/25 text-sm text-[#f2ece1] placeholder:text-[#7e7566] focus:outline-none focus:border-[#e6c678]"
                        />

                        <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-xs text-[#cfc6b6]">
                          <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={shareSystemAudio}
                              onChange={(e) => setShareSystemAudio(e.target.checked)}
                              className="accent-[#c9a14a] w-4 h-4"
                            />
                            <span>Compartilhar áudio da tela</span>
                          </label>
                          <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={includeMic}
                              onChange={(e) => setIncludeMic(e.target.checked)}
                              className="accent-[#c9a14a] w-4 h-4"
                            />
                            <span>Ativar microfone</span>
                          </label>
                        </div>

                        <div className="flex flex-col items-center gap-2 pt-1">
                          <span className="text-[11px] tracking-[0.12em] text-[#9c9282]">
                            Qualidade de imagem
                          </span>
                          <div className="flex flex-wrap items-center justify-center gap-1 p-1 bg-[#12100d] border border-[#c9a14a]/22">
                            {STREAM_QUALITY_OPTIONS.map((opt) => (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() => void handleQualityChange(opt.id)}
                                className={`px-3.5 py-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                                  selectedQuality === opt.id
                                    ? 'bg-[#c9a14a] text-[#090807] font-semibold'
                                    : 'text-[#bfb5a5] hover:text-[#f2ece1]'
                                }`}
                              >
                                {opt.label}
                              </button>
                            ))}
                          </div>
                          <p className="text-[11px] text-[#8f8574]">
                            {getQualityMeta(selectedQuality).detail}
                          </p>
                        </div>

                        <div className="pt-2 flex justify-center">
                          <button
                            type="button"
                            disabled={startingBroadcast || !canShareScreen}
                            onClick={() => void handleStartBroadcast()}
                            className="inline-flex items-center gap-2 px-6 py-3 bg-[#c9a14a] text-[#090807] text-sm font-semibold hover:bg-[#e6c678] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                          >
                            {startingBroadcast ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                              <MonitorUp className="w-4 h-4" />
                            )}
                            Transmitir Tela
                          </button>
                        </div>

                        {!canShareScreen && (
                          <p className="text-center text-xs text-[#f09a9a]">
                            Captura de tela disponível em navegadores desktop (Chrome, Edge ou Firefox).
                          </p>
                        )}
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Discord-style Bottom Control Dock */}
            <div className="px-4 md:px-6 py-3.5 border-t border-[#c9a14a]/20 bg-[#100e0b] flex flex-wrap items-center justify-between gap-3">
              {/* Left Action Group: Stream / Watch / Mic / Audio Volume */}
              <div className="flex flex-wrap items-center gap-2.5">
                {isBroadcasterOfSelected ? (
                  <>
                    <button
                      type="button"
                      onClick={() => void stopBroadcast(selectedRoomId)}
                      className="inline-flex items-center gap-2 px-4 py-2 bg-[#9e2424] text-[#f2ece1] text-xs font-semibold hover:bg-[#b83232] transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <MonitorOff className="w-4 h-4" />
                      Parar Transmissão
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleToggleMic()}
                      aria-label={micMuted || !hasCapturedMic ? 'Ativar microfone' : 'Silenciar microfone'}
                      className={`inline-flex items-center gap-2 px-3.5 py-2 border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        !hasCapturedMic || micMuted
                          ? 'bg-[#1a1212] border-[#9e2424]/55 text-[#f09a9a]'
                          : 'bg-[#17130d] border-[#c9a14a]/35 text-[#e6c678]'
                      }`}
                    >
                      {!hasCapturedMic || micMuted ? (
                        <MicOff className="w-4 h-4" />
                      ) : (
                        <Mic className="w-4 h-4" />
                      )}
                      {!hasCapturedMic ? 'Ativar mic' : micMuted ? 'Mic mudo' : 'Mic ativo'}
                    </button>

                    {/* Live Audio Level Bar driven by Web Audio API */}
                    <div
                      aria-label="Nível de áudio"
                      className="hidden sm:flex items-center gap-1.5 px-2.5 py-2 border border-[#c9a14a]/16 bg-[#0b0907]"
                    >
                      <Volume2 className="w-3.5 h-3.5 text-[#a69c8c]" />
                      <div className="w-16 h-1.5 bg-[#241f18] overflow-hidden">
                        <div
                          className="h-full bg-[#c9a14a] transition-all duration-75"
                          style={{ width: `${audioLevel}%` }}
                        />
                      </div>
                    </div>
                  </>
                ) : isViewerOfSelected ? (
                  <>
                    <button
                      type="button"
                      onClick={() => void leaveWatching()}
                      className="inline-flex items-center gap-2 px-4 py-2 border border-[#c9a14a]/40 text-[#e6c678] text-xs font-semibold hover:border-[#e6c678] transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      Sair da Sala
                    </button>

                    <div className="inline-flex items-center gap-2 px-3 py-1.5 border border-[#c9a14a]/20 bg-[#14110d]">
                      <button
                        type="button"
                        aria-label={viewerMuted ? 'Ativar som' : 'Silenciar som'}
                        onClick={() => {
                          setViewerMuted((prev) => !prev);
                          setAutoplayBlocked(false);
                        }}
                        className="text-[#e6c678] hover:text-[#f2ece1] transition-colors cursor-pointer"
                      >
                        {viewerMuted || viewerVolume === 0 ? (
                          <VolumeX className="w-4 h-4" />
                        ) : (
                          <Volume2 className="w-4 h-4" />
                        )}
                      </button>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={viewerMuted ? 0 : viewerVolume}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          setViewerVolume(val);
                          if (val > 0 && viewerMuted) setViewerMuted(false);
                        }}
                        aria-label="Volume da transmissão"
                        className="w-20 accent-[#c9a14a] cursor-pointer"
                      />
                      <span className="text-[11px] text-[#a69c8c] tabular-nums w-8 text-right">
                        {viewerMuted ? '0%' : `${viewerVolume}%`}
                      </span>
                    </div>
                  </>
                ) : !canUseRooms ? (
                  <span className="inline-flex items-center gap-2 text-xs text-[#a69c8c]">
                    <Lock className="w-3.5 h-3.5 text-[#c9a14a]" />
                    <span>Acesso exclusivo para candidaturas aprovadas</span>
                  </span>
                ) : selectedRoom.isLive ? (
                  <button
                    type="button"
                    disabled={joiningRoom}
                    onClick={() => void handleWatchRoom(selectedRoomId)}
                    className="inline-flex items-center gap-2 px-4 py-2 bg-[#c9a14a] text-[#090807] text-xs font-semibold hover:bg-[#e6c678] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <Monitor className="w-4 h-4" />
                    Assistir
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={startingBroadcast || !canShareScreen}
                    onClick={() => void handleStartBroadcast()}
                    className="inline-flex items-center gap-2 px-4 py-2 bg-[#c9a14a] text-[#090807] text-xs font-semibold hover:bg-[#e6c678] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <MonitorUp className="w-4 h-4" />
                    Transmitir Tela
                  </button>
                )}
              </div>

              {/* Right Control Group: Quality Selector + PiP + Fullscreen */}
              <div className="flex flex-wrap items-center gap-2">
                <div
                  role="group"
                  aria-label="Qualidade da imagem"
                  className={`inline-flex items-center gap-0.5 p-0.5 bg-[#0b0907] border border-[#c9a14a]/22 ${
                    !canUseRooms ? 'opacity-45 pointer-events-none' : ''
                  }`}
                >
                  {STREAM_QUALITY_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={!canUseRooms}
                      title={opt.detail}
                      onClick={() => void handleQualityChange(opt.id)}
                      className={`px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        !canUseRooms ? 'cursor-not-allowed' : 'cursor-pointer'
                      } ${
                        activeQuality === opt.id
                          ? 'bg-[#c9a14a] text-[#090807] font-semibold'
                          : 'text-[#bfb5a5] hover:text-[#f2ece1]'
                      }`}
                    >
                      {opt.shortLabel}
                    </button>
                  ))}
                </div>

                {isAnyActiveStreamOnStage && canUsePiP && (
                  <button
                    type="button"
                    aria-label="Janela flutuante"
                    title="Janela flutuante (Picture-in-Picture)"
                    onClick={() => void handleTogglePiP()}
                    className="inline-flex items-center justify-center w-9 h-9 border border-[#c9a14a]/25 text-[#cfc6b6] hover:border-[#c9a14a] hover:text-[#e6c678] transition-colors cursor-pointer"
                  >
                    <PictureInPicture2 className="w-4 h-4" />
                  </button>
                )}

                {isAnyActiveStreamOnStage && (
                  <button
                    type="button"
                    aria-label={isFullscreen ? 'Sair da tela cheia' : 'Tela cheia'}
                    title={isFullscreen ? 'Sair da tela cheia' : 'Tela cheia'}
                    onClick={() => void handleToggleFullscreen()}
                    className="inline-flex items-center justify-center w-9 h-9 border border-[#c9a14a]/25 text-[#cfc6b6] hover:border-[#c9a14a] hover:text-[#e6c678] transition-colors cursor-pointer"
                  >
                    {isFullscreen ? (
                      <Minimize2 className="w-4 h-4" />
                    ) : (
                      <Maximize2 className="w-4 h-4" />
                    )}
                  </button>
                )}
              </div>
            </div>
              </>
            )}
          </div>
        </div>
      </OrnateFrame>

      {/* Helpful Quality Reference Row */}
      <div className="mt-6 grid grid-cols-1 md:grid-cols-3 gap-4">
        {STREAM_QUALITY_OPTIONS.map((opt) => (
          <div
            key={opt.id}
            className="p-4 border border-[#c9a14a]/16 bg-[#100e0b]"
          >
            <p className="font-display text-sm font-semibold text-[#f2ece1] mb-1">
              {opt.label}
            </p>
            <p className="text-xs text-[#9c9282] tabular-nums">
              {opt.detail}
            </p>
          </div>
        ))}
      </div>

      {/* User Profile Photo Modal (accessible to any signed-in user) */}
      <UserProfileModal
        open={profileModalOpen}
        onClose={() => setProfileModalOpen(false)}
        profile={myProfile}
        onSaved={(saved) => {
          setProfiles((prev) => ({ ...prev, [saved.userId]: saved }));
          flashNotice('ok', 'Foto e dados do perfil atualizados.');
        }}
      />
    </section>
  );
}
