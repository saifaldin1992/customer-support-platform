// Instagram and Messenger through Meta's Messenger Platform. Rules and shapes from Meta's documentation as read in December 2026:
// developers.facebook.com/documentation/business-messaging (messenger-platform/send-messages, policy, webhooks/webhook-events, discovery/m-me-links;
// instagram-messaging/features/send-message, user-profile, ig-me-links, webhooks).
// On both, the customer writes first and an answer is free for 24 hours. There are no approved texts to send after that, so the store waits or writes by hand.
//   accountRef   the id that Meta's webhook names: the Page for Messenger, the professional account for Instagram
//   businessRef  the Facebook Page that sends. For Instagram it is the Page linked to the account
import { graph, challenged, signed } from './meta.js';

const LATER = new Set([1, 2, 4, 17, 32, 341, 613, 1200]);
const ACCOUNT = new Set([0, 3, 10, 102, 190, 200, 368]);
const PERSON = new Set([551, 1545041, 2018001, 2018108, 2018278]); // about this customer or this moment, whatever the main code says
export const kindOf = (code, subcode) => (PERSON.has(code) || PERSON.has(subcode) ? 'no' : LATER.has(code) ? 'later' : ACCOUNT.has(code) ? 'account' : 'no');
const PICTURE_HOSTS = /(^|\.)(fbsbx\.com|fbcdn\.net|cdninstagram\.com)$/;

export function metaPage(app, env, fetchFn = fetch) {
  const call = graph(fetchFn, env.META_API_VERSION, kindOf, (code, sub) => (PERSON.has(sub) ? sub : code));
  const instagram = app === 'instagram';
  const contents = (m) => { // one event a picture, since a message may carry several
    const files = m.attachments || []; const pictures = files.filter((f) => f.type === 'image' && f.payload?.url && !f.payload.sticker_id);
    const list = pictures.map((f) => ({ kind: 'picture', text: '', mediaRef: f.payload.url }));
    if (m.text) { if (list.length === 1) list[0].text = m.text; else list.unshift({ kind: 'text', text: m.text }); }
    if (!list.length) list.push({ kind: 'other', text: '', original: String(files[0]?.type || (m.is_unsupported ? 'unsupported' : 'unknown')).slice(0, 50) });
    return list.map((x, i) => ({ ...x, id: i ? `${m.mid}#${i}` : m.mid }));
  };
  return {
    id: instagram ? 'instagram_page' : 'messenger_page', app, replyHours: 24, needsBusiness: instagram, countsCost: false,
    problems: ['META_APP_SECRET', 'META_VERIFY_TOKEN'].filter((n) => !env[n]),
    tooLong: (text) => (instagram ? Buffer.byteLength(text) > 1000 : text.length > 2000),

    async send({ token, accountRef, businessRef }, m) {
      const data = await call(token, `${businessRef || accountRef}/messages`, { recipient: { id: m.userRef }, ...(!instagram && { messaging_type: 'RESPONSE' }), message: { text: m.text } });
      return data.error ? data : { id: data.message_id || null };
    },
    challenge: challenged(env.META_VERIFY_TOKEN), authentic: signed(env.META_APP_SECRET),

    parse(body) {
      if (body?.object !== (instagram ? 'instagram' : 'page')) return [];
      const out = [];
      for (const entry of body.entry || []) for (const e of entry.messaging || []) {
        const at = new Date(Number(e.timestamp) || Number(entry.time) || Date.now()); const m = e.message;
        const [accountRef, userRef] = m?.is_echo ? [String(e.sender?.id || ''), String(e.recipient?.id || '')] : [String(e.recipient?.id || entry.id || ''), String(e.sender?.id || '')];
        if (!userRef || !accountRef || userRef === accountRef) continue;
        const about = { accountRef, userRef, at };
        if (m?.is_deleted) out.push({ type: 'deleted', ...about, id: m.mid });
        else if (m?.mid) for (const c of contents(m)) out.push({ type: m.is_echo ? 'echo' : 'message', ...about, address: null, name: null, ref: m.referral?.ref || null, ...c });
        else if (e.postback) out.push({ type: 'message', ...about, address: null, name: null, ref: e.postback.referral?.ref || null, kind: 'text', text: e.postback.title || '…', id: e.postback.mid || `postback:${userRef}:${e.timestamp}` });
        else if (e.referral) out.push({ type: 'opened', ...about, ref: e.referral.ref || null });
        else if (e.delivery) for (const id of e.delivery.mids || []) out.push({ type: 'status', accountRef, id, status: 'delivered', at });
        else if (e.read) out.push({ type: 'seen', ...about, id: e.read.mid || null, until: e.read.watermark ? new Date(Number(e.read.watermark)) : null });
      }
      return out;
    },
    // The address of a picture comes inside a signed call, and is still only followed to Meta's own file servers. No token goes with it.
    async media(channel, ref) {
      let host; try { host = new URL(ref); } catch { return { error: { kind: 'no', code: 'MEDIA_HOST' } }; }
      if (host.protocol !== 'https:' || !PICTURE_HOSTS.test(host.hostname)) return { error: { kind: 'no', code: 'MEDIA_HOST' } };
      const res = await fetchFn(ref, { redirect: 'error', signal: AbortSignal.timeout(20000) });
      if (!res.ok) return { error: { kind: res.status >= 500 ? 'later' : 'no', code: `HTTP_${res.status}` } };
      const limit = 8 * 1024 * 1024; if (Number(res.headers.get('content-length')) > limit) { await res.body?.cancel(); return { error: { kind: 'no', code: 'MEDIA_SIZE' } }; }
      const parts = []; let size = 0; for await (const part of res.body) { size += part.length; if (size > limit) return { error: { kind: 'no', code: 'MEDIA_SIZE' } }; parts.push(part); }
      return { bytes: Buffer.concat(parts) };
    },
    // A message here comes with no name, so the service asks once. Meta allows it after the customer has written.
    async profile({ token }, userRef) {
      const data = await call(token, `${encodeURIComponent(userRef)}?fields=${instagram ? 'name,username' : 'first_name,last_name'}`);
      if (data.error) return data;
      return instagram ? { name: data.name || data.username || null, address: data.username || null } : { name: [data.first_name, data.last_name].filter(Boolean).join(' ') || null, address: null };
    },
  };
}
