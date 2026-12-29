// Widget token issuance v2 - staff-only. Creates conversation if conversationId not given.
import { signWidgetToken } from './auth.js';
export async function issueWidgetToken(pool, ctx, input, widgetSecret) {
  if (!['owner','admin','agent'].includes(ctx.role)) throw new Error('FORBIDDEN_ISSUE_WIDGET_TOKEN');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL app.tenant_id = $1', [ctx.tenantId]);
    let conversationId = input.conversationId;
    if (conversationId) {
      const chk = await client.query('SELECT id FROM conversations WHERE tenant_id=$1 AND id=$2', [ctx.tenantId, conversationId]);
      if (chk.rows.length === 0) throw new Error('CONVERSATION_NOT_FOUND_IN_TENANT');
    } else {
      const c = await client.query(`INSERT INTO conversations (tenant_id, scope, channel, status, customer_id) VALUES ($1,'store','widget','open',$2) RETURNING id`, [ctx.tenantId, input.customerId || null]);
      conversationId = String(c.rows[0].id);
    }
    await client.query(`INSERT INTO audit_log (tenant_id, actor_id, action, entity_type, entity_id, after_json) VALUES ($1,$2,'widget.token.issue','conversation',$3,$4)`, [ctx.tenantId, ctx.userId, conversationId, JSON.stringify({ conversationId })]);
    await client.query('COMMIT');
    const token = signWidgetToken(ctx.tenantId, conversationId, widgetSecret, input.ttlSec || 3600);
    return { token, conversationId, expiresInSec: input.ttlSec || 3600 };
  } catch (e) { try { await client.query('ROLLBACK'); } catch {} throw e; } finally { client.release(e); }
}
