-- Customer service over both sections: rating links, one page of ratings, complaints with an outcome, and the numbers.

-- A page a customer opens wears the store's own colour and logo, as the chat bubble does.
ALTER TABLE support.tenants
  ADD COLUMN brand_color TEXT NULL CHECK (brand_color ~ '^#[0-9a-fA-F]{6}$'),
  ADD COLUMN logo_url TEXT NULL CHECK (logo_url ~ '^https://' AND length(logo_url) <= 500);

-- A rating is about whoever owns the row (tenant_id): a store, or the platform itself for the service its team gave
-- a merchant or a customer. So the two never mix, and a store cannot read what was said about the platform's team.
-- A link opens without signing in and works once. The code is the only key to it.
CREATE TABLE support.rating_links (
  tenant_id UUID NOT NULL REFERENCES support.tenants(id) ON DELETE CASCADE,
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE CHECK (length(code) = 24),
  conversation_id UUID NULL,
  contact_id UUID NULL,
  customer_ref TEXT NULL,
  customer_name TEXT NULL,
  context_ref TEXT NULL,
  rater TEXT NULL CHECK (rater IN ('customer','merchant')),
  store_id UUID NULL REFERENCES support.tenants(id) ON DELETE SET NULL, -- about the platform: the store it came from
  made_by UUID NULL,                      -- null: made by the service or the host platform
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT now() + interval '30 days',
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (conversation_id) REFERENCES support.conversations(id) ON DELETE SET NULL, -- a store's, when the link is about the platform
  FOREIGN KEY (tenant_id, contact_id) REFERENCES support.contacts(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_rating_links_customer ON support.rating_links (tenant_id, customer_ref, context_ref);
CREATE INDEX idx_rating_links_contact ON support.rating_links (tenant_id, contact_id);
CREATE INDEX idx_rating_links_conversation ON support.rating_links (tenant_id, conversation_id);

-- Ratings from a link join the ones given in the chat, so a store reads all of them in one place.
ALTER TABLE support.ratings DROP CONSTRAINT ratings_pkey, DROP CONSTRAINT ratings_tenant_id_conversation_id_fkey;
ALTER TABLE support.ratings
  ALTER COLUMN conversation_id DROP NOT NULL,
  ADD COLUMN id UUID NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN source TEXT NOT NULL DEFAULT 'chat' CHECK (source IN ('chat','link')),
  ADD COLUMN link_id UUID NULL,
  ADD COLUMN contact_id UUID NULL,
  ADD COLUMN customer_name TEXT NULL,
  ADD COLUMN context_ref TEXT NULL,
  ADD COLUMN rater TEXT NULL CHECK (rater IN ('customer','merchant')),
  ADD COLUMN store_id UUID NULL REFERENCES support.tenants(id) ON DELETE SET NULL,
  ADD COLUMN more JSONB NULL,             -- what else a platform's own ratings hold, such as stars for the delivery, tags, or whether it was solved
  ADD COLUMN reply TEXT NULL CHECK (length(reply) BETWEEN 1 AND 500),
  ADD COLUMN replied_by TEXT NULL,
  ADD COLUMN replied_at TIMESTAMPTZ NULL,
  ADD PRIMARY KEY (tenant_id, id),
  ADD CONSTRAINT ratings_once_per_link UNIQUE (tenant_id, link_id),
  ADD FOREIGN KEY (conversation_id) REFERENCES support.conversations(id) ON DELETE SET NULL,
  ADD FOREIGN KEY (tenant_id, link_id) REFERENCES support.rating_links(tenant_id, id) ON DELETE SET NULL (link_id),
  ADD FOREIGN KEY (tenant_id, contact_id) REFERENCES support.contacts(tenant_id, id) ON DELETE SET NULL (contact_id);
CREATE INDEX idx_ratings_chat ON support.ratings (conversation_id, created_at DESC);
CREATE INDEX idx_ratings_recent ON support.ratings (tenant_id, created_at DESC, id DESC);
SELECT set_config('support.side', 'system', true);
UPDATE support.ratings r SET rater = 'customer', customer_name = c.customer_name, context_ref = c.context_ref FROM support.conversations c WHERE c.tenant_id = r.tenant_id AND c.id = r.conversation_id;

-- What was given stays as it was given: nobody changes a score, or a word of the comment. It can only be forgotten with the customer.
CREATE FUNCTION support.keep_rating() RETURNS TRIGGER LANGUAGE plpgsql AS $$ BEGIN
  IF NEW.score <> OLD.score OR NEW.tenant_id <> OLD.tenant_id OR (NEW.comment IS NOT NULL AND NEW.comment IS DISTINCT FROM OLD.comment) THEN
    RAISE EXCEPTION 'a rating is not changed' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER keep_rating BEFORE UPDATE ON support.ratings FOR EACH ROW EXECUTE FUNCTION support.keep_rating();

-- Complaints: a number the customer can quote, one person responsible, a date, and an outcome that is told to the customer.
ALTER TABLE support.tickets
  ADD COLUMN number INT NULL,
  ADD COLUMN details TEXT NULL CHECK (length(details) BETWEEN 1 AND 2000),
  ADD COLUMN source TEXT NOT NULL DEFAULT 'staff' CHECK (source IN ('staff','rating')),
  ADD COLUMN rating_id UUID NULL,
  ADD COLUMN conversation_id UUID NULL REFERENCES support.conversations(id) ON DELETE SET NULL, -- where the customer is told
  ADD COLUMN contact_id UUID NULL,
  ADD COLUMN customer_name TEXT NULL,
  ADD COLUMN context_ref TEXT NULL,
  ADD COLUMN assigned_to UUID NULL,
  ADD COLUMN due_at TIMESTAMPTZ NULL,
  ADD COLUMN late_at TIMESTAMPTZ NULL,      -- when the service noticed that the date had passed
  ADD COLUMN result TEXT NULL CHECK (length(result) BETWEEN 1 AND 1000),
  ADD COLUMN resolved_at TIMESTAMPTZ NULL,
  ADD COLUMN told_at TIMESTAMPTZ NULL,      -- when the customer was told the outcome
  ADD FOREIGN KEY (tenant_id, rating_id) REFERENCES support.ratings(tenant_id, id) ON DELETE SET NULL (rating_id),
  ADD FOREIGN KEY (tenant_id, contact_id) REFERENCES support.contacts(tenant_id, id) ON DELETE SET NULL (contact_id),
  ADD FOREIGN KEY (tenant_id, assigned_to) REFERENCES support.tenant_members(tenant_id, user_id) ON DELETE SET NULL (assigned_to);
DROP POLICY own_tenant ON support.tickets;
CREATE POLICY own_tenant ON support.tickets -- one that came from a rating of the platform's team is for its managers, and whoever they give it to
  USING (support.side() = 'system' OR (support.side() IN ('member','platform') AND tenant_id = support.tenant() AND support.setting('suspended') IS NULL
    AND (source <> 'rating' OR support.side() = 'member' OR support.role() IN ('owner','admin') OR assigned_to = support.actor())))
  WITH CHECK (support.side() = 'system' OR (support.side() IN ('member','platform') AND tenant_id = support.tenant() AND support.setting('suspended') IS NULL));
DROP POLICY own_tenant ON support.ticket_conversations;
CREATE POLICY own_tenant ON support.ticket_conversations
  USING (support.side() = 'system' OR (support.side() IN ('member','platform') AND tenant_id = support.tenant()))
  WITH CHECK (support.side() = 'system' OR (support.side() IN ('member','platform') AND tenant_id = support.tenant()
    AND EXISTS (SELECT 1 FROM support.conversations c WHERE c.tenant_id = ticket_conversations.tenant_id AND c.id = ticket_conversations.conversation_id)));
UPDATE support.tickets t SET number = n.n FROM (SELECT tenant_id, id, row_number() OVER (PARTITION BY tenant_id ORDER BY created_at, id) AS n FROM support.tickets) n WHERE n.tenant_id = t.tenant_id AND n.id = t.id;
UPDATE support.tickets t SET conversation_id = (SELECT conversation_id FROM support.ticket_conversations x WHERE x.tenant_id = t.tenant_id AND x.ticket_id = t.id ORDER BY created_at DESC LIMIT 1);
UPDATE support.tickets SET resolved_at = updated_at WHERE status IN ('resolved','closed');
ALTER TABLE support.tickets ALTER COLUMN number SET NOT NULL, ADD CONSTRAINT tickets_number UNIQUE (tenant_id, number);
CREATE INDEX idx_tickets_due ON support.tickets (due_at) WHERE late_at IS NULL AND status NOT IN ('resolved','closed');

-- What happened to a complaint, in order. Lines are added, never changed.
CREATE TABLE support.ticket_steps (
  tenant_id UUID NOT NULL,
  ticket_id UUID NOT NULL,
  id BIGINT GENERATED ALWAYS AS IDENTITY,
  kind TEXT NOT NULL CHECK (kind IN ('opened','note','status','assigned','due','result','told')),
  body TEXT NULL CHECK (length(body) <= 1000),
  actor_name TEXT NULL,                   -- null: the service itself
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, ticket_id, id),
  FOREIGN KEY (tenant_id, ticket_id) REFERENCES support.tickets(tenant_id, id) ON DELETE CASCADE
);

-- One round is one question of a customer: from their first message to the reply, to the closing. Writing again after that is a new round.
-- The minutes are open minutes: the night does not make a store look slow.
CREATE TABLE support.conversation_rounds (
  tenant_id UUID NOT NULL,
  conversation_id UUID NOT NULL,
  n INT NOT NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  replied_at TIMESTAMPTZ NULL,
  replied_by UUID NULL,
  reply_minutes INT NULL,
  closed_at TIMESTAMPTZ NULL,
  close_minutes INT NULL,
  PRIMARY KEY (tenant_id, conversation_id, n),
  FOREIGN KEY (tenant_id, conversation_id) REFERENCES support.conversations(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_rounds_time ON support.conversation_rounds (tenant_id, started_at);
INSERT INTO support.conversation_rounds (tenant_id, conversation_id, n, started_at, replied_at, reply_minutes, closed_at, close_minutes)
  SELECT tenant_id, id, 1, created_at, first_responded_at, floor(extract(epoch FROM first_responded_at - created_at) / 60), closed_at, floor(extract(epoch FROM closed_at - created_at) / 60)
  FROM support.conversations WHERE kind = 'customer' AND last_seq > 0 AND (first_responded_at IS NULL OR first_responded_at >= created_at);

-- Who has a conversation open right now, so two people do not answer the same customer.
CREATE TABLE support.conversation_viewers (
  tenant_id UUID NOT NULL,
  conversation_id UUID NOT NULL,
  user_id UUID NOT NULL,
  user_name TEXT NOT NULL,
  side TEXT NOT NULL,
  seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, conversation_id, user_id),
  FOREIGN KEY (tenant_id, conversation_id) REFERENCES support.conversations(tenant_id, id) ON DELETE CASCADE
);

-- Someone's reads are their own (002_rls.sql). This gives one number, how far the other end has read, and only to who can open the conversation.
CREATE FUNCTION support.read_by_others(t UUID, c UUID, who TEXT) RETURNS BIGINT LANGUAGE plpgsql AS $$
DECLARE result BIGINT; before TEXT := support.side(); BEGIN
  IF NOT EXISTS (SELECT 1 FROM support.conversations x WHERE x.tenant_id = t AND x.id = c) THEN RETURN 0; END IF;
  PERFORM set_config('support.side', 'system', true);
  SELECT coalesce(max(last_read_seq), 0) INTO result FROM support.conversation_reads r WHERE r.tenant_id = t AND r.conversation_id = c AND CASE WHEN who = 'customer' THEN r.reader = 'customer' ELSE r.reader <> who END;
  PERFORM set_config('support.side', before, true);
  RETURN result;
END $$;

ALTER TABLE support.push_jobs
  ADD COLUMN ticket_id UUID NULL,
  DROP CONSTRAINT push_jobs_reason_check,
  ADD CONSTRAINT push_jobs_reason_check CHECK (reason IN ('message','assigned','escalated','hello','external','ticket','ticket_late')),
  ADD FOREIGN KEY (tenant_id, ticket_id) REFERENCES support.tickets(tenant_id, id) ON DELETE CASCADE;

-- A message may be meant for later, such as asking for a rating some hours after the delivery.
ALTER TABLE support.external_messages ADD COLUMN planned_at TIMESTAMPTZ NOT NULL DEFAULT now();
UPDATE support.external_messages SET planned_at = created_at;

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['rating_links','ticket_steps','conversation_rounds','conversation_viewers'] LOOP
    EXECUTE format('ALTER TABLE support.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE support.%I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
  -- These two follow the conversation: whoever can open it.
  FOREACH t IN ARRAY ARRAY['conversation_rounds','conversation_viewers'] LOOP
    EXECUTE format($p$CREATE POLICY with_conversation ON support.%I
      USING (support.side() = 'system' OR EXISTS (SELECT 1 FROM support.conversations c WHERE c.tenant_id = %1$I.tenant_id AND c.id = %1$I.conversation_id))
      WITH CHECK (support.side() = 'system' OR EXISTS (SELECT 1 FROM support.conversations c WHERE c.tenant_id = %1$I.tenant_id AND c.id = %1$I.conversation_id))$p$, t);
  END LOOP;
END $$;
CREATE POLICY own_name ON support.conversation_viewers AS RESTRICTIVE FOR INSERT WITH CHECK (user_id = support.actor());

CREATE POLICY own_tenant ON support.rating_links
  USING (support.side() = 'system' OR (support.side() IN ('member','platform') AND tenant_id = support.tenant() AND support.setting('suspended') IS NULL))
  WITH CHECK (support.side() = 'system' OR (support.side() IN ('member','platform') AND tenant_id = support.tenant() AND support.setting('suspended') IS NULL));
CREATE POLICY with_ticket ON support.ticket_steps
  USING (support.side() = 'system' OR EXISTS (SELECT 1 FROM support.tickets t WHERE t.tenant_id = ticket_steps.tenant_id AND t.id = ticket_steps.ticket_id))
  WITH CHECK (support.side() = 'system' OR EXISTS (SELECT 1 FROM support.tickets t WHERE t.tenant_id = ticket_steps.tenant_id AND t.id = ticket_steps.ticket_id));

-- A store reads its own ratings, wherever they came from, and may answer them. The platform's own are for its owner and managers.
-- Nobody the service acts for can add one or remove one: only the service does, after checking that it was asked for.
DROP POLICY who_reads ON support.ratings;
CREATE POLICY who_reads ON support.ratings FOR SELECT USING (support.side() = 'system'
  OR (support.side() IN ('member','platform') AND tenant_id = support.tenant() AND support.setting('suspended') IS NULL AND (support.side() = 'member' OR support.role() IN ('owner','admin')))
  OR EXISTS (SELECT 1 FROM support.conversations c WHERE c.tenant_id = ratings.tenant_id AND c.id = ratings.conversation_id));
DROP POLICY customer_rates ON support.ratings; DROP POLICY customer_changes ON support.ratings;
CREATE POLICY service_adds ON support.ratings FOR INSERT WITH CHECK (support.side() = 'system');
CREATE POLICY own_answers ON support.ratings FOR UPDATE USING (support.side() = 'system' OR (support.side() IN ('member','platform') AND tenant_id = support.tenant() AND support.setting('suspended') IS NULL));

GRANT SELECT, INSERT, UPDATE ON support.rating_links, support.conversation_rounds, support.conversation_viewers TO support_app;
GRANT SELECT, INSERT ON support.ticket_steps TO support_app;
GRANT DELETE ON support.conversation_viewers TO support_app;
