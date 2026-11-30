/**
 * Google sign-in: checks a Google ID token on the server.
 *
 * The web app (Google Identity Services) and the phone app (native Google
 * sign-in) both receive an ID token from Google and send it here. The token is
 * only trusted if Google's signature is valid, it was issued for one of our
 * OAuth client IDs, it hasn't expired, and Google has verified the email.
 *
 * Configuration (Google Cloud Console > APIs & Services > Credentials):
 *   GOOGLE_CLIENT_ID      Web application client ID (web app + Android)
 *   GOOGLE_IOS_CLIENT_ID  iOS client ID (iPhone app), optional
 */
const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];
const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';

const clientIds = () => [process.env.GOOGLE_CLIENT_ID, process.env.GOOGLE_IOS_CLIENT_ID]
  .map((id) => (id || '').trim())
  .filter(Boolean);

const isConfigured = () => !!(process.env.GOOGLE_CLIENT_ID || '').trim();

// What the app needs to show the Google button (client IDs are public)
function publicConfig() {
  if (!isConfigured()) return null;
  return {
    webClientId: process.env.GOOGLE_CLIENT_ID.trim(),
    iosClientId: (process.env.GOOGLE_IOS_CLIENT_ID || '').trim() || null
  };
}

let jose = null;
let keySet = null;
let keySetUrl = null;

function googleKeys() {
  // GOOGLE_JWKS_URL is only overridden by the tests (a local test key)
  const url = process.env.GOOGLE_JWKS_URL || GOOGLE_JWKS_URL;
  if (!keySet || keySetUrl !== url) {
    jose = jose || require('jose');
    keySet = jose.createRemoteJWKSet(new URL(url), { cacheMaxAge: 6 * 3600 * 1000, timeoutDuration: 8000 });
    keySetUrl = url;
  }
  return keySet;
}

class GoogleTokenError extends Error {}

/**
 * Returns { googleId, email, name, picture } for a valid token,
 * or throws GoogleTokenError.
 */
async function verifyIdToken(idToken) {
  if (!isConfigured()) throw new GoogleTokenError("Google sign-in isn't set up on this server.");
  if (typeof idToken !== 'string' || idToken.split('.').length !== 3 || idToken.length > 4096) {
    throw new GoogleTokenError('Invalid Google sign-in token.');
  }

  let payload;
  try {
    ({ payload } = await require('jose').jwtVerify(idToken, googleKeys(), {
      issuer: GOOGLE_ISSUERS,
      audience: clientIds(),
      algorithms: ['RS256'],
      clockTolerance: 60
    }));
  } catch (err) {
    if (err && (err.code === 'ERR_JOSE_GENERIC' || err.code === 'ERR_JWKS_TIMEOUT' || /fetch/i.test(err.message || ''))) {
      // Couldn't download Google's keys: a server problem, not a bad token
      const e = new Error("Couldn't reach Google to check the sign-in. Try again.");
      e.status = 503;
      throw e;
    }
    throw new GoogleTokenError('Google sign-in could not be verified. Please try again.');
  }

  if (!payload.sub) throw new GoogleTokenError('Google sign-in could not be verified. Please try again.');
  if (!payload.email || payload.email_verified !== true) {
    throw new GoogleTokenError('Your Google account email is not verified.');
  }

  return {
    googleId: String(payload.sub),
    email: String(payload.email).trim().toLowerCase(),
    name: typeof payload.name === 'string' ? payload.name.trim() : '',
    picture: typeof payload.picture === 'string' && /^https:\/\//.test(payload.picture) ? payload.picture : null
  };
}

module.exports = { verifyIdToken, isConfigured, publicConfig, GoogleTokenError };
