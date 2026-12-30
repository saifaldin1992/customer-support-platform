// Where an order from the chat is made. The service has no products, prices or stock: it asks an "order desk", which is your platform.
// A desk is { id, options(who), products(who, q), create(who, order) } and `who` is { tenantRef, actorRef, language }:
//   options   -> { cities: ['...'] }                                         the places it delivers to, when the form should offer them
//   products  -> { products: [{ ref, name, price, amount, currency, available }] }     price is as people read it, amount is the same as a number
//   create    -> { orderRef, customerRef?, facts?, order? }  or  { refused: 'why, in words for the merchant' }
// The order carries an id. The same id twice is the same order: a desk must answer with the one it already made.
import host from './host.js';
import pretend from './pretend.js';

const DESKS = { host, pretend };
export function buildOrderDesk(env = {}, secret = '') {
  const name = env.ORDER_DESK || ''; if (!name) return null; // no button for making an order, which is how it starts
  if (!Object.hasOwn(DESKS, name)) throw new Error(`ORDER_DESK must be one of: ${Object.keys(DESKS).join(', ')}`);
  if (name === 'pretend' && env.NODE_ENV === 'production') throw new Error('ORDER_DESK=pretend is not allowed in production');
  if (name === 'host') {
    if (!/^https?:\/\/\S+$/.test(env.ORDER_DESK_URL || '')) throw new Error('ORDER_DESK=host needs ORDER_DESK_URL, the address of your platform that answers about orders');
    if (env.ORDER_DESK_URL.startsWith('http://') && env.NODE_ENV === 'production') throw new Error('ORDER_DESK_URL must be https in production');
  }
  return DESKS[name](env, secret);
}
