-- Seed for local dev / E2E - deterministic UUIDs. Do NOT use in production.
INSERT INTO tenants (id, slug, name, type) VALUES
  ('11111111-1111-1111-1111-111111111111','platform','Platform','platform'),
  ('22222222-2222-2222-2222-222222222222','demo-store','Demo Store','store')
ON CONFLICT (id) DO NOTHING;
INSERT INTO users (id, email, display_name) VALUES
  ('00000000-0000-0000-0000-000000000001','owner@demo.local','Demo Owner'),
  ('00000000-0000-0000-0000-000000000002','agent@demo.local','Demo Agent')
ON CONFLICT (id) DO NOTHING;
INSERT INTO tenant_members (tenant_id, user_id, role) VALUES
  ('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-000000000001','owner'),
  ('22222222-2222-2222-2222-222222222222','00000000-0000-0000-0000-000000000001','owner'),
  ('22222222-2222-2222-2222-222222222222','00000000-0000-0000-0000-000000000002','agent')
ON CONFLICT (tenant_id, user_id) DO NOTHING;
