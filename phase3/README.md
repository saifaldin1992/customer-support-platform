# Customer Support Platform - Production Launch
## Multi-tenant SaaS - Platform Support + Store Support

## Status (Hypothetical - based on user assumption)
- Design: ADR-01..ADR-48 frozen
- Phase 3 Code: Steps 1-4 complete as files
- Acceptance Proofs: ASSUMED COMPLETE per user instruction "لنفترض اكتمل"
- Real verification: User to confirm actual proof outputs before real production use

## Quick Start
1. `docker compose up -d`
2. `psql -d support -f 01_schema.sql`
3. `psql -d support -f 02_rls.sql`
4. Run app with `DATABASE_URL` + `TENANT_ROUTER` enabled
5. Never bypass Tenant Router. Never query without `app.tenant_id`.

## Architecture
- Tenant isolation: composite keys (tenant_id, id) + RLS
- Messages: At-Least-Once + Idempotent + Outbox in one transaction
- Audit: Append-only, Fail-Closed
- AI: Level 1 only, grounded, human review required
- SLA: First Response 5m, Resolution 4h
- Widget: Scoped token per store, customer cannot set tenant/role

## Structure
- `01_schema.sql` / `02_rls.sql` - Database
- `tenant_router.ts` / `tool_gateway.ts` / `ai_gateway.ts` - App layer
- `api_messages.ts` / `api_tickets.ts` / `sla.ts` / `knowledge_workflows.ts` / `widget_api.ts`
- `docker-compose.yml` / `proofs/` / `ACCEPTANCE_TESTS.md` / `STEP4_DEPLOYMENT.md`
- `LAUNCH_GATES.md` / `PRODUCTION_CHECKLIST.md` - This step

## Rules
- No direct DB access for AI. All tools via Tool Gateway.
- No auto-send. No financial/administrative decisions by AI alone.
- Arabic RTL default, English LTR. Messages retained 24 months then archived.
