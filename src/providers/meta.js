// What every Meta provider shares: calling the Graph API, and proving that a webhook call is really Meta's.
import crypto from 'node:crypto';
import { sameSecret } from '../auth.js';

export const VERSION = 'v26.0';
// kindOf(code, subcode) says what an error means for us: 'later', 'account' or 'no' (src/providers/index.js).
// codeOf picks the number to show for it, since Meta sometimes puts the real reason in the second one.
export const graph = (fetchFn, version, kindOf, codeOf = (code) => code) => async (token, path, body) => {
  const res = await fetchFn(`https://graph.facebook.com/${version || VERSION}/${path}`, { method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(20000), body: body && JSON.stringify(body),
    headers: { authorization: `Bearer ${token}`, ...(body && { 'content-type': 'application/json' }) } });
  const data = await res.json().catch(() => null);
  if (res.ok && data) return data;
  if (data?.error) { const [code, sub] = [Number(data.error.code), Number(data.error.error_subcode)]; return { error: { kind: kindOf(code, sub), code: String(codeOf(code, sub)) } }; }
  if (res.status === 429) return { error: { kind: 'later', code: 'HTTP_429' } };
  throw new Error(`HTTP ${res.status}`); // no word from Meta itself: we cannot know
};
export const challenged = (verifyToken) => (q) => (q['hub.mode'] === 'subscribe' && verifyToken && sameSecret(q['hub.verify_token'] || '', verifyToken) ? String(q['hub.challenge'] || '') : null);
export const signed = (appSecret) => (raw, headers) => Boolean(appSecret) && sameSecret(headers['x-hub-signature-256'] || '', `sha256=${crypto.createHmac('sha256', appSecret).update(raw).digest('hex')}`);
