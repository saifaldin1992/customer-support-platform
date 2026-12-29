// Reads the environment and refuses to start when something that protects the service is missing.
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
  };
  if (config.allowDemoLogin && env.NODE_ENV === 'production') throw new Error('ALLOW_DEMO_LOGIN is not allowed in production');
  if (new Set([config.jwtSecret, config.widgetSecret, config.integrationKey]).size < 3) throw new Error('Each secret must be different');
  return config;
}
