/**
 * Auth route tests over HTTP (Phase 2): CSRF on mutating requests (SEC-18),
 * revoked session reuse over HTTP (SEC-19), and session list/revoke.
 * The routes are mounted on their own Elysia app so server.ts does not listen.
 * The login limiter allows 10 attempts per window per IP, so this file makes
 * fewer than 10 login calls in total.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { Elysia } from 'elysia';
import { eq } from 'drizzle-orm';
import { closeDb, getDb, schema } from '@stockflow/database';
import { authRoutes } from '../../src/routes/auth.js';

const app = new Elysia().use(authRoutes);
const run = Date.now().toString(36);
const email = `routes-${run}@test.local`;
const PASSWORD = 'Route-Test-Pass-12345';
const BASE = 'http://localhost';

afterAll(async () => {
  await closeDb();
});

function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  return app.handle(
    new Request(`${BASE}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    }),
  );
}

function get(path: string, cookie?: string) {
  return app.handle(
    new Request(`${BASE}${path}`, { headers: cookie ? { cookie } : {} }),
  );
}

function del(path: string, cookie: string, csrf?: string) {
  return app.handle(
    new Request(`${BASE}${path}`, {
      method: 'DELETE',
      headers: { cookie, ...(csrf ? { 'x-csrf-token': csrf } : {}) },
    }),
  );
}

/** Extracts "sf_session=<token>" from the set-cookie header. */
function sessionCookieFrom(res: Response): string {
  const raw = res.headers.get('set-cookie') ?? '';
  const match = /sf_session=([^;]+)/.exec(raw);
  if (!match) throw new Error('no sf_session cookie in response');
  return `sf_session=${match[1]}`;
}

describe('auth routes', () => {
  let cookie = '';
  let csrf = '';

  it('registers and logs in, issuing an HttpOnly session cookie and a CSRF token', async () => {
    const [org] = await getDb()
      .insert(schema.organizations)
      .values({ name: `RouteOrg ${run}`, slug: `routeorg-${run}` })
      .returning({ id: schema.organizations.id });
    const reg = await post('/api/v1/auth/register', {
      email,
      password: PASSWORD,
      displayName: 'Route Test',
      organizationId: org!.id,
    });
    expect(reg.status).toBe(202);
    await getDb().update(schema.users).set({ status: 'active' }).where(eq(schema.users.email, email));

    const res = await post('/api/v1/auth/login', { email, password: PASSWORD });
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie')).toContain('HttpOnly');
    expect(res.headers.get('set-cookie')).toContain('SameSite=Strict');
    cookie = sessionCookieFrom(res);
    const body = (await res.json()) as { data: { csrfToken: string } };
    csrf = body.data.csrfToken;
    expect(csrf.length).toBeGreaterThan(20);
  });

  it('rejects a mutating request without the CSRF header (SEC-18)', async () => {
    const res = await post('/api/v1/auth/logout', {}, { cookie });
    expect(res.status).toBe(403);
  });

  it('rejects a mutating request with a wrong CSRF header (SEC-18)', async () => {
    const res = await post('/api/v1/auth/logout', {}, { cookie, 'x-csrf-token': 'wrong' });
    expect(res.status).toBe(403);
  });

  it('lists sessions for the current user', async () => {
    const res = await get('/api/v1/auth/sessions', cookie);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: Array<{ id: string; revokedAt: unknown }> };
    expect(body.data.length).toBeGreaterThanOrEqual(1);
    expect(body.data[0]).not.toHaveProperty('tokenHash');
  });

  it('revokes a session by id and then rejects its cookie (SEC-19)', async () => {
    const listed = (await (await get('/api/v1/auth/sessions', cookie)).json()) as {
      data: Array<{ id: string }>;
    };
    const sessionId = listed.data[0]!.id;

    const revoked = await del(`/api/v1/auth/sessions/${sessionId}`, cookie, csrf);
    expect(revoked.status).toBe(200);

    const after = await get('/api/v1/auth/me', cookie);
    expect(after.status).toBe(401);
  });

  it('returns 404 when revoking an unknown session id', async () => {
    const login = await post('/api/v1/auth/login', { email, password: PASSWORD });
    expect(login.status).toBe(200);
    const freshCookie = sessionCookieFrom(login);
    const freshCsrf = ((await login.json()) as { data: { csrfToken: string } }).data.csrfToken;

    const res = await del(
      '/api/v1/auth/sessions/00000000-0000-0000-0000-000000000000',
      freshCookie,
      freshCsrf,
    );
    expect(res.status).toBe(404);
  });
});
