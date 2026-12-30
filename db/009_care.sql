-- Care for people: blocking a customer, reporting a message, the platform's announcements, mail for what was not read, and being forgotten.

-- A customer this store no longer takes messages from. By the platform's own id for them, so a new chat does not get around it.
CREATE TABLE support.blocked_customers (
  tenant_id UUID NOT NULL REFERENCES support.tenants(id) ON DELETE CASCADE,
  customer_ref TEXT NOT NULL,
  customer_name TEXT NULL,
  reason TEXT NULL CHECK (length(reason) BETWEEN 1 AND 300),
  blocked_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, customer_ref)
);

-- One message that someone found harmful, copied as it was at that moment. The platform's managers read this copy and nothing else of the chat.
CREATE TABLE support.message_reports (
  tenant_id UUID NOT NULL REFERENCES support.tenants(id) ON DELETE CASCADE,  -- the store whose conversation it is in
  id UUID NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  conversation_id UUID NOT NULL,
  message_id UUID NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('abuse','fraud','spam','privacy','other')),
  note TEXT NULL CHECK (length(note) BETWEEN 1 AND 500),
  reporter_side TEXT NOT NULL CHECK (reporter_side IN ('customer','store')),
  reporter_id UUID NULL,
  reporter_name TEXT NOT NULL,
  about_side TEXT NOT NULL CHECK (about_side IN ('customer','store')),
  about_name TEXT NOT NULL,
  about_id UUID NULL,
  body TEXT NOT NULL,
  picture_id UUID NULL,
  written_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','removed','kept')),
  decided_by TEXT NULL,
  decided_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, message_id, reporter_side),                           -- once by each side
  FOREIGN KEY (tenant_id, conversation_id) REFERENCES support.conversations(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_reports_status ON support.message_reports (status, created_at DESC);
ALTER TABLE support.messages
  ADD COLUMN removed_at TIMESTAMPTZ NULL,                                  -- taken down after a report: its words and picture are gone from the row
  DROP CONSTRAINT messages_body_check,
  ADD CONSTRAINT messages_body_check CHECK (length(body) <= 5000 AND (length(body) >= 1 OR picture_id IS NOT NULL OR removed_at IS NOT NULL));

-- From the platform to its stores: to all of them, or to those with a mark the platform gave (a plan, a city).
ALTER TABLE support.tenants ADD COLUMN segments TEXT[] NOT NULL DEFAULT '{}';
CREATE TABLE support.announcements (
  tenant_id UUID NOT NULL REFERENCES support.tenants(id) ON DELETE CASCADE,
  id UUID NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 3000),
  segments TEXT[] NOT NULL DEFAULT '{}',                                   -- empty: every store
  made_by TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  withdrawn_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, idempotency_key)
);
-- Who it was sent to is fixed when it is sent, so "read by 12 of 40" keeps its meaning.
CREATE TABLE support.announcement_stores (
  announcement_id UUID NOT NULL REFERENCES support.announcements(id) ON DELETE CASCADE,
  tenant_id UUID NOT NULL REFERENCES support.tenants(id) ON DELETE CASCADE,
  read_at TIMESTAMPTZ NULL,
  read_by TEXT NULL,
  PRIMARY KEY (announcement_id, tenant_id)
);
CREATE INDEX idx_announcement_stores ON support.announcement_stores (tenant_id, announcement_id);

-- Mail: an address only where the platform gave one, and a person of a store may switch it off.
ALTER TABLE support.users ADD COLUMN email TEXT NULL CHECK (length(email) <= 254), ADD COLUMN mail_on BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE support.conversations ADD COLUMN customer_email TEXT NULL CHECK (length(customer_email) <= 254), ADD COLUMN page_url TEXT NULL CHECK (page_url ~ '^https?://' AND length(page_url) <= 1000);
CREATE TABLE support.mail_sent (                                            -- how far each reader was already told, so no message is mailed about twice
  tenant_id UUID NOT NULL,
  conversation_id UUID NOT NULL,
  reader TEXT NOT NULL,                                                    -- 'customer', or the person's id
  up_to_seq BIGINT NOT NULL,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  result TEXT NOT NULL CHECK (result IN ('sent','failed')),
  PRIMARY KEY (tenant_id, conversation_id, reader),
  FOREIGN KEY (tenant_id, conversation_id) REFERENCES support.conversations(tenant_id, id) ON DELETE CASCADE
);

ALTER TABLE support.push_jobs
  ADD COLUMN about_id UUID NULL,
  DROP CONSTRAINT push_jobs_reason_check,
  ADD CONSTRAINT push_jobs_reason_check CHECK (reason IN ('message','assigned','escalated','hello','external','ticket','ticket_late','report','announcement'));

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['blocked_customers','message_reports','announcements','announcement_stores','mail_sent'] LOOP
    EXECUTE format('ALTER TABLE support.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE support.%I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['mail_sent'] LOOP
    EXECUTE format($p$CREATE POLICY system_only ON support.%I USING (support.side() = 'system') WITH CHECK (support.side() = 'system')$p$, t);
  END LOOP;
END $$;

-- Whether a customer is blocked is the store's to know, and the customer's own chat may ask it about itself only through the service.
CREATE POLICY own_tenant ON support.blocked_customers
  USING (support.side() = 'system' OR (support.side() IN ('member','platform') AND tenant_id = support.tenant() AND support.setting('suspended') IS NULL))
  WITH CHECK (support.side() = 'system' OR (support.side() IN ('member','platform') AND tenant_id = support.tenant() AND support.setting('suspended') IS NULL AND support.role() <> 'viewer'));
-- The platform's managers read every report. Each side reads its own.
CREATE POLICY who_reads ON support.message_reports FOR SELECT USING (support.side() = 'system' OR (support.side() = 'platform' AND support.role() IN ('owner','admin'))
  OR (support.side() = 'member' AND tenant_id = support.tenant() AND reporter_side = 'store')
  OR (support.side() = 'customer' AND tenant_id = support.tenant() AND reporter_side = 'customer' AND conversation_id = support.setting('conversation_id')::uuid));
CREATE POLICY service_adds ON support.message_reports FOR INSERT WITH CHECK (support.side() = 'system');
CREATE POLICY service_decides ON support.message_reports FOR UPDATE USING (support.side() = 'system');
CREATE POLICY service_removes ON support.messages FOR UPDATE USING (support.side() = 'system') WITH CHECK (support.side() = 'system');
-- What someone wrote is never rewritten, not even by the service. It can only be taken down.
CREATE FUNCTION support.keep_message() RETURNS TRIGGER LANGUAGE plpgsql AS $$ BEGIN
  IF NEW.removed_at IS NULL OR NEW.body <> '' OR NEW.picture_id IS NOT NULL THEN RAISE EXCEPTION 'a message is not changed' USING ERRCODE = '42501'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER keep_message BEFORE UPDATE ON support.messages FOR EACH ROW EXECUTE FUNCTION support.keep_message();
-- An announcement is read by the platform's people and by the stores it was sent to, until it is taken back.
CREATE POLICY own_lines ON support.announcement_stores FOR SELECT USING (support.side() = 'system' OR support.side() = 'platform' OR (support.side() = 'member' AND tenant_id = support.tenant()));
CREATE POLICY service_adds ON support.announcement_stores FOR INSERT WITH CHECK (support.side() = 'system');
CREATE POLICY own_reading ON support.announcement_stores FOR UPDATE USING (support.side() = 'system' OR (support.side() = 'member' AND tenant_id = support.tenant()));
CREATE POLICY who_reads ON support.announcements FOR SELECT USING (support.side() = 'system' OR (support.side() = 'platform' AND tenant_id = support.tenant())
  OR (support.side() = 'member' AND withdrawn_at IS NULL AND EXISTS (SELECT 1 FROM support.announcement_stores s WHERE s.announcement_id = announcements.id AND s.tenant_id = support.tenant())));
CREATE POLICY managers_write ON support.announcements FOR INSERT WITH CHECK (support.side() = 'system' OR (support.side() = 'platform' AND tenant_id = support.tenant() AND support.role() IN ('owner','admin')));
CREATE POLICY managers_withdraw ON support.announcements FOR UPDATE USING (support.side() = 'system' OR (support.side() = 'platform' AND tenant_id = support.tenant() AND support.role() IN ('owner','admin')));
-- Forgetting a customer takes their conversations with it. Only the service does that, when the platform says so.
CREATE POLICY service_forgets ON support.conversations FOR DELETE USING (support.side() = 'system');

GRANT SELECT, INSERT, DELETE ON support.blocked_customers TO support_app;
GRANT SELECT, INSERT ON support.message_reports, support.announcements, support.announcement_stores TO support_app;
GRANT UPDATE (status, decided_by, decided_at, body, note, reporter_name, about_name, picture_id) ON support.message_reports TO support_app;
GRANT UPDATE (body, picture_id, extra, removed_at) ON support.messages TO support_app;
GRANT UPDATE (withdrawn_at) ON support.announcements TO support_app;
GRANT UPDATE (read_at, read_by) ON support.announcement_stores TO support_app;
GRANT SELECT, INSERT, UPDATE ON support.mail_sent TO support_app;
GRANT UPDATE (customer_email, page_url) ON support.conversations TO support_app;
GRANT DELETE ON support.conversations, support.rating_links, support.ticket_steps TO support_app;
-- Notes about a complaint go when the customer is forgotten, and only then.
CREATE POLICY service_forgets ON support.ticket_steps AS RESTRICTIVE FOR DELETE USING (support.side() = 'system');
