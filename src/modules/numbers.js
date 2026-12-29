// The numbers: how fast the store answers, how long a question takes, what came back, and how satisfied customers are.
// "Half of them" (the median) says more than an average, which one forgotten chat can spoil.
import { withIdentity, asSystem } from '../db.js';
import { fail } from '../errors.js';

const half = (column) => `percentile_disc(0.5) WITHIN GROUP (ORDER BY ${column}) FILTER (WHERE ${column} IS NOT NULL)`;
const ROUNDS = `count(*)::int AS asked, count(replied_at)::int AS answered, count(*) FILTER (WHERE n > 1)::int AS came_back, count(closed_at)::int AS closed, ${half('reply_minutes')}::int AS reply_minutes, ${half('close_minutes')}::int AS close_minutes,
  count(*) FILTER (WHERE reply_minutes <= $4)::int AS in_time`;
const rounds = (r) => ({ asked: r.asked, answered: r.answered, inTime: r.in_time, cameBack: r.came_back, closed: r.closed, replyMinutes: r.reply_minutes, closeMinutes: r.close_minutes });

export async function numbers(pool, ctx, config, { days }) {
  const n = Number(days || 30); if (![7, 30, 90].includes(n)) fail(400, 'INVALID_PERIOD');
  const manager = ['owner', 'admin'].includes(ctx.role);
  if (ctx.side === 'platform') { if (!manager) fail(403, 'FORBIDDEN'); return { days: n, goalMinutes: config.firstResponseMinutes, ...(await everyStore(pool, n, config)) }; }
  return withIdentity(pool, ctx, async (client) => {
    const span = async (from, to) => { // from and to: days ago
      const args = [ctx.tenantId, from, to]; const one = async (sql, more = []) => (await client.query(sql, [...args, ...more])).rows[0];
      const when = (c) => `tenant_id = $1 AND ${c} > now() - $2::int * interval '1 day' AND ${c} <= now() - $3::int * interval '1 day'`;
      const r = await one(`SELECT ${ROUNDS} FROM support.conversation_rounds WHERE ${when('started_at')}`, [config.firstResponseMinutes]);
      const s = await one(`SELECT count(*)::int AS count, round(avg(score), 1)::float AS average FROM support.ratings WHERE ${when('created_at')}`);
      const c = await one(`SELECT count(*)::int AS opened, count(resolved_at)::int AS resolved, percentile_disc(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM resolved_at - created_at) / 60) FILTER (WHERE resolved_at IS NOT NULL)::int AS minutes FROM support.tickets WHERE ${when('created_at')}`);
      const e = await one(`SELECT (SELECT count(*)::int FROM support.external_log WHERE ${when('opened_at')}) AS opened, count(*) FILTER (WHERE direction = 'in')::int AS received, count(*) FILTER (WHERE status IN ('accepted','sent','delivered','read'))::int AS sent,
        count(*) FILTER (WHERE status IN ('delivered','read'))::int AS arrived, count(*) FILTER (WHERE status IN ('held','failed'))::int AS stuck FROM support.external_messages WHERE ${when('created_at')}`);
      return { ...rounds(r), rating: { count: s.count, average: s.average }, complaints: { opened: c.opened, resolved: c.resolved, minutes: c.minutes }, external: { openedByHand: e.opened, received: e.received, sent: e.sent, arrived: e.arrived, stuck: e.stuck } };
    };
    const people = manager ? (await client.query(`SELECT replied_by AS id, count(*)::int AS answered, ${half('reply_minutes')}::int AS reply_minutes FROM support.conversation_rounds
      WHERE tenant_id = $1 AND replied_by IS NOT NULL AND started_at > now() - $2::int * interval '1 day' GROUP BY replied_by ORDER BY answered DESC LIMIT 50`, [ctx.tenantId, n])).rows : [];
    const waiting = (await client.query("SELECT count(*) FILTER (WHERE status <> 'closed' AND first_responded_at IS NULL AND last_seq > 0)::int AS unanswered, count(*) FILTER (WHERE status <> 'closed' AND sla_breached)::int AS late FROM support.conversations WHERE kind = 'customer' AND tenant_id = $1", [ctx.tenantId])).rows[0];
    return { days: n, goalMinutes: config.firstResponseMinutes, waiting, now: await span(n, 0), before: await span(n * 2, n), people: await names(pool, ctx.tenantId, people) };
  });
}
async function names(pool, tenantId, people) {
  const known = await asSystem(pool, async (c) => (await c.query('SELECT u.id, u.display_name FROM support.users u JOIN support.tenant_members m ON m.user_id = u.id WHERE m.tenant_id = $1 AND u.id = ANY($2::uuid[])', [tenantId, people.map((p) => p.id)])).rows);
  return people.map((p) => ({ name: known.find((k) => k.id === p.id)?.display_name || null, answered: p.answered, replyMinutes: p.reply_minutes })).filter((p) => p.name);
}
// For the platform: only totals of each store, never a customer or a word they wrote.
const everyStore = (pool, days, config) => asSystem(pool, async (client) => {
  const { rows } = await client.query(`SELECT t.id, t.name, x.*, (SELECT count(*)::int FROM support.tickets k WHERE k.tenant_id = t.id AND k.status NOT IN ('resolved','closed') AND k.due_at < now()) AS late_complaints
    FROM support.tenants t LEFT JOIN LATERAL (SELECT ${ROUNDS} FROM support.conversation_rounds r WHERE r.tenant_id = t.id AND r.started_at > now() - $1::int * interval '1 day') x ON TRUE
    WHERE t.type = $2 AND t.status = $3 ORDER BY x.asked DESC, t.name LIMIT 500`, [days, 'store', 'active', config.firstResponseMinutes]);
  return { stores: rows.map((r) => ({ id: r.id, name: r.name, ...rounds(r), lateComplaints: r.late_complaints })) };
});
