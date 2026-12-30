-- The button assistant that answers a customer before a person does, and the languages of stores, people and customers.

-- Which language to write in when the service itself writes. Left empty: the store's; and a store's is Arabic unless it says otherwise.
ALTER TABLE support.tenants ADD COLUMN language TEXT NOT NULL DEFAULT 'ar' CHECK (language IN ('ar','en','ckb'));
ALTER TABLE support.users ADD COLUMN language TEXT NULL CHECK (language IN ('ar','en','ckb'));

-- Off until the store, or the platform for it, switches it on.
CREATE TABLE support.assistant_settings (
  tenant_id UUID PRIMARY KEY REFERENCES support.tenants(id) ON DELETE CASCADE,
  is_on BOOLEAN NOT NULL DEFAULT FALSE,
  delivery_text TEXT NULL CHECK (length(delivery_text) BETWEEN 1 AND 1000),   -- what it says when asked about delivery; without it, a person answers
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE support.conversations
  ADD COLUMN language TEXT NULL CHECK (language IN ('ar','en','ckb')),
  ADD COLUMN assistant TEXT NULL CHECK (assistant IN ('on','done')),          -- on: it is answering, and nobody is waited for yet. done: handed to a person
  ADD COLUMN assistant_misses SMALLINT NOT NULL DEFAULT 0,
  ADD COLUMN assistant_note JSONB NULL;                                       -- what the customer wanted when it handed over: {"want":"cancel","order":"1042"}
-- What a message of the assistant shows beside its words: the customer's own orders, or answers to choose from.
ALTER TABLE support.messages ADD COLUMN extra JSONB NULL, ADD CONSTRAINT extra_is_the_service_s CHECK (extra IS NULL OR sender_side = 'system');
CREATE INDEX idx_conversations_assistant ON support.conversations (last_message_at) WHERE assistant = 'on' AND status <> 'closed';

ALTER TABLE support.assistant_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE support.assistant_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY own_tenant ON support.assistant_settings FOR SELECT USING (support.side() = 'system' OR tenant_id = support.tenant());
CREATE POLICY managers_add ON support.assistant_settings FOR INSERT WITH CHECK (support.side() = 'system' OR (support.side() = 'member' AND tenant_id = support.tenant() AND support.role() IN ('owner','admin')));
CREATE POLICY managers_change ON support.assistant_settings FOR UPDATE USING (support.side() = 'system' OR (support.side() = 'member' AND tenant_id = support.tenant() AND support.role() IN ('owner','admin')));
DROP POLICY own_tenant ON support.knowledge_articles;
CREATE POLICY own_tenant ON support.knowledge_articles
  USING (support.side() = 'system' OR (tenant_id = support.tenant() AND (support.side() IN ('member','platform') OR (support.side() = 'customer' AND status = 'published'))))
  WITH CHECK (support.side() = 'system' OR (tenant_id = support.tenant() AND support.side() IN ('member','platform')));

GRANT SELECT, INSERT, UPDATE ON support.assistant_settings TO support_app;
GRANT UPDATE (assistant, assistant_misses, assistant_note, language) ON support.conversations TO support_app;
