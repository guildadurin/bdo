import {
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
  RectangleHorizontal,
  RefreshCw,
  Repeat2,
  Server,
  ShieldAlert,
  SlidersHorizontal,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { audioEngine } from '../lib/audio';
import { db } from '../lib/firebase';
import {
  ALL_STREAMING_ROOMS,
  AUDITORIUM_ROOM_META,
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
  type UserProfileRecord,
} from '../lib/guildData';
import {
  applyTrackOptimization,
  createRelayMediaStream,
  fetchRelayRoomInfo,
  getCodecLabel,
  getOptimizationLabel,
  getResolutionLabel,
  getStreamBitrate,
  getStreamBitrateKbps,
  getStreamConstraints,
  getSurfaceLabel,
  loadSavedStreamSettings,
  mapResolutionToFirestoreQuality,
  pickRelayMimeType,
  postRelayMeta,
  saveStreamSettings,
  startRelayPlayer,
  type MixedBroadcastStream,
  type PlayerStats,
  type RelayPlayerHandle,
  type RelayRoomInfoResponse,
  type RelayStreamMeta,
  type RelayViewerInfo,
  type StreamBitrateMode,
  type StreamCodec,
  type StreamFps,
  type StreamOptimization,
  type StreamResolution,
  type StreamSettings,
  type StreamSurface,
} from '../lib/streamRelay';
import { AfkRoom } from './AfkRoom';
import { AuditoriumRoom, AvatarCircle, UserProfileModal } from './AuditoriumRoom';
import { DiscordStreamModal } from './DiscordStreamModal';
import { OrnateFrame } from './OrnateFrame';
import { StreamSettingsPopover } from './StreamSettingsPopover';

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

function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

function getViewerStatusText(status: string): string {
  if (status === 'connecting') return 'Conectando ao servidor da guilda...';
  if (status === 'connected') return 'Ao vivo';
  if (status === 'failed') return 'Não foi possível reproduzir a transmissão';
  if (status === 'ended') return 'Transmissão encerrada';
  return 'Aguardando vídeo...';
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
    auditorio: makeEmptyRoom(AUDITORIUM_ROOM_META),
  });

  // Live Discord-style metadata from central server (/api/relay/:roomId/info)
  const [liveRoomInfo, setLiveRoomInfo] = useState<
    Partial<Record<StreamingRoomId, RelayRoomInfoResponse>>
  >({});

  // User profiles, Auditorium voice, AFK presence, and Streaming room presence
  const [profiles, setProfiles] = useState<Record<string, UserProfileRecord>>({});
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [auditoriumVoice, setAuditoriumVoice] = useState<AuditoriumVoiceRecord[]>([]);
  const [afkParticipants, setAfkParticipants] = useState<AfkPresenceRecord[]>([]);
  const [roomPresence, setRoomPresence] = useState<StreamingRoomPresenceRecord[]>([]);

  // Discord Web Go Live modal & persisted stream settings
  const [streamModalOpen, setStreamModalOpen] = useState(false);
  const [settingsPopoverOpen, setSettingsPopoverOpen] = useState(false);
  const [streamSettings, setStreamSettings] = useState<StreamSettings>(() =>
    loadSavedStreamSettings()
  );

  // Active local broadcast state
  const [isBroadcasting, setIsBroadcasting] = useState(false);
  const [broadcastRoomId, setBroadcastRoomId] = useState<StreamingRoomId | null>(null);
  const [broadcastSessionId, setBroadcastSessionId] = useState<string>('');
  const [hasCapturedScreenAudio, setHasCapturedScreenAudio] = useState(false);
  const [screenAudioMuted, setScreenAudioMuted] = useState(false);
  const [hasCapturedMic, setHasCapturedMic] = useState(false);
  const [micMuted, setMicMuted] = useState(false);
  const [startingBroadcast, setStartingBroadcast] = useState(false);
  const [swappingSource, setSwappingSource] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [broadcastElapsed, setBroadcastElapsed] = useState(0);
  const [measuredBitrateKbps, setMeasuredBitrateKbps] = useState(0);
  const [serverViewers, setServerViewers] = useState<RelayViewerInfo[]>([]);

  // Active viewer state
  const [isWatching, setIsWatching] = useState(false);
  const [watchingRoomId, setWatchingRoomId] = useState<StreamingRoomId | null>(null);
  const [watchingSessionId, setWatchingSessionId] = useState<string>('');
  const [viewerStatus, setViewerStatus] = useState<string>('idle');
  const [viewerMeta, setViewerMeta] = useState<RelayStreamMeta | null>(null);
  const [playerStats, setPlayerStats] = useState<PlayerStats | null>(null);
  const [viewerMuted, setViewerMuted] = useState(false);
  const [viewerVolume, setViewerVolume] = useState(100);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);

  // Stage UI state
  const [actualResolution, setActualResolution] = useState<string>('');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [theaterMode, setTheaterMode] = useState(false);
  const [videoFit, setVideoFit] = useState<'contain' | 'cover'>('contain');
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [forceStopping, setForceStopping] = useState(false);

  // Refs for media lifecycle
  const stageContainerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const displayStreamRef = useRef<MediaStream | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const previewStreamRef = useRef<MediaStream | null>(null);
  const mixedBroadcastRef = useRef<MixedBroadcastStream | null>(null);
  const relayPlayerRef = useRef<RelayPlayerHandle | null>(null);
  const restartPublisherRef = useRef<(() => void) | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const meterRafRef = useRef<number | null>(null);
  const viewerAudioCtxRef = useRef<AudioContext | null>(null);
  const viewerGainNodeRef = useRef<GainNode | null>(null);
  const viewerSourceAttachedRef = useRef<boolean>(false);
  const lastSyncedViewerCountRef = useRef<number>(-1);

  // Persist user's Discord Web stream settings automatically
  useEffect(() => {
    saveStreamSettings(streamSettings);
  }, [streamSettings]);

  // Live refs read inside callbacks without stale closures
  const streamSettingsRef = useRef<StreamSettings>(streamSettings);
  streamSettingsRef.current = streamSettings;
  const screenAudioMutedRef = useRef<boolean>(screenAudioMuted);
  screenAudioMutedRef.current = screenAudioMuted;
  const micMutedRef = useRef<boolean>(micMuted);
  micMutedRef.current = micMuted;
  const viewerMutedRef = useRef<boolean>(viewerMuted);
  viewerMutedRef.current = viewerMuted;
  const broadcastSessionIdRef = useRef<string>(broadcastSessionId);
  broadcastSessionIdRef.current = broadcastSessionId;

  const selectedRoomMeta = useMemo(
    () => ALL_STREAMING_ROOMS.find((r) => r.id === selectedRoomId) ?? STREAMING_ROOMS[0],
    [selectedRoomId]
  );
  const selectedRoom = rooms[selectedRoomId];
  const selectedRoomLiveInfo = liveRoomInfo[selectedRoomId];
  const isBroadcasterOfSelected = isBroadcasting && broadcastRoomId === selectedRoomId;
  const isViewerOfSelected = isWatching && watchingRoomId === selectedRoomId;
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

  // Subscribe to user profiles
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

  // Subscribe to Auditorium voice participants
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

  // Subscribe to Jogador AFK silent presence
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

  // Presence & AFK refs
  const hasMyRoomPresenceRef = useRef(false);
  const presenceLoadedRef = useRef(false);
  const presencePendingOpsRef = useRef(0);
  const presenceQueueRef = useRef<Promise<void>>(Promise.resolve());

  // Subscribe to Sala 1, Sala 2, Sala 3, and Auditório participant presence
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
      auditorio: [],
    };
    const loadedRooms = new Set<StreamingRoomId>();
    const currentUid = user.uid;

    const unsubscribes = ALL_STREAMING_ROOMS.map((meta) => {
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
            ...docsByRoom.auditorio,
          ];
          setRoomPresence(merged);

          if (loadedRooms.size === ALL_STREAMING_ROOMS.length) {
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
    () => (user ? roomPresence.find((p) => p.participantUid === user.uid) ?? null : null),
    [user, roomPresence]
  );

  const roomPresenceByRoom = useMemo(() => {
    const grouped: Record<StreamingRoomId, StreamingRoomPresenceRecord[]> = {
      'sala-1': [],
      'sala-2': [],
      'sala-3': [],
      auditorio: [],
    };
    const seenByRoom: Record<StreamingRoomId, Set<string>> = {
      'sala-1': new Set(),
      'sala-2': new Set(),
      'sala-3': new Set(),
      auditorio: new Set(),
    };

    for (const p of roomPresence) {
      if (!seenByRoom[p.roomId].has(p.participantUid)) {
        seenByRoom[p.roomId].add(p.participantUid);
        grouped[p.roomId].push(p);
      }
    }

    for (const meta of ALL_STREAMING_ROOMS) {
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

    // Merge active voice participants into Auditório presence strip without duplicates
    for (const v of auditoriumVoice) {
      if (!seenByRoom.auditorio.has(v.participantUid)) {
        seenByRoom.auditorio.add(v.participantUid);
        grouped.auditorio.push({
          participantUid: v.participantUid,
          roomId: 'auditorio',
          role: 'viewer',
          displayName: v.displayName || 'Membro',
          familyName: v.familyName || v.displayName || 'Membro',
          joinedAt: v.joinedAt ?? null,
          updatedAt: v.updatedAt ?? null,
        });
      }
    }

    for (const meta of ALL_STREAMING_ROOMS) {
      grouped[meta.id].sort((a, b) => {
        if (a.role !== b.role) return a.role === 'broadcaster' ? -1 : 1;
        return (a.familyName || a.displayName).localeCompare(
          b.familyName || b.displayName,
          'pt-BR'
        );
      });
    }

    return grouped;
  }, [roomPresence, rooms, auditoriumVoice]);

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
      const displayName =
        (
          currentProfile?.displayName ||
          user.displayName ||
          familyName ||
          'Membro'
        )
          .trim()
          .slice(0, 60) || 'Membro';
      const resolvedFamily =
        (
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

  // Subscribe to streaming rooms state (Firestore coordinates room slot & access control)
  useEffect(() => {
    if (!canUseRooms) {
      setRooms({
        'sala-1': makeEmptyRoom(STREAMING_ROOMS[0]),
        'sala-2': makeEmptyRoom(STREAMING_ROOMS[1]),
        'sala-3': makeEmptyRoom(STREAMING_ROOMS[2]),
        auditorio: makeEmptyRoom(AUDITORIUM_ROOM_META),
      });
      return;
    }

    const q = query(collection(db, 'streamingRooms'), where('isPublic', '==', true));
    const unsubscribe = onSnapshot(
      q,
      (snap) => {
        setRooms((prev) => {
          const next: Record<StreamingRoomId, StreamingRoomRecord> = {
            'sala-1': prev['sala-1'] ?? makeEmptyRoom(STREAMING_ROOMS[0]),
            'sala-2': prev['sala-2'] ?? makeEmptyRoom(STREAMING_ROOMS[1]),
            'sala-3': prev['sala-3'] ?? makeEmptyRoom(STREAMING_ROOMS[2]),
            auditorio: prev.auditorio ?? makeEmptyRoom(AUDITORIUM_ROOM_META),
          };
          for (const d of snap.docs) {
            const data = d.data();
            const rid = String(data.roomId ?? d.id) as StreamingRoomId;
            if (rid !== 'sala-1' && rid !== 'sala-2' && rid !== 'sala-3' && rid !== 'auditorio') {
              continue;
            }
            const meta = ALL_STREAMING_ROOMS.find((m) => m.id === rid) ?? STREAMING_ROOMS[0];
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

  // Poll authoritative live metadata (/api/relay/:roomId/info) for live rooms so badges show exact FPS/res/optimization
  useEffect(() => {
    if (!canUseRooms || !user) {
      setLiveRoomInfo({});
      return;
    }

    const liveIds = ALL_STREAMING_ROOMS.map((m) => m.id).filter((id) => rooms[id].isLive);
    if (liveIds.length === 0) {
      setLiveRoomInfo({});
      return;
    }

    let cancelled = false;
    const poll = async () => {
      try {
        const token = await user.getIdToken();
        if (cancelled || !token) return;
        const entries = await Promise.all(
          liveIds.map(async (rid) => {
            const info = await fetchRelayRoomInfo(rid, token);
            return [rid, info] as const;
          })
        );
        if (cancelled) return;
        setLiveRoomInfo((prev) => {
          const next = { ...prev };
          for (const [rid, info] of entries) {
            if (info) next[rid] = info;
          }
          return next;
        });
      } catch {
        // Non-blocking poll.
      }
    };

    void poll();
    const timer = window.setInterval(() => {
      void poll();
    }, 5000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [canUseRooms, user, rooms]);

  // Audio meter lifecycle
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

  const startAudioMeter = useCallback(
    (stream: MediaStream) => {
      stopAudioMeter();
      if (stream.getAudioTracks().length === 0) return;
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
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
        // Skip meter if AudioContext isn't allowed.
      }
    },
    [stopAudioMeter]
  );

  const attachLocalPreview = useCallback((stream: MediaStream | null) => {
    const el = videoRef.current;
    if (!el) return;
    el.removeAttribute('src');
    el.srcObject = stream;
    el.muted = true;
    if (stream) {
      el.play().catch(() => {});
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

  // Apply viewer volume changes (0% to 200% Discord Web boost via GainNode when supported)
  useEffect(() => {
    const el = videoRef.current;
    if (!el || isBroadcasterOfSelected) return;
    el.muted = viewerMuted;
    const gainRatio = Math.max(0, Math.min(2, viewerVolume / 100));

    if (isViewerOfSelected && gainRatio > 1 && !viewerSourceAttachedRef.current) {
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          const ctx = new AudioCtx();
          const src = ctx.createMediaElementSource(el);
          const gain = ctx.createGain();
          gain.gain.value = gainRatio;
          src.connect(gain);
          gain.connect(ctx.destination);
          viewerAudioCtxRef.current = ctx;
          viewerGainNodeRef.current = gain;
          viewerSourceAttachedRef.current = true;
          el.volume = 1;
        }
      } catch {
        // Fallback to standard 0-100% element volume below.
      }
    }

    if (viewerGainNodeRef.current && viewerAudioCtxRef.current) {
      if (viewerAudioCtxRef.current.state === 'suspended' && !viewerMuted) {
        void viewerAudioCtxRef.current.resume().catch(() => {});
      }
      viewerGainNodeRef.current.gain.setTargetAtTime(
        viewerMuted ? 0 : gainRatio,
        viewerAudioCtxRef.current.currentTime,
        0.02
      );
      el.volume = 1;
    } else {
      el.volume = Math.max(0, Math.min(1, gainRatio));
    }
  }, [viewerVolume, viewerMuted, isBroadcasterOfSelected, isViewerOfSelected]);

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

  // Keep local preview attached when switching back to the room we're broadcasting
  useEffect(() => {
    if (isBroadcasterOfSelected && previewStreamRef.current) {
      attachLocalPreview(previewStreamRef.current);
    } else if (!isBroadcasterOfSelected && !isViewerOfSelected && videoRef.current) {
      videoRef.current.srcObject = null;
      videoRef.current.removeAttribute('src');
      setActualResolution('');
    }
  }, [isBroadcasterOfSelected, isViewerOfSelected, attachLocalPreview]);

  const cleanupBroadcastResources = useCallback(() => {
    if (mixedBroadcastRef.current) {
      mixedBroadcastRef.current.cleanup();
      mixedBroadcastRef.current = null;
    }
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
    setServerViewers([]);
    setHasCapturedScreenAudio(false);
    setScreenAudioMuted(false);
    setHasCapturedMic(false);
    setMicMuted(false);
    setMeasuredBitrateKbps(0);
    setActualResolution('');
    lastSyncedViewerCountRef.current = -1;
  }, [stopAudioMeter]);

  const stopBroadcast = useCallback(
    async (roomIdOverride?: StreamingRoomId, silent = false) => {
      const targetRoomId = roomIdOverride ?? broadcastRoomId;
      const targetSessionId = broadcastSessionIdRef.current;
      cleanupBroadcastResources();
      setIsBroadcasting(false);
      setBroadcastRoomId(null);
      setBroadcastSessionId('');
      setSettingsPopoverOpen(false);
      if (videoRef.current) {
        videoRef.current.srcObject = null;
        videoRef.current.removeAttribute('src');
      }

      if (targetRoomId && targetSessionId && user) {
        void user
          .getIdToken()
          .then((token) =>
            fetch(`/api/relay/${encodeURIComponent(targetRoomId)}/stop`, {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${token}`,
                'x-session-id': targetSessionId,
              },
            })
          )
          .catch(() => {});
      }

      if (targetRoomId && user) {
        const meta = ALL_STREAMING_ROOMS.find((r) => r.id === targetRoomId) ?? STREAMING_ROOMS[0];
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
    (silent = false) => {
      if (relayPlayerRef.current) {
        relayPlayerRef.current.stop();
        relayPlayerRef.current = null;
      }
      if (videoRef.current) {
        videoRef.current.srcObject = null;
        videoRef.current.removeAttribute('src');
      }
      setIsWatching(false);
      setWatchingRoomId(null);
      setWatchingSessionId('');
      setViewerStatus('idle');
      setViewerMeta(null);
      setPlayerStats(null);
      setAutoplayBlocked(false);
      setActualResolution('');
      setSettingsPopoverOpen(false);
      setTheaterMode(false);
      if (!silent) {
        audioEngine.playSfx('click');
      }
    },
    []
  );

  // Cleanup on unmount / page unload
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
      if (isBroadcastingRef.current) void stopBroadcastRef.current(undefined, true);
      if (isWatchingRef.current) leaveWatchingRef.current(true);
      if (hasMyRoomPresenceRef.current) leaveMyRoomPresenceRef.current();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      if (isBroadcastingRef.current) void stopBroadcastRef.current(undefined, true);
      if (isWatchingRef.current) leaveWatchingRef.current(true);
      if (hasMyRoomPresenceRef.current) leaveMyRoomPresenceRef.current();
    };
  }, []);

  // Discord Web Server-First Broadcaster Publisher:
  // Always encodes & keeps the central stream hot (250ms timeslice) so any viewer connects in <0.5s across any network.
  useEffect(() => {
    if (!isBroadcasting || !broadcastRoomId || !broadcastSessionId || !user) {
      restartPublisherRef.current = null;
      return;
    }
    if (typeof MediaRecorder === 'undefined') {
      flashNotice('err', 'Seu navegador não suporta transmissão via servidor (MediaRecorder).');
      restartPublisherRef.current = null;
      return;
    }

    let cancelled = false;
    let recorder: MediaRecorder | null = null;
    let epoch = 0;
    let chunkIndex = 0;
    let isRestarting = false;
    let uploadQueue: Promise<void> = Promise.resolve();

    const stopRecorderOnly = () => {
      if (recorder) {
        const oldRec = recorder;
        recorder = null;
        oldRec.ondataavailable = null;
        try {
          if (oldRec.state !== 'inactive') oldRec.stop();
        } catch {
          // Ignore stop errors.
        }
      }
      if (mixedBroadcastRef.current) {
        mixedBroadcastRef.current.cleanup();
        mixedBroadcastRef.current = null;
      }
    };

    const syncViewerCountToFirestore = (count: number) => {
      if (lastSyncedViewerCountRef.current === count) return;
      lastSyncedViewerCountRef.current = count;
      void updateDoc(doc(db, 'streamingRooms', broadcastRoomId), {
        viewerCount: Math.max(0, Math.min(500, count)),
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    };

    const startOrRestartRecorder = () => {
      if (cancelled || isRestarting || !displayStreamRef.current) return;
      isRestarting = true;
      try {
        stopRecorderOnly();
        const cfg = streamSettingsRef.current;
        const videoTrack = displayStreamRef.current.getVideoTracks()[0];
        applyTrackOptimization(videoTrack, cfg.optimization);

        const mixed = createRelayMediaStream(
          displayStreamRef.current,
          micStreamRef.current,
          screenAudioMutedRef.current,
          micMutedRef.current
        );
        mixedBroadcastRef.current = mixed;

        const hasAudioOut =
          (mixed.hasScreenAudio && !screenAudioMutedRef.current) ||
          (mixed.hasMicAudio && !micMutedRef.current);
        const hasAnyAudioTrack = mixed.stream.getAudioTracks().length > 0;
        const mimeType = pickRelayMimeType(hasAnyAudioTrack, cfg.codec);
        const videoBitsPerSecond = getStreamBitrate(
          cfg.resolution,
          cfg.fps,
          cfg.bitrateMode
        );
        const bitrateKbps = Math.round(videoBitsPerSecond / 1000);

        const rec = new MediaRecorder(mixed.stream, {
          mimeType,
          videoBitsPerSecond,
          ...(hasAnyAudioTrack ? { audioBitsPerSecond: 128_000 } : {}),
        });

        epoch += 1;
        const myEpoch = epoch;
        chunkIndex = 0;

        rec.ondataavailable = (ev) => {
          if (cancelled || myEpoch !== epoch || !ev.data || ev.data.size === 0) return;
          const myChunkIndex = chunkIndex;
          chunkIndex += 1;
          const blob = ev.data;

          uploadQueue = uploadQueue
            .then(async () => {
              if (cancelled || myEpoch !== epoch) return;
              const token = await user.getIdToken();
              if (cancelled || myEpoch !== epoch || !token) return;
              const liveCfg = streamSettingsRef.current;
              const liveScreenOn =
                Boolean(mixedBroadcastRef.current?.hasScreenAudio) && !screenAudioMutedRef.current;
              const liveMicOn =
                Boolean(mixedBroadcastRef.current?.hasMicAudio) && !micMutedRef.current;
              const encodedTitle = encodeURIComponent(liveCfg.title.trim().slice(0, 80));

              const resp = await fetch(
                `/api/relay/${encodeURIComponent(broadcastRoomId)}/chunk`,
                {
                  method: 'POST',
                  headers: {
                    Authorization: `Bearer ${token}`,
                    'Content-Type': 'application/octet-stream',
                    'x-session-id': broadcastSessionId,
                    'x-epoch': String(myEpoch),
                    'x-is-init': myChunkIndex === 0 ? '1' : '0',
                    'x-has-audio': liveScreenOn || hasAudioOut ? '1' : '0',
                    'x-has-mic': liveMicOn ? '1' : '0',
                    'x-mime-type': mimeType,
                    'x-resolution': liveCfg.resolution,
                    'x-fps': String(liveCfg.fps),
                    'x-optimization': liveCfg.optimization,
                    'x-codec': liveCfg.codec,
                    'x-surface': liveCfg.surface,
                    'x-bitrate-mode': liveCfg.bitrateMode,
                    'x-bitrate-kbps': String(bitrateKbps),
                    'x-title': encodedTitle,
                  },
                  body: blob,
                }
              );

              if (resp.ok && !cancelled) {
                const data = (await resp.json()) as {
                  activeViewers?: number;
                  needsReset?: boolean;
                  measuredBitrateKbps?: number;
                  viewers?: RelayViewerInfo[];
                };
                if (Array.isArray(data.viewers)) {
                  setServerViewers(data.viewers);
                }
                if (typeof data.measuredBitrateKbps === 'number' && data.measuredBitrateKbps > 0) {
                  setMeasuredBitrateKbps(data.measuredBitrateKbps);
                }
                const count = Math.max(0, Number(data.activeViewers ?? 0));
                syncViewerCountToFirestore(count);
                if (data.needsReset && myChunkIndex >= 1 && myEpoch === epoch) {
                  window.setTimeout(() => {
                    if (!cancelled) startOrRestartRecorder();
                  }, 40);
                }
              }
            })
            .catch(() => {});
        };

        recorder = rec;
        rec.start(250);
      } catch (err) {
        console.error('Erro ao iniciar transmissor central:', err);
        flashNotice('err', 'Falha ao iniciar o codificador de vídeo no navegador.');
      } finally {
        isRestarting = false;
      }
    };

    restartPublisherRef.current = startOrRestartRecorder;
    startOrRestartRecorder();

    const heartbeatTimer = window.setInterval(async () => {
      if (cancelled) return;
      try {
        const token = await user.getIdToken();
        if (cancelled || !token) return;
        const resp = await fetch(
          `/api/relay/${encodeURIComponent(broadcastRoomId)}/status?sessionId=${encodeURIComponent(
            broadcastSessionId
          )}`,
          {
            headers: { Authorization: `Bearer ${token}` },
          }
        );
        if (!resp.ok || cancelled) return;
        const data = (await resp.json()) as {
          activeViewers?: number;
          needsReset?: boolean;
          measuredBitrateKbps?: number;
          viewers?: RelayViewerInfo[];
        };
        if (Array.isArray(data.viewers)) {
          setServerViewers(data.viewers);
        }
        if (typeof data.measuredBitrateKbps === 'number' && data.measuredBitrateKbps > 0) {
          setMeasuredBitrateKbps(data.measuredBitrateKbps);
        }
        syncViewerCountToFirestore(Math.max(0, Number(data.activeViewers ?? 0)));
        if (data.needsReset) {
          startOrRestartRecorder();
        }
      } catch {
        // Non-blocking heartbeat.
      }
    }, 2000);

    return () => {
      cancelled = true;
      restartPublisherRef.current = null;
      window.clearInterval(heartbeatTimer);
      stopRecorderOnly();
    };
  }, [isBroadcasting, broadcastRoomId, broadcastSessionId, user, flashNotice]);

  // Connect viewer directly to central server stream (instant, zero WebRTC wait, works across all networks)
  const connectViewerStream = useCallback(
    (roomId: StreamingRoomId, sessionId: string) => {
      if (!user || !videoRef.current) return;
      if (relayPlayerRef.current) {
        relayPlayerRef.current.stop();
        relayPlayerRef.current = null;
      }

      const myProfile = profilesRef.current[user.uid];
      const viewerName =
        (
          myProfile?.familyName ||
          familyName ||
          myProfile?.displayName ||
          user.displayName ||
          'Membro'
        )
          .trim()
          .slice(0, 40) || 'Membro';

      setViewerStatus('connecting');
      setAutoplayBlocked(false);

      relayPlayerRef.current = startRelayPlayer({
        roomId,
        sessionId,
        viewerName,
        videoEl: videoRef.current,
        getIdToken: () => user.getIdToken(),
        isMuted: () => viewerMutedRef.current,
        onAutoplayBlocked: () => {
          setViewerMuted(true);
          setAutoplayBlocked(true);
        },
        onMeta: (meta) => {
          setViewerMeta(meta);
        },
        onStats: (stats) => {
          setPlayerStats(stats);
        },
        onStatus: (status, message) => {
          setViewerStatus(status);
          if (status === 'connected') {
            setNotice(null);
          } else if (status === 'ended') {
            if (message) flashNotice('ok', message);
          } else if (status === 'failed') {
            if (message) flashNotice('err', message);
          }
        },
      });
    },
    [familyName, flashNotice, user]
  );

  // Start viewer stream when watchingRoomId/watchingSessionId becomes active
  useEffect(() => {
    if (!isWatching || !watchingRoomId || !watchingSessionId || !user) return;
    connectViewerStream(watchingRoomId, watchingSessionId);
    return () => {
      if (relayPlayerRef.current) {
        relayPlayerRef.current.stop();
        relayPlayerRef.current = null;
      }
    };
  }, [isWatching, watchingRoomId, watchingSessionId, user, connectViewerStream]);

  // If the broadcaster stops the room while we're watching, exit viewer cleanly
  useEffect(() => {
    if (!isWatching || !watchingRoomId) return;
    const room = rooms[watchingRoomId];
    if (!room.isLive || (room.sessionId && room.sessionId !== watchingSessionId)) {
      leaveWatching(true);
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
      leaveWatching(true);
      flashNotice('err', 'Seu acesso às salas foi revogado pelo administrador.');
    }
  }, [
    checkingApproval,
    canUseRooms,
    isBroadcasting,
    broadcastRoomId,
    isWatching,
    stopBroadcast,
    leaveWatching,
    flashNotice,
  ]);

  const openGoLiveModal = () => {
    if (!user) {
      void signInWithGoogle();
      return;
    }
    if (!user.emailVerified) {
      flashNotice('err', 'É necessário verificar seu e-mail Google para transmitir.');
      return;
    }
    if (!canUseRooms) {
      flashNotice(
        'err',
        'Somente membros com candidatura aprovada podem usar as salas de transmissão.'
      );
      return;
    }
    if (!canShareScreen) {
      flashNotice(
        'err',
        'Seu navegador não oferece suporte à captura de tela. Use Chrome, Edge ou Firefox no computador.'
      );
      return;
    }
    if (selectedRoom.isLive && selectedRoom.broadcasterUid !== user.uid) {
      flashNotice(
        'err',
        'Esta sala já possui uma transmissão ativa. Escolha outra sala ou assista.'
      );
      return;
    }
    audioEngine.playSfx('click');
    setStreamModalOpen(true);
  };

  // Start broadcasting with Discord Web settings
  const handleStartBroadcast = async () => {
    if (!user || !canUseRooms || !canShareScreen) return;
    const cfg = streamSettingsRef.current;

    setStartingBroadcast(true);
    setNotice(null);
    audioEngine.playSfx('open');

    try {
      if (isWatching) {
        leaveWatching(true);
      }
      if (isBroadcasting && broadcastRoomId && broadcastRoomId !== selectedRoomId) {
        await stopBroadcast(broadcastRoomId, true);
      }

      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: getStreamConstraints(cfg.resolution, cfg.fps, cfg.surface, cfg.cursor),
        audio: cfg.shareSystemAudio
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

      applyTrackOptimization(screenVideoTrack, cfg.optimization);

      const screenAudioTracks = displayStream.getAudioTracks();
      const gotScreenAudio = screenAudioTracks.length > 0;

      let micStream: MediaStream | null = null;
      let gotMic = false;
      if (cfg.includeMic && navigator.mediaDevices.getUserMedia) {
        try {
          micStream = await navigator.mediaDevices.getUserMedia({
            audio: {
              ...(cfg.micDeviceId ? { deviceId: { ideal: cfg.micDeviceId } } : {}),
              echoCancellation: cfg.echoCancellation,
              noiseSuppression: cfg.noiseSuppression,
              autoGainControl: cfg.autoGainControl,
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
      setScreenAudioMuted(false);
      setHasCapturedMic(gotMic);
      setMicMuted(false);

      screenVideoTrack.onended = () => {
        void stopBroadcast(selectedRoomId, false);
      };

      const sessionId = makeSessionId();
      const meta = ALL_STREAMING_ROOMS.find((r) => r.id === selectedRoomId) ?? STREAMING_ROOMS[0];
      const displayName = (user.displayName ?? 'Membro').trim().slice(0, 60) || 'Membro';
      const family =
        (familyName || displayName.split(/\s+/)[0] || 'Durin').trim().slice(0, 40) || 'Durin';
      const title = cfg.title.trim().slice(0, 80);

      await setDoc(doc(db, 'streamingRooms', selectedRoomId), {
        roomId: selectedRoomId,
        label: meta.label,
        subtitle: meta.subtitle,
        isLive: true,
        broadcasterUid: user.uid,
        broadcasterName: displayName,
        broadcasterFamily: family,
        quality: mapResolutionToFirestoreQuality(cfg.resolution),
        hasAudio: gotScreenAudio,
        hasMic: gotMic,
        streamTitle: title,
        sessionId,
        viewerCount: 0,
        isPublic: true,
        updatedAt: serverTimestamp(),
      });

      setStreamModalOpen(false);
      setIsBroadcasting(true);
      setBroadcastRoomId(selectedRoomId);
      setBroadcastSessionId(sessionId);
      attachLocalPreview(combinedPreview);
      startAudioMeter(combinedPreview);
      syncMyRoomPresence(selectedRoomId, 'broadcaster');
      const leftAfk = await removeFromAfkIfPresent();

      const specText = `${getResolutionLabel(cfg.resolution)} · ${cfg.fps} FPS`;
      if (cfg.shareSystemAudio && !gotScreenAudio) {
        flashNotice(
          'ok',
          leftAfk
            ? `Ao vivo (${specText}) e você saiu da sala Jogador AFK. Dica: marque "Compartilhar áudio" na janela do navegador para enviar o som do jogo/guia.`
            : `Ao vivo (${specText}). Dica: marque "Compartilhar áudio" na janela do navegador para enviar o som do jogo/guia.`
        );
      } else {
        flashNotice(
          'ok',
          leftAfk
            ? `Ao vivo na ${meta.label} (${specText}). Você saiu automaticamente da sala Jogador AFK.`
            : `Ao vivo na ${meta.label} (${specText}).`
        );
      }
    } catch (error) {
      const errName = (error as { name?: string })?.name ?? '';
      if (errName === 'NotAllowedError' || errName === 'AbortError') {
        flashNotice('err', 'Compartilhamento cancelado pelo navegador.');
      } else {
        flashNotice(
          'err',
          error instanceof Error ? error.message : 'Não foi possível iniciar a transmissão.'
        );
      }
    } finally {
      setStartingBroadcast(false);
    }
  };

  // Join room as viewer (instant server-first stream, zero Firestore signaling writes)
  const handleWatchRoom = (roomId: StreamingRoomId) => {
    const room = rooms[roomId];
    if (!room.isLive || !room.sessionId) return;
    if (!user) {
      void signInWithGoogle();
      return;
    }
    if (!user.emailVerified) {
      flashNotice('err', 'É necessário verificar seu e-mail Google para assistir à sala.');
      return;
    }
    if (!canUseRooms) {
      flashNotice(
        'err',
        'Somente membros com candidatura aprovada podem acessar as salas de transmissão.'
      );
      return;
    }

    audioEngine.playSfx('open');
    setNotice(null);

    if (isBroadcasting) {
      void stopBroadcast(broadcastRoomId ?? undefined, true);
    }

    setSelectedRoomId(roomId);
    setSelectedChannel(roomId);
    setViewerMeta(null);
    setIsWatching(true);
    setWatchingRoomId(roomId);
    setWatchingSessionId(room.sessionId);
    setViewerStatus('connecting');
    setAutoplayBlocked(false);
    syncMyRoomPresence(roomId, 'viewer');
    const watchMeta = ALL_STREAMING_ROOMS.find((r) => r.id === roomId) ?? STREAMING_ROOMS[0];
    void removeFromAfkIfPresent(watchMeta.label);
  };

  // Hot-swap screen/window/tab source without ending the stream or kicking viewers
  const handleSwapSource = async () => {
    if (!isBroadcasterOfSelected || !broadcastRoomId || !canShareScreen || swappingSource) return;
    setSwappingSource(true);
    audioEngine.playSfx('click');
    try {
      const cfg = streamSettingsRef.current;
      const nextDisplay = await navigator.mediaDevices.getDisplayMedia({
        video: getStreamConstraints(cfg.resolution, cfg.fps, cfg.surface, cfg.cursor),
        audio: cfg.shareSystemAudio
          ? {
              echoCancellation: false,
              noiseSuppression: false,
              autoGainControl: false,
            }
          : false,
      });

      const nextVideoTrack = nextDisplay.getVideoTracks()[0];
      if (!nextVideoTrack) {
        nextDisplay.getTracks().forEach((t) => t.stop());
        return;
      }
      applyTrackOptimization(nextVideoTrack, cfg.optimization);

      const oldDisplay = displayStreamRef.current;
      displayStreamRef.current = nextDisplay;
      if (oldDisplay) {
        for (const t of oldDisplay.getTracks()) {
          t.onended = null;
          t.stop();
        }
      }

      nextVideoTrack.onended = () => {
        void stopBroadcast(broadcastRoomId, false);
      };

      const nextAudioTracks = nextDisplay.getAudioTracks();
      const gotScreenAudio = nextAudioTracks.length > 0;
      setHasCapturedScreenAudio(gotScreenAudio);
      setScreenAudioMuted(false);

      const combinedPreview = new MediaStream([
        ...nextDisplay.getVideoTracks(),
        ...nextAudioTracks,
        ...(micStreamRef.current ? micStreamRef.current.getAudioTracks() : []),
      ]);
      previewStreamRef.current = combinedPreview;
      attachLocalPreview(combinedPreview);
      startAudioMeter(combinedPreview);
      restartPublisherRef.current?.();

      void updateDoc(doc(db, 'streamingRooms', broadcastRoomId), {
        hasAudio: gotScreenAudio,
        updatedAt: serverTimestamp(),
      }).catch(() => {});

      flashNotice('ok', 'Fonte de tela atualizada sem desconectar os espectadores.');
    } catch (error) {
      const errName = (error as { name?: string })?.name ?? '';
      if (errName !== 'NotAllowedError' && errName !== 'AbortError') {
        flashNotice('err', 'Não foi possível trocar a tela compartilhada.');
      }
    } finally {
      setSwappingSource(false);
    }
  };

  // Change resolution / FPS / optimization / codec / bitrate live without kicking viewers
  const handleChangeLiveSettings = async (patch: {
    resolution?: StreamResolution;
    fps?: StreamFps;
    optimization?: StreamOptimization;
    codec?: StreamCodec;
    bitrateMode?: StreamBitrateMode;
  }) => {
    const next: StreamSettings = {
      ...streamSettingsRef.current,
      ...patch,
    };
    setStreamSettings(next);
    streamSettingsRef.current = next;
    audioEngine.playSfx('click');

    if (!isBroadcasterOfSelected || !broadcastRoomId || !user || !displayStreamRef.current) return;

    const videoTrack = displayStreamRef.current.getVideoTracks()[0];
    if (videoTrack) {
      applyTrackOptimization(videoTrack, next.optimization);
      if (patch.resolution !== undefined || patch.fps !== undefined) {
        try {
          await videoTrack.applyConstraints(
            getStreamConstraints(next.resolution, next.fps, next.surface, next.cursor)
          );
        } catch {
          // Some display tracks reject specific resolution/fps caps; bitrate still updates below.
        }
      }
    }

    restartPublisherRef.current?.();

    const token = await user.getIdToken().catch(() => null);
    if (token && broadcastSessionIdRef.current) {
      void postRelayMeta(broadcastRoomId, broadcastSessionIdRef.current, token, {
        resolution: next.resolution,
        fps: next.fps,
        optimization: next.optimization,
        codec: next.codec,
        bitrateMode: next.bitrateMode,
        bitrateKbps: getStreamBitrateKbps(next.resolution, next.fps, next.bitrateMode),
      });
    }

    if (patch.resolution !== undefined) {
      void updateDoc(doc(db, 'streamingRooms', broadcastRoomId), {
        quality: mapResolutionToFirestoreQuality(next.resolution),
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }

    flashNotice(
      'ok',
      `Ajustado ao vivo: ${getResolutionLabel(next.resolution)} · ${next.fps} FPS · ${getCodecLabel(
        next.codec
      )} · ${getOptimizationLabel(next.optimization)}.`
    );
  };

  // Instant flicker-free system audio mute/unmute via GainNode
  const handleToggleScreenAudio = async () => {
    if (!isBroadcasterOfSelected || !broadcastRoomId || !hasCapturedScreenAudio) return;
    audioEngine.playSfx('click');
    const nextMuted = !screenAudioMutedRef.current;
    setScreenAudioMuted(nextMuted);
    screenAudioMutedRef.current = nextMuted;
    mixedBroadcastRef.current?.setScreenAudioMuted(nextMuted);

    if (user && broadcastSessionIdRef.current) {
      const token = await user.getIdToken().catch(() => null);
      if (token) {
        void postRelayMeta(broadcastRoomId, broadcastSessionIdRef.current, token, {
          hasAudio: !nextMuted,
        });
      }
    }
    void updateDoc(doc(db, 'streamingRooms', broadcastRoomId), {
      hasAudio: !nextMuted,
      updatedAt: serverTimestamp(),
    }).catch(() => {});
  };

  // Instant flicker-free microphone mute/unmute (or late capture)
  const handleToggleMic = async () => {
    if (!isBroadcasterOfSelected || !broadcastRoomId) {
      setStreamSettings((prev) => ({ ...prev, includeMic: !prev.includeMic }));
      return;
    }
    audioEngine.playSfx('click');

    if (!micStreamRef.current) {
      try {
        const cfg = streamSettingsRef.current;
        const micStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            ...(cfg.micDeviceId ? { deviceId: { ideal: cfg.micDeviceId } } : {}),
            echoCancellation: cfg.echoCancellation,
            noiseSuppression: cfg.noiseSuppression,
            autoGainControl: cfg.autoGainControl,
          },
        });
        micStreamRef.current = micStream;
        const mTrack = micStream.getAudioTracks()[0];
        if (mTrack && previewStreamRef.current) {
          previewStreamRef.current.addTrack(mTrack);
          startAudioMeter(previewStreamRef.current);
        }
        setHasCapturedMic(true);
        setMicMuted(false);
        micMutedRef.current = false;
        restartPublisherRef.current?.();

        if (user && broadcastSessionIdRef.current) {
          const token = await user.getIdToken().catch(() => null);
          if (token) {
            void postRelayMeta(broadcastRoomId, broadcastSessionIdRef.current, token, {
              hasMic: true,
            });
          }
        }
        void updateDoc(doc(db, 'streamingRooms', broadcastRoomId), {
          hasMic: true,
          updatedAt: serverTimestamp(),
        }).catch(() => {});
        flashNotice('ok', 'Microfone ativado na transmissão.');
      } catch {
        flashNotice('err', 'Permissão de microfone negada no navegador.');
      }
      return;
    }

    const nextMuted = !micMutedRef.current;
    setMicMuted(nextMuted);
    micMutedRef.current = nextMuted;
    mixedBroadcastRef.current?.setMicMuted(nextMuted);

    if (user && broadcastSessionIdRef.current) {
      const token = await user.getIdToken().catch(() => null);
      if (token) {
        void postRelayMeta(broadcastRoomId, broadcastSessionIdRef.current, token, {
          hasMic: !nextMuted,
        });
      }
    }
    void updateDoc(doc(db, 'streamingRooms', broadcastRoomId), {
      hasMic: !nextMuted,
      updatedAt: serverTimestamp(),
    }).catch(() => {});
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
    if (!isAdmin || !user) return;
    setForceStopping(true);
    try {
      const sid = rooms[roomId].sessionId;
      if (sid) {
        const token = await user.getIdToken().catch(() => null);
        if (token) {
          await fetch(`/api/relay/${encodeURIComponent(roomId)}/stop`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'x-session-id': sid,
            },
          }).catch(() => {});
        }
      }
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

    const meta = ALL_STREAMING_ROOMS.find((r) => r.id === roomId) ?? STREAMING_ROOMS[0];
    audioEngine.playSfx('nav');
    setSelectedRoomId(roomId);
    setSelectedChannel(roomId);
    setSettingsPopoverOpen(false);
    setNotice(null);

    if (canUseRooms && user) {
      const role: 'broadcaster' | 'viewer' =
        isBroadcasting && broadcastRoomId === roomId ? 'broadcaster' : 'viewer';
      syncMyRoomPresence(roomId, role);
      void removeFromAfkIfPresent(meta.label);
    }
  };

  const handleSelectAuditorium = () => {
    handleSelectRoom('auditorio');
  };

  const enteringAfkRef = useRef(false);

  const handleSelectAfk = () => {
    const alreadyOnAfk = selectedChannel === 'afk';
    if (!alreadyOnAfk) {
      audioEngine.playSfx('nav');
      setSelectedChannel('afk');
      setSettingsPopoverOpen(false);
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

  // Authoritative specs displayed in stage headers & badges
  const displayedResolution: StreamResolution = isBroadcasterOfSelected
    ? streamSettings.resolution
    : isViewerOfSelected && viewerMeta
      ? viewerMeta.resolution
      : selectedRoomLiveInfo?.isLive
        ? selectedRoomLiveInfo.resolution
        : selectedRoom.quality;
  const displayedFps: StreamFps = isBroadcasterOfSelected
    ? streamSettings.fps
    : isViewerOfSelected && viewerMeta
      ? viewerMeta.fps
      : selectedRoomLiveInfo?.isLive
        ? selectedRoomLiveInfo.fps
        : 30;
  const displayedOptimization: StreamOptimization = isBroadcasterOfSelected
    ? streamSettings.optimization
    : isViewerOfSelected && viewerMeta
      ? viewerMeta.optimization
      : selectedRoomLiveInfo?.isLive
        ? selectedRoomLiveInfo.optimization
        : 'balanced';
  const displayedCodec: StreamCodec = isBroadcasterOfSelected
    ? streamSettings.codec
    : isViewerOfSelected && viewerMeta
      ? viewerMeta.codec
      : selectedRoomLiveInfo?.isLive
        ? selectedRoomLiveInfo.codec
        : 'auto';
  const displayedSurface: StreamSurface = isBroadcasterOfSelected
    ? streamSettings.surface
    : isViewerOfSelected && viewerMeta
      ? viewerMeta.surface
      : selectedRoomLiveInfo?.isLive
        ? selectedRoomLiveInfo.surface
        : 'any';
  const displayedBitrateMode: StreamBitrateMode = isBroadcasterOfSelected
    ? streamSettings.bitrateMode
    : isViewerOfSelected && viewerMeta
      ? viewerMeta.bitrateMode
      : selectedRoomLiveInfo?.isLive
        ? selectedRoomLiveInfo.bitrateMode
        : 'auto';
  const displayedBitrateKbps = isBroadcasterOfSelected
    ? getStreamBitrateKbps(
        streamSettings.resolution,
        streamSettings.fps,
        streamSettings.bitrateMode
      )
    : isViewerOfSelected && viewerMeta
      ? viewerMeta.bitrateKbps
      : selectedRoomLiveInfo?.isLive
        ? selectedRoomLiveInfo.bitrateKbps
        : getStreamBitrateKbps(displayedResolution, displayedFps, displayedBitrateMode);
  const displayedMeasuredKbps = isBroadcasterOfSelected
    ? measuredBitrateKbps
    : isViewerOfSelected && viewerMeta?.measuredBitrateKbps
      ? viewerMeta.measuredBitrateKbps
      : selectedRoomLiveInfo?.measuredBitrateKbps ?? 0;
  const displayedHasAudio = isBroadcasterOfSelected
    ? hasCapturedScreenAudio && !screenAudioMuted
    : isViewerOfSelected && viewerMeta
      ? viewerMeta.hasAudio
      : selectedRoom.hasAudio;
  const displayedHasMic = isBroadcasterOfSelected
    ? hasCapturedMic && !micMuted
    : isViewerOfSelected && viewerMeta
      ? viewerMeta.hasMic
      : selectedRoom.hasMic;
  const displayedViewerCount = isBroadcasterOfSelected
    ? serverViewers.length
    : Math.max(
        selectedRoom.viewerCount,
        selectedRoomLiveInfo?.viewerCount ?? 0,
        isViewerOfSelected && viewerMeta ? viewerMeta.viewerCount : 0
      );
  const displayedTitle = isBroadcasterOfSelected
    ? streamSettings.title
    : isViewerOfSelected && viewerMeta?.title
      ? viewerMeta.title
      : selectedRoom.streamTitle;

  const isAnyActiveStreamOnStage = isBroadcasterOfSelected || isViewerOfSelected;

  // Discord Web keyboard shortcuts while watching or broadcasting (M: mute, F: fullscreen, T: theater)
  useEffect(() => {
    if (!isAnyActiveStreamOnStage) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (streamModalOpen) return;
      const key = e.key.toLowerCase();
      if (key === 'm') {
        if (isBroadcasterOfSelected) {
          void handleToggleMic();
        } else {
          setViewerMuted((prev) => !prev);
          setAutoplayBlocked(false);
        }
      } else if (key === 'f') {
        void handleToggleFullscreen();
      } else if (key === 't') {
        setTheaterMode((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const broadcasterProfile = selectedRoom.broadcasterUid
    ? profiles[selectedRoom.broadcasterUid]
    : undefined;
  const broadcasterAvatar = broadcasterProfile?.avatarDataUrl || undefined;
  const broadcasterLabel =
    broadcasterProfile?.familyName ||
    selectedRoom.broadcasterFamily ||
    selectedRoom.broadcasterName ||
    'Membro';

  return (
    <section className="relative z-10 max-w-[1280px] mx-auto px-4 md:px-6 lg:px-8 py-10 md:py-14">
      {/* Page Header */}
      <div className="mb-8 flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <p className="text-xs tracking-[0.2em] text-[#c9a14a] mb-2">
            Transmissão de Tela Estilo Discord Web · Servidor Central
          </p>
          <h1 className="font-display text-3xl md:text-5xl font-semibold text-[#f2ece1] mb-2.5 text-balance">
            Streaming e Call
          </h1>
          <p className="text-sm md:text-base text-[#bfb5a5] max-w-2xl">
            Salas 1, 2, 3 e Auditório com transmissão de tela no padrão Discord Web pelo servidor central da guilda (Auto, 480p, 720p, 1080p ou 1440p em 15, 30 ou 60 FPS), áudio da tela e microfone com controle instantâneo, Auditório por áudio/imagens/texto e sala Jogador AFK. Funciona entre qualquer rede ou operadora.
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
        <div
          className={`grid grid-cols-1 min-h-[580px] ${
            theaterMode ? 'lg:grid-cols-1' : 'lg:grid-cols-[276px_1fr]'
          }`}
        >
          {/* Left Channel Rail */}
          <aside
            className={`border-b lg:border-b-0 lg:border-r border-[#c9a14a]/20 bg-[#0d0b09] flex-col ${
              theaterMode ? 'hidden' : 'flex'
            }`}
          >
            <div className="px-4 py-3.5 border-b border-[#c9a14a]/16 flex items-center justify-between gap-2">
              <span className="font-display text-sm font-semibold tracking-[0.08em] text-[#f2ece1]">
                Salas da Guilda
              </span>
              <span className="text-xs text-[#9c9282] tabular-nums">5 salas</span>
            </div>

            <div className="p-3 space-y-2">
              {STREAMING_ROOMS.map((meta) => {
                const room = rooms[meta.id];
                const info = liveRoomInfo[meta.id];
                const isSelected = selectedChannel === meta.id;
                const isMyBroadcast = isBroadcasting && broadcastRoomId === meta.id;
                const isMyWatch = isWatching && watchingRoomId === meta.id;
                const membersInRoom = roomPresenceByRoom[meta.id] ?? [];
                const railResLabel = info?.isLive
                  ? `${getResolutionLabel(info.resolution)} · ${info.fps}fps`
                  : getResolutionLabel(room.quality);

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
                            room.isLive
                              ? 'text-[#e05858]'
                              : isSelected
                                ? 'text-[#e6c678]'
                                : 'text-[#8f8574]'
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

                    <p className="text-xs text-[#9c9282] truncate mb-2">{meta.subtitle}</p>

                    <div className="flex items-center gap-2 text-[11px] text-[#bfb5a5] tabular-nums">
                      {!canUseRooms ? (
                        <span className="text-[#7e7566]">Somente aprovados</span>
                      ) : room.isLive ? (
                        <>
                          <span className="truncate text-[#e6c678]">
                            {isMyBroadcast
                              ? 'Você transmitindo'
                              : room.broadcasterFamily || room.broadcasterName}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="shrink-0">{railResLabel}</span>
                          <span aria-hidden="true">·</span>
                          <span className="shrink-0 inline-flex items-center gap-1">
                            <Users className="w-3 h-3" />
                            {Math.max(
                              room.viewerCount,
                              info?.viewerCount ?? 0,
                              membersInRoom.length
                            )}
                          </span>
                        </>
                      ) : (
                        <span className="text-[#7e7566]">
                          {membersInRoom.length > 0
                            ? `${membersInRoom.length} ${
                                membersInRoom.length === 1 ? 'perfil na sala' : 'perfis na sala'
                              }`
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
                      <p className="mt-1.5 text-[11px] text-[#e6c678]">Assistindo agora</p>
                    )}
                  </button>
                );
              })}

              {/* Fourth room: Auditório (Audio, Images & Text) */}
              <div className="pt-2 mt-2 border-t border-[#c9a14a]/16">
                <p className="px-1 pb-2 text-[11px] tracking-[0.14em] text-[#9c9282]">
                  Sala de Convívio
                </p>
                {(() => {
                  const audRoom = rooms.auditorio;
                  const audInfo = liveRoomInfo.auditorio;
                  const isMyAudBroadcast = isBroadcasting && broadcastRoomId === 'auditorio';
                  const isMyAudWatch = isWatching && watchingRoomId === 'auditorio';
                  const audMembers = roomPresenceByRoom.auditorio ?? [];
                  const audResLabel = audInfo?.isLive
                    ? `${getResolutionLabel(audInfo.resolution)} · ${audInfo.fps}fps`
                    : getResolutionLabel(audRoom.quality);

                  return (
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
                              audRoom.isLive
                                ? 'text-[#e05858]'
                                : selectedChannel === 'auditorio' || auditoriumVoice.length > 0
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
                        ) : audRoom.isLive ? (
                          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#f09a9a] whitespace-nowrap shrink-0">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#e05858] animate-pulse" />
                            Ao vivo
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
                        Transmissão, áudio, imagens e texto
                      </p>

                      <div className="flex items-center gap-2 text-[11px] text-[#bfb5a5] tabular-nums">
                        {!canUseRooms ? (
                          <span className="text-[#7e7566]">Somente aprovados</span>
                        ) : audRoom.isLive ? (
                          <>
                            <span className="truncate text-[#e6c678]">
                              {isMyAudBroadcast
                                ? 'Você transmitindo'
                                : audRoom.broadcasterFamily || audRoom.broadcasterName}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="shrink-0">{audResLabel}</span>
                            <span aria-hidden="true">·</span>
                            <span className="shrink-0 inline-flex items-center gap-1">
                              <Users className="w-3 h-3" />
                              {Math.max(
                                audRoom.viewerCount,
                                audInfo?.viewerCount ?? 0,
                                audMembers.length
                              )}
                            </span>
                          </>
                        ) : auditoriumVoice.length > 0 ? (
                          <span className="text-[#e6c678]">
                            {auditoriumVoice.length}{' '}
                            {auditoriumVoice.length === 1 ? 'membro em voz' : 'membros em voz'}
                          </span>
                        ) : (
                          <span className="text-[#7e7566]">
                            {audMembers.length > 0
                              ? `${audMembers.length} ${
                                  audMembers.length === 1 ? 'perfil na sala' : 'perfis na sala'
                                }`
                              : 'Pronta para transmitir e conversar'}
                          </span>
                        )}
                      </div>

                      {canUseRooms && audMembers.length > 0 && (
                        <div className="mt-2 pt-2 border-t border-[#c9a14a]/12 flex items-center gap-2">
                          <div className="flex items-center -space-x-2">
                            {audMembers.slice(0, 4).map((member) => {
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
                            {audMembers.length > 4 && (
                              <span className="w-7 h-7 rounded-full bg-[#1b1610] border border-[#c9a14a]/35 ring-1 ring-[#110f0c] text-[10px] text-[#e6c678] flex items-center justify-center tabular-nums">
                                +{audMembers.length - 4}
                              </span>
                            )}
                          </div>
                          <span className="text-[11px] text-[#9c9282] truncate">
                            {audMembers.length === 1
                              ? audMembers[0].participantUid === user?.uid
                                ? 'Você na sala'
                                : profiles[audMembers[0].participantUid]?.familyName ||
                                  audMembers[0].familyName ||
                                  audMembers[0].displayName
                              : `${audMembers.length} membros`}
                          </span>
                        </div>
                      )}

                      {isMyAudWatch && (
                        <p className="mt-1.5 text-[11px] text-[#e6c678]">Assistindo agora</p>
                      )}
                    </button>
                  );
                })()}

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

            {/* Live Viewer List (Server-Authoritative, shown to Broadcaster) */}
            {selectedChannel !== 'afk' && isBroadcasterOfSelected && (
                <div className="px-4 py-3 border-t border-[#c9a14a]/16 flex-1 min-h-0 overflow-y-auto">
                  <div className="flex items-center justify-between text-xs text-[#a69c8c] mb-2">
                    <span>Assistindo agora</span>
                    <span className="tabular-nums text-[#e6c678]">{serverViewers.length}</span>
                  </div>
                  {serverViewers.length === 0 ? (
                    <p className="text-xs text-[#7e7566]">
                      Transmissão pronta no servidor. Aguardando membros entrarem...
                    </p>
                  ) : (
                    <ul className="space-y-1.5">
                      {serverViewers.map((v) => {
                        const viewerProfile = profiles[v.uid];
                        const viewerLabel = viewerProfile?.familyName || v.name || 'Membro';
                        return (
                          <li
                            key={v.uid}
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
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              )}

            {/* Discord Web Active Stream / Watch Connection Bar */}
            {(isBroadcasting || isWatching) && (
              <div className="px-3.5 py-2.5 border-t border-emerald-500/35 bg-[#0f1712] flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const target = isBroadcasting ? broadcastRoomId : watchingRoomId;
                    if (target) {
                      setSelectedRoomId(target);
                      setSelectedChannel(target);
                    }
                  }}
                  className="min-w-0 flex-1 text-left cursor-pointer"
                >
                  <p className="text-[11px] font-semibold text-emerald-400 truncate flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse shrink-0" />
                    {isBroadcasting ? 'Transmitindo' : 'Assistindo'}
                  </p>
                  <p className="text-[11px] text-[#d6cec0] truncate tabular-nums">
                    {(ALL_STREAMING_ROOMS.find((r) => r.id === (isBroadcasting ? broadcastRoomId : watchingRoomId))?.label ??
                      'Sala')}{' '}
                    · {getResolutionLabel(displayedResolution)} {displayedFps}fps
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (isBroadcasting) {
                      void stopBroadcast(broadcastRoomId ?? undefined);
                    } else {
                      leaveWatching();
                    }
                  }}
                  title={isBroadcasting ? 'Encerrar transmissão' : 'Sair da transmissão'}
                  aria-label={isBroadcasting ? 'Encerrar transmissão' : 'Sair da transmissão'}
                  className="w-7 h-7 shrink-0 flex items-center justify-center bg-[#9e2424]/80 hover:bg-[#b83232] text-[#f2ece1] transition-colors cursor-pointer"
                >
                  <MonitorOff className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Quick Info & User Profile Footer */}
            <div className="mt-auto p-4 border-t border-[#c9a14a]/16 space-y-3 bg-[#0a0907]">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-xs text-[#e6c678]">
                  <Server className="w-3.5 h-3.5 shrink-0" />
                  <span>Transmissão central</span>
                </div>
                <p className="text-[11px] leading-relaxed text-[#9c9282]">
                  480p, 720p, 1080p e 1440p em 15, 30 ou 60 FPS com codec, bitrate e áudio ao vivo.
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
                    <AvatarCircle src={myAvatarSrc} name={myLabel} size="sm" />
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

          {/* Main Stage: Jogador AFK OR Discord Web Streaming Room (Sala 1, 2, 3, and Auditório) */}
          <div className="flex flex-col bg-[#090807] min-w-0">
            {selectedChannel === 'afk' ? (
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
            ) : selectedChannel === 'auditorio' && !canUseRooms ? (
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
                        Entre com sua conta Google aprovada para transmitir tela e conversar por áudio, imagens e texto no Auditório da Guilda Durin.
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
                        Somente membros com a candidatura aprovada pelo administrador podem acessar o Auditório.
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
            ) : selectedChannel === 'auditorio' &&
              !selectedRoom.isLive &&
              !isBroadcasterOfSelected &&
              !isViewerOfSelected ? (
              <>
                {/* Compact Discord Web Go Live Header inside idle Auditório */}
                <div className="px-4 md:px-6 py-3 border-b border-[#c9a14a]/18 bg-[#120f0b] flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#e6c678]">
                        <MonitorUp className="w-3.5 h-3.5" />
                        Transmissão de tela (Discord Web)
                      </span>
                      <span className="text-[11px] text-[#9c9282] tabular-nums">
                        {getResolutionLabel(streamSettings.resolution)} · {streamSettings.fps} FPS ·{' '}
                        {getCodecLabel(streamSettings.codec)} · ~
                        {(
                          getStreamBitrateKbps(
                            streamSettings.resolution,
                            streamSettings.fps,
                            streamSettings.bitrateMode
                          ) / 1000
                        ).toFixed(1)}{' '}
                        Mbps
                      </span>
                    </div>
                    {(roomPresenceByRoom.auditorio ?? []).length > 0 && (
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[11px] text-[#9c9282] inline-flex items-center gap-1">
                          <Users className="w-3 h-3 text-[#c9a14a]" />
                          {(roomPresenceByRoom.auditorio ?? []).length} na sala:
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {(roomPresenceByRoom.auditorio ?? []).slice(0, 6).map((member) => {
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
                            return (
                              <span
                                key={member.participantUid}
                                className="inline-flex items-center gap-1.5 pr-2 pl-0.5 py-0.5 bg-[#0b0907] border border-[#c9a14a]/16 text-[11px] text-[#d6cec0]"
                              >
                                <AvatarCircle src={avatarSrc} name={label} size="xs" />
                                <span className="truncate max-w-[110px]">
                                  {label}
                                  {isSelf ? ' (você)' : ''}
                                </span>
                              </span>
                            );
                          })}
                          {(roomPresenceByRoom.auditorio ?? []).length > 6 && (
                            <span className="text-[11px] text-[#9c9282] tabular-nums">
                              +{(roomPresenceByRoom.auditorio ?? []).length - 6}
                            </span>
                          )}
                        </div>
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={!canShareScreen}
                    onClick={openGoLiveModal}
                    className="inline-flex items-center gap-2 px-4 py-2 bg-[#c9a14a] text-[#090807] text-xs font-semibold hover:bg-[#e6c678] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <MonitorUp className="w-4 h-4" />
                    Compartilhar Tela
                  </button>
                </div>
              </>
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
                        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 bg-[#9e2424]/25 border border-[#e05858]/45 text-[11px] font-semibold text-[#f09a9a] whitespace-nowrap shrink-0">
                          <Radio className="w-3 h-3 text-[#e05858]" />
                          AO VIVO
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-[#9c9282] tabular-nums">
                      {selectedRoom.isLive ? (
                        <>
                          <span className="text-[#d6cec0]">
                            {displayedTitle || `Transmissão de ${broadcasterLabel}`}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="text-[#e6c678]">
                            {getResolutionLabel(displayedResolution)} · {displayedFps} FPS
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{displayedViewerCount} assistindo</span>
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
                        {displayedHasAudio ? (
                          <Volume2 className="w-3.5 h-3.5 text-[#e6c678]" />
                        ) : (
                          <VolumeX className="w-3.5 h-3.5 text-[#7e7566]" />
                        )}
                        {displayedHasAudio ? 'Áudio da tela' : 'Sem áudio'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1">
                        {displayedHasMic ? (
                          <Mic className="w-3.5 h-3.5 text-[#e6c678]" />
                        ) : (
                          <MicOff className="w-3.5 h-3.5 text-[#7e7566]" />
                        )}
                        {displayedHasMic ? 'Mic ativo' : 'Mic mudo'}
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
                          Nenhum membro registrado nesta sala ainda. Clique na sala ao lado ou compartilhe sua tela.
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
                  onDoubleClick={() => {
                    if (isAnyActiveStreamOnStage) void handleToggleFullscreen();
                  }}
                  className={`relative flex-1 bg-[#050403] w-full flex items-center justify-center overflow-hidden ${
                    theaterMode ? 'aspect-video max-h-[76vh]' : 'aspect-video max-h-[560px]'
                  }`}
                >
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted={isBroadcasterOfSelected ? true : viewerMuted}
                    className={`w-full h-full bg-[#050403] ${
                      videoFit === 'cover' ? 'object-cover' : 'object-contain'
                    } ${isAnyActiveStreamOnStage ? 'block' : 'hidden'}`}
                  />

                  {/* Autoplay sound unlock button */}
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

                  {/* Viewer connecting / failed overlay */}
                  {isViewerOfSelected && viewerStatus !== 'connected' && (
                    <div className="absolute top-4 left-4 z-10 px-3 py-1.5 bg-[#090807]/90 border border-[#c9a14a]/35 text-xs text-[#e6c678] flex flex-wrap items-center gap-2.5">
                      {viewerStatus === 'connecting' && (
                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                      )}
                      <span>{getViewerStatusText(viewerStatus)}</span>
                      {viewerStatus === 'failed' && watchingRoomId && watchingSessionId && (
                        <button
                          type="button"
                          onClick={() => connectViewerStream(watchingRoomId, watchingSessionId)}
                          className="inline-flex items-center gap-1 px-2.5 py-0.5 bg-[#c9a14a] text-[#090807] font-semibold hover:bg-[#e6c678] transition-colors cursor-pointer whitespace-nowrap"
                        >
                          <RefreshCw className="w-3 h-3" />
                          Reconectar
                        </button>
                      )}
                    </div>
                  )}

                  {/* Live Discord Web spec badge on video */}
                  {isAnyActiveStreamOnStage && (
                    <div className="pointer-events-none absolute top-4 left-4 z-10 px-3 py-1.5 bg-[#090807]/85 border border-[#c9a14a]/30 text-xs text-[#f2ece1] flex items-center gap-2 tabular-nums">
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          isBroadcasterOfSelected || viewerStatus === 'connected'
                            ? 'bg-[#e05858] animate-pulse'
                            : 'bg-[#c9a14a]'
                        }`}
                      />
                      <span>
                        {isBroadcasterOfSelected ? 'Transmitindo' : 'Ao vivo'} ·{' '}
                        {getResolutionLabel(displayedResolution)} · {displayedFps} FPS ·{' '}
                        {getCodecLabel(displayedCodec)}
                      </span>
                      {displayedMeasuredKbps > 0 && (
                        <span className="text-[#e6c678]">
                          · {(displayedMeasuredKbps / 1000).toFixed(1)} Mbps
                        </span>
                      )}
                      {isBroadcasterOfSelected && !hasCapturedScreenAudio && (
                        <span className="text-[#9c9282]">· sem som do sistema</span>
                      )}
                    </div>
                  )}

                  {/* Idle / Live Join Card / Approval Gate */}
                  {!isAnyActiveStreamOnStage && (
                    <div className="px-6 py-10 text-center max-w-xl mx-auto space-y-5">
                      {!user ? (
                        <>
                          <div className="w-14 h-14 mx-auto border border-[#c9a14a]/35 bg-[#120f0b] flex items-center justify-center">
                            <MonitorUp className="w-7 h-7 text-[#e6c678]" />
                          </div>
                          <div className="space-y-2">
                            <p className="font-display text-2xl font-semibold text-[#f2ece1]">
                              Acesso restrito a membros aprovados
                            </p>
                            <p className="text-sm text-[#a69c8c]">
                              {selectedRoom.isLive
                                ? `${broadcasterLabel} está transmitindo na ${selectedRoomMeta.label}. Entre com sua conta Google aprovada para assistir.`
                                : 'Entre com sua conta Google para verificar sua aprovação e usar as salas de transmissão.'}
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center justify-center gap-3">
                            <button
                              type="button"
                              disabled={signingIn}
                              onClick={() => void signInWithGoogle()}
                              className="inline-flex items-center gap-2 px-6 py-3 bg-[#c9a14a] text-[#090807] text-sm font-semibold hover:bg-[#e6c678] transition-colors cursor-pointer disabled:opacity-50"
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
                                className="inline-flex items-center gap-2 px-5 py-3 border border-[#c9a14a]/35 text-[#e6c678] text-sm font-medium hover:border-[#e6c678] transition-colors cursor-pointer"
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
                          <div className="w-14 h-14 mx-auto border border-[#c9a14a]/35 bg-[#120f0b] flex items-center justify-center">
                            <Lock className="w-7 h-7 text-[#e6c678]" />
                          </div>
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
                                className="inline-flex items-center gap-2 px-6 py-3 bg-[#c9a14a] text-[#090807] text-sm font-semibold hover:bg-[#e6c678] transition-colors cursor-pointer"
                              >
                                Ir para Recrutamento
                              </button>
                            </div>
                          )}
                        </>
                      ) : selectedRoom.isLive ? (
                        <div className="p-6 border border-[#c9a14a]/35 bg-[#0e0c09]/95 space-y-5">
                          <div className="flex flex-col items-center gap-3">
                            <AvatarCircle
                              src={broadcasterAvatar}
                              name={broadcasterLabel}
                              size="lg"
                              speaking
                            />
                            <div className="space-y-1">
                              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 bg-[#9e2424]/25 border border-[#e05858]/45 text-[11px] font-semibold text-[#f09a9a]">
                                <span className="w-1.5 h-1.5 rounded-full bg-[#e05858] animate-pulse" />
                                AO VIVO AGORA
                              </div>
                              <p className="font-display text-2xl font-semibold text-[#f2ece1]">
                                {broadcasterLabel}
                              </p>
                              <p className="text-sm text-[#bfb5a5]">
                                {displayedTitle || `Transmitindo na ${selectedRoomMeta.label}`}
                              </p>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center justify-center gap-2 text-[11px] text-[#d6cec0] tabular-nums">
                            <span className="px-2.5 py-1 bg-[#16130e] border border-[#c9a14a]/22">
                              {getResolutionLabel(displayedResolution)} · {displayedFps} FPS
                            </span>
                            <span className="px-2.5 py-1 bg-[#16130e] border border-[#c9a14a]/22">
                              {getOptimizationLabel(displayedOptimization)}
                            </span>
                            <span className="px-2.5 py-1 bg-[#16130e] border border-[#c9a14a]/22">
                              {displayedViewerCount} assistindo
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center justify-center gap-3">
                            <button
                              type="button"
                              onClick={() => handleWatchRoom(selectedRoomId)}
                              className="inline-flex items-center gap-2 px-6 py-3 bg-[#c9a14a] text-[#090807] text-sm font-semibold hover:bg-[#e6c678] transition-colors cursor-pointer whitespace-nowrap"
                            >
                              <Monitor className="w-4 h-4" />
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
                        </div>
                      ) : (
                        <>
                          <div className="w-16 h-16 mx-auto border border-[#c9a14a]/35 bg-[#120f0b] flex items-center justify-center">
                            <MonitorUp className="w-8 h-8 text-[#e6c678]" />
                          </div>
                          <div className="space-y-2">
                            <p className="font-display text-2xl font-semibold text-[#f2ece1]">
                              {selectedRoomMeta.label} pronta para transmitir
                            </p>
                            <p className="text-sm text-[#a69c8c]">
                              Clique em Compartilhar Tela para escolher resolução (Auto, 480p, 720p, 1080p ou 1440p), FPS (15, 30 ou 60), codec, bitrate, otimização de jogo/texto e áudio — igual ao Discord Web.
                            </p>
                          </div>

                          <div className="flex flex-wrap items-center justify-center gap-2 text-[11px] text-[#bfb5a5] tabular-nums">
                            <span className="px-2.5 py-1 bg-[#14110d] border border-[#c9a14a]/20">
                              {getResolutionLabel(streamSettings.resolution)} · {streamSettings.fps}{' '}
                              FPS
                            </span>
                            <span className="px-2.5 py-1 bg-[#14110d] border border-[#c9a14a]/20">
                              {getCodecLabel(streamSettings.codec)} ·{' '}
                              {getSurfaceLabel(streamSettings.surface)}
                            </span>
                            <span className="px-2.5 py-1 bg-[#14110d] border border-[#c9a14a]/20">
                              ~
                              {(
                                getStreamBitrateKbps(
                                  streamSettings.resolution,
                                  streamSettings.fps,
                                  streamSettings.bitrateMode
                                ) / 1000
                              ).toFixed(1)}{' '}
                              Mbps
                            </span>
                          </div>

                          <div className="pt-1 flex justify-center">
                            <button
                              type="button"
                              disabled={!canShareScreen}
                              onClick={openGoLiveModal}
                              className="inline-flex items-center gap-2 px-6 py-3 bg-[#c9a14a] text-[#090807] text-sm font-semibold hover:bg-[#e6c678] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                            >
                              <MonitorUp className="w-4 h-4" />
                              Compartilhar Tela
                            </button>
                          </div>

                          {!canShareScreen && (
                            <p className="text-center text-xs text-[#f09a9a]">
                              Captura de tela disponível em navegadores desktop (Chrome, Edge ou Firefox).
                            </p>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </div>

                {/* Discord Web Bottom Control Dock */}
                <div className="px-4 md:px-6 py-3.5 border-t border-[#c9a14a]/20 bg-[#100e0b] flex flex-wrap items-center justify-between gap-3">
                  {/* Left Controls */}
                  <div className="flex flex-wrap items-center gap-2">
                    {isBroadcasterOfSelected ? (
                      <>
                        <button
                          type="button"
                          onClick={() => void stopBroadcast(selectedRoomId)}
                          className="inline-flex items-center gap-2 px-4 py-2 bg-[#9e2424] text-[#f2ece1] text-xs font-semibold hover:bg-[#b83232] transition-colors cursor-pointer whitespace-nowrap shrink-0"
                        >
                          <MonitorOff className="w-4 h-4" />
                          Parar
                        </button>

                        <button
                          type="button"
                          onClick={() => void handleToggleMic()}
                          aria-label={
                            !hasCapturedMic || micMuted ? 'Ativar microfone' : 'Silenciar microfone'
                          }
                          className={`inline-flex items-center gap-1.5 px-3 py-2 border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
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
                          {!hasCapturedMic ? 'Mic off' : micMuted ? 'Mudo' : 'Mic'}
                        </button>

                        <button
                          type="button"
                          disabled={!hasCapturedScreenAudio}
                          onClick={() => void handleToggleScreenAudio()}
                          aria-label={screenAudioMuted ? 'Ativar áudio da tela' : 'Mutar áudio da tela'}
                          title={
                            hasCapturedScreenAudio
                              ? 'Ligar ou desligar o som do jogo/guia sem parar a transmissão'
                              : 'Nenhum áudio da tela foi capturado'
                          }
                          className={`inline-flex items-center gap-1.5 px-3 py-2 border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-45 disabled:cursor-not-allowed ${
                            !hasCapturedScreenAudio || screenAudioMuted
                              ? 'bg-[#1a1212] border-[#9e2424]/45 text-[#f09a9a]'
                              : 'bg-[#17130d] border-[#c9a14a]/35 text-[#e6c678]'
                          }`}
                        >
                          {!hasCapturedScreenAudio || screenAudioMuted ? (
                            <VolumeX className="w-4 h-4" />
                          ) : (
                            <Volume2 className="w-4 h-4" />
                          )}
                          Som tela
                        </button>

                        <button
                          type="button"
                          disabled={swappingSource}
                          onClick={() => void handleSwapSource()}
                          title="Trocar janela ou guia compartilhada sem derrubar os espectadores"
                          className="inline-flex items-center gap-1.5 px-3 py-2 border border-[#c9a14a]/30 bg-[#14110d] text-[#d6cec0] hover:border-[#c9a14a] hover:text-[#e6c678] text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                        >
                          {swappingSource ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <Repeat2 className="w-4 h-4" />
                          )}
                          Trocar tela
                        </button>

                        {/* Live audio level bar */}
                        <div
                          aria-label="Nível de áudio"
                          className="hidden sm:flex items-center gap-1.5 px-2.5 py-2 border border-[#c9a14a]/16 bg-[#0b0907]"
                        >
                          <div className="w-14 h-1.5 bg-[#241f18] overflow-hidden">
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
                          onClick={() => leaveWatching()}
                          className="inline-flex items-center gap-2 px-4 py-2 border border-[#c9a14a]/40 text-[#e6c678] text-xs font-semibold hover:border-[#e6c678] transition-colors cursor-pointer whitespace-nowrap shrink-0"
                        >
                          Sair da Transmissão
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
                            max={200}
                            value={viewerMuted ? 0 : viewerVolume}
                            onChange={(e) => {
                              const val = Number(e.target.value);
                              setViewerVolume(val);
                              if (val > 0 && viewerMuted) setViewerMuted(false);
                            }}
                            aria-label="Volume da transmissão (até 200%)"
                            title="Ajuste de volume até 200% (amplificador estilo Discord)"
                            className="w-24 accent-[#c9a14a] cursor-pointer"
                          />
                          <span
                            className={`text-[11px] tabular-nums w-9 text-right ${
                              viewerVolume > 100 && !viewerMuted ? 'text-[#e6c678]' : 'text-[#a69c8c]'
                            }`}
                          >
                            {viewerMuted ? '0%' : `${viewerVolume}%`}
                          </span>
                        </div>

                        {watchingRoomId && watchingSessionId && (
                          <button
                            type="button"
                            onClick={() => connectViewerStream(watchingRoomId, watchingSessionId)}
                            title="Reconectar vídeo"
                            className="inline-flex items-center justify-center w-9 h-9 border border-[#c9a14a]/25 text-[#cfc6b6] hover:border-[#c9a14a] hover:text-[#e6c678] transition-colors cursor-pointer"
                          >
                            <RefreshCw className="w-4 h-4" />
                          </button>
                        )}
                      </>
                    ) : !canUseRooms ? (
                      <span className="inline-flex items-center gap-2 text-xs text-[#a69c8c]">
                        <Lock className="w-3.5 h-3.5 text-[#c9a14a]" />
                        <span>Acesso exclusivo para candidaturas aprovadas</span>
                      </span>
                    ) : selectedRoom.isLive ? (
                      <button
                        type="button"
                        onClick={() => handleWatchRoom(selectedRoomId)}
                        className="inline-flex items-center gap-2 px-4 py-2 bg-[#c9a14a] text-[#090807] text-xs font-semibold hover:bg-[#e6c678] transition-colors cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <Monitor className="w-4 h-4" />
                        Assistir
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={!canShareScreen}
                        onClick={openGoLiveModal}
                        className="inline-flex items-center gap-2 px-4 py-2 bg-[#c9a14a] text-[#090807] text-xs font-semibold hover:bg-[#e6c678] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        <MonitorUp className="w-4 h-4" />
                        Compartilhar Tela
                      </button>
                    )}
                  </div>

                  {/* Right Controls: Live Settings Popover + PiP + Fullscreen */}
                  <div className="relative flex flex-wrap items-center gap-2">
                    {isAnyActiveStreamOnStage && (
                      <div className="relative">
                        <button
                          type="button"
                          onClick={() => setSettingsPopoverOpen((prev) => !prev)}
                          className={`inline-flex items-center gap-1.5 px-3 py-2 border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                            settingsPopoverOpen
                              ? 'border-[#e6c678] bg-[#1c170f] text-[#e6c678]'
                              : 'border-[#c9a14a]/25 bg-[#14110d] text-[#d6cec0] hover:border-[#c9a14a]/60'
                          }`}
                        >
                          <SlidersHorizontal className="w-3.5 h-3.5" />
                          <span>
                            {getResolutionLabel(displayedResolution)} · {displayedFps} FPS
                          </span>
                        </button>

                        <StreamSettingsPopover
                          open={settingsPopoverOpen}
                          mode={isBroadcasterOfSelected ? 'broadcaster' : 'viewer'}
                          settings={streamSettings}
                          activeResolution={displayedResolution}
                          activeFps={displayedFps}
                          activeOptimization={displayedOptimization}
                          activeCodec={displayedCodec}
                          activeSurface={displayedSurface}
                          activeBitrateMode={displayedBitrateMode}
                          actualResolutionText={actualResolution}
                          bitrateKbps={displayedBitrateKbps}
                          measuredBitrateKbps={displayedMeasuredKbps}
                          hasScreenAudio={hasCapturedScreenAudio}
                          screenAudioMuted={screenAudioMuted}
                          hasMicAudio={hasCapturedMic}
                          micMuted={micMuted}
                          viewerCount={displayedViewerCount}
                          videoFit={videoFit}
                          playerStats={playerStats}
                          onClose={() => setSettingsPopoverOpen(false)}
                          onChangeLiveSettings={(next) => void handleChangeLiveSettings(next)}
                          onToggleScreenAudio={() => void handleToggleScreenAudio()}
                          onToggleMic={() => void handleToggleMic()}
                          onSwapSource={() => void handleSwapSource()}
                          onChangeVideoFit={setVideoFit}
                          onReconnect={() => {
                            if (watchingRoomId && watchingSessionId) {
                              connectViewerStream(watchingRoomId, watchingSessionId);
                            }
                          }}
                        />
                      </div>
                    )}

                    {isAnyActiveStreamOnStage && (
                      <button
                        type="button"
                        aria-label={theaterMode ? 'Mostrar lista de salas' : 'Modo teatro'}
                        title={theaterMode ? 'Sair do modo teatro (T)' : 'Modo teatro (T)'}
                        onClick={() => setTheaterMode((prev) => !prev)}
                        className={`hidden lg:inline-flex items-center justify-center w-9 h-9 border transition-colors cursor-pointer ${
                          theaterMode
                            ? 'border-[#e6c678] bg-[#1c170f] text-[#e6c678]'
                            : 'border-[#c9a14a]/25 text-[#cfc6b6] hover:border-[#c9a14a] hover:text-[#e6c678]'
                        }`}
                      >
                        <RectangleHorizontal className="w-4 h-4" />
                      </button>
                    )}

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
                        title={isFullscreen ? 'Sair da tela cheia (F)' : 'Tela cheia (F ou duplo clique)'}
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

            {/* Single stable mount for Auditório voice, images, and text so starting/stopping streams or Theater Mode never drops voice */}
            {selectedChannel === 'auditorio' && canUseRooms && (
              <div
                className={
                  theaterMode
                    ? 'hidden'
                    : selectedRoom.isLive || isBroadcasterOfSelected || isViewerOfSelected
                      ? 'border-t border-[#c9a14a]/22'
                      : ''
                }
              >
                <AuditoriumRoom
                  embeddedUnderStream={Boolean(
                    selectedRoom.isLive || isBroadcasterOfSelected || isViewerOfSelected
                  )}
                  profiles={profiles}
                  voiceParticipants={auditoriumVoice}
                  isMeAfk={isMeAfk}
                  onOpenProfileModal={() => setProfileModalOpen(true)}
                  onNotice={flashNotice}
                />
              </div>
            )}
          </div>
        </div>
      </OrnateFrame>

      {/* Quality & Mode Reference Cards */}
      <div className="mt-6 grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="p-4 border border-[#c9a14a]/16 bg-[#100e0b]">
          <p className="font-display text-sm font-semibold text-[#f2ece1] mb-1">
            Padrão completo Discord Web
          </p>
          <p className="text-xs text-[#9c9282] tabular-nums">
            Auto, 480p, 720p, 1080p ou 1440p em 15, 30 ou 60 FPS, codec VP8/VP9/H.264, preset de bitrate e cursor.
          </p>
        </div>
        <div className="p-4 border border-[#c9a14a]/16 bg-[#100e0b]">
          <p className="font-display text-sm font-semibold text-[#f2ece1] mb-1">
            Áudio e controles ao vivo
          </p>
          <p className="text-xs text-[#9c9282]">
            Seletor de microfone, supressão de ruído, eco e ganho, volume amplificado até 200%, modo teatro (T), mudo (M) e tela cheia (F).
          </p>
        </div>
        <div className="p-4 border border-[#c9a14a]/16 bg-[#100e0b]">
          <p className="font-display text-sm font-semibold text-[#f2ece1] mb-1">
            Rede universal + Stats ao vivo
          </p>
          <p className="text-xs text-[#9c9282]">
            Entrega centralizada entre qualquer rede/operadora com estatísticas reais de bitrate, buffer e quadros perdidos.
          </p>
        </div>
      </div>

      {/* Discord Web Go Live Modal */}
      <DiscordStreamModal
        open={streamModalOpen}
        roomLabel={selectedRoomMeta.label}
        roomId={selectedRoomId}
        settings={streamSettings}
        starting={startingBroadcast}
        onChange={setStreamSettings}
        onClose={() => setStreamModalOpen(false)}
        onConfirm={() => void handleStartBroadcast()}
      />

      {/* User Profile Photo Modal */}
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
