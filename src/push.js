// Web Push without a library: a signed introduction (VAPID, RFC 8292) and a payload only the device can read (RFC 8291).
import crypto from 'node:crypto';

const b64 = (b) => Buffer.from(b).toString('base64url');
const raw = (s) => Buffer.from(String(s), 'base64url');
// Only the notification services of the browsers themselves. The address comes from a caller, so without this list
// anyone signed in could make the server send requests to an address of their choice.
const SERVICES = ['fcm.googleapis.com', 'updates.push.services.mozilla.com', '.push.services.mozilla.com', '.push.apple.com', '.notify.windows.com'];
export function isPushEndpoint(value) {
  let u; try { u = new URL(value); } catch { return false; }
  return u.protocol === 'https:' && !u.port && !u.username && !u.password && SERVICES.some((s) => (s.startsWith('.') ? u.hostname.endsWith(s) : u.hostname === s));
}
export const isDeviceKey = (p256dh, auth) => {
  const [p, a] = [raw(p256dh), raw(auth)]; if (p.length !== 65 || p[0] !== 4 || a.length !== 16) return false;
  try { const e = crypto.createECDH('prime256v1'); e.generateKeys(); e.computeSecret(p); return true; } catch { return false; } // refuses a point off the curve
};
export function newPushKeys() { const e = crypto.createECDH('prime256v1'); e.generateKeys(); return { publicKey: b64(e.getPublicKey()), privateKey: b64(e.getPrivateKey()) }; }
export function keysMatch({ publicKey, privateKey }) {
  try { const e = crypto.createECDH('prime256v1'); e.setPrivateKey(raw(privateKey)); return b64(e.getPublicKey()) === publicKey; } catch { return false; }
}

export function encrypt(text, device, { salt = crypto.randomBytes(16), secret } = {}) { // both are chosen fresh; only the test gives them
  const sender = crypto.createECDH('prime256v1');
  if (secret) sender.setPrivateKey(raw(secret)); else sender.generateKeys();
  const mine = sender.getPublicKey();
  const theirs = raw(device.p256dh);
  const hkdf = (key, s, info, n) => Buffer.from(crypto.hkdfSync('sha256', key, s, info, n));
  const key = hkdf(sender.computeSecret(theirs), raw(device.auth), Buffer.concat([Buffer.from('WebPush: info\0'), theirs, mine]), 32);
  const cipher = crypto.createCipheriv('aes-128-gcm', hkdf(key, salt, 'Content-Encoding: aes128gcm\0', 16), hkdf(key, salt, 'Content-Encoding: nonce\0', 12));
  const size = Buffer.alloc(5); size.writeUInt32BE(4096); size[4] = mine.length;
  return Buffer.concat([salt, size, mine, cipher.update(Buffer.from(text)), cipher.update(Buffer.from([2])), cipher.final(), cipher.getAuthTag()]);
}

function introduce(endpoint, { publicKey, privateKey, subject }) {
  const p = raw(publicKey);
  const key = crypto.createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', d: privateKey, x: b64(p.subarray(1, 33)), y: b64(p.subarray(33)) } });
  const part = (o) => b64(JSON.stringify(o));
  const data = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 43200, sub: subject })}`;
  return `vapid t=${data}.${b64(crypto.sign('sha256', Buffer.from(data), { key, dsaEncoding: 'ieee-p1363' }))}, k=${publicKey}`;
}

// 'sent', 'gone' (the device withdrew, forget it) or 'later'
export async function sendPush(device, payload, keys, topic, fetchFn = fetch) {
  try {
    const res = await fetchFn(device.endpoint, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000), body: encrypt(JSON.stringify(payload), device),
      headers: { authorization: introduce(device.endpoint, keys), 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: '86400', urgency: 'high', ...(topic && { topic }) } });
    await res.body?.cancel();
    if (res.ok) return 'sent';
    return res.status === 404 || res.status === 410 ? 'gone' : 'later';
  } catch { return 'later'; }
}
