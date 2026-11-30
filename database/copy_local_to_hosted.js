#!/usr/bin/env node
/**
 * Copy everything from the local database (database/data/pgdata) into the
 * hosted one in DATABASE_URL (e.g. Neon, from .env.local), including sign-ins
 * so nobody has to sign in again.
 *
 *   npm run db:copy-local-to-hosted                 # skip records the hosted database already has
 *   npm run db:copy-local-to-hosted -- --overwrite  # the local version wins
 *
 * Stop the BeePack server first if it is using the local database.
 */
require('../backend/load_env'); // DATABASE_URL from .env.local
const path = require('path');
const { connectPglite, DEFAULT_PGLITE_DIR } = require('./client');
const database = require('./index');

async function main() {
  const overwrite = process.argv.includes('--overwrite');
  if (!process.env.DATABASE_URL) {
    console.error('DATABASE_URL is not set (run `neon env pull`, or put it in .env.local).');
    process.exit(1);
  }

  const dir = process.env.BEEPACK_PGLITE_DIR || DEFAULT_PGLITE_DIR;
  const local = await connectPglite(dir);
  const target = await database.ready();
  if (target.kind !== 'postgres') throw new Error('The target is not a hosted database.');
  console.log(`Copying ${path.relative(process.cwd(), dir)} -> ${new URL(process.env.DATABASE_URL).hostname}${overwrite ? ' (local wins)' : ''}\n`);

  try {
    // Same shape as the old JSON file: history collections newest-first
    const data = {};
    for (const [name, config] of Object.entries(database.COLLECTIONS)) {
      const rows = await local.query(`SELECT data FROM ${config.table} ORDER BY seq ${config.newestFirst ? 'DESC' : 'ASC'}`);
      data[name] = rows.map((r) => r.data);
    }

    const written = await database.transaction((t) => database.importData(t, data, { overwrite }));
    for (const [name, count] of Object.entries(written)) {
      console.log(`  ${name.padEnd(22)} ${String(count).padStart(4)} of ${String(data[name].length).padStart(4)} ${overwrite ? 'written' : 'added'}`);
    }

    const sessions = await local.query(`SELECT token_hash, user_id, created_at, expires_at FROM sessions WHERE expires_at > now()`);
    let copied = 0;
    for (const s of sessions) {
      const rows = await database.db.query(
        `INSERT INTO sessions (token_hash, user_id, created_at, expires_at)
         SELECT $1, $2, $3, $4 WHERE EXISTS (SELECT 1 FROM users WHERE id = $2)
         ON CONFLICT (token_hash) DO NOTHING RETURNING token_hash`,
        [s.token_hash, s.user_id, new Date(s.created_at).toISOString(), new Date(s.expires_at).toISOString()]
      );
      copied += rows.length;
    }
    console.log(`  ${'sessions (signed in)'.padEnd(22)} ${String(copied).padStart(4)} of ${String(sessions.length).padStart(4)} added`);
  } finally {
    await local.close();
    await database.close();
  }
  console.log('\nDone. The local database is unchanged.');
}

main().catch(async (err) => {
  console.error('Copy failed:', (err.cause || err).message);
  await database.close().catch(() => {});
  process.exit(1);
});
