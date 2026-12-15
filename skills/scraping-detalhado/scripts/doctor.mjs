#!/usr/bin/env node
// Check that everything the skill needs is in place. Prints one JSON line.
//   node doctor.mjs          fast checks
//   node doctor.mjs --deep   also opens headless Chrome once (about 3 s)
// Exit code 0 = ready, 2 = something is missing (see "issues").
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { jinaKey, zyteKey, loadConfig, venvPython, CONFIG_PATH, parseArgs } from './lib/config.mjs';
import { creditInfo } from './lib/credit.mjs';

const args = parseArgs(process.argv.slice(2), ['deep']);
const issues = [];
const info = { node: process.versions.node, config: CONFIG_PATH, jinaKey: !!jinaKey() };

if (Number(process.versions.node.split('.')[0]) < 18) issues.push('NODE_TOO_OLD: need Node 18 or newer');

const cfg = loadConfig();
// true = offer the optional key once (references/jina-key.md)
info.offerJinaKey = !info.jinaKey && !cfg?.jinaKeyAnswer;
if (!cfg || !cfg.depsDir) issues.push('NOT_SET_UP: no config. Ask the user for an install folder, then run setup.mjs.');
else {
  info.depsDir = cfg.depsDir;
  info.profileDir = cfg.profileDir;
  info.browserChannel = cfg.browserChannel;
  for (const p of ['playwright-core', 'turndown', 'turndown-plugin-gfm', '@mixmark-io/domino']) {
    if (!fs.existsSync(path.join(cfg.depsDir, 'node_modules', ...p.split('/'), 'package.json'))) issues.push(`MISSING_PACKAGE: ${p}. Run setup.mjs again.`);
  }
}

const chromePaths = {
  win32: [
    path.join(process.env.PROGRAMFILES || 'C:\\Program Files', 'Google\\Chrome\\Application\\chrome.exe'),
    path.join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'Google\\Chrome\\Application\\chrome.exe'),
    path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData\\Local'), 'Google\\Chrome\\Application\\chrome.exe'),
  ],
  darwin: ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'],
  linux: ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/opt/google/chrome/chrome'],
}[process.platform] || [];
const chrome = chromePaths.find((p) => fs.existsSync(p));
info.chrome = chrome || null;
if (!chrome && (!cfg || (cfg.browserChannel || 'chrome') === 'chrome')) issues.push('NO_CHROME: Google Chrome not found in the usual folders.');

// Zyte is optional: it is reported, but it is never an issue. offerZyte = ask the user once
function hasScrapy() {
  const py = venvPython();
  if (!py || !fs.existsSync(py)) return false;
  return spawnSync(py, ['-c', 'import scrapy, scrapy_zyte_api'], { timeout: 30000, windowsHide: true }).status === 0;
}
info.zyte = { key: !!zyteKey(), scrapy: hasScrapy(), credit: creditInfo() };
info.offerZyte = (!info.zyte.key || !info.zyte.scrapy) && !cfg?.zyteAnswer;

if (args.deep && !issues.length) {
  try {
    const { openContext } = await import('./lib/browser.mjs');
    const ctx = await openContext({ headed: false });
    const page = await ctx.newPage();
    await page.goto('about:blank');
    info.headlessUserAgent = await page.evaluate(() => navigator.userAgent);
    await ctx.close();
  } catch (e) {
    issues.push(`HEADLESS_FAILED: ${String(e.message || e).split('\n')[0]}`);
  }
}

console.log(JSON.stringify({ ok: !issues.length, issues, ...info }));
process.exit(issues.length ? 2 : 0);
