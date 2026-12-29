// Applies db/NNN_*.sql in order, each once, each in its own transaction. Usage: npm run migrate [-- --seed]
import { readdir, readFile } from 'node:fs/promises';
import pg from 'pg';

const url = process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL;
if (!url) { console.error('DATABASE_URL must be set'); process.exit(1); }
const dir = new URL('../db/', import.meta.url);
const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  await client.query('SELECT pg_advisory_lock(727001)');
  await client.query('CREATE TABLE IF NOT EXISTS public.support_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())');
  const done = new Set((await client.query('SELECT name FROM public.support_migrations')).rows.map((r) => r.name));
  for (const name of (await readdir(dir)).filter((f) => /^\d{3}_.*\.sql$/.test(f)).sort()) {
    if (done.has(name)) continue;
    await client.query('BEGIN');
    await client.query(await readFile(new URL(name, dir), 'utf8'));
    await client.query('INSERT INTO public.support_migrations (name) VALUES ($1)', [name]);
    await client.query('COMMIT');
    console.log('applied', name);
  }
  if (process.argv.includes('--seed')) { await client.query(await readFile(new URL('seed.sql', dir), 'utf8')); console.log('demo data added'); }
} catch (e) { console.error('migration failed:', e.message); process.exitCode = 1; } finally { await client.end(); }
