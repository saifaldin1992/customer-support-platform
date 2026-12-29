# Customer Support Platform - Full Program
## Multi-tenant SaaS - Platform Support + Store Support

## What is this
Complete program: Backend + Frontend + Widget + Admin + DB + SLA + Knowledge + AI Level 1.
Build in this chat, upload to GitHub at the end as ONE ZIP. No mid-build upload.

## Run full program
```bash
docker compose up -d --build
# API: http://localhost:3000/health
# Frontend: open frontend/index.html
# Widget: open widget/index.html
# Admin: open admin/index.html
```

## Run locally without Docker
```bash
npm install
DATABASE_URL=postgres://postgres:postgres@localhost:5432/support npm start
```

## Structure
- `backend/server.js` - API server
- `frontend/` - Agent dashboard (Inbox, Tickets, Knowledge, Settings)
- `widget/` - Store chat bubble for customers
- `admin/` - Platform admin (tenants, SLA, audit)
- `tests/` - Smoke tests
- `../phase3/` - DB schema, RLS, Tenant Router, Tool Gateway, AI Gateway, APIs, proofs, launch gates

## Rules (non-negotiable)
- Tenant isolation via RLS + composite keys
- Messages: At-Least-Once + Idempotent + Outbox in one transaction
- Audit: Append-only, Fail-Closed
- AI: Level 1 only, grounded, human review required, no auto-send
- SLA: First Response 5m, Resolution 4h
- Arabic RTL default, English LTR
- Demo auth via headers in this build - replace with JWT in real production

## Proofs
See `../phase3/proofs/` - 57014, 25P04, audit COMMIT failure, sync replica.
Assumed complete per user instruction - confirm real outputs before real production use.
