// Membership: DB (tenant_members) is source of truth. JWT role is only a hint, never trusted alone.
// Fail-closed: DB error -> deny. No membership -> deny.
export async function getMembership(pool, tenantId, userId) {
  const q = await pool.query('SELECT role FROM tenant_members WHERE tenant_id = $1 AND user_id = $2', [tenantId, userId]);
  if (q.rows.length === 0) return null;
  return { tenantId, userId, role: q.rows[0].role };
}
export async function getTenantStatus(pool, tenantId) {
  const q = await pool.query('SELECT status FROM tenants WHERE id = $1', [tenantId]);
  if (q.rows.length === 0) return null;
  return q.rows[0].status;
}
