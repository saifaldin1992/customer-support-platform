-- Phase 3 - Step 1: RLS + Roles
-- App must SET app.tenant_id per transaction. No direct table access without RLS.

ALTER TABLE conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE ticket_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE knowledge_articles ENABLE ROW LEVEL SECURITY;

-- SET LOCAL app.tenant_id = '<tenant-uuid>';

CREATE POLICY tenant_isolation_conversations ON conversations
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE POLICY tenant_isolation_tickets ON tickets
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE POLICY tenant_isolation_ticket_convs ON ticket_conversations
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE POLICY tenant_isolation_messages ON messages
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE POLICY tenant_isolation_outbox ON outbox
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE POLICY tenant_isolation_audit ON audit_log
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE POLICY tenant_isolation_knowledge ON knowledge_articles
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

-- App role: SELECT, INSERT, UPDATE on business tables, but NEVER UPDATE/DELETE audit_log
-- GRANT SELECT, INSERT, UPDATE ON conversations, tickets, ticket_conversations, messages, outbox, knowledge_articles TO app_role;
-- GRANT SELECT, INSERT ON audit_log TO app_role;
-- REVOKE UPDATE, DELETE ON audit_log FROM app_role;

-- Acceptance proofs still required (NOT done by this file):
-- 1) 57014: statement_timeout -> ROLLBACK, no partial message/outbox
-- 2) 25P04: discard connection after timeout
-- 3) Audit COMMIT failure -> Fail-Closed, whole transaction rolls back
-- 4) Sync replica in different AZ with synchronous_commit = remote_apply
