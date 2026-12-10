import { Elysia } from 'elysia';
import { sql } from 'drizzle-orm';
import { getDb } from '@stockflow/database';

export const healthRoutes = new Elysia({ prefix: '/health' }).get('/', async () => {
  const db = getDb();
  const started = Date.now();
  await db.execute(sql`select 1`);
  const latencyMs = Date.now() - started;

  return {
    success: true,
    data: {
      status: 'ok',
      database: latencyMs < 500 ? 'ok' : 'degraded',
      latencyMs,
    },
  };
});
