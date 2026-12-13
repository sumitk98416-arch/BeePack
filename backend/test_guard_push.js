/**
 * Guard mode, missing-item alerts from the bag, live bag status and phone
 * notifications. A local server stands in for Firebase (its sign-in and
 * message endpoints), so the real push code runs without a Firebase project.
 */
const { startServer } = require('./test_helpers');
const http = require('http');
const { generateKeyPair, exportPKCS8, jwtVerify } = require('jose');

const PORT = 3016;
const FAKE_FIREBASE_PORT = 2531;
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

function request(method, urlPath, body = null, token = null, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      method, hostname: '127.0.0.1', port: PORT, path: urlPath,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...extraHeaders }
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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(check, ms = 3000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return true;
    await sleep(50);
  }
  return check();
}

async function run() {
  // ---- Fake Firebase: OAuth token endpoint + FCM send endpoint ----
  const keys = await generateKeyPair('RS256', { extractable: true });
  const account = {
    type: 'service_account',
    project_id: 'beepack-test',
    private_key_id: 'test-key',
    private_key: await exportPKCS8(keys.privateKey),
    client_email: 'push@beepack-test.iam.gserviceaccount.com',
    token_uri: `http://127.0.0.1:${FAKE_FIREBASE_PORT}/token`
  };
  const sent = [];
  let tokenRequests = 0;
  let badAssertions = 0;
  const firebase = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', async () => {
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/token') {
        tokenRequests++;
        const assertion = new URLSearchParams(body).get('assertion');
        try {
          const { payload } = await jwtVerify(assertion, keys.publicKey, { issuer: account.client_email, audience: account.token_uri });
          if (!/firebase\.messaging/.test(payload.scope)) throw new Error('scope');
          return res.end(JSON.stringify({ access_token: 'fake-access-token', expires_in: 3600 }));
        } catch (e) {
          badAssertions++;
          res.statusCode = 400;
          return res.end(JSON.stringify({ error: 'invalid_grant' }));
        }
      }
      if (req.url === '/v1/projects/beepack-test/messages:send') {
        if (req.headers.authorization !== 'Bearer fake-access-token') { res.statusCode = 401; return res.end('{}'); }
        const { message } = JSON.parse(body);
        if (message.token.startsWith('dead-')) {
          res.statusCode = 404;
          return res.end(JSON.stringify({ error: { code: 404, message: 'Requested entity was not found.', details: [{ errorCode: 'UNREGISTERED' }] } }));
        }
        sent.push(message);
        return res.end(JSON.stringify({ name: `projects/beepack-test/messages/${sent.length}` }));
      }
      res.statusCode = 404;
      res.end('{}');
    });
  });
  await new Promise((r) => firebase.listen(FAKE_FIREBASE_PORT, r));

  const server = await startServer(PORT);
  const stamp = Date.now();
  const today = DAYS[new Date().getDay()];
  const notToday = DAYS[(new Date().getDay() + 3) % 7];

  // ---- A user with a bag and two items ----
  const a = (await request('POST', '/api/auth/google', { email: `guard.${stamp}@example.com`, name: 'Guard Tester' })).body;
  const bagRes = await request('POST', '/api/onboarding/bag', { name: 'College Bag', hardwareId: 'ESP32-GUARD' }, a.token);
  const bag = bagRes.body.bag;
  const paired = new Date().toISOString();
  await request('POST', '/api/onboarding/items', { bagId: bag.id, items: [
    { name: 'ID Card', rfidUid: '11AA22BB', rfidPairedAt: paired },
    { name: 'Wallet', rfidUid: '33CC44DD', rfidPairedAt: paired },
    { name: 'Umbrella', rfidUid: 'DEADBEEF' } // skipped in step 5: not paired
  ] }, a.token);
  await request('POST', '/api/onboarding/complete', null, a.token);
  await request('PUT', '/api/user/schedule', { activeDays: DAYS }, a.token); // every day is a bag day
  const device = { 'X-Device-Key': bag.deviceKey };
  const b = (await request('POST', '/api/auth/google', { email: `other.${stamp}@example.com`, name: 'Other' })).body;

  console.log('\n--- Phone notifications: setup ---');
  assert((await request('GET', '/api/push/config')).body.enabled === false, 'Without a Firebase key, push is reported as not set up');
  const goodToken = `phone-token-${stamp}-abcdefghijklmnopqrstuvwxyz`;
  const deadToken = `dead-token-${stamp}-abcdefghijklmnopqrstuvwxyz`;
  assert((await request('POST', '/api/push/register', { token: goodToken, platform: 'android' })).status === 401, 'Registering a phone requires sign-in');
  assert((await request('POST', '/api/push/register', { token: 'short' }, a.token)).status === 400, 'An invalid token is rejected');
  assert((await request('POST', '/api/push/test', null, a.token)).status === 503, 'Test notification explains push is not set up');

  process.env.FIREBASE_SERVICE_ACCOUNT = JSON.stringify(account);
  process.env.FCM_API_BASE = `http://127.0.0.1:${FAKE_FIREBASE_PORT}`;
  assert((await request('GET', '/api/push/config')).body.enabled === true, 'With a Firebase key, push is reported as set up');
  assert((await request('POST', '/api/push/test', null, a.token)).status === 404, 'Test notification explains no phone is registered yet');
  const reg = await request('POST', '/api/push/register', { token: goodToken, platform: 'android' }, a.token);
  await request('POST', '/api/push/register', { token: deadToken, platform: 'android' }, a.token);
  assert(reg.status === 200 && reg.body.enabled === true, 'The phone is registered for notifications');

  const testPush = await request('POST', '/api/push/test', null, a.token);
  assert(testPush.body.sent === 1 && testPush.body.removed === 1, 'Test notification reaches the phone; the dead token (uninstalled app) is removed');
  assert(tokenRequests === 1 && badAssertions === 0, 'The server signs in to Firebase with a valid signed service-account token');
  assert(sent[0].token === goodToken && /notifications are on/i.test(sent[0].notification.title), 'The test notification has a title and goes to the right phone');

  console.log('\n--- ESP32 start-up info ---');
  const status = await request('GET', '/api/device/status', null, null, device);
  assert(status.status === 200 && status.body.guardMode === false && status.body.bag.name === 'College Bag', 'Device status: bag name and guard mode');
  assert(status.body.registered.length === 2 && status.body.registered.some((i) => i.uid === '11AA22BB' && i.name === 'ID Card'), 'Device gets its item list (UID + name)');
  assert(!status.body.registered.some((i) => i.name === 'Umbrella'), 'Items without a paired tag are not sent to the bag');
  const allItems = (await request('GET', '/api/user/items', null, a.token)).body.items;
  const umbrella = allItems.find((i) => i.name === 'Umbrella');
  assert(umbrella && !umbrella.rfidPairedAt && umbrella.rfidUid !== 'DEADBEEF', "A skipped item doesn't keep a made-up tag ID");
  assert((await request('GET', '/api/device/status', null, null, { 'X-Device-Key': 'dk_wrong' })).status === 401, 'Device status needs the device key');

  console.log('\n--- Missing items from the bag ---');
  sent.length = 0;
  const scan = await request('POST', '/api/hardware/scan', { tags: ['11AA22BB'] }, null, device);
  assert(scan.status === 200 && scan.body.scan.missingItems.length === 1 && scan.body.notification && scan.body.notification.type === 'MISSING_ITEM', 'A bag scan with a missing item raises a MISSING_ITEM alert');
  assert(scan.body.scan.totalExpected === 2 && !scan.body.scan.missingItems.some((m) => m.name === 'Umbrella'), 'An unpaired item is never reported missing');
  assert(scan.body.registered.length === 2 && scan.body.guardMode === false, 'The scan reply includes the item list and guard mode for the ESP32');
  assert(scan.body.scan.batteryLevel === null, 'No battery reading is shown as unknown (not a made-up 95%)');
  assert(await waitFor(() => sent.length === 1), 'The missing-item alert is sent to the phone');
  assert(/Wallet/.test(sent[0].notification.title) && sent[0].data.type === 'MISSING_ITEM' && sent[0].android.notification.channel_id === 'beepack_alerts', `Phone shows: "${sent[0].notification.title}"`);
  const emails = await (async () => { await sleep(300); return (await request('GET', '/api/emails?type=MISSING_ITEM', null, a.token)).body.emails; })();
  assert(emails.length === 1 && /Wallet/.test(emails[0].subject), 'A missing-items email is sent too');

  sent.length = 0;
  const again = await request('POST', '/api/hardware/scan', { tags: ['11AA22BB'] }, null, device);
  assert(again.body.notification === null && again.body.scan.alerted === false, 'Closing the bag again with the same item missing does not repeat the alert');
  const different = await request('POST', '/api/hardware/scan', { tags: [] }, null, device);
  assert(different.body.notification && different.body.notification.type === 'MISSING_ITEM', 'A different set of missing items does alert');
  await waitFor(() => sent.length === 1);
  sent.length = 0;

  const allThere = await request('POST', '/api/hardware/scan', { tags: ['11AA22BB', '33CC44DD'] }, null, device);
  assert(allThere.body.scan.isAllPresent === true && allThere.body.notification === null, 'Everything packed: no alert');

  await request('PUT', '/api/user/schedule', { activeDays: [notToday] }, a.token);
  const offDay = await request('POST', '/api/hardware/scan', { tags: [] }, null, device);
  assert(offDay.body.scan.missingItems.length === 2 && offDay.body.notification === null, 'Not a bag day: the scan is recorded but no alert is sent');
  await request('PUT', '/api/user/schedule', { activeDays: DAYS }, a.token);
  await sleep(200);
  assert(sent.length === 0, 'No phone notification for those');

  console.log('\n--- Connecting the ESP32 with a code ---');
  const info = await request('GET', '/api/connect-info');
  assert(info.status === 200 && Array.isArray(info.body.addresses), 'The server tells the app which address phones and the bag should use');
  assert((await request('POST', `/api/user/bags/${bag.id}/link-code`, null, b.token)).status === 404, "Another user can't get a code for your bag");
  const codeRes = await request('POST', `/api/user/bags/${bag.id}/link-code`, null, a.token);
  const code = codeRes.body.code;
  assert(codeRes.status === 200 && /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/.test(code), `The app gets a short code (${code})`);
  assert((await request('POST', '/api/device/link', { code: 'ABC' })).status === 400, 'A malformed code is rejected');
  assert((await request('POST', '/api/device/link', { code: 'ZZZZ-ZZZZ' })).status === 404, 'A wrong code is rejected');
  const linked = await request('POST', '/api/device/link', { code: code.toLowerCase().replace('-', ' ') });
  assert(linked.status === 200 && linked.body.deviceKey === bag.deviceKey && linked.body.bag.name === 'College Bag', 'The bag swaps the code for its device key (any letter case or spacing)');
  assert((await request('POST', '/api/device/link', { code })).status === 404, 'A code works only once');
  const linkedBag = (await request('GET', '/api/user/bags', null, a.token)).body.bags[0];
  assert(!!linkedBag.deviceLinkedAt && !linkedBag.linkCodeHash, 'The app sees the device as connected; the used code is gone');

  console.log('\n--- Guard mode ---');
  assert((await request('POST', `/api/user/bags/${bag.id}/guard`, { guardMode: 'yes' }, a.token)).status === 400, 'guardMode must be true or false');
  assert((await request('POST', `/api/user/bags/${bag.id}/guard`, { guardMode: true }, b.token)).status === 404, "Another user can't change your guard mode");
  const on = await request('POST', `/api/user/bags/${bag.id}/guard`, { guardMode: true }, a.token);
  assert(on.status === 200 && on.body.bag.guardMode === true, 'The app turns guard mode on');

  sent.length = 0;
  const opened = await request('POST', '/api/bag/event', { event: 'OPEN' }, null, device);
  assert(opened.status === 200 && opened.body.securityAlert === true && opened.body.isOpen === true, 'Opening the bag in guard mode is a security alert (the ESP32 flashes)');
  assert(opened.body.notification.type === 'SECURITY_ALERT', 'A SECURITY_ALERT notification is recorded');
  assert(await waitFor(() => sent.length === 1), 'The security alert is sent to the phone');
  assert(sent[0].android.notification.channel_id === 'beepack_security' && sent[0].android.priority === 'HIGH' && /College Bag/.test(sent[0].notification.title),
    'It uses the urgent "security" notification channel');
  await sleep(300);
  assert((await request('GET', '/api/emails?type=SECURITY_ALERT', null, a.token)).body.emails.length === 1, 'A security alert email is sent too');
  const feed = (await request('GET', '/api/activity', null, a.token)).body.activities.map((x) => x.type);
  assert(feed.includes('SECURITY_ALERT') && feed.includes('GUARD_ON'), 'The activity history shows the guard change and the alert');

  let bags = (await request('GET', '/api/user/bags', null, a.token)).body.bags;
  assert(bags[0].isOpen === true && bags[0].guardMode === true && !!bags[0].lastEventAt, 'Live bag status: open, guard on');
  await request('POST', '/api/bag/event', { event: 'CLOSE' }, null, device);
  bags = (await request('GET', '/api/user/bags', null, a.token)).body.bags;
  assert(bags[0].isOpen === false, 'Live bag status: closed again');

  const toggled = await request('POST', '/api/device/guard', {}, null, device);
  assert(toggled.status === 200 && toggled.body.guardMode === false, "Guard mode switched off on the bag (serial 'g')");
  bags = (await request('GET', '/api/user/bags', null, a.token)).body.bags;
  assert(bags[0].guardMode === false, 'The app sees the change made on the bag');
  sent.length = 0;
  const normalOpen = await request('POST', '/api/bag/event', { event: 'OPEN' }, null, device);
  assert(normalOpen.body.securityAlert === false && normalOpen.body.notification.type === 'BAG_OPENED', 'Guard off: opening the bag is a normal event');
  await waitFor(() => sent.length === 1);
  assert(sent.length === 1 && sent[0].android.notification.channel_id === 'beepack_alerts', 'Ordinary events use the normal channel');

  console.log('\n--- Notification settings ---');
  await request('POST', '/api/device/guard', { guardMode: true }, null, device);
  await request('PUT', '/api/notifications/settings', { notifyOnSecurityAlert: false }, a.token);
  sent.length = 0;
  const muted = await request('POST', '/api/bag/event', { event: 'OPEN' }, null, device);
  assert(muted.body.securityAlert === true && muted.body.notification.status === 'suppressed_by_preference', 'Security alerts turned off: recorded, not sent');
  await request('PUT', '/api/notifications/settings', { notifyOnSecurityAlert: true, pushEnabled: false }, a.token);
  await request('POST', '/api/hardware/scan', { tags: [] }, null, device);
  await sleep(400);
  assert(sent.length === 0, 'Phone notifications turned off: nothing is sent to the phone');
  await request('PUT', '/api/notifications/settings', { pushEnabled: true }, a.token);

  console.log('\n--- Signing out on a phone ---');
  assert((await request('POST', '/api/push/unregister', { token: goodToken }, b.token)).status === 200, "Another user can't remove your phone (no effect)");
  assert((await request('POST', '/api/push/test', null, a.token)).body.sent === 1, 'Your phone still gets notifications');
  await request('POST', '/api/push/unregister', { token: goodToken }, a.token);
  assert((await request('POST', '/api/push/test', null, a.token)).status === 404, 'After signing out on the phone, it gets no more notifications');

  // A phone that signs in to another account moves to that account
  await request('POST', '/api/push/register', { token: goodToken, platform: 'android' }, b.token);
  sent.length = 0;
  await request('POST', '/api/bag/event', { event: 'OPEN' }, null, device);
  await sleep(400);
  assert(sent.length === 0, "A phone now signed in to another account doesn't get your alerts");

  console.log('\n🎉 ALL GUARD MODE & PHONE NOTIFICATION TESTS PASSED!\n');
  server.close();
  firebase.close();
}

run().then(() => process.exit(0)).catch((err) => { console.error('Test execution failed:', err); process.exit(1); });
