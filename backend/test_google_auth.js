/**
 * Google sign-in tests. A local server stands in for Google's public keys, and
 * the test signs ID tokens with its own key, so the server's real verification
 * code runs: signature, issuer, audience (our client IDs), expiry and verified
 * email. No network access or Google account needed.
 */
const { startServer } = require('./test_helpers');
const http = require('http');
const { generateKeyPair, exportJWK, SignJWT } = require('jose');

const PORT = 3015;
const JWKS_PORT = 2528;
const WEB_CLIENT = 'test-web-client.apps.googleusercontent.com';
const IOS_CLIENT = 'test-ios-client.apps.googleusercontent.com';

function request(method, urlPath, body = null, token = null) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      method, hostname: '127.0.0.1', port: PORT, path: urlPath,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }
    }, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => {
        try { resolve({ status: res.statusCode, body: JSON.parse(data) }); } catch (e) { resolve({ status: res.statusCode, body: data }); }
      });
    });
    req.on('error', reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

function assert(condition, message) {
  if (!condition) {
    console.error(`❌ FAILED: ${message}`);
    process.exit(1);
  }
  console.log(`✓ PASSED: ${message}`);
}

async function run() {
  const google = await generateKeyPair('RS256');
  const attacker = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(google.publicKey)), kid: 'google-test-key', alg: 'RS256', use: 'sig' };

  const keyServer = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ keys: [jwk] }));
  });
  await new Promise((resolve) => keyServer.listen(JWKS_PORT, resolve));

  // A Google ID token, like the ones Google Identity Services / native sign-in return
  const idToken = ({
    sub = '109876543210987654321', email = 'priya@gmail.com', emailVerified = true, name = 'Priya Sharma',
    aud = WEB_CLIENT, iss = 'https://accounts.google.com', expiresIn = '1h', key = google.privateKey, kid = 'google-test-key'
  } = {}) => new SignJWT({ email, email_verified: emailVerified, name, picture: 'https://lh3.googleusercontent.com/a/photo' })
    .setProtectedHeader({ alg: 'RS256', kid })
    .setSubject(sub)
    .setIssuer(iss)
    .setAudience(aud)
    .setIssuedAt()
    .setExpirationTime(expiresIn)
    .sign(key);

  const server = await startServer(PORT);

  console.log('\n--- Not configured ---');
  const before = await request('GET', '/api/auth/config');
  assert(before.status === 200 && before.body.google === null && before.body.emailSignIn === true, 'Without GOOGLE_CLIENT_ID the app is told to show email sign-in only');
  assert((await request('POST', '/api/auth/google', { idToken: await idToken() })).status === 503, 'A Google token is refused while Google sign-in is not set up');

  Object.assign(process.env, {
    GOOGLE_CLIENT_ID: WEB_CLIENT,
    GOOGLE_IOS_CLIENT_ID: IOS_CLIENT,
    GOOGLE_JWKS_URL: `http://127.0.0.1:${JWKS_PORT}/certs`
  });

  console.log('\n--- Configured ---');
  const config = await request('GET', '/api/auth/config');
  assert(config.body.google && config.body.google.webClientId === WEB_CLIENT && config.body.google.iosClientId === IOS_CLIENT, '/api/auth/config returns the client IDs the app needs');

  const first = await request('POST', '/api/auth/google', { idToken: await idToken(), timeZone: 'Asia/Kolkata' });
  assert(first.status === 200 && first.body.token, 'A valid Google token signs in');
  assert(first.body.isFirstLogin === true && first.body.user.onboardingCompleted === false, 'A new Google account starts onboarding');
  assert(first.body.user.email === 'priya@gmail.com' && first.body.user.emailVerified === true, 'The email comes from Google and is marked verified');
  assert(first.body.user.profileImage === 'https://lh3.googleusercontent.com/a/photo', 'The Google profile photo is used');
  const me = await request('GET', '/api/auth/me', null, first.body.token);
  assert(me.status === 200 && me.body.user.googleId === '109876543210987654321' && me.body.user.timeZone === 'Asia/Kolkata', 'The account is linked to the Google ID');
  assert(me.body.schedule && me.body.notificationSettings, 'New accounts get a default schedule and notification settings');

  const again = await request('POST', '/api/auth/google', { idToken: await idToken({ email: 'priya.new@gmail.com' }) });
  assert(again.status === 200 && again.body.user.id === first.body.user.id && again.body.isFirstLogin === false,
    'Signing in again finds the same account by Google ID (even if the Gmail address changed)');

  const ios = await request('POST', '/api/auth/google', { idToken: await idToken({ aud: IOS_CLIENT }) });
  assert(ios.status === 200 && ios.body.user.id === first.body.user.id, 'Tokens from the iPhone app (iOS client ID) are accepted');
  const legacy = await request('POST', '/api/auth/google', { credential: await idToken() });
  assert(legacy.status === 200, 'The Google Identity Services "credential" field is accepted too');

  console.log('\n--- Tokens that must be rejected ---');
  const rejected = async (label, token) => {
    const res = await request('POST', '/api/auth/google', { idToken: token });
    assert(res.status === 401 && !res.body.token, label);
  };
  await rejected('Signed with someone else\'s key', await idToken({ key: attacker.privateKey }));
  await rejected('Issued for another app (wrong client ID)', await idToken({ aud: 'other-app.apps.googleusercontent.com' }));
  await rejected('Not issued by Google', await idToken({ iss: 'https://evil.example.com' }));
  await rejected('Expired', await idToken({ expiresIn: Math.floor(Date.now() / 1000) - 3600 }));
  await rejected('Email not verified by Google', await idToken({ sub: '555', email: 'unverified@gmail.com', emailVerified: false }));
  const valid = await idToken();
  const [h, , sig] = valid.split('.');
  const forgedPayload = Buffer.from(JSON.stringify({ sub: '1', email: 'victim@gmail.com', email_verified: true, aud: WEB_CLIENT, iss: 'https://accounts.google.com', exp: 9999999999 })).toString('base64url');
  await rejected('Payload changed after signing', `${h}.${forgedPayload}.${sig}`);
  const none = `${Buffer.from(JSON.stringify({ alg: 'none' })).toString('base64url')}.${forgedPayload}.`;
  await rejected('Unsigned ("alg: none")', none);
  await rejected('Not a token at all', 'hello');

  console.log('\n--- Linking an existing account ---');
  const byEmail = await request('POST', '/api/auth/google', { email: 'Rahul@Example.com', name: 'Rahul' });
  assert(byEmail.status === 200 && byEmail.body.user.emailVerified === false, '(development) email sign-in creates an unverified account');
  const linked = await request('POST', '/api/auth/google', { idToken: await idToken({ sub: '777', email: 'rahul@example.com', name: 'Rahul K' }) });
  assert(linked.status === 200 && linked.body.user.id === byEmail.body.user.id && linked.body.user.emailVerified === true,
    'Google sign-in with the same verified email links to the existing account (its data is kept)');

  console.log('\n--- /auth/verify (backend API contract) ---');
  const verify = await request('POST', '/auth/verify', { idToken: await idToken({ sub: '888', email: 'contract@gmail.com' }), useCase: 'worker' });
  assert(verify.status === 200 && verify.body.isNew === true && verify.body.user.useCase === 'worker', '/auth/verify signs in with a Google token');
  const bags = await request('GET', '/api/user/bags', null, verify.body.token);
  assert(bags.body.bags.length === 1 && bags.body.bags[0].deviceKey.startsWith('dk_'), '/auth/verify accounts get a default bag with a device key');

  console.log('\n--- Production ---');
  process.env.NODE_ENV = 'production';
  const prodConfig = await request('GET', '/api/auth/config');
  assert(prodConfig.body.emailSignIn === false && prodConfig.body.google, 'In production the app shows Google sign-in only');
  const emailOnly = await request('POST', '/api/auth/google', { email: 'priya@gmail.com' });
  assert(emailOnly.status === 403 && !emailOnly.body.token, 'Typing someone\'s email no longer signs in as them');
  assert((await request('POST', '/auth/verify', { email: 'priya@gmail.com' })).status === 403, '/auth/verify also requires Google in production');
  assert((await request('POST', '/api/auth/google', { idToken: await idToken() })).status === 200, 'Google sign-in works in production');
  delete process.env.NODE_ENV;

  console.log('\n--- Google unreachable ---');
  process.env.GOOGLE_JWKS_URL = 'http://127.0.0.1:1/certs';
  const down = await request('POST', '/api/auth/google', { idToken: await idToken() });
  assert(down.status === 503 && !down.body.token, "If Google's keys can't be downloaded, sign-in fails with 503 (not a crash, not a bypass)");

  console.log('\n🎉 ALL GOOGLE SIGN-IN TESTS PASSED!\n');
  server.close();
  keyServer.close();
}

run().then(() => process.exit(0)).catch((err) => { console.error('Test execution failed:', err); process.exit(1); });
