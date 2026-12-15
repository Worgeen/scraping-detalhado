// Tests for lib/credit.mjs: the usage file and the credit balance. Uses a temp folder, never the real config.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../../../../_tmp');
fs.mkdirSync(root, { recursive: true });
const tmp = fs.mkdtempSync(path.join(root, 'credit-'));
process.env.SCRAPING_DETALHADO_CONFIG = path.join(tmp, 'config.json');
process.env.ZYTE_USAGE_FILE = path.join(tmp, 'usage.json');
const { readUsage, addUsage, syncUsage, creditInfo } = await import('../lib/credit.mjs');
const { saveConfig } = await import('../lib/config.mjs');

after(() => fs.rmSync(tmp, { recursive: true, force: true }));
before(() => saveConfig({ depsDir: tmp }));

const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);

test('readUsage gives zeros when there is no file', () => {
  fs.rmSync(process.env.ZYTE_USAGE_FILE, { force: true });
  assert.deepEqual(readUsage(), { spentUsd: 0, requests: 0, estimated: false });
});

test('addUsage adds both numbers and marks the total as estimated', () => {
  addUsage({ requests: 1, usd: 0.00127 });
  const u = addUsage({ requests: 2, usd: 0.5 });
  assert.equal(u.requests, 3);
  assert.ok(Math.abs(u.spentUsd - 0.50127) < 1e-9);
  assert.equal(u.estimated, true);
  assert.deepEqual(readUsage(), u);
});

test('syncUsage replaces the money, keeps the requests, and clears estimated', () => {
  const u = syncUsage(1.2345);
  assert.deepEqual(u, { spentUsd: 1.2345, requests: 3, estimated: false });
  assert.deepEqual(readUsage(), u);
});

test('the usage file defaults to zyte-usage.json in depsDir', () => {
  const saved = process.env.ZYTE_USAGE_FILE;
  delete process.env.ZYTE_USAGE_FILE;
  try {
    addUsage({ requests: 1, usd: 1 });
    assert.ok(fs.existsSync(path.join(tmp, 'zyte-usage.json')));
  } finally {
    process.env.ZYTE_USAGE_FILE = saved;
  }
});

test('creditInfo is null without zyteCredit', () => {
  saveConfig({ depsDir: tmp });
  assert.equal(creditInfo(), null);
});

test('creditInfo counts days, money and the end date', () => {
  fs.writeFileSync(process.env.ZYTE_USAGE_FILE, JSON.stringify({ spentUsd: 1.23456789, requests: 9, estimated: true }));
  saveConfig({ depsDir: tmp, zyteCredit: { usd: 5, days: 30, start: day(-10) } });
  const c = creditInfo();
  assert.equal(c.usd, 5);
  assert.equal(c.spentUsd, 1.2346);
  assert.equal(c.leftUsd, 3.7654);
  assert.equal(c.daysLeft, 20);
  assert.equal(c.endsOn, day(20));
  assert.equal(c.estimated, true);
});

test('leftUsd and daysLeft never go below 0', () => {
  fs.writeFileSync(process.env.ZYTE_USAGE_FILE, JSON.stringify({ spentUsd: 9, requests: 1, estimated: false }));
  saveConfig({ depsDir: tmp, zyteCredit: { usd: 5, days: 30, start: '2020-01-01' } });
  const c = creditInfo();
  assert.equal(c.leftUsd, 0);
  assert.equal(c.daysLeft, 0);
  assert.equal(c.endsOn, '2020-01-31');
});

test('a start in the future keeps the full period', () => {
  saveConfig({ depsDir: tmp, zyteCredit: { usd: 5, days: 30, start: day(5) } });
  assert.equal(creditInfo().daysLeft, 30);
});

test('the day count ignores the time of day (UTC calendar days)', () => {
  saveConfig({ depsDir: tmp, zyteCredit: { usd: 5, days: 30, start: '2026-01-01' } });
  // 23:59 UTC on day 10 and 00:01 UTC on day 11 differ by exactly one day
  assert.equal(creditInfo(new Date('2026-01-11T23:59:00Z')).daysLeft, 20);
  assert.equal(creditInfo(new Date('2026-01-12T00:01:00Z')).daysLeft, 19);
});
