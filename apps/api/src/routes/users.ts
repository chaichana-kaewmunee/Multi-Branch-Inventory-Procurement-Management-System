import { Elysia, t } from 'elysia';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { getDb, schema } from '@stockflow/database';
import { requireSession } from './auth.js';
import { authorize } from '../auth/rbac.js';
import { AuthError, approveUser, listUsers, rejectUser, unlockUser } from '../auth/service.js';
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
  return {
    ok: true as const,
    orgId: result.access.organizationId,
    userId: session.ctx.userId,
    branchIds: result.access.branchIds,
    isOrgWide: result.access.isOrgWide,
  };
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
      if (!g.isOrgWide && g.branchIds.size === 0) {
        set.status = 403;
        return errorBody('FORBIDDEN', 'No branch scope assigned to list users');
      }
      const items = await listUsers(g.orgId, query.status, {
        isOrgWide: g.isOrgWide,
        branchIds: g.branchIds,
      });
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
    async ({ params, body, request, set }) => {
      const g = await gate(request, 'member.manage');
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      if (!g.isOrgWide && g.branchIds.size === 0) {
        set.status = 403;
        return errorBody('FORBIDDEN', 'No branch scope assigned to approve users');
      }

      let assignedBranchIds: string[] | undefined = body?.branchIds
        ? Array.from(new Set(body.branchIds))
        : undefined;

      // Enforce branch-scope boundaries on approval (F5):
      // Non-owner admins cannot mint zero-branch or out-of-scope staff accounts.
      if (!g.isOrgWide) {
        if (g.branchIds.size === 0) {
          set.status = 403;
          return errorBody('FORBIDDEN', 'No branch scope assigned to approve users');
        }
        if (assignedBranchIds && assignedBranchIds.length > 0) {
          if (assignedBranchIds.some((id) => !g.branchIds.has(id))) {
            set.status = 403;
            return errorBody('FORBIDDEN', 'Cannot assign branches outside your own branch scope');
          }
        } else {
          assignedBranchIds = Array.from(g.branchIds);
        }
      } else if (assignedBranchIds && assignedBranchIds.length > 0) {
        const db = getDb();
        const validBranches = await db
          .select({ id: schema.branches.id })
          .from(schema.branches)
          .where(
            and(
              eq(schema.branches.organizationId, g.orgId),
              inArray(schema.branches.id, assignedBranchIds),
            ),
          );
        if (validBranches.length !== assignedBranchIds.length) {
          set.status = 400;
          return errorBody('VALIDATION_ERROR', 'One or more branch IDs do not belong to this organization');
        }
      }

      try {
        const data = await approveUser({
          targetUserId: params.id,
          adminUserId: g.userId,
          organizationId: g.orgId,
          branchIds: assignedBranchIds,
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
    {
      params: t.Object({ id: t.String({ format: 'uuid' }) }),
      body: t.Optional(t.Object({ branchIds: t.Optional(t.Array(t.String({ format: 'uuid' }))) })),
    },
  )
  .post(
    '/:id/unlock',
    async ({ params, request, set }) => {
      const g = await gate(request, 'member.manage');
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      if (!g.isOrgWide) {
        set.status = 403;
        return errorBody('FORBIDDEN', 'Only an organization owner can unlock accounts');
      }
      try {
        const data = await unlockUser({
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
      if (!g.isOrgWide && g.branchIds.size === 0) {
        set.status = 403;
        return errorBody('FORBIDDEN', 'No branch scope assigned to reject users');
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
    if (!g.isOrgWide && g.branchIds.size === 0) {
      set.status = 403;
      return errorBody('FORBIDDEN', 'No branch scope assigned to list members');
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

    const branchRows = rows.length
      ? await db
          .select({
            membershipId: schema.userBranchAccess.membershipId,
            branchId: schema.userBranchAccess.branchId,
          })
          .from(schema.userBranchAccess)
          .where(
            inArray(
              schema.userBranchAccess.membershipId,
              rows.map((r) => r.membershipId),
            ),
          )
      : [];

    const branchIdsByMembership = new Map<string, string[]>();
    for (const branchRow of branchRows) {
      const ids = branchIdsByMembership.get(branchRow.membershipId) ?? [];
      ids.push(branchRow.branchId);
      branchIdsByMembership.set(branchRow.membershipId, ids);
    }

    const visibleRows = g.isOrgWide
      ? rows
      : rows.filter((row) => {
          const memberBranchIds = branchIdsByMembership.get(row.membershipId) ?? [];
          return memberBranchIds.some((branchId) => g.branchIds.has(branchId));
        });

    const membershipIds = visibleRows.map((r) => r.membershipId);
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

    const items = visibleRows.map((r) => ({
      ...r,
      roles: roleRows.filter((rr) => rr.membershipId === r.membershipId).map((rr) => rr.roleName),
      branchIds: g.isOrgWide
        ? (branchIdsByMembership.get(r.membershipId) ?? [])
        : (branchIdsByMembership.get(r.membershipId) ?? []).filter((branchId) => g.branchIds.has(branchId)),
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

      // Validate that every requested branchId belongs to g.orgId (prevents cross-tenant branch injection)
      const uniqueBranchIds = Array.from(new Set(body.branchIds));
      if (uniqueBranchIds.length > 0) {
        const validBranches = await db
          .select({ id: schema.branches.id })
          .from(schema.branches)
          .where(and(eq(schema.branches.organizationId, g.orgId), inArray(schema.branches.id, uniqueBranchIds)));
        if (validBranches.length !== uniqueBranchIds.length) {
          set.status = 400;
          return errorBody('VALIDATION_ERROR', 'One or more branch IDs do not belong to this organization');
        }
      }

      // Perform owner, last-owner, and branch-scope checks atomically inside db.transaction (F14, F15, F24)
      const txResult = await db.transaction(async (tx) => {
        // Lock the organization row to serialize concurrent owner/role mutations (F24)
        await tx
          .select({ id: schema.organizations.id })
          .from(schema.organizations)
          .where(eq(schema.organizations.id, g.orgId))
          .for('update');

        const [callerMembership] = await tx
          .select({ id: schema.memberships.id })
          .from(schema.memberships)
          .where(and(eq(schema.memberships.organizationId, g.orgId), eq(schema.memberships.userId, g.userId)));

        const callerRoles = callerMembership
          ? await tx
              .select({ name: schema.roles.name })
              .from(schema.membershipRoles)
              .innerJoin(schema.roles, eq(schema.roles.id, schema.membershipRoles.roleId))
              .where(
                and(
                  eq(schema.membershipRoles.membershipId, callerMembership.id),
                  isNull(schema.roles.organizationId),
                ),
              )
          : [];
        const callerIsOwner = callerRoles.some((r) => r.name === 'owner');

        const targetRoles = await tx
          .select({ name: schema.roles.name })
          .from(schema.membershipRoles)
          .innerJoin(schema.roles, eq(schema.roles.id, schema.membershipRoles.roleId))
          .where(
            and(
              eq(schema.membershipRoles.membershipId, membership.id),
              isNull(schema.roles.organizationId),
            ),
          );
        const targetIsOwner = targetRoles.some((r) => r.name === 'owner');

        if ((body.roleName === 'owner' || targetIsOwner) && !callerIsOwner) {
          return {
            ok: false as const,
            status: 403,
            body: errorBody('FORBIDDEN', 'Only an organization owner can assign or modify the owner role'),
          };
        }

        if (targetIsOwner && body.roleName !== 'owner') {
          const orgOwners = await tx
            .select({ membershipId: schema.memberships.id })
            .from(schema.memberships)
            .innerJoin(schema.membershipRoles, eq(schema.membershipRoles.membershipId, schema.memberships.id))
            .innerJoin(schema.roles, eq(schema.roles.id, schema.membershipRoles.roleId))
            .where(
              and(
                eq(schema.memberships.organizationId, g.orgId),
                eq(schema.memberships.status, 'active'),
                isNull(schema.roles.organizationId),
                eq(schema.roles.name, 'owner'),
              ),
            );
          if (orgOwners.length <= 1) {
            return {
              ok: false as const,
              status: 409,
              body: errorBody('CONFLICT', 'Cannot demote the last owner of the organization'),
            };
          }
        }

        // Prevent branch-scoped or zero-branch non-owner admins from escalating or
        // modifying org-wide / out-of-scope members (F14, F15)
        if (!callerIsOwner) {
          const callerBranches = callerMembership
            ? await tx
                .select({ branchId: schema.userBranchAccess.branchId })
                .from(schema.userBranchAccess)
                .where(eq(schema.userBranchAccess.membershipId, callerMembership.id))
            : [];
          if (callerBranches.length === 0) {
            return {
              ok: false as const,
              status: 403,
              body: errorBody('FORBIDDEN', 'No branch scope assigned to manage member branch access'),
            };
          }
          const allowedSet = new Set(callerBranches.map((b) => b.branchId));

          const targetBranches = await tx
            .select({ branchId: schema.userBranchAccess.branchId })
            .from(schema.userBranchAccess)
            .where(eq(schema.userBranchAccess.membershipId, membership.id));
          if (
            targetBranches.length === 0 ||
            targetBranches.some((b) => !allowedSet.has(b.branchId))
          ) {
            return {
              ok: false as const,
              status: 403,
              body: errorBody('FORBIDDEN', 'Cannot modify org-wide or out-of-scope member'),
            };
          }

          if (uniqueBranchIds.length === 0 || uniqueBranchIds.some((id) => !allowedSet.has(id))) {
            return {
              ok: false as const,
              status: 403,
              body: errorBody('FORBIDDEN', 'Cannot grant branch access outside your own branch scope'),
            };
          }
        }

        await tx.delete(schema.membershipRoles).where(eq(schema.membershipRoles.membershipId, membership.id));
        await tx.insert(schema.membershipRoles).values({ membershipId: membership.id, roleId: role.id });

        await tx.delete(schema.userBranchAccess).where(eq(schema.userBranchAccess.membershipId, membership.id));
        if (uniqueBranchIds.length > 0) {
          await tx
            .insert(schema.userBranchAccess)
            .values(uniqueBranchIds.map((branchId) => ({ membershipId: membership.id, branchId })))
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

        return { ok: true as const };
      });

      if (!txResult.ok) {
        set.status = txResult.status;
        return txResult.body;
      }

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
  )
  .post(
    '/invite',
    async ({ body, request, set }) => {
      const g = await gate(request, 'member.manage');
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      if (body.roleName === 'owner' && !g.isOrgWide) {
        set.status = 403;
        return errorBody('FORBIDDEN', 'Only an organization owner can invite an owner');
      }
      const uniqueBranchIds = Array.from(new Set(body.branchIds ?? []));
      if (!g.isOrgWide) {
        if (g.branchIds.size === 0 || uniqueBranchIds.length === 0 || uniqueBranchIds.some((id) => !g.branchIds.has(id))) {
          set.status = 403;
          return errorBody('FORBIDDEN', 'Cannot invite member outside your own branch scope');
        }
      }

      const db = getDb();
      const email = body.email.trim().toLowerCase();
      const [targetUser] = await db
        .select({ id: schema.users.id, email: schema.users.email, displayName: schema.users.displayName, status: schema.users.status })
        .from(schema.users)
        .where(eq(schema.users.email, email))
        .limit(1);
      if (!targetUser || targetUser.status !== 'active') {
        set.status = 404;
        return errorBody('NOT_FOUND', 'Active user with this email was not found');
      }

      const [existingMembership] = await db
        .select({ id: schema.memberships.id })
        .from(schema.memberships)
        .where(and(eq(schema.memberships.organizationId, g.orgId), eq(schema.memberships.userId, targetUser.id)))
        .limit(1);
      if (existingMembership) {
        set.status = 409;
        return errorBody('CONFLICT', 'User is already a member or has a pending invite in this organization');
      }

      const [role] = await db
        .select({ id: schema.roles.id })
        .from(schema.roles)
        .where(and(isNull(schema.roles.organizationId), eq(schema.roles.name, body.roleName)))
        .limit(1);
      if (!role) {
        set.status = 400;
        return errorBody('VALIDATION_ERROR', 'Invalid role');
      }

      if (uniqueBranchIds.length > 0) {
        const validBranches = await db
          .select({ id: schema.branches.id })
          .from(schema.branches)
          .where(and(eq(schema.branches.organizationId, g.orgId), inArray(schema.branches.id, uniqueBranchIds)));
        if (validBranches.length !== uniqueBranchIds.length) {
          set.status = 400;
          return errorBody('VALIDATION_ERROR', 'One or more branch IDs do not belong to this organization');
        }
      }

      const membership = await db.transaction(async (tx) => {
        const [created] = await tx
          .insert(schema.memberships)
          .values({
            organizationId: g.orgId,
            userId: targetUser.id,
            status: 'invited',
            isDefault: false,
          })
          .returning({ id: schema.memberships.id, status: schema.memberships.status });
        if (!created) throw new Error('Failed to create membership');

        await tx.insert(schema.membershipRoles).values({ membershipId: created.id, roleId: role.id });
        if (uniqueBranchIds.length > 0) {
          await tx
            .insert(schema.userBranchAccess)
            .values(uniqueBranchIds.map((branchId) => ({ membershipId: created.id, branchId })))
            .onConflictDoNothing();
        }
        await new AuditService().log(
          {
            organizationId: g.orgId,
            userId: g.userId,
            action: 'member.invited',
            entityType: 'membership',
            entityId: created.id,
            metadata: { email, roleName: body.roleName, branchIds: uniqueBranchIds },
          },
          tx,
        );
        return created;
      });

      set.status = 201;
      return { success: true, data: { membershipId: membership.id, email: targetUser.email, status: membership.status } };
    },
    {
      body: t.Object({
        email: t.String({ format: 'email', maxLength: 255 }),
        roleName: t.Union([
          t.Literal('owner'),
          t.Literal('admin'),
          t.Literal('manager'),
          t.Literal('staff'),
          t.Literal('auditor'),
        ]),
        branchIds: t.Optional(t.Array(t.String({ format: 'uuid' }))),
      }),
    },
  );
