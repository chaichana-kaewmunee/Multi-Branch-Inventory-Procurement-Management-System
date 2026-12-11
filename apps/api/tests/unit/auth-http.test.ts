import { describe, expect, it } from 'vitest';
import { readCookie, requiresSecureCookie, sessionCookie } from '../../src/auth/http.js';

describe('session cookie flags (SEC-17)', () => {
  it('always sets HttpOnly, SameSite=Strict and Path=/', () => {
    for (const env of ['development', 'production']) {
      const cookie = sessionCookie('tok', 60_000, env);
      expect(cookie).toContain('sf_session=tok');
      expect(cookie).toContain('HttpOnly');
      expect(cookie).toContain('SameSite=Strict');
      expect(cookie).toContain('Path=/');
      expect(cookie).toContain('Max-Age=60');
    }
  });

  it('adds Secure outside development', () => {
    expect(requiresSecureCookie('production')).toBe(true);
    expect(requiresSecureCookie('test')).toBe(true);
    expect(sessionCookie('tok', 60_000, 'production')).toContain('; Secure');
  });

  it('omits Secure only in development', () => {
    expect(requiresSecureCookie('development')).toBe(false);
    expect(sessionCookie('tok', 60_000, 'development')).not.toContain('Secure');
  });
});

describe('cookie parsing', () => {
  it('reads a named cookie from a Cookie header', () => {
    expect(readCookie('a=1; sf_session=abc123; b=2', 'sf_session')).toBe('abc123');
  });

  it('returns null when the cookie is absent or the header is empty', () => {
    expect(readCookie('a=1', 'sf_session')).toBeNull();
    expect(readCookie(null, 'sf_session')).toBeNull();
  });
});
