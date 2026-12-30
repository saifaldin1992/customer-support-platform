// Mail to whoever has not read a message for half an hour. Once per message, at most once an hour for each conversation, and
// the mail never carries what was written: only who wrote and where to open it.
import { asSystem, emit } from '../db.js';
import { phrase, languageOr } from '../lang/index.js';

const WAIT = "interval '30 minutes'"; const TOO_OLD = "interval '1 day'"; const GAP = "interval '1 hour'";
// One line for each conversation and each person who could be told. `side` groups people for whom one reading is enough: a store's team answering a customer.
const READERS = `
  SELECT c.id, 'customer' AS reader, ARRAY['store','platform'] AS sides, NULL::uuid[] AS team, NULL::uuid AS user_id FROM recent c
    WHERE c.kind = 'customer' AND c.customer_ref IS NOT NULL AND NOT EXISTS (SELECT 1 FROM support.blocked_customers b WHERE b.tenant_id = c.tenant_id AND b.customer_ref = c.customer_ref)
  UNION ALL
  SELECT c.id, m.user_id::text, ARRAY['customer'], (SELECT array_agg(user_id) FROM support.tenant_members x WHERE x.tenant_id = c.tenant_id), m.user_id FROM recent c JOIN support.tenant_members m ON m.tenant_id = c.tenant_id
    WHERE c.kind = 'customer' AND c.status <> 'closed' AND c.assistant IS DISTINCT FROM 'on' AND CASE WHEN c.assigned_to IS NULL THEN m.role IN ('owner','admin') ELSE m.user_id = c.assigned_to END
  UNION ALL
  SELECT c.id, m.user_id::text, ARRAY['platform'], (SELECT array_agg(user_id) FROM support.tenant_members x WHERE x.tenant_id = c.tenant_id), m.user_id FROM recent c JOIN support.tenant_members m ON m.tenant_id = c.tenant_id
    WHERE c.kind = 'support' AND (m.role = 'owner' OR (m.role = 'admin' AND c.topic = 'operations'))
  UNION ALL
  SELECT c.id, m.user_id::text, ARRAY['store'], (SELECT array_agg(x.user_id) FROM support.tenant_members x JOIN support.tenants t ON t.id = x.tenant_id AND t.type = 'platform'), m.user_id
    FROM recent c JOIN support.tenants p ON p.type = 'platform' AND p.status = 'active' JOIN support.tenant_members m ON m.tenant_id = p.id AND m.role IN ('owner','admin') WHERE c.kind = 'support'
  UNION ALL
  SELECT c.id, p.user_id::text, ARRAY['store','platform'], NULL, p.user_id FROM recent c JOIN support.conversation_participants p ON p.tenant_id = c.tenant_id AND p.conversation_id = c.id WHERE c.kind = 'team'`;
const DUE = `WITH recent AS (SELECT * FROM support.conversations WHERE last_message_at > now() - ${TOO_OLD}), readers AS (${READERS})
  SELECT c.id, c.tenant_id, c.kind, c.last_seq, c.title, c.language, c.customer_ref, c.customer_email, c.customer_name, c.page_url, t.name AS store, t.language AS store_language, r.reader, w.sender_name, w.sender_side,
    u.external_ref, u.email, u.language AS user_language, coalesce(s.up_to_seq, 0) AS told, (SELECT name FROM support.tenants x WHERE x.type = 'platform' AND x.status = 'active' ORDER BY created_at LIMIT 1) AS platform
  FROM readers r JOIN recent c ON c.id = r.id JOIN support.tenants t ON t.id = c.tenant_id AND t.status = 'active' AND t.internal_on
    LEFT JOIN support.users u ON u.id = r.user_id LEFT JOIN support.mail_sent s ON s.tenant_id = c.tenant_id AND s.conversation_id = c.id AND s.reader = r.reader
    CROSS JOIN LATERAL (SELECT m.sender_name, m.sender_side FROM support.messages m WHERE m.tenant_id = c.tenant_id AND m.conversation_id = c.id AND m.visibility = 'public' AND m.removed_at IS NULL
      AND m.sender_side = ANY(r.sides) AND m.sender_id IS DISTINCT FROM r.user_id AND m.created_at < now() - ${WAIT} AND m.created_at > now() - ${TOO_OLD} AND m.sequence_number > coalesce(s.up_to_seq, 0)
      AND m.sequence_number > coalesce((SELECT max(x.last_read_seq) FROM support.conversation_reads x WHERE x.tenant_id = c.tenant_id AND x.conversation_id = c.id AND (x.reader = r.reader OR x.reader = ANY(r.team::text[]))), 0)
      ORDER BY m.sequence_number DESC LIMIT 1) w
  WHERE (s.sent_at IS NULL OR s.sent_at < now() - ${GAP}) AND (r.user_id IS NULL OR u.mail_on) AND ($1::boolean IS FALSE OR CASE WHEN r.user_id IS NULL THEN c.customer_email ELSE u.email END IS NOT NULL)
  ORDER BY c.id, r.reader LIMIT 100`;

function letter(d, config) {
  const customer = d.reader === 'customer'; const lang = customer ? languageOr(d.language, d.store_language) : languageOr(d.user_language, d.store_language);
  const from = customer ? (d.sender_side === 'platform' ? d.platform : d.store) : d.kind === 'team' ? d.sender_name : d.kind === 'support' ? (d.sender_side === 'platform' ? d.platform : d.store) : d.customer_name || phrase(lang, 'customer');
  const url = customer ? d.page_url : config.platformUrl || (config.publicUrl ? `${config.publicUrl}/#conversation=${d.id}` : null);
  const text = [phrase(lang, customer ? 'mail_customer' : 'mail_staff', { from, store: d.store }), url && `${phrase(lang, 'mail_open')} ${url}`, phrase(lang, customer ? 'mail_why_customer' : 'mail_why_staff')].filter(Boolean).join('\n\n');
  return { to: { side: customer ? 'customer' : 'staff', ref: customer ? d.customer_ref : d.external_ref, email: customer ? d.customer_email : d.email }, conversationId: d.id, subject: phrase(lang, 'mail_subject', { from }), text, url: url || null };
}
export async function mailUnread(pool, config) {
  if (!config.mail) return 0; let sent = 0;
  const due = await asSystem(pool, async (c) => (await c.query(DUE, [config.mail.needsAddress])).rows);
  for (const d of due) {
    const mail = letter(d, config);
    const note = (c, upTo, result) => c.query(`INSERT INTO support.mail_sent AS s (tenant_id, conversation_id, reader, up_to_seq, result) VALUES ($1,$2,$3,$4,$5)
      ON CONFLICT (tenant_id, conversation_id, reader) DO UPDATE SET up_to_seq = excluded.up_to_seq, sent_at = now(), result = excluded.result WHERE s.sent_at < now() - ${GAP} OR $5 = 'failed'`, [d.tenant_id, d.id, d.reader, upTo, result]);
    // Written down first, so two processes never mail the same person twice. A sender that fails is tried again in an hour.
    const mine = await asSystem(pool, async (c) => { const got = (await note(c, d.last_seq, 'sent')).rowCount === 1; if (got && !config.mail.needsAddress) await config.mail.send(mail, { emit: (type, data) => emit(c, d.tenant_id, type, data) }); return got; });
    if (!mine) continue;
    if (config.mail.needsAddress) try { await config.mail.send(mail, {}); } catch { await asSystem(pool, (c) => note(c, d.told, 'failed')); continue; }
    sent++;
  }
  return sent;
}
