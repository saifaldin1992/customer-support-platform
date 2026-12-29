-- Proof 2: 25P04 - discard connection after timeout
-- Expected: after 57014, next query on SAME connection returns 25P04.
-- App MUST discard that connection and open a new one. Reusing it = FAIL.
-- Manual / driver test:
-- 1. Open connection, SET statement_timeout='100ms', SELECT pg_sleep(2) -> 57014
-- 2. On SAME connection: SELECT 1 -> must return 25P04 (current transaction aborted)
-- 3. Discard connection, open new connection, SELECT 1 -> must succeed
-- 4. Verify no partial message/outbox rows from step 1
-- Automate in your driver (Node pg / Python psycopg) - do NOT reuse pooled connection after 57014.
SELECT 'See comments in file - driver-level proof, not pure SQL' AS note;
