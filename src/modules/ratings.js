// One question to the customer after a conversation is closed.
import { withIdentity, emit } from '../db.js';
import { fail } from '../errors.js';

// Asked when someone did answer, and once per closing: a conversation that is opened and closed again asks again.
export async function shouldAsk(client, conversationId) {
  return (await client.query(`SELECT c.status = 'closed' AND c.first_responded_at IS NOT NULL AND (r.created_at IS NULL OR r.created_at < c.closed_at) AS ask
    FROM support.conversations c LEFT JOIN support.ratings r ON r.tenant_id = c.tenant_id AND r.conversation_id = c.id WHERE c.id = $1`, [conversationId])).rows[0]?.ask === true;
}
export async function rate(pool, ctx, { score, comment }) {
  if (![1, 2, 3, 4, 5].includes(score)) fail(400, 'INVALID_SCORE');
  const words = typeof comment === 'string' ? comment.trim() || null : null;
  if (words && words.length > 500) fail(400, 'COMMENT_TOO_LONG');
  return withIdentity(pool, ctx, async (client) => {
    if (!(await shouldAsk(client, ctx.conversationId))) fail(409, 'NOT_ASKED');
    await client.query(`INSERT INTO support.ratings (tenant_id, conversation_id, score, comment) VALUES ($1,$2,$3,$4)
      ON CONFLICT (tenant_id, conversation_id) DO UPDATE SET score = excluded.score, comment = excluded.comment, created_at = now()`, [ctx.tenantId, ctx.conversationId, score, words]);
    await emit(client, ctx.tenantId, 'conversation.rated', { conversationId: ctx.conversationId, kind: 'customer', score });
    return { score };
  });
}
