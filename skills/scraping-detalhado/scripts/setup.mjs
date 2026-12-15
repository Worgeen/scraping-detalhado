#!/usr/bin/env node
// Install the dependencies in a folder the USER chooses. Run only after the user says yes.
//
//   node setup.mjs --deps-dir "<folder>" [--profile-dir "<folder>"] [--channel chrome|msedge]
//
// Installs: playwright-core (no browser download: it uses the installed Chrome), turndown,
// turndown-plugin-gfm, @mixmark-io/domino. Writes the config file. Prints one JSON line.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs, saveConfig, loadConfig, CONFIG_PATH, depsRequire } from './lib/config.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = parseArgs(process.argv.slice(2));
if (!args['deps-dir']) {
  console.error('Usage: node setup.mjs --deps-dir "<folder>"');
  process.exit(1);
}
const depsDir = path.resolve(args['deps-dir']);
fs.mkdirSync(depsDir, { recursive: true });
fs.copyFileSync(path.join(here, 'package.json'), path.join(depsDir, 'package.json'));

const npm = spawnSync('npm', ['install', '--omit=dev', '--no-audit', '--no-fund'], {
  cwd: depsDir,
  shell: process.platform === 'win32',
  encoding: 'utf8',
});
if (npm.status !== 0) {
  console.log(JSON.stringify({ status: 'error', step: 'npm install', depsDir, stderr: (npm.stderr || '').slice(-800) }));
  process.exit(2);
}

const prev = loadConfig() || {};
saveConfig({
  ...prev,
  depsDir,
  profileDir: args['profile-dir'] ? path.resolve(args['profile-dir']) : prev.profileDir || path.join(depsDir, 'chrome-profile'),
  browserChannel: args.channel || prev.browserChannel || 'chrome',
});

const req = depsRequire();
const versions = {};
for (const p of ['playwright-core', 'turndown', 'turndown-plugin-gfm', '@mixmark-io/domino']) {
  try {
    versions[p] = JSON.parse(fs.readFileSync(req.resolve(`${p}/package.json`), 'utf8')).version;
  } catch {
    versions[p] = 'MISSING';
  }
}
const missing = Object.entries(versions).filter(([, v]) => v === 'MISSING').map(([k]) => k);
console.log(JSON.stringify({ status: missing.length ? 'error' : 'ok', depsDir, config: CONFIG_PATH, versions, missing }));
process.exit(missing.length ? 2 : 0);
