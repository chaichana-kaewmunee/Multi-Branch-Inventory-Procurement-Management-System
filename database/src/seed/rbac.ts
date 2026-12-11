/**
 * System-seeded permission catalog and default roles (docs/06-BUSINESS-RULES.md §7).
 * Idempotent: safe to run on every boot or before tests.
 */
import { and, eq, isNull } from 'drizzle-orm';
import type { Database } from '../client.js';
import * as schema from '../schema/index.js';

export const PERMISSIONS: Record<string, string> = {
  'product.read': 'Read products',
  'product.create': 'Create products',
  'product.update': 'Update products',
  'product.delete': 'Delete products',
  'warehouse.read': 'Read warehouses',
  'warehouse.manage': 'Manage warehouses',
  'inventory.read': 'Read balances, movements and reports',
  'inventory.adjust.create': 'Create inventory adjustments',
  'inventory.adjust.approve': 'Approve inventory adjustments',
  'inventory.adjust.post': 'Post inventory adjustments',
  'supplier.read': 'Read suppliers',
  'supplier.manage': 'Manage suppliers',
  'purchase.read': 'Read purchase orders',
  'purchase.create': 'Create purchase orders',
  'purchase.update': 'Update purchase orders',
  'purchase.approve': 'Approve purchase orders',
  'receiving.read': 'Read goods receipts',
  'receiving.create': 'Create goods receipts',
  'receiving.post': 'Post goods receipts',
  'transfer.read': 'Read stock transfers',
  'transfer.create': 'Create stock transfers',
  'transfer.approve': 'Approve stock transfers',
  'transfer.dispatch': 'Dispatch stock transfers',
  'transfer.receive': 'Receive stock transfers',
  'count.read': 'Read stock counts',
  'count.create': 'Create stock counts',
  'count.update': 'Update stock counts',
  'count.reconcile': 'Reconcile stock counts',
  'member.read': 'Read memberships',
  'member.manage': 'Manage memberships',
  'role.read': 'Read roles',
  'role.manage': 'Manage roles',
  'branch.manage': 'Manage branches',
  'report.read': 'Read reports and dashboard',
  'audit.read': 'Read the audit trail',
};

const ALL = Object.keys(PERMISSIONS);

/** Default system roles. owner and admin hold every permission; the owner-only rules are enforced in Phase 4. */
export const SYSTEM_ROLES: Record<string, string[]> = {
  owner: ALL,
  admin: ALL,
  manager: [
    'product.read', 'product.create', 'product.update', 'product.delete',
    'warehouse.read', 'warehouse.manage', 'inventory.read',
    'inventory.adjust.create', 'inventory.adjust.approve', 'inventory.adjust.post',
    'supplier.read', 'supplier.manage',
    'purchase.read', 'purchase.create', 'purchase.update', 'purchase.approve',
    'receiving.read', 'receiving.create', 'receiving.post',
    'transfer.read', 'transfer.create', 'transfer.approve', 'transfer.dispatch', 'transfer.receive',
    'count.read', 'count.create', 'count.update', 'count.reconcile',
    'report.read',
  ],
  staff: [
    'product.read', 'warehouse.read', 'inventory.read', 'supplier.read',
    'purchase.read', 'purchase.create',
    'receiving.read', 'receiving.create',
    'transfer.read', 'transfer.create', 'transfer.dispatch', 'transfer.receive',
    'count.read', 'count.create', 'count.update',
  ],
  auditor: [
    'product.read', 'warehouse.read', 'inventory.read', 'supplier.read',
    'purchase.read', 'receiving.read', 'transfer.read', 'count.read',
    'member.read', 'role.read', 'report.read', 'audit.read',
  ],
};

export async function seedRbac(db: Database): Promise<void> {
  await db
    .insert(schema.permissions)
    .values(Object.entries(PERMISSIONS).map(([key, description]) => ({ key, description })))
    .onConflictDoNothing();

  const allPermissions = await db
    .select({ id: schema.permissions.id, key: schema.permissions.key })
    .from(schema.permissions);
  const permissionIdByKey = new Map(allPermissions.map((p) => [p.key, p.id]));

  for (const [name, keys] of Object.entries(SYSTEM_ROLES)) {
    await db
      .insert(schema.roles)
      .values({ organizationId: null, name, description: `System role: ${name}` })
      .onConflictDoNothing();

    const [role] = await db
      .select({ id: schema.roles.id })
      .from(schema.roles)
      .where(and(isNull(schema.roles.organizationId), eq(schema.roles.name, name)));
    if (!role) throw new Error(`system role ${name} missing after seed`);

    const rows = keys.map((key) => {
      const permissionId = permissionIdByKey.get(key);
      if (!permissionId) throw new Error(`unknown permission ${key}`);
      return { roleId: role.id, permissionId };
    });
    await db.insert(schema.rolePermissions).values(rows).onConflictDoNothing();
  }
}
