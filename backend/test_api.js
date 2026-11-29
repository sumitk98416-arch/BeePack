/**
 * Legacy API checks (lists, items, scans, analytics) against an in-process
 * server with a throwaway database. All but /api/lists require sign-in.
 */
const { startServer } = require('./test_helpers');
const http = require('http');

const PORT = 3011;

function request(method, path, data = null, token = null) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      method, hostname: '127.0.0.1', port: PORT, path,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }
    }, (res) => {
      let body = '';
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => {
        try { resolve({ status: res.statusCode, data: JSON.parse(body) }); } catch (e) { resolve({ status: res.statusCode, raw: body }); }
      });
    });
    req.on('error', reject);
    if (data) req.write(JSON.stringify(data));
    req.end();
  });
}

function check(condition, message) {
  if (!condition) {
    console.error(`[FAIL] ${message}`);
    process.exit(1);
  }
  console.log(`[PASS] ${message}`);
}

async function runTests() {
  const server = await startServer(PORT);
  console.log('--- Starting API Integration Tests ---');

  // Sign in as the seeded demo user
  const login = await request('POST', '/api/auth/google', { email: 'alex.rivera@example.com', name: 'Alex Rivera' });
  check(login.status === 200 && login.data.token, 'Demo user signs in');
  const token = login.data.token;

  const listsRes = await request('GET', '/api/lists');
  check(listsRes.status === 200 && Array.isArray(listsRes.data.lists), `GET /api/lists: ${listsRes.data.lists.length} list(s)`);

  const itemsRes = await request('GET', '/api/items?list_id=list-college', null, token);
  check(itemsRes.status === 200 && itemsRes.data.items.length > 0, `GET /api/items: ${itemsRes.data.items.length} items`);
  check(itemsRes.data.items.every(i => i.userId === login.data.user.id), 'GET /api/items only returns the signed-in user\'s items');

  const scanRes = await request('POST', '/api/scans', { scannedUids: ['E2801160', '5D88C94B'], source: 'Test Runner' }, token);
  check(scanRes.status === 200 && scanRes.data.summary, `POST /api/scans: present ${scanRes.data.summary.present}/${scanRes.data.summary.total}, missing ${scanRes.data.summary.missing}`);

  const analyticsRes = await request('GET', '/api/analytics', null, token);
  check(analyticsRes.status === 200 && typeof analyticsRes.data.analytics.overall_readiness_pct === 'number', `GET /api/analytics: readiness ${analyticsRes.data.analytics.overall_readiness_pct}%`);

  const unauth = await request('GET', '/api/analytics');
  check(unauth.status === 401, 'GET /api/analytics without sign-in is rejected (401)');

  console.log('--- All API Tests Succeeded! ---');
  server.close();
}

runTests().then(() => process.exit(0)).catch((err) => {
  console.error('[FAIL] Test error:', err.message);
  process.exit(1);
});
