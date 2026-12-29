import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express from 'express';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const FIREBASE_PROJECT_ID =
  (process.env.FIREBASE_PROJECT_ID || 'encoded-wares-j3zd3').trim();
const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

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

let cachedCerts: Record<string, string> = {};
let certsExpiresAt = 0;

function base64UrlEncode(input: string | Buffer): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlDecode(input: string): Buffer {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64');
}

async function getGoogleCerts(): Promise<Record<string, string>> {
  if (Object.keys(cachedCerts).length > 0 && Date.now() < certsExpiresAt) {
    return cachedCerts;
  }
  const res = await fetch(GOOGLE_CERTS_URL);
  if (!res.ok) {
    throw new Error('Falha ao obter certificados públicos do Firebase Auth.');
  }
  const data = (await res.json()) as Record<string, string>;
  const cc = res.headers.get('cache-control') || '';
  const maxAgeMatch = cc.match(/max-age=(\d+)/i);
  const ttlSec = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) : 3600;
  cachedCerts = data;
  certsExpiresAt = Date.now() + ttlSec * 1000;
  return cachedCerts;
}

interface VerifiedFirebaseToken {
  uid: string;
  email: string;
  name: string;
}

async function verifyFirebaseIdToken(token: string): Promise<VerifiedFirebaseToken> {
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('Token inválido.');
  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(base64UrlDecode(headerB64).toString('utf8')) as {
    alg?: string;
    kid?: string;
  };
  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Algoritmo de token inválido.');
  }

  const certs = await getGoogleCerts();
  const certPem = certs[header.kid];
  if (!certPem) {
    throw new Error('Certificado do token não encontrado.');
  }

  const pubKey = crypto.createPublicKey(certPem);
  const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, 'utf8');
  const signature = base64UrlDecode(sigB64);
  const valid = crypto.verify('RSA-SHA256', signingInput, pubKey, signature);
  if (!valid) {
    throw new Error('Assinatura do token inválida.');
  }

  const payload = JSON.parse(base64UrlDecode(payloadB64).toString('utf8')) as {
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    email?: string;
    email_verified?: boolean;
    name?: string;
  };

  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.aud !== FIREBASE_PROJECT_ID) throw new Error('Audience inválida.');
  if (payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) {
    throw new Error('Issuer inválido.');
  }
  if (!payload.sub || typeof payload.sub !== 'string' || payload.sub.length > 128) {
    throw new Error('UID inválido.');
  }
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new Error('Sessão expirada.');
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 120) {
    throw new Error('Timestamp de token inválido.');
  }
  if (payload.email_verified !== true) {
    throw new Error('Conta de e-mail não verificada.');
  }

  return {
    uid: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : '',
    name: typeof payload.name === 'string' ? payload.name.slice(0, 40) : 'Aventureiro',
  };
}

function signLiveKitToken(params: {
  apiKey: string;
  apiSecret: string;
  identity: string;
  name: string;
  room: string;
  ttlSeconds?: number;
}): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = { alg: 'HS256', typ: 'JWT' };
  const payload = {
    iss: params.apiKey,
    sub: params.identity,
    name: params.name,
    nbf: nowSec - 5,
    exp: nowSec + (params.ttlSeconds ?? 7200),
    video: {
      roomJoin: true,
      room: params.room,
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
    },
  };
  const signingInput = `${base64UrlEncode(JSON.stringify(header))}.${base64UrlEncode(
    JSON.stringify(payload)
  )}`;
  const sig = crypto
    .createHmac('sha256', params.apiSecret)
    .update(signingInput)
    .digest();
  return `${signingInput}.${base64UrlEncode(sig)}`;
}

function getLiveKitServerConfig() {
  const url = (process.env.LIVEKIT_URL || '').trim().replace(/\/$/, '');
  const apiKey = (process.env.LIVEKIT_API_KEY || '').trim();
  const apiSecret = (process.env.LIVEKIT_API_SECRET || '').trim();
  const validUrl = /^wss:\/\/[a-zA-Z0-9._-]+(\:[0-9]+)?(\/.*)?$/i.test(url);
  return {
    url: validUrl ? url : '',
    apiKey,
    apiSecret,
    configured: Boolean(validUrl && apiKey && apiSecret),
  };
}

const app = express();
app.set('trust proxy', 1);
app.use('/api', express.json({ limit: '8kb' }));

app.get('/api/livekit/status', (_req, res) => {
  const cfg = getLiveKitServerConfig();
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    configured: cfg.configured,
    provider: 'livekit',
  });
});

app.post('/api/livekit/token', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const cfg = getLiveKitServerConfig();
  if (!cfg.configured) {
    res.status(503).json({
      error:
        'LiveKit ainda não configurado no servidor (defina LIVEKIT_URL, LIVEKIT_API_KEY e LIVEKIT_API_SECRET).',
    });
    return;
  }

  const authHeader = String(req.headers.authorization || '');
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Autenticação necessária.' });
    return;
  }

  let verified: VerifiedFirebaseToken;
  try {
    verified = await verifyFirebaseIdToken(authHeader.slice(7).trim());
  } catch (err) {
    res.status(401).json({
      error: err instanceof Error ? err.message : 'Token de login inválido.',
    });
    return;
  }

  const body = (req.body || {}) as { roomId?: unknown; displayName?: unknown };
  const roomId = typeof body.roomId === 'string' ? body.roomId.trim() : '';
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(roomId)) {
    res.status(400).json({ error: 'ID de sala inválido.' });
    return;
  }

  const displayNameRaw =
    typeof body.displayName === 'string' ? body.displayName.trim() : verified.name;
  const displayName = (displayNameRaw || 'Aventureiro').slice(0, 40);

  const token = signLiveKitToken({
    apiKey: cfg.apiKey,
    apiSecret: cfg.apiSecret,
    identity: verified.uid,
    name: displayName,
    room: roomId,
    ttlSeconds: 7200,
  });

  res.json({
    token,
    url: cfg.url,
    roomId,
    identity: verified.uid,
  });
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
