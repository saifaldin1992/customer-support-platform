-- Proof 1: 57014 - statement_timeout -> ROLLBACK, no partial data
-- Expected: ERROR 57014, then COUNT = 0 for the test message/outbox.
-- Run with: psql -v ON_ERROR_STOP=0 -f proofs/01_57014.sql

BEGIN;
SET LOCAL app.tenant_id = '11111111-1111-1111-1111-111111111111';
SET LOCAL statement_timeout = '100ms';
-- This long query must timeout:
SELECT pg_sleep(2);
-- If we reach here, proof FAILED:
INSERT INTO outbox (tenant_id, aggregate_type, aggregate_id, event_type, payload)
VALUES ('11111111-1111-1111-1111-111111111111','test', gen_random_uuid(), 'test', '{}');
COMMIT;
-- After ROLLBACK, verify:
-- SELECT COUNT(*) FROM outbox WHERE event_type='test'; -- must be 0
