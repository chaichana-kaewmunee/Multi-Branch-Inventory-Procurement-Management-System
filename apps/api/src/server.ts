import { getDb, closeDb } from '@stockflow/database';
import { env } from './env.js';
import { createApp } from './app.js';

const app = createApp();

// Ensure the shared database client exists at boot; failures surface immediately.
getDb();

const server = app.listen({ port: env.port, maxRequestBodySize: 1024 * 1024 });

console.log(`[api] listening on port ${env.port}`);

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

async function shutdown() {
  console.log('[api] shutting down…');
  server.stop();
  await closeDb();
  process.exit(0);
}
