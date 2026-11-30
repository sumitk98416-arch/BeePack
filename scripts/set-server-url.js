#!/usr/bin/env node
/**
 * Builds a server address into the app (frontend/js/config.js serverUrl).
 * Used by the GitHub Android build:  node scripts/set-server-url.js http://192.168.1.10:3000
 */
const fs = require('fs');
const path = require('path');

const url = String(process.argv[2] || '').trim().replace(/\/+$/, '');
if (!/^https?:\/\/[^\s"'<>\\]+$/.test(url)) {
  console.error('The server address must look like http://192.168.1.10:3000 or https://beepack.example.com');
  process.exit(1);
}

const file = path.join(__dirname, '..', 'frontend', 'js', 'config.js');
const text = fs.readFileSync(file, 'utf8');
const updated = text.replace(/serverUrl:\s*'[^']*'/, `serverUrl: ${JSON.stringify(url)}`);
if (updated === text && !text.includes(`serverUrl: ${JSON.stringify(url)}`)) {
  console.error(`Could not find serverUrl in ${file}`);
  process.exit(1);
}
fs.writeFileSync(file, updated);
console.log(`The app will use ${url}`);
