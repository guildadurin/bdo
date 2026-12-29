import type { User } from 'firebase/auth';
import {
  ConnectionState,
  Room,
  RoomEvent,
  Track,
  type LocalTrackPublication,
  type RemoteParticipant,
  type RemoteTrack,
  type RemoteTrackPublication,
  type VideoCodec,
} from 'livekit-client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createSignalingClient, type SignalingClient } from './streamingSignaling';
import {
  DEFAULT_AV_SETTINGS,
  RESOLUTION_PRESETS,
  type AdminActionType,
  type AudioVideoSettings,
  type IceLogEntry,
  type PeerStats,
  type RoomHostInfo,
  type RoomMessage,
  type RoomParticipant,
  type StreamingChannel,
  type StreamingConfig,
  type StreamingProfile,
  type StreamShareOptions,
} from './streamingTypes';

export interface UseLiveKitRtcParams {
  activeChannel: StreamingChannel | null;
  user: User | null;
  myProfile: StreamingProfile | null;
  config: StreamingConfig;
  databaseUrl: string;
}

export function resolveLiveKitTokenEndpoint(config: StreamingConfig): string {
  const custom = (config.livekitTokenUrl || '').trim().replace(/\/$/, '');
  if (custom && /^https:\/\//i.test(custom)) return custom;
  return '/api/livekit/token';
}

export async function probeLiveKitTokenEndpoint(
  config: StreamingConfig
): Promise<{ ok: boolean; configured: boolean; endpoint: string; detail: string }> {
  const endpoint = resolveLiveKitTokenEndpoint(config);
  const statusUrl = endpoint.endsWith('/token')
    ? `${endpoint.slice(0, -6)}/status`
    : `${endpoint}/status`;
  try {
    const res = await fetch(statusUrl, { cache: 'no-store' });
    if (!res.ok) {
      return {
        ok: false,
        configured: false,
        endpoint,
        detail: `Endpoint respondeu HTTP ${res.status}. Verifique se o backend/Worker está publicado.`,
      };
    }
    const data = (await res.json()) as { configured?: boolean };
    if (data.configured) {
      return {
        ok: true,
        configured: true,
        endpoint,
        detail: 'LiveKit Cloud pronto! SFU e TURN globais ativos para qualquer rede (4G/5G/Wi-Fi).',
      };
    }
    return {
      ok: true,
      configured: false,
      endpoint,
      detail:
        'Endpoint ativo, mas faltam as variáveis secretas LIVEKIT_URL, LIVEKIT_API_KEY e LIVEKIT_API_SECRET no servidor/Worker.',
    };
  } catch {
    return {
      ok: false,
      configured: false,
      endpoint,
      detail:
        'Não foi possível acessar o endpoint de tokens. No Cloudflare, publique o Worker gratuito de token e cole a URL HTTPS acima.',
    };
  }
}

export function useLiveKitRtc({
  activeChannel,
  user,
  myProfile,
  config,
  databaseUrl,
}: UseLiveKitRtcParams) {
  const myUid = user?.uid || null;

  const [joinedRoomId, setJoinedRoomId] = useState<string | null>(null);
  const [livekitState, setLivekitState] = useState<ConnectionState>(ConnectionState.Disconnected);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [participants, setParticipants] = useState<RoomParticipant[]>([]);
  const [hostInfo, setHostInfo] = useState<RoomHostInfo | null>(null);
  const [messages, setMessages] = useState<RoomMessage[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  const [muted, setMuted] = useState(false);
  const [deafened, setDeafened] = useState(false);
  const [localSpeaking, setLocalSpeaking] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [cameraOn, setCameraOn] = useState(false);
  const [screenSharing, setScreenSharing] = useState(false);
  const [avSettings, setAvSettings] = useState<AudioVideoSettings>(DEFAULT_AV_SETTINGS);
  const [shareOptions, setShareOptions] = useState<StreamShareOptions>({
    title: '',
    resolution: 720,
    fps: 30,
    withAudio: true,
    contentMode: 'detail',
  });

  const [localScreenStream, setLocalScreenStream] = useState<MediaStream | null>(null);
  const [localCameraStream, setLocalCameraStream] = useState<MediaStream | null>(null);
  const [remoteScreenStream, setRemoteScreenStream] = useState<MediaStream | null>(null);
  const [remoteScreenHostUid, setRemoteScreenHostUid] = useState<string | null>(null);
  const [remoteAudioStreams, setRemoteAudioStreams] = useState<Record<string, MediaStream>>({});
  const [remoteCameraStreams, setRemoteCameraStreams] = useState<Record<string, MediaStream>>({});
  const [statsMap, setStatsMap] = useState<Record<string, PeerStats>>({});
  const [iceLogs, setIceLogs] = useState<IceLogEntry[]>([]);

  const roomRef = useRef<Room | null>(null);
  const signalingRef = useRef<SignalingClient | null>(null);
  const remoteScreenStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const meterStreamRef = useRef<MediaStream | null>(null);
  const speakingTimerRef = useRef<number | null>(null);
  const lastSpeakingWriteRef = useRef(0);
  const lastSpeakingSentRef = useRef(false);
  const lastStatsBytesRef = useRef<Record<string, { bytes: number; ts: number }>>({});

  const joinedRef = useRef<string | null>(null);
  const mutedRef = useRef(false);
  const deafenedRef = useRef(false);
  const cameraOnRef = useRef(false);
  const screenSharingRef = useRef(false);
  const avSettingsRef = useRef<AudioVideoSettings>(avSettings);
  const activeChannelRef = useRef<StreamingChannel | null>(activeChannel);
  const configRef = useRef<StreamingConfig>(config);
  const myProfileRef = useRef<StreamingProfile | null>(myProfile);
  const userRef = useRef<User | null>(user);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);
  useEffect(() => {
    deafenedRef.current = deafened;
  }, [deafened]);
  useEffect(() => {
    cameraOnRef.current = cameraOn;
  }, [cameraOn]);
  useEffect(() => {
    screenSharingRef.current = screenSharing;
  }, [screenSharing]);
  useEffect(() => {
    avSettingsRef.current = avSettings;
  }, [avSettings]);
  useEffect(() => {
    activeChannelRef.current = activeChannel;
  }, [activeChannel]);
  useEffect(() => {
    configRef.current = config;
  }, [config]);
  useEffect(() => {
    myProfileRef.current = myProfile;
  }, [myProfile]);
  useEffect(() => {
    userRef.current = user;
  }, [user]);

  const pushLog = useCallback((event: string, detail: string, peerUid = 'livekit-sfu') => {
    const entry: IceLogEntry = {
      id: `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      ts: Date.now(),
      peerUid,
      channelKind: 'screen',
      event,
      detail,
    };
    setIceLogs((prev) => [entry, ...prev].slice(0, 80));
  }, []);

  const stopSpeakingMonitor = useCallback(() => {
    if (speakingTimerRef.current) {
      window.clearInterval(speakingTimerRef.current);
      speakingTimerRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (meterStreamRef.current) {
      meterStreamRef.current.getTracks().forEach((t) => t.stop());
      meterStreamRef.current = null;
    }
    setLocalSpeaking(false);
    setMicLevel(0);
  }, []);

  const startSpeakingMonitorFromTrack = useCallback(
    (mediaTrack: MediaStreamTrack | null) => {
      stopSpeakingMonitor();
      if (!mediaTrack) return;
      try {
        const Ctx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!Ctx) return;
        const cloned = mediaTrack.clone();
        const stream = new MediaStream([cloned]);
        meterStreamRef.current = stream;
        const ctx = new Ctx();
        audioCtxRef.current = ctx;
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        source.connect(analyser);
        const data = new Uint8Array(analyser.frequencyBinCount);

        speakingTimerRef.current = window.setInterval(() => {
          if (mutedRef.current || deafenedRef.current) {
            setLocalSpeaking(false);
            setMicLevel(0);
            if (lastSpeakingSentRef.current) {
              lastSpeakingSentRef.current = false;
              lastSpeakingWriteRef.current = Date.now();
              void signalingRef.current?.updateParticipant({ speaking: false });
            }
            return;
          }
          analyser.getByteFrequencyData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i += 1) sum += data[i];
          const avg = sum / data.length;
          setMicLevel(Math.min(100, Math.round(avg * 2.2)));
          const speakingNow = avg > avSettingsRef.current.speakingThreshold;
          setLocalSpeaking(speakingNow);

          const now = Date.now();
          if (
            speakingNow !== lastSpeakingSentRef.current &&
            now - lastSpeakingWriteRef.current >= 1200
          ) {
            lastSpeakingSentRef.current = speakingNow;
            lastSpeakingWriteRef.current = now;
            void signalingRef.current?.updateParticipant({ speaking: speakingNow });
          }
        }, 120);
      } catch {
        // Ignore AudioContext restriction
      }
    },
    [stopSpeakingMonitor]
  );

  const stopLocalScreenShare = useCallback(async () => {
    const room = roomRef.current;
    if (room && room.state === ConnectionState.Connected) {
      try {
        await room.localParticipant.setScreenShareEnabled(false);
      } catch {
        // Ignore stop errors
      }
    }
    setLocalScreenStream(null);
    setScreenSharing(false);
    screenSharingRef.current = false;
    if (signalingRef.current) {
      await signalingRef.current.setHost(null);
      await signalingRef.current.updateParticipant({
        screenSharing: false,
        streamTitle: '',
        screenFps: 0,
        screenHeight: 0,
      });
    }
  }, []);

  const leaveRoom = useCallback(async () => {
    stopSpeakingMonitor();
    if (screenSharingRef.current && signalingRef.current) {
      await signalingRef.current.setHost(null).catch(() => {});
    }
    const room = roomRef.current;
    roomRef.current = null;
    if (room) {
      try {
        await room.disconnect(true);
      } catch {
        // Ignore disconnect errors
      }
    }
    remoteScreenStreamRef.current = null;
    setLocalScreenStream(null);
    setLocalCameraStream(null);
    setRemoteScreenStream(null);
    setRemoteScreenHostUid(null);
    setRemoteAudioStreams({});
    setRemoteCameraStreams({});
    setScreenSharing(false);
    screenSharingRef.current = false;
    setCameraOn(false);
    cameraOnRef.current = false;
    setLivekitState(ConnectionState.Disconnected);
    setStatsMap({});
    setParticipants([]);
    setHostInfo(null);
    setMessages([]);
    joinedRef.current = null;
    setJoinedRoomId(null);

    if (signalingRef.current) {
      const client = signalingRef.current;
      signalingRef.current = null;
      await client.leave();
    }
  }, [stopSpeakingMonitor]);

  const fetchToken = useCallback(async (roomId: string, displayName: string) => {
    const currentUser = userRef.current;
    if (!currentUser) throw new Error('Faça login com Google primeiro.');
    const idToken = await currentUser.getIdToken();
    const endpoint = resolveLiveKitTokenEndpoint(configRef.current);
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ roomId, displayName: displayName.slice(0, 40) }),
    });
    const payload = (await res.json().catch(() => ({}))) as {
      token?: string;
      url?: string;
      error?: string;
    };
    if (res.status === 503) {
      setNeedsSetup(true);
      throw new Error(
        payload.error ||
          'LiveKit Cloud ainda não configurado. Adicione LIVEKIT_URL, LIVEKIT_API_KEY e LIVEKIT_API_SECRET no servidor ou Worker.'
      );
    }
    if (!res.ok || !payload.token || !payload.url) {
      throw new Error(payload.error || `Falha ao gerar token LiveKit (HTTP ${res.status}).`);
    }
    setNeedsSetup(false);
    return { token: payload.token, url: payload.url };
  }, []);

  const joinRoom = useCallback(
    async (channel: StreamingChannel) => {
      if (!myUid || !myProfile || !userRef.current) {
        setErrorMsg('Entre com sua conta Google para conectar à sala de voz.');
        return;
      }
      setErrorMsg(null);
      setNoticeMsg(null);

      if (joinedRef.current === channel.id) return;
      if (joinedRef.current) {
        await leaveRoom();
      }

      pushLog('token-req', `Solicitando token LiveKit Cloud para "${channel.name}"...`);
      let creds: { token: string; url: string };
      try {
        creds = await fetchToken(channel.id, myProfile.displayName);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Falha ao conectar no LiveKit Cloud.';
        setErrorMsg(msg);
        pushLog('token-error', msg);
        return;
      }

      const room = new Room({
        adaptiveStream: true,
        dynacast: true,
        audioCaptureDefaults: {
          deviceId: avSettingsRef.current.micDeviceId || undefined,
          echoCancellation: avSettingsRef.current.echoCancellation,
          noiseSuppression: avSettingsRef.current.noiseSuppression,
          autoGainControl: avSettingsRef.current.autoGainControl,
        },
        videoCaptureDefaults: {
          deviceId: avSettingsRef.current.cameraDeviceId || undefined,
          resolution: { width: 640, height: 360, frameRate: 24 },
        },
        publishDefaults: {
          videoCodec: 'h264',
          dtx: true,
          red: true,
        },
      });
      roomRef.current = room;

      const handleSubscribed = (
        track: RemoteTrack,
        pub: RemoteTrackPublication,
        participant: RemoteParticipant
      ) => {
        const mTrack = track.mediaStreamTrack;
        if (!mTrack) return;

        if (
          pub.source === Track.Source.ScreenShare ||
          pub.source === Track.Source.ScreenShareAudio
        ) {
          const prevTracks = remoteScreenStreamRef.current?.getTracks() || [];
          const merged = new Map<string, MediaStreamTrack>();
          prevTracks.forEach((t) => {
            if (t.readyState === 'live') merged.set(t.id, t);
          });
          merged.set(mTrack.id, mTrack);
          const combined = new MediaStream(Array.from(merged.values()));
          remoteScreenStreamRef.current = combined;
          setRemoteScreenStream(combined);
          setRemoteScreenHostUid(participant.identity);
          pushLog(
            'track-subscribed',
            `Recebendo ${pub.source === Track.Source.ScreenShare ? 'vídeo' : 'áudio'} da tela via LiveKit SFU.`,
            participant.identity
          );
        } else if (pub.source === Track.Source.Microphone) {
          setRemoteAudioStreams((prev) => ({
            ...prev,
            [participant.identity]: new MediaStream([mTrack]),
          }));
        } else if (pub.source === Track.Source.Camera) {
          setRemoteCameraStreams((prev) => ({
            ...prev,
            [participant.identity]: new MediaStream([mTrack]),
          }));
        }
      };

      const handleUnsubscribed = (
        track: RemoteTrack,
        pub: RemoteTrackPublication,
        participant: RemoteParticipant
      ) => {
        const mTrack = track.mediaStreamTrack;
        if (
          pub.source === Track.Source.ScreenShare ||
          pub.source === Track.Source.ScreenShareAudio
        ) {
          const remaining = (remoteScreenStreamRef.current?.getTracks() || []).filter(
            (t) => t.id !== mTrack?.id && t.readyState === 'live'
          );
          if (remaining.length === 0) {
            remoteScreenStreamRef.current = null;
            setRemoteScreenStream(null);
            setRemoteScreenHostUid((cur) => (cur === participant.identity ? null : cur));
          } else {
            const next = new MediaStream(remaining);
            remoteScreenStreamRef.current = next;
            setRemoteScreenStream(next);
          }
        } else if (pub.source === Track.Source.Microphone) {
          setRemoteAudioStreams((prev) => {
            if (!prev[participant.identity]) return prev;
            const next = { ...prev };
            delete next[participant.identity];
            return next;
          });
        } else if (pub.source === Track.Source.Camera) {
          setRemoteCameraStreams((prev) => {
            if (!prev[participant.identity]) return prev;
            const next = { ...prev };
            delete next[participant.identity];
            return next;
          });
        }
      };

      room
        .on(RoomEvent.ConnectionStateChanged, (state) => {
          setLivekitState(state);
          pushLog('conn-state', `LiveKit SFU: ${state}`);
        })
        .on(RoomEvent.Reconnecting, () => {
          setNoticeMsg('Reconectando ao servidor LiveKit Cloud...');
        })
        .on(RoomEvent.Reconnected, () => {
          setNoticeMsg('Conexão restaurada com sucesso!');
        })
        .on(RoomEvent.TrackSubscribed, handleSubscribed)
        .on(RoomEvent.TrackUnsubscribed, handleUnsubscribed)
        .on(RoomEvent.LocalTrackUnpublished, (pub: LocalTrackPublication) => {
          if (pub.source === Track.Source.ScreenShare && screenSharingRef.current) {
            void stopLocalScreenShare();
          }
        });

      try {
        await room.connect(creds.url, creds.token, { autoSubscribe: true });
        setLivekitState(room.state);
        pushLog('connected', `Conectado ao LiveKit Cloud (${channel.id}). TURN global ativo.`);
      } catch (err) {
        roomRef.current = null;
        const msg =
          err instanceof Error
            ? `Falha ao conectar no LiveKit Cloud: ${err.message}`
            : 'Falha ao conectar no servidor LiveKit.';
        setErrorMsg(msg);
        pushLog('connect-error', msg);
        return;
      }

      // Attach any already-published tracks in the room
      room.remoteParticipants.forEach((participant) => {
        participant.trackPublications.forEach((pub) => {
          if (pub.track && pub.isSubscribed) {
            handleSubscribed(pub.track as RemoteTrack, pub, participant);
          }
        });
      });

      // Enable microphone softly (fails gracefully to listener mode)
      try {
        await room.localParticipant.setMicrophoneEnabled(!mutedRef.current && !deafenedRef.current);
        const micPub = room.localParticipant.getTrackPublication(Track.Source.Microphone);
        if (micPub?.track?.mediaStreamTrack) {
          startSpeakingMonitorFromTrack(micPub.track.mediaStreamTrack);
        }
      } catch {
        setNoticeMsg('Microfone indisponível ou negado. Você entrou no modo ouvinte.');
      }

      // Presence, chat & admin moderation via lightweight Firestore/RTDB (no SDP/ICE)
      const client = createSignalingClient({
        roomId: channel.id,
        myUid,
        databaseUrl,
        callbacks: {
          onParticipantsChange: (list) => setParticipants(list),
          onHostChange: (host) => setHostInfo(host),
          onMessagesChange: (list) => setMessages(list),
          onOffer: () => {},
          onAnswer: () => {},
          onCandidate: () => {},
          onAdminAction: (action) => {
            if (action.type === 'end-stream') {
              void stopLocalScreenShare();
              setNoticeMsg('Um administrador encerrou sua transmissão de tela.');
            } else if (action.type === 'mute') {
              setMuted(true);
              void roomRef.current?.localParticipant.setMicrophoneEnabled(false).catch(() => {});
              void signalingRef.current?.updateParticipant({ muted: true, speaking: false });
              setNoticeMsg('Seu microfone foi mutado por um administrador.');
            } else if (action.type === 'kick') {
              void leaveRoom();
              setErrorMsg('Você foi removido desta sala por um administrador.');
            }
          },
          onError: (msg) => setErrorMsg(msg),
        },
      });

      signalingRef.current = client;
      joinedRef.current = channel.id;
      setJoinedRoomId(channel.id);

      try {
        await client.join({
          uid: myUid,
          displayName: myProfile.displayName,
          handle: myProfile.handle,
          avatarUrl: myProfile.avatarUrl,
          accentColor: myProfile.accentColor,
          status: myProfile.status,
          bio: myProfile.bio,
          muted: mutedRef.current,
          deafened: deafenedRef.current,
          speaking: false,
          cameraOn: false,
          screenSharing: false,
          streamTitle: '',
          screenFps: 0,
          screenHeight: 0,
          joinedAt: Date.now(),
          updatedAt: Date.now(),
        });
      } catch (err) {
        setNoticeMsg(
          err instanceof Error
            ? `Conectado à call, mas houve aviso na presença: ${err.message}`
            : 'Conectado à call com aviso na lista de presença.'
        );
      }
    },
    [
      databaseUrl,
      fetchToken,
      leaveRoom,
      myProfile,
      myUid,
      pushLog,
      startSpeakingMonitorFromTrack,
      stopLocalScreenShare,
    ]
  );

  useEffect(() => {
    if (!joinedRef.current || !myProfile || !signalingRef.current) return;
    void signalingRef.current.updateParticipant({
      displayName: myProfile.displayName,
      handle: myProfile.handle,
      avatarUrl: myProfile.avatarUrl,
      accentColor: myProfile.accentColor,
      status: myProfile.status,
      bio: myProfile.bio,
    });
  }, [myProfile]);

  const startScreenShare = useCallback(
    async (options: StreamShareOptions) => {
      const room = roomRef.current;
      if (!joinedRef.current || !myUid || !room || room.state !== ConnectionState.Connected) {
        setErrorMsg('Entre em um canal antes de iniciar o Go Live.');
        return false;
      }
      setErrorMsg(null);
      const preset = RESOLUTION_PRESETS[options.resolution];
      const capKbps = activeChannelRef.current?.maxBitrateKbps ?? 8000;
      const effectiveBps = Math.min(preset.bitrateBps, capKbps * 1000);

      try {
        await room.localParticipant.setScreenShareEnabled(
          true,
          {
            audio: options.withAudio
              ? {
                  echoCancellation: false,
                  noiseSuppression: false,
                  autoGainControl: false,
                }
              : false,
            resolution: {
              width: preset.width,
              height: preset.height,
              frameRate: options.fps,
            },
            contentHint:
              options.contentMode === 'motion' || options.fps === 60 ? 'motion' : 'detail',
            systemAudio: options.withAudio ? 'include' : 'exclude',
          },
          {
            videoCodec: 'h264' as VideoCodec,
            screenShareEncoding: {
              maxBitrate: effectiveBps,
              maxFramerate: options.fps,
            },
            degradationPreference:
              options.contentMode === 'motion' || options.fps === 60
                ? 'balanced'
                : 'maintain-resolution',
            dtx: false,
          }
        );

        const screenPub = room.localParticipant.getTrackPublication(Track.Source.ScreenShare);
        const screenAudioPub = room.localParticipant.getTrackPublication(
          Track.Source.ScreenShareAudio
        );
        const videoTrack = screenPub?.track?.mediaStreamTrack;
        if (!videoTrack) {
          throw new Error('Nenhuma faixa de vídeo capturada.');
        }

        const previewTracks = [videoTrack];
        if (screenAudioPub?.track?.mediaStreamTrack) {
          previewTracks.push(screenAudioPub.track.mediaStreamTrack);
        }
        setLocalScreenStream(new MediaStream(previewTracks));
        setShareOptions(options);
        setScreenSharing(true);
        screenSharingRef.current = true;

        const hasAudio = Boolean(screenAudioPub?.track?.mediaStreamTrack);
        if (options.withAudio && !hasAudio) {
          setNoticeMsg(
            'Nenhuma faixa de áudio foi enviada pelo navegador (comum ao capturar janela inteira ou no Linux/macOS).'
          );
        }

        const title = options.title.trim().slice(0, 60);
        if (signalingRef.current) {
          await signalingRef.current.setHost({
            uid: myUid,
            sessionId: `${myUid}-${Date.now().toString(36)}`,
            startedAt: Date.now(),
            title,
            resolution: options.resolution,
            fps: options.fps,
          });
          await signalingRef.current.updateParticipant({
            screenSharing: true,
            streamTitle: title,
            screenFps: options.fps,
            screenHeight: options.resolution,
          });
        }

        pushLog(
          'go-live-started',
          `Go Live SFU iniciado (${options.resolution}p ${options.fps}fps @ ${Math.round(
            effectiveBps / 1000
          )} kbps máx${hasAudio ? ' + áudio estéreo' : ''}).`,
          myUid
        );
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (!/cancel|denied|abort|permission/i.test(msg)) {
          setErrorMsg(msg || 'Não foi possível iniciar o compartilhamento de tela.');
        } else {
          setNoticeMsg('Permissão de compartilhamento cancelada.');
        }
        return false;
      }
    },
    [myUid, pushLog]
  );

  const toggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      const room = roomRef.current;
      if (room && room.state === ConnectionState.Connected) {
        void room.localParticipant
          .setMicrophoneEnabled(!next && !deafenedRef.current)
          .catch(() => {});
      }
      void signalingRef.current?.updateParticipant({ muted: next, speaking: false });
      return next;
    });
  }, []);

  const toggleDeafen = useCallback(() => {
    setDeafened((prev) => {
      const next = !prev;
      const room = roomRef.current;
      if (room && room.state === ConnectionState.Connected) {
        void room.localParticipant
          .setMicrophoneEnabled(!next && !mutedRef.current)
          .catch(() => {});
      }
      void signalingRef.current?.updateParticipant({ deafened: next, speaking: false });
      return next;
    });
  }, []);

  const toggleCamera = useCallback(async () => {
    const room = roomRef.current;
    if (!joinedRef.current || !room || room.state !== ConnectionState.Connected) {
      setErrorMsg('Entre em um canal antes de ativar a câmera.');
      return;
    }
    const next = !cameraOnRef.current;
    try {
      await room.localParticipant.setCameraEnabled(next, {
        deviceId: avSettingsRef.current.cameraDeviceId || undefined,
        resolution: { width: 640, height: 360, frameRate: 24 },
      });
      if (next) {
        const camPub = room.localParticipant.getTrackPublication(Track.Source.Camera);
        const track = camPub?.track?.mediaStreamTrack;
        setLocalCameraStream(track ? new MediaStream([track]) : null);
      } else {
        setLocalCameraStream(null);
      }
      setCameraOn(next);
      cameraOnRef.current = next;
      void signalingRef.current?.updateParticipant({ cameraOn: next });
    } catch {
      setErrorMsg('Não foi possível acessar a câmera. Verifique as permissões do navegador.');
    }
  }, []);

  const updateAvSettings = useCallback(
    async (next: AudioVideoSettings) => {
      setAvSettings(next);
      avSettingsRef.current = next;
      const room = roomRef.current;
      if (!room || room.state !== ConnectionState.Connected) return;
      try {
        if (next.micDeviceId) {
          await room.switchActiveDevice('audioinput', next.micDeviceId);
        }
        if (next.cameraDeviceId) {
          await room.switchActiveDevice('videoinput', next.cameraDeviceId);
        }
        if (next.speakerDeviceId) {
          await room.switchActiveDevice('audiooutput', next.speakerDeviceId);
        }
        const micPub = room.localParticipant.getTrackPublication(Track.Source.Microphone);
        if (micPub?.track?.mediaStreamTrack) {
          startSpeakingMonitorFromTrack(micPub.track.mediaStreamTrack);
        }
      } catch {
        // Ignore device switch rejection
      }
    },
    [startSpeakingMonitorFromTrack]
  );

  const sendMessage = useCallback(
    async (text: string) => {
      if (!signalingRef.current || !myUid || !myProfileRef.current) return;
      const clean = text.trim();
      if (!clean) return;
      await signalingRef.current.sendMessage({
        authorUid: myUid,
        authorName: myProfileRef.current.displayName,
        authorAvatar: myProfileRef.current.avatarUrl,
        accentColor: myProfileRef.current.accentColor,
        text: clean.slice(0, 500),
      });
    },
    [myUid]
  );

  const reconnectScreenIce = useCallback(async () => {
    const ch = activeChannelRef.current;
    if (!ch) return;
    pushLog('reconnect', 'Reconectando sessão LiveKit Cloud...');
    await leaveRoom();
    await joinRoom(ch);
  }, [joinRoom, leaveRoom, pushLog]);

  const adminForceEndStream = useCallback(async () => {
    if (!signalingRef.current) return;
    const hostUid = hostInfo?.uid;
    if (hostUid) {
      await signalingRef.current.sendAdminAction(hostUid, 'end-stream');
    }
    await signalingRef.current.forceClearHost();
    setNoticeMsg('Transmissão encerrada pelo administrador.');
  }, [hostInfo]);

  const adminActionUser = useCallback(async (targetUid: string, type: AdminActionType) => {
    if (!signalingRef.current) return;
    await signalingRef.current.sendAdminAction(targetUid, type);
    if (type === 'kick') {
      await signalingRef.current.forceRemoveParticipant(targetUid);
    }
  }, []);

  // Poll LiveKit screen share RTC stats every 1500ms
  useEffect(() => {
    const id = window.setInterval(async () => {
      const room = roomRef.current;
      if (!room || room.state !== ConnectionState.Connected) return;

      let targetTrack: { getRTCStatsReport?: () => Promise<RTCStatsReport | undefined> } | null =
        null;
      let isOutbound = false;
      let peerId = 'livekit-sfu';

      if (screenSharingRef.current) {
        const pub = room.localParticipant.getTrackPublication(Track.Source.ScreenShare);
        if (pub?.track) {
          targetTrack = pub.track as { getRTCStatsReport?: () => Promise<RTCStatsReport | undefined> };
          isOutbound = true;
          peerId = room.localParticipant.identity || 'local';
        }
      } else {
        room.remoteParticipants.forEach((p) => {
          const pub = p.getTrackPublication(Track.Source.ScreenShare);
          if (pub?.track && !targetTrack) {
            targetTrack = pub.track as { getRTCStatsReport?: () => Promise<RTCStatsReport | undefined> };
            isOutbound = false;
            peerId = p.identity;
          }
        });
      }

      if (!targetTrack || typeof targetTrack.getRTCStatsReport !== 'function') {
        setStatsMap({});
        return;
      }

      try {
        const report = await targetTrack.getRTCStatsReport();
        if (!report) return;
        let bytesNow = 0;
        let fps = 0;
        let width = 0;
        let height = 0;
        let codec = '';
        let packetsLost = 0;
        let rttMs = 0;
        const codecs = new Map<string, string>();

        report.forEach((stat) => {
          if (stat.type === 'codec' && stat.mimeType) {
            codecs.set(stat.id, String(stat.mimeType).replace(/^(video|audio)\//i, ''));
          }
          if (stat.type === 'candidate-pair' && (stat.state === 'succeeded' || stat.nominated)) {
            if (typeof stat.currentRoundTripTime === 'number') {
              rttMs = Math.round(stat.currentRoundTripTime * 1000);
            }
          }
        });

        report.forEach((stat) => {
          const match = isOutbound
            ? stat.type === 'outbound-rtp' && stat.kind === 'video'
            : stat.type === 'inbound-rtp' && stat.kind === 'video';
          if (match) {
            bytesNow = Number((isOutbound ? stat.bytesSent : stat.bytesReceived) || 0);
            fps = Math.round(Number(stat.framesPerSecond || 0));
            width = Number(stat.frameWidth || 0);
            height = Number(stat.frameHeight || 0);
            if (stat.codecId && codecs.has(stat.codecId)) {
              codec = codecs.get(stat.codecId) || '';
            }
            if (!isOutbound && typeof stat.packetsLost === 'number') {
              packetsLost = stat.packetsLost;
            }
          }
        });

        const key = `screen:${peerId}`;
        const now = Date.now();
        const prev = lastStatsBytesRef.current[key];
        const dt = prev ? Math.max(0.5, (now - prev.ts) / 1000) : 1.5;
        const bitrateKbps =
          prev && bytesNow >= prev.bytes
            ? Math.round(((bytesNow - prev.bytes) * 8) / dt / 1000)
            : 0;
        lastStatsBytesRef.current[key] = { bytes: bytesNow, ts: now };

        setStatsMap({
          [key]: {
            peerUid: peerId,
            channelKind: 'screen',
            bitrateKbps,
            fps,
            width,
            height,
            codec: codec || 'H264',
            candidateType: 'LiveKit SFU',
            packetsLost,
            rttMs,
            iceState: room.state === ConnectionState.Connected ? 'connected' : 'checking',
            connectionState: room.state === ConnectionState.Connected ? 'connected' : 'connecting',
          },
        });
      } catch {
        // Ignore transient stats error
      }
    }, 1500);

    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const onPageHide = () => {
      void leaveRoom();
    };
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      void leaveRoom();
    };
  }, [leaveRoom]);

  const primaryScreenStats = useMemo(
    () => Object.values(statsMap).find((s) => s.channelKind === 'screen') || null,
    [statsMap]
  );

  const screenIceState: RTCIceConnectionState =
    livekitState === ConnectionState.Connected
      ? 'connected'
      : livekitState === ConnectionState.Reconnecting ||
        livekitState === ConnectionState.Connecting
      ? 'checking'
      : 'disconnected';

  return {
    joinedRoomId,
    signalingMode: databaseUrl ? ('rtdb' as const) : ('firestore-sdp' as const),
    livekitState,
    needsSetup,
    participants,
    hostInfo,
    messages,
    errorMsg,
    noticeMsg,
    clearError: useCallback(() => setErrorMsg(null), []),
    clearNotice: useCallback(() => setNoticeMsg(null), []),
    muted,
    deafened,
    localSpeaking,
    micLevel,
    cameraOn,
    screenSharing,
    avSettings,
    shareOptions,
    localScreenStream,
    localCameraStream,
    remoteScreenStream,
    remoteScreenHostUid,
    remoteAudioStreams,
    remoteCameraStreams,
    primaryScreenStats,
    statsMap,
    iceLogs,
    screenIceState,
    needsIceReconnect: false,
    forceRelayMode: false,
    joinRoom,
    leaveRoom,
    startScreenShare,
    stopLocalScreenShare,
    toggleMute,
    toggleDeafen,
    toggleCamera,
    updateAvSettings,
    sendMessage,
    reconnectScreenIce,
    toggleForceRelay: useCallback(async () => {}, []),
    adminForceEndStream,
    adminActionUser,
  };
}
