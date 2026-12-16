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
  (t) => [primaryKey({ columns: [t.membershipId, t.branchId] })]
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
  (t) => [unique('product_categories_org_name_uq').on(t.organizationId, t.name)]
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
    status: varchar('status', { length: 20 }).$type<ProductStatus>().notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('products_org_sku_uq').on(t.organizationId, t.sku),
    unique('products_org_id_uq').on(t.organizationId, t.id),
    unique('products_org_id_unit_uq').on(t.organizationId, t.id, t.unitId),
    index('products_org_name_idx').on(t.organizationId, t.name),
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
  (t) => [unique('warehouse_locations_wh_code_uq').on(t.warehouseId, t.code)]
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
    referenceType: varchar('reference_type', { length: 50 }).notNull(),
    referenceId: uuid('reference_id').notNull(),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('stock_movements_ref_idx').on(t.referenceType, t.referenceId),
    index('stock_movements_wh_product_idx').on(t.warehouseId, t.productId, t.createdAt),
    index('stock_movements_org_created_idx').on(t.organizationId, t.createdAt),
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
}, (t) => [unique('inventory_adjustments_org_docno_uq').on(t.organizationId, t.documentNo)])

export const inventoryAdjustmentItems = pgTable('inventory_adjustment_items', {
  id: id(),
  organizationId: uuid('organization_id').notNull(),
  adjustmentId: uuid('adjustment_id').notNull(),
  productId: uuid('product_id').notNull(),
  quantityChange: numeric('quantity_change', { precision: 18, scale: 3 }).notNull(),
  reason: text('reason').notNull(),
}, (t) => [index('inventory_adjustment_items_adj_idx').on(t.adjustmentId)])

export const stockCounts = pgTable('stock_counts', {
  id: id(),
  organizationId: uuid('organization_id').notNull(),
  warehouseId: uuid('warehouse_id').notNull(),
  status: varchar('status', { length: 20 }).notNull().default('draft'),
  referencePeriod: varchar('reference_period', { length: 20 }).notNull(),
  createdBy: uuid('created_by').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const stockCountItems = pgTable('stock_count_items', {
  id: id(),
  organizationId: uuid('organization_id').notNull(),
  stockCountId: uuid('stock_count_id').notNull(),
  productId: uuid('product_id').notNull(),
  countedQuantity: numeric('counted_quantity', { precision: 18, scale: 3 }).notNull(),
  variance: numeric('variance', { precision: 18, scale: 3 }),
});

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
    index('purchase_orders_org_status_idx').on(t.organizationId, t.status),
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
    index('purchase_order_items_po_idx').on(t.purchaseOrderId),
    foreignKey({
      name: 'purchase_order_items_po_fk',
      columns: [t.purchaseOrderId, t.organizationId],
      foreignColumns: [purchaseOrders.id, purchaseOrders.organizationId],
    }),
    check('purchase_order_items_qty_ck', sql`${t.quantity} > 0`),
    check('purchase_order_items_cost_ck', sql`${t.unitCost} >= 0`),
    check('purchase_order_items_received_ck', sql`${t.receivedQuantity} >= 0`),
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
    check('goods_receipt_items_qty_ck', sql`${t.quantity} > 0`),
    check('goods_receipt_items_damaged_ck', sql`${t.damagedQuantity} >= 0`),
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
    requestKey: varchar('request_key', { length: 200 }).notNull(),
    endpoint: varchar('endpoint', { length: 200 }).notNull(),
    requestHash: text('request_hash'),
    responseCode: integer('response_code'),
    responseBody: text('response_body'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique('idempotency_keys_org_key_uq').on(t.organizationId, t.requestKey)]
);
