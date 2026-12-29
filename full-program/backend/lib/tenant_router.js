// Full Program - Backend Lib - Tenant Router (JS, runnable)
// Mirrors phase3/tenant_router.ts - single source for runtime.
// TS file remains spec, this JS is runtime.

export class TenantError extends Error {}
export class ForbiddenError extends Error {}

export async function resolveContext(headers, authUserId, membership) {
  const tenantId = headers['x-tenant-id'];
  if (!tenantId) throw new TenantError('MISSING_TENANT_ID');
  const member = membership.find((m) => m.tenantId === tenantId);
  if (!member) throw new ForbiddenError('NOT_A_MEMBER_OF_TENANT');
  return {
    userId: authUserId,
    tenantId,
    role: member.role,
    scope: headers['x-scope'] === 'platform' ? 'platform' : 'store',
    requestId: headers['x-request-id'] || crypto.randomUUID(),
    idempotencyKey: headers['idempotency-key'],
  };
}

export async function withTenant(pool, ctx, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL app.tenant_id = $1', [ctx.tenantId]);
    await client.query("SET LOCAL statement_timeout = '25s'");
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch {}
    throw e;
  } finally {
    // On 57014 / 25P04 caller must discard - pg Pool handles via client release with error
    client.release(e);
  }
}
