// E2E against REAL Postgres - requires DATABASE_URL + seeded DB.
// If DB unreachable, test reports SKIP (not PASS) - never claim PASS from simulation.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from 'pg';
const DB = process.env.DATABASE_URL || 'postgres://postgres:postgres@localhost:5432/support';
test('E2E: DB reachable + tenant_members enforces membership', async (t) => {
  const c = new Client({ connectionString: DB });
  try { await c.connect(); } catch (e) { t.skip('DB unreachable - E2E SKIPPED, not passed: ' + e.message); return; }
  try {
    const r = await c.query('SELECT role FROM tenant_members WHERE tenant_id=$1 AND user_id=$2', ['22222222-2222-2222-2222-222222222222','00000000-0000-0000-0000-000000000002']);
    assert.equal(r.rows[0]?.role, 'agent');
    const r2 = await c.query('SELECT role FROM tenant_members WHERE tenant_id=$1 AND user_id=$2', ['22222222-2222-2222-2222-222222222222','00000000-0000-0000-0000-000000000099']);
    assert.equal(r2.rows.length, 0);
    const r3 = await c.query('SELECT role FROM tenant_members WHERE tenant_id=$1 AND user_id=$2', ['11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-000000000002']);
    assert.equal(r3.rows.length, 0, 'Agent must NOT be member of platform tenant');
  } finally { await c.end(); }
});
