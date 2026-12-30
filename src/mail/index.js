// Who sends the mail. A sender is { id, needsAddress, send(mail, { emit }) }, and `mail` is { to: { side, ref, email }, subject, text, url, conversationId }.
// To add a mail service, write a file like these two and list it here.
import host from './host.js';
import pretend from './pretend.js';

const SENDERS = { host, pretend };
export function buildMail(env = {}) {
  const name = env.MAIL_SENDER || ''; if (!name) return null; // no mail at all, which is how it starts
  if (!Object.hasOwn(SENDERS, name)) throw new Error(`MAIL_SENDER must be one of: ${Object.keys(SENDERS).join(', ')}`);
  if (name === 'pretend' && env.NODE_ENV === 'production') throw new Error('MAIL_SENDER=pretend is not allowed in production');
  if (name === 'host' && !env.WEBHOOK_URL) throw new Error('MAIL_SENDER=host needs WEBHOOK_URL, where your platform hears that a mail is due');
  return SENDERS[name]();
}
