-- The external section: reaching a store's customers on messaging apps.
-- An app is a short name here, not a fixed list: adding one is a file in src/apps, never a change to these tables.

-- Which sections a store uses. Each one works without the other.
ALTER TABLE support.tenants
  ADD COLUMN internal_on BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN external_manual_on BOOLEAN NOT NULL DEFAULT TRUE;

-- One card per customer of a store, whichever apps they are on.
CREATE TABLE support.contacts (
  tenant_id UUID NOT NULL REFERENCES support.tenants(id) ON DELETE CASCADE,
  id UUID NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  external_ref TEXT NULL,                 -- the host platform's own id for this customer
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, external_ref)
);
-- Where the customer can be reached: a phone number, a username. One address belongs to one card of the store.
CREATE TABLE support.contact_accounts (
  tenant_id UUID NOT NULL,
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  contact_id UUID NOT NULL,
  app TEXT NOT NULL CHECK (app ~ '^[a-z]{2,20}$'),
  address TEXT NOT NULL CHECK (length(address) BETWEEN 1 AND 100),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, app, address),
  FOREIGN KEY (tenant_id, contact_id) REFERENCES support.contacts(tenant_id, id) ON DELETE CASCADE
);
-- What a message can be about, such as an order, with the facts that fill a ready text.
CREATE TABLE support.contact_contexts (
  tenant_id UUID NOT NULL,
  contact_id UUID NOT NULL,
  ref TEXT NOT NULL CHECK (length(ref) BETWEEN 1 AND 200),
  facts JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, contact_id, ref),
  FOREIGN KEY (tenant_id, contact_id) REFERENCES support.contacts(tenant_id, id) ON DELETE CASCADE
);
-- A store's own wording. A row with a key replaces the built-in text of that key (src/modules/ready_texts.js).
CREATE TABLE support.ready_texts (
  tenant_id UUID NOT NULL REFERENCES support.tenants(id) ON DELETE CASCADE,
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  key TEXT NULL,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 100),
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 1000),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, key)
);
-- The store's own number and pages, for links a customer can press to write first.
CREATE TABLE support.store_accounts (
  tenant_id UUID NOT NULL REFERENCES support.tenants(id) ON DELETE CASCADE,
  app TEXT NOT NULL CHECK (app ~ '^[a-z]{2,20}$'),
  address TEXT NOT NULL CHECK (length(address) BETWEEN 1 AND 100),
  PRIMARY KEY (tenant_id, app)
);
-- Who opened which message to whom. "Opened" is all a link can know: the person presses send in the app itself,
-- and may tell us afterwards (said_sent). Nothing here ever claims that a message arrived.
CREATE TABLE support.external_log (
  tenant_id UUID NOT NULL,
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  contact_id UUID NOT NULL,
  app TEXT NOT NULL,
  address TEXT NOT NULL,
  actor_id UUID NOT NULL,
  actor_name TEXT NOT NULL,
  body TEXT NOT NULL CHECK (length(body) <= 1500),
  context_ref TEXT NULL,
  said_sent BOOLEAN NULL,
  idempotency_key TEXT NOT NULL,
  opened_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, actor_id, idempotency_key),
  FOREIGN KEY (tenant_id, contact_id) REFERENCES support.contacts(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_contacts_recent ON support.contacts (tenant_id, updated_at DESC, id DESC);
CREATE INDEX idx_contact_accounts_contact ON support.contact_accounts (tenant_id, contact_id);
CREATE INDEX idx_external_log_contact ON support.external_log (tenant_id, contact_id, opened_at DESC);

-- A store's customers and their numbers are the store's alone: platform staff do not see them, escalated or not.
-- (Platform staff use the same tables for their own tenant, to reach stores.)
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['contacts','contact_accounts','contact_contexts','ready_texts','store_accounts','external_log'] LOOP
    EXECUTE format('ALTER TABLE support.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE support.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY own_tenant ON support.%I
      USING (support.side() = 'system' OR (support.side() IN ('member','platform') AND tenant_id = support.tenant() AND support.setting('suspended') IS NULL))
      WITH CHECK (support.side() = 'system' OR (support.side() IN ('member','platform') AND tenant_id = support.tenant() AND support.setting('suspended') IS NULL))$p$, t);
  END LOOP;
END $$;
-- A line in the log carries the name of whoever wrote it.
CREATE POLICY own_name ON support.external_log AS RESTRICTIVE FOR INSERT WITH CHECK (support.side() = 'system' OR actor_id = support.actor());
CREATE POLICY own_word ON support.external_log AS RESTRICTIVE FOR UPDATE USING (support.side() = 'system' OR actor_id = support.actor());

GRANT SELECT, INSERT, UPDATE, DELETE ON support.contacts, support.contact_accounts, support.contact_contexts, support.ready_texts, support.store_accounts TO support_app;
GRANT SELECT, INSERT ON support.external_log TO support_app;
GRANT UPDATE (said_sent, contact_id) ON support.external_log TO support_app;
