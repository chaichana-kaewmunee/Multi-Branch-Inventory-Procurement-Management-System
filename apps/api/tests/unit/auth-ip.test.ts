import { describe, expect, it } from 'vitest';
import { isTrustedProxy, resolveClientIp } from '../../src/auth/http.js';

describe('trusted proxy & client IP resolution (F12, SEC-12)', () => {
  const trustedProxies = ['127.0.0.1', '::1', '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16'];

  describe('isTrustedProxy', () => {
    it('returns true for exact IPv4 match', () => {
      expect(isTrustedProxy('127.0.0.1', trustedProxies)).toBe(true);
    });

    it('returns true for exact IPv6 loopback match', () => {
      expect(isTrustedProxy('::1', trustedProxies)).toBe(true);
    });

    it('returns true for IPv4 in RFC1918 10.0.0.0/8', () => {
      expect(isTrustedProxy('10.0.0.5', trustedProxies)).toBe(true);
      expect(isTrustedProxy('10.255.255.255', trustedProxies)).toBe(true);
    });

    it('returns true for IPv4 in RFC1918 172.16.0.0/12', () => {
      expect(isTrustedProxy('172.16.0.1', trustedProxies)).toBe(true);
      expect(isTrustedProxy('172.31.255.255', trustedProxies)).toBe(true);
    });

    it('returns true for IPv4 in RFC1918 192.168.0.0/16', () => {
      expect(isTrustedProxy('192.168.1.100', trustedProxies)).toBe(true);
      expect(isTrustedProxy('192.168.255.255', trustedProxies)).toBe(true);
    });

    it('returns false for public IPv4 not in trusted ranges', () => {
      expect(isTrustedProxy('8.8.8.8', trustedProxies)).toBe(false);
      expect(isTrustedProxy('1.2.3.4', trustedProxies)).toBe(false);
    });

    it('returns false for null/undefined peer IP', () => {
      expect(isTrustedProxy(null, trustedProxies)).toBe(false);
      expect(isTrustedProxy(undefined as unknown as string, trustedProxies)).toBe(false);
    });

    it('returns false when trustedProxies is empty', () => {
      expect(isTrustedProxy('127.0.0.1', [])).toBe(false);
    });

    it('handles IPv6-mapped IPv4 (::ffff: prefix)', () => {
      expect(isTrustedProxy('::ffff:127.0.0.1', trustedProxies)).toBe(true);
      expect(isTrustedProxy('::ffff:10.0.0.5', trustedProxies)).toBe(true);
    });

    it('rejects malformed IPs gracefully', () => {
      expect(isTrustedProxy('not-an-ip', trustedProxies)).toBe(false);
      expect(isTrustedProxy('999.999.999.999', trustedProxies)).toBe(false);
    });
  });

  describe('resolveClientIp', () => {
    const mockRequest = (headers: Record<string, string>) =>
      ({
        headers: {
          get: (name: string) => headers[name.toLowerCase()] ?? null,
        },
      }) as unknown as Request;

    it('returns peer IP when peer is not trusted (spoofed XFF ignored)', () => {
      const req = mockRequest({ 'x-forwarded-for': '1.2.3.4' });
      // 8.8.8.8 is not in trustedProxies
      expect(resolveClientIp(req, '8.8.8.8', trustedProxies)).toBe('8.8.8.8');
    });

    it('returns peer IP when X-Real-IP present but peer not trusted', () => {
      const req = mockRequest({ 'x-real-ip': '5.6.7.8' });
      expect(resolveClientIp(req, '8.8.8.8', trustedProxies)).toBe('8.8.8.8');
    });

    it('uses X-Real-IP when peer is trusted and X-Forwarded-For is absent', () => {
      const req = mockRequest({ 'x-real-ip': '1.2.3.4' });
      expect(resolveClientIp(req, '10.0.0.1', trustedProxies)).toBe('1.2.3.4');
    });

    it('prefers X-Forwarded-For rightmost entry over spoofed X-Real-IP when peer is trusted', () => {
      const req = mockRequest({
        'x-real-ip': '9.9.9.9',
        'x-forwarded-for': '1.2.3.4, 5.6.7.8',
      });
      expect(resolveClientIp(req, '10.0.0.1', trustedProxies)).toBe('5.6.7.8');
    });

    it('falls back to X-Forwarded-For last entry when peer trusted and no X-Real-IP', () => {
      const req = mockRequest({ 'x-forwarded-for': '1.2.3.4, 5.6.7.8' });
      expect(resolveClientIp(req, '10.0.0.1', trustedProxies)).toBe('5.6.7.8');
    });

    it('uses X-Forwarded-For single entry when peer trusted', () => {
      const req = mockRequest({ 'x-forwarded-for': '1.2.3.4' });
      expect(resolveClientIp(req, '10.0.0.1', trustedProxies)).toBe('1.2.3.4');
    });

    it('handles IPv6-mapped peer IP in trusted range', () => {
      const req = mockRequest({ 'x-forwarded-for': '1.2.3.4' });
      expect(resolveClientIp(req, '::ffff:10.0.0.1', trustedProxies)).toBe('1.2.3.4');
    });

    it('returns peer IP when trusted but no XFF/X-Real-IP headers', () => {
      const req = mockRequest({});
      expect(resolveClientIp(req, '10.0.0.1', trustedProxies)).toBe('10.0.0.1');
    });

    it('returns "local" when no peer IP and no headers', () => {
      const req = mockRequest({});
      expect(resolveClientIp(req, null, trustedProxies)).toBe('local');
    });

    it('handles empty X-Forwarded-For gracefully', () => {
      const req = mockRequest({ 'x-forwarded-for': '' });
      expect(resolveClientIp(req, '10.0.0.1', trustedProxies)).toBe('10.0.0.1');
    });

    it('ignores spoofed XFF from untrusted peer (critical: F12)', () => {
      const req = mockRequest({ 'x-forwarded-for': '1.2.3.4' });
      // Attacker at 203.0.113.50 (public IP) tries to spoof XFF
      expect(resolveClientIp(req, '203.0.113.50', trustedProxies)).toBe('203.0.113.50');
    });
  });
});