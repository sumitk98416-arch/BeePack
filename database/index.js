/**
 * BeePack database (PostgreSQL).
 *
 * Each collection (users, bags, items, ...) is a table. A row holds one record
 * as JSONB, plus the columns used for lookups and integrity:
 *   id       primary key
 *   user_id  owner (indexed; deleting a user deletes their data)
 *   seq      insertion order (lists come back in the order records were added)
 * Unique indexes keep emails, Google accounts and ESP32 device keys unique.
 *
 * Usage:  const { store } = require('../database');
 *         const bag = await store.bags.findOne({ id, userId });
 */
const { connect, requireLocalOnly } = require('./client');
const { initialData } = require('./seed');

// name in code -> table, how to read the record's id, and (for history
// collections) the newest-first order and how many records each user keeps.
const COLLECTIONS = {
  users: { table: 'users' },
  schedules: { table: 'schedules', owned: true },
  bags: { table: 'bags', owned: true },
  items: { table: 'items', owned: true, key: (d) => d.id || d.itemId },
  reminders: { table: 'reminders', owned: true, key: (d) => d.reminderId || d.id },
  notificationSettings: { table: 'notification_settings', owned: true },
  pushTokens: { table: 'push_tokens', owned: true }, // phones to send notifications to
  // Open tag-pairing window, one per user (id = user id). In the database, not
  // in memory: the online server runs as several short-lived copies, and the
  // bag's scan may reach a different copy than the app that opened the window.
  tagCaptures: { table: 'tag_captures', owned: true },
  scans: { table: 'scans', owned: true, newestFirst: true, keep: 100 },
  notifications: { table: 'notifications', owned: true, newestFirst: true, keep: 100 },
  activities: { table: 'activities', owned: true, newestFirst: true, keep: 300, key: (d) => d.activityId || d.id },
  // Not tied to a user account row (test emails, built-in lists)
  sentEmails: { table: 'sent_emails', newestFirst: true, keep: 200 },
  lists: { table: 'lists' }
};

// Bump whenever the tables change, so existing databases get the new ones
const SCHEMA_VERSION = '3';

function schemaSql() {
  const tables = Object.entries(COLLECTIONS)
    .filter(([name]) => name !== 'users')
    .map(([, c]) => `
CREATE TABLE IF NOT EXISTS ${c.table} (
  id         TEXT PRIMARY KEY,
  seq        BIGSERIAL UNIQUE,
  user_id    TEXT${c.owned ? ' REFERENCES users(id) ON DELETE CASCADE' : ''},
  data       JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ${c.table}_user_seq ON ${c.table} (user_id, seq);`).join('\n');

  return `
CREATE TABLE IF NOT EXISTS beepack_meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id         TEXT PRIMARY KEY,
  seq        BIGSERIAL UNIQUE,
  user_id    TEXT, -- same as id, so every table can be queried the same way
  data       JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_key ON users (lower(data->>'email'));
CREATE UNIQUE INDEX IF NOT EXISTS users_google_id_key ON users ((data->>'googleId')) WHERE data->>'googleId' IS NOT NULL;
${tables}
CREATE UNIQUE INDEX IF NOT EXISTS bags_device_key ON bags ((data->>'deviceKey')) WHERE data->>'deviceKey' IS NOT NULL;
CREATE INDEX IF NOT EXISTS bags_hardware_id ON bags ((data->>'hardwareId'));
CREATE INDEX IF NOT EXISTS reminders_status ON reminders ((data->>'status'));

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_expires ON sessions (expires_at);

INSERT INTO beepack_meta (key, value) VALUES ('schema_version', '${SCHEMA_VERSION}')
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
`;
}

// Fill in fields older records may lack, so every record has the same shape
const NORMALIZE = {
  users(u) {
    u.id = u.id || u.userId;
    u.userId = u.userId || u.id;
    if (!u.username) u.username = u.email ? u.email.split('@')[0] : 'user';
    if (!u.avatar) u.avatar = u.profileImage || '';
    if (!u.useCase) u.useCase = u.userType || 'student';
  },
  items(i) {
    i.id = i.id || i.itemId;
    i.itemId = i.itemId || i.id;
    if (!i.type) i.type = 'REGULAR';
    if (!i.status) i.status = 'IN_BAG';
  },
  reminders(r) {
    r.id = r.id || r.reminderId;
    r.reminderId = r.reminderId || r.id;
  },
  schedules(s) {
    if (s.active === undefined) s.active = true;
    if (!s.day && s.activeDays) s.day = s.activeDays;
    if (!s.activeDays && s.day) s.activeDays = Array.isArray(s.day) ? s.day : [s.day];
  }
};

const FIELD = /^[A-Za-z][A-Za-z0-9_]*$/;

class Collection {
  constructor(name, config, db) {
    this.name = name;
    this.config = config;
    this.table = config.table;
    this.db = db; // { query(text, params) }
  }

  keyOf(doc) {
    return String((this.config.key ? this.config.key(doc) : doc.id) || '');
  }

  prepare(doc) {
    if (NORMALIZE[this.name]) NORMALIZE[this.name](doc);
    const id = this.keyOf(doc);
    if (!id) throw new Error(`${this.name}: record has no id`);
    const owner = this.name === 'users' ? id : (doc.userId || null);
    return [id, owner, JSON.stringify(doc)];
  }

  // Filter -> SQL WHERE clause. Supported:
  //   { id }, { userId }, { field: value } (JSON equality),
  //   { field: { eq: 'text' } }, { field: { ieq: 'text' } }, { field: { in: [...] } }
  where(filter, params) {
    const clauses = [];
    const contains = {};
    for (const [field, value] of Object.entries(filter || {})) {
      if (value === undefined) continue;
      if (!FIELD.test(field)) throw new Error(`Bad filter field: ${field}`);
      if (field === 'id') {
        params.push(String(value));
        clauses.push(`id = $${params.length}`);
      } else if (field === 'userId') {
        params.push(value === null ? null : String(value));
        clauses.push(`user_id IS NOT DISTINCT FROM $${params.length}`);
      } else if (value && typeof value === 'object' && 'eq' in value) {
        // Text comparison that can use an index on (data->>'field')
        params.push(value.eq === null ? null : String(value.eq));
        clauses.push(`data->>'${field}' = $${params.length}`);
      } else if (value && typeof value === 'object' && 'ieq' in value) {
        // Case-insensitive (emails)
        params.push(String(value.ieq));
        clauses.push(`lower(data->>'${field}') = lower($${params.length})`);
      } else if (value && typeof value === 'object' && Array.isArray(value.in)) {
        params.push(value.in.map(String));
        clauses.push(`data->>'${field}' = ANY($${params.length}::text[])`);
      } else {
        contains[field] = value;
      }
    }
    if (Object.keys(contains).length) {
      params.push(JSON.stringify(contains));
      clauses.push(`data @> $${params.length}::jsonb`);
    }
    return clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  }

  order(newestFirst = this.config.newestFirst) {
    return `ORDER BY seq ${newestFirst ? 'DESC' : 'ASC'}`;
  }

  async find(filter = {}, { limit, newestFirst } = {}) {
    const params = [];
    let sql = `SELECT data FROM ${this.table} ${this.where(filter, params)} ${this.order(newestFirst)}`;
    if (limit) {
      params.push(Number(limit));
      sql += ` LIMIT $${params.length}`;
    }
    return (await this.db.query(sql, params)).map((r) => r.data);
  }

  async findOne(filter = {}, options = {}) {
    return (await this.find(filter, { ...options, limit: 1 }))[0] || null;
  }

  async get(id) {
    return id ? this.findOne({ id }) : null;
  }

  async count(filter = {}) {
    const params = [];
    const rows = await this.db.query(`SELECT count(*)::int AS n FROM ${this.table} ${this.where(filter, params)}`, params);
    return rows[0].n;
  }

  async insert(doc) {
    await this.db.query(`INSERT INTO ${this.table} (id, user_id, data) VALUES ($1, $2, $3::jsonb)`, this.prepare(doc));
    if (this.config.keep) await this.trim(doc.userId || null);
    return doc;
  }

  // Insert, or skip if a record with the same id (or email / device key) exists
  async insertIfMissing(doc) {
    const rows = await this.db.query(
      `INSERT INTO ${this.table} (id, user_id, data) VALUES ($1, $2, $3::jsonb) ON CONFLICT DO NOTHING RETURNING id`,
      this.prepare(doc)
    );
    return rows.length > 0;
  }

  // Write the whole record (insert or replace)
  async save(doc) {
    await this.db.query(
      `INSERT INTO ${this.table} (id, user_id, data) VALUES ($1, $2, $3::jsonb)
       ON CONFLICT (id) DO UPDATE SET user_id = EXCLUDED.user_id, data = EXCLUDED.data, updated_at = now()`,
      this.prepare(doc)
    );
    return doc;
  }

  // Merge fields into a record; returns the updated record (or null)
  async update(id, fields) {
    const rows = await this.db.query(
      `UPDATE ${this.table} SET data = data || $2::jsonb, updated_at = now() WHERE id = $1 RETURNING data`,
      [String(id), JSON.stringify(fields)]
    );
    return rows[0] ? rows[0].data : null;
  }

  // Merge fields into every record matching the filter; returns the updated records.
  // A single statement, so e.g. { status: 'PENDING' } -> 'FIRED' can only happen once.
  async updateWhere(filter, fields) {
    const params = [JSON.stringify(fields)];
    const where = this.where(filter, params);
    if (!where) throw new Error(`${this.name}.updateWhere() needs a filter`);
    const rows = await this.db.query(
      `UPDATE ${this.table} SET data = data || $1::jsonb, updated_at = now() ${where} RETURNING data`,
      params
    );
    return rows.map((r) => r.data);
  }

  async remove(filter) {
    const params = [];
    const where = this.where(filter, params);
    if (!where) throw new Error(`${this.name}.remove() needs a filter`);
    const rows = await this.db.query(`DELETE FROM ${this.table} ${where} RETURNING id`, params);
    return rows.length;
  }

  // History collections keep only each user's newest records
  async trim(userId) {
    await this.db.query(
      `DELETE FROM ${this.table}
        WHERE user_id IS NOT DISTINCT FROM $1
          AND seq < (SELECT min(seq) FROM (SELECT seq FROM ${this.table}
                      WHERE user_id IS NOT DISTINCT FROM $1 ORDER BY seq DESC LIMIT $2) newest)`,
      [userId, this.config.keep]
    );
  }
}

function makeStore(db) {
  const store = {};
  for (const [name, config] of Object.entries(COLLECTIONS)) store[name] = new Collection(name, config, db);
  return store;
}

// Copy data shaped like the old JSON database ({ users: [...], bags: [...] })
// into the database. Existing records are kept, or replaced by the imported
// version with { overwrite: true }. Returns how many records were written.
async function importData(target, data, { overwrite = false } = {}) {
  const written = {};
  const names = ['users', ...Object.keys(COLLECTIONS).filter((n) => n !== 'users')];
  for (const name of names) {
    const records = Array.isArray(data[name]) ? data[name] : [];
    // History arrays are stored newest-first: insert oldest first
    const ordered = COLLECTIONS[name].newestFirst ? [...records].reverse() : records;
    written[name] = 0;
    for (const record of ordered) {
      if (!record) continue;
      if (overwrite) {
        await target[name].save({ ...record });
        written[name]++;
      } else if (await target[name].insertIfMissing({ ...record })) {
        written[name]++;
      }
    }
  }
  return written;
}

// ---------------------------------------------------------------------------
let readyPromise = null;
let closed = false;

// Create the tables, and give a brand-new database its starting data once
// (demo data in development, only the built-in lists in production)
async function initialize(client) {
  // Tables already at this version: nothing to create (keeps start-up fast,
  // e.g. for a Neon Function that starts fresh after being idle)
  let current = null;
  try {
    const rows = await client.query(`SELECT value FROM beepack_meta WHERE key = 'schema_version'`);
    current = rows[0] ? rows[0].value : null;
  } catch (err) {
    if (err.message === 'Database unavailable') throw err; // otherwise: a new database without tables yet
  }
  if (current !== SCHEMA_VERSION) {
    await (client.migrate ? client.migrate(schemaSql()) : client.exec(schemaSql()));
  }
  await client.transaction(async (tx) => {
    const claimed = await tx.query(
      `INSERT INTO beepack_meta (key, value) VALUES ('seeded', now()::text) ON CONFLICT (key) DO NOTHING RETURNING key`
    );
    if (claimed.length) await importData(makeStore(tx), initialData());
  });
}

function ready() {
  if (closed) return Promise.reject(new Error('Database unavailable'));
  if (!readyPromise) {
    readyPromise = (async () => {
      let client;
      try {
        client = await connect();
        await initialize(client);
        return client;
      } catch (err) {
        if (client) await client.close().catch(() => {});
        console.error('!! Could not open the database:', (err.cause || err).message);
        const wrapped = new Error('Database unavailable');
        wrapped.cause = err;
        throw wrapped;
      }
    })();
    // Try again on the next request instead of staying broken
    readyPromise.catch(() => { readyPromise = null; });
  }
  return readyPromise;
}

// Queries wait for the database to be ready
const db = {
  query: async (text, params) => (await ready()).query(text, params)
};

const store = makeStore(db);

// Run several writes all-or-nothing: await transaction(async (t) => { await t.users.insert(...) })
async function transaction(fn) {
  return (await ready()).transaction((tx) => fn(makeStore(tx), tx));
}

// Wipe everything and start again from the seed data (tests / ALLOW_DB_RESET)
async function reset() {
  const client = await ready();
  const all = ['sessions', ...Object.values(COLLECTIONS).map((c) => c.table), 'beepack_meta'];
  await client.exec(`TRUNCATE ${all.join(', ')} RESTART IDENTITY CASCADE`);
  await initialize(client);
}

/**
 * Development: let database viewers (TablePlus, DBeaver, pgAdmin, VS Code,
 * psql, `npm run db:view`) connect to the local database while the server
 * runs. Only on this computer (127.0.0.1). Returns the port, or null.
 */
let viewerServer = null;
async function openLocalViewerPort(port) {
  const client = await ready();
  if (client.kind !== 'pglite' || !port || viewerServer) return null;
  const { PGLiteSocketServer } = requireLocalOnly('@electric-sql/pglite-socket');
  const server = new PGLiteSocketServer({ db: client.pglite, host: '127.0.0.1', port, maxConnections: 4 });
  await server.start();
  viewerServer = server;
  return port;
}

// Close the connection (shutdown). Later queries fail with "Database unavailable".
async function close() {
  closed = true;
  if (viewerServer) await viewerServer.stop().catch(() => {});
  viewerServer = null;
  const current = readyPromise;
  readyPromise = null;
  const client = current && await current.catch(() => null);
  if (client) await client.close();
}

module.exports = { store, db, ready, transaction, reset, close, importData, openLocalViewerPort, COLLECTIONS };
