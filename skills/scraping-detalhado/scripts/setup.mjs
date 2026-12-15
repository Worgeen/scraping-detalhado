#!/usr/bin/env node
// Install the dependencies in a folder the USER chooses. Run only after the user says yes.
//
//   node setup.mjs --deps-dir "<folder>" [--profile-dir "<folder>"] [--channel chrome|msedge]
//   node setup.mjs --scrapy [--python "<path>"]     Python environment with Scrapy (needs the normal setup first)
//
// Installs: playwright-core (no browser download: it uses the installed Chrome), turndown,
// turndown-plugin-gfm, @mixmark-io/domino. Writes the config file. Prints one JSON line.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs, saveConfig, loadConfig, CONFIG_PATH, depsRequire, venvPython } from './lib/config.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));

// ---- --scrapy: a Python environment with Scrapy and scrapy-zyte-api in <depsDir>/venv ----
const print = (o) => console.log(JSON.stringify(o));
const PRINT_VERSION = "import sys; print('%d.%d.%d' % sys.version_info[:3])";
const PRINT_PACKAGES = "import json, importlib.metadata as m; print(json.dumps({n: m.version(n) for n in ['scrapy', 'scrapy-zyte-api']}))";

// The version a Python command prints, or null. A command that prints nothing is not trusted
// (on Windows "python" can be the Microsoft Store stub).
function pythonVersion(cmd) {
  const r = spawnSync(cmd[0], [...cmd.slice(1), '-c', PRINT_VERSION], { encoding: 'utf8', timeout: 20000, windowsHide: true });
  const v = (r.stdout || '').trim();
  return r.status === 0 && /^\d+\.\d+\.\d+$/.test(v) ? v : null;
}

// The first Python 3.11 or newer: { cmd, version }, or { reason }
function findPython(wanted) {
  const candidates = wanted ? [[wanted]] : [['py', '-3'], ['python3'], ['python']];
  const old = [];
  for (const cmd of candidates) {
    const v = pythonVersion(cmd);
    if (!v) continue;
    const [major, minor] = v.split('.').map(Number);
    if (major > 3 || (major === 3 && minor >= 11)) return { cmd, version: v };
    old.push(`${cmd.join(' ')} is ${v}`);
  }
  return { reason: old.length ? `need Python 3.11 or newer (${old.join(', ')})` : wanted ? `${wanted} did not run as Python` : 'no Python found (tried py -3, python3, python)' };
}

// The wanted versions, from requirements.txt
function wantedPackages() {
  const out = {};
  for (const l of fs.readFileSync(path.join(here, 'requirements.txt'), 'utf8').split(/\r?\n/)) {
    const m = l.match(/^([A-Za-z0-9_.-]+)==(\S+)/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

// The installed versions in a venv, or null
function installedPackages(python) {
  const r = spawnSync(python, ['-c', PRINT_PACKAGES], { encoding: 'utf8', timeout: 30000, windowsHide: true });
  try {
    return r.status === 0 ? JSON.parse(r.stdout) : null;
  } catch {
    return null;
  }
}
const sameVersions = (have, want) => !!have && Object.entries(want).every(([k, v]) => have[k] === v);

function setupScrapy(wantedPython) {
  const depsDir = loadConfig()?.depsDir;
  if (!depsDir) return print({ status: 'error', step: 'config', reason: 'no install folder yet: run the normal setup first (node setup.mjs --deps-dir "<folder>")' }), 2;
  const want = wantedPackages();
  const venvPy = venvPython();
  if (fs.existsSync(venvPy)) {
    const have = installedPackages(venvPy);
    if (sameVersions(have, want)) return print({ status: 'ok', already: true, python: venvPy, versions: have }), 0;
  }
  const found = findPython(wantedPython);
  if (!found.cmd) return print({ status: 'error', step: 'python', reason: found.reason }), 2;

  // pip works in a new temp folder inside depsDir, not on the system drive
  const tmp = fs.mkdtempSync(path.join(depsDir, 'pip-'));
  const env = { ...process.env, TEMP: tmp, TMP: tmp, TMPDIR: tmp, PIP_DISABLE_PIP_VERSION_CHECK: '1' };
  const tail = (r) => ((r.stderr || '') + (r.stdout || '')).slice(-800);
  try {
    if (!fs.existsSync(venvPy)) {
      const v = spawnSync(found.cmd[0], [...found.cmd.slice(1), '-m', 'venv', path.join(depsDir, 'venv')], { encoding: 'utf8', env, windowsHide: true });
      if (v.status !== 0) return print({ status: 'error', step: 'venv', python: found.cmd.join(' '), stderr: tail(v) }), 2;
    }
    const pip = spawnSync(venvPy, ['-m', 'pip', 'install', '--no-cache-dir', '--only-binary', ':all:', '-r', path.join(here, 'requirements.txt')], { encoding: 'utf8', env, windowsHide: true });
    if (pip.status !== 0) return print({ status: 'error', step: 'pip install', stderr: tail(pip) }), 2;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  const have = installedPackages(venvPy);
  const ok = sameVersions(have, want);
  print({ status: ok ? 'ok' : 'error', ...(ok ? {} : { step: 'verify' }), python: venvPy, pythonVersion: found.version, versions: have || {} });
  return ok ? 0 : 2;
}

const args = parseArgs(process.argv.slice(2), ['scrapy']);
if (args.scrapy) process.exit(setupScrapy(args.python));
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
