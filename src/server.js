// Runs the service on its own: npm start
import http from 'node:http';
import pg from 'pg';
import { loadConfig } from './config.js';
import { createApp } from './app.js';
import { startWorker } from './worker.js';

const config = loadConfig();
const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 10, connectionTimeoutMillis: 10000 });
pool.on('error', (e) => console.error('database connection:', e.message));
const stopWorker = startWorker(pool, config);
const server = http.createServer(createApp(pool, config));
server.listen(config.port, () => console.log(`Messaging service on :${config.port}`));
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close(async () => { await stopWorker(); await pool.end(); process.exit(0); }));
