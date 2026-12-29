// Phase 3 - Step 3: SLA Engine
// First Response target 5 min, Resolution target 4h.
// Status: on_track / at_risk / breached. Breach -> auto-escalate.

export type SlaStatus = 'on_track' | 'at_risk' | 'breached';

export const SLA = {
  firstResponseMinutes: 5,
  resolutionHours: 4,
  atRiskThreshold: 0.8, // 80% of time elapsed = at risk
};

export function slaStatus(now: Date, dueAt: Date, createdAt: Date): SlaStatus {
  if (now.getTime() >= dueAt.getTime()) return 'breached';
  const total = dueAt.getTime() - createdAt.getTime();
  const elapsed = now.getTime() - createdAt.getTime();
  if (total > 0 && elapsed / total >= SLA.atRiskThreshold) return 'at_risk';
  return 'on_track';
}

export function dueDates(createdAt: Date): { firstResponseDueAt: Date; resolutionDueAt: Date } {
  return {
    firstResponseDueAt: new Date(createdAt.getTime() + SLA.firstResponseMinutes * 60 * 1000),
    resolutionDueAt: new Date(createdAt.getTime() + SLA.resolutionHours * 60 * 60 * 1000),
  };
}

// Run SLA check: escalate breached open conversations.
// Must run in transaction per conversation, add audit + outbox event.
export const SLA_CHECK_SQL = `
  UPDATE conversations SET status='escalated', sla_breached=TRUE, updated_at=now()
  WHERE tenant_id = $1 AND status IN ('open','pending')
    AND (sla_first_response_due_at < now() OR sla_resolution_due_at < now())
  RETURNING id;
`;
