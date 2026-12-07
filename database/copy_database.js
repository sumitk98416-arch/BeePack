#!/usr/bin/env node
/**
 * Copy everything from another PostgreSQL database into the one in
 * DATABASE_URL (.env.local), e.g. when moving BeePack to another Neon project
 * or region. Includes sign-ins and phones registered for notifications.
 *
 *   SOURCE_DATABASE_URL=postgresql://... npm run db:copy [-- --overwrite]
 *
 * Records the target already has are skipped (or replaced with --overwrite).
 * The source database is only read.
 */
require('../backend/load_env'); // target DATABASE_URL from .env.local
const { Client } = require('pg');
const database = require('./index');

async function main() {
  const overwrite = process.argv.includes('--overwrite');
  const sourceUrl = process.env.SOURCE_DATABASE_URL;
  if (!sourceUrl || !process.env.DATABASE_URL) {
    console.error('Set SOURCE_DATABASE_URL (copy from) and DATABASE_URL (copy to, from .env.local).');
    process.exit(1);
  }
  const host = (u) => new URL(u).hostname.replace('-pooler', '');
  if (host(sourceUrl) === host(process.env.DATABASE_URL)) {
    console.error('The source and target are the same database.');
    process.exit(1);
  }

  const source = new Client({ connectionString: sourceUrl.replace(/([?&])sslmode=require(?=&|$)/, '$1sslmode=verify-full') });
  await source.connect();
  await database.ready();
  console.log(`Copying ${host(sourceUrl)} -> ${host(process.env.DATABASE_URL)}${overwrite ? ' (source wins)' : ''}\n`);

  try {
    const exists = async (table) => (await source.query(`SELECT to_regclass($1) AS t`, [table])).rows[0].t !== null;
    const data = {};
    for (const [name, config] of Object.entries(database.COLLECTIONS)) {
      if (!(await exists(config.table))) { data[name] = []; continue; }
      const rows = (await source.query(`SELECT data FROM ${config.table} ORDER BY seq ${config.newestFirst ? 'DESC' : 'ASC'}`)).rows;
      data[name] = rows.map((r) => r.data);
    }
    const written = await database.transaction((t) => database.importData(t, data, { overwrite }));
    for (const [name, count] of Object.entries(written)) {
      if (data[name].length) console.log(`  ${name.padEnd(22)} ${String(count).padStart(4)} of ${String(data[name].length).padStart(4)}`);
    }

    // Sign-ins (stored as hashes), so nobody has to sign in again
    const sessions = (await source.query(`SELECT token_hash, user_id, created_at, expires_at FROM sessions WHERE expires_at > now()`)).rows;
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
    console.log(`  ${'sessions (signed in)'.padEnd(22)} ${String(copied).padStart(4)} of ${String(sessions.length).padStart(4)}`);
  } finally {
    await source.end();
    await database.close();
  }
  console.log('\nDone. The source database is unchanged.');
}

main().catch(async (err) => {
  console.error('Copy failed:', (err.cause || err).message);
  await database.close().catch(() => {});
  process.exit(1);
});
