# Launch Gates - Must ALL be PASS before real production traffic
# If any gate is FAIL, do NOT launch.

## Gate 1 - Tenant Isolation
- [ ] RLS blocks cross-tenant SELECT/INSERT
- [ ] Cross-tenant ticket-conversation link fails at DB
- [ ] Delegated Access limited to participating conversations

## Gate 2 - Messages
- [ ] Idempotency: same key twice = 1 row
- [ ] Sequence contiguous per conversation
- [ ] Message + Outbox + Audit atomic

## Gate 3 - Audit
- [ ] Audit INSERT failure -> full ROLLBACK
- [ ] No UPDATE/DELETE on audit_log for app role

## Gate 4 - Timeouts (Assumed complete per user)
- [ ] 57014 -> ROLLBACK, no partial data
- [ ] 25P04 -> connection discarded, not reused

## Gate 5 - Replica (Assumed complete per user)
- [ ] synchronous_commit = remote_apply
- [ ] Replica in different AZ, streaming + sync
- [ ] Failover tested

## Gate 6 - AI Level 1
- [ ] No auto-send path
- [ ] Ungrounded suggestion rejected
- [ ] Level 2/3 rejected
- [ ] Human review required

## Gate 7 - SLA / Operations
- [ ] First Response 5m, Resolution 4h, at_risk at 80%
- [ ] Breached -> escalated + audit + notification
- [ ] Monitoring: error rate, latency, queue lag, replica lag
- [ ] Backups tested: restore drill done

## Gate 8 - Security
- [ ] Widget token expiry enforced
- [ ] Customer cannot set tenant/role/sender_type=agent
- [ ] Secrets in vault, not in code
- [ ] Rate limits on Widget + APIs

## Launch Decision
- ALL gates PASS -> Launch allowed
- ANY gate FAIL -> Launch blocked, fix and re-prove
