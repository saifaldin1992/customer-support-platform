-- Instagram and Messenger on the automatic side. The tables of 005 already serve any app; these are the things those two bring:
-- customers come without a name, a link can say whose card they belong to, and a message can be taken back.

ALTER TABLE support.contact_accounts ADD COLUMN look_up_at TIMESTAMPTZ NULL; -- set while the service still has to ask the app who this is
CREATE INDEX idx_contact_accounts_look_up ON support.contact_accounts (look_up_at) WHERE look_up_at IS NOT NULL;

-- A link that ties the account it is opened from to a card. For one person, once, for a week.
CREATE TABLE support.contact_links (
  code TEXT PRIMARY KEY CHECK (code ~ '^[a-z2-9]{24}$'),
  tenant_id UUID NOT NULL,
  contact_id UUID NOT NULL,
  app TEXT NOT NULL,
  used_at TIMESTAMPTZ NULL,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT now() + interval '7 days',
  FOREIGN KEY (tenant_id, contact_id) REFERENCES support.contacts(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_contact_links_contact ON support.contact_links (tenant_id, contact_id);
ALTER TABLE support.contact_links ENABLE ROW LEVEL SECURITY; ALTER TABLE support.contact_links FORCE ROW LEVEL SECURITY;
CREATE POLICY own_tenant ON support.contact_links
  USING (support.side() = 'system' OR (support.side() IN ('member','platform') AND tenant_id = support.tenant() AND support.setting('suspended') IS NULL))
  WITH CHECK (support.side() = 'system' OR (support.side() IN ('member','platform') AND tenant_id = support.tenant() AND support.setting('suspended') IS NULL));
GRANT SELECT, INSERT, UPDATE ON support.contact_links TO support_app;

-- When a customer takes a message back, its words and picture go.
CREATE POLICY service_removes ON support.external_pictures AS RESTRICTIVE FOR DELETE USING (support.side() = 'system');
GRANT DELETE ON support.external_pictures TO support_app;
