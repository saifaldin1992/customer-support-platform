// Turns a token into the identity the database policies work with.
import { asSystem } from './db.js';
import { verifyStaffToken, verifyCustomerToken } from './auth.js';
import { fail } from './errors.js';

export async function staffIdentity(pool, token, secret) {
  const claims = verifyStaffToken(token, secret);
  const row = await asSystem(pool, async (c) => (await c.query(
    `SELECT m.role, u.display_name, u.language, u.mail_on, t.type, t.status, t.name, t.language AS store_language, t.internal_on, t.external_manual_on, t.external_auto_on FROM support.tenant_members m
     JOIN support.users u ON u.id = m.user_id JOIN support.tenants t ON t.id = m.tenant_id WHERE m.tenant_id = $1 AND m.user_id = $2`,
    [claims.tenantId, claims.userId])).rows[0]);
  if (!row) fail(403, 'NOT_A_MEMBER');
  if (row.status === 'archived' || (row.status === 'suspended' && row.type === 'platform')) fail(403, 'TENANT_NOT_ACTIVE');
  return {
    side: row.type === 'platform' ? 'platform' : 'member', // from the database, never from the token
    tenantId: claims.tenantId, tenantName: row.name, userId: claims.userId, userName: row.display_name, role: row.role, language: row.language || row.store_language, storeLanguage: row.store_language, mailOn: row.mail_on,
    sections: { internal: row.internal_on, externalManual: row.external_manual_on, externalAuto: row.external_auto_on },
    suspended: row.status === 'suspended', // a suspended store can still talk to the platform, and nothing else
  };
}

export async function customerIdentity(pool, token, secret) {
  const { tenantId, conversationId } = verifyCustomerToken(token, secret);
  const tenant = await asSystem(pool, async (c) => (await c.query(`SELECT t.name, t.status, t.internal_on, t.language, EXISTS (SELECT 1 FROM support.blocked_customers b JOIN support.conversations c ON c.tenant_id = b.tenant_id AND c.customer_ref = b.customer_ref
       WHERE c.id = $2 AND b.tenant_id = t.id) AS blocked FROM support.tenants t WHERE t.id = $1`, [tenantId, conversationId])).rows[0]);
  if (!tenant || tenant.status !== 'active' || !tenant.internal_on) fail(403, 'TENANT_NOT_ACTIVE');
  return { side: 'customer', tenantId, tenantName: tenant.name, conversationId, language: tenant.language, blocked: tenant.blocked };
}
