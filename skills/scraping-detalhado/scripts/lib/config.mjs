// Config + dependency loading for scraping-detalhado.
// The dependencies live in a folder the user chooses (for example D:\Dev\tools\scraping-detalhado),
// not next to these scripts. config.json tells the scripts where that folder is.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

export const CONFIG_PATH =
  process.env.SCRAPING_DETALHADO_CONFIG || path.join(os.homedir(), '.scraping-detalhado.json');

export const DEFAULTS = {
  browserChannel: 'chrome', // use the Google Chrome that is already installed; no browser download
  maxTabs: 20, // the user allows up to 20 tabs at the same time
  concurrency: 4,
  jinaSpacingMs: 3200, // no API key: 20 requests per minute
  jinaSpacingWithKeyMs: 150, // free API key: 500 requests per minute
};

export function loadConfig() {
  try {
    return { ...DEFAULTS, ...JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')) };
  } catch {
    return null;
  }
}

export function saveConfig(cfg) {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
}

const cachedKeys = {};
/**
 * An optional API key, or ''. An environment variable wins, also when it is empty (empty = off). On Windows it
 * also reads the saved user variable, because a terminal that was open before the user saved the key does not
 * see it. Never print this value.
 */
function savedKey(name) {
  if (name in cachedKeys) return cachedKeys[name];
  let key = (process.env[name] || '').trim();
  if (process.env[name] === undefined && process.platform === 'win32') {
    const r = spawnSync('reg', ['query', 'HKCU\\Environment', '/v', name], { encoding: 'utf8', windowsHide: true });
    key = ((r.stdout || '').match(new RegExp(name + '\\s+REG_\\w+\\s+(\\S+)')) || [])[1] || '';
  }
  return (cachedKeys[name] = key);
}
export const jinaKey = () => savedKey('JINA_API_KEY');
export const zyteKey = () => savedKey('ZYTE_API_KEY');

/** The Python of the Scrapy environment (setup.mjs --scrapy), or null when there is no install folder. */
export function venvPython() {
  const dir = loadConfig()?.depsDir;
  return dir ? path.join(dir, 'venv', ...(process.platform === 'win32' ? ['Scripts', 'python.exe'] : ['bin', 'python'])) : null;
}

export class SetupError extends Error {}

// Returns a require() that resolves packages from the dependency folder.
export function depsRequire() {
  const cfg = loadConfig();
  if (!cfg || !cfg.depsDir) {
    throw new SetupError(`NOT_SET_UP: no config at ${CONFIG_PATH}. Run setup.mjs first.`);
  }
  const pkg = path.join(cfg.depsDir, 'package.json');
  if (!fs.existsSync(path.join(cfg.depsDir, 'node_modules'))) {
    throw new SetupError(`NOT_SET_UP: no node_modules in ${cfg.depsDir}. Run setup.mjs again.`);
  }
  return createRequire(pkg);
}

export function profileDir() {
  const cfg = loadConfig();
  if (!cfg || !cfg.depsDir) throw new SetupError(`NOT_SET_UP: no config at ${CONFIG_PATH}.`);
  return cfg.profileDir || path.join(cfg.depsDir, 'chrome-profile');
}

// Small CLI helper: --flag value, --bool, and positional arguments.
export function parseArgs(argv, booleans = []) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      if (booleans.includes(key)) out[key] = true;
      else out[key] = argv[++i];
    } else out._.push(a);
  }
  return out;
}

export function readUrlList(args) {
  const urls = [...args._];
  if (args['urls-file']) {
    const lines = fs.readFileSync(args['urls-file'], 'utf8').split(/\r?\n/);
    for (const l of lines) if (l.trim() && !l.trim().startsWith('#')) urls.push(l.trim());
  }
  return urls;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
