// Phase 3 - Step 2: Tenant Data Router
// Every request MUST resolve tenant before any DB access.
// No query runs without SET LOCAL app.tenant_id.
// Delegated Access: merchant can only access conversations they participate in.

export type Role = 'owner' | 'admin' | 'agent' | 'viewer';
export type Scope = 'platform' | 'store';

export interface RequestContext {
  userId: string;
  tenantId: string;
  role: Role;
  scope: Scope;
  delegatedConversationIds?: string[]; // for merchant Delegated Access only
  requestId: string;
  idempotencyKey?: string;
}

export class TenantError extends Error {}
export class ForbiddenError extends Error {}

// Resolve tenant from: header X-Tenant-Id + membership check.
// Platform tenant: scope=platform, store_id must stay NULL.
export async function resolveContext(
  headers: Record<string, string | undefined>,
  authUserId: string,
  membership: { tenantId: string; role: Role }[]
): Promise<RequestContext> {
  const tenantId = headers['x-tenant-id'];
  if (!tenantId) throw new TenantError('MISSING_TENANT_ID');
  const member = membership.find((m) => m.tenantId === tenantId);
  if (!member) throw new ForbiddenError('NOT_A_MEMBER_OF_TENANT');
  return {
    userId: authUserId,
    tenantId,
    role: member.role,
    scope: headers['x-scope'] === 'platform' ? 'platform' : 'store',
    requestId: headers['x-request-id'] ?? crypto.randomUUID(),
    idempotencyKey: headers['idempotency-key'],
  };
}

// Run callback inside a DB transaction with tenant set.
// Caller MUST use this helper for all tenant queries.
export async function withTenant<T>(
  db: { query: (sql: string, params: unknown[]) => Promise<unknown> },
  ctx: RequestContext,
  fn: () => Promise<T>
): Promise<T> {
  await db.query('BEGIN', []);
  try {
    await db.query('SET LOCAL app.tenant_id = $1', [ctx.tenantId]);
    // statement_timeout 25s per ADR-46: timeout -> 57014 -> ROLLBACK
    await db.query("SET LOCAL statement_timeout = '25s'", []);
    const result = await fn();
    await db.query('COMMIT', []);
    return result;
  } catch (e) {
    await db.query('ROLLBACK', []);
    // ADR: on 57014 / 25P04 caller MUST discard connection, not reuse it
    throw e;
  }
}
