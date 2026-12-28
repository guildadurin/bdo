import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import {
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Grid2x2,
  Hand,
  Hash,
  HeadphoneOff,
  Headphones,
  Loader2,
  LogIn,
  Maximize2,
  Menu,
  MessageSquare,
  Mic,
  MicOff,
  MonitorOff,
  MonitorUp,
  PhoneOff,
  PictureInPicture2,
  Radio,
  Send,
  Settings,
  Smile,
  Trash2,
  Users,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
  Wifi,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { useSiteContent } from '../contexts/SiteContentContext';
import { audioEngine } from '../lib/audio';
import { db } from '../lib/firebase';
import {
  CHAT_EMOTICONS,
  isLeadershipRank,
  type MemberRank,
} from '../lib/guildData';
import { fetchMemberAvatarMap, resolveMemberAvatarUrl } from '../lib/memberAvatars';
import { useVoiceRoomRtc, type WatchedStreamState } from '../lib/useVoiceRoomRtc';
import {
  loadStoredAudioSettings,
  loadStoredStreamSettings,
  saveStoredAudioSettings,
  saveStoredStreamSettings,
  TEXT_CHANNELS,
  VOICE_ROOMS,
  VOICE_STALE_MS,
  type AudioSettings,
  type StreamingChannelId,
  type StreamSettings,
  type TextChannelId,
  type VoiceMessageRecord,
  type VoiceParticipantRecord,
  type VoiceRoomId,
} from '../lib/voiceRooms';
import { GuildCrest } from './OrnateFrame';
import { StreamSettingsModal } from './StreamSettingsModal';

function VideoTrackView({
  stream,
  muted,
  volume = 1,
  className = '',
  videoRefExternal,
  onResolution,
}: {
  stream: MediaStream | null;
  muted: boolean;
  volume?: number;
  className?: string;
  videoRefExternal?: React.RefObject<HTMLVideoElement | null>;
  onResolution?: (width: number, height: number) => void;
}) {
  const internalRef = useRef<HTMLVideoElement | null>(null);
  const ref = videoRefExternal ?? internalRef;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (el.srcObject !== stream) {
      el.srcObject = stream;
    }
    if (stream) {
      void el.play().catch(() => {});
    }
  }, [stream, ref]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.muted = muted;
    el.volume = Math.min(1, Math.max(0, volume));
  }, [muted, volume, ref]);

  useEffect(() => {
    const el = ref.current;
    if (!el || !onResolution) return;
    const report = () => {
      if (el.videoWidth > 0 && el.videoHeight > 0) {
        onResolution(el.videoWidth, el.videoHeight);
      }
    };
    report();
    el.addEventListener('loadedmetadata', report);
    el.addEventListener('resize', report);
    return () => {
      el.removeEventListener('loadedmetadata', report);
      el.removeEventListener('resize', report);
    };
  }, [ref, onResolution, stream]);

  return (
    <video
      ref={ref}
      autoPlay
      playsInline
      muted={muted}
      className={className}
    />
  );
}

function RemoteVoiceAudio({
  stream,
  muted,
  outputDeviceId,
}: {
  stream: MediaStream;
  muted: boolean;
  outputDeviceId: string;
}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    if (el.srcObject !== stream) {
      el.srcObject = stream;
    }
    void el.play().catch(() => {});
  }, [stream]);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    el.muted = muted;
  }, [muted]);

  useEffect(() => {
    const el = audioRef.current as (HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> }) | null;
    if (!el || !outputDeviceId || typeof el.setSinkId !== 'function') return;
    void el.setSinkId(outputDeviceId).catch(() => {});
  }, [outputDeviceId]);

  return <audio ref={audioRef} autoPlay playsInline className="hidden" />;
}

function isVoiceRoomId(id: StreamingChannelId): id is VoiceRoomId {
  return VOICE_ROOMS.some((r) => r.id === id);
}

function formatMessageTime(date?: Date | null): string {
  if (!date) return '';
  return date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

export function StreamingPage() {
  const { user, isAdmin, familyName, signingIn, signInWithGoogle } = useAuth();
  const { resolveUrl } = useSiteContent();

  // Channel & sidebar UI state
  const [selectedChannel, setSelectedChannel] = useState<StreamingChannelId>('sala-1');
  const [joinedRoomId, setJoinedRoomId] = useState<VoiceRoomId | null>(null);
  const [textCatOpen, setTextCatOpen] = useState(true);
  const [voiceCatOpen, setVoiceCatOpen] = useState(true);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [rightPanel, setRightPanel] = useState<'none' | 'chat' | 'members'>('chat');
  const [focusedBroadcasterUid, setFocusedBroadcasterUid] = useState<string | null>(null);

  // Settings & modals
  const [streamSettings, setStreamSettings] = useState<StreamSettings>(loadStoredStreamSettings);
  const [audioSettings, setAudioSettings] = useState<AudioSettings>(loadStoredAudioSettings);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [settingsModalMode, setSettingsModalMode] = useState<'stream' | 'audio'>('stream');

  // Stream viewer audio controls
  const [streamVolume, setStreamVolume] = useState(0.85);
  const [streamMuted, setStreamMuted] = useState(false);
  const [liveResolution, setLiveResolution] = useState<{ w: number; h: number } | null>(null);
  const stageVideoRef = useRef<HTMLVideoElement | null>(null);
  const stageContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setLiveResolution(null);
  }, [focusedBroadcasterUid]);

  // Notice toast
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const showNotice = (type: 'ok' | 'err', text: string) => {
    setNotice({ type, text });
    if (type === 'ok') audioEngine.playSfx('confirm');
    window.setTimeout(() => {
      setNotice((cur) => (cur?.text === text ? null : cur));
    }, 4200);
  };

  // Member profile & avatar resolution
  const [memberAvatarMap, setMemberAvatarMap] = useState<Record<string, string>>({});
  const [myAvatarRef, setMyAvatarRef] = useState('');
  const [myMemberFamily, setMyMemberFamily] = useState('');
  const [myMemberRank, setMyMemberRank] = useState<MemberRank>('Membro');

  useEffect(() => {
    void fetchMemberAvatarMap()
      .then((map) => setMemberAvatarMap(map))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!user) {
      setMyAvatarRef('');
      setMyMemberFamily('');
      setMyMemberRank('Membro');
      return;
    }
    void getDocs(
      query(collection(db, 'members'), where('ownerUid', '==', user.uid), limit(1))
    )
      .then((snap) => {
        if (!snap.empty) {
          const d = snap.docs[0].data();
          setMyAvatarRef(String(d.avatarUrl ?? ''));
          setMyMemberFamily(String(d.familyName ?? ''));
          if (isAdmin) {
            const rawRank = String(d.rank ?? 'Mestre') as MemberRank;
            setMyMemberRank(rawRank);
          } else {
            setMyMemberRank('Membro');
          }
        } else {
          setMyAvatarRef(user.photoURL ?? '');
          setMyMemberRank(isAdmin ? 'Mestre' : 'Membro');
        }
      })
      .catch(() => {
        setMyAvatarRef(user.photoURL ?? '');
        setMyMemberRank(isAdmin ? 'Mestre' : 'Membro');
      });
  }, [user, isAdmin]);

  const getAvatarSrc = (raw?: string | null) =>
    resolveMemberAvatarUrl(raw, memberAvatarMap, resolveUrl);

  const effectiveDisplayName =
    (user?.displayName ?? familyName ?? 'Aventureiro').trim().slice(0, 60) || 'Aventureiro';
  const effectiveFamily =
    (myMemberFamily || familyName || effectiveDisplayName.split(/\s+/)[0] || 'Durin')
      .trim()
      .slice(0, 40) || 'Durin';
  const effectiveAvatarRef = myAvatarRef || user?.photoURL || '';
  const effectiveRank: MemberRank = isAdmin ? myMemberRank : 'Membro';

  // Presence: subscribe to all active voiceParticipants and filter stale records
  const [allParticipantsRaw, setAllParticipantsRaw] = useState<VoiceParticipantRecord[]>([]);
  const [nowTick, setNowTick] = useState(() => Date.now());

  useEffect(() => {
    const t = window.setInterval(() => setNowTick(Date.now()), 10_000);
    return () => window.clearInterval(t);
  }, []);

  useEffect(() => {
    const q = query(
      collection(db, 'voiceParticipants'),
      where('roomId', 'in', ['sala-1', 'sala-2', 'sala-3', 'auditorio', 'afk']),
      limit(120)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list: VoiceParticipantRecord[] = snap.docs.map((docSnap) => {
          const d = docSnap.data();
          const lastSeen = d.lastSeen?.toDate?.()?.getTime?.() ?? Date.now();
          const joinedAt = d.joinedAt?.toDate?.()?.getTime?.() ?? lastSeen;
          return {
            id: docSnap.id,
            roomId: (String(d.roomId ?? 'sala-1') as VoiceRoomId),
            uid: String(d.uid ?? ''),
            displayName: String(d.displayName ?? 'Aventureiro'),
            familyName: String(d.familyName ?? 'Durin'),
            avatarUrl: d.avatarUrl ? String(d.avatarUrl) : '',
            rank: (String(d.rank ?? 'Membro') as MemberRank),
            muted: Boolean(d.muted),
            deafened: Boolean(d.deafened),
            speaking: Boolean(d.speaking),
            handRaised: Boolean(d.handRaised),
            cameraOn: Boolean(d.cameraOn),
            streaming: Boolean(d.streaming),
            streamSessionId: d.streamSessionId ? String(d.streamSessionId) : '',
            streamQuality: d.streamQuality ? String(d.streamQuality) : '',
            streamAudio: Boolean(d.streamAudio),
            transportMode: d.transportMode === 'relay' ? 'relay' : 'webrtc',
            joinedAtMs: joinedAt,
            lastSeenMs: lastSeen,
          };
        });
        setAllParticipantsRaw(list);
      },
      () => {}
    );
    return unsub;
  }, []);

  const activeParticipants = useMemo(
    () =>
      allParticipantsRaw.filter(
        (p) => p.uid === user?.uid || nowTick - p.lastSeenMs <= VOICE_STALE_MS
      ),
    [allParticipantsRaw, nowTick, user?.uid]
  );

  const participantsByRoom = useMemo(() => {
    const map: Record<VoiceRoomId, VoiceParticipantRecord[]> = {
      'sala-1': [],
      'sala-2': [],
      'sala-3': [],
      auditorio: [],
      afk: [],
    };
    activeParticipants.forEach((p) => {
      if (map[p.roomId]) map[p.roomId].push(p);
    });
    return map;
  }, [activeParticipants]);

  const activeVoiceRoomId: VoiceRoomId | null = isVoiceRoomId(selectedChannel)
    ? selectedChannel
    : null;
  const viewedRoomDef = activeVoiceRoomId
    ? VOICE_ROOMS.find((r) => r.id === activeVoiceRoomId) ?? VOICE_ROOMS[0]
    : null;
  const viewedTextDef = !activeVoiceRoomId
    ? TEXT_CHANNELS.find((c) => c.id === selectedChannel) ?? TEXT_CHANNELS[0]
    : null;

  const viewedRoomParticipants = activeVoiceRoomId
    ? participantsByRoom[activeVoiceRoomId]
    : [];
  const joinedRoomParticipants = joinedRoomId ? participantsByRoom[joinedRoomId] : [];
  const joinedRoomDef = joinedRoomId
    ? VOICE_ROOMS.find((r) => r.id === joinedRoomId) ?? null
    : null;

  const rtc = useVoiceRoomRtc({
    uid: user?.uid ?? null,
    displayName: effectiveDisplayName,
    familyName: effectiveFamily,
    avatarUrl: effectiveAvatarRef,
    rank: effectiveRank,
    isVerified: Boolean(user?.emailVerified),
    joinedRoomId,
    roomParticipants: joinedRoomParticipants,
    audioSettings,
    onNotice: showNotice,
  });

  // Real-time chat messages for active channel (text channel OR right chat inside voice room)
  const [messages, setMessages] = useState<VoiceMessageRecord[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [sendingMsg, setSendingMsg] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!user?.emailVerified) {
      setMessages([]);
      return;
    }
    const q = query(
      collection(db, 'voiceMessages'),
      where('channelId', '==', selectedChannel),
      limit(60)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list: VoiceMessageRecord[] = snap.docs
          .map((d) => {
            const data = d.data();
            return {
              id: d.id,
              channelId: String(data.channelId ?? selectedChannel) as StreamingChannelId,
              text: String(data.text ?? ''),
              authorUid: String(data.authorUid ?? ''),
              authorName: String(data.authorName ?? 'Aventureiro'),
              authorFamily: String(data.authorFamily ?? 'Durin'),
              authorAvatar: data.authorAvatar ? String(data.authorAvatar) : '',
              authorRank: (String(data.authorRank ?? 'Membro') as MemberRank),
              createdAt: data.createdAt?.toDate?.() ?? null,
            };
          })
          .sort((a, b) => (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0));
        setMessages(list);
      },
      () => {}
    );
    return unsub;
  }, [selectedChannel, user?.emailVerified]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, selectedChannel, rightPanel]);

  const handleSendMessage = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!user?.emailVerified) return;
    const text = chatInput.trim().slice(0, 500);
    if (!text) return;
    setSendingMsg(true);
    setChatInput('');
    setEmojiOpen(false);
    try {
      const msgId = `vm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      await setDoc(doc(db, 'voiceMessages', msgId), {
        channelId: selectedChannel,
        text,
        authorUid: user.uid,
        authorName: effectiveDisplayName,
        authorFamily: effectiveFamily,
        ...(effectiveAvatarRef ? { authorAvatar: effectiveAvatarRef } : {}),
        authorRank: effectiveRank,
        createdAt: serverTimestamp(),
      });
    } catch {
      showNotice('err', 'Não foi possível enviar a mensagem.');
      setChatInput(text);
    } finally {
      setSendingMsg(false);
    }
  };

  const handleDeleteMessage = async (msgId: string) => {
    try {
      await deleteDoc(doc(db, 'voiceMessages', msgId));
    } catch {
      showNotice('err', 'Não foi possível excluir a mensagem.');
    }
  };

  const handleJoinRoom = (roomId: VoiceRoomId) => {
    if (!user) {
      void signInWithGoogle();
      return;
    }
    if (!user.emailVerified) {
      showNotice('err', 'Verifique seu e-mail na conta Google para entrar nas calls.');
      return;
    }
    audioEngine.playSfx('confirm');
    setSelectedChannel(roomId);
    if (joinedRoomId !== roomId) {
      setFocusedBroadcasterUid(null);
      setJoinedRoomId(roomId);
    }
    setMobileSidebarOpen(false);
  };

  const handleLeaveCall = () => {
    audioEngine.playSfx('click');
    setJoinedRoomId(null);
    setFocusedBroadcasterUid(null);
  };

  const handleWatchStream = (participant: VoiceParticipantRecord) => {
    if (!user) {
      void signInWithGoogle();
      return;
    }
    if (joinedRoomId !== participant.roomId) {
      setJoinedRoomId(participant.roomId);
      setSelectedChannel(participant.roomId);
    }
    setFocusedBroadcasterUid(participant.uid);
    if (participant.uid !== user.uid) {
      void rtc.watchStream(
        participant.uid,
        participant.streamSessionId || 'default',
        participant.roomId
      );
    }
  };

  const handleOpenStreamModal = () => {
    if (!user) {
      void signInWithGoogle();
      return;
    }
    if (!joinedRoomId && activeVoiceRoomId) {
      setJoinedRoomId(activeVoiceRoomId);
    } else if (!joinedRoomId) {
      setJoinedRoomId('sala-1');
      setSelectedChannel('sala-1');
    }
    setSettingsModalMode('stream');
    setSettingsModalOpen(true);
  };

  const handleStartStreamConfirmed = async (nextSettings: StreamSettings) => {
    setStreamSettings(nextSettings);
    saveStoredStreamSettings(nextSettings);
    setSettingsModalOpen(false);
    const ok = await rtc.startScreenShare(nextSettings);
    if (ok && user?.uid) {
      setFocusedBroadcasterUid(user.uid);
    }
  };

  const handleSaveAudioSettings = (next: AudioSettings) => {
    setAudioSettings(next);
    saveStoredAudioSettings(next);
  };

  const handleSaveStreamSettings = (next: StreamSettings) => {
    setStreamSettings(next);
    saveStoredStreamSettings(next);
  };

  const handleToggleFullscreen = () => {
    const el = stageContainerRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    } else {
      void el.requestFullscreen?.().catch(() => {});
    }
  };

  const handleTogglePiP = () => {
    const vid = stageVideoRef.current;
    if (!vid) return;
    if (document.pictureInPictureElement) {
      void document.exitPictureInPicture().catch(() => {});
    } else if (document.pictureInPictureEnabled) {
      void vid.requestPictureInPicture().catch(() => {});
    }
  };

  // Focused stream resolution
  const isWatchingSelf = Boolean(
    focusedBroadcasterUid && user && focusedBroadcasterUid === user.uid && rtc.localScreenStream
  );
  const focusedRemoteState: WatchedStreamState | null =
    focusedBroadcasterUid && !isWatchingSelf
      ? rtc.watchedStreams[focusedBroadcasterUid] ?? null
      : null;
  const focusedParticipant = focusedBroadcasterUid
    ? activeParticipants.find((p) => p.uid === focusedBroadcasterUid) ?? null
    : null;

  const isInViewedRoom = Boolean(joinedRoomId && activeVoiceRoomId === joinedRoomId);
  const liveBroadcastersCount = activeParticipants.filter((p) => p.streaming).length;

  const renderAvatar = (
    name: string,
    avatarRaw: string | undefined,
    sizeClass: string,
    ringClass = ''
  ) => {
    const src = getAvatarSrc(avatarRaw);
    return (
      <div
        className={`${sizeClass} rounded-full overflow-hidden bg-[#2b2d31] flex items-center justify-center shrink-0 ${ringClass}`}
      >
        {src ? (
          <img
            src={src}
            alt={name}
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
          />
        ) : (
          <span className="font-display text-xs font-semibold text-[#e6c678]">
            {(name.trim()[0] ?? 'D').toUpperCase()}
          </span>
        )}
      </div>
    );
  };

  const renderSidebarContent = () => (
    <div className="flex h-full bg-[#1b1c1f] text-[#dbdee1] select-none">
      {/* Server Rail (leftmost slim Discord column) */}
      <div className="w-[62px] bg-[#111214] border-r border-white/6 py-3 flex flex-col items-center gap-2.5 shrink-0">
        <div className="relative group">
          <span className="absolute -left-2.5 top-1/2 -translate-y-1/2 w-1 h-8 rounded-r bg-[#e6c678]" />
          <div
            className="w-11 h-11 rounded-2xl bg-[#1e1f22] border border-[#c9a14a]/50 flex items-center justify-center overflow-hidden shadow-md"
            title="Guilda Durin"
          >
            <GuildCrest size="xs" />
          </div>
        </div>
        <div className="w-7 h-px bg-white/10 my-0.5" />
        <button
          type="button"
          onClick={() => setSelectedChannel(joinedRoomId ?? 'sala-1')}
          className={`w-11 h-11 rounded-xl flex items-center justify-center transition-colors cursor-pointer ${
            activeVoiceRoomId
              ? 'bg-[#c9a14a]/20 text-[#e6c678] border border-[#c9a14a]/40'
              : 'bg-[#1e1f22] text-[#949ba4] hover:text-[#f2ece1] hover:bg-[#2b2d31]'
          }`}
          title="Canais de Voz"
        >
          <Volume2 className="w-5 h-5" />
        </button>
        <button
          type="button"
          onClick={() => setSelectedChannel('geral')}
          className={`w-11 h-11 rounded-xl flex items-center justify-center transition-colors cursor-pointer ${
            !activeVoiceRoomId
              ? 'bg-[#c9a14a]/20 text-[#e6c678] border border-[#c9a14a]/40'
              : 'bg-[#1e1f22] text-[#949ba4] hover:text-[#f2ece1] hover:bg-[#2b2d31]'
          }`}
          title="Canais de Texto"
        >
          <Hash className="w-5 h-5" />
        </button>
        <div className="flex-1" />
        <button
          type="button"
          onClick={() => {
            setSettingsModalMode('audio');
            setSettingsModalOpen(true);
          }}
          className="w-11 h-11 rounded-xl bg-[#1e1f22] text-[#949ba4] hover:text-[#e6c678] hover:bg-[#2b2d31] flex items-center justify-center transition-colors cursor-pointer"
          title="Configurações de Áudio e Stream"
        >
          <Settings className="w-5 h-5" />
        </button>
      </div>

      {/* Channels & User Column */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Server Header */}
        <div className="h-12 px-4 border-b border-black/35 flex items-center justify-between gap-2 shrink-0 bg-[#1e1f22]">
          <div className="min-w-0">
            <h2 className="font-display text-sm font-semibold text-[#f2ece1] truncate">
              Guilda Durin
            </h2>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {liveBroadcastersCount > 0 && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#da373c] text-[10px] font-bold text-white uppercase">
                <Radio className="w-2.5 h-2.5" />
                {liveBroadcastersCount}
              </span>
            )}
            <span
              className="text-[11px] text-[#949ba4] font-mono tabular-nums"
              title="Membros nas calls"
            >
              {activeParticipants.length}
            </span>
          </div>
        </div>

        {/* Scrollable Channel Tree */}
        <div className="flex-1 overflow-y-auto px-2 py-3 space-y-4">
          {/* CANAIS DE TEXTO */}
          <div>
            <button
              type="button"
              onClick={() => setTextCatOpen((p) => !p)}
              className="w-full px-1.5 py-1 flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-[#949ba4] hover:text-[#dbdee1] cursor-pointer"
            >
              {textCatOpen ? (
                <ChevronDown className="w-3 h-3" />
              ) : (
                <ChevronRight className="w-3 h-3" />
              )}
              Canais de Texto
            </button>
            {textCatOpen && (
              <div className="mt-1 space-y-0.5">
                {TEXT_CHANNELS.map((ch) => {
                  const active = selectedChannel === ch.id;
                  return (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => {
                        setSelectedChannel(ch.id);
                        setMobileSidebarOpen(false);
                      }}
                      className={`w-full px-2 py-1.5 rounded flex items-center gap-2 text-sm transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#35373c] text-[#f2ece1] font-medium'
                          : 'text-[#949ba4] hover:bg-[#2b2d31] hover:text-[#dbdee1]'
                      }`}
                    >
                      <Hash className="w-4 h-4 shrink-0 text-[#80848e]" />
                      <span className="truncate">{ch.name}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* CANAIS DE VOZ */}
          <div>
            <button
              type="button"
              onClick={() => setVoiceCatOpen((p) => !p)}
              className="w-full px-1.5 py-1 flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-[#949ba4] hover:text-[#dbdee1] cursor-pointer"
            >
              {voiceCatOpen ? (
                <ChevronDown className="w-3 h-3" />
              ) : (
                <ChevronRight className="w-3 h-3" />
              )}
              Canais de Voz e Stream
            </button>
            {voiceCatOpen && (
              <div className="mt-1 space-y-1">
                {VOICE_ROOMS.map((room) => {
                  const members = participantsByRoom[room.id];
                  const active = selectedChannel === room.id;
                  const joined = joinedRoomId === room.id;
                  const hasLive = members.some((m) => m.streaming);
                  return (
                    <div key={room.id} className="space-y-0.5">
                      <button
                        type="button"
                        onClick={() => handleJoinRoom(room.id)}
                        className={`w-full px-2 py-1.5 rounded flex items-center justify-between gap-2 text-sm transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#35373c] text-[#f2ece1] font-medium'
                            : 'text-[#949ba4] hover:bg-[#2b2d31] hover:text-[#dbdee1]'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          {room.kind === 'stage' ? (
                            <Radio
                              className={`w-4 h-4 shrink-0 ${
                                joined ? 'text-[#23a55a]' : 'text-[#80848e]'
                              }`}
                            />
                          ) : (
                            <Volume2
                              className={`w-4 h-4 shrink-0 ${
                                joined ? 'text-[#23a55a]' : 'text-[#80848e]'
                              }`}
                            />
                          )}
                          <span className="truncate">{room.name}</span>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {hasLive && (
                            <span className="px-1 py-0.5 rounded bg-[#da373c] text-[9px] font-bold text-white leading-none">
                              LIVE
                            </span>
                          )}
                          {members.length > 0 && (
                            <span className="text-[11px] font-mono text-[#949ba4] tabular-nums">
                              {members.length}/{room.maxSlots}
                            </span>
                          )}
                        </div>
                      </button>

                      {/* Nested connected users under voice channel */}
                      {members.length > 0 && (
                        <div className="pl-6 pr-1 space-y-0.5">
                          {members.map((p) => {
                            const isSelf = p.uid === user?.uid;
                            const isSpeakingNow = isSelf
                              ? rtc.speaking && !rtc.muted
                              : Boolean(rtc.remoteSpeakingMap[p.uid]);
                            return (
                              <div
                                key={p.id}
                                onClick={() => {
                                  if (p.streaming) handleWatchStream(p);
                                }}
                                className={`px-1.5 py-1 rounded flex items-center justify-between gap-2 text-xs transition-colors ${
                                  p.streaming ? 'cursor-pointer hover:bg-[#2b2d31]' : ''
                                }`}
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  {renderAvatar(
                                    p.familyName || p.displayName,
                                    p.avatarUrl,
                                    'w-6 h-6',
                                    isSpeakingNow
                                      ? 'ring-2 ring-[#23a55a]'
                                      : 'ring-1 ring-white/10'
                                  )}
                                  <span
                                    className={`truncate ${
                                      isSpeakingNow ? 'text-[#f2ece1] font-medium' : 'text-[#b5bac1]'
                                    }`}
                                  >
                                    {p.familyName || p.displayName}
                                  </span>
                                </div>
                                <div className="flex items-center gap-1 shrink-0">
                                  {p.handRaised && (
                                    <Hand className="w-3 h-3 text-[#e6c678]" />
                                  )}
                                  {p.deafened ? (
                                    <HeadphoneOff className="w-3 h-3 text-[#f23f42]" />
                                  ) : p.muted ? (
                                    <MicOff className="w-3 h-3 text-[#949ba4]" />
                                  ) : null}
                                  {p.streaming && (
                                    <span className="px-1 py-0.5 rounded bg-[#da373c] text-[9px] font-bold text-white leading-none">
                                      AO VIVO
                                    </span>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Voice Connection Status Panel (shown when in a call) */}
        {joinedRoomDef && (
          <div className="px-2.5 py-2 bg-[#16171a] border-t border-white/6 space-y-2 shrink-0">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#23a55a]">
                  <Wifi className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">Voz conectada</span>
                </div>
                <p className="text-[11px] text-[#949ba4] truncate">
                  {joinedRoomDef.name}
                  {rtc.relayServing ? ' · Relay' : rtc.hasTurnServer ? ' · TURN' : ' · P2P'}
                </p>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    rtc.localScreenStream ? void rtc.stopScreenShare() : handleOpenStreamModal()
                  }
                  className={`p-1.5 rounded cursor-pointer transition-colors ${
                    rtc.localScreenStream
                      ? 'bg-[#23a55a]/20 text-[#23a55a]'
                      : 'text-[#b5bac1] hover:bg-[#2b2d31] hover:text-[#f2ece1]'
                  }`}
                  title={rtc.localScreenStream ? 'Parar transmissão' : 'Transmitir tela'}
                >
                  {rtc.localScreenStream ? (
                    <MonitorOff className="w-4 h-4" />
                  ) : (
                    <MonitorUp className="w-4 h-4" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleLeaveCall}
                  className="p-1.5 rounded text-[#b5bac1] hover:bg-[#da373c]/20 hover:text-[#f23f42] cursor-pointer transition-colors"
                  title="Desconectar"
                >
                  <PhoneOff className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        )}

        {/* User Panel (Discord bottom bar) */}
        <div className="h-[54px] px-2.5 bg-[#121316] border-t border-black/40 flex items-center justify-between gap-2 shrink-0">
          {user ? (
            <>
              <div className="flex items-center gap-2 min-w-0">
                <div className="relative shrink-0">
                  {renderAvatar(effectiveFamily, effectiveAvatarRef, 'w-8 h-8')}
                  <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-[#23a55a] border-2 border-[#121316]" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[#f2ece1] truncate leading-tight">
                    {effectiveFamily}
                  </p>
                  <p className="text-[10px] text-[#949ba4] truncate leading-tight">
                    {rtc.localScreenStream
                      ? 'Transmitindo'
                      : joinedRoomDef
                        ? joinedRoomDef.name
                        : 'Online'}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  onClick={rtc.toggleMute}
                  className={`p-1.5 rounded cursor-pointer transition-colors ${
                    rtc.muted
                      ? 'text-[#f23f42] hover:bg-[#2b2d31]'
                      : 'text-[#b5bac1] hover:bg-[#2b2d31] hover:text-[#f2ece1]'
                  }`}
                  title={rtc.muted ? 'Ativar microfone' : 'Silenciar microfone'}
                >
                  {rtc.muted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                </button>
                <button
                  type="button"
                  onClick={rtc.toggleDeafen}
                  className={`p-1.5 rounded cursor-pointer transition-colors ${
                    rtc.deafened
                      ? 'text-[#f23f42] hover:bg-[#2b2d31]'
                      : 'text-[#b5bac1] hover:bg-[#2b2d31] hover:text-[#f2ece1]'
                  }`}
                  title={rtc.deafened ? 'Ativar áudio' : 'Ensurdecer'}
                >
                  {rtc.deafened ? (
                    <HeadphoneOff className="w-4 h-4" />
                  ) : (
                    <Headphones className="w-4 h-4" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSettingsModalMode('audio');
                    setSettingsModalOpen(true);
                  }}
                  className="p-1.5 rounded text-[#b5bac1] hover:bg-[#2b2d31] hover:text-[#e6c678] cursor-pointer transition-colors"
                  title="Configurações"
                >
                  <Settings className="w-4 h-4" />
                </button>
              </div>
            </>
          ) : (
            <button
              type="button"
              disabled={signingIn}
              onClick={() => void signInWithGoogle()}
              className="w-full py-1.5 px-3 rounded bg-[#c9a14a] text-[#090807] text-xs font-semibold flex items-center justify-center gap-1.5 hover:bg-[#e6c678] cursor-pointer"
            >
              {signingIn ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <LogIn className="w-3.5 h-3.5" />
              )}
              Entrar com Google
            </button>
          )}
        </div>
      </div>
    </div>
  );

  const renderChatPanel = (compact = false) => (
    <div
      className={`flex flex-col h-full bg-[#1a1b1f] ${
        compact ? 'w-[300px] border-l border-white/8 shrink-0' : 'flex-1 min-w-0'
      }`}
    >
      {compact && (
        <div className="h-11 px-3.5 border-b border-white/8 flex items-center justify-between shrink-0 bg-[#1e1f22]">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#f2ece1]">
            <MessageSquare className="w-3.5 h-3.5 text-[#e6c678]" />
            Chat · {viewedRoomDef?.name ?? viewedTextDef?.name}
          </div>
          <button
            type="button"
            onClick={() => setRightPanel('none')}
            className="p-1 text-[#949ba4] hover:text-[#f2ece1] cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3">
        {!user?.emailVerified ? (
          <div className="h-full flex flex-col items-center justify-center text-center gap-3 p-4">
            <MessageSquare className="w-8 h-8 text-[#c9a14a]/60" />
            <p className="text-sm text-[#cfc6b6]">
              Entre com sua conta Google para conversar em tempo real neste canal.
            </p>
            <button
              type="button"
              onClick={() => void signInWithGoogle()}
              className="px-4 py-2 rounded bg-[#c9a14a] text-[#090807] text-xs font-semibold hover:bg-[#e6c678] cursor-pointer"
            >
              Entrar agora
            </button>
          </div>
        ) : messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center gap-2 text-[#80848e] p-4">
            <Hash className="w-8 h-8 text-[#c9a14a]/50" />
            <p className="text-sm font-medium text-[#dbdee1]">
              Bem-vindo a #{viewedRoomDef?.name ?? viewedTextDef?.name}
            </p>
            <p className="text-xs max-w-xs">
              Envie a primeira mensagem para organizar a call, builds ou transmissões.
            </p>
          </div>
        ) : (
          messages.map((m) => {
            const canDelete = isAdmin || (user && m.authorUid === user.uid);
            const isLeader = isLeadershipRank(m.authorRank);
            return (
              <div
                key={m.id}
                className="group flex items-start gap-2.5 hover:bg-white/[0.03] -mx-2 px-2 py-1 rounded"
              >
                {renderAvatar(m.authorFamily || m.authorName, m.authorAvatar, 'w-8 h-8 mt-0.5')}
                <div className="flex-1 min-w-0">
                  <div className="flex items-baseline gap-2 flex-wrap">
                    <span
                      className={`text-xs font-semibold ${
                        isLeader ? 'text-[#e6c678]' : 'text-[#f2ece1]'
                      }`}
                    >
                      {m.authorFamily || m.authorName}
                    </span>
                    <span className="text-[10px] text-[#80848e]">
                      {formatMessageTime(m.createdAt)}
                    </span>
                  </div>
                  <p className="text-[13px] text-[#dbdee1] break-words leading-relaxed">
                    {m.text}
                  </p>
                </div>
                {canDelete && (
                  <button
                    type="button"
                    onClick={() => void handleDeleteMessage(m.id)}
                    className="opacity-0 group-hover:opacity-100 p-1 text-[#80848e] hover:text-[#f23f42] transition-opacity cursor-pointer"
                    title="Excluir mensagem"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            );
          })
        )}
        <div ref={chatEndRef} />
      </div>

      {/* Composer */}
      {user?.emailVerified && (
        <div className="p-3 border-t border-white/8 relative shrink-0">
          {emojiOpen && (
            <div className="absolute bottom-16 left-3 right-3 p-2 rounded-lg bg-[#111214] border border-white/12 shadow-xl flex flex-wrap gap-1.5 z-20">
              {CHAT_EMOTICONS.map((em) => (
                <button
                  key={em.code}
                  type="button"
                  onClick={() => {
                    setChatInput((prev) => `${prev}${em.code}`.slice(0, 500));
                    setEmojiOpen(false);
                  }}
                  title={em.label}
                  className="w-8 h-8 rounded hover:bg-[#2b2d31] text-base flex items-center justify-center cursor-pointer"
                >
                  {em.code}
                </button>
              ))}
            </div>
          )}
          <form onSubmit={(e) => void handleSendMessage(e)} className="flex items-center gap-2">
            <div className="flex-1 flex items-center bg-[#2b2d31] rounded-md px-2.5">
              <button
                type="button"
                onClick={() => setEmojiOpen((p) => !p)}
                className="p-1.5 text-[#949ba4] hover:text-[#e6c678] cursor-pointer"
                title="Emoticons"
              >
                <Smile className="w-4 h-4" />
              </button>
              <input
                type="text"
                maxLength={500}
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder={`Conversar em #${viewedRoomDef?.name ?? viewedTextDef?.name}`}
                className="flex-1 bg-transparent py-2 px-1.5 text-xs text-[#f2ece1] placeholder-[#80848e] outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={sendingMsg || !chatInput.trim()}
              className="p-2 rounded-md bg-[#c9a14a] text-[#090807] hover:bg-[#e6c678] disabled:opacity-40 cursor-pointer"
              title="Enviar"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </div>
      )}
    </div>
  );

  return (
    <section className="w-full h-[calc(100vh-4rem)] min-h-[600px] bg-[#0d0e11] border-t border-[#c9a14a]/15 flex relative overflow-hidden">
      {/* Hidden audio elements for voice call peers */}
      {Object.entries(rtc.remoteVoiceStreams).map(([peerUid, stream]) => (
        <RemoteVoiceAudio
          key={peerUid}
          stream={stream}
          muted={rtc.deafened}
          outputDeviceId={audioSettings.outputDeviceId}
        />
      ))}

      {/* Desktop Left Sidebar */}
      <aside className="hidden md:block w-[308px] shrink-0 border-r border-black/40 h-full">
        {renderSidebarContent()}
      </aside>

      {/* Mobile Sidebar Drawer */}
      {mobileSidebarOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/70 md:hidden flex"
          onClick={() => setMobileSidebarOpen(false)}
        >
          <div
            className="w-[308px] max-w-[88vw] h-full shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {renderSidebarContent()}
          </div>
        </div>
      )}

      {/* Main Content Stage */}
      <div className="flex-1 flex flex-col min-w-0 h-full bg-[#0e0f12] relative">
        {/* Top Channel Header */}
        <header className="h-12 px-3.5 md:px-4 border-b border-white/8 bg-[#151619] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              className="md:hidden p-1.5 rounded text-[#b5bac1] hover:bg-[#2b2d31] cursor-pointer"
              aria-label="Abrir canais"
            >
              <Menu className="w-4 h-4" />
            </button>
            {viewedRoomDef ? (
              viewedRoomDef.kind === 'stage' ? (
                <Radio className="w-4 h-4 text-[#e6c678] shrink-0" />
              ) : (
                <Volume2 className="w-4 h-4 text-[#e6c678] shrink-0" />
              )
            ) : (
              <Hash className="w-4 h-4 text-[#e6c678] shrink-0" />
            )}
            <div className="min-w-0">
              <h1 className="text-sm font-semibold text-[#f2ece1] truncate leading-tight">
                {viewedRoomDef ? viewedRoomDef.name : viewedTextDef?.name}
              </h1>
              <p className="hidden sm:block text-[11px] text-[#80848e] truncate leading-tight">
                {viewedRoomDef ? viewedRoomDef.subtitle : viewedTextDef?.topic}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {viewedRoomDef && focusedBroadcasterUid && (
              <button
                type="button"
                onClick={() => setFocusedBroadcasterUid(null)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-[#2b2d31] text-xs text-[#dbdee1] hover:bg-[#35373c] cursor-pointer"
                title="Voltar para Grade"
              >
                <Grid2x2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Grade</span>
              </button>
            )}
            {viewedRoomDef && (
              <>
                <button
                  type="button"
                  onClick={() => setRightPanel((p) => (p === 'chat' ? 'none' : 'chat'))}
                  className={`p-1.5 rounded cursor-pointer transition-colors ${
                    rightPanel === 'chat'
                      ? 'bg-[#c9a14a]/20 text-[#e6c678]'
                      : 'text-[#b5bac1] hover:bg-[#2b2d31] hover:text-[#f2ece1]'
                  }`}
                  title="Mostrar / ocultar chat"
                >
                  <MessageSquare className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setRightPanel((p) => (p === 'members' ? 'none' : 'members'))}
                  className={`p-1.5 rounded cursor-pointer transition-colors ${
                    rightPanel === 'members'
                      ? 'bg-[#c9a14a]/20 text-[#e6c678]'
                      : 'text-[#b5bac1] hover:bg-[#2b2d31] hover:text-[#f2ece1]'
                  }`}
                  title="Mostrar / ocultar membros"
                >
                  <Users className="w-4 h-4" />
                </button>
              </>
            )}
          </div>
        </header>

        {/* Notice banner */}
        {notice && (
          <div
            className={`px-4 py-2 text-xs flex items-center justify-between gap-3 shrink-0 ${
              notice.type === 'ok'
                ? 'bg-[#23a55a]/15 text-[#7de5a4] border-b border-[#23a55a]/30'
                : 'bg-[#da373c]/18 text-[#ff9ea0] border-b border-[#da373c]/35'
            }`}
          >
            <span>{notice.text}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="opacity-70 hover:opacity-100 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Stage + Right Panel Split */}
        <div className="flex-1 flex min-h-0 overflow-hidden">
          {!viewedRoomDef ? (
            renderChatPanel(false)
          ) : (
            <div className="flex-1 flex flex-col min-w-0 min-h-0 relative">
              {/* Stage Canvas */}
              <div
                ref={stageContainerRef}
                className="flex-1 overflow-y-auto p-3.5 md:p-5 flex flex-col gap-4 bg-[#0b0c0f]"
              >
                {focusedBroadcasterUid ? (
                  /* FOCUSED THEATER STREAM VIEW */
                  <>
                    <div className="relative flex-1 min-h-[340px] bg-black rounded-xl overflow-hidden border border-[#c9a14a]/25 flex items-center justify-center group">
                      {isWatchingSelf ? (
                        <VideoTrackView
                          stream={rtc.localScreenStream}
                          muted
                          videoRefExternal={stageVideoRef}
                          onResolution={(w, h) => setLiveResolution({ w, h })}
                          className="w-full h-full object-contain bg-black"
                        />
                      ) : focusedRemoteState?.mode === 'webrtc' &&
                        focusedRemoteState?.state === 'connected' &&
                        focusedRemoteState.stream ? (
                        <VideoTrackView
                          stream={focusedRemoteState.stream}
                          muted={streamMuted || rtc.deafened}
                          volume={streamVolume}
                          videoRefExternal={stageVideoRef}
                          onResolution={(w, h) => setLiveResolution({ w, h })}
                          className="w-full h-full object-contain bg-black"
                        />
                      ) : focusedRemoteState?.mode === 'relay' &&
                        focusedRemoteState.relayFrame ? (
                        <img
                          src={focusedRemoteState.relayFrame}
                          alt="Transmissão ao vivo"
                          className="w-full h-full object-contain bg-black"
                        />
                      ) : (
                        <div className="flex flex-col items-center gap-3 text-center px-6">
                          <Loader2 className="w-9 h-9 text-[#e6c678] animate-spin" />
                          <div>
                            <p className="text-sm font-semibold text-[#f2ece1]">
                              {focusedRemoteState?.mode === 'relay'
                                ? `Recebendo imagem de ${focusedParticipant?.familyName || 'jogador'} via ${
                                    focusedRemoteState.relaySource === 'cloud'
                                      ? 'Relay Nuvem'
                                      : 'Relay HD'
                                  }...`
                                : `Conectando à transmissão de ${focusedParticipant?.familyName || 'jogador'}...`}
                            </p>
                            <p className="text-xs text-[#949ba4] mt-1">
                              {focusedRemoteState?.mode === 'relay'
                                ? 'Rede diferente detectada. Ativando retransmissão em nuvem compatível com qualquer rede (aguarde alguns segundos).'
                                : 'Tentando conexão direta em HD. Se a rede for restrita, o relay em nuvem ativa automaticamente.'}
                            </p>
                          </div>
                          {focusedParticipant && (
                            <button
                              type="button"
                              onClick={() => handleWatchStream(focusedParticipant)}
                              className="px-3.5 py-1.5 rounded bg-[#c9a14a] text-[#090807] text-xs font-semibold cursor-pointer"
                            >
                              Tentar novamente
                            </button>
                          )}
                        </div>
                      )}

                      {/* Top Stream Overlay */}
                      <div className="absolute top-3 left-3 right-3 flex items-center justify-between gap-2 pointer-events-none">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#da373c] text-[10px] font-bold text-white uppercase tracking-wide">
                            <Radio className="w-3 h-3" />
                            AO VIVO
                          </span>
                          <span className="px-2 py-0.5 rounded bg-black/70 text-[11px] font-medium text-[#f2ece1] backdrop-blur-sm">
                            {isWatchingSelf
                              ? 'Sua transmissão'
                              : focusedParticipant?.familyName || 'Transmissão'}
                          </span>
                          {(isWatchingSelf
                            ? rtc.localScreenQuality
                            : focusedParticipant?.streamQuality) && (
                            <span className="px-2 py-0.5 rounded bg-black/70 text-[10px] font-mono text-[#e6c678] backdrop-blur-sm">
                              {isWatchingSelf
                                ? rtc.localScreenQuality
                                : focusedParticipant?.streamQuality}
                            </span>
                          )}
                          <span className="px-2 py-0.5 rounded bg-black/70 text-[10px] font-mono text-[#b5bac1] backdrop-blur-sm">
                            {isWatchingSelf
                              ? rtc.relayServing
                                ? 'HD + Relay'
                                : 'Direto (HD)'
                              : focusedRemoteState?.mode === 'relay'
                                ? focusedRemoteState.relaySource === 'cloud'
                                  ? 'Relay Nuvem (outra rede)'
                                  : 'Relay HD (HTTPS)'
                                : 'Direto (HD)'}
                          </span>
                          {(focusedRemoteState?.mode === 'relay' &&
                            focusedRemoteState.relayWidth > 0) ||
                          liveResolution ? (
                            <span className="px-2 py-0.5 rounded bg-black/70 text-[10px] font-mono text-[#7de5a4] backdrop-blur-sm tabular-nums">
                              {focusedRemoteState?.mode === 'relay' &&
                              focusedRemoteState.relayWidth > 0
                                ? `${focusedRemoteState.relayWidth}×${focusedRemoteState.relayHeight}`
                                : liveResolution
                                  ? `${liveResolution.w}×${liveResolution.h}`
                                  : ''}
                            </span>
                          ) : null}
                        </div>
                      </div>

                      {/* Bottom Stream Control Bar */}
                      <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between gap-2 bg-black/72 backdrop-blur-sm rounded-lg px-3 py-2 border border-white/10 opacity-95 md:opacity-0 md:group-hover:opacity-100 transition-opacity">
                        <div className="flex items-center gap-2">
                          {!isWatchingSelf && (
                            <>
                              <button
                                type="button"
                                onClick={() => setStreamMuted((p) => !p)}
                                className="p-1.5 text-[#f2ece1] hover:text-[#e6c678] cursor-pointer"
                                title={streamMuted ? 'Ativar som da transmissão' : 'Silenciar transmissão'}
                              >
                                {streamMuted ? (
                                  <VolumeX className="w-4 h-4" />
                                ) : (
                                  <Volume2 className="w-4 h-4" />
                                )}
                              </button>
                              <input
                                type="range"
                                min={0}
                                max={1}
                                step={0.05}
                                value={streamMuted ? 0 : streamVolume}
                                onChange={(e) => {
                                  const v = Number(e.target.value);
                                  setStreamVolume(v);
                                  if (v > 0 && streamMuted) setStreamMuted(false);
                                }}
                                className="w-20 accent-[#c9a14a] cursor-pointer"
                              />
                            </>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5">
                          {!isWatchingSelf && (
                            <button
                              type="button"
                              onClick={() => {
                                if (focusedBroadcasterUid) {
                                  rtc.stopWatchingStream(focusedBroadcasterUid);
                                }
                                setFocusedBroadcasterUid(null);
                              }}
                              className="px-2.5 py-1 rounded bg-[#da373c]/85 hover:bg-[#da373c] text-[11px] font-medium text-white cursor-pointer"
                            >
                              Parar de assistir
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={handleTogglePiP}
                            className="p-1.5 text-[#f2ece1] hover:text-[#e6c678] cursor-pointer"
                            title="Picture-in-Picture"
                          >
                            <PictureInPicture2 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={handleToggleFullscreen}
                            className="p-1.5 text-[#f2ece1] hover:text-[#e6c678] cursor-pointer"
                            title="Tela cheia"
                          >
                            <Maximize2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Filmstrip below Theater */}
                    {viewedRoomParticipants.length > 0 && (
                      <div className="flex items-center gap-2.5 overflow-x-auto pb-1 shrink-0">
                        {viewedRoomParticipants.map((p) => {
                          const isSelf = p.uid === user?.uid;
                          const selected = focusedBroadcasterUid === p.uid;
                          return (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => {
                                if (p.streaming) handleWatchStream(p);
                              }}
                              className={`w-[152px] h-[86px] rounded-lg border bg-[#16171b] shrink-0 p-2 flex flex-col items-center justify-center gap-1.5 relative transition-colors ${
                                selected
                                  ? 'border-[#e6c678] ring-1 ring-[#e6c678]/60'
                                  : 'border-white/10 hover:border-white/25'
                              } ${p.streaming ? 'cursor-pointer' : 'cursor-default'}`}
                            >
                              {renderAvatar(
                                p.familyName || p.displayName,
                                p.avatarUrl,
                                'w-10 h-10',
                                (isSelf ? rtc.speaking : rtc.remoteSpeakingMap[p.uid])
                                  ? 'ring-2 ring-[#23a55a]'
                                  : ''
                              )}
                              <span className="text-[11px] text-[#f2ece1] truncate max-w-full">
                                {p.familyName || p.displayName}
                              </span>
                              {p.streaming && (
                                <span className="absolute top-1.5 right-1.5 px-1 py-0.5 rounded bg-[#da373c] text-[8px] font-bold text-white uppercase">
                                  AO VIVO
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </>
                ) : viewedRoomParticipants.length === 0 ? (
                  /* EMPTY VOICE ROOM */
                  <div className="flex-1 flex flex-col items-center justify-center text-center gap-4 px-6">
                    <div className="w-16 h-16 rounded-full bg-[#1a1b1f] border border-[#c9a14a]/30 flex items-center justify-center">
                      {viewedRoomDef.kind === 'stage' ? (
                        <Radio className="w-7 h-7 text-[#e6c678]" />
                      ) : (
                        <Volume2 className="w-7 h-7 text-[#e6c678]" />
                      )}
                    </div>
                    <div className="space-y-1.5 max-w-md">
                      <h2 className="font-display text-xl font-semibold text-[#f2ece1]">
                        {viewedRoomDef.name}
                      </h2>
                      <p className="text-sm text-[#949ba4]">
                        {viewedRoomDef.subtitle}. Entre na call para conversar e transmitir sua tela
                        em tempo real para a guilda.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center justify-center gap-3">
                      <button
                        type="button"
                        onClick={() => handleJoinRoom(viewedRoomDef.id)}
                        className="inline-flex items-center gap-2 px-5 py-2.5 rounded-md bg-[#23a55a] hover:bg-[#1f9450] text-white text-sm font-semibold cursor-pointer transition-colors"
                      >
                        <Volume2 className="w-4 h-4" />
                        Entrar na Call
                      </button>
                      <button
                        type="button"
                        onClick={handleOpenStreamModal}
                        className="inline-flex items-center gap-2 px-5 py-2.5 rounded-md bg-[#c9a14a] hover:bg-[#e6c678] text-[#090807] text-sm font-semibold cursor-pointer transition-colors"
                      >
                        <MonitorUp className="w-4 h-4" />
                        Transmitir Tela
                      </button>
                    </div>
                  </div>
                ) : (
                  /* DISCORD-STYLE PARTICIPANT GRID */
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 auto-rows-[210px]">
                    {viewedRoomParticipants.map((p) => {
                      const isSelf = p.uid === user?.uid;
                      const isSpeakingNow = isSelf
                        ? rtc.speaking && !rtc.muted
                        : Boolean(rtc.remoteSpeakingMap[p.uid]);
                      const camStream = isSelf
                        ? rtc.localCameraStream
                        : rtc.remoteCameraStreams[p.uid] ?? null;
                      const watched = rtc.watchedStreams[p.uid];
                      const showSelfScreen = isSelf && rtc.localScreenStream;

                      return (
                        <div
                          key={p.id}
                          className={`relative rounded-xl overflow-hidden bg-[#18191d] border flex flex-col items-center justify-center transition-all group ${
                            isSpeakingNow
                              ? 'border-[#23a55a] ring-2 ring-[#23a55a]/60'
                              : 'border-white/8 hover:border-[#c9a14a]/40'
                          }`}
                        >
                          {showSelfScreen ? (
                            <VideoTrackView
                              stream={rtc.localScreenStream}
                              muted
                              className="w-full h-full object-cover bg-black"
                            />
                          ) : watched?.state === 'connected' && watched.stream ? (
                            <VideoTrackView
                              stream={watched.stream}
                              muted
                              className="w-full h-full object-cover bg-black"
                            />
                          ) : watched?.mode === 'relay' && watched.relayFrame ? (
                            <img
                              src={watched.relayFrame}
                              alt={`Tela de ${p.familyName}`}
                              className="w-full h-full object-cover bg-black"
                            />
                          ) : camStream ? (
                            <VideoTrackView
                              stream={camStream}
                              muted={isSelf || rtc.deafened}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="flex flex-col items-center gap-2.5">
                              {renderAvatar(
                                p.familyName || p.displayName,
                                p.avatarUrl,
                                'w-20 h-20 text-xl',
                                isSpeakingNow
                                  ? 'ring-4 ring-[#23a55a]'
                                  : 'ring-2 ring-[#c9a14a]/35'
                              )}
                              <div className="text-center">
                                <p className="text-sm font-semibold text-[#f2ece1]">
                                  {p.familyName || p.displayName}
                                </p>
                                <p className="text-[11px] text-[#949ba4]">{p.rank}</p>
                              </div>
                            </div>
                          )}

                          {/* Stream badge + Watch CTA */}
                          {p.streaming && (
                            <>
                              <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5">
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#da373c] text-[10px] font-bold text-white uppercase shadow">
                                  <Radio className="w-2.5 h-2.5" />
                                  AO VIVO
                                </span>
                                {p.streamQuality && (
                                  <span className="px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-mono text-[#e6c678]">
                                    {p.streamQuality}
                                  </span>
                                )}
                              </div>
                              <div className="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                                <button
                                  type="button"
                                  onClick={() => handleWatchStream(p)}
                                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-[#c9a14a] hover:bg-[#e6c678] text-[#090807] text-xs font-semibold shadow-lg cursor-pointer"
                                >
                                  <ExternalLink className="w-3.5 h-3.5" />
                                  {isSelf ? 'Ver sua transmissão' : 'Assistir transmissão'}
                                </button>
                              </div>
                            </>
                          )}

                          {/* Bottom participant name pill */}
                          <div className="absolute bottom-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2 pointer-events-none">
                            <span className="px-2 py-0.5 rounded bg-black/70 text-[11px] font-medium text-[#f2ece1] truncate backdrop-blur-sm">
                              {p.familyName || p.displayName}
                              {isSelf ? ' (você)' : ''}
                            </span>
                            <div className="flex items-center gap-1">
                              {p.handRaised && (
                                <span className="p-1 rounded bg-[#e6c678] text-[#090807]">
                                  <Hand className="w-3 h-3" />
                                </span>
                              )}
                              {p.deafened ? (
                                <span className="p-1 rounded bg-black/75 text-[#f23f42]">
                                  <HeadphoneOff className="w-3 h-3" />
                                </span>
                              ) : p.muted ? (
                                <span className="p-1 rounded bg-black/75 text-[#f23f42]">
                                  <MicOff className="w-3 h-3" />
                                </span>
                              ) : null}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Bottom Discord Voice Control Dock */}
              <div className="h-[68px] px-4 bg-[#121316] border-t border-white/8 flex items-center justify-center gap-2.5 md:gap-3 shrink-0">
                {!isInViewedRoom ? (
                  <button
                    type="button"
                    onClick={() => handleJoinRoom(viewedRoomDef.id)}
                    className="inline-flex items-center gap-2 px-6 py-2.5 rounded-full bg-[#23a55a] hover:bg-[#1f9450] text-white text-sm font-semibold cursor-pointer transition-colors"
                  >
                    <Volume2 className="w-4 h-4" />
                    Entrar em {viewedRoomDef.name}
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={rtc.toggleMute}
                      className={`w-11 h-11 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                        rtc.muted
                          ? 'bg-[#da373c] text-white hover:bg-[#c53035]'
                          : 'bg-[#2b2d31] text-[#f2ece1] hover:bg-[#3a3d44]'
                      }`}
                      title={
                        rtc.micAvailable
                          ? rtc.muted
                            ? 'Ativar microfone'
                            : 'Silenciar microfone'
                          : 'Microfone não disponível'
                      }
                    >
                      {rtc.muted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
                    </button>

                    <button
                      type="button"
                      onClick={rtc.toggleDeafen}
                      className={`w-11 h-11 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                        rtc.deafened
                          ? 'bg-[#da373c] text-white hover:bg-[#c53035]'
                          : 'bg-[#2b2d31] text-[#f2ece1] hover:bg-[#3a3d44]'
                      }`}
                      title={rtc.deafened ? 'Ativar áudio' : 'Ensurdecer'}
                    >
                      {rtc.deafened ? (
                        <HeadphoneOff className="w-5 h-5" />
                      ) : (
                        <Headphones className="w-5 h-5" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => void rtc.toggleCamera()}
                      className={`w-11 h-11 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                        rtc.cameraOn
                          ? 'bg-[#23a55a] text-white hover:bg-[#1f9450]'
                          : 'bg-[#2b2d31] text-[#f2ece1] hover:bg-[#3a3d44]'
                      }`}
                      title={rtc.cameraOn ? 'Desligar câmera' : 'Ligar câmera'}
                    >
                      {rtc.cameraOn ? (
                        <Video className="w-5 h-5" />
                      ) : (
                        <VideoOff className="w-5 h-5" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        rtc.localScreenStream
                          ? void rtc.stopScreenShare()
                          : handleOpenStreamModal()
                      }
                      className={`h-11 px-4 rounded-full inline-flex items-center gap-2 text-xs font-semibold transition-colors cursor-pointer ${
                        rtc.localScreenStream
                          ? 'bg-[#23a55a] text-white hover:bg-[#1f9450]'
                          : 'bg-[#c9a14a] text-[#090807] hover:bg-[#e6c678]'
                      }`}
                      title={
                        rtc.localScreenStream ? 'Parar transmissão' : 'Compartilhar tela'
                      }
                    >
                      {rtc.localScreenStream ? (
                        <>
                          <MonitorOff className="w-4 h-4" />
                          <span className="hidden sm:inline">Parar Live</span>
                        </>
                      ) : (
                        <>
                          <MonitorUp className="w-4 h-4" />
                          <span className="hidden sm:inline">Transmitir Tela</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={rtc.toggleHandRaised}
                      className={`w-11 h-11 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                        rtc.handRaised
                          ? 'bg-[#e6c678] text-[#090807]'
                          : 'bg-[#2b2d31] text-[#f2ece1] hover:bg-[#3a3d44]'
                      }`}
                      title={rtc.handRaised ? 'Abaixar mão' : 'Levantar mão'}
                    >
                      <Hand className="w-5 h-5" />
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setSettingsModalMode('stream');
                        setSettingsModalOpen(true);
                      }}
                      className="hidden sm:flex w-11 h-11 rounded-full bg-[#2b2d31] text-[#f2ece1] hover:bg-[#3a3d44] items-center justify-center cursor-pointer"
                      title="Qualidade da transmissão e áudio"
                    >
                      <Settings className="w-5 h-5" />
                    </button>

                    <button
                      type="button"
                      onClick={handleLeaveCall}
                      className="w-11 h-11 rounded-full bg-[#da373c] hover:bg-[#b82c30] text-white flex items-center justify-center transition-colors cursor-pointer"
                      title="Desconectar da call"
                    >
                      <PhoneOff className="w-5 h-5" />
                    </button>
                  </>
                )}
              </div>
            </div>
          )}

          {/* Right Panel: Chat or Members (visible inside voice rooms) */}
          {viewedRoomDef && rightPanel === 'chat' && (
            <div className="hidden lg:block h-full">{renderChatPanel(true)}</div>
          )}
          {viewedRoomDef && rightPanel === 'members' && (
            <aside className="hidden lg:flex w-[250px] border-l border-white/8 bg-[#1a1b1f] flex-col shrink-0 h-full">
              <div className="h-11 px-3.5 border-b border-white/8 flex items-center justify-between bg-[#1e1f22]">
                <span className="text-xs font-semibold text-[#f2ece1]">
                  Na sala ({viewedRoomParticipants.length})
                </span>
                <button
                  type="button"
                  onClick={() => setRightPanel('none')}
                  className="p-1 text-[#949ba4] hover:text-[#f2ece1] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto p-3 space-y-4">
                {viewedRoomParticipants.some((p) => p.streaming) && (
                  <div className="space-y-1.5">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-[#e6c678]">
                      Transmitindo —{' '}
                      {viewedRoomParticipants.filter((p) => p.streaming).length}
                    </p>
                    {viewedRoomParticipants
                      .filter((p) => p.streaming)
                      .map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => handleWatchStream(p)}
                          className="w-full flex items-center gap-2 p-1.5 rounded hover:bg-[#2b2d31] text-left cursor-pointer"
                        >
                          {renderAvatar(p.familyName, p.avatarUrl, 'w-7 h-7')}
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-medium text-[#f2ece1] truncate">
                              {p.familyName}
                            </p>
                            <p className="text-[10px] text-[#ff8f92]">
                              Ao vivo · {p.streamQuality || 'HD'}
                            </p>
                          </div>
                        </button>
                      ))}
                  </div>
                )}

                <div className="space-y-1.5">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-[#949ba4]">
                    Conectados — {viewedRoomParticipants.length}
                  </p>
                  {viewedRoomParticipants.length === 0 ? (
                    <p className="text-xs text-[#80848e]">Ninguém conectado agora.</p>
                  ) : (
                    viewedRoomParticipants.map((p) => (
                      <div key={p.id} className="flex items-center gap-2 px-1.5 py-1">
                        {renderAvatar(p.familyName, p.avatarUrl, 'w-7 h-7')}
                        <div className="min-w-0">
                          <p
                            className={`text-xs truncate ${
                              isLeadershipRank(p.rank)
                                ? 'text-[#e6c678] font-medium'
                                : 'text-[#dbdee1]'
                            }`}
                          >
                            {p.familyName}
                          </p>
                          <p className="text-[10px] text-[#80848e] truncate">{p.rank}</p>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </aside>
          )}
        </div>
      </div>

      {/* Stream & Audio Settings Modal */}
      <StreamSettingsModal
        open={settingsModalOpen}
        mode={settingsModalMode}
        streamSettings={streamSettings}
        audioSettings={audioSettings}
        onClose={() => setSettingsModalOpen(false)}
        onChangeStreamSettings={handleSaveStreamSettings}
        onChangeAudioSettings={handleSaveAudioSettings}
        onStartStream={(next) => void handleStartStreamConfirmed(next)}
      />
    </section>
  );
}
