#!/usr/bin/env node
/**
 * Look at what's in the database.
 *
 *   npm run db:view                    # every table and how many records it has
 *   npm run db:view -- users           # the records in one table (newest last)
 *   npm run db:view -- items --json    # full records as JSON
 *   npm run db:view -- items --user usr_123   # only one user's records
 *
 * Works while the server runs (it connects through the server's local viewer
 * port) and when it doesn't (it opens the local database directly). With
 * DATABASE_URL set, it reads the hosted database.
 */
require('../backend/load_env'); // DATABASE_URL from .env.local
const net = require('net');
const { COLLECTIONS } = require('./index');

const VIEWER_PORT = Number(process.env.BEEPACK_DB_VIEWER_PORT || 5433);

// Columns worth showing per table (everything is in --json)
const SUMMARY = {
  users: ['id', 'name', 'email', 'googleId', 'emailVerified', 'onboardingCompleted', 'createdAt'],
  schedules: ['userId', 'activeDays', 'startTime', 'endTime'],
  bags: ['id', 'userId', 'name', 'hardwareId', 'isDefault'],
  items: ['id', 'userId', 'bagId', 'name', 'rfidUid', 'status', 'importance'],
  reminders: ['id', 'userId', 'itemId', 'reminderTime', 'status', 'message'],
  notificationSettings: ['userId', 'emailEnabled', 'notifyOnMissing', 'notifyOnBagEvents', 'notifyOnReminders'],
  scans: ['timestamp', 'userId', 'bagName', 'presentCount', 'totalExpected', 'isAllPresent', 'source'],
  notifications: ['timestamp', 'userId', 'type', 'status', 'recipient'],
  activities: ['timestamp', 'userId', 'type', 'details'],
  sentEmails: ['timestamp', 'userId', 'type', 'to', 'subject', 'deliveryMode'],
  lists: ['id', 'name', 'description']
};

const portOpen = (port) => new Promise((resolve) => {
  const socket = net.connect({ host: '127.0.0.1', port }, () => { socket.end(); resolve(true); });
  socket.on('error', () => resolve(false));
  socket.setTimeout(800, () => { socket.destroy(); resolve(false); });
});

async function connect() {
  if (!process.env.DATABASE_URL && await portOpen(VIEWER_PORT)) {
    // The dev server is running: go through its viewer port
    const { Client } = require('pg');
    const client = new Client({ host: '127.0.0.1', port: VIEWER_PORT, user: 'postgres', password: 'postgres', database: 'postgres', ssl: false });
    await client.connect();
    return { where: `the running server's local database (localhost:${VIEWER_PORT})`, query: async (t, p) => (await client.query(t, p)).rows, close: () => client.end() };
  }
  const database = require('./index');
  const c = await database.ready();
  return {
    where: c.kind === 'postgres' ? 'PostgreSQL (DATABASE_URL)' : `the local database (${c.dir})`,
    query: (t, p) => database.db.query(t, p),
    close: () => database.close()
  };
}

const short = (value) => {
  if (value === null || value === undefined) return '';
  const text = Array.isArray(value) ? value.join(',') : typeof value === 'object' ? JSON.stringify(value) : String(value);
  return text.length > 38 ? `${text.slice(0, 37)}…` : text;
};

function printTable(rows, columns) {
  const cells = rows.map((r) => columns.map((c) => short(r[c])));
  const widths = columns.map((c, i) => Math.max(c.length, ...cells.map((row) => row[i].length)));
  const line = (values) => values.map((v, i) => v.padEnd(widths[i])).join('  ');
  console.log(line(columns));
  console.log(widths.map((w) => '─'.repeat(w)).join('  '));
  cells.forEach((row) => console.log(line(row)));
}

async function main() {
  const args = process.argv.slice(2);
  const json = args.includes('--json');
  const userIndex = args.indexOf('--user');
  const userId = userIndex >= 0 ? args[userIndex + 1] : null;
  const name = args.find((a, i) => !a.startsWith('--') && !(userIndex >= 0 && i === userIndex + 1));

  const db = await connect();
  try {
    console.log(`Reading ${db.where}\n`);

    if (!name) {
      for (const [collection, config] of Object.entries(COLLECTIONS)) {
        const [{ n }] = await db.query(`SELECT count(*)::int AS n FROM ${config.table}`);
        console.log(`  ${collection.padEnd(22)} ${String(n).padStart(5)}   (table ${config.table})`);
      }
      const [{ n }] = await db.query(`SELECT count(*)::int AS n FROM sessions WHERE expires_at > now()`);
      console.log(`  ${'sessions (signed in)'.padEnd(22)} ${String(n).padStart(5)}   (table sessions)`);
      console.log('\nShow one table: npm run db:view -- users   (add --json for full records, --user <id> for one user)');
      return;
    }

    const collection = Object.keys(COLLECTIONS).find((c) => c.toLowerCase() === name.toLowerCase() || COLLECTIONS[c].table === name);
    if (!collection) {
      console.error(`No table "${name}". Tables: ${Object.keys(COLLECTIONS).join(', ')}`);
      process.exitCode = 1;
      return;
    }
    const table = COLLECTIONS[collection].table;
    const rows = (await db.query(
      `SELECT data FROM ${table} ${userId ? 'WHERE user_id = $1' : ''} ORDER BY seq`,
      userId ? [userId] : []
    )).map((r) => r.data);

    if (json) {
      console.log(JSON.stringify(rows, null, 2));
    } else if (rows.length) {
      printTable(rows, SUMMARY[collection] || Object.keys(rows[0]).slice(0, 6));
    }
    console.log(`\n${rows.length} record${rows.length === 1 ? '' : 's'} in ${table}${userId ? ` for ${userId}` : ''}`);
  } finally {
    await db.close();
  }
}

main().catch((err) => {
  console.error('Could not read the database:', (err.cause || err).message);
  process.exit(1);
});
