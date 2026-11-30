#!/usr/bin/env node
/**
 * Copy the old JSON database (database/data/bag_database.json, plus
 * sessions.json next to it so nobody is signed out) into the PostgreSQL
 * database. Safe to run more than once: records that already exist (same id,
 * email or device key) are skipped, unless --overwrite is given.
 *
 *   npm run db:import                              # local database
 *   DATABASE_URL=postgres://... npm run db:import  # hosted database
 *   npm run db:import -- path/to/other.json [--overwrite]
 *
 * Stop the BeePack server first when using the local database (it can only be
 * open in one program at a time).
 */
require('../backend/load_env'); // DATABASE_URL from .env.local
const fs = require('fs');
const path = require('path');
const database = require('./index');

async function importSessions(file) {
  if (!fs.existsSync(file)) return 0;
  const saved = JSON.parse(fs.readFileSync(file, 'utf-8'));
  let added = 0;
  for (const [tokenHash, session] of Object.entries(saved)) {
    if (!session || !session.userId || !(session.expiresAt > Date.now())) continue;
    const rows = await database.db.query(
      `INSERT INTO sessions (token_hash, user_id, created_at, expires_at)
       SELECT $1, $2, $3, $4 WHERE EXISTS (SELECT 1 FROM users WHERE id = $2)
       ON CONFLICT (token_hash) DO NOTHING RETURNING token_hash`,
      [tokenHash, session.userId, new Date(session.createdAt || Date.now()).toISOString(), new Date(session.expiresAt).toISOString()]
    );
    added += rows.length;
  }
  return added;
}

async function main() {
  const args = process.argv.slice(2);
  const overwrite = args.includes('--overwrite');
  const file = args.find((a) => !a.startsWith('--')) || path.join(__dirname, 'data', 'bag_database.json');
  if (!fs.existsSync(file)) {
    console.error(`No JSON database at ${file}`);
    process.exit(1);
  }
  const data = JSON.parse(fs.readFileSync(file, 'utf-8'));

  const client = await database.ready();
  console.log(`Importing ${file}`);
  console.log(`into ${client.kind === 'postgres' ? 'PostgreSQL (DATABASE_URL)' : 'the local database (database/data/pgdata)'}${overwrite ? ', replacing existing records' : ''}...\n`);

  const written = await database.transaction((t) => database.importData(t, data, { overwrite }));
  for (const [name, count] of Object.entries(written)) {
    const total = Array.isArray(data[name]) ? data[name].length : 0;
    if (total) console.log(`  ${name.padEnd(22)} ${String(count).padStart(4)} ${overwrite ? 'written' : `added, ${total - count} already there`}`);
  }
  const sessions = await importSessions(path.join(path.dirname(file), 'sessions.json'));
  console.log(`  ${'sessions (signed in)'.padEnd(22)} ${String(sessions).padStart(4)} added`);

  await database.close();
  console.log('\nDone.');
}

main().catch(async (err) => {
  console.error('Import failed:', (err.cause || err).message);
  await database.close().catch(() => {});
  process.exit(1);
});
