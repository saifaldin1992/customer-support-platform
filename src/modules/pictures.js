// Pictures in a conversation. One format, JPEG: the screens turn any picture into it before sending (public/picture.js).
import { withIdentity, asSystem } from '../db.js';
import { fail } from '../errors.js';

export const MAX_PICTURE = 2 * 1024 * 1024;
const CUSTOMER_PER_DAY = 50;
const sideName = { customer: 'customer', member: 'store', platform: 'platform' };

// Walks the parts of a JPEG, keeps what is needed to draw it, and drops the rest: phones write the place
// where a picture was taken, the device and sometimes a second hidden picture into those parts.
export function cleanJpeg(input) {
  const bad = () => fail(400, 'INVALID_PICTURE');
  if (input.length < 4 || input[0] !== 0xff || input[1] !== 0xd8) bad();
  const keep = [input.subarray(0, 2)]; let i = 2; let size = null;
  while (i < input.length) {
    if (input[i] !== 0xff) bad();
    while (input[i + 1] === 0xff) i++;
    const marker = input[i + 1];
    if (marker === 0xd9) { if (!size) bad(); keep.push(Buffer.from([0xff, 0xd9])); return { bytes: Buffer.concat(keep), ...size }; } // the end: anything after it is not the picture
    if (i + 4 > input.length) bad();
    let end = i + 2 + input.readUInt16BE(i + 2);
    if (end > input.length || end < i + 4) bad();
    const frame = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (frame) {
      if (end < i + 9) bad();
      size = { height: input.readUInt16BE(i + 5), width: input.readUInt16BE(i + 7) };
      if (!size.width || !size.height || Math.max(size.width, size.height) > 10000 || size.width * size.height > 40e6) bad();
    }
    if (marker === 0xda) { // the drawing itself runs until the next real marker
      while (end < input.length - 1 && !(input[end] === 0xff && input[end + 1] !== 0 && input[end + 1] !== 0xff && !(input[end + 1] >= 0xd0 && input[end + 1] <= 0xd7))) end++;
      if (end >= input.length - 1) bad();
    }
    const colours = (marker === 0xe2 && input.toString('latin1', i + 4, i + 15) === 'ICC_PROFILE') || marker === 0xee;
    const extra = (marker >= 0xe1 && marker <= 0xef && !colours) || marker === 0xfe;
    if (!extra) keep.push(input.subarray(i, end));
    i = end;
  }
  return bad();
}

export async function addPicture(pool, ctx, conversationId, note, input) {
  if (note && ctx.side === 'customer') fail(403, 'FORBIDDEN'); if (ctx.blocked) fail(403, 'BLOCKED');
  const { bytes, width, height } = cleanJpeg(input);
  return withIdentity(pool, ctx, async (client) => {
    const conv = (await client.query('SELECT tenant_id, kind FROM support.conversations WHERE id = $1', [conversationId || null])).rows[0];
    if (!conv) fail(404, 'CONVERSATION_NOT_FOUND');
    if (ctx.role === 'viewer' && conv.kind !== 'team') fail(403, 'VIEWER_CANNOT_WRITE');
    if (ctx.side === 'customer') {
      const { n } = (await client.query("SELECT count(*)::int AS n FROM support.pictures WHERE tenant_id = $1 AND conversation_id = $2 AND sender_side = 'customer' AND created_at > now() - interval '1 day'", [conv.tenant_id, conversationId])).rows[0];
      if (n >= CUSTOMER_PER_DAY) fail(429, 'TOO_MANY_PICTURES');
    }
    const { id } = (await client.query('INSERT INTO support.pictures (tenant_id, conversation_id, sender_side, sender_id, visibility, width, height, bytes) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id',
      [conv.tenant_id, conversationId, sideName[ctx.side], ctx.userId || null, note ? 'note' : 'public', width, height, bytes])).rows[0];
    return { pictureId: id, width, height };
  });
}
export async function readPicture(pool, ctx, id) {
  const row = await withIdentity(pool, ctx, async (client) => (await client.query('SELECT bytes FROM support.pictures WHERE id = $1', [id])).rows[0]);
  return row ? { file: row.bytes, type: 'image/jpeg' } : fail(404, 'PICTURE_NOT_FOUND');
}
// Uploaded and never sent.
export const prunePictures = (pool) => asSystem(pool, async (c) => (await c.query(
  "DELETE FROM support.pictures p WHERE p.created_at < now() - interval '1 day' AND NOT EXISTS (SELECT 1 FROM support.messages m WHERE m.tenant_id = p.tenant_id AND m.picture_id = p.id)")).rowCount);
