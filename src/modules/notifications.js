// Phone notifications for staff: which devices asked, who should hear of what, and sending it.
// A notification never carries the text of a message: a phone shows it on a locked screen.
import { withIdentity, asSystem } from '../db.js';
import { isPushEndpoint, isDeviceKey, sendPush } from '../push.js';
import { phrase, languageOr } from '../lang/index.js';
import { orderLinkFor } from './orders.js';
import { fail } from '../errors.js';

const GRACE_SECONDS = 6; // long enough for an open inbox to mark the message as read, so it does not ring too
const MAX_ATTEMPTS = 5;

export const queuePush = (client, config, job) => (config.push ? client.query(
  `INSERT INTO support.push_jobs (tenant_id, conversation_id, sequence_number, reason, actor_id, contact_id, ticket_id, about_id, step_id, due_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, now() + ${GRACE_SECONDS} * interval '1 second')`,
  [job.tenantId, job.conversationId || null, job.seq || null, job.reason, job.actorId || null, job.contactId || null, job.ticketId || null, job.aboutId || null, job.stepId || null]) : null);

// A browser has one address. Whoever is signed in on it now is who it belongs to: the previous person stops hearing there.
export async function addDevice(pool, ctx, config, { endpoint, keys, hello }) {
  if (!config.push) fail(404, 'NOTIFICATIONS_OFF');
  if (typeof endpoint !== 'string' || endpoint.length > 2000 || !isPushEndpoint(endpoint) || !isDeviceKey(keys?.p256dh, keys?.auth)) fail(400, 'INVALID_DEVICE');
  return asSystem(pool, async (c) => {
    await c.query('DELETE FROM support.push_devices WHERE endpoint = $1', [endpoint]);
    // Ten devices each is plenty; the oldest makes room.
    await c.query('DELETE FROM support.push_devices WHERE id IN (SELECT id FROM support.push_devices WHERE tenant_id = $1 AND user_id = $2 ORDER BY created_at DESC OFFSET 9)', [ctx.tenantId, ctx.userId]);
    const { id } = (await c.query('INSERT INTO support.push_devices (tenant_id, user_id, endpoint, p256dh, auth) VALUES ($1,$2,$3,$4,$5) RETURNING id', [ctx.tenantId, ctx.userId, endpoint, keys.p256dh, keys.auth])).rows[0];
    if (hello === true) await c.query("INSERT INTO support.push_jobs (tenant_id, reason, device_ids) VALUES ($1,'hello',$2::uuid[])", [ctx.tenantId, [id]]);
    return { on: true };
  });
}
export const removeDevice = (pool, ctx, { endpoint }) => asSystem(pool, async (c) => {
  await c.query('DELETE FROM support.push_devices WHERE endpoint = $1 AND user_id = $2', [String(endpoint || ''), ctx.userId]);
  return { on: false };
});

// First a wide net, then each person's own access rules decide (canSee), so a notification can never tell someone
// about a conversation they could not open.
const CANDIDATES = `SELECT d.id, d.endpoint, d.p256dh, d.auth, d.tenant_id, d.user_id, m.role, t.type, t.status, t.name AS tenant_name
  FROM support.push_devices d JOIN support.tenant_members m ON m.tenant_id = d.tenant_id AND m.user_id = d.user_id JOIN support.tenants t ON t.id = d.tenant_id
  JOIN support.conversations c ON c.id = $1
  LEFT JOIN support.conversation_reads r ON r.tenant_id = c.tenant_id AND r.conversation_id = c.id AND r.reader = d.user_id::text
  WHERE t.internal_on AND t.status <> 'archived' AND d.user_id IS DISTINCT FROM $2::uuid AND ($4::uuid[] IS NULL OR d.id = ANY($4::uuid[]))
    AND (m.role <> 'viewer' OR c.kind = 'team') AND (d.tenant_id = c.tenant_id OR t.type = 'platform')
    AND CASE $3::text
      WHEN 'assigned' THEN d.user_id = c.assigned_to
      WHEN 'escalated' THEN d.tenant_id <> c.tenant_id AND c.escalated_at IS NOT NULL
      ELSE coalesce(r.last_read_seq, 0) < $5::bigint AND (c.kind <> 'customer'
        OR (d.tenant_id = c.tenant_id AND (c.assigned_to IS NULL OR c.assigned_to = d.user_id))
        OR (d.tenant_id <> c.tenant_id AND EXISTS (SELECT 1 FROM support.messages x WHERE x.tenant_id = c.tenant_id AND x.conversation_id = c.id AND x.sender_id = d.user_id))) END`;
const canSee = (pool, d, job) => withIdentity(pool, { side: d.type === 'platform' ? 'platform' : 'member', tenantId: d.tenant_id, userId: d.user_id, role: d.role, suspended: d.status === 'suspended' }, async (c) =>
  (await c.query('SELECT 1 FROM support.conversations c WHERE c.id = $1 AND ($2::bigint IS NULL OR EXISTS (SELECT 1 FROM support.messages m WHERE m.tenant_id = c.tenant_id AND m.conversation_id = c.id AND m.sequence_number = $2::bigint))',
    [job.conversation_id, job.sequence_number])).rows.length > 0);

// Gives the devices, and for each language what to show on them.
async function prepare(pool, config, job) {
  if (job.reason === 'hello') {
    const devices = await asSystem(pool, async (c) => (await c.query('SELECT id, endpoint, p256dh, auth, user_id FROM support.push_devices WHERE id = ANY($1::uuid[])', [job.device_ids])).rows);
    return { devices, payload: (l) => ({ title: phrase(l, 'push_hello'), body: phrase(l, 'push_hello_body'), tag: 'hello' }) };
  }
  if (job.ticket_id) return asSystem(pool, async (c) => { // to the person responsible, and to the managers while there is none
    const { rows } = await c.query(`SELECT d.id, d.endpoint, d.p256dh, d.auth, d.user_id, k.number, k.assigned_to, t.name AS store FROM support.push_devices d JOIN support.tenant_members m ON m.tenant_id = d.tenant_id AND m.user_id = d.user_id
      JOIN support.tenants t ON t.id = d.tenant_id JOIN support.tickets k ON k.id = $1 AND k.tenant_id = t.id WHERE t.status = 'active' AND k.status NOT IN ('resolved','closed') AND d.user_id IS DISTINCT FROM $2::uuid
        AND CASE WHEN k.assigned_to IS NULL THEN m.role IN ('owner','admin') ELSE d.user_id = k.assigned_to END AND ($3::uuid[] IS NULL OR d.id = ANY($3::uuid[]))`, [job.ticket_id, job.actor_id, job.device_ids]);
    const k = rows[0]; return { devices: rows, payload: (l) => ({ title: phrase(l, job.reason === 'ticket_late' ? 'push_ticket_late' : k.assigned_to ? 'push_ticket_yours' : 'push_ticket', k), body: k.store, tag: job.ticket_id, ticket: job.ticket_id }) };
  });
  if (['report', 'announcement'].includes(job.reason)) return asSystem(pool, async (c) => { // to the managers of the platform, or of a store it wrote to
    const { rows } = await c.query(`SELECT d.id, d.endpoint, d.p256dh, d.auth, d.user_id, t.name AS store, a.title FROM support.push_devices d JOIN support.tenant_members m ON m.tenant_id = d.tenant_id AND m.user_id = d.user_id JOIN support.tenants t ON t.id = d.tenant_id
      LEFT JOIN support.announcements a ON a.id = $2 AND a.withdrawn_at IS NULL WHERE d.tenant_id = $1 AND m.role IN ('owner','admin') AND t.status = 'active' AND ($3::uuid[] IS NULL OR d.id = ANY($3::uuid[]))
        AND CASE WHEN $4 = 'report' THEN EXISTS (SELECT 1 FROM support.message_reports r WHERE r.id = $2 AND r.status = 'open') ELSE a.id IS NOT NULL AND EXISTS (SELECT 1 FROM support.announcement_stores s WHERE s.announcement_id = a.id AND s.tenant_id = d.tenant_id AND s.read_at IS NULL) END`, [job.tenant_id, job.about_id, job.device_ids, job.reason]);
    return { devices: rows, payload: (l) => (job.reason === 'report' ? { title: phrase(l, 'push_report'), body: rows[0].store, tag: 'report', page: 'reports' } : { title: rows[0].title, body: phrase(l, 'push_announcement'), tag: job.about_id, page: 'announcements' }) };
  });
  if (job.reason === 'external_assigned') return asSystem(pool, async (c) => {
    const { rows } = await c.query(`SELECT d.id, d.endpoint, d.p256dh, d.auth, d.user_id, k.name, t.name AS store FROM support.contacts k JOIN support.push_devices d ON d.tenant_id = k.tenant_id AND d.user_id = k.assigned_to JOIN support.tenants t ON t.id = k.tenant_id
      WHERE k.id = $1 AND t.status = 'active' AND d.user_id IS DISTINCT FROM $2::uuid AND ($3::uuid[] IS NULL OR d.id = ANY($3::uuid[]))`, [job.contact_id, job.actor_id, job.device_ids]);
    return { devices: rows, payload: (l) => ({ title: phrase(l, 'push_external_assigned', { who: rows[0].name }), body: phrase(l, 'push_external', rows[0]), tag: job.contact_id, contact: job.contact_id }) };
  });
  if (job.reason === 'order') return asSystem(pool, async (c) => { // the customer's own phone, when they asked for it; an older change than the last one is not news any more
    const { rows } = await c.query(`SELECT d.id, d.endpoint, d.p256dh, d.auth, d.language, s.state, s.contact_id, s.ref, coalesce(x.facts->>'order_number', x.ref) AS number, t.name AS store FROM support.order_steps s
      JOIN support.contact_contexts x ON x.tenant_id = s.tenant_id AND x.contact_id = s.contact_id AND x.ref = s.ref AND x.state = s.state JOIN support.tenants t ON t.id = s.tenant_id JOIN support.customer_devices d ON d.tenant_id = s.tenant_id AND d.contact_id = s.contact_id
      WHERE s.tenant_id = $1 AND s.id = $2 AND t.status = 'active' AND ($3::uuid[] IS NULL OR d.id = ANY($3::uuid[]))`, [job.tenant_id, job.step_id, job.device_ids]);
    const s = rows[0]; const link = s && await orderLinkFor(c, config, job.tenant_id, s.contact_id, s.ref);
    return { devices: rows, customers: true, payload: (l) => ({ title: phrase(l, `order_${s.state}`, { order: s.number, store: s.store }), body: s.store, tag: `order-${s.number}`, order: link?.split('#')[1] }) };
  });
  if (job.reason === 'external') return asSystem(pool, async (c) => {
    const { rows } = await c.query(`SELECT d.id, d.endpoint, d.p256dh, d.auth, d.user_id, k.name, t.name AS store FROM support.push_devices d JOIN support.tenant_members m ON m.tenant_id = d.tenant_id AND m.user_id = d.user_id
      JOIN support.tenants t ON t.id = d.tenant_id JOIN support.contacts k ON k.id = $1 AND k.tenant_id = t.id
      WHERE m.role <> 'viewer' AND t.status = 'active' AND t.external_auto_on AND (k.assigned_to IS NULL OR k.assigned_to = d.user_id) AND ($2::uuid[] IS NULL OR d.id = ANY($2::uuid[]))
        AND EXISTS (SELECT 1 FROM support.external_messages x JOIN support.contact_accounts a ON a.tenant_id = x.tenant_id AND a.id = x.account_id WHERE x.tenant_id = k.tenant_id AND x.contact_id = k.id AND x.direction = 'in' AND x.created_at > coalesce(a.read_at, '-infinity'))`, [job.contact_id, job.device_ids]);
    return { devices: rows, payload: (l) => ({ title: phrase(l, 'push_message', { who: rows[0].name }), body: phrase(l, 'push_external', rows[0]), tag: job.contact_id, contact: job.contact_id }) };
  });
  const found = await asSystem(pool, async (c) => ({
    devices: (await c.query(CANDIDATES, [job.conversation_id, job.actor_id, job.reason, job.device_ids, job.sequence_number || 0])).rows,
    about: (await c.query(`SELECT c.kind, c.customer_name, c.context_ref, c.title, t.name AS store, m.sender_name, m.sender_side FROM support.conversations c JOIN support.tenants t ON t.id = c.tenant_id
      LEFT JOIN support.messages m ON m.tenant_id = c.tenant_id AND m.conversation_id = c.id AND m.sequence_number = $2 WHERE c.id = $1`, [job.conversation_id, job.sequence_number])).rows[0] }));
  const devices = [];
  for (const d of found.devices) if (await canSee(pool, d, job)) devices.push(d);
  const a = found.about;
  return { devices, payload: (l) => {
    const who = a.kind === 'customer' ? a.customer_name || phrase(l, 'customer') : a.sender_name;
    const title = phrase(l, `push_${job.reason}`, { who: job.reason === 'message' ? a.sender_name || who : who, store: a.store });
    const body = [a.kind === 'customer' && a.context_ref && phrase(l, 'push_order', { order: a.context_ref }), a.kind === 'team' ? a.title : a.store].filter(Boolean).join(' · ');
    return { title, body, tag: job.conversation_id, conversation: job.conversation_id };
  } };
}

const languagesOf = async (pool, devices) => (devices.length ? new Map((await asSystem(pool, (c) => c.query('SELECT u.id, coalesce(u.language, t.language) AS language FROM support.push_devices d JOIN support.users u ON u.id = d.user_id JOIN support.tenants t ON t.id = d.tenant_id WHERE d.id = ANY($1::uuid[])', [devices.map((d) => d.id)]))).rows.map((r) => [r.id, languageOr(r.language)])) : new Map());

export async function sendNotifications(pool, config, fetchFn = fetch) {
  if (!config.push) return 0;
  // Taken off the queue before sending: a phone that misses one after a crash is better than a phone that rings twice.
  const jobs = await asSystem(pool, async (c) => (await c.query(
    'DELETE FROM support.push_jobs WHERE id IN (SELECT id FROM support.push_jobs WHERE due_at <= now() ORDER BY due_at, id LIMIT 20 FOR UPDATE SKIP LOCKED) RETURNING *')).rows);
  for (const job of jobs) {
    const { devices, payload, customers } = await prepare(pool, config, job); const speaks = customers ? new Map() : await languagesOf(pool, devices); const theirs = (d) => (customers ? languageOr(d.language) : speaks.get(d.user_id));
    const topic = (job.conversation_id || job.contact_id || job.ticket_id || job.about_id)?.replaceAll('-', ''); // several waiting for one phone become the newest one
    const results = await Promise.all(devices.map((d) => sendPush(d, { ...payload(theirs(d)), language: theirs(d) }, config.push, topic, fetchFn)));
    const by = (what) => devices.filter((_, i) => results[i] === what).map((d) => d.id);
    const [gone, later] = [by('gone'), by('later')];
    await asSystem(pool, async (c) => {
      if (gone.length) await c.query(`DELETE FROM support.${customers ? 'customer_devices' : 'push_devices'} WHERE id = ANY($1::uuid[])`, [gone]);
      if (later.length && job.attempts + 1 < MAX_ATTEMPTS) await c.query(
        "INSERT INTO support.push_jobs (tenant_id, conversation_id, sequence_number, reason, actor_id, contact_id, ticket_id, about_id, step_id, device_ids, attempts, due_at) VALUES ($1,$2,$3,$4,$5,$8,$9,$10,$11,$6::uuid[],$7::int, now() + power(4, $7::int) * 5 * interval '1 second')",
        [job.tenant_id, job.conversation_id, job.sequence_number, job.reason, job.actor_id, later, job.attempts + 1, job.contact_id, job.ticket_id, job.about_id, job.step_id]);
    });
  }
  return jobs.length;
}
