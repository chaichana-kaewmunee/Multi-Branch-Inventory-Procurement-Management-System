/**
 * Loads the root .env and validates it once at boot (fail closed).
 * All secrets come from environment variables; never hard-code them.
 */
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import dotenv from 'dotenv';
import { parseConfig } from './config.js';

// .env lives at the monorepo root (this file is apps/api/src/env.ts)
dotenv.config({ path: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../.env') });

export const env = parseConfig(process.env);
