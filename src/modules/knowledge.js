// Knowledge articles: staff write drafts, owner or admin publishes. A customer only ever sees published ones.
import { withIdentity, audit } from '../db.js';
import { fail } from '../errors.js';

export const listArticles = (pool, ctx) => withIdentity(pool, ctx, async (client) => ({
  articles: (await client.query('SELECT id, title, body, status, updated_at FROM support.knowledge_articles ORDER BY updated_at DESC LIMIT 100')).rows,
}));
function wordsOf(input) {
  const [title, body] = [input.title, input.body].map((v) => (typeof v === 'string' ? v.trim() : ''));
  return !title || !body || title.length > 200 || body.length > 20000 ? fail(400, 'INVALID_ARTICLE') : [title, body];
}
export async function changeArticle(pool, ctx, id, input) {
  if (!['owner', 'admin'].includes(ctx.role)) fail(403, 'FORBIDDEN'); const [title, body] = wordsOf(input);
  return withIdentity(pool, ctx, async (client) => {
    const r = await client.query('UPDATE support.knowledge_articles SET title = $2, body = $3, updated_at = now() WHERE id = $1 RETURNING id, status', [id, title, body]);
    if (!r.rows.length) fail(404, 'ARTICLE_NOT_FOUND');
    await audit(client, ctx, ctx.tenantId, 'knowledge.change', 'article', id, null, { title });
    return { articleId: id, status: r.rows[0].status };
  });
}
export async function createArticle(pool, ctx, input) {
  if (ctx.role === 'viewer') fail(403, 'FORBIDDEN');
  const [title, body] = wordsOf(input);
  return withIdentity(pool, ctx, async (client) => {
    const { id } = (await client.query('INSERT INTO support.knowledge_articles (tenant_id, title, body) VALUES ($1,$2,$3) RETURNING id', [ctx.tenantId, title, body])).rows[0];
    await audit(client, ctx, ctx.tenantId, 'knowledge.create', 'article', id, null, { title });
    return { articleId: id, status: 'draft' };
  });
}
export async function setArticleStatus(pool, ctx, id, input) {
  if (!['owner', 'admin'].includes(ctx.role)) fail(403, 'FORBIDDEN_PUBLISH');
  return withIdentity(pool, ctx, async (client) => {
    const r = await client.query('UPDATE support.knowledge_articles SET status = $2, updated_at = now() WHERE id = $1 RETURNING id', [id, input.status]);
    if (!r.rows.length) fail(404, 'ARTICLE_NOT_FOUND');
    await audit(client, ctx, ctx.tenantId, 'knowledge.status', 'article', id, null, { status: input.status });
    return { articleId: id, status: input.status };
  });
}
