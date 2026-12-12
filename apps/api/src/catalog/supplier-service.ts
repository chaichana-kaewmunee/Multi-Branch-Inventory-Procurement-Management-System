/**
 * Supplier service (Gate 4, phase 1). Every query is scoped to the active organization,
 * so a foreign id behaves like a missing one (SEC-01).
 * Suppliers are soft-deactivated (is_active = false). Deactivation is refused while the
 * supplier has an open purchase order (draft, submitted, approved, partially_received).
 *
 * Race: deactivate takes the supplier row lock (FOR UPDATE) and checks open POs in the same
 * transaction. Creating a PO must take the same supplier row lock (FOR SHARE) before inserting,
 * so a PO cannot be created against a supplier that is being deactivated at the same time.
 */
import { and, count, eq, inArray } from 'drizzle-orm';
import { getDb, schema } from '@stockflow/database';
import { AuditService } from '../inventory/audit.js';
import type { Result } from './service.js';

const audit = new AuditService();

export type SupplierRow = typeof schema.suppliers.$inferSelect;

/** Purchase-order statuses that still count as open (docs/04-DATABASE.md §4). */
export const OPEN_PO_STATUSES = ['draft', 'submitted', 'approved', 'partially_received'] as const;

function fail(status: number, code: string, message: string) {
  return { ok: false as const, error: { status, code, message } };
}

function ok<T>(value: T) {
  return { ok: true as const, value };
}

/** Drizzle wraps driver errors; the Postgres SQLSTATE is on the cause chain. */
function isUniqueViolation(err: unknown): boolean {
  for (let e: unknown = err; e; e = (e as { cause?: unknown }).cause) {
    if ((e as { code?: unknown }).code === '23505') return true;
  }
  return false;
}

export async function listSuppliers(
  orgId: string,
  q: { page: number; limit: number },
) {
  const db = getDb();
  const where = eq(schema.suppliers.organizationId, orgId);
  const [items, [totalRow]] = await Promise.all([
    db
      .select()
      .from(schema.suppliers)
      .where(where)
      .orderBy(schema.suppliers.name)
      .limit(q.limit)
      .offset((q.page - 1) * q.limit),
    db.select({ total: count() }).from(schema.suppliers).where(where),
  ]);
  return { items, page: q.page, limit: q.limit, total: totalRow?.total ?? 0 };
}

export async function getSupplier(orgId: string, id: string): Promise<SupplierRow | null> {
  const [row] = await getDb()
    .select()
    .from(schema.suppliers)
    .where(and(eq(schema.suppliers.organizationId, orgId), eq(schema.suppliers.id, id)))
    .limit(1);
  return row ?? null;
}

export async function createSupplier(
  orgId: string,
  userId: string,
  input: { name: string; email?: string; phone?: string },
): Promise<Result<SupplierRow>> {
  try {
    return ok(
      await getDb().transaction(async (tx) => {
        const [row] = await tx
          .insert(schema.suppliers)
          .values({
            organizationId: orgId,
            name: input.name.trim(),
            email: input.email?.trim() || null,
            phone: input.phone?.trim() || null,
          })
          .returning();
        await audit.log(
          {
            organizationId: orgId,
            userId,
            action: 'SUPPLIER_CREATED',
            entityType: 'supplier',
            entityId: row!.id,
            metadata: { name: row!.name },
          },
          tx,
        );
        return row!;
      }),
    );
  } catch (err) {
    if (isUniqueViolation(err)) return fail(409, 'DUPLICATE_SUPPLIER', 'Supplier name already exists');
    throw err;
  }
}

/**
 * Update name/email/phone. Setting isActive to false runs the open-PO check.
 * Setting it back to true needs no check.
 */
export async function updateSupplier(
  orgId: string,
  userId: string,
  id: string,
  patch: { name?: string; email?: string; phone?: string; isActive?: boolean },
): Promise<Result<SupplierRow>> {
  const sets: Partial<typeof schema.suppliers.$inferInsert> = {};
  if (patch.name !== undefined) sets.name = patch.name.trim();
  if (patch.email !== undefined) sets.email = patch.email.trim() || null;
  if (patch.phone !== undefined) sets.phone = patch.phone.trim() || null;
  if (patch.isActive !== undefined) sets.isActive = patch.isActive;

  try {
    return await getDb().transaction(async (tx) => {
      // Lock the supplier row first so a concurrent PO create or deactivate serializes here.
      const [current] = await tx
        .select()
        .from(schema.suppliers)
        .where(and(eq(schema.suppliers.organizationId, orgId), eq(schema.suppliers.id, id)))
        .limit(1)
        .for('update');
      if (!current) return fail(404, 'NOT_FOUND', 'Supplier not found');

      if (patch.isActive === false && current.isActive) {
        const [open] = await tx
          .select({ n: count() })
          .from(schema.purchaseOrders)
          .where(
            and(
              eq(schema.purchaseOrders.organizationId, orgId),
              eq(schema.purchaseOrders.supplierId, id),
              inArray(schema.purchaseOrders.status, [...OPEN_PO_STATUSES]),
            ),
          );
        if ((open?.n ?? 0) > 0) {
          return fail(
            409,
            'SUPPLIER_HAS_OPEN_PURCHASE_ORDERS',
            'Supplier has open purchase orders and cannot be deactivated',
          );
        }
      }

      if (Object.keys(sets).length === 0) return ok(current);

      const [row] = await tx
        .update(schema.suppliers)
        .set(sets)
        .where(and(eq(schema.suppliers.organizationId, orgId), eq(schema.suppliers.id, id)))
        .returning();
      await audit.log(
        {
          organizationId: orgId,
          userId,
          action: current.isActive && patch.isActive === false ? 'SUPPLIER_DEACTIVATED' : 'SUPPLIER_UPDATED',
          entityType: 'supplier',
          entityId: id,
          metadata: { fields: Object.keys(sets) },
        },
        tx,
      );
      return ok(row!);
    });
  } catch (err) {
    if (isUniqueViolation(err)) return fail(409, 'DUPLICATE_SUPPLIER', 'Supplier name already exists');
    throw err;
  }
}
