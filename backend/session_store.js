/**
 * Sign-in sessions, stored in the database's `sessions` table so a server
 * restart (or a second server) doesn't sign anyone out.
 *
 * Only a SHA-256 hash of each token is stored, so a copy of the database
 * can't be used to sign in.
 */
const crypto = require('crypto');
const { db } = require('../database');

const hash = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

class SessionStore {
  // -> { userId, createdAt, expiresAt } (times in ms), or null
  async get(token) {
    if (!token) return null;
    const rows = await db.query(
      `SELECT user_id, created_at, expires_at FROM sessions WHERE token_hash = $1`,
      [hash(token)]
    );
    if (!rows[0]) return null;
    return {
      userId: rows[0].user_id,
      createdAt: new Date(rows[0].created_at).getTime(),
      expiresAt: new Date(rows[0].expires_at).getTime()
    };
  }

  // The session and its user in one query (one database round trip per request)
  // -> { userId, expiresAt, user } or null
  async getWithUser(token) {
    if (!token) return null;
    const rows = await db.query(
      `SELECT s.user_id, s.expires_at, u.data AS user
         FROM sessions s LEFT JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = $1`,
      [hash(token)]
    );
    if (!rows[0]) return null;
    return { userId: rows[0].user_id, expiresAt: new Date(rows[0].expires_at).getTime(), user: rows[0].user || null };
  }

  async set(token, { userId, createdAt = Date.now(), expiresAt }) {
    await db.query(
      `INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES ($1, $2, $3, $4)
       ON CONFLICT (token_hash) DO UPDATE SET user_id = EXCLUDED.user_id, expires_at = EXCLUDED.expires_at`,
      [hash(token), userId, new Date(createdAt).toISOString(), new Date(expiresAt).toISOString()]
    );
  }

  async delete(token) {
    if (!token) return false;
    const rows = await db.query(`DELETE FROM sessions WHERE token_hash = $1 RETURNING token_hash`, [hash(token)]);
    return rows.length > 0;
  }

  async deleteExpired() {
    const rows = await db.query(`DELETE FROM sessions WHERE expires_at < now() RETURNING token_hash`);
    return rows.length;
  }
}

module.exports = { SessionStore, hashToken: hash };
