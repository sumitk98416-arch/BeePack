/**
 * Loads settings from .env.local and .env in the project root (e.g. the Neon
 * DATABASE_URL written by `neon env pull`) for the server and the database
 * scripts. Variables already set in the environment win, so a host's own
 * settings are never overridden.
 *
 * Never loaded by the tests: they wipe their database, so they must not see
 * your real DATABASE_URL.
 */
const path = require('path');

if (!process.env.BEEPACK_TEST) {
  const root = path.join(__dirname, '..');
  // .env.local first: loadEnvFile doesn't overwrite, so the first file wins
  for (const file of ['.env.local', '.env']) {
    try {
      process.loadEnvFile(path.join(root, file));
    } catch (err) {
      if (err.code !== 'ENOENT') console.warn(`!! Could not read ${file}: ${err.message}`);
    }
  }
}
