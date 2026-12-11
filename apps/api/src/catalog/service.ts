/**
 * Catalog service (Phase 3): products and warehouses. Every query is scoped to the
 * active organization, so a foreign id behaves like a missing one (SEC-01/02).
 * Products are soft-deactivated (ODR-20); a product or warehouse holding stock cannot be.
 */
import { and, count, desc, eq, ilike, or, sql } from 'drizzle-orm';
import { getDb, schema } from '@stockflow/database';

export type CatalogError = { status: number; code: string; message: string };
export type Result<T> = { ok: true; value: T } | { ok: false; error: CatalogError };
export type ProductRow = typeof schema.products.$inferSelect;
export type WarehouseRow = typeof schema.warehouses.$inferSelect;

function fail(status: number, code: string, message: string): { ok: false; error: CatalogError } {
  return { ok: false, error: { status, code, message } };
}

function ok<T>(value: T): { ok: true; value: T } {
  return { ok: true, value };
}

/** Drizzle wraps driver errors; the Postgres SQLSTATE is on the cause chain. */
function isUniqueViolation(err: unknown): boolean {
  for (let e: unknown = err; e; e = (e as { cause?: unknown }).cause) {
    if ((e as { code?: unknown }).code === '23505') return true;
  }
  return false;
}

/** Escapes LIKE wildcards so user search text is matched literally. */
const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

async function categoryInOrg(orgId: string, categoryId: string): Promise<boolean> {
  const [row] = await getDb()
    .select({ id: schema.productCategories.id })
    .from(schema.productCategories)
    .where(
      and(
        eq(schema.productCategories.id, categoryId),
        eq(schema.productCategories.organizationId, orgId),
      ),
    )
    .limit(1);
  return row !== undefined;
}

async function stockTotal(
  where: ReturnType<typeof and>,
): Promise<number> {
  const [row] = await getDb()
    .select({ total: sql<string>`coalesce(sum(${schema.stockBalances.quantity}), 0)::text` })
    .from(schema.stockBalances)
    .where(where);
  return Number(row?.total ?? 0);
}

/* ---------------------------- products ---------------------------- */

export async function listProducts(
  orgId: string,
  q: { page: number; limit: number; search?: string },
) {
  const db = getDb();
  const pattern = q.search ? `%${escapeLike(q.search)}%` : undefined;
  const where = and(
    eq(schema.products.organizationId, orgId),
    pattern
      ? or(ilike(schema.products.name, pattern), ilike(schema.products.sku, pattern))
      : undefined,
  );
  const [items, [totalRow]] = await Promise.all([
    db
      .select()
      .from(schema.products)
      .where(where)
      .orderBy(desc(schema.products.createdAt))
      .limit(q.limit)
      .offset((q.page - 1) * q.limit),
    db.select({ total: count() }).from(schema.products).where(where),
  ]);
  return { items, page: q.page, limit: q.limit, total: totalRow?.total ?? 0 };
}

export async function getProduct(orgId: string, id: string): Promise<ProductRow | null> {
  const [row] = await getDb()
    .select()
    .from(schema.products)
    .where(and(eq(schema.products.organizationId, orgId), eq(schema.products.id, id)))
    .limit(1);
  return row ?? null;
}

export async function createProduct(
  orgId: string,
  input: { sku: string; name: string; categoryId?: string; unitId: string },
): Promise<Result<ProductRow>> {
  const db = getDb();
  const [unit] = await db
    .select({ id: schema.productUnits.id })
    .from(schema.productUnits)
    .where(
      and(
        eq(schema.productUnits.id, input.unitId),
        eq(schema.productUnits.organizationId, orgId),
      ),
    )
    .limit(1);
  if (!unit) return fail(422, 'VALIDATION_ERROR', 'Unit not found in organization');
  if (input.categoryId && !(await categoryInOrg(orgId, input.categoryId))) {
    return fail(422, 'VALIDATION_ERROR', 'Category not found in organization');
  }

  try {
    const [row] = await db
      .insert(schema.products)
      .values({
        organizationId: orgId,
        sku: input.sku.trim(),
        name: input.name.trim(),
        unitId: input.unitId,
        categoryId: input.categoryId ?? null,
      })
      .returning();
    return ok(row!);
  } catch (err) {
    if (isUniqueViolation(err)) return fail(409, 'DUPLICATE_SKU', 'SKU already exists');
    throw err;
  }
}

export async function updateProduct(
  orgId: string,
  id: string,
  patch: { name?: string; categoryId?: string },
): Promise<Result<ProductRow>> {
  const sets: { name?: string; categoryId?: string } = {};
  if (patch.name !== undefined) sets.name = patch.name.trim();
  if (patch.categoryId !== undefined) {
    if (!(await categoryInOrg(orgId, patch.categoryId))) {
      return fail(422, 'VALIDATION_ERROR', 'Category not found in organization');
    }
    sets.categoryId = patch.categoryId;
  }
  if (Object.keys(sets).length === 0) {
    const current = await getProduct(orgId, id);
    return current ? ok(current) : fail(404, 'NOT_FOUND', 'Product not found');
  }

  const [row] = await getDb()
    .update(schema.products)
    .set(sets)
    .where(and(eq(schema.products.organizationId, orgId), eq(schema.products.id, id)))
    .returning();
  return row ? ok(row) : fail(404, 'NOT_FOUND', 'Product not found');
}

/** Soft-deactivate (ODR-20). Refused while the product holds any stock. */
export async function deactivateProduct(orgId: string, id: string): Promise<Result<ProductRow>> {
  const current = await getProduct(orgId, id);
  if (!current) return fail(404, 'NOT_FOUND', 'Product not found');

  const held = await stockTotal(
    and(eq(schema.stockBalances.organizationId, orgId), eq(schema.stockBalances.productId, id)),
  );
  if (held > 0) {
    return fail(409, 'CONFLICT', 'Product has stock and cannot be deactivated');
  }

  const [row] = await getDb()
    .update(schema.products)
    .set({ status: 'inactive' })
    .where(and(eq(schema.products.organizationId, orgId), eq(schema.products.id, id)))
    .returning();
  return ok(row!);
}

/* ---------------------------- warehouses ---------------------------- */

export async function listWarehouses(orgId: string): Promise<WarehouseRow[]> {
  return getDb()
    .select()
    .from(schema.warehouses)
    .where(eq(schema.warehouses.organizationId, orgId))
    .orderBy(schema.warehouses.code);
}

export async function getWarehouse(orgId: string, id: string): Promise<WarehouseRow | null> {
  const [row] = await getDb()
    .select()
    .from(schema.warehouses)
    .where(and(eq(schema.warehouses.organizationId, orgId), eq(schema.warehouses.id, id)))
    .limit(1);
  return row ?? null;
}

export async function createWarehouse(
  orgId: string,
  input: { branchId: string; code: string; name: string },
): Promise<Result<WarehouseRow>> {
  const db = getDb();
  const [branch] = await db
    .select({ id: schema.branches.id })
    .from(schema.branches)
    .where(and(eq(schema.branches.id, input.branchId), eq(schema.branches.organizationId, orgId)))
    .limit(1);
  if (!branch) return fail(422, 'VALIDATION_ERROR', 'Branch not found in organization');

  try {
    const [row] = await db
      .insert(schema.warehouses)
      .values({
        organizationId: orgId,
        branchId: input.branchId,
        code: input.code.trim(),
        name: input.name.trim(),
      })
      .returning();
    return ok(row!);
  } catch (err) {
    if (isUniqueViolation(err)) return fail(409, 'CONFLICT', 'Warehouse code already exists');
    throw err;
  }
}

/** Deactivate a warehouse. Refused while it holds any stock. */
export async function deactivateWarehouse(orgId: string, id: string): Promise<Result<WarehouseRow>> {
  const current = await getWarehouse(orgId, id);
  if (!current) return fail(404, 'NOT_FOUND', 'Warehouse not found');

  const held = await stockTotal(
    and(eq(schema.stockBalances.organizationId, orgId), eq(schema.stockBalances.warehouseId, id)),
  );
  if (held > 0) {
    return fail(409, 'CONFLICT', 'Warehouse holds stock and cannot be deactivated');
  }

  const [row] = await getDb()
    .update(schema.warehouses)
    .set({ isActive: false })
    .where(and(eq(schema.warehouses.organizationId, orgId), eq(schema.warehouses.id, id)))
    .returning();
  return ok(row!);
}
