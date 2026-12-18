import { getDb, schema } from '@stockflow/database';
import { sql } from 'drizzle-orm';

export interface ReconciliationResult {
  warehouseId: string;
  productId: string;
  balance: string;
  sumMovements: string;
  diff: string;
  isCorrect: boolean;
}

export class StockReconciliationService {
  private db = getDb();

  /**
   * Verifies that for every (warehouse, product) pair in stock_balances OR stock_movements,
   * the exact SQL sum of movements equals the current balance (SF-05).
   */
  async reconcile(
    organizationId: string,
    warehouseIds: ReadonlySet<string> | null = null,
  ): Promise<ReconciliationResult[]> {
    const balanceWarehouseScope =
      warehouseIds === null
        ? sql`true`
        : warehouseIds.size === 0
          ? sql`false`
          : sql`warehouse_id IN (${sql.join(
              Array.from(warehouseIds, (warehouseId) => sql`${warehouseId}`),
              sql`, `,
            )})`;
    const movementWarehouseScope = balanceWarehouseScope;

    const rawResults = await this.db.execute(sql`
      WITH scoped_balances AS (
        SELECT warehouse_id, product_id, quantity
        FROM ${schema.stockBalances}
        WHERE organization_id = ${organizationId}
          AND ${balanceWarehouseScope}
      ),
      scoped_movements AS (
        SELECT warehouse_id, product_id, COALESCE(SUM(quantity), 0) AS sum_movements
        FROM ${schema.stockMovements}
        WHERE organization_id = ${organizationId}
          AND ${movementWarehouseScope}
        GROUP BY warehouse_id, product_id
      )
      SELECT
        COALESCE(b.warehouse_id, m.warehouse_id) AS "warehouseId",
        COALESCE(b.product_id, m.product_id) AS "productId",
        TRIM_SCALE(COALESCE(b.quantity, 0))::text AS "balance",
        TRIM_SCALE(COALESCE(m.sum_movements, 0))::text AS "sumMovements",
        TRIM_SCALE(COALESCE(b.quantity, 0) - COALESCE(m.sum_movements, 0))::text AS "diff",
        (b.warehouse_id IS NOT NULL AND COALESCE(b.quantity, 0) = COALESCE(m.sum_movements, 0)) AS "isCorrect"
      FROM scoped_balances b
      FULL OUTER JOIN scoped_movements m
        ON b.warehouse_id = m.warehouse_id
       AND b.product_id = m.product_id
    `);

    const rows = (rawResults as unknown as { rows?: unknown[] })?.rows || (rawResults as unknown as unknown[]);

    return (rows as unknown[]).map((row: unknown) => {
      const r = row as Record<string, unknown>;
      return {
        warehouseId: String(r.warehouseId),
        productId: String(r.productId),
        balance: String(r.balance),
        sumMovements: String(r.sumMovements),
        diff: String(r.diff),
        isCorrect: Boolean(r.isCorrect),
      };
    });
  }

  async verifyAll(
    organizationId: string,
    warehouseIds: ReadonlySet<string> | null = null,
  ): Promise<{
    totalRows: number;
    mismatches: number;
    details: ReconciliationResult[];
  }> {
    const results = await this.reconcile(organizationId, warehouseIds);
    const mismatches = results.filter(r => !r.isCorrect);
    
    return {
      totalRows: results.length,
      mismatches: mismatches.length,
      details: results
    };
  }
}

export const stockReconciliationService = new StockReconciliationService();
