/**
 * Shared test setup. Require this BEFORE ./server: it points the server at a
 * throwaway in-memory PostgreSQL database (PGlite), so tests never touch your
 * real data (database/data/ or a DATABASE_URL), and every run starts from the
 * demo seed.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.BEEPACK_TEST = '1'; // keeps .env / .env.local (your real DATABASE_URL) out
delete process.env.DATABASE_URL; // never run tests against a real database
// Optional: run the tests against a throwaway hosted database (e.g. a temporary
// Neon branch), never your real one. Otherwise an in-memory database.
if (process.env.BEEPACK_TEST_DATABASE_URL) {
  // The tests wipe their database: refuse if this is the app's real one (.env.local)
  const host = (url) => { try { return new URL(url).hostname.replace('-pooler', ''); } catch (e) { return ''; } };
  let realUrl = '';
  try {
    const match = fs.readFileSync(path.join(__dirname, '..', '.env.local'), 'utf-8').match(/^DATABASE_URL=["']?([^"'\s]+)/m);
    realUrl = match ? match[1] : '';
  } catch (e) { /* no .env.local */ }
  if (realUrl && host(realUrl) === host(process.env.BEEPACK_TEST_DATABASE_URL)) {
    console.error('Refusing to run: BEEPACK_TEST_DATABASE_URL is the real database in .env.local. Use a throwaway branch.');
    process.exit(1);
  }
  process.env.DATABASE_URL = process.env.BEEPACK_TEST_DATABASE_URL;
}
process.env.BEEPACK_PGLITE_DIR = 'memory://';
process.env.ALLOW_DB_RESET = 'true';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'beepack-test-'));
process.on('exit', () => {
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) { /* ignore */ }
});

function startServer(port) {
  const { app } = require('./server');
  return new Promise((resolve) => {
    const server = app.listen(port, () => resolve(server));
  });
}

module.exports = { startServer, tmpDir };
