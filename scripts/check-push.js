#!/usr/bin/env node
/**
 * `npm run push:check`: checks the Firebase key with Google (signs in and
 * validates a message without sending anything to anyone).
 */
require('../backend/load_env');
const push = require('../backend/push_service');

push.verifySetup()
  .then((r) => {
    console.log(`${r.ok ? '✓' : '✗'} ${r.message}`);
    process.exit(r.ok ? 0 : 1);
  })
  .catch((err) => {
    console.error(`✗ ${err.message}`);
    process.exit(1);
  });
