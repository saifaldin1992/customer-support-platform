// Stores as the platform owner sees them, and the people inside one's own tenant.
import { asSystem, audit } from '../db.js';
import { LANGUAGES } from '../lang/index.js';
import { fail } from '../errors.js';

const ownerOnly = (ctx) => { if (ctx.side !== 'platform' || ctx.role !== 'owner') fail(403, 'FORBIDDEN'); };
export async function listTenants(pool, ctx) {
  ownerOnly(ctx);
  return asSystem(pool, async (c) => ({ tenants: (await c.query('SELECT id, slug, name, type, status, external_ref, created_at FROM support.tenants ORDER BY created_at DESC LIMIT 200')).rows }));
}
export async function createTenant(pool, ctx, input) {
  ownerOnly(ctx);
  const slug = String(input.slug || '').trim().toLowerCase();
  const name = String(input.name || '').trim();
  if (!/^[a-z0-9][a-z0-9-]{2,50}$/.test(slug)) fail(400, 'INVALID_SLUG');
  if (!name || name.length > 200) fail(400, 'INVALID_NAME');
  return asSystem(pool, async (c) => {
    const tenant = (await c.query("INSERT INTO support.tenants (slug, name, type) VALUES ($1,$2,'store') RETURNING id, slug, name, type, status", [slug, name])).rows[0];
    await audit(c, ctx, ctx.tenantId, 'tenant.create', 'tenant', tenant.id, null, { slug, name });
    return { tenant };
  });
}
// What a person decides for themselves: the language of their screens and mail, and whether they get mail at all.
export async function setOwn(pool, ctx, { language, mail }) {
  if (language !== undefined && !LANGUAGES.includes(language)) fail(400, 'INVALID_LANGUAGE'); if (mail !== undefined && typeof mail !== 'boolean') fail(400, 'INVALID_VALUE');
  await asSystem(pool, (c) => c.query('UPDATE support.users SET language = coalesce($2, language), mail_on = coalesce($3, mail_on) WHERE id = $1', [ctx.userId, language ?? null, mail ?? null]));
  return { language: language ?? ctx.language, mail: mail ?? ctx.mailOn };
}
export const listMembers = (pool, ctx) => asSystem(pool, async (c) => ({
  members: (await c.query('SELECT m.user_id AS id, u.display_name AS name, m.role FROM support.tenant_members m JOIN support.users u ON u.id = m.user_id WHERE m.tenant_id = $1 ORDER BY u.display_name LIMIT 500', [ctx.tenantId])).rows,
}));
