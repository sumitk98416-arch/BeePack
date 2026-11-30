/**
 * RFID tag pairing tests
 * POST/GET/DELETE /api/rfid/capture + pairing scans on POST /api/hardware/scan,
 * duplicate-tag protection and rfidPairedAt on item create/update.
 */

// Short window so expiry can be tested quickly; longer against a remote test
// database, where each request takes a few hundred milliseconds
const WINDOW_MS = process.env.BEEPACK_TEST_DATABASE_URL ? 15000 : 1500;
process.env.PAIRING_WINDOW_MS = String(WINDOW_MS);
require('./test_helpers'); // throwaway database; must load before ./server
const http = require('http');
const { app } = require('./server');

const PORT = 3002;
const HW = `ESP32-PAIR-TEST-${Date.now()}`;
let testServer;

function request(method, path, body = null, token = null, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      method, hostname: '127.0.0.1', port: PORT, path,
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
let deviceKey = null; // set once the test bag exists
const scan = (tags) => request('POST', '/api/hardware/scan', { hardwareId: HW, tags }, null, { 'X-Device-Key': deviceKey });

async function login(email) {
  const res = await request('POST', '/api/auth/google', { email, name: 'Pairing Tester' });
  return res.body.token;
}

async function run() {
  testServer = app.listen(PORT);
  const stamp = Date.now();
  const token = await login(`pairing.${stamp}@example.com`);
  const other = await login(`pairing.other.${stamp}@example.com`);

  // Setup: bag on our test hardware, one unpaired item, one paired item
  await request('POST', '/api/onboarding/bag', { name: 'Pairing Bag', hardwareId: HW }, token);
  deviceKey = (await request('GET', '/api/user/bags', null, token)).body.bags.find((b) => b.hardwareId === HW).deviceKey;
  const x = (await request('POST', '/api/user/items', { name: 'Laptop' }, token)).body.item;
  const y = (await request('POST', '/api/user/items', { name: 'Keys', rfidUid: 'AAAA0001' }, token)).body.item;
  assert(x && x.rfidPairedAt === null, 'Item created without a UID is not marked paired');
  assert(y && y.rfidUid === 'AAAA0001' && !!y.rfidPairedAt, 'Item created with a UID is marked paired');

  console.log('\n--- Auth & ownership ---');
  assert((await request('POST', '/api/rfid/capture', {})).status === 401, 'Starting pairing requires sign-in');
  assert((await request('POST', '/api/rfid/capture', { itemId: x.id }, other)).status === 404, "Cannot pair another user's item");

  console.log('\n--- Pairing scans ---');
  const start = await request('POST', '/api/rfid/capture', { itemId: x.id }, token);
  assert(start.status === 201 && start.body.capture.status === 'waiting', 'Pairing window opens (waiting)');

  let r = await scan([]);
  assert(r.body.mode === 'pairing' && r.body.scan.isAllPresent === false, 'Empty scan is a pairing scan, red feedback');
  assert(r.body.pairing.status === 'waiting' && /no tags/i.test(r.body.pairing.message), 'Empty scan keeps waiting with a hint');

  r = await scan(['AAAA0001']);
  assert(r.body.pairing.status === 'waiting' && /already paired/i.test(r.body.pairing.message), 'Already-paired tag is ignored');

  r = await scan(['BBBB0001', 'bbbb0002']);
  assert(r.body.pairing.status === 'waiting' && /2 unpaired tags/.test(r.body.pairing.message), 'Two new tags are ambiguous, keeps waiting');

  r = await scan(['AAAA0001', 'bb:bb:00:03']);
  assert(r.body.pairing.status === 'captured' && r.body.pairing.uid === 'BBBB0003', 'Exactly one new tag is captured (UID normalized)');
  assert(r.body.pairing.linked === true && r.body.scan.isAllPresent === true, 'Captured tag linked to item, green feedback');

  const items = (await request('GET', '/api/user/items', null, token)).body.items;
  const linked = items.find((i) => i.id === x.id);
  assert(linked.rfidUid === 'BBBB0003' && !!linked.rfidPairedAt, 'Item now has the real UID and rfidPairedAt');

  const poll = await request('GET', '/api/rfid/capture', null, token);
  assert(poll.body.capture.status === 'captured' && poll.body.capture.uid === 'BBBB0003', 'App poll sees the captured UID');

  console.log('\n--- Back to normal bag checks ---');
  r = await scan(['BBBB0003', 'AAAA0001']);
  assert(!r.body.mode && r.body.scan && r.body.scan.isAllPresent === true, 'Next scan is a normal bag check (all present)');
  const scans = (await request('GET', '/api/user/scans', null, token)).body.scans;
  assert(scans.length === 1, 'Pairing scans are not recorded in scan history');

  console.log('\n--- Duplicate protection ---');
  r = await request('PUT', `/api/user/items/${y.id}`, { rfidUid: 'BBBB0003' }, token);
  assert(r.status === 409 && /Laptop/.test(r.body.error), 'Reusing a paired tag on another item is rejected (409)');
  r = await request('POST', '/api/user/items', { name: 'Wallet', rfidUid: 'AAAA0001' }, token);
  assert(r.status === 409, 'Creating an item with a paired tag is rejected (409)');
  r = await request('PUT', `/api/user/items/${y.id}`, { rfidUid: 'AAAA0001' }, token);
  assert(r.status === 200, 'Saving an item with its own UID is allowed');

  console.log('\n--- Cancel, expiry, ignoreUids ---');
  await request('POST', '/api/rfid/capture', {}, token);
  await request('DELETE', '/api/rfid/capture', null, token);
  assert((await request('GET', '/api/rfid/capture', null, token)).body.capture.status === 'idle', 'Cancelled window is idle');

  await request('POST', '/api/rfid/capture', {}, token);
  await sleep(WINDOW_MS + 200);
  assert((await request('GET', '/api/rfid/capture', null, token)).body.capture.status === 'expired', 'Window expires');
  r = await scan(['DDDD0001']);
  assert(!r.body.mode, 'Scan after expiry is a normal bag check');

  await request('POST', '/api/rfid/capture', { ignoreUids: ['CCCC0001'] }, token);
  r = await scan(['CCCC0001', 'CCCC0002']);
  assert(r.body.pairing.status === 'captured' && r.body.pairing.uid === 'CCCC0002' && r.body.pairing.linked === false,
    'ignoreUids skips tags paired in onboarding; capture without item is not linked');

  console.log('\n🎉 ALL TAG PAIRING TESTS PASSED!\n');
}

run()
  .then(() => { testServer.close(); process.exit(0); })
  .catch((err) => { console.error('Test execution failed:', err); process.exit(1); });
