// What the platform tells its stores: all of them, or those it marked. One way, with how many of them read it.
import { withIdentity, continueAsSystem, asSystem, audit, emit } from '../db.js';
import { fail } from '../errors.js';

const manages = (ctx) => { if (ctx.side !== 'platform' || !['owner', 'admin'].includes(ctx.role)) fail(403, 'FORBIDDEN'); };
const words = (v, max, code) => { const s = typeof v === 'string' ? v.trim() : ''; return !s || s.length > max ? fail(400, code) : s; };

export async function announce(pool, ctx, config, input, key) {
  manages(ctx); if (!key || key.length > 200) fail(400, 'IDEMPOTENCY_KEY_REQUIRED');
  const title = words(input.title, 120, 'INVALID_TITLE'); const body = words(input.body, 3000, 'INVALID_BODY');
  const segments = input.segments ?? []; if (!Array.isArray(segments) || segments.length > 50 || segments.some((x) => typeof x !== 'string')) fail(400, 'INVALID_SEGMENTS');
  return withIdentity(pool, ctx, async (client) => {
    const row = (await client.query('INSERT INTO support.announcements (tenant_id, title, body, segments, made_by, idempotency_key) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING id', [ctx.tenantId, title, body, segments, ctx.userName, key])).rows[0];
    if (!row) return { id: (await client.query('SELECT id FROM support.announcements WHERE tenant_id = $1 AND idempotency_key = $2', [ctx.tenantId, key])).rows[0].id, deduped: true };
    await audit(client, ctx, ctx.tenantId, 'announcement.send', 'announcement', row.id, null, { title, segments });
    await continueAsSystem(client);
    const stores = (await client.query(`INSERT INTO support.announcement_stores (announcement_id, tenant_id) SELECT $1, id FROM support.tenants
      WHERE type = 'store' AND status = 'active' AND (cardinality($2::text[]) = 0 OR segments && $2::text[]) RETURNING tenant_id`, [row.id, segments])).rowCount;
    if (!stores) fail(409, 'NO_STORES'); // undone with the rest of this transaction
    if (config.push) await client.query("INSERT INTO support.push_jobs (tenant_id, reason, about_id) SELECT tenant_id, 'announcement', announcement_id FROM support.announcement_stores WHERE announcement_id = $1", [row.id]);
    await emit(client, ctx.tenantId, 'announcement.sent', { announcementId: row.id, stores });
    return { id: row.id, stores };
  });
}
const counts = '(SELECT count(*)::int FROM support.announcement_stores s WHERE s.announcement_id = a.id) AS sent, (SELECT count(read_at)::int FROM support.announcement_stores s WHERE s.announcement_id = a.id) AS read';
export const listAnnouncements = (pool, ctx) => withIdentity(pool, ctx, async (client) => {
  if (ctx.side === 'platform') return { announcements: (await client.query(`SELECT a.*, ${counts} FROM support.announcements a ORDER BY created_at DESC LIMIT 100`)).rows
    .map((a) => ({ id: a.id, title: a.title, body: a.body, segments: a.segments, by: a.made_by, at: a.created_at, withdrawn: a.withdrawn_at !== null, sent: a.sent, read: a.read })) };
  const { rows } = await client.query(`SELECT a.id, a.title, a.body, a.created_at, s.read_at FROM support.announcements a JOIN support.announcement_stores s ON s.announcement_id = a.id AND s.tenant_id = $1 ORDER BY a.created_at DESC LIMIT 100`, [ctx.tenantId]);
  return { announcements: rows.map((a) => ({ id: a.id, title: a.title, body: a.body, at: a.created_at, read: a.read_at !== null })), unread: rows.filter((a) => !a.read_at).length };
});
// Which stores read it and which did not, for the platform.
export async function readersOf(pool, ctx, id) {
  if (ctx.side !== 'platform') fail(403, 'FORBIDDEN');
  await withIdentity(pool, ctx, async (client) => { if (!(await client.query('SELECT 1 FROM support.announcements WHERE id = $1', [id])).rows.length) fail(404, 'ANNOUNCEMENT_NOT_FOUND'); });
  return asSystem(pool, async (c) => ({ stores: (await c.query('SELECT t.name, s.read_at, s.read_by FROM support.announcement_stores s JOIN support.tenants t ON t.id = s.tenant_id WHERE s.announcement_id = $1 ORDER BY s.read_at IS NOT NULL, s.read_at DESC, t.name LIMIT 1000', [id])).rows.map((r) => ({ name: r.name, readAt: r.read_at, by: r.read_by })) }));
}
// The first person of a store who opens it is the one that counts.
export const readAnnouncement = (pool, ctx, id) => withIdentity(pool, ctx, async (client) => {
  if (ctx.side !== 'member') fail(403, 'FORBIDDEN');
  if (!(await client.query('SELECT 1 FROM support.announcements WHERE id = $1', [id])).rows.length) fail(404, 'ANNOUNCEMENT_NOT_FOUND');
  await client.query('UPDATE support.announcement_stores SET read_at = now(), read_by = $2 WHERE announcement_id = $1 AND read_at IS NULL', [id, ctx.userName]); return { read: true };
});
export async function withdrawAnnouncement(pool, ctx, id) {
  manages(ctx);
  return withIdentity(pool, ctx, async (client) => {
    if (!(await client.query('UPDATE support.announcements SET withdrawn_at = coalesce(withdrawn_at, now()) WHERE id = $1', [id])).rowCount) fail(404, 'ANNOUNCEMENT_NOT_FOUND');
    await audit(client, ctx, ctx.tenantId, 'announcement.withdraw', 'announcement', id, null, null); return { withdrawn: true };
  });
}
// The marks the platform gave its stores, and how many stores carry each.
export async function segmentsOf(pool, ctx) {
  manages(ctx);
  return asSystem(pool, async (c) => ({ all: (await c.query("SELECT count(*)::int AS n FROM support.tenants WHERE type = 'store' AND status = 'active'")).rows[0].n,
    segments: (await c.query("SELECT s AS name, count(*)::int AS stores FROM support.tenants t, unnest(t.segments) s WHERE t.type = 'store' AND t.status = 'active' GROUP BY s ORDER BY s LIMIT 200")).rows }));
}
