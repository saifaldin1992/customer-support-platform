// Every query of the service runs through withIdentity: one transaction, as the role support_app,
// carrying who is asking. db/002_rls.sql decides from that identity which rows exist for them.
export async function withIdentity(pool, ctx, fn) {
  const client = await pool.connect();
  let discard = null;
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL ROLE support_app');
    await client.query("SET LOCAL statement_timeout = '25s'");
    // set_config(..., true) is SET LOCAL that accepts parameters: it ends with the transaction.
    await client.query(
      `SELECT set_config('support.side', $1, true), set_config('support.tenant_id', $2, true), set_config('support.user_id', $3, true),
              set_config('support.role', $4, true), set_config('support.conversation_id', $5, true), set_config('support.suspended', $6, true), set_config('support.language', $7, true)`,
      [ctx.side, ctx.tenantId || '', ctx.userId || '', ctx.role || '', ctx.conversationId || '', ctx.suspended ? 'on' : '', ctx.storeLanguage || '']
    );
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (e) {
    if (e?.code === '57014') discard = e; // a timed-out connection is dropped, not reused
    try { await client.query('ROLLBACK'); } catch (rollbackError) { discard = rollbackError; }
    throw e;
  } finally {
    client.release(discard || undefined);
  }
}

// The rest of this transaction is the service's own work, such as an automatic reply to what the caller just wrote.
export const continueAsSystem = (client) => client.query("SELECT set_config('support.side', 'system', true), set_config('support.user_id', '', true)");
export const asSystem = (pool, fn) => withIdentity(pool, { side: 'system' }, fn);

export function audit(client, ctx, tenantId, action, entityType, entityId, before, after) {
  return client.query(
    `INSERT INTO support.audit_log (tenant_id, actor_id, actor_side, action, entity_type, entity_id, before_json, after_json) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [tenantId, ctx.userId || null, ctx.side, action, entityType, entityId, before ? JSON.stringify(before) : null, after ? JSON.stringify(after) : null]
  );
}
export function emit(client, tenantId, type, payload) {
  return client.query('INSERT INTO support.outbox (tenant_id, event_type, payload) VALUES ($1,$2,$3)', [tenantId, type, JSON.stringify(payload)]);
}
