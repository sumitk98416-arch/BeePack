/**
 * The online server (backend/function.mjs, a Neon Function) answers
 * web-standard requests exactly like the normal server.
 */
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
require('./test_helpers.js'); // throwaway in-memory database (must load first)

process.env.NEON_BRANCH_ID = 'br-test-branch-123';
process.env.NEON_FUNCTION_HOST_SUFFIX = '.compute.c-9.ap-southeast-1.aws.neon.tech';
const { default: fn } = await import('./function.mjs');

let failed = false;
function assert(condition, message) {
  if (!condition) { console.error(`❌ FAILED: ${message}`); failed = true; process.exit(1); }
  console.log(`✓ PASSED: ${message}`);
}
const BASE = 'https://br-test-branch-123-api.compute.c-9.ap-southeast-1.aws.neon.tech';
async function call(method, path, body, headers = {}) {
  const res = await fn.fetch(new Request(BASE + path, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body))
  }));
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (e) { /* not JSON */ }
  return { status: res.status, headers: res.headers, json, text };
}

console.log('\n--- Online server (Neon Function) ---');
const health = await call('GET', '/api/health');
assert(health.status === 200 && health.json.service === 'beepack', 'Health check answers');
const root = await call('GET', '/');
assert(root.status === 200 && /BeePack API/.test(root.json.message), 'The address itself says it is the BeePack API (no website files online)');
const info = await call('GET', '/api/connect-info');
assert(info.json.addresses[0] === BASE, `It knows its own public address (${info.json.addresses[0]})`);

const signIn = await call('POST', '/api/auth/google', { email: `fn.${Date.now()}@example.com`, name: 'Fn Tester' });
assert(signIn.status === 200 && signIn.json.token, 'Sign-in works through the function');
const auth = { authorization: `Bearer ${signIn.json.token}` };
const bag = await call('POST', '/api/onboarding/bag', { name: 'Fn Bag' }, auth);
assert(bag.status === 201 && bag.json.bag.deviceKey, 'Creating a bag works (POST body passes through)');
const me = await call('GET', '/api/auth/me?x=1', undefined, auth);
assert(me.status === 200 && me.json.bagsCount === 1, 'Signed-in requests and query strings pass through');

const scan = await call('POST', '/api/hardware/scan', { tags: [] }, { 'x-device-key': bag.json.bag.deviceKey });
assert(scan.status === 200 && scan.json.scan, 'The ESP32 device key header passes through');
assert((await call('POST', '/api/hardware/scan', { tags: [] }, { 'x-device-key': 'dk_wrong' })).status === 401, 'A wrong device key is still rejected');
const bad = await call('POST', '/api/auth/google', '{broken', {});
assert(bad.status === 400 && bad.json.success === false, 'Malformed JSON is still a clean 400');
const preflight = await call('OPTIONS', '/api/auth/google', undefined, { origin: 'https://localhost', 'access-control-request-method': 'POST' });
assert(preflight.status === 204 && preflight.headers.get('access-control-allow-origin') === '*', 'The phone app may call it from its own origin (CORS)');

console.log('\n--- Scheduled reminder check ---');
const due = new Date(Date.now() - 1000).toISOString();
await call('POST', '/api/reminders', { reminderTime: due, message: 'Pack charger' }, auth);
const fake = await call('POST', '/api/internal/reminders', { invocation_id: 'x' });
assert(fake.status === 404, 'The reminder route ignores calls that are not from Neon');
const mismatch = await call('POST', '/api/internal/reminders', { invocation_id: 'abc' }, { 'x-neon-trigger-invocation-id': 'xyz' });
assert(mismatch.status === 404, 'A mismatched invocation id is ignored');
const tick = await call('POST', '/api/internal/reminders', { version: 1, invocation_id: 'inv-1', trigger: { type: 'schedule', id: 't', name: 'reminders' }, data: {} }, { 'x-neon-trigger-invocation-id': 'inv-1' });
assert(tick.status === 200 && tick.json.success === true, "Neon's scheduled call is accepted and checks reminders");
const rems = await call('GET', '/api/reminders', undefined, auth);
assert(rems.json.reminders.length === 1 && rems.json.reminders[0].status === 'FIRED', 'The due reminder fired');

if (!failed) console.log('\n🎉 ALL ONLINE SERVER TESTS PASSED!\n');
process.exit(0);
