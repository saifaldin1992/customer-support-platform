-- Messaging service schema. Everything lives in its own Postgres schema ("support"),
-- so the service can use a database of its own or share the host platform's database without clashing.
-- Tenant isolation: composite keys (tenant_id, id) here, row level security in 002_rls.sql.

CREATE SCHEMA IF NOT EXISTS support;

CREATE TABLE support.tenants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('platform','store')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','archived')),
  external_ref TEXT UNIQUE,               -- the host platform's own id for this store
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE support.users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  external_ref TEXT UNIQUE,               -- the host platform's own id for this person
  display_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE support.tenant_members (
  tenant_id UUID NOT NULL REFERENCES support.tenants(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES support.users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner','admin','agent','viewer')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id)
);

-- kind says who is talking:
--   customer: a store and its customer
--   support:  the platform and a store (topic account = store owner only, topic operations = store managers)
--   team:     people inside one tenant, only those added to it
CREATE TABLE support.conversations (
  tenant_id UUID NOT NULL REFERENCES support.tenants(id) ON DELETE CASCADE,
  id UUID NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('customer','support','team')),
  topic TEXT NULL CHECK (topic IN ('account','operations')),
  title TEXT NULL,
  channel TEXT NOT NULL DEFAULT 'widget' CHECK (channel IN ('widget','email','whatsapp','api')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','pending','closed')),
  customer_ref TEXT NULL,
  customer_name TEXT NULL,
  context_ref TEXT NULL,                  -- what the customer writes about, such as an order number
  assigned_to UUID NULL,
  created_by UUID NULL,
  escalated_at TIMESTAMPTZ NULL,          -- set by the store; from then on platform staff can read it
  escalated_by UUID NULL,
  last_seq BIGINT NOT NULL DEFAULT 0,
  last_message_at TIMESTAMPTZ NULL,
  first_responded_at TIMESTAMPTZ NULL,
  sla_first_response_due_at TIMESTAMPTZ NULL,
  sla_resolution_due_at TIMESTAMPTZ NULL,
  sla_breached BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, assigned_to) REFERENCES support.tenant_members(tenant_id, user_id) ON DELETE SET NULL (assigned_to),
  CHECK ((kind = 'support') = (topic IS NOT NULL)),
  CHECK (escalated_at IS NULL OR kind = 'customer')
);

CREATE TABLE support.conversation_participants (
  tenant_id UUID NOT NULL,
  conversation_id UUID NOT NULL,
  user_id UUID NOT NULL,
  added_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, conversation_id, user_id),
  FOREIGN KEY (tenant_id, conversation_id) REFERENCES support.conversations(tenant_id, id) ON DELETE CASCADE,
  -- only a member of the same tenant can be added, and leaving the tenant removes them
  FOREIGN KEY (tenant_id, user_id) REFERENCES support.tenant_members(tenant_id, user_id) ON DELETE CASCADE
);

CREATE TABLE support.messages (
  tenant_id UUID NOT NULL,
  conversation_id UUID NOT NULL,
  sequence_number BIGINT NOT NULL,
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  sender_side TEXT NOT NULL CHECK (sender_side IN ('customer','store','platform','system')),
  sender_id UUID NULL,
  sender_name TEXT NOT NULL,
  visibility TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public','note')),
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 5000),
  idempotency_key TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, conversation_id, sequence_number),
  FOREIGN KEY (tenant_id, conversation_id) REFERENCES support.conversations(tenant_id, id) ON DELETE CASCADE,
  UNIQUE (tenant_id, conversation_id, idempotency_key)
);

CREATE TABLE support.conversation_reads (
  tenant_id UUID NOT NULL,
  conversation_id UUID NOT NULL,
  reader TEXT NOT NULL,                   -- a user id, or 'customer'
  last_read_seq BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, conversation_id, reader),
  FOREIGN KEY (tenant_id, conversation_id) REFERENCES support.conversations(tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE support.tickets (
  tenant_id UUID NOT NULL REFERENCES support.tenants(id) ON DELETE CASCADE,
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','waiting','resolved','closed')),
  priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low','medium','high','urgent')),
  created_by UUID NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id)
);

CREATE TABLE support.ticket_conversations (
  tenant_id UUID NOT NULL,
  ticket_id UUID NOT NULL,
  conversation_id UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, ticket_id, conversation_id),
  FOREIGN KEY (tenant_id, ticket_id) REFERENCES support.tickets(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, conversation_id) REFERENCES support.conversations(tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE support.knowledge_articles (
  tenant_id UUID NOT NULL REFERENCES support.tenants(id) ON DELETE CASCADE,
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id)
);

-- Events for the host platform. Written in the same transaction as the change they describe,
-- delivered later by src/worker.js, so an event is neither lost nor sent for a change that was rolled back.
CREATE TABLE support.outbox (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id UUID NOT NULL,
  event_id UUID NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  event_type TEXT NOT NULL,
  payload JSONB NOT NULL,
  attempts INT NOT NULL DEFAULT 0,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  published_at TIMESTAMPTZ NULL,
  failed_at TIMESTAMPTZ NULL,
  last_error TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE support.audit_log (
  tenant_id UUID NOT NULL,
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  actor_id UUID NULL,
  actor_side TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id UUID NOT NULL,
  before_json JSONB NULL,
  after_json JSONB NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id)
);

CREATE INDEX idx_conversations_inbox ON support.conversations (tenant_id, kind, status, last_message_at DESC);
CREATE INDEX idx_conversations_platform ON support.conversations (last_message_at DESC) WHERE kind = 'support' OR escalated_at IS NOT NULL;
CREATE UNIQUE INDEX idx_conversations_one_open_per_topic ON support.conversations (tenant_id, customer_ref, coalesce(context_ref, ''))
  WHERE kind = 'customer' AND status <> 'closed' AND customer_ref IS NOT NULL;
CREATE INDEX idx_conversations_sla ON support.conversations (sla_first_response_due_at, sla_resolution_due_at)
  WHERE NOT sla_breached AND status <> 'closed';
CREATE INDEX idx_participants_user ON support.conversation_participants (tenant_id, user_id);
CREATE INDEX idx_outbox_due ON support.outbox (next_attempt_at, id) WHERE published_at IS NULL AND failed_at IS NULL;
CREATE INDEX idx_audit_tenant_time ON support.audit_log (tenant_id, created_at DESC);
