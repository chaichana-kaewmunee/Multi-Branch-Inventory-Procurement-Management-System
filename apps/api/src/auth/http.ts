/**
 * Cookie and CSRF helpers for the auth routes.
 * The session cookie is HttpOnly, SameSite=Strict, and Secure outside development (docs/08-SECURITY.md).
 * CSRF uses a double-submit style check: state-changing requests must echo the
 * session's csrfToken in the X-CSRF-Token header.
 */
import { SESSION_ABSOLUTE_MS } from './constants.js';

export const SESSION_COOKIE = 'sf_session';

/** Secure is required everywhere except local development (SEC-17). */
export function requiresSecureCookie(nodeEnv: string): boolean {
  return nodeEnv !== 'development';
}

export function sessionCookie(
  token: string,
  maxAgeMs: number = SESSION_ABSOLUTE_MS,
  nodeEnv = 'production',
): string {
  const parts = [
    `${SESSION_COOKIE}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${Math.floor(maxAgeMs / 1000)}`,
  ];
  if (requiresSecureCookie(nodeEnv)) parts.push('Secure');
  return parts.join('; ');
}

export function clearSessionCookie(nodeEnv = 'production'): string {
  return sessionCookie('', 0, nodeEnv);
}

export function readCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return rest.join('=') || null;
  }
  return null;
}

function ipv4ToInt(ip: string): number | null {
  const clean = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  const parts = clean.split('.');
  if (parts.length !== 4) return null;
  let num = 0;
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    num = (num << 8) | n;
  }
  return num >>> 0;
}

export function isTrustedProxy(peerIp: string | null, trustedProxies: readonly string[]): boolean {
  if (!peerIp || trustedProxies.length === 0) return false;
  const normalizedPeer = peerIp.startsWith('::ffff:') ? peerIp.slice(7) : peerIp;
  const peerInt = ipv4ToInt(normalizedPeer);

  for (const entry of trustedProxies) {
    if (entry === peerIp || entry === normalizedPeer) return true;
    const slash = entry.indexOf('/');
    if (slash !== -1 && peerInt !== null) {
      const base = ipv4ToInt(entry.slice(0, slash));
      const prefix = Number(entry.slice(slash + 1));
      if (base !== null && Number.isInteger(prefix) && prefix >= 0 && prefix <= 32) {
        const mask = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0;
        if ((peerInt & mask) === (base & mask)) return true;
      }
    }
  }
  return false;
}

/**
 * Extracts the client IP for rate limiting.
 * Only trusts X-Real-IP / X-Forwarded-For when the direct TCP peer matches TRUSTED_PROXIES (F12).
 */
export function resolveClientIp(
  request: Request,
  peerIp: string | null = null,
  trustedProxies: readonly string[] = [],
): string {
  if (isTrustedProxy(peerIp, trustedProxies)) {
    const realIp = request.headers.get('x-real-ip')?.trim();
    if (realIp) return realIp;
    const xff = request.headers.get('x-forwarded-for');
    if (xff) {
      const parts = xff.split(',').map((s) => s.trim()).filter(Boolean);
      if (parts.length > 0) return parts[parts.length - 1]!;
    }
  }
  return peerIp?.trim() || 'local';
}
