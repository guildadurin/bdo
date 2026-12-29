import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { db } from './firebase';
import { compressImageFile } from './mediaUpload';
import {
  DEFAULT_STREAMING_CHANNELS,
  DEFAULT_STREAMING_CONFIG,
  DEFAULT_STUN_URLS,
  sanitizeChannelId,
  type StreamingChannel,
  type StreamingConfig,
  type StreamingProfile,
  type UserPresenceStatus,
} from './streamingTypes';

export function resolveRealtimeDatabaseUrl(config: StreamingConfig): string {
  const candidates = [
    config.databaseUrl?.trim() || '',
    (import.meta.env.VITE_FIREBASE_DATABASE_URL as string | undefined)?.trim() || '',
    ((firebaseConfig as { databaseURL?: string }).databaseURL || '').trim(),
  ];
  for (const url of candidates) {
    if (/^https:\/\/[a-zA-Z0-9._-]+\.(firebaseio\.com|firebasedatabase\.app)\/?$/i.test(url)) {
      return url.replace(/\/$/, '');
    }
  }
  return '';
}

export function subscribeStreamingConfig(
  onUpdate: (config: StreamingConfig) => void
): () => void {
  return onSnapshot(
    doc(db, 'streamingConfig', 'settings'),
    (snap) => {
      if (!snap.exists()) {
        onUpdate(DEFAULT_STREAMING_CONFIG);
        return;
      }
      const data = snap.data() as Partial<StreamingConfig>;
      const stunUrls = Array.isArray(data.stunUrls)
        ? data.stunUrls.map((u) => String(u).trim()).filter(Boolean)
        : DEFAULT_STUN_URLS;
      const turnUrls = Array.isArray(data.turnUrls)
        ? data.turnUrls.map((u) => String(u).trim()).filter(Boolean)
        : [];
      onUpdate({
        databaseUrl: typeof data.databaseUrl === 'string' ? data.databaseUrl.trim() : '',
        stunUrls: stunUrls.length > 0 ? stunUrls : DEFAULT_STUN_URLS,
        turnUrls,
        turnUsername: typeof data.turnUsername === 'string' ? data.turnUsername : '',
        turnCredential: typeof data.turnCredential === 'string' ? data.turnCredential : '',
        turnApiUrl: typeof data.turnApiUrl === 'string' ? data.turnApiUrl.trim() : '',
        livekitTokenUrl: typeof data.livekitTokenUrl === 'string' ? data.livekitTokenUrl.trim() : '',
      });
    },
    () => {
      onUpdate(DEFAULT_STREAMING_CONFIG);
    }
  );
}

export async function saveStreamingConfig(
  config: StreamingConfig,
  adminUid: string
): Promise<void> {
  const databaseUrl = config.databaseUrl.trim();
  if (
    databaseUrl &&
    !/^https:\/\/[a-zA-Z0-9._-]+\.(firebaseio\.com|firebasedatabase\.app)\/?$/i.test(databaseUrl)
  ) {
    throw new Error(
      'URL do Realtime Database inválida. Use https://seu-projeto.firebaseio.com ou .firebasedatabase.app.'
    );
  }
  const turnApiUrl = config.turnApiUrl.trim();
  if (turnApiUrl && !/^https:\/\//i.test(turnApiUrl)) {
    throw new Error('A URL da API TURN dinâmica deve começar com https://');
  }
  const livekitTokenUrl = (config.livekitTokenUrl || '').trim();
  if (livekitTokenUrl && !/^https:\/\//i.test(livekitTokenUrl)) {
    throw new Error('A URL do Token Worker do LiveKit deve começar com https://');
  }
  const stunUrls = config.stunUrls
    .map((u) => u.trim())
    .filter((u) => /^stuns?:/i.test(u))
    .slice(0, 10);
  const turnUrls = config.turnUrls
    .map((u) => u.trim())
    .filter((u) => /^turns?:/i.test(u))
    .slice(0, 10);

  await setDoc(doc(db, 'streamingConfig', 'settings'), {
    databaseUrl,
    stunUrls: stunUrls.length > 0 ? stunUrls : DEFAULT_STUN_URLS,
    turnUrls,
    turnUsername: config.turnUsername.trim().slice(0, 200),
    turnCredential: config.turnCredential.trim().slice(0, 300),
    turnApiUrl: turnApiUrl.slice(0, 350),
    livekitTokenUrl: livekitTokenUrl.slice(0, 350),
    updatedBy: adminUid,
    updatedAt: serverTimestamp(),
  });
}

export function subscribeStreamingChannels(
  onUpdate: (channels: StreamingChannel[]) => void
): () => void {
  const q = query(collection(db, 'streamingChannels'), orderBy('order', 'asc'));
  return onSnapshot(
    q,
    (snap) => {
      if (snap.empty) {
        onUpdate(DEFAULT_STREAMING_CHANNELS);
        return;
      }
      const list: StreamingChannel[] = snap.docs.map((d, idx) => {
        const data = d.data() as Partial<StreamingChannel>;
        return {
          id: d.id,
          name: typeof data.name === 'string' && data.name.trim() ? data.name.trim() : `Canal ${idx + 1}`,
          description: typeof data.description === 'string' ? data.description : '',
          order: typeof data.order === 'number' ? data.order : idx,
          maxBitrateKbps:
            typeof data.maxBitrateKbps === 'number'
              ? Math.max(400, Math.min(12000, Math.round(data.maxBitrateKbps)))
              : 8000,
        };
      });
      onUpdate(list);
    },
    () => {
      onUpdate(DEFAULT_STREAMING_CHANNELS);
    }
  );
}

export async function ensureDefaultChannels(adminUid: string): Promise<void> {
  const batch = writeBatch(db);
  for (const ch of DEFAULT_STREAMING_CHANNELS) {
    batch.set(doc(db, 'streamingChannels', ch.id), {
      name: ch.name,
      description: ch.description,
      order: ch.order,
      maxBitrateKbps: ch.maxBitrateKbps,
      updatedBy: adminUid,
      updatedAt: serverTimestamp(),
    });
  }
  await batch.commit();
}

export async function saveStreamingChannel(
  channel: Omit<StreamingChannel, 'id'> & { id?: string },
  adminUid: string
): Promise<string> {
  const name = channel.name.trim().slice(0, 40);
  if (name.length < 2) {
    throw new Error('O nome do canal precisa ter pelo menos 2 caracteres.');
  }
  const id = channel.id?.trim() || sanitizeChannelId(name);
  await setDoc(doc(db, 'streamingChannels', id), {
    name,
    description: channel.description.trim().slice(0, 160),
    order: Math.max(0, Math.min(100, Math.round(channel.order))),
    maxBitrateKbps: Math.max(400, Math.min(12000, Math.round(channel.maxBitrateKbps))),
    updatedBy: adminUid,
    updatedAt: serverTimestamp(),
  });
  return id;
}

export async function deleteStreamingChannel(channelId: string): Promise<void> {
  await deleteDoc(doc(db, 'streamingChannels', channelId));
}

export async function reorderStreamingChannels(
  channels: StreamingChannel[],
  adminUid: string
): Promise<void> {
  const batch = writeBatch(db);
  channels.forEach((ch, idx) => {
    batch.set(doc(db, 'streamingChannels', ch.id), {
      name: ch.name.trim().slice(0, 40),
      description: ch.description.trim().slice(0, 160),
      order: idx,
      maxBitrateKbps: Math.max(400, Math.min(12000, Math.round(ch.maxBitrateKbps))),
      updatedBy: adminUid,
      updatedAt: serverTimestamp(),
    });
  });
  await batch.commit();
}

export function subscribeStreamingProfiles(
  onUpdate: (profiles: Record<string, StreamingProfile>) => void
): () => void {
  return onSnapshot(
    collection(db, 'streamingProfiles'),
    (snap) => {
      const map: Record<string, StreamingProfile> = {};
      snap.docs.forEach((d) => {
        const data = d.data() as Partial<StreamingProfile>;
        if (!data.uid) return;
        map[d.id] = {
          uid: data.uid,
          displayName: (data.displayName || 'Aventureiro').slice(0, 40),
          handle: (data.handle || '').slice(0, 32),
          bio: (data.bio || '').slice(0, 180),
          status: normalizeStatus(data.status),
          accentColor: normalizeAccent(data.accentColor),
          avatarUrl: typeof data.avatarUrl === 'string' ? data.avatarUrl : '',
          bannerUrl: typeof data.bannerUrl === 'string' ? data.bannerUrl : '',
        };
      });
      onUpdate(map);
    },
    () => {
      onUpdate({});
    }
  );
}

export async function saveStreamingProfile(profile: StreamingProfile): Promise<void> {
  const displayName = profile.displayName.trim().slice(0, 40);
  if (!displayName) {
    throw new Error('Informe um nome de exibição.');
  }
  const sanitizeUrl = (raw: string) => {
    const val = raw.trim();
    if (!val) return '';
    if (val.length > 210_000) {
      throw new Error('A imagem excedeu o limite otimizado (máx. ~150 KB). Use compressão ou URL externa.');
    }
    if (
      /^https?:\/\//i.test(val) ||
      /^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(val)
    ) {
      return val;
    }
    throw new Error('URL de imagem inválida. Use https:// ou faça upload de imagem.');
  };

  await setDoc(doc(db, 'streamingProfiles', profile.uid), {
    uid: profile.uid,
    displayName,
    handle: profile.handle.trim().replace(/^@+/, '').slice(0, 32),
    bio: profile.bio.trim().slice(0, 180),
    status: normalizeStatus(profile.status),
    accentColor: normalizeAccent(profile.accentColor),
    avatarUrl: sanitizeUrl(profile.avatarUrl),
    bannerUrl: sanitizeUrl(profile.bannerUrl),
    updatedAt: serverTimestamp(),
  });
}

export async function deleteStreamingProfile(profileUid: string): Promise<void> {
  await deleteDoc(doc(db, 'streamingProfiles', profileUid));
}

export async function compressProfileImage(
  file: File,
  kind: 'avatar' | 'banner'
): Promise<{ dataUrl: string; sizeBytes: number; width: number; height: number }> {
  const profile =
    kind === 'avatar'
      ? { maxWidth: 256, maxHeight: 256, targetBytes: 95_000, keepTransparency: true }
      : { maxWidth: 640, maxHeight: 240, targetBytes: 135_000, keepTransparency: false };
  const result = await compressImageFile(file, profile);
  if (result.dataUrl.length > 205_000) {
    throw new Error('A imagem ainda ficou grande demais. Tente uma imagem mais simples ou use uma URL externa.');
  }
  return {
    dataUrl: result.dataUrl,
    sizeBytes: result.sizeBytes,
    width: result.width,
    height: result.height,
  };
}

function normalizeStatus(raw: unknown): UserPresenceStatus {
  if (raw === 'ocupado' || raw === 'ausente' || raw === 'em-raid') return raw;
  return 'online';
}

function normalizeAccent(raw: unknown): string {
  if (typeof raw === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw)) return raw;
  return '#c9a14a';
}
