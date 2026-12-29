# Full Program - Backend
## Run
```
npm install
DATABASE_URL=postgres://postgres:postgres@localhost:5432/support npm start
```
## Env
- DATABASE_URL (required in production, vault)
- PORT (default 3000)

## Headers (Demo auth - replace with JWT in production)
- x-user-id
- x-tenant-id (required)
- x-role: owner | admin | agent | viewer
- x-scope: platform | store
- idempotency-key (required for POST /api/messages)

## Endpoints
- GET /health
- GET /api/conversations
- POST /api/messages { conversationId, body, senderType }
- POST /api/tickets { title, priority, conversationIds }

## Rules
- Every DB call inside withTenant (SET LOCAL app.tenant_id + statement_timeout 25s)
- AI never touches DB directly - via Tool Gateway only
- Audit Fail-Closed: audit failure rolls back whole transaction
