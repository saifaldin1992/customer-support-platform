// WhatsApp through Meta's Cloud API. Rules and shapes from Meta's documentation as read in December 2026:
// developers.facebook.com/documentation/business-messaging/whatsapp (messages/send-messages, templates/overview,
// webhooks/reference/messages, webhooks/create-webhook-endpoint, support/error-codes, business-scoped-user-ids).
import crypto from 'node:crypto';
import { sameSecret } from '../auth.js';

// Only answers that will not change by waiting stop a message or an account. Anything unlisted is a refusal of that message.
const LATER = new Set([2, 4, 80007, 130429, 131000, 131016, 131056, 131057]);
const ACCOUNT = new Set([0, 3, 10, 190, 200, 368, 131005, 131031, 131042, 131045, 131048, 133010]);
export const kindOf = (code) => (LATER.has(code) ? 'later' : ACCOUNT.has(code) ? 'account' : 'no');

export function whatsappCloud(env, fetchFn = fetch) {
  const root = `https://graph.facebook.com/${env.WHATSAPP_API_VERSION || 'v26.0'}`;
  const call = async (token, path, body) => {
    const res = await fetchFn(`${root}/${path}`, { method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(20000), body: body && JSON.stringify(body),
      headers: { authorization: `Bearer ${token}`, ...(body && { 'content-type': 'application/json' }) } });
    const data = await res.json().catch(() => null);
    if (res.ok && data) return data;
    if (data?.error) return { error: { kind: kindOf(Number(data.error.code)), code: String(data.error.code) } };
    if (res.status === 429) return { error: { kind: 'later', code: 'HTTP_429' } };
    throw new Error(`HTTP ${res.status}`); // no word from Meta itself: we cannot know
  };
  const inbound = (m) => {
    const said = { text: m.text?.body, button: m.button?.text, interactive: m.interactive?.button_reply?.title || m.interactive?.list_reply?.title }[m.type];
    if (m.type === 'image') return { kind: 'picture', text: m.image?.caption || '', mediaRef: m.image?.id };
    return said ? { kind: 'text', text: said } : { kind: 'other', text: '', original: m.type };
  };
  return {
    id: 'whatsapp_cloud', app: 'whatsapp', replyHours: 24, language: 'ar',
    problems: ['WHATSAPP_APP_SECRET', 'WHATSAPP_VERIFY_TOKEN'].filter((n) => !env[n]),

    async send({ token, accountRef }, m) {
      const data = await call(token, `${accountRef}/messages`, {
        messaging_product: 'whatsapp', recipient_type: 'individual',
        ...(m.address ? { to: `+${m.address}` } : { recipient: m.userRef }),
        biz_opaque_callback_data: m.id, // comes back with every status, so a message is found even if the answer to this call was lost
        ...(m.template ? { type: 'template', template: { name: m.template.name, language: { code: m.template.language },
          ...(m.template.values.length && { components: [{ type: 'body', parameters: m.template.values.map(([name, text]) => ({ type: 'text', parameter_name: name, text })) }] }) } }
          : { type: 'text', text: { preview_url: false, body: m.text } }),
      });
      return data.error ? data : { id: data.messages?.[0]?.id || null };
    },
    async submitTemplate({ token, businessRef }, t) {
      const data = await call(token, `${businessRef}/message_templates`, { name: t.name, language: t.language, category: 'UTILITY', parameter_format: 'NAMED',
        components: [{ type: 'BODY', text: t.body, ...(t.examples.length && { example: { body_text_named_params: t.examples.map(([param_name, example]) => ({ param_name, example })) } }) }] });
      return data.error ? data : { status: statusOf(data.status), category: String(data.category || 'UTILITY').toLowerCase() };
    },
    challenge: (q) => (q['hub.mode'] === 'subscribe' && env.WHATSAPP_VERIFY_TOKEN && sameSecret(q['hub.verify_token'] || '', env.WHATSAPP_VERIFY_TOKEN) ? String(q['hub.challenge'] || '') : null),
    authentic: (raw, headers) => Boolean(env.WHATSAPP_APP_SECRET) && sameSecret(headers['x-hub-signature-256'] || '', `sha256=${crypto.createHmac('sha256', env.WHATSAPP_APP_SECRET).update(raw).digest('hex')}`),

    parse(body) {
      const out = []; const at = (s) => new Date(Number(s) * 1000);
      for (const entry of body?.entry || []) for (const { field, value: v } of entry.changes || []) {
        if (field === 'message_template_status_update') out.push({ type: 'template', businessRef: String(entry.id), name: v.message_template_name, language: String(v.message_template_language || '').replace('-', '_'), status: statusOf(v.event), reason: v.reason && v.reason !== 'NONE' ? v.reason : null, category: v.message_template_category?.toLowerCase() });
        // Before a change of category Meta sends a notice, where new_category is still the present one; the change itself carries previous_category.
        if (field === 'template_category_update' && v.previous_category) out.push({ type: 'template', businessRef: String(entry.id), name: v.message_template_name, language: String(v.message_template_language || '').replace('-', '_'), category: String(v.new_category).toLowerCase() });
        if (field !== 'messages') continue;
        const accountRef = String(v.metadata?.phone_number_id || '');
        for (const m of v.messages || []) {
          if (m.type === 'reaction' || m.type === 'system') continue; // neither is a message to answer
          const who = (v.contacts || []).find((c) => (m.from && c.wa_id === m.from) || (m.from_user_id && c.user_id === m.from_user_id)) || v.contacts?.[0];
          out.push({ type: 'message', accountRef, id: m.id, at: at(m.timestamp), address: m.from || null, userRef: m.from_user_id || null, name: who?.profile?.name || who?.profile?.username || null, ...inbound(m) });
        }
        for (const s of v.statuses || []) if (['sent', 'delivered', 'read', 'failed'].includes(s.status)) {
          const code = s.errors?.[0]?.code;
          out.push({ type: 'status', accountRef, id: s.id, ours: s.biz_opaque_callback_data || null, status: s.status, at: at(s.timestamp), ...(code !== undefined && { error: { kind: kindOf(Number(code)), code: String(code) } }),
            ...(s.pricing && { billable: s.pricing.billable === true, category: s.pricing.category || null }) });
        }
      }
      return out;
    },
    async media({ token, accountRef }, ref) {
      const info = await call(token, `${encodeURIComponent(ref)}?phone_number_id=${accountRef}`);
      if (info.error) return info;
      const host = new URL(info.url); // the token goes only to Meta's own servers
      if (host.protocol !== 'https:' || !/(^|\.)(fbsbx\.com|facebook\.com|fbcdn\.net|whatsapp\.net)$/.test(host.hostname)) return { error: { kind: 'no', code: 'MEDIA_HOST' } };
      if (Number(info.file_size) > 5 * 1024 * 1024) return { error: { kind: 'no', code: 'MEDIA_SIZE' } };
      const res = await fetchFn(info.url, { redirect: 'error', signal: AbortSignal.timeout(20000), headers: { authorization: `Bearer ${token}` } });
      if (!res.ok) return { error: { kind: 'later', code: `HTTP_${res.status}` } };
      return { bytes: Buffer.from(await res.arrayBuffer()) };
    },
  };
}
const statusOf = (s) => ({ APPROVED: 'approved', REINSTATED: 'approved', UNARCHIVED: 'approved', PENDING: 'pending', IN_APPEAL: 'pending', PAUSED: 'paused', FLAGGED: 'approved', LOCKED: 'paused', LIMIT_EXCEEDED: 'paused' }[String(s).toUpperCase()] || 'rejected');
