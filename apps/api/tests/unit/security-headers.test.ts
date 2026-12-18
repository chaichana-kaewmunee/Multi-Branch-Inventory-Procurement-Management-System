import { describe, expect, it } from 'vitest';
import { Elysia } from 'elysia';
import { cors } from '@elysiajs/cors';

describe('CORS middleware (C1)', () => {
  const allowedOrigins = ['http://localhost:5173', 'https://app.example.com'];

  it('allows requests from configured origins with credentials', async () => {
    const app = new Elysia()
      .use(cors({
        origin: allowedOrigins,
        credentials: true,
      }))
      .get('/test', () => 'ok');

    const res = await app.handle(
      new Request('http://localhost/test', {
        headers: { origin: 'http://localhost:5173' },
      })
    );

    expect(res.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
    expect(res.headers.get('access-control-allow-credentials')).toBe('true');
  });

  it('allows requests from second configured origin', async () => {
    const app = new Elysia()
      .use(cors({
        origin: allowedOrigins,
        credentials: true,
      }))
      .get('/test', () => 'ok');

    const res = await app.handle(
      new Request('http://localhost/test', {
        headers: { origin: 'https://app.example.com' },
      })
    );

    expect(res.headers.get('access-control-allow-origin')).toBe('https://app.example.com');
    expect(res.headers.get('access-control-allow-credentials')).toBe('true');
  });

  it('rejects requests from non-configured origins', async () => {
    const app = new Elysia()
      .use(cors({
        origin: allowedOrigins,
        credentials: true,
      }))
      .get('/test', () => 'ok');

    const res = await app.handle(
      new Request('http://localhost/test', {
        headers: { origin: 'https://evil.com' },
      })
    );

    // Should not have CORS headers for disallowed origin
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('handles preflight OPTIONS requests', async () => {
    const app = new Elysia()
      .use(cors({
        origin: allowedOrigins,
        credentials: true,
        allowedHeaders: ['Content-Type', 'X-CSRF-Token'],
        methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      }))
      .get('/test', () => 'ok')
      .post('/test', () => 'ok');

    const res = await app.handle(
      new Request('http://localhost/test', {
        method: 'OPTIONS',
        headers: {
          origin: 'http://localhost:5173',
          'access-control-request-method': 'POST',
          'access-control-request-headers': 'content-type, x-csrf-token',
        },
      })
    );

    expect(res.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
    expect(res.headers.get('access-control-allow-credentials')).toBe('true');
    expect(res.headers.get('access-control-allow-methods')).toContain('POST');
    expect(res.headers.get('access-control-allow-headers')).toContain('Content-Type');
    expect(res.headers.get('access-control-allow-headers')).toContain('X-CSRF-Token');
  });
});

// Security headers (C2, P1-2, SF-08)
describe('CSP security header (SF-08)', () => {
  it('sets strict API Content-Security-Policy via onBeforeHandle', async () => {
    const app = new Elysia()
      .onBeforeHandle({ as: 'global' }, ({ set }) => {
        set.headers['Content-Security-Policy'] = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'";
      })
      .get('/ping', () => ({ ok: true }));

    const res = await app.handle(new Request('http://localhost/ping'));
    expect(res.headers.get('content-security-policy')).toBe(
      "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
    );
  });
});