#!/usr/bin/env node
// Optional Zyte API: check the key, remember the user's answer, track the free credit, keep a skip list.
// The key is never printed and never written to a file. One JSON line per command, exit code 2 when not ok.
//
//   node zyte.mjs test                           one real request with the key
//   node zyte.mjs answer yes|no                  remember that the user was asked
//   node zyte.mjs credit --start YYYY-MM-DD [--usd 5] [--days 30]
//   node zyte.mjs sync <usd>                     the real spent amount from the Zyte dashboard
//   node zyte.mjs balance                        what is left of the credit
//   node zyte.mjs skip add|remove <site>         sites that the skill must never contact
//   node zyte.mjs skip list
import { zyteKey, loadConfig, saveConfig, parseArgs } from './lib/config.mjs';
import { addUsage, syncUsage, readUsage, creditInfo } from './lib/credit.mjs';

const args = parseArgs(process.argv.slice(2));
const [cmd, value] = args._;
const print = (o) => console.log(JSON.stringify(o));
const fail = (o) => {
  print({ status: 'error', ...o });
  process.exitCode = 2;
};
const saveKey = (k, v) => saveConfig({ ...(loadConfig() || {}), [k]: v });

// Bare host name of a site or URL: lower case, no "www."
function hostOf(site = '') {
  try {
    const s = site.trim();
    return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : 'https://' + s).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

// A real calendar date, YYYY-MM-DD
function validDate(s) {
  try {
    return /^\d{4}-\d{2}-\d{2}$/.test(s || '') && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
  } catch {
    return false; // month 13 and the like
  }
}

async function testKey() {
  const key = zyteKey();
  if (!key) return fail({ status: 'missing', reason: 'ZYTE_API_KEY is not set for this user' });
  try {
    const res = await fetch(`${process.env.ZYTE_API_URL || 'https://api.zyte.com/v1/'}extract`, {
      method: 'POST',
      headers: { Authorization: 'Basic ' + Buffer.from(key + ':').toString('base64'), 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://toscrape.com', httpResponseBody: true }),
      signal: AbortSignal.timeout(60000),
    });
    await res.arrayBuffer();
    if (res.ok) {
      addUsage({ requests: 1, usd: 0.00127 });
      return print({ status: 'ok', http: res.status });
    }
    const status = res.status === 401 ? 'invalid' : res.status === 403 ? 'suspended' : 'error';
    print({ status, http: res.status });
    process.exitCode = 2;
  } catch (e) {
    fail({ reason: e.name === 'TimeoutError' ? 'timeout' : 'network error' });
  }
}

if (cmd === 'test') await testKey();
else if (cmd === 'answer' && ['yes', 'no'].includes(value)) {
  saveKey('zyteAnswer', value);
  print({ status: 'saved', zyteAnswer: value });
} else if (cmd === 'credit') {
  const usd = args.usd === undefined ? 5 : Number(args.usd);
  const days = args.days === undefined ? 30 : Number(args.days);
  if (!validDate(args.start)) fail({ reason: 'use --start YYYY-MM-DD with a real date' });
  else if (!(usd > 0) || !Number.isInteger(days) || days < 1) fail({ reason: '--usd must be above 0 and --days a whole number of 1 or more' });
  else {
    saveKey('zyteCredit', { usd, days, start: args.start });
    print(creditInfo());
  }
} else if (cmd === 'sync') {
  const usd = value === undefined || value.trim() === '' ? NaN : Number(value);
  if (!(usd >= 0)) fail({ reason: 'sync needs the spent amount in USD, for example: sync 1.23' });
  else {
    syncUsage(usd);
    print(creditInfo() || { status: 'no-credit-set' });
  }
} else if (cmd === 'balance') {
  const c = creditInfo();
  print(c ? { ...c, requests: readUsage().requests } : { status: 'no-credit-set' });
} else if (cmd === 'skip' && ['add', 'remove'].includes(value) && hostOf(args._[2])) {
  const host = hostOf(args._[2]);
  const list = (loadConfig()?.skipSites || []).filter((h) => h !== host);
  saveKey('skipSites', value === 'add' ? [...list, host] : list);
  print({ status: 'saved', skipSites: loadConfig().skipSites });
} else if (cmd === 'skip' && value === 'list') {
  print({ status: 'ok', skipSites: loadConfig()?.skipSites || [] });
} else {
  console.error('Usage: node zyte.mjs test | answer yes|no | credit --start YYYY-MM-DD [--usd 5] [--days 30] | sync <usd> | balance | skip add|remove <site> | skip list');
  process.exitCode = 1;
}
