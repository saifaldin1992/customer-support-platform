// Who sends and receives for an app in the automatic side. To add one, write a file like whatsapp_cloud.js and list it here.
//   id, app        its own short name, and the app it serves (src/apps)
//   replyHours     how long after a customer's last message a free reply is allowed
//   problems       settings that are missing, as names of environment variables
//   needsBusiness  true when a store must also give businessRef
//   countsCost     false when the app charges nothing for a message
//   tooLong        (text) -> true when the app would refuse the text for its length
//   send           (channel, message) -> { id } or { error: { kind, code } }
//                  kind: 'later' try again · 'no' this message cannot go · 'account' the channel itself is refused
//                  throws only when it cannot know whether the message went
//   challenge      (query) -> text to answer the provider's one-time check of our address, or null
//   authentic      (raw body, headers) -> true when the provider really sent it
//   parse          (body) -> list of events:
//                  message · echo (the store answered from the app itself) · status · seen · deleted · opened (came back through a link) · template
//   media          (channel, ref) -> bytes of a picture the customer sent
// Only where the app has it:
//   submitTemplate (channel, template) -> { status, category, reason }, and languages, the app's codes for the ones it approves texts in.
//                  Without it the store can only answer inside replyHours.
//   profile        (channel, userRef) -> { name, address } of someone whose messages come without a name
import { whatsappCloud } from './whatsapp_cloud.js';
import { metaPage } from './meta_page.js';
import { pretend } from './pretend.js';

export const buildProviders = (env, fetchFn) => [whatsappCloud(env, fetchFn), metaPage('instagram', env, fetchFn), metaPage('messenger', env, fetchFn),
  ...(env.PRETEND_PROVIDER === 'true' ? ['whatsapp', 'instagram', 'messenger'].map((app) => pretend(app, env)) : [])];
