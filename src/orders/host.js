// Your platform answers at one address. Every question is a POST signed like a webhook, so it can check who asks.
import { signWebhook } from '../auth.js';

export default (env, secret) => {
  async function ask(action, who, more = {}) {
    const body = JSON.stringify({ action, ...who, ...more }); const ts = Math.floor(Date.now() / 1000);
    const res = await fetch(env.ORDER_DESK_URL, { method: 'POST', body, redirect: 'error', signal: AbortSignal.timeout(12000), headers: { 'content-type': 'application/json', 'x-support-timestamp': String(ts), 'x-support-signature': signWebhook(secret, ts, body) } });
    if (!res.ok) throw new Error(`order desk answered ${res.status}`);
    const text = await res.text(); if (text.length > 500000) throw new Error('order desk answered too much'); return JSON.parse(text);
  }
  return { id: 'host', options: (who) => ask('options', who), products: (who, q) => ask('products', who, { q }), create: (who, order) => ask('create', who, { order }) };
};
