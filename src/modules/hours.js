// Opening hours: when a reply is due, and the one automatic reply a customer gets while the store is closed.
import { withIdentity, audit } from '../db.js';
import { fail } from '../errors.js';

export const AWAY_TEXT = 'وصلتنا رسالتك. نحن خارج وقت الدوام الآن، ونرد عليك حين نفتح.';
const DAY = 1440;
const minutes = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
const span = (d) => { if (!d) return null; const [a, b] = d.map(minutes); return [a, b <= a ? b + DAY : b]; };
const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function local(zone, ms) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', weekday: 'short', hour: '2-digit', minute: '2-digit' }).formatToParts(ms).map((x) => [x.type, x.value]));
  return { day: names.indexOf(p.weekday), minute: Number(p.hour) * 60 + Number(p.minute) };
}
// Minutes until closing, 0 when closed now. Yesterday counts too: a shop may close after midnight.
function untilClose({ time_zone: zone, days }, ms) {
  const { day, minute } = local(zone, ms); const [today, before] = [span(days[day]), span(days[(day + 6) % 7])];
  return Math.max(today && minute >= today[0] ? today[1] - minute : 0, before ? before[1] - DAY - minute : 0, 0);
}
function untilOpen({ time_zone: zone, days }, ms) {
  const { day, minute } = local(zone, ms);
  for (let i = 0; i <= 7; i++) { const s = span(days[(day + i) % 7]); if (s && s[0] + i * DAY > minute) return s[0] + i * DAY - minute; }
  return null; // never opens
}
export const isOpen = (hours, ms) => untilClose(hours, ms) > 0;
export const nextOpening = (hours, ms) => { const m = untilOpen(hours, ms); return m === null ? null : Math.floor(ms / 60000) * 60000 + m * 60000; };
// The moment when `n` open minutes have passed. Without hours, the clock never stops.
export function addOpenMinutes(hours, from, n) {
  if (!hours || nextOpening(hours, from) === null) return new Date(from + n * 60000);
  let t = from; let left = n;
  for (let guard = 0; left > 0 && guard < 5000; guard++) {
    const open = untilClose(hours, t);
    if (open) { const step = Math.min(open, left); t += step * 60000; left -= step; } else t = nextOpening(hours, t);
  }
  return new Date(t);
}
// How many of the minutes between two moments the store was open.
export function openMinutes(hours, from, to) {
  if (!hours || nextOpening(hours, from) === null) return Math.max(0, Math.floor((to - from) / 60000));
  let t = from; let sum = 0;
  for (let guard = 0; t !== null && t < to && guard < 5000; guard++) {
    const open = untilClose(hours, t); if (!open) { t = nextOpening(hours, t); continue; }
    const step = Math.min(open, (to - t) / 60000); sum += step; t += step * 60000;
  }
  return Math.floor(sum);
}
export const readHours = async (client, tenantId) => (await client.query('SELECT time_zone, days, away_text FROM support.work_hours WHERE tenant_id = $1', [tenantId])).rows[0] || null;

export const getHours = (pool, ctx) => withIdentity(pool, ctx, async (client) => {
  const h = await readHours(client, ctx.tenantId);
  return { hours: h && { timeZone: h.time_zone, days: h.days, awayText: h.away_text }, defaultAwayText: AWAY_TEXT };
});
// No hours at all means always open, which is also how a store starts.
export async function setHours(pool, ctx, input) {
  if (!['owner', 'admin'].includes(ctx.role)) fail(403, 'FORBIDDEN');
  const { hours } = input; let away = null;
  if (hours !== null) {
    const time = /^([01]\d|2[0-3]):[0-5]\d$/;
    const good = hours && typeof hours === 'object' && Array.isArray(hours.days) && hours.days.length === 7
      && hours.days.every((d) => d === null || (Array.isArray(d) && d.length === 2 && d.every((x) => typeof x === 'string' && time.test(x)))) && hours.days.some(Boolean);
    if (!good) fail(400, 'INVALID_HOURS');
    try { new Intl.DateTimeFormat('en-US', { timeZone: String(hours.timeZone || '-') }); } catch { fail(400, 'INVALID_TIME_ZONE'); }
    away = typeof hours.awayText === 'string' ? hours.awayText.trim() || null : null;
    if (away && away.length > 500) fail(400, 'AWAY_TEXT_TOO_LONG');
  }
  await withIdentity(pool, ctx, async (client) => {
    if (hours === null) await client.query('DELETE FROM support.work_hours WHERE tenant_id = $1', [ctx.tenantId]);
    else await client.query(`INSERT INTO support.work_hours (tenant_id, time_zone, days, away_text) VALUES ($1,$2,$3,$4)
      ON CONFLICT (tenant_id) DO UPDATE SET time_zone = excluded.time_zone, days = excluded.days, away_text = excluded.away_text, updated_at = now()`, [ctx.tenantId, hours.timeZone, JSON.stringify(hours.days), away]);
    await audit(client, ctx, ctx.tenantId, 'hours.save', 'tenant', ctx.tenantId, null, hours && { timeZone: hours.timeZone, days: hours.days });
  });
  return getHours(pool, ctx);
}
