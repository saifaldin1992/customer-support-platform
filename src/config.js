// Reads the environment and refuses to start when something that protects the service is missing.
import { statSync } from 'node:fs';
import { builtInApps } from './apps/index.js';
import { keysMatch } from './push.js';
import { buildProviders } from './providers/index.js';
import { buildMail } from './mail/index.js';
import { buildOrderDesk } from './orders/index.js';

export function loadConfig(env = process.env) {
  const secret = (name) => {
    const v = env[name] || '';
    if (v.length < 32) throw new Error(`${name} must be set to at least 32 characters`);
    return v;
  };
  const num = (name, fallback) => {
    const v = Number(env[name] || fallback);
    if (!Number.isFinite(v) || v <= 0) throw new Error(`${name} must be a positive number`);
    return v;
  };
  if (!env.DATABASE_URL) throw new Error('DATABASE_URL must be set');
  const config = {
    databaseUrl: env.DATABASE_URL,
    port: num('PORT', 3000),
    jwtSecret: secret('JWT_SECRET'),
    widgetSecret: secret('WIDGET_SECRET'),
    integrationKey: secret('INTEGRATION_KEY'),
    webhookUrl: env.WEBHOOK_URL || '',
    webhookSecret: env.WEBHOOK_URL ? secret('WEBHOOK_SECRET') : '',
    allowedOrigins: (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean),
    allowDemoLogin: env.ALLOW_DEMO_LOGIN === 'true',
    staffTokenTtlSec: num('STAFF_TOKEN_TTL_SEC', 3600),
    customerTokenTtlSec: num('CUSTOMER_TOKEN_TTL_SEC', 43200),
    firstResponseMinutes: num('SLA_FIRST_RESPONSE_MINUTES', 5),
    resolutionMinutes: num('SLA_RESOLUTION_MINUTES', 240),
    customerMessagesPerMinute: num('CUSTOMER_MESSAGES_PER_MINUTE', 20),
    apps: builtInApps,
    defaultCountryCode: env.DEFAULT_COUNTRY_CODE || '', // for phone numbers typed the local way
  };
  if (env.PRETEND_PROVIDER === 'true' && env.NODE_ENV === 'production') throw new Error('PRETEND_PROVIDER is not allowed in production');
  config.providers = buildProviders(env); config.mail = buildMail(env);
  config.orderDesk = buildOrderDesk(env, env.ORDER_DESK === 'host' ? secret('WEBHOOK_SECRET') : ''); // makes the orders that people ask for from a chat
  config.channelSecret = env.CHANNEL_SECRET ? secret('CHANNEL_SECRET') : ''; // seals the stores' access tokens
  if (!config.channelSecret && (env.WHATSAPP_APP_SECRET || env.META_APP_SECRET || env.PRETEND_PROVIDER === 'true')) throw new Error('CHANNEL_SECRET must be set for the automatic external section');
  const push = { publicKey: env.PUSH_PUBLIC_KEY || '', privateKey: env.PUSH_PRIVATE_KEY || '', subject: env.PUSH_CONTACT || '' };
  config.push = Object.values(push).some(Boolean) ? push : null; // without keys, phone notifications are simply off
  if (push.publicKey || push.privateKey || push.subject) {
    if (!keysMatch(push)) throw new Error('PUSH_PUBLIC_KEY and PUSH_PRIVATE_KEY must be a pair (npm run push-keys)');
    if (!/^(mailto:[^@\s]+@[^@\s]+|https:\/\/\S+)$/.test(push.subject)) throw new Error('PUSH_CONTACT must be mailto:... or https://...');
  }
  config.publicUrl = (env.PUBLIC_URL || '').replace(/\/+$/, ''); // the service's own address, for links that customers open
  if (config.publicUrl && !/^https?:\/\/[^\s?#]+$/.test(config.publicUrl)) throw new Error('PUBLIC_URL must be a web address');
  if (config.publicUrl.startsWith('http://') && env.NODE_ENV === 'production') throw new Error('PUBLIC_URL must be https in production');
  config.themeDir = env.THEME_DIR || ''; // the platform's own look (docs/THEME.md)
  if (config.themeDir && !statSync(config.themeDir, { throwIfNoEntry: false })?.isDirectory()) throw new Error('THEME_DIR must be a folder');
  config.platformUrl = env.PLATFORM_URL || ''; // where people sign in again when their token ends
  if (config.platformUrl && !/^https?:\/\/\S+$/.test(config.platformUrl)) throw new Error('PLATFORM_URL must be a web address');
  if (config.defaultCountryCode && !/^[1-9]\d{0,2}$/.test(config.defaultCountryCode)) throw new Error('DEFAULT_COUNTRY_CODE must be 1 to 3 digits, without + or zeros');
  if (config.allowDemoLogin && env.NODE_ENV === 'production') throw new Error('ALLOW_DEMO_LOGIN is not allowed in production');
  if (new Set([config.jwtSecret, config.widgetSecret, config.integrationKey]).size < 3) throw new Error('Each secret must be different');
  return config;
}
