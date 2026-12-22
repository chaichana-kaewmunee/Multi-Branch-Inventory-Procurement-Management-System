import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import type {
  OrganizationStatus,
  ProductStatus,
  UnitDimension,
} from '@stockflow/shared';

/** id — id helper. Single id column used across tables. */
export const id = () => uuid('id').primaryKey().defaultRandom();

/* ------------------------------------------------------------------ */
/* A. Organization & Identity                                          */
/* ------------------------------------------------------------------ */

export const organizations = pgTable('organizations', {
  id: id(),
  name: varchar('name', { length: 200 }).notNull(),
  slug: varchar('slug', { length: 100 }).notNull().unique(),
  status: varchar('status', { length: 20 }).$type<OrganizationStatus>().notNull().default('active'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const users = pgTable('users', {
  id: id(),
  email: varchar('email', { length: 255 }).notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  displayName: varchar('display_name', { length: 200 }).notNull(),
  status: varchar('status', { length: 20 }).$type<'pending' | 'active' | 'rejected'>().notNull().default('active'),
  pendingOrganizationId: uuid('pending_organization_id').references(() => organizations.id),
  approvedBy: uuid('approved_by'),
  approvedAt: timestamp('approved_at', { withTimezone: true }),
  failedLoginCount: integer('failed_login_count').notNull().default(0),
  lockedUntil: timestamp('locked_until', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const branches = pgTable(
  'branches',
  {
    id: id(),
    organizationId: uuid('organization_id').notNull(),
    name: varchar('name', { length: 200 }).notNull(),
    code: varchar('code', { length: 20 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('branches_org_code_uq').on(t.organizationId, t.code),
    unique('branches_org_id_uq').on(t.organizationId, t.id),
    foreignKey({
      name: 'branches_organization_fk',
      columns: [t.organizationId],
      foreignColumns: [organizations.id],
    }),
  ]
);

export const memberships = pgTable(
  'memberships',
  {
    id: id(),
    organizationId: uuid('organization_id').notNull(),
    userId: uuid('user_id').notNull(),
    status: varchar('status', { length: 20 }).notNull().default('active'),
    isDefault: boolean('is_default').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('memberships_org_user_uq').on(t.organizationId, t.userId),
    index('memberships_user_idx').on(t.userId),
  ]
);

export const sessions = pgTable(
  'sessions',
  {
    id: id(),
    userId: uuid('user_id').notNull(),
    activeOrganizationId: uuid('active_organization_id'),
    tokenHash: text('token_hash').notNull(),
    csrfToken: text('csrf_token').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique('sessions_token_uq').on(t.tokenHash), index('sessions_user_idx').on(t.userId)]
);

export const roles = pgTable(
  'roles',
  {
    id: id(),
    /** NULL = system-seeded role shared by all organizations. */
    organizationId: uuid('organization_id'),
    name: varchar('name', { length: 50 }).notNull(),
    description: text('description').notNull(),
  },
  (t) => [unique('roles_org_name_uq').on(t.organizationId, t.name).nullsNotDistinct()]
);

export const permissions = pgTable('permissions', {
  id: id(),
  key: varchar('key', { length: 100 }).notNull().unique(),
  description: text('description').notNull(),
});

export const rolePermissions = pgTable(
  'role_permissions',
  {
    roleId: uuid('role_id').notNull(),
    permissionId: uuid('permission_id').notNull(),
  },
  (t) => [primaryKey({ columns: [t.roleId, t.permissionId] })]
);

export const membershipRoles = pgTable(
  'membership_roles',
  {
    membershipId: uuid('membership_id').notNull(),
    roleId: uuid('role_id').notNull(),
  },
  (t) => [primaryKey({ columns: [t.membershipId, t.roleId] })]
);

export const userBranchAccess = pgTable(
  'user_branch_access',
  {
    membershipId: uuid('membership_id').notNull(),
    branchId: uuid('branch_id').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.membershipId, t.branchId] }),
    foreignKey({
      name: 'user_branch_access_membership_fk',
      columns: [t.membershipId],
      foreignColumns: [memberships.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'user_branch_access_branch_fk',
      columns: [t.branchId],
      foreignColumns: [branches.id],
    }).onDelete('cascade'),
  ]
);

export const authLoginAttempts = pgTable(
  'auth_login_attempts',
  {
    email: varchar('email', { length: 255 }).notNull(),
    clientIp: varchar('client_ip', { length: 64 }).notNull(),
    failedCount: integer('failed_count').notNull().default(1),
    windowStartedAt: timestamp('window_started_at', { withTimezone: true }).notNull().defaultNow(),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
  },
  (t) => [
    primaryKey({ columns: [t.email, t.clientIp] }),
    index('auth_login_attempts_locked_until_idx').on(t.lockedUntil),
    check('auth_login_attempts_failed_count_pos_ck', sql`${t.failedCount} >= 1`),
  ]
);

/* ------------------------------------------------------------------ */
/* B. Product & Warehouse                                               */
/* ------------------------------------------------------------------ */

export const productCategories = pgTable(
  'product_categories',
  {
    id: id(),
    organizationId: uuid('organization_id').notNull(),
    name: varchar('name', { length: 200 }).notNull(),
    parentId: uuid('parent_id'),
  },
  (t) => [
    unique('product_categories_org_name_uq').on(t.organizationId, t.name),
    unique('product_categories_org_id_uq').on(t.organizationId, t.id),
    foreignKey({
      name: 'product_categories_organization_fk',
      columns: [t.organizationId],
      foreignColumns: [organizations.id],
    }),
    foreignKey({
      name: 'product_categories_parent_org_fk',
      columns: [t.organizationId, t.parentId],
      foreignColumns: [t.organizationId, t.id],
    }),
  ]
);

export const productUnits = pgTable(
  'product_units',
  {
    id: id(),
    organizationId: uuid('organization_id').notNull(),
    name: varchar('name', { length: 100 }).notNull(),
    dimension: varchar('dimension', { length: 20 }).$type<UnitDimension>().notNull(),
  },
  (t) => [
    unique('product_units_org_name_uq').on(t.organizationId, t.name),
    unique('product_units_org_id_uq').on(t.organizationId, t.id),
    foreignKey({
      name: 'product_units_organization_fk',
      columns: [t.organizationId],
      foreignColumns: [organizations.id],
    }),
  ]
);

export const products = pgTable(
  'products',
  {
    id: id(),
    organizationId: uuid('organization_id').notNull(),
    sku: varchar('sku', { length: 100 }).notNull(),
    name: varchar('name', { length: 255 }).notNull(),
    categoryId: uuid('category_id'),
    unitId: uuid('unit_id').notNull(),
    unitCost: numeric('unit_cost', { precision: 18, scale: 3 }).notNull().default('0'),
    imageUrl: text('image_url'),
    variantAttributes: jsonb('variant_attributes').$type<Record<string, string>>(),
    binLocation: varchar('bin_location', { length: 100 }),
    status: varchar('status', { length: 20 }).$type<ProductStatus>().notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('products_org_sku_uq').on(t.organizationId, t.sku),
    unique('products_org_id_uq').on(t.organizationId, t.id),
    unique('products_org_id_unit_uq').on(t.organizationId, t.id, t.unitId),
    index('products_org_name_idx').on(t.organizationId, t.name),
    check('products_unit_cost_nonneg_ck', sql`${t.unitCost} >= 0`),
    foreignKey({
      name: 'products_organization_fk',
      columns: [t.organizationId],
      foreignColumns: [organizations.id],
    }),
    foreignKey({
      name: 'products_unit_org_fk',
      columns: [t.organizationId, t.unitId],
      foreignColumns: [productUnits.organizationId, productUnits.id],
    }),
    foreignKey({
      name: 'products_category_org_fk',
      columns: [t.organizationId, t.categoryId],
      foreignColumns: [productCategories.organizationId, productCategories.id],
    }),
  ]
);

export const suppliers = pgTable(
  'suppliers',
  {
    id: id(),
    organizationId: uuid('organization_id').notNull(),
    name: varchar('name', { length: 200 }).notNull(),
    email: varchar('email', { length: 255 }),
    phone: varchar('phone', { length: 50 }),
    isActive: boolean('is_active').notNull().default(true),
  },
  (t) => [
    unique('suppliers_org_name_uq').on(t.organizationId, t.name),
    unique('suppliers_id_org_uq').on(t.id, t.organizationId),
    foreignKey({
      name: 'suppliers_organization_fk',
      columns: [t.organizationId],
      foreignColumns: [organizations.id],
    }),
  ]
);

export const warehouses = pgTable(
  'warehouses',
  {
    id: id(),
    organizationId: uuid('organization_id').notNull(),
    branchId: uuid('branch_id').notNull(),
    code: varchar('code', { length: 20 }).notNull(),
    name: varchar('name', { length: 200 }).notNull(),
    isActive: boolean('is_active').notNull().default(true),
  },
  (t) => [
    unique('warehouses_org_code_uq').on(t.organizationId, t.code),
    unique('warehouses_org_id_uq').on(t.organizationId, t.id),
    foreignKey({
      name: 'warehouses_organization_fk',
      columns: [t.organizationId],
      foreignColumns: [organizations.id],
    }),
    foreignKey({
      name: 'warehouses_branch_org_fk',
      columns: [t.organizationId, t.branchId],
      foreignColumns: [branches.organizationId, branches.id],
    }),
  ]
);

export const warehouseLocations = pgTable(
  'warehouse_locations',
  {
    id: id(),
    organizationId: uuid('organization_id').notNull(),
    warehouseId: uuid('warehouse_id').notNull(),
    code: varchar('code', { length: 50 }).notNull(),
    capacity: numeric('capacity', { precision: 18, scale: 3 }),
  },
  (t) => [
    unique('warehouse_locations_wh_code_uq').on(t.warehouseId, t.code),
    foreignKey({
      name: 'warehouse_locations_warehouse_org_fk',
      columns: [t.organizationId, t.warehouseId],
      foreignColumns: [warehouses.organizationId, warehouses.id],
    }),
  ]
);

/* ------------------------------------------------------------------ */
/* C. Inventory                                                         */
/* ------------------------------------------------------------------ */

export const stockBalances = pgTable(
  'stock_balances',
  {
    id: id(),
    organizationId: uuid('organization_id').notNull(),
    warehouseId: uuid('warehouse_id').notNull(),
    productId: uuid('product_id').notNull(),
    quantity: numeric('quantity', { precision: 18, scale: 3 }).notNull().default('0'),
    unitCost: numeric('unit_cost', { precision: 21, scale: 6 }),
    reservedQuantity: numeric('reserved_quantity', { precision: 18, scale: 3 })
      .notNull()
      .default('0'),
    version: integer('version').notNull().default(1),
  },
  (t) => [
    unique('stock_balances_wh_product_uq').on(t.warehouseId, t.productId),
    index('stock_balances_org_product_idx').on(t.organizationId, t.productId),
    foreignKey({
      name: 'stock_balances_organization_fk',
      columns: [t.organizationId],
      foreignColumns: [organizations.id],
    }),
    foreignKey({
      name: 'stock_balances_warehouse_org_fk',
      columns: [t.organizationId, t.warehouseId],
      foreignColumns: [warehouses.organizationId, warehouses.id],
    }),
    foreignKey({
      name: 'stock_balances_product_org_fk',
      columns: [t.organizationId, t.productId],
      foreignColumns: [products.organizationId, products.id],
    }),
    // ODR-05: negative stock is never allowed; DB backstop for R-02.
    check('stock_balances_quantity_nonneg_ck', sql`${t.quantity} >= 0`),
    check('stock_balances_unit_cost_nonneg_ck', sql`${t.unitCost} IS NULL OR ${t.unitCost} >= 0`),
    check('stock_balances_positive_quantity_cost_ck', sql`${t.quantity} = 0 OR ${t.unitCost} IS NOT NULL`),
  ]
);

export const stockMovements = pgTable(
  'stock_movements',
  {
    id: id(),
    organizationId: uuid('organization_id').notNull(),
    warehouseId: uuid('warehouse_id').notNull(),
    productId: uuid('product_id').notNull(),
    movementType: varchar('movement_type', { length: 30 }).notNull(),
    quantity: numeric('quantity', { precision: 18, scale: 3 }).notNull(),
    unitCost: numeric('unit_cost', { precision: 21, scale: 6 }),
    referenceType: varchar('reference_type', { length: 50 }).notNull(),
    referenceId: uuid('reference_id').notNull(),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('stock_movements_ref_idx').on(t.referenceType, t.referenceId),
    index('stock_movements_wh_product_idx').on(t.warehouseId, t.productId, t.createdAt),
    index('stock_movements_org_created_idx').on(t.organizationId, t.createdAt),
    check('stock_movements_unit_cost_nonneg_ck', sql`${t.unitCost} IS NULL OR ${t.unitCost} >= 0`),
    check('stock_movements_unit_cost_required_ck', sql`${t.unitCost} IS NOT NULL`),
    foreignKey({
      name: 'stock_movements_organization_fk',
      columns: [t.organizationId],
      foreignColumns: [organizations.id],
    }),
    foreignKey({
      name: 'stock_movements_warehouse_org_fk',
      columns: [t.organizationId, t.warehouseId],
      foreignColumns: [warehouses.organizationId, warehouses.id],
    }),
    foreignKey({
      name: 'stock_movements_product_org_fk',
      columns: [t.organizationId, t.productId],
      foreignColumns: [products.organizationId, products.id],
    }),
  ]
);

export const inventoryAdjustments = pgTable('inventory_adjustments', {
  id: id(),
  organizationId: uuid('organization_id').notNull(),
  warehouseId: uuid('warehouse_id').notNull(),
  documentNo: varchar('document_no', { length: 50 }).notNull(),
  status: varchar('status', { length: 20 }).notNull().default('draft'), // draft | submitted | approved | rejected | posted | cancelled
  reason: text('reason').notNull(),
  createdBy: uuid('created_by').notNull(),
  approvedBy: uuid('approved_by'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  postedAt: timestamp('posted_at', { withTimezone: true }),
}, (t) => [
  unique('inventory_adjustments_org_docno_uq').on(t.organizationId, t.documentNo),
  unique('inventory_adjustments_org_id_uq').on(t.organizationId, t.id),
  foreignKey({
    name: 'inventory_adjustments_organization_fk',
    columns: [t.organizationId],
    foreignColumns: [organizations.id],
  }),
  foreignKey({
    name: 'inventory_adjustments_warehouse_org_fk',
    columns: [t.organizationId, t.warehouseId],
    foreignColumns: [warehouses.organizationId, warehouses.id],
  }),
])

export const inventoryAdjustmentItems = pgTable('inventory_adjustment_items', {
  id: id(),
  organizationId: uuid('organization_id').notNull(),
  adjustmentId: uuid('adjustment_id').notNull(),
  productId: uuid('product_id').notNull(),
  quantityChange: numeric('quantity_change', { precision: 18, scale: 3 }).notNull(),
  reason: text('reason').notNull(),
}, (t) => [
  index('inventory_adjustment_items_adj_idx').on(t.adjustmentId),
  check('inventory_adjustment_items_quantity_nonzero_ck', sql`${t.quantityChange} <> 0`),
  foreignKey({
    name: 'inventory_adjustment_items_adjustment_org_fk',
    columns: [t.organizationId, t.adjustmentId],
    foreignColumns: [inventoryAdjustments.organizationId, inventoryAdjustments.id],
  }),
  foreignKey({
    name: 'inventory_adjustment_items_product_org_fk',
    columns: [t.organizationId, t.productId],
    foreignColumns: [products.organizationId, products.id],
  }),
])

export const stockCounts = pgTable('stock_counts', {
  id: id(),
  organizationId: uuid('organization_id').notNull(),
  warehouseId: uuid('warehouse_id').notNull(),
  status: varchar('status', { length: 20 }).notNull().default('draft'),
  referencePeriod: varchar('reference_period', { length: 20 }).notNull(),
  createdBy: uuid('created_by').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  unique('stock_counts_org_id_uq').on(t.organizationId, t.id),
  foreignKey({
    name: 'stock_counts_organization_fk',
    columns: [t.organizationId],
    foreignColumns: [organizations.id],
  }),
  foreignKey({
    name: 'stock_counts_warehouse_org_fk',
    columns: [t.organizationId, t.warehouseId],
    foreignColumns: [warehouses.organizationId, warehouses.id],
  }),
]);

export const stockCountItems = pgTable('stock_count_items', {
  id: id(),
  organizationId: uuid('organization_id').notNull(),
  stockCountId: uuid('stock_count_id').notNull(),
  productId: uuid('product_id').notNull(),
  countedQuantity: numeric('counted_quantity', { precision: 18, scale: 3 }).notNull(),
  variance: numeric('variance', { precision: 18, scale: 3 }),
}, (t) => [
  check('stock_count_items_counted_nonneg_ck', sql`${t.countedQuantity} >= 0`),
  foreignKey({
    name: 'stock_count_items_count_org_fk',
    columns: [t.organizationId, t.stockCountId],
    foreignColumns: [stockCounts.organizationId, stockCounts.id],
  }),
  foreignKey({
    name: 'stock_count_items_product_org_fk',
    columns: [t.organizationId, t.productId],
    foreignColumns: [products.organizationId, products.id],
  }),
]);

/* ------------------------------------------------------------------ */
/* D. Procurement                                                       */
/* ------------------------------------------------------------------ */

export const purchaseOrders = pgTable(
  'purchase_orders',
  {
    id: id(),
    organizationId: uuid('organization_id').notNull(),
    warehouseId: uuid('warehouse_id').notNull(),
    supplierId: uuid('supplier_id').notNull(),
    documentNo: varchar('document_no', { length: 50 }).notNull(),
    status: varchar('status', { length: 20 }).notNull().default('draft'),
    expectedDate: timestamp('expected_date', { withTimezone: true }),
    createdBy: uuid('created_by').notNull(),
    approvedBy: uuid('approved_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('purchase_orders_org_docno_uq').on(t.organizationId, t.documentNo),
    unique('purchase_orders_id_org_uq').on(t.id, t.organizationId),
    unique('purchase_orders_org_id_warehouse_uq').on(t.organizationId, t.id, t.warehouseId),
    index('purchase_orders_org_status_idx').on(t.organizationId, t.status),
    foreignKey({
      name: 'purchase_orders_organization_fk',
      columns: [t.organizationId],
      foreignColumns: [organizations.id],
    }),
    foreignKey({
      name: 'purchase_orders_warehouse_org_fk',
      columns: [t.organizationId, t.warehouseId],
      foreignColumns: [warehouses.organizationId, warehouses.id],
    }),
    foreignKey({
      name: 'purchase_orders_supplier_fk',
      columns: [t.supplierId, t.organizationId],
      foreignColumns: [suppliers.id, suppliers.organizationId],
    }),
  ]
);

export const purchaseOrderItems = pgTable(
  'purchase_order_items',
  {
    id: id(),
    organizationId: uuid('organization_id').notNull(),
    purchaseOrderId: uuid('purchase_order_id').notNull(),
    productId: uuid('product_id').notNull(),
    quantity: numeric('quantity', { precision: 18, scale: 3 }).notNull(),
    unitCost: numeric('unit_cost', { precision: 18, scale: 4 }).notNull(),
    receivedQuantity: numeric('received_quantity', { precision: 18, scale: 3 })
      .notNull()
      .default('0'),
  },
  (t) => [
    unique('purchase_order_items_id_org_uq').on(t.id, t.organizationId),
    unique('purchase_order_items_org_id_product_uq').on(t.organizationId, t.id, t.productId),
    index('purchase_order_items_po_idx').on(t.purchaseOrderId),
    foreignKey({
      name: 'purchase_order_items_po_fk',
      columns: [t.purchaseOrderId, t.organizationId],
      foreignColumns: [purchaseOrders.id, purchaseOrders.organizationId],
    }),
    foreignKey({
      name: 'purchase_order_items_product_org_fk',
      columns: [t.organizationId, t.productId],
      foreignColumns: [products.organizationId, products.id],
    }),
    check('purchase_order_items_qty_ck', sql`${t.quantity} > 0`),
    check('purchase_order_items_cost_ck', sql`${t.unitCost} >= 0`),
    check('purchase_order_items_received_ck', sql`${t.receivedQuantity} >= 0`),
    check('purchase_order_items_received_lte_qty_ck', sql`${t.receivedQuantity} <= ${t.quantity}`),
  ]
);

export const goodsReceipts = pgTable(
  'goods_receipts',
  {
    id: id(),
    organizationId: uuid('organization_id').notNull(),
    purchaseOrderId: uuid('purchase_order_id').notNull(),
    warehouseId: uuid('warehouse_id').notNull(),
    documentNo: varchar('document_no', { length: 50 }).notNull(),
    status: varchar('status', { length: 20 }).notNull().default('draft'),
    receivedBy: uuid('received_by').notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('goods_receipts_org_docno_uq').on(t.organizationId, t.documentNo),
    unique('goods_receipts_id_org_uq').on(t.id, t.organizationId),
    index('goods_receipts_po_idx').on(t.purchaseOrderId),
    foreignKey({
      name: 'goods_receipts_po_fk',
      columns: [t.purchaseOrderId, t.organizationId],
      foreignColumns: [purchaseOrders.id, purchaseOrders.organizationId],
    }),
    foreignKey({
      name: 'goods_receipts_po_warehouse_org_fk',
      columns: [t.organizationId, t.purchaseOrderId, t.warehouseId],
      foreignColumns: [purchaseOrders.organizationId, purchaseOrders.id, purchaseOrders.warehouseId],
    }),
    foreignKey({
      name: 'goods_receipts_warehouse_org_fk',
      columns: [t.organizationId, t.warehouseId],
      foreignColumns: [warehouses.organizationId, warehouses.id],
    }),
  ]
);

export const goodsReceiptItems = pgTable(
  'goods_receipt_items',
  {
    id: id(),
    organizationId: uuid('organization_id').notNull(),
    goodsReceiptId: uuid('goods_receipt_id').notNull(),
    purchaseOrderItemId: uuid('purchase_order_item_id').notNull(),
    productId: uuid('product_id').notNull(),
    quantity: numeric('quantity', { precision: 18, scale: 3 }).notNull(),
    damagedQuantity: numeric('damaged_quantity', { precision: 18, scale: 3 })
      .notNull()
      .default('0'),
  },
  (t) => [
    index('goods_receipt_items_gr_idx').on(t.goodsReceiptId),
    index('goods_receipt_items_poi_idx').on(t.purchaseOrderItemId),
    foreignKey({
      name: 'goods_receipt_items_gr_fk',
      columns: [t.goodsReceiptId, t.organizationId],
      foreignColumns: [goodsReceipts.id, goodsReceipts.organizationId],
    }),
    foreignKey({
      name: 'goods_receipt_items_poi_fk',
      columns: [t.purchaseOrderItemId, t.organizationId],
      foreignColumns: [purchaseOrderItems.id, purchaseOrderItems.organizationId],
    }),
    foreignKey({
      name: 'goods_receipt_items_product_poi_fk',
      columns: [t.organizationId, t.purchaseOrderItemId, t.productId],
      foreignColumns: [purchaseOrderItems.organizationId, purchaseOrderItems.id, purchaseOrderItems.productId],
    }),
    check('goods_receipt_items_qty_ck', sql`${t.quantity} > 0`),
    check('goods_receipt_items_damaged_ck', sql`${t.damagedQuantity} >= 0`),
    check('goods_receipt_items_damaged_lte_qty_ck', sql`${t.damagedQuantity} <= ${t.quantity}`),
  ]
);

/* ------------------------------------------------------------------ */
/* E. Stock Transfer                                                    */
/* ------------------------------------------------------------------ */

export const stockTransfers = pgTable(
  'stock_transfers',
  {
    id: id(),
    organizationId: uuid('organization_id').notNull(),
    sourceWarehouseId: uuid('source_warehouse_id').notNull(),
    destinationWarehouseId: uuid('destination_warehouse_id').notNull(),
    documentNo: varchar('document_no', { length: 50 }).notNull(),
    status: varchar('status', { length: 20 }).notNull().default('draft'),
    createdBy: uuid('created_by').notNull(),
    dispatchedAt: timestamp('dispatched_at', { withTimezone: true }),
    receivedAt: timestamp('received_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('stock_transfers_org_docno_uq').on(t.organizationId, t.documentNo),
    unique('stock_transfers_org_id_uq').on(t.organizationId, t.id),
    foreignKey({
      name: 'stock_transfers_organization_fk',
      columns: [t.organizationId],
      foreignColumns: [organizations.id],
    }),
    foreignKey({
      name: 'stock_transfers_source_warehouse_org_fk',
      columns: [t.organizationId, t.sourceWarehouseId],
      foreignColumns: [warehouses.organizationId, warehouses.id],
    }),
    foreignKey({
      name: 'stock_transfers_destination_warehouse_org_fk',
      columns: [t.organizationId, t.destinationWarehouseId],
      foreignColumns: [warehouses.organizationId, warehouses.id],
    }),
  ]
);

export const stockTransferItems = pgTable(
  'stock_transfer_items',
  {
    id: id(),
    organizationId: uuid('organization_id').notNull(),
    stockTransferId: uuid('stock_transfer_id').notNull(),
    productId: uuid('product_id').notNull(),
    quantity: numeric('quantity', { precision: 18, scale: 3 }).notNull(),
    unitId: uuid('unit_id').notNull(),
  },
  (t) => [
    check('stock_transfer_items_quantity_positive_ck', sql`${t.quantity} > 0`),
    foreignKey({
      name: 'stock_transfer_items_organization_fk',
      columns: [t.organizationId],
      foreignColumns: [organizations.id],
    }),
    foreignKey({
      name: 'stock_transfer_items_transfer_org_fk',
      columns: [t.organizationId, t.stockTransferId],
      foreignColumns: [stockTransfers.organizationId, stockTransfers.id],
    }),
    foreignKey({
      name: 'stock_transfer_items_product_unit_org_fk',
      columns: [t.organizationId, t.productId, t.unitId],
      foreignColumns: [products.organizationId, products.id, products.unitId],
    }),
    foreignKey({
      name: 'stock_transfer_items_unit_org_fk',
      columns: [t.organizationId, t.unitId],
      foreignColumns: [productUnits.organizationId, productUnits.id],
    }),
  ]
);

export const stockTransferEvents = pgTable(
  'stock_transfer_events',
  {
    id: id(),
    organizationId: uuid('organization_id').notNull(),
    stockTransferId: uuid('stock_transfer_id').notNull(),
    eventType: varchar('event_type', { length: 30 }).notNull(),
    payload: jsonb('payload'),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('stock_transfer_events_transfer_idx').on(t.stockTransferId, t.createdAt),
    foreignKey({
      name: 'stock_transfer_events_organization_fk',
      columns: [t.organizationId],
      foreignColumns: [organizations.id],
    }),
    foreignKey({
      name: 'stock_transfer_events_transfer_org_fk',
      columns: [t.organizationId, t.stockTransferId],
      foreignColumns: [stockTransfers.organizationId, stockTransfers.id],
    }),
  ]
);

/* ------------------------------------------------------------------ */
/* F. Audit & System                                                    */
/* ------------------------------------------------------------------ */

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: id(),
    // Nullable: auth events (login, logout, session revoke) may have no active org (BR-026).
    organizationId: uuid('organization_id'),
    userId: uuid('user_id').notNull(),
    action: varchar('action', { length: 100 }).notNull(),
    entityType: varchar('entity_type', { length: 50 }).notNull(),
    entityId: uuid('entity_id').notNull(),
    metadata: jsonb('metadata'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('audit_logs_org_entity_idx').on(t.organizationId, t.entityType, t.entityId)]
);

export const documentCounters = pgTable(
  'document_counters',
  {
    organizationId: uuid('organization_id').notNull(),
    documentType: varchar('document_type', { length: 30 }).notNull(),
    year: integer('year').notNull(),
    lastValue: integer('last_value').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.documentType, t.year] })]
);

export const notifications = pgTable('notifications', {
  id: id(),
  organizationId: uuid('organization_id').notNull(),
  userId: uuid('user_id').notNull(),
  title: varchar('title', { length: 200 }).notNull(),
  body: text('body').notNull(),
  isRead: boolean('is_read').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    id: id(),
    organizationId: uuid('organization_id').notNull(),
    actorId: uuid('actor_id'),
    requestKey: varchar('request_key', { length: 200 }).notNull(),
    endpoint: varchar('endpoint', { length: 200 }).notNull(),
    requestHash: text('request_hash'),
    responseCode: integer('response_code'),
    responseBody: text('response_body'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true })
      .notNull()
      .default(sql`now() + interval '30 days'`),
  },
  (t) => [
    unique('idempotency_keys_org_key_uq').on(t.organizationId, t.requestKey),
    index('idempotency_keys_expires_at_idx').on(t.expiresAt),
    check('idempotency_keys_expiry_after_creation_ck', sql`${t.expiresAt} > ${t.createdAt}`),
  ]
);

/* ------------------------------------------------------------------ */
/* I. V1.1 Zero-Budget Enhancements (PR, Quarantine, Reservations, Cycle Schedules) */
/* ------------------------------------------------------------------ */

export const purchaseRequisitions = pgTable(
  'purchase_requisitions',
  {
    id: id(),
    organizationId: uuid('organization_id').notNull(),
    warehouseId: uuid('warehouse_id').notNull(),
    documentNo: varchar('document_no', { length: 50 }).notNull(),
    status: varchar('status', { length: 30 }).notNull().default('draft'),
    reason: text('reason').notNull(),
    neededByDate: timestamp('needed_by_date', { withTimezone: true }),
    createdBy: uuid('created_by').notNull(),
    approvedBy: uuid('approved_by'),
    convertedPoId: uuid('converted_po_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('purchase_requisitions_org_docno_uq').on(t.organizationId, t.documentNo),
    unique('purchase_requisitions_org_id_uq').on(t.organizationId, t.id),
    foreignKey({
      name: 'purchase_requisitions_org_fk',
      columns: [t.organizationId],
      foreignColumns: [organizations.id],
    }),
    foreignKey({
      name: 'purchase_requisitions_wh_org_fk',
      columns: [t.organizationId, t.warehouseId],
      foreignColumns: [warehouses.organizationId, warehouses.id],
    }),
  ],
);

export const purchaseRequisitionItems = pgTable(
  'purchase_requisition_items',
  {
    id: id(),
    organizationId: uuid('organization_id').notNull(),
    requisitionId: uuid('requisition_id').notNull(),
    productId: uuid('product_id').notNull(),
    quantity: numeric('quantity', { precision: 18, scale: 3 }).notNull(),
    estimatedUnitCost: numeric('estimated_unit_cost', { precision: 18, scale: 4 }).notNull().default('0'),
  },
  (t) => [
    foreignKey({
      name: 'pr_items_req_org_fk',
      columns: [t.organizationId, t.requisitionId],
      foreignColumns: [purchaseRequisitions.organizationId, purchaseRequisitions.id],
    }),
    foreignKey({
      name: 'pr_items_product_org_fk',
      columns: [t.organizationId, t.productId],
      foreignColumns: [products.organizationId, products.id],
    }),
  ],
);

export const quarantineRecords = pgTable(
  'quarantine_records',
  {
    id: id(),
    organizationId: uuid('organization_id').notNull(),
    goodsReceiptId: uuid('goods_receipt_id').notNull(),
    warehouseId: uuid('warehouse_id').notNull(),
    productId: uuid('product_id').notNull(),
    quantity: numeric('quantity', { precision: 18, scale: 3 }).notNull(),
    status: varchar('status', { length: 20 }).notNull().default('open'),
    notes: text('notes'),
    resolvedBy: uuid('resolved_by'),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'quarantine_org_fk',
      columns: [t.organizationId],
      foreignColumns: [organizations.id],
    }),
    foreignKey({
      name: 'quarantine_grn_org_fk',
      columns: [t.organizationId, t.goodsReceiptId],
      foreignColumns: [goodsReceipts.organizationId, goodsReceipts.id],
    }),
    foreignKey({
      name: 'quarantine_wh_org_fk',
      columns: [t.organizationId, t.warehouseId],
      foreignColumns: [warehouses.organizationId, warehouses.id],
    }),
    foreignKey({
      name: 'quarantine_product_org_fk',
      columns: [t.organizationId, t.productId],
      foreignColumns: [products.organizationId, products.id],
    }),
  ],
);

export const stockReservations = pgTable(
  'stock_reservations',
  {
    id: id(),
    organizationId: uuid('organization_id').notNull(),
    warehouseId: uuid('warehouse_id').notNull(),
    productId: uuid('product_id').notNull(),
    quantity: numeric('quantity', { precision: 18, scale: 3 }).notNull(),
    referenceType: varchar('reference_type', { length: 30 }).notNull().default('manual'),
    referenceId: uuid('reference_id'),
    notes: text('notes'),
    status: varchar('status', { length: 20 }).notNull().default('active'),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    releasedAt: timestamp('released_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({
      name: 'reservations_org_fk',
      columns: [t.organizationId],
      foreignColumns: [organizations.id],
    }),
    foreignKey({
      name: 'reservations_wh_org_fk',
      columns: [t.organizationId, t.warehouseId],
      foreignColumns: [warehouses.organizationId, warehouses.id],
    }),
    foreignKey({
      name: 'reservations_product_org_fk',
      columns: [t.organizationId, t.productId],
      foreignColumns: [products.organizationId, products.id],
    }),
  ],
);

export const cycleCountSchedules = pgTable(
  'cycle_count_schedules',
  {
    id: id(),
    organizationId: uuid('organization_id').notNull(),
    warehouseId: uuid('warehouse_id').notNull(),
    name: varchar('name', { length: 200 }).notNull(),
    frequencyDays: integer('frequency_days').notNull(),
    nextDueDate: timestamp('next_due_date', { withTimezone: true }).notNull(),
    lastRunAt: timestamp('last_run_at', { withTimezone: true }),
    isActive: boolean('is_active').notNull().default(true),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'cycle_schedules_org_fk',
      columns: [t.organizationId],
      foreignColumns: [organizations.id],
    }),
    foreignKey({
      name: 'cycle_schedules_wh_org_fk',
      columns: [t.organizationId, t.warehouseId],
      foreignColumns: [warehouses.organizationId, warehouses.id],
    }),
  ],
);
