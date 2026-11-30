#!/usr/bin/env node
/**
 * `npm run build`: BeePack has no compile step (plain Node.js + a static web
 * app), so the build checks that every JavaScript file parses.
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const dirs = ['backend', 'database', 'frontend/js', 'scripts'];
const files = dirs.flatMap((dir) => fs.readdirSync(path.join(root, dir))
  .filter((f) => f.endsWith('.js'))
  .map((f) => path.join(dir, f)));

let failed = 0;
for (const file of files) {
  try {
    execFileSync(process.execPath, ['--check', path.join(root, file)], { stdio: 'pipe' });
  } catch (err) {
    failed++;
    console.error(`✗ ${file}\n${err.stderr.toString()}`);
  }
}
console.log(`${files.length - failed}/${files.length} JavaScript files OK`);
process.exit(failed ? 1 : 0);
