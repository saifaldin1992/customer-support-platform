// Phase 3 - Step 2: Tool Gateway
// AI and agents NEVER touch DB directly. All tools go through here.
// Server-side permission checks on every call.

import type { RequestContext } from './tenant_router.js';

export type ToolName =
  | 'search_knowledge'
  | 'get_conversation'
  | 'create_ticket'
  | 'suggest_reply'
  | 'summarize_conversation';

const TOOL_PERMISSIONS: Record<ToolName, string[]> = {
  search_knowledge: ['owner', 'admin', 'agent'],
  get_conversation: ['owner', 'admin', 'agent'],
  create_ticket: ['owner', 'admin', 'agent'],
  suggest_reply: ['owner', 'admin', 'agent'],
  summarize_conversation: ['owner', 'admin', 'agent'],
};

export interface ToolCall {
  name: ToolName;
  args: Record<string, unknown>;
}

export async function callTool(
  ctx: RequestContext,
  call: ToolCall,
  handler: (name: ToolName, args: Record<string, unknown>) => Promise<unknown>,
  audit: (entry: { action: string; entityType: string; entityId: string }) => Promise<void>
): Promise<unknown> {
  const allowed = TOOL_PERMISSIONS[call.name]?.includes(ctx.role);
  if (!allowed) throw new Error(`FORBIDDEN_TOOL:${call.name}:${ctx.role}`);

  // Delegated Access: merchant (viewer via delegation) cannot use agent tools
  if (ctx.role === 'viewer' && ctx.delegatedConversationIds) {
    const convId = call.args['conversationId'];
    if (typeof convId === 'string' && !ctx.delegatedConversationIds.includes(convId)) {
      throw new Error('FORBIDDEN_DELEGATED_CONVERSATION');
    }
  }

  const result = await handler(call.name, call.args);
  await audit({
    action: `tool.${call.name}`,
    entityType: 'tool_call',
    entityId: ctx.requestId,
  });
  return result;
}
