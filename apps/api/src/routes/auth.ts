/**
 * Auth routes: register, login, logout, current user, and session management.
 * Mounted under /api/v1/auth. Thin handlers; all rules live in auth/service.ts.
 */
import { timingSafeEqual } from 'node:crypto';
import { Elysia, t } from 'elysia';
import { and, eq } from 'drizzle-orm';
import { getDb, schema } from '@stockflow/database';
import { AuthError, createSession, login, registerUser, resolveSession, revokeSession, listSessions } from '../auth/service.js';
import type { SessionContext } from '../auth/service.js';
import { hasOrgWideBranchCoverage, loadAccess } from '../auth/rbac.js';
import { SESSION_COOKIE, clearSessionCookie, readCookie, resolveClientIp, sessionCookie } from '../auth/http.js';
import { createRateLimiter } from '../auth/rate-limit.js';
import { env } from '../env.js';

const loginLimiter = createRateLimiter(env.nodeEnv === 'development' ? 100 : 10, 15 * 60 * 1000);
const registerLimiter = createRateLimiter(env.nodeEnv === 'development' ? 100 : 5, 15 * 60 * 1000);

function getPeerIp(request: Request, server: { requestIP?: (req: Request) => { address: string } | null } | null): string | null {
  try {
    return server?.requestIP?.(request)?.address ?? null;
  } catch {
    return null;
  }
}

function fail(status: number, code: string, message: string) {
  return { status, body: { success: false as const, error: { code, message } } };
}

/** Resolves the session from the cookie and checks the CSRF header for unsafe methods. */
export async function requireSession(
  request: Request,
  method: string,
): Promise<{ ctx: SessionContext } | { status: number; code: string; message: string }> {
  const token = readCookie(request.headers.get('cookie'), SESSION_COOKIE);
  if (!token) return { status: 401, code: 'UNAUTHORIZED', message: 'Authentication required' };

  const ctx = await resolveSession(token);
  if (!ctx) return { status: 401, code: 'UNAUTHORIZED', message: 'Authentication required' };

  const unsafe = !['GET', 'HEAD', 'OPTIONS'].includes(method);
  if (unsafe) {
    const headerToken = request.headers.get('x-csrf-token') ?? '';
    const a = Buffer.from(headerToken, 'utf8');
    const b = Buffer.from(ctx.csrfToken, 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      return { status: 403, code: 'FORBIDDEN', message: 'CSRF token missing or invalid' };
    }
  }
  return { ctx };
}

export const authRoutes = new Elysia({ prefix: '/api/v1/auth' })
  .post(
    '/register',
    async ({ body, request, set, server }) => {
      const ip = resolveClientIp(request, getPeerIp(request, server), env.trustedProxies);
      if (!registerLimiter.hit(`reg:${ip}`)) {
        set.status = 429;
        return { success: false, error: { code: 'RATE_LIMITED', message: 'Too many registration attempts' } };
      }
      try {
        await registerUser(body);
        // Uniform 202 response so existing vs new emails cannot be enumerated (F18)
        set.status = 202;
        return { success: true, data: { accepted: true } };
      } catch (err) {
        if (err instanceof AuthError) {
          set.status = err.status;
          return { success: false, error: { code: err.code, message: err.message } };
        }
        throw err;
      }
    },
    {
      body: t.Object({
        email: t.String({ format: 'email', maxLength: 255 }),
        password: t.String({ minLength: 12, maxLength: 128 }),
        displayName: t.String({ minLength: 1, maxLength: 200 }),
        organizationId: t.Optional(t.String({ format: 'uuid' })),
        organizationSlug: t.Optional(t.String({ minLength: 1, maxLength: 100 })),
      }),
    },
  )
  .post(
    '/login',
    async ({ body, request, set, server }) => {
      const ip = resolveClientIp(request, getPeerIp(request, server), env.trustedProxies);
      if (!loginLimiter.hit(`ip:${ip}`)) {
        set.status = 429;
        return { success: false, error: { code: 'RATE_LIMITED', message: 'Too many login attempts' } };
      }
      try {
        const issued = await login({ ...body, clientIp: ip });
        set.headers['set-cookie'] = sessionCookie(issued.token, undefined, env.nodeEnv);
        return {
          success: true,
          data: { csrfToken: issued.csrfToken, expiresAt: issued.expiresAt },
        };
      } catch (err) {
        if (err instanceof AuthError) {
          set.status = err.status;
          return { success: false, error: { code: err.code, message: err.message } };
        }
        throw err;
      }
    },
    {
      body: t.Object({
        email: t.String({ maxLength: 255 }),
        password: t.String({ maxLength: 128 }),
      }),
    },
  )
  .post('/logout', async ({ request, set }) => {
    const auth = await requireSession(request, request.method);
    if ('status' in auth) {
      set.status = auth.status;
      return { success: false, error: { code: auth.code, message: auth.message } };
    }
    await revokeSession(auth.ctx.sessionId, auth.ctx.userId, 'auth.logout');
    set.headers['set-cookie'] = clearSessionCookie(env.nodeEnv);
    return { success: true, data: { loggedOut: true } };
  })
  .get('/me', async ({ request, set }) => {
    const auth = await requireSession(request, request.method);
    if ('status' in auth) {
      set.status = auth.status;
      return { success: false, error: { code: auth.code, message: auth.message } };
    }
    const db = getDb();
    const orgRows = await db
      .select({
        id: schema.organizations.id,
        name: schema.organizations.name,
        slug: schema.organizations.slug,
      })
      .from(schema.memberships)
      .innerJoin(schema.organizations, eq(schema.memberships.organizationId, schema.organizations.id))
      .where(
        and(
          eq(schema.memberships.userId, auth.ctx.userId),
          eq(schema.memberships.status, 'active'),
          eq(schema.organizations.status, 'active'),
        ),
      );

    const orgs = await Promise.all(
      orgRows.map(async (org) => {
        const access = await loadAccess(auth.ctx.userId, org.id);
        const permissions = access ? Array.from(access.permissions).sort() : [];
        const hasAuditRead = Boolean(access?.permissions.has('audit.read'));
        const canReadAuditLogs =
          hasAuditRead && access
            ? await hasOrgWideBranchCoverage(org.id, access.branchIds, access.isOrgWide)
            : false;
        const canReconcileAudit = Boolean(
          hasAuditRead && access && (access.isOrgWide || access.branchIds.size > 0),
        );
        return {
          ...org,
          permissions,
          canReadAuditLogs,
          canReconcileAudit,
        };
      }),
    );

    return {
      success: true,
      data: {
        userId: auth.ctx.userId,
        email: auth.ctx.email,
        displayName: auth.ctx.displayName,
        csrfToken: auth.ctx.csrfToken,
        organizations: orgs,
      },
    };
  })
  .get('/sessions', async ({ request, set }) => {
    const auth = await requireSession(request, request.method);
    if ('status' in auth) {
      set.status = auth.status;
      return { success: false, error: { code: auth.code, message: auth.message } };
    }
    const rows = await listSessions(auth.ctx.userId);
    return { success: true, data: rows };
  })
  .delete('/sessions/:id', async ({ params, request, set }) => {
    const auth = await requireSession(request, request.method);
    if ('status' in auth) {
      set.status = auth.status;
      return { success: false, error: { code: auth.code, message: auth.message } };
    }
    const revoked = await revokeSession(params.id, auth.ctx.userId);
    if (!revoked) {
      set.status = 404;
      return { success: false, error: { code: 'NOT_FOUND', message: 'Session not found' } };
    }
    return { success: true, data: { revoked: true } };
  }, { params: t.Object({ id: t.String({ format: 'uuid' }) }) });

export { createSession, fail };
