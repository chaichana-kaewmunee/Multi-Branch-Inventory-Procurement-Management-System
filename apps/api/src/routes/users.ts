import { Elysia, t } from 'elysia';
import { requireSession } from './auth.js';
import { authorize } from '../auth/rbac.js';
import { AuthError, approveUser, listUsers, rejectUser } from '../auth/service.js';

function errorBody(code: string, message: string) {
  return { success: false as const, error: { code, message } };
}

async function gate(request: Request, permission: string) {
  const session = await requireSession(request, request.method);
  if ('status' in session) {
    return { ok: false as const, status: session.status, body: errorBody(session.code, session.message) };
  }
  const result = await authorize({
    userId: session.ctx.userId,
    organizationHeader: request.headers.get('x-active-organization'),
    permission,
  });
  if ('status' in result) {
    return { ok: false as const, status: result.status, body: errorBody(result.code, result.message) };
  }
  return { ok: true as const, orgId: result.access.organizationId, userId: session.ctx.userId };
}

export const userApprovalRoutes = new Elysia({ prefix: '/api/v1/users' })
  .get(
    '/',
    async ({ query, request, set }) => {
      const g = await gate(request, 'member.manage');
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      const items = await listUsers(query.status);
      return { success: true, data: { items } };
    },
    {
      query: t.Object({
        status: t.Optional(t.Union([t.Literal('pending'), t.Literal('active'), t.Literal('rejected')])),
      }),
    },
  )
  .post(
    '/:id/approve',
    async ({ params, request, set }) => {
      const g = await gate(request, 'member.manage');
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      try {
        const data = await approveUser({
          targetUserId: params.id,
          adminUserId: g.userId,
          organizationId: g.orgId,
        });
        return { success: true, data };
      } catch (err) {
        if (err instanceof AuthError) {
          set.status = err.status;
          return errorBody(err.code, err.message);
        }
        throw err;
      }
    },
    { params: t.Object({ id: t.String({ format: 'uuid' }) }) },
  )
  .post(
    '/:id/reject',
    async ({ params, request, set }) => {
      const g = await gate(request, 'member.manage');
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      try {
        const data = await rejectUser({
          targetUserId: params.id,
          adminUserId: g.userId,
          organizationId: g.orgId,
        });
        return { success: true, data };
      } catch (err) {
        if (err instanceof AuthError) {
          set.status = err.status;
          return errorBody(err.code, err.message);
        }
        throw err;
      }
    },
    { params: t.Object({ id: t.String({ format: 'uuid' }) }) },
  );
