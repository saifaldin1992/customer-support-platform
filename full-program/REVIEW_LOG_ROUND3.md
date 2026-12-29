# Review Log - Round 3 (appended via persistent file)
## Review Pass 3 - 2026-12-29 - DB Membership + Widget Issuance + E2E
### Persistence note (important)
Edits to existing files via in-place replacement did NOT survive between turns in this environment.
Therefore Round 3 canonical files are NEW files: backend/server_v3.js, frontend/app_v3.js, widget/widget_v3.js, backend/lib/membership_v2.js, backend/lib/widget_issue_v2.js.
Legacy server.js / app.js are kept for history - do NOT use them. Run: node backend/server_v3.js

### FIXED
1. DB membership is source of truth: server_v3 staffCtx queries tenant_members, JWT role IGNORED for real tokens. DB wins. No membership -> 403 NOT_A_MEMBER. Tenant suspended/archived -> TENANT_NOT_ACTIVE. DB error -> fail-closed.
2. Demo tokens marked demo:true, allowed only when ALLOW_DEMO_LOGIN=true. Real tokens always go through DB.
3. Widget token issuance: POST /api/widget/token (staff JWT, owner/admin/agent). Creates conversation if not given, checks conversation belongs to tenant, audits issuance, returns HMAC token + conversationId + expiresInSec.
4. Seed: phase3/seed.sql - deterministic UUIDs (platform + demo-store + owner + agent + memberships). Never use in production.
5. E2E: tests/e2e.test.js - DB membership + cross-tenant isolation (agent of demo-store NOT member of platform). SKIP if DB unreachable - SKIP is not PASS.
6. E2E runner: scripts/e2e.sh - docker Postgres + schema + seed + server + health + 401 check + node E2E.
7. Frontend v3: JWT Bearer only, API base from config.js (no hardcoded localhost), issueWidgetBtn calls POST /api/widget/token.
8. Widget v3: real POST /api/widget/messages with X-Widget-Token.

### STILL OPEN
- Real Postgres proofs (57014, 25P04, audit COMMIT, sync replica) - assumed complete per user, not verified with real outputs.
- E2E run against real Postgres in this chat - not yet executed (no Postgres in sandbox). Run bash scripts/e2e.sh locally and paste outputs.
- RLS policies must be applied before E2E or isolation relies on app-level checks only.
