import path from 'node:path';
import dotenv from 'dotenv';
import { defineConfig } from 'drizzle-kit';

// .env lives at the monorepo root, but drizzle-kit runs with cwd=database/
dotenv.config({ path: path.resolve(process.cwd(), '../.env') });

const url = process.env.DATABASE_URL;
if (!url) {
  throw new Error('DATABASE_URL is not set. Copy .env.example to .env first.');
}

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/schema/*',
  out: './migrations',
  strict: true,
  verbose: true,
  dbCredentials: { url },
});
