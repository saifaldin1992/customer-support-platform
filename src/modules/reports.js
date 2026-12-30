// Reporting one message. A customer reports what the store wrote, and a store what a customer wrote. The platform's managers see
// a copy of that message alone, never the chat, and decide: take it down for everyone, or leave it.
import { withIdentity, asSystem, continueAsSystem, audit, emit } from '../db.js';
import { queuePush } from './notifications.js';
import { phrase } from '../lang/index.js';
import { fail } from '../errors.js';

export const REASONS = ['abuse', 'fraud', 'spam', 'privacy', 'other'];
const PER_DAY = 20;
const reviews = (ctx) => { if (ctx.side !== 'platform' || !['owner', 'admin'].includes(ctx.role)) fail(403, 'FORBIDDEN'); };

export async function reportMessage(pool, ctx, config, messageId, input) {
  if (!REASONS.includes(input.reason)) fail(400, 'INVALID_REASON');
  const note = typeof input.note === 'string' ? input.note.trim().slice(0, 500) || null : null;
  if (ctx.side === 'platform') fail(403, 'FORBIDDEN'); if (ctx.role === 'viewer') fail(403, 'VIEWER_CANNOT_WRITE');
  const [mine, theirs] = ctx.side === 'customer' ? ['customer', 'store'] : ['store', 'customer'];
  return withIdentity(pool, ctx, async (client) => {
    const m = (await client.query(`SELECT m.*, c.customer_name, c.kind FROM support.messages m JOIN support.conversations c ON c.tenant_id = m.tenant_id AND c.id = m.conversation_id WHERE m.id = $1`, [messageId])).rows[0];
    if (!m || m.kind !== 'customer' || m.sender_side !== theirs || m.visibility !== 'public' || m.removed_at) fail(404, 'MESSAGE_NOT_FOUND');
    const reporter = ctx.userName || m.customer_name || phrase(ctx.language, 'customer');
    await continueAsSystem(client);
    const { n } = (await client.query("SELECT count(*)::int AS n FROM support.message_reports WHERE tenant_id = $1 AND reporter_side = $2 AND created_at > now() - interval '1 day' AND CASE WHEN $2 = 'store' THEN reporter_id = $3 ELSE conversation_id = $4 END", [m.tenant_id, mine, ctx.userId || null, m.conversation_id])).rows[0];
    if (n >= PER_DAY) fail(429, 'TOO_MANY_REPORTS');
    const row = (await client.query(`INSERT INTO support.message_reports (tenant_id, conversation_id, message_id, reason, note, reporter_side, reporter_id, reporter_name, about_side, about_name, about_id, body, picture_id, written_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) ON CONFLICT (tenant_id, message_id, reporter_side) DO NOTHING RETURNING id`,
    [m.tenant_id, m.conversation_id, m.id, input.reason, note, mine, ctx.userId || null, reporter, theirs, m.sender_name, m.sender_id, m.body, m.picture_id, m.created_at])).rows[0];
    if (!row) return { reported: true };
    const platform = (await client.query("SELECT id FROM support.tenants WHERE type = 'platform' AND status = 'active' ORDER BY created_at LIMIT 1")).rows[0];
    if (platform) await queuePush(client, config, { tenantId: platform.id, reason: 'report', aboutId: row.id });
    await emit(client, m.tenant_id, 'message.reported', { reportId: row.id, conversationId: m.conversation_id, messageId: m.id, reason: input.reason, by: mine });
    await audit(client, ctx, m.tenant_id, 'message.report', 'message', m.id, null, { reason: input.reason });
    return { reported: true };
  });
}

export async function listReports(pool, ctx, { view }) {
  reviews(ctx); const done = view === 'done';
  const rows = await withIdentity(pool, ctx, async (client) => (await client.query(`SELECT * FROM support.message_reports WHERE (status <> 'open') = $1 ORDER BY coalesce(decided_at, created_at) DESC LIMIT 100`, [done])).rows);
  const names = await asSystem(pool, async (c) => new Map((await c.query('SELECT id, name FROM support.tenants WHERE id = ANY($1::uuid[])', [[...new Set(rows.map((r) => r.tenant_id))]])).rows.map((t) => [t.id, t.name])));
  return { reports: rows.map((r) => ({ id: r.id, store: names.get(r.tenant_id), reason: r.reason, note: r.note, reporter: { side: r.reporter_side, name: r.reporter_name }, about: { side: r.about_side, name: r.about_name },
    body: r.body, hasPicture: r.picture_id !== null, writtenAt: r.written_at, reportedAt: r.created_at, status: r.status, decidedBy: r.decided_by, decidedAt: r.decided_at })) };
}
export async function reportPicture(pool, ctx, id) {
  reviews(ctx);
  const row = await asSystem(pool, async (c) => (await c.query('SELECT p.bytes FROM support.message_reports r JOIN support.pictures p ON p.tenant_id = r.tenant_id AND p.id = r.picture_id WHERE r.id = $1', [id])).rows[0]);
  return row ? { file: row.bytes, type: 'image/jpeg' } : fail(404, 'PICTURE_NOT_FOUND');
}
export async function decideReport(pool, ctx, id, input) {
  reviews(ctx); if (!['remove', 'keep'].includes(input.decision)) fail(400, 'INVALID_VALUE');
  return asSystem(pool, async (client) => {
    const r = (await client.query('SELECT * FROM support.message_reports WHERE id = $1 FOR UPDATE', [id])).rows[0] || fail(404, 'REPORT_NOT_FOUND');
    if (r.status !== 'open') fail(409, 'ALREADY_DECIDED');
    const status = input.decision === 'remove' ? 'removed' : 'kept';
    await client.query("UPDATE support.message_reports SET status = $3, decided_by = $4, decided_at = now(), picture_id = CASE WHEN $3 = 'removed' THEN NULL ELSE picture_id END WHERE tenant_id = $1 AND message_id = $2 AND status = 'open'", [r.tenant_id, r.message_id, status, ctx.userName]);
    if (status === 'removed') {
      await client.query("UPDATE support.messages SET body = '', picture_id = NULL, extra = NULL, removed_at = now() WHERE tenant_id = $1 AND id = $2", [r.tenant_id, r.message_id]);
      if (r.picture_id) await client.query('DELETE FROM support.pictures WHERE tenant_id = $1 AND id = $2', [r.tenant_id, r.picture_id]);
    }
    await emit(client, r.tenant_id, 'report.decided', { reportId: id, conversationId: r.conversation_id, messageId: r.message_id, status });
    await audit(client, ctx, r.tenant_id, 'report.decide', 'message', r.message_id, null, { status });
    return { id, status };
  });
}
