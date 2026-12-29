# Production Checklist - Post-Launch
# Run weekly for first month, then monthly.

## Daily
- [ ] Check error rate < 1%, p95 latency, outbox lag
- [ ] Check replica lag = 0, replica streaming
- [ ] Check SLA breached count, escalations processed

## Weekly
- [ ] Review audit log anomalies
- [ ] Review AI suggestion ratings, ungrounded rejections
- [ ] Review failed idempotency / duplicate attempts
- [ ] Backup restore drill (restore to staging, verify counts)

## Monthly
- [ ] Retention: messages > 24 months -> archive, no auto-delete without approved policy
- [ ] Legal Hold review
- [ ] Access review: tenant_members, roles, revoked users
- [ ] Dependency updates, secret rotation

## Incident
- On 57014 / 25P04: discard connection, alert, check statement_timeout
- On audit failure: Fail-Closed, alert immediately, do NOT retry by skipping audit
- On replica lag: pause writes if needed, check AZ / network, do NOT switch to async without approval
