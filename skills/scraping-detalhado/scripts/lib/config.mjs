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

let cachedKey;
/**
 * The optional Jina API key, or ''. On Windows it also reads the saved user variable, because a
 * terminal that was open before the user saved the key does not see it. Never print this value.
 */
export function jinaKey() {
  if (cachedKey !== undefined) return cachedKey;
  cachedKey = (process.env.JINA_API_KEY || '').trim();
  if (!cachedKey && process.platform === 'win32') {
    const r = spawnSync('reg', ['query', 'HKCU\\Environment', '/v', 'JINA_API_KEY'], { encoding: 'utf8', windowsHide: true });
    cachedKey = ((r.stdout || '').match(/JINA_API_KEY\s+REG_\w+\s+(\S+)/) || [])[1] || '';
  }
  return cachedKey;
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
