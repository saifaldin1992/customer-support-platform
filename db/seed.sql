-- Demo data for local development. Do NOT use in production.
SELECT set_config('support.side', 'system', false);
INSERT INTO support.tenants (id, slug, name, type, external_ref) VALUES
  ('11111111-1111-1111-1111-111111111111','platform','Demo Platform','platform','platform'),
  ('22222222-2222-2222-2222-222222222222','demo-store','متجر تجريبي','store','store-1')
ON CONFLICT (id) DO NOTHING;
INSERT INTO support.users (id, external_ref, display_name) VALUES
  ('00000000-0000-0000-0000-000000000001','user-1','مالك المنصة'),
  ('00000000-0000-0000-0000-000000000002','user-2','موظف المتجر'),
  ('00000000-0000-0000-0000-000000000003','user-3','صاحب المتجر')
ON CONFLICT (id) DO NOTHING;
INSERT INTO support.tenant_members (tenant_id, user_id, role) VALUES
  ('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-000000000001','owner'),
  ('22222222-2222-2222-2222-222222222222','00000000-0000-0000-0000-000000000003','owner'),
  ('22222222-2222-2222-2222-222222222222','00000000-0000-0000-0000-000000000002','agent')
ON CONFLICT (tenant_id, user_id) DO NOTHING;
