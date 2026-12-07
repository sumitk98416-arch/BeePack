/**
 * Database connection.
 *
 * - DATABASE_URL set: a hosted PostgreSQL database (Neon, Supabase, Render,
 *   Railway, or your own server).
 * - Not set: PGlite, a full PostgreSQL that runs inside Node and keeps its
 *   files in database/data/pgdata (BEEPACK_PGLITE_DIR). Local development
 *   needs nothing installed. Tests use BEEPACK_PGLITE_DIR=memory://.
 *
 * Both expose the same small interface: query(), exec(), transaction(), close().
 */
const path = require('path');

const DEFAULT_PGLITE_DIR = path.join(__dirname, 'data', 'pgdata');

// Loads a package that only the local database uses (PGlite). Written so a
// bundler leaves it out of the online server (Neon Function), which always
// uses DATABASE_URL.
const requireLocalOnly = (name) => module.require(name);

// Errors that mean "the database can't be reached", as opposed to a bad query.
const OUTAGE_CODES = new Set(['ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'ETIMEDOUT', 'EAI_AGAIN', 'EPIPE']);

function isOutage(err) {
  if (!err) return false;
  if (OUTAGE_CODES.has(err.code)) return true;
  if (typeof err.code === 'string' && /^(08|57P|53300)/.test(err.code)) return true; // connection / shutdown / too many connections
  return /PGlite is closed|Connection terminated|timeout exceeded when trying to connect|Client has encountered a connection error/i.test(err.message || '');
}

function unavailable(err) {
  const wrapped = new Error('Database unavailable');
  wrapped.cause = err;
  return wrapped;
}

function wrap(run) {
  return async (...args) => {
    try {
      return await run(...args);
    } catch (err) {
      throw isOutage(err) ? unavailable(err) : err;
    }
  };
}

// sslmode=require (what Neon gives you) already means full certificate checks
// in the pg driver; say so explicitly (verify-full) so its meaning can't change
// in a future pg version, and to silence pg's warning about it.
function explicitSsl(url) {
  if (!url || /uselibpqcompat=/.test(url)) return url;
  return url.replace(/([?&])sslmode=(require|prefer|verify-ca)(?=&|$)/, '$1sslmode=verify-full');
}

async function connectPostgres(rawUrl) {
  const url = explicitSsl(rawUrl);
  const { Pool } = require('pg');
  const pool = new Pool({
    connectionString: url,
    max: Number(process.env.DATABASE_POOL_MAX) || 10,
    connectionTimeoutMillis: 10000,
    idleTimeoutMillis: 30000
  });
  // An idle client losing its connection must not crash the server
  pool.on('error', (err) => console.error('!! Database connection error:', err.message));

  // Creating tables goes over the direct connection when there is one (Neon's
  // DATABASE_URL_UNPOOLED): the pooled one (PgBouncer) is for normal queries.
  const directUrl = explicitSsl(process.env.DATABASE_URL_UNPOOLED);
  const migrate = async (text) => {
    if (!directUrl) return pool.query(text);
    const { Client } = require('pg');
    const direct = new Client({ connectionString: directUrl, connectionTimeoutMillis: 15000 });
    try {
      await direct.connect();
    } catch (err) {
      // e.g. a network whose DNS can't find the direct address: the table
      // setup (CREATE ... IF NOT EXISTS) also works over the pooled connection
      if (!isOutage(err)) throw err;
      console.warn(`  Direct database connection unavailable (${err.code || err.message}); setting up tables over the pooled one.`);
      return pool.query(text);
    }
    try {
      await direct.query(text);
    } finally {
      await direct.end().catch(() => {});
    }
  };

  return {
    kind: 'postgres',
    migrate: wrap(migrate),
    query: wrap(async (text, params) => (await pool.query(text, params)).rows),
    exec: wrap(async (text) => { await pool.query(text); }),
    transaction: wrap(async (fn) => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await fn({ query: async (text, params) => (await client.query(text, params)).rows });
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    }),
    close: () => pool.end()
  };
}

const isRunning = (pid) => {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
};

// The local database files must only be open in one program at a time (two
// would damage them), so the program using them leaves a lock file.
function lockDirectory(dir) {
  const fs = require('fs');
  const lockFile = path.join(dir, 'beepack.lock');
  let owner = 0;
  try { owner = Number(fs.readFileSync(lockFile, 'utf-8')) || 0; } catch (e) { /* no lock */ }
  if (owner && owner !== process.pid && isRunning(owner)) {
    throw new Error(`The local database is already open in another program (process ${owner}), probably the BeePack server. `
      + 'Stop it first, or use `npm run db:view` while it runs.');
  }
  fs.writeFileSync(lockFile, String(process.pid));
  const unlock = () => {
    try { if (Number(fs.readFileSync(lockFile, 'utf-8')) === process.pid) fs.unlinkSync(lockFile); } catch (e) { /* ignore */ }
  };
  process.once('exit', unlock);
  return unlock;
}

async function connectPglite(dir) {
  const { PGlite } = requireLocalOnly('@electric-sql/pglite');
  let unlock = () => {};
  if (!dir.startsWith('memory://')) {
    require('fs').mkdirSync(dir, { recursive: true });
    unlock = lockDirectory(dir);
  }
  let db;
  try {
    db = await PGlite.create(dir);
  } catch (err) {
    unlock();
    throw err;
  }

  return {
    kind: 'pglite',
    dir,
    pglite: db,
    query: wrap(async (text, params) => (await db.query(text, params)).rows),
    exec: wrap(async (text) => { await db.exec(text); }),
    transaction: wrap((fn) => db.transaction((tx) => fn({ query: async (text, params) => (await tx.query(text, params)).rows }))),
    close: async () => {
      await db.close();
      unlock();
    }
  };
}

async function connect() {
  const url = process.env.DATABASE_URL;
  if (url) return connectPostgres(url);
  return connectPglite(process.env.BEEPACK_PGLITE_DIR || DEFAULT_PGLITE_DIR);
}

module.exports = { connect, connectPglite, isOutage, requireLocalOnly, DEFAULT_PGLITE_DIR };
