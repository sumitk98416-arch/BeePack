// Settings for running the server as a Neon Function. Imported before the
// server, so they are in place when its modules load.
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const FUNCTION_SLUG = 'api'; // must match neon.ts

// Neon bundles the server into one ES module. The server's CommonJS files
// still use require() for Node's built-in modules and __dirname, which an ES
// module doesn't have: provide them.
if (typeof globalThis.require === 'undefined') globalThis.require = createRequire(import.meta.url);
if (typeof globalThis.__dirname === 'undefined') globalThis.__dirname = dirname(fileURLToPath(import.meta.url));
if (typeof globalThis.__filename === 'undefined') globalThis.__filename = fileURLToPath(import.meta.url);

process.env.BEEPACK_RUNTIME = 'neon-function';
process.env.BEEPACK_FUNCTION_SLUG = FUNCTION_SLUG;

// The function's public address (used in emails and shown to the app)
if (!process.env.APP_URL && process.env.NEON_BRANCH_ID && process.env.NEON_FUNCTION_HOST_SUFFIX) {
  process.env.APP_URL = `https://${process.env.NEON_BRANCH_ID}-${FUNCTION_SLUG}${process.env.NEON_FUNCTION_HOST_SUFFIX}`;
}

// Each running copy of the function keeps its own small connection pool
if (!process.env.DATABASE_POOL_MAX) process.env.DATABASE_POOL_MAX = '5';
