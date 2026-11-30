/**
 * Security tests: authentication, per-user data isolation, ESP32 device keys,
 * production switches, session persistence and database safety.
 */
const { startServer } = require('./test_helpers');
const http = require('http');
const path = require('path');
const { execFileSync } = require('child_process');
const { SessionStore } = require('./session_store');

const PORT = 3014;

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

async function signUp(email, name) {
  const login = await request('POST', '/api/auth/google', { email, name });
  const token = login.body.token;
  await request('POST', '/api/onboarding/bag', { name: `${name}'s Bag` }, token);
  const bags = (await request('GET', '/api/user/bags', null, token)).body.bags;
  return { token, user: login.body.user, bag: bags[bags.length - 1] };
}

async function run() {
  const server = await startServer(PORT);
  const stamp = Date.now();

  console.log('\n--- Sign-in required ---');
  for (const [method, p] of [
    ['GET', '/api/user/bags'], ['GET', '/api/emails'], ['GET', '/api/activity'], ['GET', '/api/reminders'],
    ['GET', '/items'], ['GET', '/users/usr_demo_01/profile'], ['PUT', '/api/user/profile'],
    ['POST', '/api/rfid/register'], ['GET', '/api/scans'], ['GET', '/api/analytics'], ['GET', '/api/notifications/settings']
  ]) {
    const r = await request(method, p, method === 'GET' ? null : {});
    assert(r.status === 401, `${method} ${p} without sign-in -> 401`);
  }
  assert((await request('GET', '/api/health')).status === 200, 'GET /api/health stays public');

  console.log('\n--- Users are isolated from each other ---');
  const a = await signUp(`alice.${stamp}@example.com`, 'Alice');
  const b = await signUp(`bob.${stamp}@example.com`, 'Bob');
  const aItem = (await request('POST', '/api/user/items', { bagId: a.bag.id, name: 'Alice Laptop', rfidUid: 'AA000001' }, a.token)).body.item;
  const aRem = (await request('POST', '/api/reminders', { itemId: aItem.id, reminderTime: new Date(Date.now() + 3600000).toISOString(), message: 'Alice only' }, a.token)).body.reminder;
  await request('POST', '/api/emails/test', { type: 'BAG_OPENED' }, a.token);
  const aEmail = (await request('GET', '/api/emails', null, a.token)).body.emails[0];

  assert((await request('GET', `/items?userId=${a.user.id}`, null, b.token)).status === 403, "Bob can't list Alice's items by userId (403)");
  assert((await request('GET', `/api/activity?userId=${a.user.id}`, null, b.token)).status === 403, "Bob can't read Alice's activity (403)");
  assert((await request('GET', `/users/${a.user.id}/profile`, null, b.token)).status === 403, "Bob can't read Alice's profile (403)");
  assert((await request('PUT', `/users/${a.user.id}/profile`, { name: 'Hacked' }, b.token)).status === 403, "Bob can't edit Alice's profile (403)");
  assert((await request('PUT', `/items/${aItem.id}`, { name: 'Hacked' }, b.token)).status === 404, "Bob can't edit Alice's item");
  assert((await request('DELETE', `/items/${aItem.id}`, null, b.token)).status === 404, "Bob can't delete Alice's item");
  assert((await request('POST', '/api/rfid/register', { itemId: aItem.id, rfidUid: 'BB000001' }, b.token)).status === 404, "Bob can't re-tag Alice's item");
  assert((await request('POST', '/api/reminders', { itemId: aItem.id, reminderTime: new Date().toISOString() }, b.token)).status === 404, "Bob can't set reminders on Alice's item");
  assert((await request('DELETE', `/api/reminders/${aRem.reminderId || aRem.id}`, null, b.token)).status === 404, "Bob can't delete Alice's reminder");
  assert((await request('POST', `/api/reminders/${aRem.reminderId || aRem.id}/trigger`, null, b.token)).status === 404, "Bob can't fire Alice's reminder");
  assert((await request('GET', `/api/emails/${aEmail.id}`, null, b.token)).status === 404, "Bob can't open Alice's email");
  const bobEmails = (await request('GET', '/api/emails', null, b.token)).body.emails;
  assert(bobEmails.every(e => e.userId === b.user.id), "Bob's email list only has Bob's emails");
  const bobCheck = await request('POST', '/api/bag/check', { bagId: a.bag.id, scannedUids: [] }, b.token);
  assert(bobCheck.status === 200 && bobCheck.body.scan.bagId !== a.bag.id, "Bob's bag check never runs on Alice's bag");
  const aliceItem = (await request('GET', '/api/user/items', null, a.token)).body.items.find(i => i.id === aItem.id);
  assert(aliceItem && aliceItem.name === 'Alice Laptop' && aliceItem.rfidUid === 'AA000001', "Alice's item is unchanged");

  const bItem = (await request('POST', '/api/user/items', { bagId: b.bag.id, name: 'Planted', rfidUid: 'DE000001' }, b.token)).body.item;
  assert((await request('PUT', `/api/user/items/${bItem.id}`, { bagId: a.bag.id }, b.token)).status === 404, "Bob can't move his item into Alice's bag");
  const aliceScan = await request('POST', '/api/hardware/scan', { tags: [] }, null, { 'X-Device-Key': a.bag.deviceKey });
  assert(!aliceScan.body.scan.missingItems.some(m => m.name === 'Planted'), "Alice's bag scans only expect Alice's items");

  // Reminders are removed with their item / bag (otherwise they still fire)
  const tmpItem = (await request('POST', '/api/user/items', { bagId: a.bag.id, name: 'Temp', rfidUid: 'AB000009' }, a.token)).body.item;
  await request('POST', '/api/reminders', { itemId: tmpItem.id, reminderTime: new Date(Date.now() + 3600000).toISOString() }, a.token);
  await request('DELETE', `/api/user/items/${tmpItem.id}`, null, a.token);
  assert(!(await request('GET', '/api/reminders', null, a.token)).body.reminders.some(r => r.itemId === tmpItem.id), "Deleting an item deletes its reminders");
  const tmpBag = (await request('POST', '/api/user/bags', { name: 'Temp bag' }, b.token)).body.bag;
  const bagItem = (await request('POST', '/api/user/items', { bagId: tmpBag.id, name: 'In temp bag', rfidUid: 'AB00000A' }, b.token)).body.item;
  await request('POST', '/api/reminders', { itemId: bagItem.id, reminderTime: new Date(Date.now() + 3600000).toISOString() }, b.token);
  await request('DELETE', `/api/user/bags/${tmpBag.id}`, null, b.token);
  assert(!(await request('GET', '/api/reminders', null, b.token)).body.reminders.some(r => r.itemId === bagItem.id), "Deleting a bag deletes its items' reminders");

  console.log('\n--- Emails only go to your own address ---');
  const alert = await request('POST', '/api/notifications/send-missing-alert', { missingItems: [{ name: 'Keys' }], recipientEmail: 'victim@example.com' }, b.token);
  assert(alert.status === 200 && JSON.stringify(alert.body).includes(b.user.email) && !JSON.stringify(alert.body).includes('victim@example.com'), 'Missing-items alert ignores recipientEmail');
  await request('POST', '/api/emails/test', { type: 'BAG_OPENED', recipient: 'victim@example.com' }, b.token);
  const latest = (await request('GET', '/api/emails', null, b.token)).body.emails[0];
  assert(latest && latest.to === b.user.email, 'Test email ignores the recipient field');

  console.log('\n--- ESP32 device keys ---');
  const scanWith = (key) => request('POST', '/api/hardware/scan', { tags: [] }, null, key ? { 'X-Device-Key': key } : {});
  assert((await scanWith(null)).status === 401, 'Hardware scan without a key -> 401');
  assert((await scanWith('dk_wrong')).status === 401, 'Hardware scan with a wrong key -> 401');
  const good = await scanWith(a.bag.deviceKey);
  assert(good.status === 200 && good.body.scan.userId === a.user.id && good.body.scan.bagId === a.bag.id, "A valid key records the scan on that key's bag and owner");
  assert((await request('POST', '/api/bag/event', { event: 'OPEN', userId: b.user.id }, null, { 'X-Device-Key': a.bag.deviceKey })).body.activity.userId === a.user.id, 'A device can only report for its own bag (body userId ignored)');
  const bobBags = (await request('GET', '/api/user/bags', null, b.token)).body.bags;
  assert(bobBags.every(bag => bag.userId === b.user.id), "Bob only sees his own bags and keys");
  assert((await request('POST', `/api/user/bags/${a.bag.id}/device-key`, null, b.token)).status === 404, "Bob can't replace Alice's device key");
  const regen = await request('POST', `/api/user/bags/${a.bag.id}/device-key`, null, a.token);
  assert(regen.status === 200 && regen.body.bag.deviceKey !== a.bag.deviceKey, 'Alice can replace her device key');
  assert((await scanWith(a.bag.deviceKey)).status === 401, 'The old key stops working');
  assert((await scanWith(regen.body.bag.deviceKey)).status === 200, 'The new key works');

  console.log('\n--- Dangerous / demo features are off unless enabled ---');
  process.env.ALLOW_DB_RESET = 'false';
  assert((await request('POST', '/api/reset-db')).status === 404, 'reset-db is disabled without ALLOW_DB_RESET=true');
  process.env.ALLOW_DB_RESET = 'true';
  process.env.NODE_ENV = 'production';
  assert((await request('POST', '/api/auth/google', { email: 'x@example.com' })).status === 503, 'Email-only demo sign-in is off in production');
  assert((await request('POST', '/auth/verify', { email: 'x@example.com' })).status === 503, '/auth/verify demo sign-in is off in production');
  process.env.ALLOW_DEMO_LOGIN = 'true';
  assert((await request('POST', '/api/auth/google', { email: `y.${stamp}@example.com` })).status === 200, 'ALLOW_DEMO_LOGIN=true re-enables it explicitly');
  delete process.env.ALLOW_DEMO_LOGIN;
  delete process.env.NODE_ENV;
  const prodUsers = execFileSync(process.execPath, ['-e', "const d=require('./database');d.store.users.count().then(n=>{console.log(n);return d.close()})"], {
    cwd: path.join(__dirname, '..'), env: { ...process.env, NODE_ENV: 'production', DATABASE_URL: '', BEEPACK_PGLITE_DIR: 'memory://' }
  }).toString().trim();
  assert(prodUsers === '0', 'A new production database starts empty (no demo users)');

  console.log('\n--- API errors are JSON ---');
  const missingRoute = await request('GET', '/api/does-not-exist', null, a.token);
  assert(missingRoute.status === 404 && missingRoute.body.success === false, 'Unknown API route -> 404 JSON (not the web page)');
  const badJson = await new Promise((resolve) => {
    const req = http.request({ method: 'POST', hostname: '127.0.0.1', port: PORT, path: '/api/hardware/scan', headers: { 'Content-Type': 'application/json' } }, (res) => {
      let d = ''; res.on('data', (c) => { d += c; }); res.on('end', () => resolve({ status: res.statusCode, body: d }));
    });
    req.end('{broken');
  });
  assert(badJson.status === 400 && JSON.parse(badJson.body).success === false && !badJson.body.includes('SyntaxError'), 'Malformed JSON -> 400 JSON without a stack trace');

  console.log('\n--- "Bag day" follows the user\'s timezone ---');
  // UTC+14 and UTC-11 are 25 hours apart, so they are always on different days
  const dayIn = (tz) => new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: tz }).format(new Date()).slice(0, 3).toLowerCase();
  const east = (await request('POST', '/api/auth/google', { email: `east.${stamp}@example.com`, timeZone: 'Pacific/Kiritimati' })).body.token;
  const west = (await request('POST', '/api/auth/google', { email: `west.${stamp}@example.com`, timeZone: 'Pacific/Pago_Pago' })).body.token;
  for (const t of [east, west]) await request('PUT', '/api/user/schedule', { activeDays: [dayIn('Pacific/Kiritimati')], startTime: '08:00', endTime: '17:00' }, t);
  assert((await request('GET', '/api/user/schedule', null, east)).body.isTodayActive === true, "Today counts as a bag day in the user's own timezone");
  assert((await request('GET', '/api/user/schedule', null, west)).body.isTodayActive === false, 'A user whose local day differs is not affected');

  console.log('\n--- History is limited per user ---');
  const database = require('../database');
  for (const id of ['cap_user_a', 'cap_user_b']) await database.store.users.insert({ id, email: `${id}.${stamp}@example.com` });
  for (let i = 0; i < 105; i++) await database.store.scans.insert({ id: `cap_a_${i}`, userId: 'cap_user_a', timestamp: new Date().toISOString() });
  for (let i = 0; i < 5; i++) await database.store.scans.insert({ id: `cap_b_${i}`, userId: 'cap_user_b', timestamp: new Date().toISOString() });
  const keptA = await database.store.scans.find({ userId: 'cap_user_a' });
  assert(keptA.length === 100 && keptA[0].id === 'cap_a_104', 'A busy user keeps their newest 100 scans');
  assert((await database.store.scans.count({ userId: 'cap_user_b' })) === 5, "Another user's scan history is untouched");

  console.log('\n--- Database integrity ---');
  let dupError = null;
  try { await database.store.users.insert({ id: 'dup_user', email: 'ALEX.RIVERA@example.com' }); } catch (e) { dupError = e; }
  assert(dupError && dupError.code === '23505', 'Two accounts can never share an email (any letter case)');
  const keyClash = await request('GET', '/api/user/bags', null, b.token);
  let keyError = null;
  try { await database.store.bags.insert({ id: 'dup_bag', userId: b.user.id, deviceKey: keyClash.body.bags[0].deviceKey }); } catch (e) { keyError = e; }
  assert(keyError && keyError.code === '23505', 'Two bags can never share a device key');

  console.log('\n--- Sessions ---');
  const reloaded = new SessionStore();
  assert(!!(await reloaded.get(a.token)), 'Sessions are stored in the database (they survive a server restart)');
  const rawTokenRows = await database.db.query("SELECT 1 FROM sessions WHERE token_hash = $1", [a.token]);
  assert(rawTokenRows.length === 0, 'The database never contains a usable token (only its hash)');
  await request('POST', '/api/auth/logout', null, a.token);
  assert((await request('GET', '/api/auth/me', null, a.token)).status === 401, 'Signed-out token stops working');

  console.log('\n--- Database outage ---');
  assert((await request('GET', '/api/health?deep=1')).body.database === 'ok', 'The deep health check reports the database');
  await database.close();
  const broken = await request('GET', '/api/user/bags', null, b.token);
  assert(broken.status === 503 && broken.body.success === false && !JSON.stringify(broken.body).includes('PGlite'),
    "When the database can't be reached, requests fail with 503 JSON (no internal details)");
  assert((await request('GET', '/api/health?deep=1')).status === 503, 'The deep health check reports the outage');
  assert((await request('GET', '/api/health')).status === 200, 'The plain health check (uptime pings) never touches the database');

  console.log('\n🎉 ALL SECURITY TESTS PASSED!\n');
  server.close();
}

run().then(() => process.exit(0)).catch((err) => { console.error('Test execution failed:', err); process.exit(1); });
