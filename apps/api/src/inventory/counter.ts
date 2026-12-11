import { schema } from '@stockflow/database';
import { eq, and } from 'drizzle-orm';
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
    const [counter] = await tx
      .select()
      .from(schema.documentCounters)
      .where(
        and(
          eq(schema.documentCounters.organizationId, organizationId),
          eq(schema.documentCounters.documentType, docType),
          eq(schema.documentCounters.year, year)
        )
      )
      .for('update');

    let nextNumber;
    if (!counter) {
      // Initialize first counter for this year
      await tx.insert(schema.documentCounters).values({
        organizationId,
        documentType: docType,
        year,
        lastValue: 1,
      });
      nextNumber = 1;
    } else {
      nextNumber = counter.lastValue + 1;
      await tx
        .update(schema.documentCounters)
        .set({ lastValue: nextNumber })
        .where(
          and(
            eq(schema.documentCounters.organizationId, organizationId),
            eq(schema.documentCounters.documentType, docType),
            eq(schema.documentCounters.year, year)
          )
        );
    }

    return `${docType}-${year}-${nextNumber.toString().padStart(padLength, '0')}`;
  }
}
