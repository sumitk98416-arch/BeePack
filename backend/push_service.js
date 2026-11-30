/**
 * Phone notifications (push) through Firebase Cloud Messaging (FCM).
 *
 * The BeePack app registers each phone with Firebase and sends its push token
 * to the server (POST /api/push/register). When something happens (missing
 * items, bag opened in guard mode, a reminder), the server sends the alert to
 * every phone the user is signed in on, even when the app is closed.
 *
 * Configuration: a Firebase service account key (Firebase console > Project
 * settings > Service accounts > Generate new private key), given as
 *   FIREBASE_SERVICE_ACCOUNT_FILE  path to the downloaded .json file, or
 *   FIREBASE_SERVICE_ACCOUNT       the file's contents (JSON, or base64 JSON)
 * Keep it secret: anyone with it can send notifications to your users.
 */
const crypto = require('crypto');
const fs = require('fs');
const { store } = require('../database');

const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';

let cachedAccount = { raw: undefined, value: null };
let cachedToken = null; // { value, expiresAt, account }

function readAccountRaw() {
  if (process.env.FIREBASE_SERVICE_ACCOUNT) return process.env.FIREBASE_SERVICE_ACCOUNT;
  const file = process.env.FIREBASE_SERVICE_ACCOUNT_FILE;
  if (file) {
    // A relative path is relative to the project folder (where .env lives)
    const full = require('path').resolve(__dirname, '..', file);
    try { return fs.readFileSync(full, 'utf-8'); } catch (e) { console.error(`!! Can't read FIREBASE_SERVICE_ACCOUNT_FILE (${full}): ${e.message}`); }
  }
  return null;
}

function serviceAccount() {
  const raw = readAccountRaw();
  if (raw === cachedAccount.raw) return cachedAccount.value;
  let value = null;
  if (raw) {
    try {
      const text = raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf-8');
      const parsed = JSON.parse(text);
      if (parsed.project_id && parsed.client_email && parsed.private_key) value = parsed;
      else console.error('!! Firebase service account is missing project_id, client_email or private_key.');
    } catch (e) {
      console.error('!! Firebase service account is not valid JSON.');
    }
  }
  cachedAccount = { raw, value };
  return value;
}

const isConfigured = () => !!serviceAccount();

// OAuth access token for FCM, signed with the service account key (cached ~1
// hour; notifications sent at the same moment share one request)
let pendingToken = null;
async function accessToken(account) {
  if (cachedToken && cachedToken.account === account.client_email && cachedToken.expiresAt > Date.now() + 60000) {
    return cachedToken.value;
  }
  if (!pendingToken) {
    pendingToken = fetchAccessToken(account).finally(() => { pendingToken = null; });
  }
  return pendingToken;
}

async function fetchAccessToken(account) {
  const { SignJWT, importPKCS8 } = require('jose');
  const tokenUrl = account.token_uri || 'https://oauth2.googleapis.com/token';
  const key = await importPKCS8(account.private_key, 'RS256');
  const assertion = await new SignJWT({ scope: FCM_SCOPE })
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT', ...(account.private_key_id ? { kid: account.private_key_id } : {}) })
    .setIssuer(account.client_email)
    .setSubject(account.client_email)
    .setAudience(tokenUrl)
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(key);

  const res = await fetch(tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
    signal: AbortSignal.timeout(10000)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) throw new Error(`Firebase sign-in failed (${res.status}${data.error ? `: ${data.error}` : ''})`);
  cachedToken = { value: data.access_token, expiresAt: Date.now() + (Number(data.expires_in) || 3600) * 1000, account: account.client_email };
  return cachedToken.value;
}

// FCM data values must be strings
const stringValues = (data) => Object.fromEntries(
  Object.entries(data || {}).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)])
);

/**
 * Send one notification to one phone.
 * -> 'sent' | 'invalid-token' (the app was uninstalled / token expired) | 'failed'
 */
async function sendToToken(account, token, { title, body, data, urgent }, retried = false) {
  const base = (process.env.FCM_API_BASE || 'https://fcm.googleapis.com').replace(/\/+$/, '');
  const message = {
    token,
    notification: { title: String(title).slice(0, 200), body: String(body).slice(0, 1000) },
    data: stringValues(data),
    android: {
      priority: 'HIGH',
      notification: { channel_id: urgent ? 'beepack_security' : 'beepack_alerts', sound: 'default' }
    },
    apns: {
      headers: { 'apns-priority': '10' },
      payload: { aps: { sound: 'default', ...(urgent ? { 'interruption-level': 'time-sensitive' } : {}) } }
    }
  };

  const res = await fetch(`${base}/v1/projects/${encodeURIComponent(account.project_id)}/messages:send`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await accessToken(account)}` },
    body: JSON.stringify({ message }),
    signal: AbortSignal.timeout(10000)
  });
  if (res.ok) return 'sent';

  const error = (await res.json().catch(() => ({}))).error || {};
  const codes = (error.details || []).map((d) => d.errorCode).filter(Boolean);
  if (res.status === 404 || codes.includes('UNREGISTERED') || (res.status === 400 && /token/i.test(error.message || ''))) {
    return 'invalid-token';
  }
  if (res.status === 401 && !retried) {
    cachedToken = null; // access token expired early: get a new one once
    return sendToToken(account, token, { title, body, data, urgent }, true);
  }
  console.error(`!! Push notification failed (${res.status}): ${error.message || 'unknown error'}`);
  return 'failed';
}

/**
 * Send a notification to every phone the user is signed in on.
 * Tokens Firebase says are dead (app uninstalled) are removed.
 * -> { sent, failed, removed }
 */
async function sendPushToUser(userId, notification) {
  const account = serviceAccount();
  const result = { sent: 0, failed: 0, removed: 0 };
  if (!account || !userId) return result;

  const tokens = await store.pushTokens.find({ userId });
  await Promise.all(tokens.map(async (t) => {
    try {
      const outcome = await sendToToken(account, t.token, notification);
      if (outcome === 'sent') result.sent++;
      else if (outcome === 'invalid-token') {
        result.removed++;
        await store.pushTokens.remove({ id: t.id, userId });
      } else result.failed++;
    } catch (err) {
      result.failed++;
      console.error('!! Push notification failed:', err.message);
    }
  }));
  return result;
}

/**
 * Check the Firebase setup with Google without notifying anyone: signs in with
 * the key, then asks FCM to validate (not send) a message to a made-up phone.
 * -> { ok, message }
 */
async function verifySetup() {
  const account = serviceAccount();
  if (!account) return { ok: false, message: 'No Firebase key configured (FIREBASE_SERVICE_ACCOUNT_FILE).' };
  try {
    await accessToken(account);
  } catch (err) {
    return { ok: false, message: `Google rejected the Firebase key: ${err.message}` };
  }
  const base = (process.env.FCM_API_BASE || 'https://fcm.googleapis.com').replace(/\/+$/, '');
  const res = await fetch(`${base}/v1/projects/${encodeURIComponent(account.project_id)}/messages:send`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await accessToken(account)}` },
    body: JSON.stringify({ validate_only: true, message: { token: 'beepack-setup-check', notification: { title: 'check', body: 'check' } } }),
    signal: AbortSignal.timeout(10000)
  });
  const error = (await res.json().catch(() => ({}))).error || {};
  if (res.ok || res.status === 400) {
    return { ok: true, message: `Firebase project "${account.project_id}" is ready to send notifications.` };
  }
  if (res.status === 403) return { ok: false, message: `Firebase Cloud Messaging API is off, or the key lacks permission: ${error.message}` };
  return { ok: false, message: `Firebase answered ${res.status}: ${error.message || 'unknown error'}` };
}

const tokenId = (token) => `push_${crypto.createHash('sha256').update(String(token)).digest('hex').slice(0, 40)}`;

// Remember a phone's push token for a user. A token moves to whoever signed in last on that phone.
async function registerToken(userId, token, platform) {
  const now = new Date().toISOString();
  const id = tokenId(token);
  const existing = await store.pushTokens.get(id);
  const record = {
    id,
    userId,
    token,
    platform: ['android', 'ios', 'web'].includes(platform) ? platform : 'unknown',
    createdAt: existing && existing.userId === userId ? existing.createdAt : now,
    updatedAt: now
  };
  await store.pushTokens.save(record);
  return record;
}

async function unregisterToken(userId, token) {
  return store.pushTokens.remove({ id: tokenId(token), userId });
}

module.exports = { isConfigured, verifySetup, sendPushToUser, registerToken, unregisterToken, tokenId };
