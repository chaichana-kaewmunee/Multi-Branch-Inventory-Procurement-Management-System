import { Elysia } from 'elysia';
import { getDb, closeDb } from '@stockflow/database';
import { env } from './env.js';
import { healthRoutes } from './routes/health.js';

const app = new Elysia()
  .use(healthRoutes)
  .get('/api/v1', () => ({ success: true, data: { service: 'stockflow-api', version: 'v1' } }))
  .onError(({ code, error, set }) => {
    console.error('[api] unhandled error:', code, error);
    set.status = 500;
    return {
      success: false,
      error: { code: 'INTERNAL', message: 'Internal server error' },
    };
  });

// Ensure the shared database client exists at boot; failures surface immediately.
getDb();

const server = app.listen({ port: env.port });

console.log(`[api] listening on port ${env.port}`);

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

async function shutdown() {
  console.log('[api] shutting down…');
  server.stop();
  await closeDb();
  process.exit(0);
}
