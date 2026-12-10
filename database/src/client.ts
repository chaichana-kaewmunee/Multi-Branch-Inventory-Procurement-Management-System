import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema/index.js';

export type Database = ReturnType<typeof createDb>;
export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

let client: postgres.Sql | undefined;
let db: Database | undefined;

/**
 * Lazily created shared client. Call from code that owns the process
 * lifecycle (server bootstrap, scripts, tests); pass the URL explicitly when
 * you need isolation (integration tests).
 */
export function createDb(url?: string, options?: { max?: number }) {
  const connectionString = url ?? requireEnv();
  const sql = postgres(connectionString, {
    max: options?.max ?? 10,
    idle_timeout: 30,
    connect_timeout: 10,
  });
  return drizzle(sql, { schema });
}

export function getDb(): Database {
  if (!db) {
    client = postgres(requireEnv(), { max: 10, idle_timeout: 30, connect_timeout: 10 });
    db = drizzle(client, { schema });
  }
  return db;
}

export async function closeDb(): Promise<void> {
  await client?.end();
  client = undefined;
  db = undefined;
}

function requireEnv(): string {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error('DATABASE_URL is not set. Copy .env.example to .env first.');
  }
  return url;
}

export { schema };
