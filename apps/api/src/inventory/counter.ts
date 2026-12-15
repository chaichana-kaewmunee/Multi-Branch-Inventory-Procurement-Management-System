import { schema } from '@stockflow/database';
import { sql } from 'drizzle-orm';
import type { Tx } from '@stockflow/database';

export class CounterService {
  /**
   * Increments a document counter in a thread-safe manner.
   * Uses SELECT FOR UPDATE to prevent race conditions.
   */
  static async increment(
    tx: Tx,
    organizationId: string,
    docType: string,
    year: number,
    padLength = 5,
  ): Promise<string> {
    const [row] = await tx
      .insert(schema.documentCounters)
      .values({
        organizationId,
        documentType: docType,
        year,
        lastValue: 1,
      })
      .onConflictDoUpdate({
        target: [
          schema.documentCounters.organizationId,
          schema.documentCounters.documentType,
          schema.documentCounters.year,
        ],
        set: {
          lastValue: sql`${schema.documentCounters.lastValue} + 1`,
        },
      })
      .returning({ lastValue: schema.documentCounters.lastValue });

    const nextNumber = row!.lastValue;
    return `${docType}-${year}-${nextNumber.toString().padStart(padLength, '0')}`;
  }
}
