import { Elysia, t } from 'elysia';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { getDb, schema } from '@stockflow/database';
import { requireSession } from './auth.js';
import { authorize } from '../auth/rbac.js';
import { AuthError, approveUser, listUsers, rejectUser } from '../auth/service.js';
import { AuditService } from '../inventory/audit.js';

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
  )
  .get('/members', async ({ request, set }) => {
    const g = await gate(request, 'member.read');
    if (!g.ok) {
      set.status = g.status;
      return g.body;
    }
    const db = getDb();
    const rows = await db
      .select({
        membershipId: schema.memberships.id,
        userId: schema.users.id,
        email: schema.users.email,
        displayName: schema.users.displayName,
        status: schema.memberships.status,
      })
      .from(schema.memberships)
      .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
      .where(eq(schema.memberships.organizationId, g.orgId));

    const membershipIds = rows.map((r) => r.membershipId);
    const roleRows = membershipIds.length
      ? await db
          .select({
            membershipId: schema.membershipRoles.membershipId,
            roleName: schema.roles.name,
          })
          .from(schema.membershipRoles)
          .innerJoin(schema.roles, eq(schema.roles.id, schema.membershipRoles.roleId))
          .where(inArray(schema.membershipRoles.membershipId, membershipIds))
      : [];

    const branchRows = membershipIds.length
      ? await db
          .select({
            membershipId: schema.userBranchAccess.membershipId,
            branchId: schema.userBranchAccess.branchId,
          })
          .from(schema.userBranchAccess)
          .where(inArray(schema.userBranchAccess.membershipId, membershipIds))
      : [];

    const items = rows.map((r) => ({
      ...r,
      roles: roleRows.filter((rr) => rr.membershipId === r.membershipId).map((rr) => rr.roleName),
      branchIds: branchRows.filter((br) => br.membershipId === r.membershipId).map((br) => br.branchId),
    }));

    return { success: true, data: { items } };
  })
  .patch(
    '/members/:membershipId',
    async ({ params, body, request, set }) => {
      const g = await gate(request, 'role.manage');
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      const db = getDb();
      const [membership] = await db
        .select({ id: schema.memberships.id, userId: schema.memberships.userId })
        .from(schema.memberships)
        .where(
          and(
            eq(schema.memberships.id, params.membershipId),
            eq(schema.memberships.organizationId, g.orgId),
          ),
        );
      if (!membership) {
        set.status = 404;
        return errorBody('NOT_FOUND', 'Membership not found');
      }

      const [role] = await db
        .select({ id: schema.roles.id, name: schema.roles.name })
        .from(schema.roles)
        .where(and(isNull(schema.roles.organizationId), eq(schema.roles.name, body.roleName)));
      if (!role) {
        set.status = 400;
        return errorBody('VALIDATION_ERROR', 'Invalid role');
      }

      await db.transaction(async (tx) => {
        await tx.delete(schema.membershipRoles).where(eq(schema.membershipRoles.membershipId, membership.id));
        await tx.insert(schema.membershipRoles).values({ membershipId: membership.id, roleId: role.id });

        await tx.delete(schema.userBranchAccess).where(eq(schema.userBranchAccess.membershipId, membership.id));
        if (body.branchIds.length > 0) {
          await tx
            .insert(schema.userBranchAccess)
            .values(body.branchIds.map((branchId) => ({ membershipId: membership.id, branchId })))
            .onConflictDoNothing();
        }

        await new AuditService().log(
          {
            organizationId: g.orgId,
            userId: g.userId,
            action: 'member.access_updated',
            entityType: 'membership',
            entityId: membership.id,
            metadata: { roleName: body.roleName, branchIds: body.branchIds },
          },
          tx,
        );
      });

      return { success: true, data: { membershipId: membership.id, roleName: body.roleName, branchIds: body.branchIds } };
    },
    {
      params: t.Object({ membershipId: t.String({ format: 'uuid' }) }),
      body: t.Object({
        roleName: t.Union([
          t.Literal('owner'),
          t.Literal('admin'),
          t.Literal('manager'),
          t.Literal('staff'),
          t.Literal('auditor'),
        ]),
        branchIds: t.Array(t.String({ format: 'uuid' })),
      }),
    },
  );
