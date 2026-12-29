-- Who may see what, enforced by Postgres itself.
-- The service switches to the role support_app inside every transaction and sets the caller's identity
-- (see src/db.js). The role owns nothing and is no superuser, so these policies always apply to it.
-- With no identity set, every policy answers "no rows".

-- A role belongs to the whole Postgres server, so another database there may be creating it at this very moment.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'support_app') THEN CREATE ROLE support_app NOLOGIN; END IF;
EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL;
END $$;
-- The login role must be able to switch to it. Creating a role does not give that by itself (Postgres 16 and later).
DO $$ BEGIN
  IF NOT pg_has_role(current_user, 'support_app', 'SET') THEN EXECUTE format('GRANT support_app TO %I', current_user); END IF;
END $$;

GRANT USAGE ON SCHEMA support TO support_app;

CREATE FUNCTION support.setting(name TEXT) RETURNS TEXT LANGUAGE sql STABLE
  AS $$ SELECT nullif(current_setting('support.' || name, true), '') $$;
-- side: member (a store or platform person inside their own tenant), platform (platform staff towards stores),
-- customer, or system (the service's own work)
CREATE FUNCTION support.side() RETURNS TEXT LANGUAGE sql STABLE AS $$ SELECT support.setting('side') $$;
CREATE FUNCTION support.tenant() RETURNS UUID LANGUAGE sql STABLE AS $$ SELECT support.setting('tenant_id')::uuid $$;
CREATE FUNCTION support.actor() RETURNS UUID LANGUAGE sql STABLE AS $$ SELECT support.setting('user_id')::uuid $$;
CREATE FUNCTION support.role() RETURNS TEXT LANGUAGE sql STABLE AS $$ SELECT support.setting('role') $$;

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['tenants','users','tenant_members','conversations','conversation_participants','messages',
    'conversation_reads','tickets','ticket_conversations','knowledge_articles','outbox','audit_log'] LOOP
    EXECUTE format('ALTER TABLE support.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE support.%I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;

-- People and tenants: the service only. Handlers never read these tables with a caller's identity.
CREATE POLICY system_only ON support.tenants USING (support.side() = 'system') WITH CHECK (support.side() = 'system');
CREATE POLICY system_only ON support.users USING (support.side() = 'system') WITH CHECK (support.side() = 'system');
CREATE POLICY system_only ON support.tenant_members USING (support.side() = 'system') WITH CHECK (support.side() = 'system');

-- Participants carry no private text and are read by the conversations policy, so they are only tenant-bound.
CREATE POLICY same_tenant ON support.conversation_participants
  USING (support.side() = 'system' OR (support.side() IN ('member','platform') AND tenant_id = support.tenant()))
  WITH CHECK (support.side() = 'system' OR (support.side() IN ('member','platform') AND tenant_id = support.tenant()));

CREATE POLICY who_sees ON support.conversations FOR SELECT USING (
  support.side() = 'system'
  OR (support.side() = 'customer' AND kind = 'customer' AND tenant_id = support.tenant()
      AND id = support.setting('conversation_id')::uuid)
  -- platform staff towards every store: the support channel, and customer chats the store escalated
  OR (support.side() = 'platform' AND (
        (kind = 'support' AND (topic <> 'account' OR support.role() IN ('owner','admin')))
        OR escalated_at IS NOT NULL))
  -- people inside their own tenant
  OR (support.side() IN ('member','platform') AND tenant_id = support.tenant()
      AND (support.setting('suspended') IS NULL OR kind = 'support')
      AND (kind = 'customer'
        OR (kind = 'support' AND topic = 'account' AND support.role() = 'owner')
        OR (kind = 'support' AND topic = 'operations' AND support.role() IN ('owner','admin'))
        OR ((kind = 'team' OR topic = 'operations') AND EXISTS (
              SELECT 1 FROM support.conversation_participants p
              WHERE p.tenant_id = conversations.tenant_id AND p.conversation_id = conversations.id AND p.user_id = support.actor()))))
);
CREATE POLICY who_opens ON support.conversations FOR INSERT WITH CHECK (
  support.side() = 'system'
  OR (support.side() IN ('member','platform') AND tenant_id = support.tenant() AND kind IN ('support','team')
      AND (support.setting('suspended') IS NULL OR kind = 'support'))
  OR (support.side() = 'platform' AND kind = 'support')
);
-- Changing a row needs to see it first (who_sees), and it can't be moved to another tenant (the key is not updatable, below).
CREATE POLICY who_changes ON support.conversations FOR UPDATE USING (support.side() IS NOT NULL) WITH CHECK (support.side() IS NOT NULL);

-- A message is visible when its conversation is, and a note only to the side that wrote it.
CREATE POLICY who_reads ON support.messages FOR SELECT USING (
  support.side() = 'system'
  OR (EXISTS (SELECT 1 FROM support.conversations c WHERE c.tenant_id = messages.tenant_id AND c.id = messages.conversation_id)
      AND (visibility = 'public'
        OR (support.side() = 'member' AND sender_side = 'store')
        OR (support.side() = 'platform' AND sender_side = 'platform')))
);
-- The database, not the handler, decides which side a message is from.
CREATE POLICY who_writes ON support.messages FOR INSERT WITH CHECK (
  support.side() = 'system'
  OR (EXISTS (SELECT 1 FROM support.conversations c WHERE c.tenant_id = messages.tenant_id AND c.id = messages.conversation_id)
      AND ((support.side() = 'customer' AND sender_side = 'customer' AND sender_id IS NULL AND visibility = 'public')
        OR (support.side() = 'member' AND sender_side = 'store' AND sender_id = support.actor())
        OR (support.side() = 'platform' AND sender_side = 'platform' AND sender_id = support.actor())))
);

CREATE POLICY own_reads ON support.conversation_reads
  USING (support.side() = 'system' OR reader = coalesce(support.actor()::text, support.side()))
  WITH CHECK (support.side() = 'system' OR (reader = coalesce(support.actor()::text, support.side())
    AND EXISTS (SELECT 1 FROM support.conversations c WHERE c.tenant_id = conversation_reads.tenant_id AND c.id = conversation_reads.conversation_id)));

CREATE POLICY own_tenant ON support.tickets
  USING (support.side() IN ('member','platform') AND tenant_id = support.tenant() AND support.setting('suspended') IS NULL)
  WITH CHECK (support.side() IN ('member','platform') AND tenant_id = support.tenant() AND support.setting('suspended') IS NULL);
CREATE POLICY own_tenant ON support.ticket_conversations
  USING (support.side() IN ('member','platform') AND tenant_id = support.tenant())
  WITH CHECK (support.side() IN ('member','platform') AND tenant_id = support.tenant()
    AND EXISTS (SELECT 1 FROM support.conversations c WHERE c.tenant_id = ticket_conversations.tenant_id AND c.id = ticket_conversations.conversation_id));
CREATE POLICY own_tenant ON support.knowledge_articles
  USING (tenant_id = support.tenant() AND (support.side() IN ('member','platform') OR (support.side() = 'customer' AND status = 'published')))
  WITH CHECK (tenant_id = support.tenant() AND support.side() IN ('member','platform'));

-- Anyone may append an event or an audit line for what they do; only the service reads the events back.
CREATE POLICY append ON support.outbox FOR INSERT WITH CHECK (support.side() IS NOT NULL);
CREATE POLICY system_reads ON support.outbox FOR SELECT USING (support.side() = 'system');
CREATE POLICY system_marks ON support.outbox FOR UPDATE USING (support.side() = 'system');
CREATE POLICY system_prunes ON support.outbox FOR DELETE USING (support.side() = 'system');
CREATE POLICY append ON support.audit_log FOR INSERT WITH CHECK (support.side() IS NOT NULL);
CREATE POLICY own_tenant ON support.audit_log FOR SELECT
  USING (support.side() = 'system' OR (support.side() IN ('member','platform') AND tenant_id = support.tenant() AND support.role() IN ('owner','admin')));

-- Rights: no DELETE on messages, no UPDATE or DELETE on the audit log, for anyone the service acts as.
GRANT SELECT, INSERT, UPDATE ON support.tenants, support.users, support.tickets, support.knowledge_articles, support.conversation_reads TO support_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON support.tenant_members, support.outbox TO support_app;
GRANT SELECT, INSERT, DELETE ON support.conversation_participants TO support_app;
GRANT SELECT, INSERT ON support.conversations, support.messages, support.ticket_conversations, support.audit_log TO support_app;
GRANT UPDATE (status, assigned_to, escalated_at, escalated_by, last_seq, last_message_at, first_responded_at, sla_first_response_due_at,
  sla_resolution_due_at, sla_breached, updated_at) ON support.conversations TO support_app;
