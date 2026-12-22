/**
 * Catalog service (Phase 3): products and warehouses. Every query is scoped to the
 * active organization, so a foreign id behaves like a missing one (SEC-01/02).
 * Products are soft-deactivated (ODR-20); a product or warehouse holding stock cannot be.
 */
import { and, asc, count, desc, eq, ilike, or, sql } from 'drizzle-orm';
import { getDb, schema } from '@stockflow/database';
import type { UnitDimension } from '@stockflow/shared';
import { AuditService } from '../inventory/audit.js';
import { fail, ok, type Result, type ServiceError } from '../shared/result.js';

const audit = new AuditService();

export type CatalogError = ServiceError;
export type { Result } from '../shared/result.js';
export { fail, ok } from '../shared/result.js';
export type ProductRow = typeof schema.products.$inferSelect;
export type WarehouseRow = typeof schema.warehouses.$inferSelect;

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

function isValidHttpUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

export async function createProduct(
  orgId: string,
  userId: string,
  input: {
    sku: string;
    name: string;
    categoryId?: string;
    unitId: string;
    unitCost?: string;
    imageUrl?: string;
    variantAttributes?: Record<string, string>;
    binLocation?: string;
  },
): Promise<Result<ProductRow>> {
  const unitCost = input.unitCost ?? '0';
  if (!/^\d{1,15}(\.\d{1,3})?$/.test(unitCost)) {
    return fail(422, 'VALIDATION_ERROR', 'Unit cost must be a non-negative decimal with up to 3 places');
  }
  const cleanImageUrl = input.imageUrl?.trim() || null;
  if (cleanImageUrl && !isValidHttpUrl(cleanImageUrl)) {
    return fail(422, 'VALIDATION_ERROR', 'imageUrl must be a valid http(s) URL');
  }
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
    return ok(
      await db.transaction(async (tx) => {
        const [row] = await tx
          .insert(schema.products)
          .values({
            organizationId: orgId,
            sku: input.sku.trim(),
            name: input.name.trim(),
            unitId: input.unitId,
            categoryId: input.categoryId ?? null,
            unitCost,
            imageUrl: cleanImageUrl,
            variantAttributes: input.variantAttributes ?? null,
            binLocation: input.binLocation?.trim() || null,
          })
          .returning();
        await audit.log(
          {
            organizationId: orgId,
            userId,
            action: 'PRODUCT_CREATED',
            entityType: 'product',
            entityId: row!.id,
            metadata: { sku: row!.sku },
          },
          tx,
        );
        return row!;
      }),
    );
  } catch (err) {
    if (isUniqueViolation(err)) return fail(409, 'DUPLICATE_SKU', 'SKU already exists');
    throw err;
  }
}

export async function updateProduct(
  orgId: string,
  userId: string,
  id: string,
  patch: {
    name?: string;
    categoryId?: string;
    unitCost?: string;
    imageUrl?: string | null;
    variantAttributes?: Record<string, string> | null;
    binLocation?: string | null;
  },
): Promise<Result<ProductRow>> {
  const sets: {
    name?: string;
    categoryId?: string;
    unitCost?: string;
    imageUrl?: string | null;
    variantAttributes?: Record<string, string> | null;
    binLocation?: string | null;
  } = {};
  if (patch.name !== undefined) sets.name = patch.name.trim();
  if (patch.unitCost !== undefined) {
    if (!/^\d{1,15}(\.\d{1,3})?$/.test(patch.unitCost)) {
      return fail(422, 'VALIDATION_ERROR', 'Unit cost must be a non-negative decimal with up to 3 places');
    }
    sets.unitCost = patch.unitCost;
  }
  if (patch.imageUrl !== undefined) {
    const clean = patch.imageUrl?.trim() || null;
    if (clean && !isValidHttpUrl(clean)) {
      return fail(422, 'VALIDATION_ERROR', 'imageUrl must be a valid http(s) URL');
    }
    sets.imageUrl = clean;
  }
  if (patch.variantAttributes !== undefined) {
    sets.variantAttributes = patch.variantAttributes;
  }
  if (patch.binLocation !== undefined) {
    sets.binLocation = patch.binLocation?.trim() || null;
  }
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

  const row = await getDb().transaction(async (tx) => {
    const [updated] = await tx
      .update(schema.products)
      .set(sets)
      .where(and(eq(schema.products.organizationId, orgId), eq(schema.products.id, id)))
      .returning();
    if (updated) {
      await audit.log(
        {
          organizationId: orgId,
          userId,
          action: 'PRODUCT_UPDATED',
          entityType: 'product',
          entityId: id,
          metadata: { fields: Object.keys(sets) },
        },
        tx,
      );
    }
    return updated;
  });
  return row ? ok(row) : fail(404, 'NOT_FOUND', 'Product not found');
}

/**
 * Soft-deactivate (ODR-20). Refused while the product holds any stock.
 * The stock check and the status update run in one transaction. The product row lock only
 * serializes concurrent deactivate calls; it does not stop a concurrent stock posting.
 */
export async function deactivateProduct(
  orgId: string,
  userId: string,
  id: string,
): Promise<Result<ProductRow>> {
  return getDb().transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(schema.products)
      .where(and(eq(schema.products.organizationId, orgId), eq(schema.products.id, id)))
      .limit(1)
      .for('update');
    if (!current) return fail(404, 'NOT_FOUND', 'Product not found');
    if (current.status === 'inactive') return ok(current);

    const [held] = await tx
      .select({ total: sql<string>`coalesce(sum(${schema.stockBalances.quantity}), 0)::text` })
      .from(schema.stockBalances)
      .where(
        and(eq(schema.stockBalances.organizationId, orgId), eq(schema.stockBalances.productId, id)),
      );
    if (Number(held?.total ?? 0) > 0) {
      return fail(409, 'CONFLICT', 'Product has stock and cannot be deactivated');
    }

    // Reject deactivation while any dispatched (in-transit) transfer references this product (F7/F8/F10)
    const [inTransit] = await tx
      .select({ id: schema.stockTransfers.id })
      .from(schema.stockTransfers)
      .innerJoin(
        schema.stockTransferItems,
        eq(schema.stockTransferItems.stockTransferId, schema.stockTransfers.id),
      )
      .where(
        and(
          eq(schema.stockTransfers.organizationId, orgId),
          eq(schema.stockTransfers.status, 'dispatched'),
          eq(schema.stockTransferItems.productId, id),
        ),
      )
      .limit(1);
    if (inTransit) {
      return fail(409, 'CONFLICT', 'Product has in-transit stock transfers and cannot be deactivated');
    }

    const [row] = await tx
      .update(schema.products)
      .set({ status: 'inactive' })
      .where(and(eq(schema.products.organizationId, orgId), eq(schema.products.id, id)))
      .returning();
    await audit.log(
      {
        organizationId: orgId,
        userId,
        action: 'PRODUCT_DEACTIVATED',
        entityType: 'product',
        entityId: id,
      },
      tx,
    );
    return ok(row!);
  });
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
  userId: string,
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
    return ok(
      await db.transaction(async (tx) => {
        const [row] = await tx
          .insert(schema.warehouses)
          .values({
            organizationId: orgId,
            branchId: input.branchId,
            code: input.code.trim(),
            name: input.name.trim(),
          })
          .returning();
        await audit.log(
          {
            organizationId: orgId,
            userId,
            action: 'WAREHOUSE_CREATED',
            entityType: 'warehouse',
            entityId: row!.id,
            metadata: { code: row!.code },
          },
          tx,
        );
        return row!;
      }),
    );
  } catch (err) {
    if (isUniqueViolation(err)) return fail(409, 'CONFLICT', 'Warehouse code already exists');
    throw err;
  }
}

/** Deactivate a warehouse. Refused while it holds any stock. */
export async function deactivateWarehouse(
  orgId: string,
  userId: string,
  id: string,
): Promise<Result<WarehouseRow>> {
  return getDb().transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(schema.warehouses)
      .where(and(eq(schema.warehouses.organizationId, orgId), eq(schema.warehouses.id, id)))
      .limit(1)
      .for('update');
    if (!current) return fail(404, 'NOT_FOUND', 'Warehouse not found');
    if (!current.isActive) return ok(current);

    const [held] = await tx
      .select({ total: sql<string>`coalesce(sum(${schema.stockBalances.quantity}), 0)::text` })
      .from(schema.stockBalances)
      .where(
        and(eq(schema.stockBalances.organizationId, orgId), eq(schema.stockBalances.warehouseId, id)),
      );
    if (Number(held?.total ?? 0) > 0) {
      return fail(409, 'CONFLICT', 'Warehouse holds stock and cannot be deactivated');
    }

    // Reject deactivation while any dispatched (in-transit) transfer targets this warehouse (F7/F8/F10)
    const [inTransit] = await tx
      .select({ id: schema.stockTransfers.id })
      .from(schema.stockTransfers)
      .where(
        and(
          eq(schema.stockTransfers.organizationId, orgId),
          eq(schema.stockTransfers.status, 'dispatched'),
          eq(schema.stockTransfers.destinationWarehouseId, id),
        ),
      )
      .limit(1);
    if (inTransit) {
      return fail(409, 'CONFLICT', 'Warehouse has incoming in-transit stock transfers and cannot be deactivated');
    }

    const [row] = await tx
      .update(schema.warehouses)
      .set({ isActive: false })
      .where(and(eq(schema.warehouses.organizationId, orgId), eq(schema.warehouses.id, id)))
      .returning();
    await audit.log(
      {
        organizationId: orgId,
        userId,
        action: 'WAREHOUSE_DEACTIVATED',
        entityType: 'warehouse',
        entityId: id,
      },
      tx,
    );
    return ok(row!);
  });
}

/* ---------------------------- branches ---------------------------- */

export type BranchRow = typeof schema.branches.$inferSelect;
export type CategoryRow = typeof schema.productCategories.$inferSelect;
export type UnitRow = typeof schema.productUnits.$inferSelect;

export async function createBranch(
  orgId: string,
  userId: string,
  input: { code: string; name: string },
): Promise<Result<BranchRow>> {
  try {
    return ok(
      await getDb().transaction(async (tx) => {
        const [row] = await tx
          .insert(schema.branches)
          .values({
            organizationId: orgId,
            code: input.code.trim(),
            name: input.name.trim(),
          })
          .returning();
        await audit.log(
          {
            organizationId: orgId,
            userId,
            action: 'BRANCH_CREATED',
            entityType: 'branch',
            entityId: row!.id,
            metadata: { code: row!.code, name: row!.name },
          },
          tx,
        );
        return row!;
      }),
    );
  } catch (err) {
    if (isUniqueViolation(err)) return fail(409, 'CONFLICT', 'Branch code already exists');
    throw err;
  }
}

export async function updateBranch(
  orgId: string,
  userId: string,
  id: string,
  patch: { code?: string; name?: string },
): Promise<Result<BranchRow>> {
  const sets: { code?: string; name?: string } = {};
  if (patch.code !== undefined) sets.code = patch.code.trim();
  if (patch.name !== undefined) sets.name = patch.name.trim();
  if (Object.keys(sets).length === 0) {
    const [existing] = await getDb()
      .select()
      .from(schema.branches)
      .where(and(eq(schema.branches.organizationId, orgId), eq(schema.branches.id, id)))
      .limit(1);
    return existing ? ok(existing) : fail(404, 'NOT_FOUND', 'Branch not found');
  }

  try {
    const row = await getDb().transaction(async (tx) => {
      const [updated] = await tx
        .update(schema.branches)
        .set(sets)
        .where(and(eq(schema.branches.organizationId, orgId), eq(schema.branches.id, id)))
        .returning();
      if (updated) {
        await audit.log(
          {
            organizationId: orgId,
            userId,
            action: 'BRANCH_UPDATED',
            entityType: 'branch',
            entityId: id,
            metadata: { fields: Object.keys(sets) },
          },
          tx,
        );
      }
      return updated;
    });
    return row ? ok(row) : fail(404, 'NOT_FOUND', 'Branch not found');
  } catch (err) {
    if (isUniqueViolation(err)) return fail(409, 'CONFLICT', 'Branch code already exists');
    throw err;
  }
}

/* ---------------------------- categories ---------------------------- */

export async function listCategories(orgId: string): Promise<CategoryRow[]> {
  return getDb()
    .select()
    .from(schema.productCategories)
    .where(eq(schema.productCategories.organizationId, orgId))
    .orderBy(asc(schema.productCategories.name));
}

export async function createCategory(
  orgId: string,
  userId: string,
  input: { name: string; parentId?: string },
): Promise<Result<CategoryRow>> {
  if (input.parentId && !(await categoryInOrg(orgId, input.parentId))) {
    return fail(422, 'VALIDATION_ERROR', 'Parent category not found in organization');
  }
  try {
    return ok(
      await getDb().transaction(async (tx) => {
        const [row] = await tx
          .insert(schema.productCategories)
          .values({
            organizationId: orgId,
            name: input.name.trim(),
            parentId: input.parentId ?? null,
          })
          .returning();
        await audit.log(
          {
            organizationId: orgId,
            userId,
            action: 'CATEGORY_CREATED',
            entityType: 'product_category',
            entityId: row!.id,
            metadata: { name: row!.name },
          },
          tx,
        );
        return row!;
      }),
    );
  } catch (err) {
    if (isUniqueViolation(err)) return fail(409, 'CONFLICT', 'Category name already exists');
    throw err;
  }
}

export async function updateCategory(
  orgId: string,
  userId: string,
  id: string,
  patch: { name?: string; parentId?: string | null },
): Promise<Result<CategoryRow>> {
  if (patch.parentId === id) {
    return fail(422, 'VALIDATION_ERROR', 'Category cannot be its own parent');
  }
  if (patch.parentId && !(await categoryInOrg(orgId, patch.parentId))) {
    return fail(422, 'VALIDATION_ERROR', 'Parent category not found in organization');
  }
  const sets: { name?: string; parentId?: string | null } = {};
  if (patch.name !== undefined) sets.name = patch.name.trim();
  if (patch.parentId !== undefined) sets.parentId = patch.parentId;
  if (Object.keys(sets).length === 0) {
    const [existing] = await getDb()
      .select()
      .from(schema.productCategories)
      .where(and(eq(schema.productCategories.organizationId, orgId), eq(schema.productCategories.id, id)))
      .limit(1);
    return existing ? ok(existing) : fail(404, 'NOT_FOUND', 'Category not found');
  }

  try {
    const row = await getDb().transaction(async (tx) => {
      const [updated] = await tx
        .update(schema.productCategories)
        .set(sets)
        .where(and(eq(schema.productCategories.organizationId, orgId), eq(schema.productCategories.id, id)))
        .returning();
      if (updated) {
        await audit.log(
          {
            organizationId: orgId,
            userId,
            action: 'CATEGORY_UPDATED',
            entityType: 'product_category',
            entityId: id,
            metadata: { fields: Object.keys(sets) },
          },
          tx,
        );
      }
      return updated;
    });
    return row ? ok(row) : fail(404, 'NOT_FOUND', 'Category not found');
  } catch (err) {
    if (isUniqueViolation(err)) return fail(409, 'CONFLICT', 'Category name already exists');
    throw err;
  }
}

/* ---------------------------- units ---------------------------- */

export async function createUnit(
  orgId: string,
  userId: string,
  input: { name: string; dimension: UnitDimension },
): Promise<Result<UnitRow>> {
  try {
    return ok(
      await getDb().transaction(async (tx) => {
        const [row] = await tx
          .insert(schema.productUnits)
          .values({
            organizationId: orgId,
            name: input.name.trim(),
            dimension: input.dimension,
          })
          .returning();
        await audit.log(
          {
            organizationId: orgId,
            userId,
            action: 'UNIT_CREATED',
            entityType: 'product_unit',
            entityId: row!.id,
            metadata: { name: row!.name, dimension: row!.dimension },
          },
          tx,
        );
        return row!;
      }),
    );
  } catch (err) {
    if (isUniqueViolation(err)) return fail(409, 'CONFLICT', 'Unit name already exists');
    throw err;
  }
}

export async function updateUnit(
  orgId: string,
  userId: string,
  id: string,
  patch: { name?: string; dimension?: UnitDimension },
): Promise<Result<UnitRow>> {
  const sets: { name?: string; dimension?: UnitDimension } = {};
  if (patch.name !== undefined) sets.name = patch.name.trim();
  if (patch.dimension !== undefined) sets.dimension = patch.dimension;
  if (Object.keys(sets).length === 0) {
    const [existing] = await getDb()
      .select()
      .from(schema.productUnits)
      .where(and(eq(schema.productUnits.organizationId, orgId), eq(schema.productUnits.id, id)))
      .limit(1);
    return existing ? ok(existing) : fail(404, 'NOT_FOUND', 'Unit not found');
  }

  try {
    const row = await getDb().transaction(async (tx) => {
      const [updated] = await tx
        .update(schema.productUnits)
        .set(sets)
        .where(and(eq(schema.productUnits.organizationId, orgId), eq(schema.productUnits.id, id)))
        .returning();
      if (updated) {
        await audit.log(
          {
            organizationId: orgId,
            userId,
            action: 'UNIT_UPDATED',
            entityType: 'product_unit',
            entityId: id,
            metadata: { fields: Object.keys(sets) },
          },
          tx,
        );
      }
      return updated;
    });
    return row ? ok(row) : fail(404, 'NOT_FOUND', 'Unit not found');
  } catch (err) {
    if (isUniqueViolation(err)) return fail(409, 'CONFLICT', 'Unit name already exists');
    throw err;
  }
}
