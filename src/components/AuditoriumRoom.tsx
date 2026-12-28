import {
  addDoc,
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  AlertCircle,
  Camera,
  Clock,
  HeadphoneOff,
  Headphones,
  ImagePlus,
  Loader2,
  MessageSquare,
  Mic,
  MicOff,
  PhoneCall,
  PhoneOff,
  Send,
  Smile,
  Trash2,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type FormEvent,
} from 'react';
import { useAuth } from '../contexts/AuthContext';
import { audioEngine } from '../lib/audio';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  CHAT_EMOTICONS,
  formatShortDate,
  type AuditoriumMessageRecord,
  type AuditoriumVoiceRecord,
  type UserProfileRecord,
} from '../lib/guildData';
import {
  compressImageFile,
  formatBytes,
  MAX_MEDIA_BYTES,
  MAX_MEDIA_DATAURL_LEN,
  UPLOAD_PROFILES,
} from '../lib/mediaUpload';

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
  ],
};

const AVATAR_UPLOAD_PROFILE = {
  maxWidth: 256,
  maxHeight: 256,
  targetBytes: 55_000,
  keepTransparency: true,
};

const MAX_AVATAR_DATAURL_LEN = 160_000;
const MAX_CHAT_IMAGE_WIDTH = 1280;
const MAX_CHAT_IMAGE_HEIGHT = 960;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function isAuditoriumItemExpired(
  createdAt?: Date | null,
  expiresAt?: Date | null,
  nowMs = Date.now()
): boolean {
  if (expiresAt && expiresAt.getTime() <= nowMs) return true;
  if (createdAt && nowMs - createdAt.getTime() >= SEVEN_DAYS_MS) return true;
  return false;
}

function makeSessionId(): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `aud_${Date.now()}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
}

function makeMediaId(): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `am_${Date.now()}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
}

function waitForIceGatheringComplete(
  pc: RTCPeerConnection,
  timeoutMs = 2200
): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      pc.removeEventListener('icegatheringstatechange', onState);
      window.clearTimeout(timer);
      resolve();
    };
    const onState = () => {
      if (pc.iceGatheringState === 'complete') finish();
    };
    pc.addEventListener('icegatheringstatechange', onState);
    const timer = window.setTimeout(finish, timeoutMs);
  });
}

function getInitials(name: string): string {
  const clean = name.trim();
  if (!clean) return 'D';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

export function AvatarCircle({
  src,
  name,
  size = 'md',
  speaking = false,
  className = '',
}: {
  src?: string;
  name: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  speaking?: boolean;
  className?: string;
}) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [src]);

  const sizeClasses: Record<typeof size, string> = {
    xs: 'w-7 h-7 text-[10px]',
    sm: 'w-8 h-8 text-xs',
    md: 'w-10 h-10 text-xs',
    lg: 'w-14 h-14 text-sm',
    xl: 'w-24 h-24 text-2xl',
  };

  const validSrc =
    src &&
    !imgFailed &&
    (src.startsWith('data:image/') ||
      src.startsWith('https://') ||
      src.startsWith('http://'))
      ? src
      : '';

  return (
    <div
      className={`relative rounded-full shrink-0 overflow-hidden flex items-center justify-center font-display font-semibold bg-[#1b1610] text-[#e6c678] border transition-all duration-150 ${
        speaking
          ? 'border-[#e6c678] ring-2 ring-[#c9a14a]/80 shadow-[0_0_16px_rgba(201,161,74,0.45)]'
          : 'border-[#c9a14a]/35'
      } ${sizeClasses[size]} ${className}`}
    >
      {validSrc ? (
        <img
          src={validSrc}
          alt={name}
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="w-full h-full object-cover"
        />
      ) : (
        <span aria-hidden="true">{getInitials(name)}</span>
      )}
    </div>
  );
}

export function UserProfileModal({
  open,
  onClose,
  profile,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  profile: UserProfileRecord | null;
  onSaved?: (next: UserProfileRecord) => void;
}) {
  const { user, familyName, setFamilyName } = useAuth();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [familyInput, setFamilyInput] = useState('');
  const [displayInput, setDisplayInput] = useState('');
  const [avatarDataUrl, setAvatarDataUrl] = useState('');
  const [photoSizeBytes, setPhotoSizeBytes] = useState<number | null>(null);
  const [processingPhoto, setProcessingPhoto] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !user) return;
    setFamilyInput(
      profile?.familyName || familyName || user.displayName || 'Membro'
    );
    setDisplayInput(
      profile?.displayName || user.displayName || familyName || 'Aventureiro'
    );
    setAvatarDataUrl(profile?.avatarDataUrl || '');
    setPhotoSizeBytes(null);
    setError(null);
  }, [open, user, profile, familyName]);

  if (!open || !user) return null;

  const handleSelectPhoto = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setProcessingPhoto(true);
    try {
      const compressed = await compressImageFile(file, AVATAR_UPLOAD_PROFILE);
      if (compressed.dataUrl.length > MAX_AVATAR_DATAURL_LEN) {
        throw new Error(
          'A foto ficou grande demais. Escolha uma imagem mais simples ou menor.'
        );
      }
      setAvatarDataUrl(compressed.dataUrl);
      setPhotoSizeBytes(compressed.sizeBytes);
      audioEngine.playSfx('click');
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Não foi possível processar a foto selecionada.'
      );
    } finally {
      setProcessingPhoto(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const cleanFamily = familyInput.trim().slice(0, 40);
    const cleanDisplay = (displayInput.trim() || user.displayName || cleanFamily).slice(0, 60);

    if (cleanFamily.length < 1) {
      setError('Informe seu nome de família.');
      return;
    }
    if (avatarDataUrl.length > MAX_AVATAR_DATAURL_LEN) {
      setError('A foto excede o limite permitido. Escolha outra imagem.');
      return;
    }

    setSaving(true);
    try {
      const payload: {
        userId: string;
        displayName: string;
        familyName: string;
        avatarDataUrl: string;
        isPublic: boolean;
        updatedAt: ReturnType<typeof serverTimestamp>;
      } = {
        userId: user.uid,
        displayName: cleanDisplay,
        familyName: cleanFamily,
        avatarDataUrl,
        isPublic: true,
        updatedAt: serverTimestamp(),
      };
      await setDoc(doc(db, 'userProfiles', user.uid), payload);
      setFamilyName(cleanFamily);
      audioEngine.playSfx('confirm');
      onSaved?.({
        userId: user.uid,
        displayName: cleanDisplay,
        familyName: cleanFamily,
        avatarDataUrl,
        isPublic: true,
        updatedAt: new Date(),
      });
      onClose();
    } catch (err) {
      setError('Não foi possível salvar seu perfil agora. Tente novamente.');
      handleFirestoreError(err, OperationType.WRITE, `userProfiles/${user.uid}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="profile-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
    >
      <div className="w-full max-w-md border border-[#c9a14a]/40 bg-[#0d0b09] text-[#f2ece1] shadow-2xl">
        <div className="px-5 py-4 border-b border-[#c9a14a]/20 flex items-center justify-between">
          <div>
            <h3
              id="profile-modal-title"
              className="font-display text-lg font-semibold text-[#f2ece1]"
            >
              Perfil da Guilda
            </h3>
            <p className="text-xs text-[#9c9282]">
              Sua foto aparece no Auditório e na barra das salas.
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="Fechar"
            className="w-8 h-8 flex items-center justify-center text-[#9c9282] hover:text-[#f2ece1] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSave(e)} className="p-5 space-y-5">
          {/* Avatar preview & controls */}
          <div className="flex items-center gap-4">
            <div className="relative">
              <AvatarCircle
                src={avatarDataUrl || user.photoURL || undefined}
                name={familyInput || user.displayName || 'D'}
                size="xl"
              />
              <button
                type="button"
                disabled={processingPhoto || saving}
                onClick={() => fileInputRef.current?.click()}
                title="Trocar foto de perfil"
                className="absolute -bottom-1 -right-1 w-8 h-8 rounded-full bg-[#c9a14a] text-[#090807] flex items-center justify-center hover:bg-[#e6c678] transition-colors cursor-pointer border-2 border-[#0d0b09]"
              >
                {processingPhoto ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Camera className="w-4 h-4" />
                )}
              </button>
            </div>

            <div className="flex-1 min-w-0 space-y-2">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                className="hidden"
                onChange={(e) => void handleSelectPhoto(e.target.files?.[0])}
              />
              <button
                type="button"
                disabled={processingPhoto || saving}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-2 px-3.5 py-2 border border-[#c9a14a]/40 bg-[#14110d] text-xs font-medium text-[#e6c678] hover:border-[#e6c678] transition-colors cursor-pointer whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5" />
                {avatarDataUrl ? 'Alterar foto' : 'Enviar foto'}
              </button>

              {avatarDataUrl && (
                <div>
                  <button
                    type="button"
                    disabled={processingPhoto || saving}
                    onClick={() => {
                      setAvatarDataUrl('');
                      setPhotoSizeBytes(null);
                    }}
                    className="text-xs text-[#f09a9a] hover:text-[#ffb4b4] transition-colors cursor-pointer"
                  >
                    Remover foto personalizada
                  </button>
                </div>
              )}

              <p className="text-[11px] text-[#8f8574]">
                PNG, JPG ou WebP. Otimizada automaticamente
                {photoSizeBytes ? ` (${formatBytes(photoSizeBytes)})` : ''}.
              </p>
            </div>
          </div>

          <div className="space-y-3">
            <div>
              <label
                htmlFor="profile-family-name"
                className="block text-xs text-[#bfb5a5] mb-1.5"
              >
                Nome de família (BDO)
              </label>
              <input
                id="profile-family-name"
                type="text"
                maxLength={40}
                value={familyInput}
                onChange={(e) => setFamilyInput(e.target.value)}
                placeholder="Ex: ForjaRubra"
                className="w-full px-3.5 py-2.5 bg-[#12100d] border border-[#c9a14a]/25 text-sm text-[#f2ece1] placeholder:text-[#7e7566] focus:outline-none focus:border-[#e6c678]"
              />
            </div>

            <div>
              <label
                htmlFor="profile-display-name"
                className="block text-xs text-[#bfb5a5] mb-1.5"
              >
                Nome de exibição
              </label>
              <input
                id="profile-display-name"
                type="text"
                maxLength={60}
                value={displayInput}
                onChange={(e) => setDisplayInput(e.target.value)}
                placeholder="Seu nome na guilda"
                className="w-full px-3.5 py-2.5 bg-[#12100d] border border-[#c9a14a]/25 text-sm text-[#f2ece1] placeholder:text-[#7e7566] focus:outline-none focus:border-[#e6c678]"
              />
            </div>
          </div>

          {error && (
            <div className="px-3.5 py-2.5 border border-[#9e2424]/60 bg-[#1a0f0f] text-xs text-[#f09a9a] flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-1">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="px-4 py-2 border border-[#c9a14a]/25 text-xs text-[#bfb5a5] hover:text-[#f2ece1] hover:border-[#c9a14a]/45 transition-colors cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving || processingPhoto}
              className="inline-flex items-center gap-2 px-5 py-2 bg-[#c9a14a] text-[#090807] text-xs font-semibold hover:bg-[#e6c678] transition-colors cursor-pointer disabled:opacity-50"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Salvar perfil
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface PendingImage {
  dataUrl: string;
  mimeType: 'image/webp' | 'image/jpeg' | 'image/png';
  width: number;
  height: number;
  sizeBytes: number;
  fileName: string;
}

export function AuditoriumRoom({
  profiles,
  voiceParticipants,
  isMeAfk = false,
  embeddedUnderStream = false,
  onOpenProfileModal,
  onNotice,
}: {
  profiles: Record<string, UserProfileRecord>;
  voiceParticipants: AuditoriumVoiceRecord[];
  isMeAfk?: boolean;
  embeddedUnderStream?: boolean;
  onOpenProfileModal: () => void;
  onNotice?: (type: 'ok' | 'err', text: string) => void;
}) {
  const { user, isAdmin, familyName } = useAuth();

  // Chat state
  const [messages, setMessages] = useState<AuditoriumMessageRecord[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(true);
  const [mediaCache, setMediaCache] = useState<Record<string, string>>({});
  const [missingMediaIds, setMissingMediaIds] = useState<Record<string, boolean>>({});
  const fetchedMediaIdsRef = useRef<Set<string>>(new Set());
  const cleanedExpiredIdsRef = useRef<Set<string>>(new Set());

  const [textInput, setTextInput] = useState('');
  const [pendingImage, setPendingImage] = useState<PendingImage | null>(null);
  const [processingImage, setProcessingImage] = useState(false);
  const [sending, setSending] = useState(false);
  const [showEmoticons, setShowEmoticons] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<{
    msg: AuditoriumMessageRecord;
    src: string;
    alt: string;
  } | null>(null);
  const [deletingMsgId, setDeletingMsgId] = useState<string | null>(null);
  const [deletingImageMsgId, setDeletingImageMsgId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<{
    msgId: string;
    mode: 'message' | 'image';
  } | null>(null);

  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const messageInputRef = useRef<HTMLInputElement | null>(null);

  // Voice state
  const [inVoice, setInVoice] = useState(false);
  const [joiningVoice, setJoiningVoice] = useState(false);
  const [muted, setMuted] = useState(false);
  const [deafened, setDeafened] = useState(false);
  const [localAudioLevel, setLocalAudioLevel] = useState(0);
  const [speakingMap, setSpeakingMap] = useState<Record<string, boolean>>({});
  const [voiceSessionId, setVoiceSessionId] = useState('');

  const myUid = user?.uid ?? '';
  const myProfile = myUid ? profiles[myUid] : undefined;
  const myDisplayName = (myProfile?.displayName || user?.displayName || familyName || 'Membro').slice(0, 60);
  const myFamilyName = (myProfile?.familyName || familyName || user?.displayName || 'Membro').slice(0, 40);

  // Voice refs
  const inVoiceRef = useRef(false);
  inVoiceRef.current = inVoice;
  const deafenedRef = useRef(false);
  deafenedRef.current = deafened;
  const voiceSessionIdRef = useRef('');
  voiceSessionIdRef.current = voiceSessionId;
  const localMicStreamRef = useRef<MediaStream | null>(null);
  const peerConnectionsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const offeredToPeersRef = useRef<Set<string>>(new Set());
  const remoteStreamsRef = useRef<Map<string, MediaStream>>(new Map());
  const remoteAudioElsRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserNodesRef = useRef<Map<string, { analyser: AnalyserNode; source: MediaStreamAudioSourceNode }>>(new Map());
  const meterTimerRef = useRef<number | null>(null);
  const voiceParticipantsRef = useRef<AuditoriumVoiceRecord[]>(voiceParticipants);
  voiceParticipantsRef.current = voiceParticipants;

  const notify = useCallback(
    (type: 'ok' | 'err', text: string) => {
      onNotice?.(type, text);
    },
    [onNotice]
  );

  // Subscribe to Auditorium chat messages (bounded to 80, hide & auto-purge items >= 7 days)
  useEffect(() => {
    setLoadingMessages(true);
    const q = query(
      collection(db, 'auditoriumMessages'),
      where('room', '==', 'auditorio'),
      limit(80)
    );
    const unsubscribe = onSnapshot(
      q,
      (snap) => {
        const nowMs = Date.now();
        const activeList: AuditoriumMessageRecord[] = [];
        const expiredList: AuditoriumMessageRecord[] = [];

        for (const d of snap.docs) {
          const data = d.data();
          const createdRaw = data.createdAt;
          const createdAt =
            createdRaw && typeof createdRaw.toDate === 'function'
              ? createdRaw.toDate()
              : null;
          const expiresRaw = data.expiresAt;
          const expiresAt =
            expiresRaw && typeof expiresRaw.toDate === 'function'
              ? expiresRaw.toDate()
              : null;
          const record: AuditoriumMessageRecord = {
            id: d.id,
            room: 'auditorio',
            authorUid: String(data.authorUid ?? ''),
            authorName: String(data.authorName ?? 'Membro'),
            authorFamily: String(data.authorFamily ?? ''),
            text: String(data.text ?? ''),
            mediaId: data.mediaId ? String(data.mediaId) : undefined,
            mediaWidth: typeof data.mediaWidth === 'number' ? data.mediaWidth : undefined,
            mediaHeight: typeof data.mediaHeight === 'number' ? data.mediaHeight : undefined,
            createdAt,
            expiresAt,
          };
          if (isAuditoriumItemExpired(createdAt, expiresAt, nowMs)) {
            expiredList.push(record);
          } else {
            activeList.push(record);
          }
        }

        activeList.sort((a, b) => {
          const ta = a.createdAt ? a.createdAt.getTime() : Date.now();
          const tb = b.createdAt ? b.createdAt.getTime() : Date.now();
          return ta - tb;
        });
        setMessages(activeList);
        setLoadingMessages(false);

        // Auto-delete expired messages and their media (capped per snapshot for quota safety)
        let purgeCount = 0;
        for (const exp of expiredList) {
          if (purgeCount >= 20) break;
          if (cleanedExpiredIdsRef.current.has(exp.id)) continue;
          cleanedExpiredIdsRef.current.add(exp.id);
          purgeCount += 1;
          void deleteDoc(doc(db, 'auditoriumMessages', exp.id)).catch(() => {
            cleanedExpiredIdsRef.current.delete(exp.id);
          });
          if (exp.mediaId) {
            void deleteDoc(doc(db, 'auditoriumMedia', exp.mediaId)).catch(() => {});
          }
        }
      },
      (err) => {
        setLoadingMessages(false);
        console.error('Erro ao carregar mensagens do Auditório:', err);
      }
    );
    return unsubscribe;
  }, []);

  // Fetch images for visible messages on demand (cached, auto-purge expired media)
  useEffect(() => {
    for (const msg of messages) {
      if (!msg.mediaId) continue;
      if (fetchedMediaIdsRef.current.has(msg.mediaId)) continue;
      fetchedMediaIdsRef.current.add(msg.mediaId);
      const id = msg.mediaId;
      void getDoc(doc(db, 'auditoriumMedia', id))
        .then((snap) => {
          if (!snap.exists()) {
            setMissingMediaIds((prev) => ({ ...prev, [id]: true }));
            return;
          }
          const data = snap.data();
          const createdRaw = data?.createdAt;
          const createdAt =
            createdRaw && typeof createdRaw.toDate === 'function'
              ? createdRaw.toDate()
              : null;
          const expiresRaw = data?.expiresAt;
          const expiresAt =
            expiresRaw && typeof expiresRaw.toDate === 'function'
              ? expiresRaw.toDate()
              : null;
          if (isAuditoriumItemExpired(createdAt, expiresAt)) {
            setMissingMediaIds((prev) => ({ ...prev, [id]: true }));
            void deleteDoc(doc(db, 'auditoriumMedia', id)).catch(() => {});
            return;
          }
          const dataUrl = String(data?.dataUrl ?? '');
          if (dataUrl.startsWith('data:image/')) {
            setMediaCache((prev) => ({ ...prev, [id]: dataUrl }));
          } else {
            setMissingMediaIds((prev) => ({ ...prev, [id]: true }));
          }
        })
        .catch(() => {
          setMissingMediaIds((prev) => ({ ...prev, [id]: true }));
        });
    }
  }, [messages]);

  // Auto-scroll to newest message when messages change
  useEffect(() => {
    const el = chatScrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [messages.length]);

  // Ensure AudioContext exists for speaking detection
  const ensureAudioCtx = useCallback((): AudioContext | null => {
    if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
      if (audioCtxRef.current.state === 'suspended') {
        void audioCtxRef.current.resume().catch(() => {});
      }
      return audioCtxRef.current;
    }
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return null;
    try {
      const ctx = new Ctx();
      audioCtxRef.current = ctx;
      return ctx;
    } catch {
      return null;
    }
  }, []);

  const attachAnalyser = useCallback(
    (key: string, stream: MediaStream) => {
      const ctx = ensureAudioCtx();
      if (!ctx || stream.getAudioTracks().length === 0) return;
      const existing = analyserNodesRef.current.get(key);
      if (existing) {
        try {
          existing.source.disconnect();
        } catch {
          // Ignore
        }
        analyserNodesRef.current.delete(key);
      }
      try {
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.6;
        source.connect(analyser);
        analyserNodesRef.current.set(key, { analyser, source });
      } catch {
        // Ignore browser media source errors
      }
    },
    [ensureAudioCtx]
  );

  const detachAnalyser = useCallback((key: string) => {
    const entry = analyserNodesRef.current.get(key);
    if (!entry) return;
    try {
      entry.source.disconnect();
    } catch {
      // Ignore
    }
    analyserNodesRef.current.delete(key);
  }, []);

  // Poll speaking indicators while in voice
  useEffect(() => {
    if (!inVoice) {
      setLocalAudioLevel(0);
      setSpeakingMap({});
      if (meterTimerRef.current !== null) {
        window.clearInterval(meterTimerRef.current);
        meterTimerRef.current = null;
      }
      return;
    }

    const buf = new Uint8Array(128);
    meterTimerRef.current = window.setInterval(() => {
      const nextSpeaking: Record<string, boolean> = {};
      for (const [key, entry] of analyserNodesRef.current.entries()) {
        entry.analyser.getByteFrequencyData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) sum += buf[i];
        const avg = sum / buf.length;
        const pct = Math.min(100, Math.round((avg / 60) * 100));
        if (key === myUid) {
          setLocalAudioLevel(muted || deafened ? 0 : pct);
          nextSpeaking[key] = !muted && !deafened && avg > 10;
        } else {
          nextSpeaking[key] = !deafened && avg > 10;
        }
      }
      setSpeakingMap(nextSpeaking);
    }, 110);

    return () => {
      if (meterTimerRef.current !== null) {
        window.clearInterval(meterTimerRef.current);
        meterTimerRef.current = null;
      }
    };
  }, [inVoice, myUid, muted, deafened]);

  // Apply deafened state to all remote audio elements
  useEffect(() => {
    for (const audioEl of remoteAudioElsRef.current.values()) {
      audioEl.muted = deafened;
    }
  }, [deafened]);

  const closePeer = useCallback(
    (peerUid: string) => {
      const pc = peerConnectionsRef.current.get(peerUid);
      if (pc) {
        try {
          pc.close();
        } catch {
          // Ignore
        }
        peerConnectionsRef.current.delete(peerUid);
      }
      offeredToPeersRef.current.delete(peerUid);
      remoteStreamsRef.current.delete(peerUid);
      const audioEl = remoteAudioElsRef.current.get(peerUid);
      if (audioEl) {
        try {
          audioEl.pause();
          audioEl.srcObject = null;
          audioEl.remove();
        } catch {
          // Ignore
        }
        remoteAudioElsRef.current.delete(peerUid);
      }
      detachAnalyser(peerUid);
    },
    [detachAnalyser]
  );

  const getOrCreatePeer = useCallback(
    (peerUid: string): RTCPeerConnection => {
      const existing = peerConnectionsRef.current.get(peerUid);
      if (existing && existing.signalingState !== 'closed' && existing.connectionState !== 'failed') {
        return existing;
      }
      if (existing) closePeer(peerUid);

      const pc = new RTCPeerConnection(RTC_CONFIG);
      peerConnectionsRef.current.set(peerUid, pc);

      if (localMicStreamRef.current) {
        for (const track of localMicStreamRef.current.getAudioTracks()) {
          pc.addTrack(track, localMicStreamRef.current);
        }
      }

      pc.ontrack = (event) => {
        const stream = event.streams[0] || new MediaStream([event.track]);
        remoteStreamsRef.current.set(peerUid, stream);
        let audioEl = remoteAudioElsRef.current.get(peerUid);
        if (!audioEl) {
          audioEl = document.createElement('audio');
          audioEl.autoplay = true;
          audioEl.setAttribute('playsinline', 'true');
          audioEl.muted = deafenedRef.current;
          document.body.appendChild(audioEl);
          remoteAudioElsRef.current.set(peerUid, audioEl);
        }
        audioEl.srcObject = stream;
        void audioEl.play().catch(() => {});
        attachAnalyser(peerUid, stream);
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          closePeer(peerUid);
        }
      };

      return pc;
    },
    [attachAnalyser, closePeer]
  );

  const leaveVoice = useCallback(
    async (silent = false) => {
      inVoiceRef.current = false;
      setInVoice(false);
      setMuted(false);
      setDeafened(false);
      setVoiceSessionId('');

      for (const peerUid of Array.from(peerConnectionsRef.current.keys())) {
        closePeer(peerUid);
      }
      offeredToPeersRef.current.clear();

      if (localMicStreamRef.current) {
        for (const track of localMicStreamRef.current.getTracks()) {
          track.stop();
        }
        localMicStreamRef.current = null;
      }
      if (myUid) {
        detachAnalyser(myUid);
      }
      if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
        void audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }

      if (myUid) {
        try {
          await deleteDoc(doc(db, 'auditoriumVoice', myUid));
        } catch {
          // Ignore cleanup errors
        }
        // Clean up signals we sent to peers
        for (const p of voiceParticipantsRef.current) {
          if (p.participantUid !== myUid) {
            void deleteDoc(doc(db, 'auditoriumSignals', `${myUid}_${p.participantUid}`)).catch(() => {});
          }
        }
      }

      if (!silent) {
        audioEngine.playSfx('click');
      }
    },
    [closePeer, detachAnalyser, myUid]
  );

  const joinVoice = async () => {
    if (!user || joiningVoice || inVoice) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      notify('err', 'Seu navegador não oferece suporte ao microfone.');
      return;
    }

    setJoiningVoice(true);
    try {
      const micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      localMicStreamRef.current = micStream;
      const sid = makeSessionId();
      setVoiceSessionId(sid);
      setMuted(false);
      setDeafened(false);
      attachAnalyser(user.uid, micStream);

      await setDoc(doc(db, 'auditoriumVoice', user.uid), {
        participantUid: user.uid,
        room: 'auditorio',
        displayName: myDisplayName,
        familyName: myFamilyName,
        muted: false,
        deafened: false,
        sessionId: sid,
        joinedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      setInVoice(true);
      audioEngine.playSfx('confirm');

      if (isMeAfk) {
        try {
          await deleteDoc(doc(db, 'afkPresence', user.uid));
          notify('ok', 'Você entrou no áudio do Auditório e saiu da sala Jogador AFK.');
        } catch (err) {
          console.error('Erro ao remover presença AFK ao entrar no áudio:', err);
        }
      }
    } catch (err) {
      if (localMicStreamRef.current) {
        for (const t of localMicStreamRef.current.getTracks()) t.stop();
        localMicStreamRef.current = null;
      }
      const isDenied =
        err instanceof DOMException &&
        (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError');
      notify(
        'err',
        isDenied
          ? 'Permissão de microfone negada no navegador.'
          : 'Não foi possível entrar no canal de áudio do Auditório.'
      );
    } finally {
      setJoiningVoice(false);
    }
  };

  // Sync voice presence metadata on mute/deafen toggle
  const syncVoiceState = useCallback(
    async (nextMuted: boolean, nextDeafened: boolean) => {
      if (!user || !inVoiceRef.current) return;
      try {
        await updateDoc(doc(db, 'auditoriumVoice', user.uid), {
          displayName: myDisplayName,
          familyName: myFamilyName,
          muted: nextMuted,
          deafened: nextDeafened,
          updatedAt: serverTimestamp(),
        });
      } catch {
        // Non-blocking metadata sync
      }
    },
    [user, myDisplayName, myFamilyName]
  );

  const handleToggleMute = async () => {
    audioEngine.playSfx('click');
    const nextMuted = !muted;
    setMuted(nextMuted);
    if (!nextMuted && deafened) {
      setDeafened(false);
      if (localMicStreamRef.current) {
        for (const t of localMicStreamRef.current.getAudioTracks()) t.enabled = true;
      }
      await syncVoiceState(false, false);
      return;
    }
    if (localMicStreamRef.current) {
      for (const t of localMicStreamRef.current.getAudioTracks()) t.enabled = !nextMuted;
    }
    await syncVoiceState(nextMuted, deafened);
  };

  const handleToggleDeafen = async () => {
    audioEngine.playSfx('click');
    const nextDeafened = !deafened;
    const nextMuted = nextDeafened ? true : muted;
    setDeafened(nextDeafened);
    setMuted(nextMuted);
    if (localMicStreamRef.current) {
      for (const t of localMicStreamRef.current.getAudioTracks()) t.enabled = !nextMuted;
    }
    await syncVoiceState(nextMuted, nextDeafened);
  };

  // Manage outgoing offers using lexicographical UID tie-breaker
  useEffect(() => {
    if (!inVoice || !myUid || !voiceSessionId) return;

    const activePeerUids = new Set(
      voiceParticipants
        .map((p) => p.participantUid)
        .filter((uid) => uid && uid !== myUid)
    );

    // Close connections for peers who left
    for (const peerUid of Array.from(peerConnectionsRef.current.keys())) {
      if (!activePeerUids.has(peerUid)) {
        closePeer(peerUid);
      }
    }

    // Create offers for peers where myUid < peerUid
    for (const peer of voiceParticipants) {
      const peerUid = peer.participantUid;
      if (!peerUid || peerUid === myUid) continue;
      if (myUid >= peerUid) continue;
      const offerKey = `${peerUid}:${peer.sessionId}`;
      if (offeredToPeersRef.current.has(offerKey)) continue;
      offeredToPeersRef.current.add(offerKey);

      void (async () => {
        try {
          const pc = getOrCreatePeer(peerUid);
          const offer = await pc.createOffer({ offerToReceiveAudio: true });
          await pc.setLocalDescription(offer);
          await waitForIceGatheringComplete(pc, 2200);
          const sdp = pc.localDescription?.sdp ?? '';
          if (!sdp || sdp.length > 20000 || !inVoiceRef.current) return;
          const sigId = `${myUid}_${peerUid}`;
          await setDoc(doc(db, 'auditoriumSignals', sigId), {
            fromUid: myUid,
            toUid: peerUid,
            type: 'offer',
            sdp,
            sessionId: voiceSessionIdRef.current,
            updatedAt: serverTimestamp(),
          });
        } catch {
          offeredToPeersRef.current.delete(offerKey);
        }
      })();
    }
  }, [inVoice, myUid, voiceSessionId, voiceParticipants, closePeer, getOrCreatePeer]);

  // Listen to incoming WebRTC signals directed to me
  useEffect(() => {
    if (!inVoice || !myUid) return;

    const q = query(
      collection(db, 'auditoriumSignals'),
      where('toUid', '==', myUid),
      limit(60)
    );
    const handledSignals = new Set<string>();

    const unsubscribe = onSnapshot(
      q,
      (snap) => {
        for (const change of snap.docChanges()) {
          if (change.type === 'removed') continue;
          const data = change.doc.data();
          const fromUid = String(data.fromUid ?? '');
          const type = String(data.type ?? '');
          const sdp = String(data.sdp ?? '');
          const sessionId = String(data.sessionId ?? '');
          if (!fromUid || fromUid === myUid || !sdp) continue;

          const dedupeKey = `${fromUid}:${type}:${sessionId}:${sdp.slice(-24)}`;
          if (handledSignals.has(dedupeKey)) continue;
          handledSignals.add(dedupeKey);

          void (async () => {
            try {
              if (type === 'offer') {
                const pc = getOrCreatePeer(fromUid);
                await pc.setRemoteDescription({ type: 'offer', sdp });
                const answer = await pc.createAnswer();
                await pc.setLocalDescription(answer);
                await waitForIceGatheringComplete(pc, 2200);
                const answerSdp = pc.localDescription?.sdp ?? '';
                if (!answerSdp || answerSdp.length > 20000 || !inVoiceRef.current) return;
                await setDoc(doc(db, 'auditoriumSignals', `${myUid}_${fromUid}`), {
                  fromUid: myUid,
                  toUid: fromUid,
                  type: 'answer',
                  sdp: answerSdp,
                  sessionId: voiceSessionIdRef.current || sessionId,
                  updatedAt: serverTimestamp(),
                });
              } else if (type === 'answer') {
                const pc = peerConnectionsRef.current.get(fromUid);
                if (pc && pc.signalingState === 'have-local-offer') {
                  await pc.setRemoteDescription({ type: 'answer', sdp });
                }
              }
            } catch {
              // Ignore stale or racing signaling payloads
            }
          })();
        }
      },
      () => {
        // Non-blocking listener error
      }
    );

    return unsubscribe;
  }, [inVoice, myUid, getOrCreatePeer]);

  // Leave voice cleanly on unmount or tab close
  useEffect(() => {
    const onBeforeUnload = () => {
      if (inVoiceRef.current && myUid) {
        void deleteDoc(doc(db, 'auditoriumVoice', myUid)).catch(() => {});
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      if (inVoiceRef.current) {
        void leaveVoice(true);
      }
    };
  }, [leaveVoice, myUid]);

  // Image handling (button, drag & drop, Ctrl+V paste)
  const prepareImageFile = async (file: File) => {
    if (!file.type.startsWith('image/')) {
      notify('err', 'Envie apenas arquivos de imagem (PNG, JPG, WebP ou GIF).');
      return;
    }
    setProcessingImage(true);
    try {
      const compressed = await compressImageFile(file, {
        ...UPLOAD_PROFILES.library,
        maxWidth: MAX_CHAT_IMAGE_WIDTH,
        maxHeight: MAX_CHAT_IMAGE_HEIGHT,
        targetBytes: 220_000,
      });
      if (compressed.sizeBytes > MAX_MEDIA_BYTES || compressed.dataUrl.length > MAX_MEDIA_DATAURL_LEN) {
        throw new Error('A imagem ficou acima do limite de 320 KB mesmo após otimização.');
      }
      setPendingImage({
        dataUrl: compressed.dataUrl,
        mimeType: compressed.mimeType,
        width: compressed.width,
        height: compressed.height,
        sizeBytes: compressed.sizeBytes,
        fileName: file.name || 'imagem.png',
      });
      audioEngine.playSfx('click');
    } catch (err) {
      notify(
        'err',
        err instanceof Error
          ? err.message
          : 'Não foi possível preparar a imagem selecionada.'
      );
    } finally {
      setProcessingImage(false);
      if (imageInputRef.current) {
        imageInputRef.current.value = '';
      }
    }
  };

  const handlePaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of Array.from(items)) {
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          void prepareImageFile(file);
          return;
        }
      }
    }
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!isDragOver) setIsDragOver(true);
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    if (e.currentTarget === e.target) setIsDragOver(false);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(false);
    const file = e.dataTransfer?.files?.[0];
    if (file) void prepareImageFile(file);
  };

  const handleSendMessage = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || sending || processingImage) return;
    const cleanText = textInput.trim().slice(0, 1000);
    if (!cleanText && !pendingImage) return;

    setSending(true);
    setShowEmoticons(false);
    try {
      const expiresAt = Timestamp.fromMillis(Date.now() + SEVEN_DAYS_MS);
      let mediaId: string | undefined;
      let mediaWidth: number | undefined;
      let mediaHeight: number | undefined;

      if (pendingImage) {
        const newMediaId = makeMediaId();
        await setDoc(doc(db, 'auditoriumMedia', newMediaId), {
          ownerUid: user.uid,
          dataUrl: pendingImage.dataUrl,
          mimeType: pendingImage.mimeType,
          width: Math.min(2048, Math.max(1, pendingImage.width)),
          height: Math.min(2048, Math.max(1, pendingImage.height)),
          sizeBytes: Math.min(330000, Math.max(50, pendingImage.sizeBytes)),
          createdAt: serverTimestamp(),
          expiresAt,
        });
        fetchedMediaIdsRef.current.add(newMediaId);
        setMediaCache((prev) => ({ ...prev, [newMediaId]: pendingImage.dataUrl }));
        mediaId = newMediaId;
        mediaWidth = Math.min(2048, Math.max(1, pendingImage.width));
        mediaHeight = Math.min(2048, Math.max(1, pendingImage.height));
      }

      const payload: Record<string, unknown> = {
        room: 'auditorio',
        authorUid: user.uid,
        authorName: myDisplayName,
        authorFamily: myFamilyName,
        text: cleanText,
        createdAt: serverTimestamp(),
        expiresAt,
      };
      if (mediaId && mediaWidth && mediaHeight) {
        payload.mediaId = mediaId;
        payload.mediaWidth = mediaWidth;
        payload.mediaHeight = mediaHeight;
      }

      await addDoc(collection(db, 'auditoriumMessages'), payload);
      setTextInput('');
      setPendingImage(null);
      audioEngine.playSfx('send');
    } catch (err) {
      notify('err', 'Não foi possível enviar a mensagem. Tente novamente.');
      handleFirestoreError(err, OperationType.WRITE, 'auditoriumMessages');
    } finally {
      setSending(false);
    }
  };

  const handleDeleteMessage = async (msg: AuditoriumMessageRecord) => {
    if (!user || (msg.authorUid !== user.uid && !isAdmin)) return;
    setDeletingMsgId(msg.id);
    setConfirmDelete(null);
    try {
      await deleteDoc(doc(db, 'auditoriumMessages', msg.id));
      if (msg.mediaId) {
        const mediaId = msg.mediaId;
        void deleteDoc(doc(db, 'auditoriumMedia', mediaId)).catch(() => {});
        setMediaCache((prev) => {
          const next = { ...prev };
          delete next[mediaId];
          return next;
        });
        setMissingMediaIds((prev) => {
          const next = { ...prev };
          delete next[mediaId];
          return next;
        });
      }
      if (lightboxImage?.msg.id === msg.id) {
        setLightboxImage(null);
      }
      audioEngine.playSfx('click');
      notify('ok', msg.text ? 'Mensagem excluída.' : 'Imagem excluída.');
    } catch (err) {
      notify('err', 'Não foi possível excluir a mensagem.');
      handleFirestoreError(err, OperationType.DELETE, `auditoriumMessages/${msg.id}`);
    } finally {
      setDeletingMsgId(null);
    }
  };

  const handleDeleteImageOnly = async (msg: AuditoriumMessageRecord) => {
    if (!user || !msg.mediaId || (msg.authorUid !== user.uid && !isAdmin)) return;
    if (!msg.text.trim()) {
      await handleDeleteMessage(msg);
      return;
    }

    const mediaId = msg.mediaId;
    setDeletingImageMsgId(msg.id);
    setConfirmDelete(null);
    try {
      await updateDoc(doc(db, 'auditoriumMessages', msg.id), {
        mediaId: deleteField(),
        mediaWidth: deleteField(),
        mediaHeight: deleteField(),
      });
      void deleteDoc(doc(db, 'auditoriumMedia', mediaId)).catch(() => {});
      setMediaCache((prev) => {
        const next = { ...prev };
        delete next[mediaId];
        return next;
      });
      setMissingMediaIds((prev) => {
        const next = { ...prev };
        delete next[mediaId];
        return next;
      });
      if (lightboxImage?.msg.id === msg.id) {
        setLightboxImage(null);
      }
      audioEngine.playSfx('click');
      notify('ok', 'Imagem removida da mensagem.');
    } catch (err) {
      notify('err', 'Não foi possível excluir a imagem.');
      handleFirestoreError(err, OperationType.WRITE, `auditoriumMessages/${msg.id}`);
    } finally {
      setDeletingImageMsgId(null);
    }
  };

  const orderedVoiceParticipants = useMemo(() => {
    return [...voiceParticipants].sort((a, b) => {
      if (a.participantUid === myUid) return -1;
      if (b.participantUid === myUid) return 1;
      const ta = a.joinedAt ? a.joinedAt.getTime() : 0;
      const tb = b.joinedAt ? b.joinedAt.getTime() : 0;
      return ta - tb;
    });
  }, [voiceParticipants, myUid]);

  return (
    <div
      className={`flex flex-col flex-1 bg-[#090807] relative ${
        embeddedUnderStream ? 'min-h-[440px] max-h-[580px]' : 'min-h-[520px] max-h-[680px]'
      }`}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* Drag overlay for instant screenshot upload */}
      {isDragOver && (
        <div className="pointer-events-none absolute inset-0 z-30 bg-[#090807]/85 border-2 border-dashed border-[#c9a14a] flex flex-col items-center justify-center gap-2 text-[#e6c678]">
          <ImagePlus className="w-8 h-8" />
          <p className="font-display text-lg font-semibold">
            Solte a imagem para anexar no Auditório
          </p>
        </div>
      )}

      {/* Voice Header */}
      <div className="px-4 md:px-6 py-3.5 border-b border-[#c9a14a]/18 bg-[#100e0b] flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h2 className="font-display text-lg font-semibold text-[#f2ece1]">
              Auditório — Áudio, Imagens e Texto
            </h2>
            {voiceParticipants.length > 0 && (
              <span className="inline-flex items-center gap-1.5 text-xs text-[#e6c678] tabular-nums">
                <span className="w-1.5 h-1.5 rounded-full bg-[#e6c678] animate-pulse" />
                {voiceParticipants.length} em áudio
              </span>
            )}
          </div>
          <p className="text-xs text-[#9c9282] mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span>Converse por voz, envie mensagens e imagens com membros aprovados.</span>
            <span className="inline-flex items-center gap-1 text-[#c9a14a]">
              <Clock className="w-3 h-3 shrink-0" />
              Exclusão automática após 7 dias
            </span>
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {inVoice ? (
            <>
              <button
                type="button"
                onClick={() => void handleToggleMute()}
                title={muted ? 'Ativar microfone' : 'Silenciar microfone'}
                className={`inline-flex items-center gap-1.5 px-3 py-2 border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  muted
                    ? 'bg-[#1a1212] border-[#9e2424]/55 text-[#f09a9a]'
                    : 'bg-[#17130d] border-[#c9a14a]/35 text-[#e6c678]'
                }`}
              >
                {muted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                {muted ? 'Mudo' : 'Mic'}
              </button>

              <button
                type="button"
                onClick={() => void handleToggleDeafen()}
                title={deafened ? 'Ativar fones' : 'Ensurdecer áudio'}
                className={`inline-flex items-center gap-1.5 px-3 py-2 border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  deafened
                    ? 'bg-[#1a1212] border-[#9e2424]/55 text-[#f09a9a]'
                    : 'bg-[#17130d] border-[#c9a14a]/35 text-[#e6c678]'
                }`}
              >
                {deafened ? (
                  <HeadphoneOff className="w-3.5 h-3.5" />
                ) : (
                  <Headphones className="w-3.5 h-3.5" />
                )}
                {deafened ? 'Sem som' : 'Áudio'}
              </button>

              <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-2 border border-[#c9a14a]/16 bg-[#0b0907]">
                <Volume2 className="w-3.5 h-3.5 text-[#a69c8c]" />
                <div className="w-12 h-1.5 bg-[#241f18] overflow-hidden">
                  <div
                    className="h-full bg-[#c9a14a] transition-all duration-75"
                    style={{ width: `${localAudioLevel}%` }}
                  />
                </div>
              </div>

              <button
                type="button"
                onClick={() => void leaveVoice()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#9e2424] text-[#f2ece1] text-xs font-semibold hover:bg-[#b83232] transition-colors cursor-pointer whitespace-nowrap"
              >
                <PhoneOff className="w-3.5 h-3.5" />
                Sair do Áudio
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={joiningVoice}
              onClick={() => void joinVoice()}
              className="inline-flex items-center gap-2 px-4 py-2 bg-[#c9a14a] text-[#090807] text-xs font-semibold hover:bg-[#e6c678] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              {joiningVoice ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <PhoneCall className="w-3.5 h-3.5" />
              )}
              Entrar no Áudio
            </button>
          )}
        </div>
      </div>

      {/* Voice Stage Tiles */}
      <div className="px-4 md:px-6 py-3 border-b border-[#c9a14a]/16 bg-[#0b0907]">
        {orderedVoiceParticipants.length === 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-2 py-1 text-xs text-[#8f8574]">
            <span>Ninguém está no canal de áudio agora. Entre para conversar por voz com a guilda.</span>
            <button
              type="button"
              onClick={onOpenProfileModal}
              className="text-[#c9a14a] hover:text-[#e6c678] transition-colors cursor-pointer whitespace-nowrap"
            >
              Alterar minha foto de perfil
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            {orderedVoiceParticipants.map((p) => {
              const pProfile = profiles[p.participantUid];
              const isMe = p.participantUid === myUid;
              const pName = pProfile?.familyName || p.familyName || p.displayName;
              const pAvatar =
                pProfile?.avatarDataUrl || (isMe ? user?.photoURL || undefined : undefined);
              const isSpeaking = Boolean(speakingMap[p.participantUid]) && !p.muted && !p.deafened;

              return (
                <div
                  key={p.participantUid}
                  className={`flex items-center gap-2.5 px-3 py-2 border bg-[#120f0b] transition-colors ${
                    isSpeaking ? 'border-[#e6c678]/70' : 'border-[#c9a14a]/18'
                  }`}
                >
                  <AvatarCircle
                    src={pAvatar}
                    name={pName}
                    size="sm"
                    speaking={isSpeaking}
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-[#f2ece1] truncate max-w-[140px]">
                      {pName}
                      {isMe ? ' (você)' : ''}
                    </p>
                    <p className="text-[11px] text-[#8f8574] flex items-center gap-1">
                      {p.deafened ? (
                        <>
                          <HeadphoneOff className="w-3 h-3 text-[#f09a9a]" />
                          <span>Sem áudio</span>
                        </>
                      ) : p.muted ? (
                        <>
                          <MicOff className="w-3 h-3 text-[#f09a9a]" />
                          <span>Silenciado</span>
                        </>
                      ) : isSpeaking ? (
                        <span className="text-[#e6c678]">Falando...</span>
                      ) : (
                        <span>Conectado</span>
                      )}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Messages Feed */}
      <div
        ref={chatScrollRef}
        className="flex-1 min-h-0 overflow-y-auto px-4 md:px-6 py-4 space-y-4"
      >
        {loadingMessages ? (
          <div className="h-full flex items-center justify-center gap-2.5 text-sm text-[#9c9282] py-16">
            <Loader2 className="w-4 h-4 animate-spin text-[#c9a14a]" />
            <span>Carregando mensagens do Auditório...</span>
          </div>
        ) : messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center py-16 space-y-2">
            <MessageSquare className="w-8 h-8 text-[#c9a14a]/50" />
            <p className="font-display text-lg text-[#f2ece1]">
              Bem-vindo ao Auditório Durin
            </p>
            <p className="text-xs text-[#9c9282] max-w-md">
              Este é o espaço de bate-papo completo com áudio, texto e envio de imagens (também aceita Ctrl+V e arrastar e soltar). Mensagens e imagens são excluídas automaticamente após 7 dias.
            </p>
          </div>
        ) : (
          messages.map((msg) => {
            const authorProfile = profiles[msg.authorUid];
            const authorLabel =
              authorProfile?.familyName || msg.authorFamily || msg.authorName;
            const authorAvatar =
              authorProfile?.avatarDataUrl ||
              (msg.authorUid === myUid ? user?.photoURL || undefined : undefined);
            const canDelete = Boolean(user && (msg.authorUid === user.uid || isAdmin));
            const imageSrc = msg.mediaId ? mediaCache[msg.mediaId] : undefined;
            const imageMissing = Boolean(msg.mediaId && missingMediaIds[msg.mediaId]);
            const isConfirmingMsg =
              confirmDelete?.msgId === msg.id && confirmDelete.mode === 'message';
            const isConfirmingImg =
              confirmDelete?.msgId === msg.id && confirmDelete.mode === 'image';
            const expiryDate =
              msg.expiresAt ??
              (msg.createdAt ? new Date(msg.createdAt.getTime() + SEVEN_DAYS_MS) : null);

            return (
              <div
                key={msg.id}
                className="flex items-start gap-3 hover:bg-[#120f0b]/70 -mx-2 px-2 py-2 transition-colors border-b border-[#c9a14a]/8 last:border-b-0"
              >
                <AvatarCircle
                  src={authorAvatar}
                  name={authorLabel}
                  size="md"
                  className="mt-0.5"
                />

                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-baseline gap-2 min-w-0">
                      <span className="text-sm font-semibold text-[#e6c678] truncate">
                        {authorLabel}
                      </span>
                      <span
                        title={
                          expiryDate
                            ? `Exclui automaticamente em ${formatShortDate(expiryDate)}`
                            : 'Exclui automaticamente após 7 dias'
                        }
                        className="text-[11px] text-[#7e7566] whitespace-nowrap shrink-0 tabular-nums"
                      >
                        {formatShortDate(msg.createdAt)}
                      </span>
                    </div>

                    {canDelete && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        {isConfirmingMsg ? (
                          <>
                            <span className="text-[11px] text-[#f09a9a] whitespace-nowrap">
                              {msg.text && msg.mediaId ? 'Excluir tudo?' : 'Excluir?'}
                            </span>
                            <button
                              type="button"
                              disabled={deletingMsgId === msg.id}
                              onClick={() => void handleDeleteMessage(msg)}
                              className="px-2 py-0.5 bg-[#9e2424] text-[#f2ece1] text-[11px] font-semibold hover:bg-[#b83232] transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
                            >
                              {deletingMsgId === msg.id ? 'Excluindo...' : 'Sim'}
                            </button>
                            <button
                              type="button"
                              disabled={deletingMsgId === msg.id}
                              onClick={() => setConfirmDelete(null)}
                              className="px-2 py-0.5 border border-[#c9a14a]/25 text-[#bfb5a5] text-[11px] hover:text-[#f2ece1] transition-colors cursor-pointer whitespace-nowrap"
                            >
                              Não
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            disabled={deletingMsgId === msg.id || deletingImageMsgId === msg.id}
                            onClick={() =>
                              setConfirmDelete({ msgId: msg.id, mode: 'message' })
                            }
                            title={
                              msg.text && msg.mediaId
                                ? 'Excluir mensagem e imagem'
                                : msg.mediaId
                                  ? 'Excluir imagem'
                                  : 'Excluir mensagem'
                            }
                            aria-label={
                              msg.mediaId && !msg.text
                                ? 'Excluir imagem'
                                : 'Excluir mensagem'
                            }
                            className="inline-flex items-center gap-1 px-2 py-0.5 border border-[#c9a14a]/18 bg-[#120f0b] text-[11px] text-[#a69c8c] hover:text-[#f09a9a] hover:border-[#9e2424]/55 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
                          >
                            {deletingMsgId === msg.id ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Trash2 className="w-3 h-3" />
                            )}
                            <span>{msg.mediaId && !msg.text ? 'Excluir imagem' : 'Excluir'}</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {msg.text && (
                    <p className="text-sm text-[#e6dfd2] leading-relaxed whitespace-pre-wrap break-words mt-1">
                      {msg.text}
                    </p>
                  )}

                  {msg.mediaId && (
                    <div className="mt-2 space-y-1.5">
                      {imageSrc ? (
                        <button
                          type="button"
                          onClick={() =>
                            setLightboxImage({
                              msg,
                              src: imageSrc,
                              alt: `Imagem enviada por ${authorLabel}`,
                            })
                          }
                          className="block max-w-sm border border-[#c9a14a]/25 bg-[#050403] overflow-hidden hover:border-[#e6c678]/60 transition-colors cursor-zoom-in"
                        >
                          <img
                            src={imageSrc}
                            alt={`Imagem enviada por ${authorLabel}`}
                            className="max-h-72 w-auto object-contain block"
                          />
                        </button>
                      ) : imageMissing ? (
                        <div className="inline-flex items-center gap-2 px-3 py-2 border border-[#c9a14a]/16 bg-[#120f0b] text-xs text-[#8f8574]">
                          <span>Imagem excluída ou expirada.</span>
                        </div>
                      ) : (
                        <div className="inline-flex items-center gap-2 px-3 py-2 border border-[#c9a14a]/16 bg-[#120f0b] text-xs text-[#8f8574]">
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#c9a14a]" />
                          <span>Carregando imagem...</span>
                        </div>
                      )}

                      {canDelete && msg.text.trim().length > 0 && (
                        <div className="flex items-center gap-1.5">
                          {isConfirmingImg ? (
                            <>
                              <span className="text-[11px] text-[#f09a9a]">
                                Excluir somente a imagem?
                              </span>
                              <button
                                type="button"
                                disabled={deletingImageMsgId === msg.id}
                                onClick={() => void handleDeleteImageOnly(msg)}
                                className="px-2 py-0.5 bg-[#9e2424] text-[#f2ece1] text-[11px] font-semibold hover:bg-[#b83232] transition-colors cursor-pointer disabled:opacity-50"
                              >
                                {deletingImageMsgId === msg.id ? 'Removendo...' : 'Sim'}
                              </button>
                              <button
                                type="button"
                                disabled={deletingImageMsgId === msg.id}
                                onClick={() => setConfirmDelete(null)}
                                className="px-2 py-0.5 border border-[#c9a14a]/25 text-[#bfb5a5] text-[11px] hover:text-[#f2ece1] transition-colors cursor-pointer"
                              >
                                Não
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              disabled={deletingImageMsgId === msg.id || deletingMsgId === msg.id}
                              onClick={() =>
                                setConfirmDelete({ msgId: msg.id, mode: 'image' })
                              }
                              className="inline-flex items-center gap-1 px-2 py-0.5 border border-[#c9a14a]/18 bg-[#120f0b] text-[11px] text-[#a69c8c] hover:text-[#f09a9a] hover:border-[#9e2424]/55 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
                            >
                              {deletingImageMsgId === msg.id ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Trash2 className="w-3 h-3" />
                              )}
                              <span>Excluir imagem</span>
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Pending Image Preview */}
      {pendingImage && (
        <div className="px-4 md:px-6 pt-3 pb-1 border-t border-[#c9a14a]/16 bg-[#0d0b09]">
          <div className="inline-flex items-start gap-3 p-2 border border-[#c9a14a]/30 bg-[#14110d]">
            <img
              src={pendingImage.dataUrl}
              alt="Prévia do anexo"
              className="w-16 h-16 object-cover border border-[#c9a14a]/20"
            />
            <div className="min-w-0 pr-2">
              <p className="text-xs text-[#f2ece1] truncate max-w-[180px]">
                {pendingImage.fileName}
              </p>
              <p className="text-[11px] text-[#9c9282] tabular-nums mt-0.5">
                {pendingImage.width} × {pendingImage.height} · {formatBytes(pendingImage.sizeBytes)}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setPendingImage(null)}
              aria-label="Remover imagem"
              className="text-[#9c9282] hover:text-[#f09a9a] transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Emoticon Drawer */}
      {showEmoticons && (
        <div className="px-4 md:px-6 py-2.5 border-t border-[#c9a14a]/16 bg-[#100e0b] flex flex-wrap gap-1.5">
          {CHAT_EMOTICONS.map((em) => (
            <button
              key={em.code}
              type="button"
              title={em.label}
              onClick={() => {
                setTextInput((prev) => `${prev}${em.code}`);
                messageInputRef.current?.focus();
              }}
              className="w-8 h-8 flex items-center justify-center text-base hover:bg-[#1f1a12] transition-colors cursor-pointer"
            >
              {em.code}
            </button>
          ))}
        </div>
      )}

      {/* Composer Bar */}
      <form
        onSubmit={(e) => void handleSendMessage(e)}
        className="px-4 md:px-6 py-3.5 border-t border-[#c9a14a]/20 bg-[#100e0b] flex items-center gap-2"
      >
        <input
          ref={imageInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void prepareImageFile(file);
          }}
        />

        <button
          type="button"
          disabled={processingImage || sending}
          onClick={() => imageInputRef.current?.click()}
          title="Anexar imagem (ou cole com Ctrl+V)"
          aria-label="Anexar imagem"
          className="w-10 h-10 shrink-0 border border-[#c9a14a]/25 bg-[#14110d] text-[#cfc6b6] hover:text-[#e6c678] hover:border-[#c9a14a]/55 flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50"
        >
          {processingImage ? (
            <Loader2 className="w-4 h-4 animate-spin text-[#c9a14a]" />
          ) : (
            <ImagePlus className="w-4 h-4" />
          )}
        </button>

        <button
          type="button"
          onClick={() => setShowEmoticons((prev) => !prev)}
          title="Emoticons"
          aria-label="Emoticons"
          className={`w-10 h-10 shrink-0 border bg-[#14110d] flex items-center justify-center transition-colors cursor-pointer ${
            showEmoticons
              ? 'border-[#e6c678] text-[#e6c678]'
              : 'border-[#c9a14a]/25 text-[#cfc6b6] hover:text-[#e6c678] hover:border-[#c9a14a]/55'
          }`}
        >
          <Smile className="w-4 h-4" />
        </button>

        <input
          ref={messageInputRef}
          type="text"
          maxLength={1000}
          value={textInput}
          onChange={(e) => setTextInput(e.target.value)}
          onPaste={handlePaste}
          placeholder="Conversar no Auditório... (cole uma imagem com Ctrl+V)"
          className="flex-1 min-w-0 h-10 px-3.5 bg-[#090807] border border-[#c9a14a]/25 text-sm text-[#f2ece1] placeholder:text-[#7e7566] focus:outline-none focus:border-[#e6c678]"
        />

        <button
          type="submit"
          disabled={sending || processingImage || (!textInput.trim() && !pendingImage)}
          aria-label="Enviar mensagem"
          className="inline-flex items-center justify-center gap-1.5 h-10 px-4 bg-[#c9a14a] text-[#090807] text-xs font-semibold hover:bg-[#e6c678] transition-colors cursor-pointer disabled:opacity-45 shrink-0"
        >
          {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
          <span className="hidden sm:inline">Enviar</span>
        </button>
      </form>

      {/* Lightbox Modal for full-size image view */}
      {lightboxImage && (
        <div
          className="fixed inset-0 z-50 bg-black/90 p-4 flex items-center justify-center"
          role="dialog"
          aria-modal="true"
          onClick={() => setLightboxImage(null)}
        >
          <div className="absolute top-4 right-4 flex items-center gap-2">
            {user && (lightboxImage.msg.authorUid === user.uid || isAdmin) && (
              <button
                type="button"
                disabled={
                  deletingImageMsgId === lightboxImage.msg.id ||
                  deletingMsgId === lightboxImage.msg.id
                }
                onClick={(e) => {
                  e.stopPropagation();
                  void handleDeleteImageOnly(lightboxImage.msg);
                }}
                className="inline-flex items-center gap-1.5 h-10 px-3.5 border border-[#9e2424]/70 bg-[#1a0f0f] text-xs font-medium text-[#f09a9a] hover:bg-[#9e2424] hover:text-[#f2ece1] transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
              >
                <Trash2 className="w-4 h-4" />
                Excluir imagem
              </button>
            )}
            <button
              type="button"
              onClick={() => setLightboxImage(null)}
              aria-label="Fechar imagem"
              className="w-10 h-10 border border-[#c9a14a]/40 bg-[#0d0b09] text-[#f2ece1] hover:text-[#e6c678] flex items-center justify-center cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
          <img
            src={lightboxImage.src}
            alt={lightboxImage.alt}
            onClick={(e) => e.stopPropagation()}
            className="max-w-full max-h-[88vh] object-contain border border-[#c9a14a]/30"
          />
        </div>
      )}
    </div>
  );
}
