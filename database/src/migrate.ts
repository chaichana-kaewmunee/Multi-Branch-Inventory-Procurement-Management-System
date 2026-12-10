import path from 'node:path';
import postgres from 'postgres';
import dotenv from 'dotenv';

// .env lives at the monorepo root; scripts may run with a different cwd
dotenv.config({ path: path.resolve(import.meta.dir, '../../.env') });

// PostgreSQL container credentials from docker-compose.yml
const url = process.env.DATABASE_URL;
if (!url) {
  throw new Error('DATABASE_URL is not set. Copy .env.example to .env first.');
}

const migrationsDir = path.join(import.meta.dir, '..', 'migrations');
const journalFile = path.join(migrationsDir, 'meta', '_journal.json');

type Journal = { entries: Array<{ idx: number; tag: string }> };

async function main() {
  const sql = postgres(url!, { max: 1 });
  try {
    await sql`select 1`;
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
  console.error('[migrate] failed:', err);
  process.exit(1);
});
