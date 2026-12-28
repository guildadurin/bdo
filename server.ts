import express from 'express';
import type { Request, Response } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface FirebaseConfigFile {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId: string;
}

function loadFirebaseConfig(): FirebaseConfigFile {
  const raw = fs.readFileSync(path.join(__dirname, 'firebase-applet-config.json'), 'utf8');
  const parsed = JSON.parse(raw) as Partial<FirebaseConfigFile>;
  if (!parsed.projectId || !parsed.apiKey || !parsed.firestoreDatabaseId) {
    throw new Error('Configuração do Firebase incompleta em firebase-applet-config.json.');
  }
  return {
    projectId: parsed.projectId,
    apiKey: parsed.apiKey,
    firestoreDatabaseId: parsed.firestoreDatabaseId,
  };
}

const firebaseConfig = loadFirebaseConfig();
const ADMIN_EMAIL = 'reivarcanplay@gmail.com';
const VALID_ROOMS = new Set(['sala-1', 'sala-2', 'sala-3', 'auditorio']);
const VALID_RESOLUTIONS = new Set(['auto', '480p', '720p', '1080p', '1440p']);
const VALID_FPS = new Set([15, 30, 60]);
const VALID_OPTIMIZATIONS = new Set(['balanced', 'motion', 'detail']);
const VALID_CODECS = new Set(['auto', 'vp8', 'vp9', 'h264']);
const VALID_SURFACES = new Set(['any', 'monitor', 'window', 'browser']);
const VALID_BITRATE_MODES = new Set(['auto', 'low', 'standard', 'high', 'max']);
const SESSION_ID_RE = /^[a-zA-Z0-9_-]{4,64}$/;
const MIME_TYPE_RE = /^video\/webm(?:;\s*codecs=[a-zA-Z0-9.,"\s-]+)?$/i;
const MAX_VIEWERS_PER_ROOM = 50;
const ROOM_IDLE_TTL_MS = 45000;
const FRAME_KEEPALIVE_MS = 8000;

function sanitizeShortText(raw: unknown, maxLen: number): string {
  const s = String(raw ?? '').replace(/[\u0000-\u001F\u007F]/g, '').trim();
  return s.slice(0, maxLen);
}

function safeDecodeHeader(raw: unknown, maxLen: number): string {
  const s = String(raw ?? '');
  if (!s) return '';
  try {
    return sanitizeShortText(decodeURIComponent(s), maxLen);
  } catch {
    return sanitizeShortText(s, maxLen);
  }
}

function sanitizeResolution(raw: unknown): string {
  const val = String(raw ?? '720p').trim().toLowerCase();
  return VALID_RESOLUTIONS.has(val) ? val : '720p';
}

function sanitizeFps(raw: unknown): number {
  const n = Number(raw ?? 30);
  return VALID_FPS.has(n) ? n : 30;
}

function sanitizeOptimization(raw: unknown): string {
  const val = String(raw ?? 'balanced').trim().toLowerCase();
  return VALID_OPTIMIZATIONS.has(val) ? val : 'balanced';
}

function sanitizeCodec(raw: unknown): string {
  const val = String(raw ?? 'auto').trim().toLowerCase();
  return VALID_CODECS.has(val) ? val : 'auto';
}

function sanitizeSurface(raw: unknown): string {
  const val = String(raw ?? 'any').trim().toLowerCase();
  return VALID_SURFACES.has(val) ? val : 'any';
}

function sanitizeBitrateMode(raw: unknown): string {
  const val = String(raw ?? 'auto').trim().toLowerCase();
  return VALID_BITRATE_MODES.has(val) ? val : 'auto';
}

function sanitizeBitrateKbps(raw: unknown): number {
  const n = Math.round(Number(raw ?? 2500));
  if (!Number.isFinite(n)) return 2500;
  return Math.max(300, Math.min(15000, n));
}

// Wire framing: [1-byte type][4-byte uint32 BE length][payload]
const FRAME_META = 1;
const FRAME_CHUNK = 2;
const FRAME_RESET = 3;
const FRAME_PING = 4;
const FRAME_ENDED = 5;

function encodeFrame(type: number, payload: Buffer): Buffer {
  const header = Buffer.allocUnsafe(5);
  header.writeUInt8(type, 0);
  header.writeUInt32BE(payload.length, 1);
  return payload.length > 0 ? Buffer.concat([header, payload]) : header;
}

interface VerifiedUser {
  uid: string;
  email: string;
  isAdmin: boolean;
  idToken: string;
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const tokenCache = new Map<string, CacheEntry<{ uid: string; email: string; emailVerified: boolean }>>();
const approvalCache = new Map<string, CacheEntry<boolean>>();
const broadcasterCache = new Map<string, CacheEntry<boolean>>();

function pruneCache<T>(map: Map<string, CacheEntry<T>>, maxSize: number): void {
  const now = Date.now();
  for (const [k, v] of map.entries()) {
    if (v.expiresAt <= now) map.delete(k);
  }
  if (map.size > maxSize) {
    const excess = map.size - maxSize;
    let removed = 0;
    for (const k of map.keys()) {
      map.delete(k);
      removed += 1;
      if (removed >= excess) break;
    }
  }
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  if (token.length < 20 || token.length > 4096) return null;
  return token;
}

async function verifyIdToken(idToken: string): Promise<{ uid: string; email: string; emailVerified: boolean } | null> {
  const tokenHash = crypto.createHash('sha256').update(idToken).digest('hex');
  const cached = tokenCache.get(tokenHash);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  try {
    const url = `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseConfig.apiKey)}`;
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      users?: Array<{ localId?: string; email?: string; emailVerified?: boolean }>;
    };
    const u = data.users?.[0];
    if (!u || !u.localId) return null;
    const result = {
      uid: String(u.localId),
      email: String(u.email ?? '').toLowerCase(),
      emailVerified: Boolean(u.emailVerified),
    };
    tokenCache.set(tokenHash, { value: result, expiresAt: Date.now() + 60000 });
    if (tokenCache.size > 500) pruneCache(tokenCache, 400);
    return result;
  } catch {
    return null;
  }
}

interface FirestoreDocResponse {
  fields?: Record<string, { booleanValue?: boolean; stringValue?: string }>;
}

async function fetchFirestoreDocAsUser(docPath: string, idToken: string): Promise<FirestoreDocResponse | null> {
  try {
    const url =
      `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}` +
      `/databases/${encodeURIComponent(firebaseConfig.firestoreDatabaseId)}/documents/${docPath}`;
    const resp = await fetch(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (!resp.ok) return null;
    return (await resp.json()) as FirestoreDocResponse;
  } catch {
    return null;
  }
}

async function verifyApprovedUser(req: Request, res: Response): Promise<VerifiedUser | null> {
  const idToken = extractBearerToken(req);
  if (!idToken) {
    res.status(401).json({ error: 'Autenticação necessária.' });
    return null;
  }
  const identity = await verifyIdToken(idToken);
  if (!identity) {
    res.status(401).json({ error: 'Sessão inválida ou expirada.' });
    return null;
  }
  if (!identity.emailVerified) {
    res.status(403).json({ error: 'E-mail não verificado.' });
    return null;
  }

  const isAdmin = identity.email === ADMIN_EMAIL;
  if (!isAdmin) {
    const cached = approvalCache.get(identity.uid);
    let approved = false;
    if (cached && cached.expiresAt > Date.now()) {
      approved = cached.value;
    } else {
      const doc = await fetchFirestoreDocAsUser(
        `approvedUsers/${encodeURIComponent(identity.uid)}`,
        idToken
      );
      approved = Boolean(doc?.fields?.approved?.booleanValue);
      approvalCache.set(identity.uid, { value: approved, expiresAt: Date.now() + 30000 });
      if (approvalCache.size > 500) pruneCache(approvalCache, 400);
    }
    if (!approved) {
      res.status(403).json({ error: 'Acesso restrito a membros aprovados.' });
      return null;
    }
  }

  return {
    uid: identity.uid,
    email: identity.email,
    isAdmin,
    idToken,
  };
}

async function isActiveRoomBroadcaster(
  roomId: string,
  sessionId: string,
  user: VerifiedUser
): Promise<boolean> {
  const key = `${roomId}:${sessionId}:${user.uid}`;
  const cached = broadcasterCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }
  const doc = await fetchFirestoreDocAsUser(`streamingRooms/${encodeURIComponent(roomId)}`, user.idToken);
  const isLive = Boolean(doc?.fields?.isLive?.booleanValue);
  const broadcasterUid = String(doc?.fields?.broadcasterUid?.stringValue ?? '');
  const roomSessionId = String(doc?.fields?.sessionId?.stringValue ?? '');
  const valid = isLive && broadcasterUid === user.uid && roomSessionId === sessionId;
  broadcasterCache.set(key, { value: valid, expiresAt: Date.now() + 15000 });
  if (broadcasterCache.size > 300) pruneCache(broadcasterCache, 200);
  return valid;
}

interface RelayViewer {
  id: string;
  uid: string;
  name: string;
  res: Response;
  needsInit: boolean;
  joinedEpoch: number;
  closed: boolean;
  pingTimer: NodeJS.Timeout;
}

interface RelayRoomState {
  roomId: string;
  sessionId: string;
  broadcasterUid: string;
  mimeType: string;
  hasAudio: boolean;
  hasMic: boolean;
  resolution: string;
  fps: number;
  optimization: string;
  codec: string;
  surface: string;
  bitrateMode: string;
  bitrateKbps: number;
  measuredBitrateKbps: number;
  rateWindowBytes: number;
  rateWindowStartAt: number;
  startedAt: number;
  title: string;
  currentEpoch: number;
  initChunk: Buffer | null;
  needsReset: boolean;
  lastBroadcasterAt: number;
  lastViewerAt: number;
  viewers: Map<string, RelayViewer>;
}

const relayRooms = new Map<string, RelayRoomState>();

function buildRoomMetaPayload(room: RelayRoomState): Buffer {
  return Buffer.from(
    JSON.stringify({
      mimeType: room.mimeType,
      hasAudio: room.hasAudio,
      hasMic: room.hasMic,
      resolution: room.resolution,
      fps: room.fps,
      optimization: room.optimization,
      codec: room.codec,
      surface: room.surface,
      bitrateMode: room.bitrateMode,
      bitrateKbps: room.bitrateKbps,
      measuredBitrateKbps: room.measuredBitrateKbps,
      title: room.title,
      viewerCount: room.viewers.size,
      epoch: room.currentEpoch,
      sessionId: room.sessionId,
      uptimeSeconds: Math.max(0, Math.floor((Date.now() - room.startedAt) / 1000)),
    }),
    'utf8'
  );
}

function getUniqueViewerList(room: RelayRoomState): Array<{ uid: string; name: string }> {
  const seen = new Set<string>();
  const list: Array<{ uid: string; name: string }> = [];
  for (const v of room.viewers.values()) {
    if (v.closed || seen.has(v.uid)) continue;
    seen.add(v.uid);
    list.push({ uid: v.uid, name: v.name || 'Membro' });
  }
  return list;
}

function safeWrite(viewer: RelayViewer, frame: Buffer): boolean {
  if (viewer.closed || viewer.res.writableEnded || viewer.res.destroyed) {
    return false;
  }
  try {
    viewer.res.write(frame);
    return true;
  } catch {
    return false;
  }
}

function removeRelayViewer(room: RelayRoomState, viewerId: string): void {
  const viewer = room.viewers.get(viewerId);
  if (!viewer) return;
  viewer.closed = true;
  clearInterval(viewer.pingTimer);
  room.viewers.delete(viewerId);
  try {
    if (!viewer.res.writableEnded && !viewer.res.destroyed) {
      viewer.res.end();
    }
  } catch {
    // Ignore stream close errors.
  }
}

function endRelayRoom(roomId: string): void {
  const room = relayRooms.get(roomId);
  if (!room) return;
  const endedFrame = encodeFrame(FRAME_ENDED, Buffer.alloc(0));
  for (const viewer of Array.from(room.viewers.values())) {
    safeWrite(viewer, endedFrame);
    removeRelayViewer(room, viewer.id);
  }
  relayRooms.delete(roomId);
}

function getOrCreateRoom(roomId: string, sessionId: string): RelayRoomState {
  const existing = relayRooms.get(roomId);
  if (existing && existing.sessionId === sessionId) {
    return existing;
  }
  if (existing) {
    endRelayRoom(roomId);
  }
  const now = Date.now();
  const fresh: RelayRoomState = {
    roomId,
    sessionId,
    broadcasterUid: '',
    mimeType: 'video/webm;codecs=vp8,opus',
    hasAudio: true,
    hasMic: false,
    resolution: '720p',
    fps: 30,
    optimization: 'balanced',
    codec: 'auto',
    surface: 'any',
    bitrateMode: 'auto',
    bitrateKbps: 2500,
    measuredBitrateKbps: 0,
    rateWindowBytes: 0,
    rateWindowStartAt: now,
    startedAt: now,
    title: '',
    currentEpoch: 0,
    initChunk: null,
    needsReset: true,
    lastBroadcasterAt: now,
    lastViewerAt: now,
    viewers: new Map(),
  };
  relayRooms.set(roomId, fresh);
  return fresh;
}

// Cleanup stale rooms periodically (keep active broadcaster hot even with 0 viewers)
setInterval(() => {
  const now = Date.now();
  for (const [roomId, room] of relayRooms.entries()) {
    const noBroadcaster = now - room.lastBroadcasterAt > ROOM_IDLE_TTL_MS;
    if (noBroadcaster) {
      endRelayRoom(roomId);
    }
  }
}, 15000).unref();

interface IceServerConfig {
  urls: string | string[];
  username?: string;
  credential?: string;
}

function buildStaticTurnServers(): IceServerConfig[] {
  const servers: IceServerConfig[] = [];
  const rawUrls = (process.env.TURN_URLS ?? '').trim();
  const username = (process.env.TURN_USERNAME ?? '').trim();
  const credential = (process.env.TURN_CREDENTIAL ?? '').trim();
  const urls = rawUrls
    .split(',')
    .map((u) => u.trim())
    .filter((u) => /^(turns?|stuns?):/i.test(u));

  if (urls.length > 0 && username && credential) {
    servers.push({ urls, username, credential });
  }
  return servers;
}

async function fetchDynamicTurnServers(): Promise<IceServerConfig[]> {
  // Optional Cloudflare Calls TURN integration via server-side secrets
  const cfKeyId = (process.env.CLOUDFLARE_TURN_KEY_ID ?? '').trim();
  const cfApiToken = (process.env.CLOUDFLARE_TURN_API_TOKEN ?? '').trim();
  if (cfKeyId && cfApiToken) {
    try {
      const resp = await fetch(
        `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(cfKeyId)}/credentials/generate-ice-servers`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cfApiToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ ttl: 86400 }),
        }
      );
      if (resp.ok) {
        const data = (await resp.json()) as { iceServers?: IceServerConfig | IceServerConfig[] };
        if (Array.isArray(data.iceServers)) return data.iceServers;
        if (data.iceServers && data.iceServers.urls) return [data.iceServers];
      }
    } catch {
      // Fall through to other configured providers.
    }
  }

  // Optional Metered TURN integration via server-side secrets
  const meteredDomain = (process.env.METERED_TURN_DOMAIN ?? '').trim();
  const meteredApiKey = (process.env.METERED_TURN_API_KEY ?? '').trim();
  if (meteredDomain && meteredApiKey && /^[a-zA-Z0-9.-]+$/.test(meteredDomain)) {
    try {
      const resp = await fetch(
        `https://${meteredDomain}/api/v1/turn/credentials?apiKey=${encodeURIComponent(meteredApiKey)}`
      );
      if (resp.ok) {
        const data = (await resp.json()) as IceServerConfig[];
        if (Array.isArray(data) && data.length > 0) return data;
      }
    } catch {
      // Fall through to static TURN config.
    }
  }

  return buildStaticTurnServers();
}

const app = express();
app.set('trust proxy', 1);

app.use('/api', (_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  next();
});

// Optional TURN credentials proxy (never exposes private keys to the client)
app.get('/api/turn-credentials', async (req, res) => {
  const user = await verifyApprovedUser(req, res);
  if (!user) return;
  const turnServers = await fetchDynamicTurnServers();
  res.json({ iceServers: turnServers });
});

// Approved/admin users fetch live authoritative Discord-style stream metadata for a room
app.get('/api/relay/:roomId/info', async (req, res) => {
  const roomId = String(req.params.roomId ?? '');
  if (!VALID_ROOMS.has(roomId)) {
    res.status(400).json({ error: 'Sala inválida.' });
    return;
  }
  const user = await verifyApprovedUser(req, res);
  if (!user) return;

  const existing = relayRooms.get(roomId);
  const now = Date.now();
  if (!existing || now - existing.lastBroadcasterAt > ROOM_IDLE_TTL_MS) {
    res.json({
      isLive: false,
      resolution: '720p',
      fps: 30,
      optimization: 'balanced',
      codec: 'auto',
      surface: 'any',
      bitrateMode: 'auto',
      bitrateKbps: 2500,
      measuredBitrateKbps: 0,
      uptimeSeconds: 0,
      hasAudio: false,
      hasMic: false,
      title: '',
      viewerCount: 0,
      viewers: [],
    });
    return;
  }

  const viewers = getUniqueViewerList(existing);
  res.json({
    isLive: true,
    sessionId: existing.sessionId,
    resolution: existing.resolution,
    fps: existing.fps,
    optimization: existing.optimization,
    codec: existing.codec,
    surface: existing.surface,
    bitrateMode: existing.bitrateMode,
    bitrateKbps: existing.bitrateKbps,
    measuredBitrateKbps: existing.measuredBitrateKbps,
    uptimeSeconds: Math.max(0, Math.floor((now - existing.startedAt) / 1000)),
    hasAudio: existing.hasAudio,
    hasMic: existing.hasMic,
    title: existing.title,
    viewerCount: viewers.length,
    viewers,
  });
});

// Broadcaster polls live viewer list and reset state (zero Firestore writes)
app.get('/api/relay/:roomId/status', async (req, res) => {
  const roomId = String(req.params.roomId ?? '');
  const sessionId = String(req.query.sessionId ?? '');
  if (!VALID_ROOMS.has(roomId) || !SESSION_ID_RE.test(sessionId)) {
    res.status(400).json({ error: 'Parâmetros inválidos.' });
    return;
  }
  const user = await verifyApprovedUser(req, res);
  if (!user) return;
  const allowed = await isActiveRoomBroadcaster(roomId, sessionId, user);
  if (!allowed) {
    res.status(403).json({ error: 'Apenas o transmissor ativo pode consultar o relay desta sala.' });
    return;
  }

  const existing = relayRooms.get(roomId);
  if (!existing || existing.sessionId !== sessionId) {
    res.json({ activeViewers: 0, needsReset: false, currentEpoch: 0, measuredBitrateKbps: 0, viewers: [] });
    return;
  }
  existing.broadcasterUid = user.uid;
  existing.lastBroadcasterAt = Date.now();
  const viewers = getUniqueViewerList(existing);
  res.json({
    activeViewers: viewers.length,
    needsReset: existing.needsReset,
    currentEpoch: existing.currentEpoch,
    measuredBitrateKbps: existing.measuredBitrateKbps,
    viewers,
  });
});

// Broadcaster pushes instant metadata changes (mic mute, system audio mute, title, quality) without dropping viewers
app.post('/api/relay/:roomId/meta', express.json({ limit: '16kb' }), async (req, res) => {
  const roomId = String(req.params.roomId ?? '');
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const sessionId = String(body.sessionId ?? '');
  if (!VALID_ROOMS.has(roomId) || !SESSION_ID_RE.test(sessionId)) {
    res.status(400).json({ error: 'Parâmetros inválidos.' });
    return;
  }
  const user = await verifyApprovedUser(req, res);
  if (!user) return;
  const allowed = await isActiveRoomBroadcaster(roomId, sessionId, user);
  if (!allowed) {
    res.status(403).json({ error: 'Apenas o transmissor ativo pode atualizar esta sala.' });
    return;
  }

  const room = getOrCreateRoom(roomId, sessionId);
  room.broadcasterUid = user.uid;
  room.lastBroadcasterAt = Date.now();
  if (typeof body.hasAudio === 'boolean') room.hasAudio = body.hasAudio;
  if (typeof body.hasMic === 'boolean') room.hasMic = body.hasMic;
  if (body.resolution !== undefined) room.resolution = sanitizeResolution(body.resolution);
  if (body.fps !== undefined) room.fps = sanitizeFps(body.fps);
  if (body.optimization !== undefined) room.optimization = sanitizeOptimization(body.optimization);
  if (body.codec !== undefined) room.codec = sanitizeCodec(body.codec);
  if (body.surface !== undefined) room.surface = sanitizeSurface(body.surface);
  if (body.bitrateMode !== undefined) room.bitrateMode = sanitizeBitrateMode(body.bitrateMode);
  if (body.bitrateKbps !== undefined) room.bitrateKbps = sanitizeBitrateKbps(body.bitrateKbps);
  if (body.title !== undefined) room.title = sanitizeShortText(body.title, 80);

  const metaFrame = encodeFrame(FRAME_META, buildRoomMetaPayload(room));
  for (const viewer of Array.from(room.viewers.values())) {
    if (!viewer.needsInit && !safeWrite(viewer, metaFrame)) {
      removeRelayViewer(room, viewer.id);
    }
  }

  const viewers = getUniqueViewerList(room);
  res.json({ ok: true, activeViewers: viewers.length, viewers });
});

// Broadcaster uploads raw WebM media chunks continuously while live (hot stream ready for instant viewing)
app.post(
  '/api/relay/:roomId/chunk',
  express.raw({ type: 'application/octet-stream', limit: '4mb' }),
  async (req, res) => {
    const roomId = String(req.params.roomId ?? '');
    const sessionId = String(req.headers['x-session-id'] ?? '');
    const epochRaw = Number(req.headers['x-epoch'] ?? '0');
    const isInit = String(req.headers['x-is-init'] ?? '0') === '1';
    const hasAudio = String(req.headers['x-has-audio'] ?? '1') === '1';
    const hasMicHeader = req.headers['x-has-mic'];
    const mimeRaw = String(req.headers['x-mime-type'] ?? 'video/webm;codecs=vp8,opus').trim();

    if (!VALID_ROOMS.has(roomId) || !SESSION_ID_RE.test(sessionId)) {
      res.status(400).json({ error: 'Parâmetros inválidos.' });
      return;
    }
    if (!Number.isInteger(epochRaw) || epochRaw < 1 || epochRaw > 1000000) {
      res.status(400).json({ error: 'Epoch inválido.' });
      return;
    }
    if (!MIME_TYPE_RE.test(mimeRaw) || mimeRaw.length > 100) {
      res.status(400).json({ error: 'Formato de mídia não suportado.' });
      return;
    }
    const chunk = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (chunk.length === 0) {
      res.status(400).json({ error: 'Bloco de vídeo vazio.' });
      return;
    }

    const user = await verifyApprovedUser(req, res);
    if (!user) return;
    const allowed = await isActiveRoomBroadcaster(roomId, sessionId, user);
    if (!allowed) {
      res.status(403).json({ error: 'Apenas o transmissor ativo pode enviar vídeo para esta sala.' });
      return;
    }

    const now = Date.now();
    const room = getOrCreateRoom(roomId, sessionId);
    room.broadcasterUid = user.uid;
    room.lastBroadcasterAt = now;
    room.mimeType = mimeRaw;
    room.hasAudio = hasAudio;
    if (hasMicHeader !== undefined) {
      room.hasMic = String(hasMicHeader) === '1';
    }
    if (req.headers['x-resolution'] !== undefined) {
      room.resolution = sanitizeResolution(req.headers['x-resolution']);
    }
    if (req.headers['x-fps'] !== undefined) {
      room.fps = sanitizeFps(req.headers['x-fps']);
    }
    if (req.headers['x-optimization'] !== undefined) {
      room.optimization = sanitizeOptimization(req.headers['x-optimization']);
    }
    if (req.headers['x-codec'] !== undefined) {
      room.codec = sanitizeCodec(req.headers['x-codec']);
    }
    if (req.headers['x-surface'] !== undefined) {
      room.surface = sanitizeSurface(req.headers['x-surface']);
    }
    if (req.headers['x-bitrate-mode'] !== undefined) {
      room.bitrateMode = sanitizeBitrateMode(req.headers['x-bitrate-mode']);
    }
    if (req.headers['x-bitrate-kbps'] !== undefined) {
      room.bitrateKbps = sanitizeBitrateKbps(req.headers['x-bitrate-kbps']);
    }
    if (req.headers['x-title'] !== undefined) {
      room.title = safeDecodeHeader(req.headers['x-title'], 80);
    }

    // Track real measured bitrate over rolling 2s window
    room.rateWindowBytes += chunk.length;
    const elapsedMs = now - room.rateWindowStartAt;
    if (elapsedMs >= 2000) {
      room.measuredBitrateKbps = Math.round((room.rateWindowBytes * 8) / elapsedMs);
      room.rateWindowBytes = 0;
      room.rateWindowStartAt = now;
    }

    if (isInit) {
      room.currentEpoch = epochRaw;
      room.initChunk = chunk;
      room.needsReset = false;
      const metaPayload = buildRoomMetaPayload(room);
      const resetFrame = encodeFrame(FRAME_RESET, metaPayload);
      const metaFrame = encodeFrame(FRAME_META, metaPayload);
      const initFrame = encodeFrame(FRAME_CHUNK, chunk);

      for (const viewer of Array.from(room.viewers.values())) {
        const ok = viewer.needsInit
          ? safeWrite(viewer, metaFrame) && safeWrite(viewer, initFrame)
          : safeWrite(viewer, resetFrame) && safeWrite(viewer, initFrame);
        if (ok) {
          viewer.needsInit = false;
          viewer.joinedEpoch = room.currentEpoch;
        } else {
          removeRelayViewer(room, viewer.id);
        }
      }
    } else if (epochRaw === room.currentEpoch) {
      const chunkFrame = encodeFrame(FRAME_CHUNK, chunk);
      for (const viewer of Array.from(room.viewers.values())) {
        if (viewer.needsInit) continue;
        if (viewer.joinedEpoch !== room.currentEpoch) continue;
        if (!safeWrite(viewer, chunkFrame)) {
          removeRelayViewer(room, viewer.id);
        }
      }
    }

    const viewers = getUniqueViewerList(room);
    res.json({
      activeViewers: viewers.length,
      needsReset: room.needsReset,
      currentEpoch: room.currentEpoch,
      measuredBitrateKbps: room.measuredBitrateKbps,
      viewers,
    });
  }
);

// Broadcaster stops relay cleanly when ending transmission
app.post('/api/relay/:roomId/stop', async (req, res) => {
  const roomId = String(req.params.roomId ?? '');
  const sessionId = String(req.headers['x-session-id'] ?? '');
  if (!VALID_ROOMS.has(roomId) || !SESSION_ID_RE.test(sessionId)) {
    res.status(400).json({ error: 'Parâmetros inválidos.' });
    return;
  }
  const user = await verifyApprovedUser(req, res);
  if (!user) return;
  const room = relayRooms.get(roomId);
  if (room && room.sessionId === sessionId && (room.broadcasterUid === user.uid || user.isAdmin)) {
    endRelayRoom(roomId);
  }
  res.json({ ok: true });
});

// Viewer connects to authenticated HTTPS central media stream (works across any CGNAT/firewall)
app.get('/api/relay/:roomId/stream', async (req, res) => {
  const roomId = String(req.params.roomId ?? '');
  const sessionId = String(req.query.sessionId ?? '');
  const viewerName = sanitizeShortText(req.query.name, 40) || 'Membro';
  if (!VALID_ROOMS.has(roomId) || !SESSION_ID_RE.test(sessionId)) {
    res.status(400).json({ error: 'Parâmetros inválidos.' });
    return;
  }

  const user = await verifyApprovedUser(req, res);
  if (!user) return;

  const roomDoc = await fetchFirestoreDocAsUser(
    `streamingRooms/${encodeURIComponent(roomId)}`,
    user.idToken
  );
  const isLive = Boolean(roomDoc?.fields?.isLive?.booleanValue);
  const roomSessionId = String(roomDoc?.fields?.sessionId?.stringValue ?? '');
  const broadcasterUid = String(roomDoc?.fields?.broadcasterUid?.stringValue ?? '');

  if (!isLive || roomSessionId !== sessionId) {
    res.status(404).json({ error: 'Transmissão não encontrada ou já encerrada.' });
    return;
  }

  const room = getOrCreateRoom(roomId, sessionId);
  room.broadcasterUid = broadcasterUid;
  room.lastViewerAt = Date.now();
  if (room.viewers.size === 0) {
    room.lastBroadcasterAt = Date.now();
  }

  if (room.viewers.size >= MAX_VIEWERS_PER_ROOM) {
    res.status(429).json({ error: 'Limite de espectadores simultâneos atingido.' });
    return;
  }

  res.status(200);
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  const viewerId = `${user.uid}_${crypto.randomUUID()}`;
  const pingTimer = setInterval(() => {
    const target = room.viewers.get(viewerId);
    if (!target || target.closed) {
      clearInterval(pingTimer);
      return;
    }
    if (!safeWrite(target, encodeFrame(FRAME_PING, Buffer.alloc(0)))) {
      removeRelayViewer(room, viewerId);
    }
  }, FRAME_KEEPALIVE_MS);

  const viewer: RelayViewer = {
    id: viewerId,
    uid: user.uid,
    name: viewerName,
    res,
    needsInit: true,
    joinedEpoch: 0,
    closed: false,
    pingTimer,
  };

  room.viewers.set(viewerId, viewer);
  // Request a fresh EBML init segment + keyframe so late joiners start playing cleanly and quickly
  room.needsReset = true;

  // Send immediate keepalive so client reader knows stream is open and waiting for next init keyframe
  safeWrite(viewer, encodeFrame(FRAME_PING, Buffer.alloc(0)));

  req.on('close', () => {
    removeRelayViewer(room, viewerId);
  });
});

async function startServer(): Promise<void> {
  const isProduction = process.env.NODE_ENV === 'production';
  const port = Number(process.env.PORT ?? '3000') || 3000;

  if (!isProduction) {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get(/^(?!\/api(?:\/|$)).*/, (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`Guilda Durin server running on http://0.0.0.0:${port}`);
  });
}

void startServer();
