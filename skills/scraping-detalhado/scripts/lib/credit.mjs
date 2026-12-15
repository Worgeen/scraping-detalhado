// What the Zyte API has cost so far, and how much of the free credit is left.
// The usage file is {spentUsd, requests, estimated}. The credit period is saved in the config as
// zyteCredit: {usd, days, start:"YYYY-MM-DD"}.
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from './config.mjs';

const DAY_MS = 86400000;
const round = (n, digits = 4) => Math.round(n * 10 ** digits) / 10 ** digits;

function usageFile() {
  if (process.env.ZYTE_USAGE_FILE) return process.env.ZYTE_USAGE_FILE;
  const dir = loadConfig()?.depsDir;
  return dir ? path.join(dir, 'zyte-usage.json') : null;
}

export function readUsage() {
  const zero = { spentUsd: 0, requests: 0, estimated: false };
  try {
    const u = JSON.parse(fs.readFileSync(usageFile(), 'utf8'));
    return { spentUsd: Number(u.spentUsd) || 0, requests: Number(u.requests) || 0, estimated: !!u.estimated };
  } catch {
    return zero;
  }
}

function writeUsage(u) {
  const file = usageFile();
  if (!file) return u; // no install folder yet: nothing to remember
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(u) + '\n', 'utf8');
  return u;
}

/** Add the cost of finished requests. The money is an estimate until syncUsage. */
export function addUsage({ requests = 0, usd = 0 }) {
  const u = readUsage();
  return writeUsage({ spentUsd: round(u.spentUsd + usd, 8), requests: u.requests + requests, estimated: true });
}

/** Replace the spent money with the real value from the Zyte dashboard. */
export function syncUsage(usd) {
  return writeUsage({ ...readUsage(), spentUsd: usd, estimated: false });
}

// UTC calendar day number of a Date or a "YYYY-MM-DD" string
const dayNumber = (d) => (typeof d === 'string' ? Date.parse(d + 'T00:00:00Z') : Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())) / DAY_MS;

/** The credit state, or null when the user has not set a credit. `now` is only for tests. */
export function creditInfo(now = new Date()) {
  const c = loadConfig()?.zyteCredit;
  if (!c) return null;
  const u = readUsage();
  const end = dayNumber(c.start) + c.days;
  return {
    usd: c.usd,
    spentUsd: round(u.spentUsd),
    leftUsd: Math.max(0, round(c.usd - u.spentUsd)),
    daysLeft: Math.min(c.days, Math.max(0, end - dayNumber(now))),
    endsOn: new Date(end * DAY_MS).toISOString().slice(0, 10),
    estimated: u.estimated,
  };
}
