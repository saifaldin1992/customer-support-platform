-- The external section, automatic: the service itself sends and receives on a messaging app.
-- Nothing here belongs to one app: WhatsApp is the first provider (src/providers), others use the same tables.

ALTER TABLE support.tenants ADD COLUMN external_auto_on BOOLEAN NOT NULL DEFAULT FALSE; -- costs money, so a store starts without it

-- A store's own number or page at a provider. Only the service reads this table: it holds the (sealed) access token.
CREATE TABLE support.channels (
  tenant_id UUID NOT NULL REFERENCES support.tenants(id) ON DELETE CASCADE,
  app TEXT NOT NULL CHECK (app ~ '^[a-z]{2,20}$'),
  provider TEXT NOT NULL,
  account_ref TEXT NOT NULL,              -- the provider's id for the number or page
  business_ref TEXT NULL,                 -- the provider's id for the business account that owns the templates
  display_address TEXT NULL,
  token_sealed TEXT NOT NULL,
  stopped_reason TEXT NULL,               -- set when the provider refuses the account itself; sending waits until someone fixes it
  daily_limit INT NOT NULL DEFAULT 200 CHECK (daily_limit BETWEEN 1 AND 100000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, app),
  UNIQUE (provider, account_ref)          -- an incoming message can only belong to one store
);

-- Someone may write without showing a phone number: the provider then gives only its own id for them.
ALTER TABLE support.contact_accounts
  ALTER COLUMN address DROP NOT NULL,
  ADD COLUMN user_ref TEXT NULL CHECK (length(user_ref) BETWEEN 1 AND 200),
  ADD COLUMN last_in_at TIMESTAMPTZ NULL,   -- their last message: an app lets a business write freely only for a while after it
  ADD COLUMN read_at TIMESTAMPTZ NULL,
  ADD COLUMN consent BOOLEAN NULL,          -- null: never asked. true: agreed to be written to first. false: asked us to stop
  ADD COLUMN consent_at TIMESTAMPTZ NULL,
  ADD COLUMN consent_from TEXT NULL CHECK (consent_from IN ('platform','staff','customer')),
  ADD CONSTRAINT contact_accounts_reachable CHECK (address IS NOT NULL OR user_ref IS NOT NULL),
  ADD CONSTRAINT contact_accounts_user_ref UNIQUE (tenant_id, app, user_ref);

-- A ready text as the app approved it. Its wording is frozen here: a changed text is a new version with its own approval.
CREATE TABLE support.templates (
  tenant_id UUID NOT NULL REFERENCES support.tenants(id) ON DELETE CASCADE,
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  app TEXT NOT NULL,
  ready_text TEXT NOT NULL,               -- the ready text's key or id
  version INT NOT NULL,
  name TEXT NOT NULL,
  language TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','paused')),
  category TEXT NOT NULL DEFAULT 'utility',
  reason TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, app, ready_text, version),
  UNIQUE (tenant_id, app, name, language)
);
-- Which ready texts go out by themselves when the platform reports the event of that name.
CREATE TABLE support.auto_texts (
  tenant_id UUID NOT NULL REFERENCES support.tenants(id) ON DELETE CASCADE,
  app TEXT NOT NULL,
  event TEXT NOT NULL,
  PRIMARY KEY (tenant_id, app, event)
);

-- Every message in or out. The status only says what the provider told us:
--   held     not sent, and why (reason): a person can send it by hand
--   queued   waiting for the worker        sending   handed over, no answer yet
--   unknown  the connection broke while handing it over: it may or may not have gone, so it is never tried again by itself
--   accepted, sent, delivered, read, failed   the provider's word
CREATE TABLE support.external_messages (
  tenant_id UUID NOT NULL,
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  contact_id UUID NOT NULL,
  account_id UUID NULL,
  app TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('in','out')),
  kind TEXT NOT NULL CHECK (kind IN ('text','template','picture','other')),
  body TEXT NOT NULL CHECK (length(body) <= 5000),
  template_id UUID NULL,
  template_values JSONB NULL,
  context_ref TEXT NULL,
  actor_id UUID NULL,                     -- null and direction out: sent by itself
  actor_name TEXT NULL,
  status TEXT NOT NULL CHECK (status IN ('received','held','queued','sending','unknown','accepted','sent','delivered','read','failed')),
  reason TEXT NULL,
  provider_message_id TEXT NULL,
  media_ref TEXT NULL,
  billable BOOLEAN NULL,
  charge_category TEXT NULL,
  attempts INT NOT NULL DEFAULT 0,
  due_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  idempotency_key TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, idempotency_key),
  UNIQUE (tenant_id, app, provider_message_id),
  FOREIGN KEY (tenant_id, contact_id) REFERENCES support.contacts(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, account_id) REFERENCES support.contact_accounts(tenant_id, id) ON DELETE SET NULL (account_id),
  FOREIGN KEY (tenant_id, template_id) REFERENCES support.templates(tenant_id, id)
);
CREATE TABLE support.external_pictures (
  tenant_id UUID NOT NULL,
  message_id UUID NOT NULL,
  width INT NOT NULL, height INT NOT NULL,
  bytes BYTEA NOT NULL CHECK (octet_length(bytes) <= 5242880),
  PRIMARY KEY (tenant_id, message_id),
  FOREIGN KEY (tenant_id, message_id) REFERENCES support.external_messages(tenant_id, id) ON DELETE CASCADE
);
ALTER TABLE support.external_pictures ALTER COLUMN bytes SET STORAGE EXTERNAL;
CREATE INDEX idx_external_messages_contact ON support.external_messages (tenant_id, contact_id, created_at DESC);
CREATE INDEX idx_external_messages_due ON support.external_messages (due_at) WHERE status IN ('queued','sending') OR media_ref IS NOT NULL;
CREATE INDEX idx_external_messages_day ON support.external_messages (tenant_id, app, created_at) WHERE direction = 'out';
CREATE INDEX idx_templates_name ON support.templates (app, name, language);

ALTER TABLE support.push_jobs ADD COLUMN contact_id UUID NULL REFERENCES support.contacts(id) ON DELETE CASCADE,
  DROP CONSTRAINT push_jobs_reason_check, ADD CONSTRAINT push_jobs_reason_check CHECK (reason IN ('message','assigned','escalated','hello','external'));

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['channels','templates','auto_texts','external_messages','external_pictures'] LOOP
    EXECUTE format('ALTER TABLE support.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE support.%I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
  -- As in 003: a store's customers are the store's alone, platform staff included.
  FOREACH t IN ARRAY ARRAY['templates','auto_texts','external_messages','external_pictures'] LOOP
    EXECUTE format($p$CREATE POLICY own_tenant ON support.%I
      USING (support.side() = 'system' OR (support.side() IN ('member','platform') AND tenant_id = support.tenant() AND support.setting('suspended') IS NULL))
      WITH CHECK (support.side() = 'system' OR (support.side() IN ('member','platform') AND tenant_id = support.tenant() AND support.setting('suspended') IS NULL))$p$, t);
  END LOOP;
END $$;
CREATE POLICY system_only ON support.channels USING (support.side() = 'system') WITH CHECK (support.side() = 'system');
-- A person can only write as themselves, and never invent a message from a customer or a delivery.
CREATE POLICY own_name ON support.external_messages AS RESTRICTIVE FOR INSERT WITH CHECK (support.side() = 'system'
  OR (direction = 'out' AND actor_id = support.actor() AND status = 'queued' AND provider_message_id IS NULL));
CREATE FUNCTION support.keep_message_truth() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN -- staff may move a message to a merged card, remove the number it went to, or take a held one off the list. Everything else is the provider's word.
  IF current_user = 'support_app' AND support.side() IS DISTINCT FROM 'system' AND (to_jsonb(NEW) - 'contact_id' - 'account_id' - 'reason') IS DISTINCT FROM (to_jsonb(OLD) - 'contact_id' - 'account_id' - 'reason') THEN
    RAISE insufficient_privilege USING MESSAGE = 'only the service records what happened to a message';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER keep_message_truth BEFORE UPDATE ON support.external_messages FOR EACH ROW EXECUTE FUNCTION support.keep_message_truth();

GRANT SELECT, INSERT, UPDATE, DELETE ON support.channels, support.auto_texts TO support_app;
GRANT SELECT, INSERT, UPDATE ON support.templates, support.external_messages TO support_app;
GRANT SELECT, INSERT ON support.external_pictures TO support_app;
