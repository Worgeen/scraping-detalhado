// Tests for zyte.mjs (key check, credit, skip list) and the Zyte parts of setup.mjs and doctor.mjs.
// A local http server plays Zyte. The real config and the real Zyte are never touched.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { execFile } from 'node:child_process';

const scripts = path.resolve(import.meta.dirname, '..');
const root = path.resolve(import.meta.dirname, '../../../../_tmp');
fs.mkdirSync(root, { recursive: true });
const tmp = fs.mkdtempSync(path.join(root, 'zyte-cli-'));
const cfgFile = path.join(tmp, 'config.json');
const usageFile = path.join(tmp, 'usage.json');
const SECRET = 'secret-key-123';

let server, apiUrl, seen, reply;
before(async () => {
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      seen = { method: req.method, url: req.url, auth: req.headers.authorization, body };
      res.writeHead(reply.code, { 'content-type': 'application/json' });
      res.end(JSON.stringify(reply.body || {}));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  apiUrl = `http://127.0.0.1:${server.address().port}/`;
});
after(() => {
  server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

// Run a script and give back { code, out (parsed JSON line), raw }.
function run(script, args = [], env = {}) {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [path.join(scripts, script), ...args],
      { env: { ...process.env, SCRAPING_DETALHADO_CONFIG: cfgFile, ZYTE_USAGE_FILE: usageFile, ZYTE_API_URL: apiUrl, ZYTE_API_KEY: SECRET, ...env }, timeout: 60000 },
      (err, stdout, stderr) => {
        let out = null;
        try { out = JSON.parse(stdout.trim().split('\n').pop()); } catch {}
        resolve({ code: err ? err.code : 0, out, raw: stdout + stderr });
      },
    );
  });
}
const cfg = () => JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
const usage = () => JSON.parse(fs.readFileSync(usageFile, 'utf8'));
const reset = () => {
  fs.writeFileSync(cfgFile, JSON.stringify({ depsDir: tmp }));
  fs.rmSync(usageFile, { force: true });
};

test('test: ok sends the right request and counts the usage', async () => {
  reset();
  reply = { code: 200, body: { httpResponseBody: 'AAAA' } };
  const r = await run('zyte.mjs', ['test']);
  assert.equal(r.code, 0);
  assert.equal(r.out.status, 'ok');
  assert.equal(seen.method, 'POST');
  assert.equal(seen.url, '/extract');
  assert.equal(seen.auth, 'Basic ' + Buffer.from(SECRET + ':').toString('base64'));
  assert.deepEqual(JSON.parse(seen.body), { url: 'https://toscrape.com', httpResponseBody: true });
  assert.equal(usage().requests, 1);
  assert.equal(usage().spentUsd, 0.00127);
  assert.ok(!r.raw.includes(SECRET));
});

test('test: no key is missing, and sends nothing', async () => {
  reset();
  seen = null;
  const r = await run('zyte.mjs', ['test'], { ZYTE_API_KEY: '' });
  assert.equal(r.code, 2);
  assert.equal(r.out.status, 'missing');
  assert.equal(seen, null);
});

for (const [code, status] of [[401, 'invalid'], [403, 'suspended'], [500, 'error']]) {
  test(`test: http ${code} is ${status}, with no usage counted`, async () => {
    reset();
    reply = { code, body: { title: 'x' } };
    const r = await run('zyte.mjs', ['test']);
    assert.equal(r.code, 2);
    assert.equal(r.out.status, status);
    if (status === 'error') assert.equal(r.out.http, 500);
    assert.ok(!fs.existsSync(usageFile));
    assert.ok(!r.raw.includes(SECRET));
  });
}

test('test: a server that is not there is an error, and the key is not printed', async () => {
  reset();
  const r = await run('zyte.mjs', ['test'], { ZYTE_API_URL: 'http://127.0.0.1:1/' });
  assert.equal(r.code, 2);
  assert.equal(r.out.status, 'error');
  assert.ok(!r.raw.includes(SECRET));
});

test('answer saves zyteAnswer and keeps the rest of the config', async () => {
  reset();
  const r = await run('zyte.mjs', ['answer', 'yes']);
  assert.equal(r.code, 0);
  assert.equal(cfg().zyteAnswer, 'yes');
  assert.equal(cfg().depsDir, tmp);
  assert.equal((await run('zyte.mjs', ['answer', 'maybe'])).code, 1);
});

test('credit saves zyteCredit and prints the info; balance adds the requests', async () => {
  reset();
  fs.writeFileSync(usageFile, JSON.stringify({ spentUsd: 1, requests: 7, estimated: true }));
  const start = new Date().toISOString().slice(0, 10);
  const r = await run('zyte.mjs', ['credit', '--start', start, '--usd', '10', '--days', '20']);
  assert.equal(r.code, 0);
  assert.deepEqual(cfg().zyteCredit, { usd: 10, days: 20, start });
  assert.equal(r.out.usd, 10);
  assert.equal(r.out.leftUsd, 9);
  assert.equal(r.out.daysLeft, 20);
  const b = await run('zyte.mjs', ['balance']);
  assert.equal(b.out.requests, 7);
  assert.equal(b.out.leftUsd, 9);
});

test('credit defaults to 5 USD and 30 days, and rejects a bad date', async () => {
  reset();
  const ok = await run('zyte.mjs', ['credit', '--start', '2026-02-01']);
  assert.deepEqual(cfg().zyteCredit, { usd: 5, days: 30, start: '2026-02-01' });
  assert.equal(ok.out.endsOn, '2026-03-03');
  for (const bad of ['2026-13-01', '2026-02-30', '01/02/2026', 'abc']) {
    const r = await run('zyte.mjs', ['credit', '--start', bad]);
    assert.equal(r.code, 2, bad);
    assert.equal(r.out.status, 'error');
  }
  assert.equal((await run('zyte.mjs', ['credit'])).code, 2);
  assert.equal(cfg().zyteCredit.start, '2026-02-01');
});

test('sync replaces the spent money with the real value', async () => {
  reset();
  await run('zyte.mjs', ['credit', '--start', '2026-02-01']);
  fs.writeFileSync(usageFile, JSON.stringify({ spentUsd: 0.1, requests: 4, estimated: true }));
  const r = await run('zyte.mjs', ['sync', '2.5']);
  assert.equal(r.code, 0);
  assert.equal(r.out.spentUsd, 2.5);
  assert.equal(r.out.leftUsd, 2.5);
  assert.equal(r.out.estimated, false);
  assert.equal(usage().requests, 4);
  assert.equal((await run('zyte.mjs', ['sync', 'abc'])).code, 2);
});

test('balance without credit says no-credit-set', async () => {
  reset();
  const r = await run('zyte.mjs', ['balance']);
  assert.equal(r.out.status, 'no-credit-set');
});

test('skip adds bare host names without duplicates, and removes them', async () => {
  reset();
  await run('zyte.mjs', ['skip', 'add', 'https://www.Example.com/a/b?x=1']);
  await run('zyte.mjs', ['skip', 'add', 'example.com']);
  const r = await run('zyte.mjs', ['skip', 'add', 'other.org']);
  assert.deepEqual(r.out.skipSites, ['example.com', 'other.org']);
  assert.deepEqual(cfg().skipSites, ['example.com', 'other.org']);
  assert.deepEqual((await run('zyte.mjs', ['skip', 'list'])).out.skipSites, ['example.com', 'other.org']);
  const d = await run('zyte.mjs', ['skip', 'remove', 'http://www.example.com']);
  assert.deepEqual(d.out.skipSites, ['other.org']);
  assert.equal((await run('zyte.mjs', ['skip', 'add'])).code, 1);
});

test('unknown command prints usage and exits 1', async () => {
  const r = await run('zyte.mjs', ['nope']);
  assert.equal(r.code, 1);
});

test('setup --scrapy needs the normal setup first', async () => {
  fs.rmSync(cfgFile, { force: true });
  const r = await run('setup.mjs', ['--scrapy']);
  assert.equal(r.code, 2);
  assert.equal(r.out.status, 'error');
  assert.match(r.out.reason, /setup/i);
});

test('setup --scrapy with a wrong --python is a python error', async () => {
  reset();
  const r = await run('setup.mjs', ['--scrapy', '--python', path.join(tmp, 'no-such-python')]);
  assert.equal(r.code, 2);
  assert.equal(r.out.status, 'error');
  assert.equal(r.out.step, 'python');
  assert.ok(r.out.reason);
});

test('setup --scrapy does not delete a folder of the user', async () => {
  reset();
  const keep = path.join(tmp, 'tmp', 'keep.txt');
  fs.mkdirSync(path.dirname(keep), { recursive: true });
  fs.writeFileSync(keep, 'mine');
  fs.writeFileSync(path.join(tmp, 'venv'), ''); // a file with this name: the Python environment cannot be made
  const r = await run('setup.mjs', ['--scrapy']);
  fs.rmSync(path.join(tmp, 'venv'));
  assert.ok(['venv', 'python'].includes(r.out.step), r.raw);
  assert.ok(fs.existsSync(keep));
  assert.deepEqual(fs.readdirSync(tmp).filter((n) => /^pip-/.test(n)), []);
});

test('doctor: Zyte is optional and offered once', async () => {
  reset();
  let r = await run('doctor.mjs', [], { ZYTE_API_KEY: '' });
  assert.equal(r.out.zyte.key, false);
  assert.equal(r.out.zyte.scrapy, false);
  assert.equal(r.out.zyte.credit, null);
  assert.equal(r.out.offerZyte, true);
  assert.ok(!r.out.issues.some((i) => /zyte|scrapy/i.test(i)));
  assert.ok(!r.raw.includes(SECRET));
  await run('zyte.mjs', ['answer', 'no']);
  r = await run('doctor.mjs', [], { ZYTE_API_KEY: SECRET });
  assert.equal(r.out.zyte.key, true);
  assert.equal(r.out.offerZyte, false);
  assert.ok(!r.raw.includes(SECRET));
});

test('doctor shows the credit when it is set', async () => {
  reset();
  await run('zyte.mjs', ['credit', '--start', '2026-02-01']);
  const r = await run('doctor.mjs');
  assert.equal(r.out.zyte.credit.usd, 5);
});
