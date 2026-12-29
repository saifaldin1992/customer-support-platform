// Keeps access tokens unreadable in the database and its backups. The key lives in the environment (CHANNEL_SECRET).
import crypto from 'node:crypto';
const keyOf = (secret) => crypto.createHash('sha256').update(`channel-token:${secret}`).digest();
export function seal(text, secret) {
  const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', keyOf(secret), iv);
  return Buffer.concat([iv, c.update(text, 'utf8'), c.final(), c.getAuthTag()]).toString('base64url');
}
export function unseal(sealed, secret) {
  const b = Buffer.from(sealed, 'base64url'); const d = crypto.createDecipheriv('aes-256-gcm', keyOf(secret), b.subarray(0, 12)); d.setAuthTag(b.subarray(-16));
  return Buffer.concat([d.update(b.subarray(12, -16)), d.final()]).toString('utf8');
}
