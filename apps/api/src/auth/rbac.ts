/**
 * Server-side authorization for organization-scoped routes.
 * - The active organization comes from the X-Active-Organization header but is only
 *   trusted when the user has an active membership in it (SEC-05).
 * - Permissions are read from the database on every request, so a role removed
 *   mid-session takes effect on the next request (SEC-11).
 * - Branch scope: a branch-checked request is allowed only for branches listed in
 *   user_branch_access for that membership. No rows means no branch access.
 */
import { and, eq, isNull, or } from 'drizzle-orm';
import { getDb, schema } from '@stockflow/database';

export type Denied = { status: number; code: string; message: string };

export type Access = {
  userId: string;
  organizationId: string;
  membershipId: string;
  permissions: ReadonlySet<string>;
  branchIds: ReadonlySet<string>;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Loads the user's active membership in the organization with its permissions and branches. */
export async function loadAccess(userId: string, organizationId: string): Promise<Access | null> {
  const db = getDb();

  const [membership] = await db
    .select({ id: schema.memberships.id })
    .from(schema.memberships)
    .where(
      and(
        eq(schema.memberships.userId, userId),
        eq(schema.memberships.organizationId, organizationId),
        eq(schema.memberships.status, 'active'),
      ),
    )
    .limit(1);
  if (!membership) return null;

  // Only roles that are system roles or belong to this organization count (org scoping).
  const permissionRows = await db
    .selectDistinct({ key: schema.permissions.key })
    .from(schema.membershipRoles)
    .innerJoin(schema.roles, eq(schema.roles.id, schema.membershipRoles.roleId))
    .innerJoin(schema.rolePermissions, eq(schema.rolePermissions.roleId, schema.roles.id))
    .innerJoin(schema.permissions, eq(schema.permissions.id, schema.rolePermissions.permissionId))
    .where(
      and(
        eq(schema.membershipRoles.membershipId, membership.id),
        or(isNull(schema.roles.organizationId), eq(schema.roles.organizationId, organizationId)),
      ),
    );

  const branchRows = await db
    .select({ branchId: schema.userBranchAccess.branchId })
    .from(schema.userBranchAccess)
    .where(eq(schema.userBranchAccess.membershipId, membership.id));

  return {
    userId,
    organizationId,
    membershipId: membership.id,
    permissions: new Set(permissionRows.map((row) => row.key)),
    branchIds: new Set(branchRows.map((row) => row.branchId)),
  };
}

/** Checks the active organization, the permission and (optionally) the branch. */
export async function authorize(input: {
  userId: string;
  organizationHeader: string | null;
  permission: string;
  branchId?: string;
}): Promise<{ access: Access } | Denied> {
  if (!input.organizationHeader) {
    return { status: 403, code: 'FORBIDDEN', message: 'Active organization required' };
  }
  if (!UUID.test(input.organizationHeader)) {
    return { status: 400, code: 'VALIDATION_ERROR', message: 'Invalid active organization' };
  }
  if (input.branchId !== undefined && !UUID.test(input.branchId)) {
    return { status: 400, code: 'VALIDATION_ERROR', message: 'Invalid branch id' };
  }

  const access = await loadAccess(input.userId, input.organizationHeader);
  if (!access) {
    return { status: 403, code: 'FORBIDDEN', message: 'No active membership in this organization' };
  }
  if (!access.permissions.has(input.permission)) {
    return { status: 403, code: 'FORBIDDEN', message: 'Permission denied' };
  }
  if (input.branchId !== undefined && !access.branchIds.has(input.branchId)) {
    return { status: 403, code: 'FORBIDDEN', message: 'Branch out of scope' };
  }
  return { access };
}
