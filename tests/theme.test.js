// The look: neutral by itself, a platform's own when THEME_DIR points to a folder, and never a way out of that folder.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, writeFile, rm, readFile, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';
import { config } from './helpers.js';
import { loadConfig } from '../src/config.js';

async function serve(t, themeDir) {
  const app = createApp({}, { ...config, themeDir });
  const server = http.createServer(app); await new Promise((r) => { server.listen(0, '127.0.0.1', r); }); t.after(() => server.close());
  return (at) => new Promise((resolve, reject) => { // raw, so an address with .. is sent as written
    http.get({ port: server.address().port, path: at }, (res) => { let body = ''; res.on('data', (d) => { body += d; }); res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], origin: res.headers['access-control-allow-origin'], body })); }).on('error', reject);
  });
}
test('without a folder every file the screens ask for is there, in neutral values', async (t) => {
  const get = await serve(t, '');
  for (const f of ['theme.css', 'fonts.css', 'icons.svg', 'logo.svg', 'manifest.json', 'icon-192.png', 'icon-512.png']) { const r = await get(`/theme/${f}`); assert.equal(r.status, 200, f); assert.equal(r.origin, '*'); }
  assert.match((await get('/theme/theme.css')).type, /text\/css/); assert.equal((await get('/theme/none.css')).status, 404);
});
test("a platform's folder comes first, and what it leaves out falls back", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'theme-')); t.after(() => rm(dir, { recursive: true }));
  await writeFile(path.join(dir, 'theme.css'), ':root{--accent:#123456}'); await writeFile(path.join(dir, 'secret.txt'), 'x'); await writeFile(path.join(dir, 'secret.env.css.bak'), 'x');
  const get = await serve(t, dir);
  assert.match((await get('/theme/theme.css')).body, /#123456/); assert.equal((await get('/theme/icons.svg')).status, 200);
  for (const bad of ['/theme/secret.txt', '/theme/secret.env.css.bak', '/theme/../config.js', '/theme/..%2f..%2fpackage.json', '/theme/%2e%2e/%2e%2e/package.json', '/theme/', '/theme/a/b.css']) assert.equal((await get(bad)).status, 404, bad);
});
test('THEME_DIR must be a folder', () => {
  const env = { DATABASE_URL: 'x', JWT_SECRET: 'a'.repeat(32), WIDGET_SECRET: 'b'.repeat(32), INTEGRATION_KEY: 'c'.repeat(32) };
  assert.throws(() => loadConfig({ ...env, THEME_DIR: '/no/such/folder' }), /THEME_DIR/); assert.equal(loadConfig(env).themeDir, '');
});
test('the screens use only values the theme defines, and icons it draws', async () => {
  const at = (f) => new URL(`../public/${f}`, import.meta.url); const theme = await readFile(at('theme/theme.css'), 'utf8'); const icons = await readFile(at('theme/icons.svg'), 'utf8');
  const known = new Set([...theme.matchAll(/(--[a-z0-9-]+):/g)].map((m) => m[1])); known.add('--live');
  for (const f of (await readdir(at('.'))).filter((n) => /\.(css|js|html)$/.test(n))) {
    const text = await readFile(at(f), 'utf8');
    for (const [, name] of text.matchAll(/var\((--[a-z0-9-]+)/g)) assert.ok(known.has(name), `${f}: ${name}`);
    for (const [, name] of [...text.matchAll(/icons\.svg#([a-z]+)/g), ...text.matchAll(/\bicon\('([a-z]+)'\)/g)]) assert.ok(icons.includes(`id="${name}"`), `${f}: ${name}`);
  }
});
