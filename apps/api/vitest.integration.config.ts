import path from 'node:path';
import dotenv from 'dotenv';
import { defineConfig } from 'vitest/config';

// Load the monorepo-root .env so DATABASE_URL reaches the test workers.
dotenv.config({ path: path.resolve(import.meta.dirname, '../../.env') });

export default defineConfig({
  test: {
    include: ['tests/integration/**/*.test.ts'],
    /**
     * Sequential — integration tests share one PostgreSQL database.
     * Concurrency tests (Phase 3+) run workers that deliberately race,
     * and must not be randomized against each other.
     */
    fileParallelism: false,
    testTimeout: 30_000,
  },
});
