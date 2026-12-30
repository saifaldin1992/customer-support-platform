// Background work: rings phones, hands events to the host platform and marks conversations whose reply is late.
// Safe to run in more than one process: rows are claimed, so two workers never take the same one at once.
import { asSystem, emit } from './db.js';
import { signWebhook } from './auth.js';
import { sendNotifications } from './modules/notifications.js';
import { createAutomatic } from './modules/automatic.js';
import { prunePictures } from './modules/pictures.js';
import { markLateComplaints } from './modules/tickets.js';
import { mailUnread } from './modules/mail.js';
import { closeIdleAssistant } from './modules/assistant.js';
import { tellOnApps } from './modules/orders.js';

const MAX_ATTEMPTS = 10;
export { signWebhook };

export async function deliverEvents(pool, config, fetchFn = fetch) {
  if (!config.webhookUrl) return 0;
  // Claiming moves the next attempt a minute ahead: if this process dies, another one picks the event up then.
  const events = await asSystem(pool, async (c) => (await c.query(
    `WITH due AS (SELECT id FROM support.outbox WHERE published_at IS NULL AND failed_at IS NULL AND next_attempt_at <= now() ORDER BY id LIMIT 20 FOR UPDATE SKIP LOCKED),
          claimed AS (UPDATE support.outbox o SET attempts = attempts + 1, next_attempt_at = now() + interval '1 minute' FROM due WHERE o.id = due.id RETURNING o.*)
     SELECT e.*, t.external_ref AS tenant_ref, a.external_ref AS assigned_ref,
       (SELECT coalesce(json_agg(u.external_ref), '[]') FROM support.conversation_participants p JOIN support.users u ON u.id = p.user_id
          WHERE p.conversation_id = c.id AND p.tenant_id = c.tenant_id) AS participant_refs
     FROM claimed e JOIN support.tenants t ON t.id = e.tenant_id
     LEFT JOIN support.conversations c ON c.id = (e.payload->>'conversationId')::uuid LEFT JOIN support.users a ON a.id = c.assigned_to ORDER BY e.id`)).rows);
  for (const e of events) {
    const body = JSON.stringify({ id: e.event_id, type: e.event_type, createdAt: e.created_at, tenantRef: e.tenant_ref, assignedToRef: e.assigned_ref, participantRefs: e.participant_refs, data: e.payload });
    const ts = Math.floor(Date.now() / 1000);
    let error = null;
    try {
      const res = await fetchFn(config.webhookUrl, { method: 'POST', body, redirect: 'error', signal: AbortSignal.timeout(10000),
        headers: { 'content-type': 'application/json', 'x-support-event-id': e.event_id, 'x-support-timestamp': String(ts), 'x-support-signature': signWebhook(config.webhookSecret, ts, body) } });
      await res.body?.cancel();
      if (!res.ok) error = `HTTP ${res.status}`;
    } catch (err) { error = String(err?.name || err); }
    await asSystem(pool, (c) => c.query(error === null
      ? 'UPDATE support.outbox SET published_at = now(), last_error = NULL WHERE id = $1'
      : `UPDATE support.outbox SET last_error = $2, failed_at = CASE WHEN attempts >= ${MAX_ATTEMPTS} THEN now() END,
           next_attempt_at = now() + least(power(2, attempts) * 5, 3600) * interval '1 second' WHERE id = $1`, error === null ? [e.id] : [e.id, error]));
  }
  return events.length;
}

export const markLateReplies = (pool) => asSystem(pool, async (c) => {
  const { rows } = await c.query(
    `UPDATE support.conversations SET sla_breached = TRUE, updated_at = now() WHERE kind = 'customer' AND status <> 'closed' AND NOT sla_breached
       AND ((first_responded_at IS NULL AND sla_first_response_due_at < now()) OR sla_resolution_due_at < now()) RETURNING id, tenant_id`);
  for (const r of rows) await emit(c, r.tenant_id, 'conversation.late', { conversationId: r.id, kind: 'customer' });
  return rows.length;
});
export const pruneEvents = (pool) => asSystem(pool, async (c) => { await c.query("DELETE FROM support.conversation_viewers WHERE seen_at < now() - interval '1 hour'"); return (await c.query("DELETE FROM support.outbox WHERE created_at < now() - interval '30 days'")).rowCount; });

export function startWorker(pool, config, log = console) {
  const automatic = createAutomatic(pool, config);
  let stopped = false; let timer = null; let lastSlow = 0; let running = Promise.resolve();
  const tick = async () => {
    try {
      while (!stopped && (await tellOnApps(pool, automatic, log)) === 20);
      while (!stopped && config.channelSecret && (await automatic.work()) >= 20);
      while (!stopped && (await sendNotifications(pool, config)) === 20);
      while (!stopped && (await deliverEvents(pool, config)) === 20);
      if (Date.now() - lastSlow > 60000) { lastSlow = Date.now(); await markLateReplies(pool); await asSystem(pool, (c) => markLateComplaints(c, config)); await asSystem(pool, closeIdleAssistant); await mailUnread(pool, config); await pruneEvents(pool); await prunePictures(pool); }
    } catch (e) { log.error('worker:', e.message); }
    if (!stopped) timer = setTimeout(run, 2000);
  };
  const run = () => { running = tick(); };
  run();
  return async () => { stopped = true; clearTimeout(timer); await running; };
}
