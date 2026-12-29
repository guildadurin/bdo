import {
  AlertTriangle,
  Headphones,
  HeadphoneOff,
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
  Users,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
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
import { StreamingProfileModal } from './StreamingProfileModal';
import { StreamingShareModal } from './StreamingShareModal';

function RemoteUserAudio({
  stream,
  volume,
  deafened,
}: {
  stream: MediaStream;
  volume: number;
  deafened: boolean;
}) {
  const ref = useRef<HTMLAudioElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.srcObject = stream;
    el.volume = deafened ? 0 : Math.max(0, Math.min(1, volume));
    void el.play().catch(() => {});
  }, [stream, volume, deafened]);

  return <audio ref={ref} autoPlay playsInline className="hidden" />;
}

export default function StreamingPage() {
  const { user, isAdmin, familyName, signInWithGoogle } = useAuth();

  const [channels, setChannels] = useState<StreamingChannel[]>(DEFAULT_STREAMING_CHANNELS);
  const [config, setConfig] = useState<StreamingConfig>(DEFAULT_STREAMING_CONFIG);
  const [profiles, setProfiles] = useState<Record<string, StreamingProfile>>({});
  const [selectedChannelId, setSelectedChannelId] = useState<string>(DEFAULT_STREAMING_CHANNELS[0].id);

  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [adminModalOpen, setAdminModalOpen] = useState(false);
  const [mobileLeftOpen, setMobileLeftOpen] = useState(false);
  const [mobileRightOpen, setMobileRightOpen] = useState(false);
  const [rightTab, setRightTab] = useState<'participantes' | 'chat'>('participantes');

  // Stage / playback state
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

  const activeChannel = useMemo(
    () => channels.find((c) => c.id === selectedChannelId) || channels[0] || null,
    [channels, selectedChannelId]
  );

  const myProfile = useMemo<StreamingProfile | null>(() => {
    if (!user) return null;
    const saved = profiles[user.uid];
    if (saved) return saved;
    return {
      uid: user.uid,
      displayName: (familyName || user.displayName || 'Aventureiro').slice(0, 40),
      handle: '',
      bio: '',
      status: 'online',
      accentColor: '#c9a14a',
      avatarUrl: user.photoURL || '',
      bannerUrl: '',
    };
  }, [user, profiles, familyName]);

  const databaseUrl = useMemo(() => resolveRealtimeDatabaseUrl(config), [config]);

  const rtc = useStreamingRtc({
    activeChannel,
    myUid: user?.uid || null,
    myProfile,
    config,
    databaseUrl,
  });

  // Determine active stream shown on center stage
  const stageStream = useMemo<MediaStream | null>(() => {
    if (selectedSource === 'screen') {
      if (rtc.screenSharing && rtc.localScreenStream) return rtc.localScreenStream;
      if (rtc.remoteScreenStream) return rtc.remoteScreenStream;
      // Fallback to first remote camera or local camera if no screen share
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

  // Bind stage video + autoplay check + black-screen detector
  useEffect(() => {
    const video = stageVideoRef.current;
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

    const tryPlay = async () => {
      try {
        await video.play();
        setAutoplayBlocked(false);
      } catch {
        // Fallback: try muted autoplay and show clear CTA button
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

    // Only run black/frozen frame shield on remote screen streams with video tracks
    if (isLocalPreview || stageStream.getVideoTracks().length === 0) return;

    let frameSeen = false;
    let cancelRaf = false;
    const vidWithCb = video as HTMLVideoElement & {
      requestVideoFrameCallback?: (cb: () => void) => number;
      cancelVideoFrameCallback?: (handle: number) => void;
    };
    let handle: number | undefined;
    if (typeof vidWithCb.requestVideoFrameCallback === 'function') {
      handle = vidWithCb.requestVideoFrameCallback(() => {
        if (!cancelRaf) {
          frameSeen = true;
          setBlackFrameDetected(false);
        }
      });
    }

    const timer = window.setTimeout(() => {
      if (cancelRaf) return;
      if (!frameSeen && video.videoWidth === 0) {
        if (!blackFrameRetriedRef.current) {
          blackFrameRetriedRef.current = true;
          void rtc.reconnectScreenIce();
        }
        setBlackFrameDetected(true);
      }
    }, 4000);

    return () => {
      cancelRaf = true;
      window.clearTimeout(timer);
      if (handle !== undefined && typeof vidWithCb.cancelVideoFrameCallback === 'function') {
        vidWithCb.cancelVideoFrameCallback(handle);
      }
    };
  }, [stageStream, isLocalPreview]);

  // Keep stream volume/mute synced without resetting srcObject
  useEffect(() => {
    const video = stageVideoRef.current;
    if (!video || isLocalPreview) return;
    video.muted = streamMuted || rtc.deafened || autoplayBlocked;
    video.volume = Math.max(0, Math.min(1, streamVolume));
  }, [streamVolume, streamMuted, rtc.deafened, isLocalPreview, autoplayBlocked]);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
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
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await video.requestPictureInPicture();
      }
    } catch {
      // Ignore PiP rejection
    }
  };

  const handleToggleFullscreen = async () => {
    const target = stageContainerRef.current;
    if (!target) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await target.requestFullscreen();
      }
    } catch {
      // Ignore fullscreen rejection
    }
  };

  const handleSelectChannel = async (ch: StreamingChannel) => {
    setSelectedChannelId(ch.id);
    setMobileLeftOpen(false);
    setSelectedSource('screen');
    if (user) {
      await rtc.joinRoom(ch);
    }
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
    const cams: { uid: string; name: string }[] = [];
    if (rtc.localCameraStream && user) {
      cams.push({ uid: user.uid, name: `${myProfile?.displayName || 'Você'} (Câmera)` });
    }
    Object.keys(rtc.remoteCameraStreams).forEach((uid) => {
      const p = rtc.participants.find((x) => x.uid === uid);
      cams.push({ uid, name: `${p?.displayName || profiles[uid]?.displayName || 'Membro'} (Câmera)` });
    });
    return cams;
  }, [rtc.localCameraStream, rtc.remoteCameraStreams, rtc.participants, profiles, user, myProfile]);

  const inCall = Boolean(rtc.joinedRoomId);

  if (!user) {
    return (
      <section className="max-w-3xl mx-auto px-5 py-20 text-center space-y-6">
        <div className="inline-flex items-center gap-2 px-3 py-1 bg-[#c9a14a]/12 border border-[#c9a14a]/30 text-[#e6c678] text-xs uppercase tracking-[0.18em]">
          <Radio className="w-3.5 h-3.5" />
          Salão de Voz &amp; Transmissões
        </div>
        <h1 className="font-display text-3xl md:text-4xl font-semibold text-[#f2ece1] tracking-wide">
          Streaming e Call da Guilda Durin
        </h1>
        <p className="text-sm text-[#b9afa0] max-w-xl mx-auto leading-relaxed">
          Transmissão de tela e call de voz em <strong className="text-[#e6c678]">WebRTC P2P real</strong>{' '}
          (sem passar vídeo ou áudio pelo banco de dados), com codec H.264, seleção de 480p/720p/1080p e canais organizados como no Discord Web.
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
      {/* Hidden per-user audio elements for individual volume sliders */}
      {Object.entries(rtc.remoteAudioStreams).map(([uid, stream]) => (
        <RemoteUserAudio
          key={uid}
          stream={stream}
          volume={userVolumes[uid] ?? 1}
          deafened={rtc.deafened}
        />
      ))}

      {/* Top compact header strip */}
      <div className="h-11 shrink-0 px-3 md:px-4 border-b border-[#c9a14a]/20 bg-[#100d0a] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => setMobileLeftOpen(true)}
            className="lg:hidden p-1.5 text-[#cfc6b6] hover:text-[#f2ece1] cursor-pointer"
            aria-label="Abrir canais"
          >
            <PanelLeft className="w-4 h-4" />
          </button>
          <Radio className="w-4 h-4 text-[#e6c678] shrink-0" />
          <span className="font-display text-xs md:text-sm tracking-[0.1em] text-[#f2ece1] truncate">
            {activeChannel?.name || 'Streaming e Call'}
          </span>
          {hostParticipant && (
            <span className="ml-1 px-1.5 py-0.5 text-[10px] font-bold bg-rose-700 text-white rounded-sm tracking-wider shrink-0">
              AO VIVO
            </span>
          )}
          <span className="hidden sm:inline text-[11px] text-[#8f8575] truncate">
            • {rtc.participants.length} na sala
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {rtc.primaryScreenStats && (
            <span className="hidden md:inline-flex items-center gap-1.5 px-2 py-0.5 text-[10px] font-mono bg-[#181410] border border-[#c9a14a]/25 text-[#e6c678] rounded-sm">
              {rtc.primaryScreenStats.width > 0
                ? `${rtc.primaryScreenStats.width}×${rtc.primaryScreenStats.height}`
                : 'Conectando'}
              {' • '}
              {rtc.primaryScreenStats.fps}fps
              {' • '}
              {rtc.primaryScreenStats.bitrateKbps} kbps
              {' • '}
              {rtc.primaryScreenStats.codec}
              {' • '}
              {rtc.primaryScreenStats.candidateType}
            </span>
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
          <button
            type="button"
            onClick={() => setMobileRightOpen(true)}
            className="lg:hidden p-1.5 text-[#cfc6b6] hover:text-[#f2ece1] cursor-pointer"
            aria-label="Abrir participantes e chat"
          >
            <PanelRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Main 3-column Discord Web Body */}
      <div className="flex-1 flex min-h-0 overflow-hidden relative">
        {/* LEFT COLUMN: Channels + Profile Footer */}
        <aside
          className={`${
            mobileLeftOpen ? 'fixed inset-y-0 left-0 z-40 flex' : 'hidden lg:flex'
          } w-64 shrink-0 flex-col bg-[#0e0c09] border-r border-[#c9a14a]/20`}
        >
          <div className="px-3 py-2.5 border-b border-[#c9a14a]/15 flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#a69c8c]">
              Canais de Voz &amp; Stream
            </span>
            <button
              type="button"
              onClick={() => setMobileLeftOpen(false)}
              className="lg:hidden p-1 text-[#9c9282] hover:text-[#f2ece1] cursor-pointer"
              aria-label="Fechar canais"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-2 space-y-1">
            {channels.map((ch) => {
              const isSelected = activeChannel?.id === ch.id;
              const isJoinedHere = rtc.joinedRoomId === ch.id;
              return (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => void handleSelectChannel(ch)}
                  className={`w-full text-left px-2.5 py-2 rounded-sm transition-colors cursor-pointer space-y-0.5 border ${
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
                    {isJoinedHere && (
                      <span className="text-[10px] font-mono text-emerald-400 shrink-0">
                        {rtc.participants.length}
                      </span>
                    )}
                  </div>
                  <p className="text-[10px] text-[#7e7566] truncate pl-5">
                    {ch.description || `Máx. ${ch.maxBitrateKbps} kbps`}
                  </p>
                  {isJoinedHere && hostParticipant && (
                    <div className="pl-5 pt-1 flex items-center gap-1.5">
                      <span className="px-1.5 py-0.5 text-[9px] font-bold bg-rose-700 text-white rounded-sm">
                        AO VIVO
                      </span>
                      <span className="text-[10px] text-[#cfc6b6] truncate">
                        {hostParticipant.displayName}
                      </span>
                    </div>
                  )}
                </button>
              );
            })}
          </div>

          {/* Signaling status hint (compact) */}
          <div className="px-3 py-2 border-t border-[#c9a14a]/12 text-[10px] text-[#8f8575] flex items-center justify-between">
            <span className="truncate">
              {inCall
                ? rtc.signalingMode === 'rtdb'
                  ? 'Sinalização: RTDB'
                  : 'Sinalização: SDP/ICE'
                : 'Desconectado'}
            </span>
            <span className="font-mono text-[#c9a14a]">
              {activeChannel?.maxBitrateKbps || 6000}k
            </span>
          </div>

          {/* User Profile Bar (Discord bottom-left) */}
          {myProfile && (
            <div className="p-2.5 bg-[#090807] border-t border-[#c9a14a]/20 flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setProfileModalOpen(true)}
                className="relative w-9 h-9 rounded-full bg-[#1e1914] border border-[#c9a14a]/35 overflow-hidden shrink-0 cursor-pointer flex items-center justify-center"
                title="Editar perfil"
              >
                {myProfile.avatarUrl ? (
                  <img src={myProfile.avatarUrl} alt={myProfile.displayName} className="w-full h-full object-cover" />
                ) : (
                  <span className="font-display text-sm text-[#e6c678]">
                    {myProfile.displayName.slice(0, 1).toUpperCase()}
                  </span>
                )}
                <span
                  className={`absolute right-0 bottom-0 w-2.5 h-2.5 rounded-full border-2 border-[#090807] ${STATUS_DOT_CLASSES[myProfile.status]}`}
                />
              </button>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-medium text-[#f2ece1] truncate">
                  {myProfile.displayName}
                </p>
                <p className="text-[10px] text-[#8f8575] truncate">
                  {myProfile.handle ? `@${myProfile.handle}` : STATUS_LABELS[myProfile.status]}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setProfileModalOpen(true)}
                className="p-1.5 text-[#a69c8c] hover:text-[#e6c678] cursor-pointer"
                title="Editar Perfil"
                aria-label="Editar Perfil"
              >
                <Settings className="w-4 h-4" />
              </button>
            </div>
          )}
        </aside>

        {/* CENTER STAGE: Video Player + Alerts */}
        <main className="flex-1 flex flex-col min-w-0 bg-[#070605] relative overflow-hidden">
          {/* Notices / Errors / P2P Topology Warning */}
          <div className="space-y-1 px-3 pt-2 shrink-0 z-10">
            {showP2pWarning && (
              <div className="flex items-center gap-2 px-3 py-1.5 text-xs text-amber-200 bg-amber-950/55 border border-amber-500/40 rounded-sm">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Aviso P2P: há <strong>{viewerCount} espectadores</strong> simultâneos assistindo. Em P2P puro, o upload do host multiplica por espectador — reduza para 720p/480p se notar travamentos.
                </span>
              </div>
            )}
            {rtc.errorMsg && (
              <div className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs text-rose-200 bg-rose-950/60 border border-rose-500/40 rounded-sm">
                <span>{rtc.errorMsg}</span>
                <button type="button" onClick={rtc.clearError} className="cursor-pointer p-0.5">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
            {rtc.noticeMsg && (
              <div className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs text-[#f2ece1] bg-[#1d1812] border border-[#c9a14a]/35 rounded-sm">
                <span>{rtc.noticeMsg}</span>
                <button type="button" onClick={rtc.clearNotice} className="cursor-pointer p-0.5">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          {/* Video Stage Container */}
          <div
            ref={stageContainerRef}
            className="flex-1 relative flex items-center justify-center m-2 md:m-3 rounded-sm bg-[#0c0a08] border border-[#c9a14a]/20 overflow-hidden group"
          >
            {stageStream ? (
              <>
                <video
                  ref={stageVideoRef}
                  autoPlay
                  playsInline
                  className="w-full h-full object-contain bg-black"
                />

                {/* Autoplay Blocked Clear CTA */}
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

                {/* Frozen / Black Screen Recovery Banner */}
                {(blackFrameDetected || rtc.needsIceReconnect) && !isLocalPreview && (
                  <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 px-3.5 py-2 bg-[#1a110e]/95 border border-rose-500/50 rounded-sm text-xs text-rose-100 shadow-lg">
                    <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                    <span>
                      {blackFrameDetected
                        ? 'Aguardando primeiro quadro de vídeo (ICE reiniciado).'
                        : 'Conexão ICE instável.'}
                    </span>
                    <button
                      type="button"
                      onClick={() => void rtc.reconnectScreenIce()}
                      className="px-2.5 py-1 bg-rose-700 hover:bg-rose-600 text-white rounded-sm cursor-pointer inline-flex items-center gap-1 font-medium"
                    >
                      <RefreshCw className="w-3 h-3" />
                      Reconectar ICE
                    </button>
                  </div>
                )}

                {/* Top-left live source badge */}
                <div className="absolute top-3 left-3 z-10 flex items-center gap-2 opacity-90">
                  <span className="px-2 py-0.5 text-[10px] font-bold bg-rose-700/90 text-white rounded-sm tracking-wider">
                    {isLocalPreview ? 'SUA PRÉVIA' : 'AO VIVO'}
                  </span>
                  {selectedSource === 'screen' && hostParticipant && (
                    <span className="px-2 py-0.5 text-[11px] bg-black/70 text-[#f2ece1] rounded-sm border border-white/10">
                      {hostParticipant.displayName}
                    </span>
                  )}
                </div>

                {/* Hover Control Overlay */}
                <div className="absolute inset-x-0 bottom-0 p-3 bg-gradient-to-t from-black/88 via-black/45 to-transparent opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity flex items-center justify-between gap-3 z-10">
                  <div className="flex items-center gap-2">
                    {!isLocalPreview && (
                      <>
                        <button
                          type="button"
                          onClick={() => setStreamMuted((m) => !m)}
                          className="p-1.5 bg-black/60 hover:bg-black/85 text-[#f2ece1] rounded-sm cursor-pointer"
                          title={streamMuted ? 'Ativar som da transmissão' : 'Silenciar transmissão'}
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
                      <RefreshCw className="w-3 h-3" />
                      Reconectar ICE
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {typeof document !== 'undefined' && document.pictureInPictureEnabled && (
                      <button
                        type="button"
                        onClick={() => void handleTogglePiP()}
                        className="p-1.5 bg-black/60 hover:bg-black/85 text-[#f2ece1] rounded-sm cursor-pointer"
                        title="Picture-in-Picture"
                      >
                        <PictureInPicture2 className="w-4 h-4" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleToggleFullscreen()}
                      className="p-1.5 bg-black/60 hover:bg-black/85 text-[#f2ece1] rounded-sm cursor-pointer"
                      title="Tela cheia"
                    >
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
                      Nenhuma tela sendo transmitida no momento. Clique em <strong className="text-[#e6c678]">Compartilhar Tela</strong> abaixo para transmitir em P2P com H.264.
                    </p>
                    <button
                      type="button"
                      onClick={() => setShareModalOpen(true)}
                      className="px-5 py-2.5 text-xs font-semibold bg-[#c9a14a] hover:bg-[#dfb963] text-[#090807] rounded-sm cursor-pointer inline-flex items-center gap-2"
                    >
                      <MonitorUp className="w-4 h-4" />
                      Compartilhar Tela
                    </button>
                  </>
                ) : (
                  <>
                    <h2 className="font-display text-lg text-[#f2ece1] tracking-wide">
                      Escolha um canal para entrar
                    </h2>
                    <p className="text-xs text-[#9c9282] leading-relaxed">
                      Entre em <strong className="text-[#e6c678]">{activeChannel?.name}</strong> para conversar por voz, assistir transmissões ou compartilhar sua tela.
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

          {/* Viewer Source Selector Strip (screen or cameras) */}
          {(rtc.screenSharing || rtc.remoteScreenStream || availableCameras.length > 0) && (
            <div className="px-3 pb-2 flex items-center gap-1.5 overflow-x-auto shrink-0">
              <button
                type="button"
                onClick={() => setSelectedSource('screen')}
                className={`px-2.5 py-1 text-[11px] rounded-sm border whitespace-nowrap cursor-pointer ${
                  selectedSource === 'screen'
                    ? 'bg-[#c9a14a]/20 border-[#e6c678] text-[#f2ece1]'
                    : 'bg-[#12100d] border-[#c9a14a]/18 text-[#a69c8c] hover:text-[#f2ece1]'
                }`}
              >
                Tela do Host {hostParticipant ? `(${hostParticipant.displayName})` : ''}
              </button>
              {availableCameras.map((cam) => (
                <button
                  key={cam.uid}
                  type="button"
                  onClick={() => setSelectedSource(cam.uid)}
                  className={`px-2.5 py-1 text-[11px] rounded-sm border whitespace-nowrap cursor-pointer ${
                    selectedSource === cam.uid
                      ? 'bg-[#c9a14a]/20 border-[#e6c678] text-[#f2ece1]'
                      : 'bg-[#12100d] border-[#c9a14a]/18 text-[#a69c8c] hover:text-[#f2ece1]'
                  }`}
                >
                  {cam.name}
                </button>
              ))}
            </div>
          )}

          {/* BOTTOM CONTROL BAR (Discord Web) */}
          <div className="h-16 shrink-0 px-3 md:px-5 bg-[#100d0a] border-t border-[#c9a14a]/22 flex items-center justify-center gap-2 sm:gap-3 flex-wrap">
            <button
              type="button"
              onClick={() => {
                if (!inCall && activeChannel) {
                  void rtc.joinRoom(activeChannel);
                  return;
                }
                if (rtc.screenSharing) {
                  void rtc.stopLocalScreenShare();
                } else {
                  setShareModalOpen(true);
                }
              }}
              className={`px-3.5 py-2 rounded-sm text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer border transition-colors ${
                rtc.screenSharing
                  ? 'bg-rose-700 hover:bg-rose-600 border-rose-500 text-white'
                  : 'bg-[#1c1711] hover:bg-[#272018] border-[#c9a14a]/30 text-[#f2ece1]'
              }`}
              title={rtc.screenSharing ? 'Parar transmissão' : 'Compartilhar tela'}
            >
              {rtc.screenSharing ? <MonitorOff className="w-4 h-4" /> : <MonitorUp className="w-4 h-4 text-[#e6c678]" />}
              <span className="hidden sm:inline">
                {rtc.screenSharing ? 'Parar Tela' : 'Compartilhar Tela'}
              </span>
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
              title={rtc.muted ? 'Ativar Microfone' : 'Silenciar Microfone'}
              aria-label={rtc.muted ? 'Ativar Microfone' : 'Silenciar Microfone'}
            >
              {rtc.muted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={rtc.toggleDeafen}
              disabled={!inCall}
              className={`p-2.5 rounded-sm border cursor-pointer disabled:opacity-40 transition-colors ${
                rtc.deafened
                  ? 'bg-rose-900/60 border-rose-500/50 text-rose-200'
                  : 'bg-[#1c1711] hover:bg-[#272018] border-[#c9a14a]/25 text-[#f2ece1]'
              }`}
              title={rtc.deafened ? 'Reativar Áudio' : 'Ensurdecer'}
              aria-label={rtc.deafened ? 'Reativar Áudio' : 'Ensurdecer'}
            >
              {rtc.deafened ? <HeadphoneOff className="w-4 h-4" /> : <Headphones className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={() => void rtc.toggleCamera()}
              disabled={!inCall}
              className={`p-2.5 rounded-sm border cursor-pointer disabled:opacity-40 transition-colors ${
                rtc.cameraOn
                  ? 'bg-[#c9a14a]/25 border-[#e6c678] text-[#e6c678]'
                  : 'bg-[#1c1711] hover:bg-[#272018] border-[#c9a14a]/25 text-[#f2ece1]'
              }`}
              title={rtc.cameraOn ? 'Desligar Câmera' : 'Ligar Câmera'}
              aria-label={rtc.cameraOn ? 'Desligar Câmera' : 'Ligar Câmera'}
            >
              {rtc.cameraOn ? <Video className="w-4 h-4" /> : <VideoOff className="w-4 h-4" />}
            </button>

            {typeof document !== 'undefined' && document.pictureInPictureEnabled && (
              <button
                type="button"
                onClick={() => void handleTogglePiP()}
                disabled={!stageStream}
                className="p-2.5 rounded-sm border bg-[#1c1711] hover:bg-[#272018] border-[#c9a14a]/25 text-[#f2ece1] cursor-pointer disabled:opacity-40"
                title="Picture-in-Picture"
                aria-label="Picture-in-Picture"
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
              aria-label="Tela Cheia"
            >
              {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={() => void rtc.leaveRoom()}
              disabled={!inCall}
              className="px-3.5 py-2 rounded-sm bg-rose-700 hover:bg-rose-600 disabled:opacity-35 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              title="Desligar e limpar sinalização da sala"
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
                  rightTab === 'participantes'
                    ? 'border-[#e6c678] text-[#e6c678]'
                    : 'border-transparent text-[#9c9282] hover:text-[#f2ece1]'
                }`}
              >
                <Users className="w-3.5 h-3.5" />
                Sala ({rtc.participants.length})
              </button>
              <button
                type="button"
                onClick={() => setRightTab('chat')}
                className={`flex-1 py-2 text-[11px] font-medium border-b-2 inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                  rightTab === 'chat'
                    ? 'border-[#e6c678] text-[#e6c678]'
                    : 'border-transparent text-[#9c9282] hover:text-[#f2ece1]'
                }`}
              >
                <MessageSquare className="w-3.5 h-3.5" />
                Chat ({rtc.messages.length})
              </button>
            </div>
            <button
              type="button"
              onClick={() => setMobileRightOpen(false)}
              className="lg:hidden p-1.5 text-[#9c9282] hover:text-[#f2ece1] cursor-pointer"
              aria-label="Fechar painel direito"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {rightTab === 'participantes' ? (
            <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
              {rtc.participants.length === 0 ? (
                <p className="text-xs text-[#8f8575] text-center py-8 px-3">
                  Entre na sala para ver participantes e controlar o volume individual de cada voz.
                </p>
              ) : (
                rtc.participants.map((p) => {
                  const isMe = p.uid === user.uid;
                  const vol = userVolumes[p.uid] ?? 1;
                  return (
                    <div
                      key={p.uid}
                      className={`p-2.5 rounded-sm border bg-[#090807] space-y-2 transition-colors ${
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
                          <span
                            className={`absolute right-0 bottom-0 w-2 h-2 rounded-full border border-[#090807] ${STATUS_DOT_CLASSES[p.status]}`}
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <p className="text-xs font-medium text-[#f2ece1] truncate">
                              {p.displayName}
                              {isMe && <span className="text-[10px] text-[#8f8575]"> (você)</span>}
                            </p>
                            {p.screenSharing && (
                              <span className="px-1 py-0.5 text-[9px] font-bold bg-rose-700 text-white rounded-sm shrink-0">
                                LIVE
                              </span>
                            )}
                          </div>
                          <p className="text-[10px] text-[#8f8575] truncate">
                            {p.bio || STATUS_LABELS[p.status]}
                          </p>
                        </div>
                        <div className="flex items-center gap-1 text-[#9c9282] shrink-0">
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
                            onChange={(e) =>
                              setUserVolumes((prev) => ({
                                ...prev,
                                [p.uid]: Number(e.target.value),
                              }))
                            }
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
                    Chat rápido da call (mantém até as últimas 30 mensagens).
                  </p>
                ) : (
                  rtc.messages.map((m) => (
                    <div key={m.id} className="space-y-0.5">
                      <div className="flex items-baseline gap-1.5">
                        <span className="text-xs font-semibold" style={{ color: m.accentColor }}>
                          {m.authorName}
                        </span>
                        <span className="text-[10px] text-[#6d6558]">
                          {new Date(m.ts).toLocaleTimeString('pt-BR', {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>
                      <p className="text-xs text-[#dfd7ca] break-words leading-relaxed">
                        {m.text}
                      </p>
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
                  aria-label="Enviar mensagem"
                >
                  <Send className="w-3.5 h-3.5" />
                </button>
              </form>
            </div>
          )}
        </aside>
      </div>

      {/* Modals */}
      {myProfile && (
        <StreamingProfileModal
          open={profileModalOpen}
          profile={myProfile}
          onClose={() => setProfileModalOpen(false)}
          onSaved={(updated) =>
            setProfiles((prev) => ({ ...prev, [updated.uid]: updated }))
          }
        />
      )}

      <StreamingShareModal
        open={shareModalOpen}
        channelName={activeChannel?.name || 'Canal'}
        channelMaxBitrateKbps={activeChannel?.maxBitrateKbps || 6000}
        initialOptions={rtc.shareOptions}
        onClose={() => setShareModalOpen(false)}
        onStart={(opts) => {
          setShareModalOpen(false);
          setSelectedSource('screen');
          void rtc.startScreenShare(opts);
        }}
      />

      {isAdmin && (
        <StreamingAdminModal
          open={adminModalOpen}
          adminUid={user.uid}
          channels={channels}
          config={config}
          signalingMode={rtc.signalingMode}
          activeChannel={activeChannel}
          participants={rtc.participants}
          hostInfo={rtc.hostInfo}
          statsMap={rtc.statsMap}
          iceLogs={rtc.iceLogs}
          onClose={() => setAdminModalOpen(false)}
          onForceEndStream={rtc.adminForceEndStream}
          onActionUser={rtc.adminActionUser}
        />
      )}
    </section>
  );
}
