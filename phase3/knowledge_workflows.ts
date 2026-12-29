// Phase 3 - Step 3: Knowledge + Workflows
// Knowledge: draft -> published -> archived. Only owner/admin can publish.
// Agent cannot publish. Customer never sees drafts.
// Workflows: trigger -> condition -> action. All actions audited.

import { withTenant, type RequestContext } from './tenant_router.js';

export interface Db {
  query: (sql: string, params: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
}

export async function publishArticle(db: Db, ctx: RequestContext, articleId: string) {
  if (!['owner', 'admin'].includes(ctx.role)) throw new Error('FORBIDDEN_PUBLISH: agent cannot publish');
  return withTenant(db, ctx, async () => {
    await db.query(
      `UPDATE knowledge_articles SET status='published', updated_at=now() WHERE tenant_id=$1 AND id=$2`,
      [ctx.tenantId, articleId]
    );
    await db.query(
      `INSERT INTO audit_log (tenant_id, actor_id, action, entity_type, entity_id, after_json) VALUES ($1,$2,'knowledge.publish','article',$3,$4)`,
      [ctx.tenantId, ctx.userId, articleId, JSON.stringify({ status: 'published' })]
    );
    return { articleId, status: 'published' };
  });
}

export type WorkflowTrigger = 'message_created' | 'ticket_created' | 'sla_breached';
export type WorkflowAction = 'assign' | 'tag' | 'auto_reply' | 'escalate' | 'notify';

export interface Workflow {
  id: string;
  name: string;
  trigger: WorkflowTrigger;
  condition: (event: Record<string, unknown>) => boolean;
  action: WorkflowAction;
  enabled: boolean;
}

// Workflow runner: pure decision, side effects via audited APIs only.
// Never bypasses permissions, never makes financial/administrative decisions alone.
export function evaluateWorkflows(workflows: Workflow[], event: Record<string, unknown>): Workflow[] {
  return workflows.filter((w) => w.enabled && w.trigger === event['type'] && w.condition(event));
}
