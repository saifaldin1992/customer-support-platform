// Complaints (tickets): a number, one person responsible, a date, and an outcome that is told to the customer.
import crypto from 'node:crypto';
import { withIdentity, audit, emit } from '../db.js';
import { queuePush } from './notifications.js';
import { sendMessage } from './messages.js';
import { fail } from '../errors.js';

const STATUSES = ['open', 'in_progress', 'waiting', 'resolved', 'closed'];
const OVER = "('resolved','closed')";
const HOURS = { urgent: 4, high: 24, medium: 48, low: 120 }; // the date a complaint starts with, by how pressing it is
const mayWrite = (ctx) => { if (ctx.role === 'viewer') fail(403, 'VIEWER_CANNOT_WRITE'); };
const words = (v, max, code) => { const s = typeof v === 'string' ? v.trim() : ''; if (s.length > max) fail(400, code); return s || null; };
const step = (client, tenantId, id, kind, body, name) => client.query('INSERT INTO support.ticket_steps (tenant_id, ticket_id, kind, body, actor_name) VALUES ($1,$2,$3,$4,$5)', [tenantId, id, kind, body, name || null]);

export async function openComplaint(client, config, t) {
  const priority = t.priority || 'medium'; if (!HOURS[priority]) fail(400, 'INVALID_VALUE');
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 4))', [t.tenantId]); // numbers run without gaps
  const due = t.dueAt || new Date(Date.now() + HOURS[priority] * 3600000);
  const row = (await client.query(`INSERT INTO support.tickets (tenant_id, number, title, details, priority, source, rating_id, contact_id, customer_name, context_ref, assigned_to, due_at, created_by, conversation_id)
    VALUES ($1, (SELECT coalesce(max(number), 0) + 1 FROM support.tickets WHERE tenant_id = $1), $2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id, number`,
  [t.tenantId, t.title, t.details || null, priority, t.source || 'staff', t.ratingId || null, t.contactId || null, t.customerName || null, t.contextRef || null, t.assignedTo || null, due, t.actor?.userId || null, t.conversationId || t.conversationIds?.[0] || null])).rows[0];
  for (const c of new Set(t.conversationIds || [])) await client.query('INSERT INTO support.ticket_conversations (tenant_id, ticket_id, conversation_id) VALUES ($1,$2,$3)', [t.tenantId, row.id, c]);
  await step(client, t.tenantId, row.id, 'opened', null, t.actor?.userName);
  await emit(client, t.tenantId, 'complaint.opened', { ticketId: row.id, number: row.number, source: t.source || 'staff', contextRef: t.contextRef || null });
  await queuePush(client, config, { tenantId: t.tenantId, ticketId: row.id, reason: 'ticket', actorId: t.actor?.userId });
  return row;
}

const shape = (t) => ({ id: t.id, number: t.number, title: t.title, details: t.details, status: t.status, priority: t.priority, source: t.source, customerName: t.customer_name, contextRef: t.context_ref, contactId: t.contact_id, conversationId: t.conversation_id,
  assignedTo: t.assigned_to, dueAt: t.due_at, late: t.late, result: t.result, resolvedAt: t.resolved_at, toldAt: t.told_at, createdAt: t.created_at, updatedAt: t.updated_at });
const LATE = `(t.due_at < now() AND t.status NOT IN ${OVER}) AS late`;

export async function listTickets(pool, ctx, { status, view, assigned, q }) {
  if (status && !STATUSES.includes(status)) fail(400, 'INVALID_STATUS');
  if (view && !['open', 'done'].includes(view)) fail(400, 'INVALID_FILTER');
  const search = q ? `%${String(q).trim().slice(0, 100).replace(/[\\%_]/g, '\\$&')}%` : null;
  return withIdentity(pool, ctx, async (client) => {
    const { rows } = await client.query(`SELECT t.*, ${LATE} FROM support.tickets t WHERE ($1::text IS NULL OR status = $1) AND ($2::text IS NULL OR (status IN ${OVER}) = ($2 = 'done')) AND ($3::boolean IS NOT TRUE OR assigned_to = $4)
      AND ($5::text IS NULL OR title ILIKE $5 OR customer_name ILIKE $5 OR context_ref ILIKE $5 OR number::text = trim(both '%' from $5))
      ORDER BY number::text = trim(both '%' from $5) DESC NULLS LAST, status IN ${OVER}, CASE WHEN status IN ${OVER} THEN NULL ELSE due_at END NULLS LAST, updated_at DESC LIMIT 100`, [status || null, view || null, assigned === 'me', ctx.userId, search]);
    const n = (await client.query(`SELECT count(*) FILTER (WHERE status NOT IN ${OVER})::int AS open, count(*) FILTER (WHERE status NOT IN ${OVER} AND due_at < now())::int AS late FROM support.tickets`)).rows[0];
    return { tickets: rows.map(shape), counts: n };
  });
}
export const readTicket = (pool, ctx, id) => withIdentity(pool, ctx, async (client) => {
  const t = (await client.query(`SELECT t.*, ${LATE} FROM support.tickets t WHERE id = $1`, [id])).rows[0] || fail(404, 'TICKET_NOT_FOUND');
  return { ...shape(t),
    rating: t.rating_id && (await client.query('SELECT score, comment FROM support.ratings WHERE id = $1', [t.rating_id])).rows[0] || null,
    steps: (await client.query('SELECT kind, body, actor_name, created_at FROM support.ticket_steps WHERE ticket_id = $1 ORDER BY id DESC LIMIT 100', [id])).rows.map((s) => ({ kind: s.kind, body: s.body, by: s.actor_name, at: s.created_at })) };
});

export async function createTicket(pool, ctx, input, config) {
  mayWrite(ctx);
  const title = words(input.title, 200, 'TITLE_TOO_LONG') || fail(400, 'EMPTY_TITLE'); const details = words(input.details, 2000, 'DETAILS_TOO_LONG');
  if (input.conversationIds !== undefined && !Array.isArray(input.conversationIds)) fail(400, 'INVALID_CONVERSATIONS');
  return withIdentity(pool, ctx, async (client) => {
    // What it is about comes from where it was opened: a chat, a customer's card, or a rating.
    const from = { conversationIds: input.conversationIds || [], contactId: input.contactId || null, customerName: words(input.customerName, 200, 'INVALID_NAME'), contextRef: words(input.contextRef, 200, 'INVALID_CONTEXT') };
    if (input.ratingId) {
      const r = (await client.query('SELECT * FROM support.ratings WHERE id = $1 AND tenant_id = $2', [input.ratingId, ctx.tenantId])).rows[0] || fail(404, 'RATING_NOT_FOUND');
      const open = (await client.query(`SELECT id, number FROM support.tickets WHERE rating_id = $1 AND status NOT IN ${OVER}`, [r.id])).rows[0]; if (open) return { ticketId: open.id, number: open.number, existing: true };
      Object.assign(from, { ratingId: r.id, contactId: r.contact_id, conversationId: r.conversation_id, customerName: r.customer_name, contextRef: r.context_ref });
    } else if (from.conversationIds.length) {
      const c = (await client.query('SELECT tenant_id, customer_name, context_ref FROM support.conversations WHERE id = $1', [from.conversationIds[0]])).rows[0] || fail(403, 'FORBIDDEN');
      from.customerName ??= c.customer_name; from.contextRef ??= c.context_ref;
      if (c.tenant_id !== ctx.tenantId && ctx.side === 'platform') Object.assign(from, { conversationId: from.conversationIds[0], conversationIds: [] }); // the platform's own complaint, about a talk with a store
    } else if (from.contactId) from.customerName ??= (await client.query('SELECT name FROM support.contacts WHERE id = $1', [from.contactId])).rows[0]?.name || fail(404, 'CONTACT_NOT_FOUND');
    const t = await openComplaint(client, config, { tenantId: ctx.tenantId, title, details, priority: input.priority, source: input.ratingId ? 'rating' : 'staff', assignedTo: input.assignedTo || null, actor: ctx, ...from });
    await audit(client, ctx, ctx.tenantId, 'ticket.create', 'ticket', t.id, null, { title });
    return { ticketId: t.id, number: t.number, existing: false };
  });
}
export async function changeTicket(pool, ctx, id, input, config) {
  mayWrite(ctx);
  if (input.status !== undefined && !STATUSES.includes(input.status)) fail(400, 'INVALID_STATUS');
  if (input.priority !== undefined && !HOURS[input.priority]) fail(400, 'INVALID_VALUE');
  const due = input.dueAt === undefined ? undefined : new Date(input.dueAt); if (due && Number.isNaN(due.getTime())) fail(400, 'INVALID_DATE');
  const result = input.result === undefined ? undefined : words(input.result, 1000, 'RESULT_TOO_LONG') || fail(400, 'RESULT_NEEDED');
  return withIdentity(pool, ctx, async (client) => {
    const b = (await client.query('SELECT * FROM support.tickets WHERE id = $1 FOR UPDATE', [id])).rows[0] || fail(404, 'TICKET_NOT_FOUND');
    const n = { status: input.status ?? b.status, priority: input.priority ?? b.priority, assigned_to: input.assignedTo === undefined ? b.assigned_to : input.assignedTo, due_at: due ?? b.due_at, result: result ?? b.result };
    const over = ['resolved', 'closed'].includes(n.status); const was = ['resolved', 'closed'].includes(b.status);
    if (n.status === 'resolved' && !n.result) fail(400, 'RESULT_NEEDED'); // a complaint ends with an answer, not with silence
    const who = n.assigned_to && n.assigned_to !== b.assigned_to && n.assigned_to;
    await client.query(`UPDATE support.tickets SET status = $2, priority = $3, assigned_to = $4, due_at = $5, result = $6, resolved_at = $7, late_at = CASE WHEN $5::timestamptz > now() THEN NULL ELSE late_at END,
      told_at = CASE WHEN $8 THEN NULL ELSE told_at END, updated_at = now() WHERE id = $1`, [id, n.status, n.priority, n.assigned_to, n.due_at, n.result, over ? b.resolved_at || new Date() : null, n.result !== b.result]);
    const tell = (kind, body) => step(client, ctx.tenantId, id, kind, body, ctx.userName);
    if (n.result !== b.result) await tell('result', n.result);
    if (n.status !== b.status) await tell('status', n.status);
    if (n.assigned_to !== b.assigned_to) await tell('assigned', words(input.assignedName, 200, 'INVALID_NAME'));
    if (+n.due_at !== +b.due_at) await tell('due', n.due_at.toISOString());
    if (over !== was) await emit(client, ctx.tenantId, over ? 'complaint.resolved' : 'complaint.reopened', { ticketId: id, number: b.number, contextRef: b.context_ref });
    if (who) await queuePush(client, config, { tenantId: ctx.tenantId, ticketId: id, reason: 'ticket', actorId: ctx.userId });
    const view = (t) => ({ status: t.status, priority: t.priority, assignedTo: t.assigned_to, dueAt: t.due_at });
    await audit(client, ctx, ctx.tenantId, 'ticket.change', 'ticket', id, view(b), view(n));
    return { ticketId: id, status: n.status };
  });
}
export async function addNote(pool, ctx, id, input) {
  mayWrite(ctx); const text = words(input.text, 1000, 'NOTE_TOO_LONG') || fail(400, 'EMPTY_BODY');
  return withIdentity(pool, ctx, async (client) => {
    if (!(await client.query('UPDATE support.tickets SET updated_at = now() WHERE id = $1 RETURNING id', [id])).rows.length) fail(404, 'TICKET_NOT_FOUND');
    await step(client, ctx.tenantId, id, 'note', text, ctx.userName);
    return { ticketId: id };
  });
}
// The outcome reaches the customer: as a message in their chat, or, with byHand, a person says they told them another way.
export async function tellCustomer(pool, ctx, config, id, input) {
  mayWrite(ctx);
  const t = await withIdentity(pool, ctx, async (client) => {
    return (await client.query('SELECT result, told_at, conversation_id FROM support.tickets WHERE id = $1', [id])).rows[0] || fail(404, 'TICKET_NOT_FOUND');
  });
  if (!t.result) fail(400, 'RESULT_NEEDED'); if (t.told_at) return { told: true };
  if (input.byHand !== true) {
    if (!t.conversation_id || !ctx.sections.internal) fail(409, 'NO_CONVERSATION');
    await sendMessage(pool, ctx, { conversationId: t.conversation_id, body: t.result, idempotencyKey: `ticket-result:${id}:${crypto.createHash('sha256').update(t.result).digest('hex').slice(0, 16)}` }, config);
  }
  return withIdentity(pool, ctx, async (client) => {
    if ((await client.query('UPDATE support.tickets SET told_at = now(), updated_at = now() WHERE id = $1 AND told_at IS NULL AND result = $2 RETURNING id', [id, t.result])).rows.length) await step(client, ctx.tenantId, id, 'told', input.byHand === true ? 'by_hand' : 'chat', ctx.userName);
    return { told: true };
  });
}
export async function markLateComplaints(client, config) {
  const { rows } = await client.query(`UPDATE support.tickets SET late_at = now() WHERE late_at IS NULL AND due_at < now() AND status NOT IN ${OVER} RETURNING id, tenant_id, number`);
  for (const t of rows) { await emit(client, t.tenant_id, 'complaint.late', { ticketId: t.id, number: t.number }); await queuePush(client, config, { tenantId: t.tenant_id, ticketId: t.id, reason: 'ticket_late' }); }
  return rows.length;
}
