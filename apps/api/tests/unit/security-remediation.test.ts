import { describe, expect, it } from 'vitest';
import { isTrustedProxy, resolveClientIp } from '../../src/auth/http.js';
import { parseConfig } from '../../src/config.js';

describe('Security Remediation Regression Tests', () => {
  describe('F3/F12: Trusted proxy client IP resolution', () => {
    it('ignores spoofed X-Real-IP and X-Forwarded-For when peer is not a trusted proxy', () => {
      const req = new Request('http://localhost/api/v1/auth/login', {
        headers: {
          'x-real-ip': '198.51.100.99',
          'x-forwarded-for': '203.0.113.42',
        },
      });
      expect(resolveClientIp(req, '203.0.113.10', ['127.0.0.1', '172.16.0.0/12'])).toBe('203.0.113.10');
      expect(resolveClientIp(req, '203.0.113.10', [])).toBe('203.0.113.10');
    });

    it('trusts X-Real-IP / X-Forwarded-For only when peer matches TRUSTED_PROXIES (exact or CIDR)', () => {
      const req = new Request('http://localhost/api/v1/auth/login', {
        headers: {
          'x-real-ip': '198.51.100.77',
          'x-forwarded-for': '203.0.113.1, 198.51.100.77',
        },
      });
      expect(isTrustedProxy('172.18.0.5', ['172.16.0.0/12'])).toBe(true);
      expect(isTrustedProxy('::ffff:172.18.0.5', ['172.16.0.0/12'])).toBe(true);
      expect(isTrustedProxy('8.8.8.8', ['172.16.0.0/12'])).toBe(false);
      expect(resolveClientIp(req, '172.18.0.5', ['172.16.0.0/12'])).toBe('198.51.100.77');
    });

    it('parses TRUSTED_PROXIES in parseConfig', () => {
      const cfg = parseConfig({
        DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
        SESSION_SECRET: 'a'.repeat(32),
        NODE_ENV: 'development',
        TRUSTED_PROXIES: '127.0.0.1, 172.16.0.0/12',
      });
      expect(cfg.trustedProxies).toEqual(['127.0.0.1', '172.16.0.0/12']);
    });
  });
});
