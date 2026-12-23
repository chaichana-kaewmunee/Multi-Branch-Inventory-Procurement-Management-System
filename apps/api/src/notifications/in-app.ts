import { and, eq, inArray, ne } from 'drizzle-orm';
import { getDb, schema } from '@stockflow/database';

export interface NotifyApproversInput {
  organizationId: string;
  permission: string;
  excludeUserId: string;
  title: string;
  body: string;
  branchId?: string | null;
}

/**
 * Inserts in-app notifications for active organization members who hold `permission`
 * (and have access to `branchId` if specified), excluding the submitter.
 * Best-effort: errors are swallowed so document transitions are never blocked.
 */
export async function notifyApprovers(input: NotifyApproversInput): Promise<void> {
  try {
    const db = getDb();
    const candidates = await db
      .select({
        membershipId: schema.memberships.id,
        userId: schema.memberships.userId,
        roleName: schema.roles.name,
        roleOrgId: schema.roles.organizationId,
      })
      .from(schema.memberships)
      .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
      .innerJoin(schema.membershipRoles, eq(schema.membershipRoles.membershipId, schema.memberships.id))
      .innerJoin(schema.roles, eq(schema.roles.id, schema.membershipRoles.roleId))
      .innerJoin(schema.rolePermissions, eq(schema.rolePermissions.roleId, schema.membershipRoles.roleId))
      .innerJoin(schema.permissions, eq(schema.permissions.id, schema.rolePermissions.permissionId))
      .where(
        and(
          eq(schema.memberships.organizationId, input.organizationId),
          eq(schema.memberships.status, 'active'),
          eq(schema.users.status, 'active'),
          eq(schema.permissions.key, input.permission),
          ne(schema.memberships.userId, input.excludeUserId),
        ),
      );

    if (candidates.length === 0) return;

    const uniqueByMembership = new Map<string, string>();
    const orgWideMemberships = new Set<string>();
    for (const row of candidates) {
      uniqueByMembership.set(row.membershipId, row.userId);
      if (row.roleOrgId === null && row.roleName === 'owner') {
        orgWideMemberships.add(row.membershipId);
      }
    }

    let recipientUserIds: string[];
    if (input.branchId) {
      const membershipIds = Array.from(uniqueByMembership.keys());
      const accessRows = await db
        .select({
          membershipId: schema.userBranchAccess.membershipId,
          branchId: schema.userBranchAccess.branchId,
        })
        .from(schema.userBranchAccess)
        .where(inArray(schema.userBranchAccess.membershipId, membershipIds));

      const branchesByMembership = new Map<string, Set<string>>();
      for (const a of accessRows) {
        let set = branchesByMembership.get(a.membershipId);
        if (!set) {
          set = new Set<string>();
          branchesByMembership.set(a.membershipId, set);
        }
        set.add(a.branchId);
      }

      const eligible = new Set<string>();
      for (const [membershipId, userId] of uniqueByMembership) {
        const scoped = branchesByMembership.get(membershipId);
        if (orgWideMemberships.has(membershipId) || (scoped && scoped.has(input.branchId))) {
          eligible.add(userId);
        }
      }
      recipientUserIds = Array.from(eligible);
    } else {
      recipientUserIds = Array.from(new Set(uniqueByMembership.values()));
    }

    if (recipientUserIds.length === 0) return;

    const title = input.title.slice(0, 200);
    await db.insert(schema.notifications).values(
      recipientUserIds.map((userId) => ({
        organizationId: input.organizationId,
        userId,
        title,
        body: input.body,
      })),
    );
  } catch {
    // Non-critical in-app notification must not fail the workflow transition.
  }
}
