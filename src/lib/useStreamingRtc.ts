import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  createSignalingClient,
  type SignalAnswerPayload,
  type SignalCandidatePayload,
  type SignalingClient,
  type SignalOfferPayload,
} from './streamingSignaling';
import {
  buildIceServers,
  DEFAULT_AV_SETTINGS,
  RESOLUTION_PRESETS,
  resolveEffectiveIceServers,
  type AdminActionType,
  type AudioVideoSettings,
  type IceLogEntry,
  type PeerStats,
  type RoomHostInfo,
  type RoomMessage,
  type RoomParticipant,
  type SignalingMode,
  type StreamingChannel,
  type StreamingConfig,
  type StreamingProfile,
  type StreamShareOptions,
} from './streamingTypes';

interface PeerEntry {
  pc: RTCPeerConnection;
  peerUid: string;
  channelKind: 'screen' | 'media';
  pendingIce: RTCIceCandidateInit[];
  makingOffer: boolean;
  ignoreOffer: boolean;
  iceRestarts: number;
  disconnectTimer: number | null;
  lastBytes: number;
  lastStatsTs: number;
}

function preferH264OnTransceiver(pc: RTCPeerConnection, kind: 'video'): void {
  try {
    if (typeof RTCRtpSender === 'undefined' || !RTCRtpSender.getCapabilities) return;
    const caps = RTCRtpSender.getCapabilities(kind);
    if (!caps?.codecs?.length) return;
    const h264 = caps.codecs.filter((c) => /video\/h264/i.test(c.mimeType));
    const vp8 = caps.codecs.filter((c) => /video\/vp8/i.test(c.mimeType));
    const vp9 = caps.codecs.filter((c) => /video\/vp9/i.test(c.mimeType));
    const rest = caps.codecs.filter((c) => !/video\/(h264|vp8|vp9)/i.test(c.mimeType));
    const ordered = [...h264, ...vp8, ...vp9, ...rest];
    pc.getTransceivers().forEach((tr) => {
      if (tr.sender.track?.kind === kind || tr.receiver.track?.kind === kind) {
        if (typeof tr.setCodecPreferences === 'function') {
          tr.setCodecPreferences(ordered);
        }
      }
    });
  } catch {
    // Browser doesn't support setCodecPreferences
  }
}

/**
 * Tunes Opus SDP fmtp line for high-quality stereo screen/tab audio (128 kbps).
 */
function enhanceOpusAudioSdp(sdp: string | undefined, targetKbps = 128): string | undefined {
  if (!sdp) return sdp;
  const match = sdp.match(/a=rtpmap:(\d+)\s+opus\/48000\/2/i);
  if (!match) return sdp;
  const pt = match[1];
  const targetBps = targetKbps * 1000;
  const fmtpRegex = new RegExp(`a=fmtp:${pt}\\s+([^\\r\\n]+)`, 'i');
  if (fmtpRegex.test(sdp)) {
    return sdp.replace(fmtpRegex, (_full, existing: string) => {
      const cleaned = existing
        .replace(/;?\s*(stereo|sprop-stereo|maxaveragebitrate|cbr)=\d+/gi, '')
        .trim();
      return `a=fmtp:${pt} ${cleaned};stereo=1;sprop-stereo=1;maxaveragebitrate=${targetBps};useinbandfec=1`;
    });
  }
  return sdp.replace(
    match[0],
    `${match[0]}\r\na=fmtp:${pt} minptime=10;useinbandfec=1;stereo=1;sprop-stereo=1;maxaveragebitrate=${targetBps}`
  );
}

async function applyVideoSenderTuning(
  sender: RTCRtpSender,
  maxBitrateBps: number,
  fps: 30 | 60,
  mode: 'detail' | 'motion'
): Promise<void> {
  try {
    const params = sender.getParameters();
    if (!params.encodings || params.encodings.length === 0) {
      params.encodings = [{}];
    }
    params.encodings[0].maxBitrate = maxBitrateBps;
    params.encodings[0].maxFramerate = fps;
    params.degradationPreference =
      mode === 'motion' || fps === 60 ? 'balanced' : 'maintain-resolution';
    await sender.setParameters(params);
  } catch {
    // Ignore transient parameter update rejection
  }
}

export interface UseStreamingRtcParams {
  activeChannel: StreamingChannel | null;
  myUid: string | null;
  myProfile: StreamingProfile | null;
  config: StreamingConfig;
  databaseUrl: string;
}

export function useStreamingRtc({
  activeChannel,
  myUid,
  myProfile,
  config,
  databaseUrl,
}: UseStreamingRtcParams) {
  const [joinedRoomId, setJoinedRoomId] = useState<string | null>(null);
  const [signalingMode, setSignalingMode] = useState<SignalingMode>('firestore-sdp');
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
  const [screenIceState, setScreenIceState] = useState<RTCIceConnectionState>('new');
  const [needsIceReconnect, setNeedsIceReconnect] = useState(false);
  const [forceRelayMode, setForceRelayMode] = useState(false);

  const signalingRef = useRef<SignalingClient | null>(null);
  const peersRef = useRef<Map<string, PeerEntry>>(new Map());
  const localMicStreamRef = useRef<MediaStream | null>(null);
  const localCamStreamRef = useRef<MediaStream | null>(null);
  const localScreenStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const speakingTimerRef = useRef<number | null>(null);
  const lastSpeakingWriteRef = useRef<number>(0);
  const lastSpeakingSentRef = useRef<boolean>(false);
  const joinedRef = useRef<string | null>(null);
  const participantsRef = useRef<RoomParticipant[]>([]);
  const hostInfoRef = useRef<RoomHostInfo | null>(null);
  const screenSharingRef = useRef<boolean>(false);
  const mutedRef = useRef<boolean>(false);
  const deafenedRef = useRef<boolean>(false);
  const cameraOnRef = useRef<boolean>(false);
  const avSettingsRef = useRef<AudioVideoSettings>(avSettings);
  const shareOptionsRef = useRef<StreamShareOptions>(shareOptions);
  const activeChannelRef = useRef<StreamingChannel | null>(activeChannel);
  const configRef = useRef<StreamingConfig>(config);
  const myProfileRef = useRef<StreamingProfile | null>(myProfile);
  const iceServersRef = useRef<RTCIceServer[]>(buildIceServers(config));
  const forceRelayRef = useRef<boolean>(false);
  const screenOfferInFlightRef = useRef<Set<string>>(new Set());
  const remoteScreenStreamRef = useRef<MediaStream | null>(null);

  useEffect(() => {
    participantsRef.current = participants;
  }, [participants]);
  useEffect(() => {
    hostInfoRef.current = hostInfo;
  }, [hostInfo]);
  useEffect(() => {
    screenSharingRef.current = screenSharing;
  }, [screenSharing]);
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
    avSettingsRef.current = avSettings;
  }, [avSettings]);
  useEffect(() => {
    shareOptionsRef.current = shareOptions;
  }, [shareOptions]);
  useEffect(() => {
    activeChannelRef.current = activeChannel;
  }, [activeChannel]);
  useEffect(() => {
    configRef.current = config;
    iceServersRef.current = buildIceServers(config);
    void resolveEffectiveIceServers(config).then((resolved) => {
      iceServersRef.current = resolved;
      peersRef.current.forEach((entry) => {
        try {
          if (entry.pc.signalingState !== 'closed' && typeof entry.pc.setConfiguration === 'function') {
            entry.pc.setConfiguration({
              iceServers: resolved,
              iceCandidatePoolSize: 6,
              iceTransportPolicy:
                entry.channelKind === 'screen' && forceRelayRef.current ? 'relay' : 'all',
            });
          }
        } catch {
          // Ignore browsers rejecting live setConfiguration update
        }
      });
    });
  }, [config]);
  useEffect(() => {
    myProfileRef.current = myProfile;
  }, [myProfile]);

  const pushIceLog = useCallback((entry: Omit<IceLogEntry, 'id' | 'ts'>) => {
    const full: IceLogEntry = {
      ...entry,
      id: `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      ts: Date.now(),
    };
    setIceLogs((prev) => [full, ...prev].slice(0, 80));
  }, []);

  const peerMapKey = (peerUid: string, channelKind: 'screen' | 'media') =>
    `${channelKind}:${peerUid}`;

  const closePeer = useCallback((peerUid: string, channelKind: 'screen' | 'media') => {
    const k = peerMapKey(peerUid, channelKind);
    const entry = peersRef.current.get(k);
    if (!entry) return;
    if (entry.disconnectTimer) window.clearTimeout(entry.disconnectTimer);
    try {
      entry.pc.onicecandidate = null;
      entry.pc.ontrack = null;
      entry.pc.oniceconnectionstatechange = null;
      entry.pc.onconnectionstatechange = null;
      entry.pc.onnegotiationneeded = null;
      entry.pc.close();
    } catch {
      // Ignore close errors
    }
    peersRef.current.delete(k);
    setStatsMap((prev) => {
      const next = { ...prev };
      delete next[k];
      return next;
    });
    if (channelKind === 'screen' && !screenSharingRef.current) {
      remoteScreenStreamRef.current = null;
      setRemoteScreenStream(null);
      setRemoteScreenHostUid((cur) => (cur === peerUid ? null : cur));
    } else if (channelKind === 'media') {
      setRemoteAudioStreams((prev) => {
        if (!prev[peerUid]) return prev;
        const next = { ...prev };
        delete next[peerUid];
        return next;
      });
      setRemoteCameraStreams((prev) => {
        if (!prev[peerUid]) return prev;
        const next = { ...prev };
        delete next[peerUid];
        return next;
      });
    }
  }, []);

  const closeAllPeers = useCallback(
    (onlyKind?: 'screen' | 'media') => {
      Array.from(peersRef.current.values()).forEach((entry) => {
        if (!onlyKind || entry.channelKind === onlyKind) {
          closePeer(entry.peerUid, entry.channelKind);
        }
      });
    },
    [closePeer]
  );

  const triggerIceRestart = useCallback(
    async (peerUid: string, channelKind: 'screen' | 'media', manual = false) => {
      const entry = peersRef.current.get(peerMapKey(peerUid, channelKind));
      if (!entry || !signalingRef.current) return;
      if (!manual && entry.iceRestarts >= 2) {
        if (channelKind === 'screen') setNeedsIceReconnect(true);
        pushIceLog({
          peerUid,
          channelKind,
          event: 'ice-restart-limit',
          detail: 'Limite de 2 reinícios ICE atingido. Use "Reconectar ICE".',
          iceState: entry.pc.iceConnectionState,
          connectionState: entry.pc.connectionState,
        });
        return;
      }

      const isScreenHost = channelKind === 'screen' && screenSharingRef.current;

      try {
        // Refresh TURN servers if admin updated config or cache expired
        iceServersRef.current = await resolveEffectiveIceServers(configRef.current);
        try {
          if (entry.pc.signalingState !== 'closed' && typeof entry.pc.setConfiguration === 'function') {
            entry.pc.setConfiguration({
              iceServers: iceServersRef.current,
              iceCandidatePoolSize: 6,
              iceTransportPolicy:
                channelKind === 'screen' && forceRelayRef.current ? 'relay' : 'all',
            });
          }
        } catch {
          // Ignore browsers rejecting live setConfiguration
        }

        entry.iceRestarts += manual ? 0 : 1;

        // If viewer needs a fresh screen offer, rollback if stuck and ask host to re-offer
        if (channelKind === 'screen' && !isScreenHost) {
          if (entry.pc.signalingState === 'have-local-offer') {
            await entry.pc.setLocalDescription({ type: 'rollback' }).catch(() => {});
          }
          entry.pc.restartIce();
          const reqOffer = await entry.pc.createOffer({
            iceRestart: true,
            offerToReceiveAudio: true,
            offerToReceiveVideo: true,
          });
          await entry.pc.setLocalDescription(reqOffer);
          await signalingRef.current.sendOffer(peerUid, 'screen', reqOffer);
          pushIceLog({
            peerUid,
            channelKind,
            event: manual ? 'viewer-reoffer-manual' : 'viewer-reoffer-auto',
            detail: manual
              ? 'Solicitação manual de reconexão ICE enviada ao host.'
              : `Auto-solicitação #${entry.iceRestarts} de nova oferta enviada ao host.`,
            iceState: entry.pc.iceConnectionState,
          });
          setNeedsIceReconnect(entry.iceRestarts >= 2 && !manual);
          return;
        }

        if (entry.pc.signalingState === 'have-local-offer') {
          await entry.pc.setLocalDescription({ type: 'rollback' }).catch(() => {});
        }
        entry.pc.restartIce();
        const offer = await entry.pc.createOffer({ iceRestart: true });
        const tuned: RTCSessionDescriptionInit = {
          type: offer.type,
          sdp: enhanceOpusAudioSdp(offer.sdp, 128),
        };
        await entry.pc.setLocalDescription(tuned);
        await signalingRef.current.sendOffer(peerUid, channelKind, tuned);
        pushIceLog({
          peerUid,
          channelKind,
          event: 'ice-restart',
          detail: manual
            ? 'Reconexão ICE manual iniciada.'
            : `Auto iceRestart #${entry.iceRestarts} enviado.`,
          iceState: entry.pc.iceConnectionState,
        });
        if (channelKind === 'screen') setNeedsIceReconnect(false);
      } catch (err) {
        if (channelKind === 'screen') setNeedsIceReconnect(true);
        pushIceLog({
          peerUid,
          channelKind,
          event: 'ice-restart-error',
          detail: err instanceof Error ? err.message : 'Falha ao reiniciar ICE',
        });
      }
    },
    [pushIceLog]
  );

  const ensurePeer = useCallback(
    (peerUid: string, channelKind: 'screen' | 'media'): PeerEntry => {
      const k = peerMapKey(peerUid, channelKind);
      const existing = peersRef.current.get(k);
      if (existing) return existing;

      const pc = new RTCPeerConnection({
        iceServers: iceServersRef.current,
        iceCandidatePoolSize: 6,
        bundlePolicy: 'max-bundle',
        iceTransportPolicy:
          channelKind === 'screen' && forceRelayRef.current ? 'relay' : 'all',
      });

      const entry: PeerEntry = {
        pc,
        peerUid,
        channelKind,
        pendingIce: [],
        makingOffer: false,
        ignoreOffer: false,
        iceRestarts: 0,
        disconnectTimer: null,
        lastBytes: 0,
        lastStatsTs: Date.now(),
      };

      pc.onicecandidate = (ev) => {
        if (ev.candidate && signalingRef.current) {
          void signalingRef.current.sendCandidate(
            peerUid,
            channelKind,
            ev.candidate.toJSON()
          );
        }
      };

      pc.oniceconnectionstatechange = () => {
        const st = pc.iceConnectionState;
        if (channelKind === 'screen') setScreenIceState(st);
        pushIceLog({
          peerUid,
          channelKind,
          event: 'ice-state',
          detail: `ICE: ${st}`,
          iceState: st,
          connectionState: pc.connectionState,
        });
        if (st === 'connected' || st === 'completed') {
          entry.iceRestarts = 0;
          if (entry.disconnectTimer) {
            window.clearTimeout(entry.disconnectTimer);
            entry.disconnectTimer = null;
          }
          if (channelKind === 'screen') setNeedsIceReconnect(false);
        } else if (st === 'failed') {
          void triggerIceRestart(peerUid, channelKind, false);
        } else if (st === 'disconnected') {
          if (entry.disconnectTimer) window.clearTimeout(entry.disconnectTimer);
          entry.disconnectTimer = window.setTimeout(() => {
            if (pc.iceConnectionState === 'disconnected' || pc.iceConnectionState === 'failed') {
              void triggerIceRestart(peerUid, channelKind, false);
            }
          }, 5000);
        }
      };

      pc.onconnectionstatechange = () => {
        const cst = pc.connectionState;
        pushIceLog({
          peerUid,
          channelKind,
          event: 'conn-state',
          detail: `Conexão: ${cst}`,
          iceState: pc.iceConnectionState,
          connectionState: cst,
        });
        if (cst === 'failed') {
          void triggerIceRestart(peerUid, channelKind, false);
        }
      };

      pc.ontrack = (ev) => {
        const incomingTracks =
          ev.streams[0]?.getTracks()?.length ? ev.streams[0].getTracks() : [ev.track];
        if (channelKind === 'screen') {
          const prevTracks = remoteScreenStreamRef.current?.getTracks() || [];
          const merged = new Map<string, MediaStreamTrack>();
          prevTracks.forEach((t) => {
            if (t.readyState === 'live') merged.set(t.id, t);
          });
          incomingTracks.forEach((t) => merged.set(t.id, t));
          const combined = new MediaStream(Array.from(merged.values()));
          remoteScreenStreamRef.current = combined;
          setRemoteScreenStream(combined);
          setRemoteScreenHostUid(peerUid);
          if (combined.getVideoTracks().length > 0) {
            setNeedsIceReconnect(false);
          }
          ev.track.onended = () => {
            const remaining = (remoteScreenStreamRef.current?.getTracks() || []).filter(
              (t) => t.id !== ev.track.id && t.readyState === 'live'
            );
            if (remaining.length === 0) {
              remoteScreenStreamRef.current = null;
              setRemoteScreenStream(null);
              setRemoteScreenHostUid(null);
            } else {
              const nextStream = new MediaStream(remaining);
              remoteScreenStreamRef.current = nextStream;
              setRemoteScreenStream(nextStream);
            }
          };
        } else {
          if (ev.track.kind === 'audio') {
            setRemoteAudioStreams((prev) => ({
              ...prev,
              [peerUid]: new MediaStream([ev.track]),
            }));
          } else if (ev.track.kind === 'video') {
            setRemoteCameraStreams((prev) => ({
              ...prev,
              [peerUid]: new MediaStream([ev.track]),
            }));
            ev.track.onended = () => {
              setRemoteCameraStreams((prev) => {
                const next = { ...prev };
                delete next[peerUid];
                return next;
              });
            };
          }
        }
      };

      if (channelKind === 'media') {
        pc.onnegotiationneeded = async () => {
          if (!signalingRef.current) return;
          try {
            entry.makingOffer = true;
            await pc.setLocalDescription();
            if (pc.localDescription) {
              await signalingRef.current.sendOffer(
                peerUid,
                'media',
                pc.localDescription.toJSON()
              );
            }
          } catch {
            // Ignore transient negotiation glare
          } finally {
            entry.makingOffer = false;
          }
        };
      }

      peersRef.current.set(k, entry);
      return entry;
    },
    [pushIceLog, triggerIceRestart]
  );

  const flushPendingIce = useCallback(async (entry: PeerEntry) => {
    if (!entry.pc.remoteDescription) return;
    while (entry.pendingIce.length > 0) {
      const cand = entry.pendingIce.shift();
      if (!cand) continue;
      try {
        await entry.pc.addIceCandidate(new RTCIceCandidate(cand));
      } catch {
        // Ignore stale candidate
      }
    }
  }, []);

  const attachLocalMediaTracks = useCallback((pc: RTCPeerConnection) => {
    const existingSenders = pc.getSenders();
    const micTrack = localMicStreamRef.current?.getAudioTracks()[0];
    if (micTrack && !existingSenders.some((s) => s.track?.id === micTrack.id)) {
      pc.addTrack(micTrack, localMicStreamRef.current!);
    }
    const camTrack = localCamStreamRef.current?.getVideoTracks()[0];
    if (camTrack && !existingSenders.some((s) => s.track?.id === camTrack.id)) {
      pc.addTrack(camTrack, localCamStreamRef.current!);
      preferH264OnTransceiver(pc, 'video');
    }
  }, []);

  const sendScreenOfferToViewer = useCallback(
    async (viewerUid: string) => {
      const stream = localScreenStreamRef.current;
      if (!stream || !signalingRef.current || !myUid || viewerUid === myUid) return;
      if (screenOfferInFlightRef.current.has(viewerUid)) return;
      screenOfferInFlightRef.current.add(viewerUid);
      try {
        iceServersRef.current = await resolveEffectiveIceServers(configRef.current);
        closePeer(viewerUid, 'screen');
        const entry = ensurePeer(viewerUid, 'screen');
        const { pc } = entry;
        const opts = shareOptionsRef.current;
        const preset = RESOLUTION_PRESETS[opts.resolution];
        const channelCapBps = (activeChannelRef.current?.maxBitrateKbps ?? 8000) * 1000;
        const targetBitrate = Math.min(preset.bitrateBps, channelCapBps);

        stream.getTracks().forEach((track) => {
          const sender = pc.addTrack(track, stream);
          if (track.kind === 'video') {
            void applyVideoSenderTuning(sender, targetBitrate, opts.fps, opts.contentMode);
          }
        });
        preferH264OnTransceiver(pc, 'video');

        try {
          entry.makingOffer = true;
          const rawOffer = await pc.createOffer();
          const tunedOffer: RTCSessionDescriptionInit = {
            type: rawOffer.type,
            sdp: enhanceOpusAudioSdp(rawOffer.sdp, 128),
          };
          await pc.setLocalDescription(tunedOffer);
          await signalingRef.current.sendOffer(viewerUid, 'screen', tunedOffer);
          pushIceLog({
            peerUid: viewerUid,
            channelKind: 'screen',
            event: 'screen-offer',
            detail: `Go Live ofertado (${opts.resolution}p ${opts.fps}fps @ ${Math.round(
              targetBitrate / 1000
            )} kbps máx • Opus estéreo).`,
          });
        } catch (err) {
          pushIceLog({
            peerUid: viewerUid,
            channelKind: 'screen',
            event: 'offer-error',
            detail: err instanceof Error ? err.message : 'Erro ao criar oferta',
          });
        } finally {
          entry.makingOffer = false;
        }
      } finally {
        screenOfferInFlightRef.current.delete(viewerUid);
      }
    },
    [closePeer, ensurePeer, myUid, pushIceLog]
  );

  const handleOffer = useCallback(
    async (offer: SignalOfferPayload) => {
      if (!signalingRef.current || !myUid) return;
      const { fromUid, channelKind, sdp } = offer;

      // Fixed role: Host ALWAYS sends the official screen offer
      if (channelKind === 'screen' && screenSharingRef.current) {
        pushIceLog({
          peerUid: fromUid,
          channelKind,
          event: 'viewer-reoffer-req',
          detail: 'Espectador pediu reconexão; reenviando oferta oficial do host.',
        });
        void sendScreenOfferToViewer(fromUid);
        return;
      }

      const entry = ensurePeer(fromUid, channelKind);
      const { pc } = entry;

      const polite = channelKind === 'screen' ? true : myUid > fromUid;
      const offerCollision =
        sdp.type === 'offer' && (entry.makingOffer || pc.signalingState !== 'stable');
      entry.ignoreOffer = !polite && offerCollision;
      if (entry.ignoreOffer) {
        pushIceLog({
          peerUid: fromUid,
          channelKind,
          event: 'glare-ignored',
          detail: 'Colisão de oferta evitada (impolite peer).',
        });
        return;
      }

      try {
        if (offerCollision) {
          await Promise.all([
            pc.setLocalDescription({ type: 'rollback' }),
            pc.setRemoteDescription(new RTCSessionDescription(sdp)),
          ]);
        } else {
          await pc.setRemoteDescription(new RTCSessionDescription(sdp));
        }

        await flushPendingIce(entry);

        if (channelKind === 'media') {
          attachLocalMediaTracks(pc);
        } else {
          preferH264OnTransceiver(pc, 'video');
        }

        const rawAnswer = await pc.createAnswer();
        const tunedAnswer: RTCSessionDescriptionInit = {
          type: rawAnswer.type,
          sdp: enhanceOpusAudioSdp(rawAnswer.sdp, 128),
        };
        await pc.setLocalDescription(tunedAnswer);
        await signalingRef.current.sendAnswer(fromUid, channelKind, tunedAnswer);
        pushIceLog({
          peerUid: fromUid,
          channelKind,
          event: 'answer-sent',
          detail: 'Resposta SDP enviada após oferta.',
        });
      } catch (err) {
        pushIceLog({
          peerUid: fromUid,
          channelKind,
          event: 'offer-handle-error',
          detail: err instanceof Error ? err.message : 'Erro ao processar oferta',
        });
      }
    },
    [attachLocalMediaTracks, ensurePeer, flushPendingIce, myUid, pushIceLog, sendScreenOfferToViewer]
  );

  const handleAnswer = useCallback(
    async (answer: SignalAnswerPayload) => {
      const entry = peersRef.current.get(peerMapKey(answer.fromUid, answer.channelKind));
      if (!entry) return;
      try {
        await entry.pc.setRemoteDescription(new RTCSessionDescription(answer.sdp));
        await flushPendingIce(entry);
        pushIceLog({
          peerUid: answer.fromUid,
          channelKind: answer.channelKind,
          event: 'answer-ok',
          detail: 'Resposta SDP aplicada; fila ICE liberada.',
        });
      } catch (err) {
        pushIceLog({
          peerUid: answer.fromUid,
          channelKind: answer.channelKind,
          event: 'answer-error',
          detail: err instanceof Error ? err.message : 'Falha ao aplicar resposta SDP',
        });
      }
    },
    [flushPendingIce, pushIceLog]
  );

  const handleCandidate = useCallback(
    async (cand: SignalCandidatePayload) => {
      const entry = ensurePeer(cand.fromUid, cand.channelKind);
      if (!entry.pc.remoteDescription || !entry.pc.remoteDescription.type) {
        entry.pendingIce.push(cand.candidate);
        return;
      }
      try {
        await entry.pc.addIceCandidate(new RTCIceCandidate(cand.candidate));
      } catch {
        // Ignore stale ICE candidate
      }
    },
    [ensurePeer]
  );

  const stopLocalScreenShare = useCallback(async () => {
    const stream = localScreenStreamRef.current;
    if (stream) {
      stream.getTracks().forEach((t) => {
        t.onended = null;
        t.stop();
      });
      localScreenStreamRef.current = null;
    }
    setLocalScreenStream(null);
    setScreenSharing(false);
    screenSharingRef.current = false;
    closeAllPeers('screen');
    if (signalingRef.current) {
      await signalingRef.current.setHost(null);
      await signalingRef.current.updateParticipant({
        screenSharing: false,
        streamTitle: '',
        screenFps: 0,
        screenHeight: 0,
      });
    }
  }, [closeAllPeers]);

  const stopSpeakingMonitor = useCallback(() => {
    if (speakingTimerRef.current) {
      window.clearInterval(speakingTimerRef.current);
      speakingTimerRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    setLocalSpeaking(false);
    setMicLevel(0);
  }, []);

  const startSpeakingMonitor = useCallback(
    (stream: MediaStream) => {
      stopSpeakingMonitor();
      try {
        const Ctx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!Ctx) return;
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
        // Ignore AudioContext restriction errors
      }
    },
    [stopSpeakingMonitor]
  );

  const acquireMicStream = useCallback(
    async (settings: AudioVideoSettings): Promise<MediaStream | null> => {
      try {
        const audioConstraints: MediaTrackConstraints = {
          echoCancellation: settings.echoCancellation,
          noiseSuppression: settings.noiseSuppression,
          autoGainControl: settings.autoGainControl,
        };
        if (settings.micDeviceId) {
          audioConstraints.deviceId = { exact: settings.micDeviceId };
        }
        const mic = await navigator.mediaDevices.getUserMedia({
          audio: audioConstraints,
          video: false,
        });
        mic.getAudioTracks().forEach((t) => {
          t.enabled = !mutedRef.current && !deafenedRef.current;
        });
        return mic;
      } catch {
        return null;
      }
    },
    []
  );

  const stopLocalMic = useCallback(() => {
    stopSpeakingMonitor();
    if (localMicStreamRef.current) {
      localMicStreamRef.current.getTracks().forEach((t) => t.stop());
      localMicStreamRef.current = null;
    }
  }, [stopSpeakingMonitor]);

  const stopLocalCamera = useCallback(() => {
    if (localCamStreamRef.current) {
      localCamStreamRef.current.getTracks().forEach((t) => t.stop());
      localCamStreamRef.current = null;
    }
    setLocalCameraStream(null);
    setCameraOn(false);
  }, []);

  const updateAvSettings = useCallback(
    async (next: AudioVideoSettings) => {
      setAvSettings(next);
      avSettingsRef.current = next;
      if (!joinedRef.current) return;

      const mic = await acquireMicStream(next);
      if (mic) {
        const oldMic = localMicStreamRef.current;
        const newTrack = mic.getAudioTracks()[0];
        if (newTrack) {
          peersRef.current.forEach((entry) => {
            if (entry.channelKind !== 'media') return;
            const sender = entry.pc.getSenders().find((s) => s.track?.kind === 'audio');
            if (sender) {
              void sender.replaceTrack(newTrack);
            } else {
              entry.pc.addTrack(newTrack, mic);
            }
          });
        }
        localMicStreamRef.current = mic;
        startSpeakingMonitor(mic);
        oldMic?.getTracks().forEach((t) => t.stop());
      }
    },
    [acquireMicStream, startSpeakingMonitor]
  );

  const leaveRoom = useCallback(async () => {
    await stopLocalScreenShare();
    stopLocalCamera();
    stopLocalMic();
    closeAllPeers();
    setRemoteScreenStream(null);
    setRemoteScreenHostUid(null);
    setRemoteAudioStreams({});
    setRemoteCameraStreams({});
    setStatsMap({});
    setParticipants([]);
    setHostInfo(null);
    setMessages([]);
    setNeedsIceReconnect(false);
    setScreenIceState('new');
    joinedRef.current = null;
    setJoinedRoomId(null);

    if (signalingRef.current) {
      const client = signalingRef.current;
      signalingRef.current = null;
      await client.leave();
    }
  }, [closeAllPeers, stopLocalCamera, stopLocalMic, stopLocalScreenShare]);

  const joinRoom = useCallback(
    async (channel: StreamingChannel) => {
      if (!myUid || !myProfile) {
        setErrorMsg('Entre com sua conta Google para conectar à sala de voz.');
        return;
      }
      setErrorMsg(null);
      setNoticeMsg(null);

      if (joinedRef.current === channel.id) return;
      if (joinedRef.current) {
        await leaveRoom();
      }

      // Pre-resolve dynamic TURN credentials before peer negotiation
      iceServersRef.current = await resolveEffectiveIceServers(configRef.current);

      const mic = await acquireMicStream(avSettingsRef.current);
      if (mic) {
        localMicStreamRef.current = mic;
        startSpeakingMonitor(mic);
      } else {
        setNoticeMsg('Microfone indisponível ou negado. Você entrou no modo ouvinte.');
      }

      const client = createSignalingClient({
        roomId: channel.id,
        myUid,
        databaseUrl,
        callbacks: {
          onParticipantsChange: (list) => {
            setParticipants(list);
            const activeUids = new Set(list.map((p) => p.uid));

            Array.from(peersRef.current.values()).forEach((entry) => {
              if (!activeUids.has(entry.peerUid)) {
                closePeer(entry.peerUid, entry.channelKind);
              }
            });

            list.forEach((p) => {
              if (p.uid === myUid) return;
              const k = peerMapKey(p.uid, 'media');
              if (!peersRef.current.has(k) && myUid < p.uid) {
                const entry = ensurePeer(p.uid, 'media');
                attachLocalMediaTracks(entry.pc);
                void (async () => {
                  try {
                    entry.makingOffer = true;
                    const offer = await entry.pc.createOffer({
                      offerToReceiveAudio: true,
                      offerToReceiveVideo: true,
                    });
                    await entry.pc.setLocalDescription(offer);
                    await signalingRef.current?.sendOffer(p.uid, 'media', offer);
                  } catch {
                    // Ignore transient offer failure
                  } finally {
                    entry.makingOffer = false;
                  }
                })();
              }
              if (
                screenSharingRef.current &&
                localScreenStreamRef.current &&
                !peersRef.current.has(peerMapKey(p.uid, 'screen'))
              ) {
                void sendScreenOfferToViewer(p.uid);
              }
            });
          },
          onHostChange: (host) => {
            setHostInfo(host);
            if (!host) {
              setRemoteScreenStream(null);
              setRemoteScreenHostUid(null);
              setNeedsIceReconnect(false);
              closeAllPeers('screen');
            }
          },
          onMessagesChange: (list) => setMessages(list),
          onOffer: (o) => void handleOffer(o),
          onAnswer: (a) => void handleAnswer(a),
          onCandidate: (c) => void handleCandidate(c),
          onAdminAction: (action) => {
            if (action.type === 'end-stream') {
              void stopLocalScreenShare();
              setNoticeMsg('Um administrador encerrou sua transmissão de tela.');
            } else if (action.type === 'mute') {
              setMuted(true);
              localMicStreamRef.current?.getAudioTracks().forEach((t) => {
                t.enabled = false;
              });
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
      setSignalingMode(client.mode);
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
        setErrorMsg(
          err instanceof Error
            ? `Falha ao conectar na sinalização: ${err.message}`
            : 'Falha ao conectar na sala.'
        );
        await leaveRoom();
      }
    },
    [
      acquireMicStream,
      attachLocalMediaTracks,
      closeAllPeers,
      closePeer,
      databaseUrl,
      ensurePeer,
      handleAnswer,
      handleCandidate,
      handleOffer,
      leaveRoom,
      myProfile,
      myUid,
      sendScreenOfferToViewer,
      startSpeakingMonitor,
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
      if (!joinedRef.current || !myUid || !signalingRef.current) {
        setErrorMsg('Entre em um canal antes de iniciar o Go Live.');
        return false;
      }
      setErrorMsg(null);
      const preset = RESOLUTION_PRESETS[options.resolution];
      const capKbps = activeChannelRef.current?.maxBitrateKbps ?? 8000;
      const effectiveBps = Math.min(preset.bitrateBps, capKbps * 1000);

      try {
        const stream = await navigator.mediaDevices.getDisplayMedia({
          video: {
            width: { ideal: preset.width, max: preset.width },
            height: { ideal: preset.height, max: preset.height },
            frameRate: { ideal: options.fps, max: options.fps },
          },
          audio: options.withAudio
            ? {
                echoCancellation: false,
                noiseSuppression: false,
                autoGainControl: false,
              }
            : false,
        });

        const videoTrack = stream.getVideoTracks()[0];
        if (!videoTrack) {
          stream.getTracks().forEach((t) => t.stop());
          setErrorMsg('Nenhuma faixa de vídeo foi capturada.');
          return false;
        }
        if ('contentHint' in videoTrack) {
          videoTrack.contentHint = options.contentMode === 'motion' || options.fps === 60 ? 'motion' : 'detail';
        }
        videoTrack.onended = () => {
          void stopLocalScreenShare();
        };

        await stopLocalScreenShare();
        localScreenStreamRef.current = stream;
        setLocalScreenStream(stream);
        setShareOptions(options);
        shareOptionsRef.current = options;
        setScreenSharing(true);
        screenSharingRef.current = true;

        const hasAudio = stream.getAudioTracks().length > 0;
        if (options.withAudio && !hasAudio) {
          setNoticeMsg(
            'Nenhuma faixa de áudio foi enviada pelo navegador (comum ao capturar janela inteira ou no Linux/macOS).'
          );
        }

        const title = options.title.trim().slice(0, 60);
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

        for (const p of participantsRef.current) {
          if (p.uid !== myUid) {
            void sendScreenOfferToViewer(p.uid);
          }
        }

        pushIceLog({
          peerUid: 'local',
          channelKind: 'screen',
          event: 'go-live-started',
          detail: `Go Live iniciado (${options.resolution}p ${options.fps}fps @ ${Math.round(
            effectiveBps / 1000
          )} kbps máx${hasAudio ? ' + áudio estéreo' : ''}).`,
        });
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (!/cancel|denied|abort/i.test(msg)) {
          setErrorMsg('Não foi possível iniciar o compartilhamento de tela.');
        } else {
          setNoticeMsg('Permissão de compartilhamento cancelada.');
        }
        return false;
      }
    },
    [myUid, pushIceLog, sendScreenOfferToViewer, stopLocalScreenShare]
  );

  const toggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      localMicStreamRef.current?.getAudioTracks().forEach((t) => {
        t.enabled = !next && !deafenedRef.current;
      });
      void signalingRef.current?.updateParticipant({ muted: next, speaking: false });
      return next;
    });
  }, []);

  const toggleDeafen = useCallback(() => {
    setDeafened((prev) => {
      const next = !prev;
      localMicStreamRef.current?.getAudioTracks().forEach((t) => {
        t.enabled = !next && !mutedRef.current;
      });
      void signalingRef.current?.updateParticipant({ deafened: next, speaking: false });
      return next;
    });
  }, []);

  const toggleCamera = useCallback(async () => {
    if (!joinedRef.current || !myUid) {
      setErrorMsg('Entre em um canal antes de ativar a câmera.');
      return;
    }
    if (cameraOnRef.current) {
      peersRef.current.forEach((entry) => {
        if (entry.channelKind !== 'media') return;
        entry.pc.getSenders().forEach((s) => {
          if (s.track?.kind === 'video') {
            try {
              entry.pc.removeTrack(s);
            } catch {
              // Ignore removeTrack error
            }
          }
        });
      });
      stopLocalCamera();
      void signalingRef.current?.updateParticipant({ cameraOn: false });
      return;
    }

    try {
      const videoConstraints: MediaTrackConstraints = {
        width: { ideal: 640 },
        height: { ideal: 360 },
        frameRate: { ideal: 24, max: 30 },
      };
      if (avSettingsRef.current.cameraDeviceId) {
        videoConstraints.deviceId = { exact: avSettingsRef.current.cameraDeviceId };
      }
      const cam = await navigator.mediaDevices.getUserMedia({
        video: videoConstraints,
        audio: false,
      });
      const vTrack = cam.getVideoTracks()[0];
      localCamStreamRef.current = cam;
      setLocalCameraStream(cam);
      setCameraOn(true);
      peersRef.current.forEach((entry) => {
        if (entry.channelKind !== 'media') return;
        if (vTrack) {
          entry.pc.addTrack(vTrack, cam);
          preferH264OnTransceiver(entry.pc, 'video');
        }
      });
      void signalingRef.current?.updateParticipant({ cameraOn: true });
    } catch {
      setErrorMsg('Não foi possível acessar a câmera. Verifique as permissões do navegador.');
    }
  }, [myUid, stopLocalCamera]);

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
    if (screenSharingRef.current) {
      for (const p of participantsRef.current) {
        if (p.uid !== myUid) {
          await triggerIceRestart(p.uid, 'screen', true);
        }
      }
      return;
    }
    const hostUid = hostInfoRef.current?.uid || remoteScreenHostUid;
    if (!hostUid) return;
    await triggerIceRestart(hostUid, 'screen', true);
  }, [myUid, remoteScreenHostUid, triggerIceRestart]);

  const toggleForceRelay = useCallback(async () => {
    const next = !forceRelayRef.current;
    forceRelayRef.current = next;
    setForceRelayMode(next);
    pushIceLog({
      peerUid: 'local',
      channelKind: 'screen',
      event: 'relay-policy',
      detail: next
        ? 'Modo Relay TURN forçado ativado — solicitando nova rota ao host.'
        : 'Modo automático (direto + TURN fallback) reativado.',
    });
    if (screenSharingRef.current) {
      for (const p of participantsRef.current) {
        if (p.uid !== myUid) {
          await triggerIceRestart(p.uid, 'screen', true);
        }
      }
      return;
    }
    const hostUid = hostInfoRef.current?.uid || remoteScreenHostUid;
    if (hostUid) {
      await triggerIceRestart(hostUid, 'screen', true);
    }
  }, [myUid, pushIceLog, remoteScreenHostUid, triggerIceRestart]);

  const adminForceEndStream = useCallback(async () => {
    if (!signalingRef.current) return;
    const hostUid = hostInfoRef.current?.uid;
    if (hostUid) {
      await signalingRef.current.sendAdminAction(hostUid, 'end-stream');
    }
    await signalingRef.current.forceClearHost();
    setNoticeMsg('Transmissão encerrada pelo administrador.');
  }, []);

  const adminActionUser = useCallback(async (targetUid: string, type: AdminActionType) => {
    if (!signalingRef.current) return;
    await signalingRef.current.sendAdminAction(targetUid, type);
    if (type === 'kick') {
      await signalingRef.current.forceRemoveParticipant(targetUid);
    }
  }, []);

  // Poll getStats() every 1500ms
  useEffect(() => {
    const id = window.setInterval(() => {
      if (peersRef.current.size === 0) return;
      peersRef.current.forEach(async (entry, key) => {
        try {
          const report = await entry.pc.getStats();
          let bytesNow = 0;
          let fps = 0;
          let width = 0;
          let height = 0;
          let codec = '';
          let candidateType = '';
          let packetsLost = 0;
          let rttMs = 0;
          const codecsMap = new Map<string, string>();
          let selectedLocalCandId = '';

          report.forEach((stat) => {
            if (stat.type === 'codec' && stat.mimeType) {
              codecsMap.set(stat.id, String(stat.mimeType).replace(/^(video|audio)\//i, ''));
            }
            if (stat.type === 'candidate-pair' && (stat.state === 'succeeded' || stat.nominated)) {
              selectedLocalCandId = stat.localCandidateId || '';
              if (typeof stat.currentRoundTripTime === 'number') {
                rttMs = Math.round(stat.currentRoundTripTime * 1000);
              }
            }
          });

          report.forEach((stat) => {
            if (stat.id === selectedLocalCandId && stat.type === 'local-candidate') {
              candidateType = String(stat.candidateType || '');
            }
            const isOut = stat.type === 'outbound-rtp' && stat.kind === 'video';
            const isIn = stat.type === 'inbound-rtp' && stat.kind === 'video';
            if ((screenSharingRef.current && isOut) || (!screenSharingRef.current && isIn)) {
              bytesNow = Number((isOut ? stat.bytesSent : stat.bytesReceived) || 0);
              fps = Math.round(Number(stat.framesPerSecond || 0));
              width = Number(stat.frameWidth || 0);
              height = Number(stat.frameHeight || 0);
              if (stat.codecId && codecsMap.has(stat.codecId)) {
                codec = codecsMap.get(stat.codecId) || '';
              }
              if (isIn && typeof stat.packetsLost === 'number') {
                packetsLost = stat.packetsLost;
              }
            }
          });

          const now = Date.now();
          const dt = Math.max(0.5, (now - entry.lastStatsTs) / 1000);
          const bitrateKbps =
            entry.lastBytes > 0 && bytesNow >= entry.lastBytes
              ? Math.round(((bytesNow - entry.lastBytes) * 8) / dt / 1000)
              : 0;
          entry.lastBytes = bytesNow;
          entry.lastStatsTs = now;

          setStatsMap((prev) => ({
            ...prev,
            [key]: {
              peerUid: entry.peerUid,
              channelKind: entry.channelKind,
              bitrateKbps,
              fps,
              width,
              height,
              codec: codec || '—',
              candidateType: candidateType || '—',
              packetsLost,
              rttMs,
              iceState: entry.pc.iceConnectionState,
              connectionState: entry.pc.connectionState,
            },
          }));
        } catch {
          // Ignore stats error
        }
      });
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

  const primaryScreenStats = useMemo(() => {
    return Object.values(statsMap).find((s) => s.channelKind === 'screen') || null;
  }, [statsMap]);

  return {
    joinedRoomId,
    signalingMode,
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
    needsIceReconnect,
    forceRelayMode,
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
    toggleForceRelay,
    adminForceEndStream,
    adminActionUser,
  };
}
