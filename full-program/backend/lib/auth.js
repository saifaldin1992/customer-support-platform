// Backend lib - Real JWT (HS256, no dependency) + Widget Token (HMAC)
// JWT: Authorization: Bearer <token>. Claims: sub, tenant_id, role, exp, iss.
// Widget: X-Widget-Token: <tenant_id>.<exp>.<hmac> - customer cannot set tenant/role.
import crypto from 'node:crypto';
function b64u(buf) { return Buffer.from(buf).toString('base64url'); }
function b64uDecode(s) { return Buffer.from(s, 'base64url').toString('utf8'); }
export function signJwt(payload, secret) {
  const header = b64u(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64u(JSON.stringify(payload));
  const sig = crypto.createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${sig}`;
}
export function verifyJwt(token, secret) {
  if (!token) throw new Error('MISSING_TOKEN');
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('INVALID_TOKEN_FORMAT');
  const [h, b, sig] = parts;
  const expected = crypto.createHmac('sha256', secret).update(`${h}.${b}`).digest('base64url');
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) throw new Error('INVALID_TOKEN_SIGNATURE');
  const claims = JSON.parse(b64uDecode(b));
  if (claims.exp && Date.now() / 1000 > claims.exp) throw new Error('TOKEN_EXPIRED');
  if (!claims.sub || !claims.tenant_id || !claims.role) throw new Error('TOKEN_MISSING_CLAIMS');
  return { userId: claims.sub, tenantId: claims.tenant_id, role: claims.role, scope: claims.scope || 'store' };
}
// Demo login: ONLY when ALLOW_DEMO_LOGIN=true. Issues a real signed JWT (same verify path).
export function demoLogin(body, secret) {
  if (process.env.ALLOW_DEMO_LOGIN !== 'true') throw new Error('DEMO_LOGIN_DISABLED');
  const tenantId = body.tenantId, role = body.role || 'agent';
  if (!tenantId) throw new Error('MISSING_TENANT_ID');
  if (!['owner','admin','agent','viewer'].includes(role)) throw new Error('INVALID_ROLE');
  return signJwt({ sub: body.userId || '00000000-0000-0000-0000-000000000001', tenant_id: tenantId, role, scope: body.scope || 'store', iss: 'support-platform', exp: Math.floor(Date.now()/1000) + 3600 }, secret);
}
export function signWidgetToken(tenantId, conversationId, secret, ttlSec = 3600) {
  const exp = Math.floor(Date.now()/1000) + ttlSec;
  const data = `${tenantId}.${conversationId}.${exp}`;
  const sig = crypto.createHmac('sha256', secret).update(data).digest('hex');
  return `${data}.${sig}`;
}
export function verifyWidgetToken(token, secret) {
  if (!token) throw new Error('MISSING_WIDGET_TOKEN');
  const parts = token.split('.');
  if (parts.length !== 4) throw new Error('INVALID_WIDGET_TOKEN');
  const [tenantId, conversationId, exp, sig] = parts;
  const data = `${tenantId}.${conversationId}.${exp}`;
  const expected = crypto.createHmac('sha256', secret).update(data).digest('hex');
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) throw new Error('INVALID_WIDGET_TOKEN');
  if (Date.now()/1000 > Number(exp)) throw new Error('WIDGET_TOKEN_EXPIRED');
  return { tenantId, conversationId };
}
