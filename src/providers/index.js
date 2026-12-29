// Who sends and receives for an app in the automatic side. To add one, write a file like whatsapp_cloud.js and list it here.
//   id, app        its own short name, and the app it serves (src/apps)
//   replyHours     how long after a customer's last message a free reply is allowed
//   language       language code for templates
//   problems       settings that are missing, as names of environment variables
//   send           (channel, message) -> { id } or { error: { kind, code } }
//                  kind: 'later' try again · 'no' this message cannot go · 'account' the channel itself is refused
//                  throws only when it cannot know whether the message went
//   submitTemplate (channel, template) -> { status, category, reason }
//   challenge      (query) -> text to answer the provider's one-time check of our address, or null
//   authentic      (raw body, headers) -> true when the provider really sent it
//   parse          (body) -> list of { type: 'message' | 'status' | 'template', ... }, see whatsapp_cloud.js
//   media          (channel, ref) -> bytes of a picture the customer sent
import { whatsappCloud } from './whatsapp_cloud.js';
import { pretend } from './pretend.js';

export const buildProviders = (env, fetchFn) => [whatsappCloud(env, fetchFn), ...(env.PRETEND_PROVIDER === 'true' ? [pretend(env)] : [])];
