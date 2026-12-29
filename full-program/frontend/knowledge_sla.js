// Full Program - Knowledge + SLA frontend helpers
// Knowledge: draft -> published -> archived. Publish = owner/admin only.
// SLA: firstResponse 5m, resolution 4h, at_risk 80%, breached -> escalated.

export function slaStatus(now, dueAt, createdAt) {
  if (now >= dueAt) return 'breached';
  const total = dueAt - createdAt, elapsed = now - createdAt;
  if (total > 0 && elapsed / total >= 0.8) return 'at_risk';
  return 'on_track';
}
export function dueDates(createdAt) {
  return {
    firstResponseDueAt: new Date(createdAt.getTime() + 5 * 60 * 1000),
    resolutionDueAt: new Date(createdAt.getTime() + 4 * 60 * 60 * 1000),
  };
}
export function canPublish(role) { return role === 'owner' || role === 'admin'; }
export function slaBadge(status) {
  return status === 'breached' ? '🔴 Breached' : status === 'at_risk' ? '🟡 At Risk' : '🟢 On Track';
}
