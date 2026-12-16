import { closeDb } from '@stockflow/database';
import { pruneExpiredIdempotencyKeys } from '../src/idempotency.js';

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is required to prune expired idempotency keys.');
}

const batchSize = Number(process.env.IDEMPOTENCY_PRUNE_BATCH_SIZE ?? '1000');
let totalDeleted = 0;

try {
  while (true) {
    const deleted = await pruneExpiredIdempotencyKeys(batchSize);
    totalDeleted += deleted;
    if (deleted < batchSize) break;
  }
  console.info(`[idempotency-prune] deleted ${totalDeleted} expired record(s)`);
} finally {
  await closeDb();
}
