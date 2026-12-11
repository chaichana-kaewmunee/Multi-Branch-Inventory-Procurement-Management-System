/**
 * Cookie and CSRF helpers for the auth routes.
 * The session cookie is HttpOnly, SameSite=Strict, and Secure outside development (docs/08-SECURITY.md).
 * CSRF uses a double-submit style check: state-changing requests must echo the
 * session's csrfToken in the X-CSRF-Token header.
 */
import { env } from '../env.js';
import { SESSION_ABSOLUTE_MS } from './service.js';

export const SESSION_COOKIE = 'sf_session';

/** Secure is required everywhere except local development (SEC-17). */
export function requiresSecureCookie(nodeEnv: string): boolean {
  return nodeEnv !== 'development';
}

export function sessionCookie(
  token: string,
  maxAgeMs: number = SESSION_ABSOLUTE_MS,
  nodeEnv: string = env.nodeEnv,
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

export function clearSessionCookie(): string {
  return sessionCookie('', 0);
}

export function readCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return rest.join('=') || null;
  }
  return null;
}
