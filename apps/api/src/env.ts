/**
 * Loads the root .env and validates it once at boot (fail closed).
 * All secrets come from environment variables; never hard-code them.
 */
import path from 'node:path';
import dotenv from 'dotenv';
import { parseConfig } from './config.js';

// .env lives at the monorepo root (apps/api runs with cwd=apps/api)
dotenv.config({ path: path.resolve(import.meta.dir, '../../../.env') });

export const env = parseConfig(process.env);
