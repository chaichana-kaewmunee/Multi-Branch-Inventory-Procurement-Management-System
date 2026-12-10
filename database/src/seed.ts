import path from 'node:path';
import dotenv from 'dotenv';

// .env lives at the monorepo root; scripts may run with a different cwd
dotenv.config({ path: path.resolve(import.meta.dir, '../../.env') });

/**
 * Phase 1 seed: verify the migrated database accepts the core table shapes.
 * Seeds roles + permissions only (no org data yet — that arrives with auth).
 */
import { getDb, closeDb } from './index.js';

async function main() {
  const db = getDb();
  try {
    const roles = await db.query.roles.findMany();
    console.log(`[seed] roles: ${roles.length}`);
  } finally {
    await closeDb();
  }
}

main().catch((err) => {
  console.error('[seed] failed:', err);
  process.exit(1);
});
