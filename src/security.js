const enc = new TextEncoder();
const dec = new TextDecoder();
function bytesToB64(bytes) { let s=''; for (const byte of bytes) s += String.fromCharCode(byte); return btoa(s).replace(/\+/g,'-').replace(/\//g,'_').replace(/=/g,''); }
function b64ToBytes(s) { const v = s.replace(/-/g,'+').replace(/_/g,'/'); return Uint8Array.from(atob(v+'='.repeat((4-v.length%4)%4)), c=>c.charCodeAt(0)); }
async function hmacKey(secret) { return crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']); }
export async function hashClient(value, secret) { return bytesToB64(new Uint8Array(await crypto.subtle.sign('HMAC',await hmacKey(secret),enc.encode(value)))); }
export async function issueSession(secret) {
  const payload = `${Date.now()+12*3600_000}:${crypto.randomUUID()}`;
  const mac = await hashClient(payload,secret);
  return `${bytesToB64(enc.encode(payload))}.${mac}`;
}
export async function verifySession(cookieValue, secret) {
  const [raw,signature] = String(cookieValue||'').split('.');
  if (!raw || !signature) return false;
  try {
    const payload=dec.decode(b64ToBytes(raw));
    const end = Number(payload.split(':')[0]);
    if (!Number.isFinite(end) || end < Date.now()) return false;
    return crypto.subtle.verify('HMAC',await hmacKey(secret),b64ToBytes(signature),enc.encode(payload));
  } catch { return false; }
}
export function cookieValue(req,name='ti_session') {
  const pair = (req.headers.get('Cookie')||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(name+'='));
  return pair ? pair.slice(name.length+1) : '';
}
export function safeEqual(a,b) {
  const s1=enc.encode(String(a||'')),s2=enc.encode(String(b||''));
  let n=s1.length^s2.length; for(let i=0;i<Math.max(s1.length,s2.length);i++) n|=(s1[i]||0)^(s2[i]||0);
  return n===0;
}
async function aesKey(secret) {
  const digest = await crypto.subtle.digest('SHA-256',enc.encode(secret));
  return crypto.subtle.importKey('raw',digest,{name:'AES-GCM'},false,['encrypt','decrypt']);
}
export async function encryptToken(token,secret) {
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({name:'AES-GCM',iv},await aesKey(secret),enc.encode(token));
  return {iv:bytesToB64(iv),cipher:bytesToB64(new Uint8Array(ciphertext))};
}
export async function decryptToken(iv,cipher,secret) {
  const buf=await crypto.subtle.decrypt({name:'AES-GCM',iv:b64ToBytes(iv)},await aesKey(secret),b64ToBytes(cipher));
  return dec.decode(buf);
}
export function sameOrigin(req) {
  const origin=req.headers.get('Origin');
  return !!origin && origin === new URL(req.url).origin;
}
export const securityHeaders = {
  'X-Content-Type-Options':'nosniff',
  'X-Frame-Options':'DENY',
  'Referrer-Policy':'no-referrer',
  'Content-Security-Policy':"default-src 'self'; connect-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' https: data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
};
