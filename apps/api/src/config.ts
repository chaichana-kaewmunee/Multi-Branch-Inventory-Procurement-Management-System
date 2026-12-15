/**
 * Pure environment parsing. Takes the env record as an argument so it can be
 * unit-tested without touching process.env. Any problem throws: the API must
 * not start with missing or placeholder configuration (fail closed).
 */

export type ApiConfig = {
  databaseUrl: string;
  port: number;
  nodeEnv: string;
  sessionSecret: string;
  corsOrigins: string[];
  trustedProxies: string[];
};

const PLACEHOLDER_SECRETS = new Set(['change-me-to-a-long-random-string']);
const PLACEHOLDER_DATABASE_MARKERS = [
  'change-me-db-password',
  'change-me-api-user-password',
];
const MIN_SESSION_SECRET_LENGTH = 32;

function isAllowedProductionOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    if (url.origin !== origin || url.username || url.password) return false;
    return url.protocol === 'https:' ||
      (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname));
  } catch {
    return false;
  }
}

function requireValue(source: Record<string, string | undefined>, name: string): string {
  const value = source[name];
  if (value === undefined || value.trim().length === 0) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value.trim();
}

function optionalValue(
  source: Record<string, string | undefined>,
  name: string,
  fallback: string,
): string {
  const value = source[name];
  return value !== undefined && value.trim().length > 0 ? value.trim() : fallback;
}

export function parseConfig(source: Record<string, string | undefined>): ApiConfig {
  const databaseUrl = requireValue(source, 'DATABASE_URL');
  if (PLACEHOLDER_DATABASE_MARKERS.some((marker) => databaseUrl.includes(marker))) {
    throw new Error('DATABASE_URL contains an example or development placeholder; set a real database credential');
  }

  const rawPort = optionalValue(source, 'PORT', '3000');
  const port = Number(rawPort);
  if (!/^\d+$/.test(rawPort) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`PORT must be an integer between 1 and 65535, got: ${rawPort}`);
  }

  const sessionSecret = requireValue(source, 'SESSION_SECRET');
  if (PLACEHOLDER_SECRETS.has(sessionSecret)) {
    throw new Error('SESSION_SECRET is still the example placeholder; set a real secret');
  }
  if (sessionSecret.length < MIN_SESSION_SECRET_LENGTH) {
    throw new Error(
      `SESSION_SECRET must be at least ${MIN_SESSION_SECRET_LENGTH} characters long`,
    );
  }

  const rawTrustedProxies = optionalValue(source, 'TRUSTED_PROXIES', '');
  const trustedProxies = rawTrustedProxies
    ? rawTrustedProxies
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : [];

  const nodeEnv = optionalValue(source, 'NODE_ENV', 'production');
  const rawCorsOrigin = optionalValue(source, 'CORS_ORIGIN', 'http://localhost:5173');
  const corsOrigins = rawCorsOrigin
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (
    nodeEnv === 'production' &&
    corsOrigins.some((origin) => !isAllowedProductionOrigin(origin))
  ) {
    throw new Error('CORS_ORIGIN must contain HTTPS origins or explicit loopback HTTP origins in production');
  }
  if (
    nodeEnv === 'production' &&
    (trustedProxies.includes('0.0.0.0/0') || trustedProxies.includes('::/0'))
  ) {
    throw new Error('TRUSTED_PROXIES must not trust unrestricted proxy CIDRs in production');
  }

  return {
    databaseUrl,
    port,
    nodeEnv,
    sessionSecret,
    corsOrigins,
    trustedProxies,
  };
}
