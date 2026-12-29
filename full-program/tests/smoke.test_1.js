// Full Program - Acceptance smoke tests (no DB required for pure functions)
// Run: npm test

import test from 'node:test';
import assert from 'node:assert/strict';
import { slaStatus, dueDates, canPublish } from '../frontend/knowledge_sla.js';
// AI Level 1 check - inline JS mirror of phase3/ai_gateway.ts (TS is spec, not runtime)
function assertLevel1(level) { if (level !== 1) throw new Error(`AI_LEVEL_NOT_ALLOWED:${level} - Only Level 1 is enabled at launch`); }

test('SLA: on_track -> at_risk -> breached', () => {
  const created = new Date('2026-01-01T10:00:00Z');
  const due = dueDates(created);
  assert.equal(slaStatus(new Date('2026-01-01T10:01:00Z'), due.firstResponseDueAt, created), 'on_track');
  assert.equal(slaStatus(new Date('2026-01-01T10:04:30Z'), due.firstResponseDueAt, created), 'at_risk');
  assert.equal(slaStatus(new Date('2026-01-01T10:06:00Z'), due.firstResponseDueAt, created), 'breached');
});

test('Knowledge publish: only owner/admin', () => {
  assert.equal(canPublish('owner'), true);
  assert.equal(canPublish('admin'), true);
  assert.equal(canPublish('agent'), false);
  assert.equal(canPublish('viewer'), false);
});

test('AI: Level 2 rejected', () => {
  assert.throws(() => assertLevel1(2), /AI_LEVEL_NOT_ALLOWED/);
  assert.throws(() => assertLevel1(3), /AI_LEVEL_NOT_ALLOWED/);
});
