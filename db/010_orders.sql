-- Orders inside the chat. The host platform still owns them: products, prices and stock are its own. The service keeps what it was
-- told about an order, so a customer can follow it, a store can see what the customer ordered before, and both hear when it changes.

ALTER TABLE support.contact_contexts
  ADD COLUMN state TEXT NULL CHECK (state IN ('new','preparing','on_the_way','delivered','cancelled','returned')), -- null: the platform gives only words (facts.status)
  ADD COLUMN state_at TIMESTAMPTZ NULL,
  ADD COLUMN placed_at TIMESTAMPTZ NULL,
  ADD COLUMN items JSONB NOT NULL DEFAULT '[]',        -- [{"name","quantity","price"}], as people read them
  ADD COLUMN amount NUMERIC NULL CHECK (amount >= 0),  -- the total as a number, for adding up; facts.total is how it is shown
  ADD COLUMN currency TEXT NULL CHECK (length(currency) BETWEEN 1 AND 20),
  ADD COLUMN reason TEXT NULL CHECK (length(reason) BETWEEN 1 AND 300),      -- why it was cancelled or came back, in words the customer reads
  ADD COLUMN store_note TEXT NULL CHECK (length(store_note) BETWEEN 1 AND 500), -- for the store alone: never in anything a customer can open
  ADD COLUMN url TEXT NULL CHECK (url ~ '^https?://' AND length(url) <= 1000);  -- the order's page in the platform, for staff
CREATE INDEX idx_contact_contexts_recent ON support.contact_contexts (tenant_id, contact_id, (coalesce(placed_at, updated_at)) DESC);

-- What happened to an order, in order.
CREATE TABLE support.order_steps (
  tenant_id UUID NOT NULL,
  contact_id UUID NOT NULL,
  ref TEXT NOT NULL,
  id BIGINT GENERATED ALWAYS AS IDENTITY,
  state TEXT NOT NULL,
  at TIMESTAMPTZ NOT NULL,
  tell BOOLEAN NOT NULL DEFAULT FALSE,    -- still to be told on the customer's own app; the worker does it and clears this
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, contact_id, ref) REFERENCES support.contact_contexts(tenant_id, contact_id, ref) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX idx_order_steps_order ON support.order_steps (tenant_id, contact_id, ref, id);
CREATE INDEX idx_order_steps_tell ON support.order_steps (id) WHERE tell;

-- A link that opens one order's state without signing in, for customers on the messaging apps. The code is the only key to it.
CREATE TABLE support.order_links (
  code TEXT PRIMARY KEY CHECK (code ~ '^[a-z2-9]{24}$'),
  tenant_id UUID NOT NULL,
  contact_id UUID NOT NULL,
  ref TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT now() + interval '60 days',
  FOREIGN KEY (tenant_id, contact_id, ref) REFERENCES support.contact_contexts(tenant_id, contact_id, ref) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX idx_order_links_order ON support.order_links (tenant_id, contact_id, ref);

-- A customer's own phone or browser, switched on from the page behind that link, to ring when one of their orders changes.
CREATE TABLE support.customer_devices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  contact_id UUID NOT NULL,
  endpoint TEXT NOT NULL CHECK (length(endpoint) <= 2000),
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  language TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, contact_id, endpoint),
  FOREIGN KEY (tenant_id, contact_id) REFERENCES support.contacts(tenant_id, id) ON DELETE CASCADE
);
ALTER TABLE support.push_jobs
  ADD COLUMN step_id BIGINT NULL,
  DROP CONSTRAINT push_jobs_reason_check,
  ADD CONSTRAINT push_jobs_reason_check CHECK (reason IN ('message','assigned','escalated','hello','external','ticket','ticket_late','report','announcement','external_assigned','order')),
  ADD FOREIGN KEY (tenant_id, step_id) REFERENCES support.order_steps(tenant_id, id) ON DELETE CASCADE;

-- An order a person asked for from a chat. Written down before the platform is asked, so trying again after a lost connection carries
-- the same id and cannot make a second order.
CREATE TABLE support.order_requests (
  tenant_id UUID NOT NULL REFERENCES support.tenants(id) ON DELETE CASCADE,
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  contact_id UUID NOT NULL,
  actor_id UUID NOT NULL,
  idempotency_key TEXT NOT NULL,
  asked TEXT NOT NULL,                    -- a fingerprint of what was asked, not the words: the same key cannot carry another order
  order_ref TEXT NULL,                    -- set once the platform made it
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, actor_id, idempotency_key),
  FOREIGN KEY (tenant_id, contact_id) REFERENCES support.contacts(tenant_id, id) ON DELETE CASCADE
);

-- Which changes of an order the store does not want written to the customer's chat. The rest are written by themselves.
ALTER TABLE support.tenants ADD COLUMN quiet_orders TEXT[] NOT NULL DEFAULT '{preparing}';

-- One person responsible for a customer in the external section, as in the internal one, and a line saying who passed it to whom.
ALTER TABLE support.contacts ADD COLUMN assigned_to UUID NULL,
  ADD FOREIGN KEY (tenant_id, assigned_to) REFERENCES support.tenant_members(tenant_id, user_id) ON DELETE SET NULL (assigned_to);
CREATE TABLE support.contact_moves (
  tenant_id UUID NOT NULL,
  id BIGINT GENERATED ALWAYS AS IDENTITY,
  contact_id UUID NOT NULL,
  actor_name TEXT NOT NULL,
  to_name TEXT NULL,                      -- null: nobody is responsible any more
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, contact_id) REFERENCES support.contacts(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_contact_moves_contact ON support.contact_moves (tenant_id, contact_id, created_at);

DO $$
DECLARE t TEXT;
BEGIN -- As the cards they belong to: a store's customers are the store's alone, platform staff included.
  FOREACH t IN ARRAY ARRAY['order_steps','order_links','order_requests','contact_moves'] LOOP
    EXECUTE format('ALTER TABLE support.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE support.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY own_tenant ON support.%I
      USING (support.side() = 'system' OR (support.side() IN ('member','platform') AND tenant_id = support.tenant() AND support.setting('suspended') IS NULL))
      WITH CHECK (support.side() = 'system' OR (support.side() IN ('member','platform') AND tenant_id = support.tenant() AND support.setting('suspended') IS NULL))$p$, t);
  END LOOP;
END $$;
ALTER TABLE support.customer_devices ENABLE ROW LEVEL SECURITY; ALTER TABLE support.customer_devices FORCE ROW LEVEL SECURITY;
CREATE POLICY system_only ON support.customer_devices USING (support.side() = 'system') WITH CHECK (support.side() = 'system');
CREATE POLICY own_name ON support.order_requests AS RESTRICTIVE FOR INSERT WITH CHECK (support.side() = 'system' OR actor_id = support.actor());
GRANT SELECT, INSERT, UPDATE, DELETE ON support.order_steps, support.customer_devices TO support_app;
GRANT SELECT, INSERT, UPDATE ON support.order_links, support.order_requests, support.contact_moves TO support_app;
