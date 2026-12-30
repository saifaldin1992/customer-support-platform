// Staff token: a JWT (HS256). It says who the person is and in which tenant. It never says their role:
// the role is read from the database on every request, so removing someone takes effect at once.
// Customer token: tenant.conversation.expiry.signature, opens one conversation only.
import crypto from 'node:crypto';
import { fail } from './errors.js';

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const hmac = (data, secret) => crypto.createHmac('sha256', secret).update(data).digest('base64url');
export function sameSecret(a, b) {
  // Hash both first, so strings of different lengths compare safely too.
  const h = (s) => crypto.createHash('sha256').update(String(s)).digest();
  return crypto.timingSafeEqual(h(a), h(b));
}
// What the service sends to the platform is signed over the time and the exact text, so the platform can check who sent it.
export const signWebhook = (secret, timestamp, body) => crypto.createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
const now = () => Math.floor(Date.now() / 1000);

export function signStaffToken({ userId, tenantId }, secret, ttlSec) {
  const data = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ iss: 'support', sub: userId, tenant_id: tenantId, iat: now(), exp: now() + ttlSec })}`;
  return `${data}.${hmac(data, secret)}`;
}
export function verifyStaffToken(token, secret) {
  if (!token) fail(401, 'MISSING_TOKEN');
  const [h, b, sig, extra] = token.split('.');
  if (!h || !b || !sig || extra !== undefined || !sameSecret(sig, hmac(`${h}.${b}`, secret))) fail(401, 'INVALID_TOKEN');
  let header, claims;
  try { header = JSON.parse(Buffer.from(h, 'base64url')); claims = JSON.parse(Buffer.from(b, 'base64url')); } catch { fail(401, 'INVALID_TOKEN'); }
  if (header.alg !== 'HS256' || claims.iss !== 'support' || !claims.sub || !claims.tenant_id) fail(401, 'INVALID_TOKEN');
  if (!(claims.exp > now())) fail(401, 'TOKEN_EXPIRED');
  return { userId: claims.sub, tenantId: claims.tenant_id };
}

export function signCustomerToken({ tenantId, conversationId }, secret, ttlSec) {
  const data = `${tenantId}.${conversationId}.${now() + ttlSec}`;
  return `${data}.${hmac(data, secret)}`;
}
export function verifyCustomerToken(token, secret) {
  if (!token) fail(401, 'MISSING_CUSTOMER_TOKEN');
  const [tenantId, conversationId, exp, sig, extra] = String(token).split('.');
  if (!sig || extra !== undefined || !sameSecret(sig, hmac(`${tenantId}.${conversationId}.${exp}`, secret))) fail(401, 'INVALID_CUSTOMER_TOKEN');
  if (!(Number(exp) > now())) fail(401, 'CUSTOMER_TOKEN_EXPIRED');
  return { tenantId, conversationId };
}
