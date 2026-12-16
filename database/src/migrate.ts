import path from 'node:path';
import postgres from 'postgres';
import dotenv from 'dotenv';
import {
  assertTestDatabaseIdentity,
  requireExpectedTestDatabaseIdentity,
  requireTestDatabaseConfiguration,
  type TestDatabaseConfiguration,
} from '../../scripts/test-database-guard.js';

const testModeRequested = process.env.STOCKFLOW_TEST_DATABASE !== undefined
  || process.env.STOCKFLOW_TEST_DATABASE_CONFIRM !== undefined
  || process.env.STOCKFLOW_TEST_DATABASE_URL !== undefined;
let testDatabase: TestDatabaseConfiguration | undefined;

if (testModeRequested) {
  if (process.env.STOCKFLOW_TEST_DATABASE !== '1') {
    throw new Error('Set STOCKFLOW_TEST_DATABASE=1 to use the isolated test migration guard.');
  }
  testDatabase = requireTestDatabaseConfiguration();
  requireExpectedTestDatabaseIdentity(testDatabase);
  process.env.DATABASE_URL = testDatabase.url;
} else {
  // .env lives at the monorepo root; scripts may run with a different cwd
  dotenv.config({ path: path.resolve(import.meta.dir, '../../.env') });
}

const url = testDatabase?.url ?? process.env.DATABASE_URL;
if (!url) {
  throw new Error('DATABASE_URL is not set. Copy .env.example to .env first.');
}

const migrationsDir = path.join(import.meta.dir, '..', 'migrations');
const journalFile = path.join(migrationsDir, 'meta', '_journal.json');

type Journal = { entries: Array<{ idx: number; tag: string }> };

async function main() {
  const sql = postgres(url!, { max: 1 });
  try {
    if (testDatabase) {
      const [identity] = await sql<{
        database_name: string;
        role_name: string;
        server_port: number;
        application_name: string;
      }[]>`
        select
          current_database() as database_name,
          current_user as role_name,
          inet_server_port() as server_port,
          current_setting('application_name') as application_name
      `;
      assertTestDatabaseIdentity(identity, testDatabase);
    } else {
      await sql`select 1`;
    }
    console.log('[migrate] connected');

    await sql`create table if not exists drizzle_migrations (
      id serial primary key,
      hash text not null,
      created_at bigint
    )`;
    const applied = await sql<{ hash: string }[]>`select hash from drizzle_migrations`;
    const appliedSet = new Set(applied.map((r) => r.hash));

    type Journal = { entries: Array<{ idx: number; tag: string; when: number }> };
    const journal = (await Bun.file(journalFile).json()) as Journal;

    const appliedCount = appliedSet.size;
    if (appliedCount > journal.entries.length) {
      throw new Error(
        `[migrate] database has more applied migrations (${appliedCount}) than the journal (${journal.entries.length}) — refusing to run`
      );
    }

    let ran = 0;
    let skipped = 0;
    for (const entry of journal.entries) {
      if (appliedSet.has(entry.tag)) {
        skipped++;
        continue;
      }
      const migrationFile = `${entry.tag}.sql`;
      const filePath = path.join(migrationsDir, migrationFile);
      const file = Bun.file(filePath);
      if (!(await file.exists())) {
        throw new Error(`[migrate] journal entry not found: ${migrationFile}`);
      }
      const content = await file.text();
      console.log(`[migrate] applying ${migrationFile}`);
      await sql.unsafe(content);
      await sql`insert into drizzle_migrations (hash, created_at) values (${entry.tag}, ${entry.when})`;
      ran++;
    }
    console.log(`[migrate] done — applied ${ran} migration(s), skipped ${skipped} already applied`);
  } finally {
    await sql.end();
  }
}

main().catch((err) => {
  const message = err instanceof Error ? err.stack ?? err.message : String(err);
  const redacted = message.replace(
    /postgres(?:ql)?:\/\/[^\s"'`)]+/gi,
    '[redacted database URL]',
  );
  console.error('[migrate] failed:', redacted);
  process.exit(1);
});
