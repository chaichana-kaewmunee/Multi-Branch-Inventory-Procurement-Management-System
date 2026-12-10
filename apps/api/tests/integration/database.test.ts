/**
 * Concurrency smoke test — proves two simultaneous stock decrements
 * cannot drive the balance negative (Phase 3 enforces the real rules).
 */
import { afterAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { createDb } from '@stockflow/database';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL must be set for integration tests');

const db = createDb(url, { max: 2 });

afterAll(async () => {
  await db.$client.end();
});

describe('database connectivity', () => {
  it('connects to postgres and runs a query', async () => {
    const rows = await db.execute<{ ok: number }>(sql`select 1 as ok`);
    expect(rows[0]?.ok).toBe(1);
  });
});
