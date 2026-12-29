-- Daily work in the internal section: pictures, ready replies, phone notifications, opening hours, rating.

-- Pictures live beside their messages, under the same access rules, so no outside storage or key is needed.
CREATE TABLE support.pictures (
  tenant_id UUID NOT NULL,
  conversation_id UUID NOT NULL,
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  sender_side TEXT NOT NULL CHECK (sender_side IN ('customer','store','platform')),
  sender_id UUID NULL,
  visibility TEXT NOT NULL CHECK (visibility IN ('public','note')),
  width INT NOT NULL CHECK (width BETWEEN 1 AND 10000),
  height INT NOT NULL CHECK (height BETWEEN 1 AND 10000),
  bytes BYTEA NOT NULL CHECK (octet_length(bytes) <= 2097152),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, conversation_id, id, sender_side, visibility),
  FOREIGN KEY (tenant_id, conversation_id) REFERENCES support.conversations(tenant_id, id) ON DELETE CASCADE
);
ALTER TABLE support.pictures ALTER COLUMN bytes SET STORAGE EXTERNAL; -- JPEG does not compress again
CREATE INDEX idx_pictures_recent ON support.pictures (tenant_id, conversation_id, created_at);
CREATE INDEX idx_pictures_age ON support.pictures (created_at);

-- A message holds words, a picture, or both. The key makes it the same conversation, the same side and the same
-- visibility as the upload: a picture sent as an internal note can never be passed on as a public message.
ALTER TABLE support.messages
  ADD COLUMN picture_id UUID NULL,
  DROP CONSTRAINT messages_body_check,
  ADD CONSTRAINT messages_body_check CHECK (length(body) <= 5000 AND (length(body) >= 1 OR picture_id IS NOT NULL)),
  ADD CONSTRAINT messages_picture_once UNIQUE (tenant_id, picture_id),
  ADD CONSTRAINT messages_picture_fkey FOREIGN KEY (tenant_id, conversation_id, picture_id, sender_side, visibility)
    REFERENCES support.pictures (tenant_id, conversation_id, id, sender_side, visibility);

ALTER TABLE support.conversations
  ADD COLUMN closed_at TIMESTAMPTZ NULL,
  ADD COLUMN away_sent_at TIMESTAMPTZ NULL;       -- when the out-of-hours reply was last sent here
SELECT set_config('support.side', 'system', true); -- the access rules hold for the owner of the tables too
UPDATE support.conversations SET closed_at = updated_at WHERE status = 'closed';

-- The two sections keep separate lists, since each works without the other.
ALTER TABLE support.ready_texts ADD COLUMN place TEXT NOT NULL DEFAULT 'external' CHECK (place IN ('external','internal'));

-- days: seven entries from Sunday, each null (closed) or ["09:00","22:00"]. An end at or before the start is on the next day.
CREATE TABLE support.work_hours (
  tenant_id UUID PRIMARY KEY REFERENCES support.tenants(id) ON DELETE CASCADE,
  time_zone TEXT NOT NULL,
  days JSONB NOT NULL,
  away_text TEXT NULL CHECK (length(away_text) BETWEEN 1 AND 500),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE support.ratings (
  tenant_id UUID NOT NULL,
  conversation_id UUID NOT NULL,
  score SMALLINT NOT NULL CHECK (score BETWEEN 1 AND 5),
  comment TEXT NULL CHECK (length(comment) BETWEEN 1 AND 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, conversation_id),
  FOREIGN KEY (tenant_id, conversation_id) REFERENCES support.conversations(tenant_id, id) ON DELETE CASCADE
);

-- A phone or browser that asked to be notified. It goes with the membership: whoever leaves a store stops hearing from it.
CREATE TABLE support.push_devices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  user_id UUID NOT NULL,
  endpoint TEXT NOT NULL UNIQUE CHECK (length(endpoint) <= 2000),
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, user_id) REFERENCES support.tenant_members(tenant_id, user_id) ON DELETE CASCADE
);
CREATE INDEX idx_push_devices_person ON support.push_devices (tenant_id, user_id);
CREATE TABLE support.push_jobs (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id UUID NOT NULL,
  conversation_id UUID NULL REFERENCES support.conversations(id) ON DELETE CASCADE,
  sequence_number BIGINT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('message','assigned','escalated','hello')),
  actor_id UUID NULL,
  device_ids UUID[] NULL,                         -- null: work out who should hear of it
  attempts INT NOT NULL DEFAULT 0,
  due_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_push_jobs_due ON support.push_jobs (due_at, id);

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['pictures','work_hours','ratings','push_devices','push_jobs'] LOOP
    EXECUTE format('ALTER TABLE support.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE support.%I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;

-- The same rules as messages (002_rls.sql): seen with the conversation, and a note's picture only by the side that sent it.
CREATE POLICY who_reads ON support.pictures FOR SELECT USING (
  support.side() = 'system'
  OR (EXISTS (SELECT 1 FROM support.conversations c WHERE c.tenant_id = pictures.tenant_id AND c.id = pictures.conversation_id)
      AND (visibility = 'public'
        OR (support.side() = 'member' AND sender_side = 'store')
        OR (support.side() = 'platform' AND sender_side = 'platform')))
);
CREATE POLICY who_writes ON support.pictures FOR INSERT WITH CHECK (
  EXISTS (SELECT 1 FROM support.conversations c WHERE c.tenant_id = pictures.tenant_id AND c.id = pictures.conversation_id)
  AND ((support.side() = 'customer' AND sender_side = 'customer' AND sender_id IS NULL AND visibility = 'public')
    OR (support.side() = 'member' AND sender_side = 'store' AND sender_id = support.actor())
    OR (support.side() = 'platform' AND sender_side = 'platform' AND sender_id = support.actor()))
);
CREATE POLICY system_prunes ON support.pictures FOR DELETE USING (support.side() = 'system');

CREATE POLICY own_tenant ON support.work_hours FOR SELECT USING (support.side() = 'system' OR tenant_id = support.tenant());
CREATE POLICY managers_add ON support.work_hours FOR INSERT WITH CHECK (support.side() IN ('member','platform') AND tenant_id = support.tenant() AND support.role() IN ('owner','admin'));
CREATE POLICY managers_change ON support.work_hours FOR UPDATE USING (support.side() IN ('member','platform') AND tenant_id = support.tenant() AND support.role() IN ('owner','admin'));
CREATE POLICY managers_remove ON support.work_hours FOR DELETE USING (support.side() IN ('member','platform') AND tenant_id = support.tenant() AND support.role() IN ('owner','admin'));

-- Whoever sees the conversation sees its rating. Only the customer can write it.
CREATE POLICY who_reads ON support.ratings FOR SELECT USING (support.side() = 'system'
  OR EXISTS (SELECT 1 FROM support.conversations c WHERE c.tenant_id = ratings.tenant_id AND c.id = ratings.conversation_id));
CREATE POLICY customer_rates ON support.ratings FOR INSERT WITH CHECK (support.side() = 'customer' AND tenant_id = support.tenant() AND conversation_id = support.setting('conversation_id')::uuid);
CREATE POLICY customer_changes ON support.ratings FOR UPDATE USING (support.side() = 'customer' AND tenant_id = support.tenant() AND conversation_id = support.setting('conversation_id')::uuid);

CREATE POLICY system_only ON support.push_devices USING (support.side() = 'system') WITH CHECK (support.side() = 'system');
CREATE POLICY append ON support.push_jobs FOR INSERT WITH CHECK (support.side() IS NOT NULL);
CREATE POLICY system_reads ON support.push_jobs FOR SELECT USING (support.side() = 'system');
CREATE POLICY system_claims ON support.push_jobs FOR UPDATE USING (support.side() = 'system'); -- locking a row to claim it asks for this
CREATE POLICY system_removes ON support.push_jobs FOR DELETE USING (support.side() = 'system');

GRANT SELECT, INSERT, DELETE ON support.pictures, support.push_devices, support.push_jobs TO support_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON support.work_hours TO support_app;
GRANT SELECT, INSERT, UPDATE ON support.ratings TO support_app;
GRANT UPDATE (due_at) ON support.push_jobs TO support_app;
GRANT UPDATE (closed_at, away_sent_at) ON support.conversations TO support_app;
