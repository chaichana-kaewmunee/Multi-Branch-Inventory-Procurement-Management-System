import { and, asc, count, desc, eq, gte, inArray, lte, or, sql, type AnyColumn, type SQL } from 'drizzle-orm';
import { getDb, schema } from '@stockflow/database';

/**
 * Warehouse scope of the caller: `null` = org-wide access, otherwise the only warehouses
 * (derived from the caller's branch access) whose data may be read. An empty set matches nothing.
 */
export type WarehouseScope = ReadonlySet<string> | null;

function scopeFilter(col: AnyColumn, scope: WarehouseScope): SQL | undefined {
  if (scope === null) return undefined;
  if (scope.size === 0) return sql`false`;
  return inArray(col, Array.from(scope));
}

export function escapeCsvCell(value: unknown): string {
  let str = value === null || value === undefined ? '' : String(value);
  // eslint-disable-next-line no-control-regex
  if (/^[\s\x00-\x1f]*[=+\-@]|^[\t\r\n]/.test(str)) str = `'${str}`;
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function toCsv(headers: string[], rows: unknown[][]): string {
  const headerLine = headers.map(escapeCsvCell).join(',');
  const dataLines = rows.map((row) => row.map(escapeCsvCell).join(','));
  return [headerLine, ...dataLines].join('\r\n');
}

export interface PaginationParams {
  page?: number;
  limit?: number;
}

function paginate(params: PaginationParams) {
  const page = Math.max(1, params.page || 1);
  const limit = Math.min(200, Math.max(1, params.limit || 50));
  return { page, limit, offset: (page - 1) * limit };
}

export async function getDashboardReport(orgId: string, scope: WarehouseScope, lowStockThreshold = 10) {
  const db = getDb();

  const activeProducts = db
    .select({ count: count() })
    .from(schema.products)
    .where(and(eq(schema.products.organizationId, orgId), eq(schema.products.status, 'active')));

  const activeWarehouses = db
    .select({ count: count() })
    .from(schema.warehouses)
    .where(
      and(
        eq(schema.warehouses.organizationId, orgId),
        eq(schema.warehouses.isActive, true),
        scopeFilter(schema.warehouses.id, scope),
      ),
    );

  const stockSum = db
    .select({ total: sql<string>`ROUND(COALESCE(SUM(${schema.stockBalances.quantity}), 0), 3)::text` })
    .from(schema.stockBalances)
    .where(and(eq(schema.stockBalances.organizationId, orgId), scopeFilter(schema.stockBalances.warehouseId, scope)));

  const openPoCount = db
    .select({ count: count() })
    .from(schema.purchaseOrders)
    .where(
      and(
        eq(schema.purchaseOrders.organizationId, orgId),
        inArray(schema.purchaseOrders.status, ['draft', 'submitted', 'approved', 'partially_received']),
        scopeFilter(schema.purchaseOrders.warehouseId, scope),
      ),
    );

  const trfScope =
    scope === null
      ? undefined
      : scope.size === 0
        ? sql`false`
        : sql`(${inArray(schema.stockTransfers.sourceWarehouseId, Array.from(scope))} OR ${inArray(schema.stockTransfers.destinationWarehouseId, Array.from(scope))})`;
  const pendingTrfCount = db
    .select({ count: count() })
    .from(schema.stockTransfers)
    .where(
      and(
        eq(schema.stockTransfers.organizationId, orgId),
        inArray(schema.stockTransfers.status, ['draft', 'dispatched']),
        trfScope,
      ),
    );

  const lowStock = db
    .select({ count: count() })
    .from(schema.stockBalances)
    .where(
      and(
        eq(schema.stockBalances.organizationId, orgId),
        lte(schema.stockBalances.quantity, lowStockThreshold.toFixed(3)),
        scopeFilter(schema.stockBalances.warehouseId, scope),
      ),
    );

  const movementCount = db
    .select({ count: count() })
    .from(schema.stockMovements)
    .where(and(eq(schema.stockMovements.organizationId, orgId), scopeFilter(schema.stockMovements.warehouseId, scope)));

  const [summary] = await db.select({
    activeProducts: sql<number>`(${activeProducts})::int`,
    activeWarehouses: sql<number>`(${activeWarehouses})::int`,
    totalStockUnits: sql<string>`(${stockSum})`,
    openPurchaseOrders: sql<number>`(${openPoCount})::int`,
    pendingTransfers: sql<number>`(${pendingTrfCount})::int`,
    lowStockItems: sql<number>`(${lowStock})::int`,
    totalMovements: sql<number>`(${movementCount})::int`,
  }).from(sql`(SELECT 1) AS dashboard_snapshot`);

  return {
    activeProducts: summary?.activeProducts ?? 0,
    activeWarehouses: summary?.activeWarehouses ?? 0,
    totalStockUnits: summary?.totalStockUnits ?? '0.000',
    openPurchaseOrders: summary?.openPurchaseOrders ?? 0,
    pendingTransfers: summary?.pendingTransfers ?? 0,
    lowStockItems: summary?.lowStockItems ?? 0,
    totalMovements: summary?.totalMovements ?? 0,
  };
}

export async function getInventoryValuation(
  orgId: string,
  scope: WarehouseScope,
  params: { warehouseId?: string; branchId?: string; productId?: string } & PaginationParams,
) {
  const db = getDb();
  const { page, limit, offset } = paginate(params);

  const where: SQL[] = [eq(schema.stockBalances.organizationId, orgId)];
  const sf = scopeFilter(schema.stockBalances.warehouseId, scope);
  if (sf) where.push(sf);
  if (params.warehouseId) where.push(eq(schema.stockBalances.warehouseId, params.warehouseId));
  if (params.branchId) where.push(eq(schema.warehouses.branchId, params.branchId));
  if (params.productId) where.push(eq(schema.stockBalances.productId, params.productId));

  const rows = await db
    .select({
      warehouseId: schema.stockBalances.warehouseId,
      warehouseCode: schema.warehouses.code,
      warehouseName: schema.warehouses.name,
      branchId: schema.warehouses.branchId,
      productId: schema.stockBalances.productId,
      sku: schema.products.sku,
      productName: schema.products.name,
      quantity: schema.stockBalances.quantity,
      reservedQuantity: schema.stockBalances.reservedQuantity,
      availableQuantity: sql<string>`(${schema.stockBalances.quantity} - ${schema.stockBalances.reservedQuantity})::text`,
      unitCost: sql<string>`ROUND(COALESCE(${schema.stockBalances.unitCost}, ${schema.products.unitCost}), 2)::text`,
      totalValue: sql<string>`ROUND(
        ${schema.stockBalances.quantity}
        * COALESCE(${schema.stockBalances.unitCost}, ${schema.products.unitCost}),
        2
      )::text`,
    })
    .from(schema.stockBalances)
    .innerJoin(
      schema.warehouses,
      and(eq(schema.stockBalances.warehouseId, schema.warehouses.id), eq(schema.warehouses.organizationId, orgId)),
    )
    .innerJoin(
      schema.products,
      and(eq(schema.stockBalances.productId, schema.products.id), eq(schema.products.organizationId, orgId)),
    )
    .where(and(...where))
    .orderBy(schema.warehouses.code, schema.products.sku)
    .limit(limit)
    .offset(offset);

  const [totalRow] = await db
    .select({ count: count() })
    .from(schema.stockBalances)
    .innerJoin(
      schema.warehouses,
      and(eq(schema.stockBalances.warehouseId, schema.warehouses.id), eq(schema.warehouses.organizationId, orgId)),
    )
    .innerJoin(
      schema.products,
      and(eq(schema.stockBalances.productId, schema.products.id), eq(schema.products.organizationId, orgId)),
    )
    .where(and(...where));

  const [summary] = await db
    .select({
      totalUnits: sql<string>`COALESCE(SUM(${schema.stockBalances.quantity}), 0.000)::text`,
      totalValue: sql<string>`COALESCE(ROUND(SUM(
        ${schema.stockBalances.quantity}
        * COALESCE(${schema.stockBalances.unitCost}, ${schema.products.unitCost})
      ), 2), 0.00)::text`,
    })
    .from(schema.stockBalances)
    .innerJoin(
      schema.warehouses,
      and(eq(schema.stockBalances.warehouseId, schema.warehouses.id), eq(schema.warehouses.organizationId, orgId)),
    )
    .innerJoin(
      schema.products,
      and(eq(schema.stockBalances.productId, schema.products.id), eq(schema.products.organizationId, orgId)),
    )
    .where(and(...where));

  return {
    items: rows,
    total: totalRow?.count ?? 0,
    page,
    limit,
    summary: {
      totalUnits: summary?.totalUnits ?? '0.000',
      totalValue: summary?.totalValue ?? '0.00',
    },
  };
}

export async function getStockMovementsReport(
  orgId: string,
  scope: WarehouseScope,
  params: { warehouseId?: string; productId?: string; from?: string; to?: string } & PaginationParams,
) {
  const db = getDb();
  const { page, limit, offset } = paginate(params);

  const where: SQL[] = [eq(schema.stockMovements.organizationId, orgId)];
  const sf = scopeFilter(schema.stockMovements.warehouseId, scope);
  if (sf) where.push(sf);
  if (params.warehouseId) where.push(eq(schema.stockMovements.warehouseId, params.warehouseId));
  if (params.productId) where.push(eq(schema.stockMovements.productId, params.productId));
  if (params.from) where.push(gte(schema.stockMovements.createdAt, new Date(params.from)));
  if (params.to) where.push(lte(schema.stockMovements.createdAt, new Date(params.to)));

  const [totalRow] = await db
    .select({ count: count() })
    .from(schema.stockMovements)
    .where(and(...where));

  const items = await db
    .select({
      id: schema.stockMovements.id,
      warehouseId: schema.stockMovements.warehouseId,
      warehouseCode: schema.warehouses.code,
      productId: schema.stockMovements.productId,
      sku: schema.products.sku,
      productName: schema.products.name,
      movementType: schema.stockMovements.movementType,
      quantity: schema.stockMovements.quantity,
      referenceType: schema.stockMovements.referenceType,
      referenceId: schema.stockMovements.referenceId,
      createdBy: schema.stockMovements.createdBy,
      createdAt: schema.stockMovements.createdAt,
    })
    .from(schema.stockMovements)
    .innerJoin(
      schema.warehouses,
      and(eq(schema.stockMovements.warehouseId, schema.warehouses.id), eq(schema.warehouses.organizationId, orgId)),
    )
    .innerJoin(
      schema.products,
      and(eq(schema.stockMovements.productId, schema.products.id), eq(schema.products.organizationId, orgId)),
    )
    .where(and(...where))
    .orderBy(desc(schema.stockMovements.createdAt))
    .limit(limit)
    .offset(offset);

  return { items, total: totalRow?.count ?? 0, page, limit };
}

export async function getPurchaseSummaryReport(
  orgId: string,
  scope: WarehouseScope,
  params: { supplierId?: string; from?: string; to?: string } & PaginationParams,
) {
  const db = getDb();
  const { page, limit, offset } = paginate(params);

  const where: SQL[] = [eq(schema.purchaseOrders.organizationId, orgId)];
  const sf = scopeFilter(schema.purchaseOrders.warehouseId, scope);
  if (sf) where.push(sf);
  if (params.supplierId) where.push(eq(schema.purchaseOrders.supplierId, params.supplierId));
  if (params.from) where.push(gte(schema.purchaseOrders.createdAt, new Date(params.from)));
  if (params.to) where.push(lte(schema.purchaseOrders.createdAt, new Date(params.to)));

  const filteredPos = db
    .select({
      id: schema.purchaseOrders.id,
      supplierId: schema.purchaseOrders.supplierId,
      status: schema.purchaseOrders.status,
    })
    .from(schema.purchaseOrders)
    .innerJoin(
      schema.suppliers,
      and(
        eq(schema.purchaseOrders.supplierId, schema.suppliers.id),
        eq(schema.suppliers.organizationId, orgId),
      ),
    )
    .where(and(...where))
    .as('filtered_pos');

  const lineTotals = db
    .select({
      purchaseOrderId: schema.purchaseOrderItems.purchaseOrderId,
      amount: sql<string>`SUM(${schema.purchaseOrderItems.quantity} * ${schema.purchaseOrderItems.unitCost})`.as('amount'),
    })
    .from(schema.purchaseOrderItems)
    .innerJoin(filteredPos, eq(schema.purchaseOrderItems.purchaseOrderId, filteredPos.id))
    .groupBy(schema.purchaseOrderItems.purchaseOrderId)
    .as('po_line_totals');

  const [totalRow] = await db
    .select({ total: count(sql`DISTINCT ${filteredPos.supplierId}`) })
    .from(filteredPos);

  const items = await db
    .select({
      supplierId: filteredPos.supplierId,
      supplierName: schema.suppliers.name,
      poCount: count(),
      openPoCount: count(sql`CASE WHEN ${filteredPos.status} IN ('draft', 'submitted', 'approved', 'partially_received') THEN 1 END`),
      receivedPoCount: count(sql`CASE WHEN ${filteredPos.status} IN ('partially_received', 'fully_received', 'closed') THEN 1 END`),
      totalAmount: sql<string>`COALESCE(ROUND(SUM(CASE WHEN ${filteredPos.status} NOT IN ('cancelled', 'rejected') THEN COALESCE(${lineTotals.amount}, 0::numeric) ELSE 0::numeric END), 2), 0.00)::text`,
    })
    .from(filteredPos)
    .innerJoin(
      schema.suppliers,
      eq(filteredPos.supplierId, schema.suppliers.id),
    )
    .leftJoin(lineTotals, eq(lineTotals.purchaseOrderId, filteredPos.id))
    .groupBy(filteredPos.supplierId, schema.suppliers.name)
    .orderBy(asc(schema.suppliers.name), asc(filteredPos.supplierId))
    .limit(limit)
    .offset(offset);

  return {
    items,
    total: totalRow?.total ?? 0,
    page,
    limit,
  };
}

export async function getStockAgingReport(
  orgId: string,
  scope: WarehouseScope,
  params: { warehouseId?: string; asOf?: string } & PaginationParams,
) {
  const db = getDb();
  const { page, limit, offset } = paginate(params);
  const asOfDate = params.asOf ? new Date(params.asOf) : new Date();

  const where: SQL[] = [
    eq(schema.stockBalances.organizationId, orgId),
    sql`${schema.stockBalances.quantity} > 0`,
  ];
  const sf = scopeFilter(schema.stockBalances.warehouseId, scope);
  if (sf) where.push(sf);
  if (params.warehouseId) where.push(eq(schema.stockBalances.warehouseId, params.warehouseId));

  const [totalRow] = await db
    .select({ count: count() })
    .from(schema.stockBalances)
    .where(and(...where));

  const balances = await db
    .select({
      warehouseId: schema.stockBalances.warehouseId,
      warehouseCode: schema.warehouses.code,
      productId: schema.stockBalances.productId,
      sku: schema.products.sku,
      productName: schema.products.name,
      quantity: schema.stockBalances.quantity,
    })
    .from(schema.stockBalances)
    .innerJoin(
      schema.warehouses,
      and(eq(schema.stockBalances.warehouseId, schema.warehouses.id), eq(schema.warehouses.organizationId, orgId)),
    )
    .innerJoin(
      schema.products,
      and(eq(schema.stockBalances.productId, schema.products.id), eq(schema.products.organizationId, orgId)),
    )
    .where(and(...where))
    .orderBy(schema.warehouses.code, schema.products.sku)
    .limit(limit)
    .offset(offset);

  const pageKeys = balances.map((balance) =>
    and(
      eq(schema.stockMovements.warehouseId, balance.warehouseId),
      eq(schema.stockMovements.productId, balance.productId),
    ),
  );
  const lastInbound = pageKeys.length
    ? await db
        .select({
          warehouseId: schema.stockMovements.warehouseId,
          productId: schema.stockMovements.productId,
          lastAt: sql<Date>`MAX(${schema.stockMovements.createdAt})`,
        })
        .from(schema.stockMovements)
        .where(
          and(
            eq(schema.stockMovements.organizationId, orgId),
            sql`${schema.stockMovements.quantity} > 0`,
            lte(schema.stockMovements.createdAt, asOfDate),
            scopeFilter(schema.stockMovements.warehouseId, scope),
            or(...pageKeys),
          ),
        )
        .groupBy(schema.stockMovements.warehouseId, schema.stockMovements.productId)
    : [];

  const lastMap = new Map<string, Date>();
  for (const r of lastInbound) {
    lastMap.set(`${r.warehouseId}:${r.productId}`, new Date(r.lastAt));
  }

  const items = balances.map((b) => {
    const refDate = lastMap.get(`${b.warehouseId}:${b.productId}`) ?? asOfDate;
    const ageDays = Math.max(0, Math.floor((asOfDate.getTime() - refDate.getTime()) / 86_400_000));
    const bucket = ageDays <= 30 ? '0-30' : ageDays <= 60 ? '31-60' : ageDays <= 90 ? '61-90' : '90+';
    return {
      warehouseId: b.warehouseId,
      warehouseCode: b.warehouseCode,
      productId: b.productId,
      sku: b.sku,
      productName: b.productName,
      quantity: b.quantity,
      lastReceivedAt: refDate.toISOString(),
      ageDays,
      bucket,
    };
  });

  return { items, total: totalRow?.count ?? 0, page, limit, asOf: asOfDate.toISOString() };
}

export async function getLowStockReport(
  orgId: string,
  scope: WarehouseScope,
  params: { warehouseId?: string; threshold?: number } & PaginationParams,
) {
  const db = getDb();
  const { page, limit, offset } = paginate(params);
  const threshold = params.threshold ?? 10;

  const where: SQL[] = [
    eq(schema.stockBalances.organizationId, orgId),
    lte(schema.stockBalances.quantity, threshold.toFixed(3)),
  ];
  const sf = scopeFilter(schema.stockBalances.warehouseId, scope);
  if (sf) where.push(sf);
  if (params.warehouseId) where.push(eq(schema.stockBalances.warehouseId, params.warehouseId));

  const [totalRow] = await db
    .select({ count: count() })
    .from(schema.stockBalances)
    .where(and(...where));

  const items = await db
    .select({
      warehouseId: schema.stockBalances.warehouseId,
      warehouseCode: schema.warehouses.code,
      warehouseName: schema.warehouses.name,
      productId: schema.stockBalances.productId,
      sku: schema.products.sku,
      productName: schema.products.name,
      quantity: schema.stockBalances.quantity,
    })
    .from(schema.stockBalances)
    .innerJoin(
      schema.warehouses,
      and(eq(schema.stockBalances.warehouseId, schema.warehouses.id), eq(schema.warehouses.organizationId, orgId)),
    )
    .innerJoin(
      schema.products,
      and(eq(schema.stockBalances.productId, schema.products.id), eq(schema.products.organizationId, orgId)),
    )
    .where(and(...where))
    .orderBy(schema.stockBalances.quantity, schema.products.sku)
    .limit(limit)
    .offset(offset);

  return { items, total: totalRow?.count ?? 0, page, limit, threshold };
}
