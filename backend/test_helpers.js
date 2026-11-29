/**
 * Shared test setup. Require this BEFORE ./server: it points the server at a
 * throwaway database and session file in a temp folder, so tests never touch
 * database/data/ (your real data) and every run starts from the demo seed.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'beepack-test-'));
process.env.BEEPACK_DB_FILE = path.join(tmpDir, 'db.json');
process.env.BEEPACK_SESSIONS_FILE = path.join(tmpDir, 'sessions.json');
process.env.ALLOW_DB_RESET = 'true';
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
