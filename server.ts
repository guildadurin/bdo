import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Minimal Vite client shim used in dev mode because HMR WebSockets are disabled
// in this environment; keeps CSS injection and React dev transforms working
// without opening failing ws://.../24678 or ws://localhost:5173 connections.
const NOOP_VITE_CLIENT = `
const sheetsMap = new Map();
let lastInsertedStyle;

export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    if (!lastInsertedStyle) {
      document.head.appendChild(style);
      setTimeout(() => {
        lastInsertedStyle = undefined;
      }, 0);
    } else {
      lastInsertedStyle.insertAdjacentElement('afterend', style);
    }
    lastInsertedStyle = style;
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}

export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style && style.parentNode) {
    style.parentNode.removeChild(style);
    sheetsMap.delete(id);
  }
}

export function injectQuery(url, queryToInject) {
  if (!url || (url[0] !== '.' && url[0] !== '/')) return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + (hash || '');
}

export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}

const BaseElement = globalThis.HTMLElement || class {};
export class ErrorOverlay extends BaseElement {}
`;

const app = express();
app.set('trust proxy', 1);

const ALLOWED_RELAY_ROOMS = new Set(['sala-1', 'sala-2', 'sala-3', 'auditorio', 'afk']);
const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const VALID_FRAME_RE = /^data:image\/(jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const MAX_RELAY_STREAMS = 24;
const MAX_FRAME_LEN = 900_000;
const RELAY_TTL_MS = 20_000;

interface RelayFrameEntry {
  roomId: string;
  broadcasterUid: string;
  sessionId: string;
  frame: string;
  width: number;
  height: number;
  seq: number;
  updatedAt: number;
  listeners: Set<express.Response>;
  pollViewers: Map<string, number>;
}

const POLL_VIEWER_TTL_MS = 7_000;
const relayStreams = new Map<string, RelayFrameEntry>();

function relayKey(roomId: string, broadcasterUid: string): string {
  return `${roomId}:${broadcasterUid}`;
}

function countActiveViewers(entry: RelayFrameEntry): number {
  const now = Date.now();
  for (const [viewerId, ts] of entry.pollViewers.entries()) {
    if (now - ts > POLL_VIEWER_TTL_MS) {
      entry.pollViewers.delete(viewerId);
    }
  }
  return entry.listeners.size + entry.pollViewers.size;
}

function sendSseEvent(res: express.Response, event: string, data: unknown): void {
  try {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  } catch {
    // Client socket already closed
  }
}

function cleanupStaleRelayStreams(): void {
  const now = Date.now();
  for (const [key, entry] of relayStreams.entries()) {
    const activeViewers = countActiveViewers(entry);
    const expired = now - entry.updatedAt > RELAY_TTL_MS;
    if (expired && activeViewers === 0) {
      relayStreams.delete(key);
    } else if (expired) {
      for (const listener of entry.listeners) {
        sendSseEvent(listener, 'stopped', { sessionId: entry.sessionId });
        try {
          listener.end();
        } catch {
          // Ignore
        }
      }
      entry.listeners.clear();
      entry.pollViewers.clear();
      relayStreams.delete(key);
    }
  }
}

const relayCleanupTimer = setInterval(cleanupStaleRelayStreams, 10_000);
relayCleanupTimer.unref();

// Public STUN servers + optional TURN servers configured via server environment variables.
app.get('/api/rtc-config', (_req, res) => {
  const iceServers: Array<{ urls: string | string[]; username?: string; credential?: string }> = [
    { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
    { urls: ['stun:stun2.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] },
  ];

  const turnUrlsRaw = (process.env.TURN_URLS ?? '').trim();
  const turnUsername = (process.env.TURN_USERNAME ?? '').trim();
  const turnCredential = (process.env.TURN_CREDENTIAL ?? '').trim();
  let hasTurn = false;

  if (turnUrlsRaw) {
    const urls = turnUrlsRaw
      .split(',')
      .map((u) => u.trim())
      .filter((u) => /^turns?:/i.test(u));
    if (urls.length > 0 && turnUsername && turnCredential) {
      iceServers.push({
        urls,
        username: turnUsername,
        credential: turnCredential,
      });
      hasTurn = true;
    }
  }

  res.setHeader('Cache-Control', 'no-store');
  res.json({ iceServers, hasTurn });
});

app.use('/api/stream-relay', express.json({ limit: '1.2mb' }));

app.post('/api/stream-relay/frame', (req, res) => {
  const body = req.body as Record<string, unknown> | undefined;
  const roomId = typeof body?.roomId === 'string' ? body.roomId.trim() : '';
  const broadcasterUid = typeof body?.broadcasterUid === 'string' ? body.broadcasterUid.trim() : '';
  const sessionId = typeof body?.sessionId === 'string' ? body.sessionId.trim() : '';
  const frame = typeof body?.frame === 'string' ? body.frame.trim() : '';
  const width = Math.min(2560, Math.max(16, Number(body?.width ?? 0) || 1280));
  const height = Math.min(1440, Math.max(16, Number(body?.height ?? 0) || 720));

  if (
    !ALLOWED_RELAY_ROOMS.has(roomId) ||
    !SAFE_ID_RE.test(broadcasterUid) ||
    !SAFE_ID_RE.test(sessionId) ||
    frame.length < 64 ||
    frame.length > MAX_FRAME_LEN ||
    !VALID_FRAME_RE.test(frame)
  ) {
    res.status(400).json({ ok: false, error: 'invalid_frame_payload' });
    return;
  }

  const key = relayKey(roomId, broadcasterUid);
  let entry = relayStreams.get(key);
  if (!entry) {
    if (relayStreams.size >= MAX_RELAY_STREAMS) {
      cleanupStaleRelayStreams();
    }
    if (relayStreams.size >= MAX_RELAY_STREAMS) {
      res.status(429).json({ ok: false, error: 'relay_capacity_reached' });
      return;
    }
    entry = {
      roomId,
      broadcasterUid,
      sessionId,
      frame,
      width,
      height,
      seq: 1,
      updatedAt: Date.now(),
      listeners: new Set(),
      pollViewers: new Map(),
    };
    relayStreams.set(key, entry);
  } else {
    if (entry.sessionId !== sessionId) {
      entry.sessionId = sessionId;
      entry.seq = 0;
    }
    entry.frame = frame;
    entry.width = width;
    entry.height = height;
    entry.seq += 1;
    entry.updatedAt = Date.now();
  }

  const payload = {
    sessionId: entry.sessionId,
    frame: entry.frame,
    width: entry.width,
    height: entry.height,
    seq: entry.seq,
    ts: entry.updatedAt,
  };

  for (const listener of entry.listeners) {
    sendSseEvent(listener, 'frame', payload);
  }

  res.json({ ok: true, relayViewers: countActiveViewers(entry), seq: entry.seq });
});

app.get('/api/stream-relay/status', (req, res) => {
  const roomId = typeof req.query.roomId === 'string' ? req.query.roomId.trim() : '';
  const broadcasterUid =
    typeof req.query.broadcasterUid === 'string' ? req.query.broadcasterUid.trim() : '';
  if (!ALLOWED_RELAY_ROOMS.has(roomId) || !SAFE_ID_RE.test(broadcasterUid)) {
    res.status(400).json({ relayViewers: 0 });
    return;
  }
  const entry = relayStreams.get(relayKey(roomId, broadcasterUid));
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    relayViewers: entry ? countActiveViewers(entry) : 0,
    active: Boolean(entry && entry.frame && Date.now() - entry.updatedAt <= RELAY_TTL_MS),
  });
});

app.get('/api/stream-relay/latest', (req, res) => {
  const roomId = typeof req.query.roomId === 'string' ? req.query.roomId.trim() : '';
  const broadcasterUid =
    typeof req.query.broadcasterUid === 'string' ? req.query.broadcasterUid.trim() : '';
  const sessionId = typeof req.query.sessionId === 'string' ? req.query.sessionId.trim() : '';
  const viewerId =
    typeof req.query.viewerId === 'string' && SAFE_ID_RE.test(req.query.viewerId.trim())
      ? req.query.viewerId.trim()
      : 'anon';
  const afterSeq = Number(req.query.afterSeq ?? 0) || 0;

  if (!ALLOWED_RELAY_ROOMS.has(roomId) || !SAFE_ID_RE.test(broadcasterUid)) {
    res.status(400).json({ ok: false });
    return;
  }

  const key = relayKey(roomId, broadcasterUid);
  let entry = relayStreams.get(key);
  if (!entry) {
    if (relayStreams.size >= MAX_RELAY_STREAMS) {
      cleanupStaleRelayStreams();
    }
    entry = {
      roomId,
      broadcasterUid,
      sessionId: sessionId || 'pending',
      frame: '',
      width: 0,
      height: 0,
      seq: 0,
      updatedAt: Date.now(),
      listeners: new Set(),
      pollViewers: new Map(),
    };
    relayStreams.set(key, entry);
  } else {
    entry.updatedAt = Math.max(entry.updatedAt, Date.now());
  }

  entry.pollViewers.set(viewerId, Date.now());
  res.setHeader('Cache-Control', 'no-store');

  if (!entry.frame || (sessionId && entry.sessionId !== sessionId && entry.sessionId !== 'pending')) {
    res.json({ ok: true, seq: entry.seq, unchanged: true, waiting: true });
    return;
  }

  if (entry.seq <= afterSeq) {
    res.json({ ok: true, seq: entry.seq, unchanged: true });
    return;
  }

  res.json({
    ok: true,
    unchanged: false,
    sessionId: entry.sessionId,
    frame: entry.frame,
    width: entry.width,
    height: entry.height,
    seq: entry.seq,
    ts: entry.updatedAt,
  });
});

app.get('/api/stream-relay/events', (req, res) => {
  const roomId = typeof req.query.roomId === 'string' ? req.query.roomId.trim() : '';
  const broadcasterUid =
    typeof req.query.broadcasterUid === 'string' ? req.query.broadcasterUid.trim() : '';
  const sessionId = typeof req.query.sessionId === 'string' ? req.query.sessionId.trim() : '';

  if (
    !ALLOWED_RELAY_ROOMS.has(roomId) ||
    !SAFE_ID_RE.test(broadcasterUid) ||
    (sessionId && !SAFE_ID_RE.test(sessionId))
  ) {
    res.status(400).end();
    return;
  }

  const key = relayKey(roomId, broadcasterUid);
  let entry = relayStreams.get(key);
  if (!entry) {
    if (relayStreams.size >= MAX_RELAY_STREAMS) {
      cleanupStaleRelayStreams();
    }
    entry = {
      roomId,
      broadcasterUid,
      sessionId: sessionId || 'pending',
      frame: '',
      width: 0,
      height: 0,
      seq: 0,
      updatedAt: Date.now(),
      listeners: new Set(),
      pollViewers: new Map(),
    };
    relayStreams.set(key, entry);
  } else {
    // Keep entry alive while a viewer is waiting for the broadcaster's first relay frame.
    entry.updatedAt = Date.now();
  }

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  entry.listeners.add(res);
  sendSseEvent(res, 'ready', { relayViewers: entry.listeners.size });

  if (entry.frame && (!sessionId || entry.sessionId === sessionId)) {
    sendSseEvent(res, 'frame', {
      sessionId: entry.sessionId,
      frame: entry.frame,
      width: entry.width,
      height: entry.height,
      seq: entry.seq,
      ts: entry.updatedAt,
    });
  }

  const keepAlive = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch {
      clearInterval(keepAlive);
    }
  }, 10_000);

  const cleanup = () => {
    clearInterval(keepAlive);
    const current = relayStreams.get(key);
    if (current) {
      current.listeners.delete(res);
      if (current.listeners.size === 0 && !current.frame) {
        relayStreams.delete(key);
      }
    }
  };

  req.on('close', cleanup);
  req.on('error', cleanup);
});

app.delete('/api/stream-relay/stop', (req, res) => {
  const roomId = typeof req.query.roomId === 'string' ? req.query.roomId.trim() : '';
  const broadcasterUid =
    typeof req.query.broadcasterUid === 'string' ? req.query.broadcasterUid.trim() : '';
  if (!ALLOWED_RELAY_ROOMS.has(roomId) || !SAFE_ID_RE.test(broadcasterUid)) {
    res.status(400).json({ ok: false });
    return;
  }
  const key = relayKey(roomId, broadcasterUid);
  const entry = relayStreams.get(key);
  if (entry) {
    for (const listener of entry.listeners) {
      sendSseEvent(listener, 'stopped', { sessionId: entry.sessionId });
      try {
        listener.end();
      } catch {
        // Ignore
      }
    }
    entry.listeners.clear();
    relayStreams.delete(key);
  }
  res.json({ ok: true });
});

async function startServer(): Promise<void> {
  const isProduction = process.env.NODE_ENV === 'production';
  const port = Number(process.env.PORT ?? '3000') || 3000;

  if (!isProduction) {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });
    app.get('/@vite/client', (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.send(NOOP_VITE_CLIENT);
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
