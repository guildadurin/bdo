import {
  getDatabase,
  limitToLast,
  off,
  onChildAdded,
  onChildChanged,
  onChildRemoved,
  onDisconnect,
  onValue,
  push,
  query as rtdbQuery,
  ref,
  remove,
  set,
  update,
  type Database,
  type DatabaseReference,
} from 'firebase/database';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query as fsQuery,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { app, db } from './firebase';
import {
  MAX_ROOM_MESSAGES,
  type AdminActionEvent,
  type AdminActionType,
  type RoomHostInfo,
  type RoomMessage,
  type RoomParticipant,
  type SignalingMode,
  type UserPresenceStatus,
} from './streamingTypes';

export interface SignalOfferPayload {
  fromUid: string;
  toUid: string;
  channelKind: 'screen' | 'media';
  sdp: RTCSessionDescriptionInit;
  createdAt: number;
}

export interface SignalAnswerPayload {
  fromUid: string;
  toUid: string;
  channelKind: 'screen' | 'media';
  sdp: RTCSessionDescriptionInit;
  createdAt: number;
}

export interface SignalCandidatePayload {
  fromUid: string;
  toUid: string;
  channelKind: 'screen' | 'media';
  candidate: RTCIceCandidateInit;
  createdAt: number;
}

export interface SignalingCallbacks {
  onParticipantsChange: (participants: RoomParticipant[]) => void;
  onHostChange: (host: RoomHostInfo | null) => void;
  onMessagesChange: (messages: RoomMessage[]) => void;
  onOffer: (offer: SignalOfferPayload) => void;
  onAnswer: (answer: SignalAnswerPayload) => void;
  onCandidate: (cand: SignalCandidatePayload) => void;
  onAdminAction: (action: AdminActionEvent) => void;
  onError?: (message: string) => void;
}

export interface SignalingClient {
  mode: SignalingMode;
  roomId: string;
  join: (me: RoomParticipant) => Promise<void>;
  updateParticipant: (patch: Partial<RoomParticipant>) => Promise<void>;
  setHost: (host: RoomHostInfo | null) => Promise<void>;
  sendOffer: (
    toUid: string,
    channelKind: 'screen' | 'media',
    sdp: RTCSessionDescriptionInit
  ) => Promise<void>;
  sendAnswer: (
    toUid: string,
    channelKind: 'screen' | 'media',
    sdp: RTCSessionDescriptionInit
  ) => Promise<void>;
  sendCandidate: (
    toUid: string,
    channelKind: 'screen' | 'media',
    candidate: RTCIceCandidateInit
  ) => Promise<void>;
  clearPairSignals: (peerUid: string, channelKind: 'screen' | 'media') => Promise<void>;
  sendMessage: (msg: Omit<RoomMessage, 'id' | 'ts'>) => Promise<void>;
  sendAdminAction: (targetUid: string, type: AdminActionType) => Promise<void>;
  forceClearHost: () => Promise<void>;
  forceRemoveParticipant: (targetUid: string) => Promise<void>;
  leave: () => Promise<void>;
}

export function makePeerKey(
  fromUid: string,
  toUid: string,
  channelKind: 'screen' | 'media'
): string {
  const safeFrom = fromUid.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 36);
  const safeTo = toUid.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 36);
  return `${channelKind}_${safeFrom}_${safeTo}`;
}

export function createSignalingClient(params: {
  roomId: string;
  myUid: string;
  databaseUrl: string;
  callbacks: SignalingCallbacks;
}): SignalingClient {
  if (params.databaseUrl) {
    return createRtdbSignalingClient(params);
  }
  return createFirestoreSignalingClient({
    roomId: params.roomId,
    myUid: params.myUid,
    callbacks: params.callbacks,
  });
}

function getSafeRtdb(databaseUrl: string): Database {
  return getDatabase(app, databaseUrl);
}

/**
 * Lightweight sidebar subscription for showing who is inside each channel
 * (like Discord Web) without pulling offers/answers/candidates.
 */
export function subscribeRoomPresencePreview(params: {
  roomIds: string[];
  databaseUrl: string;
  onUpdate: (roomMap: Record<string, { participants: { uid: string; displayName: string; avatarUrl: string; streaming: boolean; streamTitle?: string }[] }>) => void;
}): () => void {
  const { roomIds, databaseUrl, onUpdate } = params;
  const result: Record<string, { participants: { uid: string; displayName: string; avatarUrl: string; streaming: boolean; streamTitle?: string }[] }> = {};
  const cleanups: (() => void)[] = [];

  if (databaseUrl) {
    const rtdb = getSafeRtdb(databaseUrl);
    roomIds.forEach((rid) => {
      const r = ref(rtdb, `rooms/${rid}/participants`);
      const cb = onValue(
        r,
        (snap) => {
          const list: { uid: string; displayName: string; avatarUrl: string; streaming: boolean; streamTitle?: string }[] = [];
          snap.forEach((child) => {
            const val = child.val() as Record<string, unknown> | null;
            if (!val || !child.key) return;
            list.push({
              uid: child.key,
              displayName: String(val.displayName || 'Aventureiro').slice(0, 40),
              avatarUrl: String(val.avatarUrl || ''),
              streaming: Boolean(val.streaming),
              streamTitle: typeof val.streamTitle === 'string' ? val.streamTitle : '',
            });
          });
          result[rid] = { participants: list };
          onUpdate({ ...result });
        },
        () => {}
      );
      cleanups.push(() => {
        off(r, 'value', cb);
      });
    });
  } else {
    roomIds.forEach((rid) => {
      const colRef = collection(db, 'streamingRooms', rid, 'participants');
      const unsub = onSnapshot(
        colRef,
        (snap) => {
          result[rid] = {
            participants: snap.docs.map((d) => {
              const val = d.data() as Record<string, unknown>;
              return {
                uid: d.id,
                displayName: String(val.displayName || 'Aventureiro').slice(0, 40),
                avatarUrl: String(val.avatarUrl || ''),
                streaming: Boolean(val.screenSharing),
                streamTitle: typeof val.streamTitle === 'string' ? val.streamTitle : '',
              };
            }),
          };
          onUpdate({ ...result });
        },
        () => {}
      );
      cleanups.push(unsub);
    });
  }

  return () => {
    cleanups.forEach((fn) => fn());
  };
}

function createRtdbSignalingClient(params: {
  roomId: string;
  myUid: string;
  databaseUrl: string;
  callbacks: SignalingCallbacks;
}): SignalingClient {
  const { roomId, myUid, databaseUrl, callbacks } = params;
  const rtdb = getSafeRtdb(databaseUrl);
  const hostRef = ref(rtdb, `rooms/${roomId}/host`);
  const participantsRef = ref(rtdb, `rooms/${roomId}/participants`);
  const myParticipantRef = ref(rtdb, `rooms/${roomId}/participants/${myUid}`);
  const offersRef = ref(rtdb, `rooms/${roomId}/offers`);
  const answersRef = ref(rtdb, `rooms/${roomId}/answers`);
  const candidatesRef = ref(rtdb, `rooms/${roomId}/candidates`);
  const messagesRef = rtdbQuery(ref(rtdb, `rooms/${roomId}/messages`), limitToLast(MAX_ROOM_MESSAGES));
  const adminActionsRef = ref(rtdb, `rooms/${roomId}/adminActions`);

  const participantsMap = new Map<string, RoomParticipant>();
  const attachedRefs: DatabaseReference[] = [];
  const sentPairKeys = new Set<string>();
  const seenActionIds = new Set<string>();
  let cleanupCandRefs: () => void = () => {};
  let isHost = false;
  let joined = false;
  let disposed = false;

  const parseParticipant = (uid: string, raw: Record<string, unknown>): RoomParticipant => ({
    uid,
    displayName: String(raw.displayName || 'Aventureiro').slice(0, 40),
    handle: String(raw.handle || '').slice(0, 32),
    avatarUrl: String(raw.avatarUrl || ''),
    accentColor:
      typeof raw.accentColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.accentColor)
        ? raw.accentColor
        : '#c9a14a',
    status: normalizeStatus(raw.status),
    bio: String(raw.bio || '').slice(0, 180),
    muted: Boolean(raw.muted),
    deafened: Boolean(raw.deafened),
    speaking: Boolean(raw.speaking),
    cameraOn: Boolean(raw.cameraOn),
    screenSharing: Boolean(raw.streaming),
    streamTitle: typeof raw.streamTitle === 'string' ? raw.streamTitle.slice(0, 60) : '',
    screenFps: (raw.screenFps === 60 ? 60 : raw.screenFps === 30 ? 30 : 0) as 0 | 30 | 60,
    screenHeight: (
      raw.screenHeight === 1080
        ? 1080
        : raw.screenHeight === 720
        ? 720
        : raw.screenHeight === 480
        ? 480
        : 0
    ) as 0 | 480 | 720 | 1080,
    joinedAt: Number(raw.joinedAt || Date.now()),
    updatedAt: Number(raw.updatedAt || Date.now()),
  });

  const emitParticipants = () => {
    if (disposed) return;
    callbacks.onParticipantsChange(
      Array.from(participantsMap.values()).sort((a, b) => a.joinedAt - b.joinedAt)
    );
  };

  const trackAndListen = () => {
    attachedRefs.push(hostRef, participantsRef, offersRef, answersRef, candidatesRef, adminActionsRef);

    onValue(
      hostRef,
      (snap) => {
        if (disposed) return;
        const val = snap.val() as RoomHostInfo | null;
        if (!val || !val.uid) {
          callbacks.onHostChange(null);
          return;
        }
        callbacks.onHostChange({
          uid: val.uid,
          sessionId: String(val.sessionId || ''),
          startedAt: Number(val.startedAt || Date.now()),
          title: typeof val.title === 'string' ? val.title.slice(0, 60) : '',
          resolution:
            val.resolution === 1080 ? 1080 : val.resolution === 720 ? 720 : val.resolution === 480 ? 480 : undefined,
          fps: val.fps === 60 ? 60 : val.fps === 30 ? 30 : undefined,
        });
      },
      (err) => callbacks.onError?.(`Erro ao ler host no Realtime Database: ${err.message}`)
    );

    onChildAdded(participantsRef, (snap) => {
      if (disposed || !snap.key) return;
      const val = snap.val() as Record<string, unknown> | null;
      if (!val) return;
      participantsMap.set(snap.key, parseParticipant(snap.key, val));
      emitParticipants();
    });

    onChildChanged(participantsRef, (snap) => {
      if (disposed || !snap.key) return;
      const val = snap.val() as Record<string, unknown> | null;
      if (!val) return;
      participantsMap.set(snap.key, parseParticipant(snap.key, val));
      emitParticipants();
    });

    onChildRemoved(participantsRef, (snap) => {
      if (disposed || !snap.key) return;
      participantsMap.delete(snap.key);
      emitParticipants();
    });

    const handleOfferSnap = (snap: { key: string | null; val: () => unknown }) => {
      if (disposed || !snap.key) return;
      const val = snap.val() as {
        fromUid?: string;
        toUid?: string;
        channelKind?: 'screen' | 'media';
        sdp?: string;
        createdAt?: number;
      } | null;
      if (!val || val.toUid !== myUid || !val.fromUid || !val.sdp) return;
      try {
        const sdp = JSON.parse(val.sdp) as RTCSessionDescriptionInit;
        callbacks.onOffer({
          fromUid: val.fromUid,
          toUid: val.toUid,
          channelKind: val.channelKind === 'screen' ? 'screen' : 'media',
          sdp,
          createdAt: Number(val.createdAt || Date.now()),
        });
      } catch {
        // Ignore malformed SDP
      }
      void remove(ref(rtdb, `rooms/${roomId}/offers/${snap.key}`)).catch(() => {});
    };
    onChildAdded(offersRef, handleOfferSnap);
    onChildChanged(offersRef, handleOfferSnap);

    const handleAnswerSnap = (snap: { key: string | null; val: () => unknown }) => {
      if (disposed || !snap.key) return;
      const val = snap.val() as {
        fromUid?: string;
        toUid?: string;
        channelKind?: 'screen' | 'media';
        sdp?: string;
        createdAt?: number;
      } | null;
      if (!val || val.toUid !== myUid || !val.fromUid || !val.sdp) return;
      try {
        const sdp = JSON.parse(val.sdp) as RTCSessionDescriptionInit;
        callbacks.onAnswer({
          fromUid: val.fromUid,
          toUid: val.toUid,
          channelKind: val.channelKind === 'screen' ? 'screen' : 'media',
          sdp,
          createdAt: Number(val.createdAt || Date.now()),
        });
      } catch {
        // Ignore malformed SDP
      }
      void remove(ref(rtdb, `rooms/${roomId}/answers/${snap.key}`)).catch(() => {});
    };
    onChildAdded(answersRef, handleAnswerSnap);
    onChildChanged(answersRef, handleAnswerSnap);

    const candidateChildRefs: DatabaseReference[] = [];
    const safeMySuffix = `_${myUid.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 36)}`;
    onChildAdded(candidatesRef, (pairSnap) => {
      if (disposed || !pairSnap.key || !pairSnap.key.endsWith(safeMySuffix)) return;
      const pairKey = pairSnap.key;
      const pairRef = ref(rtdb, `rooms/${roomId}/candidates/${pairKey}`);
      candidateChildRefs.push(pairRef);
      onChildAdded(pairRef, (candSnap) => {
        if (disposed || !candSnap.key) return;
        const val = candSnap.val() as {
          fromUid?: string;
          toUid?: string;
          channelKind?: 'screen' | 'media';
          candidate?: string;
          createdAt?: number;
        } | null;
        if (!val || val.toUid !== myUid || !val.fromUid || !val.candidate) return;
        try {
          const candidate = JSON.parse(val.candidate) as RTCIceCandidateInit;
          callbacks.onCandidate({
            fromUid: val.fromUid,
            toUid: val.toUid,
            channelKind: val.channelKind === 'screen' ? 'screen' : 'media',
            candidate,
            createdAt: Number(val.createdAt || Date.now()),
          });
        } catch {
          // Ignore malformed candidate
        }
        void remove(ref(rtdb, `rooms/${roomId}/candidates/${pairKey}/${candSnap.key}`)).catch(() => {});
      });
    });

    onValue(messagesRef, (snap) => {
      if (disposed) return;
      const list: RoomMessage[] = [];
      snap.forEach((child) => {
        const val = child.val() as Record<string, unknown> | null;
        if (!val || !child.key) return;
        list.push({
          id: child.key,
          authorUid: String(val.authorUid || ''),
          authorName: String(val.authorName || 'Aventureiro'),
          authorAvatar: String(val.authorAvatar || ''),
          accentColor:
            typeof val.accentColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(val.accentColor)
              ? val.accentColor
              : '#c9a14a',
          text: String(val.text || ''),
          ts: Number(val.createdAt || Date.now()),
        });
      });
      callbacks.onMessagesChange(list.slice(-MAX_ROOM_MESSAGES));
    });

    onChildAdded(adminActionsRef, (snap) => {
      if (disposed || !snap.key || seenActionIds.has(snap.key)) return;
      seenActionIds.add(snap.key);
      const val = snap.val() as { type?: AdminActionType; targetUid?: string; createdAt?: number } | null;
      if (!val || !val.type || !val.targetUid) return;
      if (val.targetUid === myUid) {
        callbacks.onAdminAction({
          id: snap.key,
          type: val.type,
          targetUid: val.targetUid,
          createdAt: Number(val.createdAt || Date.now()),
        });
        void remove(ref(rtdb, `rooms/${roomId}/adminActions/${snap.key}`)).catch(() => {});
      }
    });

    cleanupCandRefs = () => {
      candidateChildRefs.forEach((r) => off(r));
    };
  };

  return {
    mode: 'rtdb',
    roomId,
    async join(me) {
      joined = true;
      disposed = false;
      await set(myParticipantRef, {
        uid: me.uid,
        displayName: me.displayName.slice(0, 40),
        handle: me.handle.slice(0, 32),
        avatarUrl: me.avatarUrl.length <= 205_000 ? me.avatarUrl : '',
        accentColor: me.accentColor,
        status: me.status,
        bio: me.bio.slice(0, 180),
        muted: me.muted,
        deafened: me.deafened,
        speaking: false,
        cameraOn: me.cameraOn,
        streaming: me.screenSharing,
        streamTitle: (me.streamTitle || '').slice(0, 60),
        screenFps: me.screenFps ?? 0,
        screenHeight: me.screenHeight ?? 0,
        joinedAt: me.joinedAt,
        updatedAt: Date.now(),
      });
      await onDisconnect(myParticipantRef).remove();
      trackAndListen();
    },
    async updateParticipant(patch) {
      if (!joined || disposed) return;
      const payload: Record<string, unknown> = { updatedAt: Date.now() };
      if (patch.displayName !== undefined) payload.displayName = patch.displayName.slice(0, 40);
      if (patch.handle !== undefined) payload.handle = patch.handle.slice(0, 32);
      if (patch.avatarUrl !== undefined) payload.avatarUrl = patch.avatarUrl.length <= 205_000 ? patch.avatarUrl : '';
      if (patch.accentColor !== undefined) payload.accentColor = patch.accentColor;
      if (patch.status !== undefined) payload.status = patch.status;
      if (patch.bio !== undefined) payload.bio = patch.bio.slice(0, 180);
      if (patch.muted !== undefined) payload.muted = patch.muted;
      if (patch.deafened !== undefined) payload.deafened = patch.deafened;
      if (patch.speaking !== undefined) payload.speaking = patch.speaking;
      if (patch.cameraOn !== undefined) payload.cameraOn = patch.cameraOn;
      if (patch.screenSharing !== undefined) payload.streaming = patch.screenSharing;
      if (patch.streamTitle !== undefined) payload.streamTitle = patch.streamTitle.slice(0, 60);
      if (patch.screenFps !== undefined) payload.screenFps = patch.screenFps;
      if (patch.screenHeight !== undefined) payload.screenHeight = patch.screenHeight;
      await update(myParticipantRef, payload);
    },
    async setHost(host) {
      if (!host) {
        isHost = false;
        await onDisconnect(hostRef).cancel().catch(() => {});
        await remove(hostRef).catch(() => {});
        return;
      }
      isHost = true;
      await set(hostRef, {
        uid: host.uid,
        sessionId: host.sessionId,
        startedAt: host.startedAt,
        title: (host.title || '').slice(0, 60),
        resolution: host.resolution ?? 720,
        fps: host.fps ?? 30,
      });
      await onDisconnect(hostRef).remove();
    },
    async sendOffer(toUid, channelKind, sdp) {
      const peerKey = makePeerKey(myUid, toUid, channelKind);
      sentPairKeys.add(peerKey);
      const targetRef = ref(rtdb, `rooms/${roomId}/offers/${peerKey}`);
      await set(targetRef, {
        fromUid: myUid,
        toUid,
        channelKind,
        sdp: JSON.stringify(sdp),
        createdAt: Date.now(),
      });
      void onDisconnect(targetRef).remove();
    },
    async sendAnswer(toUid, channelKind, sdp) {
      const peerKey = makePeerKey(myUid, toUid, channelKind);
      sentPairKeys.add(peerKey);
      const targetRef = ref(rtdb, `rooms/${roomId}/answers/${peerKey}`);
      await set(targetRef, {
        fromUid: myUid,
        toUid,
        channelKind,
        sdp: JSON.stringify(sdp),
        createdAt: Date.now(),
      });
      void onDisconnect(targetRef).remove();
    },
    async sendCandidate(toUid, channelKind, candidate) {
      const peerKey = makePeerKey(myUid, toUid, channelKind);
      sentPairKeys.add(peerKey);
      const listRef = ref(rtdb, `rooms/${roomId}/candidates/${peerKey}`);
      const newRef = push(listRef);
      await set(newRef, {
        fromUid: myUid,
        toUid,
        channelKind,
        candidate: JSON.stringify(candidate),
        createdAt: Date.now(),
      });
      void onDisconnect(listRef).remove();
    },
    async clearPairSignals(peerUid, channelKind) {
      const k1 = makePeerKey(myUid, peerUid, channelKind);
      const k2 = makePeerKey(peerUid, myUid, channelKind);
      await Promise.allSettled([
        remove(ref(rtdb, `rooms/${roomId}/offers/${k1}`)),
        remove(ref(rtdb, `rooms/${roomId}/answers/${k1}`)),
        remove(ref(rtdb, `rooms/${roomId}/candidates/${k1}`)),
        remove(ref(rtdb, `rooms/${roomId}/offers/${k2}`)),
        remove(ref(rtdb, `rooms/${roomId}/answers/${k2}`)),
        remove(ref(rtdb, `rooms/${roomId}/candidates/${k2}`)),
      ]);
    },
    async sendMessage(msg) {
      const newMsgRef = push(ref(rtdb, `rooms/${roomId}/messages`));
      await set(newMsgRef, {
        authorUid: msg.authorUid,
        authorName: msg.authorName.slice(0, 40),
        authorAvatar: msg.authorAvatar.length <= 205_000 ? msg.authorAvatar : '',
        accentColor: msg.accentColor,
        text: msg.text.trim().slice(0, 500),
        createdAt: Date.now(),
      });
    },
    async sendAdminAction(targetUid, type) {
      const newRef = push(adminActionsRef);
      await set(newRef, { type, targetUid, createdAt: Date.now() });
    },
    async forceClearHost() {
      await remove(hostRef);
    },
    async forceRemoveParticipant(targetUid) {
      await remove(ref(rtdb, `rooms/${roomId}/participants/${targetUid}`));
    },
    async leave() {
      if (disposed) return;
      disposed = true;
      cleanupCandRefs();
      attachedRefs.forEach((r) => off(r));
      off(messagesRef);

      const tasks: Promise<unknown>[] = [remove(myParticipantRef).catch(() => {})];
      if (isHost) {
        tasks.push(onDisconnect(hostRef).cancel().catch(() => {}));
        tasks.push(remove(hostRef).catch(() => {}));
      }
      sentPairKeys.forEach((key) => {
        tasks.push(remove(ref(rtdb, `rooms/${roomId}/offers/${key}`)).catch(() => {}));
        tasks.push(remove(ref(rtdb, `rooms/${roomId}/answers/${key}`)).catch(() => {}));
        tasks.push(remove(ref(rtdb, `rooms/${roomId}/candidates/${key}`)).catch(() => {}));
      });
      sentPairKeys.clear();
      await Promise.allSettled(tasks);
      joined = false;
      isHost = false;
    },
  };
}

/**
 * SDP/ICE-only Firestore fallback used solely while no Firebase Realtime
 * Database URL has been configured. NEVER transfers video/audio/base64 media.
 */
function createFirestoreSignalingClient(params: {
  roomId: string;
  myUid: string;
  callbacks: SignalingCallbacks;
}): SignalingClient {
  const { roomId, myUid, callbacks } = params;
  const participantsCol = collection(db, 'streamingRooms', roomId, 'participants');
  const signalsCol = collection(db, 'streamingRooms', roomId, 'signals');
  const messagesCol = collection(db, 'streamingRooms', roomId, 'messages');
  const myDocRef = doc(participantsCol, myUid);

  const unsubs: (() => void)[] = [];
  const seenSignals = new Set<string>();
  let disposed = false;
  let joined = false;

  return {
    mode: 'firestore-sdp',
    roomId,
    async join(me) {
      joined = true;
      disposed = false;
      await setDoc(myDocRef, {
        uid: me.uid,
        displayName: me.displayName.slice(0, 40),
        handle: me.handle.slice(0, 32),
        avatarUrl: me.avatarUrl.length <= 205_000 ? me.avatarUrl : '',
        accentColor: me.accentColor,
        status: me.status,
        bio: me.bio.slice(0, 180),
        muted: me.muted,
        deafened: me.deafened,
        speaking: false,
        cameraOn: me.cameraOn,
        screenSharing: me.screenSharing,
        streamTitle: (me.streamTitle || '').slice(0, 60),
        screenFps: me.screenFps ?? 0,
        screenHeight: me.screenHeight ?? 0,
        joinedAt: me.joinedAt,
        updatedAt: Date.now(),
      });

      unsubs.push(
        onSnapshot(
          participantsCol,
          (snap) => {
            if (disposed) return;
            const list: RoomParticipant[] = snap.docs
              .map((d) => {
                const raw = d.data() as Partial<RoomParticipant>;
                return {
                  uid: d.id,
                  displayName: String(raw.displayName || 'Aventureiro').slice(0, 40),
                  handle: String(raw.handle || '').slice(0, 32),
                  avatarUrl: String(raw.avatarUrl || ''),
                  accentColor:
                    typeof raw.accentColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.accentColor)
                      ? raw.accentColor
                      : '#c9a14a',
                  status: normalizeStatus(raw.status),
                  bio: String(raw.bio || '').slice(0, 180),
                  muted: Boolean(raw.muted),
                  deafened: Boolean(raw.deafened),
                  speaking: Boolean(raw.speaking),
                  cameraOn: Boolean(raw.cameraOn),
                  screenSharing: Boolean(raw.screenSharing),
                  streamTitle: typeof raw.streamTitle === 'string' ? raw.streamTitle.slice(0, 60) : '',
                  screenFps: (raw.screenFps === 60 ? 60 : raw.screenFps === 30 ? 30 : 0) as 0 | 30 | 60,
                  screenHeight: (
                    raw.screenHeight === 1080
                      ? 1080
                      : raw.screenHeight === 720
                      ? 720
                      : raw.screenHeight === 480
                      ? 480
                      : 0
                  ) as 0 | 480 | 720 | 1080,
                  joinedAt: Number(raw.joinedAt || Date.now()),
                  updatedAt: Number(raw.updatedAt || Date.now()),
                };
              })
              .sort((a, b) => a.joinedAt - b.joinedAt);
            callbacks.onParticipantsChange(list);

            const host = list.find((p) => p.screenSharing);
            if (host) {
              callbacks.onHostChange({
                uid: host.uid,
                sessionId: `${host.uid}-${host.joinedAt}`,
                startedAt: host.updatedAt,
                title: host.streamTitle || '',
                resolution:
                  host.screenHeight === 1080
                    ? 1080
                    : host.screenHeight === 720
                    ? 720
                    : host.screenHeight === 480
                    ? 480
                    : 720,
                fps: host.screenFps === 60 ? 60 : 30,
              });
            } else {
              callbacks.onHostChange(null);
            }
          },
          (err) => callbacks.onError?.(`Erro na presença da sala: ${err.message}`)
        )
      );

      unsubs.push(
        onSnapshot(
          fsQuery(signalsCol, where('toUid', '==', myUid)),
          (snap) => {
            if (disposed) return;
            snap.docChanges().forEach((change) => {
              if (change.type !== 'added') return;
              const sid = change.doc.id;
              if (seenSignals.has(sid)) return;
              seenSignals.add(sid);
              const data = change.doc.data() as {
                kind?: string;
                channel?: 'screen' | 'media' | 'admin';
                fromUid?: string;
                toUid?: string;
                payload?: string;
                ts?: number;
              };
              if (!data.fromUid || !data.toUid || !data.kind) return;
              if (data.channel === 'admin') {
                if (data.kind === 'end-stream' || data.kind === 'mute' || data.kind === 'kick') {
                  callbacks.onAdminAction({
                    id: sid,
                    type: data.kind,
                    targetUid: data.toUid,
                    createdAt: Number(data.ts || Date.now()),
                  });
                }
              } else {
                const channelKind = data.channel === 'screen' ? 'screen' : 'media';
                try {
                  const parsed = JSON.parse(data.payload || '{}');
                  if (data.kind === 'offer') {
                    callbacks.onOffer({
                      fromUid: data.fromUid,
                      toUid: data.toUid,
                      channelKind,
                      sdp: parsed as RTCSessionDescriptionInit,
                      createdAt: Number(data.ts || Date.now()),
                    });
                  } else if (data.kind === 'answer') {
                    callbacks.onAnswer({
                      fromUid: data.fromUid,
                      toUid: data.toUid,
                      channelKind,
                      sdp: parsed as RTCSessionDescriptionInit,
                      createdAt: Number(data.ts || Date.now()),
                    });
                  } else if (data.kind === 'candidate') {
                    callbacks.onCandidate({
                      fromUid: data.fromUid,
                      toUid: data.toUid,
                      channelKind,
                      candidate: parsed as RTCIceCandidateInit,
                      createdAt: Number(data.ts || Date.now()),
                    });
                  }
                } catch {
                  // Ignore malformed SDP/ICE
                }
              }
              void deleteDoc(doc(signalsCol, sid)).catch(() => {});
            });
          },
          (err) => callbacks.onError?.(`Erro na sinalização SDP: ${err.message}`)
        )
      );

      unsubs.push(
        onSnapshot(
          fsQuery(messagesCol, orderBy('ts', 'desc'), limit(MAX_ROOM_MESSAGES)),
          (snap) => {
            if (disposed) return;
            const list: RoomMessage[] = snap.docs
              .map((d) => {
                const val = d.data() as Record<string, unknown>;
                return {
                  id: d.id,
                  authorUid: String(val.authorUid || ''),
                  authorName: String(val.authorName || 'Aventureiro'),
                  authorAvatar: String(val.authorAvatar || ''),
                  accentColor:
                    typeof val.accentColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(val.accentColor)
                      ? val.accentColor
                      : '#c9a14a',
                  text: String(val.text || ''),
                  ts: Number(val.ts || Date.now()),
                };
              })
              .reverse();
            callbacks.onMessagesChange(list);
          },
          () => {}
        )
      );
    },
    async updateParticipant(patch) {
      if (!joined || disposed) return;
      const payload: Record<string, unknown> = { updatedAt: Date.now() };
      if (patch.displayName !== undefined) payload.displayName = patch.displayName.slice(0, 40);
      if (patch.handle !== undefined) payload.handle = patch.handle.slice(0, 32);
      if (patch.avatarUrl !== undefined) payload.avatarUrl = patch.avatarUrl.length <= 205_000 ? patch.avatarUrl : '';
      if (patch.accentColor !== undefined) payload.accentColor = patch.accentColor;
      if (patch.status !== undefined) payload.status = patch.status;
      if (patch.bio !== undefined) payload.bio = patch.bio.slice(0, 180);
      if (patch.muted !== undefined) payload.muted = patch.muted;
      if (patch.deafened !== undefined) payload.deafened = patch.deafened;
      if (patch.speaking !== undefined) payload.speaking = patch.speaking;
      if (patch.cameraOn !== undefined) payload.cameraOn = patch.cameraOn;
      if (patch.screenSharing !== undefined) payload.screenSharing = patch.screenSharing;
      if (patch.streamTitle !== undefined) payload.streamTitle = patch.streamTitle.slice(0, 60);
      if (patch.screenFps !== undefined) payload.screenFps = patch.screenFps;
      if (patch.screenHeight !== undefined) payload.screenHeight = patch.screenHeight;
      await updateDoc(myDocRef, payload);
    },
    async setHost(host) {
      if (!joined || disposed) return;
      await updateDoc(myDocRef, {
        screenSharing: Boolean(host),
        streamTitle: (host?.title || '').slice(0, 60),
        screenFps: host?.fps ?? 0,
        screenHeight: host?.resolution ?? 0,
        updatedAt: Date.now(),
      }).catch(() => {});
    },
    async sendOffer(toUid, channelKind, sdp) {
      const id = `off_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
      await setDoc(doc(signalsCol, id), {
        kind: 'offer',
        channel: channelKind,
        fromUid: myUid,
        toUid,
        payload: JSON.stringify(sdp),
        ts: Date.now(),
      });
    },
    async sendAnswer(toUid, channelKind, sdp) {
      const id = `ans_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
      await setDoc(doc(signalsCol, id), {
        kind: 'answer',
        channel: channelKind,
        fromUid: myUid,
        toUid,
        payload: JSON.stringify(sdp),
        ts: Date.now(),
      });
    },
    async sendCandidate(toUid, channelKind, candidate) {
      const id = `ice_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
      await setDoc(doc(signalsCol, id), {
        kind: 'candidate',
        channel: channelKind,
        fromUid: myUid,
        toUid,
        payload: JSON.stringify(candidate),
        ts: Date.now(),
      });
    },
    async clearPairSignals(peerUid) {
      try {
        const snap = await getDocs(fsQuery(signalsCol, where('fromUid', '==', myUid)));
        const batch = writeBatch(db);
        let count = 0;
        snap.docs.forEach((d) => {
          if (d.data().toUid === peerUid) {
            batch.delete(d.ref);
            count += 1;
          }
        });
        if (count > 0) await batch.commit();
      } catch {
        // Ignore cleanup errors
      }
    },
    async sendMessage(msg) {
      const id = `msg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
      await setDoc(doc(messagesCol, id), {
        authorUid: msg.authorUid,
        authorName: msg.authorName.slice(0, 40),
        authorAvatar: msg.authorAvatar.length <= 205_000 ? msg.authorAvatar : '',
        accentColor: msg.accentColor,
        text: msg.text.trim().slice(0, 500),
        ts: Date.now(),
      });
    },
    async sendAdminAction(targetUid, type) {
      const id = `adm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
      await setDoc(doc(signalsCol, id), {
        kind: type,
        channel: 'admin',
        fromUid: myUid,
        toUid: targetUid,
        payload: '{}',
        ts: Date.now(),
      });
    },
    async forceClearHost() {
      const snap = await getDocs(participantsCol);
      const batch = writeBatch(db);
      snap.docs.forEach((d) => {
        if (d.data().screenSharing) {
          batch.update(d.ref, { screenSharing: false, streamTitle: '', screenFps: 0, screenHeight: 0, updatedAt: Date.now() });
        }
      });
      await batch.commit();
    },
    async forceRemoveParticipant(targetUid) {
      await deleteDoc(doc(participantsCol, targetUid)).catch(() => {});
    },
    async leave() {
      if (disposed) return;
      disposed = true;
      unsubs.forEach((fn) => fn());
      unsubs.length = 0;
      await deleteDoc(myDocRef).catch(() => {});
      try {
        const snap = await getDocs(fsQuery(signalsCol, where('fromUid', '==', myUid)));
        const batch = writeBatch(db);
        snap.docs.forEach((d) => batch.delete(d.ref));
        if (!snap.empty) await batch.commit();
      } catch {
        // Ignore cleanup errors
      }
      joined = false;
    },
  };
}

function normalizeStatus(raw: unknown): UserPresenceStatus {
  if (raw === 'ocupado' || raw === 'ausente' || raw === 'em-raid') return raw;
  return 'online';
}
