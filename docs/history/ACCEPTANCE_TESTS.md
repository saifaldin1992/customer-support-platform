# Phase 3 - Step 3: Acceptance Tests (must ALL pass on real DB before production)
# Run these against real PostgreSQL. Prototype files alone do NOT prove them.

## 1. Tenant Isolation
- [ ] User in Tenant A cannot SELECT rows of Tenant B (RLS)
- [ ] INSERT with tenant_id != app.tenant_id fails
- [ ] Cross-tenant ticket_conversations INSERT fails via composite FK
- [ ] Delegated Access: merchant sees only conversations they participate in

## 2. Messages - At-Least-Once + Idempotency
- [ ] Same idempotency_key twice -> same messageId, deduped=true, 1 row only
- [ ] Sequence numbers: 1,2,3 contiguous per conversation, no gaps/duplicates under concurrent sends
- [ ] Message + Outbox + Audit in ONE transaction: kill mid-transaction -> none persist

## 3. Audit Fail-Closed
- [ ] Audit INSERT failure -> whole transaction ROLLBACK, message NOT saved
- [ ] No UPDATE/DELETE on audit_log for app_role (permission denied)

## 4. Timeout Proofs (ADR-46)
- [ ] statement_timeout 25s -> error 57014, ROLLBACK, no partial data
- [ ] After 25P04, connection is DISCARDED, not reused

## 5. AI Level 1
- [ ] Suggestion without source/version rejected
- [ ] Level 2/3 attempt rejected
- [ ] No auto-send path exists in code

## 6. SLA
- [ ] First Response due = created + 5 min, Resolution due = created + 4h
- [ ] At 80% elapsed -> at_risk, past due -> breached, breached open -> escalated

## 7. Knowledge / Roles
- [ ] Agent cannot publish article (FORBIDDEN)
- [ ] Customer cannot see drafts

## 8. Widget
- [ ] Expired widget token rejected
- [ ] Customer cannot set tenant_id / role / sender_type=agent
- [ ] Body > 5000 chars rejected, empty body rejected

## 9. Sync Replica (ADR-48)
- [ ] synchronous_commit = remote_apply, replica in different AZ, failover tested
