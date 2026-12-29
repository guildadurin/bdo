import {
  AlertTriangle,
  HeadphoneOff,
  Headphones,
  LayoutGrid,
  Maximize2,
  MessageSquare,
  Mic,
  MicOff,
  Minimize2,
  MonitorOff,
  MonitorUp,
  PanelLeft,
  PanelRight,
  PhoneOff,
  PictureInPicture2,
  Radio,
  RefreshCw,
  Send,
  Settings,
  Shield,
  SlidersHorizontal,
  Users,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { subscribeRoomPresencePreview } from '../lib/streamingSignaling';
import {
  resolveRealtimeDatabaseUrl,
  subscribeStreamingChannels,
  subscribeStreamingConfig,
  subscribeStreamingProfiles,
} from '../lib/streamingStore';
import {
  DEFAULT_STREAMING_CHANNELS,
  DEFAULT_STREAMING_CONFIG,
  P2P_VIEWER_WARN_THRESHOLD,
  STATUS_DOT_CLASSES,
  STATUS_LABELS,
  type StreamingChannel,
  type StreamingConfig,
  type StreamingProfile,
} from '../lib/streamingTypes';
import { useStreamingRtc } from '../lib/useStreamingRtc';
import { StreamingAdminModal } from './StreamingAdminModal';
import { StreamingAvSettingsModal } from './StreamingAvSettingsModal';
import { StreamingProfileModal } from './StreamingProfileModal';
import { StreamingShareModal } from './StreamingShareModal';

function RemoteUserAudio({
  stream,
  volume,
  deafened,
  speakerDeviceId,
}: {
  stream: MediaStream;
  volume: number;
  deafened: boolean;
  speakerDeviceId: string;
}) {
  const ref = useRef<HTMLAudioElement | null>(null);
  useEffect(() => {
    const el = ref.current as (HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> }) | null;
    if (!el) return;
    el.srcObject = stream;
    el.volume = deafened ? 0 : Math.max(0, Math.min(1, volume));
    if (speakerDeviceId && typeof el.setSinkId === 'function') {
      void el.setSinkId(speakerDeviceId).catch(() => {});
    }
    void el.play().catch(() => {});
  }, [stream, volume, deafened, speakerDeviceId]);

  return <audio ref={ref} autoPlay playsInline className="hidden" />;
}

function MiniCameraTile({
  stream,
  label,
  speaking,
  active,
  onClick,
}: {
  stream: MediaStream;
  label: string;
  speaking: boolean;
  active: boolean;
  onClick: () => void;
}) {
  const ref = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    if (!ref.current) return;
    ref.current.srcObject = stream;
    void ref.current.play().catch(() => {});
  }, [stream]);

  return (
    <button
      type="button"
      onClick={onClick}
      className={`relative w-32 h-20 rounded-sm overflow-hidden bg-black border-2 shrink-0 cursor-pointer transition-all ${
        active
          ? 'border-[#e6c678]'
          : speaking
          ? 'border-emerald-400'
          : 'border-[#c9a14a]/25 hover:border-[#c9a14a]/60'
      }`}
    >
      <video ref={ref} autoPlay playsInline muted className="w-full h-full object-cover" />
      <span className="absolute bottom-0.5 left-1 right-1 px-1 py-0.5 text-[9px] bg-black/70 text-[#f2ece1] truncate text-left rounded-sm">
        {label}
      </span>
    </button>
  );
}

export default function StreamingPage() {
  const { user, isAdmin, familyName, signInWithGoogle } = useAuth();

  const [channels, setChannels] = useState<StreamingChannel[]>(DEFAULT_STREAMING_CHANNELS);
  const [config, setConfig] = useState<StreamingConfig>(DEFAULT_STREAMING_CONFIG);
  const [profiles, setProfiles] = useState<Record<string, StreamingProfile>>({});
  const [roomPreviews, setRoomPreviews] = useState<
    Record<string, { participants: { uid: string; displayName: string; avatarUrl: string; streaming: boolean; streamTitle?: string }[] }>
  >({});
  const [selectedChannelId, setSelectedChannelId] = useState<string>(DEFAULT_STREAMING_CHANNELS[0].id);

  const [editingProfile, setEditingProfile] = useState<StreamingProfile | null>(null);
  const [editingProfileTitle, setEditingProfileTitle] = useState('Perfil de Streaming & Call');
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [avModalOpen, setAvModalOpen] = useState(false);
  const [adminModalOpen, setAdminModalOpen] = useState(false);
  const [mobileLeftOpen, setMobileLeftOpen] = useState(false);
  const [mobileRightOpen, setMobileRightOpen] = useState(false);
  const [rightTab, setRightTab] = useState<'participantes' | 'chat'>('participantes');
  const [viewLayout, setViewLayout] = useState<'focus' | 'grid'>('focus');

  const [selectedSource, setSelectedSource] = useState<'screen' | string>('screen');
  const [streamVolume, setStreamVolume] = useState(0.85);
  const [streamMuted, setStreamMuted] = useState(false);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [blackFrameDetected, setBlackFrameDetected] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [userVolumes, setUserVolumes] = useState<Record<string, number>>({});
  const [chatInput, setChatInput] = useState('');

  const stageContainerRef = useRef<HTMLDivElement | null>(null);
  const stageVideoRef = useRef<HTMLVideoElement | null>(null);
  const blackFrameRetriedRef = useRef<boolean>(false);
  const screenIceStateRef = useRef<RTCIceConnectionState>('new');

  useEffect(() => {
    const unsubCh = subscribeStreamingChannels((list) => {
      setChannels(list);
      setSelectedChannelId((cur) => (list.some((c) => c.id === cur) ? cur : list[0]?.id || ''));
    });
    const unsubCfg = subscribeStreamingConfig(setConfig);
    const unsubProf = subscribeStreamingProfiles(setProfiles);
    return () => {
      unsubCh();
      unsubCfg();
      unsubProf();
    };
  }, []);

  const databaseUrl = useMemo(() => resolveRealtimeDatabaseUrl(config), [config]);

  // Sidebar live participant preview per room (Discord Web style)
  useEffect(() => {
    if (!user || channels.length === 0) return;
    return subscribeRoomPresencePreview({
      roomIds: channels.map((c) => c.id),
      databaseUrl,
      onUpdate: setRoomPreviews,
    });
  }, [user, channels, databaseUrl]);

  const activeChannel = useMemo(
    () => channels.find((c) => c.id === selectedChannelId) || channels[0] || null,
    [channels, selectedChannelId]
  );

  const myProfile = useMemo<StreamingProfile | null>(() => {
    if (!user) return null;
    return (
      profiles[user.uid] || {
        uid: user.uid,
        displayName: (familyName || user.displayName || 'Aventureiro').slice(0, 40),
        handle: '',
        bio: '',
        status: 'online',
        accentColor: '#c9a14a',
        avatarUrl: user.photoURL || '',
        bannerUrl: '',
      }
    );
  }, [user, profiles, familyName]);

  const rtc = useStreamingRtc({
    activeChannel,
    myUid: user?.uid || null,
    myProfile,
    config,
    databaseUrl,
  });

  useEffect(() => {
    screenIceStateRef.current = rtc.screenIceState;
  }, [rtc.screenIceState]);

  const stageStream = useMemo<MediaStream | null>(() => {
    if (selectedSource === 'screen') {
      if (rtc.screenSharing && rtc.localScreenStream) return rtc.localScreenStream;
      if (rtc.remoteScreenStream) return rtc.remoteScreenStream;
      const firstCam = Object.values(rtc.remoteCameraStreams)[0];
      return firstCam || rtc.localCameraStream || null;
    }
    if (selectedSource === user?.uid) return rtc.localCameraStream;
    return rtc.remoteCameraStreams[selectedSource] || null;
  }, [
    selectedSource,
    rtc.screenSharing,
    rtc.localScreenStream,
    rtc.remoteScreenStream,
    rtc.remoteCameraStreams,
    rtc.localCameraStream,
    user?.uid,
  ]);

  const isLocalPreview =
    (selectedSource === 'screen' && rtc.screenSharing && Boolean(rtc.localScreenStream)) ||
    selectedSource === user?.uid;

  useEffect(() => {
    const video = stageVideoRef.current as (HTMLVideoElement & { setSinkId?: (id: string) => Promise<void> }) | null;
    if (!video) return;

    blackFrameRetriedRef.current = false;
    setBlackFrameDetected(false);

    if (!stageStream) {
      video.srcObject = null;
      setAutoplayBlocked(false);
      return;
    }

    video.srcObject = stageStream;
    video.muted = isLocalPreview ? true : streamMuted || rtc.deafened;
    video.volume = isLocalPreview ? 0 : Math.max(0, Math.min(1, streamVolume));
    if (rtc.avSettings.speakerDeviceId && typeof video.setSinkId === 'function') {
      void video.setSinkId(rtc.avSettings.speakerDeviceId).catch(() => {});
    }

    const tryPlay = async () => {
      try {
        await video.play();
        setAutoplayBlocked(false);
      } catch {
        video.muted = true;
        setAutoplayBlocked(true);
        try {
          await video.play();
        } catch {
          setAutoplayBlocked(true);
        }
      }
    };
    void tryPlay();

    if (isLocalPreview || stageStream.getVideoTracks().length === 0) return;

    let frameSeen = false;
    let cancelled = false;
    const vidCb = video as HTMLVideoElement & {
      requestVideoFrameCallback?: (cb: () => void) => number;
      cancelVideoFrameCallback?: (handle: number) => void;
    };
    let handle: number | undefined;
    if (typeof vidCb.requestVideoFrameCallback === 'function') {
      handle = vidCb.requestVideoFrameCallback(() => {
        if (!cancelled) {
          frameSeen = true;
          setBlackFrameDetected(false);
        }
      });
    }

    const timer = window.setTimeout(() => {
      if (cancelled) return;
      const hasVideoFrame =
        frameSeen || (video.readyState >= 2 && video.videoWidth > 0);
      if (!hasVideoFrame) {
        const iceNow = screenIceStateRef.current;
        if (!blackFrameRetriedRef.current && iceNow !== 'connected' && iceNow !== 'completed') {
          blackFrameRetriedRef.current = true;
          void rtc.reconnectScreenIce();
        }
        setBlackFrameDetected(true);
      }
    }, 12000);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      if (handle !== undefined && typeof vidCb.cancelVideoFrameCallback === 'function') {
        vidCb.cancelVideoFrameCallback(handle);
      }
    };
  }, [stageStream, isLocalPreview]);

  useEffect(() => {
    const video = stageVideoRef.current;
    if (!video || isLocalPreview) return;
    video.muted = streamMuted || rtc.deafened || autoplayBlocked;
    video.volume = Math.max(0, Math.min(1, streamVolume));
  }, [streamVolume, streamMuted, rtc.deafened, isLocalPreview, autoplayBlocked]);

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  const handleManualActivateMedia = async () => {
    const video = stageVideoRef.current;
    if (!video) return;
    video.muted = false;
    setStreamMuted(false);
    video.volume = Math.max(0, Math.min(1, streamVolume));
    try {
      await video.play();
      setAutoplayBlocked(false);
    } catch {
      setAutoplayBlocked(true);
    }
  };

  const handleTogglePiP = async () => {
    const video = stageVideoRef.current;
    if (!video || !document.pictureInPictureEnabled) return;
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else await video.requestPictureInPicture();
    } catch {
      // Ignore PiP errors
    }
  };

  const handleToggleFullscreen = async () => {
    const target = stageContainerRef.current;
    if (!target) return;
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await target.requestFullscreen();
    } catch {
      // Ignore fullscreen errors
    }
  };

  const handleSelectChannel = async (ch: StreamingChannel) => {
    setSelectedChannelId(ch.id);
    setMobileLeftOpen(false);
    setSelectedSource('screen');
    if (user) await rtc.joinRoom(ch);
  };

  const handleSendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = chatInput.trim();
    if (!text) return;
    setChatInput('');
    await rtc.sendMessage(text);
  };

  const hostParticipant = rtc.hostInfo
    ? rtc.participants.find((p) => p.uid === rtc.hostInfo?.uid)
    : null;
  const viewerCount = Math.max(
    0,
    rtc.participants.filter((p) => p.uid !== rtc.hostInfo?.uid).length
  );
  const showP2pWarning =
    Boolean(rtc.hostInfo) && viewerCount > P2P_VIEWER_WARN_THRESHOLD;

  const availableCameras = useMemo(() => {
    const list: { uid: string; name: string; stream: MediaStream; speaking: boolean }[] = [];
    if (rtc.localCameraStream && user) {
      list.push({
        uid: user.uid,
        name: `${myProfile?.displayName || 'Você'}`,
        stream: rtc.localCameraStream,
        speaking: rtc.localSpeaking,
      });
    }
    Object.entries(rtc.remoteCameraStreams).forEach(([uid, stream]) => {
      const p = rtc.participants.find((x) => x.uid === uid);
      list.push({
        uid,
        name: p?.displayName || profiles[uid]?.displayName || 'Membro',
        stream,
        speaking: Boolean(p?.speaking),
      });
    });
    return list;
  }, [
    rtc.localCameraStream,
    rtc.remoteCameraStreams,
    rtc.participants,
    rtc.localSpeaking,
    profiles,
    user,
    myProfile,
  ]);

  const inCall = Boolean(rtc.joinedRoomId);

  if (!user) {
    return (
      <section className="max-w-3xl mx-auto px-5 py-20 text-center space-y-6">
        <div className="inline-flex items-center gap-2 px-3 py-1 bg-[#c9a14a]/12 border border-[#c9a14a]/30 text-[#e6c678] text-xs uppercase tracking-[0.18em]">
          <Radio className="w-3.5 h-3.5" />
          Go Live &amp; Call de Voz
        </div>
        <h1 className="font-display text-3xl md:text-4xl font-semibold text-[#f2ece1] tracking-wide">
          Streaming e Call da Guilda Durin
        </h1>
        <p className="text-sm text-[#b9afa0] max-w-xl mx-auto leading-relaxed">
          Transmissão de tela estilo <strong className="text-[#e6c678]">Discord Go Live</strong> em WebRTC P2P real (480p, 720p e 1080p • 30/60fps • Opus estéreo) com baixa latência via Firebase Realtime Database.
        </p>
        <button
          type="button"
          onClick={() => void signInWithGoogle()}
          className="px-7 py-3 bg-[#c9a14a] hover:bg-[#dfb963] text-[#090807] text-sm font-semibold tracking-wide rounded-sm cursor-pointer transition-colors"
        >
          Entrar com Google para Acessar
        </button>
      </section>
    );
  }

  return (
    <section className="w-full h-[calc(100vh-4rem)] min-h-[600px] flex flex-col bg-[#0b0908] text-[#f2ece1] border-t border-[#c9a14a]/15 relative overflow-hidden">
      {Object.entries(rtc.remoteAudioStreams).map(([uid, stream]) => (
        <RemoteUserAudio
          key={uid}
          stream={stream}
          volume={userVolumes[uid] ?? 1}
          deafened={rtc.deafened}
          speakerDeviceId={rtc.avSettings.speakerDeviceId}
        />
      ))}

      {/* Top header strip */}
      <div className="h-11 shrink-0 px-3 md:px-4 border-b border-[#c9a14a]/20 bg-[#100d0a] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <button type="button" onClick={() => setMobileLeftOpen(true)} className="lg:hidden p-1.5 text-[#cfc6b6] cursor-pointer" aria-label="Canais">
            <PanelLeft className="w-4 h-4" />
          </button>
          <Radio className="w-4 h-4 text-[#e6c678] shrink-0" />
          <span className="font-display text-xs md:text-sm tracking-[0.1em] text-[#f2ece1] truncate">
            {activeChannel?.name || 'Streaming e Call'}
          </span>
          {hostParticipant && (
            <span className="px-1.5 py-0.5 text-[10px] font-bold bg-rose-700 text-white rounded-sm tracking-wider shrink-0">
              AO VIVO
            </span>
          )}
          {rtc.hostInfo?.title && (
            <span className="hidden md:inline text-[11px] text-[#e6c678] truncate">
              • {rtc.hostInfo.title}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {rtc.primaryScreenStats && (
            <span className="hidden xl:inline-flex items-center gap-1.5 px-2 py-0.5 text-[10px] font-mono bg-[#181410] border border-[#c9a14a]/25 text-[#e6c678] rounded-sm">
              {rtc.primaryScreenStats.width > 0
                ? `${rtc.primaryScreenStats.width}×${rtc.primaryScreenStats.height}`
                : 'Conectando'}
              {' • '}{rtc.primaryScreenStats.fps}fps
              {' • '}{rtc.primaryScreenStats.bitrateKbps} kbps
              {' • '}{rtc.primaryScreenStats.codec}
              {' • '}{rtc.primaryScreenStats.candidateType}
              {rtc.primaryScreenStats.rttMs > 0 ? ` • ${rtc.primaryScreenStats.rttMs}ms` : ''}
            </span>
          )}
          {inCall && (
            <button
              type="button"
              onClick={() => setViewLayout((v) => (v === 'focus' ? 'grid' : 'focus'))}
              className="hidden sm:inline-flex p-1.5 bg-[#181410] hover:bg-[#231d17] border border-[#c9a14a]/25 text-[#cfc6b6] rounded-sm cursor-pointer"
              title={viewLayout === 'focus' ? 'Alternar para Grade' : 'Alternar para Foco'}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
            </button>
          )}
          {isAdmin && (
            <button
              type="button"
              onClick={() => setAdminModalOpen(true)}
              className="px-2.5 py-1 text-[11px] font-medium bg-[#1e1811] hover:bg-[#2a2217] border border-[#c9a14a]/35 text-[#e6c678] rounded-sm cursor-pointer inline-flex items-center gap-1"
            >
              <Shield className="w-3 h-3" />
              Admin
            </button>
          )}
          <button type="button" onClick={() => setMobileRightOpen(true)} className="lg:hidden p-1.5 text-[#cfc6b6] cursor-pointer" aria-label="Participantes">
            <PanelRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Main 3-column Discord Web layout */}
      <div className="flex-1 flex min-h-0 overflow-hidden relative">
        {/* LEFT COLUMN: Channels + Connected Avatars + Voice Status + Profile */}
        <aside
          className={`${
            mobileLeftOpen ? 'fixed inset-y-0 left-0 z-40 flex' : 'hidden lg:flex'
          } w-64 shrink-0 flex-col bg-[#0e0c09] border-r border-[#c9a14a]/20`}
        >
          <div className="px-3 py-2.5 border-b border-[#c9a14a]/15 flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#a69c8c]">
              Canais Go Live &amp; Voz
            </span>
            <button type="button" onClick={() => setMobileLeftOpen(false)} className="lg:hidden p-1 text-[#9c9282] cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-2 space-y-2">
            {channels.map((ch) => {
              const isSelected = activeChannel?.id === ch.id;
              const isJoinedHere = rtc.joinedRoomId === ch.id;
              const previewMembers = isJoinedHere
                ? rtc.participants.map((p) => ({
                    uid: p.uid,
                    displayName: p.displayName,
                    avatarUrl: p.avatarUrl,
                    streaming: p.screenSharing,
                    streamTitle: p.streamTitle,
                  }))
                : roomPreviews[ch.id]?.participants || [];

              return (
                <div key={ch.id} className="space-y-1">
                  <button
                    type="button"
                    onClick={() => void handleSelectChannel(ch)}
                    className={`w-full text-left px-2.5 py-2 rounded-sm transition-colors cursor-pointer border ${
                      isSelected
                        ? 'bg-[#c9a14a]/15 border-[#c9a14a]/35 text-[#f2ece1]'
                        : 'bg-transparent border-transparent text-[#a69c8c] hover:bg-[#191510] hover:text-[#f2ece1]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium inline-flex items-center gap-1.5 truncate">
                        <Volume2 className={`w-3.5 h-3.5 shrink-0 ${isJoinedHere ? 'text-emerald-400' : 'text-[#c9a14a]/80'}`} />
                        {ch.name}
                      </span>
                      {previewMembers.length > 0 && (
                        <span className="text-[10px] font-mono text-emerald-400 shrink-0">
                          {previewMembers.length}
                        </span>
                      )}
                    </div>
                  </button>

                  {/* Nested Discord-style connected members */}
                  {previewMembers.length > 0 && (
                    <div className="pl-5 space-y-1">
                      {previewMembers.map((m) => (
                        <div key={m.uid} className="flex items-center justify-between gap-1.5 pr-1">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <div className="w-5 h-5 rounded-full bg-[#1e1914] border border-[#c9a14a]/25 overflow-hidden shrink-0 flex items-center justify-center">
                              {m.avatarUrl ? (
                                <img src={m.avatarUrl} alt={m.displayName} className="w-full h-full object-cover" />
                              ) : (
                                <span className="text-[9px] text-[#e6c678]">
                                  {m.displayName.slice(0, 1).toUpperCase()}
                                </span>
                              )}
                            </div>
                            <span className="text-[11px] text-[#cfc6b6] truncate">
                              {m.displayName}
                            </span>
                          </div>
                          {m.streaming && (
                            <span className="px-1 py-0.5 text-[8px] font-bold bg-rose-700 text-white rounded-sm shrink-0">
                              LIVE
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Discord Voice Connected Panel */}
          {inCall && activeChannel && (
            <div className="px-3 py-2 border-t border-[#c9a14a]/15 bg-[#0b120e] flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-emerald-400 truncate">
                  Voz Conectada
                </p>
                <p className="text-[10px] text-[#9c9282] truncate">
                  {activeChannel.name} • {rtc.signalingMode === 'rtdb' ? 'RTDB' : 'SDP/ICE'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void rtc.leaveRoom()}
                className="p-1.5 text-rose-300 hover:bg-rose-900/50 rounded-sm cursor-pointer"
                title="Desconectar"
              >
                <PhoneOff className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Bottom User Profile Card */}
          {myProfile && (
            <div className="p-2.5 bg-[#090807] border-t border-[#c9a14a]/20 flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setEditingProfileTitle('Editar Meu Perfil');
                  setEditingProfile(myProfile);
                }}
                className="relative w-9 h-9 rounded-full bg-[#1e1914] border border-[#c9a14a]/35 overflow-hidden shrink-0 cursor-pointer flex items-center justify-center"
                title="Editar Perfil"
              >
                {myProfile.avatarUrl ? (
                  <img src={myProfile.avatarUrl} alt={myProfile.displayName} className="w-full h-full object-cover" />
                ) : (
                  <span className="font-display text-sm text-[#e6c678]">
                    {myProfile.displayName.slice(0, 1).toUpperCase()}
                  </span>
                )}
                <span className={`absolute right-0 bottom-0 w-2.5 h-2.5 rounded-full border-2 border-[#090807] ${STATUS_DOT_CLASSES[myProfile.status]}`} />
              </button>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-medium text-[#f2ece1] truncate">{myProfile.displayName}</p>
                <p className="text-[10px] text-[#8f8575] truncate">
                  {myProfile.handle ? `@${myProfile.handle}` : STATUS_LABELS[myProfile.status]}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAvModalOpen(true)}
                className="p-1.5 text-[#a69c8c] hover:text-[#e6c678] cursor-pointer"
                title="Voz & Vídeo"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditingProfileTitle('Editar Meu Perfil');
                  setEditingProfile(myProfile);
                }}
                className="p-1.5 text-[#a69c8c] hover:text-[#e6c678] cursor-pointer"
                title="Editar Perfil"
              >
                <Settings className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </aside>

        {/* CENTER STAGE: Go Live Stage + Mini Tiles + Control Bar */}
        <main className="flex-1 flex flex-col min-w-0 bg-[#070605] relative overflow-hidden">
          <div className="space-y-1 px-3 pt-2 shrink-0 z-10">
            {showP2pWarning && (
              <div className="flex items-center gap-2 px-3 py-1.5 text-xs text-amber-200 bg-amber-950/55 border border-amber-500/40 rounded-sm">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Aviso P2P: <strong>{viewerCount} espectadores</strong> simultâneos. Em P2P o upload do host multiplica por espectador — reduza para 720p/480p se houver travamentos.
                </span>
              </div>
            )}
            {rtc.errorMsg && (
              <div className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs text-rose-200 bg-rose-950/60 border border-rose-500/40 rounded-sm">
                <span>{rtc.errorMsg}</span>
                <button type="button" onClick={rtc.clearError} className="cursor-pointer p-0.5"><X className="w-3.5 h-3.5" /></button>
              </div>
            )}
            {rtc.noticeMsg && (
              <div className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs text-[#f2ece1] bg-[#1d1812] border border-[#c9a14a]/35 rounded-sm">
                <span>{rtc.noticeMsg}</span>
                <button type="button" onClick={rtc.clearNotice} className="cursor-pointer p-0.5"><X className="w-3.5 h-3.5" /></button>
              </div>
            )}
          </div>

          {/* Stage area */}
          {viewLayout === 'grid' && inCall && !stageStream ? (
            <div className="flex-1 p-4 overflow-y-auto grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 content-start">
              {rtc.participants.map((p) => (
                <div
                  key={p.uid}
                  className={`aspect-video rounded-sm bg-[#12100d] border-2 flex flex-col items-center justify-center gap-2 p-3 ${
                    p.speaking ? 'border-emerald-400' : 'border-[#c9a14a]/20'
                  }`}
                >
                  <div className="w-12 h-12 rounded-full bg-[#1e1914] border border-[#c9a14a]/30 overflow-hidden flex items-center justify-center">
                    {p.avatarUrl ? (
                      <img src={p.avatarUrl} alt={p.displayName} className="w-full h-full object-cover" />
                    ) : (
                      <span className="font-display text-lg" style={{ color: p.accentColor }}>
                        {p.displayName.slice(0, 1).toUpperCase()}
                      </span>
                    )}
                  </div>
                  <p className="text-xs font-medium text-[#f2ece1] truncate max-w-full">{p.displayName}</p>
                </div>
              ))}
            </div>
          ) : (
            <div
              ref={stageContainerRef}
              className="flex-1 relative flex items-center justify-center m-2 md:m-3 rounded-sm bg-[#0c0a08] border border-[#c9a14a]/20 overflow-hidden group"
            >
              {stageStream ? (
                <>
                  <video ref={stageVideoRef} autoPlay playsInline className="w-full h-full object-contain bg-black" />

                  {autoplayBlocked && !isLocalPreview && (
                    <div className="absolute inset-0 flex items-center justify-center bg-black/55 z-20">
                      <button
                        type="button"
                        onClick={() => void handleManualActivateMedia()}
                        className="px-6 py-3 bg-[#c9a14a] hover:bg-[#dfb963] text-[#090807] font-semibold text-sm rounded-sm shadow-xl cursor-pointer inline-flex items-center gap-2"
                      >
                        <Volume2 className="w-4 h-4" />
                        Ativar Áudio/Vídeo
                      </button>
                    </div>
                  )}

                  {(blackFrameDetected || rtc.needsIceReconnect) && !isLocalPreview && (
                    <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 flex flex-wrap items-center justify-center gap-2 px-3.5 py-2 bg-[#1a110e]/95 border border-rose-500/50 rounded-sm text-xs text-rose-100 shadow-lg max-w-[92%]">
                      <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                      <span>
                        {blackFrameDetected
                          ? `Aguardando vídeo (ICE: ${rtc.screenIceState} • Rota: ${rtc.primaryScreenStats?.candidateType || '—'}).`
                          : `Conexão instável (ICE: ${rtc.screenIceState} • Rota: ${rtc.primaryScreenStats?.candidateType || '—'}).`}
                      </span>
                      <button
                        type="button"
                        onClick={() => void rtc.reconnectScreenIce()}
                        className="px-2.5 py-1 bg-rose-700 hover:bg-rose-600 text-white rounded-sm cursor-pointer inline-flex items-center gap-1 font-medium"
                      >
                        <RefreshCw className="w-3 h-3" /> Reconectar ICE
                      </button>
                      <button
                        type="button"
                        onClick={() => void rtc.toggleForceRelay()}
                        className={`px-2.5 py-1 rounded-sm cursor-pointer inline-flex items-center gap-1 font-medium border ${
                          rtc.forceRelayMode
                            ? 'bg-emerald-700 hover:bg-emerald-600 border-emerald-400/50 text-white'
                            : 'bg-[#2a2117] hover:bg-[#3a2e1f] border-[#c9a14a]/50 text-[#e6c678]'
                        }`}
                      >
                        {rtc.forceRelayMode ? 'Relay TURN Ativo' : 'Forçar Relay TURN'}
                      </button>
                    </div>
                  )}

                  <div className="absolute top-3 left-3 z-10 flex items-center gap-2 flex-wrap">
                    <span className="px-2 py-0.5 text-[10px] font-bold bg-rose-700/90 text-white rounded-sm tracking-wider">
                      {isLocalPreview ? 'PRÉVIA GO LIVE' : 'AO VIVO'}
                    </span>
                    {selectedSource === 'screen' && hostParticipant && (
                      <span className="px-2 py-0.5 text-[11px] bg-black/75 text-[#f2ece1] rounded-sm border border-white/10">
                        {hostParticipant.displayName}
                        {rtc.hostInfo?.resolution ? ` • ${rtc.hostInfo.resolution}p${rtc.hostInfo.fps || 30}` : ''}
                      </span>
                    )}
                    {!isLocalPreview && selectedSource === 'screen' && (
                      <span className="px-2 py-0.5 text-[10px] font-mono bg-black/75 text-[#e6c678] rounded-sm border border-[#c9a14a]/25">
                        ICE: {rtc.screenIceState}
                        {rtc.primaryScreenStats?.candidateType && rtc.primaryScreenStats.candidateType !== '—'
                          ? ` • ${rtc.primaryScreenStats.candidateType}`
                          : ''}
                        {rtc.forceRelayMode ? ' • RELAY' : ''}
                      </span>
                    )}
                  </div>

                  {/* Hover control overlay */}
                  <div className="absolute inset-x-0 bottom-0 p-3 bg-gradient-to-t from-black/88 via-black/45 to-transparent opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity flex items-center justify-between gap-3 z-10">
                    <div className="flex items-center gap-2">
                      {!isLocalPreview && (
                        <>
                          <button
                            type="button"
                            onClick={() => setStreamMuted((m) => !m)}
                            className="p-1.5 bg-black/60 hover:bg-black/85 text-[#f2ece1] rounded-sm cursor-pointer"
                            title={streamMuted ? 'Ativar som' : 'Silenciar'}
                          >
                            {streamMuted ? <VolumeX className="w-4 h-4 text-rose-400" /> : <Volume2 className="w-4 h-4" />}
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
                            aria-label="Volume da transmissão"
                          />
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => void rtc.reconnectScreenIce()}
                        className="px-2.5 py-1 text-[11px] bg-black/60 hover:bg-black/85 text-[#e6c678] border border-[#c9a14a]/30 rounded-sm cursor-pointer inline-flex items-center gap-1"
                      >
                        <RefreshCw className="w-3 h-3" /> Reconectar ICE
                      </button>
                      {!isLocalPreview && (
                        <button
                          type="button"
                          onClick={() => void rtc.toggleForceRelay()}
                          className={`px-2.5 py-1 text-[11px] rounded-sm cursor-pointer border ${
                            rtc.forceRelayMode
                              ? 'bg-emerald-700/85 border-emerald-400/50 text-white'
                              : 'bg-black/60 hover:bg-black/85 border-[#c9a14a]/30 text-[#cfc6b6]'
                          }`}
                        >
                          {rtc.forceRelayMode ? 'Relay TURN: ON' : 'Forçar Relay'}
                        </button>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      {typeof document !== 'undefined' && document.pictureInPictureEnabled && (
                        <button type="button" onClick={() => void handleTogglePiP()} className="p-1.5 bg-black/60 hover:bg-black/85 text-[#f2ece1] rounded-sm cursor-pointer" title="PiP">
                          <PictureInPicture2 className="w-4 h-4" />
                        </button>
                      )}
                      <button type="button" onClick={() => void handleToggleFullscreen()} className="p-1.5 bg-black/60 hover:bg-black/85 text-[#f2ece1] rounded-sm cursor-pointer" title="Tela cheia">
                        {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                </>
              ) : (
                <div className="text-center px-6 py-10 max-w-md space-y-4">
                  <div className="w-16 h-16 mx-auto rounded-full bg-[#17130e] border border-[#c9a14a]/25 flex items-center justify-center">
                    <MonitorUp className="w-7 h-7 text-[#c9a14a]/80" />
                  </div>
                  {inCall ? (
                    <>
                      <h2 className="font-display text-lg text-[#f2ece1] tracking-wide">
                        Conectado em {activeChannel?.name}
                      </h2>
                      <p className="text-xs text-[#9c9282] leading-relaxed">
                        Inicie uma transmissão <strong className="text-[#e6c678]">Go Live</strong> em 480p, 720p ou 1080p (30/60fps) com áudio estéreo da aba ou sistema.
                      </p>
                      <button
                        type="button"
                        onClick={() => setShareModalOpen(true)}
                        className="px-5 py-2.5 text-xs font-semibold bg-[#c9a14a] hover:bg-[#dfb963] text-[#090807] rounded-sm cursor-pointer inline-flex items-center gap-2"
                      >
                        <MonitorUp className="w-4 h-4" /> Go Live (Transmitir Tela)
                      </button>
                    </>
                  ) : (
                    <>
                      <h2 className="font-display text-lg text-[#f2ece1] tracking-wide">
                        Entre em um canal Go Live
                      </h2>
                      <p className="text-xs text-[#9c9282] leading-relaxed">
                        Selecione uma sala à esquerda ou entre em <strong className="text-[#e6c678]">{activeChannel?.name}</strong> para falar e assistir transmissões em tempo real.
                      </p>
                      {activeChannel && (
                        <button
                          type="button"
                          onClick={() => void rtc.joinRoom(activeChannel)}
                          className="px-6 py-2.5 text-xs font-semibold bg-[#c9a14a] hover:bg-[#dfb963] text-[#090807] rounded-sm cursor-pointer"
                        >
                          Entrar em {activeChannel.name}
                        </button>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Go Live mini strip selector (host screen + camera tiles) */}
          {(rtc.screenSharing || rtc.remoteScreenStream || availableCameras.length > 0) && (
            <div className="px-3 pb-2 flex items-center gap-2 overflow-x-auto shrink-0">
              <button
                type="button"
                onClick={() => setSelectedSource('screen')}
                className={`px-3 h-20 rounded-sm border-2 text-xs font-medium flex flex-col items-center justify-center gap-1 shrink-0 cursor-pointer ${
                  selectedSource === 'screen'
                    ? 'bg-[#c9a14a]/18 border-[#e6c678] text-[#f2ece1]'
                    : 'bg-[#12100d] border-[#c9a14a]/20 text-[#a69c8c] hover:text-[#f2ece1]'
                }`}
              >
                <MonitorUp className="w-4 h-4 text-[#e6c678]" />
                <span className="text-[10px]">Tela do Host</span>
              </button>
              {availableCameras.map((cam) => (
                <MiniCameraTile
                  key={cam.uid}
                  stream={cam.stream}
                  label={cam.name}
                  speaking={cam.speaking}
                  active={selectedSource === cam.uid}
                  onClick={() => setSelectedSource(cam.uid)}
                />
              ))}
            </div>
          )}

          {/* Bottom Control Bar */}
          <div className="h-16 shrink-0 px-3 md:px-5 bg-[#100d0a] border-t border-[#c9a14a]/22 flex items-center justify-center gap-2 sm:gap-3 flex-wrap">
            <button
              type="button"
              onClick={() => {
                if (!inCall && activeChannel) {
                  void rtc.joinRoom(activeChannel);
                  return;
                }
                if (rtc.screenSharing) void rtc.stopLocalScreenShare();
                else setShareModalOpen(true);
              }}
              className={`px-3.5 py-2 rounded-sm text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer border transition-colors ${
                rtc.screenSharing
                  ? 'bg-rose-700 hover:bg-rose-600 border-rose-500 text-white'
                  : 'bg-[#1c1711] hover:bg-[#272018] border-[#c9a14a]/30 text-[#f2ece1]'
              }`}
            >
              {rtc.screenSharing ? <MonitorOff className="w-4 h-4" /> : <MonitorUp className="w-4 h-4 text-[#e6c678]" />}
              <span className="hidden sm:inline">{rtc.screenSharing ? 'Encerrar Live' : 'Go Live'}</span>
            </button>

            <button
              type="button"
              onClick={rtc.toggleMute}
              disabled={!inCall}
              className={`p-2.5 rounded-sm border cursor-pointer disabled:opacity-40 transition-colors ${
                rtc.muted
                  ? 'bg-rose-900/60 border-rose-500/50 text-rose-200'
                  : rtc.localSpeaking
                  ? 'bg-emerald-900/50 border-emerald-400 text-emerald-200 ring-2 ring-emerald-400/50'
                  : 'bg-[#1c1711] hover:bg-[#272018] border-[#c9a14a]/25 text-[#f2ece1]'
              }`}
              title={rtc.muted ? 'Ativar Microfone' : 'Silenciar'}
            >
              {rtc.muted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={rtc.toggleDeafen}
              disabled={!inCall}
              className={`p-2.5 rounded-sm border cursor-pointer disabled:opacity-40 ${
                rtc.deafened
                  ? 'bg-rose-900/60 border-rose-500/50 text-rose-200'
                  : 'bg-[#1c1711] hover:bg-[#272018] border-[#c9a14a]/25 text-[#f2ece1]'
              }`}
              title={rtc.deafened ? 'Reativar Áudio' : 'Ensurdecer'}
            >
              {rtc.deafened ? <HeadphoneOff className="w-4 h-4" /> : <Headphones className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={() => void rtc.toggleCamera()}
              disabled={!inCall}
              className={`p-2.5 rounded-sm border cursor-pointer disabled:opacity-40 ${
                rtc.cameraOn
                  ? 'bg-[#c9a14a]/25 border-[#e6c678] text-[#e6c678]'
                  : 'bg-[#1c1711] hover:bg-[#272018] border-[#c9a14a]/25 text-[#f2ece1]'
              }`}
              title={rtc.cameraOn ? 'Desligar Câmera' : 'Ligar Câmera'}
            >
              {rtc.cameraOn ? <Video className="w-4 h-4" /> : <VideoOff className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={() => setAvModalOpen(true)}
              className="p-2.5 rounded-sm border bg-[#1c1711] hover:bg-[#272018] border-[#c9a14a]/25 text-[#f2ece1] cursor-pointer"
              title="Configurações de Voz & Vídeo"
            >
              <SlidersHorizontal className="w-4 h-4" />
            </button>

            {typeof document !== 'undefined' && document.pictureInPictureEnabled && (
              <button
                type="button"
                onClick={() => void handleTogglePiP()}
                disabled={!stageStream}
                className="p-2.5 rounded-sm border bg-[#1c1711] hover:bg-[#272018] border-[#c9a14a]/25 text-[#f2ece1] cursor-pointer disabled:opacity-40"
                title="Picture-in-Picture"
              >
                <PictureInPicture2 className="w-4 h-4" />
              </button>
            )}

            <button
              type="button"
              onClick={() => void handleToggleFullscreen()}
              disabled={!stageStream}
              className="p-2.5 rounded-sm border bg-[#1c1711] hover:bg-[#272018] border-[#c9a14a]/25 text-[#f2ece1] cursor-pointer disabled:opacity-40"
              title="Tela Cheia"
            >
              {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={() => void rtc.leaveRoom()}
              disabled={!inCall}
              className="px-3.5 py-2 rounded-sm bg-rose-700 hover:bg-rose-600 disabled:opacity-35 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <PhoneOff className="w-4 h-4" />
              <span className="hidden sm:inline">Desligar</span>
            </button>
          </div>
        </main>

        {/* RIGHT COLUMN: Participants (per-user volume) + Quick Chat */}
        <aside
          className={`${
            mobileRightOpen ? 'fixed inset-y-0 right-0 z-40 flex' : 'hidden lg:flex'
          } w-72 shrink-0 flex-col bg-[#0e0c09] border-l border-[#c9a14a]/20`}
        >
          <div className="px-2 pt-2 border-b border-[#c9a14a]/15 flex items-center justify-between gap-1">
            <div className="flex flex-1 gap-1">
              <button
                type="button"
                onClick={() => setRightTab('participantes')}
                className={`flex-1 py-2 text-[11px] font-medium border-b-2 inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                  rightTab === 'participantes' ? 'border-[#e6c678] text-[#e6c678]' : 'border-transparent text-[#9c9282] hover:text-[#f2ece1]'
                }`}
              >
                <Users className="w-3.5 h-3.5" /> Sala ({rtc.participants.length})
              </button>
              <button
                type="button"
                onClick={() => setRightTab('chat')}
                className={`flex-1 py-2 text-[11px] font-medium border-b-2 inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                  rightTab === 'chat' ? 'border-[#e6c678] text-[#e6c678]' : 'border-transparent text-[#9c9282] hover:text-[#f2ece1]'
                }`}
              >
                <MessageSquare className="w-3.5 h-3.5" /> Chat ({rtc.messages.length})
              </button>
            </div>
            <button type="button" onClick={() => setMobileRightOpen(false)} className="lg:hidden p-1.5 text-[#9c9282] cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>

          {rightTab === 'participantes' ? (
            <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
              {rtc.participants.length === 0 ? (
                <p className="text-xs text-[#8f8575] text-center py-8 px-3">
                  Entre na sala para ver participantes e ajustar o volume individual de cada voz.
                </p>
              ) : (
                rtc.participants.map((p) => {
                  const isMe = p.uid === user.uid;
                  const vol = userVolumes[p.uid] ?? 1;
                  return (
                    <div
                      key={p.uid}
                      className={`p-2.5 rounded-sm border bg-[#090807] space-y-2 ${
                        p.speaking
                          ? 'border-emerald-400/70 shadow-[0_0_0_1px_rgba(52,211,153,0.3)]'
                          : 'border-[#c9a14a]/16'
                      }`}
                    >
                      <div className="flex items-center gap-2.5">
                        <div className="relative w-8 h-8 rounded-full bg-[#1d1813] border border-[#c9a14a]/25 overflow-hidden shrink-0 flex items-center justify-center">
                          {p.avatarUrl ? (
                            <img src={p.avatarUrl} alt={p.displayName} className="w-full h-full object-cover" />
                          ) : (
                            <span className="font-display text-xs" style={{ color: p.accentColor }}>
                              {p.displayName.slice(0, 1).toUpperCase()}
                            </span>
                          )}
                          <span className={`absolute right-0 bottom-0 w-2 h-2 rounded-full border border-[#090807] ${STATUS_DOT_CLASSES[p.status]}`} />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <p className="text-xs font-medium text-[#f2ece1] truncate">
                              {p.displayName}
                              {isMe && <span className="text-[10px] text-[#8f8575]"> (você)</span>}
                            </p>
                            {p.screenSharing && (
                              <span className="px-1 py-0.5 text-[8px] font-bold bg-rose-700 text-white rounded-sm shrink-0">
                                LIVE
                              </span>
                            )}
                          </div>
                          <p className="text-[10px] text-[#8f8575] truncate">
                            {p.bio || STATUS_LABELS[p.status]}
                          </p>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {p.cameraOn && <Video className="w-3 h-3 text-[#e6c678]" />}
                          {p.deafened ? (
                            <HeadphoneOff className="w-3.5 h-3.5 text-rose-400" />
                          ) : p.muted ? (
                            <MicOff className="w-3.5 h-3.5 text-rose-400" />
                          ) : (
                            <Mic className={`w-3.5 h-3.5 ${p.speaking ? 'text-emerald-400' : 'text-[#8f8575]'}`} />
                          )}
                        </div>
                      </div>

                      {!isMe && (
                        <div className="flex items-center gap-2 pt-0.5">
                          <Volume2 className="w-3 h-3 text-[#8f8575] shrink-0" />
                          <input
                            type="range"
                            min={0}
                            max={1}
                            step={0.05}
                            value={vol}
                            onChange={(e) => setUserVolumes((prev) => ({ ...prev, [p.uid]: Number(e.target.value) }))}
                            className="flex-1 h-1 accent-[#c9a14a] cursor-pointer"
                            aria-label={`Volume de ${p.displayName}`}
                          />
                          <span className="text-[10px] font-mono text-[#a69c8c] w-7 text-right">
                            {Math.round(vol * 100)}%
                          </span>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          ) : (
            <div className="flex-1 flex flex-col min-h-0">
              <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
                {rtc.messages.length === 0 ? (
                  <p className="text-xs text-[#8f8575] text-center py-6">
                    Chat rápido da call (últimas 30 mensagens).
                  </p>
                ) : (
                  rtc.messages.map((m) => (
                    <div key={m.id} className="space-y-0.5">
                      <div className="flex items-baseline gap-1.5">
                        <span className="text-xs font-semibold" style={{ color: m.accentColor }}>
                          {m.authorName}
                        </span>
                        <span className="text-[10px] text-[#6d6558]">
                          {new Date(m.ts).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      </div>
                      <p className="text-xs text-[#dfd7ca] break-words leading-relaxed">{m.text}</p>
                    </div>
                  ))
                )}
              </div>
              <form onSubmit={handleSendChat} className="p-2.5 border-t border-[#c9a14a]/15 flex gap-1.5">
                <input
                  type="text"
                  maxLength={500}
                  disabled={!inCall}
                  placeholder={inCall ? 'Mensagem rápida...' : 'Entre na sala primeiro'}
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-[#090807] border border-[#c9a14a]/22 focus:border-[#e6c678] outline-none text-[#f2ece1] rounded-sm disabled:opacity-45"
                />
                <button
                  type="submit"
                  disabled={!inCall || !chatInput.trim()}
                  className="px-2.5 py-1.5 bg-[#c9a14a] hover:bg-[#dfb963] disabled:opacity-40 text-[#090807] rounded-sm cursor-pointer"
                  aria-label="Enviar"
                >
                  <Send className="w-3.5 h-3.5" />
                </button>
              </form>
            </div>
          )}
        </aside>
      </div>

      {/* Modals */}
      {editingProfile && (
        <StreamingProfileModal
          open={Boolean(editingProfile)}
          profile={editingProfile}
          title={editingProfileTitle}
          onClose={() => setEditingProfile(null)}
          onSaved={(updated) => setProfiles((prev) => ({ ...prev, [updated.uid]: updated }))}
        />
      )}

      <StreamingShareModal
        open={shareModalOpen}
        channelName={activeChannel?.name || 'Canal'}
        channelMaxBitrateKbps={activeChannel?.maxBitrateKbps || 8000}
        initialOptions={rtc.shareOptions}
        onClose={() => setShareModalOpen(false)}
        onStart={(opts) => {
          setShareModalOpen(false);
          setSelectedSource('screen');
          void rtc.startScreenShare(opts);
        }}
      />

      <StreamingAvSettingsModal
        open={avModalOpen}
        settings={rtc.avSettings}
        micLevel={rtc.micLevel}
        onClose={() => setAvModalOpen(false)}
        onApply={(next) => void rtc.updateAvSettings(next)}
      />

      {isAdmin && (
        <StreamingAdminModal
          open={adminModalOpen}
          adminUid={user.uid}
          channels={channels}
          config={config}
          profiles={profiles}
          signalingMode={rtc.signalingMode}
          activeChannel={activeChannel}
          participants={rtc.participants}
          hostInfo={rtc.hostInfo}
          statsMap={rtc.statsMap}
          iceLogs={rtc.iceLogs}
          onClose={() => setAdminModalOpen(false)}
          onForceEndStream={rtc.adminForceEndStream}
          onActionUser={rtc.adminActionUser}
          onEditProfile={(prof) => {
            setAdminModalOpen(false);
            setEditingProfileTitle(`Editar Perfil (Admin): ${prof.displayName}`);
            setEditingProfile(prof);
          }}
        />
      )}
    </section>
  );
}
