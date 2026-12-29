-- Proof 3: Audit COMMIT failure -> Fail-Closed
-- Expected: if audit INSERT fails, whole transaction rolls back, message NOT saved.
-- Simulate by revoking INSERT on audit_log for a test role, then try sendMessage flow.

-- As superuser, create test role with no audit INSERT:
-- REVOKE INSERT ON audit_log FROM app_role_test;
-- Then run sendMessage transaction: message + outbox + audit
-- Audit INSERT must fail -> ROLLBACK -> message and outbox must NOT exist.
-- Verify:
-- SELECT COUNT(*) FROM messages WHERE idempotency_key='proof-audit-fail'; -- must be 0
-- SELECT COUNT(*) FROM outbox WHERE event_type='message.created' AND payload::text LIKE '%proof-audit-fail%'; -- must be 0
SELECT 'See comments - run with revoked audit INSERT to prove Fail-Closed' AS note;
