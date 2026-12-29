// Backend lib - Admin Tenants API (real, owner/platform only)
import { withTenant } from './tenant_router.js';
export async function listTenants(pool, ctx) {
  if (ctx.scope !== 'platform' || ctx.role !== 'owner') throw new Error('FORBIDDEN_ADMIN_TENANTS');
  // Platform admin reads tenants table WITHOUT tenant filter - only this path may do so.
  const q = await pool.query('SELECT id, slug, name, type, created_at FROM tenants ORDER BY created_at DESC LIMIT 100');
  return { tenants: q.rows };
}
export async function createTenant(pool, ctx, input) {
  if (ctx.scope !== 'platform' || ctx.role !== 'owner') throw new Error('FORBIDDEN_ADMIN_TENANTS');
  const slug = (input.slug || '').trim().toLowerCase();
  const name = (input.name || '').trim();
  if (!/^[a-z0-9][a-z0-9-]{2,50}$/.test(slug)) throw new Error('INVALID_SLUG');
  if (!name) throw new Error('EMPTY_NAME');
  if (!['store','platform'].includes(input.type)) throw new Error('INVALID_TENANT_TYPE');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Duplicate slug must fail - unique constraint on tenants.slug
    const t = await client.query(`INSERT INTO tenants (slug, name, type) VALUES ($1,$2,$3) RETURNING id, slug, name, type`, [slug, name, input.type]);
    const tenant = t.rows[0];
    // Audit in platform_tenant context (actor's tenant)
    await client.query(`INSERT INTO audit_log (tenant_id, actor_id, action, entity_type, entity_id, after_json) VALUES ($1,$2,'tenant.create','tenant',$3,$4)`, [ctx.tenantId, ctx.userId, String(tenant.id), JSON.stringify({ slug, name, type: input.type })]);
    await client.query('COMMIT');
    return { tenant };
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch {}
    if (e.code === '23505') throw new Error('SLUG_ALREADY_EXISTS');
    throw e;
  } finally { client.release(e); }
}
