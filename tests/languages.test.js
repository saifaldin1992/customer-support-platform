// Every word a person sees must exist in every language. The texts are read out of the code itself, so a new one cannot be forgotten.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { start, world } from './helpers.js';
import { dictionaries } from '../src/lang/index.js';
import ar from '../src/lang/ready_ar.js'; import en from '../src/lang/ready_en.js'; import ckb from '../src/lang/ready_ckb.js';
import { VARIABLES } from '../src/modules/ready_texts.js';

const ARABIC = /[\u0600-\u06FF]/; const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
const holes = (s) => [...new Set(s.match(/\{\w+\}/g) || [])].filter((h) => h !== '{n}').sort().join();
const SCREENS = ['ui', 'app', 'external', 'service', 'rate', 'admin', 'lang', 'order', 'orders'];
// Texts are written as L`...`, counts as four forms in a list, and the rest stands in the HTML and in the apps' files.
function tagged(code) {
  const found = []; for (let i = code.indexOf('L`'); i >= 0; i = code.indexOf('L`', i + 1)) {
    if (/[\w$.]/.test(code[i - 1] || '')) continue; let key = ''; let hole = 0; let at = i + 2;
    while (code[at] !== '`') {
      if (code[at] === '\\') { const c = code[at + 1]; key += c === 'n' ? '\n' : c; at += 2; continue; }
      if (code.startsWith('${', at)) { let deep = 1; at += 2; while (deep) { if (code[at] === '`') { at++; while (code[at] !== '`') at += code[at] === '\\' ? 2 : 1; } else if (code[at] === '{') deep++; else if (code[at] === '}') deep--; at++; } key += `{${hole++}}`; continue; }
      key += code[at++];
    }
    if (ARABIC.test(key)) found.push(key);
  }
  return found;
}
test('every text of the screens is there in English and in Kurdish, with the same blanks', async () => {
  const keys = new Set();
  for (const f of SCREENS) { const code = await read(`public/${f}.js`); for (const k of tagged(code)) keys.add(k); for (const [, list] of code.matchAll(/\[((?:'[^']*[\u0600-\u06FF][^']*'(?:, )?){4})\]/g)) keys.add(list.split("', '").join('|').replace(/^'|'$/g, '')); }
  for (const f of ['index', 'external', 'service', 'rate', 'admin', 'order']) { const html = await read(`public/${f}.html`); for (const [, k] of [...html.matchAll(/>([^<]+)</g), ...html.matchAll(/(?:aria-label|placeholder|alt)="([^"]+)"/g)]) if (ARABIC.test(k)) keys.add(k.trim()); }
  for (const f of await readdir(new URL('../src/apps/', import.meta.url))) for (const [, k] of (await read(`src/apps/${f}`)).matchAll(/(?:label|hint): '([^']+)'/g)) if (ARABIC.test(k)) keys.add(k);
  assert.ok(keys.size > 550, `only ${keys.size} texts were found`);
  for (const lang of ['en', 'ckb']) {
    const words = (await import(`../public/lang/${lang}.js`)).default;
    assert.deepEqual([...keys].filter((k) => !words[k]), [], `missing in ${lang}`); assert.deepEqual(Object.keys(words).filter((k) => !keys.has(k)), [], `no longer used in ${lang}`);
    assert.deepEqual([...keys].filter((k) => holes(k) !== holes(words[k])), [], `blanks differ in ${lang}`); if (lang === 'en') assert.deepEqual(Object.values(words).filter((v) => ARABIC.test(v)), []);
  }
});
test('no Arabic text of the screens or the chat bubble escapes translation', async () => {
  for (const f of [...SCREENS, 'widget']) {
    let code = (await read(`public/${f}.js`)).replace(/^\s*\/\/.*$/gm, '').replace(/ \/\/ .*$/gm, ''); if (f === 'widget') code = code.replace(/const WORDS = \{[\s\S]*?\n {4}'أرسلت رسائل[\s\S]*?\};/, '');
    // Take away every L`...`, the innermost first, and the lists of four counts. What is left in Arabic is a text nobody translates.
    for (let before = ''; before !== code;) { before = code; code = code.replace(/L`(?:[^`$]|\$(?!\{)|\$\{(?:[^{}`]|\{[^{}`]*\})*\})*`/g, 'X'); } code = code.replace(/\[(?:'[^']*'(?:, )?){4}\]/g, 'X');
    const left = code.split('\n').filter((line) => /[\u0621-\u064A]{2}/.test(line.replace(/متجر\|شركة/g, ''))); assert.deepEqual(f === 'lang' ? [] : left.filter((l) => !l.includes('const MONTHS')), [], f);
  }
  const code = await read('public/widget.js'); const [, words] = /const WORDS = (\{[\s\S]*?\n {4}'أرسلت رسائل[\s\S]*?\}) *;/.exec(code); const WORDS = Function(`return ${words}`)(); // our own file
  const used = new Set(tagged(code)); assert.deepEqual([...used].filter((k) => WORDS[k]?.length !== 2), []); assert.deepEqual(Object.keys(WORDS).filter((k) => !used.has(k)), []);
  for (const [k, v] of Object.entries(WORDS)) for (const x of v) assert.equal(holes(k), holes(x), k);
});
test('what the service writes is there in every language', () => {
  for (const [name, d] of Object.entries(dictionaries)) { assert.deepEqual(Object.keys(d).sort(), Object.keys(dictionaries.ar).sort(), name); for (const [k, v] of Object.entries(d)) assert.equal(holes(v), holes(dictionaries.ar[k]), `${name}: ${k}`); }
  const facts = (body) => [...body.matchAll(/\{\{(.*?)\}\}/g)].map(([, n]) => VARIABLES[n] || `?${n}`).sort();
  for (const other of [en, ckb]) for (const place of ['external', 'internal']) ar[place].forEach((r, i) => { assert.equal(other[place][i].key, r.key); assert.deepEqual(facts(other[place][i].body), facts(r.body), r.key); });
});

let s, w; before(async () => { s = await start(); w = await world(s); }); after(() => s.stop());
test('a store that speaks another language gets its own ready texts, and a person their own screens', async () => {
  const mine = async (token) => (await s.call('GET', '/api/me', { token })).body.language; assert.equal(await mine(w.t['a-owner']), 'ar');
  await s.host('PUT', '/tenants/a', { name: 'Store a', language: 'en' }); assert.equal(await mine(w.t['a-owner']), 'en');
  const { readyTexts, variables } = (await s.call('GET', '/api/ready-texts', { token: w.t['a-owner'] })).body; assert.equal(readyTexts[0].title, 'Welcome'); assert.ok(variables.includes('customer_name')); assert.ok(!variables.includes('rating_link'));
  await s.call('PATCH', '/api/me', { token: w.t['a-owner'], body: { language: 'ckb' } }); assert.deepEqual([await mine(w.t['a-owner']), await mine(w.t['a-agent'])], ['ckb', 'en']);
  assert.equal((await s.call('PATCH', '/api/me', { token: w.t['a-owner'], body: { language: 'fr' } })).status, 400);
  await s.call('PUT', '/api/ready-texts/welcome', { token: w.t['a-owner'], body: { title: 'x', body: 'أهلاً {{اسم_الزبون}}' } }); // a blank by its name in another language still fills
  const c = (await s.host('POST', '/customer-sessions', { tenantRef: 'a', customerRef: 'l1', customerName: 'Sara' })).body; assert.equal(c.language, 'en');
  assert.equal((await s.call('GET', `/api/conversations/${c.conversationId}/replies`, { token: w.t['a-agent'] })).body.readyTexts[0].text, 'أهلاً Sara');
  assert.equal((await s.host('POST', '/customer-sessions', { tenantRef: 'a', customerRef: 'l1', language: 'ckb' })).body.language, 'ckb');
  const { url } = (await s.host('POST', '/tenants/a/rating-links', { customerRef: 'l1' })).body; assert.equal((await s.call('GET', '/api/rate', { headers: { 'x-rating-code': url.split('#')[1] } })).body.language, 'en');
});
test('WhatsApp is asked to approve a text in the language it is written in, and never one it has no language for', async () => {
  await s.host('PUT', '/tenants/b', { name: 'Store b', language: 'en', sections: { externalAuto: true } }); const token = w.t['b-owner'];
  const { config } = await import('./helpers.js'); const { buildProviders } = await import('../src/providers/index.js'); const { createAutomatic } = await import('../src/modules/automatic.js');
  const auto = createAutomatic(s.pool, { ...config, providers: buildProviders({ PRETEND_PROVIDER: 'true' }) }); await auto.putChannel('b', 'whatsapp', { provider: 'pretend', accountRef: 'p', address: '99955500077', token: 'x' });
  const { staffIdentity } = await import('../src/identity.js'); const ctx = await staffIdentity(s.pool, token, config.jwtSecret);
  await auto.submitTemplate(ctx, 'on_the_way'); assert.equal((await s.db("SELECT language FROM support.templates WHERE ready_text = 'on_the_way'")).rows[0].language, 'en');
  await s.host('PUT', '/tenants/b', { name: 'Store b', language: 'ckb' }); await assert.rejects(auto.submitTemplate({ ...ctx, storeLanguage: 'ckb' }, 'delivered'), /LANGUAGE_NOT_APPROVED/);
});
