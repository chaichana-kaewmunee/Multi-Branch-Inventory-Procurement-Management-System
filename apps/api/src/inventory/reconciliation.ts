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
   * Verifies that for every stock balance, the sum of its movements 
   * equals the current balance.
   */
  async reconcile(
    organizationId: string,
    warehouseIds: ReadonlySet<string> | null = null,
  ): Promise<ReconciliationResult[]> {
    const warehouseScope =
      warehouseIds === null
        ? sql`true`
        : warehouseIds.size === 0
          ? sql`false`
          : sql`b.warehouse_id IN (${sql.join(
              Array.from(warehouseIds, (warehouseId) => sql`${warehouseId}`),
              sql`, `,
            )})`;
    const rawResults = await this.db.execute(sql`
      SELECT 
        b.warehouse_id as "warehouseId", 
        b.product_id as "productId", 
        b.quantity as "balance", 
        COALESCE(SUM(m.quantity), 0) as "sumMovements"
      FROM ${schema.stockBalances} b
      LEFT JOIN ${schema.stockMovements} m ON b.warehouse_id = m.warehouse_id 
                                          AND b.product_id = m.product_id
                                          AND m.organization_id = b.organization_id
      WHERE b.organization_id = ${organizationId}
        AND ${warehouseScope}
      GROUP BY b.warehouse_id, b.product_id, b.quantity
    `);

    const rows = (rawResults as unknown as { rows?: unknown[] })?.rows || (rawResults as unknown as unknown[]);
    
    return (rows as unknown[]).map((row: unknown) => {
      const r = row as Record<string, unknown>;
      const balance = parseFloat(String(r.balance));
      const sumMovements = parseFloat(String(r.sumMovements));
      const diff = balance - sumMovements;
      
      return {
        warehouseId: String(r.warehouseId),
        productId: String(r.productId),
        balance: balance.toString(),
        sumMovements: sumMovements.toString(),
        diff: diff.toString(),
        isCorrect: Math.abs(diff) < 0.0001,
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
