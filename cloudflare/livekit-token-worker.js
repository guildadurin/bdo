/**
 * Cloudflare Worker gratuito para emitir tokens LiveKit Cloud com segurança.
 * Deploy: Workers & Pages -> Create Worker -> Cole este código ->
 * Settings -> Variables and Secrets (adicione como Secret):
 *   - LIVEKIT_URL        (ex.: wss://seu-projeto.livekit.cloud)
 *   - LIVEKIT_API_KEY    (chave pública do projeto LiveKit)
 *   - LIVEKIT_API_SECRET (chave secreta do projeto LiveKit)
 *   - FIREBASE_PROJECT_ID (encoded-wares-j3zd3)
 *   - ALLOWED_ORIGINS    (ex.: https://seu-site.pages.dev,https://bdo.seu-subdominio.workers.dev)
 */

const JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

let cachedKeys = [];
let keysExpiresAt = 0;

function b64UrlEncodeBytes(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function b64UrlEncodeStr(str) {
  return b64UrlEncodeBytes(new TextEncoder().encode(str));
}

function b64UrlDecodeBytes(str) {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/');
  const pad = '='.repeat((4 - (padded.length % 4)) % 4);
  const bin = atob(padded + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

function buildCorsHeaders(origin, allowedRaw) {
  const allowed = String(allowedRaw || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const headers = {
    'Cache-Control': 'no-store',
    Vary: 'Origin',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  };
  if (origin && allowed.includes(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  return headers;
}

async function getGoogleJwks() {
  if (cachedKeys.length > 0 && Date.now() < keysExpiresAt) return cachedKeys;
  const res = await fetch(JWKS_URL);
  if (!res.ok) throw new Error('Falha ao buscar JWKS do Firebase.');
  const json = await res.json();
  cachedKeys = Array.isArray(json.keys) ? json.keys : [];
  keysExpiresAt = Date.now() + 3600 * 1000;
  return cachedKeys;
}

async function verifyFirebaseIdToken(token, projectId) {
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('Token inválido.');
  const [hB64, pB64, sB64] = parts;
  const header = JSON.parse(new TextDecoder().decode(b64UrlDecodeBytes(hB64)));
  if (header.alg !== 'RS256' || !header.kid) throw new Error('Cabeçalho JWT inválido.');

  const keys = await getGoogleJwks();
  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) throw new Error('Chave pública não encontrada.');

  const cryptoKey = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  );
  const ok = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    b64UrlDecodeBytes(sB64),
    new TextEncoder().encode(`${hB64}.${pB64}`)
  );
  if (!ok) throw new Error('Assinatura inválida.');

  const payload = JSON.parse(new TextDecoder().decode(b64UrlDecodeBytes(pB64)));
  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.aud !== projectId) throw new Error('Projeto inválido.');
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
    throw new Error('Issuer inválido.');
  }
  if (!payload.sub || payload.email_verified !== true) {
    throw new Error('Usuário não verificado.');
  }
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new Error('Sessão expirada.');
  }
  return payload;
}

async function signLiveKitJwt({ apiKey, apiSecret, identity, name, room }) {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = { alg: 'HS256', typ: 'JWT' };
  const payload = {
    iss: apiKey,
    sub: identity,
    name,
    nbf: nowSec - 5,
    exp: nowSec + 7200,
    video: {
      roomJoin: true,
      room,
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
    },
  };
  const input = `${b64UrlEncodeStr(JSON.stringify(header))}.${b64UrlEncodeStr(
    JSON.stringify(payload)
  )}`;
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(apiSecret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(input))
  );
  return `${input}.${b64UrlEncodeBytes(sig)}`;
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const cors = buildCorsHeaders(origin, env.ALLOWED_ORIGINS);
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }

    const lkUrl = String(env.LIVEKIT_URL || '').trim().replace(/\/$/, '');
    const apiKey = String(env.LIVEKIT_API_KEY || '').trim();
    const apiSecret = String(env.LIVEKIT_API_SECRET || '').trim();
    const projectId = String(env.FIREBASE_PROJECT_ID || 'encoded-wares-j3zd3').trim();
    const configured = /^wss:\/\//i.test(lkUrl) && Boolean(apiKey && apiSecret);

    if (request.method === 'GET' && url.pathname.endsWith('/status')) {
      return new Response(JSON.stringify({ configured, provider: 'livekit' }), {
        status: 200,
        headers: { ...cors, 'Content-Type': 'application/json' },
      });
    }

    if (request.method !== 'POST') {
      return new Response(JSON.stringify({ error: 'Use POST.' }), {
        status: 405,
        headers: { ...cors, 'Content-Type': 'application/json' },
      });
    }

    if (!configured) {
      return new Response(
        JSON.stringify({ error: 'Configure LIVEKIT_URL, LIVEKIT_API_KEY e LIVEKIT_API_SECRET nos Secrets do Worker.' }),
        { status: 503, headers: { ...cors, 'Content-Type': 'application/json' } }
      );
    }

    const auth = request.headers.get('Authorization') || '';
    if (!auth.startsWith('Bearer ')) {
      return new Response(JSON.stringify({ error: 'Autenticação necessária.' }), {
        status: 401,
        headers: { ...cors, 'Content-Type': 'application/json' },
      });
    }

    let verified;
    try {
      verified = await verifyFirebaseIdToken(auth.slice(7).trim(), projectId);
    } catch (err) {
      return new Response(JSON.stringify({ error: err.message || 'Token inválido.' }), {
        status: 401,
        headers: { ...cors, 'Content-Type': 'application/json' },
      });
    }

    let body = {};
    try {
      body = await request.json();
    } catch {
      return new Response(JSON.stringify({ error: 'JSON inválido.' }), {
        status: 400,
        headers: { ...cors, 'Content-Type': 'application/json' },
      });
    }

    const roomId = typeof body.roomId === 'string' ? body.roomId.trim() : '';
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(roomId)) {
      return new Response(JSON.stringify({ error: 'roomId inválido.' }), {
        status: 400,
        headers: { ...cors, 'Content-Type': 'application/json' },
      });
    }
    const displayName = String(body.displayName || verified.name || 'Aventureiro').slice(0, 40);

    const token = await signLiveKitJwt({
      apiKey,
      apiSecret,
      identity: verified.sub,
      name: displayName,
      room: roomId,
    });

    return new Response(
      JSON.stringify({ token, url: lkUrl, roomId, identity: verified.sub }),
      { status: 200, headers: { ...cors, 'Content-Type': 'application/json' } }
    );
  },
};
