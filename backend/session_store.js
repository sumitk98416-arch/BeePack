/**
 * Persistent session store (Map-like: get / set / has / delete / clear).
 *
 * Sessions are saved next to the database so a server restart doesn't sign
 * everyone out. Only a SHA-256 hash of each token is stored, so a copy of the
 * sessions file can't be used to sign in.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { writeFileAtomic, DB_FILE } = require('../database/db');

const SESSIONS_FILE = process.env.BEEPACK_SESSIONS_FILE || path.join(path.dirname(DB_FILE), 'sessions.json');

const hash = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

class SessionStore {
  constructor(file = SESSIONS_FILE) {
    this.file = file;
    this.sessions = new Map();
    this.load();
  }

  load() {
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, 'utf-8'));
      const now = Date.now();
      Object.entries(saved).forEach(([key, session]) => {
        if (session && session.expiresAt > now) this.sessions.set(key, session);
      });
    } catch (err) {
      if (err.code !== 'ENOENT') console.error(`!! Could not read sessions file ${this.file}: ${err.message}`);
    }
  }

  persist() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      writeFileAtomic(this.file, JSON.stringify(Object.fromEntries(this.sessions)));
    } catch (err) {
      console.error(`!! Could not save sessions: ${err.message}`);
    }
  }

  get(token) { return this.sessions.get(hash(token)); }
  has(token) { return this.sessions.has(hash(token)); }

  set(token, session) {
    this.sessions.set(hash(token), session);
    this.persist();
    return this;
  }

  delete(token) {
    const removed = this.sessions.delete(hash(token));
    if (removed) this.persist();
    return removed;
  }

  clear() {
    this.sessions.clear();
    this.persist();
  }
}

module.exports = { SessionStore };
