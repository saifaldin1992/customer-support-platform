# Continuous Review Log - Very Precise
## Review Pass 1 - 2026-12-29

### Critical bugs found and FIXED
1. Backend imported `../phase3/*.ts` (TypeScript) - Node cannot run TS directly. FIXED: created `backend/lib/tenant_router.js` + `backend/lib/api.js` as runnable JS mirrors, server.js now imports JS only. TS files remain as spec.
2. `withTenant` in server.js used `pool.query` inside transaction - breaks transaction isolation. FIXED: withTenant now takes a client from pool, all queries use that client, release with error on failure.
3. `client.release(e)` on error discards poisoned connection (57014/25P04) - FIXED in tenant_router.js.
4. Smoke test imported `../phase3/ai_gateway.js` (TS). FIXED: inline JS assertLevel1 mirror in test.

### Missing files added
5. `.gitignore` - node_modules, .env, logs, pgdata - ADDED
6. `.env.example` - DATABASE_URL, PORT, JWT_SECRET placeholder, AI adapter - ADDED

### Still to review in next passes (do NOT claim fixed)
- JWT auth replacement for demo headers - documented as TODO, not done
- Real DB proofs - assumed complete per user, not verified with real outputs
- Frontend API base hardcoded to localhost:3000 - needs env config in production
- Widget POST to real API - currently local demo reply, needs widget token integration
- Admin create-tenant - currently demo validation, needs POST /api/admin/tenants
- E2E tests against real Postgres - not yet run

### Review rule
Every pass must list: Found / Fixed / Still Open. Never claim 100% without evidence.

## Review Pass 2 - 2026-12-29 - JWT + Widget + Admin + Frontend Env
### FIXED
1. Real JWT HS256 (sign/verify, exp, timingSafeEqual) in backend/lib/auth.js. Staff routes now require Authorization: Bearer. Demo headers x-user-id/x-role REMOVED from frontend.
2. Demo login POST /api/auth/demo-login issues a REAL signed JWT, only when ALLOW_DEMO_LOGIN=true. Default false. Same verify path as production.
3. Widget POST /api/widget/messages real: X-Widget-Token HMAC binds tenant+conversation+exp. Customer cannot set tenant/role. Mismatched conversationId -> 403.
4. Admin Tenants API real: GET + POST /api/admin/tenants, owner + platform scope only, slug regex, duplicate slug -> SLUG_ALREADY_EXISTS (23505), audit in same transaction.
5. Frontend env config: frontend/config.js - window.__CONFIG__.API_BASE > meta api-base > localStorage > same-origin. No hardcoded localhost:3000. Frontend now uses JWT Bearer.
6. Admin page now calls real API, lists tenants, creates tenant with JWT.
7. Tests extended: JWT sign/verify/tamper/expired + widget token bind/tamper.
8. .env.example: JWT_SECRET, WIDGET_SECRET, ALLOW_DEMO_LOGIN=false.
### STILL OPEN (do NOT claim fixed)
- Membership must be checked against DB memberships table, not JWT role alone. JWT role is currently trusted; DB check is TODO with proof.
- Widget token issuance endpoint (store backend mints token) - not yet built; widget currently expects injected token.
- Real Postgres proofs (57014, 25P04, audit COMMIT, sync replica) - assumed complete per user, not verified.
- E2E against real Postgres - not yet run.
