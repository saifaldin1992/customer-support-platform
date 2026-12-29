import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { start, world } from './helpers.js';
import { deliverEvents, markLateReplies, signWebhook } from '../src/worker.js';

let s, w, hook, got = [], answer = 200;
before(async () => {
  s = await start(); w = await world(s);
  hook = http.createServer(async (req, res) => { let b = ''; for await (const c of req) b += c; got.push({ headers: req.headers, raw: b, body: JSON.parse(b) }); res.writeHead(answer); res.end(); });
  await new Promise((ok) => hook.listen(0, '127.0.0.1', ok));
  s.config.webhookUrl = `http://127.0.0.1:${hook.address().port}/`;
});
after(async () => { hook.closeAllConnections(); hook.close(); await s.stop(); });

test('the host platform hears about a message once, signed, with its own ids and without the text', async () => {
  const c = await s.chat('a', 'cust', 'order-9');
  await s.call('PATCH', `/api/conversations/${c.conversationId}`, { token: w.t['a-owner'], body: { assignedTo: w.id['a-agent'] } });
  await s.call('POST', '/api/widget/messages', { widget: c.token, body: { body: 'سري' } });
  const [n1, n2] = await Promise.all([deliverEvents(s.pool, s.config), deliverEvents(s.pool, s.config)]);
  assert.equal(n1 + n2, 3); assert.equal(got.length, 3);
  const e = got.find((g) => g.body.type === 'message.created');
  assert.deepEqual([e.body.tenantRef, e.body.assignedToRef, e.body.data.conversationId], ['a', 'a-agent', c.conversationId]);
  assert.ok(!e.raw.includes('سري'));
  assert.equal(e.headers['x-support-signature'], signWebhook(s.config.webhookSecret, e.headers['x-support-timestamp'], e.raw));
  assert.equal(await deliverEvents(s.pool, s.config), 0);
});

test('a failed delivery is tried again later and is not lost', async () => {
  const c = await s.chat('a', 'cust-2'); got = []; answer = 500;
  assert.equal(await deliverEvents(s.pool, s.config), 1);
  assert.equal(await deliverEvents(s.pool, s.config), 0, 'waits before trying again');
  await s.db('UPDATE support.outbox SET next_attempt_at = now() WHERE published_at IS NULL'); answer = 200;
  assert.equal(await deliverEvents(s.pool, s.config), 1);
  assert.equal(got[0].body.id, got[1].body.id); assert.equal(got[1].body.data.conversationId, c.conversationId);
});

test('a late reply is marked once, and an answered chat is not late', async () => {
  const [late, fine] = [await s.chat('a', 'late'), await s.chat('a', 'fine')];
  for (const c of [late, fine]) await s.call('POST', '/api/widget/messages', { widget: c.token, body: { body: 'x' } });
  await s.call('POST', '/api/messages', { token: w.t['a-agent'], body: { conversationId: fine.conversationId, body: 'y' } });
  await s.db("UPDATE support.conversations SET sla_first_response_due_at = now() - interval '1 minute' WHERE id = ANY($1::uuid[])", [[late.conversationId, fine.conversationId]]);
  assert.equal(await markLateReplies(s.pool), 1); assert.equal(await markLateReplies(s.pool), 0);
  const list = (await s.call('GET', '/api/conversations', { token: w.t['a-agent'] })).body.conversations;
  assert.deepEqual([late, fine].map((c) => list.find((x) => x.id === c.conversationId).slaBreached), [true, false]);
});
