/**
 * Server-side authorization for organization-scoped routes.
 * - The active organization comes from the X-Active-Organization header but is only
 *   trusted when the user has an active membership in it (SEC-05).
 * - Permissions are read from the database on every request, so a role removed
 *   mid-session takes effect on the next request (SEC-11).
 * - Branch scope: a branch-checked request is allowed only for branches listed in
 *   user_branch_access for that membership. No rows means no branch access.
 */
import { and, eq, inArray, isNull, or } from 'drizzle-orm';
import { getDb, schema } from '@stockflow/database';

export type Denied = { status: number; code: string; message: string };

export type Access = {
  userId: string;
  organizationId: string;
  membershipId: string;
  permissions: ReadonlySet<string>;
  branchIds: ReadonlySet<string>;
  /** True only when the membership holds the system 'owner' role (explicit org-wide scope, F4). */
  isOrgWide: boolean;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Loads the user's active membership in the organization with its permissions and branches. */
export async function loadAccess(userId: string, organizationId: string): Promise<Access | null> {
  const db = getDb();

  const [membership] = await db
    .select({ id: schema.memberships.id })
    .from(schema.memberships)
    .innerJoin(schema.organizations, eq(schema.memberships.organizationId, schema.organizations.id))
    .where(
      and(
        eq(schema.memberships.userId, userId),
        eq(schema.memberships.organizationId, organizationId),
        eq(schema.memberships.status, 'active'),
        eq(schema.organizations.status, 'active'),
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

  const ownerRows = await db
    .select({ name: schema.roles.name })
    .from(schema.membershipRoles)
    .innerJoin(schema.roles, eq(schema.roles.id, schema.membershipRoles.roleId))
    .where(
      and(
        eq(schema.membershipRoles.membershipId, membership.id),
        isNull(schema.roles.organizationId),
        eq(schema.roles.name, 'owner'),
      ),
    )
    .limit(1);

  return {
    userId,
    organizationId,
    membershipId: membership.id,
    permissions: new Set(permissionRows.map((row) => row.key)),
    branchIds: new Set(branchRows.map((row) => row.branchId)),
    isOrgWide: ownerRows.length > 0,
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

/** Looks up the branchId of an org-scoped warehouse for branch-scope authorization. */
export async function resolveWarehouseBranch(organizationId: string, warehouseId: string): Promise<string | undefined> {
  if (!UUID.test(organizationId) || !UUID.test(warehouseId)) return undefined;
  const db = getDb();
  const [wh] = await db
    .select({ branchId: schema.warehouses.branchId })
    .from(schema.warehouses)
    .where(and(eq(schema.warehouses.id, warehouseId), eq(schema.warehouses.organizationId, organizationId)))
    .limit(1);
  return wh?.branchId;
}

/** Looks up the branchId of an org-scoped document entity for /:id branch-scope enforcement. */
export async function resolveEntityBranch(
  entity: 'adjustment' | 'transfer' | 'purchase_order' | 'goods_receipt' | 'stock_count',
  organizationId: string,
  entityId: string,
): Promise<string | undefined> {
  if (!UUID.test(organizationId) || !UUID.test(entityId)) return undefined;
  const db = getDb();
  let warehouseId: string | undefined;

  if (entity === 'adjustment') {
    const [r] = await db
      .select({ warehouseId: schema.inventoryAdjustments.warehouseId })
      .from(schema.inventoryAdjustments)
      .where(and(eq(schema.inventoryAdjustments.id, entityId), eq(schema.inventoryAdjustments.organizationId, organizationId)))
      .limit(1);
    warehouseId = r?.warehouseId;
  } else if (entity === 'transfer') {
    const [r] = await db
      .select({ warehouseId: schema.stockTransfers.sourceWarehouseId })
      .from(schema.stockTransfers)
      .where(and(eq(schema.stockTransfers.id, entityId), eq(schema.stockTransfers.organizationId, organizationId)))
      .limit(1);
    warehouseId = r?.warehouseId;
  } else if (entity === 'purchase_order') {
    const [r] = await db
      .select({ warehouseId: schema.purchaseOrders.warehouseId })
      .from(schema.purchaseOrders)
      .where(and(eq(schema.purchaseOrders.id, entityId), eq(schema.purchaseOrders.organizationId, organizationId)))
      .limit(1);
    warehouseId = r?.warehouseId;
  } else if (entity === 'goods_receipt') {
    const [r] = await db
      .select({ warehouseId: schema.goodsReceipts.warehouseId })
      .from(schema.goodsReceipts)
      .where(and(eq(schema.goodsReceipts.id, entityId), eq(schema.goodsReceipts.organizationId, organizationId)))
      .limit(1);
    warehouseId = r?.warehouseId;
  } else if (entity === 'stock_count') {
    const [r] = await db
      .select({ warehouseId: schema.stockCounts.warehouseId })
      .from(schema.stockCounts)
      .where(and(eq(schema.stockCounts.id, entityId), eq(schema.stockCounts.organizationId, organizationId)))
      .limit(1);
    warehouseId = r?.warehouseId;
  }

  if (!warehouseId) return undefined;
  return resolveWarehouseBranch(organizationId, warehouseId);
}


/**
 * Returns the set of warehouse IDs accessible to a member, or `null` ONLY when
 * `isOrgWide` is explicitly true (system owner role).
 * Fails closed (empty Set) when a non-org-wide member has zero branch assignments (F4/F5/F13).
 */
export async function resolveAllowedWarehouseIds(
  organizationId: string,
  branchIds: ReadonlySet<string>,
  isOrgWide = false,
): Promise<Set<string> | null> {
  if (isOrgWide) return null;
  if (branchIds.size === 0) return new Set<string>();
  const db = getDb();
  const rows = await db
    .select({ id: schema.warehouses.id })
    .from(schema.warehouses)
    .where(and(eq(schema.warehouses.organizationId, organizationId), inArray(schema.warehouses.branchId, Array.from(branchIds))));
  return new Set(rows.map((r) => r.id));
}

/**
 * Checks whether an authenticated member holds full organization branch coverage:
 * either explicit `isOrgWide` (system `owner` role), or non-empty branch assignments
 * covering every branch in the organization (so org-wide views like `audit_logs` cannot
 * leak events from out-of-scope branches). Fails closed (`false`) when a non-owner has
 * zero branch assignments or when the organization has zero branches.
 */
export async function hasOrgWideBranchCoverage(
  organizationId: string,
  branchIds: ReadonlySet<string>,
  isOrgWide = false,
): Promise<boolean> {
  if (isOrgWide) return true;
  if (branchIds.size === 0) return false;
  const db = getDb();
  const orgBranches = await db
    .select({ id: schema.branches.id })
    .from(schema.branches)
    .where(eq(schema.branches.organizationId, organizationId));
  if (orgBranches.length === 0) return false;
  return orgBranches.every((b) => branchIds.has(b.id));
}
