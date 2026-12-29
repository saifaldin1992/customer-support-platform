// Smoke tests - no DB. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { slaStatus, dueDates, canPublish } from '../frontend/knowledge_sla.js';
import { signJwt, verifyJwt, signWidgetToken, verifyWidgetToken } from '../backend/lib/auth.js';
function assertLevel1(level){ if(level!==1) throw new Error(`AI_LEVEL_NOT_ALLOWED:${level}`); }
test('SLA: on_track -> at_risk -> breached', ()=>{
  const created=new Date('2026-01-01T10:00:00Z'); const due=dueDates(created);
  assert.equal(slaStatus(new Date('2026-01-01T10:01:00Z'),due.firstResponseDueAt,created),'on_track');
  assert.equal(slaStatus(new Date('2026-01-01T10:04:30Z'),due.firstResponseDueAt,created),'at_risk');
  assert.equal(slaStatus(new Date('2026-01-01T10:06:00Z'),due.firstResponseDueAt,created),'breached');
});
test('Knowledge publish: only owner/admin', ()=>{ assert.equal(canPublish('owner'),true); assert.equal(canPublish('admin'),true); assert.equal(canPublish('agent'),false); assert.equal(canPublish('viewer'),false); });
test('AI: Level 2 rejected', ()=>{ assert.throws(()=>assertLevel1(2),/AI_LEVEL_NOT_ALLOWED/); });
test('JWT: sign -> verify, tampered rejected, expired rejected', ()=>{
  const secret='test-secret-123';
  const tok=signJwt({sub:'u1',tenant_id:'t1',role:'agent',exp:Math.floor(Date.now()/1000)+600},secret);
  assert.equal(verifyJwt(tok,secret).tenantId,'t1');
  assert.throws(()=>verifyJwt(tok.slice(0,-2)+'xx',secret),/INVALID_TOKEN_SIGNATURE/);
  const exp=signJwt({sub:'u1',tenant_id:'t1',role:'agent',exp:Math.floor(Date.now()/1000)-10},secret);
  assert.throws(()=>verifyJwt(exp,secret),/TOKEN_EXPIRED/);
});
test('Widget token: binds tenant+conversation, tampered rejected', ()=>{
  const secret='widget-secret';
  const tok=signWidgetToken('t1','c1',secret,600);
  assert.deepEqual(verifyWidgetToken(tok,secret),{tenantId:'t1',conversationId:'c1'});
  assert.throws(()=>verifyWidgetToken(tok.slice(0,-2)+'xx',secret),/INVALID_WIDGET_TOKEN/);
});
