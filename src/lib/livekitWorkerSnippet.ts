export const CLOUDFLARE_LIVEKIT_WORKER_CODE = `const JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
let cachedKeys = [], keysExpiresAt = 0;

function b64uBytes(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/g, '');
}
function b64uStr(s) { return b64uBytes(new TextEncoder().encode(s)); }
function b64uDec(s) {
  const p = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(p + '='.repeat((4 - (p.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
function cors(origin, allowedRaw) {
  const allowed = String(allowedRaw || '').split(',').map((s) => s.trim()).filter(Boolean);
  const h = {
    'Cache-Control': 'no-store',
    Vary: 'Origin',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  };
  if (origin && allowed.includes(origin)) h['Access-Control-Allow-Origin'] = origin;
  return h;
}
async function verifyFirebase(token, projectId) {
  const [hB64, pB64, sB64] = token.split('.');
  if (!hB64 || !pB64 || !sB64) throw new Error('Token inválido.');
  const header = JSON.parse(new TextDecoder().decode(b64uDec(hB64)));
  if (header.alg !== 'RS256' || !header.kid) throw new Error('JWT inválido.');
  if (!cachedKeys.length || Date.now() >= keysExpiresAt) {
    const r = await fetch(JWKS_URL);
    const j = await r.json();
    cachedKeys = Array.isArray(j.keys) ? j.keys : [];
    keysExpiresAt = Date.now() + 3600_000;
  }
  const jwk = cachedKeys.find((k) => k.kid === header.kid);
  if (!jwk) throw new Error('Chave pública não encontrada.');
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64uDec(sB64), new TextEncoder().encode(hB64 + '.' + pB64));
  if (!ok) throw new Error('Assinatura inválida.');
  const payload = JSON.parse(new TextDecoder().decode(b64uDec(pB64)));
  const now = Math.floor(Date.now() / 1000);
  if (payload.aud !== projectId || payload.iss !== 'https://securetoken.google.com/' + projectId) throw new Error('Projeto inválido.');
  if (!payload.sub || payload.email_verified !== true || payload.exp <= now) throw new Error('Sessão inválida ou expirada.');
  return payload;
}
async function signLiveKit({ apiKey, apiSecret, identity, name, room }) {
  const now = Math.floor(Date.now() / 1000);
  const input = b64uStr(JSON.stringify({ alg: 'HS256', typ: 'JWT' })) + '.' + b64uStr(JSON.stringify({
    iss: apiKey, sub: identity, name, nbf: now - 5, exp: now + 7200,
    video: { roomJoin: true, room, canPublish: true, canSubscribe: true, canPublishData: true },
  }));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(apiSecret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(input)));
  return input + '.' + b64uBytes(sig);
}
export default {
  async fetch(request, env) {
    const h = cors(request.headers.get('Origin') || '', env.ALLOWED_ORIGINS);
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: h });
    const lkUrl = String(env.LIVEKIT_URL || '').trim().replace(/\\/$/, '');
    const apiKey = String(env.LIVEKIT_API_KEY || '').trim();
    const apiSecret = String(env.LIVEKIT_API_SECRET || '').trim();
    const projectId = String(env.FIREBASE_PROJECT_ID || 'encoded-wares-j3zd3').trim();
    const configured = /^wss:\\/\\//i.test(lkUrl) && Boolean(apiKey && apiSecret);
    if (request.method === 'GET' && url.pathname.endsWith('/status')) {
      return new Response(JSON.stringify({ configured, provider: 'livekit' }), { status: 200, headers: { ...h, 'Content-Type': 'application/json' } });
    }
    if (request.method !== 'POST') return new Response(JSON.stringify({ error: 'Use POST.' }), { status: 405, headers: { ...h, 'Content-Type': 'application/json' } });
    if (!configured) return new Response(JSON.stringify({ error: 'Secrets do LiveKit ausentes no Worker.' }), { status: 503, headers: { ...h, 'Content-Type': 'application/json' } });
    const auth = request.headers.get('Authorization') || '';
    if (!auth.startsWith('Bearer ')) return new Response(JSON.stringify({ error: 'Login obrigatório.' }), { status: 401, headers: { ...h, 'Content-Type': 'application/json' } });
    let user;
    try { user = await verifyFirebase(auth.slice(7).trim(), projectId); }
    catch (e) { return new Response(JSON.stringify({ error: e.message }), { status: 401, headers: { ...h, 'Content-Type': 'application/json' } }); }
    const body = await request.json().catch(() => ({}));
    const roomId = typeof body.roomId === 'string' ? body.roomId.trim() : '';
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(roomId)) return new Response(JSON.stringify({ error: 'roomId inválido.' }), { status: 400, headers: { ...h, 'Content-Type': 'application/json' } });
    const token = await signLiveKit({ apiKey, apiSecret, identity: user.sub, name: String(body.displayName || user.name || 'Aventureiro').slice(0, 40), room: roomId });
    return new Response(JSON.stringify({ token, url: lkUrl, roomId, identity: user.sub }), { status: 200, headers: { ...h, 'Content-Type': 'application/json' } });
  },
};`;
