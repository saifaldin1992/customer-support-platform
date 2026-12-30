// A made-up provider for trying the automatic side with no account and no cost. Nothing leaves this computer.
// Off unless PRETEND_PROVIDER=true, and config.js refuses it in production. It speaks the same shapes as the real one:
//   a message sent through it is reported delivered and read a moment later, and a text answers what it is asked to:
//   "#later" fails for a while, "#no" is refused, "#account" refuses the whole account, "#lost" breaks the connection.
// A customer can write too: POST a list like [{"accountRef":"p1","userRef":"u1","name":"Sara","text":"hi"}] to /api/hooks/pretend_instagram with your x-integration-key.
import crypto from 'node:crypto';
import { sameSecret } from '../auth.js';

export function pretend(app, env) {
  const reports = []; const tried = new Map();
  return {
    id: app === 'whatsapp' ? 'pretend' : `pretend_${app}`, app, replyHours: 24, problems: [], pretends: true, countsCost: app === 'whatsapp',
    async send({ accountRef }, m) {
      const text = m.text || ''; const n = (tried.get(m.id) || 0) + 1; tried.set(m.id, n);
      if (text.includes('#later') && n < 3) return { error: { kind: 'later', code: '130429' } };
      if (text.includes('#no')) return { error: { kind: 'no', code: '131026' } };
      if (text.includes('#account')) return { error: { kind: 'account', code: '131042' } };
      const id = `pretend.${crypto.randomUUID()}`; const now = Date.now();
      const report = (status, wait, extra = {}) => reports.push({ due: now + wait, event: { type: 'status', accountRef, id, ours: m.id, status, at: new Date(now + wait), ...extra } });
      report('sent', 0); report('delivered', 1500, app === 'whatsapp' ? { billable: Boolean(m.template), category: m.template ? 'utility' : 'service' } : {}); report('read', 4000);
      if (text.includes('#lost')) throw new Error('connection lost');
      return { id };
    },
    ...(app === 'whatsapp' && { languages: { ar: 'ar', en: 'en' }, submitTemplate: async () => ({ status: 'approved', category: 'utility' }) }),
    challenge: () => null, authentic: (raw, headers) => sameSecret(headers['x-integration-key'] || '', env.INTEGRATION_KEY || crypto.randomUUID()),
    parse: (list) => (Array.isArray(list) ? list : []).map((m) => ({ type: 'message', accountRef: String(m.accountRef), id: String(m.id || crypto.randomUUID()), at: new Date(), address: m.address || null, userRef: m.userRef || null, name: m.name || null, ref: m.ref || null, kind: 'text', text: String(m.text || '') })),
    media: async () => ({ error: { kind: 'no', code: 'NO_MEDIA' } }),
    // The worker asks for these, in place of a webhook.
    collect: () => { const ready = reports.filter((r) => r.due <= Date.now()); for (const r of ready) reports.splice(reports.indexOf(r), 1); return ready.map((r) => r.event); },
  };
}
